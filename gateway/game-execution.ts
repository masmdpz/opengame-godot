import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { atomicJson, jsonFile } from '../phase1-versions.ts';
import type {
  CompletionEvidence,
  EvidenceKind,
  ExecutionEngine,
  ExecutionGate,
  ExecutionPlan,
  ExecutionTask,
} from '../shared/game-execution.ts';

export class ExecutionGateError extends Error {
  code: string;
  applied = false;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

type Receipt = {
  inputHash: string;
  state: 'pending' | 'completed' | 'failed';
  result?: unknown;
  error?: string;
  updatedAt: string;
};

const locks = new Map<string, Promise<unknown>>();

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalFingerprint(value: unknown): string {
  const canonical = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(canonical);
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .filter(([, child]) => child !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, canonical(child)]),
      );
    }
    return input;
  };
  return sha256(JSON.stringify(canonical(value)));
}

function assertId(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(value)) {
    throw new ExecutionGateError('INVALID_ARGUMENT', `${label} is invalid`);
  }
}

function assertRequestId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) {
    throw new ExecutionGateError('INVALID_ARGUMENT', 'requestId is invalid');
  }
}

function assertEngine(value: unknown): asserts value is ExecutionEngine {
  if (value !== 'web' && value !== 'godot') throw new ExecutionGateError('INVALID_ARGUMENT', 'engine must be web or godot');
}

/** Optional execution-content hash: absent stays absent, present must be SHA-256 hex. */
function assertContentHash(value: unknown): asserts value is string | undefined {
  if (value !== undefined && (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) {
    throw new ExecutionGateError('INVALID_ARGUMENT', 'contentHash must be a 64-character lowercase hex SHA-256');
  }
}

function validateTasks(raw: unknown): ExecutionTask[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) {
    throw new ExecutionGateError('INVALID_ARGUMENT', 'tasks must contain 1-100 entries');
  }
  const tasks: ExecutionTask[] = raw.map(item => {
    if (!item || typeof item !== 'object') throw new ExecutionGateError('INVALID_ARGUMENT', 'each task must be an object');
    const value = item as Record<string, unknown>;
    assertId(value.id, 'task id');
    if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > 200) {
      throw new ExecutionGateError('INVALID_ARGUMENT', 'task title is invalid');
    }
    const dependsOn = value.dependsOn === undefined ? [] : value.dependsOn;
    if (!Array.isArray(dependsOn) || dependsOn.length > 50) throw new ExecutionGateError('INVALID_ARGUMENT', 'task dependsOn is invalid');
    for (const dependency of dependsOn) assertId(dependency, 'task dependency');
    return { id: value.id, title: value.title.trim(), dependsOn: [...new Set(dependsOn as string[])], status: 'pending' as const };
  });
  const ids = new Set(tasks.map(task => task.id));
  if (ids.size !== tasks.length) throw new ExecutionGateError('INVALID_ARGUMENT', 'task ids must be unique');
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!ids.has(dependency)) throw new ExecutionGateError('INVALID_ARGUMENT', `task ${task.id} depends on unknown task ${dependency}`);
      if (dependency === task.id) throw new ExecutionGateError('INVALID_ARGUMENT', `task ${task.id} cannot depend on itself`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visit = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new ExecutionGateError('INVALID_ARGUMENT', 'task dependencies must be acyclic');
    visiting.add(id);
    for (const dependency of byId.get(id)!.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of tasks) visit(task.id);
  return tasks;
}

export class GameExecutionStore {
  readonly workspace: string;
  readonly root: string;

  constructor(workspace: string) {
    this.workspace = path.resolve(workspace);
    this.root = path.join(this.workspace, 'game-execution');
  }

  private lock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = locks.get(this.root) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    locks.set(this.root, result.catch(() => {}));
    return result;
  }

  private planFile(planId: string) {
    assertId(planId, 'planId');
    return path.join(this.root, 'plans', `${planId}.json`);
  }

  private receiptFile(scope: string, requestId: string) {
    assertRequestId(requestId);
    return path.join(this.root, 'requests', `${sha256(`${scope}:${requestId}`)}.json`);
  }

  private async readReceipt(scope: string, requestId: string, inputHash: string): Promise<Receipt | null> {
    const receipt = await jsonFile<Receipt | null>(this.receiptFile(scope, requestId), null);
    if (receipt && receipt.inputHash !== inputHash) {
      throw new ExecutionGateError('REQUEST_ID_CONFLICT', 'requestId was already used with different input');
    }
    return receipt;
  }

  private async writeReceipt(scope: string, requestId: string, receipt: Receipt) {
    await atomicJson(this.receiptFile(scope, requestId), receipt);
  }

  async createPlan(input: {
    engine: ExecutionEngine;
    projectId?: string;
    title?: string;
    tasks: unknown;
    requestId: string;
    contentHash?: string;
  }): Promise<ExecutionPlan> {
    assertEngine(input.engine);
    assertRequestId(input.requestId);
    assertContentHash(input.contentHash);
    const tasks = validateTasks(input.tasks);
    const projectId = input.projectId ?? (input.engine === 'web' ? randomUUID() : undefined);
    if (!projectId) throw new ExecutionGateError('INVALID_ARGUMENT', 'projectId is required for Godot plans');
    assertId(projectId, 'projectId');
    if (input.engine === 'godot' && !/^[a-z][a-z0-9_-]{0,39}$/.test(projectId)) {
      throw new ExecutionGateError('INVALID_ARGUMENT', 'Godot projectId is invalid');
    }
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 200) : `${input.engine} execution plan`;
    const scope = `plan:create:${input.engine}`;
    // The content hash is part of the idempotency binding when supplied:
    // replaying a create_plan requestId with different execution content
    // is an explicit REQUEST_ID_CONFLICT, never a silent replay of the
    // earlier plan under its approvals. Hash-less callers keep the exact
    // pre-existing fingerprint.
    const inputHash = canonicalFingerprint({
      engine: input.engine, projectId: input.projectId ?? null, title, tasks,
      ...(input.contentHash !== undefined ? { contentHash: input.contentHash } : {}),
    });
    return this.lock(async () => {
      const prior = await this.readReceipt(scope, input.requestId, inputHash);
      if (prior?.state === 'completed') return prior.result as ExecutionPlan;
      if (prior?.state === 'pending') throw new ExecutionGateError('REQUEST_STATE_UNKNOWN', 'the original plan request has no confirmed terminal state');
      const now = new Date().toISOString();
      const plan: ExecutionPlan = {
        schemaVersion: 1,
        id: randomUUID(),
        projectId,
        engine: input.engine,
        title,
        revision: 1,
        ...(input.contentHash !== undefined ? { contentHash: input.contentHash } : {}),
        tasks,
        evidence: [],
        createdAt: now,
        updatedAt: now,
      };
      await mkdir(path.join(this.root, 'plans'), { recursive: true });
      await atomicJson(this.planFile(plan.id), plan);
      await this.writeReceipt(scope, input.requestId, { inputHash, state: 'completed', result: plan, updatedAt: now });
      return plan;
    });
  }

  async getPlan(planId: string): Promise<ExecutionPlan> {
    const plan = await jsonFile<ExecutionPlan | null>(this.planFile(planId), null);
    if (!plan) throw new ExecutionGateError('PLAN_NOT_FOUND', `execution plan ${planId} was not found`);
    return plan;
  }

  private async savePlan(plan: ExecutionPlan) {
    plan.updatedAt = new Date().toISOString();
    await atomicJson(this.planFile(plan.id), plan);
    return plan;
  }

  private task(plan: ExecutionPlan, taskId: string): ExecutionTask {
    assertId(taskId, 'taskId');
    const task = plan.tasks.find(item => item.id === taskId);
    if (!task) throw new ExecutionGateError('TASK_NOT_FOUND', `task ${taskId} was not found in plan ${plan.id}`);
    return task;
  }

  private assertBinding(plan: ExecutionPlan, input: { projectId: string; engine: ExecutionEngine; planRevision: number }) {
    assertEngine(input.engine);
    assertId(input.projectId, 'projectId');
    if (plan.projectId !== input.projectId || plan.engine !== input.engine) {
      throw new ExecutionGateError('APPROVAL_BINDING_MISMATCH', 'plan is bound to a different project or engine');
    }
    if (!Number.isInteger(input.planRevision) || input.planRevision !== plan.revision) {
      throw new ExecutionGateError('PLAN_REVISION_CONFLICT', `plan revision is ${plan.revision}`);
    }
  }

  async approveTask(input: {
    planId: string;
    taskId: string;
    planRevision: number;
    projectId: string;
    engine: ExecutionEngine;
    requestId: string;
    approvedBy?: string;
    contentHash?: string;
  }): Promise<ExecutionPlan> {
    assertRequestId(input.requestId);
    assertContentHash(input.contentHash);
    const scope = `plan:approve:${input.planId}:${input.taskId}`;
    const inputHash = canonicalFingerprint(input);
    return this.lock(async () => {
      const prior = await this.readReceipt(scope, input.requestId, inputHash);
      if (prior?.state === 'completed') return prior.result as ExecutionPlan;
      if (prior?.state === 'pending') throw new ExecutionGateError('REQUEST_STATE_UNKNOWN', 'the original approval request has no confirmed terminal state');
      const plan = await this.getPlan(input.planId);
      this.assertBinding(plan, input);
      const task = this.task(plan, input.taskId);
      if (task.status === 'completed') throw new ExecutionGateError('TASK_ALREADY_COMPLETED', `task ${task.id} is already completed`);
      // A plan created with a content hash can only be approved for that
      // exact content: the approver must repeat the hash, so approval can
      // never be recorded against content the approver did not name.
      if (plan.contentHash !== undefined && input.contentHash !== plan.contentHash) {
        throw new ExecutionGateError('APPROVAL_BINDING_MISMATCH', 'approve_task contentHash does not match the plan contentHash');
      }
      task.status = 'approved';
      task.approval = {
        projectId: plan.projectId,
        planRevision: plan.revision,
        engine: plan.engine,
        taskId: task.id,
        approvedAt: new Date().toISOString(),
        ...(input.approvedBy ? { approvedBy: input.approvedBy.slice(0, 120) } : {}),
        ...(input.contentHash !== undefined ? { contentHash: input.contentHash } : {}),
      };
      await this.savePlan(plan);
      await this.writeReceipt(scope, input.requestId, { inputHash, state: 'completed', result: plan, updatedAt: plan.updatedAt });
      return plan;
    });
  }

  async completeTask(input: {
    planId: string;
    taskId: string;
    planRevision: number;
    projectId: string;
    engine: ExecutionEngine;
    requestId: string;
  }): Promise<ExecutionPlan> {
    assertRequestId(input.requestId);
    const scope = `plan:complete:${input.planId}:${input.taskId}`;
    const inputHash = canonicalFingerprint(input);
    return this.lock(async () => {
      const prior = await this.readReceipt(scope, input.requestId, inputHash);
      if (prior?.state === 'completed') return prior.result as ExecutionPlan;
      if (prior?.state === 'pending') throw new ExecutionGateError('REQUEST_STATE_UNKNOWN', 'the original completion request has no confirmed terminal state');
      const plan = await this.getPlan(input.planId);
      this.assertBinding(plan, input);
      const task = this.task(plan, input.taskId);
      this.assertApproved(plan, task);
      this.assertDependencies(plan, task);
      task.status = 'completed';
      task.completedAt = new Date().toISOString();
      await this.savePlan(plan);
      await this.writeReceipt(scope, input.requestId, { inputHash, state: 'completed', result: plan, updatedAt: plan.updatedAt });
      return plan;
    });
  }

  private assertApproved(plan: ExecutionPlan, task: ExecutionTask) {
    const approval = task.approval;
    if (approval && plan.contentHash !== undefined && approval.contentHash !== undefined
      && approval.contentHash !== plan.contentHash) {
      throw new ExecutionGateError('APPROVAL_BINDING_MISMATCH', `task ${task.id} was approved for different execution content than the plan carries`);
    }
    if (!approval
      || approval.projectId !== plan.projectId
      || approval.planRevision !== plan.revision
      || approval.engine !== plan.engine
      || approval.taskId !== task.id
      || task.status === 'pending'
      || task.status === 'rejected') {
      throw new ExecutionGateError('TASK_NOT_APPROVED', `task ${task.id} has no approval bound to this project, plan revision, engine, and task`);
    }
  }

  private assertDependencies(plan: ExecutionPlan, task: ExecutionTask) {
    const incomplete = task.dependsOn.filter(id => this.task(plan, id).status !== 'completed');
    if (incomplete.length) {
      throw new ExecutionGateError('DEPENDENCY_INCOMPLETE', `task ${task.id} depends on incomplete tasks: ${incomplete.join(', ')}`);
    }
  }

  async authorize(input: ExecutionGate & { projectId: string; engine: ExecutionEngine }, currentRevision?: string) {
    assertRequestId(input.requestId);
    const plan = await this.getPlan(input.planId);
    this.assertBinding(plan, input);
    const task = this.task(plan, input.taskId);
    this.assertApproved(plan, task);
    this.assertDependencies(plan, task);
    if (currentRevision !== undefined) {
      if (!input.expectedRevision || !/^[a-f0-9]{64}$/.test(input.expectedRevision)) {
        throw new ExecutionGateError('INVALID_ARGUMENT', 'expectedRevision must be a 64-character lowercase hex revision');
      }
      if (input.expectedRevision !== currentRevision) {
        throw new ExecutionGateError('PROJECT_REVISION_CONFLICT', `project revision is ${currentRevision}`);
      }
    }
    return { plan, task };
  }

  async runMutation<T>(input: {
    scope: string;
    gate: ExecutionGate & { projectId: string; engine: ExecutionEngine };
    input: unknown;
    currentRevision: () => Promise<string>;
    operation: () => Promise<T>;
    completeTask?: boolean;
    // Optional guard for results that reference external artifacts (for
    // example an exported archive file). When it returns false for a
    // completed receipt, the mutation is authorized and executed again
    // instead of replaying a result whose artifact no longer exists.
    replayValid?: (result: T) => Promise<boolean>;
    // Server-generated auto-gates (Studio HTTP user actions) derive
    // expectedRevision from live project state, so an idempotent retry
    // legitimately carries a different value (for example after a
    // delete). Those callers pass false; client-supplied gates (Maker,
    // MCP tools) keep the default full binding.
    bindExpectedRevision?: boolean;
  }): Promise<{ result: T; replayed: boolean; plan: ExecutionPlan }> {
    assertRequestId(input.gate.requestId);
    // Bind the receipt to the full approval gate, including
    // expectedRevision, so reusing a requestId against a changed project
    // (new expectedRevision) or a different plan/task is an explicit
    // REQUEST_ID_CONFLICT instead of a silent stale replay.
    const inputHash = canonicalFingerprint({
      input: input.input,
      gate: {
        planId: input.gate.planId,
        taskId: input.gate.taskId,
        planRevision: input.gate.planRevision,
        expectedRevision: input.bindExpectedRevision === false ? null : (input.gate.expectedRevision ?? null),
        projectId: input.gate.projectId,
        engine: input.gate.engine,
      },
    });
    return this.lock(async () => {
      const prior = await this.readReceipt(input.scope, input.gate.requestId, inputHash);
      if (prior?.state === 'completed' && (!input.replayValid || await input.replayValid(prior.result as T))) {
        return { result: prior.result as T, replayed: true, plan: await this.getPlan(input.gate.planId) };
      }
      if (prior?.state === 'pending') {
        throw new ExecutionGateError('REQUEST_STATE_UNKNOWN', 'the original mutation request has no confirmed terminal state');
      }
      const currentRevision = await input.currentRevision();
      const { plan } = await this.authorize(input.gate, currentRevision);
      await this.writeReceipt(input.scope, input.gate.requestId, { inputHash, state: 'pending', updatedAt: new Date().toISOString() });
      try {
        const result = await input.operation();
        let savedPlan = plan;
        if (input.completeTask) {
          const task = this.task(savedPlan, input.gate.taskId);
          task.status = 'completed';
          task.completedAt = new Date().toISOString();
          savedPlan = await this.savePlan(savedPlan);
        }
        await this.writeReceipt(input.scope, input.gate.requestId, { inputHash, state: 'completed', result, updatedAt: new Date().toISOString() });
        return { result, replayed: false, plan: savedPlan };
      } catch (error) {
        await this.writeReceipt(input.scope, input.gate.requestId, {
          inputHash,
          state: 'failed',
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        throw error;
      }
    });
  }

  async recordEvidence(input: {
    gate: ExecutionGate & { projectId: string; engine: ExecutionEngine };
    projectRevision: string;
    kind: EvidenceKind;
    passed: boolean;
    diagnostics?: unknown[];
    warnings?: string[];
    details?: unknown;
  }): Promise<CompletionEvidence> {
    return this.lock(async () => {
      const { plan } = await this.authorize(input.gate, input.projectRevision);
      const evidence: CompletionEvidence = {
        id: randomUUID(),
        projectId: plan.projectId,
        engine: plan.engine,
        projectRevision: input.projectRevision,
        planId: plan.id,
        planRevision: plan.revision,
        taskId: input.gate.taskId,
        kind: input.kind,
        passed: input.passed,
        diagnostics: input.diagnostics ?? [],
        warnings: input.warnings ?? [],
        detailsHash: canonicalFingerprint(input.details ?? {}),
        createdAt: new Date().toISOString(),
      };
      plan.evidence.push(evidence);
      await this.savePlan(plan);
      return evidence;
    });
  }

  async recordEvidenceAndComplete(input: {
    gate: ExecutionGate & { projectId: string; engine: ExecutionEngine };
    projectRevision: string;
    kind: EvidenceKind;
    passed: boolean;
    diagnostics?: unknown[];
    warnings?: string[];
    details?: unknown;
  }): Promise<CompletionEvidence> {
    return this.lock(async () => {
      const { plan } = await this.authorize(input.gate, input.projectRevision);
      const evidence: CompletionEvidence = {
        id: randomUUID(),
        projectId: plan.projectId,
        engine: plan.engine,
        projectRevision: input.projectRevision,
        planId: plan.id,
        planRevision: plan.revision,
        taskId: input.gate.taskId,
        kind: input.kind,
        passed: input.passed,
        diagnostics: input.diagnostics ?? [],
        warnings: input.warnings ?? [],
        detailsHash: canonicalFingerprint(input.details ?? {}),
        createdAt: new Date().toISOString(),
      };
      plan.evidence.push(evidence);
      const task = this.task(plan, input.gate.taskId);
      task.status = 'completed';
      task.completedAt = evidence.createdAt;
      await this.savePlan(plan);
      return evidence;
    });
  }

  async requireEvidence(input: {
    gate: ExecutionGate & { projectId: string; engine: ExecutionEngine };
    projectRevision: string;
    kinds: EvidenceKind[];
    anyOf?: EvidenceKind[];
  }): Promise<CompletionEvidence[]> {
    const plan = await this.getPlan(input.gate.planId);
    this.assertBinding(plan, input.gate);
    const current = plan.evidence.filter(item => item.projectId === input.gate.projectId
      && item.engine === input.gate.engine
      && item.planRevision === plan.revision
      && item.projectRevision === input.projectRevision
      && item.passed);
    const missing = input.kinds.filter(kind => !current.some(item => item.kind === kind));
    if (missing.length) {
      throw new ExecutionGateError('EVIDENCE_REQUIRED', `passing ${missing.join(', ')} evidence is required for project revision ${input.projectRevision}`);
    }
    if (input.anyOf?.length && !input.anyOf.some(kind => current.some(item => item.kind === kind))) {
      throw new ExecutionGateError('EVIDENCE_REQUIRED', `passing ${input.anyOf.join(' or ')} evidence is required for project revision ${input.projectRevision}`);
    }
    return current;
  }
}

export async function dispatchExecutionTool(name: string, args: Record<string, unknown>, workspace: string) {
  if (name !== 'motion_execution_plan') throw new ExecutionGateError('INVALID_ARGUMENT', 'Unknown execution tool');
  const store = new GameExecutionStore(workspace);
  const action = args.action;
  if (action === 'create_plan') {
    assertEngine(args.engine);
    assertRequestId(args.requestId);
    return store.createPlan({
      engine: args.engine,
      projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
      title: typeof args.title === 'string' ? args.title : undefined,
      tasks: args.tasks,
      requestId: args.requestId,
      contentHash: args.contentHash as string | undefined,
    });
  }
  if (action === 'get_plan') {
    assertId(args.planId, 'planId');
    return store.getPlan(args.planId);
  }
  if (action === 'approve_task' || action === 'complete_task') {
    assertEngine(args.engine);
    assertId(args.planId, 'planId');
    assertId(args.taskId, 'taskId');
    assertId(args.projectId, 'projectId');
    assertRequestId(args.requestId);
    if (!Number.isInteger(args.planRevision)) throw new ExecutionGateError('INVALID_ARGUMENT', 'planRevision is required');
    const input = {
      planId: args.planId,
      taskId: args.taskId,
      planRevision: args.planRevision as number,
      projectId: args.projectId,
      engine: args.engine,
      requestId: args.requestId,
    };
    return action === 'approve_task'
      ? store.approveTask({
        ...input,
        approvedBy: typeof args.approvedBy === 'string' ? args.approvedBy : undefined,
        contentHash: args.contentHash as string | undefined,
      })
      : store.completeTask(input);
  }
  throw new ExecutionGateError('INVALID_ARGUMENT', 'action must be create_plan, get_plan, approve_task, or complete_task');
}
