# Bundled Godot addons (Android ARM64 only)

Official upstream GDExtension libraries, trimmed to Android ARM64
(debug/editor + release where upstream ships both). Pinned releases,
per-file SHA-256, and descriptor/LICENSE handling live in
`shared/maker-addon-bundle.ts`; tests in `tests/maker-addon-bundle.test.ts`
verify every file against the pin.

| Addon | Upstream | Release | License |
| --- | --- | --- | --- |
| Terrain3D | TokisanGames/Terrain3D | v1.1.0-stable | MIT |
| Voxel Tools | Zylann/godot_voxel | v1.7x GDExtension | MIT |
| Effekseer | effekseer/EffekseerForGodot4 | 1.80.5.1 | MIT |

Explicit Maker-card selections bundle these into the generated game;
auto/keyword requests keep the labeled procedural fallback so ordinary
games stay small. On-device loading is unverified until run on a phone.
