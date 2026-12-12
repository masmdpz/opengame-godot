import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GameExecutionStore } from '../gateway/game-execution.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-execution-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

const revision = 'a'.repeat(64);

async function approvedPlan(store: GameExecutionStore) {
  const plan = await store.createPlan({
    engine: 'web',
    projectId: 'game-1',
    title: 'Build game',
    requestId: 'plan-1',
    tasks: [
      { id: 'build', title: 'Build', dependsOn: [] },
      { id: 'verify', title: 'Verify', dependsOn: ['build'] },
    ],
  });
  await store.approveTask({
    planId: plan.id, taskId: 'build', planRevision: plan.revision,
    projectId: plan.projectId, engine: 'web', requestId: 'approve-build',
  });
  await store.approveTask({
    planId: plan.id, taskId: 'verify', planRevision: plan.revision,
    projectId: plan.projectId, engine: 'web', requestId: 'approve-verify',
  });
  return plan;
}

test('execution gate binds approval to project, plan revision, engine, and task', () => temporaryWorkspace(async workspace => {
  const store = new GameExecutionStore(workspace);
  const plan = await approvedPlan(store);
  const gate = {
    planId: plan.id, taskId: 'build', planRevision: plan.revision,
    expectedRevision: revision, requestId: 'write-1', projectId: 'game-1', engine: 'web' as const,
  };
  await store.authorize(gate, revision);
  await assert.rejects(store.authorize({ ...gate, projectId: 'other-game' }, revision), /APPROVAL_BINDING_MISMATCH/);
  await assert.rejects(store.authorize({ ...gate, engine: 'godot' }, revision), /APPROVAL_BINDING_MISMATCH/);
  await assert.rejects(store.authorize({ ...gate, planRevision: 2 }, revision), /PLAN_REVISION_CONFLICT/);
  await assert.rejects(store.authorize({ ...gate, taskId: 'verify' }, revision), /DEPENDENCY_INCOMPLETE/);
  await assert.rejects(store.authorize(gate, 'b'.repeat(64)), /PROJECT_REVISION_CONFLICT/);
}));

test('execution mutation receipts replay identical input and reject request id reuse with different input', () => temporaryWorkspace(async workspace => {
  const store = new GameExecutionStore(workspace);
  const plan = await approvedPlan(store);
  const gate = {
    planId: plan.id, taskId: 'build', planRevision: plan.revision,
    expectedRevision: revision, requestId: 'write-1', projectId: 'game-1', engine: 'web' as const,
  };
  let calls = 0;
  const run = (content: string) => store.runMutation({
    scope: 'web:game-1:write',
    gate,
    input: { content },
    currentRevision: async () => revision,
    operation: async () => ({ calls: ++calls, content }),
  });
  assert.deepEqual((await run('first')).result, { calls: 1, content: 'first' });
  const replay = await run('first');
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.result, { calls: 1, content: 'first' });
  await assert.rejects(run('changed'), /REQUEST_ID_CONFLICT/);
  assert.equal(calls, 1);
  // Reusing the requestId with identical input but a new expectedRevision
  // (the project changed since the original run) must conflict explicitly
  // instead of silently replaying the stale receipt.
  await assert.rejects(store.runMutation({
    scope: 'web:game-1:write',
    gate: { ...gate, expectedRevision: 'b'.repeat(64) },
    input: { content: 'first' },
    currentRevision: async () => 'b'.repeat(64),
    operation: async () => ({ calls: ++calls, content: 'first' }),
  }), /REQUEST_ID_CONFLICT/);
  assert.equal(calls, 1);
}));

test('completion evidence is persistent and bound to the exact project revision', () => temporaryWorkspace(async workspace => {
  const store = new GameExecutionStore(workspace);
  const plan = await approvedPlan(store);
  await store.completeTask({
    planId: plan.id, taskId: 'build', planRevision: plan.revision,
    projectId: 'game-1', engine: 'web', requestId: 'complete-build',
  });
  const gate = {
    planId: plan.id, taskId: 'verify', planRevision: plan.revision,
    expectedRevision: revision, requestId: 'validate-1', projectId: 'game-1', engine: 'web' as const,
  };
  const evidence = await store.recordEvidence({
    gate, projectRevision: revision, kind: 'validation', passed: true,
    diagnostics: [], warnings: [], details: { checks: 3 },
  });
  assert.equal(evidence.projectRevision, revision);
  assert.equal((await store.getPlan(plan.id)).evidence.length, 1);
  await store.requireEvidence({ gate, projectRevision: revision, kinds: ['validation'] });
  await assert.rejects(
    store.requireEvidence({ gate, projectRevision: 'b'.repeat(64), kinds: ['validation'] }),
    /EVIDENCE_REQUIRED/,
  );
}));

test('execution gate binds plan and approval to the supplied content hash', () => temporaryWorkspace(async workspace => {
  const store = new GameExecutionStore(workspace);
  const contentHash = 'c'.repeat(64);
  const otherHash = 'd'.repeat(64);
  const input = {
    engine: 'godot' as const,
    projectId: 'maker-game',
    title: 'Maker game',
    requestId: 'plan-hash-1',
    contentHash,
    tasks: [{ id: 'build', title: 'Build', dependsOn: [] }],
  };
  const plan = await store.createPlan(input);
  assert.equal(plan.contentHash, contentHash);
  assert.equal((await store.getPlan(plan.id)).contentHash, contentHash);

  // Replaying the create requestId with different content is a conflict,
  // not a silent replay of the earlier plan under its approvals.
  await assert.rejects(store.createPlan({ ...input, contentHash: otherHash }), /REQUEST_ID_CONFLICT/);
  assert.equal((await store.createPlan(input)).id, plan.id, 'identical replay still replays');

  // Approving a hashed plan requires repeating the exact hash.
  const approve = {
    planId: plan.id, taskId: 'build', planRevision: plan.revision,
    projectId: plan.projectId, engine: 'godot' as const,
  };
  await assert.rejects(
    store.approveTask({ ...approve, requestId: 'approve-no-hash' }),
    /APPROVAL_BINDING_MISMATCH/,
  );
  await assert.rejects(
    store.approveTask({ ...approve, requestId: 'approve-wrong-hash', contentHash: otherHash }),
    /APPROVAL_BINDING_MISMATCH/,
  );
  const approved = await store.approveTask({
    ...approve, requestId: 'approve-hash', approvedBy: 'oasis-user', contentHash,
  });
  assert.equal(approved.tasks[0].approval?.contentHash, contentHash);

  // Malformed hashes are rejected, and hash-less plans keep old behavior.
  await assert.rejects(
    store.createPlan({ ...input, requestId: 'plan-bad-hash', contentHash: 'not-a-hash' }),
    /INVALID_ARGUMENT/,
  );
  const legacy = await store.createPlan({
    engine: 'web', projectId: 'legacy-game', title: 'Legacy', requestId: 'plan-legacy',
    tasks: [{ id: 'build', title: 'Build', dependsOn: [] }],
  });
  assert.equal(legacy.contentHash, undefined);
  const legacyApproved = await store.approveTask({
    planId: legacy.id, taskId: 'build', planRevision: legacy.revision,
    projectId: legacy.projectId, engine: 'web', requestId: 'approve-legacy',
  });
  assert.equal(legacyApproved.tasks[0].status, 'approved');
}));
