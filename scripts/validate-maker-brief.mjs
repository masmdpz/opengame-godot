// Validate a Maker brief with real Godot: materialize the planned
// project, --import (parses every script/resource), boot the main
// scene headless, and write a structured validation.json report.
// Always exits 0 when a report was written so the artifact uploads
// even on failure; the backend repair loop reads the report.
// Usage: bun scripts/validate-maker-brief.mjs <brief.json> <out-dir>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { planMakerBrief } from '../shared/maker-planner.ts';
import { plannedWriteFiles } from '../shared/maker-preview.ts';
import { buildGodotSceneText, godotStarterProjectText } from '../godot-projects.ts';

const [briefPath, outDir] = process.argv.slice(2);
if (!briefPath || !outDir) {
  console.error('Usage: bun scripts/validate-maker-brief.mjs <brief.json> <out-dir>');
  process.exit(2);
}
await mkdir(outDir, { recursive: true });
const report = { ok: false, stage: 'plan', errors: [], warnings: [], systems: [], summary: null, frames: 1800 };
async function finish() {
  await writeFile(path.join(outDir, 'validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}
function parseErrors(output, stage) {
  const errors = [];
  const seen = new Set();
  let pending = null;
  let currentSystem = null;
  for (const line of String(output).split(/\r?\n/)) {
    const probe = line.match(/AUTHORED_PROBE (\{.*\})/);
    if (probe) {
      try {
        const data = JSON.parse(probe[1]);
        if (data.status === 'setup_begin') currentSystem = data.path;
        if (data.status === 'setup_ok') currentSystem = null;
        if (data.path) {
          const sys = report.systems.find(x => x.path === data.path)
            || { path: data.path, sectionId: data.sectionId || null };
          Object.assign(sys, { status: data.status, reason: data.reason || null,
            probe: data.probe || null });
          if (!report.systems.includes(sys)) report.systems.push(sys);
        }
        if (data.status === 'summary') report.summary = data;
      } catch (_) {}
      continue;
    }
    const at = line.match(/at:.*\(res:\/\/([^\s:]+):(\d+)\)/);
    if (at && pending) {
      pending.file = at[1]; pending.line = Number(at[2]);
      const key = pending.message + pending.file + pending.line;
      if (!seen.has(key)) { seen.add(key); errors.push(pending); }
      pending = null;
      continue;
    }
    if (/SCRIPT ERROR|Parse Error|Failed loading resource|Invalid call|Invalid set index|Node not found|^ERROR:/.test(line)) {
      if (pending) {
        const key = pending.message + (pending.file || '');
        if (!seen.has(key)) { seen.add(key); errors.push(pending); }
      }
      const inline = line.match(/res:\/\/([^\s:]+):(\d+)/);
      pending = { stage, message: line.trim().slice(0, 500),
        file: inline ? inline[1] : currentSystem,
        line: inline ? Number(inline[2]) : null };
    }
  }
  if (pending) errors.push(pending);
  return errors;
}
function run(cmd, args, timeoutMs) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: out + String(e) }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

let brief;
try {
  brief = JSON.parse(await readFile(briefPath, 'utf8'));
} catch (e) {
  report.errors.push({ stage: 'plan', message: 'Brief tidak terbaca: ' + e.message });
  await finish();
}
const planned = planMakerBrief(brief);
if (!planned || planned.success === false) {
  report.errors.push({ stage: 'plan',
    message: planned?.message || 'Planner menolak brief.' });
  await finish();
}
const plan = planned.plan;
report.warnings = plan.warnings || [];
const projectDir = path.resolve('.validate-workspace');
await mkdir(projectDir, { recursive: true });
const createStep = plan.steps.find(step => step.tool === 'motion_godot_create_project');
const displayName = typeof createStep?.args.displayName === 'string'
  ? createStep.args.displayName : plan.title;
const sceneSteps = plan.steps.filter(step => step.tool === 'motion_godot_build_scene'
  || step.tool === 'motion_godot_build_scene_3d');
const mainScene = typeof sceneSteps[0]?.args.scenePath === 'string'
  ? sceneSteps[0].args.scenePath : 'main.tscn';
const projectText = godotStarterProjectText(displayName)
  .replace('run/main_scene="res://main.tscn"', `run/main_scene="res://${mainScene}"`);
await writeFile(path.join(projectDir, 'project.godot'), projectText);
for (const file of plannedWriteFiles(plan)) {
  if (typeof file.content !== 'string') continue;
  const dest = path.join(projectDir, file.path);
  if (!dest.startsWith(projectDir + path.sep)) continue;
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, file.content);
}
// Apply-template steps (e.g. terrain/voxel procedural fallbacks the
// planner installs) must materialize too, or scene nodes referencing
// the installed script fail to load during boot validation.
for (const step of plan.steps.filter(step => step.tool === 'motion_godot_apply_template')) {
  const template = String(step.args.template || '').replace(/\.(gd|gdshader)$/, '');
  const targetPath = typeof step.args.targetPath === 'string' && step.args.targetPath
    ? step.args.targetPath : `scripts/${template}.gd`;
  if (!/^[A-Za-z0-9_./-]+\.(gd|gdshader)$/.test(targetPath) || targetPath.split('/').includes('..')) continue;
  const ext = targetPath.endsWith('.gdshader') ? '.gdshader' : '.gd';
  try {
    const content = await readFile(new URL(`../godot-templates/${template}${ext}`, import.meta.url), 'utf8');
    const dest = path.join(projectDir, targetPath);
    if (!dest.startsWith(projectDir + path.sep)) continue;
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, content);
  } catch (e) {
    report.errors.push({ stage: 'plan', message: `Template '${template}' tidak terbaca: ${e.message}` });
  }
}
for (const step of sceneSteps) {
  const scene = buildGodotSceneText(step.args,
    step.tool === 'motion_godot_build_scene_3d' ? '3d' : '2d');
  const dest = path.join(projectDir, scene.scenePath);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, scene.content);
}
const godot = process.env.OPENGAME_GODOT_BIN || 'godot';
report.stage = 'import';
const imp = await run(godot, ['--headless', '--path', projectDir, '--import'], 180000);
report.errors.push(...parseErrors(imp.out, 'import'));
if (imp.code !== 0 && !report.errors.length) {
  report.errors.push({ stage: 'import', message: 'Godot import exit ' + imp.code + ': ' + imp.out.slice(-800) });
}
if (!report.errors.length) {
  report.stage = 'boot';
  const boot = await run(godot,
    ['--headless', '--path', projectDir, '--quit-after', '1800', '--fixed-fps', '60'], 180000);
  report.errors.push(...parseErrors(boot.out, 'boot'));
  if (boot.code !== 0 && !report.errors.length) {
    report.errors.push({ stage: 'boot', message: 'Godot boot exit ' + boot.code + ': ' + boot.out.slice(-800) });
  }
}
const failedSystems = report.systems.filter(x => x.status === 'failed' || x.status === 'setup_begin' || x.status === 'no_setup');
for (const sys of failedSystems) {
  report.errors.push({ stage: 'boot', file: sys.path, line: null,
    message: 'Sistem authored gagal: ' + (sys.reason || sys.status) });
}
const authoredExpected = (brief.files || []).filter(file =>
  typeof file?.content === 'string' && /^scripts\/authored\/.*\.gd$/.test(file.path || '')).length;
if (authoredExpected > 0 && !report.summary) {
  report.errors.push({ stage: 'boot', file: 'scripts/authored_loader.gd', line: null,
    message: 'Authored loader tidak melaporkan AUTHORED_PROBE summary; sistem authored belum terbukti jalan.' });
}
report.ok = report.errors.length === 0
  && (!report.summary || report.summary.setup_ok >= report.summary.expected);
report.stage = report.ok ? 'passed' : report.stage;
await finish();
