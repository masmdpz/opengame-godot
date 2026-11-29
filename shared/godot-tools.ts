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
    description: 'Create a new Godot 4.7 project in the isolated godot-projects workspace, or in OPENGAME_GODOT_PROJECTS_DIR when that environment variable is set (useful for an Android shared-storage folder). Generates project.godot, main.tscn and scripts/main.gd using the Compatibility renderer for Android-friendly defaults. Does not run Godot or build an APK.',
    inputSchema: object({
      name: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$', description: 'Unique lowercase project folder ID.' },
      displayName: { type: 'string', minLength: 1, maxLength: 80 },
    }, ['name']),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_get_project',
    title: 'OpenGame · Get Godot Project',
    description: 'Read a Godot project summary and its relative file inventory. Ignores Godot cache folders and does not read file contents.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
  {
    name: 'openmotion_godot_read_file',
    title: 'OpenGame · Read Godot File',
    description: 'Read one UTF-8 Godot project source or configuration file using a project-relative path. Hidden folders, traversal and symlinks are rejected.',
    inputSchema: object({ id: projectId, path: { type: 'string', minLength: 1, maxLength: 240 } }, ['id', 'path']),
    annotations: reads,
  },
  {
    name: 'openmotion_godot_write_files',
    title: 'OpenGame · Write Godot Files',
    description: 'Create or replace 1–100 UTF-8 source files in an owned Godot project. Supports Godot project, scene, script, resource, shader and GDExtension text files; C/C++ sources and headers; Python helpers; and SConstruct/CMakeLists build files. Binary assets and compiled .so files cannot be written through this tool.',
    inputSchema: object({
      id: projectId,
      files: { type: 'array', minItems: 1, maxItems: 100, items: object({
        path: { type: 'string', minLength: 1, maxLength: 240 },
        content: { type: 'string', maxLength: 8388608 },
      }, ['path', 'content']) },
    }, ['id', 'files']),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_install_android_arm64_extension',
    title: 'OpenGame · Install Android ARM64 GDExtension',
    description: 'Copy a user-supplied Android ARM64 Debug and Release .so pair into an owned Godot project, verify both ELF headers are 64-bit little-endian AArch64, and generate a Godot 4.7 .gdextension descriptor. This does not compile source code or prove that Godot can load the extension; run project validation and test in Godot.',
    inputSchema: object({
      id: projectId,
      extensionName: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static structural checks for project.godot, its configured main scene, scene resource references and Android ARM64 GDExtension library paths. This is not a Godot parser or runtime test; open the project in Godot for engine validation.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
];
 },
      entrySymbol: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,99}
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static structural checks for project.godot, its configured main scene, scene resource references and Android ARM64 GDExtension library paths. This is not a Godot parser or runtime test; open the project in Godot for engine validation.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
];
 },
      className: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,99}
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static structural checks for project.godot, its configured main scene, scene resource references and Android ARM64 GDExtension library paths. This is not a Godot parser or runtime test; open the project in Godot for engine validation.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
];
, description: 'Optional registered Godot class name, returned as an integration hint.' },
      sourceDebugPath: { type: 'string', minLength: 1, maxLength: 1024, description: 'Absolute path to the compiled Debug .so on the local OpenGame host.' },
      sourceReleasePath: { type: 'string', minLength: 1, maxLength: 1024, description: 'Absolute path to the compiled Release .so on the local OpenGame host.' },
    }, ['id', 'extensionName', 'entrySymbol', 'sourceDebugPath', 'sourceReleasePath']),
    annotations: writes,
  },
  {
    name: 'openmotion_godot_validate_project',
    title: 'OpenGame · Validate Godot Project',
    description: 'Run static structural checks for project.godot, its configured main scene, scene resource references and Android ARM64 GDExtension library paths. This is not a Godot parser or runtime test; open the project in Godot for engine validation.',
    inputSchema: object({ id: projectId }, ['id']),
    annotations: reads,
  },
];
