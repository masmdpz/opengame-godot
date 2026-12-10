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
    engine: 'godot', projectId, title: 'Godot combat abilities test plan', requestId: `godot-combat-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-combat-approve-${task.id}-${++godotRequest}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-combat-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-combat-${taskId}-${++godotRequest}` };
    },
  };
}

const TEMPLATE_PATH = path.join(process.cwd(), 'godot-templates', 'combat-abilities.gd');
const HEALTH_PATH = path.join(process.cwd(), 'godot-templates', 'health-component.gd');

test('Godot combat abilities template ships in the repository', async () => {
  const content = await readFile(TEMPLATE_PATH, 'utf8');
  assert.match(content, /extends CharacterBody3D/);
  assert.match(content, /signal attack_performed\(kind: String, target: Node, damage: float\)/);
  assert.match(content, /signal attack_blocked\(kind: String, reason: String\)/);
  assert.match(content, /const KIND_LIGHT := "light"/);
  assert.match(content, /const KIND_HEAVY := "heavy"/);
  assert.match(content, /func attack\(target: Node\) -> bool/);
  assert.match(content, /func heavy_attack\(target: Node\) -> bool/);
  assert.match(content, /func can_attack\(\) -> bool/);
  assert.match(content, /func cooldown_remaining\(\) -> float/);
});

test('Godot structured 3D scene builder attaches the combat abilities template', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'combat-abilities-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'combat-abilities-game', ...plan.createGate }, workspace);
  const template = await readFile(TEMPLATE_PATH, 'utf8');
  const health = await readFile(HEALTH_PATH, 'utf8');
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'combat-abilities-game', ...await plan.gate('write'),
    files: [
      { path: 'scripts/combat_abilities.gd', content: template },
      { path: 'scripts/health_component.gd', content: health },
    ],
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'combat-abilities-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Attacker', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/combat_abilities.gd' },
      { name: 'AttackerShape', type: 'CollisionShape3D', parent: 'Attacker', shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      { name: 'Target', type: 'Node3D', position: [1, 0, 0] },
      { name: 'TargetHealth', type: 'Node3D', parent: 'Target', script: 'scripts/health_component.gd' },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 5);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'combat-abilities-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/combat_abilities\.gd" id="1_ext1"\]/);
  assert.match(scene.content, /\[ext_resource type="Script" path="res:\/\/scripts\/health_component\.gd" id="2_ext2"\]/);
  assert.match(scene.content, /\[node name="Attacker" type="CharacterBody3D" parent="\."\]?[\s\S]*script = ExtResource\("1_ext1"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'combat-abilities-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));
