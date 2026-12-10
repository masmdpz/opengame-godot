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
    engine: 'godot', projectId, title: 'Godot performance profiler test plan', requestId: `godot-profiler-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-profiler-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-profiler-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-profiler-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'performance-profiler.gd');

test('Godot performance profiler template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node3D/);
  assert.match(content, /signal profile_ready\(report: Dictionary\)/);
  assert.match(content, /func start_profiling\(\) -> void/);
  assert.match(content, /func stop_profiling\(\) -> Dictionary/);
  assert.match(content, /func record_frame\(delta_seconds: float\) -> void/);
  assert.match(content, /func report\(\) -> Dictionary/);
  assert.match(content, /"p95_ms"/);
  assert.match(content, /"slow_frames"/);
});

test('Godot structured 3D scene builder attaches the performance profiler template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'performance-profiler-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'performance-profiler-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'performance-profiler-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/performance_profiler.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'performance-profiler-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Profiler', type: 'Node3D', script: 'scripts/performance_profiler.gd' },
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'performance-profiler-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/performance_profiler\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Profiler" type="Node3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'performance-profiler-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
