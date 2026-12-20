# Terrain3D and Voxel Tools addons: probe and integration status

Probed 2026-12-15 against shallow clones of the upstream repositories and
their GitHub releases. Target: OpenGame Maker (Godot 4.7.2, Android ARM64
export via GitHub Actions, Termux backend on the phone).

## Summary

Both addons are MIT-licensed C++ GDExtensions with official Android ARM64
libraries, and both cover Godot 4.7.2. Update 2026-12-15 (user approval
after questioning the "belum dibundel" label): the official Android ARM64
libraries are now vendored trimmed under `vendor/godot-addons/` (pinned
release + per-file SHA-256 + upstream LICENSE, see
`shared/maker-addon-bundle.ts`) and bundled into a game only when the
Maker card explicitly selects Terrain3D / Voxel Tools; auto/keyword
requests keep the labeled procedural fallback so ordinary games stay
small. On-device loading remains unverified until run on the phone.

What is integrated now:

- `shared/maker-terrain-voxel.ts` — addon catalogue (pinned releases,
  licenses, Godot support), `detectTerrainVoxelAddons()` (descriptor plus
  Android ARM64 `.so` under `bin/`; descriptor alone is not exportable),
  and `resolveTerrainVoxel()` (brief `terrain`/`voxel` options plus
  English/Indonesian prompt detection with negation; a requested addon
  that is absent degrades to the procedural fallback with a labeled
  warning, never a silent claim and never a hard failure).
- `godot-templates/terrain-generator.gd` — procedural terrain fallback,
  now with matching `HeightMapShape3D` collision (walkable).
- `godot-templates/voxel-terrain-fallback.gd` — new procedural voxel
  fallback: one seeded blocky chunk, exposed-face meshing, vertex colors,
  concave collision, `set_block`/`get_block` editing. Allowlisted in
  `shared/godot-templates.ts` (36 templates) so
  `openmotion_godot_apply_template` can install it.
- `.github/workflows/build-terrain-voxel-addons.yml` — manual-only
  workflow that builds both addons for Android ARM64 from pinned upstream
  refs and uploads artifacts. Authored from the upstream workflows; not
  yet run, publishes nothing.
- `tests/maker-terrain-voxel.test.ts` — detection, degradation, explicit
  options, negation, and fallback-template coverage.

Wired 2026-12-15 (addon deepening round): `planMakerBrief` calls
`resolveTerrainVoxel` with the detected genre, pushes `planLines` and
degradation `warnings` into plan warnings/README notes, installs the
fallback template through a gated `motion_godot_apply_template` step
(`apply_template_terrain_generator` / `apply_template_voxel_terrain_fallback`),
and places a `TerrainBackdrop` / `VoxelBackdrop` node at the arena
edge of synthesized scaffold scenes (MeshInstance3D for the procedural
fallbacks, Node3D running `scripts/addon_world.gd` for the bundled
addons; the genre/MOBA core owns the flat gameplay ground; structured
scenes keep their authored content, receive the script, and are told
the node was not auto-placed). Pure 2D briefs degrade labeled without
bundling the 3D addon libraries. Brief card options:
`terrain: 'auto' | 'terrain3d' | 'procedural' | 'none'` and
`voxel: 'auto' | 'voxel-tools' | 'procedural' | 'none'`. With `'auto'`,
genre relevance also requests the feature (terrain: survival/rpg/
battle-royale/racing/horror/roguelike/platformer/shooter; voxel:
survival/roguelike/platformer/puzzle); `'none'` always wins and an
absent option stays keyword-only. `scripts/validate-maker-brief.mjs`
materializes apply-template steps so boot validation sees the scripts.
Runtime probe (Godot 4.7.2 headless, survival brief with both options
`'auto'`): terrain backdrop mesh 32x32 with HeightMapShape3D collision
child, voxel backdrop 24x24x6 with concave collision and working
`get_block`, VFX emitter in labeled GPUParticles3D fallback mode.

## Terrain3D (TokisanGames/Terrain3D)

- Identity/license: C++ GDExtension heightmap terrain (clipmap LOD,
  sculpt/paint editor tools, up to 32 textures, foliage instancer,
  dynamic collision). MIT, copyright Cory Petkovsek, Roope Palmroos, and
  contributors (`LICENSE.txt`).
- Version/Godot: latest release v1.1.0-stable (2026-10-30,
  `Terrain3D_v1.1.0-stable.zip`, 45,665,295 bytes) states Godot
  4.5–4.8+, so 4.7.2 is covered. Main branch is 1.2.0-dev with
  descriptor `compatibility_minimum = 4.6` and SConstruct
  `api_version = 4.6` (built against an older API for broader
  compatibility; newer engines load it).
- Android ARM64: official. The descriptor
  (`addons/terrain_3d/terrain.gdextension`, entry `terrain_3d_init`)
  lists `android.debug.arm64` and `android.release.arm64` (plus arm32);
  upstream `android.yml` builds arch [arm64, arm32] × target
  [debug, release] on ubuntu-24.04. Platforms doc: Android works since
  0.9.1 but is "still a bit experimental"; set
  `Terrain3DMaterial.max_regions` to 64–256 (128 broadest coverage), use
  PNG/TGA textures, enable ETC2/ASTC VRAM compression import. Some mobile
  devices have texture-array quirks.
- API/scene format: one `Terrain3D` node; `data_directory` points at a
  folder of per-region `.res` files (data format 1.10 in main), plus
  `material` (Terrain3DMaterial `.tres`) and `assets` (Terrain3DAssets
  `.tres`) ext_resources in the `.tscn`. Runtime creation from GDScript
  is supported (`Terrain3D.new()`, `terrain.data.import_images(...)`,
  `terrain.data.get_height(pos)`, `terrain.instancer.add_transforms(...)`,
  collision modes dynamic/full × game/editor, default dynamic game).
- Editor vs runtime: the sculpt/paint UI is a GDScript editor plugin
  (`plugin.cfg`, enable in Project Settings → Plugins); the terrain node
  itself is runtime GDExtension and exports with official templates.
  Authoring terrain data therefore needs the editor (or runtime
  code generation like the upstream CodeGenerated demo); playing/exporting
  does not.

## Voxel Tools (Zylann/godot_voxel)

- Identity/license: C++ volumetric voxel terrain (blocky Minecraft-style
  and smooth Transvoxel LOD, overhangs/caves, in-game editing, streaming,
  physics integration, instancing). MIT, copyright Marc Gilleron
  (`LICENSE.md`); bundled third-party code (FastNoise2, lz4,
  meshoptimizer, SQLite) carries its own licenses under `thirdparty/`.
- Two editions: (1) Module — a custom Godot build; v1.7 is exactly
  Godot 4.7.2.stable + Voxel Tools 1.7, but the release assets are desktop
  editors/templates only (Linux/Windows/macOS x86_64/universal), no
  Android template, so it cannot serve the phone APK path and would
  replace the official editor/templates. (2) GDExtension — v1.7x
  `GodotVoxelExtension.zip` (54,457,774 bytes), "for Godot 4.5+", works
  with official Godot builds including 4.7.2, structured as a plugin to
  unzip at the project root. Upstream warns the GDExtension edition has
  had less testing than the module edition and may have bugs/crashes.
  Main branch version is 1.7.1-dev.
- Android ARM64: official in the GDExtension package. Docs list Android
  arm64 (and x86_64) in `addons/zylann.voxel/voxel.gdextension`;
  `extension_builds.yml` matrix includes android/arm64 ×
  [editor, template_release] on ubuntu-22.04 with godot-cpp master
  (per `extension_release.yml`), `scons target=... platform=android
  arch=arm64 precision=single use_static_cpp=yes`, output under
  `project/addons/zylann.voxel/bin/` (lib name `libvoxel`). Release
  packaging renames `voxel.gdextension-release` to `voxel.gdextension`
  and copies `LICENSE.md` into the addon folder.
- API/scene format: `VoxelTerrain` (blocky) or `VoxelLodTerrain`
  (smooth) node with `generator` and `mesher` sub-resources:
  blocky = `VoxelGeneratorNoise2D` (TYPE channel) + `VoxelMesherBlocky`
  with a `VoxelBlockyLibrary` (empty + cube models); smooth =
  `VoxelGeneratorNoise` (SDF channel) + `VoxelMesherTransvoxel`.
  A `VoxelViewer` node under the camera is required at runtime to stream
  blocks around the player. Optional `VoxelStream` (memory, region
  files, SQLite) for persistence; `VoxelTool` for in-game editing.
  Generator/mesher/channel mismatches render nothing.
- Editor vs runtime: terrains preview in the editor when generator/stream
  and mesher agree; there are no destructive editor editing tools yet
  (editing is in-game via scripts/VoxelTool). Runtime needs the
  GDExtension library for the export platform; official export templates
  work.

## Feasibility for OpenGame (Android / Termux / Actions)

- Android export: feasible for both via the official GDExtension
  libraries, subject to on-device proof. Terrain3D Android is explicitly
  experimental upstream; Voxel Tools GDExtension is explicitly
  less-tested upstream. Neither has been run on the target phone, in the
  Godot Android Editor, or in an exported APK from this pipeline yet.
- Termux: the backend cannot build either addon (no Android NDK toolchain
  path on the phone, and heavy C++ builds are out of scope there) and
  cannot run the Godot editor. Its role stays planning, packaging the
  project ZIP (including addon files if a future bundle ships them), and
  dispatching GitHub Actions for APK/addon builds.
- GitHub Actions: both upstreams already build Android ARM64 in Actions;
  `build-terrain-voxel-addons.yml` mirrors that for pinned refs and
  uploads artifacts only. The existing per-game APK workflow exports with
  official Godot 4.7.2 templates, which is the correct combination for
  GDExtension addons (the Voxel module edition must not be mixed in:
  classes conflict if the editor already contains the module).
- Scene builder: `motion_godot_build_scene_3d` accepts only
  `MAKER_GODOT_3D_NODE_TYPES`, which excludes `Terrain3D`,
  `VoxelTerrain`, `VoxelLodTerrain`, and `VoxelViewer`. Addon scenes must
  arrive as authored `.tscn` files or be created at runtime via ClassDB.
  Extending the builder allowlist is possible later, but only together
  with addon presence detection — emitting addon nodes into a project
  without the addon produces a scene Godot cannot load.
- Editor authoring on the phone: Godot Android Editor would need the
  Android ARM64 editor/debug library inside the project to load either
  addon; that combination is unverified. The procedural fallbacks are
  plain GDScript and work in the editor, headless validation, and export
  with no native library.

## Honest limits (updated 2026-12-15, addon bundling round)

- The official Android ARM64 libraries ARE now bundled (vendored trimmed
  under `vendor/godot-addons/`, pinned SHA-256 + upstream LICENSE) and
  are copied into a game only on explicit Maker-card selection. The
  earlier probe text claiming no binary was bundled is superseded.
- Runtime configuration is real but guarded (`scripts/addon_world.gd`,
  generated by the planner): Terrain3D gets `data_directory=
  res://terrain_data`, `Terrain3DMaterial` (`max_regions=128`, auto
  shader), `Terrain3DAssets`, and a seeded runtime heightmap imported
  via `data.import_images`; VoxelTerrain gets `VoxelGeneratorNoise2D`
  (TYPE channel), `VoxelMesherBlocky` with a `VoxelBlockyLibrary`
  (empty + cube), one material slot, and a `VoxelViewer`
  (`view_distance=64`). Each backdrop node configures only its own
  addon. Missing classes/APIs degrade to a labeled node-only/fallback
  mode (`last_mode`), never a silent claim. No authored per-region
  `.res` data, painted textures, foliage, VoxelLodTerrain/Transvoxel,
  block textures, or persistence stream are generated.
- The per-game APK workflow (`build-game-apk.yml`) now preserves the
  addon preset (extensions_support + Gradle + `*.so,*.gdextension`
  plus addon LICENSE/COPYING include filter via
  `scripts/prepare-game-export-preset.mjs`, so the notices ship inside
  the APK; Voxel Tools third-party notices (lz4, meshoptimizer,
  SQLite) are not yet bundled and remain a known gap),
  installs the Android build template for Gradle presets, and fails if
  an addon `.so` is missing from the exported APK.
- Headless probe 2026-12-15 (Godot 4.7.2 linux x86_64, no desktop addon
  libraries): a scene with TerrainBackdrop + VoxelBackdrop running the
  generated `addon_world.gd` boots clean (exit 0), each node reports
  only its own addon class absent with the labeled fallback, and
  `last_mode=none` for both. This proves GDScript parsing and the
  fallback path, not addon rendering.
- Still unproven: on-device (Galaxy A06) loading/rendering of either
  addon, a Gradle APK export containing a real `.so` end-to-end, and
  the addon-build Actions workflow. Headless VM evidence does not
  prove phone loading.
