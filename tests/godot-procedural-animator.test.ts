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
    engine: 'godot', projectId, title: 'Godot procedural animator test plan', requestId: `godot-procanim-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-procanim-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-procanim-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-procanim-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'procedural-animator.gd');

test('Godot procedural animator template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node3D/);
  assert.match(content, /func start\(\) -> void/);
  assert.match(content, /func stop\(\) -> void/);
  assert.match(content, /func is_animating\(\) -> bool/);
  assert.match(content, /position\.y = _base_position\.y \+ sin\(_time \* bob_speed\) \* bob_amplitude/);
  assert.match(content, /@export var bob_amplitude: float = 0.1/);
  assert.match(content, /@export var sway_amplitude: float = 0.05/);
});

test('Godot structured 3D scene builder attaches the procedural animator template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'procedural-animator-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'procedural-animator-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'procedural-animator-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/procedural_animator.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'procedural-animator-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Pickup', type: 'Node3D', position: [0, 1, 0], script: 'scripts/procedural_animator.gd' },
      { name: 'PickupMesh', type: 'MeshInstance3D', parent: 'Pickup', mesh: { kind: 'box', size: [0.5, 0.5, 0.5] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'procedural-animator-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/procedural_animator\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Pickup" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'procedural-animator-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
