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
    engine: 'godot', projectId, title: 'Godot navigator 3D test plan', requestId: `godot-nav-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-nav-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-nav-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-nav-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'navigator-3d.gd');

test('Godot navigator 3D template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CharacterBody3D/);
  assert.match(content, /signal destination_set\(target: Vector3\)/);
  assert.match(content, /signal destination_reached/);
  assert.match(content, /func set_destination\(target: Vector3\) -> bool/);
  assert.match(content, /func is_moving\(\) -> bool/);
  assert.match(content, /func stop\(\) -> void/);
  assert.match(content, /func _physics_process\(delta: float\) -> void/);
  assert.match(content, /func _fetch_path\(\) -> void/);
  assert.match(content, /NavigationServer3D\.map_get_path\(/);
  assert.match(content, /_agent\.get_navigation_map\(\)/);
  assert.match(content, /move_and_slide\(\)/);
});

test('Godot structured 3D scene builder attaches the navigator 3D template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'navigator-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'navigator-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'navigator-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/navigator_3d.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'navigator-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Region', type: 'NavigationRegion3D',
        navigationMesh: {
          vertices: [[-5, 0, -5], [5, 0, -5], [5, 0, 5], [-5, 0, 5]],
          polygons: [[0, 2, 1], [0, 3, 2]],
        },
      },
      { name: 'Walker', type: 'CharacterBody3D', position: [-4, 0, 0], script: 'scripts/navigator_3d.gd' },
      { name: 'Agent', type: 'NavigationAgent3D', parent: 'Walker', radius: 0.5, height: 1.8, targetDesiredDistance: 0.3 },
      { name: 'WalkerMesh', type: 'MeshInstance3D', parent: 'Walker', mesh: { kind: 'box', size: [0.6, 1.8, 0.6] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 5);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'navigator-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/navigator_3d\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Walker" type="CharacterBody3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /navigation_mesh = SubResource\("NavigationMesh_1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'navigator-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
