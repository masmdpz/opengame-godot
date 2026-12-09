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
    engine: 'godot', projectId, title: 'Godot animation state sync test plan', requestId: `godot-sync-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-sync-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-sync-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-sync-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'animation-state-sync.gd');

test('Godot animation state sync template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node/);
  assert.match(content, /@export var controller_path: NodePath/);
  assert.match(content, /@export var animation_player_path: NodePath/);
  assert.match(content, /func current_state\(\) -> String/);
  assert.match(content, /has_animation\(target\)/);
  assert.match(content, /is_moving/);
  assert.match(content, /is_sprinting/);
});

test('Godot structured 3D scene builder attaches the animation state sync template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-sync-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-sync-3d-game', ...plan.createGate }, workspace);
  const controller = await readFile(path.join(process.cwd(), 'godot-templates', 'player-controller-3d.gd'), 'utf8');
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'animation-sync-3d-game', ...await plan.gate('write'),
    files: [
      { path: 'scripts/player_controller_3d.gd', content: controller },
      { path: 'scripts/animation_state_sync.gd', content: template },
    ],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-sync-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/player_controller_3d.gd' },
      { name: 'PlayerShape', type: 'CollisionShape3D', parent: 'Player', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'Visual', type: 'MeshInstance3D', parent: 'Player', mesh: { kind: 'box', size: [0.6, 1.2, 0.6] } },
      {
        name: 'AnimPlayer', type: 'AnimationPlayer', parent: 'Player',
        animations: [
          { name: 'idle', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Player/Visual', keys: [{ time: 0, value: [0, 0, 0] }, { time: 0.5, value: [0, 0.05, 0] }, { time: 1, value: [0, 0, 0] }] }] },
          { name: 'walk', length: 0.5, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Player/Visual', keys: [{ time: 0, value: [0, 0, 0] }, { time: 0.25, value: [0, 0.1, 0] }, { time: 0.5, value: [0, 0, 0] }] }] },
          { name: 'run', length: 0.3, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Player/Visual', keys: [{ time: 0, value: [0, 0, 0] }, { time: 0.15, value: [0, 0.2, 0] }, { time: 0.3, value: [0, 0, 0] }] }] },
        ],
      },
      { name: 'AnimSync', type: 'Node3D', parent: 'Player', script: 'scripts/animation_state_sync.gd' },
      { name: 'Floor', type: 'StaticBody3D', position: [0, -0.5, 0] },
      { name: 'FloorShape', type: 'CollisionShape3D', parent: 'Floor', shape: { kind: 'box', size: [20, 1, 20] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 8);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'animation-sync-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/animation_state_sync\.gd" id="2_ext2"\]/);
  assert.match(scene.content, /\[node name="AnimSync" type="Node3D" parent="Player"\]?\nscript = ExtResource\("2_ext2"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'animation-sync-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
