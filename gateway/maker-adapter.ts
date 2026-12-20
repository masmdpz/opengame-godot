// Maker adapter for the OpenGame-OASIS integration (Batch 11, OG-2).
//
// The OASIS Maker backend is a separate process: it drives OpenGame over
// HTTP through POST /api/phase1/call. This module is the OpenGame side of
// the Gemini integration contract
// (`Oasis_Maker_Integration_Decisions_0_xltk.md`): it orchestrates the
// contract section 5.2 tool sequence for one approved Maker plan and
// reports per-task progress that OASIS can poll (section 6.2 MakerJob).
//
// Sequence (every mutation carries planId/taskId/planRevision/
// expectedRevision/requestId, resolved fresh before each step):
//   1. motion_execution_plan create_plan
//   2. motion_execution_plan approve_task per task (approvedBy "oasis-user")
//   3. get_plan verification: every task approved by "oasis-user"
//   4. motion_godot_create_project (or motion_game_create for web)
//   5. motion_godot_import_asset (optional, per asset)
//   6. motion_godot_apply_template (optional, OG-4)
//   7. motion_godot_build_scene / motion_godot_build_scene_3d
//   8. motion_godot_write_files (optional)
//   9. motion_godot_validate_project (runtime:true only when a Godot
//      binary is configured with OPENGAME_GODOT_BIN or explicitly
//      requested; otherwise runtime:false and the run records that
//      runtime validation was skipped)
//  10. motion_godot_export_archive -> { archiveId, sha256 }
//
// Approval rules enforced here (contract sections 8 and 9):
// - The adapter NEVER approves a task without an explicit approval
//   attestation from the caller ({ approved: true, approvedBy:
//   "oasis-user" }). Without it, motion_maker_run rejects synchronously
//   with GATE_REQUIRED (409) before any plan or project is written.
// - After the approve_task calls and BEFORE any project mutation, the
//   adapter re-reads the plan with get_plan and verifies every task is
//   approved by "oasis-user" and bound to this project, plan revision,
//   engine, and execution content (contentHash, stored on the plan and
//   each approval by the planner's create_plan / approve_task steps).
//   A mismatch rejects before any project mutation runs. An optional
//   approval.contentHash additionally binds the attestation to the exact
//   brief/plan the user approved.
// - When the caller passes an already-created openGamePlanId (OASIS
//   called create_plan / approve_task itself through phase1/call), the
//   adapter skips straight to the get_plan verification and never calls
//   approve_task itself.
// - The adapter only ever calls phase1 tools. It never uses the
//   /api/games REST routes, whose Studio HTTP auto-approve must not
//   apply to Maker runs (see tests/maker-execution-gate.test.ts).
//
// Concurrency (contract section 6.2): one heavy run executes at a time.
// A second motion_maker_run is accepted with status "queued" and starts
// when the active run reaches a terminal state. Runs are queued, not
// rejected, because OASIS already serializes its own heavy jobs the same
// way and a rejection would force it to retry the whole run.
//
// Async behaviour (OG-8): runtime validation alone takes a median of
// 16.1 s on this host, so the full sequence cannot fit the 30 s WebView
// bridge budget. motion_maker_run therefore returns immediately with a
// runId (status "queued") and the sequence runs in the background;
// OASIS polls motion_maker_job_status with the runId.
//
// Run records live in memory for the server process lifetime; the
// contract assigns durable job state to OASIS (data/maker/jobs.json),
// so a server restart drops in-flight OpenGame runs and OASIS re-polls
// them as NOT_FOUND. Terminal states are reported with the shared error
// model (contract section 9).
import { randomBytes } from 'node:crypto';
import { dispatchExecutionTool } from './game-execution.ts';
import { dispatchGodotTool } from '../godot-projects.ts';
import { dispatchGameTool } from '../game-projects.ts';
import {
  MAKER_APPROVED_BY,
  OPEN_GAME_PLAN_ID_PLACEHOLDER,
  PROJECT_REVISION_PLACEHOLDER,
  makerBriefContentHash,
  makerPlanContentHash,
  normalizeMakerModelSelection,
  planMakerBrief,
  validateMakerPlanLimits,
  resolveMakerPlanGate,
  type MakerBriefInput,
  type MakerExecutionPlan,
  type MakerExecutionStep,
  type MakerModelSelection,
} from '../shared/maker-planner.ts';
import { getMakerPreviewJob, startMakerPreview, type MakerPreviewInput } from './maker-preview.ts';

/** Default overall run deadline (10 minutes; OG-8 recommends >= 300 s). */
export const MAKER_RUN_DEFAULT_TIMEOUT_MS = 600_000;
/** Minimum / maximum caller-supplied run deadline. */
export const MAKER_RUN_MIN_TIMEOUT_MS = 30_000;
export const MAKER_RUN_MAX_TIMEOUT_MS = 1_800_000;
/**
 * Queue bound: at most this many runs may be queued or running at once.
 * One heavy run executes at a time, so an unbounded queue would let a
 * caller pile up hours of work (and memory) with no backpressure.
 * Operators may override with OPENGAME_MAKER_MAX_PENDING_RUNS.
 */
export const MAKER_MAX_PENDING_RUNS = 16;
/**
 * Terminal run records are evicted this long after they finish (and at
 * most MAKER_MAX_TERMINAL_RUNS are retained), so the in-memory runs map
 * cannot grow without bound over the server process lifetime. OASIS
 * polls promptly and owns durable job state, so one hour is generous.
 */
export const MAKER_TERMINAL_RUN_TTL_MS = 60 * 60_000;
export const MAKER_MAX_TERMINAL_RUNS = 128;

/** Deadline for a run that started executing at startedAtMs. */
export function makerRunDeadline(startedAtMs: number, timeoutMs: number): number {
  return startedAtMs + timeoutMs;
}

function maxPendingRuns(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.OPENGAME_MAKER_MAX_PENDING_RUNS);
  return Number.isInteger(raw) && raw >= 1 ? raw : MAKER_MAX_PENDING_RUNS;
}

/** Contract section 9 error codes the adapter can report. */
export type MakerErrorCode =
  | 'GATE_REQUIRED'
  | 'PLAN_REVISION_CONFLICT'
  | 'APPROVAL_BINDING_MISMATCH'
  | 'REQUEST_ID_CONFLICT'
  | 'VALIDATION_FAILED'
  | 'LIMIT_EXCEEDED'
  | 'UNSUPPORTED'
  | 'TIMEOUT'
  | 'NOT_FOUND'
  | 'PROJECT_EXISTS'
  | 'INVALID_ARGUMENT'
  | 'TOOL_FAILED';

/** Shared error model (contract section 9) with an HTTP status. */
export class MakerAdapterError extends Error {
  readonly error: MakerErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(error: MakerErrorCode, status: number, message: string, details?: Record<string, unknown>) {
    super(`${error}: ${message}`);
    this.name = 'MakerAdapterError';
    this.error = error;
    this.status = status;
    this.details = details;
  }

  /** The human message without the `CODE: ` prefix. */
  get plainMessage(): string {
    const prefix = `${this.error}: `;
    return this.message.startsWith(prefix) ? this.message.slice(prefix.length) : this.message;
  }
}

function makerFail(
  error: MakerErrorCode,
  status: number,
  message: string,
  details?: Record<string, unknown>,
): MakerAdapterError {
  return new MakerAdapterError(error, status, message, details);
}

/**
 * Map an OpenGame error to the shared contract error model (section 9).
 * The OpenGame code is read from ExecutionGateError.code when present,
 * otherwise from a leading `CODE:` prefix in the message.
 */
export function mapMakerError(error: unknown): MakerAdapterError {
  if (error instanceof MakerAdapterError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  const openGameCode = typeof code === 'string' && code
    ? code
    : (/^([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ?? 'TOOL_FAILED');
  const plain = message.replace(/^([A-Z][A-Z0-9_]+):\s*/, '');
  switch (openGameCode) {
    case 'EXECUTION_GATE_REQUIRED':
    case 'TASK_NOT_APPROVED':
    case 'PLAN_NOT_FOUND':
    case 'DEPENDENCY_INCOMPLETE':
      return makerFail('GATE_REQUIRED', 409, plain);
    case 'PLAN_REVISION_CONFLICT':
    case 'PROJECT_REVISION_CONFLICT':
      return makerFail('PLAN_REVISION_CONFLICT', 409, plain);
    case 'APPROVAL_BINDING_MISMATCH':
      return makerFail('APPROVAL_BINDING_MISMATCH', 409, plain);
    case 'REQUEST_ID_CONFLICT':
    case 'REQUEST_STATE_UNKNOWN':
      return makerFail('REQUEST_ID_CONFLICT', 409, plain);
    case 'TASK_NOT_FOUND':
    case 'GODOT_PROJECT_NOT_FOUND':
    case 'GODOT_TEMPLATE_NOT_FOUND':
      return makerFail('NOT_FOUND', 404, plain);
    case 'GODOT_PROJECT_EXISTS':
      return makerFail('PROJECT_EXISTS', 409,
        `Godot project ${plain} already exists; refusing to overwrite it. Run again to allocate a fresh project id.`,
        { projectId: plain });
    case 'GODOT_ARCHIVE_TOO_LARGE':
      return makerFail('LIMIT_EXCEEDED', 400, plain, { limit: 'archive-resource-guard' });
    case 'LIMIT_EXCEEDED':
      return makerFail('LIMIT_EXCEEDED', 400, plain);
    case 'UNSUPPORTED':
      return makerFail('UNSUPPORTED', 400, plain);
    case 'INVALID_ARGUMENT':
      return makerFail('INVALID_ARGUMENT', 400, plain);
    default:
      return makerFail('TOOL_FAILED', 500, plain);
  }
}

export type MakerJobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

/** Delivery result of a succeeded run (contract sections 5.2 and 6.2). */
export type MakerJobResult = {
  archiveId: string;
  sha256: string;
  projectId: string;
  engine: 'godot' | 'web';
  subtype: string;
  /** validate_project runtime.status: passed | not_requested | skipped | unavailable | failed | timed_out. */
  runtime: string;
  runtimeRequested: boolean;
  openGamePlanId: string;
};

/** MakerJob (contract section 6.2) plus the plan ids for traceability. */
export type MakerJob = {
  id: string;
  projectId: string;
  kind: 'execute';
  status: MakerJobStatus;
  progress: number;
  step: string;
  message: string;
  result: MakerJobResult | null;
  error: { error: string; message: string; details?: Record<string, unknown> } | null;
  updatedAt: string;
  /** Maker plan id (mk_plan_<hex>) from the brief or planner output. */
  planId: string;
  /**
   * SHA-256 of the planned execution content (makerPlanContentHash),
   * computed by the adapter from the plan it will execute. OASIS can
   * compare it against the plan it previewed.
   */
  contentHash: string;
  /** OpenGame execution-plan id once create_plan has run, else null. */
  openGamePlanId: string | null;
  /**
   * Plan warnings: implemented enrichments and labeled degradations
   * (reference image not used yet, skipped model assets, LAN limits).
   * Surfaced on every poll so a degraded feature is never silent.
   */
  warnings: string[];
  /** User model selection recorded for this run, or null when none was sent. */
  modelSelection: MakerModelSelection | null;
};

/** Explicit user approval attested by the OASIS backend (contract 8). */
export type MakerRunApproval = {
  approved: boolean;
  approvedBy?: string;
  approverNote?: string;
  /**
   * Hash of the input the user approved: makerBriefContentHash(brief)
   * for a brief run, makerPlanContentHash(plan) for a plan run. When
   * present, the adapter recomputes it from the received input and
   * rejects with APPROVAL_BINDING_MISMATCH before queueing when the
   * input changed after approval.
   */
  contentHash?: string;
};

export type MakerRunInput = {
  /** Structured brief; the adapter plans it with OG-3 (planMakerBrief). */
  brief?: MakerBriefInput;
  /** Planner output (MakerExecutionPlan); used as-is, steps included. */
  plan?: MakerExecutionPlan;
  /**
   * Existing OpenGame plan id when OASIS already called create_plan /
   * approve_task itself through phase1/call. The adapter then skips to
   * the get_plan verification and never calls approve_task.
   */
  openGamePlanId?: string;
  /**
   * Explicit approval attestation. Required when the adapter must run
   * create_plan / approve_task itself; without approved === true and
   * approvedBy "oasis-user" the run is rejected with GATE_REQUIRED
   * before anything is written.
   */
  approval?: MakerRunApproval;
  /**
   * Runtime validation flag for the validate_project step. Defaults to
   * true when OPENGAME_GODOT_BIN is configured, else false (contract
   * section 5.2 step 8). An explicit value always wins over the plan's
   * baked runtime flag, because the plan may have been built for a
   * different host.
   */
  runtime?: boolean;
  /** Overall run deadline in ms (default 600000, 30000..1800000). */
  timeoutMs?: number;
  /**
   * Caller-chosen idempotency key (1-100 word/hyphen chars). Repeating
   * motion_maker_run with the same key and the same brief/plan content
   * returns the original run instead of queueing a second execution;
   * the same key with different content is REQUEST_ID_CONFLICT. Keys
   * live as long as the run record (in memory; terminal TTL applies).
   */
  idempotencyKey?: string;
  /**
   * User-selected planner model sent beside the brief/plan. Recorded on
   * the plan/job and bound into the plan contentHash; never ignored.
   */
  plannerModel?: unknown;
  /** Per-role model assignments sent beside the brief/plan. */
  assignments?: unknown;
};

type MakerRunRecord = {
  job: MakerJob;
  workspace: string;
  plan: MakerExecutionPlan;
  openGamePlanId: string | null;
  runtimeRequested: boolean;
  timeoutMs: number;
  /** Idempotency binding: caller key + hash of the received brief/plan. */
  idempotencyKey: string | null;
  inputContentHash: string;
  /** True when approval.contentHash bound this run to the approved input. */
  approvalBound: boolean;
  enqueuedAt: number;
  /** Set when execution actually starts; the deadline counts from here,
   * not from enqueue, so queue wait does not consume the run budget. */
  startedAt: number | null;
  finishedAt: number | null;
};

const runs = new Map<string, MakerRunRecord>();
/** idempotencyKey -> runId, for as long as the run record is retained. */
const runsByIdempotencyKey = new Map<string, string>();

function evictRun(runId: string): void {
  const record = runs.get(runId);
  if (record?.idempotencyKey && runsByIdempotencyKey.get(record.idempotencyKey) === runId) {
    runsByIdempotencyKey.delete(record.idempotencyKey);
  }
  runs.delete(runId);
}

/**
 * Evict terminal run records past their TTL (oldest first) and cap how
 * many terminal records are retained. Queued/running records are never
 * evicted. Exported for tests and operator tooling.
 */
export function pruneMakerRuns(now: number = Date.now()): void {
  const terminal: Array<[string, MakerRunRecord]> = [];
  for (const [runId, record] of runs) {
    if (record.job.status !== 'succeeded' && record.job.status !== 'failed') continue;
    if (record.finishedAt !== null && now - record.finishedAt > MAKER_TERMINAL_RUN_TTL_MS) {
      evictRun(runId);
    } else {
      terminal.push([runId, record]);
    }
  }
  terminal.sort((a, b) => (a[1].finishedAt ?? 0) - (b[1].finishedAt ?? 0));
  while (terminal.length > MAKER_MAX_TERMINAL_RUNS) {
    const [runId] = terminal.shift()!;
    evictRun(runId);
  }
}

/** Serial queue: one heavy run executes at a time (contract section 6.2). */
let runQueue: Promise<void> = Promise.resolve();

function newRunId(): string {
  return `mk_job_${randomBytes(6).toString('hex')}`;
}

function touch(job: MakerJob): void {
  job.updatedAt = new Date().toISOString();
}

/**
 * Runtime validation is requested only when a Godot binary is configured
 * on this host (contract section 5.2 step 8). Passing runtime:true with
 * no binary would make validate_project fail with
 * GODOT_BINARY_UNAVAILABLE, so the adapter decides here instead of
 * leaving it to the validate step.
 */
export function isGodotRuntimeAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.OPENGAME_GODOT_BIN?.trim());
}

function stepLabel(step: MakerExecutionStep): string {
  if (step.tool === 'motion_execution_plan') return step.action ?? 'execution_plan';
  return step.taskId ?? step.tool;
}

function stepMessage(step: MakerExecutionStep): string {
  const args = step.args;
  switch (step.tool) {
    case 'motion_execution_plan':
      return step.action === 'create_plan'
        ? 'Creating execution plan…'
        : `Recording approval for task ${step.taskId}…`;
    case 'motion_godot_create_project':
      return 'Creating Godot project…';
    case 'motion_godot_import_asset':
      return `Importing asset ${String(args.targetPath ?? '')}…`;
    case 'motion_godot_apply_template':
      return `Applying template ${String(args.templateId ?? args.template ?? '')}…`;
    case 'motion_godot_build_scene':
    case 'motion_godot_build_scene_3d':
      return `Building scene ${String(args.scenePath ?? '')}…`;
    case 'motion_godot_write_files':
      return 'Writing project files…';
    case 'motion_godot_validate_project':
      return 'Validating Godot project…';
    case 'motion_godot_export_archive':
      return 'Exporting Godot project archive…';
    case 'motion_game_create':
      return 'Creating web game…';
    default:
      return `Running ${stepLabel(step)}…`;
  }
}

/**
 * Verify, from a freshly read plan, that every planned task is approved
 * by "oasis-user" and bound to this project, plan revision, engine, and
 * execution content. The stored task set must match the planned one
 * exactly (ids, titles, dependencies), and when the stored plan or an
 * approval carries a contentHash it must equal the hash recomputed from
 * the plan about to execute — approval for different content never
 * authorizes this run. This runs after approve_task and BEFORE any
 * project mutation.
 */
function verifyPlanApproval(stored: any, plan: MakerExecutionPlan): void {
  if (stored.projectId !== plan.projectId || stored.engine !== plan.engine) {
    throw makerFail(
      'APPROVAL_BINDING_MISMATCH', 409,
      `Execution plan is bound to project ${stored.projectId} (${stored.engine}), not ${plan.projectId} (${plan.engine}).`,
    );
  }
  if (stored.revision !== plan.planRevision) {
    throw makerFail(
      'PLAN_REVISION_CONFLICT', 409,
      `Execution plan revision is ${stored.revision}, expected ${plan.planRevision}.`,
    );
  }
  const contentHash = makerPlanContentHash(plan);
  if (typeof stored.contentHash === 'string' && stored.contentHash !== contentHash) {
    throw makerFail(
      'APPROVAL_BINDING_MISMATCH', 409,
      'Execution plan was approved for different content than the plan about to execute.',
      { planId: plan.id, expected: stored.contentHash, actual: contentHash },
    );
  }
  const storedTasks = new Map<string, any>((stored.tasks ?? []).map((task: any) => [task.id, task]));
  if (storedTasks.size !== plan.tasks.length) {
    throw makerFail(
      'APPROVAL_BINDING_MISMATCH', 409,
      `Execution plan has ${storedTasks.size} tasks, but the Maker plan has ${plan.tasks.length}; refusing to execute under approvals recorded for a different task set.`,
      { planId: plan.id },
    );
  }
  for (const task of plan.tasks) {
    const storedTask = storedTasks.get(task.id);
    if (storedTask) {
      const storedDeps = [...(storedTask.dependsOn ?? [])].sort();
      const planDeps = [...(task.dependsOn ?? [])].sort();
      if (String(storedTask.title ?? '').trim() !== String(task.title ?? '').trim()
        || storedDeps.length !== planDeps.length
        || storedDeps.some((dep: string, index: number) => dep !== planDeps[index])) {
        throw makerFail(
          'APPROVAL_BINDING_MISMATCH', 409,
          `Task ${task.id} in the execution plan does not match the Maker plan task that was approved.`,
          { taskId: task.id, planId: plan.id },
        );
      }
    }
    const approval = storedTask?.approval;
    if (approval && typeof approval.contentHash === 'string' && approval.contentHash !== contentHash) {
      throw makerFail(
        'APPROVAL_BINDING_MISMATCH', 409,
        `Task ${task.id} was approved for different execution content than the plan about to execute.`,
        { taskId: task.id, planId: plan.id, expected: approval.contentHash, actual: contentHash },
      );
    }
    const approved = storedTask
      && (storedTask.status === 'approved' || storedTask.status === 'completed')
      && approval
      && approval.approvedBy === MAKER_APPROVED_BY
      && approval.projectId === plan.projectId
      && approval.planRevision === plan.planRevision
      && approval.engine === plan.engine
      && approval.taskId === task.id;
    if (!approved) {
      throw makerFail(
        'GATE_REQUIRED', 409,
        `Task ${task.id} has no explicit approval by "${MAKER_APPROVED_BY}"; refusing to execute.`,
        { taskId: task.id, planId: plan.id },
      );
    }
  }
}

async function dispatchMakerStep(
  step: MakerExecutionStep,
  workspace: string,
  runtimeRoot?: string,
): Promise<any> {
  if (step.tool === 'motion_execution_plan') return dispatchExecutionTool(step.tool, step.args, workspace);
  if (step.tool === 'motion_godot_apply_template' && step.args.template === undefined
    && typeof step.args.templateId === 'string') {
    // Tolerate pre-built plans from before the planner emitted the
    // tool's `template` argument (OG-3 emitted `templateId`).
    return dispatchGodotTool(step.tool, { ...step.args, template: step.args.templateId }, workspace);
  }
  if (step.tool.startsWith('motion_godot_')) return dispatchGodotTool(step.tool, step.args, workspace);
  if (step.tool.startsWith('motion_game_')) return dispatchGameTool(step.tool, step.args, workspace, runtimeRoot);
  throw makerFail('UNSUPPORTED', 400, `Maker plan step uses unsupported tool ${step.tool}.`, { tool: step.tool });
}


/**
 * A re-run of the same brief reuses the deterministic projectId, so the
 * project directory from the first run already exists and create_project
 * would fail (or worse, overwrite it). Allocate a fresh unique id before
 * the execution plan and approvals are created, rewriting every step
 * argument bound to the old id and recomputing the plan content hash.
 * The approved brief content is unchanged; only the on-disk project
 * directory name differs, and the result reports the allocated id.
 */
async function allocateUniqueGodotProjectId(
  plan: MakerExecutionPlan, workspace: string, runId: string,
): Promise<string | null> {
  if (plan.engine !== 'godot') return null;
  const exists = async (id: string): Promise<boolean> => {
    try {
      await dispatchGodotTool('motion_godot_get_project', { id }, workspace);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/GODOT_PROJECT_NOT_FOUND|ENOENT|not found/i.test(message)) return false;
      return true; // unknown state: never risk overwriting
    }
  };
  if (!(await exists(plan.projectId))) return null;
  const suffix = `-${runId.replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase()}`;
  let candidate = `${plan.projectId.slice(0, 40 - suffix.length)}${suffix}`;
  for (let attempt = 2; await exists(candidate); attempt += 1) {
    const tail = `${suffix}-${attempt}`;
    candidate = `${plan.projectId.slice(0, 40 - tail.length)}${tail}`;
  }
  const oldId = plan.projectId;
  plan.projectId = candidate;
  for (const step of plan.steps) {
    for (const key of ['name', 'id', 'projectId'] as const) {
      if (step.args[key] === oldId) step.args[key] = candidate;
    }
    // Deterministic requestIds from the first run would replay/conflict
    // against the changed input; scope them to this allocation.
    if (typeof step.args.requestId === 'string') step.args.requestId = `${step.args.requestId}${suffix}`;
  }
  plan.contentHash = makerPlanContentHash(plan);
  for (const step of plan.steps) {
    if (step.tool === 'motion_execution_plan' && 'contentHash' in step.args) {
      step.args.contentHash = plan.contentHash;
    }
  }
  return candidate;
}

async function executeMakerRun(runId: string): Promise<void> {
  pruneMakerRuns();
  const record = runs.get(runId);
  if (!record) return;
  const { job, workspace, plan } = record;
  // The deadline counts from when execution starts, not from enqueue:
  // time spent waiting in the serial queue must not eat the run budget.
  record.startedAt = Date.now();
  const deadline = makerRunDeadline(record.startedAt, record.timeoutMs);
  let openGamePlanId = record.openGamePlanId;
  let archiveId: string | undefined;
  let sha256: string | undefined;
  let runtimeStatus = 'not_requested';
  const totalSteps = plan.steps.length;
  const executionPlanSteps = plan.steps.filter(step => step.tool === 'motion_execution_plan').length;
  let doneSteps = 0;

  const checkDeadline = (step: string) => {
    if (Date.now() > deadline) {
      throw makerFail('TIMEOUT', 504, `Maker run exceeded its ${record.timeoutMs} ms deadline at step ${step}.`, { step });
    }
  };

  try {
    job.status = 'running';
    touch(job);
    if (!openGamePlanId && record.approvalBound) {
      const allocated = await allocateUniqueGodotProjectId(plan, workspace, runId);
      if (allocated) {
        job.projectId = allocated;
        job.message = `Project id already existed; allocated fresh project ${allocated}.`;
        touch(job);
      }
    }

    // --- Phase 1: plan + approvals (no project mutation yet) --------------
    const basePlan: MakerExecutionPlan = JSON.parse(JSON.stringify(plan)) as MakerExecutionPlan;
    if (openGamePlanId) {
      // OASIS already created and approved the plan through phase1/call:
      // verify it, never approve anything ourselves.
      job.step = 'verify_approval';
      job.message = 'Verifying all tasks are approved…';
      touch(job);
      const stored = await dispatchExecutionTool('motion_execution_plan', {
        action: 'get_plan', planId: openGamePlanId, requestId: `maker-verify-${runId}`,
      }, workspace) as any;
      verifyPlanApproval(stored, plan);
      // The create_plan / approve_task steps already happened (via
      // phase1/call, before this run), so they count as done.
      doneSteps = executionPlanSteps;
      job.progress = Math.round((doneSteps / totalSteps) * 100);
      touch(job);
    } else {
      const createStep = plan.steps.find(step => step.tool === 'motion_execution_plan' && step.action === 'create_plan');
      if (!createStep) throw makerFail('INVALID_ARGUMENT', 400, 'Maker plan has no create_plan step.');
      job.step = 'create_plan';
      job.message = stepMessage(createStep);
      touch(job);
      const created = await dispatchMakerStep(createStep, workspace) as any;
      openGamePlanId = created.id as string;
      record.openGamePlanId = openGamePlanId;
      job.openGamePlanId = openGamePlanId;
      doneSteps += 1;
      job.progress = Math.round((doneSteps / totalSteps) * 100);
      touch(job);

      // Approve each task, skipping tasks that are already approved (a
      // re-run replays create_plan and must not fail on TASK_ALREADY_COMPLETED).
      const storedBefore = await dispatchExecutionTool('motion_execution_plan', {
        action: 'get_plan', planId: openGamePlanId, requestId: `maker-verify-${runId}`,
      }, workspace) as any;
      const alreadyApproved = new Map<string, any>(
        (storedBefore.tasks ?? []).map((task: any) => [task.id, task]),
      );
      for (const step of plan.steps.filter(item => item.tool === 'motion_execution_plan' && item.action === 'approve_task')) {
        checkDeadline(stepLabel(step));
        const prior = alreadyApproved.get(step.taskId ?? '');
        if (prior && (prior.status === 'approved' || prior.status === 'completed')
          && prior.approval?.approvedBy === MAKER_APPROVED_BY) {
          doneSteps += 1;
          job.progress = Math.round((doneSteps / totalSteps) * 100);
          continue;
        }
        job.step = 'approve_task';
        job.message = stepMessage(step);
        touch(job);
        const resolved = resolveMakerPlanGate(basePlan, { openGamePlanId });
        const resolvedStep = resolved.steps.find(item => item.tool === 'motion_execution_plan'
          && item.action === 'approve_task' && item.taskId === step.taskId);
        await dispatchMakerStep(resolvedStep ?? step, workspace);
        doneSteps += 1;
        job.progress = Math.round((doneSteps / totalSteps) * 100);
        touch(job);
      }

      // Gate check BEFORE any project mutation: re-read the plan and
      // verify every task is approved by "oasis-user".
      job.step = 'verify_approval';
      job.message = 'Verifying all tasks are approved…';
      touch(job);
      const stored = await dispatchExecutionTool('motion_execution_plan', {
        action: 'get_plan', planId: openGamePlanId, requestId: `maker-verify-${runId}`,
      }, workspace) as any;
      verifyPlanApproval(stored, plan);
    }

    // --- Phase 2: project mutations, in contract section 5.2 order -------
    const mutationSteps = plan.steps.filter(step => step.tool !== 'motion_execution_plan');
    for (const step of mutationSteps) {
      checkDeadline(stepLabel(step));
      job.step = stepLabel(step);
      job.message = stepMessage(step);
      touch(job);
      let args: Record<string, unknown>;
      if (step.args.expectedRevision === undefined) {
        // Create-gate step (create_project / motion_game_create): the
        // project does not exist yet, so there is no revision to pin.
        const resolved = resolveMakerPlanGate(basePlan, { openGamePlanId: openGamePlanId! });
        args = resolved.steps.find(item => item.taskId === step.taskId && item.tool === step.tool)?.args ?? step.args;
      } else if (step.args.expectedRevision === PROJECT_REVISION_PLACEHOLDER) {
        // Mutation step: pin the live project revision, read fresh before
        // every call because each mutation changes it.
        if (plan.engine !== 'godot') {
          throw makerFail('INVALID_ARGUMENT', 400, `Maker step ${step.tool} requires a project revision but engine is ${plan.engine}.`);
        }
        const project = await dispatchGodotTool('motion_godot_get_project', { id: plan.projectId }, workspace) as any;
        const resolved = resolveMakerPlanGate(basePlan, {
          openGamePlanId: openGamePlanId!,
          projectRevision: project.revision as string,
        });
        args = resolved.steps.find(item => item.taskId === step.taskId && item.tool === step.tool)?.args ?? step.args;
      } else {
        // Already resolved (a pre-built plan carrying a concrete
        // revision): use the step arguments as supplied.
        args = step.args;
      }
      if (step.tool === 'motion_godot_validate_project') {
        // The adapter owns the runtime decision (contract 5.2 step 8):
        // the plan's baked flag may come from a different host.
        args = { ...args, runtime: record.runtimeRequested };
      }
      const result = await dispatchMakerStep({ ...step, args }, workspace);
      if (step.tool === 'motion_godot_validate_project') {
        runtimeStatus = typeof result?.runtime?.status === 'string' ? result.runtime.status : 'not_requested';
        if (result?.ok === false) {
          const errors = Array.isArray(result.errors) ? result.errors : [];
          const warnings = Array.isArray(result.warnings) ? result.warnings : [];
          if (runtimeStatus === 'timed_out') {
            throw makerFail('TIMEOUT', 504, 'Godot runtime validation timed out.', {
              errors, warnings, runtime: runtimeStatus, step: stepLabel(step),
            });
          }
          throw makerFail('VALIDATION_FAILED', 422, 'Godot project validation failed.', {
            errors, warnings, runtime: runtimeStatus, step: stepLabel(step),
          });
        }
      }
      if (step.tool === 'motion_godot_export_archive') {
        archiveId = result?.archiveId as string | undefined;
        sha256 = result?.sha256 as string | undefined;
        if (!archiveId || !sha256) {
          throw makerFail('TOOL_FAILED', 500, 'Export archive did not return an archiveId and sha256.');
        }
      }
      // Record task completion so the next chained task's dependency is
      // satisfied. The planner chains every task on the previous one, but
      // only create_project (and validate_project, via evidence) complete
      // their own task; the other mutations leave the task merely
      // approved. TASK_ALREADY_COMPLETED is expected for those tools and
      // for replays, not a failure.
      if (step.taskId) {
        try {
          await dispatchExecutionTool('motion_execution_plan', {
            action: 'complete_task',
            engine: plan.engine,
            planId: openGamePlanId!,
            taskId: step.taskId,
            planRevision: plan.planRevision,
            projectId: plan.projectId,
            requestId: `maker-${plan.id}-complete-${step.taskId}`,
          }, workspace);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!/TASK_ALREADY_COMPLETED/.test(message)) throw error;
        }
      }
      doneSteps += 1;
      job.progress = Math.round((doneSteps / totalSteps) * 100);
      job.step = stepLabel(step);
      touch(job);
    }

    // Final deadline check after the last step: a run that overran its
    // budget during the final step must report TIMEOUT, not success.
    checkDeadline(mutationSteps.length ? stepLabel(mutationSteps[mutationSteps.length - 1]) : 'complete');
    if (plan.engine === 'godot' && (!archiveId || !sha256)) {
      throw makerFail('TOOL_FAILED', 500, 'Maker run finished without an exported Godot archive.');
    }
    job.status = 'succeeded';
    job.progress = 100;
    job.step = mutationSteps.length ? stepLabel(mutationSteps[mutationSteps.length - 1]) : 'create_plan';
    job.message = plan.engine === 'godot'
      ? `Maker run completed: Godot archive ${archiveId} ready.`
      : 'Maker run completed: web game created.';
    job.result = plan.engine === 'godot'
      ? {
          archiveId: archiveId!,
          sha256: sha256!,
          projectId: plan.projectId,
          engine: plan.engine,
          subtype: plan.subtype,
          runtime: runtimeStatus,
          runtimeRequested: record.runtimeRequested,
          openGamePlanId: openGamePlanId!,
        }
      : {
          archiveId: '',
          sha256: '',
          projectId: plan.projectId,
          engine: plan.engine,
          subtype: plan.subtype,
          runtime: runtimeStatus,
          runtimeRequested: record.runtimeRequested,
          openGamePlanId: openGamePlanId!,
        };
    touch(job);
  } catch (error) {
    const mapped = mapMakerError(error);
    job.status = 'failed';
    job.error = {
      error: mapped.error,
      message: mapped.plainMessage,
      ...(mapped.details ? { details: mapped.details } : {}),
    };
    job.message = `Maker run failed at step ${job.step}: ${mapped.plainMessage}`;
    touch(job);
  }
  record.finishedAt = Date.now();
  pruneMakerRuns();
}

/**
 * Start a Maker run. Synchronous pre-checks (planner limits,
 * missing approval) reject immediately with the shared error
 * model and write nothing; a valid run is queued and executed in the
 * background, and the caller polls motion_maker_job_status with runId.
 */
export function startMakerRun(
  workspace: string,
  input: MakerRunInput,
): { runId: string; job: MakerJob } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw makerFail('INVALID_ARGUMENT', 400, 'A Maker run input object is required.');
  }
  const hasBrief = input.brief !== undefined && input.brief !== null;
  const hasPlan = input.plan !== undefined && input.plan !== null;
  if (hasBrief === hasPlan) {
    throw makerFail('INVALID_ARGUMENT', 400, 'Exactly one of brief or plan is required to start a Maker run.');
  }
  // A reference image no longer rejects the run: it is accepted and
  // degraded with a labeled warning (Phase 2). A run-level
  // referenceImage is folded into the brief copy the planner sees so
  // the warning lands in plan.warnings and README-MAKER.md; the
  // approval content hash is still computed over the brief exactly as
  // received, so approval binding is unchanged.
  const runReferenceImage = (input as { referenceImage?: unknown }).referenceImage;
  const hasRunReferenceImage = runReferenceImage !== undefined && runReferenceImage !== null
    && !(typeof runReferenceImage === 'string' && !runReferenceImage.trim());

  const runtimeRequested = typeof input.runtime === 'boolean'
    ? input.runtime
    : isGodotRuntimeAvailable();
  const timeoutMs = input.timeoutMs === undefined ? MAKER_RUN_DEFAULT_TIMEOUT_MS : input.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < MAKER_RUN_MIN_TIMEOUT_MS || timeoutMs > MAKER_RUN_MAX_TIMEOUT_MS) {
    throw makerFail('INVALID_ARGUMENT', 400, `timeoutMs must be an integer between ${MAKER_RUN_MIN_TIMEOUT_MS} and ${MAKER_RUN_MAX_TIMEOUT_MS}.`);
  }

  // User model selection sent beside the brief/plan: normalized here so
  // a malformed selection rejects instead of being silently dropped.
  let runModelSelection: MakerModelSelection | null;
  try {
    runModelSelection = normalizeMakerModelSelection(input);
  } catch (error) {
    throw makerFail('INVALID_ARGUMENT', 400, error instanceof Error ? error.message : String(error));
  }

  let plan: MakerExecutionPlan;
  if (hasBrief) {
    const brief = input.brief as MakerBriefInput;
    const briefForPlanning = hasRunReferenceImage
      && (brief.referenceImage === undefined || brief.referenceImage === null)
      ? { ...brief, referenceImage: runReferenceImage as string }
      : brief;
    const planned = planMakerBrief(briefForPlanning, {
      godotRuntimeAvailable: runtimeRequested,
      ...(runModelSelection ? { modelSelection: input } : {}),
    });
    if (planned.success === false) {
      throw makerFail(
        planned.error as MakerErrorCode,
        planned.status,
        planned.message,
        planned.details as Record<string, unknown>,
      );
    }
    plan = planned.plan;
  } else {
    plan = input.plan as MakerExecutionPlan;
    if (typeof plan.projectId !== 'string' || !plan.projectId
      || (plan.engine !== 'godot' && plan.engine !== 'web')
      || !Array.isArray(plan.steps) || plan.steps.length === 0
      || !Array.isArray(plan.tasks) || plan.tasks.length === 0) {
      throw makerFail('INVALID_ARGUMENT', 400, 'plan must be a MakerExecutionPlan with projectId, engine, tasks, and steps.');
    }
    if (runModelSelection) {
      // Record the run-level selection on the supplied plan (copy, never
      // mutate the caller's object) so it binds into the content hash
      // verified below; a selection already on the plan must match.
      if (plan.modelSelection
        && JSON.stringify(plan.modelSelection) !== JSON.stringify(runModelSelection)) {
        throw makerFail('APPROVAL_BINDING_MISMATCH', 409,
          'Run-level plannerModel/assignments do not match the model selection recorded on the supplied plan.',
          { planId: plan.id });
      }
      plan = { ...plan, modelSelection: runModelSelection };
      // Keep the gate steps' contentHash in sync with the bound plan.
      const boundHash = makerPlanContentHash(plan);
      plan = {
        ...plan,
        contentHash: boundHash,
        steps: plan.steps.map((step) => step.tool === 'motion_execution_plan'
          ? { ...step, args: { ...step.args, contentHash: boundHash } }
          : step),
      };
    }
    // Supplied plans bypass the planner, so re-derive the documented
    // Maker limits from the steps before anything is queued.
    const limitError = validateMakerPlanLimits(plan);
    if (limitError) {
      throw makerFail(limitError.error, limitError.status, limitError.message,
        limitError.details as Record<string, unknown>);
    }
  }

  const suppliedPlanId = typeof input.openGamePlanId === 'string' && input.openGamePlanId
    ? input.openGamePlanId
    : undefined;
  const plannedPlanId = plan.openGamePlanId !== OPEN_GAME_PLAN_ID_PLACEHOLDER ? plan.openGamePlanId : undefined;
  const openGamePlanId = suppliedPlanId ?? plannedPlanId ?? null;
  if (suppliedPlanId && plannedPlanId && suppliedPlanId !== plannedPlanId) {
    throw makerFail('APPROVAL_BINDING_MISMATCH', 409, 'openGamePlanId does not match the plan openGamePlanId.', {
      openGamePlanId: suppliedPlanId,
      planOpenGamePlanId: plannedPlanId,
    });
  }

  // No existing plan: the adapter must run create_plan / approve_task
  // itself, which requires the explicit approval attestation. Without
  // it, reject BEFORE anything is written.
  if (!openGamePlanId) {
    const approval = input.approval;
    if (!approval || approval.approved !== true || approval.approvedBy !== MAKER_APPROVED_BY) {
      throw makerFail(
        'GATE_REQUIRED', 409,
        'Maker execution requires explicit user approval (approved: true, approvedBy "oasis-user"); refusing to execute.',
        { planId: plan.id, projectId: plan.projectId },
      );
    }
  } else if (input.approval && input.approval.approved !== true) {
    throw makerFail(
      'GATE_REQUIRED', 409,
      'Maker execution was explicitly not approved; refusing to execute.',
      { planId: plan.id, projectId: plan.projectId },
    );
  }

  // Content binding, checked synchronously before anything is queued or
  // written. A supplied plan's declared contentHash is never trusted: it
  // must equal the hash recomputed from the plan itself. An approval
  // contentHash must equal the hash of the input the user approved (the
  // brief, or the plan), so content changed after approval is rejected
  // instead of executing under that approval.
  const planContentHash = makerPlanContentHash(plan);
  if (!hasBrief && typeof plan.contentHash === 'string' && plan.contentHash
    && plan.contentHash !== planContentHash) {
    throw makerFail(
      'APPROVAL_BINDING_MISMATCH', 409,
      'Supplied plan contentHash does not match the plan content; refusing to execute.',
      { planId: plan.id, expected: plan.contentHash, actual: planContentHash },
    );
  }
  const inputContentHash = hasBrief
    ? makerBriefContentHash(input.brief as MakerBriefInput)
    : planContentHash;
  const approvalContentHash = input.approval?.contentHash;
  if (approvalContentHash !== undefined) {
    if (typeof approvalContentHash !== 'string' || !/^[a-f0-9]{64}$/.test(approvalContentHash)) {
      throw makerFail('INVALID_ARGUMENT', 400, 'approval.contentHash must be a 64-character lowercase hex SHA-256.');
    }
    if (approvalContentHash !== inputContentHash) {
      throw makerFail(
        'APPROVAL_BINDING_MISMATCH', 409,
        'Approved content does not match the received brief/plan; refusing to execute content the user did not approve.',
        { planId: plan.id, expected: approvalContentHash, actual: inputContentHash },
      );
    }
  }

  // Idempotency: a retry with the same key and identical content returns
  // the original run (queued, running, or terminal) instead of executing
  // twice; the same key with different content is an explicit conflict.
  // Checked before backpressure so a retry never consumes a queue slot.
  const idempotencyKey = input.idempotencyKey ?? null;
  if (idempotencyKey !== null
    && (typeof idempotencyKey !== 'string' || !/^[\w-]{1,100}$/.test(idempotencyKey))) {
    throw makerFail('INVALID_ARGUMENT', 400, 'idempotencyKey must be 1-100 word or hyphen characters.');
  }
  pruneMakerRuns();
  if (idempotencyKey !== null) {
    const existingRunId = runsByIdempotencyKey.get(idempotencyKey);
    const existing = existingRunId ? runs.get(existingRunId) : undefined;
    if (existing) {
      if (existing.inputContentHash !== inputContentHash || existing.workspace !== workspace) {
        throw makerFail(
          'REQUEST_ID_CONFLICT', 409,
          'idempotencyKey was already used with different brief/plan content.',
          { idempotencyKey, runId: existingRunId },
        );
      }
      return { runId: existingRunId!, job: { ...existing.job } };
    }
  }

  // Backpressure: reject instead of queueing without bound. Checked after
  // all synchronous validation, before anything is written or queued.
  const pending = [...runs.values()].filter(record =>
    record.job.status === 'queued' || record.job.status === 'running').length;
  const maxPending = maxPendingRuns();
  if (pending >= maxPending) {
    throw makerFail('LIMIT_EXCEEDED', 429,
      `Maker queue is full (${pending} runs queued or running, limit ${maxPending}); retry after a run finishes.`,
      { limit: 'max-pending-maker-runs', actual: pending, max: maxPending });
  }

  const runId = newRunId();
  const job: MakerJob = {
    id: runId,
    projectId: plan.projectId,
    kind: 'execute',
    status: 'queued',
    progress: 0,
    // Honest progress: a queued job has not started create_plan yet.
    step: 'queued',
    message: 'Maker run queued; waiting for an execution slot.',
    result: null,
    error: null,
    updatedAt: new Date().toISOString(),
    planId: plan.id,
    contentHash: planContentHash,
    openGamePlanId,
    warnings: [
      ...(Array.isArray(plan.warnings) ? plan.warnings : []),
      ...(hasRunReferenceImage && !hasBrief
        ? ['Reference image received but not used for generation yet (Maker Phase 2): the supplied plan was executed as approved and the image was recorded here instead of being silently discarded.']
        : []),
    ],
    modelSelection: plan.modelSelection ?? runModelSelection ?? null,
  };
  runs.set(runId, {
    job,
    workspace: workspace,
    plan,
    openGamePlanId,
    runtimeRequested,
    timeoutMs,
    idempotencyKey,
    inputContentHash,
    approvalBound: approvalContentHash !== undefined,
    enqueuedAt: Date.now(),
    startedAt: null,
    finishedAt: null,
  });
  if (idempotencyKey !== null) runsByIdempotencyKey.set(idempotencyKey, runId);
  const execution = async () => { await executeMakerRun(runId); };
  runQueue = runQueue.then(execution, execution);
  return { runId, job: { ...job } };
}

export function getMakerJob(runId: unknown): MakerJob {
  if (typeof runId !== 'string' || !runId) {
    throw makerFail('INVALID_ARGUMENT', 400, 'runId is required.');
  }
  pruneMakerRuns();
  const record = runs.get(runId);
  if (!record) {
    throw makerFail('NOT_FOUND', 404, `Maker job not found: ${runId}`, { runId });
  }
  return { ...record.job };
}

/** Dispatch the Maker adapter tools exposed through POST /api/phase1/call. */
export async function dispatchMakerTool(name: string, args: Record<string, unknown>, workspace: string) {
  if (name === 'motion_maker_run') {
    const { runId, job } = startMakerRun(workspace, args as unknown as MakerRunInput);
    return { success: true, runId, job };
  }
  if (name === 'motion_maker_job_status') {
    return { success: true, job: getMakerJob(args.runId) };
  }
  if (name === 'motion_maker_preview') {
    const { previewId, job } = await startMakerPreview(workspace, args as unknown as MakerPreviewInput);
    return { success: true, previewId, job };
  }
  if (name === 'motion_maker_preview_status') {
    return { success: true, job: await getMakerPreviewJob(workspace, args.previewId) };
  }
  throw makerFail('INVALID_ARGUMENT', 400, `Unknown Maker tool: ${name}`);
}
