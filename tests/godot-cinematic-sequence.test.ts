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
    engine: 'godot', projectId, title: 'Godot cinematic sequence test plan', requestId: `godot-cinematic-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-cinematic-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-cinematic-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-cinematic-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'cinematic-sequence.gd');

test('Godot cinematic sequence template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node/);
  assert.match(content, /signal shot_started\(index: int, camera: Camera3D\)/);
  assert.match(content, /signal sequence_finished/);
  assert.match(content, /signal sequence_stopped/);
  assert.match(content, /func play_sequence\(shots: Array\) -> bool/);
  assert.match(content, /func stop_sequence\(\) -> void/);
  assert.match(content, /func skip\(\) -> void/);
  assert.match(content, /func is_playing\(\) -> bool/);
  assert.match(content, /func current_shot\(\) -> int/);
});

test('Godot structured 3D scene builder attaches the cinematic sequence template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'cinematic-sequence-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'cinematic-sequence-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'cinematic-sequence-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/cinematic_sequence.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'cinematic-sequence-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Cinematic', type: 'Node3D', position: [0, 1, 0], script: 'scripts/cinematic_sequence.gd' },
      { name: 'CamA', type: 'Camera3D', position: [0, 2, 5] },
      { name: 'CamB', type: 'Camera3D', position: [5, 2, 0] },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'cinematic-sequence-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/cinematic_sequence\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Cinematic" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'cinematic-sequence-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
