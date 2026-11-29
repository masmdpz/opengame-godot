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
    name: 'openmotion_godot_validate_project',
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static checks for project.godot, its main scene, scene resource references and declared Android ARM64 GDExtension library paths. This is not an engine parser or runtime test.',
    inputSchema: object({ id: projectId, ...executionGateProperties }, ['id', ...executionGateRequired]),
    annotations: writes,
  },
];
