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
    engine: 'godot', projectId, title: 'Godot pause menu test plan', requestId: `godot-pause-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-pause-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-pause-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-pause-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'pause-menu.gd');

test('Godot pause menu template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CanvasLayer/);
  assert.match(content, /signal quit_requested/);
  assert.match(content, /PROCESS_MODE_ALWAYS/);
  assert.match(content, /func pause_game\(\) -> void/);
  assert.match(content, /func resume_game\(\) -> void/);
  assert.match(content, /func toggle_pause\(\) -> void/);
});

test('Godot structured 3D scene builder attaches the pause menu template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'pause-menu-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'pause-menu-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'pause-menu-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/pause_menu.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'pause-menu-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'PauseMenu', type: 'CanvasLayer', layer: 10, script: 'scripts/pause_menu.gd' },
      { name: 'Panel', type: 'Panel', parent: 'PauseMenu', position: [300, 200], size: [200, 160] },
      { name: 'Title', type: 'Label', parent: 'PauseMenu/Panel', position: [20, 20], text: 'Paused' },
      { name: 'ResumeButton', type: 'Button', parent: 'PauseMenu/Panel', position: [20, 60], size: [160, 40], text: 'Resume' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 5);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'pause-menu-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/pause_menu\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="PauseMenu" type="CanvasLayer" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'pause-menu-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
