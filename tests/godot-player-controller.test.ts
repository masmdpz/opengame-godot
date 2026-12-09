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
    engine: 'godot', projectId, title: 'Godot player controller test plan', requestId: `godot-controller-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-controller-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-controller-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-controller-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'player-controller-3d.gd');

test('Godot player controller template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CharacterBody3D/);
  assert.match(content, /@export var speed: float = 5\.0/);
  assert.match(content, /coyote_time/);
  assert.match(content, /jump_buffer_time/);
  assert.match(content, /move_and_slide\(\)/);
  assert.match(content, /is_moving/);
  assert.match(content, /speed_ratio/);
});

test('Godot structured 3D scene builder attaches the player controller template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'player-controller-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'player-controller-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'player-controller-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/player_controller_3d.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'player-controller-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/player_controller_3d.gd' },
      { name: 'Shape', type: 'CollisionShape3D', parent: 'Player', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'Pivot', type: 'Node3D', parent: 'Player', position: [0, 1.6, 0] },
      { name: 'Camera', type: 'Camera3D', parent: 'Player/Pivot', position: [0, 0, 4], current: true },
      { name: 'Floor', type: 'StaticBody3D', position: [0, -0.5, 0] },
      { name: 'FloorShape', type: 'CollisionShape3D', parent: 'Floor', shape: { kind: 'box', size: [20, 1, 20] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 7);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'player-controller-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/player_controller_3d\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Player" type="CharacterBody3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'player-controller-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
