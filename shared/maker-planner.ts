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
  /** GLB assets must be self-contained; false is UNSUPPORTED. */
  selfContained?: boolean;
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
  /** Non-null in Phase 1 is UNSUPPORTED (contract 5.1, 10). */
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
const MODEL_EXTENSIONS = new Set(['.obj', '.fbx', '.gltf']);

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
 * source/target paths, not the bytes at `sourcePath`.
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
 * both input paths. Returns a planner error, or null when within limits.
 * Asset byte sizes cannot be re-derived from steps (sourcePath only);
 * the import tool and archive export keep their own bounds.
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
  for (const step of plan.steps ?? []) {
    if (step.tool === 'motion_godot_build_scene' || step.tool === 'motion_godot_build_scene_3d') {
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
        const bytes = typeof file?.content === 'string' ? Buffer.byteLength(file.content, 'utf8') : 0;
        inlineBytes += bytes;
        if (bytes > MAKER_MAX_FILE_BYTES) {
          return fail('LIMIT_EXCEEDED',
            `File '${String(file?.path ?? '')}' exceeds the maximum of 8 MiB per file.`,
            { limit: MAKER_LIMITS.maxFile, actual: bytes, max: MAKER_MAX_FILE_BYTES, path: file?.path });
        }
      }
    }
    if (step.tool === 'motion_godot_import_asset') fileCount += 1;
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

/** Normalize engine/subtype per contract section 7. */
function resolveEngine(
  rawEngine: unknown,
  rawSubtype: unknown,
): { engine: MakerEngine; subtype: MakerSubtype } | MakerPlannerError {
  const engine = typeof rawEngine === 'string' ? rawEngine.trim().toLowerCase() : '';
  const subtype = typeof rawSubtype === 'string' ? rawSubtype.trim().toLowerCase() : '';
  const normalizedSubtype = subtype.replace(/^godot-/, '');

  if (engine === 'web' || engine === 'html5' || (!engine && (subtype === 'web' || subtype === 'html5'))) {
    return { engine: 'web', subtype: 'web' };
  }
  if (engine === 'godot' || engine === '' || engine === 'godot-2d' || engine === 'godot-3d') {
    if (normalizedSubtype === '2d' || engine === 'godot-2d') return { engine: 'godot', subtype: '2d' };
    if (normalizedSubtype === '3d' || normalizedSubtype === 'godot' || engine === 'godot-3d' || !subtype) {
      return { engine: 'godot', subtype: '3d' };
    }
  }
  if (engine) {
    return unsupported(`Engine '${rawEngine}' is not supported in Maker Phase 1.`, {
      feature: 'engine',
      engine: rawEngine,
      supported: ['godot', 'web'],
    });
  }
  return unsupported(`Subtype '${rawSubtype}' is not supported in Maker Phase 1.`, {
    feature: 'subtype',
    subtype: rawSubtype,
    supported: ['2d', '3d', 'web'],
  });
}

/**
 * Scan the brief's structured feature declarations for Phase 1 exclusions.
 * The natural-language prompt is intentionally NOT scanned: features must
 * be declared structurally by the OASIS LLM planner.
 */
function findUnsupportedFeature(brief: MakerBriefInput, engine: MakerEngine): MakerPlannerError | null {
  const haystack: string[] = [];
  for (const feature of brief.features ?? []) haystack.push(String(feature).toLowerCase());
  for (const task of brief.tasks ?? []) {
    if (task.kind) haystack.push(task.kind.toLowerCase());
    if (task.title) haystack.push(task.title.toLowerCase());
  }
  const joined = haystack.join(' ');
  const has = (...words: string[]) => words.some((word) => joined.includes(word));

  if (brief.skeletalAnimation === true || has('skeletal', 'skeleton', 'retarget')) {
    return unsupported('Skeletal animation is not supported in Maker Phase 1.', {
      feature: 'skeletal-animation',
    });
  }
  // Web authoring is single-player only (game-projects.ts), and Godot
  // multiplayer is out of Phase 1 (contract sections 7 and 10).
  if (brief.multiplayer === true || has('multiplayer', 'multi-player', 'enet')) {
    return unsupported(`Multiplayer is not supported for ${engine} games in Maker Phase 1.`, {
      feature: 'multiplayer',
      engine,
    });
  }
  for (const asset of brief.assets ?? []) {
    const candidate = asset.targetPath ?? asset.sourcePath ?? asset.path ?? '';
    const extension = extensionOf(candidate);
    if (MODEL_EXTENSIONS.has(extension)) {
      return unsupported(`Model format '${extension}' is not supported; only self-contained GLB models can be imported.`, {
        feature: 'model-format',
        format: extension,
        path: candidate,
      });
    }
    if (extension === '.glb' && asset.selfContained === false) {
      return unsupported('GLB models must be self-contained in Maker Phase 1.', {
        feature: 'glb-self-contained',
        path: candidate,
      });
    }
  }
  return null;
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
      if (node.type === 'Skeleton3D' || node.type.includes('Skeleton')) {
        return unsupported('Skeletal animation is not supported in Maker Phase 1.', {
          feature: 'skeletal-animation',
          scene: name,
          node: node.name,
        });
      }
      if (node.type === 'MultiplayerSpawner' || node.type === 'MultiplayerSynchronizer') {
        return unsupported('Godot multiplayer is not supported in Maker Phase 1.', {
          feature: 'multiplayer',
          scene: name,
          node: node.name,
        });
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
 *   - UNSUPPORTED (400) with details.feature: referenceImage, engine /
 *     subtype, skeletal-animation, multiplayer, model-format (OBJ/FBX/glTF),
 *     glb-self-contained.
 *   - INVALID_ARGUMENT (400) for malformed briefs (bad project id, empty
 *     prompt, unknown node/root type, unknown web genre/style/setting).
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

  // Phase 1 exclusion: a reference image is rejected outright (5.1 / 10).
  // Any present value counts, not just a non-empty string: an object,
  // number, or array referenceImage must not slip through as "absent".
  if (brief.referenceImage !== undefined && brief.referenceImage !== null
    && !(typeof brief.referenceImage === 'string' && !brief.referenceImage.trim())) {
    return unsupported('Reference images are not supported in Maker Phase 1.', {
      feature: 'referenceImage',
    });
  }

  const resolved = resolveEngine(brief.engine, brief.subtype);
  if ('success' in resolved && resolved.success === false) return resolved;
  const { engine, subtype } = resolved as { engine: MakerEngine; subtype: MakerSubtype };

  const unsupportedFeature = findUnsupportedFeature(brief, engine);
  if (unsupportedFeature) return unsupportedFeature;

  // --- Limit pre-checks (brief data only; nothing is written) --------------
  // Per-file cap: every declared asset and file.
  for (const asset of brief.assets ?? []) {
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
  if (engine === 'godot') {
    const normalized = normalizeScenes(brief, engine, subtype);
    if ('success' in normalized && normalized.success === false) return normalized;
    ({ scenes, warnings } = normalized as { scenes: NormalizedScene[]; warnings: string[] });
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
  } else {
    if (brief.genre !== undefined && !(gameGenres as readonly string[]).includes(brief.genre)) {
      return fail('INVALID_ARGUMENT', `Unknown web game genre '${brief.genre}'.`, {
        genre: brief.genre,
        supported: [...gameGenres],
      });
    }
    if (brief.style !== undefined && !(gameStyles as readonly string[]).includes(brief.style)) {
      return fail('INVALID_ARGUMENT', `Unknown web game style '${brief.style}'.`, {
        style: brief.style,
        supported: [...gameStyles],
      });
    }
    if (brief.setting !== undefined && !(gameSettings as readonly string[]).includes(brief.setting)) {
      return fail('INVALID_ARGUMENT', `Unknown web game setting '${brief.setting}'.`, {
        setting: brief.setting,
        supported: [...gameSettings],
      });
    }
  }

  // Project file inventory cap: create_project writes 4 files
  // (project.godot, main.tscn, scripts/main.gd, project.json).
  const baselineFiles = engine === 'godot' ? 4 : 0;
  const sceneFiles = scenes.filter((scene) => scene.scenePath !== 'main.tscn').length;
  const estimatedFiles = baselineFiles + sceneFiles + (brief.files?.length ?? 0) + (brief.assets?.length ?? 0);
  if (estimatedFiles > MAKER_MAX_PROJECT_FILES) {
    return fail('LIMIT_EXCEEDED', `Project exceeds the maximum of 500 files.`, {
      limit: MAKER_LIMITS.maxFiles,
      actual: estimatedFiles,
      max: MAKER_MAX_PROJECT_FILES,
    });
  }

  // Archive cap: declared estimate wins, otherwise sum the known sizes.
  const knownBytes = (brief.assets ?? []).reduce(
    (sum, asset) => sum + (typeof asset.sizeBytes === 'number' ? asset.sizeBytes : 0), 0,
  ) + (brief.files ?? []).reduce((sum, file) => sum + fileSizeOf(file), 0)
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
      ? ['max-200-nodes', 'glb-self-contained-only', 'no-skeletal-animation', 'no-godot-multiplayer']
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
    const importable = (brief.assets ?? []).filter(
      (asset) => typeof asset.sourcePath === 'string' && asset.sourcePath
        && typeof asset.targetPath === 'string' && asset.targetPath,
    );
    importable.forEach((asset, index) => {
      addTask(`import_asset_${index + 1}`, `Import asset ${asset.targetPath}`, 'godot.import_asset');
    });
    if ((brief.assets?.length ?? 0) > importable.length) {
      warnings.push('Some declared assets have no sourcePath/targetPath and are counted in the limits only; no import step was planned for them.');
    }
    if (typeof brief.templateId === 'string' && brief.templateId.trim()) {
      addTask('apply_template', `Apply template ${brief.templateId}`, 'godot.apply_template');
    }
    scenes.forEach((scene, index) => {
      const taskId = scenes.length === 1 ? 'build_scene' : `build_scene_${index + 1}`;
      addTask(taskId, `Build scene ${scene.name}`, 'godot.build_scene');
    });
    const writableFiles = (brief.files ?? []).filter((file) => typeof file.content === 'string');
    if (writableFiles.length > 0) addTask('write_files', 'Write project files', 'godot.write_files');
    if ((brief.files?.length ?? 0) > writableFiles.length) {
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
        targetPath: asset.targetPath,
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
    scenes.forEach((scene, index) => {
      const taskId = scenes.length === 1 ? 'build_scene' : `build_scene_${index + 1}`;
      steps.push(stepForTask(taskId, subtype === '3d' ? 'motion_godot_build_scene_3d' : 'motion_godot_build_scene', {
        id: brief.projectId,
        scenePath: scene.scenePath,
        rootName: scene.rootName,
        rootType: scene.rootType,
        nodes: scene.nodes,
      }, true));
    });
    if (writableFiles.length > 0) {
      steps.push(stepForTask('write_files', 'motion_godot_write_files', {
        id: brief.projectId,
        files: writableFiles.map((file) => ({ path: file.path, content: file.content })),
      }, true));
    }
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
        ...(brief.genre !== undefined ? { genre: brief.genre } : {}),
        ...(brief.style !== undefined ? { style: brief.style } : {}),
        ...(brief.setting !== undefined ? { setting: brief.setting } : {}),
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
