# Maker addon integration audit

`shared/maker-addon-integration.ts` is the single registry/audit for every
engine integration in generated Godot 4.7.2 projects. The validator and the
Android export preparation both report it as `integrations`, so planner,
UI, and reports share one honest status vocabulary:
`builtin-ready`, `builtin-degraded`, `present-usable`,
`present-unusable`, `absent-fallback`.

## Integrations

| Integration | Kind | License | Notes |
| --- | --- | --- | --- |
| Jolt Physics | Built into Godot (since 4.4) | MIT | Selected with `physics/3d/physics_engine="Jolt Physics"`. Every genre scaffold starts from the starter project that sets it; Android export preparation adds it when an imported/authored project has no physics setting, and never overrides an explicit engine choice. No binary bundled. |
| Recast Navigation | Built into Godot `NavigationServer3D` | zlib | Navmesh baking; flat-quad fallback is labeled when the bake is empty. |
| Terrain3D | Bundled GDExtension (explicit selection) | MIT | Official v1.1.0-stable Android ARM64 libraries vendored under `vendor/godot-addons/terrain3d/` (pinned SHA-256 + upstream LICENSE); explicit Maker-card selection bundles descriptor + LICENSE + `.so` into the game, auto/keyword requests keep the labeled procedural heightmap fallback. |
| Voxel Tools | Bundled GDExtension (explicit selection) | MIT | Official v1.7x Android ARM64 libraries vendored under `vendor/godot-addons/voxel-tools/`; same explicit-selection contract under `addons/zylann.voxel/`, procedural voxel fallback otherwise. |
| Effekseer | Bundled GDExtension (explicit selection) | MIT (sample effects CC0) | Official 1.80.5.1 Android ARM64 library vendored under `vendor/godot-addons/effekseer/`; explicit selection bundles it under `addons/effekseer/`, real Effekseer rendering still needs a supplied `.efkefc`, `GPUParticles3D` fallback otherwise. |

## Descriptor parsing

`parseGdextensionDescriptor` accepts every library key form real addons
ship (`android.arm64`, `android.arm64.debug`,
`android.arm64.single.release`, ...) and both `res://` and
descriptor-relative library paths, checks declared Android ARM64
libraries exist, and labels a `compatibility_minimum` newer than Godot
4.7.2 as incompatible (absent minimum = unverified, not assumed).

## Android export preset

When a GDExtension is declared, the generated preset enables
`variant/extensions_support`, `gradle_build/use_gradle_build`, and
`include_filter` covering `*.so,*.gdextension` plus addon
`LICENSE*`/`COPYING*` notices (they must ship inside the APK, not only
the project ZIP; Voxel Tools third-party notices are not yet bundled).
Plain games keep the proven
non-Gradle preset. The Android build template, SDK/JDK, signing, and
on-device extension loading remain unverified until a real export runs;
the preset label says so.

## Runtime probe

Runtime validation now runs a fourth step (`probe`) in the temporary
project copy only: `INTEGRATION_PROBE_GD` prints one `OPENGAME_PROBE`
JSON line with the effective physics engine and `ClassDB.class_exists`
for each integration's runtime classes, parsed into
`runtime.integrations`. A missing/unparseable probe report is a labeled
warning, never a silent claim. Verified 2026-12-15 with the real Godot
4.7.2 headless binary: `physics_engine="Jolt Physics"`, Recast classes
registered, Terrain3D/Voxel/Effekseer classes absent (no addon
installed), matching the file-list audit.

## Still unverified / waiting on the user

- Bundling was approved by the user 2026-12-15 ("belum dibundel" was
  questioned): only Android ARM64 libraries ship (Terrain3D ~6.0 MiB,
  Voxel Tools ~15.6 MiB, Effekseer ~2.5 MiB per game that selects them),
  pinned in `shared/maker-addon-bundle.ts` and verified by
  `tests/maker-addon-bundle.test.ts`. Import goes through
  `motion_godot_import_asset` with a `vendor:` allowlist source, ELF
  AArch64 check, and SHA-256 binding; arbitrary native libraries from
  elsewhere on disk are refused.
- On-device (ARM64 phone) loading of Terrain3D/Voxel/Effekseer and a
  Gradle-build APK export containing a real `.so` have not been proven
  on the phone yet; headless Godot 4.7.2 on the VM boots a project
  carrying the bundled descriptors/libraries and reports the labeled
  fallback (desktop libraries are intentionally not bundled).
