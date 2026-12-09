# Godot Adapter MVP

This fork adds an initial Godot project workflow alongside the existing HTML/Three.js game workflow. It does not replace or rewrite the existing web-game tools.

## Current MCP tools

- \`openmotion_godot_create_project\`: creates an isolated Godot 4.7 starter project.
- \`openmotion_godot_get_project\`: returns project metadata and a bounded relative file inventory.
- \`openmotion_godot_read_file\`: reads one project-relative UTF-8 source/configuration file.
- \`openmotion_godot_write_files\`: writes a bounded batch of text files.
- \`openmotion_godot_build_scene\`: generates a deterministic 2D \`.tscn\` scene from a structured node tree with collision-shape SubResources and script/texture ExtResources.
- \`openmotion_godot_build_scene_3d\`: generates a deterministic 3D foundation \`.tscn\` scene from a structured node tree with primitive-mesh, material, collision-shape, environment, and AnimationPlayer animation-library SubResources plus script, imported GLB model, and imported audio-stream ExtResources.
- \`openmotion_godot_import_asset\`: imports one signature/container-checked asset (PNG, JPEG, WebP, WAV, Ogg, or GLB model) from a host file path through the gated transaction.
- \`openmotion_godot_install_android_arm64_extension\`: installs a user-supplied Android ARM64 Debug/Release \`.so\` pair after ELF header checks and generates the matching \`.gdextension\` descriptor without compiling C++.
- \`openmotion_godot_prepare_android_export\`: writes or updates the ARM64 Android preset in \`export_presets.cfg\`, ensures a project icon, and optionally sets handheld orientation, returning a static readiness report without building an APK.
- \`openmotion_godot_export_archive\`: exports a revision-bound ZIP of the project files (hidden editor cache and transaction directories excluded) to the workspace \`godot-archives/\` folder with a SHA-256 checksum, for handoff or backup.
- \`openmotion_godot_validate_project\`: performs static structure, scene resource-graph, asset signature, Android ARM64 GDExtension path, and Android export preset checks; with \`runtime: true\`, it also runs bounded headless Godot import and main-scene boot checks in a temporary copy when a Godot binary is available.

Projects are stored under the OpenGame workspace's \`godot-projects/<id>/\` directory, separate from Hyperframes and web-game projects. The Godot tools are exposed in the phase-one MCP profile. Mutations require an approved execution-plan task bound to the project, plan revision, engine, and task, plus the current project revision from the get-project tool and a stable request ID. Multi-file writes and Android ARM64 extension installs run as journaled transactions with rollback and prepared-transaction recovery; rollback refuses to overwrite foreign changes. Validation records persistent evidence bound to the exact project revision; runtime validation uses a separate evidence kind from static validation.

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

## Structured 2D scenes

Use `openmotion_godot_build_scene` instead of hand-writing `.tscn` text for 2D scenes. The tool accepts a root node plus up to 200 child nodes from a bounded subset (`Node`, `Node2D`, `CharacterBody2D`, `StaticBody2D`, `Area2D`, `CollisionShape2D`, `Polygon2D`, `Line2D`, `Sprite2D`, `Camera2D`, `Marker2D`), each with an optional parent path, transform, visibility, z-index, and `.gd` script attachment. `CollisionShape2D` nodes require a rectangle, circle, or capsule shape and a collision-object parent; shapes are emitted as SubResources. Scripts and `Sprite2D` textures become ExtResources and must already exist in the project, so write scripts first with `openmotion_godot_write_files`. The generated scene is written through the same execution gate and journaled transaction as other Godot mutations, and the result reports the node count plus the external and sub-resource graph. `openmotion_godot_validate_project` checks every scene's resource files, ExtResource/SubResource references, and node parents. Generated scenes are static text: use `openmotion_godot_validate_project` with `runtime: true` when a Godot binary is configured, or open the project in Godot 4.7, to verify engine parsing and startup behavior. Animations and tilemaps are not covered by the structured 2D builder yet. Import binary textures and audio first with `openmotion_godot_import_asset`, which validates the file signature against its extension and copies it through the same gate and transaction; Godot generates `.import` metadata when the project is opened in the editor.

## Structured 3D foundation scenes

Use `openmotion_godot_build_scene_3d` instead of hand-writing `.tscn` text for the Batch 5 3D foundation subset. The tool accepts a `Node3D` or physics-body root plus up to 200 child nodes from a bounded subset (`Node3D`, `MeshInstance3D`, `ImportedModel3D`, `StaticBody3D`, `RigidBody3D`, `CharacterBody3D`, `Area3D`, `CollisionShape3D`, `Camera3D`, `DirectionalLight3D`, `OmniLight3D`, `SpotLight3D`, `AudioStreamPlayer3D`, `RayCast3D`, `WorldEnvironment`, `Marker3D`, `AnimationPlayer`). `AnimationPlayer` takes 1-32 named `animations`, each with a `length` in seconds, a `loopMode` (`none`, `linear`, or `pingpong`), and 1-64 transform tracks (`position`, `rotation` as a unit quaternion, or `scale`) whose keys carry a strictly increasing `time`, a value, and an optional easing `transition` (default 1). Track `nodePath` values are root-relative in the input (an empty string targets the scene root) and must name a node declared before the player; they are emitted relative to the player's parent, which is the player's default root node, so a sibling target is emitted as `Box:position` and the root as `.:position`. `autoplay` names one of the player's animations. Per-track interpolation is linear in this slice. `CharacterBody3D` supports movement settings for controller scripts (`motionMode`, `upDirection`, slope/ceiling behavior, floor and wall angles in degrees, `floorSnapLength`, `safeMargin`, `maxSlides`, and platform leave/layer settings), and `RayCast3D` supports interaction sensing (`raycastTargetPosition`, `raycastCollisionMask`, enabled/exclude-parent state, area/body collision toggles, and hit-from-inside/back-face toggles). Light nodes share `lightColor`, `lightEnergy`, and `shadowEnabled`; `OmniLight3D` adds `omniRange` and `omniAttenuation`, and `SpotLight3D` adds `spotRange`, `spotAngle`, and `spotAttenuation`. `AudioStreamPlayer3D` requires an imported WAV or Ogg `audioStream` and supports `autoplay`, `volumeDb`, `pitchScale`, `maxDistance`, `unitSize`, `maxDb`, `panningStrength`, `attenuationModel` (`inverse`, `inverseSquare`, `logarithmic`, or `disabled`), and `maxPolyphony`. Node3D placement is emitted as `Transform3D` from position, Euler rotation in radians, and scale. `MeshInstance3D` requires a primitive mesh (`box`, `sphere`, `cylinder`, `capsule`, or `plane`) and may carry a `StandardMaterial3D` override with albedo color and texture, roughness, metallic and metallic specular values, a normal map with scale, emission color/texture with an energy multiplier, UV1 scale/offset, and a texture repeat mode. Material textures are `Texture2D` ExtResources and must already exist in the project, so import them first with `openmotion_godot_import_asset`; `normalScale` requires `normalTexture`, and `emissionEnergy` requires `emissionColor` or `emissionTexture`. `ImportedModel3D` requires a project-relative `.glb` model path and emits an instanced `PackedScene` ExtResource; import the model first with `openmotion_godot_import_asset`, which checks the GLB magic, version, declared length, and JSON chunk `asset.version` before copying it through the gate. Imported model children are not editable in the structured builder, and scripts cannot be attached to `ImportedModel3D` nodes in this slice. `CollisionShape3D` requires a box, sphere, or capsule shape and a collision-object parent; primitive meshes, materials, shapes, and the basic `Environment` resource are emitted as SubResources. Scripts, models, material textures, and audio streams become ExtResources and must already exist in the project, so write scripts first with `openmotion_godot_write_files` and import models, textures, and audio first with `openmotion_godot_import_asset`. The generated scene is written through the same execution gate and journaled transaction as other Godot mutations, and the result reports the node count plus the external and sub-resource graph. `openmotion_godot_validate_project` checks the generated scene's resource files, ExtResource/SubResource references, node parents, and GLB container headers. This foundation slice does not author skeletal animation, navigation, shaders, channel-mapped PBR textures (roughness/metallic/AO maps), multi-file glTF dependencies, or non-GLB external mesh resources yet, and it does not prove runtime behavior: use runtime validation with a real Godot binary or open the project in Godot 4.7 before claiming a generated 3D project is playable.

## Safety and validation boundaries

Project IDs and relative paths are validated. Hidden directories, path traversal, symlinks, unsupported file types, binary payloads, and writes larger than 8 MiB per file or batch are rejected. The file inventory ignores hidden/cache directories and is capped at 500 files.

## Android export preparation

Use `openmotion_godot_prepare_android_export` when a Godot project is ready for Android delivery preparation. Supply the Android package name (reverse-domain application ID), version name, and version code; optionally supply a handheld orientation and an existing `.svg`/`.png` icon path. The tool requires a valid `project.godot` and an existing main scene, then writes or updates the Android preset in `export_presets.cfg` (ARM64 only, debug-default signing, export path `./builds/android/<project-id>.apk`), preserves other presets already in that file, ensures `application/config/icon` points at an existing icon (generating a placeholder `icon.svg` when none exists), and optionally sets `window/handheld/orientation`. All writes run through the same execution gate and journaled transaction as other Godot mutations. When a `.gdextension` is declared, the preset enables `variant/extensions_support` and the result warns that native-extension export also requires the Gradle build and Android build template in Godot.

Preparation is static and never builds an APK or AAB: the result always reports `apkBuilt: false` with export templates, Android SDK/JDK setup, and signing marked unverified. After preparing, run `openmotion_godot_validate_project`, open the project in Godot 4.7 to confirm the preset loads under **Project > Export > Android**, install matching export templates, configure the SDK/JDK paths and any release keystore in the editor (never commit keystores or passwords), then export and test on an ARM64 device. Static validation checks Android preset package identity, version code/name, ARM64 enablement, export path, extension-support consistency, and icon presence; it does not prove Godot accepts the preset or that an export succeeds.

Validation is static by default. It checks the project configuration, main scene, scene resource references, asset signatures and GLB containers, `.import` source files, any declared Android ARM64 GDExtension library paths, and Android export preset settings when `export_presets.cfg` is present. With `runtime: true`, validation also copies the bounded project snapshot to a temporary directory and runs headless Godot `--import` plus a main-scene boot check (`--quit-after`) when a Godot executable is configured through `OPENGAME_GODOT_BIN` or found as `godot`/`godot4` on `PATH`. Runtime validation treats nonzero exits, timeouts, and Godot error output (including script errors with exit code 0) as failures, verifies that the original project revision is unchanged, and records separate runtime evidence. If no usable binary is available, it returns `GODOT_BINARY_UNAVAILABLE` and does not claim runtime success. Runtime validation does not prove gameplay quality, visual output, C++ compilation, Android export, or on-device GDExtension loading.

## Next milestones

1. Verify generated 2D and 3D projects with a real Godot 4.7 binary, then verify the generated Android preset and a debug APK export with matching export templates and Android SDK/JDK; until then runtime behavior and Android delivery remain unverified.
2. Continue Batch 5 (Godot 3D Foundation): richer materials and textures, external mesh resources beyond self-contained GLB models, animation and skeleton support, navigation and basic NPC movement, and prompt-to-project evidence for multiple playable 3D projects.
3. Continue the revised roadmap in order: advanced 2D/3D game systems, complex 3D development, multiplayer, measured native C++ optimization, and full stabilization before OASIS Maker integration.
4. Keep Studio download routes, GDExtension source scaffolds, and OASIS Maker surfaces behind their roadmap dependencies; do not treat them as substitutes for runtime or APK verification.


## Building the native extension with the companion repository

The companion repository \`masmdpz/opengame-mobile-cpp.\` is the Android ARM64 GDExtension build template. Its \`Build Android ARM64 GDExtension\` GitHub Actions workflow produces separate Debug and Release artifacts.

1. Open [the companion repository](https://github.com/masmdpz/opengame-mobile-cpp.).
2. Open **Actions** → **Build Android ARM64 GDExtension** → **Run workflow**.
3. Wait for both \`template_debug\` and \`template_release\` jobs to finish successfully.
4. Download both artifacts and extract the matching Android ARM64 \`.so\` files.
5. If OpenGame is running locally in Termux, copy both files into an Android shared-storage folder that Termux can read, for example \`/storage/emulated/0/Documents/OpenGameGodotBuilds/\`.
6. Call \`openmotion_godot_install_android_arm64_extension\` with those exact absolute paths. Set \`extensionName\` to the destination library name you want (for example \`opengame_native\`) and set \`entrySymbol\` to the symbol exported by the C++ library.

The template currently uses \`EXTENSION-NAME\` as its SCons library-name placeholder. This is only the source artifact's filename; the installer copies the supplied files to the destination name and creates a matching descriptor. The Debug and Release files must come from the same source revision and use the same exported entry symbol.

GitHub Actions artifacts are temporary build outputs, not permanent releases. Keep a copy of the exact source commit alongside the downloaded libraries so the binary can be reproduced.

## Installing a prebuilt Android ARM64 extension

Use \`openmotion_godot_install_android_arm64_extension\` only when both local build artifacts are available on the OpenGame host. Supply the project ID, a lowercase extension name, the exact entry symbol exported by the library, and absolute paths to the Debug and Release \`.so\` files. The tool checks ELF magic, 64-bit class, little-endian encoding, and AArch64 machine ID, then copies the files to \`bin/android/\` and writes a Godot 4.7 descriptor in \`bin/\`.

The source paths must refer to the local OpenGame host filesystem, not paths on the user's separate phone or desktop unless OpenGame is running there. The tool does not build the libraries. After installation, run \`openmotion_godot_validate_project\`, then open the project in Godot and test the extension. A successful ELF header check is not proof that Godot can load the extension or that its exported classes are registered.
