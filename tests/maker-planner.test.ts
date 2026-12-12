// Batch 11 (OASIS Maker) brief -> scene planner tests (OG-3).
//
// The planner is a pure function: it turns a structured MakerPlanDraft /
// GameBrief into a deterministic execution plan for POST /api/phase1/call
// and rejects briefs that violate the Gemini contract limits BEFORE any
// file is written. It never touches the filesystem, so a rejected brief
// cannot leave a partial project behind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  OPEN_GAME_PLAN_ID_PLACEHOLDER,
  PROJECT_REVISION_PLACEHOLDER,
  makerBriefContentHash,
  makerPlanContentHash,
  planMakerBrief,
  resolveMakerPlanGate,
  type MakerBriefInput,
} from '../shared/maker-planner.ts';

function valid2dBrief(): MakerBriefInput {
  return {
    id: 'mk_plan_9f8e7d',
    projectId: 'maker-platformer',
    engine: 'godot',
    subtype: '2d',
    prompt: 'Buat game platformer 2D sederhana dengan koin dan musuh patroli',
    referenceImage: null,
    summary: 'Platformer 2D: player, coins, patrolling enemy.',
    templateId: 'platformer-2d',
    scenes: [
      {
        name: 'Main',
        rootType: 'Node2D',
        nodes: [
          { name: 'Player', type: 'CharacterBody2D' },
          { name: 'Sprite', type: 'Sprite2D', parent: 'Player' },
          { name: 'Coin', type: 'Area2D' },
        ],
      },
    ],
    assets: [
      { sourcePath: '/tmp/coin.png', targetPath: 'assets/coin.png', sizeBytes: 1024 },
    ],
    files: [
      { path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' },
    ],
  };
}

function valid3dBrief(): MakerBriefInput {
  return {
    projectId: 'maker-arena-3d',
    engine: 'godot',
    subtype: '3d',
    prompt: 'A small 3D arena with a player capsule and a floor',
    scenes: [
      {
        name: 'Arena',
        rootType: 'Node3D',
        nodes: [
          { name: 'Floor', type: 'MeshInstance3D' },
          { name: 'Player', type: 'CharacterBody3D' },
        ],
      },
    ],
  };
}

function toolSequence(plan: { steps: Array<{ tool: string; action?: string }> }): string[] {
  return plan.steps.map((step) => (step.action ? `${step.tool}:${step.action}` : step.tool));
}

test('valid 2D brief produces a deterministic plan with the contract tool order', () => {
  const first = planMakerBrief(valid2dBrief());
  assert.equal(first.success, true);
  if (!first.success) return;
  const second = planMakerBrief(valid2dBrief());
  assert.deepEqual(second, first, 'same brief must produce the same plan');

  const plan = first.plan;
  assert.equal(plan.engine, 'godot');
  assert.equal(plan.subtype, '2d');
  assert.equal(plan.planRevision, 1);
  assert.equal(plan.id, 'mk_plan_9f8e7d');
  assert.deepEqual(
    plan.tasks.map((task) => task.id),
    ['create_project', 'import_asset_1', 'apply_template', 'build_scene', 'write_files', 'validate_project', 'export_archive'],
  );
  // Each task depends on the previous one: the run is a deterministic chain.
  assert.deepEqual(plan.tasks.map((task) => task.dependsOn), [[], ['create_project'], ['import_asset_1'], ['apply_template'], ['build_scene'], ['write_files'], ['validate_project']]);
  assert.deepEqual(toolSequence(plan), [
    'motion_execution_plan:create_plan',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_execution_plan:approve_task',
    'motion_godot_create_project',
    'motion_godot_import_asset',
    'motion_godot_apply_template',
    'motion_godot_build_scene',
    'motion_godot_write_files',
    'motion_godot_validate_project',
    'motion_godot_export_archive',
  ]);

  // Gate fields are consistent across every step: same plan id and
  // revision, a stable requestId per step, and the approval attestation.
  const approveSteps = plan.steps.filter((step) => step.action === 'approve_task');
  assert.equal(approveSteps.length, plan.tasks.length);
  for (const step of approveSteps) {
    assert.equal((step.args as any).approvedBy, 'oasis-user');
    assert.equal((step.args as any).planId, OPEN_GAME_PLAN_ID_PLACEHOLDER);
    assert.equal((step.args as any).planRevision, 1);
  }
  const mutationSteps = plan.steps.filter((step) => step.tool.startsWith('motion_godot_'));
  assert.ok(mutationSteps.length > 0);
  const requestIds = new Set<string>();
  for (const step of mutationSteps) {
    const gate = (step.args as any);
    assert.equal(gate.planId, OPEN_GAME_PLAN_ID_PLACEHOLDER);
    assert.equal(gate.planRevision, 1);
    assert.match(gate.requestId, /^[\w-]{1,100}$/);
    assert.ok(!requestIds.has(gate.requestId), `duplicate requestId ${gate.requestId}`);
    requestIds.add(gate.requestId);
  }
  // create_project uses the create gate (no expectedRevision yet); later
  // mutations carry the project-revision placeholder for OG-2 to resolve.
  assert.equal((mutationSteps[0].args as any).expectedRevision, undefined);
  for (const step of mutationSteps.slice(1)) {
    assert.equal((step.args as any).expectedRevision, PROJECT_REVISION_PLACEHOLDER);
  }
  // The build step carries the brief scene, flattened with parent paths.
  const buildStep = plan.steps.find((step) => step.tool === 'motion_godot_build_scene');
  assert.deepEqual((buildStep?.args as any).nodes, [
    { name: 'Player', type: 'CharacterBody2D', parent: '.' },
    { name: 'Sprite', type: 'Sprite2D', parent: 'Player' },
    { name: 'Coin', type: 'Area2D', parent: '.' },
  ]);
  assert.equal((buildStep?.args as any).scenePath, 'scenes/main.tscn');
});

test('valid 3D brief uses motion_godot_build_scene_3d', () => {
  const result = planMakerBrief(valid3dBrief());
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.plan.engine, 'godot');
  assert.equal(result.plan.subtype, '3d');
  assert.ok(result.plan.steps.some((step) => step.tool === 'motion_godot_build_scene_3d'));
  assert.ok(!result.plan.steps.some((step) => step.tool === 'motion_godot_build_scene'));
  // No assets, template, or script files: the optional steps are omitted.
  assert.ok(!result.plan.steps.some((step) => step.tool === 'motion_godot_import_asset'));
  assert.ok(!result.plan.steps.some((step) => step.tool === 'motion_godot_apply_template'));
  assert.ok(!result.plan.steps.some((step) => step.tool === 'motion_godot_write_files'));
});

test('web brief uses motion_game_create and no Godot tools', () => {
  const result = planMakerBrief({
    projectId: 'maker-racer',
    engine: 'web',
    subtype: 'web',
    prompt: 'A small space racer',
    genre: 'racing',
    style: 'pixel',
    setting: 'space',
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.plan.engine, 'web');
  assert.equal(result.plan.subtype, 'web');
  assert.deepEqual(toolSequence(result.plan), [
    'motion_execution_plan:create_plan',
    'motion_execution_plan:approve_task',
    'motion_game_create',
  ]);
  const createStep = result.plan.steps.find((step) => step.tool === 'motion_game_create');
  assert.equal((createStep?.args as any).prompt, 'A small space racer');
  assert.equal((createStep?.args as any).genre, 'racing');
  assert.equal((createStep?.args as any).multiplayer, false);
  assert.equal((createStep?.args as any).expectedRevision, undefined);
});

test('brief with 245 nodes is rejected with LIMIT_EXCEEDED before any file is written', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-maker-planner-'));
  try {
    const nodes = Array.from({ length: 245 }, (_, index) => ({ name: `Node${index + 1}`, type: 'Node2D' }));
    const result = planMakerBrief({
      projectId: 'maker-too-big',
      engine: 'godot',
      subtype: '2d',
      prompt: 'A scene with far too many nodes',
      scenes: [{ name: 'Main', rootType: 'Node2D', nodes }],
    });
    assert.equal(result.success, false);
    if (result.success) return;
    assert.equal(result.error, 'LIMIT_EXCEEDED');
    assert.equal(result.status, 400);
    assert.equal(result.details.limit, 'max-200-nodes');
    assert.equal(result.details.actual, 245);
    assert.equal(result.details.max, 200);
    // The planner is pure: planning the rejected brief wrote nothing.
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('brief with a reference image is rejected as UNSUPPORTED', () => {
  const result = planMakerBrief({
    ...valid2dBrief(),
    referenceImage: 'data:image/png;base64,iVBORw0KGgo=',
  });
  assert.equal(result.success, false);
  if (result.success) return;
  assert.equal(result.error, 'UNSUPPORTED');
  assert.equal(result.status, 400);
  assert.equal(result.details.feature, 'referenceImage');
  // Non-string reference images (object/number/array) are also rejected,
  // not silently treated as absent.
  for (const referenceImage of [{ url: 'x' }, 123, ['x'], true]) {
    const rejected = planMakerBrief({ ...valid2dBrief(), referenceImage: referenceImage as any });
    assert.equal(rejected.success, false, JSON.stringify(referenceImage));
    if (!rejected.success) {
      assert.equal(rejected.error, 'UNSUPPORTED');
      assert.equal(rejected.details.feature, 'referenceImage');
    }
  }
});

test('skeletal animation, OBJ/FBX models, and Godot multiplayer are UNSUPPORTED', () => {
  const cases: Array<{ label: string; brief: MakerBriefInput }> = [
    {
      label: 'skeletal node',
      brief: {
        projectId: 'maker-skel', engine: 'godot', subtype: '3d', prompt: 'A rigged character',
        scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [{ name: 'Rig', type: 'Skeleton3D' }] }],
      },
    },
    {
      label: 'skeletal feature flag',
      brief: {
        projectId: 'maker-skel', engine: 'godot', subtype: '3d', prompt: 'A rigged character',
        features: ['skeletal-animation'],
      },
    },
    {
      label: 'OBJ asset',
      brief: {
        projectId: 'maker-obj', engine: 'godot', subtype: '3d', prompt: 'A model',
        assets: [{ sourcePath: '/tmp/tree.obj', targetPath: 'assets/tree.obj' }],
      },
    },
    {
      label: 'FBX asset',
      brief: {
        projectId: 'maker-fbx', engine: 'godot', subtype: '3d', prompt: 'A model',
        assets: [{ sourcePath: '/tmp/tree.fbx', targetPath: 'assets/tree.fbx' }],
      },
    },
    {
      label: 'Godot multiplayer',
      brief: {
        projectId: 'maker-mp', engine: 'godot', subtype: '2d', prompt: 'A versus game',
        multiplayer: true,
      },
    },
    {
      label: 'non-self-contained GLB',
      brief: {
        projectId: 'maker-glb', engine: 'godot', subtype: '3d', prompt: 'A model',
        assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'assets/tree.glb', selfContained: false }],
      },
    },
  ];
  for (const { label, brief } of cases) {
    const result = planMakerBrief(brief);
    assert.equal(result.success, false, label);
    if (result.success) continue;
    assert.equal(result.error, 'UNSUPPORTED', label);
    assert.equal(result.status, 400, label);
    assert.ok(typeof result.details.feature === 'string' && result.details.feature.length > 0, label);
  }
});

test('subtype without an engine maps to godot; html5 maps to web', () => {
  const twoD = planMakerBrief({ projectId: 'maker-2d', subtype: '2d', prompt: 'A 2D game' });
  assert.equal(twoD.success, true);
  if (twoD.success) {
    assert.equal(twoD.plan.engine, 'godot');
    assert.ok(twoD.plan.steps.some((step) => step.tool === 'motion_godot_build_scene'));
  }
  const threeD = planMakerBrief({ projectId: 'maker-3d', subtype: '3d', prompt: 'A 3D game' });
  assert.equal(threeD.success, true);
  if (threeD.success) {
    assert.equal(threeD.plan.engine, 'godot');
    assert.ok(threeD.plan.steps.some((step) => step.tool === 'motion_godot_build_scene_3d'));
  }
  const html5 = planMakerBrief({ projectId: 'maker-html5', subtype: 'html5', prompt: 'A web game' });
  assert.equal(html5.success, true);
  if (html5.success) {
    assert.equal(html5.plan.engine, 'web');
    assert.ok(html5.plan.steps.some((step) => step.tool === 'motion_game_create'));
  }
});

test('unknown engine or subtype is UNSUPPORTED; other limits name their limit', () => {
  for (const brief of [
    { projectId: 'maker-x', engine: 'unity', subtype: '3d', prompt: 'A Unity game' },
    { projectId: 'maker-x', engine: 'godot', subtype: '4d', prompt: 'A 4D game' },
  ] as MakerBriefInput[]) {
    const result = planMakerBrief(brief);
    assert.equal(result.success, false);
    if (!result.success) assert.equal(result.error, 'UNSUPPORTED');
  }
  const tooBigFile = planMakerBrief({
    projectId: 'maker-big', engine: 'godot', subtype: '2d', prompt: 'A game',
    files: [{ path: 'scripts/big.gd', sizeBytes: 9 * 1024 * 1024 }],
  });
  assert.equal(tooBigFile.success, false);
  if (!tooBigFile.success) {
    assert.equal(tooBigFile.error, 'LIMIT_EXCEEDED');
    assert.equal(tooBigFile.details.limit, 'max-8mib-file');
  }
  const tooManyFiles = planMakerBrief({
    projectId: 'maker-many', engine: 'godot', subtype: '2d', prompt: 'A game',
    files: Array.from({ length: 501 }, (_, i) => ({ path: `scripts/f${i}.gd`, content: 'pass\n' })),
  });
  assert.equal(tooManyFiles.success, false);
  if (!tooManyFiles.success) {
    assert.equal(tooManyFiles.error, 'LIMIT_EXCEEDED');
    assert.equal(tooManyFiles.details.limit, 'max-500-files');
  }
  const tooBigArchive = planMakerBrief({
    projectId: 'maker-arch', engine: 'godot', subtype: '2d', prompt: 'A game',
    estimatedArchiveBytes: 300 * 1024 * 1024,
  });
  assert.equal(tooBigArchive.success, false);
  if (!tooBigArchive.success) {
    assert.equal(tooBigArchive.error, 'LIMIT_EXCEEDED');
    assert.equal(tooBigArchive.details.limit, 'max-256mib-archive');
  }
});

test('resolveMakerPlanGate substitutes the real plan id and project revision', () => {
  const result = planMakerBrief(valid2dBrief());
  assert.equal(result.success, true);
  if (!result.success) return;
  const revision = 'a'.repeat(64);
  const resolved = resolveMakerPlanGate(result.plan, { openGamePlanId: 'plan-123', projectRevision: revision });
  // The original plan is untouched.
  assert.equal(result.plan.openGamePlanId, OPEN_GAME_PLAN_ID_PLACEHOLDER);
  assert.equal(resolved.openGamePlanId, 'plan-123');
  for (const step of resolved.steps) {
    assert.ok(!JSON.stringify(step.args).includes(OPEN_GAME_PLAN_ID_PLACEHOLDER), step.tool);
    assert.ok(!JSON.stringify(step.args).includes(PROJECT_REVISION_PLACEHOLDER), step.tool);
  }
  const buildStep = resolved.steps.find((step) => step.tool === 'motion_godot_build_scene');
  assert.equal((buildStep?.args as any).planId, 'plan-123');
  assert.equal((buildStep?.args as any).expectedRevision, revision);
  assert.equal((buildStep?.args as any).planRevision, 1);
});

test('content hashes bind approval to brief and execution content', () => {
  const brief = valid2dBrief();
  const result = planMakerBrief(brief);
  assert.equal(result.success, true);
  if (!result.success) return;
  const plan = result.plan;

  // Plan hash is stable, self-consistent, and carried on the gate steps.
  assert.match(plan.contentHash, /^[a-f0-9]{64}$/);
  assert.equal(makerPlanContentHash(plan), plan.contentHash);
  for (const step of plan.steps.filter((item) => item.tool === 'motion_execution_plan')) {
    assert.equal(step.args.contentHash, plan.contentHash, step.action);
  }

  // Resolving gate placeholders and flipping the host runtime flag must
  // not change the hash: approval survives execution-time resolution.
  const resolved = resolveMakerPlanGate(plan, {
    openGamePlanId: 'plan-123', projectRevision: 'a'.repeat(64),
  });
  assert.equal(makerPlanContentHash(resolved), plan.contentHash);
  const runtimeFlipped = JSON.parse(JSON.stringify(plan));
  runtimeFlipped.steps.find((step: any) => step.tool === 'motion_godot_validate_project').args.runtime = true;
  assert.equal(makerPlanContentHash(runtimeFlipped), plan.contentHash);

  // Changing executed content changes the hash: scene nodes, file
  // contents, and template choice are all bound.
  const nodeChanged = JSON.parse(JSON.stringify(plan));
  nodeChanged.steps.find((step: any) => step.tool === 'motion_godot_build_scene')
    .args.nodes.push({ name: 'Extra', type: 'Node2D' });
  assert.notEqual(makerPlanContentHash(nodeChanged), plan.contentHash);
  const fileChanged = JSON.parse(JSON.stringify(plan));
  fileChanged.steps.find((step: any) => step.tool === 'motion_godot_write_files')
    .args.files[0].content = 'extends Node2D\n';
  assert.notEqual(makerPlanContentHash(fileChanged), plan.contentHash);

  // Brief hash: key order does not matter, content does.
  const reordered = Object.fromEntries(Object.entries(brief).reverse()) as MakerBriefInput;
  assert.equal(makerBriefContentHash(reordered), makerBriefContentHash(brief));
  assert.notEqual(
    makerBriefContentHash({ ...brief, prompt: 'A different game entirely' }),
    makerBriefContentHash(brief),
  );
});
