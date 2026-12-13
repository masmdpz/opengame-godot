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
  SCAFFOLD_UNIT_RIG_GD,
  SCAFFOLD_2D_COIN_GD, SCAFFOLD_EXPLORER_MAIN_GD, SCAFFOLD_MINIMAP_GD, SCAFFOLD_ORB_GD, SCAFFOLD_2D_ENEMY_GD, SCAFFOLD_2D_MAIN_GD, SCAFFOLD_2D_PLAYER_GD,
} from './maker-scaffold.ts';
import {
  detectMakerGenre, GENRE_INFO, GENRE_MAIN_GD, GENRE_TO_WEB, genreStatusLines,
  type GenreDetection,
} from './maker-genres.ts';

export { MAKER_APPROVED_BY };

/** Maximum child nodes per scene (2D and 3D builders). */
export const MAKER_MAX_SCENE_NODES = 200;
/** Maximum bytes per written file / imported asset. */
export const MAKER_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Maximum files in one Godot project inventory. */
export const MAKER_MAX_PROJECT_FILES = 500;
/** Maximum bytes of an exported Godot project archive. */
export const MAKER_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

/** Limit ids named in LIMIT_EXCEEDED details (contract section 9). */
export const MAKER_LIMITS = {
  maxNodes: 'max-200-nodes',
  maxFile: 'max-8mib-file',
  maxFiles: 'max-500-files',
  maxArchive: 'max-256mib-archive',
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
  /** Declared size in bytes; drives the 8 MiB and archive pre-checks. */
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
  tasks?: Array<{ id?: string; title?: string; kind?: string; status?: string }>;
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
  /** Web brief extras (validated against the Game Studio contract). */
  genre?: string;
  style?: string;
  setting?: string;
  orientation?: 'landscape' | 'portrait';
  /** Declared archive size in bytes; estimated from assets/files otherwise. */
  estimatedArchiveBytes?: number;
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
};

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
            `File '${String(file?.path ?? '')}' exceeds the maximum of 8 MiB per file.`,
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
      asset, skipped: true,
      warning: `${extension.slice(1).toUpperCase()} model '${label}' was not imported: it is declared non-self-contained (external buffers/textures would not travel with the project archive). Re-export it as a self-contained GLB; the rest of the brief was generated without this asset.`,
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
      warning: `glTF model '${label}' is imported only if it is self-contained (embedded or data-URI buffers/images, including skins/animations); external .bin/texture references fail the import step by name.`,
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
 * fighting, sports, plus honestly degraded neighbours). The authored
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
 * LAN multiplayer nodes for the 3D scaffold: the ENet session script,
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
 *   - LIMIT_EXCEEDED (400) with details.limit naming the limit:
 *     max-200-nodes, max-8mib-file, max-500-files, max-256mib-archive.
 *   - UNSUPPORTED (400) with details.feature: engine / subtype only
 *     (a foreign engine such as unity/unreal). Skeletal animation and
 *     LAN multiplayer are implemented in the scaffold; a reference
 *     image and unimportable model assets (FBX, non-self-contained or
 *     compression-declaring GLB/glTF) degrade with explicit warnings
 *     instead of failing the brief.
 *   - INVALID_ARGUMENT (400) for malformed briefs (bad project id, empty
 *     prompt, unknown node/root type, unknown web genre/style/setting,
 *     duplicate asset targetPath, malformed asset sha256, or an
 *     ImportedModel3D model matching no imported asset / written file).
 */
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

  // Feature enrichment instead of rejection: skeletal animation and LAN
  // multiplayer are implemented in the scaffold, a reference image and
  // unimportable model assets degrade with labeled warnings. `notes`
  // land in plan.warnings and (for scaffold briefs) README-MAKER.md, so
  // nothing the brief asked for is silently dropped or claimed.
  const dispositions = (brief.assets ?? []).map(classifyMakerAsset);
  const activeAssets = dispositions.filter((entry) => !entry.skipped).map((entry) => entry.asset);
  const skippedAssets = dispositions.filter((entry) => entry.skipped);
  const hasStructuredContent = engine === 'godot' && Boolean(brief.scenes?.length || brief.entities?.length
    || brief.files?.some((file) => typeof file.content === 'string')
    || (typeof brief.templateId === 'string' && brief.templateId.trim()));
  const scaffoldFeatures = detectScaffoldFeatures(brief);
  const genreDetection = engine === 'godot' ? detectMakerGenre(brief) : null;
  const notes: string[] = [];
  const extraFiles: MakerFileInput[] = [];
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
      notes.push('Multiplayer implemented as ENet client-server: dedicated headless server (--server), host (H / --host) or join (J / --join=<ip>), lobby rooms with ready/start and quick match, server-authoritative player-hero state (position/HP/mana/cooldown/gold/XP/level/K-D/score) with intent validation (cooldown/mana/range/target/spam/speed) and rejection logging, 20 Hz snapshot replication with remote interpolation, local prediction with reconciliation, and reconnect by stable player token. LAN/direct-IP only: no NAT traversal, matchmaking service, accounts or encryption; local bots/minions/structures run per peer and are not replicated; offline bots remain the default. Hosts without a Godot binary (OASIS backend in Termux) can serve the same game via the backend Node server: client joins with --transport=oasis-ws --join=<lan-ip> --port=<port> (protocol oasis-net-v1).');
    } else if (engine === 'godot') {
      notes.push('Multiplayer supported as ENet client-server: scripts/net_session.gd is included (dedicated --server mode, lobby rooms, server-authoritative player state with intent validation, reconnect token; MultiplayerSpawner/MultiplayerSynchronizer nodes are accepted by the scene builder). Structured scenes are kept as authored, so attach net_session.gd to a node and add a MultiplayerSpawner to wire it up. LAN/direct-IP only: no NAT traversal or matchmaking service.');
      extraFiles.push({ path: 'scripts/net_session.gd', content: SCAFFOLD_NET_SESSION_GD });
    } else {
      notes.push('Multiplayer requested but degraded: web games are single-player in Maker, so the game was generated as single-player. The ENet LAN scaffold is available on Godot briefs.');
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
      return fail('LIMIT_EXCEEDED', `Asset exceeds the maximum file size of 8 MiB.`, {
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
      return fail('LIMIT_EXCEEDED', `File exceeds the maximum file size of 8 MiB.`, {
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
      scenes = scaffold.scenes;
      // Brief-written files win over scaffold files at the same path.
      scaffoldFiles = scaffold.files.filter(
        (file) => !writableBriefPaths.has(normalizeProjectPath(file.path)),
      );
      if (!hasStructuredContent) {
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
    // Per-scene node cap (200 child nodes per scene).
    for (const scene of scenes) {
      if (scene.nodeCount > MAKER_MAX_SCENE_NODES) {
        return fail('LIMIT_EXCEEDED', `Scene '${scene.name}' exceeds the maximum of 200 child nodes per scene.`, {
          limit: MAKER_LIMITS.maxNodes,
          actual: scene.nodeCount,
          max: MAKER_MAX_SCENE_NODES,
          scene: scene.name,
          scenePath: scene.scenePath,
        });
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
        `Web genre degraded (labeled): '${webGenre}' is not a web Game Studio genre (${gameGenres.join(', ')}); the nearest web genre '${mapped}' was used instead. The Godot Maker path implements more genre cores.`,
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
  const estimatedFiles = baselineFiles + sceneFiles + (brief.files?.length ?? 0) + scaffoldFiles.length + extraFiles.length + activeAssets.length;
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
    + scenes.length * 2048;
  const estimatedArchiveBytes = typeof brief.estimatedArchiveBytes === 'number'
    ? brief.estimatedArchiveBytes
    : knownBytes;
  if (estimatedArchiveBytes > MAKER_MAX_ARCHIVE_BYTES) {
    return fail('LIMIT_EXCEEDED', `Project archive exceeds the maximum of 256 MiB.`, {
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
  const limitsAcknowledged = brief.limitsAcknowledged?.length
    ? [...brief.limitsAcknowledged]
    : engine === 'godot'
      ? ['max-200-nodes', 'max-8mib-file', 'max-500-files', 'max-256mib-archive']
      : ['max-8mib-file', 'max-500-files', 'max-256mib-archive'];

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
    if (activeAssets.length > importable.length) {
      warnings.push('Some declared assets have no sourcePath/targetPath and are counted in the limits only; no import step was planned for them.');
    }
    if (typeof brief.templateId === 'string' && brief.templateId.trim()) {
      addTask('apply_template', `Apply template ${brief.templateId}`, 'godot.apply_template');
    }
    const writableFiles = [
      ...(brief.files ?? []).filter((file) => typeof file.content === 'string'),
      ...scaffoldFiles,
      ...extraFiles.filter((file) => !writableBriefPaths.has(normalizeProjectPath(file.path))),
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
    if (typeof brief.templateId === 'string' && brief.templateId.trim()) {
      steps.push(stepForTask('apply_template', 'motion_godot_apply_template', {
        id: brief.projectId,
        // The tool's argument is `template`, not `templateId` (OG-4
        // schema in shared/godot-tools.ts): the planner must emit steps
        // that dispatch as-is.
        template: brief.templateId.trim(),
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
    warnings,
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
