export type ExecutionEngine = 'web' | 'godot';
export type ExecutionTaskStatus = 'pending' | 'approved' | 'completed' | 'rejected';
export type EvidenceKind = 'validation' | 'simulation' | 'playtest' | 'godot-validation' | 'godot-runtime-validation';

export type ExecutionApproval = {
  projectId: string;
  planRevision: number;
  engine: ExecutionEngine;
  taskId: string;
  approvedAt: string;
  approvedBy?: string;
  /**
   * Hash of the execution content this approval covers, when the caller
   * supplied one (Maker plans always do). Must match the plan's
   * contentHash; see makerPlanContentHash in shared/maker-planner.ts.
   */
  contentHash?: string;
};

export type ExecutionTask = {
  id: string;
  title: string;
  dependsOn: string[];
  status: ExecutionTaskStatus;
  approval?: ExecutionApproval;
  completedAt?: string;
};

export type CompletionEvidence = {
  id: string;
  projectId: string;
  engine: ExecutionEngine;
  projectRevision: string;
  planId: string;
  planRevision: number;
  taskId: string;
  kind: EvidenceKind;
  passed: boolean;
  diagnostics: unknown[];
  warnings: string[];
  detailsHash: string;
  createdAt: string;
};

export type ExecutionPlan = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  engine: ExecutionEngine;
  title: string;
  revision: number;
  /** Execution-content hash supplied at create_plan, when present. */
  contentHash?: string;
  tasks: ExecutionTask[];
  evidence: CompletionEvidence[];
  createdAt: string;
  updatedAt: string;
};

export type ExecutionGate = {
  planId: string;
  taskId: string;
  planRevision: number;
  expectedRevision?: string;
  requestId: string;
};

const reads = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const object = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const id = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$' };
const requestId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const revision = { type: 'string', pattern: '^[a-f0-9]{64}$' };

export const executionGateProperties = {
  planId: id,
  taskId: id,
  planRevision: { type: 'integer', minimum: 1 },
  expectedRevision: revision,
  requestId,
};
export const executionGateRequired = ['planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId'];
export const executionCreateGateRequired = ['planId', 'taskId', 'planRevision', 'requestId'];

const task = object({
  id,
  title: { type: 'string', minLength: 1, maxLength: 200 },
  dependsOn: { type: 'array', maxItems: 50, items: id },
}, ['id', 'title']);

export const executionTools = [
  {
    name: 'openmotion_execution_plan',
    title: 'OpenMotion · Execution Plan',
    description: 'Create, read, approve, and complete persistent execution plans for Web and Godot game projects. Approval is bound to the exact project, plan revision, engine, and task, and to the execution content when contentHash is supplied at create_plan (approve_task must then repeat the same contentHash). Mutating game and Godot tools require the returned planId, taskId, planRevision, expectedRevision, and a stable requestId.',
    inputSchema: object({
      action: { enum: ['create_plan', 'get_plan', 'approve_task', 'complete_task'] },
      engine: { enum: ['web', 'godot'] },
      projectId: id,
      title: { type: 'string', minLength: 1, maxLength: 200 },
      tasks: { type: 'array', minItems: 1, maxItems: 100, items: task },
      planId: id,
      taskId: id,
      planRevision: { type: 'integer', minimum: 1 },
      requestId,
      approvedBy: { type: 'string', minLength: 1, maxLength: 120 },
      contentHash: { ...revision, description: 'SHA-256 hex of the execution content being approved. Optional at create_plan; when the plan carries one, approve_task must repeat it exactly or the approval is rejected with APPROVAL_BINDING_MISMATCH.' },
    }, ['action']),
    annotations: writes,
  },
];

export function executionToolAnnotations(_name: string, args: unknown) {
  const action = (args as { action?: unknown } | null)?.action;
  return action === 'get_plan' ? reads : writes;
}
