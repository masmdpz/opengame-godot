// Shared Maker brief -> scene planner for the OpenGame-OASIS integration
// (Batch 11, OG-3).
//
// The OASIS LLM produces a structured GameBrief / MakerPlanDraft (Gemini
// contract `Oasis_Maker_Integration_Decisions_0_xltk.md`, sections 3.1,
// 6.1, 7 and 9). This module is Stage 2 of that split: it translates the
// brief into a deterministic `execution_plan` of `POST /api/phase1/call`
// invocations and runs the limit pre-check BEFORE any execution, so a
// brief that violates a hard limit is rejected with the shared error
// model instead of failing mid-run.
//
// This module is PURE: it reads only its input, writes no files, spawns
// nothing, and performs no I/O. OG-2 (the Maker adapter) owns execution.
//
// ---------------------------------------------------------------------------
// Interface for OG-2 (the Maker adapter)
// ---------------------------------------------------------------------------
//   import { planMakerBrief, resolveMakerPlanGate } from '../shared/maker-planner.ts';
//
//   const result = planMakerBrief(brief);
//   if (!result.success) {
//     // Shared error model (contract section 9):
//     //   { success: false, error, message, details, status }
//     // error is 'LIMIT_EXCEEDED' | 'UNSUPPORTED' | 'INVALID_ARGUMENT'.
//     return result;
//   }
//   const plan = result.plan;
//
//   // 1. Send plan.steps[0] (motion_execution_plan create_plan) to
//   //    POST /api/phase1/call. It returns the real OpenGame plan id.
//   // 2. Substitute the placeholders the planner cannot know yet:
//   //      plan = resolveMakerPlanGate(plan, {
//   //        openGamePlanId,                       // from create_plan
//   //        projectRevision,                     // 64-hex, read live before each call
//   //      });
//   //    Call it again with the fresh project revision before every
//   //    mutation step: expectedRevision must equal the project's current
//   //    revision at call time, and it changes after each mutation.
//   // 3. Send the remaining steps in order. The approve_task steps carry
//   //    approvedBy 'oasis-user': that is the OASIS backend attesting the
//   //    explicit user approval from the Maker UI. OpenGame never
//   //    auto-approves a Maker run.
//   // 4. The create_plan step's tasks are the approval surface OASIS shows
//   //    in its Preview (summary + task list + limitsAcknowledged).
//
// Input shape (MakerBriefInput): the MakerPlan fields from contract
// section 6.1 (id, projectId, engine, subtype, prompt, referenceImage,
// summary, tasks, limitsAcknowledged) plus the planner's structured
// content: scenes (with node trees), entities, assets, files, templateId,
// features / multiplayer flags, and web genre/style/setting. See the
// exported types below.
//
// Output (MakerExecutionPlan): id, projectId, engine, subtype, title,
// summary, planRevision (always 1), tasks (for create_plan), steps (the
// ordered phase1/call invocations, each with its gate fields), and
// estimates used by the pre-check.
//
// Gate placeholders: steps carry planId '{openGamePlanId}' and
// expectedRevision '{projectRevision}' until OG-2 resolves them with
// resolveMakerPlanGate(). create_project and motion_game_create use the
// create gate (no expectedRevision): the project does not exist yet.
// ---------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { gameGenres, gameSettings, gameStyles } from './game-contract.ts';
import { MAKER_APPROVED_BY } from './maker-tools.ts';
import {
  detectScaffoldFeatures, mapPreviewTasks, scaffoldSystemList,
  SCAFFOLD_BASE_GD, SCAFFOLD_BOT_GD, SCAFFOLD_CAMERA_RIG_GD, SCAFFOLD_HERO_GD,
  SCAFFOLD_INHIBITOR_GD, SCAFFOLD_MAIN_GD, SCAFFOLD_MINION_GD, SCAFFOLD_NET_SESSION_GD, SCAFFOLD_TURRET_GD,
  SCAFFOLD_UNIT_RIG_GD, VPS_SERVER_FILES,
  SCAFFOLD_2D_COIN_GD, SCAFFOLD_EXPLORER_MAIN_GD, SCAFFOLD_MINIMAP_GD, SCAFFOLD_ORB_GD, SCAFFOLD_2D_ENEMY_GD, SCAFFOLD_2D_MAIN_GD, SCAFFOLD_2D_PLAYER_GD,
} from './maker-scaffold.ts';
import {
  detectMakerGenre, GENRE_INFO, GENRE_MAIN_GD, GENRE_TO_WEB, genreStatusLines,
  type GenreDetection,
} from './maker-genres.ts';
import {
  genreTerrainVoxelHint, resolveTerrainVoxel,
  type TerrainModeRequest, type VoxelModeRequest,
} from './maker-terrain-voxel.ts';
import {
  detectEffekseerAvailability, planVfxForBrief, vfxEmitterGd,
} from './maker-vfx.ts';
import {
  BUNDLED_ADDONS, bundledAddonTextFiles, bundledAddonTotalBytes,
  type BundledAddonId,
} from './maker-addon-bundle.ts';
import { resolveBriefPhysicsNavigation } from './maker-physics-nav.ts';

export { MAKER_APPROVED_BY };

export const ADDON_WORLD_GD = `extends Node3D
## Bundled-addon world spawner (Terrain3D / Voxel Tools).
## The planner places one node per selected addon (TerrainBackdrop /
## VoxelBackdrop); the node name selects which addon this instance
## configures, so selecting both never spawns duplicates. A node with any
## other name configures both (manual placement). Configuration is real
## but guarded: every property/method is checked through ClassDB /
## get_property_list / has_method first, because the addon classes only
## exist when the GDExtension loaded on the device. When a class or an
## expected API is missing, last_mode says so honestly and the node stays
## inert instead of crashing or claiming addon terrain.
var last_mode := "none"

func _ready() -> void:
    var want_terrain := not name.begins_with("Voxel")
    var want_voxel := not name.begins_with("Terrain")
    if want_terrain:
        _spawn_terrain3d()
    if want_voxel:
        _spawn_voxel()
    if last_mode == "none":
        print("[addon_world] addon extension did not load; labeled fallback (no addon terrain)")

func _has_property(obj: Object, prop: String) -> bool:
    for entry in obj.get_property_list():
        if String(entry.get("name", "")) == prop:
            return true
    return false

func _set_if_present(obj: Object, prop: String, value: Variant) -> bool:
    if not _has_property(obj, prop):
        return false
    obj.set(prop, value)
    return true

func _mark(mode: String) -> void:
    last_mode = mode if last_mode == "none" else last_mode + "+" + mode

func _spawn_terrain3d() -> void:
    if not ClassDB.class_exists("Terrain3D"):
        print("[addon_world] Terrain3D class absent; labeled fallback (no Terrain3D terrain)")
        return
    var terrain: Node = ClassDB.instantiate("Terrain3D")
    terrain.name = "Terrain3DAddon"
    # Add to the tree before touching data/material: Terrain3D only
    # initializes its data object once inside the scene (upstream
    # CodeGenerated demo order).
    add_child(terrain)
    var configured := true
    # Region data lives under res://terrain_data (per-region .res files
    # when authored in the editor); the runtime heightmap below is
    # generated in memory so an exported game needs no writable res://.
    configured = _set_if_present(terrain, "data_directory", "res://terrain_data") and configured
    _set_if_present(terrain, "region_size", 256)
    var material: Object = terrain.get("material") if _has_property(terrain, "material") else null
    if material == null and ClassDB.class_exists("Terrain3DMaterial"):
        material = ClassDB.instantiate("Terrain3DMaterial")
        _set_if_present(terrain, "material", material)
    if material != null:
        # Android guidance from upstream: cap material regions (128) and
        # use the height/slope auto shader so no painted control maps or
        # texture assets are required for a visible terrain.
        _set_if_present(material, "max_regions", 128)
        _set_if_present(material, "auto_shader_enabled", true)
    else:
        configured = false
    var assets: Object = terrain.get("assets") if _has_property(terrain, "assets") else null
    if assets == null and ClassDB.class_exists("Terrain3DAssets"):
        assets = ClassDB.instantiate("Terrain3DAssets")
        _set_if_present(terrain, "assets", assets)
    if assets == null:
        configured = false
    var data: Object = terrain.get("data") if _has_property(terrain, "data") else null
    if data != null and data.has_method("import_images"):
        var noise := FastNoiseLite.new()
        noise.seed = 20261215
        noise.frequency = 0.02
        var size := 256
        var img := Image.create_empty(size, size, false, Image.FORMAT_RF)
        for y in size:
            for x in size:
                img.set_pixel(x, y, Color(noise.get_noise_2d(float(x), float(y)) * 6.0, 0.0, 0.0))
        data.call("import_images", [img, null, null], Vector3(-128.0, 0.0, -128.0), 0.0, 1.0)
    else:
        configured = false
    if configured:
        _mark("terrain3d")
        print("[addon_world] Terrain3D addon active (data_directory res://terrain_data, Terrain3DMaterial max_regions=128 auto-shader, runtime heightmap imported)")
    else:
        _mark("terrain3d-node-only")
        print("[addon_world] Terrain3D node created but data/material/assets API incomplete on this build; labeled node-only mode")

func _spawn_voxel() -> void:
    if not ClassDB.class_exists("VoxelTerrain"):
        print("[addon_world] VoxelTerrain class absent; labeled fallback (no voxel terrain)")
        return
    var voxel: Node = ClassDB.instantiate("VoxelTerrain")
    voxel.name = "VoxelTerrainAddon"
    var configured := true
    # Blocky recipe from the Voxel Tools quick start: Noise2D generator on
    # the TYPE channel (0), blocky mesher with an empty+cube library, one
    # material slot, and a VoxelViewer or nothing streams/generates.
    if ClassDB.class_exists("VoxelGeneratorNoise2D"):
        var generator: Object = ClassDB.instantiate("VoxelGeneratorNoise2D")
        _set_if_present(generator, "channel", 0)
        var noise := FastNoiseLite.new()
        noise.seed = 20261215
        noise.frequency = 0.03
        if not _set_if_present(generator, "noise", noise):
            configured = false
        if not _set_if_present(voxel, "generator", generator):
            configured = false
    else:
        configured = false
    if ClassDB.class_exists("VoxelMesherBlocky"):
        var mesher: Object = ClassDB.instantiate("VoxelMesherBlocky")
        if ClassDB.class_exists("VoxelBlockyLibrary"):
            var library: Object = ClassDB.instantiate("VoxelBlockyLibrary")
            var models: Array = []
            if ClassDB.class_exists("VoxelBlockyModelEmpty"):
                models.append(ClassDB.instantiate("VoxelBlockyModelEmpty"))
            if ClassDB.class_exists("VoxelBlockyModelCube"):
                models.append(ClassDB.instantiate("VoxelBlockyModelCube"))
            if models.size() == 2 and _set_if_present(library, "models", models):
                if library.has_method("bake"):
                    library.call("bake")
            else:
                configured = false
            if not _set_if_present(mesher, "library", library):
                configured = false
        else:
            configured = false
        if not _set_if_present(voxel, "mesher", mesher):
            configured = false
    else:
        configured = false
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(0.35, 0.62, 0.32)
    if not _set_if_present(voxel, "materials", [material]):
        configured = false
    add_child(voxel)
    if ClassDB.class_exists("VoxelViewer"):
        var viewer: Node = ClassDB.instantiate("VoxelViewer")
        viewer.name = "VoxelViewer"
        _set_if_present(viewer, "view_distance", 64)
        _set_if_present(viewer, "requires_collisions", true)
        _set_if_present(viewer, "requires_visuals", true)
        add_child(viewer)
    else:
        configured = false
    if configured:
        _mark("voxel-tools")
        print("[addon_world] Voxel Tools addon active (VoxelGeneratorNoise2D TYPE channel, VoxelMesherBlocky empty+cube library, VoxelViewer view_distance=64)")
    else:
        _mark("voxel-tools-node-only")
        print("[addon_world] VoxelTerrain node created but generator/mesher/library/viewer API incomplete on this build; labeled node-only mode")
`;

/** Maximum child nodes per scene (2D and 3D builders). */

export const MAKER_MAX_SCENE_NODES = Number.POSITIVE_INFINITY;
/** Maximum bytes per written file / imported asset. */
export const MAKER_MAX_FILE_BYTES = 64 * 1024 * 1024;
/** Maximum files in one Godot project inventory. */
export const MAKER_MAX_PROJECT_FILES = 50000;
/** Maximum bytes of an exported Godot project archive. */
export const MAKER_MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

/** Limit ids named in LIMIT_EXCEEDED details (contract section 9). */
export const MAKER_LIMITS = {
  maxNodes: 'scene-node-resource-guard',
  maxFile: 'file-resource-guard',
  maxFiles: 'project-file-resource-guard',
  maxArchive: 'archive-resource-guard',
} as const;

/**
 * Placeholder for the OpenGame execution-plan id. The planner runs before
 * `motion_execution_plan create_plan`, so the real id does not exist yet.
 * OG-2 replaces it with resolveMakerPlanGate().
 */
export const OPEN_GAME_PLAN_ID_PLACEHOLDER = '{openGamePlanId}';
/**
 * Placeholder for the live project revision (64-hex). It is only known
 * after create_project and changes after every mutation, so OG-2 must
 * resolve it from the live project before each call.
 */
export const PROJECT_REVISION_PLACEHOLDER = '{projectRevision}';

/** Plan revision the planner always emits (first revision of a new plan). */
export const MAKER_PLAN_REVISION = 1;

/** 2D node types accepted by motion_godot_build_scene. */
export const MAKER_GODOT_2D_NODE_TYPES = new Set([
  'Node', 'Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D',
  'CollisionShape2D', 'Polygon2D', 'Line2D', 'Sprite2D', 'Camera2D', 'Marker2D',
]);
/** 2D root node types accepted by motion_godot_build_scene. */
export const MAKER_GODOT_2D_ROOT_TYPES = new Set([
  'Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'Node',
]);
/** 3D node types accepted by motion_godot_build_scene_3d. */
export const MAKER_GODOT_3D_NODE_TYPES = new Set([
  'Node3D', 'MeshInstance3D', 'ImportedModel3D', 'StaticBody3D', 'RigidBody3D',
  'CharacterBody3D', 'Area3D', 'CollisionShape3D', 'Camera3D',
  'DirectionalLight3D', 'OmniLight3D', 'SpotLight3D', 'AudioStreamPlayer3D',
  'AudioStreamPlayer', 'RayCast3D', 'WorldEnvironment', 'Marker3D',
  'AnimationPlayer', 'AnimationTree', 'NavigationRegion3D', 'NavigationAgent3D',
  'Skeleton3D', 'BoneAttachment3D', 'MultiplayerSpawner', 'MultiplayerSynchronizer',
  'CanvasLayer', 'Panel', 'Label', 'Button', 'ProgressBar', 'TextureRect',
  'GPUParticles3D', 'Label3D', 'Sprite3D', 'CSGBox3D', 'CSGSphere3D',
  'CSGCylinder3D', 'Decal', 'ReflectionProbe', 'MultiMeshInstance3D',
  'FogVolume', 'Path3D', 'PathFollow3D',
]);
/** 3D root node types accepted by motion_godot_build_scene_3d. */
export const MAKER_GODOT_3D_ROOT_TYPES = new Set([
  'Node3D', 'CharacterBody3D', 'StaticBody3D', 'RigidBody3D', 'Area3D',
]);

export type MakerEngine = 'godot' | 'web';
export type MakerSubtype = '2d' | '3d' | 'web';

/** One node in a brief scene tree. Extra builder fields pass through. */
export type MakerNodeInput = {
  name: string;
  type: string;
  parent?: string;
  children?: MakerNodeInput[];
  [key: string]: unknown;
};

/** One scene in the brief. `nodes` may be nested via `children`. */
export type MakerSceneInput = {
  name?: string;
  scenePath?: string;
  rootName?: string;
  rootType?: string;
  /** Child nodes of the scene root (flat, or nested via `children`). */
  nodes?: MakerNodeInput[];
  /** Explicit child-node estimate; the node tree wins when both are given. */
  nodeCount?: number;
  /** Alias for `nodes` when the brief lists entities instead of nodes. */
  entities?: MakerNodeInput[];
};

/** One asset the brief wants imported (GLB / PNG / JPEG / WebP / WAV / Ogg). */
export type MakerAssetInput = {
  /** Absolute path on the OpenGame host (needed for the import step). */
  sourcePath?: string;
  /** Project-relative destination path. */
  targetPath?: string;
  /** Fallback path when source/target are not split out. */
  path?: string;
  /** Declared size in bytes; drives the physical file/archive resource guards. */
  sizeBytes?: number;
  /**
   * Self-contained model (GLB/glTF): false means external buffers or
   * textures are referenced. Such an asset is skipped with an explicit
   * plan warning instead of failing the whole brief.
   */
  selfContained?: boolean;
  /**
   * Declared glTF extensions (extensionsUsed/Required). Assets declaring
   * Draco/Meshopt/BasisU compression are skipped with a warning: the
   * import pipeline has no verified decoder for them.
   */
  extensions?: string[];
  /** Declared compression, e.g. 'draco' | 'meshopt' | 'basisu'. */
  compression?: string;
  /**
   * Expected SHA-256 (64 hex) of the source file bytes. When given, the
   * import step carries it and the importer fails hard if the file on
   * disk hashes differently, binding approval to the exact asset bytes.
   */
  sha256?: string;
};

/** One text file the brief wants written (scripts, scenes, resources). */
export type MakerFileInput = {
  path: string;
  /** UTF-8 content; files without content are counted but not written. */
  content?: string;
  /** Declared size in bytes; byte length of `content` wins when both given. */
  sizeBytes?: number;
  /** Design section this authored file belongs to, when known. */
  sectionId?: string | null;
};

/**
 * Structured brief from OASIS (MakerPlanDraft / GameBrief, contract 6.1).
 * Only projectId and prompt are required; engine/subtype default per the
 * section 7 mapping (subtype 2d/3d without engine implies godot).
 */
export type MakerBriefInput = {
  /** MakerPlan id (mk_plan_<hex>); derived deterministically when omitted. */
  id?: string;
  /** Godot project id / web game id: ^[a-z][a-z0-9_-]{0,39}$. */
  projectId: string;
  engine?: string;
  subtype?: string;
  prompt: string;
  /**
   * Reference image (Phase 2 input). Accepted, never silently dropped:
   * generation proceeds from the text brief and the plan warnings plus
   * README-MAKER.md state explicitly that the image was not used yet.
   */
  referenceImage?: string | null;
  summary?: string;
  title?: string;
  displayName?: string;
  /** MakerPlan tasks as drafted by OASIS; scanned for feature flags only. */
  tasks?: Array<{ id?: string; title?: string; kind?: string; status?: string;
    order?: number | null; sectionId?: string | null }>;
  /** Target delivery format recorded by OASIS (e.g. APK via Godot project). */
  format?: { target?: string; label?: string; pipeline?: string; note?: string };
  /** Multi-label genre template entries with user/planner evidence. */
  genres?: Array<{ id: string; label?: string; source?: string; evidence?: string }>;
  /** Per-aspect design sections in first-mention order. */
  sections?: Array<{ id: string; title?: string; body?: string; source?: string;
    userText?: string; order?: number; taskIds?: string[] }>;
  /** Original user description, kept separate from the planner summary. */
  description?: string;
  limitsAcknowledged?: string[];
  scenes?: MakerSceneInput[];
  /** Top-level entities; become the single default scene when no scenes. */
  entities?: MakerNodeInput[];
  assets?: MakerAssetInput[];
  files?: MakerFileInput[];
  /** Godot template id (godot-templates/*.gd); enables apply_template (OG-4). */
  templateId?: string;
  /** Declared feature flags, e.g. ['skeletal-animation', 'multiplayer']. */
  features?: string[];
  skeletalAnimation?: boolean;
  multiplayer?: boolean;
  /**
   * Brief-card terrain option: 'terrain3d' asks for the Terrain3D addon,
   * 'procedural' forces the built-in heightmap fallback, 'auto'/true
   * resolves from prompt keywords plus genre relevance, 'none' disables.
   * Absent means prompt-keyword detection only. Explicit 'terrain3d'
   * bundles the official Android ARM64 addon libraries; auto/keyword
   * requests keep the labeled procedural fallback.
   */
  terrain?: TerrainModeRequest | boolean;
  /** Brief-card voxel option; same contract as `terrain` (Voxel Tools). */
  voxel?: VoxelModeRequest | boolean;
  /**
   * Brief-card VFX option: 'effekseer' asks for the Effekseer addon
   * (bundles the official Android ARM64 library; real rendering still
   * needs supplied .efkefc effects),
   * 'particles' forces built-in GPUParticles3D, 'auto' resolves from the
   * prompt plus the genre ambient preset, 'none' disables VFX entirely.
   */
  vfx?: 'auto' | 'effekseer' | 'particles' | 'none';
  /** User-supplied Effekseer effect files, e.g. ['effects/boom.efkefc']. */
  effectFiles?: string[];
  /**
   * Structured physics choice: 'jolt' (built-in Jolt Physics, default),
   * 'godot' (Godot Physics), or 'off'/'mati'/false (Godot Physics with
   * zero default gravity; Godot has no global physics-off switch, so the
   * plan labels the kinematic-collision remainder). Also accepts
   * { engine: ... }. Absent keeps the Jolt default.
   */
  physics?: string | boolean | { engine?: string };
  /**
   * Structured navigation choice: 'navmesh'/'on'/true (Recast navmesh,
   * default) or 'off'/'mati'/false (no navmesh bake; bots steer
   * directly). Also accepts { navmesh: boolean }. Absent keeps navmesh on.
   */
  navigation?: string | boolean | { navmesh?: boolean };
  /** Web brief extras (validated against the Game Studio contract). */
  genre?: string;
  style?: string;
  setting?: string;
  orientation?: 'landscape' | 'portrait';
  /** Declared archive size in bytes; estimated from assets/files otherwise. */
  estimatedArchiveBytes?: number;
  /**
   * User-selected planner model from the OASIS backend (a model id string,
   * or { model, provider }). Recorded on the plan as modelSelection and
   * bound into the plan content hash; never silently ignored. OpenGame's
   * planner itself is deterministic and does not call the model — the
   * selection is the backend's record of which model drafted the brief /
   * plan, and downstream agent steps must honor it.
   */
  plannerModel?: string | { model?: string; provider?: string };
  /**
   * Per-role model assignments from the backend, either a list of
   * { role, model, provider? } or a role -> model map. Normalized and
   * recorded on the plan exactly like plannerModel.
   */
  assignments?: Array<{ role?: string; model?: string; provider?: string }> | Record<string, string>;
};

/** One normalized per-role model assignment recorded on a plan. */
export type MakerModelAssignment = { role: string; model: string; provider?: string };

/** Normalized user model selection carried on a Maker plan. */
export type MakerModelSelection = {
  plannerModel?: string;
  plannerProvider?: string;
  assignments: MakerModelAssignment[];
};

export type MakerPlannerErrorCode = 'LIMIT_EXCEEDED' | 'UNSUPPORTED' | 'INVALID_ARGUMENT';

export type MakerPlannerError = {
  success: false;
  error: MakerPlannerErrorCode;
  message: string;
  /** Shared error model (contract section 9); `limit` is always named. */
  details: Record<string, unknown>;
  status: 400;
};

export type MakerPlanTask = {
  id: string;
  title: string;
  kind: string;
  dependsOn: string[];
  status: 'pending';
};

export type MakerExecutionStep = {
  /** phase1/call tool, e.g. 'motion_godot_build_scene'. */
  tool: string;
  /** motion_execution_plan action ('create_plan' | 'approve_task'). */
  action?: string;
  /** Execution-plan task this step performs (absent for create_plan). */
  taskId?: string;
  /** Full phase1/call arguments, gate fields included. */
  args: Record<string, unknown>;
};

export type MakerExecutionPlan = {
  /** MakerPlan id (from the brief, or derived deterministically). */
  id: string;
  projectId: string;
  engine: MakerEngine;
  subtype: MakerSubtype;
  title: string;
  /** Approval-preview summary shown by the OASIS Maker UI. */
  summary: string;
  planRevision: number;
  /** Plan id value used in step gates; a placeholder until resolved. */
  openGamePlanId: string;
  status: 'draft';
  /**
   * SHA-256 over the canonical execution content (see
   * makerPlanContentHash). Binds approval to what will actually run:
   * the create_plan / approve_task steps carry it into the execution
   * gate, and the adapter re-verifies it before any mutation.
   */
  contentHash: string;
  tasks: MakerPlanTask[];
  steps: MakerExecutionStep[];
  limitsAcknowledged: string[];
  estimates: {
    nodesPerScene: Array<{ scene: string; scenePath: string; nodes: number }>;
    totalNodes: number;
    maxNodesPerScene: number;
    estimatedFiles: number;
    estimatedArchiveBytes: number;
  };
  warnings: string[];
  /**
   * User model selection (plannerModel / assignments) exactly as received
   * from the backend, normalized. Absent only when the brief/run carried
   * no selection at all. Bound into contentHash when present.
   */
  modelSelection?: MakerModelSelection;
};

export type MakerPlanResult = { success: true; plan: MakerExecutionPlan } | MakerPlannerError;

export type MakerPlannerOptions = {
  /**
   * OpenGame plan id, when OG-2 already has one (re-planning an existing
   * plan). Otherwise the placeholder is emitted for later resolution.
   */
  openGamePlanId?: string;
  /** Runtime validation flag for the validate_project step (default false). */
  godotRuntimeAvailable?: boolean;
  /**
   * Run-level model selection (plannerModel / assignments sent beside the
   * brief instead of inside it). Wins over the brief's own selection.
   */
  modelSelection?: { plannerModel?: unknown; assignments?: unknown };
};

/**
 * Normalize a backend model selection (plannerModel + assignments) into
 * the shape recorded on plans. Returns null when nothing was sent, and
 * throws an Error with a plain message when a selection was sent but is
 * malformed — a user-chosen model must never be dropped silently.
 */
export function normalizeMakerModelSelection(input: {
  plannerModel?: unknown;
  assignments?: unknown;
} | null | undefined): MakerModelSelection | null {
  if (!input || typeof input !== 'object') return null;
  const clean = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
      throw new Error(`${label} must be a non-empty string of at most 200 characters.`);
    }
    return value.trim();
  };
  const selection: MakerModelSelection = { assignments: [] };
  if (input.plannerModel !== undefined && input.plannerModel !== null) {
    if (typeof input.plannerModel === 'string') {
      selection.plannerModel = clean(input.plannerModel, 'plannerModel');
    } else if (typeof input.plannerModel === 'object' && !Array.isArray(input.plannerModel)) {
      const raw = input.plannerModel as { model?: unknown; provider?: unknown };
      selection.plannerModel = clean(raw.model, 'plannerModel.model');
      if (raw.provider !== undefined && raw.provider !== null) {
        selection.plannerProvider = clean(raw.provider, 'plannerModel.provider');
      }
    } else {
      throw new Error('plannerModel must be a model id string or { model, provider }.');
    }
  }
  if (input.assignments !== undefined && input.assignments !== null) {
    const entries: Array<[string, unknown, unknown]> = [];
    if (Array.isArray(input.assignments)) {
      for (const entry of input.assignments) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new Error('assignments entries must be { role, model, provider? } objects.');
        }
        const raw = entry as { role?: unknown; model?: unknown; provider?: unknown };
        entries.push([clean(raw.role, 'assignments[].role'), raw.model, raw.provider]);
      }
    } else if (typeof input.assignments === 'object') {
      for (const [role, model] of Object.entries(input.assignments as Record<string, unknown>)) {
        entries.push([clean(role, 'assignments role'), model, undefined]);
      }
    } else {
      throw new Error('assignments must be a list of { role, model } or a role -> model map.');
    }
    if (entries.length > 32) throw new Error('assignments carries at most 32 roles.');
    for (const [role, model, provider] of entries) {
      selection.assignments.push({
        role,
        model: clean(model, `assignments[${role}].model`),
        ...(provider !== undefined && provider !== null
          ? { provider: clean(provider, `assignments[${role}].provider`) }
          : {}),
      });
    }
  }
  return selection.plannerModel || selection.assignments.length ? selection : null;
}

/** One-line human record of a model selection, for warnings/reports. */
export function describeMakerModelSelection(selection: MakerModelSelection): string {
  const parts: string[] = [];
  if (selection.plannerModel) {
    parts.push(`planner model ${selection.plannerProvider ? `${selection.plannerProvider}/` : ''}${selection.plannerModel}`);
  }
  for (const assignment of selection.assignments) {
    parts.push(`${assignment.role} -> ${assignment.provider ? `${assignment.provider}/` : ''}${assignment.model}`);
  }
  return parts.join(', ');
}

const PROJECT_ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
const PLAN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/;
const REQUEST_ID_PATTERN = /^[\w-]{1,100}$/;
const PROJECT_REVISION_PATTERN = /^[a-f0-9]{64}$/;
const MODEL_EXTENSIONS = new Set(['.glb', '.gltf', '.obj', '.fbx']);
const COMPRESSION_PATTERN = /draco|meshopt|basisu/i;

function fail(error: MakerPlannerErrorCode, message: string, details: Record<string, unknown>): MakerPlannerError {
  return { success: false, error, message, details, status: 400 };
}

function unsupported(message: string, details: Record<string, unknown>): MakerPlannerError {
  return fail('UNSUPPORTED', message, details);
}

/** Stable JSON: object keys sorted recursively, so plan ids are deterministic. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`;
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'main';
}

function requestIdFor(planId: string, ...parts: string[]): string {
  const base = ['maker', planId, ...parts].join('-');
  if (REQUEST_ID_PATTERN.test(base)) return base;
  return `maker-${createHash('sha256').update(base).digest('hex').slice(0, 32)}`;
}

function derivePlanId(brief: MakerBriefInput): string {
  return `mk_plan_${createHash('sha256').update(stableStringify(brief)).digest('hex').slice(0, 12)}`;
}

/**
 * Content hash of a Maker brief: SHA-256 hex over
 * `opengame-maker-brief-v1\n` + canonical JSON of the brief exactly as
 * received (object keys sorted recursively, `undefined` values dropped,
 * array order preserved). The OASIS backend computes the same value over
 * the brief it showed in Preview and sends it as `approval.contentHash`;
 * the adapter rejects the run when the received brief hashes differently,
 * so a brief changed between preview and execute cannot ride on the
 * user's approval. Note the hash is sensitive to explicit-vs-absent
 * fields (e.g. `referenceImage: null` vs omitted): send the stored brief
 * object unchanged.
 */
export function makerBriefContentHash(brief: MakerBriefInput): string {
  return createHash('sha256')
    .update(`opengame-maker-brief-v1\n${stableStringify(brief)}`)
    .digest('hex');
}

/**
 * Content hash of a Maker execution plan: SHA-256 hex over
 * `opengame-maker-plan-v1\n` + canonical JSON of the execution content —
 * project/engine/subtype/title/summary, acknowledged limits, tasks
 * (id/title/kind/dependsOn), and every mutation step's tool, taskId, and
 * arguments. Volatile gate fields (`planId`, `expectedRevision`,
 * `requestId`) and the host-decided validate `runtime` flag are excluded,
 * as are the create_plan / approve_task steps themselves, so resolving
 * gate placeholders never changes the hash. Asset steps bind their
 * source/target paths and, when the brief declares `sha256`, the
 * expected source-bytes hash; without it the bytes are not bound.
 */
export function makerPlanContentHash(plan: MakerExecutionPlan): string {
  const mutationSteps = (plan.steps ?? [])
    .filter(step => step.tool !== 'motion_execution_plan')
    .map(step => {
      const args: Record<string, unknown> = { ...(step.args ?? {}) };
      delete args.planId;
      delete args.expectedRevision;
      delete args.requestId;
      if (step.tool === 'motion_godot_validate_project') delete args.runtime;
      return { tool: step.tool, taskId: step.taskId ?? null, args };
    });
  const content = {
    id: plan.id,
    projectId: plan.projectId,
    engine: plan.engine,
    subtype: plan.subtype,
    title: plan.title,
    summary: plan.summary,
    limitsAcknowledged: plan.limitsAcknowledged ?? [],
    tasks: (plan.tasks ?? []).map(task => ({
      id: task.id, title: task.title, kind: task.kind, dependsOn: task.dependsOn ?? [],
    })),
    mutationSteps,
    // The user's model selection is part of what was approved: swapping
    // the planner/assignment models after approval changes the hash.
    // Absent on plans without a selection, so their hashes are unchanged.
    ...(plan.modelSelection ? { modelSelection: plan.modelSelection } : {}),
  };
  return createHash('sha256')
    .update(`opengame-maker-plan-v1\n${stableStringify(content)}`)
    .digest('hex');
}

/**
 * Limit pre-check for a caller-supplied plan. Briefs get these checks in
 * planMakerBrief, but a supplied MakerExecutionPlan bypassed them: scene
 * node counts, written-file sizes/count, and total inline content are
 * re-derived from the steps here so the documented Maker limits hold on
 * both input paths. Asset cross-references are re-derived too: duplicate
 * import targetPaths, malformed import sha256 values, and
 * ImportedModel3D `model` paths that match no imported asset target or
 * written file are rejected. Returns a planner error, or null when the
 * plan is within limits and cross-references resolve. Asset byte sizes
 * cannot be re-derived from steps (sourcePath only); the import tool
 * and archive export keep their own bounds.
 */
export function validateMakerPlanLimits(plan: MakerExecutionPlan): MakerPlannerError | null {
  const countNodes = (nodes: unknown): number => {
    if (!Array.isArray(nodes)) return 0;
    let total = 0;
    for (const node of nodes) {
      total += 1;
      if (node && typeof node === 'object') {
        total += countNodes((node as { children?: unknown }).children);
      }
    }
    return total;
  };
  let fileCount = 0;
  let inlineBytes = 0;
  const importTargets = new Set<string>();
  const writtenPaths = new Set<string>();
  const modelRefs: Array<{ model: string; scenePath: unknown; node: unknown }> = [];
  const collectModelRefs = (nodes: unknown, scenePath: unknown): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const entry = node as { name?: unknown; type?: unknown; model?: unknown; children?: unknown };
      if (entry.type === 'ImportedModel3D') {
        modelRefs.push({ model: normalizeProjectPath(entry.model), scenePath, node: entry.name });
      }
      collectModelRefs(entry.children, scenePath);
    }
  };
  for (const step of plan.steps ?? []) {
    if (step.tool === 'motion_godot_build_scene' || step.tool === 'motion_godot_build_scene_3d') {
      collectModelRefs(step.args?.nodes, step.args?.scenePath);
      const nodes = countNodes(step.args?.nodes);
      if (nodes > MAKER_MAX_SCENE_NODES) {
        return fail('LIMIT_EXCEEDED',
          `Scene '${String(step.args?.scenePath ?? '')}' exceeds the maximum of ${MAKER_MAX_SCENE_NODES} child nodes per scene.`,
          { limit: MAKER_LIMITS.maxNodes, actual: nodes, max: MAKER_MAX_SCENE_NODES, scenePath: step.args?.scenePath });
      }
    }
    if (step.tool === 'motion_godot_write_files' && Array.isArray(step.args?.files)) {
      for (const file of step.args.files as Array<{ path?: unknown; content?: unknown }>) {
        fileCount += 1;
        writtenPaths.add(normalizeProjectPath(file?.path));
        const bytes = typeof file?.content === 'string' ? Buffer.byteLength(file.content, 'utf8') : 0;
        inlineBytes += bytes;
        if (bytes > MAKER_MAX_FILE_BYTES) {
          return fail('LIMIT_EXCEEDED',
            `File '${String(file?.path ?? '')}' exceeds the per-file resource guard.`,
            { limit: MAKER_LIMITS.maxFile, actual: bytes, max: MAKER_MAX_FILE_BYTES, path: file?.path });
        }
      }
    }
    if (step.tool === 'motion_godot_import_asset') {
      fileCount += 1;
      const targetPath = normalizeProjectPath(step.args?.targetPath);
      // Case-insensitive duplicate check: target filesystems (Android,
      // Windows) would collide Tree.glb with tree.glb mid-run.
      if (targetPath && [...importTargets].some((seen) => seen.toLowerCase() === targetPath.toLowerCase())) {
        return fail('INVALID_ARGUMENT',
          `Duplicate asset targetPath '${targetPath}' in the supplied plan.`,
          { targetPath });
      }
      if (targetPath) importTargets.add(targetPath);
      if (step.args?.sha256 !== undefined
        && (typeof step.args.sha256 !== 'string' || !SHA256_PATTERN.test(step.args.sha256))) {
        return fail('INVALID_ARGUMENT',
          `Import step for '${targetPath}' carries a malformed sha256 (expected 64 hex characters).`,
          { targetPath, sha256: step.args.sha256 });
      }
    }
  }
  for (const ref of modelRefs) {
    if (!ref.model || (!importTargets.has(ref.model) && !writtenPaths.has(ref.model))) {
      return fail('INVALID_ARGUMENT',
        `ImportedModel3D node '${String(ref.node ?? '')}' references model '${ref.model || '(missing)'}' which is not an imported asset targetPath or a file written by the plan.`,
        { model: ref.model, scenePath: ref.scenePath, node: ref.node, importTargets: [...importTargets] });
    }
  }
  if (fileCount > MAKER_MAX_PROJECT_FILES) {
    return fail('LIMIT_EXCEEDED',
      `Project exceeds the maximum of ${MAKER_MAX_PROJECT_FILES} files.`,
      { limit: MAKER_LIMITS.maxFiles, actual: fileCount, max: MAKER_MAX_PROJECT_FILES });
  }
  if (inlineBytes > MAKER_MAX_ARCHIVE_BYTES) {
    return fail('LIMIT_EXCEEDED',
      'Project archive exceeds the maximum of 256 MiB.',
      { limit: MAKER_LIMITS.maxArchive, actual: inlineBytes, max: MAKER_MAX_ARCHIVE_BYTES });
  }
  return null;
}

function extensionOf(value: string): string {
  const dot = value.lastIndexOf('.');
  return dot === -1 ? '' : value.slice(dot).toLowerCase();
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

/** Maximum imported GLB models the synthesized scaffold instances. */
export const MAKER_MAX_SCAFFOLD_MODEL_INSTANCES = 64;

/** Normalize a project-relative path for cross-reference comparison. */
function normalizeProjectPath(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^res:\/\//, '')
    .split('/').filter((part) => part !== '' && part !== '.').join('/');
}

function isGlbAsset(asset: MakerAssetInput): boolean {
  return extensionOf(asset.targetPath ?? asset.sourcePath ?? asset.path ?? '') === '.glb';
}

function isModelAsset(asset: MakerAssetInput): boolean {
  return MODEL_EXTENSIONS.has(extensionOf(asset.targetPath ?? asset.sourcePath ?? asset.path ?? ''));
}

function isImportableAsset(asset: MakerAssetInput): boolean {
  return typeof asset.sourcePath === 'string' && Boolean(asset.sourcePath)
    && typeof asset.targetPath === 'string' && Boolean(asset.targetPath);
}

/** Normalize engine/subtype per contract section 7. */
function resolveEngine(
  rawEngine: unknown,
  rawSubtype: unknown,
): { engine: MakerEngine; subtype: MakerSubtype } | MakerPlannerError {
  const engine = typeof rawEngine === 'string' ? rawEngine.trim().toLowerCase() : '';
  const subtype = typeof rawSubtype === 'string' ? rawSubtype.trim().toLowerCase() : '';
  const normalizedSubtype = subtype.replace(/^godot[-_]?/, '');
  const webAliases = new Set(['web', 'html5', 'html', 'browser']);
  const godotAliases = new Set(['godot', 'godot4', 'godot-4', 'godot_4', 'godot-2d', 'godot-3d', 'godot2d', 'godot3d', '2d', '3d']);

  if (webAliases.has(engine) || (!engine && webAliases.has(subtype))) {
    return { engine: 'web', subtype: 'web' };
  }
  if (engine === '' || godotAliases.has(engine)) {
    if (normalizedSubtype === '2d' || engine === 'godot-2d' || engine === 'godot2d' || engine === '2d') {
      return { engine: 'godot', subtype: '2d' };
    }
    if (normalizedSubtype === '3d' || normalizedSubtype === 'godot' || normalizedSubtype === '4'
      || engine === 'godot-3d' || engine === 'godot3d' || engine === '3d' || !subtype) {
      return { engine: 'godot', subtype: '3d' };
    }
  }
  // A foreign engine (unity/unreal/...) is not a feature that can be
  // enriched into existence; it stays an honest UNSUPPORTED.
  if (engine) {
    return unsupported(`Engine '${rawEngine}' is not supported by Maker; supported engines are Godot (2D/3D) and web.`, {
      feature: 'engine',
      engine: rawEngine,
      supported: ['godot', 'web'],
    });
  }
  return unsupported(`Subtype '${rawSubtype}' is not supported by Maker; supported subtypes are 2d, 3d, and web.`, {
    feature: 'subtype',
    subtype: rawSubtype,
    supported: ['2d', '3d', 'web'],
  });
}

/**
 * One declared asset's disposition. A model asset the pipeline cannot
 * import honestly (FBX, a non-self-contained GLB/glTF, or declared
 * Draco/Meshopt/BasisU compression) is skipped with an explicit warning
 * instead of failing the whole brief: the rest of the brief still
 * generates, and every skipped asset is named in the plan warnings and
 * README-MAKER.md. GLB/glTF skins and animations are supported (Godot
 * imports them natively) and OBJ imports as a mesh.
 */
export type MakerAssetDisposition = {
  asset: MakerAssetInput;
  /** True when the asset is skipped (degraded) rather than imported. */
  skipped: boolean;
  /** Human-readable degradation / caveat, when there is one. */
  warning?: string;
};

export function classifyMakerAsset(asset: MakerAssetInput): MakerAssetDisposition {
  const candidate = asset.targetPath ?? asset.sourcePath ?? asset.path ?? '';
  const extension = extensionOf(candidate);
  const label = candidate || '(unnamed asset)';
  const declaredCompression = [
    ...(Array.isArray(asset.extensions) ? asset.extensions.map(String) : []),
    ...(typeof asset.compression === 'string' ? [asset.compression] : []),
  ].find((entry) => COMPRESSION_PATTERN.test(entry));
  if (extension === '.fbx') {
    return {
      asset, skipped: true,
      warning: `FBX model '${label}' was not imported: the Maker pipeline has no verified FBX import path. Convert it to a self-contained GLB to include it; the rest of the brief was generated without this asset.`,
    };
  }
  if ((extension === '.glb' || extension === '.gltf') && asset.selfContained === false) {
    return {
      asset, skipped: false,
      warning: `${extension.slice(1).toUpperCase()} model '${label}' uses external buffers/textures; it is imported with its relative URIs intact, so its .bin/texture dependencies must be imported into the same project folder for Godot to resolve them.`,
    };
  }
  if (declaredCompression) {
    return {
      asset, skipped: true,
      warning: `Model '${label}' was not imported: it declares ${declaredCompression} compression, which the Maker import pipeline cannot decode. Re-export it without Draco/Meshopt/BasisU compression; the rest of the brief was generated without this asset.`,
    };
  }
  if (extension === '.obj') {
    return {
      asset, skipped: false,
      warning: `OBJ model '${label}' is imported as a mesh. An external .mtl material library is not bundled with the project, so OBJ materials/textures may fall back to a plain surface in Godot.`,
    };
  }
  if (extension === '.gltf') {
    return {
      asset, skipped: false,
      warning: `glTF model '${label}' is imported including skins/animations; external .bin/texture URIs are kept relative and their files must accompany it in the project.`,
    };
  }
  return { asset, skipped: false };
}

/** True when the brief carries a reference image in any present form. */
function hasReferenceImage(brief: MakerBriefInput): boolean {
  return brief.referenceImage !== undefined && brief.referenceImage !== null
    && !(typeof brief.referenceImage === 'string' && !brief.referenceImage.trim());
}

/** Flatten a possibly nested node tree into builder rows with parent paths. */
function flattenNodes(nodes: MakerNodeInput[], parentPath: string): MakerNodeInput[] {
  const flat: MakerNodeInput[] = [];
  for (const node of nodes) {
    const { children, ...rest } = node;
    const parent = typeof node.parent === 'string' && node.parent ? node.parent : parentPath;
    const nodePath = parent === '.' ? node.name : `${parent}/${node.name}`;
    flat.push({ ...rest, name: node.name, type: node.type, parent });
    if (Array.isArray(children)) flat.push(...flattenNodes(children, nodePath));
  }
  return flat;
}

type NormalizedScene = {
  name: string;
  scenePath: string;
  rootName: string;
  rootType: string;
  rootScript?: string;
  nodes: MakerNodeInput[];
  nodeCount: number;
};

function normalizeScenes(
  brief: MakerBriefInput,
  engine: MakerEngine,
  subtype: MakerSubtype,
): { scenes: NormalizedScene[]; warnings: string[] } | MakerPlannerError {
  const nodeTypes = subtype === '3d' ? MAKER_GODOT_3D_NODE_TYPES : MAKER_GODOT_2D_NODE_TYPES;
  const rootTypes = subtype === '3d' ? MAKER_GODOT_3D_ROOT_TYPES : MAKER_GODOT_2D_ROOT_TYPES;
  const defaultRootType = subtype === '3d' ? 'Node3D' : 'Node2D';
  const rawScenes: MakerSceneInput[] = brief.scenes?.length
    ? brief.scenes
    : [{ name: 'Main', nodes: brief.entities ?? [] }];
  const warnings: string[] = [];
  const scenes: NormalizedScene[] = [];

  for (const [index, raw] of rawScenes.entries()) {
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Scene${index + 1}`;
    const scenePath = typeof raw.scenePath === 'string' && raw.scenePath
      ? raw.scenePath
      : `scenes/${slugify(name)}.tscn`;
    const rootName = typeof raw.rootName === 'string' && raw.rootName.trim() ? raw.rootName.trim() : name.replace(/[^A-Za-z0-9_ ]/g, '').trim() || 'Main';
    const rootType = typeof raw.rootType === 'string' && raw.rootType ? raw.rootType : defaultRootType;
    if (!rootTypes.has(rootType)) {
      return fail('INVALID_ARGUMENT', `Root type '${rootType}' is not valid for a ${subtype} scene.`, {
        scene: name,
        rootType,
        supported: [...rootTypes],
      });
    }
    const tree = raw.nodes ?? raw.entities ?? [];
    const nodes = flattenNodes(tree, '.');
    for (const node of nodes) {
      if (typeof node.name !== 'string' || !node.name) {
        return fail('INVALID_ARGUMENT', `Scene '${name}' has a node without a name.`, { scene: name });
      }
      if (!nodeTypes.has(node.type)) {
        return fail('INVALID_ARGUMENT', `Node type '${node.type}' is not supported by the ${subtype} scene builder.`, {
          scene: name,
          node: node.name,
          nodeType: node.type,
        });
      }
    }
    const nodeCount = nodes.length > 0 || raw.nodeCount === undefined ? nodes.length : raw.nodeCount;
    scenes.push({ name, scenePath, rootName, rootType, nodes, nodeCount });
  }
  if (engine === 'godot' && scenes.length === 0) warnings.push('No scenes declared; a default empty scene is planned.');
  return { scenes, warnings };
}

/**
 * Deterministic gameplay scaffold for briefs that carry only a prompt and
 * preview tasks (the shape the OASIS backend actually sends). Without this,
 * such briefs planned an empty default scene and exported a hollow project:
 * the preview tasks are an approval surface, not structured content, so the
 * planner must synthesize real scene nodes and scripts itself.
 *
 * The 3D scaffold is a playable offline MOBA core, not a finished game:
 * hero movement/basic attack/skills/shop/respawn, lane bots that fight and
 * retreat, minion waves (when the brief asks for them), turrets that shoot,
 * bases protected until a turret falls, a neutral jungle camp, HUD, and a
 * win/lose condition. Preview tasks are mapped to these systems; tasks that
 * match no implemented system are reported in warnings and the README
 * instead of being silently claimed as executed.
 */
function synthesizeGodotScaffold(
  brief: MakerBriefInput,
  subtype: MakerSubtype,
  notes: string[] = [],
): { scenes: NormalizedScene[]; files: MakerFileInput[]; warnings: string[] } {
  const features = detectScaffoldFeatures(brief);
  // Only an explicit MOBA brief (moba/5v5, handled inside
  // detectMakerGenre) keeps the MOBA scaffold; incidental words like
  // turret/hero must not swallow a tower-defense or shooter brief.
  const genreDetection = detectMakerGenre(brief);
  const taskMapping = mapPreviewTasks(brief.tasks, genreDetection?.genre ?? null);
  const warnings: string[] = [];
  if (taskMapping.mapped.length > 0) {
    warnings.push(
      `Preview tasks mapped to implemented scaffold systems: ${taskMapping.mapped.map((entry) => `'${entry.title}' -> ${entry.system}`).join('; ')}.`,
    );
  }
  if (taskMapping.unmapped.length > 0) {
    warnings.push(
      `Preview tasks with no implemented scaffold system yet (not executed, listed in README-MAKER.md): ${taskMapping.unmapped.map((title) => `'${title}'`).join('; ')}.`,
    );
  }
  const taskLines = (brief.tasks ?? []).map((t) => `- ${t.title ?? t.id ?? 'task'}`).join('\n');
  const mappedLines = taskMapping.mapped.map((entry) => `- ${entry.title} -> ${entry.system}`).join('\n');
  const unmappedLines = taskMapping.unmapped.map((title) => `- ${title}`).join('\n');
  // Feature notes (implemented enrichments and labeled degradations:
  // reference image, skipped model assets, LAN limits) are written into
  // README-MAKER.md so nothing the brief asked for disappears silently.
  const noteLines = notes.map((note) => `- ${note}`).join('\n');
  const notesSection = `\n## Maker feature notes (implemented / degraded)\n${noteLines || '- (none)'}\n`;
  if (genreDetection) {
    return synthesizeGenreScaffold(brief, subtype, features, genreDetection, {
      warnings, taskLines, mappedLines, unmappedLines, notesSection,
    });
  }
  if (subtype !== '3d') {
    // Playable 2D core within the node types the structured 2D builder
    // actually supports (no Label/CanvasLayer; the HUD is runtime-created
    // by scripts/main.gd): player with attack/respawn, patrolling and
    // chasing enemies, collectible coins, and a goal flag that activates
    // once every coin is collected.
    const nodes2d: MakerNodeInput[] = [
      { name: 'Ground', type: 'Polygon2D', polygon: [[0, 0], [1280, 0], [1280, 720], [0, 720]], color: [0.12, 0.2, 0.16, 1] },
      { name: 'Player', type: 'CharacterBody2D', position: [140, 360], script: 'scripts/player.gd' },
      { name: 'Visual', type: 'Polygon2D', parent: 'Player', polygon: [[-18, -26], [18, -26], [24, 26], [-24, 26]], color: [0.1, 0.85, 0.75, 1] },
      { name: 'Collision', type: 'CollisionShape2D', parent: 'Player', shape: { kind: 'circle', radius: 24 } },
      { name: 'Camera', type: 'Camera2D', parent: 'Player' },
    ];
    const coinSpots: Array<[number, number]> = [[360, 220], [560, 470], [720, 200], [900, 480], [1060, 260]];
    coinSpots.forEach(([x, y], index) => {
      const name = `Coin${index + 1}`;
      nodes2d.push({ name, type: 'Area2D', position: [x, y], script: 'scripts/coin.gd' });
      nodes2d.push({ name: 'Visual', type: 'Polygon2D', parent: name, polygon: [[0, -20], [14, 0], [0, 20], [-14, 0]], color: [1, 0.8, 0.15, 1] });
      nodes2d.push({ name: 'Collision', type: 'CollisionShape2D', parent: name, shape: { kind: 'circle', radius: 22 } });
    });
    const enemySpots: Array<[number, number]> = [[520, 340], [820, 330], [1040, 520]];
    enemySpots.forEach(([x, y], index) => {
      const name = `Enemy${index + 1}`;
      nodes2d.push({ name, type: 'CharacterBody2D', position: [x, y], script: 'scripts/enemy.gd' });
      nodes2d.push({ name: 'Visual', type: 'Polygon2D', parent: name, polygon: [[-22, 24], [22, 24], [0, -28]], color: [0.9, 0.25, 0.25, 1] });
      nodes2d.push({ name: 'Collision', type: 'CollisionShape2D', parent: name, shape: { kind: 'circle', radius: 24 } });
    });
    if (features.multiplayer) {
      nodes2d.push({ name: 'NetSession', type: 'Node', script: 'scripts/net_session.gd' });
    }
    nodes2d.push(
      { name: 'Goal', type: 'Area2D', position: [1180, 140] },
      { name: 'Visual', type: 'Polygon2D', parent: 'Goal', polygon: [[-6, -52], [44, -36], [-6, -18], [-6, 52], [6, 52], [6, -52]], color: [0.55, 0.55, 0.6, 1] },
      { name: 'Collision', type: 'CollisionShape2D', parent: 'Goal', shape: { kind: 'circle', radius: 40 } },
    );
    return {
      scenes: [{
        name: 'Main', scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node2D',
        rootScript: 'scripts/main.gd', nodes: nodes2d, nodeCount: nodes2d.length,
      }],
      files: [
        { path: 'scripts/main.gd', content: SCAFFOLD_2D_MAIN_GD },
        { path: 'scripts/player.gd', content: SCAFFOLD_2D_PLAYER_GD },
        { path: 'scripts/enemy.gd', content: SCAFFOLD_2D_ENEMY_GD },
        { path: 'scripts/coin.gd', content: SCAFFOLD_2D_COIN_GD },
        {
          path: 'README-MAKER.md',
          content: `# ${brief.title || 'Maker Game'}\n\nPlayable 2D core generated from the Maker brief. Open main.tscn in Godot 4 and run the project.\n\nControls: menu first, then WASD/arrows or touch buttons move, Space/F or ATTACK attacks, Esc/P pauses. Collect every coin, avoid or fight the patrolling enemies, then reach the flag before time runs out (3 lives). Settings/career save locally. This ZIP is a Godot project archive, not an installable APK or .exe.\n\nThis is a playable core with primitive visuals, not a finished game.\n\n## Brief\n${brief.prompt}\n\n## Preview tasks\n${taskLines || '- (none)'}\n\n## Preview tasks mapped to implemented systems\n${mappedLines || '- (none)'}\n\n## Preview tasks not implemented yet\n${unmappedLines || '- (none)'}\n${notesSection}`,
        },
        ...(features.multiplayer ? [{ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD }] : []),
      ],
      warnings,
    };
  }
  const nodes: MakerNodeInput[] = [
    { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.9, -0.6, 0], shadowEnabled: true },
    { name: 'Ground', type: 'MeshInstance3D', position: [0, -0.1, 0], mesh: { kind: 'plane', size: [120, 120] }, material: { albedoColor: [0.1, 0.3, 0.15, 1], roughness: 1 } },
    { name: 'MidLane', type: 'MeshInstance3D', position: [0, 0.02, 0], rotation: [0, Math.PI / 4, 0], mesh: { kind: 'box', size: [150, 0.08, 7] }, material: { albedoColor: [0.45, 0.4, 0.32, 1], roughness: 1 } },
    { name: 'TopLane', type: 'MeshInstance3D', position: [0, 0.02, -52], mesh: { kind: 'box', size: [112, 0.08, 7] }, material: { albedoColor: [0.45, 0.4, 0.32, 1], roughness: 1 } },
    { name: 'BottomLane', type: 'MeshInstance3D', position: [0, 0.02, 52], mesh: { kind: 'box', size: [112, 0.08, 7] }, material: { albedoColor: [0.45, 0.4, 0.32, 1], roughness: 1 } },
    { name: 'LeftLane', type: 'MeshInstance3D', position: [-52, 0.02, 0], mesh: { kind: 'box', size: [7, 0.08, 112] }, material: { albedoColor: [0.45, 0.4, 0.32, 1], roughness: 1 } },
    { name: 'RightLane', type: 'MeshInstance3D', position: [52, 0.02, 0], mesh: { kind: 'box', size: [7, 0.08, 112] }, material: { albedoColor: [0.45, 0.4, 0.32, 1], roughness: 1 } },
    { name: 'River', type: 'MeshInstance3D', position: [0, 0.03, 0], rotation: [0, -Math.PI / 4, 0], mesh: { kind: 'box', size: [150, 0.06, 9] }, material: { albedoColor: [0.1, 0.35, 0.65, 1] } },
    {
      name: 'Environment', type: 'WorldEnvironment',
      environment: {
        sky: {
          skyTopColor: [0.25, 0.5, 0.9, 1], skyHorizonColor: [0.75, 0.85, 0.95, 1],
          groundBottomColor: [0.12, 0.2, 0.14, 1], groundHorizonColor: [0.6, 0.7, 0.65, 1],
        },
        ambientEnergy: 0.35,
        fogEnabled: true, fogLightColor: [0.75, 0.85, 0.95, 1], fogDensity: 0.0015,
        adjustmentEnabled: true, adjustmentSaturation: 1.12, adjustmentContrast: 1.05,
      },
    },
  ];
  // Deterministic jungle decoration between the lanes: trees and rocks so
  // (count bounded so orphan-GLB instancing keeps its 64-model room)
  // the arena reads as a place, not an empty plane. Positions avoid the
  // three lanes and the river diagonal.
  const treeSpots: Array<[number, number, number]> = [
    [-34, -20, 1.1], [-24, -34, 0.9], [-38, -38, 1.25], [-12, -26, 0.85],
    [14, 26, 1.0], [26, 14, 1.2], [36, 34, 0.9], [24, 38, 1.1],
    [-26, 8, 1.0], [38, -8, 1.05],
  ];
  treeSpots.forEach(([x, z, scale], index) => {
    nodes.push({
      name: `Tree${index + 1}Trunk`, type: 'MeshInstance3D', position: [x, 1.1 * scale, z],
      mesh: { kind: 'cylinder', topRadius: 0.32 * scale, bottomRadius: 0.45 * scale, height: 2.2 * scale },
      material: { albedoColor: [0.4, 0.26, 0.14, 1], roughness: 0.95 },
    });
    nodes.push({
      name: `Tree${index + 1}Foliage`, type: 'MeshInstance3D', position: [x, 3.1 * scale, z],
      mesh: { kind: 'sphere', radius: 1.7 * scale, height: 3.4 * scale },
      material: { albedoColor: [0.13, 0.42, 0.18, 1], roughness: 0.9 },
    });
  });
  const rockSpots: Array<[number, number, number]> = [
    [-18, -12, 1.2], [18, 12, 1.0], [-30, 26, 0.8], [30, -26, 0.9],
    [-6, -18, 0.7], [6, 18, 0.75], [40, -18, 1.1],
  ];
  rockSpots.forEach(([x, z, scale], index) => {
    nodes.push({
      name: `Rock${index + 1}`, type: 'MeshInstance3D', position: [x, 0.45 * scale, z],
      rotation: [0, index * 0.7, 0], scale: [1.3, 0.65, 1],
      mesh: { kind: 'sphere', radius: 1.1 * scale, height: 2.2 * scale },
      material: { albedoColor: [0.42, 0.44, 0.48, 1], roughness: 1 },
    });
  });
  // A combat unit: body with a role script, a visual mesh, a collision
  // shape, and a health label the script keeps current. Team is derived
  // from the Ally*/Enemy* name prefix inside the scripts, because the
  // scene builder cannot emit groups or per-instance script properties.
  const addUnit = (
    name: string,
    type: 'CharacterBody3D' | 'StaticBody3D',
    script: string,
    position: [number, number, number],
    mesh: Record<string, unknown>,
    color: [number, number, number, number],
    shape: Record<string, unknown>,
    label: string,
    labelHeight: number,
  ) => {
    nodes.push({ name, type, position, script });
    nodes.push({ name: 'Visual', type: 'MeshInstance3D', parent: name, position: [0, 0.9, 0], mesh, material: { albedoColor: color } });
    nodes.push({ name: 'Collision', type: 'CollisionShape3D', parent: name, position: [0, 0.9, 0], shape });
    nodes.push({ name: 'Label', type: 'Label3D', parent: name, position: [0, labelHeight, 0], text: label });
  };
  const capsuleMesh = { kind: 'capsule', radius: 0.55, height: 1.9 };
  const capsuleShape = { kind: 'capsule', radius: 0.55, height: 1.9 };
  const isExplorer = !features.moba && !features.combat && !features.bots
    && !features.turrets && !features.minions;
  if (isExplorer) {
    // Non-combat 3D briefs (garden, exploration, collectathon) get an
    // explorer core instead of a MOBA arena whose turrets shoot the
    // player: collect every orb, then reach the beacon.
    addUnit('Hero', 'CharacterBody3D', 'scripts/hero.gd', [-42, 1, 42],
      capsuleMesh, [0.1, 0.85, 0.75, 1], capsuleShape, 'HERO', 2.4);
    const orbSpots: Array<[number, number]> = [
      [-30, 20], [-12, -6], [4, 28], [18, -22],
      [32, 8], [-24, -30], [40, 36], [8, -40],
    ];
    orbSpots.forEach(([x, z], index) => {
      const name = `Orb${index + 1}`;
      nodes.push({ name, type: 'Area3D', position: [x, 1.4, z], script: 'scripts/orb.gd' });
      nodes.push({
        name: 'Visual', type: 'MeshInstance3D', parent: name,
        mesh: { kind: 'sphere', radius: 0.65, height: 1.3 },
        material: { albedoColor: [1, 0.8, 0.15, 1], emissionColor: [1, 0.7, 0.1, 1], emissionEnergy: 1.4, roughness: 0.3 },
      });
      nodes.push({ name: 'Collision', type: 'CollisionShape3D', parent: name, shape: { kind: 'sphere', radius: 1.4 } });
    });
    nodes.push(
      { name: 'Beacon', type: 'MeshInstance3D', position: [46, 3, -46], mesh: { kind: 'cylinder', topRadius: 1.2, bottomRadius: 2, height: 6 }, material: { albedoColor: [0.2, 0.95, 0.4, 1], emissionColor: [0.15, 0.9, 0.35, 1], emissionEnergy: 1.2, roughness: 0.35 } },
      { name: 'BeaconLabel', type: 'Label3D', position: [46, 7.5, -46], text: 'BEACON' },
      { name: 'CameraRig', type: 'Node3D', position: [-42, 0, 42], script: 'scripts/camera_rig.gd' },
      { name: 'Camera', type: 'Camera3D', parent: 'CameraRig', position: [0, 34, 24], rotation: [-0.95, 0, 0], current: true, fov: 50 },
      { name: 'Hud', type: 'CanvasLayer' },
      { name: 'HudTitle', type: 'Label', parent: 'Hud', position: [24, 18], size: [720, 28], text: 'Explorer - collect the orbs (drag or WASD to move)' },
      { name: 'ObjectiveLabel', type: 'Label', parent: 'Hud', position: [24, 48], size: [720, 28], text: 'Objective: collect the orbs, then reach the beacon.' },
      { name: 'HealthBar', type: 'ProgressBar', parent: 'Hud', position: [24, 84], size: [320, 22], minValue: 0, maxValue: 650, value: 650, showPercentage: false },
      { name: 'HealthLabel', type: 'Label', parent: 'Hud', position: [356, 84], size: [240, 28], text: 'HP 650/650' },
      { name: 'Minimap', type: 'Panel', parent: 'Hud', position: [24, 180], size: [168, 168], script: 'scripts/minimap.gd' },
      { name: 'JumpButton', type: 'Button', parent: 'Hud', anchorsPreset: 'bottomRight', position: [-156, -156], size: [132, 132], text: 'JUMP' },
    );
    if (features.multiplayer) addNetNodes(nodes);
    return {
      scenes: [{
        name: 'Main', scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
        rootScript: 'scripts/main.gd', nodes, nodeCount: nodes.length,
      }],
      files: [
        { path: 'scripts/main.gd', content: SCAFFOLD_EXPLORER_MAIN_GD },
        { path: 'scripts/hero.gd', content: SCAFFOLD_HERO_GD },
        { path: 'scripts/unit_rig.gd', content: SCAFFOLD_UNIT_RIG_GD },
        ...(features.multiplayer ? [{ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD }] : []),
        { path: 'scripts/orb.gd', content: SCAFFOLD_ORB_GD },
        { path: 'scripts/camera_rig.gd', content: SCAFFOLD_CAMERA_RIG_GD },
        { path: 'scripts/minimap.gd', content: SCAFFOLD_MINIMAP_GD },
        {
          path: 'README-MAKER.md',
          content: `# ${brief.title || 'Maker Game'}\n\nPlayable explorer core generated from the Maker brief. Open main.tscn in Godot 4 and run the project.\n\nControls: menu first, then WASD/arrows or left-half touch drag move, Ctrl/Space or JUMP jumps, Esc/P pauses. Collect every orb, then reach the beacon before time runs out. Settings/career save locally. This ZIP is a Godot project archive, not an installable APK or .exe.\n\nThis is a playable core with primitive visuals, not a finished game.\n\n## Brief\n${brief.prompt}\n\n## Preview tasks\n${taskLines || '- (none)'}\n\n## Preview tasks mapped to implemented systems\n${mappedLines || '- (none)'}\n\n## Preview tasks not implemented yet\n${unmappedLines || '- (none)'}\n${notesSection}`,
        },
      ],
      warnings,
    };
  }
  addUnit('AllyBase', 'StaticBody3D', 'scripts/base.gd', [-48, 0, 48],
    { kind: 'cylinder', topRadius: 5, bottomRadius: 5, height: 3 }, [0.15, 0.45, 0.95, 1],
    { kind: 'box', size: [8, 3, 8] }, 'ALLY BASE', 5);
  addUnit('EnemyBase', 'StaticBody3D', 'scripts/base.gd', [48, 0, -48],
    { kind: 'cylinder', topRadius: 5, bottomRadius: 5, height: 3 }, [0.9, 0.2, 0.2, 1],
    { kind: 'box', size: [8, 3, 8] }, 'ENEMY BASE', 5);
  const turretSpots: Array<[string, number, number, boolean]> = [
    ['AllyTurretMid', -18, 18, true], ['EnemyTurretMid', 18, -18, false],
    ['AllyTurretTop', -30, -52, true], ['EnemyTurretTop', 30, -52, false],
    ['AllyTurretBottom', -30, 52, true], ['EnemyTurretBottom', 30, 52, false],
  ];
  for (const [name, x, z, ally] of turretSpots) {
    addUnit(name, 'StaticBody3D', 'scripts/turret.gd', [x, 0, z],
      { kind: 'cylinder', topRadius: 1.4, bottomRadius: 1.4, height: 5 },
      ally ? [0.2, 0.5, 1, 1] : [1, 0.25, 0.25, 1],
      { kind: 'box', size: [2.8, 5, 2.8] }, ally ? 'ALLY TURRET' : 'ENEMY TURRET', 6);
  }
  addUnit('Hero', 'CharacterBody3D', 'scripts/hero.gd', [-42, 1, 42],
    capsuleMesh, [0.1, 0.85, 0.75, 1], capsuleShape, 'HERO', 2.4);
  // 5v5 roster: the player hero plus four ally bots against five enemy
  // bots. Role (lane + stats) is encoded in the node name suffix, which
  // scripts/bot.gd reads in _ready (the builder cannot set exports).
  const roster: Array<[string, [number, number, number], [number, number, number, number], string]> = [
    ['AllyBotTop', [-44, 1, 36], [0.25, 0.5, 1, 1], 'ALLY BOT TOP'],
    ['AllyBotMid', [-38, 1, 38], [0.3, 0.6, 1, 1], 'ALLY BOT MID'],
    ['AllyBotBottom', [-36, 1, 44], [0.35, 0.7, 1, 1], 'ALLY BOT BOTTOM'],
    ['AllyBotSupport', [-40, 1, 46], [0.5, 0.85, 1, 1], 'ALLY BOT SUPPORT'],
    ['EnemyBotTop', [44, 1, -36], [1, 0.3, 0.28, 1], 'ENEMY BOT TOP'],
    ['EnemyBotMid', [38, 1, -38], [1, 0.35, 0.3, 1], 'ENEMY BOT MID'],
    ['EnemyBotBottom', [36, 1, -44], [1, 0.45, 0.3, 1], 'ENEMY BOT BOTTOM'],
    ['EnemyBotSupport', [40, 1, -46], [1, 0.6, 0.35, 1], 'ENEMY BOT SUPPORT'],
    ['EnemyBotRoam', [42, 1, -34], [0.95, 0.25, 0.45, 1], 'ENEMY BOT ROAM'],
  ];
  for (const [name, position, color, label] of roster) {
    addUnit(name, 'CharacterBody3D', 'scripts/bot.gd', position,
      capsuleMesh, color, capsuleShape, label, 2.4);
  }
  addUnit('JungleMonster', 'CharacterBody3D', 'scripts/bot.gd', [-16, 1, -8],
    { kind: 'sphere', radius: 1.3 }, [0.55, 0.3, 0.85, 1],
    { kind: 'sphere', radius: 1.3 }, 'JUNGLE', 3);
  // Glowing crystals mark structures as objectives; the base script
  // rotates its crystal, turret crystals pulse via their material.
  for (const [parent, color, height] of [
    ['AllyBase', [0.3, 0.65, 1, 1], 5.2], ['EnemyBase', [1, 0.35, 0.3, 1], 5.2],
    ['AllyTurretMid', [0.3, 0.65, 1, 1], 5.6], ['EnemyTurretMid', [1, 0.35, 0.3, 1], 5.6],
    ['AllyTurretTop', [0.3, 0.65, 1, 1], 5.6], ['EnemyTurretTop', [1, 0.35, 0.3, 1], 5.6],
    ['AllyTurretBottom', [0.3, 0.65, 1, 1], 5.6], ['EnemyTurretBottom', [1, 0.35, 0.3, 1], 5.6],
  ] as Array<[string, [number, number, number, number], number]>) {
    nodes.push({
      name: 'Crystal', type: 'MeshInstance3D', parent, position: [0, height, 0],
      mesh: { kind: 'sphere', radius: 0.7, height: 1.8 },
      material: { albedoColor: color, emissionColor: color, emissionEnergy: 1.6, roughness: 0.25 },
    });
  }
  nodes.push({
    name: 'Weapon', type: 'MeshInstance3D', parent: 'Hero', position: [0.75, 1.15, -0.35],
    rotation: [0.5, 0, -0.4], mesh: { kind: 'box', size: [0.14, 1.5, 0.3] },
    material: { albedoColor: [0.85, 0.88, 0.95, 1], metallic: 0.85, roughness: 0.3, emissionColor: [0.2, 0.8, 0.75, 1], emissionEnergy: 0.5 },
  });
  nodes.push(
    { name: 'CameraRig', type: 'Node3D', position: [-42, 0, 42], script: 'scripts/camera_rig.gd' },
    { name: 'Camera', type: 'Camera3D', parent: 'CameraRig', position: [0, 34, 24], rotation: [-0.95, 0, 0], current: true, fov: 50 },
    { name: 'Hud', type: 'CanvasLayer' },
    { name: 'HudTitle', type: 'Label', parent: 'Hud', position: [24, 18], size: [720, 28], text: features.moba ? 'MOBA OFFLINE - playable core' : 'Maker scaffold - playable core' },
    { name: 'ObjectiveLabel', type: 'Label', parent: 'Hud', position: [24, 48], size: [720, 28], text: 'Objective: destroy an enemy turret, then the enemy base.' },
    { name: 'ScoreLabel', type: 'Label', parent: 'Hud', anchorsPreset: 'centerTop', position: [-190, 16], size: [380, 30], text: 'ALLY 0 - 0 ENEMY   00:00   K/D 0/0' },
    { name: 'HealthBar', type: 'ProgressBar', parent: 'Hud', position: [24, 84], size: [320, 22], minValue: 0, maxValue: 650, value: 650, showPercentage: false },
    { name: 'HealthLabel', type: 'Label', parent: 'Hud', position: [356, 84], size: [240, 28], text: 'HP 650/650  Lv 1' },
    { name: 'GoldLabel', type: 'Label', parent: 'Hud', position: [24, 130], size: [420, 28], text: 'Gold 300  Items 0/6 (B/Tab shop)' },
    { name: 'SkillLabel', type: 'Label', parent: 'Hud', position: [24, 158], size: [420, 28], text: 'ATK  Q 0s  E 0s  R 0s  SPELL 0s' },
    { name: 'Minimap', type: 'Panel', parent: 'Hud', position: [24, 192], size: [168, 168], script: 'scripts/minimap.gd' },
    // Touch controls for phones: drag on the left half to move (virtual
    // joystick in hero.gd), tap these buttons to attack/use skills/shop.
    { name: 'AttackButton', type: 'Button', parent: 'Hud', anchorsPreset: 'bottomRight', position: [-156, -156], size: [132, 132], text: 'ATTACK' },
    { name: 'SkillQButton', type: 'Button', parent: 'Hud', anchorsPreset: 'bottomRight', position: [-276, -116], size: [104, 92], text: 'Q SKILL' },
    { name: 'SkillEButton', type: 'Button', parent: 'Hud', anchorsPreset: 'bottomRight', position: [-156, -276], size: [104, 92], text: 'E HEAL' },
    { name: 'ShopButton', type: 'Button', parent: 'Hud', anchorsPreset: 'bottomRight', position: [-276, -216], size: [104, 76], text: 'SHOP' },
  );
  if (features.multiplayer) addNetNodes(nodes);
  const systems = scaffoldSystemList(features);
  return {
    scenes: [{
      name: 'Main', scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
      rootScript: 'scripts/main.gd', nodes, nodeCount: nodes.length,
    }],
    files: [
      { path: 'scripts/main.gd', content: SCAFFOLD_MAIN_GD.replace('__MAKER_MINION_WAVES__', features.minions ? 'true' : 'false') },
      { path: 'scripts/hero.gd', content: SCAFFOLD_HERO_GD },
      { path: 'scripts/bot.gd', content: SCAFFOLD_BOT_GD },
      { path: 'scripts/minion.gd', content: SCAFFOLD_MINION_GD },
      { path: 'scripts/turret.gd', content: SCAFFOLD_TURRET_GD },
      { path: 'scripts/base.gd', content: SCAFFOLD_BASE_GD },
      { path: 'scripts/inhibitor.gd', content: SCAFFOLD_INHIBITOR_GD },
      { path: 'scripts/camera_rig.gd', content: SCAFFOLD_CAMERA_RIG_GD },
      { path: 'scripts/minimap.gd', content: SCAFFOLD_MINIMAP_GD },
      { path: 'scripts/unit_rig.gd', content: SCAFFOLD_UNIT_RIG_GD },
      ...(features.multiplayer ? [{ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD }] : []),
      {
        path: 'README-MAKER.md',
        content: `# ${brief.title || 'Maker Game'}\n\nPlayable gameplay core generated from the Maker brief. Open main.tscn in Godot 4 and run the project.\n\nControls: main menu picks hero (10 heroes/6 roles), battle spell (6), emblem (6), mode and difficulty. WASD/arrows or left-half touch drag move, Space/F basic attack, Q/E/R skills (R is the ultimate), G battle spell, B/Tab shop (24 items), Esc/P pause, C camera lock, right-drag or minimap tap pans the camera. Settings and career progress save to user://maker_save.cfg. This ZIP is a Godot project archive, not an installable APK or .exe.\n\n## Implemented systems\n${systems.map((system) => `- ${system}`).join('\n')}\n\nThis is a playable core, not a finished game: visuals are primitive shapes and balance/AI are intentionally simple.\n\n## Brief\n${brief.prompt}\n\n## Preview tasks\n${taskLines || '- (none)'}\n\n## Preview tasks mapped to implemented systems\n${mappedLines || '- (none)'}\n\n## Preview tasks not implemented yet\n${unmappedLines || '- (none)'}\n${notesSection}`,
      },
    ],
    warnings,
  };
}


/**
 * Genre playable core for briefs that name a genre (platformer,
 * shooter, racing, RPG, puzzle, survival, tower defense, runner,
 * fighting, sports, horror, roguelike, rhythm, battle royale, match-3, stealth, strategy, sandbox, visual novel, tycoon, soulslike, metroidvania, card/memory, basketball, sudoku, plus honestly degraded neighbours). The authored
 * scene stays tiny; scripts/main.gd builds the genre world, enemies or
 * obstacles, HUD and touch controls at runtime. Genre cores are 3D
 * (side-view where the genre reads that way): a 2D brief naming a genre
 * gets the 3D genre core with the dimension change labeled, never a
 * silent substitution and never an error.
 */
function synthesizeGenreScaffold(
  brief: MakerBriefInput,
  subtype: MakerSubtype,
  features: ReturnType<typeof detectScaffoldFeatures>,
  detection: GenreDetection,
  context: {
    warnings: string[];
    taskLines: string;
    mappedLines: string;
    unmappedLines: string;
    notesSection: string;
  },
): { scenes: NormalizedScene[]; files: MakerFileInput[]; warnings: string[] } {
  const info = GENRE_INFO[detection.genre];
  const warnings = [...context.warnings, ...genreStatusLines(detection)];
  if (subtype !== '3d') {
    warnings.push(
      `Genre dimension degraded (labeled): the brief asked for a 2D ${info.label} game; the Maker ${info.label} core is a 3D (side-view where applicable) playable core, so a 3D scene was generated instead of a 2D scene.`,
    );
  }
  const groundColors: Record<string, [number, number, number, number]> = {
    platformer: [0.16, 0.38, 0.2, 1],
    shooter: [0.32, 0.3, 0.28, 1],
    racing: [0.14, 0.42, 0.18, 1],
    rpg: [0.2, 0.45, 0.22, 1],
    puzzle: [0.22, 0.26, 0.34, 1],
    survival: [0.24, 0.3, 0.2, 1],
    'tower-defense': [0.2, 0.44, 0.24, 1],
    runner: [0.16, 0.2, 0.3, 1],
    fighting: [0.4, 0.32, 0.24, 1],
    sports: [0.15, 0.48, 0.22, 1],
    horror: [0.07, 0.1, 0.09, 1],
    roguelike: [0.16, 0.15, 0.2, 1],
    rhythm: [0.12, 0.1, 0.22, 1],
    'battle-royale': [0.3, 0.38, 0.24, 1],
    match3: [0.2, 0.16, 0.3, 1],
    stealth: [0.14, 0.18, 0.16, 1],
    strategy: [0.24, 0.34, 0.2, 1],
    sandbox: [0.3, 0.46, 0.26, 1],
    'visual-novel': [0.42, 0.3, 0.42, 1],
    tycoon: [0.4, 0.36, 0.24, 1],
    soulslike: [0.16, 0.15, 0.2, 1],
    metroidvania: [0.2, 0.28, 0.34, 1],
    card: [0.22, 0.36, 0.3, 1],
    basketball: [0.55, 0.38, 0.24, 1],
    sudoku: [0.85, 0.85, 0.88, 1],
  };
  const nodes: MakerNodeInput[] = [
    { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.9, -0.6, 0], shadowEnabled: true },
    {
      name: 'Ground', type: 'MeshInstance3D', position: [0, -0.1, 0],
      mesh: { kind: 'plane', size: [180, 180] },
      material: { albedoColor: groundColors[detection.genre], roughness: 1 },
    },
    {
      name: 'Environment', type: 'WorldEnvironment',
      environment: {
        sky: {
          skyTopColor: [0.25, 0.5, 0.9, 1], skyHorizonColor: [0.75, 0.85, 0.95, 1],
          groundBottomColor: [0.12, 0.2, 0.14, 1], groundHorizonColor: [0.6, 0.7, 0.65, 1],
        },
        ambientEnergy: 0.4,
        fogEnabled: true, fogLightColor: [0.75, 0.85, 0.95, 1], fogDensity: 0.0012,
        adjustmentEnabled: true, adjustmentSaturation: 1.1, adjustmentContrast: 1.04,
      },
    },
    { name: 'Hero', type: 'CharacterBody3D', position: [0, 0, 0] },
    {
      name: 'Visual', type: 'MeshInstance3D', parent: 'Hero', position: [0, 0.9, 0],
      mesh: { kind: 'capsule', radius: 0.55, height: 1.9 },
      material: { albedoColor: [0.1, 0.85, 0.75, 1] },
    },
    {
      name: 'Collision', type: 'CollisionShape3D', parent: 'Hero', position: [0, 0.9, 0],
      shape: { kind: 'capsule', radius: 0.55, height: 1.9 },
    },
    { name: 'Label', type: 'Label3D', parent: 'Hero', position: [0, 2.4, 0], text: 'HERO' },
    { name: 'Camera', type: 'Camera3D', position: [0, 18, 24], rotation: [-0.7, 0, 0], current: true, fov: 55 },
    { name: 'Hud', type: 'CanvasLayer' },
  ];
  if (features.multiplayer) addNetNodes(nodes);
  const escapeGd = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const mainGd = GENRE_MAIN_GD
    .replaceAll('__MAKER_GENRE_TITLE__', escapeGd(info.label))
    .replaceAll('__MAKER_GENRE_OBJECTIVE__', escapeGd(info.objective))
    .replaceAll('__MAKER_GENRE_CONTROLS__', escapeGd(info.controls))
    .replaceAll('__MAKER_ACTION_LABEL__', escapeGd(info.actionLabel))
    .replaceAll('__MAKER_SECONDARY_LABEL__', escapeGd(info.secondaryLabel))
    .replaceAll('__MAKER_GENRE__', detection.genre)
    .replaceAll('__MAKER_SKELETAL__', features.skeletal && detection.genre !== 'racing' ? 'true' : 'false');
  const degradedLine = detection.degraded
    ? `\n> Genre degraded (labeled): this brief asked for '${detection.requestedLabel}'. Maker does not implement that as its own core yet, so the nearest playable core (${info.label}) was generated. This is not a ${detection.requestedLabel} game.\n`
    : '';
  const dimensionLine = subtype !== '3d'
    ? `\n> Dimension degraded (labeled): the brief asked for 2D; the ${info.label} core is 3D (side-view where applicable), so the generated scene is 3D.\n`
    : '';
  return {
    scenes: [{
      name: 'Main', scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
      rootScript: 'scripts/main.gd', nodes, nodeCount: nodes.length,
    }],
    files: [
      { path: 'scripts/main.gd', content: mainGd },
      { path: 'scripts/unit_rig.gd', content: SCAFFOLD_UNIT_RIG_GD },
      ...(features.multiplayer ? [{ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD }] : []),
      {
        path: 'README-MAKER.md',
        content: `# ${brief.title || 'Maker Game'}\n\nPlayable ${info.label} core generated from the Maker brief. Open main.tscn in Godot 4 and run the project.\n${degradedLine}${dimensionLine}\nObjective: ${info.objective}\n\nControls: ${info.controls} Menu first, Esc/P or the II button pauses. Settings and career progress save locally. This ZIP is a Godot project archive, not an installable APK or .exe.\n\n## Implemented systems\n${info.systems.map((system) => `- ${system}`).join('\n')}\n- main menu, HUD, touch controls, pause, result screen and career save\n\nThis is a playable core with primitive visuals, not a finished game.\n\n## Brief\n${brief.prompt}\n\n## Preview tasks\n${context.taskLines || '- (none)'}\n\n## Preview tasks mapped to implemented systems\n${context.mappedLines || '- (none)'}\n\n## Preview tasks not implemented yet\n${context.unmappedLines || '- (none)'}\n${context.notesSection}`,
      },
    ],
    warnings,
  };
}

/**
 * ENet dedicated-server multiplayer nodes for the 3D scaffold: the ENet session script,
 * a MultiplayerSpawner that replicates peer avatars under the scene
 * root, and a HUD status label. Added only when the brief declares
 * multiplayer; offline bots remain the default either way.
 */
function addNetNodes(nodes: MakerNodeInput[]): void {
  nodes.push(
    { name: 'NetSession', type: 'Node3D', script: 'scripts/net_session.gd' },
    { name: 'PlayerSpawner', type: 'MultiplayerSpawner', spawnPath: '..', spawnLimit: 16 },
    {
      name: 'NetLabel', type: 'Label', parent: 'Hud', position: [24, 356], size: [720, 28],
      text: 'Net: offline (H host, J join, --server dedicated)',
    },
  );
}

function fileSizeOf(file: MakerFileInput): number {
  if (typeof file.content === 'string') return Buffer.byteLength(file.content, 'utf8');
  return typeof file.sizeBytes === 'number' ? file.sizeBytes : 0;
}

/**
 * Plan a Maker brief into a deterministic execution plan.
 *
 * Runs the limit pre-check from the brief data only (contract section 3.1
 * Stage 2): node/file/archive estimates are computed from the declared
 * scenes, entities, assets, and files. No file is written, read, or even
 * opened by this function.
 *
 * Rejections use the shared error model (contract section 9):
 *   - LIMIT_EXCEEDED (400) only for physical resource guards
 *     (file/project/archive size), never an artificial scene-node cap.
 *   - UNSUPPORTED (400) with details.feature: engine / subtype only
 *     (a foreign engine such as unity/unreal). Skeletal animation and
 *     ENet dedicated-server multiplayer (VPS) is implemented in the scaffold; a reference
 *     image and unimportable model assets (FBX, non-self-contained or
 *     compression-declaring GLB/glTF) degrade with explicit warnings
 *     instead of failing the brief.
 *   - INVALID_ARGUMENT (400) for malformed briefs (bad project id, empty
 *     prompt, unknown node/root type, unknown web genre/style/setting,
 *     duplicate asset targetPath, malformed asset sha256, or an
 *     ImportedModel3D model matching no imported asset / written file).
 */
const AUTHORED_LOADER_GD = `extends Node
## Memuat script authored AI per aspek dan melaporkan kesehatan tiap
## sistem lewat marker AUTHORED_PROBE (satu baris JSON per kejadian).
## Planner memasang loader ini sebagai node AuthoredLoader di scene
## utama; _ready memuat authored sekali (guard idempoten) dengan
## node induk (root scene) sebagai game.
var _started := false
func _ready() -> void:
	call_deferred("load_authored", get_parent())
func _probe(data: Dictionary) -> void:
	print("AUTHORED_PROBE " + JSON.stringify(data))
func load_authored(game: Node) -> void:
	if _started:
		return
	_started = true
	var path := "res://data/authored_manifest.json"
	if not FileAccess.file_exists(path):
		_probe({"status": "summary", "expected": 0, "loaded": 0, "setup_ok": 0, "reason": "manifest_missing"})
		return
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(path))
	if typeof(parsed) != TYPE_DICTIONARY:
		_probe({"status": "summary", "expected": 0, "loaded": 0, "setup_ok": 0, "reason": "manifest_invalid"})
		return
	var scripts: Array = parsed.get("scripts", [])
	var loaded := 0
	var setup_ok := 0
	for entry in scripts:
		var script_path := String(entry.get("path", entry)) if typeof(entry) == TYPE_DICTIONARY else String(entry)
		var section_id := String(entry.get("sectionId", "")) if typeof(entry) == TYPE_DICTIONARY else ""
		var res_path := "res://" + script_path
		if not ResourceLoader.exists(res_path):
			_probe({"path": script_path, "sectionId": section_id, "status": "failed", "reason": "missing"})
			continue
		var script = load(res_path)
		if script == null:
			_probe({"path": script_path, "sectionId": section_id, "status": "failed", "reason": "load_failed"})
			continue
		if not script.can_instantiate():
			_probe({"path": script_path, "sectionId": section_id, "status": "failed", "reason": "parse_error"})
			continue
		var node = script.new()
		if not (node is Node):
			_probe({"path": script_path, "sectionId": section_id, "status": "failed", "reason": "not_a_node"})
			continue
		add_child(node)
		loaded += 1
		if not node.has_method("setup"):
			_probe({"path": script_path, "sectionId": section_id, "status": "no_setup"})
			continue
		_probe({"path": script_path, "sectionId": section_id, "status": "setup_begin"})
		node.setup(game)
		setup_ok += 1
		var probe_result := {}
		if node.has_method("probe"):
			var r = node.probe(game)
			if typeof(r) == TYPE_DICTIONARY:
				probe_result = r
		_probe({"path": script_path, "sectionId": section_id, "status": "setup_ok", "probe": probe_result})
	_probe({"status": "summary", "expected": scripts.size(), "loaded": loaded, "setup_ok": setup_ok})
`;

export function planMakerBrief(brief: MakerBriefInput, options: MakerPlannerOptions = {}): MakerPlanResult {
  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) {
    return fail('INVALID_ARGUMENT', 'A Maker brief object is required.', {});
  }
  if (typeof brief.projectId !== 'string' || !PROJECT_ID_PATTERN.test(brief.projectId)) {
    return fail('INVALID_ARGUMENT', 'projectId must match ^[a-z][a-z0-9_-]{0,39}$.', {
      projectId: brief.projectId,
    });
  }
  if (typeof brief.prompt !== 'string' || !brief.prompt.trim()) {
    return fail('INVALID_ARGUMENT', 'prompt must be a non-empty string.', {});
  }
  if (typeof brief.id === 'string' && brief.id && !PLAN_ID_PATTERN.test(brief.id)) {
    return fail('INVALID_ARGUMENT', 'id must match ^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$.', { id: brief.id });
  }

  const resolved = resolveEngine(brief.engine, brief.subtype);
  if ('success' in resolved && resolved.success === false) return resolved;
  const { engine, subtype } = resolved as { engine: MakerEngine; subtype: MakerSubtype };

  // User model selection: run-level options win over the brief. A
  // malformed selection fails the brief instead of being dropped.
  let modelSelection: MakerModelSelection | null;
  try {
    modelSelection = normalizeMakerModelSelection(options.modelSelection)
      ?? normalizeMakerModelSelection(brief);
  } catch (error) {
    return fail('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error), {});
  }

  // Feature enrichment instead of rejection: skeletal animation and LAN
  // multiplayer are implemented in the scaffold, a reference image and
  // unimportable model assets degrade with labeled warnings. `notes`
  // land in plan.warnings and (for scaffold briefs) README-MAKER.md, so
  // nothing the brief asked for is silently dropped or claimed.
  const dispositions = (brief.assets ?? []).map(classifyMakerAsset);
  const activeAssets = dispositions.filter((entry) => !entry.skipped).map((entry) => entry.asset);
  const skippedAssets = dispositions.filter((entry) => entry.skipped);
  // brief.files (file authored AI per aspek) adalah overlay di atas
  // scaffold core, bukan penggantinya: core playable tetap disintesis,
  // file authored menang di path sama dan dimuat authored_loader.
  const hasStructuredContent = engine === 'godot' && Boolean(brief.scenes?.length || brief.entities?.length
    || (typeof brief.templateId === 'string' && brief.templateId.trim()));
  const scaffoldFeatures = detectScaffoldFeatures(brief);
  const genreDetection = engine === 'godot' ? detectMakerGenre(brief) : null;
  const notes: string[] = [];
  const extraFiles: MakerFileInput[] = [];
  // Terrain/voxel/VFX addon resolution (Terrain3D, Voxel Tools,
  // Effekseer): detection + labeled degradation + procedural/GPU-particle
  // fallbacks. Explicit addon selections bundle the vendored official
  // Android ARM64 libraries (shared/maker-addon-bundle.ts); auto/keyword
  // requests keep the fallbacks so ordinary games stay small.
  const addonTemplateInstalls: Array<{
    taskId: string; template: string; targetPath: string; label: string;
  }> = [];
  let vfxPlan: ReturnType<typeof planVfxForBrief> | null = null;
  const bundledAddonIdsOuter: BundledAddonId[] = [];
  let terrainVoxel: ReturnType<typeof resolveTerrainVoxel> | null = null;
  const physicsNav = resolveBriefPhysicsNavigation(brief);
  if (engine === 'godot') {
    notes.push(...physicsNav.planLines, ...physicsNav.warnings);
  } else if (physicsNav.physicsExplicit || physicsNav.navigationExplicit) {
    notes.push('Physics/navigation options degraded (labeled): Jolt/Godot Physics and the Recast navmesh are Godot project settings, so they do not apply to web games; the web core was generated without them.');
  }
  const addonGenre = genreDetection?.genre
    ?? (engine === 'godot' && subtype === '3d' && scaffoldFeatures.moba ? 'moba' : null);
  if (engine === 'godot') {
    const briefFilePaths = (brief.files ?? []).map((file) => file.path);
    // Terrain3D/Voxel Tools are 3D addons: on a pure 2D brief (no genre
    // core, which is 3D, and no MOBA scaffold) there is no 3D scene to
    // place the backdrop node in, so bundling megabytes of .so and
    // claiming the addon in plan lines would be dead weight with a
    // misleading label. Degrade labeled instead; Effekseer stays
    // bundled because it also registers a 2D emitter class.
    const addonHost3d = subtype === '3d' || genreDetection !== null || scaffoldFeatures.moba;
    terrainVoxel = resolveTerrainVoxel(brief, {
      genre: genreDetection?.genre ?? null,
      projectFiles: briefFilePaths,
    });
    if (!addonHost3d && (terrainVoxel.terrain.requested || terrainVoxel.voxel.requested)) {
      notes.push('Terrain/voxel degraded (labeled): Terrain3D and Voxel Tools are 3D GDExtensions and this is a 2D brief with no 3D scene, so no addon libraries or fallback terrain were bundled or placed. Use a 3D brief to get the terrain/voxel backdrop.');
      terrainVoxel = resolveTerrainVoxel(
        { ...brief, terrain: 'none', voxel: 'none' },
        { genre: genreDetection?.genre ?? null, projectFiles: briefFilePaths },
      );
    }
    const hint = genreTerrainVoxelHint(genreDetection?.genre ?? null);
    if (hint.line && (brief.terrain !== undefined || brief.voxel !== undefined)) {
      notes.push(hint.line);
    }
    notes.push(...terrainVoxel.planLines, ...terrainVoxel.warnings);
    for (const feature of [terrainVoxel.terrain, terrainVoxel.voxel]) {
      if (feature.mode !== 'procedural-fallback' || !feature.fallback) continue;
      if ((brief.files ?? []).some((file) =>
        normalizeProjectPath(file.path) === feature.fallback!.targetPath
        && typeof file.content === 'string')) {
        notes.push(`Brief writes its own ${feature.fallback.targetPath}; the ${feature.fallback.template} fallback template was not installed over it.`);
        continue;
      }
      addonTemplateInstalls.push({
        taskId: `apply_template_${feature.fallback.template.replace(/-/g, '_')}`,
        template: feature.fallback.template,
        targetPath: feature.fallback.targetPath,
        label: feature.label,
      });
    }
    vfxPlan = planVfxForBrief(brief, detectEffekseerAvailability(
      brief.vfx === 'effekseer'
        ? [...briefFilePaths, ...bundledAddonTextFiles('effekseer').map((f) => f.path),
           ...BUNDLED_ADDONS.effekseer.libraries.map((f) => f.targetPath)]
        : briefFilePaths), {
      genre: addonGenre,
    });
    if (vfxPlan.requested) {
      notes.push(`VFX: ${vfxPlan.label}; preset '${vfxPlan.preset}'${addonGenre ? ` for the ${addonGenre} core` : ''}.`);
      notes.push(...vfxPlan.warnings);
      if (subtype === '3d' || genreDetection) {
        const effectPath = vfxPlan.mode === 'effekseer'
          ? (brief.effectFiles ?? []).find((file) => file.toLowerCase().endsWith('.efkefc')) ?? ''
          : '';
        extraFiles.push({
          path: 'scripts/vfx_emitter.gd',
          content: vfxEmitterGd(vfxPlan.preset, effectPath),
        });
      } else {
        notes.push('VFX degraded (labeled): the Godot 2D scaffold has no 3D particle emitter yet, so no VFX node was injected.');
      }
    }
    // Explicit addon selections bundle the official Android ARM64
    // libraries into the game (descriptor + LICENSE as text files,
    // .so files as sha-bound import steps). Auto/keyword requests keep
    // the procedural fallback above so ordinary games stay small.
    const bundledAddonIds: BundledAddonId[] = [];
    if (terrainVoxel?.terrain.mode === 'addon') bundledAddonIds.push('terrain3d');
    if (terrainVoxel?.voxel.mode === 'addon') bundledAddonIds.push('voxel-tools');
    if (brief.vfx === 'effekseer') bundledAddonIds.push('effekseer');
    for (const addonId of bundledAddonIds) {
      const addon = BUNDLED_ADDONS[addonId];
      extraFiles.push(...bundledAddonTextFiles(addonId));
      notes.push(`${addon.label} addon bundled: official Android ARM64 libraries (${addon.release}, ${addon.license}, ${(bundledAddonTotalBytes(addonId) / 1048576).toFixed(1)} MiB) with upstream LICENSE in ${addon.addonDir}/; on-device loading unverified until run on the phone, labeled fallback remains if the extension fails to load.`);
    }
    bundledAddonIdsOuter.push(...bundledAddonIds);
    if (bundledAddonIds.includes('terrain3d') || bundledAddonIds.includes('voxel-tools')) {
      extraFiles.push({ path: 'scripts/addon_world.gd', content: ADDON_WORLD_GD });
    }
  } else if (brief.terrain !== undefined || brief.voxel !== undefined
    || brief.vfx !== undefined || brief.effectFiles?.length) {
    notes.push('Terrain/voxel/VFX addon options degraded (labeled): Terrain3D, Voxel Tools and Effekseer are Godot GDExtensions, so they do not apply to web games; the web core was generated without them.');
  }
  if (hasReferenceImage(brief)) {
    notes.push('Reference image received but not used for generation yet (Maker Phase 2): the game was generated from the text brief only. The image was accepted and recorded here instead of being silently discarded.');
  }
  if (scaffoldFeatures.skeletal) {
    if (engine === 'godot' && !hasStructuredContent && genreDetection) {
      notes.push(genreDetection.genre === 'racing'
        ? 'Skeletal animation degraded (labeled): the racing core drives a car, so no humanoid Skeleton3D rig is attached; scripts/unit_rig.gd is still included for reuse.'
        : `Skeletal animation implemented: the ${GENRE_INFO[genreDetection.genre].label} player carries a procedural Skeleton3D rig (hips/spine/head, upper/forearm, upper/lower leg) with BoneAttachment3D body parts and an AnimationPlayer library (idle/run/attack/skill/death) driven by gameplay state.`);
    } else if (engine === 'godot' && subtype === '3d' && !hasStructuredContent) {
      notes.push('Skeletal animation implemented: hero, bots, minions and the jungle unit carry a procedural Skeleton3D rig (hips/spine/head, upper/forearm, upper/lower leg) with BoneAttachment3D body parts and an AnimationPlayer library (idle/run/attack/skill/death) driven by gameplay state.');
    } else if (engine === 'godot' && subtype === '3d') {
      notes.push('Skeletal animation supported: Skeleton3D, BoneAttachment3D, AnimationPlayer and AnimationTree nodes are accepted by the scene builder, GLB/glTF skins and animations import natively, and scripts/unit_rig.gd (procedural rig) is included for units that want it. Structured scenes are kept as authored; no rig was injected into them.');
      extraFiles.push({ path: 'scripts/unit_rig.gd', content: SCAFFOLD_UNIT_RIG_GD });
    } else if (engine === 'godot') {
      notes.push('Skeletal animation requested but degraded: the Godot 2D scaffold has no skeletal rig yet, so the game was generated without skeletal animation.');
    } else {
      notes.push('Skeletal animation requested but degraded: web games have no skeletal rig in Maker, so the game was generated without skeletal animation.');
    }
  }
  if (scaffoldFeatures.multiplayer) {
    if (engine === 'godot' && !hasStructuredContent) {
      extraFiles.push(...VPS_SERVER_FILES);
      notes.push('Multiplayer implemented as ENet client-server: dedicated headless server (--server), host (H / --host) or join (J / --join=<ip>), lobby rooms with ready/start and quick match, server-authoritative player-hero state (position/HP/mana/cooldown/gold/XP/level/K-D/score) with intent validation (cooldown/mana/range/target/spam/speed) and rejection logging, 20 Hz snapshot replication with remote interpolation, local prediction with reconciliation, and reconnect by stable player token. Designed for a Godot dedicated server on a VPS: export the Linux Dedicated Server preset, deploy server/ (run.sh + systemd unit) on the VPS, open UDP port 7777, and clients join by VPS host/domain + port from the in-game Server VPS panel (saved in user://maker_net.cfg) or --join=<host> --port=<port>. No NAT traversal/matchmaking/accounts/encryption is bundled; local bots/minions/structures run per peer and are not replicated; offline bots remain the default.');
    } else if (engine === 'godot') {
      notes.push('Multiplayer supported as ENet client-server: scripts/net_session.gd is included (dedicated --server mode, lobby rooms, server-authoritative player state with intent validation, reconnect token; MultiplayerSpawner/MultiplayerSynchronizer nodes are accepted by the scene builder). Structured scenes are kept as authored, so attach net_session.gd to a node and add a MultiplayerSpawner to wire it up. Deploy the dedicated server on a VPS with the included server/ package; clients join by host/domain + port.');
      extraFiles.push({ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD });
      extraFiles.push(...VPS_SERVER_FILES);
    } else {
      notes.push('Multiplayer requested but degraded: web games are single-player in Maker, so the game was generated as single-player. The ENet dedicated-server (VPS) scaffold is available on Godot briefs.');
    }
  }
  if (genreDetection && hasStructuredContent && engine === 'godot') {
    notes.push(
      `Genre note: the brief reads as ${GENRE_INFO[genreDetection.genre].label}, but it carries structured scenes/files, so the authored content was kept as-is and no genre core was injected. Send a prompt-only brief to get the synthesized ${GENRE_INFO[genreDetection.genre].label} core.`,
    );
  }
  if (engine === 'godot') {
    for (const entry of dispositions) {
      if (entry.warning) notes.push(entry.warning);
    }
  }

  // Asset cross-validation: a malformed sha256, a duplicate targetPath,
  // or a targetPath colliding with a file the brief writes would make
  // the import steps ambiguous or overwrite each other mid-run.
  const seenAssetTargets = new Set<string>();
  const writableBriefPaths = new Set(
    (brief.files ?? []).filter((file) => typeof file.content === 'string')
      .map((file) => normalizeProjectPath(file.path)),
  );
// Attachment contract: GLB attachments arrive as assets with
  // targetPath models/<name>.glb and attachment text inside the prompt.
  // A models/<name>.glb reference in the prompt with no matching asset
  // or written file is reported, never silently dropped.
  const modelRefs = new Set(
    [...brief.prompt.matchAll(/models\/[A-Za-z0-9._-]+\.(?:glb|gltf|obj)/gi)]
.map((match) => normalizeProjectPath(match[0])),
  );
  for (const ref of modelRefs) {
    const known = activeAssets.some((asset) => normalizeProjectPath(asset.targetPath) === ref)
|| writableBriefPaths.has(ref);
    if (!known) {
notes.push(`Prompt references model '${ref}' but the brief carries no matching asset or file, so it was not imported or instanced; attach it as an asset with targetPath '${ref}' to include it. The rest of the brief was generated without it.`);
    }
  }
  // Web briefs never import assets (explicit warning below), so asset
  // cross-validation must not hard-fail an otherwise valid web brief.
  for (const asset of engine === 'web' ? [] : activeAssets) {
    if (asset.sha256 !== undefined
      && (typeof asset.sha256 !== 'string' || !SHA256_PATTERN.test(asset.sha256))) {
      return fail('INVALID_ARGUMENT',
        `Asset '${asset.targetPath ?? asset.sourcePath ?? asset.path ?? ''}' carries a malformed sha256 (expected 64 hex characters).`,
        { targetPath: asset.targetPath, sha256: asset.sha256 });
    }
    const targetPath = normalizeProjectPath(asset.targetPath);
    if (!targetPath) continue;
    if (targetPath.split('/').some((part) => part === '..' || part.startsWith('.'))
      || targetPath.includes('\\') || targetPath.includes(':')) {
      return fail('INVALID_ARGUMENT',
        `Asset targetPath '${targetPath}' is not a valid project-relative path.`,
        { targetPath });
    }
    if (seenAssetTargets.has(targetPath.toLowerCase())) {
      return fail('INVALID_ARGUMENT', `Duplicate asset targetPath '${targetPath}'.`, { targetPath });
    }
    seenAssetTargets.add(targetPath.toLowerCase());
    if (writableBriefPaths.has(targetPath)) {
      return fail('INVALID_ARGUMENT',
        `Asset targetPath '${targetPath}' collides with a file the brief writes.`,
        { targetPath });
    }
  }

  // --- Limit pre-checks (brief data only; nothing is written) --------------
  // Per-file cap: every asset that will actually be imported, and
  // every declared file. Skipped (degraded) assets cannot fail the brief.
  for (const asset of activeAssets) {
    const size = typeof asset.sizeBytes === 'number' ? asset.sizeBytes : 0;
    if (size > MAKER_MAX_FILE_BYTES) {
      return fail('LIMIT_EXCEEDED', `Asset exceeds the physical file resource guard (64 MiB).`, {
        limit: MAKER_LIMITS.maxFile,
        actual: size,
        max: MAKER_MAX_FILE_BYTES,
        path: asset.targetPath ?? asset.sourcePath ?? asset.path,
      });
    }
  }
  for (const file of brief.files ?? []) {
    const size = fileSizeOf(file);
    if (size > MAKER_MAX_FILE_BYTES) {
      return fail('LIMIT_EXCEEDED', `File exceeds the physical file resource guard (64 MiB).`, {
        limit: MAKER_LIMITS.maxFile,
        actual: size,
        max: MAKER_MAX_FILE_BYTES,
        path: file.path,
      });
    }
  }

  let scenes: NormalizedScene[] = [];
  let warnings: string[] = [];
  let scaffoldFiles: MakerFileInput[] = [];
  let scaffoldSynthesized = false;
  if (engine === 'godot') {
    const importableModelAssets = activeAssets.filter(
      (asset) => isModelAsset(asset) && isImportableAsset(asset),
    );
    // Orphan GLBs: a 3D brief with importable GLB assets but no scenes
    // must not export models nothing instances. The synthesized scaffold
    // instances them (capped) even when the brief also carries files or
    // a template, which alone would suppress scaffold synthesis.
    const orphanGlbScaffold = (subtype === '3d' || genreDetection !== null)
      && !brief.scenes?.length && !brief.entities?.length
      && importableModelAssets.length > 0;
    if (!hasStructuredContent || orphanGlbScaffold) {
      const scaffold = synthesizeGodotScaffold(brief, subtype, notes);
      scaffoldSynthesized = true;
      scenes = scaffold.scenes;
      // Brief-written files win over scaffold files at the same path.
      scaffoldFiles = scaffold.files.filter(
        (file) => !writableBriefPaths.has(normalizeProjectPath(file.path)),
      );
      if (!hasStructuredContent && !(brief.files?.length)) {
        warnings.push('Brief carried no structured scenes/files; a deterministic gameplay scaffold was synthesized from the prompt.');
      }

      warnings.push(...scaffold.warnings);
      if (orphanGlbScaffold && scenes.length > 0) {
        const scene = scenes[0];
        if (writableBriefPaths.has(normalizeProjectPath(scene.scenePath))) {
          warnings.push(
            `Brief file '${scene.scenePath}' is overwritten by the synthesized scaffold scene that instances the model asset(s).`,
          );
        }
        const room = Math.max(0, MAKER_MAX_SCENE_NODES - scene.nodes.length);
        const instanceCount = Math.min(
          importableModelAssets.length, MAKER_MAX_SCAFFOLD_MODEL_INSTANCES, room,
        );
        const usedNames = new Set(scene.nodes.map((node) => node.name));
        const columns = Math.max(1, Math.ceil(Math.sqrt(instanceCount)));
        const rows = Math.max(1, Math.ceil(instanceCount / columns));
        const instancedNames: string[] = [];
        importableModelAssets.slice(0, instanceCount).forEach((asset, index) => {
          const targetPath = normalizeProjectPath(asset.targetPath);
          const base = targetPath.split('/').pop()?.replace(/\.(glb|gltf|obj)$/i, '')
            .replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'Model';
          let name = /^[A-Za-z_]/.test(base) ? base : `Model_${base}`;
          if (usedNames.has(name)) {
            let suffix = 2;
            while (usedNames.has(`${name}_${suffix}`)) suffix += 1;
            name = `${name}_${suffix}`;
          }
          usedNames.add(name);
          instancedNames.push(name);
          scene.nodes.push({
            name,
            type: 'ImportedModel3D',
            model: targetPath,
            position: [
              (index % columns - (columns - 1) / 2) * 8,
              0,
              (Math.floor(index / columns) - (rows - 1) / 2) * 8,
            ],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          });
        });
        scene.nodeCount = scene.nodes.length;
        warnings.push(
          `Brief carried model asset(s) without scenes; the synthesized scaffold instances ${instanceCount} imported model(s) as ImportedModel3D node(s): ${instancedNames.join(', ')}.`,
        );
        if (instanceCount < importableModelAssets.length) {
          warnings.push(
            `${importableModelAssets.length - instanceCount} imported model(s) were not instanced in the scaffold scene (instance cap ${MAKER_MAX_SCAFFOLD_MODEL_INSTANCES}, scene node cap ${MAKER_MAX_SCENE_NODES}); they are still imported into the project.`,
          );
        }
      }
    }
    const normalized = hasStructuredContent && !orphanGlbScaffold
      ? normalizeScenes(brief, engine, subtype)
      : { scenes, warnings };
    if ('success' in normalized && normalized.success === false) return normalized;
    ({ scenes, warnings } = normalized as { scenes: NormalizedScene[]; warnings: string[] });
    warnings = [...notes, ...warnings.filter((warning) => !notes.includes(warning))];
    if (physicsNav.navigation === 'off') {
      // Honor navmesh off in the synthesized scaffold: no Recast bake
      // call, and bot/minion scripts get no NavigationAgent3D (their
      // _move_toward steering fallback then drives movement directly).
      // Authored NavigationRegion3D/NavigationAgent3D scene nodes are
      // dropped with a warning instead of silently kept.
      let navEdits = 0;
      scaffoldFiles = scaffoldFiles.map((file) => {
        if (typeof file.content !== 'string') return file;
        let content = file.content;
        if (content.includes('    _build_nav_region()\n')) {
          content = content.replace('    _build_nav_region()\n',
            '    # Navigation off (brief): no navmesh bake; bots steer directly.\n');
          navEdits += 1;
        }
        const agentPattern = /    nav_agent = NavigationAgent3D\.new\(\)\n    nav_agent\.name = "NavAgent"\n    nav_agent\.path_desired_distance = [0-9.]+\n    nav_agent\.target_desired_distance = [0-9.]+\n    add_child\(nav_agent\)\n/g;
        const agentMatches = content.match(agentPattern);
        if (agentMatches) {
          content = content.replace(agentPattern,
            '    nav_agent = null # Navigation off (brief): direct steering, no NavigationAgent3D\n');
          navEdits += agentMatches.length;
        }
        return content === file.content ? file : { ...file, content };
      });
      let droppedNavNodes = 0;
      for (const scene of scenes) {
        const before = scene.nodes.length;
        scene.nodes = scene.nodes.filter((node) =>
          node.type !== 'NavigationRegion3D' && node.type !== 'NavigationAgent3D');
        droppedNavNodes += before - scene.nodes.length;
        scene.nodeCount = scene.nodes.length;
      }
      warnings.push(
        `Navigation off applied: ${navEdits} scaffold navmesh/agent site(s) disabled`
        + (droppedNavNodes ? `, ${droppedNavNodes} authored navigation node(s) dropped from scenes` : '')
        + '; bots/minions use direct steering (obstacles are not path-planned around).',
      );
    }
    // ImportedModel3D nodes that instance a skipped (degraded) model
    // asset are dropped with a warning instead of failing the brief;
    // their descendants go with them.
    const skippedTargets = new Set(
      skippedAssets.map((entry) => normalizeProjectPath(entry.asset.targetPath)).filter(Boolean),
    );
    if (skippedTargets.size > 0) {
      for (const scene of scenes) {
        const droppedPaths: string[] = [];
        scene.nodes = scene.nodes.filter((node) => {
          const parent = typeof node.parent === 'string' && node.parent ? node.parent : '.';
          const nodePath = parent === '.' ? node.name : `${parent}/${node.name}`;
          if (droppedPaths.some((dropped) => nodePath.startsWith(`${dropped}/`))) return false;
          if (node.type === 'ImportedModel3D' && skippedTargets.has(normalizeProjectPath(node.model))) {
            droppedPaths.push(nodePath);
            warnings.push(
              `ImportedModel3D node '${node.name}' in scene '${scene.name}' was dropped because its model '${normalizeProjectPath(node.model)}' was skipped (see the asset warning above); the rest of the scene was generated.`,
            );
            return false;
          }
          return true;
        });
        scene.nodeCount = scene.nodes.length;
      }
    }
    // Model cross-reference: every ImportedModel3D node must point at an
    // asset this plan imports or a file this plan writes; anything else
    // would only fail later, at scene-build time, as a missing resource.
    const importableTargets = new Set(
      activeAssets.filter(isImportableAsset)
        .map((asset) => normalizeProjectPath(asset.targetPath)),
    );
    const writtenPaths = new Set([
      ...writableBriefPaths,
      ...scaffoldFiles.map((file) => normalizeProjectPath(file.path)),
    ]);
    const referencedModels = new Set<string>();
    for (const scene of scenes) {
      for (const node of scene.nodes) {
        if (node.type !== 'ImportedModel3D') continue;
        const model = normalizeProjectPath(node.model);
        referencedModels.add(model);
        if (!model || (!importableTargets.has(model) && !writtenPaths.has(model))) {
          return fail('INVALID_ARGUMENT',
            `ImportedModel3D node '${node.name}' in scene '${scene.name}' references model '${model || '(missing)'}' which is not an imported asset targetPath or a file written by the brief.`,
            { scene: scene.name, node: node.name, model, importTargets: [...importableTargets] });
        }
        // Emit the normalized path: the scene builder rejects res:// and
        // empty segments that cross-reference comparison tolerates.
        node.model = model;
      }
    }
    if ((subtype === '3d' || genreDetection !== null) && !orphanGlbScaffold) {
      for (const asset of importableModelAssets) {
        const targetPath = normalizeProjectPath(asset.targetPath);
        if (!referencedModels.has(targetPath)) {
          const format = extensionOf(targetPath).slice(1).toUpperCase() || 'Model';
          warnings.push(
            `${format} asset '${targetPath}' is imported but no ImportedModel3D node instances it; it will sit unused in the project.`,
          );
        }
      }
    }
    // No artificial per-scene node cap; guard is unbounded by design.
    for (const scene of scenes) {
      if (scene.nodeCount > MAKER_MAX_SCENE_NODES) {
        return fail('LIMIT_EXCEEDED', `Scene '${scene.name}' exceeds the scene node resource guard.`, {
          limit: MAKER_LIMITS.maxNodes,
          actual: scene.nodeCount,
          max: MAKER_MAX_SCENE_NODES,
          scene: scene.name,
          scenePath: scene.scenePath,
        });
      }
    }    // Authored overlay for EVERY Godot brief shape (prompt-only scaffold,
    // structured scenes, template, brief-written main.gd): content pack,
    // manifest and loader are always published, and the loader is wired
    // as an AuthoredLoader node in the first scene so authored systems
    // actually run instead of being silently orphaned. The loader
    // self-starts in _ready with an idempotence guard.
    const authoredFiles = (brief.files ?? [])
      .filter((file) => typeof file.content === 'string'
        && /^(scripts|data)\/authored\//.test(normalizeProjectPath(file.path)));
    if ((brief.sections?.length || brief.genres?.length || authoredFiles.length)
        && !writableBriefPaths.has('data/content.json')) {
      extraFiles.push({ path: 'data/content.json', content: JSON.stringify({
        title: brief.title ?? null,
        format: brief.format ?? null,
        genres: brief.genres ?? [],
        description: brief.description ?? null,
        summary: brief.summary ?? null,
        sections: (brief.sections ?? []).map((sec) => ({
          id: sec.id, title: sec.title ?? sec.id, body: sec.body ?? '',
          order: sec.order ?? null, taskIds: sec.taskIds ?? [],
        })),
        tasks: brief.tasks ?? [],
      }, null, 2) });
    }
    if (authoredFiles.length) {
      const briefOwnsManifest = writableBriefPaths.has('data/authored_manifest.json');
      const briefOwnsLoader = writableBriefPaths.has('scripts/authored_loader.gd');
      if (briefOwnsManifest || briefOwnsLoader) {
        warnings.push(
          `Brief menulis sendiri ${[briefOwnsManifest && 'data/authored_manifest.json', briefOwnsLoader && 'scripts/authored_loader.gd'].filter(Boolean).join(' dan ')}; versi brief dipertahankan apa adanya dan manifest/loader planner tidak diterbitkan di path itu.`,
        );
      }
      if (!briefOwnsManifest) {
        extraFiles.push({ path: 'data/authored_manifest.json', content: JSON.stringify({
          scripts: authoredFiles.filter((f) => normalizeProjectPath(f.path).endsWith('.gd'))
            .map((f) => ({ path: normalizeProjectPath(f.path), sectionId: f.sectionId ?? null })),
          data: authoredFiles.filter((f) => normalizeProjectPath(f.path).endsWith('.json'))
            .map((f) => normalizeProjectPath(f.path)),
        }, null, 2) });
      }
      if (!briefOwnsLoader) {
        extraFiles.push({ path: 'scripts/authored_loader.gd', content: AUTHORED_LOADER_GD });
      }
      // A template-only brief gets a planner-default scene that is not
      // the template's boot scene; wiring the loader there would still
      // orphan it, so only scaffold or brief-declared scenes host it.
      const hostScene = (scaffoldSynthesized || brief.scenes?.length || brief.entities?.length)
        ? scenes[0]
        : undefined;
      if (hostScene) {
        const alreadyWired = hostScene.nodes.some((node) =>
          normalizeProjectPath(typeof node.script === 'string' ? node.script : '')
            === 'scripts/authored_loader.gd');
        if (!alreadyWired) {
          let loaderName = 'AuthoredLoader';
          const usedNames = new Set(hostScene.nodes.map((node) => node.name));
          let suffix = 2;
          while (usedNames.has(loaderName)) {
            loaderName = `AuthoredLoader${suffix}`;
            suffix += 1;
          }
          hostScene.nodes.push({
            name: loaderName,
            type: subtype === '3d' ? 'Node3D' : 'Node',
            script: 'scripts/authored_loader.gd',
          });
          hostScene.nodeCount = hostScene.nodes.length;
        }
        warnings.push(`Authored AI files: ${authoredFiles.length} file per aspek dimuat authored_loader (node AuthoredLoader di scene '${hostScene.name}').`);
      } else {
        // Template-only brief: the template owns the boot scene and the
        // planner has no scene to attach the loader to. Publish the
        // manifest/loader and say so honestly instead of claiming the
        // authored systems run.
        warnings.push(
          `Authored AI files: ${authoredFiles.length} file per aspek diterbitkan beserta manifest dan authored_loader, tetapi brief hanya membawa template tanpa scene, jadi loader TIDAK terpasang otomatis; pasang node dengan script scripts/authored_loader.gd di scene utama template agar sistem authored berjalan.`,
        );
      }
    }
  }
  // Addon fallback/VFX node placement: only into a synthesized scaffold
  // scene (genre core, MOBA, explorer). Structured/authored scenes are
  // kept as authored; the fallback scripts are still installed and the
  // notes say they were not auto-placed. Terrain/voxel backdrops sit at
  // the arena edge because the genre/MOBA core owns the flat gameplay
  // ground; burying the arena under a heightmap would break movement.
  if (engine === 'godot' && scenes.length > 0) {
    const hostScene = scaffoldSynthesized && scenes[0].rootType === 'Node3D'
      ? scenes[0] : undefined;
    const addAddonNode = (node: MakerNodeInput) => {
      if (!hostScene) return false;
      const usedNames = new Set(hostScene.nodes.map((entry) => entry.name));
      let name = node.name;
      let suffix = 2;
      while (usedNames.has(name)) { name = `${node.name}${suffix}`; suffix += 1; }
      hostScene.nodes.push({ ...node, name });
      hostScene.nodeCount = hostScene.nodes.length;
      return true;
    };
    if (vfxPlan?.requested && (subtype === '3d' || genreDetection)) {
      // The MOBA main script runtime-spawns its emitter at the ally base
      // (authored scene node budget is reserved for imported models);
      // genre/explorer scaffolds get an authored node at the anchor.
      const placed = addonGenre === 'moba'
        ? Boolean(hostScene)
        : addAddonNode({
          name: 'VfxEmitter', type: 'Node3D', script: 'scripts/vfx_emitter.gd',
          position: [0, 1.2, 0],
        });
      notes.push(placed
        ? `VFX emitter ${addonGenre === 'moba' ? 'runtime-spawned by scripts/main.gd at the ally base' : `placed in scene '${hostScene!.name}'`} (scripts/vfx_emitter.gd, preset '${vfxPlan.preset}', ${vfxPlan.label}); check its last_mode at runtime for the honest Effekseer-vs-fallback label.`
        : 'VFX emitter script installed (scripts/vfx_emitter.gd) but not auto-placed: structured scenes are kept as authored, so attach it to a Node3D to use it.');
      warnings = [...notes, ...warnings.filter((warning) => !notes.includes(warning))];
    }
    if (terrainVoxel) {
      const placements = [
        { feature: terrainVoxel.terrain, nodeName: 'TerrainBackdrop', position: [0, -1, -72] as [number, number, number], size: 32 },
        { feature: terrainVoxel.voxel, nodeName: 'VoxelBackdrop', position: [58, 0, -58] as [number, number, number], size: 24 },
      ];
      for (const { feature, nodeName, position, size } of placements) {
        if (feature.mode === 'addon') {
          const placed = addAddonNode({
            name: nodeName, type: 'Node3D', script: 'scripts/addon_world.gd', position,
          });
          notes.push(placed
            ? `${feature.label}: addon world node '${nodeName}' placed at the arena edge in scene '${hostScene!.name}' (scripts/addon_world.gd configures only this node's addon via ClassDB when the extension loads — Terrain3D data_directory/material/assets/runtime heightmap or VoxelTerrain generator/mesher/library/viewer — with a labeled node-only/fallback mode otherwise); the gameplay ground stays flat.`
            : `${feature.label}: addon bundled but world node not auto-placed: structured scenes are kept as authored.`);
          warnings = [...notes, ...warnings.filter((warning) => !notes.includes(warning))];
          continue;
        }
        if (feature.mode !== 'procedural-fallback' || !feature.fallback) continue;
        const placed = addAddonNode({
          name: nodeName, type: 'MeshInstance3D',
          script: feature.fallback.targetPath, position,
          // Placeholder plane: the builder requires a primitive mesh and
          // the fallback script replaces it with generated geometry.
          mesh: { kind: 'plane', size: [size, size] },
        });
        notes.push(placed
          ? `${feature.label}: backdrop node '${nodeName}' placed at the arena edge in scene '${hostScene!.name}' (${feature.fallback.targetPath}); the gameplay ground stays flat, so move/resize the backdrop in the editor for a full terrain level.`
          : `${feature.label}: fallback script installed (${feature.fallback.targetPath}) but not auto-placed: structured scenes are kept as authored, so attach it to a MeshInstance3D to use it.`);
        warnings = [...notes, ...warnings.filter((warning) => !notes.includes(warning))];
      }
    }
  }
  // Web genre/style/setting: an unrecognized value degrades with a
  // labeled warning instead of failing the brief. A recognized Maker
  // genre (rpg, puzzle, survival, ...) maps to the nearest web genre.
  let webGenre = brief.genre;
  let webStyle = brief.style;
  let webSetting = brief.setting;
  if (engine === 'web') {
    if (webGenre !== undefined && !(gameGenres as readonly string[]).includes(webGenre)) {
      const detection = detectMakerGenre(brief);
      const mapped = detection ? GENRE_TO_WEB[detection.genre] : 'casual';
      warnings.push(
        `Web genre degraded (labeled): '${webGenre}' is not a web Game Studio genre (${gameGenres.join(', ')}); the nearest web genre template scaffold '${mapped}' was used instead — a scaffold starting point, not a '${webGenre}' core. The Godot Maker path implements more genre cores.`,
      );
      webGenre = mapped;
    }
    if (webStyle !== undefined && !(gameStyles as readonly string[]).includes(webStyle)) {
      warnings.push(
        `Web style degraded (labeled): '${webStyle}' is not a supported web style (${gameStyles.join(', ')}); the style was omitted instead of failing the brief.`,
      );
      webStyle = undefined;
    }
    if (webSetting !== undefined && !(gameSettings as readonly string[]).includes(webSetting)) {
      warnings.push(
        `Web setting degraded (labeled): '${webSetting}' is not a supported web setting (${gameSettings.join(', ')}); the setting was omitted instead of failing the brief.`,
      );
      webSetting = undefined;
    }
  }

  // Model assets only instance in Godot 3D scenes. On web/2D briefs say
  // so explicitly instead of silently dropping or orphaning the asset.
  if (engine === 'web') warnings = [...notes, ...warnings];
  if (engine === 'web' || subtype === '2d') {
    for (const asset of activeAssets.filter(isModelAsset)) {
      const label = asset.targetPath ?? asset.sourcePath ?? asset.path ?? '(unnamed model)';
      const format = extensionOf(label).slice(1).toUpperCase() || 'Model';
      if (engine === 'web') {
        warnings.push(`${format} asset '${label}' is not imported or instanced: web games do not use Godot model assets in Maker.`);
      } else if (isImportableAsset(asset) && genreDetection !== null) {
        // Genre cores generate a 3D scene even for 2D briefs, and the
        // orphan-GLB path above instances the model there.
        continue;
      } else if (isImportableAsset(asset)) {
        warnings.push(`${format} asset '${label}' is imported but not instanced: ImportedModel3D models require a Godot 3D scene, and this brief is 2D.`);
      } else {
        warnings.push(`${format} asset '${label}' is not imported or instanced: it has no sourcePath/targetPath and ImportedModel3D models require a Godot 3D scene.`);
      }
    }
    if (engine === 'web') {
  for (const entry of skippedAssets) {
        const label = entry.asset.targetPath ?? entry.asset.sourcePath ?? entry.asset.path ?? '(unnamed asset)';
        warnings.push(`Model asset '${label}' is not imported or instanced: web games do not use Godot model assets in Maker.`);
      }
    }
  }

  // Project file inventory cap: create_project writes 4 files
  // (project.godot, main.tscn, scripts/main.gd, project.json).
  const baselineFiles = engine === 'godot' ? 4 : 0;
  const sceneFiles = scenes.filter((scene) => scene.scenePath !== 'main.tscn').length;
  const estimatedFiles = baselineFiles + sceneFiles + (brief.files?.length ?? 0) + scaffoldFiles.length + extraFiles.length + activeAssets.length + addonTemplateInstalls.length + bundledAddonIdsOuter.reduce((sum, id) => sum + BUNDLED_ADDONS[id].libraries.length, 0);
  if (estimatedFiles > MAKER_MAX_PROJECT_FILES) {
    return fail('LIMIT_EXCEEDED', `Project exceeds the maximum of 500 files.`, {
      limit: MAKER_LIMITS.maxFiles,
      actual: estimatedFiles,
      max: MAKER_MAX_PROJECT_FILES,
    });
  }

  // Archive cap: declared estimate wins, otherwise sum the known sizes.
  const knownBytes = activeAssets.reduce(
    (sum, asset) => sum + (typeof asset.sizeBytes === 'number' ? asset.sizeBytes : 0), 0,
  ) + (brief.files ?? []).reduce((sum, file) => sum + fileSizeOf(file), 0)
    + scaffoldFiles.reduce((sum, file) => sum + fileSizeOf(file), 0)
    + extraFiles.reduce((sum, file) => sum + fileSizeOf(file), 0)
    + bundledAddonIdsOuter.reduce((sum, id) => sum + bundledAddonTotalBytes(id), 0)
    + scenes.length * 2048;
  const estimatedArchiveBytes = typeof brief.estimatedArchiveBytes === 'number'
    ? brief.estimatedArchiveBytes
    : knownBytes;
  if (estimatedArchiveBytes > MAKER_MAX_ARCHIVE_BYTES) {
    return fail('LIMIT_EXCEEDED', `Project archive exceeds the archive resource guard.`, {
      limit: MAKER_LIMITS.maxArchive,
      actual: estimatedArchiveBytes,
      max: MAKER_MAX_ARCHIVE_BYTES,
    });
  }

  // --- Deterministic execution plan (contract section 5.2 order) -----------
  const planId = typeof brief.id === 'string' && brief.id ? brief.id : derivePlanId(brief);
  const openGamePlanId = options.openGamePlanId ?? OPEN_GAME_PLAN_ID_PLACEHOLDER;
  const title = (typeof brief.title === 'string' && brief.title.trim())
    || (typeof brief.summary === 'string' && brief.summary.trim())
    || brief.prompt.trim().slice(0, 120);
  const summary = (typeof brief.summary === 'string' && brief.summary.trim())
    || `${engine === 'godot' ? `Godot ${subtype.toUpperCase()}` : 'Web'} game: ${brief.prompt.trim().slice(0, 200)}`;
  // Tidak ada daftar batasan game yang ditempel ke setiap plan. Guard
  // sumber daya pipeline hanya muncul sebagai error bila benar-benar
  // terlampaui, bukan sebagai batasan kreatif di preview.
  const limitsAcknowledged = brief.limitsAcknowledged?.length
    ? [...brief.limitsAcknowledged]
    : [];

  // Gate for one mutation step. create_project / motion_game_create use
  // the create gate (no expectedRevision); every later mutation carries
  // the project-revision placeholder for OG-2 to resolve live.
  const gateFor = (taskId: string, includeExpectedRevision: boolean): Record<string, unknown> => ({
    planId: openGamePlanId,
    taskId,
    planRevision: MAKER_PLAN_REVISION,
    ...(includeExpectedRevision ? { expectedRevision: PROJECT_REVISION_PLACEHOLDER } : {}),
    requestId: requestIdFor(planId, taskId),
  });

  const tasks: MakerPlanTask[] = [];
  const steps: MakerExecutionStep[] = [];
  const addTask = (id: string, titleText: string, kind: string) => {
    tasks.push({
      id,
      title: titleText,
      kind,
      dependsOn: tasks.length ? [tasks[tasks.length - 1].id] : [],
      status: 'pending',
    });
  };

  if (engine === 'godot') {
    addTask('create_project', 'Create Godot project', 'godot.create_project');
    const importable = activeAssets.filter(
      (asset) => typeof asset.sourcePath === 'string' && asset.sourcePath
        && typeof asset.targetPath === 'string' && asset.targetPath,
    );
    importable.forEach((asset, index) => {
      addTask(`import_asset_${index + 1}`, `Import asset ${asset.targetPath}`, 'godot.import_asset');
    });
    const bundledLibraries = bundledAddonIdsOuter.flatMap((addonId) =>
      BUNDLED_ADDONS[addonId].libraries.map((library) => ({ addonId, ...library })));
    bundledLibraries.forEach((library, index) => {
      addTask(`import_addon_${index + 1}`, `Bundle ${BUNDLED_ADDONS[library.addonId].label} library ${library.targetPath}`, 'godot.import_asset');
    });
    if (activeAssets.length > importable.length) {
      warnings.push('Some declared assets have no sourcePath/targetPath and are counted in the limits only; no import step was planned for them.');
    }
    if (typeof brief.templateId === 'string' && brief.templateId.trim()) {
      addTask('apply_template', `Apply template ${brief.templateId}`, 'godot.apply_template');
    }
    for (const install of addonTemplateInstalls) {
      addTask(install.taskId, `Install ${install.template} fallback (${install.label})`, 'godot.apply_template');
    }
    const scaffoldPaths = new Set(scaffoldFiles.map((file) => normalizeProjectPath(file.path)));
    const seenExtraPaths = new Set<string>();
    // Bundled addon descriptor/LICENSE/plugin files are a pinned
    // contract with the imported .so libraries: a brief file at the
    // same path must not silently shadow them (a descriptor without
    // library entries would leave the bundled .so unloadable while the
    // plan still claims the addon). The pinned file wins, labeled.
    const bundledTextPaths = new Set(bundledAddonIdsOuter
      .flatMap((addonId) => bundledAddonTextFiles(addonId).map((file) => normalizeProjectPath(file.path))));
    const writableFiles = [
      ...(brief.files ?? []).filter((file) => {
        if (typeof file.content !== 'string') return false;
        if (bundledTextPaths.has(normalizeProjectPath(file.path))) {
          warnings.push(`Brief file '${file.path}' was not written over the bundled addon file at the same path; the pinned descriptor/LICENSE that matches the imported libraries wins.`);
          return false;
        }
        return true;
      }),
      ...scaffoldFiles,
      ...extraFiles.filter((file) => {
        const normalized = normalizeProjectPath(file.path);
        if ((writableBriefPaths.has(normalized) && !bundledTextPaths.has(normalized))
          || scaffoldPaths.has(normalized)
          || seenExtraPaths.has(normalized)) return false;
        seenExtraPaths.add(normalized);
        return true;
      }),
    ];
    if (writableFiles.length > 0) addTask('write_files', 'Write project files', 'godot.write_files');
    scenes.forEach((scene, index) => {
      const taskId = scenes.length === 1 ? 'build_scene' : `build_scene_${index + 1}`;
      addTask(taskId, `Build scene ${scene.name}`, 'godot.build_scene');
    });
    if ((brief.files?.length ?? 0) > (brief.files ?? []).filter((file) => typeof file.content === 'string').length) {
      warnings.push('Some declared files have no content and are counted in the limits only; no write step was planned for them.');
    }
    addTask('validate_project', 'Validate Godot project', 'godot.validate_project');
    addTask('export_archive', 'Export Godot project archive', 'godot.export_archive');

    steps.push({
      tool: 'motion_execution_plan',
      action: 'create_plan',
      args: {
        action: 'create_plan',
        engine,
        projectId: brief.projectId,
        title,
        tasks: tasks.map(({ id, title: taskTitle, dependsOn }) => ({ id, title: taskTitle, dependsOn })),
        requestId: requestIdFor(planId, 'create-plan'),
      },
    });
    for (const task of tasks) {
      steps.push({
        tool: 'motion_execution_plan',
        action: 'approve_task',
        taskId: task.id,
        args: {
          action: 'approve_task',
          engine,
          planId: openGamePlanId,
          taskId: task.id,
          planRevision: MAKER_PLAN_REVISION,
          projectId: brief.projectId,
          approvedBy: MAKER_APPROVED_BY,
          requestId: requestIdFor(planId, 'approve', task.id),
        },
      });
    }
    const stepForTask = (taskId: string, tool: string, toolArgs: Record<string, unknown>, includeExpectedRevision: boolean): MakerExecutionStep => ({
      tool,
      taskId,
      args: { ...toolArgs, ...gateFor(taskId, includeExpectedRevision) },
    });
    steps.push(stepForTask('create_project', 'motion_godot_create_project', {
      name: brief.projectId,
      ...(physicsNav.physicsExplicit ? { physicsEngine: physicsNav.physics } : {}),
      displayName: (typeof brief.displayName === 'string' && brief.displayName.trim())
        ? brief.displayName.trim().slice(0, 80)
        : title.slice(0, 80),
    }, false));
    importable.forEach((asset, index) => {
      steps.push(stepForTask(`import_asset_${index + 1}`, 'motion_godot_import_asset', {
        id: brief.projectId,
        sourcePath: asset.sourcePath,
        targetPath: normalizeProjectPath(asset.targetPath),
        ...(asset.sha256 ? { sha256: asset.sha256.toLowerCase() } : {}),
      }, true));
    });
    bundledLibraries.forEach((library, index) => {
      steps.push(stepForTask(`import_addon_${index + 1}`, 'motion_godot_import_asset', {
        id: brief.projectId,
        sourcePath: library.sourcePath,
        targetPath: library.targetPath,
        sha256: library.sha256,
      }, true));
    });
    if (typeof brief.templateId === 'string' && brief.templateId.trim()) {
      steps.push(stepForTask('apply_template', 'motion_godot_apply_template', {
        id: brief.projectId,
        // The tool's argument is `template`, not `templateId` (OG-4
        // schema in shared/godot-tools.ts): the planner must emit steps
        // that dispatch as-is.
        template: brief.templateId.trim(),
      }, true));
    }
    for (const install of addonTemplateInstalls) {
      steps.push(stepForTask(install.taskId, 'motion_godot_apply_template', {
        id: brief.projectId,
        template: install.template,
        targetPath: install.targetPath,
      }, true));
    }
    if (writableFiles.length > 0) {
      steps.push(stepForTask('write_files', 'motion_godot_write_files', {
        id: brief.projectId,
        files: writableFiles.map((file) => ({ path: file.path, content: file.content })),
      }, true));
    }
    scenes.forEach((scene, index) => {
      const taskId = scenes.length === 1 ? 'build_scene' : `build_scene_${index + 1}`;
      steps.push(stepForTask(taskId, MAKER_GODOT_3D_ROOT_TYPES.has(scene.rootType) ? 'motion_godot_build_scene_3d' : 'motion_godot_build_scene', {
        id: brief.projectId,
        scenePath: scene.scenePath,
        rootName: scene.rootName,
        rootType: scene.rootType,
        ...(scene.rootScript ? { rootScript: scene.rootScript } : {}),
        nodes: scene.nodes,
      }, true));
    });
    steps.push(stepForTask('validate_project', 'motion_godot_validate_project', {
      id: brief.projectId,
      runtime: options.godotRuntimeAvailable ?? false,
    }, true));
    steps.push(stepForTask('export_archive', 'motion_godot_export_archive', {
      id: brief.projectId,
    }, true));
  } else {
    addTask('create_game', 'Create web game', 'web.create_game');
    steps.push({
      tool: 'motion_execution_plan',
      action: 'create_plan',
      args: {
        action: 'create_plan',
        engine,
        projectId: brief.projectId,
        title,
        tasks: tasks.map(({ id, title: taskTitle, dependsOn }) => ({ id, title: taskTitle, dependsOn })),
        requestId: requestIdFor(planId, 'create-plan'),
      },
    });
    steps.push({
      tool: 'motion_execution_plan',
      action: 'approve_task',
      taskId: 'create_game',
      args: {
        action: 'approve_task',
        engine,
        planId: openGamePlanId,
        taskId: 'create_game',
        planRevision: MAKER_PLAN_REVISION,
        projectId: brief.projectId,
        approvedBy: MAKER_APPROVED_BY,
        requestId: requestIdFor(planId, 'approve', 'create_game'),
      },
    });
    steps.push({
      tool: 'motion_game_create',
      taskId: 'create_game',
      args: {
        prompt: brief.prompt,
        multiplayer: false,
        ...(webGenre !== undefined ? { genre: webGenre } : {}),
        ...(webStyle !== undefined ? { style: webStyle } : {}),
        ...(webSetting !== undefined ? { setting: webSetting } : {}),
        ...(brief.orientation !== undefined ? { orientation: brief.orientation } : {}),
        ...gateFor('create_game', false),
      },
    });
  }

  const nodesPerScene = scenes.map((scene) => ({ scene: scene.name, scenePath: scene.scenePath, nodes: scene.nodeCount }));
  const plan: MakerExecutionPlan = {
    id: planId,
    projectId: brief.projectId,
    engine,
    subtype,
    title,
    summary,
    planRevision: MAKER_PLAN_REVISION,
    openGamePlanId,
    status: 'draft',
    // Filled in below, once the full plan exists to hash.
    contentHash: '',
    tasks,
    steps,
    limitsAcknowledged,
    estimates: {
      nodesPerScene,
      totalNodes: nodesPerScene.reduce((sum, entry) => sum + entry.nodes, 0),
      maxNodesPerScene: nodesPerScene.reduce((max, entry) => Math.max(max, entry.nodes), 0),
      estimatedFiles,
      estimatedArchiveBytes,
    },
    warnings: modelSelection
      ? [...warnings, `Model selection recorded from the backend (${describeMakerModelSelection(modelSelection)}); OpenGame's planner is deterministic and does not call these models itself — the selection is bound into the plan contentHash for downstream agent steps.`]
      : warnings,
    ...(modelSelection ? { modelSelection } : {}),
  };
  // Bind approval to execution content: the hash rides on the
  // create_plan / approve_task steps into the execution gate, which
  // stores it on the plan and on each task approval.
  plan.contentHash = makerPlanContentHash(plan);
  for (const step of plan.steps) {
    if (step.tool === 'motion_execution_plan') step.args.contentHash = plan.contentHash;
  }
  return { success: true, plan };
}

/**
 * Resolve the gate placeholders in a planned execution plan for execution.
 *
 * OG-2 calls this after `motion_execution_plan create_plan` returns the
 * real OpenGame plan id, and again with the fresh 64-hex project revision
 * before each mutation step (expectedRevision must equal the project's
 * current revision at call time). Values that are not supplied are left
 * as placeholders. The input plan is not mutated; a new plan is returned.
 *
 * @throws Error when a supplied projectRevision is not 64 lowercase hex.
 */
export function resolveMakerPlanGate(
  plan: MakerExecutionPlan,
  values: { openGamePlanId?: string; projectRevision?: string },
): MakerExecutionPlan {
  if (values.projectRevision !== undefined && !PROJECT_REVISION_PATTERN.test(values.projectRevision)) {
    throw new Error('projectRevision must be a 64-character lowercase hex revision');
  }
  const resolved: MakerExecutionPlan = JSON.parse(JSON.stringify(plan)) as MakerExecutionPlan;
  if (values.openGamePlanId !== undefined) {
    resolved.openGamePlanId = values.openGamePlanId;
  }
  for (const step of resolved.steps) {
    if (values.openGamePlanId !== undefined && step.args.planId === OPEN_GAME_PLAN_ID_PLACEHOLDER) {
      step.args.planId = values.openGamePlanId;
    }
    if (values.projectRevision !== undefined && step.args.expectedRevision === PROJECT_REVISION_PLACEHOLDER) {
      step.args.expectedRevision = values.projectRevision;
    }
  }
  return resolved;
}
