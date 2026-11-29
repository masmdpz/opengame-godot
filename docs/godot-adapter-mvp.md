# Godot Adapter MVP

This fork adds an initial Godot project workflow alongside the existing HTML/Three.js game workflow. It does not replace or rewrite the existing web-game tools.

## Current MCP tools

- \`openmotion_godot_create_project\`: creates an isolated Godot 4.7 starter project.
- \`openmotion_godot_get_project\`: returns project metadata and a bounded relative file inventory.
- \`openmotion_godot_read_file\`: reads one project-relative UTF-8 source/configuration file.
- \`openmotion_godot_write_files\`: writes a bounded batch of text files.
- \`openmotion_godot_validate_project\`: performs static structure and Android ARM64 GDExtension path checks.

Projects are stored under the OpenGame workspace's \`godot-projects/<id>/\` directory, separate from Hyperframes and web-game projects.

## Android / Termux shared-storage setup

By default, projects live under the OpenGame workspace's \`godot-projects/\` folder. On Android, that workspace may be inside Termux's private app storage, which the Godot Android Editor cannot browse directly.

Set this environment variable for both the OpenGame server and its stdio MCP process:

\`\`\`dotenv
OPENGAME_GODOT_PROJECTS_DIR=/storage/emulated/0/Documents/OpenGameGodot
\`\`\`

In Termux, export it in the parent shell before starting OpenGame and ensure the same value reaches the stdio MCP process. Putting it only in \`.env.development\` configures the OpenGame server only when that process loads the file; the MCP process must also receive the value. The repository's \`.mcp.json\` lists the variable for forwarding but does not define its value. Restart OpenGame and reconnect/restart the MCP process after changing it.

This setting relocates only Godot projects; the rest of OpenGame's private workspace and data directory remain unchanged. After the agent creates a project, open Godot Project Manager, choose **Import**, and select:

\`/storage/emulated/0/Documents/OpenGameGodot/<project-id>/project.godot\`

The Termux process must have Android shared-storage permission and the target directory must be writable. Choose a different absolute directory on non-Android hosts.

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
5. Add an optional GDExtension source scaffold and a remote Android ARM64 build handoff.
5. Add game-generation instructions so the Agent selects Godot explicitly instead of producing HTML/Three.js.


## Installing a prebuilt Android ARM64 extension

Use \`openmotion_godot_install_android_arm64_extension\` only when both local build artifacts are available on the OpenGame host. Supply the project ID, a lowercase extension name, the exact entry symbol exported by the library, and absolute paths to the Debug and Release \`.so\` files. The tool checks ELF magic, 64-bit class, little-endian encoding, and AArch64 machine ID, then copies the files to \`bin/android/\` and writes a Godot 4.7 descriptor in \`bin/\`.

The source paths must refer to the local OpenGame host filesystem, not paths on the user's separate phone or desktop unless OpenGame is running there. The tool does not build the libraries. After installation, run \`openmotion_godot_validate_project\`, then open the project in Godot and test the extension. A successful ELF header check is not proof that Godot can load the extension or that its exported classes are registered.
