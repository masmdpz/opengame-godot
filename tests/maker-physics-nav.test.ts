// Jolt Physics + Recast navigation integration contract.
// Both engines are built into Godot 4.7 (Jolt module since 4.4, Recast
// inside NavigationServer3D), so generated projects only need the right
// project setting and a real navmesh bake; no vendored extension/.so.
// Runtime behavior was proven with a headless Godot 4.7.2 probe (falling
// RigidBody3D rests/sleeps under Jolt; collider bake yields polygons and
// map_get_path routes around a wall). These tests pin the text contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { godotStarterProjectText } from '../godot-projects.ts';
import {
  NAVMESH_BAKE_GD,
  NAVMESH_SOURCE_GROUP,
  applyPhysicsEngineToProjectText,
  detectPhysicsEngine,
  resolveBriefPhysicsNavigation,
} from '../shared/maker-physics-nav.ts';
import { planMakerBrief } from '../shared/maker-planner.ts';

test('generated starter project selects built-in Jolt Physics', () => {
  const text = godotStarterProjectText('Probe Game');
  assert.match(text, /\[physics\]\n\n3d\/physics_engine="Jolt Physics"/);
  const detected = detectPhysicsEngine(text);
  assert.equal(detected.effective, 'Jolt Physics');
  assert.equal(detected.degraded, false);
});

test('absent physics setting is labeled Godot Physics default, not Jolt', () => {
  const detected = detectPhysicsEngine('config_version=5\n\n[application]\n');
  assert.equal(detected.declared, null);
  assert.equal(detected.effective, 'Godot Physics');
  assert.equal(detected.degraded, true);
  assert.match(detected.label, /default/);
});

test('unknown engine value is labeled degraded instead of claimed as Jolt', () => {
  const detected = detectPhysicsEngine('[physics]\n\n3d/physics_engine="Jolt Physics (Extension)"\n');
  assert.equal(detected.degraded, true);
  assert.match(detected.label, /Unknown physics engine/);
});

test('applyPhysicsEngineToProjectText is idempotent and preserves other sections', () => {
  const base = 'config_version=5\n\n[application]\n\nconfig/name="X"\n';
  const once = applyPhysicsEngineToProjectText(base);
  const twice = applyPhysicsEngineToProjectText(once);
  assert.equal(once, twice);
  assert.match(once, /config\/name="X"/);
  assert.equal(detectPhysicsEngine(once).effective, 'Jolt Physics');
  const replaced = applyPhysicsEngineToProjectText(
    '[physics]\n\n3d/physics_engine="Godot Physics"\n\n[rendering]\n',
  );
  assert.equal(detectPhysicsEngine(replaced).effective, 'Jolt Physics');
  assert.match(replaced, /\[rendering\]/);
  assert.equal(replaced.match(/3d\/physics_engine/g)?.length, 1);
});

test('navmesh bake snippet bakes Recast from grouped static colliders with labeled fallback', () => {
  assert.match(NAVMESH_BAKE_GD, /PARSED_GEOMETRY_STATIC_COLLIDERS/);
  assert.match(NAVMESH_BAKE_GD, /SOURCE_GEOMETRY_GROUPS_WITH_CHILDREN/);
  assert.ok(NAVMESH_BAKE_GD.includes(`geometry_source_group_name = "${NAVMESH_SOURCE_GROUP}"`));
  assert.match(NAVMESH_BAKE_GD, /bake_navigation_mesh\(false\)/);
  assert.match(NAVMESH_BAKE_GD, /get_polygon_count\(\) == 0/);
  assert.match(NAVMESH_BAKE_GD, /push_warning\("NavRegion: Recast bake empty/);
});


test('brief physics/navigation defaults keep Jolt + navmesh and stay silent', () => {
  const resolved = resolveBriefPhysicsNavigation({});
  assert.equal(resolved.physics, 'jolt');
  assert.equal(resolved.navigation, 'navmesh');
  assert.equal(resolved.physicsExplicit, false);
  assert.deepEqual(resolved.planLines, []);
  const plan = planMakerBrief({
    projectId: 'phys-default', prompt: 'game MOBA 5v5 arena', engine: 'godot', subtype: '3d',
  });
  assert.equal(plan.success, true);
  const create = plan.plan!.steps.find((step) => step.tool === 'motion_godot_create_project');
  assert.equal(create!.args.physicsEngine, undefined, 'default plan shape unchanged');
});

test('brief physics godot/mati and navigation off are honored in the plan', () => {
  assert.equal(resolveBriefPhysicsNavigation({ physics: 'godot' }).engineName, 'Godot Physics');
  const off = resolveBriefPhysicsNavigation({ physics: 'mati', navigation: false });
  assert.equal(off.physics, 'off');
  assert.equal(off.gravityZero, true);
  assert.equal(off.navigation, 'off');
  assert.match(off.planLines.join('\n'), /default_gravity=0\.0/);
  assert.match(godotStarterProjectText('Off Game', 'off'), /3d\/default_gravity=0\.0/);
  assert.match(detectPhysicsEngine(godotStarterProjectText('Off Game', 'off')).label, /Physics off\/mati/);
  assert.match(godotStarterProjectText('Godot Game', 'godot'), /3d\/physics_engine="Godot Physics"/);

  const plan = planMakerBrief({
    projectId: 'phys-off', prompt: 'game MOBA 5v5 arena', engine: 'godot', subtype: '3d',
    physics: 'mati', navigation: 'off',
  } as never);
  assert.equal(plan.success, true);
  const create = plan.plan!.steps.find((step) => step.tool === 'motion_godot_create_project');
  assert.equal(create!.args.physicsEngine, 'off');
  const files = plan.plan!.steps.find((step) => step.tool === 'motion_godot_write_files')!.args.files as Array<{ path: string; content: string }>;
  assert.ok(!files.some((file) => file.content.includes('NavigationAgent3D.new()')),
    'navmesh off removes NavigationAgent3D creation');
  const main = files.find((file) => file.path === 'scripts/main.gd')!;
  assert.ok(!main.content.split('\n').some((line) => line.trim() === '_build_nav_region()'),
    'navmesh off removes the Recast bake call');
  assert.match(plan.plan!.warnings.join('\n'), /Navigation off applied/);
});

test('unknown physics/navigation values degrade labeled to defaults', () => {
  const resolved = resolveBriefPhysicsNavigation({ physics: 'quantum', navigation: 'teleport' });
  assert.equal(resolved.physics, 'jolt');
  assert.equal(resolved.navigation, 'navmesh');
  assert.equal(resolved.warnings.length, 2);
});
