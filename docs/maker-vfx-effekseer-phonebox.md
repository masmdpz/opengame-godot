# Maker VFX: Effekseer and Phonebox research (2026-12-15)

Scope: Godot 4.7.2, Android ARM64, Termux on-device development, GitHub
Actions for native builds. This document records what was verified, what
was integrated in `shared/maker-vfx.ts`, and what remains unproven. No
third-party code or binary was vendored, executed, or bundled; upstream
sources were read as plain text only. No bundle was created or sent, and
nothing was pushed, merged, or published.

## 1. Effekseer

### Identity and license

- `effekseer/Effekseer` — particle effect editor (C#/.NET) plus C++
  runtime. MIT license for tool and runtime; official sample effects are
  CC0. Commercial use is allowed with the MIT notice preserved.
- `effekseer/EffekseerForGodot4` — the official Godot 4 integration, a
  C++ GDExtension wrapping the Effekseer runtime. MIT, copyright
  Effekseer Project. This is the correct integration point for OpenGame;
  building against the raw Effekseer C++ runtime would mean writing and
  maintaining our own renderer bridge, which the official plugin already
  provides. `EffekseerForGodot3` is the Godot 3 variant and is irrelevant.
- Community note: an agent-skill repository (`kanaworksai-hue/effekseer-vfx-skill`)
  reports verifying EffekseerForGodot4 1.80.5.1 with Godot 4.7 (macOS
  ARM64) and Godot 4.7.2 (Windows x64). That is third-party evidence for
  editor platforms only — not Android, and not our own probe.

### Versions and Godot compatibility

- Plugin source read for this probe reports `version="1.80.7"` in
  `plugin.cfg`; the latest downloadable plugin release found on the
  releases page was 1.80.5 (about 34 MB for the full multi-platform zip,
  per the community skill above).
- Since 1.80.2 the plugin is built against godot-cpp 4.6 and no longer
  works on Godot earlier than 4.6. Godot 4.7.2 is therefore in the
  supported forward direction, but no 4.7.2 + Android ARM64 run was
  proven here.
- The shipped `effekseer.gdextension` still declares
  `compatibility_minimum = 4.2`, which is stale relative to the
  godot-cpp 4.6 build. Trust the release notes over the descriptor.
- Entry symbol: `effekseer_library_init`. Declared libraries include
  `android.arm64 = res://addons/effekseer/bin/android/libeffekseer.arm64.so`
  plus arm32/x86_32/x86_64 Android, Windows, Linux, macOS framework, iOS
  xcframework, and Web wasm variants. Official docs list Android
  (armv7, arm64, x86_32, x86_64) as supported.

### File formats

- `.efkefc` — current effect container (since 1.5/1.6): binary runtime
  data plus optional editor data. External textures, models, materials,
  and sounds are separate files referenced by path; they must be copied
  into the project alongside the effect.
- `.efk` — legacy runtime-only export. `.efkmat` — material files.
  `.efkproj` — pre-`.efkefc` editor project format.
- In Godot, `.efkefc` is imported as an `EffekseerEffect` resource by the
  plugin's editor import plugin (with a `scale` import option). Copying a
  raw `.efkefc` into an exported APK does not import it; an editor or
  Actions `--import` step with the addon enabled is required first.

### Runtime API (from plugin headers/docs)

- `EffekseerEmitter3D` (extends `VisualInstance3D`) and
  `EffekseerEmitter2D` (extends `Node2D`). Note the official help pages
  still show the older name `EffekseerEmitter` in places; the current
  class is `EffekseerEmitter3D`.
- Properties: `effect`, `autoplay` (default true), `autofree`, `paused`,
  `speed`, `color`, `target_position`, `base_render_priority` (3D),
  `orientation`/`flip_h`/`flip_v` (2D). Methods: `play()`, `stop()`,
  `stop_root()`, `is_playing()`, `set_dynamic_input(index, value)`,
  `send_trigger(index)`.
- Project settings (registered by the editor plugin):
  `effekseer/instance_max_count` (4000), `effekseer/square_max_count`
  (16000), `effekseer/draw_max_count` (256), `effekseer/sound_script`,
  `effekseer/color_space` (0=Gamma, 1=Linear).
- Known 2D limitation from upstream docs: some features do not work in
  2D contexts due to Godot's 2D rendering pipeline.

### Build path

Upstream builds with SCons via godot-cpp; Android builds require the
Android NDK (`ANDROID_NDK_ROOT`) on macOS/Linux and produce
`libeffekseer.<arch>.so` per architecture, installed into
`addons/effekseer/bin/android/`. Termux on the phone is not a realistic
place to compile this (NDK + godot-cpp + Effekseer C++ on a low-end
ARM64 phone), which matches the existing OpenGame policy of building
native code in GitHub Actions.

Feasible Actions design (designed here, NOT added as a workflow file and
NOT run — a `workflow_dispatch` workflow only becomes runnable after it
lands on the default branch, which needs separate authorization):

1. Manual dispatch only, pinned upstream ref input (tag such as the
   1.80.5 release, never a floating branch), `permissions: contents: read`.
2. Checkout `effekseer/EffekseerForGodot4` recursively (godot-cpp and
   Effekseer are submodules), set up JDK 17 + Android SDK/NDK matching
   `build-android.yml`, install SCons.
3. Build only `android/arm64` `template_release` (and `template_debug`
   if editor-export debugging is needed) instead of all four Android
   architectures, to keep runner time bounded.
4. Verify the artifact before upload: file type/architecture of the
   `.so`, presence of the `effekseer_library_init` export, SHA-256, and
   the upstream MIT `LICENSE` copied beside it.
5. Upload the `.so` + descriptor + `plugin.cfg` + license as a
   short-retention artifact. A follow-up step (separate approval) would
   install it into a generated project, run Godot 4.7.2 `--headless
   --import` so `.efkefc` resources import, export the APK with
   `variant/extensions_support` + Gradle build enabled, and only an
   on-device run on the ARM64 phone would prove runtime behavior.

Alternative without building: download the official prebuilt plugin
release zip and extract only `addons/effekseer` (or only the Android
ARM64 library plus editor-platform library needed for import). That is
simpler and upstream-supported, but the ~34 MB multi-platform zip must be
trimmed before it reaches the phone, the exact release must be pinned,
and its SHA-256 recorded. Either route needs an explicit decision before
any binary enters a bundle.

### What OpenGame cannot do today

OpenGame cannot author `.efkefc` effects from a text brief: there is no
Effekseer editor/exporter in the pipeline and no sample effect shipped
with generated projects. Claiming "Effekseer VFX" for a generated game
without (a) the addon, (b) at least one real `.efkefc`, and (c) an import
step would be a false claim. The integration below encodes exactly that.

## 2. Phonebox

No Godot plugin named "phonebox" was found. Searches run:
`Godot phonebox plugin GitHub` and `"phonebox" Godot addon OR plugin OR
GDExtension` returned no Godot result. Candidates, in order:

1. **`ersinkoc/phonebox`** (MIT, created 2026-11-07) — by far the
   dominant repository with this name, and the one trending in
   November–December 2026. It turns an old Android phone (Android 5+)
   into a desk panel / touch control deck for a Windows, Linux, or macOS
   computer: a .NET 10 desktop agent plus a Kotlin/WebView Android app,
   163 widgets, 34 templates, USB or paired Wi-Fi, no root/cloud. AI
   coding widgets show Claude/Codex/Antigravity/Hermes quotas and
   sessions, and opt-in hooks surface Allow/Deny permission prompts on
   the phone. It is **not** a game-engine plugin: no Godot surface, no
   GDExtension, and per its own site no public API/SDK/CLI is published.
   Relevance to OASIS/OpenGame is only as an external companion panel —
   and it requires a desktop computer running the agent plus a second
   phone as the panel, which does not match the current single-phone
   Termux/AIDE/Godot-Android setup. Its permission-prompt hooks and USB
   debugging requirement are also a security surface that must not be
   wired into OASIS approval flows without a dedicated review.
   **Decision: do not integrate, do not bundle.**
2. `Gabrielmororo180/phonebox-gnome` — community GNOME add-on for the
   above; not a Godot plugin.
3. `iDebugAll/phonebox_plugin` (PyPI `phonebox-plugin`) — a NetBox
   telephone-number management plugin; unrelated.

If "Phonebox" meant something else (a specific repo URL, an in-game phone
UI, a sandbox/phone prop pack), that identification is still open and
must be confirmed before any integration work.

## 3. Integration actually made

New files only (parallel work in the tree was not touched):

- `shared/maker-vfx.ts` — pure module:
  - `detectEffekseerAvailability(projectFiles)`: available only when
    descriptor + `plugin.cfg` + Android ARM64 `.so` are all present;
    otherwise a labeled degradation listing exactly what is missing.
  - `planVfxForBrief(brief, availability)`: VFX intent detection
    (English + Indonesian keywords), explicit `vfx` option
    (`auto|effekseer|particles|none`) for the Maker card/brief, preset
    detection (explosion/sparks/magic/aura/trail/generic). Effekseer
    mode requires addon **and** supplied `.efkefc`; every other VFX
    request degrades to `gpu-particles-fallback` with warnings. No
    silent scaffold claim.
  - `gpuParticlesFallbackNode(name, preset, position)`: a
    `GPUParticles3D` node in the exact schema the existing structured
    scene builder validates, with modest amounts for low-end Android
    GPUs. This reuses the already-tested particle path in
    `godot-projects.ts` instead of inventing a new emitter.
  - `effekseerProjectSettingsSection()` and `VFX_EMITTER_GD`: project
    settings text, plus a runtime GDScript helper that duck-types
    `EffekseerEmitter3D` via `ClassDB`/`ResourceLoader` and falls back
    to built-in `GPUParticles3D`, reporting `last_mode` honestly. The
    same generated project therefore runs with or without the addon.
- `tests/maker-vfx.test.ts` — 11 focused tests, including feeding every
  fallback preset through the real `buildGodotSceneText` builder.
- This document.

Wired 2026-12-15 (addon deepening round): `planMakerBrief` calls
`planVfxForBrief` with the detected genre (MOBA counts as `moba`),
surfaces `label`/`warnings` in plan warnings/README, writes
`scripts/vfx_emitter.gd` via `vfxEmitterGd(preset, effectPath)` with the
preset parameters baked in, and places a `VfxEmitter` node in genre/
explorer scaffold scenes; the MOBA main script runtime-spawns its
emitter at the ally base so the authored scene keeps its node budget.
Genre ambient presets (`GENRE_VFX_PRESETS`): rpg/roguelike/tower-defense/
moba = magic, shooter/fighting/survival/battle-royale = sparks, racing/
runner/platformer = trail, horror/stealth = aura; puzzle/match3/rhythm/
sports get no emitter unless the brief explicitly asks. Brief options:
`vfx: 'auto' | 'effekseer' | 'particles' | 'none'` plus `effectFiles`.
Runtime probe (Godot 4.7.2 headless): MOBA and survival projects boot
with the emitter reporting `last_mode=gpu-particles-fallback` and the
expected preset; the Effekseer branch remains unproven without the
addon. The probe also caught and fixed an invalid
`AABB(-3,-3,-3,6,6,6)` constructor in the emitter script.

## 4. Evidence

- `node --experimental-strip-types --test tests/maker-vfx.test.ts`:
  11/11 pass (detection, degradation labels, brief planning in
  Indonesian and English, all six fallback presets accepted by the real
  scene builder, settings section, GDScript helper contract).
- Existing particle path relied upon: `GPUParticles3D` emission in
  `godot-projects.ts` with its own tests in `tests/godot-projects.test.ts`
  (not re-run in full here; the fallback presets exercise the same
  builder entry point).
- Upstream facts are from plain-text reads of the EffekseerForGodot4 and
  PhoneBox READMEs, licenses, `plugin.cfg`, `effekseer.gdextension`,
  emitter headers, `plugin.gd`, and the official Effekseer Godot help
  pages. No upstream code was executed or built in this probe.

## 5. Honest limits / next-bundle readiness

- **Not proven:** Effekseer `.so` loading in Godot 4.7.2 on Android
  ARM64, `.efkefc` import in an Actions/headless flow, APK export with
  the addon, on-device rendering/performance, and the `VFX_EMITTER_GD`
  Effekseer branch against a real plugin. The fallback branch is
  contract-tested only; it was not run in a Godot binary in this probe.
- **Ready for the next bundle:** `shared/maker-vfx.ts` +
  `tests/maker-vfx.test.ts` + this doc (detection, labeled degradation,
  brief VFX option type, GPUParticles3D fallback). These are safe to
  ship because they claim nothing that is not implemented.
- **Superseded 2026-12-15:** the Effekseer Android ARM64 library is now
  vendored trimmed and pinned (1.80.5.1, SHA-256, MIT LICENSE,
  `shared/maker-addon-bundle.ts`) and bundled on explicit Maker-card
  selection; real rendering still needs a supplied `.efkefc` and
  on-device loading is unverified. Still not ready: any sample
  `.efkefc` content (license-check each effect; official samples are
  CC0) and anything Phonebox-related (identity unconfirmed for a Godot
  context; the identified repo is not integrable into a generated
  game).
