// Maker preview jobs (Batch 11 preview-before-generate).
//
// A preview is what the user reviews BEFORE approving generation: code
// samples from the scaffold that will be written, a real rendered image
// and short video of the planned scene, the feature list, and a full
// report. Previewing never creates or mutates a project and never
// approves anything: the planned project is materialized in a throwaway
// temp directory, captured with the configured Godot binary, and deleted.
// Artifacts land in <workspace>/maker-previews/<previewId>/ so the OASIS
// backend can fetch them; the package carries the brief/plan content
// hashes so approval can bind to exactly what was previewed.
//
// Revision: motion_maker_preview with revise { previewId, feedback,
// patch? } re-plans from the retained parent brief (context preserved),
// bumps the preview revision, and reports what changed. It does not
// start over from an empty brief.
//
// Host honesty: rendering needs a Godot binary (OPENGAME_GODOT_BIN/PATH)
// and, for real pixels on Linux, Xvfb + OpenGL; without them the render
// status says so instead of faking an image. Video needs ffmpeg;
// without it the frame sequence is delivered and labeled frames-only.
// Sculta geometry runs only when a sculta WASM install is configured
// (OPENGAME_SCULTA_HOME or an installed sculta-3d package; GPL-3.0, not
// bundled). Forma runs only when OPENGAME_FORMA_WORKER_URL is configured.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  makerBriefContentHash,
  normalizeMakerModelSelection,
  planMakerBrief,
  type MakerBriefInput,
  type MakerExecutionPlan,
} from '../shared/maker-planner.ts';
import {
  applyPreviewRevision,
  buildMakerPreviewContent,
  diffPreviewContent,
  previewReportMarkdown,
  type MakerPreviewContent,
} from '../shared/maker-preview.ts';
import { buildGodotSceneText, godotStarterProjectText, resolveGodotBinary } from '../godot-projects.ts';
import { findGodotTemplate, godotTemplateTargetPath } from '../shared/godot-templates.ts';
import type { MakerPhysicsChoice } from '../shared/maker-physics-nav.ts';
import { MakerAdapterError } from './maker-adapter.ts';

export type MakerPreviewInput = {
  brief?: MakerBriefInput;
  revise?: { previewId?: string; feedback?: string; patch?: Record<string, unknown> };
  plannerModel?: unknown;
  assignments?: unknown;
  /** Render image/video with Godot when available (default true). */
  render?: boolean;
  /** Frames to capture for the video (default 36, 6..120). */
  frames?: number;
  timeoutMs?: number;
};

export type MakerPreviewArtifact = {
  kind: 'image' | 'video' | 'frame' | 'geometry-glb' | 'geometry-image' | 'report' | 'manifest' | 'openui' | 'sculta-program';
  /** Absolute path on the OpenGame host. */
  path: string;
  bytes: number;
  sha256: string;
  width?: number;
  height?: number;
};

export type MakerPreviewStageStatus = { status: string; detail: string };

export type MakerPreviewPackage = {
  previewId: string;
  revision: number;
  parentPreviewId: string | null;
  projectId: string;
  /** The exact brief this preview was built from (revised brief on revision). */
  brief: MakerBriefInput;
  /** Approval binding: send brief + approval.contentHash to maker_run. */
  approvalBinding: { briefContentHash: string; planContentHash: string; planId: string };
  content: MakerPreviewContent;
  render: MakerPreviewStageStatus;
  video: MakerPreviewStageStatus & { frames: number; fps: number };
  geometry: MakerPreviewStageStatus;
  forma: MakerPreviewStageStatus;
  skills: MakerPreviewStageStatus;
  artifacts: MakerPreviewArtifact[];
  feedback: string | null;
  changes: string[];
  diff: ReturnType<typeof diffPreviewContent> | null;
};

export type MakerPreviewJob = {
  id: string;
  kind: 'preview';
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  progress: number;
  step: string;
  message: string;
  revision: number;
  parentPreviewId: string | null;
  result: MakerPreviewPackage | null;
  error: { error: string; message: string } | null;
  updatedAt: string;
};

type PreviewRecord = {
  job: MakerPreviewJob;
  workspace: string;
  brief: MakerBriefInput;
  plan: MakerExecutionPlan;
  content: MakerPreviewContent;
  feedback: string | null;
  changes: string[];
  parentContent: MakerPreviewContent | null;
  render: boolean;
  frames: number;
  timeoutMs: number;
  finishedAt: number | null;
};

const previews = new Map<string, PreviewRecord>();
let previewQueue: Promise<void> = Promise.resolve();
const PREVIEW_TERMINAL_TTL_MS = 60 * 60_000;
const DEFAULT_TIMEOUT_MS = 240_000;
const CAPTURE_FPS = 12;

function fail(error: 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'LIMIT_EXCEEDED', status: number, message: string): MakerAdapterError {
  return new MakerAdapterError(error, status, message);
}

function touch(job: MakerPreviewJob): void {
  job.updatedAt = new Date().toISOString();
}

function prunePreviews(now: number = Date.now()): void {
  for (const [id, record] of previews) {
    if ((record.job.status === 'succeeded' || record.job.status === 'failed')
      && record.finishedAt !== null && now - record.finishedAt > PREVIEW_TERMINAL_TTL_MS) {
      previews.delete(id);
    }
  }
}

async function executable(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findOnPath(name: string): Promise<string | null> {
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    const candidate = path.join(directory, name);
    if (await executable(candidate)) return candidate;
  }
  return null;
}

function runCommand(
  command: string,
  args: string[],
  options: { cwd?: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs);
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-65_536); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-65_536); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/** PNG dimensions from the IHDR chunk, or null when not a PNG. */
export function pngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function artifactOf(
  kind: MakerPreviewArtifact['kind'],
  filePath: string,
): Promise<MakerPreviewArtifact | null> {
  try {
    const bytes = await readFile(filePath);
    const dims = kind === 'image' || kind === 'frame' || kind === 'geometry-image'
      ? pngDimensions(bytes)
      : null;
    return {
      kind,
      path: filePath,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      ...(dims ? { width: dims.width, height: dims.height } : {}),
    };
  } catch {
    return null;
  }
}

const CAPTURE_SCRIPT = `extends Node
# Maker preview capture (injected into the throwaway preview copy only;
# never written into a generated project). Captures viewport frames of
# the autostarted game, then quits.
var _out_dir := ""
var _frames_wanted := 36
var _every := 3
var _warmup := 45
var _tick := 0
var _saved := 0

func _ready() -> void:
\tfor arg in OS.get_cmdline_user_args():
\t\tif arg.begins_with("--preview-out="):
\t\t\t_out_dir = arg.trim_prefix("--preview-out=")
\t\telif arg.begins_with("--preview-frames="):
\t\t\t_frames_wanted = maxi(1, int(arg.trim_prefix("--preview-frames=")))
\t\telif arg.begins_with("--preview-every="):
\t\t\t_every = maxi(1, int(arg.trim_prefix("--preview-every=")))
\tif _out_dir == "":
\t\tget_tree().quit(2)
\t\treturn
\tDirAccess.make_dir_recursive_absolute(_out_dir)

func _process(_delta: float) -> void:
\t_tick += 1
\tif _tick <= _warmup:
\t\treturn
\tif (_tick - _warmup) % _every != 0:
\t\treturn
\tawait RenderingServer.frame_post_draw
\tvar image := get_viewport().get_texture().get_image()
\tif image == null or image.is_empty():
\t\treturn
\tvar file := _out_dir.path_join("frame-%03d.png" % _saved)
\tif image.save_png(file) == OK:
\t\t_saved += 1
\tif _saved >= _frames_wanted:
\t\tprint("MAKER_PREVIEW_FRAMES ", _saved)
\t\tget_tree().quit(0)
`;

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR_ADDONS_DIRECTORY = path.join(REPO_ROOT, 'vendor', 'godot-addons');
const GODOT_TEMPLATES_DIRECTORY = path.join(REPO_ROOT, 'godot-templates');

/**
 * Materialize the planned project into a throwaway directory, mirroring
 * generate: write_files, import_asset (including vendor: bundled addon
 * libraries resolved only inside vendor/godot-addons, same allowlist as
 * godot-projects import_asset), apply_template fallback installs, and
 * build_scene steps, in plan order. Anything that cannot be materialized
 * is returned in `failures` so the render status can say the preview is
 * partial/failed instead of claiming a plain rendered image of a project
 * that does not match what generate would write.
 */
export async function materializePreviewProject(
  plan: MakerExecutionPlan,
  directory: string,
): Promise<{ mainScene: string; warnings: string[]; failures: string[] }> {
  const warnings: string[] = [];
  const failures: string[] = [];
  const createStep = plan.steps.find((step) => step.tool === 'motion_godot_create_project');
  const displayName = typeof createStep?.args.displayName === 'string'
    ? createStep.args.displayName
    : plan.title;
  const physics = createStep?.args.physicsEngine;
  const sceneSteps = plan.steps.filter((step) => step.tool === 'motion_godot_build_scene'
    || step.tool === 'motion_godot_build_scene_3d');
  let mainScene = 'main.tscn';
  if (sceneSteps.length && typeof sceneSteps[0].args.scenePath === 'string') {
    mainScene = sceneSteps[0].args.scenePath;
  }
  let projectText = godotStarterProjectText(
    displayName,
    physics === 'godot' || physics === 'off' ? physics as MakerPhysicsChoice : 'jolt',
  );
  projectText = projectText.replace('run/main_scene="res://main.tscn"', `run/main_scene="res://${mainScene}"`);
  projectText += '\n[autoload]\n\nMakerPreviewCapture="*res://preview_capture.gd"\n';
  await writeFile(path.join(directory, 'project.godot'), projectText, 'utf8');
  await writeFile(path.join(directory, 'preview_capture.gd'), CAPTURE_SCRIPT, 'utf8');

  const targetInside = (relative: string): string | null => {
    const target = path.join(directory, relative);
    return target.startsWith(directory + path.sep) ? target : null;
  };

  for (const step of plan.steps) {
    if (step.tool === 'motion_godot_write_files') {
      const list = Array.isArray(step.args.files) ? step.args.files : [];
      for (const entry of list as Array<{ path?: unknown; content?: unknown }>) {
        if (typeof entry?.path !== 'string' || typeof entry?.content !== 'string') continue;
        const target = targetInside(entry.path);
        if (!target) {
          failures.push(`Planned file '${entry.path}' escapes the preview directory; not materialized.`);
          continue;
        }
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, entry.content, 'utf8');
      }
    } else if (step.tool === 'motion_godot_import_asset') {
      const sourcePath = step.args.sourcePath;
      const targetPath = step.args.targetPath;
      if (typeof sourcePath !== 'string' || typeof targetPath !== 'string') {
        failures.push('An import_asset step has no sourcePath/targetPath; not materialized in preview.');
        continue;
      }
      const target = targetInside(targetPath);
      if (!target) {
        failures.push(`Asset '${targetPath}' escapes the preview directory; not materialized.`);
        continue;
      }
      let source = sourcePath;
      if (sourcePath.startsWith('vendor:')) {
        // Bundled addon library: resolve only inside vendor/godot-addons,
        // exactly like generate, so preview carries the same .so files.
        source = path.resolve(VENDOR_ADDONS_DIRECTORY, sourcePath.slice('vendor:'.length));
        if (!source.startsWith(VENDOR_ADDONS_DIRECTORY + path.sep)) {
          failures.push(`Vendor addon asset '${sourcePath}' escapes the bundled addons directory; not materialized.`);
          continue;
        }
      }
      // Generate binds import steps to sha256; preview must check the
      // same binding or it can render different bytes than the plan
      // the user approves (e.g. a vendor library swapped on the host).
      if (typeof step.args.sha256 === 'string' && step.args.sha256) {
        try {
          const digest = createHash('sha256').update(await readFile(source)).digest('hex');
          if (digest !== step.args.sha256.toLowerCase()) {
            failures.push(`Asset '${targetPath}' sha256 does not match the plan binding; not materialized in preview.`);
            continue;
          }
        } catch {
          failures.push(`Asset '${targetPath}' could not be copied into the preview (source '${sourcePath}' unavailable on this host); the preview does not represent the generated project.`);
          continue;
        }
      }
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(source, target);
      } catch {
        failures.push(`Asset '${targetPath}' could not be copied into the preview (source '${sourcePath}' unavailable on this host); the preview does not represent the generated project.`);
      }
    } else if (step.tool === 'motion_godot_apply_template') {
      const template = findGodotTemplate(step.args.template);
      if (!template) {
        failures.push(`Template '${String(step.args.template)}' is not in the allowlisted catalogue; fallback not materialized in preview.`);
        continue;
      }
      const relative = typeof step.args.targetPath === 'string' && step.args.targetPath
        ? step.args.targetPath
        : godotTemplateTargetPath(template);
      const target = targetInside(relative);
      if (!target) {
        failures.push(`Template target '${relative}' escapes the preview directory; not materialized.`);
        continue;
      }
      try {
        const content = await readFile(path.join(GODOT_TEMPLATES_DIRECTORY, template.file), 'utf8');
        if (!content) throw new Error('empty template');
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
      } catch {
        failures.push(`Template '${template.name}' (${template.file}) could not be materialized into the preview at '${relative}'; the preview does not represent the generated project.`);
      }
    }
  }
  // A brief-authored project.godot in write_files overwrites the
  // starter text above, including the preview capture autoload; the
  // render would then capture nothing and report a misleading failure.
  // Keep the brief's settings (physics, main scene) and re-attach only
  // the capture autoload.
  const authoredProject = plan.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => (Array.isArray(step.args.files) ? step.args.files : []) as Array<{ path?: unknown; content?: unknown }>)
    .find((entry) => entry?.path === 'project.godot' && typeof entry.content === 'string');
  if (authoredProject) {
    let text = authoredProject.content as string;
    const mainMatch = text.match(/run\/main_scene\s*=\s*"res:\/\/([^"]+)"/);
    if (mainMatch) mainScene = mainMatch[1];
    if (!text.includes('MakerPreviewCapture')) {
      const entry = 'MakerPreviewCapture="*res://preview_capture.gd"';
      text = /^\[autoload\]\s*$/m.test(text)
        ? text.replace(/^\[autoload\]\s*$/m, `[autoload]\n\n${entry}`)
        : `${text.replace(/\s+$/, '')}\n\n[autoload]\n\n${entry}\n`;
      await writeFile(path.join(directory, 'project.godot'), text, 'utf8');
    }
  }
  for (const step of sceneSteps) {
    try {
      const scene = buildGodotSceneText(
        step.args,
        step.tool === 'motion_godot_build_scene_3d' ? '3d' : '2d',
      );
      const target = targetInside(scene.scenePath);
      if (!target) {
        failures.push(`Scene '${scene.scenePath}' escapes the preview directory; not materialized.`);
        continue;
      }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, scene.content, 'utf8');
    } catch (error) {
      failures.push(`Scene step could not be materialized for preview: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { mainScene, warnings, failures };
}

async function renderPreview(
  record: PreviewRecord,
  artifactDir: string,
): Promise<{
  render: MakerPreviewStageStatus;
  video: MakerPreviewStageStatus & { frames: number; fps: number };
  artifacts: MakerPreviewArtifact[];
}> {
  const artifacts: MakerPreviewArtifact[] = [];
  const noVideo = (detail: string) => ({ status: 'unavailable', detail, frames: 0, fps: CAPTURE_FPS });
  if (!record.render) {
    return {
      render: { status: 'not-requested', detail: 'Render was disabled for this preview (render:false).' },
      video: noVideo('Render was disabled for this preview.'),
      artifacts,
    };
  }
  if (record.plan.engine !== 'godot') {
    return {
      render: { status: 'unsupported', detail: 'Web briefs are previewed as plan/code/features only; Godot scene capture does not apply.' },
      video: noVideo('Web brief: no Godot frame sequence.'),
      artifacts,
    };
  }
  const binary = await resolveGodotBinary();
  if ('error' in binary) {
    return {
      render: { status: 'unavailable', detail: `No Godot binary on this host (${binary.error}); preview image/video need a Godot-capable host (VM/PC), not Termux alone.` },
      video: noVideo('No Godot binary on this host.'),
      artifacts,
    };
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'opengame-maker-preview-'));
  const projectDir = path.join(tempRoot, 'project');
  const framesDir = path.join(artifactDir, 'frames');
  try {
    await mkdir(projectDir, { recursive: true });
    await mkdir(framesDir, { recursive: true });
    let materialized: Awaited<ReturnType<typeof materializePreviewProject>>;
    try {
      materialized = await materializePreviewProject(record.plan, projectDir);
    } catch (error) {
      return {
        render: {
          status: 'failed',
          detail: `Preview project could not be materialized: ${error instanceof Error ? error.message : String(error)}`.slice(0, 800),
        },
        video: noVideo('Preview materialization failed.'),
        artifacts,
      };
    }
    const { warnings, failures } = materialized;
    const deadline = Date.now() + record.timeoutMs;
    const remaining = () => Math.max(5_000, deadline - Date.now());

    const imported = await runCommand(binary.path,
      ['--headless', '--path', projectDir, '--import'],
      { timeoutMs: Math.min(120_000, remaining()) });

    const xvfb = process.platform === 'linux' ? await findOnPath('xvfb-run') : null;
    const godotArgs = [
      '--path', projectDir,
      '--resolution', '960x540',
      '--rendering-driver', 'opengl3',
      '--', '--maker-autostart',
      `--preview-out=${framesDir}`,
      `--preview-frames=${record.frames}`,
      '--preview-every=3',
    ];
    const capture = xvfb
      ? await runCommand(xvfb, ['-a', '-s', '-screen 0 1280x720x24', binary.path, ...godotArgs],
          { timeoutMs: remaining() })
      : await runCommand(binary.path, ['--headless', ...godotArgs], { timeoutMs: remaining() });

    const frameNames = (await readdir(framesDir).catch(() => [] as string[]))
      .filter((name) => /^frame-\d+\.png$/.test(name))
      .sort();
    if (!frameNames.length) {
      const tail = `${capture.stdout}\n${capture.stderr}`.trim().split('\n').slice(-6).join(' | ');
      return {
        render: {
          status: 'failed',
          detail: `Godot capture produced no frames (exit ${capture.code}${capture.timedOut ? ', timed out' : ''}, import exit ${imported.code}). ${failures.length ? `Materialization failures: ${failures.join(' ')} ` : ''}${tail}`.slice(0, 800),
        },
        video: noVideo('No frames were captured.'),
        artifacts,
      };
    }

    // Representative still: the middle frame (gameplay, past menus).
    const stillName = frameNames[Math.floor(frameNames.length / 2)];
    const stillPath = path.join(artifactDir, 'preview.png');
    await copyFile(path.join(framesDir, stillName), stillPath);
    const still = await artifactOf('image', stillPath);
    if (still) artifacts.push(still);
    for (const name of frameNames) {
      const frame = await artifactOf('frame', path.join(framesDir, name));
      if (frame) artifacts.push(frame);
    }
    // Frames from an incompletely materialized project are not a plain
    // 'rendered' preview of the generated game: label them partial and
    // name what is missing.
    const render: MakerPreviewStageStatus = {
      status: failures.length
        ? (xvfb ? 'rendered-partial' : 'rendered-headless-partial')
        : (xvfb ? 'rendered' : 'rendered-headless'),
      detail: `Godot ${binary.name} captured ${frameNames.length} frames at ${still?.width ?? '?'}x${still?.height ?? '?'} `
        + `(${xvfb ? 'Xvfb + OpenGL' : 'headless; pixels may be blank on dummy rendering'})`
        + (failures.length ? `; PARTIAL preview, materialization failures: ${failures.join(' ')}` : '')
        + (warnings.length ? `; ${warnings.join(' ')}` : ''),
    };

    const ffmpeg = await findOnPath('ffmpeg');
    if (!ffmpeg) {
      return {
        render,
        video: {
          status: 'frames-only',
          detail: `ffmpeg is not available on this host; the ${frameNames.length}-frame PNG sequence is delivered instead of an encoded video.`,
          frames: frameNames.length,
          fps: CAPTURE_FPS,
        },
        artifacts,
      };
    }
    const videoPath = path.join(artifactDir, 'preview.mp4');
    const encoded = await runCommand(ffmpeg, [
      '-y', '-framerate', String(CAPTURE_FPS),
      '-i', path.join(framesDir, 'frame-%03d.png'),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      videoPath,
    ], { timeoutMs: Math.min(120_000, remaining()) });
    const videoArtifact = encoded.code === 0 ? await artifactOf('video', videoPath) : null;
    if (!videoArtifact) {
      return {
        render,
        video: {
          status: 'frames-only',
          detail: `ffmpeg encoding failed (exit ${encoded.code}); the ${frameNames.length}-frame PNG sequence is delivered instead.`,
          frames: frameNames.length,
          fps: CAPTURE_FPS,
        },
        artifacts,
      };
    }
    artifacts.push(videoArtifact);
    return {
      render,
      video: {
        status: 'encoded',
        detail: `preview.mp4 encoded from ${frameNames.length} Godot frames at ${CAPTURE_FPS} fps (${(frameNames.length / CAPTURE_FPS).toFixed(1)}s, H.264).`,
        frames: frameNames.length,
        fps: CAPTURE_FPS,
      },
      artifacts,
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

/** Resolve a sculta WASM install: env home, env lib+wasm, or npm package. */
async function resolveSculta(): Promise<{ libPath: string; wasmPath: string; source: string } | { error: string }> {
  const home = process.env.OPENGAME_SCULTA_HOME?.trim();
  if (home) {
    const libPath = path.join(home, 'lib', 'index.mjs');
    const wasmPath = path.join(home, 'wasm', 'sculta.wasm');
    if (await executable(libPath).catch(() => false) || await stat(libPath).then((s) => s.isFile()).catch(() => false)) {
      if (await stat(wasmPath).then((s) => s.isFile()).catch(() => false)) {
        return { libPath, wasmPath, source: `OPENGAME_SCULTA_HOME=${home}` };
      }
    }
    return { error: `OPENGAME_SCULTA_HOME=${home} does not contain lib/index.mjs + wasm/sculta.wasm` };
  }
  const lib = process.env.OPENGAME_SCULTA_LIB?.trim();
  const wasm = process.env.OPENGAME_SCULTA_WASM?.trim();
  if (lib && wasm) return { libPath: lib, wasmPath: wasm, source: 'OPENGAME_SCULTA_LIB/WASM' };
  try {
    const resolved = import.meta.resolve('sculta-3d');
    const libPath = fileURLToPath(resolved);
    const wasmPath = path.join(path.dirname(libPath), '..', 'wasm', 'sculta.wasm');
    if (await stat(wasmPath).then((s) => s.isFile()).catch(() => false)) {
      return { libPath, wasmPath, source: 'installed sculta-3d package' };
    }
  } catch {
    // Not installed: labeled unavailable below.
  }
  return {
    error: 'sculta WASM is not configured on this host (set OPENGAME_SCULTA_HOME to a sculta-3d install or install the sculta-3d npm package; GPL-3.0, not bundled with OpenGame)',
  };
}

async function runScultaGeometry(
  record: PreviewRecord,
  artifactDir: string,
): Promise<{ geometry: MakerPreviewStageStatus; artifacts: MakerPreviewArtifact[] }> {
  const artifacts: MakerPreviewArtifact[] = [];
  const programPath = path.join(artifactDir, 'sculta.pipe');
  await writeFile(programPath, `${record.content.sculta.program}\n`, 'utf8');
  const programArtifact = await artifactOf('sculta-program', programPath);
  if (programArtifact) artifacts.push(programArtifact);

  const resolved = await resolveSculta();
  if ('error' in resolved) {
    return {
      geometry: { status: 'unavailable', detail: `${resolved.error}. The Sculta-Pipe program is included in the package for a configured host.` },
      artifacts,
    };
  }
  try {
    const module = await import(pathToFileURL(resolved.libPath).href) as {
      loadSculta: (wasm: string) => Promise<{ createSession: () => any }>;
    };
    const engine = await module.loadSculta(resolved.wasmPath);
    const session = engine.createSession();
    const observation = session.eval(record.content.sculta.program);
    if (observation?.ok === false) {
      return {
        geometry: { status: 'failed', detail: `sculta eval rejected the preview program: ${JSON.stringify(observation).slice(0, 400)}` },
        artifacts,
      };
    }
    const glb = session.exportSceneBytes('glb') as Uint8Array;
    const png = session.exportScenePngBytes(512, 'iso') as Uint8Array;
    const glbPath = path.join(artifactDir, 'geometry.glb');
    const pngPath = path.join(artifactDir, 'geometry.png');
    await writeFile(glbPath, glb);
    await writeFile(pngPath, png);
    for (const [kind, file] of [['geometry-glb', glbPath], ['geometry-image', pngPath]] as const) {
      const artifact = await artifactOf(kind, file);
      if (artifact) artifacts.push(artifact);
    }
    const parts = observation?.parts ? Object.keys(observation.parts) : [];
    const watertight = parts.length > 0
      && parts.every((part) => observation.parts[part]?.watertight === true);
    return {
      geometry: {
        status: 'generated',
        detail: `sculta WASM (${resolved.source}) generated ${record.content.sculta.part} geometry: `
          + `${parts.length} parts (${parts.join(', ')}), watertight=${watertight}, GLB ${glb.length} bytes + 512px iso PNG. `
          + record.content.sculta.purpose,
      },
      artifacts,
    };
  } catch (error) {
    return {
      geometry: {
        status: 'failed',
        detail: `sculta WASM execution failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
      },
      artifacts,
    };
  }
}

async function runFormaWorker(
  record: PreviewRecord,
): Promise<MakerPreviewStageStatus> {
  const url = process.env.OPENGAME_FORMA_WORKER_URL?.trim();
  if (!url) {
    return {
      status: 'not-configured',
      detail: 'Forma/HF worker is not configured on this host (OPENGAME_FORMA_WORKER_URL unset); no procedural-3D worker call was made. The worker package runs outside OpenGame (PC/VM/Docker), not on the phone.',
    };
  }
  try {
    const token = process.env.OPENGAME_FORMA_WORKER_TOKEN?.trim();
    const response = await fetch(`${url.replace(/\/$/, '')}/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        kind: 'maker-preview-prop',
        prompt: record.brief.prompt,
        genre: record.content.genre?.id ?? null,
        projectId: record.plan.projectId,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = (await response.text()).slice(0, 500);
    return response.ok
      ? { status: 'responded', detail: `Forma worker answered HTTP ${response.status}: ${text}` }
      : { status: 'failed', detail: `Forma worker answered HTTP ${response.status}: ${text}` };
  } catch (error) {
    return {
      status: 'failed',
      detail: `Forma worker call failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
    };
  }
}

async function skillsStatus(): Promise<MakerPreviewStageStatus> {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const skillPath = path.join(repoRoot, 'skills', 'openmotion-game', 'SKILL.md');
  const present = await stat(skillPath).then((info) => info.isFile()).catch(() => false);
  return present
    ? { status: 'available', detail: 'OpenGame skills are registered in-repo (skills/openmotion-game); preview features/report follow that workflow. No external skills repo was identified by the user, so none is claimed.' }
    : { status: 'unavailable', detail: 'skills/openmotion-game/SKILL.md not found in this checkout.' };
}

async function executePreview(previewId: string): Promise<void> {
  prunePreviews();
  const record = previews.get(previewId);
  if (!record) return;
  const { job } = record;
  try {
    job.status = 'running';
    job.step = 'render';
    job.progress = 10;
    job.message = 'Rendering preview from the planned scaffold…';
    touch(job);
    const artifactDir = path.join(record.workspace, 'maker-previews', previewId);
    await mkdir(artifactDir, { recursive: true });

    const rendered = await renderPreview(record, artifactDir);
    job.step = 'geometry';
    job.progress = 60;
    job.message = 'Generating preview geometry and report…';
    touch(job);
    const geometry = await runScultaGeometry(record, artifactDir);
    const forma = await runFormaWorker(record);
    const skills = await skillsStatus();

    const openUiPath = path.join(artifactDir, 'openui.txt');
    await writeFile(openUiPath, record.content.openUi.source, 'utf8');

    const report = previewReportMarkdown({
      previewId,
      revision: job.revision,
      parentPreviewId: job.parentPreviewId,
      content: record.content,
      render: rendered.render,
      video: rendered.video,
      geometry: geometry.geometry,
      forma,
      feedback: record.feedback ?? undefined,
      changes: record.changes,
    });
    const reportPath = path.join(artifactDir, 'report.md');
    await writeFile(reportPath, report, 'utf8');

    const artifacts = [...rendered.artifacts, ...geometry.artifacts];
    for (const [kind, file] of [['openui', openUiPath], ['report', reportPath]] as const) {
      const artifact = await artifactOf(kind, file);
      if (artifact) artifacts.push(artifact);
    }

    const pkg: MakerPreviewPackage = {
      previewId,
      revision: job.revision,
      parentPreviewId: job.parentPreviewId,
      projectId: record.plan.projectId,
      brief: record.brief,
      approvalBinding: {
        briefContentHash: makerBriefContentHash(record.brief),
        planContentHash: record.plan.contentHash,
        planId: record.plan.id,
      },
      content: record.content,
      render: rendered.render,
      video: rendered.video,
      geometry: geometry.geometry,
      forma,
      skills,
      artifacts,
      feedback: record.feedback,
      changes: record.changes,
      diff: record.parentContent ? diffPreviewContent(record.parentContent, record.content) : null,
    };
    // Manifest on disk: revision after a server restart reloads the
    // retained brief/content from here instead of starting over.
    const manifestPath = path.join(artifactDir, 'preview.json');
    await writeFile(manifestPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    const manifest = await artifactOf('manifest', manifestPath);
    if (manifest) pkg.artifacts.push(manifest);

    job.status = 'succeeded';
    job.progress = 100;
    job.step = 'complete';
    job.message = `Preview revision ${job.revision} ready: ${rendered.render.status} image, ${rendered.video.status} video, ${geometry.geometry.status} geometry.`;
    job.result = pkg;
    touch(job);
  } catch (error) {
    job.status = 'failed';
    job.error = {
      error: error instanceof MakerAdapterError ? error.error : 'TOOL_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
    job.message = `Preview failed at step ${job.step}: ${job.error.message}`;
    touch(job);
  }
  record.finishedAt = Date.now();
  prunePreviews();
}

async function loadParentPreview(
  workspace: string,
  previewId: string,
): Promise<{ brief: MakerBriefInput; content: MakerPreviewContent; revision: number }> {
  const record = previews.get(previewId);
  if (record && record.workspace === workspace) {
    return { brief: record.brief, content: record.content, revision: record.job.revision };
  }
  if (!/^mk_preview_[a-f0-9]{12}$/.test(previewId)) {
    throw fail('INVALID_ARGUMENT', 400, 'revise.previewId must be a preview id returned by motion_maker_preview.');
  }
  const manifestPath = path.join(workspace, 'maker-previews', previewId, 'preview.json');
  try {
    const pkg = JSON.parse(await readFile(manifestPath, 'utf8')) as MakerPreviewPackage;
    return { brief: pkg.brief, content: pkg.content, revision: pkg.revision };
  } catch {
    throw fail('NOT_FOUND', 404, `Maker preview not found: ${previewId}`);
  }
}

/**
 * Start a preview (or a revision of one). Synchronous validation and
 * planning reject immediately; rendering runs in the background and the
 * caller polls motion_maker_preview_status. No approval is required or
 * recorded: preview is the pre-approval surface.
 */
export async function startMakerPreview(
  workspace: string,
  input: MakerPreviewInput,
): Promise<{ previewId: string; job: MakerPreviewJob }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail('INVALID_ARGUMENT', 400, 'A Maker preview input object is required.');
  }
  const hasBrief = input.brief !== undefined && input.brief !== null;
  const hasRevise = input.revise !== undefined && input.revise !== null;
  if (hasBrief === hasRevise) {
    throw fail('INVALID_ARGUMENT', 400, 'Exactly one of brief or revise is required to start a Maker preview.');
  }
  const frames = input.frames === undefined ? 36 : input.frames;
  if (!Number.isInteger(frames) || frames < 6 || frames > 120) {
    throw fail('INVALID_ARGUMENT', 400, 'frames must be an integer between 6 and 120.');
  }
  const timeoutMs = input.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : input.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 30_000 || timeoutMs > 900_000) {
    throw fail('INVALID_ARGUMENT', 400, 'timeoutMs must be an integer between 30000 and 900000.');
  }
  let modelSelection;
  try {
    modelSelection = normalizeMakerModelSelection(input);
  } catch (error) {
    throw fail('INVALID_ARGUMENT', 400, error instanceof Error ? error.message : String(error));
  }

  let brief: MakerBriefInput;
  let revision = 1;
  let parentPreviewId: string | null = null;
  let parentContent: MakerPreviewContent | null = null;
  let feedback: string | null = null;
  let changes: string[] = [];
  if (hasRevise) {
    const revise = input.revise!;
    if (typeof revise.previewId !== 'string' || !revise.previewId) {
      throw fail('INVALID_ARGUMENT', 400, 'revise.previewId is required.');
    }
    if (typeof revise.feedback !== 'string' || !revise.feedback.trim()) {
      throw fail('INVALID_ARGUMENT', 400, 'revise.feedback must describe what to change.');
    }
    const parent = await loadParentPreview(workspace, revise.previewId);
    const applied = applyPreviewRevision(parent.brief, revise.feedback, revise.patch);
    brief = applied.brief;
    changes = applied.changes;
    feedback = revise.feedback.trim();
    revision = parent.revision + 1;
    parentPreviewId = revise.previewId;
    parentContent = parent.content;
  } else {
    brief = input.brief!;
  }
  // Run-level model selection rides into the brief copy the planner and
  // the approval binding see, exactly like a brief-carried selection.
  if (modelSelection) {
    brief = {
      ...brief,
      ...(modelSelection.plannerModel
        ? { plannerModel: modelSelection.plannerProvider
            ? { model: modelSelection.plannerModel, provider: modelSelection.plannerProvider }
            : modelSelection.plannerModel }
        : {}),
      ...(modelSelection.assignments.length ? { assignments: modelSelection.assignments } : {}),
    };
    changes = [...changes, 'model selection applied from preview input'];
  }

  const planned = planMakerBrief(brief, { godotRuntimeAvailable: false });
  if (planned.success === false) {
    throw new MakerAdapterError(planned.error, planned.status, planned.message,
      planned.details as Record<string, unknown>);
  }
  const plan = planned.plan;
  const content = buildMakerPreviewContent(brief, plan);
  const openUiValidation = content.openUi.validation;
  if (!openUiValidation.ok) {
    // Generated card must validate; a failure here is an OpenGame bug,
    // surfaced instead of shipping an invalid card.
    throw new MakerAdapterError('TOOL_FAILED', 500,
      `Generated OpenUI preview card failed validation: ${'error' in openUiValidation ? openUiValidation.error : 'unknown'}`);
  }

  const previewId = `mk_preview_${randomBytes(6).toString('hex')}`;
  const job: MakerPreviewJob = {
    id: previewId,
    kind: 'preview',
    status: 'queued',
    progress: 0,
    step: 'queued',
    message: 'Maker preview queued; waiting for a render slot.',
    revision,
    parentPreviewId,
    result: null,
    error: null,
    updatedAt: new Date().toISOString(),
  };
  previews.set(previewId, {
    job,
    workspace,
    brief,
    plan,
    content,
    feedback,
    changes,
    parentContent,
    render: input.render !== false,
    frames,
    timeoutMs,
    finishedAt: null,
  });
  const execution = async () => { await executePreview(previewId); };
  previewQueue = previewQueue.then(execution, execution);
  return { previewId, job: { ...job } };
}

export async function getMakerPreviewJob(
  workspace: string,
  previewId: unknown,
): Promise<MakerPreviewJob> {
  if (typeof previewId !== 'string' || !previewId) {
    throw fail('INVALID_ARGUMENT', 400, 'previewId is required.');
  }
  prunePreviews();
  const record = previews.get(previewId);
  if (record && record.workspace === workspace) return { ...record.job };
  // After a restart the in-memory job is gone but the manifest remains:
  // report the completed package instead of a bare NOT_FOUND.
  if (/^mk_preview_[a-f0-9]{12}$/.test(previewId)) {
    const manifestPath = path.join(workspace, 'maker-previews', previewId, 'preview.json');
    try {
      const pkg = JSON.parse(await readFile(manifestPath, 'utf8')) as MakerPreviewPackage;
      return {
        id: previewId,
        kind: 'preview',
        status: 'succeeded',
        progress: 100,
        step: 'complete',
        message: 'Preview package loaded from the on-disk manifest (server restarted since it ran).',
        revision: pkg.revision,
        parentPreviewId: pkg.parentPreviewId,
        result: pkg,
        error: null,
        updatedAt: new Date().toISOString(),
      };
    } catch {
      // fall through to NOT_FOUND
    }
  }
  throw fail('NOT_FOUND', 404, `Maker preview not found: ${previewId}`);
}
