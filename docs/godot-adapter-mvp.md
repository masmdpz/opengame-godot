# Godot Adapter MVP

This fork adds an initial Godot project workflow alongside the existing HTML/Three.js game workflow. It does not replace or rewrite the existing web-game tools.

## Current MCP tools

- \`openmotion_godot_create_project\`: creates an isolated Godot 4.7 starter project.
- \`openmotion_godot_get_project\`: returns project metadata and a bounded relative file inventory.
- \`openmotion_godot_read_file\`: reads one project-relative UTF-8 source/configuration file.
- \`openmotion_godot_write_files\`: writes a bounded batch of text files.
- \`openmotion_godot_validate_project\`: performs static structure and Android ARM64 GDExtension path checks.

Projects are stored under the OpenGame workspace's \`godot-projects/<id>/\` directory, separate from Hyperframes and web-game projects.

## Starter project defaults

The generated project targets Godot 4.7, uses a 1280×720 viewport and explicitly selects the Compatibility renderer for an Android-friendly baseline. It includes \`project.godot\`, \`main.tscn\`, and \`scripts/main.gd\`.

## Safety and validation boundaries

Project IDs and relative paths are validated. Hidden directories, path traversal, symlinks, unsupported file types, binary payloads, and writes larger than 8 MiB per file or batch are rejected. The file inventory ignores hidden/cache directories and is capped at 500 files.

Validation is static. It checks the project configuration, main scene, scene resource references, and any declared Android ARM64 GDExtension library paths. It does not invoke the Godot editor, parse GDScript with the engine, run a game, compile C++, or export an APK. Those need separate engine/build integrations.

## Next milestones

1. Add an exportable project archive/download route for the local Studio.
2. Integrate the existing \`godot-cpp\` Android ARM64 build workflow as an optional native-extension build target.
3. Add a Godot headless validation runner where a Godot binary is available.
4. Add asset import and binary-safe project file operations.
5. Add an optional GDExtension scaffold and a remote Android ARM64 build handoff.
5. Add game-generation instructions so the Agent selects Godot explicitly instead of producing HTML/Three.js.
