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
    engine: 'godot', projectId, title: 'Godot enemy AI test plan', requestId: `godot-enemy-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-enemy-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-enemy-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-enemy-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'enemy-ai-3d.gd');

test('Godot enemy AI template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CharacterBody3D/);
  assert.match(content, /signal state_changed\(old_state: String, new_state: String\)/);
  assert.match(content, /signal attacked/);
  assert.match(content, /const STATE_PATROL := "patrol"/);
  assert.match(content, /const STATE_CHASE := "chase"/);
  assert.match(content, /const STATE_ATTACK := "attack"/);
  assert.match(content, /func current_state\(\) -> String/);
});

test('Godot structured 3D scene builder attaches the enemy AI template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'enemy-ai-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'enemy-ai-3d-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'enemy-ai-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/enemy_ai_3d.gd', content: template }],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'enemy-ai-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Player', type: 'Node3D', position: [20, 0, 0] },
      { name: 'Enemy', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/enemy_ai_3d.gd' },
      { name: 'EnemyShape', type: 'CollisionShape3D', parent: 'Enemy', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'Waypoints', type: 'Node3D' },
      { name: 'WaypointA', type: 'Marker3D', parent: 'Waypoints', position: [4, 0, 0] },
      { name: 'WaypointB', type: 'Marker3D', parent: 'Waypoints', position: [-4, 0, 0] },
      { name: 'Floor', type: 'StaticBody3D', position: [0, -0.5, 0] },
      { name: 'FloorShape', type: 'CollisionShape3D', parent: 'Floor', shape: { kind: 'box', size: [40, 1, 40] } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 9);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'enemy-ai-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/enemy_ai_3d\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="Enemy" type="CharacterBody3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'enemy-ai-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
