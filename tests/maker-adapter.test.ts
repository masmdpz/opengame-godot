// Batch 11 (OG-2): Maker adapter tests.
//
// The adapter orchestrates the Gemini contract section 5.2 sequence
// (create_plan -> approve_task -> get_plan verification -> create_project
// -> apply_template -> build_scene -> write_files -> validate_project ->
// export_archive) through POST /api/phase1/call as motion_maker_run /
// motion_maker_job_status, and reports a pollable MakerJob (section 6.2).
//
// These tests pin the adapter's contract behaviour:
//   (a) a run without explicit approval is rejected with GATE_REQUIRED
//       (409) before any plan or project is written;
//   (b) a non-null referenceImage degrades with a labeled warning
//       on the job instead of rejecting the run;
//   (c) a valid small Godot 2D run (runtime:false) succeeds with an
//       archiveId + sha256 matching the exported ZIP, and progress moves
//       0 -> 100 through the contract steps;
//   (d) OpenGame errors map to the shared contract error model;
//   (e) polling returns the MakerJob shape, and a second run queues
//       behind an active run instead of executing in parallel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { dispatchMakerTool, MakerAdapterError, MAKER_TERMINAL_RUN_TTL_MS, makerRunDeadline, mapMakerError, pruneMakerRuns } from '../gateway/maker-adapter.ts';
import { makerBriefContentHash, planMakerBrief, type MakerBriefInput, type MakerExecutionPlan } from '../shared/maker-planner.ts';
import { dispatchExecutionTool } from '../gateway/game-execution.ts';
import { startServer } from '../server.ts';
import { fixture } from './fixtures.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-maker-adapter-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

const APPROVAL = { approved: true, approvedBy: 'oasis-user', approverNote: 'Approved from the OASIS Maker UI' };

function valid2dBrief(projectId = 'maker-platformer'): MakerBriefInput {
  return {
    id: `mk_plan_${projectId}`,
    projectId,
    engine: 'godot',
    subtype: '2d',
    prompt: 'Buat game platformer 2D sederhana dengan koin',
    referenceImage: null,
    summary: 'Platformer 2D: player, coin.',
    templateId: 'health-component',
    scenes: [
      {
        name: 'Main',
        rootType: 'Node2D',
        nodes: [
          { name: 'Player', type: 'CharacterBody2D' },
          { name: 'Coin', type: 'Area2D' },
        ],
      },
    ],
    files: [
      { path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' },
    ],
  };
}

async function pollJob(workspace: string, runId: string, timeoutMs = 30_000) {
  const snapshots: any[] = [];
  const deadline = Date.now() + timeoutMs;
  let job: any;
  do {
    job = (await dispatchMakerTool('motion_maker_job_status', { runId }, workspace) as any).job;
    snapshots.push({ status: job.status, progress: job.progress, step: job.step });
    if (job.status === 'succeeded' || job.status === 'failed') return { job, snapshots };
    await new Promise(resolve => setTimeout(resolve, 5));
  } while (Date.now() < deadline);
  throw new Error(`Maker job ${runId} did not finish within ${timeoutMs} ms (last status: ${job.status}, step: ${job.step})`);
}

async function assertRejectsMaker(promise: Promise<unknown>, error: string, status: number) {
  await assert.rejects(promise, (thrown: unknown) => {
    assert.ok(thrown instanceof MakerAdapterError, `expected MakerAdapterError, got ${thrown}`);
    assert.equal((thrown as MakerAdapterError).error, error);
    assert.equal((thrown as MakerAdapterError).status, status);
    return true;
  });
}

test('Maker run without explicit approval is rejected with GATE_REQUIRED and writes nothing', () => temporaryWorkspace(async workspace => {
  // No approval attestation at all.
  await assertRejectsMaker(
    dispatchMakerTool('motion_maker_run', { brief: valid2dBrief(), runtime: false }, workspace),
    'GATE_REQUIRED', 409,
  );
  // Explicitly not approved.
  await assertRejectsMaker(
    dispatchMakerTool('motion_maker_run', {
      brief: valid2dBrief(), runtime: false,
      approval: { approved: false, approvedBy: 'oasis-user' },
    }, workspace),
    'GATE_REQUIRED', 409,
  );
  // Approved by someone other than the OASIS user attestation.
  await assertRejectsMaker(
    dispatchMakerTool('motion_maker_run', {
      brief: valid2dBrief(), runtime: false,
      approval: { approved: true, approvedBy: 'someone-else' },
    }, workspace),
    'GATE_REQUIRED', 409,
  );
  // Nothing was written: no execution plan, no Godot project.
  await assert.rejects(lstat(path.join(workspace, 'game-execution')), /ENOENT/);
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-platformer')), /ENOENT/);
}));

test('Maker run with a reference image succeeds with a labeled degradation warning', () => temporaryWorkspace(async workspace => {
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: { ...valid2dBrief(), referenceImage: 'data:image/png;base64,iVBORw0KGgo=' },
    runtime: false,
    approval: APPROVAL,
  }, workspace) as any;
  assert.equal(started.success, true);
  assert.ok(started.job.warnings.some((warning: string) =>
    warning.includes('Reference image received but not used for generation yet')));
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded');
  assert.ok(job.warnings.some((warning: string) =>
    warning.includes('Reference image received but not used')));

  // Run-level referenceImage (brief without one) is folded into the
  // planned brief copy and warned about the same way.
  const startedTop = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief('maker-ref-top'), referenceImage: { url: 'x' },
    runtime: false, approval: APPROVAL,
  }, workspace) as any;
  assert.ok(startedTop.job.warnings.some((warning: string) =>
    warning.includes('Reference image received but not used')));
  const top = await pollJob(workspace, startedTop.runId);
  assert.equal(top.job.status, 'succeeded');
}));

test('Maker valid Godot 2D run succeeds with an archive whose sha256 matches the exported ZIP', () => temporaryWorkspace(async workspace => {
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief(), runtime: false, approval: APPROVAL,
  }, workspace) as any;
  assert.equal(started.success, true);
  assert.match(started.runId, /^mk_job_[a-f0-9]{12}$/);
  assert.equal(started.job.status, 'queued');
  assert.equal(started.job.progress, 0);
  assert.equal(started.job.kind, 'execute');
  assert.equal(started.job.projectId, 'maker-platformer');

  const { job, snapshots } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded');
  assert.equal(job.progress, 100);
  assert.equal(job.step, 'export_archive');
  assert.equal(job.error, null);
  assert.equal(job.result.projectId, 'maker-platformer');
  assert.equal(job.result.engine, 'godot');
  assert.equal(job.result.subtype, '2d');
  assert.equal(job.result.runtimeRequested, false);
  assert.equal(job.result.runtime, 'not_requested');
  assert.match(job.result.archiveId, /^[a-f0-9-]{36}$/);
  assert.match(job.result.sha256, /^[a-f0-9]{64}$/);

  // The reported checksum matches the ZIP bytes export_archive wrote.
  const zipBytes = await readFile(path.join(workspace, 'godot-archives', 'files', `${job.result.archiveId}.zip`));
  assert.equal(createHash('sha256').update(zipBytes).digest('hex'), job.result.sha256);
  assert.ok(zipBytes.length > 0);

  // Progress moved 0 -> 100 through the contract steps, monotonically.
  assert.ok(snapshots.length >= 2, `expected several polls, got ${snapshots.length}`);
  assert.equal(snapshots[0].progress, 0);
  assert.equal(snapshots[snapshots.length - 1].progress, 100);
  for (let index = 1; index < snapshots.length; index++) {
    assert.ok(snapshots[index].progress >= snapshots[index - 1].progress, 'progress must not go backwards');
  }
  const distinctProgress = new Set(snapshots.map(snapshot => snapshot.progress));
  assert.ok(distinctProgress.size >= 3, `expected intermediate progress values, got ${[...distinctProgress]}`);
  const distinctSteps = new Set(snapshots.map(snapshot => snapshot.step));
  assert.ok(distinctSteps.size >= 2, `expected several steps, got ${[...distinctSteps]}`);
  assert.ok(distinctSteps.has('export_archive'), 'final step must be export_archive');
  assert.ok(
    distinctSteps.has('create_project') || distinctSteps.has('build_scene') || distinctSteps.has('validate_project'),
    `expected a mutation step among ${[...distinctSteps]}`,
  );

  // The project itself was created with the planned scene, template, and file.
  const projectFiles = await readFile(path.join(workspace, 'godot-projects', 'maker-platformer', 'project.godot'), 'utf8');
  assert.match(projectFiles, /config_version=5/);
  const scene = await readFile(path.join(workspace, 'godot-projects', 'maker-platformer', 'scenes', 'main.tscn'), 'utf8');
  assert.match(scene, /name="Player"/);
  assert.match(scene, /name="Coin"/);
  const template = await readFile(path.join(workspace, 'godot-projects', 'maker-platformer', 'scripts', 'health-component.gd'), 'utf8');
  assert.ok(template.length > 0);
}));

test('Maker polling returns the contract MakerJob shape and NOT_FOUND for unknown runs', () => temporaryWorkspace(async workspace => {
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief(), runtime: false, approval: APPROVAL,
  }, workspace) as any;
  const polled = (await dispatchMakerTool('motion_maker_job_status', { runId: started.runId }, workspace) as any).job;
  assert.equal(polled.id, started.runId);
  assert.equal(polled.projectId, 'maker-platformer');
  assert.equal(polled.kind, 'execute');
  assert.ok(['queued', 'running', 'succeeded', 'failed'].includes(polled.status), polled.status);
  assert.equal(typeof polled.progress, 'number');
  assert.ok(polled.progress >= 0 && polled.progress <= 100);
  assert.equal(typeof polled.step, 'string');
  assert.equal(typeof polled.message, 'string');
  assert.ok(polled.result === null || typeof polled.result === 'object');
  assert.ok(polled.error === null || typeof polled.error === 'object');
  assert.match(polled.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

  await assertRejectsMaker(
    dispatchMakerTool('motion_maker_job_status', { runId: 'mk_job_0123456789ab' }, workspace),
    'NOT_FOUND', 404,
  );

  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded');
}));

test('Maker second run queues behind an active run instead of executing in parallel', () => temporaryWorkspace(async workspace => {
  const first = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief('maker-first'), runtime: false, approval: APPROVAL,
  }, workspace) as any;
  // Wait until the first run is actually executing, so the second run
  // cannot slip in front of it.
  let firstJob: any;
  for (let attempt = 0; attempt < 200; attempt++) {
    firstJob = (await dispatchMakerTool('motion_maker_job_status', { runId: first.runId }, workspace) as any).job;
    if (firstJob.status === 'running') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(firstJob.status, 'running');
  const second = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief('maker-second'), runtime: false, approval: APPROVAL,
  }, workspace) as any;
  assert.equal(second.job.status, 'queued');
  // Honest progress: a queued job reports step "queued", not a step it
  // has not started yet.
  assert.equal(second.job.step, 'queued');
  const secondPolled = (await dispatchMakerTool('motion_maker_job_status', { runId: second.runId }, workspace) as any).job;
  assert.equal(secondPolled.status, 'queued');
  assert.equal(secondPolled.step, 'queued');
  const firstDone = await pollJob(workspace, first.runId);
  assert.equal(firstDone.job.status, 'succeeded');
  const secondDone = await pollJob(workspace, second.runId);
  assert.equal(secondDone.job.status, 'succeeded');
  assert.notEqual(secondDone.job.result.archiveId, firstDone.job.result.archiveId);
}));

test('Maker error mapping: OpenGame codes become the shared contract codes', () => {
  assert.deepEqual(
    { error: mapMakerError(new Error('PROJECT_REVISION_CONFLICT: project revision is abc')).error, status: mapMakerError(new Error('PROJECT_REVISION_CONFLICT: x')).status },
    { error: 'PLAN_REVISION_CONFLICT', status: 409 },
  );
  assert.deepEqual(
    { error: mapMakerError(new Error('TASK_NOT_APPROVED: task has no approval')).error, status: mapMakerError(new Error('TASK_NOT_APPROVED: x')).status },
    { error: 'GATE_REQUIRED', status: 409 },
  );
  assert.deepEqual(
    { error: mapMakerError(new Error('PLAN_NOT_FOUND: execution plan was not found')).error, status: mapMakerError(new Error('PLAN_NOT_FOUND: x')).status },
    { error: 'GATE_REQUIRED', status: 409 },
  );
  assert.deepEqual(
    { error: mapMakerError(new Error('REQUEST_ID_CONFLICT: requestId was already used')).error, status: mapMakerError(new Error('REQUEST_ID_CONFLICT: x')).status },
    { error: 'REQUEST_ID_CONFLICT', status: 409 },
  );
  assert.deepEqual(
    { error: mapMakerError(new Error('GODOT_PROJECT_NOT_FOUND: no such project')).error, status: mapMakerError(new Error('GODOT_PROJECT_NOT_FOUND: x')).status },
    { error: 'NOT_FOUND', status: 404 },
  );
  assert.deepEqual(
    mapMakerError(new Error('GODOT_ARCHIVE_TOO_LARGE: project exceeds the bounded archive limit')).details,
    { limit: 'max-256mib-archive' },
  );
  assert.equal(mapMakerError(new Error('GODOT_ARCHIVE_TOO_LARGE: x')).error, 'LIMIT_EXCEEDED');
  assert.equal(mapMakerError(new MakerAdapterError('GATE_REQUIRED', 409, 'already mapped')).error, 'GATE_REQUIRED');
});

test('Maker run against an already-created plan verifies approvals instead of approving', () => temporaryWorkspace(async workspace => {
  // OASIS created the plan and approved its tasks through phase1/call;
  // the adapter must verify that via get_plan and run the mutations.
  const planned = planMakerBrief(valid2dBrief(), { godotRuntimeAvailable: false });
  assert.equal(planned.success, true);
  const plan = (planned as { plan: MakerExecutionPlan }).plan;
  const created = await dispatchExecutionTool('motion_execution_plan', {
    action: 'create_plan', engine: 'godot', projectId: plan.projectId, title: plan.title,
    tasks: plan.tasks.map(({ id, title, dependsOn }) => ({ id, title, dependsOn })),
    requestId: 'maker-adapter-existing-plan',
  }, workspace) as any;
  for (const task of plan.tasks) {
    await dispatchExecutionTool('motion_execution_plan', {
      action: 'approve_task', engine: 'godot', planId: created.id, taskId: task.id,
      planRevision: created.revision, projectId: plan.projectId,
      approvedBy: 'oasis-user', requestId: `maker-adapter-existing-approve-${task.id}`,
    }, workspace);
  }
  const started = await dispatchMakerTool('motion_maker_run', {
    plan: { ...plan, openGamePlanId: created.id }, runtime: false,
  }, workspace) as any;
  assert.equal(started.job.status, 'queued');
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded');
  assert.equal(job.openGamePlanId, created.id);
  assert.ok(job.result.archiveId);

  // A plan bound to a different project fails the binding check with
  // APPROVAL_BINDING_MISMATCH and creates no project.
  const other = planMakerBrief(valid2dBrief('maker-other'), { godotRuntimeAvailable: false });
  assert.equal(other.success, true);
  const otherPlan = (other as { plan: MakerExecutionPlan }).plan;
  const mismatched = await dispatchMakerTool('motion_maker_run', {
    plan: { ...otherPlan, openGamePlanId: created.id }, runtime: false,
  }, workspace) as any;
  const failed = await pollJob(workspace, mismatched.runId);
  assert.equal(failed.job.status, 'failed');
  assert.equal(failed.job.error.error, 'APPROVAL_BINDING_MISMATCH');
  assert.equal(failed.job.error.message.includes('maker-platformer'), true);
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-other')), /ENOENT/);

  // An unknown plan id maps PLAN_NOT_FOUND to GATE_REQUIRED, with no
  // project mutation.
  const missing = await dispatchMakerTool('motion_maker_run', {
    plan: { ...otherPlan, openGamePlanId: '00000000-0000-0000-0000-000000000000' }, runtime: false,
  }, workspace) as any;
  const missingFailed = await pollJob(workspace, missing.runId);
  assert.equal(missingFailed.job.status, 'failed');
  assert.equal(missingFailed.job.error.error, 'GATE_REQUIRED');
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-other')), /ENOENT/);
}));

test('Maker run with an unapproved existing plan fails with GATE_REQUIRED and writes no project', () => temporaryWorkspace(async workspace => {
  const planned = planMakerBrief(valid2dBrief(), { godotRuntimeAvailable: false });
  assert.equal(planned.success, true);
  const plan = (planned as { plan: MakerExecutionPlan }).plan;
  const created = await dispatchExecutionTool('motion_execution_plan', {
    action: 'create_plan', engine: 'godot', projectId: plan.projectId, title: plan.title,
    tasks: plan.tasks.map(({ id, title, dependsOn }) => ({ id, title, dependsOn })),
    requestId: 'maker-adapter-unapproved-plan',
  }, workspace) as any;
  // No approve_task calls: the get_plan verification must refuse.
  const started = await dispatchMakerTool('motion_maker_run', {
    plan: { ...plan, openGamePlanId: created.id }, runtime: false,
  }, workspace) as any;
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.error, 'GATE_REQUIRED');
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-platformer')), /ENOENT/);
}));

function postPhase1Call(port: number, body: unknown): Promise<{ status: number; body: any }> {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: '/motion-api/phase1/call',
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: `http://127.0.0.1:${port}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          let parsed: any = null;
          try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { parsed = null; }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

async function pollJobHttp(port: number, runId: string, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  do {
    last = await postPhase1Call(port, { name: 'motion_maker_job_status', arguments: { runId } });
    assert.equal(last.status, 200);
    if (last.body.job.status === 'succeeded' || last.body.job.status === 'failed') return last.body.job;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < deadline);
  throw new Error(`Maker job ${runId} did not finish over HTTP within ${timeoutMs} ms`);
}

test('Maker tools work over real HTTP POST /api/phase1/call with contract error bodies', () => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  try {
    const port = (running.server.address() as { port: number }).port;

    const unknown = await postPhase1Call(port, { name: 'motion_maker_job_status', arguments: { runId: 'mk_job_0123456789ab' } });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.success, false);
    assert.equal(unknown.body.error, 'NOT_FOUND');

    const unapproved = await postPhase1Call(port, {
      name: 'motion_maker_run',
      arguments: { brief: valid2dBrief(), runtime: false },
    });
    assert.equal(unapproved.status, 409);
    assert.equal(unapproved.body.success, false);
    assert.equal(unapproved.body.error, 'GATE_REQUIRED');

    const started = await postPhase1Call(port, {
      name: 'motion_maker_run',
      arguments: { brief: valid2dBrief(), runtime: false, approval: APPROVAL },
    });
    assert.equal(started.status, 200);
    assert.equal(started.body.success, true);
    assert.match(started.body.runId, /^mk_job_[a-f0-9]{12}$/);
    assert.equal(started.body.job.status, 'queued');

    const job = await pollJobHttp(port, started.body.runId);
    assert.equal(job.status, 'succeeded');
    assert.equal(job.progress, 100);
    assert.match(job.result.archiveId, /^[a-f0-9-]{36}$/);
    assert.match(job.result.sha256, /^[a-f0-9]{64}$/);
    const zipBytes = await readFile(path.join(store.directory, 'godot-archives', 'files', `${job.result.archiveId}.zip`));
    assert.equal(createHash('sha256').update(zipBytes).digest('hex'), job.result.sha256);
  } finally {
    await running.close();
  }
}, false));

test('Maker deadline counts from execution start and queue/TTL bounds are enforced', () => temporaryWorkspace(async workspace => {
  // The deadline is anchored at execution start, not enqueue time.
  assert.equal(makerRunDeadline(1_000, 600_000), 601_000);

  // Queue cap: with a pending limit of 2, a third run is rejected with
  // LIMIT_EXCEEDED instead of queueing without bound.
  const previous = process.env.OPENGAME_MAKER_MAX_PENDING_RUNS;
  process.env.OPENGAME_MAKER_MAX_PENDING_RUNS = '2';
  try {
    const first = await dispatchMakerTool('motion_maker_run', {
      brief: valid2dBrief('maker-cap-first'), runtime: false, approval: APPROVAL,
    }, workspace) as any;
    const second = await dispatchMakerTool('motion_maker_run', {
      brief: valid2dBrief('maker-cap-second'), runtime: false, approval: APPROVAL,
    }, workspace) as any;
    assert.equal(first.job.step, 'queued');
    await assertRejectsMaker(
      dispatchMakerTool('motion_maker_run', {
        brief: valid2dBrief('maker-cap-third'), runtime: false, approval: APPROVAL,
      }, workspace),
      'LIMIT_EXCEEDED', 429,
    );
    assert.equal((await pollJob(workspace, first.runId)).job.status, 'succeeded');
    assert.equal((await pollJob(workspace, second.runId)).job.status, 'succeeded');

    // Terminal records are evicted after the TTL: polling an evicted run
    // reports NOT_FOUND instead of retaining it for the process lifetime.
    pruneMakerRuns(Date.now() + MAKER_TERMINAL_RUN_TTL_MS + 1);
    await assertRejectsMaker(
      dispatchMakerTool('motion_maker_job_status', { runId: first.runId }, workspace),
      'NOT_FOUND', 404,
    );
  } finally {
    if (previous === undefined) delete process.env.OPENGAME_MAKER_MAX_PENDING_RUNS;
    else process.env.OPENGAME_MAKER_MAX_PENDING_RUNS = previous;
  }
}));

test('Maker approval contentHash binds the run to the approved brief', () => temporaryWorkspace(async workspace => {
  const brief = valid2dBrief();
  // Hash of a different brief: rejected synchronously, nothing queued or written.
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    brief, runtime: false,
    approval: { ...APPROVAL, contentHash: makerBriefContentHash({ ...brief, prompt: 'Another game' }) },
  }, workspace), 'APPROVAL_BINDING_MISMATCH', 409);
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    brief, runtime: false, approval: { ...APPROVAL, contentHash: 'not-a-hash' },
  }, workspace), 'INVALID_ARGUMENT', 400);
  await assert.rejects(lstat(path.join(workspace, 'game-execution')), /ENOENT/);

  // The exact approved brief runs, and the job exposes the execution
  // content hash the adapter computed from the planned steps.
  const started = await dispatchMakerTool('motion_maker_run', {
    brief, runtime: false,
    approval: { ...APPROVAL, contentHash: makerBriefContentHash(brief) },
  }, workspace) as any;
  assert.match(started.job.contentHash, /^[a-f0-9]{64}$/);
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded');
  assert.equal(job.contentHash, started.job.contentHash);
}));

test('Maker supplied plan with tampered steps is rejected before queueing', () => temporaryWorkspace(async workspace => {
  const planned = planMakerBrief(valid2dBrief(), { godotRuntimeAvailable: false });
  assert.equal(planned.success, true);
  const plan = JSON.parse(JSON.stringify((planned as { plan: MakerExecutionPlan }).plan));
  // Change executed content but keep the original contentHash.
  plan.steps.find((step: any) => step.tool === 'motion_godot_write_files')
    .args.files[0].content = 'extends Node2D # tampered\n';
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    plan, runtime: false, approval: APPROVAL,
  }, workspace), 'APPROVAL_BINDING_MISMATCH', 409);
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-platformer')), /ENOENT/);
}));

test('Maker replay with same plan id but different content cannot reuse approvals', () => temporaryWorkspace(async workspace => {
  const first = await dispatchMakerTool('motion_maker_run', {
    brief: valid2dBrief(), runtime: false, approval: APPROVAL,
  }, workspace) as any;
  const firstJob = await pollJob(workspace, first.runId);
  assert.equal(firstJob.job.status, 'succeeded');

  // Same brief id/project/task structure, different scene content: the
  // create_plan replay must conflict instead of executing new content
  // under the first run's approvals.
  const swapped = valid2dBrief();
  swapped.scenes![0].nodes!.push({ name: 'Enemy', type: 'Area2D' });
  const second = await dispatchMakerTool('motion_maker_run', {
    brief: swapped, runtime: false, approval: APPROVAL,
  }, workspace) as any;
  const secondJob = await pollJob(workspace, second.runId);
  assert.equal(secondJob.job.status, 'failed');
  assert.equal(secondJob.job.error.error, 'REQUEST_ID_CONFLICT');
}));

test('Maker run against a plan approved for different content fails binding', () => temporaryWorkspace(async workspace => {
  const planned = planMakerBrief(valid2dBrief(), { godotRuntimeAvailable: false });
  assert.equal(planned.success, true);
  const plan = (planned as { plan: MakerExecutionPlan }).plan;
  // Create + approve through phase1/call WITH the content hash, as the
  // planner steps prescribe.
  const createStep = plan.steps.find(step => step.action === 'create_plan')!;
  const created = await dispatchExecutionTool('motion_execution_plan', {
    ...createStep.args, requestId: 'maker-adapter-hash-plan',
  }, workspace) as any;
  assert.equal(created.contentHash, plan.contentHash);
  for (const task of plan.tasks) {
    await dispatchExecutionTool('motion_execution_plan', {
      action: 'approve_task', engine: 'godot', planId: created.id, taskId: task.id,
      planRevision: created.revision, projectId: plan.projectId,
      approvedBy: 'oasis-user', contentHash: plan.contentHash,
      requestId: `maker-adapter-hash-approve-${task.id}`,
    }, workspace);
  }
  // Same project and task set, different executed file content (with its
  // own internally consistent hash): verification must refuse.
  const swappedBrief = valid2dBrief();
  swappedBrief.files![0].content = 'extends CharacterBody2D # swapped\n';
  const swapped = planMakerBrief(swappedBrief, { godotRuntimeAvailable: false });
  assert.equal(swapped.success, true);
  const swappedPlan = (swapped as { plan: MakerExecutionPlan }).plan;
  assert.notEqual(swappedPlan.contentHash, plan.contentHash);
  const started = await dispatchMakerTool('motion_maker_run', {
    plan: { ...swappedPlan, openGamePlanId: created.id }, runtime: false,
  }, workspace) as any;
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.error, 'APPROVAL_BINDING_MISMATCH');
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-platformer')), /ENOENT/);
}));

test('Maker idempotencyKey returns the original run and conflicts on different content', () => temporaryWorkspace(async workspace => {
  const input = {
    brief: valid2dBrief(), runtime: false, approval: APPROVAL,
    idempotencyKey: 'oasis-job-123',
  };
  const first = await dispatchMakerTool('motion_maker_run', input, workspace) as any;
  // Retry while queued/running: same run, no second execution queued.
  const retry = await dispatchMakerTool('motion_maker_run', input, workspace) as any;
  assert.equal(retry.runId, first.runId);
  const { job } = await pollJob(workspace, first.runId);
  assert.equal(job.status, 'succeeded');
  // Retry after completion still returns the original terminal job.
  const afterDone = await dispatchMakerTool('motion_maker_run', input, workspace) as any;
  assert.equal(afterDone.runId, first.runId);
  assert.equal(afterDone.job.status, 'succeeded');
  assert.equal(afterDone.job.result.archiveId, job.result.archiveId);
  // Same key, different content: explicit conflict, nothing new queued.
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    ...input,
    brief: { ...valid2dBrief(), prompt: 'A completely different game' },
  }, workspace), 'REQUEST_ID_CONFLICT', 409);
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    ...input, idempotencyKey: 'bad key!',
  }, workspace), 'INVALID_ARGUMENT', 400);
}));

test('Maker supplied plan limits are pre-checked before queueing', () => temporaryWorkspace(async workspace => {
  const planned = planMakerBrief(valid2dBrief(), { godotRuntimeAvailable: false });
  assert.equal(planned.success, true);
  const base = (planned as { plan: MakerExecutionPlan }).plan;

  // 245 scene nodes in a supplied plan: LIMIT_EXCEEDED, not a late failure.
  const nodePlan = JSON.parse(JSON.stringify(base));
  nodePlan.steps.find((step: any) => step.tool === 'motion_godot_build_scene').args.nodes =
    Array.from({ length: 245 }, (_, i) => ({ name: `N${i}`, type: 'Sprite2D' }));
  delete nodePlan.contentHash;
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    plan: nodePlan, runtime: false, approval: APPROVAL,
  }, workspace), 'LIMIT_EXCEEDED', 400);

  // Oversized inline file in a supplied plan.
  const filePlan = JSON.parse(JSON.stringify(base));
  filePlan.steps.find((step: any) => step.tool === 'motion_godot_write_files')
    .args.files = [{ path: 'scripts/big.gd', content: 'x'.repeat(8 * 1024 * 1024 + 1) }];
  delete filePlan.contentHash;
  await assertRejectsMaker(dispatchMakerTool('motion_maker_run', {
    plan: filePlan, runtime: false, approval: APPROVAL,
  }, workspace), 'LIMIT_EXCEEDED', 400);

  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-platformer')), /ENOENT/);
}));

test('Maker prompt-only Godot 3D run exports a non-empty gameplay scaffold', () => temporaryWorkspace(async workspace => {
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: {
      projectId: 'moba-5v5-offline',
      engine: 'godot',
      subtype: '3d',
      title: 'Moba 5v5 Offline',
      prompt: 'Offline 5v5 MOBA with three lanes, turrets, jungle and AI heroes.',
      tasks: [
        { id: 't1', title: 'Build the arena and lanes' },
        { id: 't2', title: 'Hero movement and camera' },
      ],
    },
    runtime: false,
    approval: APPROVAL,
  }, workspace) as any;
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded', JSON.stringify(job.error));
  assert.match(job.result.sha256, /^[a-f0-9]{64}$/);
  const zipBytes = await readFile(path.join(workspace, 'godot-archives', 'files', `${job.result.archiveId}.zip`));
  assert.ok(zipBytes.length > 2000, `archive is not a hollow scaffold (${zipBytes.length} bytes)`);
  const projectDir = path.join(workspace, 'godot-projects', 'moba-5v5-offline');
  const projectGodot = await readFile(path.join(projectDir, 'project.godot'), 'utf8');
  assert.match(projectGodot, /run\/main_scene="res:\/\/main\.tscn"/);
  const scene = await readFile(path.join(projectDir, 'main.tscn'), 'utf8');
  assert.match(scene, /type="Node3D"/);
  for (const expected of ['Ground', 'MidLane', 'AllyTurretMid', 'EnemyBase', 'Hero', 'Camera', 'Sun']) {
    assert.match(scene, new RegExp(`name="${expected}"`), `main scene contains ${expected}`);
  }
  const hero = await readFile(path.join(projectDir, 'scripts', 'hero.gd'), 'utf8');
  assert.match(hero, /move_and_slide/);
  const cameraRig = await readFile(path.join(projectDir, 'scripts', 'camera_rig.gd'), 'utf8');
  assert.match(cameraRig, /target_path/);
  // Gameplay systems are written as real scripts, not only scene meshes.
  for (const script of ['main.gd', 'bot.gd', 'minion.gd', 'turret.gd', 'base.gd']) {
    const content = await readFile(path.join(projectDir, 'scripts', script), 'utf8');
    assert.ok(content.length > 500, `scripts/${script} is a real gameplay script (${content.length} bytes)`);
  }
  const main = await readFile(path.join(projectDir, 'scripts', 'main.gd'), 'utf8');
  assert.match(main, /ENABLE_MINION_WAVES := true/);
  assert.match(scene, /name="HealthBar"/);
  assert.match(scene, /scripts\/turret\.gd/);
}));

test('Maker prompt-only Godot 2D run succeeds and exports a playable core', () => temporaryWorkspace(async workspace => {
  // Regression OG-P1-003: the 2D scaffold emitted a point-less Polygon2D
  // and an unsupported Label, so every prompt-only 2D run failed at
  // build_scene after approval.
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: {
      projectId: 'prompt-2d-game',
      engine: 'godot',
      subtype: '2d',
      prompt: 'Game 2D: kumpulkan koin, musuh patroli, capai bendera untuk menang.',
      tasks: [{ id: 't1', title: 'Koin dan musuh patroli' }],
    },
    runtime: false,
    approval: APPROVAL,
  }, workspace) as any;
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded', JSON.stringify(job.error));
  const projectDir = path.join(workspace, 'godot-projects', 'prompt-2d-game');
  const scene = await readFile(path.join(projectDir, 'main.tscn'), 'utf8');
  for (const expected of ['Player', 'Coin1', 'Enemy1', 'Goal']) {
    assert.match(scene, new RegExp(`name="${expected}"`), `main scene contains ${expected}`);
  }
  const enemy = await readFile(path.join(projectDir, 'scripts', 'enemy.gd'), 'utf8');
  assert.match(enemy, /chase_speed/);
}));

/** Self-contained glTF 2.0 triangle GLB (embedded buffer, one mesh/scene). */
function minimalGlb(): Buffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const binary = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer)]);
  const binaryChunk = Buffer.alloc(Math.ceil(binary.length / 4) * 4);
  binary.copy(binaryChunk);
  const gltf = {
    asset: { version: '2.0', generator: 'OpenGame test fixture' },
    scene: 0,
    scenes: [{ name: 'Scene', nodes: [0] }],
    nodes: [{ name: 'Triangle', mesh: 0 }],
    meshes: [{ name: 'TriangleMesh', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 72, byteLength: 6, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
  };
  const json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonChunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(jsonChunk);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binaryChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.write('JSON', 4, 'ascii');
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(binaryChunk.length, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binaryHeader, binaryChunk]);
}

test('Maker GLB brief without scenes imports, instances, and archives the model', () => temporaryWorkspace(async workspace => {
  const glb = minimalGlb();
  const sourcePath = path.join(workspace, 'triangle.glb');
  await writeFile(sourcePath, glb);
  const started = await dispatchMakerTool('motion_maker_run', {
    brief: {
      projectId: 'glb-arena',
      engine: 'godot',
      subtype: '3d',
      title: 'GLB Arena',
      prompt: 'A 3D arena showing my imported triangle model',
      assets: [{
        sourcePath,
        targetPath: 'models/triangle.glb',
        sizeBytes: glb.length,
        selfContained: true,
        sha256: createHash('sha256').update(glb).digest('hex'),
      }],
    },
    runtime: false,
    approval: APPROVAL,
  }, workspace) as any;
  const { job } = await pollJob(workspace, started.runId);
  assert.equal(job.status, 'succeeded', JSON.stringify(job.error));

  // The exported ZIP lists the imported model under models/.
  const zipBytes = await readFile(path.join(workspace, 'godot-archives', 'files', `${job.result.archiveId}.zip`));
  assert.equal(createHash('sha256').update(zipBytes).digest('hex'), job.result.sha256);
  assert.ok(
    zipBytes.toString('latin1').includes('models/triangle.glb'),
    'archive contains a models/triangle.glb entry',
  );

  // The project copy is byte-identical and the scaffold scene instances
  // it as an ImportedModel3D PackedScene ExtResource, not an orphan file.
  const projectDir = path.join(workspace, 'godot-projects', 'glb-arena');
  const copied = await readFile(path.join(projectDir, 'models', 'triangle.glb'));
  assert.deepEqual(copied, glb);
  const scene = await readFile(path.join(projectDir, 'main.tscn'), 'utf8');
  assert.match(scene, /\[ext_resource type="PackedScene" path="res:\/\/models\/triangle\.glb" id="[^"]+"\]/);
  assert.match(scene, /\[node name="triangle" parent="\." instance=ExtResource\("[^"]+"\)\]/);
}));

test('Maker re-run with the same projectId allocates a fresh id instead of failing or overwriting', () => temporaryWorkspace(async workspace => {
  const brief = valid2dBrief('mk_4180f2b2742e');
  const first = await dispatchMakerTool('motion_maker_run', { brief, runtime: false, approval: { ...APPROVAL, contentHash: makerBriefContentHash(brief) } }, workspace) as any;
  const firstJob = (await pollJob(workspace, first.runId)).job;
  assert.equal(firstJob.status, 'succeeded', JSON.stringify(firstJob.error));
  assert.equal(firstJob.result.projectId, 'mk_4180f2b2742e');
  const marker = path.join(workspace, 'godot-projects', 'mk_4180f2b2742e', 'scripts', 'player.gd');
  const before = await readFile(marker, 'utf8');

  const second = await dispatchMakerTool('motion_maker_run', { brief, runtime: false, approval: { ...APPROVAL, contentHash: makerBriefContentHash(brief) } }, workspace) as any;
  const secondJob = (await pollJob(workspace, second.runId)).job;
  assert.equal(secondJob.status, 'succeeded', JSON.stringify(secondJob.error));
  assert.notEqual(secondJob.result.projectId, 'mk_4180f2b2742e');
  assert.match(secondJob.result.projectId, /^mk_4180f2b2742e-/);
  assert.equal(await readFile(marker, 'utf8'), before);
}));

test('mapMakerError keeps the real detail for an existing Godot project', () => {
  const mapped = mapMakerError(new Error('GODOT_PROJECT_EXISTS: mk_4180f2b2742e'));
  assert.equal(mapped.error, 'PROJECT_EXISTS');
  assert.match(mapped.plainMessage, /already exists/);
  assert.match(mapped.plainMessage, /mk_4180f2b2742e/);
});
