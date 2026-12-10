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
    engine: 'godot', projectId, title: 'Godot wind sway shader test plan', requestId: `godot-wind-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-wind-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-wind-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-wind-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'wind-sway.gdshader');

test('Godot wind sway shader ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /shader_type spatial;/);
  assert.match(content, /uniform float wind_strength = 0.5;/);
  assert.match(content, /uniform float wind_speed = 1.5;/);
  assert.match(content, /uniform vec3 wind_direction = vec3\(1.0, 0.0, 0.0\);/);
  assert.match(content, /void vertex\(\) \{/);
  assert.match(content, /VERTEX\.x \+= wind_direction\.x \* sway;/);
  assert.match(content, /VERTEX\.z \+= wind_direction\.z \* sway;/);
});

test('Godot structured 3D scene builder attaches the wind sway shader', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'wind-sway-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'wind-sway-game', ...plan.createGate }, workspace);
  const shader = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'wind-sway-game', ...await plan.gate('write'),
    files: [{ path: 'shaders/wind_sway.gdshader', content: shader }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'wind-sway-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Tree', type: 'MeshInstance3D', position: [0, 1, 0],
        mesh: { kind: 'box', size: [1, 2, 1] },
        material: {
          shader: 'shaders/wind_sway.gdshader',
          shaderParams: { wind_strength: { kind: 'float', value: 0.8 } },
        },
      },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 2);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'wind-sway-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Shader" path="res:\/\/shaders\/wind_sway\.gdshader" id="1_ext1"\]/);
  assert.match(scene.content, /shader = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /shader_parameter\/wind_strength = 0.8/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'wind-sway-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
