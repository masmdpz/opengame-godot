# OpenGame ↔ OASIS Maker Compatibility Audit

"> **Status:** Audit only (Batch 11, step 1). No code was changed in this audit.
> **Superseded (2026-12-13):** the Phase 1 rejections recorded below
> (reference image, skeletal animation, OBJ/FBX/glTF, Godot multiplayer)
> no longer apply. Skeletal animation and ENet LAN multiplayer are
> implemented in the Maker scaffold, GLB/glTF skins/animations and OBJ
> models import, and reference images / unimportable model assets
> degrade with labeled warnings. See `docs/OPENGAME_MAKER_API.md` §8
> for the current contract; this audit is kept as the historical
> record of the 2026-12-11 state.
> **Date:** 2026-12-11. **OpenGame HEAD:** `04ef613` (branch `batch5/godot-3d-foundation`,
> Batch 10 complete: full suite 1,877 tests — 1,859 pass / 0 fail / 18 skip).
> **OASIS references audited (read-only, extracted to
> `goals/opengame-ai-game-development-studio/hidden_files/oasis-patches-v44-v21/`):**
> - `Oasis-v44-patch.zip` — Android app: `app/src/main/java/com/oasis/app/MainActivity.java`
>   (2,154 lines), `app/src/main/assets/web/index.html`, `app/src/main/assets/web/app.js`
>   (2,265 lines).
> - `Oasis-termux-v21-patch.zip` — Termux backend: `backend/server.js` (364 lines),
>   `backend/maker/index.js` (156), `backend/maker/maker-routes.js` (63),
>   `backend/maker/modules/opengame.js` (41, scaffold), `video-studio.js`, `app-tester.js`.
>
> **Ownership:** Gemini owns the OASIS side; Muse owns the OpenGame side. This document
> proposes contracts and OpenGame-side work only; it does not change OASIS architecture.
> OASIS-side changes listed in §6 are requests to coordinate with Gemini, not decisions.
>
> **Honesty note:** a scaffold is not an integration. Every "exists" claim below cites the
> file and line where it was read. Anything marked MISSING was verified absent by grep,
> not assumed.

## 1. Executive summary

OASIS Maker as shipped is a **project shell with a scaffold module**: it can list modules,
create projects, and run one synchronous module `execute()` call. It has no plan step, no
visual preview, no approval step, no progress streaming, no revision flow, no reference-image
input, and no file delivery. The `opengame` module returns a static plan object and calls
nothing.

OpenGame as shipped is the opposite: a **capable engine with no Maker-facing REST surface**.
All 11 Godot tools and the execution gate exist, but only behind MCP (`POST /mcp`) or the
internal RPC bridge (`POST /api/phase1/call`). There is no `/api/godot/*` REST, no Godot
visual preview, no progress-event channel, and no HTTP download route for the Godot archive
ZIP it can produce. The APK pipeline is proven once, locally, for one fixed scene — it is
not a per-game pipeline.

The integration is therefore **feasible but not small**: the viable seam is OpenGame's
`phase1/call` (or MCP-over-HTTP) driven by a new async job layer on the OASIS backend,
plus a small number of new OpenGame endpoints (archive download, job/progress polling).
The three critical blockers are in §5.

## 2. What OASIS Maker ships today (audited from the patches)

### 2.1 Backend (Termux, Node/Express)

- `backend/server.js` — Express on `127.0.0.1:8765` (`PORT` env, default 8765). Mounts
  `/api/maker` (`server.js`, mount near end of file). No auth anywhere; loopback binding is
  the only protection. JSON body limit 5 MB (`express.json({ limit: "5mb" })`).
- `backend/maker/maker-routes.js` — the entire Maker API:
  - `GET /api/maker/modules`, `GET /api/maker/modules/:id`
  - `GET /api/maker/projects[?module=]`, `POST /api/maker/projects` (201),
    `GET/PATCH/DELETE /api/maker/projects/:id`
  - `POST /api/maker/projects/:id/run` — **synchronous**: awaits `runProject()` and returns
    its result in one response. No job id, no polling, no SSE/WebSocket.
- `backend/maker/index.js` — module loader (dynamic `require()` of
  `backend/maker/modules/*.js`; a module that fails to load is reported with `status:
  "error"`), project store in `data/maker/projects.json` plus per-project
  `workspaceDir = data/maker/workspaces/<id>` (created on project creation, otherwise
  unused). Project model: `{ id: "mk_<12 hex>", name, moduleId, moduleName, subtype,
  description, config, workspaceDir, status: "draft" | "ran" | "scaffold_ran", lastRunAt,
  lastResult, createdAt, updatedAt }`. `runProject()` sets `status` from the module's
  declared `status` (`"ready"` → `"ran"`, anything else → `"scaffold_ran"`) and stores the
  whole result as `lastResult`.
- `backend/maker/modules/opengame.js` — **scaffold, 41 lines**. Contract:
  `{ id: "opengame", name, category: "game", description, status: "scaffold", version:
  "0.1.0-scaffold", subtypes: [2d, 3d, godot, html5], capabilities: ["scene-blueprint",
  "gameplay-loop", "asset-spec", "godot-export"], execute(project, payload) }`.
  `execute()` returns `{ ok: true, mode: "scaffold", plan: { title, targetEngine, prompt,
  nextSteps: [...] } }` — static text, no LLM call, no file output, no OpenGame invocation.
  `video-studio.js` and `app-tester.js` are the same shape (scaffold only).
- No plan/preview/approval endpoints, no progress events, no file download route, no
  reference-image handling anywhere in the Maker backend.

### 2.2 Android app (v44)

- `MainActivity.java:118-136` — `WebView` loads `file:///android_asset/web/index.html?v=44`;
  `OasisBridge` is injected as a `@JavascriptInterface`.
- `MainActivity.java:1119-1150` — `runBackendApi(method, path, bodyJson, cbName)` does the
  HTTP call to `http://127.0.0.1:8765` on a worker thread with **`setConnectTimeout(10000)`
  and `setReadTimeout(30000)`**, then invokes the JS callback with **one argument**: the
  raw response body string.
- `app.js:749-764` — `callBackendJson()` wraps `runBackendApi` in a Promise. Its callback is
  declared as `(ok, code, raw) => ...` and reads the **third** argument (`raw`).
- `app.js:958-1170` — `openMakerPage()`: module list (with hardcoded `fallbackModules`
  mirroring the scaffold metadata) → create-project modal (module, subtype, name,
  description) → project runner modal (prompt textarea, "Jalankan Modul" →
  `POST /api/maker/projects/:id/run` with `{ prompt }`, result rendered as JSON in a
  `<pre>`; "Kirim ke Chat AI" copies the spec into the chat input). No plan UI, no preview
  UI, no approval UI, no progress UI, no revision UI, no file download/share UI.
- Approval machinery exists only in chat (Antigravity ACP approvals, `app.js:632-654`,
  `MainActivity.java:774` `respondApproval`) — it is not wired to Maker.
- File picking exists (`ACTION_OPEN_DOCUMENT` / `ACTION_GET_CONTENT`,
  `MainActivity.java:1267-1293`); no file-download, file-save, or share path exists for
  delivering a Godot project ZIP or an APK to the user.

## 3. What OpenGame provides today (audited from source at HEAD `04ef613`)

> **Reconciliation note (2026-12-14, HEAD `b6905c2`):** this section was
> originally audited at `04ef613`. The stale claims found since have been
> corrected in place below: there is no application scene-node cap
> (`MAX_SCENE_NODES` is unbounded), GLB/glTF (skins/animations, relative
> external dependencies) and OBJ models are accepted, skeletal authoring
> exists at builder level (`Skeleton3D`/`BoneAttachment3D`/bone tracks;
> retargeting does not), Godot multiplayer exists as an ENet
> dedicated-server scaffold plus `MultiplayerSpawner`/
> `MultiplayerSynchronizer` builder nodes (LAN/direct-IP, no NAT
> traversal, matchmaking, or TLS), templates are installable via
> `openmotion_godot_apply_template`, Maker has four adapter tools
> including pre-approval preview (`openmotion_maker_preview`/`_status`,
> real render only when a Godot binary is available, otherwise labeled
> unavailable), and per-game APK/server/preview/validate workflows exist
> in `.github/workflows/` (`workflow_dispatch` still requires them on
> the default branch; debug signing only). OpenGame is a
> generator/scaffold/tooling layer over the Godot 4.7.2 and Three.js
> runtimes, not a game engine of its own.

### 3.1 HTTP API + execution gate + MCP

- Server: `server.ts:1791` `startServer()`, default port **4173**, loopback by default
  (`MOTION_BIND_HOST` only accepts `127.0.0.1` / `0.0.0.0` / `::`). Host allowlist
  (`server.ts:512`, `gateway/agent-runtimes.ts:169-176`); non-GET/HEAD requests require
  `Origin == Host` (`server.ts:524-532`). **No API key/token on the plain HTTP API** —
  localhost + Origin/Host is the only barrier (same posture as OASIS).
- **No `/api/godot/*` route exists** (verified by grep over `server.ts`, `game-projects.ts`,
  `gateway/*.ts`, `shared/*.ts`). Godot is reachable only via:
  - `POST /api/phase1/call` (`server.ts:1328`) — generic RPC bridge to all Phase-1 tools.
    Body `{ name, arguments?, ... }` with **internal `motion_*` names** (not `openmotion_*`).
    This is the only HTTP path to the Godot tools and the execution-plan tool.
  - `POST /mcp` — streamable HTTP MCP (`shared/mcp-http.ts:1`, `gateway/mcp-http.ts`),
    same 51 tools, JSON-RPC. No auth required from loopback by default
    (`MOTION_DEPLOYMENT_MODE==='cloud'` or `MOTION_MCP_REQUIRE_AUTH==='1'` enables it);
    `om_mcp_` tokens can be minted (`POST /motion-api/mcp/tokens`, `server.ts:689-691`).
- **Execution gate (Batch 1)** — `shared/game-execution.ts` (types),
  `gateway/game-execution.ts:108` (`GameExecutionStore`, JSON under
  `<workspace>/game-execution/`). `openmotion_execution_plan` actions: `create_plan |
  get_plan | approve_task | complete_task`. A plan binds `engine: 'web' | 'godot'`,
  `projectId`, tasks (1–100, with `dependsOn`), `revision` (effectively always 1 —
  `savePlan` bumps `updatedAt`, not `revision`). `authorize()` requires the task approved
  **and** `expectedRevision` (64-hex SHA-256) to equal the project's current revision, else
  `PROJECT_REVISION_CONFLICT`; binding mismatch → `APPROVAL_BINDING_MISMATCH`. Idempotent
  replay via `requestId` + canonical input hash (`replayed: true`; different input with the
  same `requestId` → `REQUEST_ID_CONFLICT`). Evidence kinds include `godot-validation` and
  `godot-runtime-validation`.
  - **Critical semantic:** the gate enforces *binding, revision, and idempotency* — not
    human consent. `approve_task` takes a free-form, unverified `approvedBy` string; any
    loopback caller can create a plan and approve it. Over HTTP, web-game requests with no
    gate fields are **silently auto-approved** as `approvedBy: 'studio-http-user-action'`
    (`game-projects.ts:2045-2064`). Real human approval must therefore live in the OASIS
    UI/state; OpenGame's `approve_task` is the *record* of that approval, not the approval
    itself.
- **MCP inventory** (`shared/mcp-profiles.json`: profiles `legacy` and `phase1`, 51 tools):
  13 Game Studio tools (`shared/game-tools.ts:26-38`), **11 Godot tools**
  (`shared/godot-tools.ts`): `openmotion_godot_create_project`, `get_project`,
  `read_file`, `write_files`, `build_scene`, `build_scene_3d`, `import_asset`,
  `install_android_arm64_extension`, `prepare_android_export`, `export_archive`,
  `validate_project`. All Godot mutations go through the gate
  (`godot-projects.ts:3232`, `godotGate()` at `:717`).
- **Progress:** no SSE/WebSocket/job channel for game or Godot work. The only SSE streams
  are chat/browser-tab/agent-bridge events (`server.ts:1187,1652`). Progress today is
  polling only (trailer status, generation jobs, content batches with `wait:true`).
- **Web-game delivery exists:** `GET /api/games/:id/export` returns a ZIP
  (`game-projects.ts:2303`); `GET /api/games/:id/play/...` serves the playable game;
  browser playtest + screenshots/contact sheets exist (`game-projects.ts:1654-1887`).

### 3.2 Structured builders, runtime validation, Android (Batch 2–5)

- **2D builder** (`godot-projects.ts:780-786`): 11 node types; collision shapes rect/circle/
  capsule only. **2D animations and TileMap are not covered** (`docs/godot-adapter-mvp.md:45`).
- **3D builder** (`godot-projects.ts:1048-1053`): 35 node types incl. `AnimationPlayer`,
  `AnimationTree`, `NavigationRegion3D`/`NavigationAgent3D`, `AudioStreamPlayer3D`,
  `GPUParticles3D`, HUD controls, `ReflectionProbe`, `FogVolume`, `Path3D`. Materials:
  `StandardMaterial3D` incl. channel-mapped PBR (`roughnessTexture`/`metallicTexture`/
  `aoTexture`, `shared/godot-tools.ts:331-333`) or `ShaderMaterial` with typed params.
  Environment: fog, glow, tonemapping (incl. ACES/AGX), procedural sky, volumetric fog,
  SSAO/SSIL/SDFGI.
- **Hard limits (verified in code):** no application scene-node cap
  (`MAX_SCENE_NODES = Number.POSITIVE_INFINITY`, `godot-projects.ts`;
  physical memory/transport limits still apply); coordinates ±1,000,000;
  node names ≤64 chars; models are **GLB/glTF/OBJ** (FBX rejected):
  GLB/glTF import as PackedScenes with skins and animations, glTF external
  buffer/image URIs must be relative paths beside the model, OBJ imports
  as an ArrayMesh; assets PNG/JPEG/WebP/WAV/Ogg/GLB/glTF/OBJ only,
  signature-checked, 12 bytes–32 MiB each; **imported-model children not editable** and
  **scripts cannot attach to `ImportedModel3D`** (`godot-projects.ts:1423-1424, 1455-1459`);
  text writes ≤8 MiB per file and per batch; project inventory capped at **500 files**;
  runtime snapshot cap 5,000 files / 512 MiB; archive cap 256 MiB.
- **Authoring status (reconciled 2026-12-14):** skeletal animation is authored at
  builder level (`Skeleton3D` bone hierarchies, `BoneAttachment3D`, bone tracks,
  imported GLB/glTF skins/animations); retargeting between skeletons is not.
  Multi-file glTF with relative dependencies and OBJ meshes are accepted; FBX is
  not. 2D animations & TileMap are still not covered by the structured 2D builder.
  **Godot multiplayer exists** as an ENet dedicated-server scaffold
  (`shared/maker-scaffold.ts`: `--server` headless mode, lobby/rooms,
  server-authoritative hero state, snapshot replication, reconnect tokens, plus an
  `oasis-ws` WebSocket transport) and `MultiplayerSpawner`/`MultiplayerSynchronizer`
  builder nodes — LAN/direct-IP only, no NAT traversal, matchmaking service, or TLS;
  local bots/minions/structures are not replicated.
  - *Doc-correction:* the task brief's "no authoring yet" list is partly stale at this HEAD.
    AnimationTree, navigation, 3D audio, shaders, channel-mapped PBR, UI/HUD, save/load,
    combat, inventory, quest, NPC AI, terrain, world streaming, and LOD **do exist** as
    builder fields and/or `godot-templates/*.gd` (see §3.3). `docs/godot-adapter-mvp.md:49`
    still claims the slice "does not author … navigation … yet" in the same paragraph that
    documents `NavigationRegion3D` — treat that sentence as stale for navigation.
- **Runtime validation (Batch 3)** — MCP `openmotion_godot_validate_project` with
  `runtime: true` (`shared/godot-tools.ts:618`). Three steps in a temp copy
  (`godot-projects.ts:460-549`): `--version` (≤10 s), `--headless --import`,
  `--headless --quit-after <iterations>` (default 5, range 1–600). Static checks first
  (resource graph, signatures, `.gdextension` paths, Android preset), then runtime: nonzero
  exit, timeout, and Godot/script errors (even with exit code 0) are failures. Binary via
  `OPENGAME_GODOT_BIN` (absolute path) else `godot`/`godot4` on `PATH`; expected **Godot
  4.7.2**. Timeout default 120 s, max 300 s. **What it does not prove** (explicit in code,
  `godot-projects.ts:3871`): gameplay, visual output, Android export, on-device
  GDExtension loading. No frame-rate, screenshot, or visual check; headless boot uses the
  dummy renderer. **No phone-class timing data exists in-repo**; how `OPENGAME_GODOT_BIN`
  is satisfied on the user's Android phone is undocumented (the doc only covers opening
  projects in the Godot Android Editor 4.7.2 manually).
- **Android delivery (Batch 4 + OG-P2-002)** — proven once, locally, for one fixed scene:
  debug APK `opengame-apk-scene-gdextension-debug.apk` (80,532,267 bytes, SHA-256
  `c7deba6c…65f87`, package `com.opengame.apkscene`, minSdk 24, targetSdk 36) containing
  `lib/arm64-v8a/libopengame_native.android.template_debug.arm64.so` (435,528 bytes in-APK,
  `example_library_init` exported) and `assets/bin/opengame_native.gdextension`. See
  `OG-P2-002-evidence-2026-12-10.md`. Extension source: companion repo
  `masmdpz/opengame-mobile-cpp.` (trailing dot; name without dot 404s), public stock
  godot-cpp template, entry symbol `example_library_init`, extension name `opengame_native`.
  Build: SCons 4.11.1 + godot-cpp + NDK r29 (`29.0.14206865`), JDK 17, Gradle 8.11.1 shim.
  - **Pipeline status (reconciled 2026-12-14):** `openmotion_godot_prepare_android_export`
    still only writes `export_presets.cfg` + icon and returns `apkBuilt: false`, but
    per-game APK delivery now has an in-repo manual-dispatch workflow
    (`.github/workflows/build-game-apk.yml`: project ZIP via public HTTPS or GitHub
    release-asset URL, SHA-256 checked, per-game preset, **debug signing only** — no
    release signing), alongside `build-game-server.yml`, `render-maker-preview.yml`,
    and `validate-maker-brief.yml`. `workflow_dispatch` requires the workflow file on
    the default branch; successful APK runs were reported from the OASIS side on
    2026-12-14, while reliable artifact download to the phone backend remains an
    OASIS-side hardening item. The older `build-android.yml` GDExtension workflow is
    separate from per-game APK delivery.
  - **On-device status, stated carefully:** the user installed the APK on their phone on
    2026-12-10 and sent a screenshot showing the app running with the Batch 5 scene
    rendered and no crash. That screenshot evidence lives in chat context, not in the repo
    evidence file (which still says "not verified on-device"). **Extension-load proof via
    logcat is still open** — the scene does not necessarily use an extension class, so a
    rendered scene does not prove the `.so` loaded. Do not present on-device extension
    loading as verified.
  - **Three environment fixes must be repeated on every local Android build** (evidence
    file): Gradle wrapper cannot download (JVM ignores proxy env) → pre-downloaded Gradle
    8.11.1 + `gradlew` shim; Gradle daemon handshake fails without IPv4 →
    `-Djava.net.preferIPv4Stack=true`; JVM does not trust the MITM egress cert for
    `dl.google.com` → CA imported into the JDK cacerts + live proxy credentials (rotating,
    never hardcoded).

### 3.3 Templates (Batch 6/7) — `godot-templates/` (35 files)

Hand-authored `.gd` (+1 `.gdshader`): player-controller-3d, camera-rig-3d,
health-component, save-system, dialogue-runner, npc-patrol-3d, inventory, quest-tracker,
quest-giver, terrain-generator, animation-state-sync, pause-menu, audio-manager,
adaptive-music, enemy-ai-3d, combat-abilities, equipment, interaction-3d,
cinematic-sequence, progression, lod-manager, performance-profiler, world-chunk-streamer,
procedural-animator, day-night-cycle, resource-preloader, physics-zone,
procedural-scatter, navigator-3d, wind-sway.gdshader, event-trigger-3d, debug-overlay,
behavior-tree, main-menu, game-state-recorder. Each has a headless probe and a test file,
documented in `docs/godot-adapter-mvp.md:53-189`.

**Update (2026-12-14): `openmotion_godot_apply_template` installs a template**
byte-for-byte through the gated transaction (allowlisted `godot-templates/*.gd`/
`*.gdshader`, recorded in the project inventory with SHA-256; a target holding
different content is refused). The Maker planner also applies templates as part of
its run sequence. Composition across templates (e.g. quest-giver wiring dialogue +
quest + inventory) is still scaffold/planner wiring, not a general
prompt→system composition engine. Known template limits: terrain generator produces **no
collision**; navigator-3d follows paths on the horizontal plane only, no gravity.

### 3.4 Multiplayer / MOBA (Batch 8) — web/JS rooms plus Godot ENet scaffold

Rooms are Node WebSocket servers over a web game's `logic.js` (`game-projects.ts:2534-2760`,
`rooms-server.ts`, binds `127.0.0.1`, default port 3001). **Local-only by design** (host +
Origin checks, `:2543-2546`). Authoritative 20 Hz tick loop (deadline-anchored, max 5
catch-up ticks, OG-P2-005 fix); delta state sync implemented (per-peer top-level-key diff,
`:2645-2666`); teams, 30 s reconnect tokens, rematch via `restart`, last 20 matches in
`matches.json`, max 100 rooms. MOBA kit (`templates/game-kits/moba-5v5/`, `logic.js` 253
lines + Three.js `client.js`): two lanes, towers 120 HP, base 250 HP, minion waves, dash/
nova heroes, jungle camps, item shop, 5v5 simulation. Honest limits: 1-D lane abstraction
(positions 0–100 per lane), no Godot port, no dedicated server binary, no 10-concurrent-
browser-client load test in-repo (evidence is a 2-browser playtest and a 10-player logic
simulation). `assertSinglePlayerAuthoring` forbids agent authoring of multiplayer web games
(`game-projects.ts:369-373`) — the kit is copied, then revised under single-player rules.

### 3.5 Web / Three.js path

277 built-in web game templates (`templates/games/`) + 3 kits (`arcade-2d`, `coop-3d`,
`moba-5v5`) + vendor Three.js + Knight/Mage `.glb` characters. Creation is
`GameBrief { prompt, genre, style, setting, multiplayer, orientation?, playableAd? }`

**Genre coverage (OpenGame Maker, 2026-12-13):** prompt-only Godot
briefs naming a genre synthesize that genre's playable core —
platformer, shooter, racing, RPG, puzzle, survival, tower defense,
runner, fighting, sports, horror (flashlight/battery, 5 pages,
stalker frozen by the beam, sanity, exit gate) and roguelike
(seeded dungeon floors, locked stairs, brute finale, permadeath)
rhythm (four direction lanes, combo, Fever) and battle royale
(11 bots, shrinking zone, loot, placement) and match-3 (7x7
board, cascades, hint) and stealth (guards, vision cones,
alert meter, intel) and strategy (lane RTS, gold economy,
base destruction) and sandbox/crafting (harvest, crafting
chain, shelter, hunger, wolves) and visual novel (branching
dialog, choices, endings) and tycoon/idle (stalls, passive
income, upgrades) and soulslike (stamina, dodge, estus,
two-phase boss, souls) and metroidvania (ability gating,
key, locked door) card/memory (pairs, peek) and basketball (shooting meter,
defender) and sudoku (6x6, checks, hints), each with menu/HUD/touch+keyboard
controls/pause/result/save and a win/lose or score condition —
detected from Indonesian or English briefs or the declared `genre`
field. Explicit MOBA/5v5 briefs keep the MOBA scaffold; non-combat
briefs keep the explorer core; plain 2D briefs keep the 2D core.
Genres without their own core (
MMORPG,
tycoon/simulation, card/board/idle, dating,
metroidvania, soulslike, sudoku/tetris, non-basketball sports, unknown
declared genres) degrade to the nearest playable core with the
requested-vs-delivered genre labeled in plan warnings and the
generated `README-MAKER.md` — no error, no generic scaffold claimed
as the requested genre. Genre cores are 3D (side-view where
applicable); a 2D genre brief gets the 3D core with the dimension
change labeled. Web briefs map unrecognized genre/style/setting
values to the nearest supported value (or omit style/setting) with
labeled warnings instead of `INVALID_ARGUMENT`. Preview tasks map to
genre systems only inside their genre; unmapped tasks stay labeled
not executed. The deliverable remains a Godot project ZIP, not an
APK/.exe.
(`shared/game-contract.ts:35`) — `create()` copies the matching kit/starter and returns
`{ game, agentInstruction }`; it does **not** LLM-generate content. This path has the only
visual verification in the product: deterministic `simulate()`, headless-browser
`playtest()` (1–4 Chrome clients), screenshots/contact sheets, `captureCover()`.
`preview.ts` serves the Studio/web experience on localhost (default port 4173). **There is
no "html5 subtype" term in-repo** — the web path is `engine: 'web'`.

## 4. Capability map — Maker flow vs OpenGame

| Maker step | OpenGame today | Verdict |
|---|---|---|
| Prompt → Plan | Web: `GameBrief` + kit routing; Godot: 11 MCP tools + execution-plan gate. **No image-to-plan tool exists anywhere** (reference-image input unimplemented on both paths). No Godot brief→scene planner; no cost/time estimate. | PARTIAL |
| Visual Preview (before approval) | Web games: real browser preview + screenshots + playtest. **Godot: none** — headless import/boot only (no pixels) or manual open in Godot Android Editor. | MISSING for Godot; EXISTS for web |
| Explicit Approval | Gate is native and strong for binding/revision/idempotency, but approval is self-asserted (`approve_task` with free-form `approvedBy`; HTTP auto-approves web games as `studio-http-user-action`). No pending-approval queue or approval UI. Human approval must live in OASIS; OpenGame records it. | PARTIAL (record, not consent) |
| Execute — create/revise Godot scenes | Create/write/build-2D/build-3D/import-asset exist via MCP/RPC; templates exist as copy-by-hand source. No prompt→template selection; no skeletal/multi-file/OBJ/FBX authoring; 200-node cap; 8 MiB write cap; 500-file cap. | PARTIAL |
| Execute — web/HTML5 games | Full authoring + kits + multiplayer rooms via REST and MCP. | EXISTS |
| Validate | Godot static + optional headless runtime validation via MCP/RPC; web simulate/playtest/cover via REST. Evidence records are revision-bound. No gameplay/visual proof for Godot; no phone timings. | PARTIAL |
| Progress | Gate/evidence store records per-task status; polling only (trailer, generations, content batches). **No streaming channel** for long Godot operations; validation is synchronous (120 s default / 300 s max). | MISSING (streaming) |
| Revision | Revision hashes + `expectedRevision` conflict protection; rejected writes leave the project untouched. No diff UX — a Godot revision rebuilds the whole scene description. | PARTIAL |
| Deliver Godot project | `export_archive` → revision-bound ZIP + SHA-256 under `godot-archives/` (≤256 MiB). **No HTTP route to download it** (the only archive-download route serves motion `project-archives/`). No "open in Godot" deep link. | PARTIAL (broken handoff) |
| Deliver APK | Proven once locally for one fixed scene. No per-game pipeline; prepare step only writes the preset (`apkBuilt: false`); CI workflow never ran + has a godot-cpp-branch bug; debug keystore only; no logcat extension-load proof. | MISSING (as a pipeline) |
| Reference image input | Not implemented on either side. | MISSING |

## 5. Critical mismatches (top 3)

1. **The 30-second bridge timeout kills the Execute step.** `MainActivity.runBackendApi`
   sets a 30 s read timeout (`MainActivity.java:1125`), and `POST /api/maker/projects/:id/run`
   is a single synchronous call. OpenGame generation, headless validation (up to 300 s),
   and any APK work take minutes. *Consequence:* no Maker execution can complete through
   the current path, even after the OpenGame side is wired up. *Fix (both sides):* OASIS
   backend must become async (start job → return job id → poll status; §7.1), and the
   Android bridge timeout must be raised or bypassed for job polling (Gemini-owned).
2. **There is no Godot visual preview.** The target flow promises Preview before approval,
   but OpenGame can only boot a Godot project headlessly (no pixels) or open it in the
   Godot editor manually. Web games have browser preview/screenshots; Godot has nothing
   equivalent. *Consequence:* for the `godot` subtype, "Preview" cannot be a rendered image
   today — it can only be a scene summary (node tree, asset list, validation report) until
   a render path is built. *Fix (OpenGame side):* decide and build one of: (a) headless
   Godot frame capture via a scripted `--quit-after N` run with a real renderer
   (needs investigation — dummy renderer produces no pixels; the Godot Android Editor on
   the phone may be the only renderer available on-device), or (b) a Three.js stand-in
   preview generated from the scene description (visually approximate, must be labeled as
   such). This is the largest open design question in Batch 11.
3. **Delivery has no last mile.** The Godot archive ZIP is created but unreachable over
   HTTP (no `godot-archives` download route); the APK has no per-game pipeline; and the
   Android bridge is JSON-only with no binary download/share path (no `DownloadManager`,
   no share intent for files). *Consequence:* even a successful build cannot reach the
   user. *Fix:* OpenGame adds `GET /api/godot-archives/:id/file` (or equivalent under the
   Maker adapter); Gemini adds a download/share bridge method; APK delivery is scoped as a
   separate phase after the Godot-project delivery works (see §7.3).

### 5.1 Second-order mismatch (found by reading both patches, needs Gemini confirmation)

`runBackendApi` invokes the JS callback with **one argument** (the raw response body
string, `MainActivity.java:1145`), but `callBackendJson` declares its callback as
`(ok, code, raw)` and reads the **third** argument (`app.js:753-758`). As written, `raw`
is always `undefined`, so `callBackendJson` resolves `{}` for every call — success or
error — and the Maker page silently runs on its hardcoded `fallbackModules`, with created
projects never appearing after `loadMaker()`. This is a code-level reading of the two
shipped files, not a runtime observation; it needs Gemini/device confirmation, but if
confirmed it must be fixed on the OASIS side before any Maker integration can be tested
end-to-end (it affects all 34 `callBackendJson` call sites, not just Maker).

## 6. Proposed API contract

Design principles: (1) reuse OpenGame's existing `phase1/call` + MCP surface — do not
build a parallel Godot REST API in this phase; (2) OASIS owns the user-facing job/approval
state; OpenGame owns execution, validation, and artifacts; (3) every long operation is an
async job with polling — nothing synchronous over 30 s; (4) approvals are recorded in
OpenGame's gate but *decided* in OASIS; (5) both servers stay loopback-only, no tokens
required locally, with optional `om_mcp_` Bearer tokens for the adapter (revocable).

### 6.1 OASIS Maker job API (new, Gemini-owned — proposed shape for coordination)

One Maker project maps to one OpenGame project + one OpenGame execution plan per run.
The OASIS backend keeps the user-facing job; it drives OpenGame underneath.

```
POST /api/maker/projects/:id/plan        { prompt, referenceImage? } 
  -> 200 { jobId, status: "planning" }              # async; plan is produced by OpenGame tools (or chat LLM) and stored on the Maker project
GET  /api/maker/projects/:id/plan        -> { plan: MakerPlan, status }
POST /api/maker/projects/:id/plan/approve { approved: true, approverNote? }
  -> 200 { planId (OpenGame), status: "approved" }  # approval is a user decision in OASIS; OpenGame approve_task is called here as the record
POST /api/maker/projects/:id/run         { planId }  # replaces the current synchronous run
  -> 202 { jobId, status: "queued" }
GET  /api/maker/projects/:id/jobs/:jobId -> Job { id, kind: "plan"|"execute"|"validate"|"deliver", status, progress: 0-100, step, message, result?, error? }
GET  /api/maker/projects/:id/artifacts   -> [{ kind: "godot-project-zip"|"apk"|"preview", name, size, sha256, downloadUrl }]
GET  /api/maker/projects/:id/artifacts/:artifactId/file   # binary download (Gemini bridge method required on the app side)
```

`MakerPlan` (stored on the Maker project, mirrored into an OpenGame execution plan):

```jsonc
{
  "id": "mk_plan_<hex>",
  "projectId": "mk_...",
  "engine": "godot" | "web",          // OASIS subtype godot -> godot; 2d/3d/html5 -> see mapping below
  "subtype": "2d" | "3d" | "godot" | "html5",
  "prompt": "string (user prompt)",
  "referenceImage": null,             // NOT SUPPORTED in phase 1 — field reserved, must be rejected with 400 if sent
  "summary": "string (what will be built, for the approval screen)",
  "tasks": [{ "id": "t1", "title": "Create Godot project", "kind": "godot.create_project" }],
  "limitsAcknowledged": ["max-200-nodes", "glb-self-contained-only", "no-skeletal-animation", "no-godot-multiplayer"],
  "openGamePlanId": "uuid | null",    // set when the plan is registered in OpenGame
  "status": "draft" | "awaiting_approval" | "approved" | "rejected" | "executing" | "done" | "failed"
}
```

Subtype mapping (to agree with Gemini): OASIS `godot` → OpenGame `engine: "godot"`;
OASIS `html5` → OpenGame `engine: "web"` (there is no `html5` term in-repo); OASIS `2d` /
`3d` are ambiguous — propose they mean *Godot* 2D/3D scenes (default) and require an
explicit `engine` choice in the create-project UI when the user picks them.

`Job` events: polling only in phase 1 (no SSE — neither side has a suitable channel today).
Poll interval 2 s; jobs survive backend restart only if the OASIS backend persists them
(it currently persists projects in `projects.json` but not jobs — new persistence needed).

### 6.2 OpenGame adapter surface (what the OASIS backend calls)

Primary seam — **no new OpenGame REST in phase 1**. The OASIS backend (Node, same
machine) calls one of:

- `POST http://127.0.0.1:4173/api/phase1/call` with `{ "name": "motion_<tool>",
  "arguments": { ...gate fields... } }` — simplest; one JSON call per tool; no auth beyond
  loopback + `Origin: http://127.0.0.1:4173` header (required for mutations).
- or `POST http://127.0.0.1:4173/mcp` (streamable HTTP JSON-RPC, `openmotion_*` names,
  optional `Authorization: Bearer om_mcp_...`).

Tool sequence per Maker run (each call carries `planId, taskId, planRevision,
expectedRevision, requestId`):

| Maker step | OpenGame call(s) |
|---|---|
| Plan | `motion_execution_plan` `create_plan` (engine `godot`/`web`, projectId, tasks) |
| Approve | `motion_execution_plan` `approve_task` per task (record only; decision made in OASIS UI) |
| Execute (Godot) | `motion_godot_create_project` → `motion_godot_import_asset` (×N) → `motion_godot_build_scene` / `motion_godot_build_scene_3d` → `motion_godot_write_files` (scripts, templates copied by hand today) |
| Execute (web) | `motion_game_create` (brief) → agent-authored `motion_game_write_files` (or REST `POST /api/games` + file writes) |
| Validate (Godot) | `motion_godot_validate_project` (`runtime: true` when a Godot binary is configured) |
| Validate (web) | `motion_game_simulate` / `motion_game_playtest` / `motion_game_capture_cover` |
| Deliver Godot project | `motion_godot_export_archive` → returns `{ archiveId, sha256 }` (then §6.3 download route) |
| Deliver APK | **No call exists** — manual/CI only (see §7.3) |

### 6.3 New endpoints needed on the OpenGame side (small, prioritized)

1. `GET /api/godot-archives/:archiveId/file` (or under an adapter prefix) — serve
   `<workspace>/godot-archives/files/<archiveId>.zip` with `Content-Disposition: attachment`,
   loopback + Origin checks like the existing archive route
   (`gateway/project-archive-http.ts:40`). **Without this, Deliver is unreachable.**
2. Job/progress polling for long Godot operations — either a thin adapter-level job table
   in the OASIS backend that polls `phase1/call` status tools, or a new OpenGame
   `GET /api/godot-jobs/:jobId` if synchronous validation (≤300 s) proves unworkable
   through the bridge. Prefer the OASIS-side table first; do not add OpenGame job
   infrastructure until a concrete timeout is hit.
3. (Later) Godot preview capture — only after the §5.2 design decision.

### 6.4 Error model (shared)

All adapter errors use `{ "success": false, "error": "<code>", "message": "<human text>",
"details"?: {...} }` with stable codes: `GATE_REQUIRED`, `PLAN_REVISION_CONFLICT`,
`APPROVAL_BINDING_MISMATCH`, `REQUEST_ID_CONFLICT`, `VALIDATION_FAILED` (with the
validation report attached), `LIMIT_EXCEEDED` (e.g. 200-node cap, 8 MiB write, 500-file
inventory — the adapter must surface the limit, not a generic 400), `UNSUPPORTED`
(reference image, skeletal animation, OBJ/FBX, Godot multiplayer — with the unsupported
feature named), `TIMEOUT` (job exceeded its budget; job stays queryable), `NOT_FOUND`.

## 7. Work required

### 7.1 OpenGame side (Muse-owned, prioritized)

| # | Work | Why / evidence |
|---|---|---|
| OG-1 | **Archive download route** (§6.3.1). ~1 endpoint + tests. | Deliver is otherwise unreachable. |
| OG-2 | **Maker adapter module** (new, in-repo, e.g. `maker-adapter/`): translates one Maker plan into the `phase1/call` tool sequence (plan → approve-record → create → import → build → validate → export), with per-task progress records the OASIS backend polls. No changes to the gate or tools. | Without it, the OASIS backend must reimplement the tool choreography and gate-field bookkeeping. |
| OG-3 | **Godot brief→scene planner** (prompt → scene description within builder limits): task decomposition (which nodes, which templates, asset list), limit pre-checks (node count, GLB self-containment, asset sizes) *before* execution, and a plan summary for the approval screen. | Plan step has no Godot implementation today; executing an unplanned prompt will hit the 200-node/GLB limits mid-run. |
| OG-4 | **Template installer tool**: `openmotion_godot_apply_template` (copy + wire a `godot-templates/*.gd` file, record wiring in the project). | Templates are currently copy-by-hand; Maker cannot use them otherwise. |
| OG-5 | **Preview decision + implementation** (§5.2): investigate headless frame capture vs Three.js stand-in; implement the chosen path. | Largest open design question; blocks the Preview step for Godot. |
| OG-6 | **Per-game APK pipeline** (phase 2, after Godot-project delivery works): generalize `build-godot-android-apk-project.mjs` from the hardcoded `apk-scene` to any Maker project; fix the workflow's godot-cpp branch bug; define release signing (currently debug keystore only); automate the NDK/Gradle/IPv4/cert environment setup; add logcat-based extension-load verification. | No per-game APK path exists; do not promise APK delivery in phase 1. |
| OG-7 | **Docs reconciliation**: fix the stale sentences flagged in §3.2/§3.4 (`docs/godot-adapter-mvp.md:49` navigation claim, "Next milestones" Batch 10 status, `moba-5v5/design/plan.md` "Not in this slice"); record the on-device screenshot evidence in the OG-P2-002 evidence file (currently says "not verified on-device"). | The audit found the docs contradicting the verified state; the next implementer will misread limits otherwise. |
| OG-8 | **Phone-class cost measurement**: time headless import/boot and validation on the actual Termux/phone path (or document that OpenGame runs on a remote host, not the phone — see §8.4). | No timing data exists; any Maker SLA would be a guess. |

Rough sizing (not a promise): OG-1 ~0.5 day; OG-2 ~2–3 days; OG-3 ~2–3 days; OG-4 ~1 day;
OG-5 ~2–5 days depending on the decision; OG-6 ~1–2 weeks; OG-7 ~0.5 day; OG-8 ~1 day
of measurement. All estimates assume the single-heavy-job-at-a-time VM constraint.

### 7.2 OASIS side (request to Gemini — coordinate, do not implement unilaterally)

| # | Request | Why |
|---|---|---|
| GM-1 | Confirm or refute the `callBackendJson` callback-arity finding (§5.1) and fix it on the OASIS side if confirmed. | Blocks all Maker backend communication. |
| GM-2 | Async Maker jobs: `POST /run` → 202 + job id; `GET /jobs/:jobId`; persist jobs; add plan endpoints and an approval step in the UI (`§6.1`). | The 30 s bridge timeout (§5.1) makes synchronous execution impossible. |
| GM-3 | Raise or bypass the 30 s `runBackendApi` read timeout for job polling (or add a dedicated long-poll bridge method). | Same as GM-2. |
| GM-4 | Add a binary download/share bridge method (e.g. `DownloadManager` or share intent) so a Godot ZIP / APK can reach the user; add reference-image picking to the create-project flow only when OG-3/§6.1 supports it (phase 2). | Delivery has no last mile (§5.3). |
| GM-5 | Agree the subtype mapping (§6.1) and the `MakerPlan` / `Job` / error shapes; agree that `referenceImage` is rejected with 400 in phase 1. | Prevents silent misrouting (e.g. `html5` vs `web`, `2d`/`3d` ambiguity). |
| GM-6 | Decide the deployment topology with Muse (§8.4): does the OpenGame server run on the phone in Termux, or on a remote host the phone reaches? | Determines ports, binary paths, and whether validation/APK work can run at all. |

### 7.3 Phasing (proposed)

- **Phase 1 — Godot project delivery (this batch's goal):** OG-1 + OG-2 + OG-3 (+ OG-7 docs),
  GM-1 + GM-2 + GM-3 + GM-5. Scope: prompt → plan → preview-as-summary → approval →
  execute → validate → deliver Godot ZIP. No reference images, no rendered Godot preview,
  no APK.
- **Phase 2 — Preview + reference images:** OG-5, GM-4 (image picking). Real visual preview
  for Godot; reference-image understanding.
- **Phase 3 — APK delivery:** OG-6 + GM-4 (APK download/share). Per-game APK with release
  signing and logcat extension-load verification.

## 8. Risks and mitigations

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Long operations exceed every timeout in the chain (30 s bridge, 120–300 s validation, Express defaults) | High / blocks Execute | Async jobs + polling (§6.1, §7.1 OG-2, GM-2/3); never expose a synchronous long call. |
| Godot preview cannot be rendered headlessly (dummy renderer, no pixels) | High / blocks Preview for Godot | Decide early (OG-5); ship Phase 1 with preview-as-summary, honestly labeled. |
| Reference-image input promised but unimplemented on both sides | Medium / scope creep | Reject with 400 + `UNSUPPORTED` in Phase 1 (§6.1); Phase 2 only. |
| OpenGame server has no phone story (Godot binary, NDK, Gradle, 4 CPU / 7.7 GB VM assumptions) | High / blocks on-device execution | **Topology decision (GM-6)** before building OG-2: Termux-on-phone vs remote host. If remote, the phone needs a reachable OpenGame endpoint + artifact transfer; if Termux, measure OG-8 first. |
| Gate auto-approval over HTTP is mistaken for user consent | Medium / safety | OASIS owns the approval UI and decision; OpenGame `approve_task` is the record. Document this in the Maker UI ("approval" must be a distinct user tap, not an automatic step). |
| Builder limits hit mid-generation (200 nodes, GLB self-contained, 8 MiB writes) | High / failed runs | OG-3 pre-checks limits before execution; surface `LIMIT_EXCEEDED` with the named limit. |
| Templates misused as "the engine works" (copy-by-hand, manual wiring) | Medium / false claims | OG-4 installer tool; never present a template file copy as a working system without its wiring + validation evidence. |
| Both servers unauthenticated on loopback; any local process can call everything | Low on-device / high if ever LAN-exposed | Keep `MOTION_BIND_HOST=127.0.0.1` and OASIS `127.0.0.1:8765`; never set `0.0.0.0`; use `om_mcp_` tokens for the adapter even though not required locally. |
| Concurrent heavy jobs on the phone/VM (validation + build + render) | Medium / OOM, split-frame-class failures | One heavy job at a time; the OASIS job queue must serialize Execute/Validate/Deliver per device. |
| Stale docs mislead the next implementer (navigation claim, Batch 10 status, MOBA plan) | Medium / wrong scope | OG-7 in Phase 1. |
| APK expectations: debug keystore, template `.so` with no game logic, CI workflow bug | Medium / false "APK done" claims | Phase 3 only; until then, say "Godot project delivery" — never "APK delivery". The delivered `.so` is a stock template; per-game native code needs a real extension written per game. |

## 9. What this audit did NOT do

- Did not change any OpenGame code, any patch file, or any OASIS file.
- Did not run the OASIS app or backend; OASIS-side findings are code readings (notably §5.1,
  which needs Gemini/device confirmation).
- Did not claim any scaffold as working integration: the OASIS `opengame` module returns a
  static plan; OpenGame's templates are copy-by-hand source; the APK pipeline is proven
  once for one fixed scene, not per-game.
- Did not design the LLM planning step (which model plans a Godot game from a prompt is
  undecided — OpenGame has no prompt→game generation; the OASIS chat LLM is the likely
  planner, to be agreed with Gemini in the contract coordination step).

---

## 10. Reconciliation — what changed between this audit and the final Gemini contract (2026-12-11)

> **Status:** Reconciliation only (Batch 11, OG-7). No code was changed in this section.
> **Date:** 2026-12-11. **OpenGame HEAD:** `7186060` (branch
> `batch5/godot-3d-foundation`, after OG-1/OG-2/OG-3/OG-4 landed).
> **Contract:** `Oasis_Maker_Integration_Decisions_0_xltk.md` (Gemini, 2026-12-11).
> **Evidence:** three Batch 11 checks, OG-8 measurements, and the end-to-end
> integration evidence (all 2026-12-11; goal workspace `hidden_files/`).
> The original audit (§1–§9, HEAD `04ef613`) is preserved unchanged above;
> this section records what is now done, what the checks found, and what
> still does not match. The final OpenGame-side contract Gemini's adapter
> calls against is `docs/OPENGAME_MAKER_API.md`.

### 10.1 Status of every OG item (OpenGame side)

| # | Work | Status | Commit | Evidence |
|---|---|---|---|---|
| OG-1 | Archive download route `GET /api/godot-archives/:archiveId/file` | **Done** | `0a6e9ef` | `gateway/godot-archive-http.ts`; end-to-end download verified, SHA-256 `ca47802f…946c` matched header = job = ZIP bytes |
| OG-2 | Maker adapter / orchestration + progress | **Done** | `7186060` | `gateway/maker-adapter.ts`; `motion_maker_run` / `motion_maker_job_status`; full flow 8.1 s in the evidence run |
| OG-3 | Brief→scene planner + limit pre-check | **Done** | `3d58f5e` | `shared/maker-planner.ts`; 245-node brief rejected pre-execution with `LIMIT_EXCEEDED` |
| OG-4 | Template tool `openmotion_godot_apply_template` | **Done** | `cb8cbd2` | `shared/godot-tools.ts:579`; 35 templates in `godot-templates/`; `health-component` applied and present in the delivered ZIP |
| OG-5 | Godot visual preview | **Not done — Phase 2** | — | Largest open design question (§5.2 of the audit). Phase 1 ships preview-as-summary, honestly labeled |
| OG-6 | Per-game APK pipeline | **Not done — Phase 3** | — | No per-game pipeline; workflow still dispatch-only-from-default-branch with the godot-cpp clone bug |
| OG-7 | Docs reconciliation | **Done (this change)** | this commit | This section + `docs/OPENGAME_MAKER_API.md` + `docs/godot-adapter-mvp.md` milestones |
| OG-8 | Validation measurements | **Done (docs only)** | — (no commit) | Static median 13 ms; runtime median 16.1 s, Godot ~703 MiB; Termux not measured directly (see §10.3) |

### 10.2 Results of the three mandatory checks

- **Check 1 — auth.** Confirmed: `POST /api/phase1/call` had no Bearer
  auth before (`server.ts:1328` at `efa6813`); only spoofable Host/Origin
  checks stood in front of it. Fixed in `9de59fa` (+ `9f8a08b` typecheck
  fix): `shared/maker-auth.ts` enforces loopback-free / remote-Bearer
  `OPENGAME_MCP_TOKEN` on `phase1/call` and on the OG-1 archive route.
  `tests/maker-auth.test.ts` 6/6 pass, and fails on the pre-change code.
- **Check 2 — gate.** Confirmed: plan + tasks are created and validated
  by `create_plan` before any preview (`get_plan` is read-only) and
  `approve_task` happens only after explicit approval. No auto-approve
  hole exists on the `phase1/call` seam — mutations without a plan, with
  an unapproved plan, or with an OASIS-style `mk_plan_…` id are all
  rejected. No production code was changed; `tests/maker-execution-gate.test.ts`
  (commit `0caea6c`) proves the rejections, 6/6 pass.
- **Check 3 — deployment.** Termux HP: server yes, native Godot binary
  no (`runtime: false` only). This VM: Godot 4.7.2 works headless
  (`--headless --import` exit 0, `SMOKE_BOOT_OK`), but reachability from
  the HP is **not proven** (Tailscale not connected, no listening ports,
  no public URL). HF Docker Space: not available (no Space name, URL, or
  Dockerfile provided). GitHub Actions: proven once for `.so`/APK build,
  not a runtime-validation path. Realistic Phase 1 mode: local Termux
  with `runtime: false`.

### 10.3 What changed from the original audit

- §3.1 "No `/api/godot/*` route exists" — now superseded for delivery:
  the archive route exists (OG-1). The rest of the sentence still holds:
  there is no broader Godot REST API; Godot is driven via `phase1/call`.
- §3.1 "No API key/token on the plain HTTP API" — now false for the
  Maker seam: remote `phase1/call` and archive calls require Bearer
  `OPENGAME_MCP_TOKEN` (Check 1). Loopback behaviour is unchanged.
- §3.3 "There is no MCP tool that installs or applies a template" —
  now false: `openmotion_godot_apply_template` exists (OG-4).
- §4 "No Godot brief→scene planner; no cost/time estimate" — the
  planner now exists (OG-3, with limit pre-check and estimates); there
  is still no time/cost estimate beyond the OG-8 measurements.
- §4 "Deliver Godot project: PARTIAL (broken handoff)" — now EXISTS
  for the ZIP handoff (OG-1 + OG-2 + evidence). The APK row is
  unchanged (Phase 3).
- §5.1 (30 s timeout) — closed by the async job design on both sides:
  OASIS async jobs + polling (GM-2/GM-3) and the OpenGame adapter
  returning `runId` immediately (OG-2); OG-8 numbers confirm the
  decision (runtime median 16.1 s).
- §5.1 second-order mismatch (`callBackendJson` callback arity) —
  **confirmed at 100% by Gemini at runtime** and fixed on the OASIS
  side (GM-1). Closed.
- §7.1 OG-8 "no timing data exists" — now measured (OG-8): static
  median 13 ms, runtime median 16.1 s on this VM; Termux still
  unmeasured directly.
- §3.2 doc-correction note stands: the audit already flagged that
  navigation, AnimationTree, 3D audio, shaders, PBR, UI/HUD, save/load,
  combat, inventory, quest, NPC AI, terrain, streaming, and LOD **do**
  exist as builder fields/templates. The stale "does not author …
  navigation … yet" sentence in the 3D-foundation section of
  `docs/godot-adapter-mvp.md` is corrected in this change (navigation is
  authored via `NavigationRegion3D` / `NavigationAgent3D`).

### 10.4 Remaining mismatches (documented, not changed unilaterally)

1. **Path prefix: contract writes `/api/…`, the server requires
   `/motion-api/…`.** Contract §5.2 writes `POST /api/phase1/call` and
   `GET /api/godot-archives/:archiveId/file`. The server only treats a
   request as a motion request with the `/motion-api/` (or
   `/design-api/`) prefix (`server.ts:545`; rewritten to `/api/` at
   `server.ts:569`; handlers at `server.ts:1240, 1332`). A bare `/api/`
   call falls to the Studio fallback proxy and returns 503
   `{ "error": "编辑服务尚未就绪" }` — reproduced in the integration
   evidence run. **Needs a contract correction or an OASIS caller
   adjustment:** the OASIS adapter must call
   `{OPENGAME_BASE_URL}/motion-api/phase1/call` and
   `{OPENGAME_BASE_URL}/motion-api/godot-archives/:archiveId/file`.
   See `docs/OPENGAME_MAKER_API.md` §1.2.
2. **Two different tokens.** Contract §2/§5.2 requires remote Bearer
   `om_mcp_<token>` (`OPENGAME_MCP_TOKEN`). The `phase1/call` +
   archive routes accept only the **env var** `OPENGAME_MCP_TOKEN`;
   the `om_mcp_*` tokens minted via `POST /motion-api/mcp/tokens`
   (hashed in `agents/mcp-tokens.json`) are accepted only by
   `POST /mcp`. OASIS (GM-5) and the OpenGame operator must set the
   **same value** in both places. A future single-token decision is a
   new coordination item.
3. **Studio HTTP auto-approve stays.** `/api/games` still auto-approves
   web-game requests without gate fields as
   `approvedBy: 'studio-http-user-action'` (`game-projects.ts:2045-2065`).
   Kept deliberately (closing it breaks Studio). The Maker adapter is
   **forbidden** from using `/api/games` for Maker games; it uses only
   `phase1/call`. Closing the Studio route is separate work requiring
   a Studio behavior-change decision.
4. **On-device APK: extension-load proof still open.** The debug APK
   (OG-P2-002) was installed and ran on-device with the Batch 5 scene
   rendered, no crash — but logcat proof that the GDExtension `.so`
   loads is still open; the user deferred it on 2026-12-10 and it must
   not be re-requested unprompted. Per-game APK delivery remains
   Phase 3.
5. **Remote host not proven reachable.** Contract §2 names Remote Linux
   Host as the main mode for runtime validation, but no access path
   from the HP to this VM (or to any HF Space) has been demonstrated.
   Until one is, Phase 1 runs in local Termux mode with
   `runtime: false`, and `runtime: "not_requested"` in a job result
   must be read as "skipped", never as "passed".
6. **OpenGame-side error codes vs contract §9.** The adapter maps the
   OpenGame gate codes to the shared codes (`gateway/maker-adapter.ts`,
   `mapMakerError`: `EXECUTION_GATE_REQUIRED` / `TASK_NOT_APPROVED` /
   `PLAN_NOT_FOUND` / `DEPENDENCY_INCOMPLETE` → `GATE_REQUIRED` 409),
   so OASIS sees the contract codes. Direct `phase1/call` callers
   (Pattern B, `create_plan`/`approve_task` without the adapter) still
   see the raw OpenGame codes and HTTP 400 wrapping — aligning those
   at the source would change error strings existing tests match on,
   and is a separate follow-up.
7. **`approvedBy` is an attestation, not a credential.** Any caller
   able to reach `phase1/call` can write `approvedBy: "oasis-user"`.
   Trust rests on transport (§1.3) plus the OASIS backend's obligation
   to call `approve_task` only after the user's explicit tap
   (contract §8). No allowlist was added: it would not add real
   security and could break other Studio/MCP callers.
