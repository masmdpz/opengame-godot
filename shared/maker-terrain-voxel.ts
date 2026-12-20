// Terrain / voxel feature resolution for Maker briefs (Terrain3D + Voxel Tools probe).
//
// OpenGame bundles the official Android ARM64 libraries of both addons
// (trimmed, pinned, SHA-256, upstream LICENSE; see
// shared/maker-addon-bundle.ts) when the brief explicitly selects them.
// Auto/keyword requests keep the procedural fallback so ordinary games
// do not grow by megabytes. This module does the honest, testable part:
//
//   - detectTerrainVoxelAddons: given a project file list, report whether
//     the Terrain3D / Voxel Tools addon is actually present with an
//     Android ARM64 library (descriptor alone is not enough to export).
//   - resolveTerrainVoxel: given a brief (prompt/features/tasks plus the
//     explicit `terrain` / `voxel` options below), decide per feature
//     between the real addon, the built-in procedural fallback templates
//     (godot-templates/terrain-generator.gd and
//     godot-templates/voxel-terrain-fallback.gd), or none. A requested
//     addon that is absent degrades with a labeled warning instead of
//     failing the brief or silently claiming the addon was used.
//
// Scene-builder note: motion_godot_build_scene_3d only accepts the node
// types in MAKER_GODOT_3D_NODE_TYPES, which does not include Terrain3D,
// VoxelTerrain, VoxelLodTerrain, or VoxelViewer. Addon scenes therefore
// have to arrive as authored .tscn files in the brief, or be created at
// runtime through ClassDB; the planner must not emit them as structured
// scene nodes. See docs/terrain-voxel-addons.md for the full probe.

export type TerrainModeRequest = 'auto' | 'terrain3d' | 'procedural' | 'none';
export type VoxelModeRequest = 'auto' | 'voxel-tools' | 'procedural' | 'none';

export type TerrainVoxelBriefLike = {
  title?: string;
  summary?: string;
  prompt: string;
  tasks?: Array<{ id?: string; title?: string; kind?: string }>;
  features?: string[];
  /**
   * Explicit terrain option from the brief card:
   * 'terrain3d' asks for the addon, 'procedural' forces the built-in
   * heightmap fallback, 'none' disables terrain, true/'auto' detects
   * from the prompt. Absent means prompt detection only.
   */
  terrain?: TerrainModeRequest | boolean;
  /** Explicit voxel option; same contract as `terrain`. */
  voxel?: VoxelModeRequest | boolean;
  /** Project-relative files the brief already carries (addon detection). */
  files?: Array<{ path: string }>;
};

export type AddonAvailability = {
  /** addons/<dir>/<name>.gdextension descriptor is present. */
  descriptorPresent: boolean;
  /** An Android ARM64 debug/editor library is present under bin/. */
  androidArm64Debug: boolean;
  /** An Android ARM64 release library is present under bin/. */
  androidArm64Release: boolean;
  /** Descriptor plus at least one Android ARM64 library: exportable. */
  usableForAndroid: boolean;
  /** Human-readable missing pieces, empty when fully present. */
  missing: string[];
};

export type TerrainVoxelAddonInfo = {
  id: 'terrain3d' | 'voxel-tools';
  label: string;
  repository: string;
  license: 'MIT';
  /** Pinned upstream release this probe verified against Godot 4.7.2. */
  verifiedRelease: string;
  /** Godot range stated by that release. */
  godotSupport: string;
  addonDir: string;
  descriptor: string;
  /** Runtime node types the addon registers (not scene-builder types). */
  nodeTypes: string[];
  /** Built-in fallback template name in shared/godot-templates.ts. */
  fallbackTemplate: string;
  fallbackTargetPath: string;
};

export const TERRAIN_VOXEL_ADDONS: Record<'terrain3d' | 'voxel-tools', TerrainVoxelAddonInfo> = {
  terrain3d: {
    id: 'terrain3d',
    label: 'Terrain3D',
    repository: 'TokisanGames/Terrain3D',
    license: 'MIT',
    verifiedRelease: 'v1.1.0-stable (Terrain3D_v1.1.0-stable.zip)',
    godotSupport: 'Godot 4.5-4.8+ (release notes); main branch descriptor compatibility_minimum=4.6',
    addonDir: 'addons/terrain_3d',
    descriptor: 'addons/terrain_3d/terrain.gdextension',
    nodeTypes: ['Terrain3D'],
    fallbackTemplate: 'terrain-generator',
    fallbackTargetPath: 'scripts/terrain_generator.gd',
  },
  'voxel-tools': {
    id: 'voxel-tools',
    label: 'Voxel Tools',
    repository: 'Zylann/godot_voxel',
    license: 'MIT',
    verifiedRelease: 'v1.7x GDExtension (GodotVoxelExtension.zip, "for Godot 4.5+")',
    godotSupport: 'Godot 4.5+ for the GDExtension edition; the module edition v1.7 is a custom Godot 4.7.2 build (desktop only, not usable for Android export here)',
    addonDir: 'addons/zylann.voxel',
    descriptor: 'addons/zylann.voxel/voxel.gdextension',
    nodeTypes: ['VoxelTerrain', 'VoxelLodTerrain', 'VoxelViewer'],
    fallbackTemplate: 'voxel-terrain-fallback',
    fallbackTargetPath: 'scripts/voxel_terrain_fallback.gd',
  },
};

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

/**
 * Inspect a project file list for the two addons. A descriptor without an
 * Android ARM64 `.so` under the addon's bin/ directory cannot export to
 * the phone, so it is reported as present-but-unusable, never as ready.
 * Library naming differs per upstream (Terrain3D ships
 * libterrain.android.debug.arm64.so / .release.; Voxel Tools builds
 * libvoxel for editor/template_release targets), so any Android ARM64
 * shared library under bin/ counts, classified by debug/editor vs release.
 */
export function detectTerrainVoxelAddons(
  projectFiles: Iterable<string>,
): Record<'terrain3d' | 'voxel-tools', AddonAvailability> {
  const files = [...projectFiles].map(normalizePath);
  const inspect = (info: TerrainVoxelAddonInfo): AddonAvailability => {
    const descriptorPresent = files.includes(info.descriptor);
    const binPrefix = `${info.addonDir}/bin/`;
    const androidLibs = files.filter((file) => file.startsWith(binPrefix)
      && file.endsWith('.so') && file.includes('android') && file.includes('arm64'));
    const androidArm64Debug = androidLibs.some((file) => /(debug|editor)/.test(file));
    const androidArm64Release = androidLibs.some((file) => /release/.test(file));
    const missing: string[] = [];
    if (!descriptorPresent) missing.push(info.descriptor);
    if (!androidArm64Debug) missing.push(`${info.addonDir}/bin/*android*debug/editor*arm64*.so`);
    if (!androidArm64Release) missing.push(`${info.addonDir}/bin/*android*release*arm64*.so`);
    return {
      descriptorPresent,
      androidArm64Debug,
      androidArm64Release,
      usableForAndroid: descriptorPresent && (androidArm64Debug || androidArm64Release),
      missing,
    };
  };
  return {
    terrain3d: inspect(TERRAIN_VOXEL_ADDONS.terrain3d),
    'voxel-tools': inspect(TERRAIN_VOXEL_ADDONS['voxel-tools']),
  };
}

export type TerrainVoxelFeatureResolution = {
  requested: boolean;
  /** The brief explicitly named the addon (option or prompt). */
  explicitAddon: boolean;
  mode: 'addon' | 'procedural-fallback' | 'none';
  /** One-line label safe to show in the plan/README. */
  label: string;
  /** Labeled degradation warning, present only when mode fell back. */
  warning?: string;
  /** Fallback template to install, present only in fallback mode. */
  fallback?: { template: string; targetPath: string };
};

export type TerrainVoxelResolution = {
  terrain: TerrainVoxelFeatureResolution;
  voxel: TerrainVoxelFeatureResolution;
  addons: Record<'terrain3d' | 'voxel-tools', AddonAvailability>;
  /** Degradation warnings for plan.warnings; empty when nothing degraded. */
  warnings: string[];
  /** Human-readable plan/README lines describing what will really run. */
  planLines: string[];
};

/**
 * Genre relevance for the brief-card options: when the card sends
 * terrain/voxel 'auto' (or true) and the detected genre is one whose
 * core reads as an outdoor/blocky world, the feature is requested even
 * if the prompt never says the keyword. An explicit 'none' always wins,
 * and an absent option stays keyword-only so older briefs do not gain
 * terrain silently. Genres not listed get no auto terrain/voxel.
 */
export const GENRE_TERRAIN_RELEVANCE: Record<string, boolean> = {
  survival: true, rpg: true, 'battle-royale': true, racing: true,
  horror: true, roguelike: true, platformer: true, shooter: true,
};
export const GENRE_VOXEL_RELEVANCE: Record<string, boolean> = {
  survival: true, roguelike: true, platformer: true, puzzle: true,
};

export function genreTerrainVoxelHint(genre: string | null | undefined): {
  terrain: boolean; voxel: boolean; line: string | null;
} {
  if (!genre) return { terrain: false, voxel: false, line: null };
  const terrain = Boolean(GENRE_TERRAIN_RELEVANCE[genre]);
  const voxel = Boolean(GENRE_VOXEL_RELEVANCE[genre]);
  if (!terrain && !voxel) return { terrain, voxel, line: null };
  const parts = [terrain && 'terrain', voxel && 'voxel'].filter(Boolean).join('/');
  return {
    terrain, voxel,
    line: `Genre option hint: the ${genre} core is an outdoor-world genre, so the brief-card ${parts} option ('auto'/'terrain3d'/'voxel-tools'/'procedural') is relevant; 'none' disables it and an absent option stays keyword-only.`,
  };
}

const NEGATED = /(tanpa|bukan|no |not |non[- ]|without|jangan)/;
const TERRAIN_KEYWORDS = /(terrain|heightmap|open world|dunia terbuka|landscape|bentang alam|perbukitan|pegunungan|bukit|lembah)/;
const VOXEL_KEYWORDS = /(voxel|minecraft|blocky|dunia blok|blok[- ]blok|terrain (bisa )?dihancurkan|destructible terrain|bisa digali|diggable)/;

function briefClauses(brief: TerrainVoxelBriefLike): string[] {
  return [
    ...(brief.features ?? []).map((feature) => String(feature)),
    ...(brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`),
    ...String(brief.prompt ?? '').split(/[\n.;!?]+/),
    brief.title ?? '',
    brief.summary ?? '',
  ].map((clause) => clause.toLowerCase()).filter(Boolean);
}

function clauseRequests(clauses: string[], pattern: RegExp): boolean {
  return clauses.some((clause) => pattern.test(clause) && !NEGATED.test(clause));
}

function resolveFeature(args: {
  info: TerrainVoxelAddonInfo;
  option: TerrainModeRequest | VoxelModeRequest | boolean | undefined;
  addonOptionValue: string;
  keywordRequested: boolean;
  /** Brief option 'auto'/true plus a genre where the feature is relevant. */
  genreAutoRequested?: boolean;
  explicitInPrompt: boolean;
  availability: AddonAvailability;
  fallbackLimits: string;
}): TerrainVoxelFeatureResolution {
  const { info, availability } = args;
  const option = args.option === true ? 'auto' : args.option === false ? 'none' : args.option;
  const explicitAddon = option === args.addonOptionValue || args.explicitInPrompt;
  const requested = option === 'none' ? false
    : option === 'procedural' || explicitAddon || args.keywordRequested
      || Boolean(args.genreAutoRequested);
  if (!requested) {
    return { requested: false, explicitAddon: false, mode: 'none', label: `${info.label}: not requested` };
  }
  if (option !== 'procedural' && (availability.usableForAndroid || explicitAddon)) {
    return {
      requested: true,
      explicitAddon,
      mode: 'addon',
      label: availability.usableForAndroid
        ? `${info.label} addon (${info.verifiedRelease}, ${info.license})`
        : `${info.label} addon bundled by OpenGame (Android ARM64, ${info.verifiedRelease}, ${info.license}; on-device loading unverified)`,
    };
  }
  const reason = option === 'procedural'
    ? 'the brief selected the procedural fallback'
    : availability.descriptorPresent
      ? `${info.descriptor} is present but no Android ARM64 library was found under ${info.addonDir}/bin/`
      : `the ${info.label} addon was not explicitly selected (auto/keyword requests keep the fallback so games stay small) and ${info.addonDir}/ was not present in the project files`;
  return {
    requested: true,
    explicitAddon,
    mode: 'procedural-fallback',
    label: `${info.label} degraded (labeled): procedural fallback template ${info.fallbackTemplate}`,
    warning: `${info.label} degraded (labeled): ${reason}, so the built-in procedural fallback (${info.fallbackTargetPath}, template ${info.fallbackTemplate}) is used instead of the ${info.label} addon. ${args.fallbackLimits} Select the ${info.label} option explicitly to bundle the official Android ARM64 addon (${info.verifiedRelease}, ${info.license}) into the game.`,
    fallback: { template: info.fallbackTemplate, targetPath: info.fallbackTargetPath },
  };
}

/**
 * Resolve terrain/voxel for a brief against the files the project will
 * actually contain. `projectFiles` defaults to the brief's own file list;
 * callers that already know the target project contents should pass them.
 */
export function resolveTerrainVoxel(
  brief: TerrainVoxelBriefLike,
  options: { projectFiles?: Iterable<string>; genre?: string | null } = {},
): TerrainVoxelResolution {
  const hint = genreTerrainVoxelHint(options.genre);
  const projectFiles = options.projectFiles
    ?? (brief.files ?? []).map((file) => file.path);
  const addons = detectTerrainVoxelAddons(projectFiles);
  const clauses = briefClauses(brief);
  const terrain = resolveFeature({
    info: TERRAIN_VOXEL_ADDONS.terrain3d,
    option: brief.terrain,
    addonOptionValue: 'terrain3d',
    keywordRequested: clauseRequests(clauses, TERRAIN_KEYWORDS),
    genreAutoRequested: (brief.terrain === 'auto' || brief.terrain === true) && hint.terrain,
    explicitInPrompt: clauseRequests(clauses, /terrain ?3d/),
    availability: addons.terrain3d,
    fallbackLimits: 'The fallback is a single heightmap mesh: no sculpting/painting editor tools, texture splatting, clipmap LOD, foliage instancer, or multi-region streaming.',
  });
  const voxel = resolveFeature({
    info: TERRAIN_VOXEL_ADDONS['voxel-tools'],
    option: brief.voxel,
    addonOptionValue: 'voxel-tools',
    keywordRequested: clauseRequests(clauses, VOXEL_KEYWORDS),
    genreAutoRequested: (brief.voxel === 'auto' || brief.voxel === true) && hint.voxel,
    explicitInPrompt: clauseRequests(clauses, /(voxel ?tools|godot_voxel|zylann)/),
    availability: addons['voxel-tools'],
    fallbackLimits: 'The fallback is one finite blocky chunk: no infinite streaming, LOD/transvoxel smooth terrain, block library/textures, SQLite/region-file persistence, or multiplayer voxel sync.',
  });
  const warnings = [terrain.warning, voxel.warning].filter((warning): warning is string => Boolean(warning));
  const planLines: string[] = [];
  if (terrain.mode === 'addon') {
    planLines.push('Terrain3D addon: scripts/addon_world.gd creates the Terrain3D node via ClassDB at runtime, sets data_directory=res://terrain_data, Terrain3DMaterial max_regions=128 with the auto shader, Terrain3DAssets, and imports a seeded runtime heightmap (Image FORMAT_RF via data.import_images); last_mode reports terrain3d vs terrain3d-node-only honestly. No authored per-region .res data, painted textures, or foliage instancer are generated; on-device loading is unverified.');
  } else if (terrain.mode === 'procedural-fallback') {
    planLines.push('Procedural terrain fallback: seeded FastNoiseLite heightmap mesh with HeightMapShape3D collision (scripts/terrain_generator.gd); height_at(x, z) places objects on the surface.');
  }
  if (voxel.mode === 'addon') {
    planLines.push('Voxel Tools addon: scripts/addon_world.gd creates VoxelTerrain via ClassDB at runtime with VoxelGeneratorNoise2D on the TYPE channel (seeded FastNoiseLite), VoxelMesherBlocky with a VoxelBlockyLibrary (empty + cube models), one StandardMaterial3D slot, and a VoxelViewer (view_distance=64, collisions+visuals); last_mode reports voxel-tools vs voxel-tools-node-only honestly. No VoxelLodTerrain/Transvoxel smooth terrain, block textures, or persistence stream are generated; on-device loading is unverified.');
  } else if (voxel.mode === 'procedural-fallback') {
    planLines.push('Procedural voxel fallback: seeded blocky heightmap chunk with exposed-face meshing, vertex colors, concave collision, and set_block/get_block editing (scripts/voxel_terrain_fallback.gd).');
  }
  return { terrain, voxel, addons, warnings, planLines };
}
