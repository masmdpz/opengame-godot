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
    engine: 'godot', projectId, title: 'Godot debug overlay test plan', requestId: `godot-debug-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-debug-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-debug-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-debug-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'debug-overlay.gd');

test('Godot debug overlay template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CanvasLayer/);
  assert.match(content, /func toggle_overlay\(\) -> void/);
  assert.match(content, /func is_overlay_visible\(\) -> bool/);
  assert.match(content, /func set_watch\(key: String, value: Variant\) -> void/);
  assert.match(content, /func clear_watch\(key: String\) -> void/);
  assert.match(content, /get_frames_per_second\(\)/);
  assert.match(content, /KEY_F3/);
});

test('Godot structured 3D scene builder attaches the debug overlay template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'debug-overlay-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'debug-overlay-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'debug-overlay-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/debug_overlay.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'debug-overlay-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0] },
      { name: 'DebugOverlay', type: 'CanvasLayer', layer: 10, script: 'scripts/debug_overlay.gd' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'debug-overlay-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/debug_overlay\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="DebugOverlay" type="CanvasLayer" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'debug-overlay-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
