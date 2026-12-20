// Public MCP schemas for the OASIS Maker adapter tools (Batch 11, OG-2).
//
// The OASIS Maker backend drives OpenGame through POST /api/phase1/call:
//   openmotion_maker_run starts an async run from an approved Maker plan
//   and returns a runId immediately; openmotion_maker_job_status polls the
//   run and returns the MakerJob (contract section 6.2).
//
// The `brief` and `plan` arguments use additionalProperties: true because
// a MakerBriefInput / MakerExecutionPlan carries nested scene, asset, and
// step structures that the adapter validates in code (shared/maker-planner
// limit pre-check, approval attestation, get_plan verification) instead
// of in the transport schema.
/** Approval attestation recorded on every approve_task step. Defined here
 * (browser-safe schema module) so Studio bundling never pulls the
 * Node-only maker-planner into the browser graph. */
export const MAKER_APPROVED_BY = 'oasis-user';

const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const reads = { readOnlyHint: true, openWorldHint: false };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
});
const projectId = { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$' };

const briefSchema = {
  type: 'object',
  description: 'Structured Maker brief (MakerPlanDraft / GameBrief, contract section 6.1): projectId, engine, subtype, prompt, scenes, entities, assets, files, templateId, and feature flags. Skeletal animation and ENet dedicated-server multiplayer (VPS) are implemented in the scaffold; a non-null referenceImage is accepted with a labeled degradation warning (Phase 2), and unimportable model assets are skipped with warnings instead of failing the brief.',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 100 },
    projectId,
    engine: { type: 'string', enum: ['godot', 'godot4', 'godot-4', 'godot_4', 'godot-2d', 'godot-3d', 'godot2d', 'godot3d', '2d', '3d', 'web', 'html5', 'html', 'browser'] },
    subtype: { type: 'string', enum: ['2d', '3d', 'web', 'godot', 'godot-2d', 'godot-3d', 'html5', 'html', 'browser'] },
    prompt: { type: 'string', minLength: 1, description: 'Game brief prompt. No character limit.' },
    referenceImage: { type: ['string', 'null'], description: 'Optional reference image. Accepted but not used for generation yet (Maker Phase 2): the plan warnings and README-MAKER.md state that explicitly and generation proceeds from the text brief.' },
    summary: { type: 'string', maxLength: 2000 },
    title: { type: 'string', maxLength: 200 },
    displayName: { type: 'string', maxLength: 80 },
    templateId: { type: 'string', maxLength: 64 },
    plannerModel: {
      description: 'User-selected planner model: a model id string or { model, provider }. Recorded on the plan (modelSelection) and bound into the plan contentHash; never silently ignored.',
    },
    assignments: {
      description: 'Per-role model assignments: a list of { role, model, provider? } or a role -> model map. Recorded on the plan exactly like plannerModel.',
    },
  },
  additionalProperties: true,
};

const modelSelectionSchema = {
  plannerModel: {
    description: 'User-selected planner model (model id string or { model, provider }); recorded on the plan and bound into its contentHash.',
  },
  assignments: {
    description: 'Per-role model assignments (list of { role, model, provider? } or role -> model map); recorded on the plan.',
  },
};

const planSchema = {
  type: 'object',
  description: 'Planner output (MakerExecutionPlan) from planMakerBrief: id, projectId, engine, subtype, tasks, and the ordered phase1/call steps. The adapter resolves the {openGamePlanId} and {projectRevision} gate placeholders itself.',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 100 },
    projectId,
    engine: { type: 'string', enum: ['godot', 'web'] },
    subtype: { type: 'string', enum: ['2d', '3d', 'web'] },
    openGamePlanId: { type: 'string', minLength: 1, maxLength: 100 },
  },
  additionalProperties: true,
};

export const makerTools = [
  {
    name: 'openmotion_maker_run',
    title: 'OpenMotion · Run Maker Plan',
    description: 'Start an async OASIS Maker run: plan a Maker brief (or use a supplied planner output), create the execution plan, record the explicit user approval per task (approvedBy "oasis-user"), verify every task is approved, then run the contract section 5.2 sequence (create_project, import_asset, apply_template, build_scene, write_files, validate_project, export_archive) and return the Godot archive id and SHA-256. Returns immediately with a runId; poll openmotion_maker_job_status for progress. Without an explicit approval attestation the run is rejected with GATE_REQUIRED before anything is written, A non-null referenceImage degrades with a labeled warning instead of rejecting the run. Only one heavy run executes at a time; further runs stay queued.',
    inputSchema: object({
      brief: briefSchema,
      plan: planSchema,
      openGamePlanId: { type: 'string', minLength: 1, maxLength: 100, description: 'Existing OpenGame plan id when OASIS already called create_plan and approve_task itself through phase1/call; the adapter then verifies the approvals with get_plan and never approves anything itself.' },
      approval: object({
        approved: { type: 'boolean', description: 'Must be true: the explicit user approval from the OASIS Maker UI.' },
        approvedBy: { type: 'string', minLength: 1, maxLength: 120, description: `Must be "${MAKER_APPROVED_BY}" when the adapter runs approve_task itself.` },
        approverNote: { type: 'string', maxLength: 500 },
        contentHash: { type: 'string', pattern: '^[a-f0-9]{64}$', description: 'Optional SHA-256 of the approved input: for a brief, hex SHA-256 of "opengame-maker-brief-v1\\n" + canonical JSON of the brief exactly as previewed (keys sorted recursively); for a plan, the plan contentHash. When present, a brief/plan changed after approval is rejected with APPROVAL_BINDING_MISMATCH before anything is queued.' },
      }, ['approved']),
      runtime: { type: 'boolean', description: 'Runtime validation for the validate_project step. Defaults to true when OPENGAME_GODOT_BIN is configured on this host, else false (static validation only, runtime recorded as not_requested).' },
      timeoutMs: { type: 'integer', minimum: 30000, maximum: 1800000, description: 'Overall run deadline in milliseconds; defaults to 600000. Exceeding it fails the run with TIMEOUT.' },
      idempotencyKey: { type: 'string', pattern: '^[\\w-]{1,100}$', description: 'Optional caller-chosen idempotency key. Repeating the call with the same key and identical brief/plan content returns the original runId/job instead of executing twice; the same key with different content fails with REQUEST_ID_CONFLICT. Keys are retained while the run record lives (in memory, terminal TTL 1 hour).' },
      ...modelSelectionSchema,
    }, []),
    annotations: writes,
  },
  {
    name: 'openmotion_maker_preview',
    title: 'OpenMotion · Maker Preview',
    description: 'Start an async pre-approval Maker preview (no approval needed, nothing is generated or written into a project): from a brief, or as a revision of an earlier preview (revise { previewId, feedback, patch? } retains the parent brief/context and bumps the preview revision). The preview package carries code samples from the scaffold that will be written, a rendered Godot screenshot and short frame-sequence video when a Godot binary is available on this host (labeled unavailable/frames-only otherwise), the feature list, an OpenUI card validated in-repo, sculta WASM geometry when configured, and a full report. Returns immediately with a previewId; poll openmotion_maker_preview_status. The package approvalBinding (briefContentHash/planContentHash) binds a later openmotion_maker_run approval to exactly what was previewed.',
    inputSchema: object({
      brief: briefSchema,
      revise: object({
        previewId: { type: 'string', pattern: '^mk_preview_[a-f0-9]{12}$', description: 'Preview to revise; its brief/context is retained.' },
        feedback: { type: 'string', minLength: 1, description: 'What to change; appended to the retained prompt as an explicit revision instruction. No character limit.' },
        patch: { type: 'object', additionalProperties: true, description: 'Optional structured brief patch (title, summary, genre, features, plannerModel, assignments, ...). Project identity/structure fields are not revisable and are reported as ignored.' },
      }, ['previewId', 'feedback']),
      render: { type: 'boolean', description: 'Render image/video with Godot when available. Defaults to true; false returns plan/code/features/report only.' },
      frames: { type: 'integer', minimum: 6, maximum: 120, description: 'Frames to capture for the preview video (default 36 at 12 fps).' },
      timeoutMs: { type: 'integer', minimum: 30000, maximum: 900000, description: 'Overall preview deadline in milliseconds; defaults to 240000.' },
      ...modelSelectionSchema,
    }, []),
    annotations: writes,
  },
  {
    name: 'openmotion_maker_preview_status',
    title: 'OpenMotion · Maker Preview Status',
    description: 'Poll one Maker preview by previewId. On success the job result is the preview package: brief, approvalBinding hashes, content (features, code samples, planned files, OpenUI card, sculta program), render/video/geometry/forma stage statuses with honest labels, artifacts with absolute paths, byte sizes and SHA-256, and revision diff when it revises an earlier preview. Unknown previewIds return NOT_FOUND.',
    inputSchema: object({
      previewId: { type: 'string', minLength: 1, maxLength: 100, description: 'Preview id returned by openmotion_maker_preview (mk_preview_<hex>).' },
    }, ['previewId']),
    annotations: reads,
  },
  {
    name: 'openmotion_maker_job_status',
    title: 'OpenMotion · Maker Job Status',
    description: 'Poll one Maker run by runId and return its MakerJob: id, projectId, kind "execute", status (queued, running, succeeded, failed), progress 0-100, active step, message, result with archiveId and sha256 on success, and the shared error model on failure. Unknown runIds return NOT_FOUND.',
    inputSchema: object({
      runId: { type: 'string', minLength: 1, maxLength: 100, description: 'Run id returned by openmotion_maker_run (mk_job_<hex>).' },
    }, ['runId']),
    annotations: reads,
  },
];
