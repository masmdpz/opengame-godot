// Physics + navigation integration for generated Godot 4.7 projects.
//
// Research outcome (2026-12-15, verified against official Godot docs and a
// headless Godot 4.7.2 probe):
//
// * Jolt Physics (jrouwe/JoltPhysics, MIT) is built into Godot since 4.4 as
//   an alternative 3D physics engine; the godot-jolt GDExtension is in
//   maintenance mode and its latest release only supports Godot 4.3-4.6,
//   so it must NOT be vendored for 4.7.2. Selecting the built-in module is
//   one project setting: physics/3d/physics_engine="Jolt Physics".
//   Without that line Godot 4.7.2 reports the engine as "DEFAULT"
//   (Godot Physics), so generated projects must set it explicitly.
//   Android ARM64 is covered by the official Godot export templates,
//   which ship the same built-in module; no .so of our own is needed.
//   Caveat: the built-in module has no substitute joints
//   (JoltHingeJoint3D etc. from the extension) and some Godot Physics
//   properties are unsupported; scaffold genres use CharacterBody3D /
//   StaticBody3D / RigidBody3D only, which the probe exercised fine.
//
// * Recast Navigation (recastnavigation/recastnavigation, zlib) is already
//   the navmesh baker inside Godot: NavigationServer3D hands parsed
//   source geometry to the bundled Recast library. No external Recast or
//   Detour build is needed (or desirable) for Android ARM64. The scaffold
//   MOBA core ships NavigationAgent3D bots/minions; since 2026-12-15 its
//   nav region is the Recast bake below (wired in maker-scaffold.ts
//   _build_nav_region): bake from static colliders in the
//   "navmesh_source" group (turrets/bases/inhibitors tag themselves, an
//   inert NavFloor collider supplies the walkable surface because the
//   authored Ground plane has no collider), with a labeled fallback to
//   the old flat quad when baking yields no polygons. Inhibitors spawn
//   before the bake so they are included as obstacles.
//   Probe (Godot 4.7.2 headless): floor+wall colliders baked to
//   21 vertices / 17 polygons and map_get_path routed around the wall.

export const JOLT_PHYSICS_ENGINE_NAME = 'Jolt Physics';
export const GODOT_PHYSICS_ENGINE_NAME = 'Godot Physics';
export const NAVMESH_SOURCE_GROUP = 'navmesh_source';

/** The [physics] section written into generated project.godot files. */
export function physicsProjectSettingsSection(
  engine: string = JOLT_PHYSICS_ENGINE_NAME,
  options: { gravityZero?: boolean } = {},
): string {
  const gravity = options.gravityZero ? '3d/default_gravity=0.0\n' : '';
  return `[physics]\n\n3d/physics_engine=${JSON.stringify(engine)}\n${gravity}`;
}

export type MakerPhysicsChoice = 'jolt' | 'godot' | 'off';
export type MakerNavigationChoice = 'navmesh' | 'off';

export type MakerPhysicsNavigationResolution = {
  physics: MakerPhysicsChoice;
  /** True when the brief explicitly named a physics choice. */
  physicsExplicit: boolean;
  navigation: MakerNavigationChoice;
  navigationExplicit: boolean;
  /** Godot engine name written to project.godot for the physics choice. */
  engineName: string;
  gravityZero: boolean;
  /** Honest plan/README lines; empty when both choices are the defaults. */
  planLines: string[];
  /** Labeled degradation lines (e.g. physics 'off' has no engine switch). */
  warnings: string[];
};

function choiceText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['engine', 'mode', 'type', 'navmesh', 'enabled']) {
      const nested = choiceText(record[key]);
      if (nested !== null) return nested;
    }
  }
  return null;
}

/**
 * Resolve the structured brief physics/navigation options. Defaults keep
 * the historical behavior exactly (built-in Jolt Physics, Recast navmesh
 * on). Accepted physics values: 'jolt', 'godot' / 'godot physics' /
 * 'default', 'off' / 'mati' / 'none' / false (also { engine: ... }).
 * Accepted navigation values: 'navmesh' / 'on' / true, 'off' / 'mati' /
 * 'none' / false (also { navmesh: boolean }). Unknown values degrade to
 * the default with a labeled warning instead of failing the brief.
 * Godot has no global physics-off switch, so 'off' is honored as Godot
 * Physics with zero default gravity and labeled as such; kinematic
 * CharacterBody collision still applies.
 */
export function resolveBriefPhysicsNavigation(brief: {
  physics?: unknown;
  navigation?: unknown;
}): MakerPhysicsNavigationResolution {
  const planLines: string[] = [];
  const warnings: string[] = [];
  let physics: MakerPhysicsChoice = 'jolt';
  const physicsText = choiceText(brief.physics);
  const physicsExplicit = brief.physics !== undefined;
  if (physicsText !== null) {
    if (['jolt', 'jolt physics', 'on'].includes(physicsText)) physics = 'jolt';
    else if (['godot', 'godot physics', 'default'].includes(physicsText)) physics = 'godot';
    else if (['off', 'mati', 'none', 'disabled'].includes(physicsText)) physics = 'off';
    else warnings.push(`Physics option '${physicsText}' is not recognized (use 'jolt', 'godot', or 'off'/'mati'); built-in Jolt Physics was used instead.`);
  } else if (physicsExplicit) {
    warnings.push("Physics option was present but empty/unrecognized (use 'jolt', 'godot', or 'off'/'mati'); built-in Jolt Physics was used instead.");
  }
  let navigation: MakerNavigationChoice = 'navmesh';
  const navigationText = choiceText(brief.navigation);
  const navigationExplicit = brief.navigation !== undefined;
  if (navigationText !== null) {
    if (['navmesh', 'on', 'recast', 'enabled'].includes(navigationText)) navigation = 'navmesh';
    else if (['off', 'mati', 'none', 'disabled'].includes(navigationText)) navigation = 'off';
    else warnings.push(`Navigation option '${navigationText}' is not recognized (use 'navmesh' or 'off'/'mati'); the Recast navmesh stays on.`);
  } else if (navigationExplicit) {
    warnings.push("Navigation option was present but empty/unrecognized (use 'navmesh' or 'off'/'mati'); the Recast navmesh stays on.");
  }
  if (physicsExplicit && physics === 'jolt') {
    planLines.push('Physics: Jolt Physics (built-in Godot module, physics/3d/physics_engine="Jolt Physics"), as selected in the brief.');
  } else if (physics === 'godot') {
    planLines.push('Physics: Godot Physics (physics/3d/physics_engine="Godot Physics"), as selected in the brief instead of the Jolt default.');
  } else if (physics === 'off') {
    planLines.push('Physics: mati/off as selected in the brief — Godot has no global physics-off switch, so project.godot selects Godot Physics with 3d/default_gravity=0.0; RigidBody gravity is off but kinematic CharacterBody collision still applies.');
  }
  if (navigationExplicit && navigation === 'navmesh') {
    planLines.push('Navigation: Recast navmesh on (built into NavigationServer3D), as selected in the brief.');
  } else if (navigation === 'off') {
    planLines.push('Navigation: navmesh mati/off as selected in the brief — no NavigationRegion3D bake is generated and bots/minions use direct steering instead of NavigationAgent3D pathing.');
  }
  return {
    physics,
    physicsExplicit,
    navigation,
    navigationExplicit,
    engineName: physics === 'jolt' ? JOLT_PHYSICS_ENGINE_NAME : GODOT_PHYSICS_ENGINE_NAME,
    gravityZero: physics === 'off',
    planLines,
    warnings,
  };
}

export type PhysicsEngineDetection = {
  /** Engine name as written, or null when the setting is absent. */
  declared: string | null;
  /** Engine Godot will actually run. Absent setting = Godot Physics. */
  effective: string;
  /** Honest label for reports/UI; never claims Jolt when it is not set. */
  label: string;
  degraded: boolean;
};

export function detectPhysicsEngine(projectText: string): PhysicsEngineDetection {
  const match = projectText.match(/^[ \t]*3d\/physics_engine[ \t]*=[ \t]*"([^"]*)"/m);
  if (!match) {
    return {
      declared: null,
      effective: GODOT_PHYSICS_ENGINE_NAME,
      label: 'Godot Physics (default; Jolt not selected)',
      degraded: true,
    };
  }
  const declared = match[1];
  if (declared === JOLT_PHYSICS_ENGINE_NAME) {
    return { declared, effective: declared, label: 'Jolt Physics (built-in module)', degraded: false };
  }
  if (declared === GODOT_PHYSICS_ENGINE_NAME || declared === 'DEFAULT') {
    const gravityZero = /^[ \t]*3d\/default_gravity[ \t]*=[ \t]*0(?:\.0+)?[ \t]*$/m.test(projectText);
    return {
      declared,
      effective: GODOT_PHYSICS_ENGINE_NAME,
      label: gravityZero
        ? 'Physics off/mati (Godot Physics with 3d/default_gravity=0.0; kinematic collision still applies)'
        : 'Godot Physics (explicit)',
      degraded: true,
    };
  }
  return {
    declared,
    effective: declared,
    label: `Unknown physics engine "${declared}" (Godot will fall back or fail; not Jolt)`,
    degraded: true,
  };
}

/**
 * Idempotently set physics/3d/physics_engine in project.godot text:
 * replaces an existing line, inserts into an existing [physics] section,
 * or appends the section. Pure text transform; the caller owns the write
 * (execution gate / transaction) as with every other project mutation.
 */
export function applyPhysicsEngineToProjectText(
  projectText: string,
  engine: string = JOLT_PHYSICS_ENGINE_NAME,
): string {
  const line = `3d/physics_engine=${JSON.stringify(engine)}`;
  if (/^[ \t]*3d\/physics_engine[ \t]*=.*$/m.test(projectText)) {
    return projectText.replace(/^[ \t]*3d\/physics_engine[ \t]*=.*$/m, line);
  }
  if (/^\[physics\]\s*$/m.test(projectText)) {
    return projectText.replace(/^\[physics\]\s*$/m, `[physics]\n\n${line}`);
  }
  const separator = projectText.endsWith('\n') ? '\n' : '\n\n';
  return `${projectText}${separator}${physicsProjectSettingsSection(engine)}`;
}

/**
 * GDScript drop-in for the scaffold's _build_nav_region(): bakes a real
 * Recast navmesh from StaticBody3D colliders in the "navmesh_source"
 * group (structures/floors opt in with add_to_group), so bots path around
 * turrets/walls instead of through them. Falls back to the previous
 * hand-authored quad with a labeled warning when the bake is empty, so a
 * missing group degrades visibly instead of silently breaking pathing.
 * Baking is synchronous and one-off at world build; keep source geometry
 * bounded (arena-scale) on phones.
 */
export const NAVMESH_BAKE_GD = `func _build_nav_region() -> void:
    var floor_body := StaticBody3D.new()
    floor_body.name = "NavFloor"
    floor_body.collision_layer = 8 # inert layer: nothing masks it, but layer 0 is skipped by the bake parser
    floor_body.collision_mask = 0
    floor_body.add_to_group("${NAVMESH_SOURCE_GROUP}")
    var floor_collision := CollisionShape3D.new()
    floor_collision.name = "Collision"
    var floor_shape := BoxShape3D.new()
    floor_shape.size = Vector3(116, 1, 116)
    floor_collision.shape = floor_shape
    floor_collision.position = Vector3(0, -0.5, 0)
    floor_body.add_child(floor_collision)
    add_child(floor_body)
    var region := NavigationRegion3D.new()
    region.name = "NavRegion"
    var navmesh := NavigationMesh.new()
    navmesh.geometry_parsed_geometry_type = NavigationMesh.PARSED_GEOMETRY_STATIC_COLLIDERS
    navmesh.geometry_source_geometry_mode = NavigationMesh.SOURCE_GEOMETRY_GROUPS_WITH_CHILDREN
    navmesh.geometry_source_group_name = "${NAVMESH_SOURCE_GROUP}"
    navmesh.cell_size = 0.25
    navmesh.cell_height = 0.25
    navmesh.agent_radius = 0.6
    navmesh.agent_height = 1.9
    navmesh.agent_max_climb = 0.5
    navmesh.agent_max_slope = 45.0
    region.navigation_mesh = navmesh
    add_child(region)
    region.bake_navigation_mesh(false)
    if navmesh.get_polygon_count() == 0:
        # Degraded: no "${NAVMESH_SOURCE_GROUP}" colliders to bake from.
        # Flat quad keeps NavigationAgent3D pathing alive but ignores
        # obstacles; label it instead of pretending it is a baked mesh.
        push_warning("NavRegion: Recast bake empty, using flat fallback quad (obstacles ignored)")
        navmesh.vertices = PackedVector3Array([
            Vector3(-58, 0.5, -58), Vector3(58, 0.5, -58),
            Vector3(58, 0.5, 58), Vector3(-58, 0.5, 58)])
        navmesh.add_polygon(PackedInt32Array([0, 1, 2]))
        navmesh.add_polygon(PackedInt32Array([0, 2, 3]))
        region.navigation_mesh = navmesh
    else:
        print("NavRegion: Recast bake polygons=", navmesh.get_polygon_count(),
            " vertices=", navmesh.get_vertices().size())
`;
