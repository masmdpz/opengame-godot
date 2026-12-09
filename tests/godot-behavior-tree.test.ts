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
    engine: 'godot', projectId, title: 'Godot behavior tree test plan', requestId: `godot-btree-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-btree-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-btree-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-btree-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'behavior-tree.gd');

test('Godot behavior tree template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends Node/);
  assert.match(content, /class BTSequence extends BTNode/);
  assert.match(content, /class BTSelector extends BTNode/);
  assert.match(content, /class BTInverter extends BTNode/);
  assert.match(content, /class BTAction extends BTNode/);
  assert.match(content, /class BTCondition extends BTNode/);
  assert.match(content, /func register_action\(action_name: String, callable: Callable\) -> void/);
  assert.match(content, /func register_condition\(condition_name: String, callable: Callable\) -> void/);
  assert.match(content, /func build\(spec: Array\) -> BTNode/);
  assert.match(content, /func tick_once\(\) -> int/);
});

test('Godot structured 3D scene builder attaches the behavior tree template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'behavior-tree-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'behavior-tree-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'behavior-tree-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/behavior_tree.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'behavior-tree-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Guard', type: 'CharacterBody3D', position: [0, 1, 0] },
      { name: 'BehaviorTree', type: 'Node3D', parent: 'Guard', script: 'scripts/behavior_tree.gd' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'behavior-tree-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/behavior_tree\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="BehaviorTree" type="Node3D" parent="Guard"\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'behavior-tree-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
