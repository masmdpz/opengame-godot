// VFX integration for generated Godot 4.7 projects: Effekseer + fallback.
//
// Research outcome (2026-12-15, upstream source/README/license read plain,
// no upstream code executed or vendored):
//
// * Effekseer (effekseer/Effekseer, MIT; sample effects CC0) is a particle
//   effect editor + C++ runtime. Effects are authored in its desktop editor
//   and shipped as .efkefc containers (binary runtime data plus optional
//   editor data; external textures/models/materials/sounds stay separate
//   files referenced by path). OpenGame cannot author .efkefc content from
//   a text brief today: there is no editor, exporter, or sample effect in
//   the generated project, and inventing binary effect data is not honest.
//
// * The official Godot integration is effekseer/EffekseerForGodot4 (MIT),
//   a C++ GDExtension. Its .gdextension descriptor declares
//   android.arm64 = res://addons/effekseer/bin/android/libeffekseer.arm64.so
//   and entry symbol effekseer_library_init; runtime classes are
//   EffekseerEmitter3D (VisualInstance3D), EffekseerEmitter2D (Node2D) and
//   the EffekseerEffect resource imported from .efkefc by an editor import
//   plugin. Emitter API: effect, autoplay, autofree, paused, speed, color,
//   target_position, play(), stop(), stop_root(), is_playing(),
//   set_dynamic_input(index, value), send_trigger(index).
//   Version facts: plugin source read here reports version 1.80.7 in
//   plugin.cfg; the latest downloadable plugin release found was 1.80.5;
//   since 1.80.2 the plugin is built against godot-cpp 4.6 and no longer
//   works on Godot earlier than 4.6, so Godot 4.7.2 is in the supported
//   forward direction (GDExtension compatibility_minimum), but no
//   4.7.2 + Android ARM64 on-device run was proven in this probe.
//   The descriptor still says compatibility_minimum = 4.2, which is stale
//   relative to the godot-cpp 4.6 build; trust the release notes, not it.
//
// * Phonebox is NOT a Godot plugin. The dominant repository with that name
//   is ersinkoc/phonebox (MIT): an Android phone desk-panel / touch control
//   deck paired with a desktop agent (.NET), with AI-coding widgets and
//   Allow/Deny permission prompts. It has no Godot/GDExtension surface and
//   cannot be embedded in a generated game. See
//   docs/maker-vfx-effekseer-phonebox.md for the candidate analysis.
//
// Therefore the honest integration is: detect whether a real Effekseer
// addon (descriptor + plugin.cfg + Android ARM64 .so) is present in the
// project file list, plan VFX from the brief with a labeled degradation,
// and fall back to the built-in GPUParticles3D scene-builder node that
// OpenGame already emits and tests. Nothing here downloads, vendors, or
// executes third-party binaries; supplying the addon is a separate,
// explicit step (prebuilt release zip or a GitHub Actions build), and its
// MIT license notice must ship with it.

export const EFFEKSEER_ADDON_DIR = 'addons/effekseer';
export const EFFEKSEER_GDEXTENSION_PATH = `${EFFEKSEER_ADDON_DIR}/effekseer.gdextension`;
export const EFFEKSEER_PLUGIN_CFG_PATH = `${EFFEKSEER_ADDON_DIR}/plugin.cfg`;
export const EFFEKSEER_ANDROID_ARM64_SO =
  `${EFFEKSEER_ADDON_DIR}/bin/android/libeffekseer.arm64.so`;
export const EFFEKSEER_ENTRY_SYMBOL = 'effekseer_library_init';
export const EFFEKSEER_MIN_GODOT = '4.6';
export const EFFEKSEER_LICENSE = 'MIT (Effekseer Project); sample effects CC0';

export type EffekseerAvailability = {
  /** Descriptor + plugin.cfg + Android ARM64 library all present. */
  available: boolean;
  androidArm64: boolean;
  /** Any editor-platform library present (linux/windows/macos). */
  editorLibrary: boolean;
  missing: string[];
  /** Honest label for reports/UI; never claims Effekseer when absent. */
  label: string;
  degraded: boolean;
};

function normalizeProjectPath(path: string): string {
  return path.replace(/^res:\/\//, '').replace(/^\.\//, '').replace(/\\/g, '/');
}

/**
 * Detect a real Effekseer addon from a project file list (paths as stored
 * in the project, with or without res:// prefix). Presence of the
 * descriptor alone is not availability: without the Android ARM64 .so an
 * exported APK would fail to load the extension.
 */
export function detectEffekseerAvailability(
  projectFiles: Iterable<string>,
): EffekseerAvailability {
  const files = new Set([...projectFiles].map(normalizeProjectPath));
  const hasDescriptor = files.has(EFFEKSEER_GDEXTENSION_PATH);
  const hasPluginCfg = files.has(EFFEKSEER_PLUGIN_CFG_PATH);
  const androidArm64 = files.has(EFFEKSEER_ANDROID_ARM64_SO);
  const editorLibrary = [...files].some((file) =>
    file.startsWith(`${EFFEKSEER_ADDON_DIR}/bin/linux/`)
    || file.startsWith(`${EFFEKSEER_ADDON_DIR}/bin/windows/`)
    || file.startsWith(`${EFFEKSEER_ADDON_DIR}/bin/macos/`));
  const missing: string[] = [];
  if (!hasDescriptor) missing.push(EFFEKSEER_GDEXTENSION_PATH);
  if (!hasPluginCfg) missing.push(EFFEKSEER_PLUGIN_CFG_PATH);
  if (!androidArm64) missing.push(EFFEKSEER_ANDROID_ARM64_SO);
  const available = missing.length === 0;
  return {
    available,
    androidArm64,
    editorLibrary,
    missing,
    label: available
      ? 'Effekseer addon present (descriptor + plugin.cfg + Android ARM64 .so); runtime on Godot 4.7.2 device still unverified'
      : `Effekseer addon not available (missing: ${missing.join(', ')}); GPUParticles3D fallback`,
    degraded: !available,
  };
}

export type VfxBriefLike = {
  title?: string;
  summary?: string;
  prompt: string;
  tasks?: Array<{ id?: string; title?: string; kind?: string }>;
  features?: string[];
  /** Explicit VFX option from the Maker card, when the UI supplies it. */
  vfx?: 'auto' | 'effekseer' | 'particles' | 'none';
  /** Effect files the user supplied, e.g. ['effects/explosion.efkefc']. */
  effectFiles?: string[];
};

export type VfxPlan = {
  mode: 'effekseer' | 'gpu-particles-fallback' | 'none';
  /** True when the brief asks for particle/VFX work at all. */
  requested: boolean;
  /** True when Effekseer (or .efkefc) is named explicitly. */
  effekseerRequested: boolean;
  preset: VfxPreset;
  label: string;
  warnings: string[];
};

export type VfxPreset = 'explosion' | 'sparks' | 'magic' | 'aura' | 'trail' | 'generic';

const VFX_KEYWORDS =
  /(vfx|particle|partikel|efek visual|visual effect|ledakan|explosion|percikan|sparks?|aura|trail|jejak cahaya|sihir|magic|effekseer|\.efkefc)/;
const EFFEKSEER_KEYWORDS = /(effekseer|\.efkefc)/;

function briefContext(brief: VfxBriefLike): string {
  const tasks = (brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`).join(' ');
  const features = (brief.features ?? []).join(' ');
  return `${brief.title ?? ''} ${brief.summary ?? ''} ${brief.prompt} ${tasks} ${features}`.toLowerCase();
}

/**
 * Ambient VFX preset per Maker genre core, used when the brief does not
 * name a specific effect. Genres whose core has no natural particle
 * ambience (puzzle, match3, rhythm, sports) map to null: no emitter is
 * injected for them unless the brief explicitly asks for VFX. Presets
 * are continuous (not one-shot explosion) because the planner places one
 * ambient emitter at the genre spawn/anchor point.
 */
export const GENRE_VFX_PRESETS: Record<string, VfxPreset | null> = {
  platformer: 'trail',
  shooter: 'sparks',
  racing: 'trail',
  rpg: 'magic',
  puzzle: null,
  survival: 'sparks',
  'tower-defense': 'magic',
  runner: 'trail',
  fighting: 'sparks',
  sports: null,
  horror: 'aura',
  roguelike: 'magic',
  rhythm: null,
  'battle-royale': 'sparks',
  match3: null,
  stealth: 'aura',
  moba: 'magic',
};

export function vfxPresetForGenre(genre: string | null | undefined): VfxPreset | null {
  if (!genre) return null;
  return GENRE_VFX_PRESETS[genre] ?? null;
}

export function detectVfxPreset(context: string): VfxPreset {
  if (/(ledakan|explosion|meledak|blast)/.test(context)) return 'explosion';
  if (/(sihir|magic|spell|mantra)/.test(context)) return 'magic';
  if (/(aura)/.test(context)) return 'aura';
  if (/(trail|jejak)/.test(context)) return 'trail';
  if (/(percikan|sparks?|api|fire|flame)/.test(context)) return 'sparks';
  return 'generic';
}

/**
 * Plan VFX for a Maker brief. Effekseer mode requires BOTH a real addon
 * (see detectEffekseerAvailability) AND at least one supplied .efkefc
 * effect file: the plugin without effects renders nothing, and effects
 * without the plugin cannot load. Every other VFX request degrades to the
 * built-in GPUParticles3D fallback with an explicit label and warning.
 */
export function planVfxForBrief(
  brief: VfxBriefLike,
  availability: EffekseerAvailability,
  options: { genre?: string | null } = {},
): VfxPlan {
  const context = briefContext(brief);
  const genrePreset = vfxPresetForGenre(options.genre);
  const effectFiles = (brief.effectFiles ?? []).filter((file) =>
    normalizeProjectPath(file).toLowerCase().endsWith('.efkefc'));
  const effekseerRequested = brief.vfx === 'effekseer' || EFFEKSEER_KEYWORDS.test(context);
  const requested = brief.vfx !== undefined && brief.vfx !== 'none'
    ? true
    : brief.vfx === 'none'
      ? false
      : VFX_KEYWORDS.test(context) || effectFiles.length > 0 || genrePreset !== null;
  // An explicit effect keyword in the brief wins over the genre ambient
  // preset; the genre preset only fills the gap when the brief is silent.
  const keywordPreset = detectVfxPreset(context);
  const preset = VFX_KEYWORDS.test(context) || keywordPreset !== 'generic'
    ? keywordPreset
    : genrePreset ?? keywordPreset;
  const warnings: string[] = [];
  if (!requested) {
    return {
      mode: 'none', requested, effekseerRequested, preset,
      label: 'No VFX requested in brief', warnings,
    };
  }
  if (brief.vfx === 'particles') {
    return {
      mode: 'gpu-particles-fallback', requested, effekseerRequested, preset,
      label: 'GPUParticles3D (built-in, explicitly selected)', warnings,
    };
  }
  if (availability.available && effectFiles.length > 0) {
    if (!availability.editorLibrary) {
      warnings.push(
        'Effekseer editor-platform library absent: .efkefc import/preview in the Godot editor '
        + 'needs the linux/windows/macos library, not only the Android ARM64 .so.',
      );
    }
    warnings.push(
      'Effekseer .efkefc resources must be imported by the Godot editor (or an Actions import '
      + 'step) before export; copying the raw file into an APK does not import it.',
    );
    return {
      mode: 'effekseer', requested, effekseerRequested, preset,
      label: `Effekseer (${effectFiles.length} supplied .efkefc, addon present)`,
      warnings,
    };
  }
  if (effekseerRequested && !availability.available) {
    warnings.push(
      `Effekseer requested but addon unavailable (missing: ${availability.missing.join(', ')}); `
      + 'degraded to GPUParticles3D fallback, not Effekseer.',
    );
  }
  if (effekseerRequested && availability.available && effectFiles.length === 0) {
    warnings.push(
      'Effekseer requested and addon present, but no .efkefc effect file was supplied; '
      + 'OpenGame does not author .efkefc data, so this degrades to GPUParticles3D fallback.',
    );
  }
  if (!effekseerRequested && effectFiles.length > 0 && !availability.available) {
    warnings.push(
      'Supplied .efkefc files cannot load without the Effekseer addon; '
      + 'degraded to GPUParticles3D fallback.',
    );
  }
  return {
    mode: 'gpu-particles-fallback', requested, effekseerRequested, preset,
    label: 'GPUParticles3D fallback (built-in; not Effekseer)',
    warnings,
  };
}

type FallbackSpec = {
  amount: number;
  lifetime: number;
  explosiveness: number;
  randomness: number;
  oneShot: boolean;
  emissionSphereRadius: number;
  direction: [number, number, number];
  spread: number;
  gravity: [number, number, number];
  initialVelocityMin: number;
  initialVelocityMax: number;
  scaleMin: number;
  scaleMax: number;
  color: [number, number, number, number];
  quadSize: number;
};

const FALLBACK_PRESETS: Record<VfxPreset, FallbackSpec> = {
  explosion: {
    amount: 96, lifetime: 0.9, explosiveness: 0.9, randomness: 0.4, oneShot: true,
    emissionSphereRadius: 0.3, direction: [0, 1, 0], spread: 180, gravity: [0, -4, 0],
    initialVelocityMin: 3, initialVelocityMax: 7, scaleMin: 0.08, scaleMax: 0.22,
    color: [1, 0.55, 0.15, 1], quadSize: 0.18,
  },
  sparks: {
    amount: 64, lifetime: 1.2, explosiveness: 0.2, randomness: 0.3, oneShot: false,
    emissionSphereRadius: 0.25, direction: [0, 1, 0], spread: 45, gravity: [0, -6, 0],
    initialVelocityMin: 2, initialVelocityMax: 4.5, scaleMin: 0.03, scaleMax: 0.09,
    color: [1, 0.7, 0.25, 1], quadSize: 0.08,
  },
  magic: {
    amount: 72, lifetime: 1.6, explosiveness: 0.1, randomness: 0.5, oneShot: false,
    emissionSphereRadius: 0.6, direction: [0, 1, 0], spread: 35, gravity: [0, 0.6, 0],
    initialVelocityMin: 0.6, initialVelocityMax: 1.6, scaleMin: 0.05, scaleMax: 0.14,
    color: [0.55, 0.35, 1, 1], quadSize: 0.12,
  },
  aura: {
    amount: 48, lifetime: 1.8, explosiveness: 0, randomness: 0.4, oneShot: false,
    emissionSphereRadius: 0.8, direction: [0, 1, 0], spread: 20, gravity: [0, 0.4, 0],
    initialVelocityMin: 0.4, initialVelocityMax: 1, scaleMin: 0.06, scaleMax: 0.16,
    color: [0.3, 0.85, 1, 0.85], quadSize: 0.14,
  },
  trail: {
    amount: 56, lifetime: 0.7, explosiveness: 0, randomness: 0.2, oneShot: false,
    emissionSphereRadius: 0.12, direction: [0, 0, 1], spread: 25, gravity: [0, 0, 0],
    initialVelocityMin: 0.2, initialVelocityMax: 0.8, scaleMin: 0.04, scaleMax: 0.1,
    color: [0.4, 0.9, 1, 0.9], quadSize: 0.1,
  },
  generic: {
    amount: 48, lifetime: 1.2, explosiveness: 0.1, randomness: 0.3, oneShot: false,
    emissionSphereRadius: 0.4, direction: [0, 1, 0], spread: 60, gravity: [0, -3, 0],
    initialVelocityMin: 1, initialVelocityMax: 3, scaleMin: 0.04, scaleMax: 0.12,
    color: [1, 1, 1, 1], quadSize: 0.1,
  },
};

/**
 * A GPUParticles3D scene-builder node (the exact schema buildGodotSceneText
 * already validates/emits) for the labeled fallback. Amounts stay modest
 * for low-end Android GPUs; this is a placeholder-grade effect, and the
 * plan label says so instead of claiming Effekseer quality.
 */
export function gpuParticlesFallbackNode(
  name: string,
  preset: VfxPreset,
  position: [number, number, number] = [0, 1, 0],
): Record<string, unknown> {
  const spec = FALLBACK_PRESETS[preset];
  return {
    name,
    type: 'GPUParticles3D',
    position,
    particles: {
      amount: spec.amount,
      lifetime: spec.lifetime,
      explosiveness: spec.explosiveness,
      randomness: spec.randomness,
      oneShot: spec.oneShot,
      emitting: true,
      visibilityAabb: [-3, -3, -3, 6, 6, 6],
      processMaterial: {
        emissionShape: 'sphere',
        emissionSphereRadius: spec.emissionSphereRadius,
        direction: spec.direction,
        spread: spec.spread,
        gravity: spec.gravity,
        initialVelocityMin: spec.initialVelocityMin,
        initialVelocityMax: spec.initialVelocityMax,
        scaleMin: spec.scaleMin,
        scaleMax: spec.scaleMax,
        color: spec.color,
      },
      drawPassMesh: { kind: 'quad', size: [spec.quadSize, spec.quadSize] },
    },
  };
}

/** The [effekseer] project-settings section (keys from the plugin). */
export function effekseerProjectSettingsSection(): string {
  return [
    '[effekseer]',
    '',
    'instance_max_count=4000',
    'square_max_count=16000',
    'draw_max_count=256',
    'color_space=0',
    '',
  ].join('\n');
}

/**
 * Runtime GDScript helper for generated projects. It duck-types the
 * Effekseer GDExtension classes so the same project runs with or without
 * the addon: with the addon and an imported .efkefc it plays
 * EffekseerEmitter3D; otherwise it spawns a built-in GPUParticles3D and
 * reports the degradation through `last_mode` instead of failing.
 * Not runtime-proven against a real Effekseer .so in this probe.
 */
export function vfxEmitterGd(
  preset: VfxPreset = 'generic',
  effectPath: string = '',
): string {
  const spec = FALLBACK_PRESETS[preset];
  // Only a plain project-relative .efkefc path may be baked into the
  // script; anything else (quotes, traversal, absolute) is dropped so a
  // brief cannot inject GDScript through the effect path.
  const safeEffectPath = /^[A-Za-z0-9_./-]+\.efkefc$/i.test(effectPath)
    && !effectPath.split('/').includes('..')
    ? effectPath.replace(/^res:\/\//, '')
    : '';
  const num = (value: number) => Number.isInteger(value) ? `${value}.0` : String(value);
  return `extends Node3D
## Maker VFX emitter (preset: ${preset}): Effekseer when the addon +
## imported effect exist, built-in GPUParticles3D otherwise. Check
## last_mode for the honest label; it never claims Effekseer when the
## fallback ran.

var effect_path: String = "${safeEffectPath}"
var autoplay: bool = true
var preset: String = "${preset}"
var last_mode: String = "none"
var _emitter: Node = null


func _ready() -> void:
\tif autoplay:
\t\tplay()


func play() -> void:
\tstop()
\tif effect_path != "" and ClassDB.class_exists("EffekseerEmitter3D") \\
\t\t\tand ResourceLoader.exists(effect_path):
\t\tvar effect: Resource = load(effect_path)
\t\tif effect != null:
\t\t\t_emitter = ClassDB.instantiate("EffekseerEmitter3D")
\t\t\t_emitter.set("effect", effect)
\t\t\t_emitter.set("autoplay", false)
\t\t\tadd_child(_emitter)
\t\t\t_emitter.call("play")
\t\t\tlast_mode = "effekseer"
\t\t\treturn
\t_emitter = _make_fallback_particles()
\tadd_child(_emitter)
\t(_emitter as GPUParticles3D).emitting = true
\t(_emitter as GPUParticles3D).restart()
\tlast_mode = "gpu-particles-fallback"


func stop() -> void:
\tif _emitter != null and is_instance_valid(_emitter):
\t\tif _emitter.has_method("stop"):
\t\t\t_emitter.call("stop")
\t\t_emitter.queue_free()
\t_emitter = null


func is_playing() -> bool:
\tif _emitter == null or not is_instance_valid(_emitter):
\t\treturn false
\tif _emitter.has_method("is_playing"):
\t\treturn bool(_emitter.call("is_playing"))
\treturn (_emitter as GPUParticles3D).emitting


func _make_fallback_particles() -> GPUParticles3D:
\tvar particles := GPUParticles3D.new()
\tparticles.amount = ${spec.amount}
\tparticles.lifetime = ${num(spec.lifetime)}
\tparticles.explosiveness = ${num(spec.explosiveness)}
\tparticles.randomness = ${num(spec.randomness)}
\tparticles.one_shot = ${spec.oneShot}
\tparticles.visibility_aabb = AABB(Vector3(-3, -3, -3), Vector3(6, 6, 6))
\tvar material := ParticleProcessMaterial.new()
\tmaterial.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
\tmaterial.emission_sphere_radius = ${num(spec.emissionSphereRadius)}
\tmaterial.direction = Vector3(${spec.direction.join(', ')})
\tmaterial.spread = ${num(spec.spread)}
\tmaterial.gravity = Vector3(${spec.gravity.join(', ')})
\tmaterial.initial_velocity_min = ${num(spec.initialVelocityMin)}
\tmaterial.initial_velocity_max = ${num(spec.initialVelocityMax)}
\tmaterial.scale_min = ${num(spec.scaleMin)}
\tmaterial.scale_max = ${num(spec.scaleMax)}
\tmaterial.color = Color(${spec.color.join(', ')})
\tparticles.process_material = material
\tvar quad := QuadMesh.new()
\tquad.size = Vector2(${num(spec.quadSize)}, ${num(spec.quadSize)})
\tparticles.draw_pass_1 = quad
\treturn particles
`;
}

export const VFX_EMITTER_GD = vfxEmitterGd('generic');
