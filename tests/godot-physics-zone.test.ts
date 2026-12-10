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
    engine: 'godot', projectId, title: 'Godot physics zone test plan', requestId: `godot-physzone-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-physzone-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-physzone-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-physzone-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'physics-zone.gd');

test('Godot physics zone template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Area3D/);
  assert.match(content, /func bodies_in_zone\(\) -> int/);
  assert.match(content, /func is_body_in_zone\(body: RigidBody3D\) -> bool/);
  assert.match(content, /func _physics_process\(delta: float\) -> void/);
  assert.match(content, /body\.apply_central_force\(acceleration \* body\.mass\)/);
  assert.match(content, /@export var acceleration: Vector3 = Vector3\.ZERO/);
  assert.match(content, /@export var damping: float = 0.0/);
});

test('Godot structured 3D scene builder attaches the physics zone template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'physics-zone-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'physics-zone-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'physics-zone-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/physics_zone.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'physics-zone-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Zone', type: 'Area3D', position: [0, 5, 0], script: 'scripts/physics_zone.gd' },
      { name: 'ZoneShape', type: 'CollisionShape3D', parent: 'Zone', shape: { kind: 'box', size: [10, 10, 10] } },
      { name: 'Ball', type: 'RigidBody3D', position: [0, 8, 0] },
      { name: 'BallShape', type: 'CollisionShape3D', parent: 'Ball', shape: { kind: 'sphere', radius: 0.5 } },
      { name: 'BallMesh', type: 'MeshInstance3D', parent: 'Ball', mesh: { kind: 'sphere', radius: 0.5 } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 6);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'physics-zone-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/physics_zone\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Zone" type="Area3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'physics-zone-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
