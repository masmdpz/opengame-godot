// Unified addon/integration audit for generated Godot 4.7 projects.
//
// One registry for every engine integration OpenGame knows about, so the
// planner, validator, and Android export preparation report the same
// honest status instead of each module inventing its own labels:
//
//   * Built-in modules (no binary of ours, nothing to bundle):
//     Jolt Physics (MIT, built into Godot since 4.4; selected with
//     physics/3d/physics_engine="Jolt Physics") and Recast Navigation
//     (zlib, the navmesh baker inside NavigationServer3D).
//   * Optional GDExtension addons (Android ARM64 libraries bundled by
//     OpenGame under vendor/godot-addons, pinned + SHA-256 + upstream
//     LICENSE, see shared/maker-addon-bundle.ts): Terrain3D (MIT),
//     Voxel Tools (MIT), Effekseer (MIT).
//     Absent or incomplete addons degrade to the labeled built-in
//     fallbacks owned by shared/maker-terrain-voxel.ts and
//     shared/maker-vfx.ts; this module only audits and labels.
//
// The descriptor parser accepts every library key form real addons ship
// (android.arm64, android.arm64.debug, android.arm64.single.release, ...)
// and both res:// and descriptor-relative library paths. The previous
// validator regex only matched android.arm64.(single|double).(debug|
// release) with relative paths, so a correctly installed Effekseer
// (android.arm64 = res://addons/effekseer/bin/android/...) was reported
// as "no Android ARM64 library entries" and its .so was never checked.

import { detectPhysicsEngine, type PhysicsEngineDetection } from './maker-physics-nav.ts';

export const TARGET_GODOT_VERSION = '4.7.2';

export type AddonIntegrationKind = 'builtin' | 'gdextension';
export type AddonIntegrationStatus =
  | 'builtin-ready'
  | 'builtin-degraded'
  | 'present-usable'
  | 'present-unusable'
  | 'absent-fallback';

export type AddonIntegrationInfo = {
  id: 'jolt' | 'recast' | 'terrain3d' | 'voxel-tools' | 'effekseer';
  label: string;
  kind: AddonIntegrationKind;
  license: string;
  /** Attribution line that must ship with a game using this integration. */
  attribution: string;
  /** GDExtension only: addon directory inside the project. */
  addonDir?: string;
  /** GDExtension only: descriptor path inside the project. */
  descriptor?: string;
  /** Runtime classes the integration registers (probe targets). */
  probeClasses: string[];
  /** Labeled fallback used when the addon is absent/unusable. */
  fallbackLabel: string;
};

export const ADDON_INTEGRATIONS: AddonIntegrationInfo[] = [
  {
    id: 'jolt',
    label: 'Jolt Physics',
    kind: 'builtin',
    license: 'MIT',
    attribution: 'Jolt Physics (jrouwe/JoltPhysics, MIT), built into Godot; no separate binary bundled.',
    probeClasses: [],
    fallbackLabel: 'Godot Physics (default engine)',
  },
  {
    id: 'recast',
    label: 'Recast Navigation',
    kind: 'builtin',
    license: 'zlib',
    attribution: 'Recast Navigation (recastnavigation/recastnavigation, zlib), bundled inside Godot NavigationServer3D.',
    probeClasses: ['NavigationServer3D', 'NavigationAgent3D', 'NavigationRegion3D'],
    fallbackLabel: 'Hand-authored flat navmesh quad (obstacles ignored)',
  },
  {
    id: 'terrain3d',
    label: 'Terrain3D',
    kind: 'gdextension',
    license: 'MIT',
    attribution: 'Terrain3D (TokisanGames/Terrain3D, MIT); upstream LICENSE must ship with the addon.',
    addonDir: 'addons/terrain_3d',
    descriptor: 'addons/terrain_3d/terrain.gdextension',
    probeClasses: ['Terrain3D'],
    fallbackLabel: 'Built-in procedural heightmap terrain (terrain-generator template)',
  },
  {
    id: 'voxel-tools',
    label: 'Voxel Tools',
    kind: 'gdextension',
    license: 'MIT',
    attribution: 'Voxel Tools (Zylann/godot_voxel, MIT); upstream LICENSE must ship with the addon. Bundled third-party code (lz4, meshoptimizer, SQLite) carries its own licenses upstream; those notices are not yet bundled by OpenGame.',
    addonDir: 'addons/zylann.voxel',
    descriptor: 'addons/zylann.voxel/voxel.gdextension',
    probeClasses: ['VoxelTerrain', 'VoxelLodTerrain', 'VoxelViewer'],
    fallbackLabel: 'Built-in procedural voxel terrain (voxel-terrain-fallback template)',
  },
  {
    id: 'effekseer',
    label: 'Effekseer',
    kind: 'gdextension',
    license: 'MIT (Effekseer Project); sample effects CC0',
    attribution: 'Effekseer (effekseer/EffekseerForGodot4, MIT); upstream LICENSE must ship with the addon.',
    addonDir: 'addons/effekseer',
    descriptor: 'addons/effekseer/effekseer.gdextension',
    probeClasses: ['EffekseerEmitter3D', 'EffekseerEmitter2D'],
    fallbackLabel: 'Built-in GPUParticles3D effects',
  },
];

export type GdextensionDescriptor = {
  descriptorPath: string;
  entrySymbol: string | null;
  compatibilityMinimum: string | null;
  /** True when compatibility_minimum is newer than the target Godot. */
  incompatibleWithTarget: boolean;
  /** Every [libraries] entry: key -> project-relative resolved path. */
  libraries: Record<string, string>;
  /** Resolved paths declared for Android ARM64 (any key form). */
  androidArm64Libraries: string[];
  /** Android ARM64 libraries declared but absent from the file list. */
  missingAndroidArm64: string[];
  warnings: string[];
};

function normalizeProjectPath(filePath: string): string {
  return filePath.replace(/^res:\/\//, '').replace(/^\.\//, '').replace(/\\/g, '/');
}

function resolveLibraryPath(descriptorPath: string, declared: string): string {
  const clean = declared.trim().replace(/\\/g, '/');
  if (clean.startsWith('res://')) return normalizeProjectPath(clean);
  const base = descriptorPath.includes('/')
    ? descriptorPath.slice(0, descriptorPath.lastIndexOf('/'))
    : '';
  const parts = (base ? `${base}/${clean}` : clean).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(part => Number.parseInt(part, 10) || 0);
  const right = b.split('.').map(part => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Parse one .gdextension descriptor. Pure text transform; `projectFiles`
 * is the project's file list used to check declared Android ARM64
 * libraries actually exist (a descriptor alone cannot export).
 */
export function parseGdextensionDescriptor(
  descriptorPath: string,
  text: string,
  projectFiles: Iterable<string> = [],
): GdextensionDescriptor {
  const normalizedDescriptor = normalizeProjectPath(descriptorPath);
  const files = new Set([...projectFiles].map(normalizeProjectPath));
  const warnings: string[] = [];
  let section = '';
  let entrySymbol: string | null = null;
  let compatibilityMinimum: string | null = null;
  const libraries: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      section = sectionMatch[1].trim().toLowerCase();
      continue;
    }
    const assignment = line.match(/^([A-Za-z0-9_.\-]+)\s*=\s*"?([^"]*)"?$/);
    if (!assignment) continue;
    const [, key, value] = assignment;
    if (section === 'configuration' && key === 'entry_symbol') entrySymbol = value;
    else if (section === 'configuration' && key === 'compatibility_minimum') compatibilityMinimum = value;
    else if (section === 'libraries') libraries[key] = resolveLibraryPath(normalizedDescriptor, value);
  }
  const androidArm64Libraries = Object.entries(libraries)
    .filter(([key]) => {
      const parts = key.split('.');
      return parts[0] === 'android' && parts.includes('arm64');
    })
    .map(([, libraryPath]) => libraryPath);
  const missingAndroidArm64 = androidArm64Libraries.filter(libraryPath => !files.has(libraryPath));
  if (!entrySymbol) warnings.push(`GDExtension ${normalizedDescriptor} declares no entry_symbol; Godot cannot load it.`);
  if (!androidArm64Libraries.length) {
    warnings.push(`No Android ARM64 library entries found in ${normalizedDescriptor}; the addon cannot export to ARM64 Android.`);
  }
  if (!compatibilityMinimum) {
    warnings.push(`GDExtension ${normalizedDescriptor} declares no compatibility_minimum; Godot ${TARGET_GODOT_VERSION} compatibility is unverified.`);
  }
  const incompatibleWithTarget = compatibilityMinimum !== null
    && compareVersions(compatibilityMinimum, TARGET_GODOT_VERSION) > 0;
  if (incompatibleWithTarget) {
    warnings.push(`GDExtension ${normalizedDescriptor} requires Godot >= ${compatibilityMinimum}, newer than the target Godot ${TARGET_GODOT_VERSION}.`);
  }
  return {
    descriptorPath: normalizedDescriptor,
    entrySymbol,
    compatibilityMinimum,
    incompatibleWithTarget,
    libraries,
    androidArm64Libraries,
    missingAndroidArm64,
    warnings,
  };
}

export type AddonIntegrationAuditEntry = {
  id: AddonIntegrationInfo['id'];
  label: string;
  kind: AddonIntegrationKind;
  status: AddonIntegrationStatus;
  /** Honest label for reports/UI; never claims an absent addon. */
  statusLabel: string;
  license: string;
  /** GDExtension present in project: upstream LICENSE file found. */
  licenseFilePresent: boolean | null;
  attribution: string;
  missing: string[];
};

export type AddonIntegrationAudit = {
  targetGodot: string;
  physics: PhysicsEngineDetection;
  integrations: AddonIntegrationAuditEntry[];
  /** Attribution lines for integrations actually in use. */
  attributions: string[];
  warnings: string[];
};

/**
 * Audit every known integration against a project file list plus the
 * descriptor texts the caller read. Built-ins are ready by construction
 * (Jolt only when the project setting selects it); GDExtensions are
 * usable only with descriptor + existing Android ARM64 .so, and a
 * present addon without its upstream LICENSE is labeled, not hidden.
 */
export function auditAddonIntegrations(args: {
  projectFiles: Iterable<string>;
  projectText: string;
  /** Descriptor path -> file text, for descriptors the caller read. */
  descriptorTexts?: Record<string, string>;
}): AddonIntegrationAudit {
  const files = [...args.projectFiles].map(normalizeProjectPath);
  const fileSet = new Set(files);
  const physics = detectPhysicsEngine(args.projectText);
  const integrations: AddonIntegrationAuditEntry[] = [];
  const warnings: string[] = [];
  for (const info of ADDON_INTEGRATIONS) {
    if (info.id === 'jolt') {
      const ready = !physics.degraded;
      integrations.push({
        id: info.id, label: info.label, kind: info.kind,
        status: ready ? 'builtin-ready' : 'builtin-degraded',
        statusLabel: physics.label,
        license: info.license, licenseFilePresent: null,
        attribution: info.attribution,
        missing: ready ? [] : ['physics/3d/physics_engine="Jolt Physics" in project.godot'],
      });
      if (!ready) warnings.push(`Physics engine is ${physics.label}; generated projects should select built-in Jolt Physics.`);
      continue;
    }
    if (info.kind === 'builtin') {
      integrations.push({
        id: info.id, label: info.label, kind: info.kind,
        status: 'builtin-ready',
        statusLabel: `${info.label} (built into Godot ${TARGET_GODOT_VERSION})`,
        license: info.license, licenseFilePresent: null,
        attribution: info.attribution, missing: [],
      });
      continue;
    }
    const descriptor = info.descriptor!;
    const descriptorPresent = fileSet.has(descriptor);
    const licenseFilePresent = files.some(file =>
      file.startsWith(`${info.addonDir}/`)
      && /(^|\/)(LICENSE|LICENCE|COPYING)(\..*)?$/i.test(file));
    if (!descriptorPresent) {
      integrations.push({
        id: info.id, label: info.label, kind: info.kind,
        status: 'absent-fallback',
        statusLabel: `${info.label} addon absent; fallback: ${info.fallbackLabel}`,
        license: info.license, licenseFilePresent: null,
        attribution: info.attribution, missing: [descriptor],
      });
      continue;
    }
    const descriptorText = args.descriptorTexts?.[descriptor];
    const parsed = descriptorText !== undefined
      ? parseGdextensionDescriptor(descriptor, descriptorText, files)
      : null;
    const missing = parsed ? [...parsed.missingAndroidArm64] : [];
    if (parsed && !parsed.androidArm64Libraries.length) missing.push('Android ARM64 library entry in descriptor');
    if (parsed?.incompatibleWithTarget) missing.push(`Godot >= ${parsed.compatibilityMinimum}`);
    const usable = parsed !== null && missing.length === 0 && parsed.entrySymbol !== null;
    if (parsed) warnings.push(...parsed.warnings);
    // A descriptor declaring only one build variant exports only that
    // variant: debug-only cannot ship a release APK and release-only
    // fails the debug APK gate. A generic android.arm64 entry covers
    // both. Label it instead of calling the addon simply usable.
    let variantNote = '';
    if (parsed && usable) {
      const keys = Object.keys(parsed.libraries).filter(key => {
        const parts = key.split('.');
        return parts[0] === 'android' && parts.includes('arm64');
      });
      const generic = keys.some(key => !/(debug|editor|release)/.test(key));
      const hasDebug = generic || keys.some(key => /(debug|editor)/.test(key));
      const hasRelease = generic || keys.some(key => /release/.test(key));
      if (!hasDebug || !hasRelease) {
        variantNote = hasDebug ? ' (debug/editor library only; no release library declared)'
          : ' (release library only; no debug/editor library declared)';
        warnings.push(`${info.label} descriptor declares${variantNote}; the other Android build variant cannot export this addon.`);
      }
    }
    if (!licenseFilePresent) {
      warnings.push(`${info.label} addon is present but no upstream LICENSE file was found under ${info.addonDir}/; the ${info.license} notice must ship with the addon.`);
    }
    integrations.push({
      id: info.id, label: info.label, kind: info.kind,
      status: usable ? 'present-usable' : 'present-unusable',
      statusLabel: usable
        ? `${info.label} addon present with Android ARM64 library${variantNote} (on-device loading unverified)`
        : `${info.label} addon present but unusable for Android export; fallback: ${info.fallbackLabel}`,
      license: info.license, licenseFilePresent,
      attribution: info.attribution, missing,
    });
  }
  const attributions = integrations
    .filter(entry => entry.status === 'builtin-ready' || entry.status === 'present-usable' || entry.status === 'present-unusable')
    .map(entry => entry.attribution);
  return { targetGodot: TARGET_GODOT_VERSION, physics, integrations, attributions, warnings };
}

/**
 * Android export preset settings that depend on native extensions.
 * A declared GDExtension needs variant/extensions_support, the Gradle
 * build (Godot cannot package extension .so files with the legacy
 * template export), and an include_filter so the descriptor/libraries
 * and the addon LICENSE/COPYING notices are not dropped as
 * non-resources (the notices must ship inside the APK). Without extensions everything stays
 * off/empty so plain games keep the proven non-Gradle preset.
 */
export function androidPresetAddonSettings(hasGdextension: boolean): {
  extensionsSupport: boolean;
  gradleBuild: boolean;
  includeFilter: string;
  label: string;
} {
  if (!hasGdextension) {
    return {
      extensionsSupport: false,
      gradleBuild: false,
      includeFilter: '',
      label: 'No GDExtension declared; non-Gradle Android preset, no native libraries to include.',
    };
  }
  return {
    extensionsSupport: true,
    gradleBuild: true,
    includeFilter: '*.so,*.gdextension,LICENSE*,addons/*/LICENSE*,COPYING*,addons/*/COPYING*',
    label: 'GDExtension declared; preset enables extensions_support + Gradle build and includes *.so/*.gdextension plus addon LICENSE/COPYING notices (MIT/BSD notices must ship in the APK, not only the project ZIP). '
      + 'The Android build template, SDK/JDK, and on-device extension loading remain unverified until a real export runs.',
  };
}

/**
 * Runtime probe script written only into the validator's temporary
 * project copy. Prints one OPENGAME_PROBE JSON line reporting the
 * effective physics setting and whether each integration's runtime
 * classes are registered, so "addon present" is checked against the
 * real Godot binary instead of the file list alone.
 */
export const INTEGRATION_PROBE_GD = `extends SceneTree

func _init() -> void:
    var classes := {}
    for probe_class in ${JSON.stringify(ADDON_INTEGRATIONS.flatMap(info => info.probeClasses))}:
        classes[probe_class] = ClassDB.class_exists(probe_class)
    var report := {
        "godot": Engine.get_version_info().get("string", ""),
        "physics_engine": ProjectSettings.get_setting("physics/3d/physics_engine", "DEFAULT"),
        "classes": classes,
    }
    print("OPENGAME_PROBE " + JSON.stringify(report))
    quit()
`;

export type IntegrationProbeResult = {
  godot: string;
  physicsEngine: string;
  classes: Record<string, boolean>;
};

/** Parse the probe line from Godot output; null when absent/malformed. */
export function parseIntegrationProbeOutput(output: string): IntegrationProbeResult | null {
  const line = output.split(/\r?\n/).find(item => item.startsWith('OPENGAME_PROBE '));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.slice('OPENGAME_PROBE '.length)) as Record<string, unknown>;
    if (typeof parsed.physics_engine !== 'string' || typeof parsed.classes !== 'object' || parsed.classes === null) {
      return null;
    }
    const classes: Record<string, boolean> = {};
    for (const [name, value] of Object.entries(parsed.classes as Record<string, unknown>)) {
      classes[name] = value === true;
    }
    return {
      godot: typeof parsed.godot === 'string' ? parsed.godot : '',
      physicsEngine: parsed.physics_engine,
      classes,
    };
  } catch {
    return null;
  }
}
