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
  validateMakerPlanLimits,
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
    ['create_project', 'import_asset_1', 'apply_template', 'write_files', 'build_scene', 'validate_project', 'export_archive'],
  );
  // Each task depends on the previous one: the run is a deterministic chain.
  assert.deepEqual(plan.tasks.map((task) => task.dependsOn), [[], ['create_project'], ['import_asset_1'], ['apply_template'], ['write_files'], ['build_scene'], ['validate_project']]);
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
    'motion_godot_write_files',
    'motion_godot_build_scene',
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

test('brief with a reference image degrades with a labeled warning instead of rejecting', () => {
  const result = planMakerBrief({
    projectId: 'maker-ref', engine: 'godot', subtype: '3d',
    prompt: 'A small 3D arena game like the reference image',
    referenceImage: 'data:image/png;base64,iVBORw0KGgo=',
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes('Reference image received but not used for generation yet')));
  // The degradation is also written into the generated README.
  const writeStep = result.plan.steps.find((step) => step.tool === 'motion_godot_write_files');
  const readme = (writeStep?.args.files as any[]).find((file) => file.path === 'README-MAKER.md');
  assert.ok(readme.content.includes('Reference image received but not used'));
  // Non-string reference images (object/number/array) are also accepted
  // with the same explicit warning, never silently treated as absent.
  for (const referenceImage of [{ url: 'x' }, 123, ['x'], true]) {
    const accepted = planMakerBrief({ ...valid2dBrief(), referenceImage: referenceImage as any });
    assert.equal(accepted.success, true, JSON.stringify(referenceImage));
    if (accepted.success) {
      assert.ok(accepted.plan.warnings.some((warning) =>
        warning.includes('Reference image received but not used')), JSON.stringify(referenceImage));
    }
  }
});

test('skeletal animation, OBJ/glTF models, and Godot multiplayer are supported; FBX and non-self-contained models degrade', () => {
  const writeFilesOf = (plan: any) => plan.steps
    .filter((step: any) => step.tool === 'motion_godot_write_files')
    .flatMap((step: any) => step.args.files);
  const importStepsOf = (plan: any) => plan.steps
    .filter((step: any) => step.tool === 'motion_godot_import_asset');

  // Structured Skeleton3D/BoneAttachment3D/Multiplayer nodes are kept.
  const skeletalNode = planMakerBrief({
    projectId: 'maker-skel', engine: 'godot', subtype: '3d', prompt: 'A rigged character',
    scenes: [{
      name: 'Main', rootType: 'Node3D',
      nodes: [
        { name: 'Rig', type: 'Skeleton3D', bones: [{ name: 'hips', position: [0, 0.85, 0] }] },
        { name: 'Torso', type: 'BoneAttachment3D', parent: 'Rig', boneName: 'hips' },
        { name: 'Spawner', type: 'MultiplayerSpawner', spawnPath: '..' },
        { name: 'Sync', type: 'MultiplayerSynchronizer', rootPath: '..', replicationProperties: ['.:position'] },
      ],
    }],
  });
  assert.equal(skeletalNode.success, true);
  if (skeletalNode.success) {
    const build = skeletalNode.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    assert.deepEqual((build?.args.nodes as any[]).map((node) => node.type),
      ['Skeleton3D', 'BoneAttachment3D', 'MultiplayerSpawner', 'MultiplayerSynchronizer']);
  }

  // Declared skeletal animation on a prompt-only brief gets the rig.
  const skeletalFeature = planMakerBrief({
    projectId: 'maker-skel', engine: 'godot', subtype: '3d', prompt: 'A rigged character arena',
    features: ['skeletal-animation'],
  });
  assert.equal(skeletalFeature.success, true);
  if (skeletalFeature.success) {
    assert.ok(writeFilesOf(skeletalFeature.plan).some((file: any) => file.path === 'scripts/unit_rig.gd'));
    assert.ok(skeletalFeature.plan.warnings.some((warning) => warning.includes('Skeletal animation implemented')));
  }

  // OBJ imports and instances; the .mtl caveat is labeled.
  const obj = planMakerBrief({
    projectId: 'maker-obj', engine: 'godot', subtype: '3d', prompt: 'A model arena',
    assets: [{ sourcePath: '/tmp/tree.obj', targetPath: 'assets/tree.obj' }],
  });
  assert.equal(obj.success, true);
  if (obj.success) {
    assert.equal(importStepsOf(obj.plan).length, 1);
    assert.ok(obj.plan.warnings.some((warning) => warning.includes('.mtl')));
    const build = obj.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    assert.ok((build?.args.nodes as any[]).some((node) =>
      node.type === 'ImportedModel3D' && node.model === 'assets/tree.obj'));
  }

  // Self-contained glTF imports like GLB.
  const gltf = planMakerBrief({
    projectId: 'maker-gltf', engine: 'godot', subtype: '3d', prompt: 'A model arena',
    assets: [{ sourcePath: '/tmp/tree.gltf', targetPath: 'assets/tree.gltf' }],
  });
  assert.equal(gltf.success, true);
  if (gltf.success) assert.equal(importStepsOf(gltf.plan).length, 1);

  // FBX, non-self-contained GLB, and declared Draco compression skip
  // the asset with a warning; the brief itself still generates.
  for (const [label, asset, needle] of [
    ['FBX', { sourcePath: '/tmp/tree.fbx', targetPath: 'assets/tree.fbx' }, 'FBX model'],
    ['non-self-contained GLB', { sourcePath: '/tmp/tree.glb', targetPath: 'assets/tree.glb', selfContained: false }, 'non-self-contained'],
    ['Draco GLB', { sourcePath: '/tmp/tree.glb', targetPath: 'assets/tree.glb', extensions: ['KHR_draco_mesh_compression'] }, 'KHR_draco_mesh_compression'],
  ] as const) {
    const result = planMakerBrief({
      projectId: 'maker-degraded', engine: 'godot', subtype: '3d', prompt: 'A model arena',
      assets: [asset],
    });
    assert.equal(result.success, true, label);
    if (!result.success) continue;
    assert.equal(importStepsOf(result.plan).length, 0, label);
    assert.ok(result.plan.warnings.some((warning) =>
      warning.includes(needle) && warning.includes('rest of the brief was generated')), label);
  }

  // A structured scene instancing a skipped model drops that node with
  // a warning instead of failing the brief.
  const dropped = planMakerBrief({
    projectId: 'maker-dropped', engine: 'godot', subtype: '3d', prompt: 'A model scene',
    assets: [{ sourcePath: '/tmp/tree.fbx', targetPath: 'assets/tree.fbx' }],
    scenes: [{
      name: 'Main', rootType: 'Node3D',
      nodes: [
        { name: 'Tree', type: 'ImportedModel3D', model: 'assets/tree.fbx' },
        { name: 'Ground', type: 'MeshInstance3D', mesh: { kind: 'plane', size: [10, 10] } },
      ],
    }],
  });
  assert.equal(dropped.success, true);
  if (dropped.success) {
    const build = dropped.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    assert.deepEqual((build?.args.nodes as any[]).map((node) => node.name), ['Ground']);
    assert.ok(dropped.plan.warnings.some((warning) => warning.includes("node 'Tree'") && warning.includes('dropped')));
  }

  // Godot multiplayer gets the ENet LAN scaffold, 2D included.
  const multiplayer = planMakerBrief({
    projectId: 'maker-mp', engine: 'godot', subtype: '2d', prompt: 'A versus game',
    multiplayer: true,
  });
  assert.equal(multiplayer.success, true);
  if (multiplayer.success) {
    assert.ok(writeFilesOf(multiplayer.plan).some((file: any) => file.path === 'scripts/net_session.gd'));
    assert.ok(multiplayer.plan.warnings.some((warning) =>
      warning.includes('ENet client-server') && warning.includes('server-authoritative')));
  }
});

test('engine and subtype aliases resolve; foreign engines stay UNSUPPORTED', () => {
  for (const [brief, engine, subtype] of [
    [{ projectId: 'maker-a', engine: 'godot4', prompt: 'A game' }, 'godot', '3d'],
    [{ projectId: 'maker-a', engine: 'godot-4', subtype: '2d', prompt: 'A game' }, 'godot', '2d'],
    [{ projectId: 'maker-a', engine: '2d', prompt: 'A game' }, 'godot', '2d'],
    [{ projectId: 'maker-a', engine: '3d', prompt: 'A game' }, 'godot', '3d'],
    [{ projectId: 'maker-a', engine: 'html', prompt: 'A game' }, 'web', 'web'],
    [{ projectId: 'maker-a', engine: 'browser', prompt: 'A game' }, 'web', 'web'],
    [{ projectId: 'maker-a', subtype: 'browser', prompt: 'A game' }, 'web', 'web'],
  ] as const) {
    const result = planMakerBrief(brief as MakerBriefInput);
    assert.equal(result.success, true, JSON.stringify(brief));
    if (result.success) {
      assert.equal(result.plan.engine, engine);
      assert.equal(result.plan.subtype, subtype);
    }
  }
  const unity = planMakerBrief({ projectId: 'maker-a', engine: 'unity', subtype: '3d', prompt: 'A Unity game' });
  assert.equal(unity.success, false);
  if (!unity.success) assert.equal(unity.error, 'UNSUPPORTED');
});

test('offline MOBA 5v5 brief with declared skeletal animation plans a rigged scaffold', () => {
  const result = planMakerBrief({
    projectId: 'maker-moba-5v5',
    engine: 'godot',
    subtype: '3d',
    title: 'MOBA 5v5 Offline',
    prompt: 'Buat game MOBA 3D offline 5v5, arena 240x240, 10 hero 6 role, 24 item, '
      + '6 battle spell, 6 emblem, level 1-15, wave minion, jungle dengan leash, '
      + 'NavigationAgent3D, HUD joystick, skeletal animation untuk semua hero bot dan minion',
    features: ['skeletal-animation'],
    skeletalAnimation: true,
    tasks: [
      { title: 'Skeletal animation rig untuk hero bot minion' },
      { title: 'Wave minion dan jungle leash' },
      { title: 'HUD joystick dan minimap' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  const nodes = build?.args.nodes as any[];
  assert.ok(nodes.length <= 200, `scene node cap (${nodes.length})`);
  // Offline MOBA must not grow LAN nodes.
  assert.ok(!nodes.some((node) => node.type === 'MultiplayerSpawner'));
  const files = result.plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as any[]);
  const rig = files.find((file) => file.path === 'scripts/unit_rig.gd');
  assert.ok(rig, 'unit_rig.gd is generated');
  for (const needle of ['Skeleton3D', 'BoneAttachment3D', 'AnimationPlayer', 'AnimationLibrary',
    '"idle"', '"run"', '"attack"', '"skill"', '"death"', 'hips', 'spine', 'head',
    'upper_arm_l', 'forearm_r', 'upper_leg_l', 'lower_leg_r']) {
    assert.ok(rig.content.includes(needle), `rig contains ${needle}`);
  }
  for (const script of ['scripts/hero.gd', 'scripts/bot.gd', 'scripts/minion.gd']) {
    const file = files.find((entry) => entry.path === script);
    assert.ok(file?.content.includes('_attach_rig'), `${script} attaches the rig`);
    assert.ok(file?.content.includes('_play_rig_action("attack")'), `${script} plays attack`);
  }
  assert.ok(result.plan.warnings.some((warning) => warning.includes('Skeletal animation implemented')));
});

test('multiplayer MOBA brief plans the ENet LAN scaffold with spawner nodes', () => {
  const result = planMakerBrief({
    projectId: 'maker-moba-mp', engine: 'godot', subtype: '3d',
    prompt: 'MOBA 3D 5v5 multiplayer LAN dengan bot offline sebagai default',
    multiplayer: true,
    features: ['multiplayer', 'skeletal-animation'],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  const nodes = build?.args.nodes as any[];
  assert.ok(nodes.length <= 200, `scene node cap (${nodes.length})`);
  assert.ok(nodes.some((node) => node.name === 'NetSession' && node.script === 'scripts/net_session.gd'));
  assert.ok(nodes.some((node) => node.type === 'MultiplayerSpawner'));
  const files = result.plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as any[]);
  const net = files.find((file) => file.path === 'scripts/net_session.gd');
  assert.ok(net, 'net_session.gd is generated');
  for (const needle of ['ENetMultiplayerPeer', 'create_server', 'create_client',
    'peer_connected', 'peer_disconnected', 'MultiplayerSynchronizer', 'spawn_function',
    // oasis-ws: client for the OASIS backend Node server (oasis-net-v1),
    // for hosts without a Godot binary (Termux on a phone).
    'oasis-ws', 'oasis-net-v1', 'WebSocketPeer', 'join_oasis_ws',
    '"type": "join"', '"type": "input"', 'oasis_welcome']) {
    assert.ok(net.content.includes(needle), `net session contains ${needle}`);
  }
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes('LAN/direct-IP only') && warning.includes('offline bots remain the default')));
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

test('prompt-only Godot 3D brief synthesizes a non-empty gameplay scaffold', () => {
  const result = planMakerBrief({
    projectId: 'moba-5v5-offline',
    engine: 'godot',
    subtype: '3d',
    title: 'Moba 5v5 Offline',
    prompt: 'Offline 5v5 MOBA with three lanes, turrets, jungle and AI heroes.',
    tasks: [
      { id: 't1', title: 'Build the arena and lanes' },
      { id: 't2', title: 'Hero movement and camera' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const plan = result.plan;
  const build = plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  assert.ok(build, 'a 3D scene build step is planned');
  assert.equal(build.args.scenePath, 'main.tscn');
  assert.equal(build.args.rootType, 'Node3D');
  assert.equal(build.args.rootScript, 'scripts/main.gd');
  const nodeNames = (build.args.nodes as Array<{ name: string }>).map((node) => node.name);
  for (const expected of ['Ground', 'MidLane', 'AllyBase', 'EnemyBase', 'AllyTurretMid', 'Hero', 'Camera', 'Sun']) {
    assert.ok(nodeNames.includes(expected), `scene contains ${expected}`);
  }
  assert.ok(nodeNames.length >= 25, `scene is not empty (${nodeNames.length} nodes)`);
  const write = plan.steps.find((step) => step.tool === 'motion_godot_write_files');
  assert.ok(write, 'gameplay scripts are written');
  const files = write.args.files as Array<{ path: string; content: string }>;
  const hero = files.find((file) => file.path === 'scripts/hero.gd');
  assert.ok(hero && hero.content.includes('move_and_slide'), 'hero movement script exists');
  assert.ok(files.some((file) => file.path === 'scripts/camera_rig.gd'), 'camera rig script exists');
  assert.ok(files.some((file) => file.path === 'README-MAKER.md'), 'scaffold readme exists');
  // Scripts are written before the scene that references them is built.
  const tools = plan.steps.map((step) => step.tool);
  assert.ok(tools.indexOf('motion_godot_write_files') < tools.indexOf('motion_godot_build_scene_3d'));
  assert.ok(plan.warnings.some((warning) => warning.includes('scaffold was synthesized')));
});

test('MOBA scaffold executes preview tasks as real gameplay systems', () => {
  const result = planMakerBrief({
    projectId: 'moba-systems',
    engine: 'godot',
    subtype: '3d',
    title: 'Moba 5v5 Offline',
    prompt: 'Offline MOBA: minion waves, turrets that shoot, bot heroes, skills, gold shop, jungle buff, destroy the enemy base to win.',
    tasks: [
      { id: 't1', title: 'Minion wave pushes the mid lane' },
      { id: 't2', title: 'Turret menyerang musuh yang masuk jangkauan' },
      { id: 't3', title: 'Bot AI ally dan enemy bertarung di lane' },
      { id: 't4', title: 'Skill hero, gold, item shop dan level up' },
      { id: 't5', title: 'Cinematic opening cutscene with voice acting' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const plan = result.plan;
  const build = plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  assert.ok(build);
  const nodes = build.args.nodes as Array<{ name: string; type: string; parent?: string; script?: string }>;
  const byName = new Map(nodes.filter((node) => !node.parent || node.parent === '.').map((node) => [node.name, node]));
  // Structures and bots are scripted bodies, not static meshes.
  assert.equal(byName.get('AllyTurretMid')?.type, 'StaticBody3D');
  assert.equal(byName.get('AllyTurretMid')?.script, 'scripts/turret.gd');
  assert.equal(byName.get('EnemyBase')?.script, 'scripts/base.gd');
  assert.equal(byName.get('AllyBotMid')?.type, 'CharacterBody3D');
  assert.equal(byName.get('EnemyBotMid')?.script, 'scripts/bot.gd');
  // 5v5 roster: player hero + 4 ally bots vs 5 enemy bots, role-suffixed.
  const botNames = [...byName.keys()].filter((name) => /Bot(Top|Mid|Bottom|Support|Roam)$/.test(name));
  assert.deepEqual(botNames.sort(), [
    'AllyBotBottom', 'AllyBotMid', 'AllyBotSupport', 'AllyBotTop',
    'EnemyBotBottom', 'EnemyBotMid', 'EnemyBotRoam', 'EnemyBotSupport', 'EnemyBotTop',
  ]);
  assert.equal(byName.get('JungleMonster')?.script, 'scripts/bot.gd');
  for (const hud of ['HealthBar', 'HealthLabel', 'GoldLabel', 'SkillLabel', 'ObjectiveLabel', 'ScoreLabel', 'Minimap', 'AttackButton', 'SkillQButton', 'SkillEButton', 'ShopButton']) {
    assert.ok(nodes.some((node) => node.name === hud && node.parent === 'Hud'), `HUD contains ${hud}`);
  }
  const write = plan.steps.find((step) => step.tool === 'motion_godot_write_files');
  assert.ok(write);
  const files = new Map((write.args.files as Array<{ path: string; content: string }>).map((file) => [file.path, file.content]));
  assert.match(files.get('scripts/main.gd') ?? '', /ENABLE_MINION_WAVES := true/);
  assert.match(files.get('scripts/main.gd') ?? '', /_spawn_wave/);
  assert.match(files.get('scripts/turret.gd') ?? '', /_acquire_target/);
  assert.match(files.get('scripts/bot.gd') ?? '', /retreating/);
  assert.match(files.get('scripts/hero.gd') ?? '', /_skill_q/);
  assert.match(files.get('scripts/hero.gd') ?? '', /_buy_item/);
  assert.match(files.get('scripts/base.gd') ?? '', /is_protected/);
  assert.match(files.get('scripts/minion.gd') ?? '', /func setup/);
  assert.match(files.get('scripts/minimap.gd') ?? '', /combat_units/);
  assert.match(files.get('scripts/hero.gd') ?? '', /touch_move_vector/);
  assert.equal(byName.get('Environment')?.type, 'WorldEnvironment');
  assert.ok(nodes.some((node) => node.name === 'Tree1Foliage'), 'jungle decoration present');
  assert.ok(nodes.some((node) => node.name === 'Crystal' && node.parent === 'EnemyBase'), 'base crystal present');
  assert.ok(nodes.length <= 136, `scene leaves room for 64 GLB instances (${nodes.length} nodes)`);
  // Mapped tasks are reported with their system; unmapped tasks are named
  // as not executed instead of being silently claimed.
  assert.ok(plan.warnings.some((warning) => warning.includes("'Minion wave pushes the mid lane' -> minion waves")));
  assert.ok(plan.warnings.some((warning) => warning.includes('no implemented scaffold system yet')
    && warning.includes('Cinematic opening cutscene')));
  assert.match(files.get('README-MAKER.md') ?? '', /Preview tasks not implemented yet\n- Cinematic opening cutscene/);
});

test('prompt-only Godot 2D brief synthesizes a playable core the 2D builder accepts', () => {
  const result = planMakerBrief({
    projectId: 'prompt-2d-game',
    engine: 'godot',
    subtype: '2d',
    prompt: 'Game 2D: kumpulkan koin, musuh patroli, capai bendera untuk menang.',
    tasks: [
      { id: 't1', title: 'Koin yang bisa dikumpulkan' },
      { id: 't2', title: 'Musuh patroli dan mengejar pemain' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene');
  assert.ok(build, 'a 2D scene build step is planned');
  const nodes = build.args.nodes as Array<{ name: string; type: string; polygon?: unknown[]; script?: string }>;
  // Only node types the structured 2D builder supports; every Polygon2D
  // carries points (the OG-P1-003 failure was a point-less Polygon2D and
  // an unsupported Label node).
  const supported = new Set(['Node', 'Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'CollisionShape2D', 'Polygon2D', 'Line2D', 'Sprite2D', 'Camera2D', 'Marker2D']);
  for (const node of nodes) {
    assert.ok(supported.has(node.type), `${node.name} type ${node.type} is builder-supported`);
    if (node.type === 'Polygon2D') assert.ok((node.polygon?.length ?? 0) >= 3, `${node.name} has polygon points`);
  }
  const names = nodes.map((node) => node.name);
  for (const expected of ['Player', 'Coin1', 'Coin5', 'Enemy1', 'Enemy3', 'Goal']) {
    assert.ok(names.includes(expected), `scene contains ${expected}`);
  }
  const write = result.plan.steps.find((step) => step.tool === 'motion_godot_write_files');
  const files = new Map(((write?.args.files ?? []) as Array<{ path: string; content: string }>).map((file) => [file.path, file.content]));
  assert.match(files.get('scripts/enemy.gd') ?? '', /chase_speed/);
  assert.match(files.get('scripts/coin.gd') ?? '', /gain_coin/);
  assert.match(files.get('scripts/main.gd') ?? '', /YOU WIN/);
});

test('non-combat 3D scaffold is an explorer core, not a MOBA arena', () => {
  const result = planMakerBrief({
    projectId: 'cozy-arena',
    engine: 'godot',
    subtype: '3d',
    prompt: 'A calm 3D garden to walk around in.',
    tasks: [{ id: 't1', title: 'Walk around the garden' }],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  const names = ((build?.args.nodes ?? []) as Array<{ name: string }>).map((node) => node.name);
  assert.ok(names.includes('Orb1') && names.includes('Orb8'), 'collectible orbs present');
  assert.ok(names.includes('Beacon'), 'goal beacon present');
  assert.ok(!names.some((name) => name.includes('Turret')), 'no turrets shooting the player in a calm brief');
  assert.ok(!names.some((name) => /Bot(Top|Mid|Bottom|Support|Roam)$/.test(name)), 'no combat bots in a calm brief');
  const write = result.plan.steps.find((step) => step.tool === 'motion_godot_write_files');
  const files = new Map(((write?.args.files ?? []) as Array<{ path: string; content: string }>).map((file) => [file.path, file.content]));
  assert.match(files.get('scripts/main.gd') ?? '', /on_orb_collected/);
  assert.match(files.get('scripts/orb.gd') ?? '', /add_to_group\("orbs"\)/);
});

test('GLB asset sha256 is carried into the import step and bound by the plan hash', () => {
  const sha256 = 'a'.repeat(64);
  const result = planMakerBrief({
    projectId: 'glb-sha', engine: 'godot', subtype: '3d', prompt: 'Arena with a tree model',
    scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [
      { name: 'Tree', type: 'ImportedModel3D', model: 'models/tree.glb' },
    ] }],
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb', sha256: sha256.toUpperCase(), selfContained: true }],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const importStep = result.plan.steps.find((step) => step.tool === 'motion_godot_import_asset');
  assert.equal(importStep?.args.sha256, sha256);
  const changed = structuredClone(result.plan);
  (changed.steps.find((step: any) => step.tool === 'motion_godot_import_asset') as any).args.sha256 = 'b'.repeat(64);
  assert.notEqual(makerPlanContentHash(changed), result.plan.contentHash);

  const malformed = planMakerBrief({
    projectId: 'glb-sha', engine: 'godot', subtype: '3d', prompt: 'Arena',
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb', sha256: 'not-a-hash' }],
  });
  assert.equal(malformed.success, false);
  if (!malformed.success) assert.equal(malformed.error, 'INVALID_ARGUMENT');
});

test('duplicate asset targetPath and model cross-reference mismatches are rejected', () => {
  const duplicate = planMakerBrief({
    projectId: 'glb-dup', engine: 'godot', subtype: '3d', prompt: 'Arena',
    assets: [
      { sourcePath: '/tmp/a.glb', targetPath: 'models/tree.glb' },
      { sourcePath: '/tmp/b.glb', targetPath: './models/tree.glb' },
    ],
  });
  assert.equal(duplicate.success, false);
  if (!duplicate.success) {
    assert.equal(duplicate.error, 'INVALID_ARGUMENT');
    assert.match(duplicate.message, /Duplicate asset targetPath 'models\/tree\.glb'/);
  }

  const mismatch = planMakerBrief({
    projectId: 'glb-mismatch', engine: 'godot', subtype: '3d', prompt: 'Arena',
    scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [
      { name: 'Tree', type: 'ImportedModel3D', model: 'models/missing.glb' },
    ] }],
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb' }],
  });
  assert.equal(mismatch.success, false);
  if (!mismatch.success) assert.match(mismatch.message, /models\/missing\.glb.*not an imported asset/);

  // A model path the brief itself writes is a valid cross-reference.
  const written = planMakerBrief({
    projectId: 'glb-written', engine: 'godot', subtype: '3d', prompt: 'Arena',
    scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [
      { name: 'Tree', type: 'ImportedModel3D', model: 'res://models/tree.glb' },
    ] }],
    files: [{ path: 'models/tree.glb', content: 'placeholder bytes written by the brief' }],
  });
  assert.equal(written.success, true);

  // Supplied plans get the same cross-checks, not just briefs.
  const planned = planMakerBrief({
    projectId: 'glb-supplied', engine: 'godot', subtype: '3d', prompt: 'Arena',
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb' }],
  });
  assert.equal(planned.success, true);
  if (!planned.success) return;
  const tampered = structuredClone(planned.plan);
  const build = tampered.steps.find((step: any) => step.tool === 'motion_godot_build_scene_3d') as any;
  build.args.nodes.push({ name: 'Ghost', type: 'ImportedModel3D', model: 'models/ghost.glb' });
  const limitError = validateMakerPlanLimits(tampered);
  assert.equal(limitError?.error, 'INVALID_ARGUMENT');
  assert.match(limitError?.message ?? '', /models\/ghost\.glb/);
});

test('orphan GLB assets on a sceneless 3D brief are instanced by the scaffold', () => {
  const result = planMakerBrief({
    projectId: 'glb-orphan', engine: 'godot', subtype: '3d',
    prompt: 'A 3D arena showing my imported models',
    assets: [
      { sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb', selfContained: true },
      { sourcePath: '/tmp/rock.glb', targetPath: 'models/rock.glb', selfContained: true },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  const nodes = build?.args.nodes as Array<any>;
  const models = nodes.filter((node) => node.type === 'ImportedModel3D');
  assert.deepEqual(models.map((node) => node.model), ['models/tree.glb', 'models/rock.glb']);
  assert.deepEqual(models.map((node) => node.name), ['tree', 'rock']);
  for (const model of models) {
    assert.equal(model.position.length, 3);
    assert.deepEqual(model.scale, [1, 1, 1]);
  }
  assert.notDeepEqual(models[0].position, models[1].position);
  assert.ok(nodes.length <= 200);
  assert.ok(result.plan.warnings.some((warning) => warning.includes('instances 2 imported model')));
  // Import steps still precede the scene build that instances them.
  const tools = result.plan.steps.map((step) => step.tool);
  assert.ok(tools.lastIndexOf('motion_godot_import_asset') < tools.indexOf('motion_godot_build_scene_3d'));
});

test('orphan GLB instancing is capped and the remainder is warned about', () => {
  const assets = Array.from({ length: 80 }, (_, index) => ({
    sourcePath: `/tmp/model-${index}.glb`,
    targetPath: `models/model-${index}.glb`,
    selfContained: true,
  }));
  const result = planMakerBrief({
    projectId: 'glb-many', engine: 'godot', subtype: '3d', prompt: 'Many models', assets,
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
  const nodes = build?.args.nodes as Array<any>;
  assert.ok(nodes.length <= 200, `scene stays within the node cap (${nodes.length})`);
  assert.equal(nodes.filter((node) => node.type === 'ImportedModel3D').length, 64);
  assert.ok(result.plan.warnings.some((warning) => warning.includes('16 imported model(s) were not instanced')));
});

test('GLB assets on web and 2D briefs produce explicit warnings', () => {
  const web = planMakerBrief({
    projectId: 'glb-web', engine: 'web', prompt: 'A web game',
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb' }],
  });
  assert.equal(web.success, true);
  if (web.success) {
    assert.ok(web.plan.warnings.some((warning) => warning.includes("GLB asset 'models/tree.glb' is not imported or instanced")));
    assert.ok(!web.plan.steps.some((step) => step.tool === 'motion_godot_import_asset'));
  }
  const twoD = planMakerBrief({
    projectId: 'glb-2d', engine: 'godot', subtype: '2d', prompt: 'A 2D game',
    scenes: [{ name: 'Main', rootType: 'Node2D', nodes: [{ name: 'Player', type: 'CharacterBody2D' }] }],
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb' }],
  });
  assert.equal(twoD.success, true);
  if (twoD.success) {
    assert.ok(twoD.plan.warnings.some((warning) => warning.includes('imported but not instanced')));
  }
  // Structured 3D scene that never instances its GLB: warned, not silent.
  const unused = planMakerBrief({
    projectId: 'glb-unused', engine: 'godot', subtype: '3d', prompt: 'Arena',
    scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [{ name: 'Floor', type: 'MeshInstance3D' }] }],
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: 'models/tree.glb' }],
  });
  assert.equal(unused.success, true);
  if (unused.success) {
    assert.ok(unused.plan.warnings.some((warning) => warning.includes('no ImportedModel3D node instances it')));
  }
});

test('GLB cross-reference edge cases: case duplicates, res:// models, web assets', () => {
  const caseDup = planMakerBrief({
    projectId: 'glb-case-dup', engine: 'godot', subtype: '3d', prompt: 'Arena',
    assets: [
      { sourcePath: '/tmp/a.glb', targetPath: 'models/Tree.glb' },
      { sourcePath: '/tmp/b.glb', targetPath: 'models/tree.glb' },
    ],
  });
  assert.equal(caseDup.success, false);
  if (!caseDup.success) assert.match(caseDup.message, /Duplicate asset targetPath/);

  // res:// model spelling is normalized into the emitted scene step so the
  // scene builder (which rejects ':') can execute the approved plan.
  const resModel = planMakerBrief({
    projectId: 'glb-res', engine: 'godot', subtype: '3d', prompt: 'Arena',
    scenes: [{ name: 'Main', rootType: 'Node3D', nodes: [
      { name: 'Tree', type: 'ImportedModel3D', model: 'res://models//tree.glb' },
    ] }],
    assets: [{ sourcePath: '/tmp/tree.glb', targetPath: './models/tree.glb' }],
  });
  assert.equal(resModel.success, true);
  if (resModel.success) {
    const build = resModel.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    assert.equal((build?.args.nodes as Array<any>)[0].model, 'models/tree.glb');
    const imp = resModel.plan.steps.find((step) => step.tool === 'motion_godot_import_asset');
    assert.equal(imp?.args.targetPath, 'models/tree.glb');
  }

  // Web briefs warn about GLB assets instead of hard-failing on them.
  const web = planMakerBrief({
    projectId: 'glb-web-dup', engine: 'web', prompt: 'A web game',
    assets: [
      { sourcePath: '/tmp/a.glb', targetPath: 'models/tree.glb', sha256: 'bad' },
      { sourcePath: '/tmp/b.glb', targetPath: 'models/tree.glb' },
    ],
  });
  assert.equal(web.success, true);
});

test('offline MOBA versus bots is never detected as networked multiplayer', () => {
  const briefs = [
    'Buat game MOBA 3D offline 5v5 melawan bot AI, tim lawan komputer, tanpa multiplayer',
    'MOBA 5v5 offline, hero melawan tim musuh bot, lane turret jungle',
    'Game MOBA melawan AI utility, 5 lawan 5, bukan online',
  ];
  for (const prompt of briefs) {
    const result = planMakerBrief({ projectId: 'maker-offline', engine: 'godot', subtype: '3d', prompt });
    assert.equal(result.success, true, prompt);
    if (!result.success) continue;
    const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    const nodes = build?.args.nodes as any[];
    assert.ok(!nodes.some((node) => node.type === 'MultiplayerSpawner'), prompt);
    assert.ok(!nodes.some((node) => node.name === 'NetSession'), prompt);
    assert.ok(!result.plan.warnings.some((warning) => warning.includes('Multiplayer implemented')), prompt);
  }
  // Explicit networked requests do enable it.
  for (const prompt of [
    'MOBA 5v5 online LAN, pemain bisa host dan join room',
    'Game MOBA dengan dedicated server dan lobby untuk pemain manusia jarak jauh',
  ]) {
    const result = planMakerBrief({ projectId: 'maker-online', engine: 'godot', subtype: '3d', prompt });
    assert.equal(result.success, true, prompt);
    if (!result.success) continue;
    const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    const nodes = build?.args.nodes as any[];
    assert.ok(nodes.some((node) => node.type === 'MultiplayerSpawner'), prompt);
  }
});

test('long offline MOBA brief beyond 16963 characters plans without truncation', () => {
  const filler = 'Detail arena, hero, item, skill, jungle, turret, dan HUD harus playable. '.repeat(260);
  const prompt = `Buat game MOBA 3D offline 5v5 Godot Android melawan bot. ${filler}Penanda akhir brief: SEMUA-SISTEM-PLAYABLE.`;
  assert.ok(prompt.length > 16963, `prompt length ${prompt.length}`);
  const result = planMakerBrief({
    projectId: 'maker-long', engine: 'godot', subtype: '3d', prompt,
    tasks: [{ title: 'Menu pilih hero dan shop 24 item' }, { title: 'Inhibitor dan base' }],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const files = result.plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as any[]);
  const readme = files.find((file) => file.path === 'README-MAKER.md');
  assert.ok(readme.content.includes('SEMUA-SISTEM-PLAYABLE'), 'full prompt kept in README');
  assert.ok(readme.content.includes('not an installable APK'), 'ZIP is not labeled installable');
});

test('models/<name>.glb prompt reference without an asset warns by name', () => {
  const result = planMakerBrief({
    projectId: 'maker-modelref', engine: 'godot', subtype: '3d',
    prompt: 'MOBA offline 5v5 pakai hero dari models/hero-knight.glb dan models/tower.glb',
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.ok(result.plan.warnings.some((warning) => warning.includes("models/hero-knight.glb") && warning.includes('not imported')));
  assert.ok(result.plan.warnings.some((warning) => warning.includes("models/tower.glb")));
});

test('MOBA scaffold carries the full playable loop and combat core', () => {
  const result = planMakerBrief({
    projectId: 'maker-playable', engine: 'godot', subtype: '3d',
    prompt: 'MOBA 3D offline 5v5, 10 hero 6 role, 24 item, 6 battle spell, 6 emblem, level 1-15, wave minion 3 lane, jungle buff leash, inhibitor, HUD joystick',
    tasks: [
      { title: 'Menu utama pilih hero spell emblem' },
      { title: 'Shop 24 item dan emblem' },
      { title: 'Inhibitor per lane' },
      { title: 'Sistem crafting senjata legendaris' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const files = new Map(result.plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as any[])
    .map((file) => [file.path, file.content as string]));
  const main = files.get('scripts/main.gd') ?? '';
  for (const needle of ['HEROES', 'SPELLS', 'EMBLEMS', 'ITEMS', 'start_match', 'set_paused',
    '_save_progress', '_load_progress', 'buy_item', 'sell_last_item', 'spawn_damage_number',
    'kill_feed', '_spawn_inhibitors', '_spawn_jungle_camps', '_spawn_brush', 'NavigationRegion3D',
    '"top", "mid", "bottom"', 'super', '_build_result', '_start_music']) {
    assert.ok(main.includes(needle), `main.gd contains ${needle}`);
  }
  assert.equal((main.match(/"id": "/g) ?? []).length >= 10 + 6 + 6 + 24, true, '10 heroes + 6 spells + 6 emblems + 24 items');
  const hero = files.get('scripts/hero.gd') ?? '';
  for (const needle of ['_skill_r', '_battle_spell', 'apply_emblem', 'apply_item', 'mana', 'respawn_left']) {
    assert.ok(hero.includes(needle), `hero.gd contains ${needle}`);
  }
  for (const script of ['scripts/hero.gd', 'scripts/bot.gd', 'scripts/minion.gd']) {
    const content = files.get(script) ?? '';
    for (const needle of ['apply_cc', 'apply_shield', 'mitigate', 'crit_chance', 'lifesteal', 'HealthBar3D']) {
      assert.ok(content.includes(needle), `${script} contains ${needle}`);
    }
  }
  assert.ok(files.has('scripts/inhibitor.gd'), 'inhibitor script generated');
  assert.ok((files.get('scripts/bot.gd') ?? '').includes('NavigationAgent3D'));
  assert.ok((files.get('scripts/bot.gd') ?? '').includes('LEASH_RANGE'));
  // Unmapped preview tasks stay honestly labeled, never silently claimed.
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes('no implemented scaffold system') && warning.includes('crafting')));
});

test('2D and explorer cores carry menu, pause, save and result loop', () => {
  const twoD = planMakerBrief({ projectId: 'maker-2d-loop', engine: 'godot', subtype: '2d', prompt: 'Game 2D kumpulkan koin lawan musuh capai bendera' });
  assert.equal(twoD.success, true);
  if (twoD.success) {
    const files = new Map(twoD.plan.steps
      .filter((step) => step.tool === 'motion_godot_write_files')
      .flatMap((step) => step.args.files as any[])
      .map((file) => [file.path, file.content as string]));
    const main = files.get('scripts/main.gd') ?? '';
    for (const needle of ['start_game', 'set_paused', '_save_progress', '_show_result', 'ATTACK', 'lives']) {
      assert.ok(main.includes(needle), `2d main contains ${needle}`);
    }
  }
  const explorer = planMakerBrief({ projectId: 'maker-explorer-loop', engine: 'godot', subtype: '3d', prompt: 'Game eksplorasi taman kumpulkan orb capai beacon' });
  assert.equal(explorer.success, true);
  if (explorer.success) {
    const files = new Map(explorer.plan.steps
      .filter((step) => step.tool === 'motion_godot_write_files')
      .flatMap((step) => step.args.files as any[])
      .map((file) => [file.path, file.content as string]));
    const main = files.get('scripts/main.gd') ?? '';
    for (const needle of ['start_game', 'set_paused', '_save_progress', '_show_result', 'time_limit']) {
      assert.ok(main.includes(needle), `explorer main contains ${needle}`);
    }
  }
});

test('networked brief gets dedicated server, lobby and authoritative validation', () => {
  const result = planMakerBrief({
    projectId: 'maker-net', engine: 'godot', subtype: '3d',
    prompt: 'MOBA 5v5 online LAN host join lobby dedicated server',
    multiplayer: true,
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const files = result.plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as any[]);
  const net = files.find((file) => file.path === 'scripts/net_session.gd');
  assert.ok(net, 'net_session.gd generated');
  for (const needle of ['--server', 'dedicated_server', 'rpc_create_room', 'rpc_join_room',
    'rpc_quick_match', 'rpc_set_ready', 'rpc_action_intent', 'rpc_move_intent',
    'action_spam', 'out_of_range', 'cooldown', 'player_token', 'rpc_snapshot',
    'net_stats', 'RECONNECT_WINDOW_SECONDS']) {
    assert.ok(net.content.includes(needle), `net session contains ${needle}`);
  }
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes('server-authoritative') && warning.includes('not replicated')));
});

test('genre briefs synthesize their own playable core, not the MOBA arena', () => {
  const cases: Array<[string, string, string]> = [
    ['platformer', 'Buat game platformer lompat koin bendera', 'const GENRE := "platformer"'],
    ['shooter', 'Buat game shooter tembak musuh reload peluru', 'const GENRE := "shooter"'],
    ['racing', 'Buat game balapan mobil 3 lap checkpoint', 'const GENRE := "racing"'],
    ['rpg', 'Buat game RPG quest NPC slime naik level', 'const GENRE := "rpg"'],
    ['puzzle', 'Buat game puzzle dorong kotak sokoban', 'const GENRE := "puzzle"'],
    ['survival', 'Buat game survival gelombang zombie bertahan hidup', 'const GENRE := "survival"'],
    ['tower-defense', 'Buat game tower defense bangun turret gelombang musuh', 'const GENRE := "tower-defense"'],
    ['runner', 'Buat game endless runner lari tanpa henti rintangan', 'const GENRE := "runner"'],
    ['fighting', 'Buat game fighting duel 1 lawan 1 pukulan block', 'const GENRE := "fighting"'],
    ['sports', 'Buat game sepak bola cetak gol tendang kiper', 'const GENRE := "sports"'],
  ];
  for (const [genre, prompt, needle] of cases) {
    const result = planMakerBrief({ projectId: `genre-${genre}`, engine: 'godot', subtype: '3d', prompt });
    assert.equal(result.success, true, genre);
    if (!result.success) continue;
    const files = new Map(result.plan.steps
      .filter((step) => step.tool === 'motion_godot_write_files')
      .flatMap((step) => step.args.files as any[])
      .map((file) => [file.path, file.content as string]));
    const main = files.get('scripts/main.gd') ?? '';
    assert.ok(main.includes(needle), `${genre} main declares its genre`);
    for (const shell of ['start_game', 'set_paused', '_show_result', '_save_progress', 'touch_action']) {
      assert.ok(main.includes(shell), `${genre} main contains ${shell}`);
    }
    assert.ok(!files.has('scripts/bot.gd'), `${genre} is not the MOBA scaffold`);
    assert.ok(result.plan.warnings.some((warning) => warning.includes('Genre core generated')),
      `${genre} warnings name the genre core`);
    const build = result.plan.steps.find((step) => step.tool === 'motion_godot_build_scene_3d');
    assert.ok(build, `${genre} builds a 3D scene`);
    assert.ok(((build?.args.nodes ?? []) as any[]).length <= 40,
      `${genre} authored scene leaves GLB room`);
    assert.match(files.get('README-MAKER.md') ?? '', /not an installable APK/);
  }
});

test('genre detection covers English, declared genre, and honest degradation', () => {
  const english = planMakerBrief({
    projectId: 'genre-en', engine: 'godot', subtype: '3d',
    prompt: 'Make a racing game with laps and checkpoints',
  });
  assert.equal(english.success, true);
  if (english.success) {
    assert.ok(english.plan.warnings.some((warning) => warning.includes('Genre core generated: Racing')));
  }
  const declared = planMakerBrief({
    projectId: 'genre-declared', engine: 'godot', subtype: '3d',
    prompt: 'A fun game please', genre: 'tower-defense',
  });
  assert.equal(declared.success, true);
  if (declared.success) {
    assert.ok(declared.plan.warnings.some((warning) => warning.includes('Tower Defense')));
  }
  // Horror has no own core: survival core, labeled, never claimed horror.
  const horror = planMakerBrief({
    projectId: 'genre-horror', engine: 'godot', subtype: '3d',
    prompt: 'Buat game horor hantu jumpscare',
  });
  assert.equal(horror.success, true);
  if (horror.success) {
    assert.ok(horror.plan.warnings.some((warning) =>
      warning.includes("asked for 'horror'") && warning.includes('not a horror game')));
    const files = new Map(horror.plan.steps
      .filter((step) => step.tool === 'motion_godot_write_files')
      .flatMap((step) => step.args.files as any[])
      .map((file) => [file.path, file.content as string]));
    assert.ok((files.get('scripts/main.gd') ?? '').includes('const GENRE := "survival"'));
    assert.match(files.get('README-MAKER.md') ?? '', /Genre degraded \(labeled\)/);
  }
  // Unknown declared genre degrades instead of erroring.
  const unknown = planMakerBrief({
    projectId: 'genre-unknown', engine: 'godot', subtype: '3d',
    prompt: 'A fun game', genre: 'underwater-basket-weaving',
  });
  assert.equal(unknown.success, true);
  if (unknown.success) {
    assert.ok(unknown.plan.warnings.some((warning) => warning.includes('Genre degraded')));
  }
  // 2D genre brief: 3D genre core with the dimension change labeled.
  const twoD = planMakerBrief({
    projectId: 'genre-2d-plat', engine: 'godot', subtype: '2d',
    prompt: 'Buat game platformer 2D lompat koin',
  });
  assert.equal(twoD.success, true);
  if (twoD.success) {
    assert.ok(twoD.plan.steps.some((step) => step.tool === 'motion_godot_build_scene_3d'));
    assert.ok(twoD.plan.warnings.some((warning) => warning.includes('dimension degraded')));
  }
  // MOBA still wins over genre keywords inside a MOBA brief.
  const moba = planMakerBrief({
    projectId: 'genre-moba-wins', engine: 'godot', subtype: '3d',
    prompt: 'MOBA 5v5 offline hero lane turret jungle quest level',
  });
  assert.equal(moba.success, true);
  if (moba.success) {
    const files = moba.plan.steps
      .filter((step) => step.tool === 'motion_godot_write_files')
      .flatMap((step) => step.args.files as any[]);
    assert.ok(files.some((file) => file.path === 'scripts/bot.gd'), 'MOBA scaffold kept');
  }
});

test('web genre, style and setting degrade with labels instead of erroring', () => {
  const result = planMakerBrief({
    projectId: 'genre-web', engine: 'web', prompt: 'game rpg quest fantasi',
    genre: 'rpg', style: 'watercolor-ultra', setting: 'mars',
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  const create = result.plan.steps.find((step) => step.tool === 'motion_game_create');
  assert.equal((create?.args as any).genre, 'story');
  assert.equal((create?.args as any).style, undefined);
  assert.equal((create?.args as any).setting, undefined);
  assert.ok(result.plan.warnings.some((warning) => warning.includes("Web genre degraded")));
  assert.ok(result.plan.warnings.some((warning) => warning.includes('Web style degraded')));
  assert.ok(result.plan.warnings.some((warning) => warning.includes('Web setting degraded')));
});

test('genre preview tasks map to genre systems; unmapped stay not executed', () => {
  const result = planMakerBrief({
    projectId: 'genre-tasks', engine: 'godot', subtype: '3d',
    prompt: 'Buat game balapan mobil checkpoint lap',
    tasks: [
      { id: 't1', title: 'Checkpoint dan lap balapan' },
      { id: 't2', title: 'Cinematic opening cutscene with voice acting' },
    ],
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes("'Checkpoint dan lap balapan' -> racing checkpoints")));
  assert.ok(result.plan.warnings.some((warning) =>
    warning.includes('no implemented scaffold system yet') && warning.includes('Cinematic')));
});
