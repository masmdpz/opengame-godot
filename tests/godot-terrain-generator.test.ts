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
    engine: 'godot', projectId, title: 'Godot terrain generator test plan', requestId: `godot-terrain-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-terrain-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-terrain-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-terrain-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'terrain-generator.gd');

test('Godot terrain generator template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends MeshInstance3D/);
  assert.match(content, /FastNoiseLite/);
  assert.match(content, /func generate\(\) -> void/);
  assert.match(content, /func height_at\(world_x: float, world_z: float\) -> float/);
  assert.match(content, /ArrayMesh/);
  assert.match(content, /generate_normals\(\)/);
});

test('Godot structured 3D scene builder attaches the terrain generator template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'terrain-generator-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'terrain-generator-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'terrain-generator-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/terrain_generator.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'terrain-generator-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Terrain', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, script: 'scripts/terrain_generator.gd' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 2);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'terrain-generator-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/terrain_generator\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Terrain" type="MeshInstance3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'terrain-generator-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
