// Batch 11 (OASIS Maker) execution-gate regression tests.
//
// These tests pin the Maker seam defined by the Gemini integration contract
// (Oasis_Maker_Integration_Decisions_0_xltk.md, section 5.2 and 8):
// every Maker run goes through POST /api/phase1/call as
//   motion_execution_plan create_plan
//   -> motion_execution_plan approve_task (approvedBy "oasis-user")
//   -> motion_godot_* / motion_game_* mutations carrying
//      planId/taskId/planRevision/expectedRevision/requestId.
//
// The gate rules under test:
//   1. create_plan validates the plan structure up front, and get_plan lets
//      OASIS read the plan summary as a preview without executing anything.
//   2. There is NO auto-approve path on the phase1/call seam: a mutation
//      without a plan, or with a plan whose task was never approved, is
//      rejected. (The Studio HTTP auto-approve in game-projects.ts
//      autoWebGate/httpWebGate applies only to the /api/games REST routes,
//      never to phase1/call; the Maker adapter must not use those routes.)
//   3. approve_task records approvedBy as an attestation bound to the exact
//      project, plan revision, engine, and task. OpenGame cannot
//      independently verify the OASIS UI tap from this seam: the tap is
//      attested by the OASIS backend, which reaches phase1/call only as a
//      loopback caller or with the shared Maker Bearer token
//      (shared/maker-auth.ts). A free-form approvedBy value is therefore
//      recorded verbatim, never treated as a credential.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchExecutionTool, GameExecutionStore } from '../gateway/game-execution.ts';
import { dispatchGodotTool } from '../godot-projects.ts';
import { dispatchGameTool } from '../game-projects.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-maker-gate-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

let requestCounter = 0;
function requestId(prefix: string) {
  return `${prefix}-${++requestCounter}`;
}

async function makerGodotPlan(workspace: string) {
  return dispatchExecutionTool('motion_execution_plan', {
    action: 'create_plan',
    engine: 'godot',
    projectId: 'maker-game',
    title: 'Maker platformer',
    tasks: [
      { id: 'create', title: 'Create Godot project', dependsOn: [] },
      { id: 'write', title: 'Write scripts', dependsOn: ['create'] },
    ],
    requestId: requestId('maker-plan'),
  }, workspace) as any;
}

async function approveMakerTask(workspace: string, plan: any, taskId: string, approvedBy?: string) {
  return dispatchExecutionTool('motion_execution_plan', {
    action: 'approve_task',
    engine: plan.engine,
    planId: plan.id,
    taskId,
    planRevision: plan.revision,
    projectId: plan.projectId,
    requestId: requestId(`maker-approve-${taskId}`),
    ...(approvedBy ? { approvedBy } : {}),
  }, workspace) as any;
}

function gateFor(plan: any, taskId: string, extra: Record<string, unknown> = {}) {
  return {
    planId: plan.id,
    taskId,
    planRevision: plan.revision,
    requestId: requestId(`maker-gate-${taskId}`),
    ...extra,
  };
}

async function assertRejectsWith(promise: Promise<unknown>, pattern: RegExp, status?: number) {
  await assert.rejects(promise, (error: unknown) => {
    assert.match((error as Error).message, pattern);
    if (status !== undefined) assert.equal((error as { status?: unknown }).status, status);
    return true;
  });
}

test('Maker preview: create_plan validates the plan and get_plan reads it without executing', () => temporaryWorkspace(async workspace => {
  const invalidPlans: Array<Record<string, unknown>> = [
    { tasks: [] },
    { tasks: [{ id: 'a', title: 'A', dependsOn: [] }, { id: 'a', title: 'Again', dependsOn: [] }] },
    { tasks: [{ id: 'a', title: 'A', dependsOn: ['missing'] }] },
    { tasks: [{ id: 'a', title: 'A', dependsOn: ['b'] }, { id: 'b', title: 'B', dependsOn: ['a'] }] },
    { tasks: [{ id: 'a', title: ' ', dependsOn: [] }] },
  ];
  for (const invalid of invalidPlans) {
    await assertRejectsWith(
      dispatchExecutionTool('motion_execution_plan', {
        action: 'create_plan', engine: 'godot', projectId: 'maker-game',
        tasks: invalid.tasks, requestId: requestId('maker-plan-invalid'),
      }, workspace),
      /INVALID_ARGUMENT/,
    );
  }
  await assertRejectsWith(
    dispatchExecutionTool('motion_execution_plan', {
      action: 'create_plan', engine: 'unity', projectId: 'maker-game',
      tasks: [{ id: 'a', title: 'A', dependsOn: [] }], requestId: requestId('maker-plan-invalid'),
    }, workspace),
    /INVALID_ARGUMENT/,
  );
  await assertRejectsWith(
    dispatchExecutionTool('motion_execution_plan', {
      action: 'create_plan', engine: 'godot', projectId: 'Maker Game',
      tasks: [{ id: 'a', title: 'A', dependsOn: [] }], requestId: requestId('maker-plan-invalid'),
    }, workspace),
    /INVALID_ARGUMENT/,
  );

  const plan = await makerGodotPlan(workspace);
  assert.equal(plan.revision, 1);
  assert.deepEqual(plan.evidence, []);
  assert.ok(plan.tasks.every((task: any) => task.status === 'pending'));

  // The preview OASIS shows is this read-only plan summary: tasks, titles,
  // and revision, with nothing executed and no project created yet.
  const preview = await dispatchExecutionTool('motion_execution_plan', {
    action: 'get_plan', planId: plan.id, requestId: requestId('maker-preview'),
  }, workspace) as any;
  assert.equal(preview.id, plan.id);
  assert.equal(preview.projectId, 'maker-game');
  assert.deepEqual(preview.tasks.map((task: any) => task.id), ['create', 'write']);
  await assertRejectsWith(
    dispatchGodotTool('motion_godot_get_project', { id: 'maker-game' }, workspace),
    /GODOT_PROJECT_NOT_FOUND/,
  );
}));

test('Maker Godot mutation without any plan is rejected, never auto-approved', () => temporaryWorkspace(async workspace => {
  await assertRejectsWith(
    dispatchGodotTool('motion_godot_create_project', { name: 'maker-game' }, workspace),
    /EXECUTION_GATE_REQUIRED/,
  );
  await assertRejectsWith(
    dispatchGodotTool('motion_godot_create_project', {
      name: 'maker-game', planId: 'mk_plan_9f8e7d', taskId: 'create',
      planRevision: 1, requestId: requestId('maker-gate'),
    }, workspace),
    /PLAN_NOT_FOUND/,
  );
}));

test('Maker Godot mutation with a created but unapproved plan is rejected', () => temporaryWorkspace(async workspace => {
  const plan = await makerGodotPlan(workspace);
  await assertRejectsWith(
    dispatchGodotTool('motion_godot_create_project', {
      name: 'maker-game', ...gateFor(plan, 'create'),
    }, workspace),
    /TASK_NOT_APPROVED/,
  );
  // Nothing was created by the rejected mutation.
  await assert.rejects(lstat(path.join(workspace, 'godot-projects', 'maker-game')), /ENOENT/);
  // Approval is bound to the exact plan revision.
  await assertRejectsWith(
    dispatchExecutionTool('motion_execution_plan', {
      action: 'approve_task', engine: 'godot', planId: plan.id, taskId: 'create',
      planRevision: plan.revision + 1, projectId: plan.projectId,
      requestId: requestId('maker-approve'), approvedBy: 'oasis-user',
    }, workspace),
    /PLAN_REVISION_CONFLICT/,
  );
}));

test('Maker Godot mutation succeeds only after explicit oasis-user approval', () => temporaryWorkspace(async workspace => {
  const plan = await makerGodotPlan(workspace);
  // Approving the dependent task early does not unlock it: the dependency
  // must complete first, so authorization still rejects the task.
  await approveMakerTask(workspace, plan, 'write', 'oasis-user');
  const store = new GameExecutionStore(workspace);
  const revision = 'a'.repeat(64);
  await assertRejectsWith(
    store.authorize({ ...gateFor(plan, 'write'), projectId: plan.projectId, engine: 'godot' as const }, revision),
    /DEPENDENCY_INCOMPLETE/,
  );

  await approveMakerTask(workspace, plan, 'create', 'oasis-user');
  const created = await dispatchGodotTool('motion_godot_create_project', {
    name: 'maker-game', displayName: 'Maker Game', ...gateFor(plan, 'create'),
  }, workspace) as any;
  assert.equal(created.id, 'maker-game');
  assert.equal(created.execution.planId, plan.id);
  assert.equal(created.execution.taskId, 'create');

  // Even with an approved plan in place, a mutation that omits the gate
  // fields is rejected instead of being silently auto-approved.
  const project = await dispatchGodotTool('motion_godot_get_project', { id: 'maker-game' }, workspace) as any;
  await assertRejectsWith(
    dispatchGodotTool('motion_godot_write_files', {
      id: 'maker-game',
      files: [{ path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' }],
    }, workspace),
    /EXECUTION_GATE_REQUIRED/,
  );
  const written = await dispatchGodotTool('motion_godot_write_files', {
    id: 'maker-game', ...gateFor(plan, 'write', { expectedRevision: project.revision }),
    files: [{ path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' }],
  }, workspace) as any;
  assert.deepEqual(written.written, [{ path: 'scripts/player.gd', bytes: 24 }]);

  const stored = await dispatchExecutionTool('motion_execution_plan', {
    action: 'get_plan', planId: plan.id, requestId: requestId('maker-preview'),
  }, workspace) as any;
  // create_project completes its task; write_files leaves its task
  // approved (completion is recorded separately via complete_task).
  assert.deepEqual(
    stored.tasks.map((task: any) => [task.id, task.status]),
    [['create', 'completed'], ['write', 'approved']],
  );
  assert.equal(stored.tasks[0].approval.approvedBy, 'oasis-user');
  assert.equal(stored.tasks[0].approval.projectId, 'maker-game');
  assert.equal(stored.tasks[0].approval.planRevision, 1);
  assert.equal(stored.tasks[0].approval.engine, 'godot');
}));

test('Maker web mutation on the phase1/call seam also requires an approved plan', () => temporaryWorkspace(async workspace => {
  const brief = { prompt: 'A small space racer', genre: 'racing', style: 'pixel', setting: 'space', multiplayer: false };
  await assertRejectsWith(
    dispatchGameTool('motion_game_create', { ...brief }, workspace),
    /EXECUTION_GATE_REQUIRED/,
    409,
  );
  const plan = await dispatchExecutionTool('motion_execution_plan', {
    action: 'create_plan',
    engine: 'web',
    title: 'Maker web game',
    tasks: [
      { id: 'create', title: 'Create web game', dependsOn: [] },
      { id: 'build', title: 'Build', dependsOn: ['create'] },
    ],
    requestId: requestId('maker-web-plan'),
  }, workspace) as any;
  await assertRejectsWith(
    dispatchGameTool('motion_game_create', { ...brief, ...gateFor(plan, 'create') }, workspace),
    /TASK_NOT_APPROVED/,
  );
  await approveMakerTask(workspace, plan, 'create', 'oasis-user');
  const created = await dispatchGameTool('motion_game_create', { ...brief, ...gateFor(plan, 'create') }, workspace) as any;
  assert.equal(created.game.id, plan.projectId);
  assert.equal(created.game.multiplayer, false);
  assert.equal(created.execution.planId, plan.id);
}));

test('Maker approval records approvedBy as an attestation bound to the task', () => temporaryWorkspace(async workspace => {
  const plan = await makerGodotPlan(workspace);
  const store = new GameExecutionStore(workspace);
  // A free-form approvedBy value is recorded verbatim: the value is an
  // attestation by the authenticated Maker caller, not a credential the
  // gate can verify. The binding the gate does enforce is project,
  // plan revision, engine, and task.
  await approveMakerTask(workspace, plan, 'create', 'another-approver');
  const stored = await store.getPlan(plan.id);
  assert.equal(stored.tasks[0].approval?.approvedBy, 'another-approver');
  assert.equal(stored.tasks[0].approval?.projectId, 'maker-game');
  assert.equal(stored.tasks[0].approval?.planRevision, plan.revision);
  assert.equal(stored.tasks[0].approval?.engine, 'godot');
  assert.equal(stored.tasks[0].approval?.taskId, 'create');
  const created = await dispatchGodotTool('motion_godot_create_project', {
    name: 'maker-game', ...gateFor(plan, 'create'),
  }, workspace) as any;
  assert.equal(created.id, 'maker-game');

  // Approving without an approvedBy at all keeps the existing Studio
  // behaviour: the approval is recorded with no approver label.
  const secondPlan = await dispatchExecutionTool('motion_execution_plan', {
    action: 'create_plan',
    engine: 'godot',
    projectId: 'maker-game-two',
    title: 'Maker second game',
    tasks: [{ id: 'create', title: 'Create Godot project', dependsOn: [] }],
    requestId: requestId('maker-plan'),
  }, workspace) as any;
  await approveMakerTask(workspace, secondPlan, 'create');
  const storedSecond = await store.getPlan(secondPlan.id);
  assert.equal(storedSecond.tasks[0].approval?.approvedBy, undefined);
}));
