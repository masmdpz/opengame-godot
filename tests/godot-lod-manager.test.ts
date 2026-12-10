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
    engine: 'godot', projectId, title: 'Godot LOD manager test plan', requestId: `godot-lod-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-lod-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-lod-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-lod-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'lod-manager.gd');

test('Godot LOD manager template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node3D/);
  assert.match(content, /signal level_changed\(old_level: String, new_level: String\)/);
  assert.match(content, /func current_level\(\) -> String/);
  assert.match(content, /func _pick_level\(distance: float\) -> String/);
  assert.match(content, /func _apply_level\(next: String\) -> void/);
  assert.match(content, /@export var high_distance: float = 15.0/);
  assert.match(content, /@export var medium_distance: float = 40.0/);
  assert.match(content, /@export var cull_distance: float = 0.0/);
});

test('Godot structured 3D scene builder attaches the LOD manager template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'lod-manager-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'lod-manager-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'lod-manager-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/lod_manager.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'lod-manager-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Tree', type: 'Node3D', position: [0, 0, 0], script: 'scripts/lod_manager.gd' },
      { name: 'High', type: 'Node3D', parent: 'Tree' },
      { name: 'HighMesh', type: 'MeshInstance3D', parent: 'Tree/High', mesh: { kind: 'box', size: [1, 2, 1] } },
      { name: 'Medium', type: 'Node3D', parent: 'Tree' },
      { name: 'MediumMesh', type: 'MeshInstance3D', parent: 'Tree/Medium', mesh: { kind: 'box', size: [1, 2, 1] } },
      { name: 'Low', type: 'Node3D', parent: 'Tree' },
      { name: 'LowMesh', type: 'MeshInstance3D', parent: 'Tree/Low', mesh: { kind: 'box', size: [1, 2, 1] } },
      { name: 'Cam', type: 'Camera3D', position: [0, 2, 5] },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 9);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'lod-manager-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/lod_manager\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Tree" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'lod-manager-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
