// Batch 11 (OG-4): openmotion_godot_apply_template installs an allowlisted
// godot-templates/*.gd or *.gdshader file into a Godot project through the
// execution gate, so the Maker sequence (create_project -> import_asset ->
// apply_template -> build_scene) can use the Batch 6/7 templates instead of
// copying them by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';
import { godotTemplates, godotTemplateNames } from '../shared/godot-templates.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-godot-apply-template-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

let godotRequest = 0;
async function godotExecution(workspace: string, projectId: string) {
  const store = new GameExecutionStore(workspace);
  const plan = await store.createPlan({
    engine: 'godot', projectId, title: 'Godot apply template test plan', requestId: `godot-apply-template-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'apply', title: 'Apply template', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-apply-template-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-apply-template-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-apply-template-${taskId}-${++godotRequest}` };
    },
  };
}

async function createProject(workspace: string, projectId: string) {
  const plan = await godotExecution(workspace, projectId);
  await dispatchGodotTool('motion_godot_create_project', { name: projectId, ...plan.createGate }, workspace);
  return plan;
}

test('Godot template catalogue lists the 35 allowlisted Batch 6/7 templates', async () => {
  assert.equal(godotTemplates.length, 35);
  assert.equal(new Set(godotTemplateNames).size, godotTemplateNames.length);
  for (const template of godotTemplates) {
    assert.match(template.file, /\.(gd|gdshader)$/, template.name);
    assert.equal(template.file, `${template.name}.${template.kind === 'shader' ? 'gdshader' : 'gd'}`);
    assert.ok(template.description.length > 0, template.name);
    const source = await readFile(path.join(process.cwd(), 'godot-templates', template.file), 'utf8');
    assert.ok(source.length > 0, template.file);
  }
  assert.equal(godotTemplates.filter(template => template.kind === 'shader').length, 1);
  assert.equal(godotTemplates.find(template => template.kind === 'shader')?.name, 'wind-sway');
});

test('openmotion_godot_apply_template installs a template byte-for-byte and the project still validates', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-game';
  const plan = await createProject(workspace, projectId);
  const sourcePath = path.join(process.cwd(), 'godot-templates', 'player-controller-3d.gd');
  const source = await readFile(sourcePath, 'utf8');

  const applied = await dispatchGodotTool('motion_godot_apply_template', {
    id: projectId, ...await plan.gate('apply'), template: 'player-controller-3d',
  }, workspace) as any;
  assert.equal(applied.id, projectId);
  assert.equal(applied.template, 'player-controller-3d');
  assert.equal(applied.file, 'player-controller-3d.gd');
  assert.equal(applied.path, 'scripts/player-controller-3d.gd');
  assert.equal(applied.kind, 'script');
  assert.equal(applied.bytes, Buffer.byteLength(source, 'utf8'));
  assert.equal(applied.sha256, createHash('sha256').update(source, 'utf8').digest('hex'));
  assert.equal(applied.execution.planId, (await plan.gate('apply')).planId);
  assert.equal(applied.execution.taskId, 'apply');

  // The installed file is byte-identical to the template source and is
  // recorded in the project inventory, so a scene build can reference it.
  const installed = await dispatchGodotTool('motion_godot_read_file', { id: projectId, path: 'scripts/player-controller-3d.gd' }, workspace) as any;
  assert.equal(installed.content, source);
  const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
  assert.ok(project.files.some((file: any) => file.path === 'scripts/player-controller-3d.gd'));

  // The installed script is usable as a scene ExtResource, and the project
  // still passes static validation afterwards.
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: projectId, ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/player-controller-3d.gd' },
      { name: 'Shape', type: 'CollisionShape3D', parent: 'Player', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'Pivot', type: 'Node3D', parent: 'Player', position: [0, 1.6, 0] },
      { name: 'Camera', type: 'Camera3D', parent: 'Player/Pivot', position: [0, 0, 4], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 5);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: projectId, ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('openmotion_godot_apply_template accepts a projectId alias, a .gd suffix, and a custom targetPath', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-alias-game';
  const plan = await createProject(workspace, projectId);
  const shader = await dispatchGodotTool('motion_godot_apply_template', {
    projectId, ...await plan.gate('apply'), template: 'wind-sway.gdshader',
  }, workspace) as any;
  assert.equal(shader.template, 'wind-sway');
  assert.equal(shader.path, 'shaders/wind-sway.gdshader');
  assert.equal(shader.kind, 'shader');

  const custom = await dispatchGodotTool('motion_godot_apply_template', {
    id: projectId, ...await plan.gate('apply'), template: 'health-component', targetPath: 'scripts/systems/health.gd',
  }, workspace) as any;
  assert.equal(custom.path, 'scripts/systems/health.gd');
  const installed = await dispatchGodotTool('motion_godot_read_file', { id: projectId, path: 'scripts/systems/health.gd' }, workspace) as any;
  assert.equal(installed.content, await readFile(path.join(process.cwd(), 'godot-templates', 'health-component.gd'), 'utf8'));

  // Re-applying the same template to the same path is idempotent.
  const repeated = await dispatchGodotTool('motion_godot_apply_template', {
    id: projectId, ...await plan.gate('apply'), template: 'health-component', targetPath: 'scripts/systems/health.gd',
  }, workspace) as any;
  assert.equal(repeated.path, 'scripts/systems/health.gd');
  assert.equal(repeated.sha256, custom.sha256);
}));

test('openmotion_godot_apply_template rejects unknown templates', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-unknown-game';
  const plan = await createProject(workspace, projectId);
  for (const template of ['not-a-template', 'player-controller', '../player-controller-3d', 'player-controller-3d.GD', '']) {
    await assert.rejects(
      dispatchGodotTool('motion_godot_apply_template', {
        id: projectId, ...await plan.gate('apply'), template,
      }, workspace),
      /GODOT_TEMPLATE_NOT_FOUND/,
    );
  }
  // A rejected install writes nothing into the project.
  const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
  assert.deepEqual(project.files.map((file: any) => file.path).sort(), ['main.tscn', 'project.godot', 'project.json', 'scripts/main.gd']);
}));

test('openmotion_godot_apply_template rejects path traversal and mismatched targets', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-traversal-game';
  const plan = await createProject(workspace, projectId);
  for (const targetPath of ['../evil.gd', 'scripts/../../evil.gd', '/tmp/evil.gd', 'scripts/.hidden/evil.gd', 'scripts\\evil.gd']) {
    await assert.rejects(
      dispatchGodotTool('motion_godot_apply_template', {
        id: projectId, ...await plan.gate('apply'), template: 'health-component', targetPath,
      }, workspace),
      /Invalid project-relative file path|Hidden folders, traversal|must match the template file type/,
    );
  }
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', {
      id: projectId, ...await plan.gate('apply'), template: 'health-component', targetPath: 'scripts/health.txt',
    }, workspace),
    /must match the template file type/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', {
      id: projectId, ...await plan.gate('apply'), template: 'wind-sway', targetPath: 'scripts/wind-sway.gd',
    }, workspace),
    /must match the template file type/,
  );
  // Nothing escaped the project directory.
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'evil.gd')), /ENOENT/);
  await assert.rejects(lstat(path.join(workspace, 'evil.gd')), /ENOENT/);
  const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
  assert.ok(!project.files.some((file: any) => file.path.includes('evil')));
}));

test('openmotion_godot_apply_template refuses to overwrite a different file at the target', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-overwrite-game';
  const plan = await createProject(workspace, projectId);
  await dispatchGodotTool('motion_godot_write_files', {
    id: projectId, ...await plan.gate('apply'),
    files: [{ path: 'scripts/health-component.gd', content: 'extends Node\n# My own edited health script.\n' }],
  }, workspace);
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', {
      id: projectId, ...await plan.gate('apply'), template: 'health-component',
    }, workspace),
    /GODOT_TEMPLATE_TARGET_EXISTS/,
  );
}));

test('openmotion_godot_apply_template requires the execution gate', () => temporaryWorkspace(async workspace => {
  const projectId = 'apply-template-gate-game';
  const plan = await createProject(workspace, projectId);

  // No gate fields at all: rejected, never auto-approved.
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', { id: projectId, template: 'health-component' }, workspace),
    /EXECUTION_GATE_REQUIRED/,
  );
  // No project identity at all.
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', { ...await plan.gate('apply'), template: 'health-component' }, workspace),
    /Invalid Godot project ID/,
  );

  // A plan whose task was never approved does not unlock the mutation.
  const store = new GameExecutionStore(workspace);
  const unapproved = await store.createPlan({
    engine: 'godot', projectId, title: 'Unapproved apply plan', requestId: `godot-apply-template-unapproved-${++godotRequest}`,
    tasks: [{ id: 'apply', title: 'Apply template', dependsOn: [] }],
  });
  const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_apply_template', {
      id: projectId, planId: unapproved.id, taskId: 'apply', planRevision: unapproved.revision,
      expectedRevision: project.revision, requestId: `godot-apply-template-unapproved-call-${++godotRequest}`,
      template: 'health-component',
    }, workspace),
    /TASK_NOT_APPROVED/,
  );
  const after = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
  assert.ok(!after.files.some((file: any) => file.path === 'scripts/health-component.gd'));
}));
