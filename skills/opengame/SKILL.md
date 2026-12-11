---
name: opengame
description: Build and verify browser games or Godot projects with OpenGame. Use Godot for explicit Godot, native Android, GDScript, or C++ GDExtension requests; use the browser-game workflow otherwise. Search reusable game assets and connect the local OpenGame Studio MCP.
---

# OpenGame

Turn a brief or built-in template into a verified, playable single-player browser game in the local OpenGame Studio, with headless playtesting, cover capture, trailers, and local or web publishing through the same workspace.


## Engine selection

- When the user explicitly asks for **Godot**, a **native Android game**, **GDScript**, or **C++ GDExtension**, select the Godot adapter tools: \`openmotion_godot_create_project\`, \`openmotion_godot_get_project\`, \`openmotion_godot_read_file\`, \`openmotion_godot_write_files\`, \`openmotion_godot_build_scene\`, \`openmotion_godot_build_scene_3d\`, \`openmotion_godot_import_asset\`, \`openmotion_godot_apply_template\`, \`openmotion_godot_prepare_android_export\`, \`openmotion_godot_export_archive\`, and \`openmotion_godot_validate_project\`. Read the \`openmotion-game\` Skill's **Engine routing — Godot projects** section for the complete workflow.
- Do **not** call \`openmotion_game_create\` or produce HTML/Three.js for an explicit Godot request.
- For requests that do not specify Godot or a native engine, retain the existing browser-game workflow.
- Be transparent about current boundaries: Godot source creation, static checks, optional headless import/boot validation when a Godot binary is configured, installation of prebuilt Android ARM64 GDExtension libraries, and static Android export preparation (preset, package/version settings, icon) are implemented. C++ compilation, interactive engine playtesting, Android APK export, and device deployment are not yet implemented by this adapter.


## Connect once

Discover the current host's OpenGame MCP tools first (`openmotion_game_*`, such as `openmotion_game_get` or `openmotion_game_create`). Preserve existing games, credentials, `MOTION_DATA_DIR`, and unrelated host settings. Do not reinstall a working connection.

If OpenGame is missing or disconnected, read the maintained [OpenGame setup guide](https://github.com/nexu-io/opengame/blob/main/docs/opengame-setup.md) and follow its local source-checkout and stdio MCP instructions. Skip the guide's Skills CLI step when this `opengame` Skill is already installed from `nexu-io/opengame`.

Installing this Skill with Skills CLI installs instructions only. Complete the local source checkout, Studio build, stdio MCP registration, and browser/media prerequisites in the setup guide before claiming production readiness. Use actual startup URLs and transport settings; the Studio URL is not an HTTP MCP endpoint. This version provides local stdio MCP, not a hosted cloud MCP endpoint. Native tools must be discovered and verified against the intended workspace before claiming the host is connected. Report concrete blockers when host recovery is needed.

Current public tool names keep the `openmotion_game_*` prefix, the specialist game workflow Skill remains `openmotion-game`, and its MCP resource URI remains `openmotion://workflow/game/start`.

Installation alone does not request creating a game, editing a project, publishing, or paid media generation. If the user only asked to install or connect, finish setup, report the live Game Studio URL (`/game`), and wait. If they already supplied a game brief or template remix request, continue with it after setup.

## Continue with the matching workflow

Read the selected installed Skill, or its full MCP resource through `resources/read`. Resources remain available when only this entry Skill was installed; do not depend on sibling files in a standalone Skills CLI copy.

| User intent | Skill | MCP resource |
| --- | --- | --- |
| Find or extract a model from an installed game or find 2D sprites, tiles, UI art and 3D models in the public catalog | openmotion-game | `openmotion://workflow/game/sourcing` |
| Show an existing game asset or link several files for the user to inspect in a Studio conversation | openmotion-game | `openmotion://workflow/game/start` |
| Build, remix, re-style, validate, simulate, playtest, capture cover, export a playable ad or WeChat Mini Game, or publish a playable browser game | openmotion-game | `openmotion://workflow/game/start` |
| Generate standalone game art, textures, sprites, 3D assets, BGM, SFX, or voice via configured BYOK providers or an OpenDesign account | openmotion-media | `openmotion://workflow/media/start` |

Continue directly in that workflow, preserving the user's brief and existing decisions. These are instructions for the same Agent, not recursive tasks or a new intake. The selected workflow owns planning, 3C controls, asset generation, validation, playtesting, and delivery. Read its conditional references only as needed. Technical validation, automated playtesting, and human gameplay acceptance remain separate.
