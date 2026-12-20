// Maker preview package content (Batch 11 preview-before-generate).
//
// Pure builder: from a Maker brief + its execution plan it derives the
// preview package the user reviews BEFORE approving generation —
//   - code samples: real excerpts of the scaffold files the plan will
//     write (never invented snippets),
//   - the feature list the generated game will carry (genre systems,
//     scaffold systems, README-MAKER systems, mapped preview tasks),
//   - an OpenUI Lang card describing the preview UI, validated with the
//     in-repo OpenUI subset validator before it ships,
//   - a Sculta-Pipe geometry program for a representative prop/structure
//     (executed by the gateway only when a sculta WASM install is
//     configured; otherwise labeled unavailable, never faked),
//   - a structured report (JSON shape + Markdown rendering).
//
// Rendering (Godot screenshot / frame sequence / video) and artifact
// storage live in gateway/maker-preview.ts; this module does no I/O.
import {
  describeMakerModelSelection,
  type MakerBriefInput,
  type MakerExecutionPlan,
} from './maker-planner.ts';
import { detectMakerGenre, GENRE_INFO } from './maker-genres.ts';
import { detectScaffoldFeatures, mapPreviewTasks, scaffoldSystemList } from './maker-scaffold.ts';
import { openUiString, validateOpenUiLang, type OpenUiValidation } from './openui-validator.ts';

export type MakerPreviewCodeSample = {
  path: string;
  language: string;
  /** Total bytes of the file the plan will write. */
  totalBytes: number;
  /** 1-based first line of the excerpt within the full file. */
  startLine: number;
  excerpt: string;
  truncated: boolean;
};

export type MakerPreviewFeature = {
  name: string;
  source: 'genre-core' | 'scaffold' | 'readme' | 'preview-task' | 'plan';
  detail?: string;
};

export type MakerPreviewContent = {
  title: string;
  summary: string;
  projectId: string;
  engine: string;
  subtype: string;
  genre: { id: string; label: string; degraded: boolean; requestedLabel?: string; core: boolean; statusLabel: string } | null;
  features: MakerPreviewFeature[];
  unmappedTasks: string[];
  codeSamples: MakerPreviewCodeSample[];
  /** Every file the plan will write, with byte sizes. */
  plannedFiles: Array<{ path: string; bytes: number }>;
  scenes: Array<{ scenePath: string; nodes: number }>;
  tasks: Array<{ id: string; title: string; dependsOn: string[] }>;
  estimates: MakerExecutionPlan['estimates'];
  limitsAcknowledged: string[];
  warnings: string[];
  modelSelection: MakerExecutionPlan['modelSelection'] | null;
  openUi: { source: string; validation: OpenUiValidation };
  sculta: { program: string; part: string; purpose: string };
};

const SAMPLE_FILE_PRIORITY = [
  'scripts/main.gd', 'scripts/hero.gd', 'scripts/bot.gd',
  'scripts/player.gd', 'scripts/enemy.gd', 'README-MAKER.md',
];
const MAX_SAMPLES = 4;
const MAX_EXCERPT_LINES = 60;
const MAX_EXCERPT_CHARS = 6000;

function languageOf(filePath: string): string {
  if (filePath.endsWith('.gd')) return 'gdscript';
  if (filePath.endsWith('.md')) return 'markdown';
  if (filePath.endsWith('.tscn')) return 'godot-scene';
  if (filePath.endsWith('.json')) return 'json';
  return 'text';
}

/** Files the plan's write_files steps will write, in step order. */
export function plannedWriteFiles(plan: MakerExecutionPlan): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [];
  for (const step of plan.steps) {
    if (step.tool !== 'motion_godot_write_files') continue;
    const list = step.args.files;
    if (!Array.isArray(list)) continue;
    for (const entry of list as Array<{ path?: unknown; content?: unknown }>) {
      if (typeof entry?.path === 'string' && typeof entry?.content === 'string') {
        files.push({ path: entry.path, content: entry.content });
      }
    }
  }
  return files;
}

function excerptOf(content: string): { excerpt: string; truncated: boolean } {
  const lines = content.split('\n');
  let excerpt = lines.slice(0, MAX_EXCERPT_LINES).join('\n');
  let truncated = lines.length > MAX_EXCERPT_LINES;
  if (excerpt.length > MAX_EXCERPT_CHARS) {
    excerpt = excerpt.slice(0, MAX_EXCERPT_CHARS);
    truncated = true;
  }
  return { excerpt, truncated };
}

function readmeSystems(files: Array<{ path: string; content: string }>): string[] {
  const readme = files.find((file) => file.path === 'README-MAKER.md');
  if (!readme) return [];
  const systems: string[] = [];
  let inSystems = false;
  for (const line of readme.content.split('\n')) {
    if (/^##\s/.test(line)) inSystems = /implemented systems/i.test(line);
    else if (inSystems && line.startsWith('- ')) systems.push(line.slice(2).trim());
  }
  return systems;
}

/**
 * Sculta-Pipe program for one representative structure of the game.
 * Deterministic per genre so preview revisions are comparable. Executed
 * only when a sculta WASM install is configured on the host.
 */
export function scultaProgramFor(brief: MakerBriefInput, genreId: string | null): { program: string; part: string; purpose: string } {
  const features = detectScaffoldFeatures(brief);
  if (features.moba || genreId === 'tower-defense') {
    return {
      part: 'turret',
      purpose: 'Representative lane turret geometry (base, shaft, crystal) generated with sculta WASM',
      program: [
        'base = box(3.2, 3.2, 0.8) | mat("stone_dark", color=(0.32, 0.34, 0.4), roughness=0.9)',
        'shaft = cyl(0.9, 4.6) | mat("stone", color=(0.55, 0.57, 0.62), roughness=0.85)',
        'collar = cyl(1.35, 0.5) | mat("trim", color=(0.75, 0.6, 0.25), metallic=0.6, roughness=0.4)',
        'crystal = box(0.9, 0.9, 1.6) | mat("crystal", color=(0.25, 0.75, 0.95), roughness=0.15)',
      ].join('\n'),
    };
  }
  if (genreId === 'racing') {
    return {
      part: 'checkpoint_arch',
      purpose: 'Representative checkpoint arch geometry generated with sculta WASM',
      program: [
        'pillar_l = box(0.6, 0.6, 5.0) | mat("arch", color=(0.85, 0.3, 0.2), roughness=0.6)',
        'pillar_r = box(0.6, 0.6, 5.0) | mat("arch", color=(0.85, 0.3, 0.2), roughness=0.6)',
        'beam = box(7.0, 0.6, 0.8) | mat("beam", color=(0.95, 0.85, 0.2), roughness=0.5)',
      ].join('\n'),
    };
  }
  if (genreId === 'platformer' || genreId === 'runner') {
    return {
      part: 'goal_flag',
      purpose: 'Representative goal flag geometry generated with sculta WASM',
      program: [
        'pole = cyl(0.09, 4.2) | mat("pole", color=(0.8, 0.8, 0.85), metallic=0.7, roughness=0.35)',
        'flag = box(1.5, 0.08, 0.95) | mat("flag", color=(0.2, 0.75, 0.35), roughness=0.7)',
        'base = cyl(0.55, 0.35) | mat("base", color=(0.4, 0.4, 0.45), roughness=0.9)',
      ].join('\n'),
    };
  }
  return {
    part: 'hero_statue',
    purpose: 'Representative hero statue geometry generated with sculta WASM',
    program: [
      'pedestal = box(2.4, 2.4, 0.7) | mat("stone_dark", color=(0.35, 0.36, 0.42), roughness=0.9)',
      'body = cyl(0.65, 2.6) | mat("bronze", color=(0.65, 0.45, 0.25), metallic=0.8, roughness=0.35)',
      'head = cyl(0.42, 0.8) | mat("bronze", color=(0.7, 0.5, 0.3), metallic=0.8, roughness=0.3)',
    ].join('\n'),
  };
}

/** OpenUI Lang card for the preview, validated before it ships. */
export function previewOpenUiCard(content: {
  title: string;
  summary: string;
  genreLabel: string | null;
  features: MakerPreviewFeature[];
  warnings: string[];
}): { source: string; validation: OpenUiValidation } {
  const featureItems = content.features.slice(0, 8)
    .map((feature) => `    ListItem(${openUiString(feature.name)})`)
    .join(',\n');
  const lines = [
    `title = Heading(${openUiString(content.title)})`,
    `summary = Text(${openUiString(content.summary)})`,
  ];
  if (content.genreLabel) lines.push(`genre = Badge(${openUiString(content.genreLabel)})`);
  lines.push(
    'features = List([',
    featureItems || '    ListItem("Gameplay core")',
    '])',
  );
  if (content.warnings.length) {
    lines.push(`warnings = Text(${openUiString(`${content.warnings.length} catatan preview — lihat laporan lengkap`)})`);
  }
  const children = ['title', 'summary', ...(content.genreLabel ? ['genre'] : []), 'features',
    ...(content.warnings.length ? ['warnings'] : [])];
  lines.push(`root = Card([${children.join(', ')}])`);
  const source = `${lines.join('\n')}\n`;
  return { source, validation: validateOpenUiLang(source) };
}

/** Build the full preview content for one brief + plan. */
export function buildMakerPreviewContent(
  brief: MakerBriefInput,
  plan: MakerExecutionPlan,
): MakerPreviewContent {
  const files = plannedWriteFiles(plan);
  const genreDetection = plan.engine === 'godot' ? detectMakerGenre(brief) : null;
  const scaffoldFeatures = detectScaffoldFeatures(brief);
  const features: MakerPreviewFeature[] = [];
  const seen = new Set<string>();
  const addFeature = (name: string, source: MakerPreviewFeature['source'], detail?: string) => {
    const key = name.toLowerCase();
    if (!name.trim() || seen.has(key)) return;
    seen.add(key);
    features.push({ name: name.trim(), source, ...(detail ? { detail } : {}) });
  };

  if (genreDetection) {
    const info = GENRE_INFO[genreDetection.genre];
    addFeature(`${info.label} core`, 'genre-core', info.objective);
    for (const system of info.systems) addFeature(system, 'genre-core');
    addFeature(`Controls: ${info.controls}`, 'genre-core');
  } else if (plan.engine === 'godot' && plan.subtype === '3d') {
    for (const system of scaffoldSystemList(scaffoldFeatures)) addFeature(system, 'scaffold');
  }
  for (const system of readmeSystems(files)) addFeature(system, 'readme');
  const mapping = mapPreviewTasks(brief.tasks, genreDetection?.genre ?? null);
  for (const entry of mapping.mapped) {
    addFeature(entry.title, 'preview-task', `Implemented by: ${entry.system}`);
  }
  if (plan.modelSelection) {
    addFeature(
      `Model pilihan pengguna tercatat: ${describeMakerModelSelection(plan.modelSelection)}`,
      'plan',
    );
  }

  const ranked = [...files].sort((a, b) => {
    const rank = (filePath: string) => {
      const index = SAMPLE_FILE_PRIORITY.indexOf(filePath);
      return index === -1 ? SAMPLE_FILE_PRIORITY.length : index;
    };
    return rank(a.path) - rank(b.path) || b.content.length - a.content.length;
  });
  const codeSamples = ranked.slice(0, MAX_SAMPLES).map((file) => {
    const { excerpt, truncated } = excerptOf(file.content);
    return {
      path: file.path,
      language: languageOf(file.path),
      totalBytes: Buffer.byteLength(file.content, 'utf8'),
      startLine: 1,
      excerpt,
      truncated,
    };
  });

  const genre = genreDetection
    ? {
        id: genreDetection.genre,
        label: GENRE_INFO[genreDetection.genre].label,
        degraded: genreDetection.degraded,
        ...(genreDetection.requestedLabel ? { requestedLabel: genreDetection.requestedLabel } : {}),
        // Honest chip data for the UI: a degraded (non-core) request must
        // not be presented as the requested genre.
        core: !genreDetection.degraded,
        statusLabel: genreDetection.degraded
          ? `${genreDetection.requestedLabel} — belum ada core sendiri; core terdekat ${GENRE_INFO[genreDetection.genre].label} (bukan game ${genreDetection.requestedLabel})`
          : `${GENRE_INFO[genreDetection.genre].label} — core playable Maker`,
      }
    : scaffoldFeatures.moba && plan.engine === 'godot'
      ? { id: 'moba', label: 'MOBA 5v5', degraded: false, core: true, statusLabel: 'MOBA 5v5 — core playable Maker' }
      : plan.engine === 'web'
        ? {
            id: 'web-template', label: 'Web genre template', degraded: true, core: false,
            statusLabel: 'Web genre template — scaffold Game Studio, bukan core genre Maker Godot',
          }
        : null;

  const openUi = previewOpenUiCard({
    title: plan.title,
    summary: plan.summary,
    genreLabel: genre?.label ?? null,
    features,
    warnings: plan.warnings,
  });

  return {
    title: plan.title,
    summary: plan.summary,
    projectId: plan.projectId,
    engine: plan.engine,
    subtype: plan.subtype,
    genre,
    features,
    unmappedTasks: mapping.unmapped,
    codeSamples,
    plannedFiles: files.map((file) => ({
      path: file.path,
      bytes: Buffer.byteLength(file.content, 'utf8'),
    })),
    scenes: plan.estimates.nodesPerScene.map((scene) => ({
      scenePath: scene.scenePath,
      nodes: scene.nodes,
    })),
    tasks: plan.tasks.map((task) => ({ id: task.id, title: task.title, dependsOn: task.dependsOn })),
    estimates: plan.estimates,
    limitsAcknowledged: plan.limitsAcknowledged,
    warnings: plan.warnings,
    modelSelection: plan.modelSelection ?? null,
    openUi,
    sculta: scultaProgramFor(brief, genreDetection?.genre ?? null),
  };
}

/**
 * Apply revision feedback to a parent brief without starting over: the
 * original brief (project, engine, scenes, assets, model selection) is
 * retained, an optional structured patch is merged, and the feedback
 * text is appended to the prompt as an explicit revision instruction so
 * genre/feature detection and the scaffold see it. Returns the new brief
 * plus a human-readable list of what changed.
 */
export function applyPreviewRevision(
  parentBrief: MakerBriefInput,
  feedback: string,
  patch?: Record<string, unknown>,
): { brief: MakerBriefInput; changes: string[] } {
  const changes: string[] = [];
  const brief: MakerBriefInput = JSON.parse(JSON.stringify(parentBrief)) as MakerBriefInput;
  const PATCHABLE = new Set([
    'title', 'summary', 'displayName', 'genre', 'style', 'setting',
    'orientation', 'features', 'skeletalAnimation', 'multiplayer',
    'templateId', 'plannerModel', 'assignments', 'referenceImage',
  ]);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!PATCHABLE.has(key)) {
      changes.push(`patch field '${key}' ignored (not revisable; project identity and structure are retained)`);
      continue;
    }
    (brief as Record<string, unknown>)[key] = value;
    changes.push(`patched ${key}`);
  }
  const note = feedback.trim();
  if (note) {
    brief.prompt = `${brief.prompt}\n\n[Revisi preview] ${note}`;
    changes.push('feedback appended to prompt as revision instruction');
  }
  return { brief, changes };
}

/** Diff summary between two preview contents (revision reporting). */
export function diffPreviewContent(
  before: MakerPreviewContent,
  after: MakerPreviewContent,
): { featuresAdded: string[]; featuresRemoved: string[]; filesChanged: string[]; genreChanged: boolean } {
  const beforeFeatures = new Set(before.features.map((feature) => feature.name));
  const afterFeatures = new Set(after.features.map((feature) => feature.name));
  const beforeFiles = new Map(before.plannedFiles.map((file) => [file.path, file.bytes]));
  const filesChanged = after.plannedFiles
    .filter((file) => beforeFiles.get(file.path) !== file.bytes)
    .map((file) => file.path);
  return {
    featuresAdded: [...afterFeatures].filter((name) => !beforeFeatures.has(name)),
    featuresRemoved: [...beforeFeatures].filter((name) => !afterFeatures.has(name)),
    filesChanged,
    genreChanged: (before.genre?.id ?? null) !== (after.genre?.id ?? null),
  };
}

/** Markdown rendering of the structured preview report. */
export function previewReportMarkdown(input: {
  previewId: string;
  revision: number;
  parentPreviewId: string | null;
  content: MakerPreviewContent;
  render: { status: string; detail: string };
  video: { status: string; detail: string };
  geometry: { status: string; detail: string };
  forma: { status: string; detail: string };
  feedback?: string;
  changes?: string[];
}): string {
  const { content } = input;
  const lines: string[] = [
    `# Preview Maker — ${content.title}`,
    '',
    `- Preview: \`${input.previewId}\` revision ${input.revision}${input.parentPreviewId ? ` (revisi dari \`${input.parentPreviewId}\`)` : ''}`,
    `- Project: \`${content.projectId}\` · ${content.engine}/${content.subtype}${content.genre ? ` · genre ${content.genre.label}${content.genre.degraded ? ` (diminta: ${content.genre.requestedLabel}, didegradasi berlabel)` : ''}` : ''}`,
    `- Ringkasan: ${content.summary}`,
  ];
  if (content.modelSelection) {
    lines.push(`- Model pilihan pengguna: ${describeMakerModelSelection(content.modelSelection)}`);
  }
  if (input.feedback) lines.push(`- Feedback revisi: ${input.feedback}`);
  if (input.changes?.length) lines.push(`- Perubahan revisi: ${input.changes.join('; ')}`);
  lines.push(
    '',
    '## Fitur yang akan tersedia',
    ...content.features.map((feature) => `- ${feature.name} _(${feature.source})_${feature.detail ? ` — ${feature.detail}` : ''}`),
  );
  if (content.unmappedTasks.length) {
    lines.push('', '## Task preview yang belum terpetakan ke sistem terimplementasi',
      ...content.unmappedTasks.map((task) => `- ${task}`));
  }
  lines.push(
    '',
    '## File yang akan digenerate',
    ...content.plannedFiles.map((file) => `- \`${file.path}\` (${file.bytes} bytes)`),
    '',
    '## Contoh coding (kutipan file scaffold yang akan ditulis)',
  );
  for (const sample of content.codeSamples) {
    lines.push('', `### \`${sample.path}\` (${sample.totalBytes} bytes${sample.truncated ? ', kutipan' : ''})`,
      '```' + sample.language, sample.excerpt, '```');
  }
  const openUiValidation = content.openUi.validation;
  lines.push(
    '',
    '## Render preview',
    `- Gambar: ${input.render.status} — ${input.render.detail}`,
    `- Video: ${input.video.status} — ${input.video.detail}`,
    `- Geometri sculta: ${input.geometry.status} — ${input.geometry.detail}`,
    `- Forma worker: ${input.forma.status} — ${input.forma.detail}`,
    `- Kartu UI OpenUI: ${openUiValidation.ok ? `valid (${openUiValidation.components.join(', ')})` : `INVALID: ${'error' in openUiValidation ? openUiValidation.error : 'unknown'}`}`,
    '',
    '## Estimasi & batas',
    `- Node per scene: ${content.scenes.map((scene) => `${scene.scenePath}=${scene.nodes}`).join(', ') || '-'}`,
    `- File terestimasi: ${content.estimates.estimatedFiles}, arsip terestimasi: ${content.estimates.estimatedArchiveBytes} bytes`,
    `- Batas diakui: ${content.limitsAcknowledged.join(', ')}`,
  );
  if (content.warnings.length) {
    lines.push('', '## Catatan / degradasi berlabel', ...content.warnings.map((warning) => `- ${warning}`));
  }
  lines.push('', '_Preview ini dibuat sebelum generate: belum ada proyek yang ditulis atau disetujui. Setujui plan untuk menjalankan generate._', '');
  return lines.join('\n');
}
