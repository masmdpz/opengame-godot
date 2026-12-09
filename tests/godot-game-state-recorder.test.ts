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
    engine: 'godot', projectId, title: 'Godot game state recorder test plan', requestId: `godot-recorder-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-recorder-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-recorder-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-recorder-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'game-state-recorder.gd');

test('Godot game state recorder template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node/);
  assert.match(content, /func watch_property\(key: String, node_path: NodePath, property: String\) -> void/);
  assert.match(content, /func watch_callable\(key: String, callable: Callable\) -> void/);
  assert.match(content, /func snapshot\(\) -> Dictionary/);
  assert.match(content, /func start_recording\(interval: float = 0.5\) -> void/);
  assert.match(content, /func stop_recording\(\) -> void/);
  assert.match(content, /func save_report\(path: String = "user:\/\/game-state-report.json"\) -> bool/);
  assert.match(content, /func get_snapshots\(\) -> Array/);
});

test('Godot structured 3D scene builder attaches the game state recorder template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'game-state-recorder-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'game-state-recorder-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'game-state-recorder-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/game_state_recorder.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'game-state-recorder-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0] },
      { name: 'Recorder', type: 'Node3D', script: 'scripts/game_state_recorder.gd' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'game-state-recorder-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/game_state_recorder\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Recorder" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'game-state-recorder-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
