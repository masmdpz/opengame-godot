import { executionGateProperties, executionGateRequired, executionCreateGateRequired } from './game-execution.ts';
const reads = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const projectId = { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$' };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
});

export const godotTools = [
  {
    name: 'openmotion_godot_create_project',
    title: 'OpenGame · Create Godot Project',
    description: 'Create an isolated Godot 4.7 project using the Compatibility renderer. Stores projects in the workspace godot-projects folder, or OPENGAME_GODOT_PROJECTS_DIR when configured. Creates project.godot, main.tscn and scripts/main.gd. Does not run Godot or build an APK.',
    inputSchema: object({
      ...executionGateProperties,
      name: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$', description: 'Unique lowercase project folder ID.' },
      displayName: { type: 'string', minLength: 1, maxLength: 80 },
    }, ['name', ...executionCreateGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_get_project',
    title: 'OpenGame · Get Godot Project',
    description: 'Read project metadata and a bounded relative file inventory. Hidden and cache folders are omitted.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
  {
    name: 'openmotion_godot_read_file',
    title: 'OpenGame · Read Godot File',
    description: 'Read one UTF-8 source or configuration file by project-relative path. Hidden folders, traversal and symlinks are rejected.',
    inputSchema: object({ id: projectId, path: { type: 'string', minLength: 1, maxLength: 240 } }, ['id', 'path']),
    annotations: reads,
  },
  {
    name: 'openmotion_godot_write_files',
    title: 'OpenGame · Write Godot Files',
    description: 'Create or replace 1–100 UTF-8 source files in a project. Supports Godot scenes, scripts, resources, shaders, GDExtension descriptors, C/C++ sources and headers, Python helpers, and common build files. Binary assets and compiled .so files are not accepted.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      files: {
        type: 'array', minItems: 1, maxItems: 100,
        items: object({
          path: { type: 'string', minLength: 1, maxLength: 240 },
          content: { type: 'string', maxLength: 8388608 },
        }, ['path', 'content']),
      },
    }, ['id', 'files', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_build_scene',
    title: 'OpenGame · Build Godot 2D Scene',
    description: 'Generate a deterministic Godot 4.7 2D scene (.tscn) from a structured node tree instead of raw scene text. Supports a bounded 2D node subset: transforms, visibility, z-index, script attachments as ExtResources, collision shapes as SubResources, Polygon2D/Line2D geometry, and Sprite2D textures. Referenced scripts and textures must already exist in the project. The generated scene is written through the execution gate and journaled transaction. This does not run the Godot editor or validate runtime behavior.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      scenePath: { type: 'string', minLength: 6, maxLength: 240, pattern: '^[A-Za-z0-9_./-]+\\.tscn$', description: 'Project-relative .tscn path to create or replace.' },
      rootName: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_][A-Za-z0-9_ -]{0,63}$' },
      rootType: { type: 'string', enum: ['Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'Node'] },
      rootScript: { type: 'string', minLength: 1, maxLength: 240, description: 'Optional project-relative .gd script path for the root node.' },
      nodes: {
        type: 'array', minItems: 0, maxItems: 200,
        items: object({
          name: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_][A-Za-z0-9_ -]{0,63}$' },
          type: { type: 'string', enum: ['Node', 'Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'CollisionShape2D', 'Polygon2D', 'Line2D', 'Sprite2D', 'Camera2D', 'Marker2D'] },
          parent: { type: 'string', minLength: 1, maxLength: 240, description: 'Root-relative parent path: "." for the root, or a previously declared node path such as "Player" or "Player/Visual". Defaults to ".".' },
          position: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
          rotation: { type: 'number', description: 'Rotation in radians.' },
          scale: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
          visible: { type: 'boolean' },
          zIndex: { type: 'integer', minimum: -4096, maximum: 4096 },
          script: { type: 'string', minLength: 1, maxLength: 240, description: 'Optional project-relative .gd script path.' },
          shape: object({
            kind: { type: 'string', enum: ['rectangle', 'circle', 'capsule'] },
            size: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Rectangle width and height.' },
            radius: { type: 'number' },
            height: { type: 'number', description: 'Capsule total height.' },
          }, ['kind']),
          polygon: { type: 'array', minItems: 3, maxItems: 512, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
          points: { type: 'array', minItems: 2, maxItems: 512, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
          width: { type: 'number', description: 'Line2D width.' },
          color: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4, description: 'RGBA components in the range 0–1; alpha defaults to 1.' },
          texture: { type: 'string', minLength: 1, maxLength: 240, description: 'Optional project-relative texture path for Sprite2D.' },
        }, ['name', 'type']),
      },
    }, ['id', 'scenePath', 'rootName', 'rootType', 'nodes', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_import_asset',
    title: 'OpenGame · Import Godot Asset',
    description: 'Import one binary asset (PNG, JPEG, WebP, WAV, or Ogg) from an absolute local file path on the OpenGame host into a Godot project. Validates the file signature against its extension, copies it through the execution gate and journaled transaction, and returns its SHA-256 hash. Godot generates import metadata when the project is opened in the editor; this tool does not run the editor.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      sourcePath: { type: 'string', minLength: 1, maxLength: 1024, description: 'Absolute path to the asset file on the local OpenGame host.' },
      targetPath: { type: 'string', minLength: 5, maxLength: 240, pattern: '^[A-Za-z0-9_./-]+\\.(png|jpg|jpeg|webp|wav|ogg)$', description: 'Project-relative destination path; its extension must match the source asset type.' },
    }, ['id', 'sourcePath', 'targetPath', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_install_android_arm64_extension',
    title: 'OpenGame · Install Android ARM64 GDExtension',
    description: 'Install a user-supplied Android ARM64 Debug and Release .so pair from local filesystem paths on the OpenGame host. Checks ELF64 little-endian AArch64 headers, copies the libraries into bin/android and generates a Godot 4.7 .gdextension descriptor. Does not compile the C++ sources or test loading in Godot.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      extensionName: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$' },
      entrySymbol: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,99}$' },
      className: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,99}$', description: 'Optional registered Godot class name; returned as integration metadata.' },
      sourceDebugPath: { type: 'string', minLength: 1, maxLength: 1024, description: 'Absolute path to the compiled Debug .so on the local OpenGame host.' },
      sourceReleasePath: { type: 'string', minLength: 1, maxLength: 1024, description: 'Absolute path to the compiled Release .so on the local OpenGame host.' },
    }, ['id', 'extensionName', 'entrySymbol', 'sourceDebugPath', 'sourceReleasePath', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_prepare_android_export',
    title: 'OpenGame · Prepare Godot Android Export',
    description: 'Prepare a Godot 4.7 Android export preset without building an APK. Writes or updates the Android preset in export_presets.cfg (ARM64, package name, version code/name), ensures a project icon (generating a placeholder icon.svg when none exists), and optionally sets handheld orientation in project.godot, all through the execution gate and journaled transaction. Returns a static readiness report. Export templates, the Android SDK/JDK, release signing, and the actual APK/AAB export still require Godot editor verification; this tool never claims APK success.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      packageName: { type: 'string', minLength: 3, maxLength: 128, pattern: '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$', description: 'Android application ID in reverse-domain form, for example com.example.mygame.' },
      versionName: { type: 'string', minLength: 1, maxLength: 32, pattern: '^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$', description: 'User-visible version name, for example 1.0.0.' },
      versionCode: { type: 'integer', minimum: 1, maximum: 2100000000, description: 'Android version code; must increase for every distributed build.' },
      orientation: { type: 'string', enum: ['landscape', 'portrait'], description: 'Optional handheld orientation written to project.godot display settings.' },
      iconPath: { type: 'string', minLength: 5, maxLength: 240, pattern: '^[A-Za-z0-9_./-]+\\.(svg|png)$', description: 'Optional existing project-relative .svg or .png icon. When omitted, an existing configured icon is kept, an existing icon.svg is reused, or a placeholder icon.svg is generated.' },
    }, ['id', 'packageName', 'versionName', 'versionCode', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_export_archive',
    title: 'OpenGame · Export Godot Project Archive',
    description: 'Export a revision-bound ZIP archive of a Godot project for handoff or backup. The archive contains the project files under a top-level project folder, excludes hidden editor cache and transaction directories, and is written to the workspace godot-archives folder with a SHA-256 checksum. Requires the execution gate and the exact current project revision; the project itself is not modified.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
    }, ['id', ...executionGateRequired]),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_validate_project',
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static checks for project.godot, its main scene, scene resource references and declared Android ARM64 GDExtension library paths. Set runtime=true to also run headless Godot import and main-scene boot validation in a temporary copy when a Godot binary is configured with OPENGAME_GODOT_BIN or available as godot/godot4 on PATH; runtime validation records separate revision-bound evidence and reports unavailable when no binary can be used.',
    inputSchema: object({
      id: projectId,
      ...executionGateProperties,
      runtime: { type: 'boolean', description: 'When true, run headless Godot runtime validation after static checks pass.' },
      runtimeIterations: { type: 'integer', minimum: 1, maximum: 600, description: 'Main-scene iterations for the headless boot check; defaults to 5.' },
      runtimeTimeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, description: 'Per-command timeout for headless Godot checks; defaults to 120000.' },
    }, ['id', ...executionGateRequired]),
    annotations: writes,
  },
];
