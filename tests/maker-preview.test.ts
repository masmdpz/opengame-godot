// Batch 11 preview-before-generate: Maker preview packages, revision
// without starting over, OpenUI subset validation, and user model
// selection recording. Rendering itself is proven by host probes with a
// real Godot binary; these tests pin the contract shapes and the honest
// unavailable labeling when no binary is configured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchMakerTool } from '../gateway/maker-adapter.ts';
import {
  makerBriefContentHash,
  normalizeMakerModelSelection,
  planMakerBrief,
  type MakerBriefInput,
} from '../shared/maker-planner.ts';
import { validateOpenUiLang } from '../shared/openui-validator.ts';
import { makerTools } from '../shared/maker-tools.ts';
import { materializePreviewProject } from '../gateway/maker-preview.ts';
import { makerGenreChipData } from '../shared/maker-genres.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-maker-preview-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

async function pollPreview(workspace: string, previewId: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const { job } = await dispatchMakerTool('motion_maker_preview_status', { previewId }, workspace) as any;
    if (job.status === 'succeeded' || job.status === 'failed') return job;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('preview did not finish');
}

const MOBA_BRIEF: MakerBriefInput = {
  projectId: 'preview-moba',
  engine: 'godot',
  subtype: '3d',
  prompt: 'Game MOBA 5v5 arena tiga lane dengan hero, minion, turret, base, bot AI, minimap, skill dan gold',
  plannerModel: 'model-pilihan-user',
  assignments: { planner: 'model-a', coder: 'model-b' },
};

test('preview tools are registered beside the run tools', () => {
  assert.deepEqual(makerTools.map((tool) => tool.name), [
    'openmotion_maker_run',
    'openmotion_maker_preview',
    'openmotion_maker_preview_status',
    'openmotion_maker_job_status',
  ]);
});

test('preview package carries code samples, features, report and approval binding', async () => {
  await temporaryWorkspace(async (workspace) => {
    const started = await dispatchMakerTool('motion_maker_preview',
      { brief: MOBA_BRIEF, render: false }, workspace) as any;
    assert.match(started.previewId, /^mk_preview_[a-f0-9]{12}$/);
    const job = await pollPreview(workspace, started.previewId);
    assert.equal(job.status, 'succeeded', job.message);
    const pkg = job.result;
    assert.equal(pkg.revision, 1);
    assert.equal(pkg.parentPreviewId, null);
    assert.equal(pkg.content.genre.id, 'moba');
    assert.ok(pkg.content.features.length >= 8, 'feature list is populated');
    assert.ok(pkg.content.codeSamples.length >= 3, 'code samples present');
    const main = pkg.content.codeSamples.find((sample: any) => sample.path === 'scripts/main.gd');
    assert.ok(main && main.excerpt.length > 500 && main.totalBytes > main.excerpt.length);
    assert.equal(pkg.content.openUi.validation.ok, true);
    assert.deepEqual(pkg.content.modelSelection, {
      plannerModel: 'model-pilihan-user',
      assignments: [
        { role: 'planner', model: 'model-a' },
        { role: 'coder', model: 'model-b' },
      ],
    });
    assert.equal(pkg.approvalBinding.briefContentHash, makerBriefContentHash(MOBA_BRIEF));
    const planned = planMakerBrief(MOBA_BRIEF, {});
    assert.equal(planned.success, true);
    if (planned.success) assert.equal(pkg.approvalBinding.planContentHash, planned.plan.contentHash);
    assert.equal(pkg.render.status, 'not-requested');
    assert.equal(pkg.forma.status, 'not-configured');
    const kinds = pkg.artifacts.map((artifact: any) => artifact.kind);
    for (const kind of ['report', 'manifest', 'openui', 'sculta-program']) {
      assert.ok(kinds.includes(kind), `artifact ${kind}`);
    }
    for (const artifact of pkg.artifacts) {
      const info = await stat(artifact.path);
      assert.equal(info.size, artifact.bytes, artifact.path);
      assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
    }
    const report = await readFile(
      pkg.artifacts.find((artifact: any) => artifact.kind === 'report').path, 'utf8');
    assert.match(report, /Fitur yang akan tersedia/);
    assert.match(report, /model-pilihan-user/);
  });
});

test('preview revision retains context, bumps revision and reports the diff', async () => {
  await temporaryWorkspace(async (workspace) => {
    const started = await dispatchMakerTool('motion_maker_preview',
      { brief: MOBA_BRIEF, render: false }, workspace) as any;
    const first = await pollPreview(workspace, started.previewId);
    assert.equal(first.status, 'succeeded');

    const revised = await dispatchMakerTool('motion_maker_preview', {
      revise: {
        previewId: started.previewId,
        feedback: 'tambah mode ranked dan skin hero',
        patch: { features: ['ranked', 'skin'], projectId: 'tidak-boleh-ganti' },
      },
    }, workspace) as any;
    const job = await pollPreview(workspace, revised.previewId);
    assert.equal(job.status, 'succeeded', job.message);
    assert.equal(job.revision, 2);
    assert.equal(job.parentPreviewId, started.previewId);
    const pkg = job.result;
    // Context retained: same project, original prompt, model selection.
    assert.equal(pkg.projectId, 'preview-moba');
    assert.match(pkg.brief.prompt, /MOBA 5v5/);
    assert.match(pkg.brief.prompt, /\[Revisi preview\] tambah mode ranked/);
    assert.equal(pkg.content.modelSelection.plannerModel, 'model-pilihan-user');
    assert.ok(pkg.changes.some((change: string) => change.includes('patched features')));
    assert.ok(pkg.changes.some((change: string) => change.includes("patch field 'projectId' ignored")));
    assert.ok(pkg.diff && Array.isArray(pkg.diff.filesChanged));
    assert.notEqual(pkg.approvalBinding.briefContentHash, first.result.approvalBinding.briefContentHash);
  });
});

test('preview rejects ambiguous input and unknown revision parents', async () => {
  await temporaryWorkspace(async (workspace) => {
    await assert.rejects(
      dispatchMakerTool('motion_maker_preview', { brief: MOBA_BRIEF, revise: { previewId: 'mk_preview_000000000000', feedback: 'x' } }, workspace),
      /Exactly one of brief or revise/,
    );
    await assert.rejects(
      dispatchMakerTool('motion_maker_preview', { revise: { previewId: 'mk_preview_000000000000', feedback: 'x' } }, workspace),
      /NOT_FOUND/,
    );
    await assert.rejects(
      dispatchMakerTool('motion_maker_preview_status', { previewId: 'mk_preview_000000000000' }, workspace),
      /NOT_FOUND/,
    );
  });
});

test('render is labeled unavailable when no Godot binary is configured', async () => {
  const previous = process.env.OPENGAME_GODOT_BIN;
  process.env.OPENGAME_GODOT_BIN = '/nonexistent/godot-binary';
  try {
    await temporaryWorkspace(async (workspace) => {
      const started = await dispatchMakerTool('motion_maker_preview',
        { brief: { ...MOBA_BRIEF, projectId: 'preview-nobin' } }, workspace) as any;
      const job = await pollPreview(workspace, started.previewId);
      assert.equal(job.status, 'succeeded', job.message);
      assert.equal(job.result.render.status, 'unavailable');
      assert.match(job.result.render.detail, /No Godot binary/);
      assert.equal(job.result.video.status, 'unavailable');
      assert.ok(!job.result.artifacts.some((artifact: any) => artifact.kind === 'image'));
    });
  } finally {
    if (previous === undefined) delete process.env.OPENGAME_GODOT_BIN;
    else process.env.OPENGAME_GODOT_BIN = previous;
  }
});

test('model selection is normalized, recorded and bound into the plan hash', () => {
  assert.equal(normalizeMakerModelSelection({}), null);
  assert.deepEqual(
    normalizeMakerModelSelection({ plannerModel: { model: 'm1', provider: 'p1' }, assignments: [{ role: 'coder', model: 'm2' }] }),
    { plannerModel: 'm1', plannerProvider: 'p1', assignments: [{ role: 'coder', model: 'm2' }] },
  );
  assert.throws(() => normalizeMakerModelSelection({ plannerModel: 42 }), /plannerModel/);
  assert.throws(() => normalizeMakerModelSelection({ assignments: [{ role: 'coder' }] }), /assignments/);

  const without = planMakerBrief({ ...MOBA_BRIEF, plannerModel: undefined, assignments: undefined }, {});
  const withModel = planMakerBrief(MOBA_BRIEF, {});
  assert.equal(without.success && withModel.success, true);
  if (without.success && withModel.success) {
    assert.equal(without.plan.modelSelection, undefined);
    assert.equal(withModel.plan.modelSelection?.plannerModel, 'model-pilihan-user');
    assert.notEqual(without.plan.contentHash, withModel.plan.contentHash);
    assert.ok(withModel.plan.warnings.some((warning) => warning.includes('Model selection recorded')));
  }
  const malformed = planMakerBrief({ ...MOBA_BRIEF, plannerModel: { provider: 'p' } }, {});
  assert.equal(malformed.success, false);
  if (!malformed.success) assert.equal(malformed.error, 'INVALID_ARGUMENT');
});

test('openui validator accepts the allowlisted subset and rejects the rest', () => {
  const valid = validateOpenUiLang('title = Heading("Halo")\nroot = Card([title, Text("isi"), Badge("MOBA")])\n');
  assert.equal(valid.ok, true);
  if (valid.ok) assert.deepEqual(valid.components, ['Heading', 'Card', 'Text', 'Badge']);

  for (const source of [
    'root = Card([Evil("x")])',               // unknown component
    'root = Card([Text("a" + "b")])',        // operator
    'title = Heading("x")',                   // missing root
    'root = Text("x")',                       // root must be Card
    'root = Card([missing])',                 // undefined identifier
    'root = Card([Text(`tpl`)])',             // template string
    'root = Card([]); alert("x")',            // trailing garbage call
    'root = Card([Text("unterminated)])',     // unterminated string
  ]) {
    const result = validateOpenUiLang(source);
    assert.equal(result.ok, false, source);
  }
});


test('preview materialization carries vendor addon libraries and template fallbacks', async () => {
  const planned = planMakerBrief({
    projectId: 'preview-addon', prompt: 'game MOBA 5v5 arena dengan terrain voxel',
    engine: 'godot', subtype: '3d', terrain: 'terrain3d', voxel: 'procedural',
  } as never);
  assert.equal(planned.success, true);
  await temporaryWorkspace(async (directory) => {
    const { failures } = await materializePreviewProject(planned.plan!, directory);
    assert.deepEqual(failures, []);
    // Vendor .so copied exactly like generate's import_asset.
    const so = await stat(path.join(directory, 'addons/terrain_3d/bin/libterrain.android.release.arm64.so'));
    assert.ok(so.size > 1_000_000);
    await stat(path.join(directory, 'addons/terrain_3d/terrain.gdextension'));
    // apply_template fallback materialized at its target path.
    const fallback = await readFile(path.join(directory, 'scripts/voxel_terrain_fallback.gd'), 'utf8');
    assert.ok(fallback.length > 100);
    await stat(path.join(directory, 'scripts/addon_world.gd'));
  });
});

test('preview materialization failures are reported, never hidden', async () => {
  const planned = planMakerBrief({
    projectId: 'preview-broken', prompt: 'game MOBA 5v5 arena',
    engine: 'godot', subtype: '3d', terrain: 'terrain3d',
  } as never);
  assert.equal(planned.success, true);
  const plan = JSON.parse(JSON.stringify(planned.plan!));
  const importStep = plan.steps.find((step: any) => step.tool === 'motion_godot_import_asset');
  importStep.args.sourcePath = 'vendor:terrain3d/does-not-exist.so';
  plan.steps.push({
    tool: 'motion_godot_apply_template', taskId: 'broken',
    args: { template: 'not-a-template', targetPath: 'scripts/nope.gd' },
  });
  await temporaryWorkspace(async (directory) => {
    const { failures } = await materializePreviewProject(plan, directory);
    assert.equal(failures.length, 2);
    assert.match(failures.join('\n'), /could not be copied/);
    assert.match(failures.join('\n'), /not in the allowlisted catalogue/);
  });
});

test('genre chip data labels non-core genres honestly', () => {
  const chips = makerGenreChipData();
  const core = chips.filter((chip) => chip.core);
  const nonCore = chips.filter((chip) => !chip.core);
  assert.ok(core.length >= 25);
  assert.ok(nonCore.length >= 5);
  for (const chip of nonCore) {
    assert.match(chip.statusLabel, /belum ada core sendiri/);
    assert.match(chip.statusLabel, /bukan game/);
  }
});

test('preview materialization rejects sha-mismatched assets and keeps capture autoload', async () => {
  const planned = planMakerBrief({
    projectId: 'preview-sha', prompt: 'game MOBA 5v5 arena', engine: 'godot',
    subtype: '3d', terrain: 'terrain3d',
    files: [{
      path: 'project.godot',
      content: 'config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n[physics]\n3d/physics_engine="Godot Physics"\n',
    }],
  } as never);
  assert.equal(planned.success, true);
  const plan = JSON.parse(JSON.stringify(planned.plan!));
  const importStep = plan.steps.find((step: any) => step.tool === 'motion_godot_import_asset');
  importStep.args.sha256 = '0'.repeat(64);
  await temporaryWorkspace(async (directory) => {
    const { failures } = await materializePreviewProject(plan, directory);
    assert.ok(failures.some((failure) => failure.includes('sha256 does not match')));
    const projectText = await readFile(path.join(directory, 'project.godot'), 'utf8');
    assert.match(projectText, /MakerPreviewCapture/);
    assert.match(projectText, /Godot Physics/, 'brief physics setting kept');
  });
});
