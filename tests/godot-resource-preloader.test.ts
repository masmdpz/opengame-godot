import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-godot-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

let godotRequest = 0;
async function godotExecution(workspace: string, projectId: string) {
  const store = new GameExecutionStore(workspace);
  const plan = await store.createPlan({
    engine: 'godot', projectId, title: 'Godot resource preloader test plan', requestId: `godot-preloader-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-preloader-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-preloader-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-preloader-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'resource-preloader.gd');

test('Godot resource preloader template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node3D/);
  assert.match(content, /signal progress_changed\(value: float\)/);
  assert.match(content, /signal preload_finished/);
  assert.match(content, /func add_resource\(path: String\) -> void/);
  assert.match(content, /func preload_all\(\) -> void/);
  assert.match(content, /func progress\(\) -> float/);
  assert.match(content, /func is_ready\(\) -> bool/);
  assert.match(content, /func get_resource\(path: String\) -> Resource/);
  assert.match(content, /func failed_paths\(\) -> Array/);
  assert.match(content, /load_threaded_request\(path\)/);
  // Godot 4.7.2 exposes no THREAD_LOAD_INVALID constant (status 0 is
  // unnamed), so the template defines it locally instead.
  assert.match(content, /const _THREAD_LOAD_INVALID: int = 0/);
  assert.doesNotMatch(content, /ResourceLoader\.THREAD_LOAD_INVALID/);
});

test('Godot structured 3D scene builder attaches the resource preloader template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'resource-preloader-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'resource-preloader-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'resource-preloader-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/resource_preloader.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'resource-preloader-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Preloader', type: 'Node3D', script: 'scripts/resource_preloader.gd' },
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'resource-preloader-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/resource_preloader\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Preloader" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'resource-preloader-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
