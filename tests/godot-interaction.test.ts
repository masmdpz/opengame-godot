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
    engine: 'godot', projectId, title: 'Godot interaction test plan', requestId: `godot-interaction-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-interaction-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-interaction-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-interaction-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'interaction-3d.gd');

test('Godot interaction template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CharacterBody3D/);
  assert.match(content, /signal target_changed\(old_target: Node, new_target: Node\)/);
  assert.match(content, /signal interacted\(target: Node\)/);
  assert.match(content, /signal interact_failed\(reason: String\)/);
  assert.match(content, /func current_target\(\) -> Node/);
  assert.match(content, /func current_prompt\(\) -> String/);
  assert.match(content, /func try_interact\(\) -> bool/);
  assert.match(content, /func _find_interactable\(collider: Object\) -> Node/);
});

test('Godot structured 3D scene builder attaches the interaction template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'interaction-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'interaction-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'interaction-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/interaction_3d.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'interaction-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/interaction_3d.gd' },
      { name: 'PlayerShape', type: 'CollisionShape3D', parent: 'Player', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'InteractRay', type: 'RayCast3D', parent: 'Player', raycastTargetPosition: [0, 0, -2] },
      { name: 'Chest', type: 'StaticBody3D', position: [0, 1, -1.5] },
      { name: 'ChestShape', type: 'CollisionShape3D', parent: 'Chest', shape: { kind: 'box', size: [1, 1, 1] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 6);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'interaction-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/interaction_3d\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Player" type="CharacterBody3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /\[node name="InteractRay" type="RayCast3D" parent="Player"\][\s\S]*target_position = Vector3\(0, 0, -2\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'interaction-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
