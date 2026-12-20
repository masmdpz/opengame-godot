# OpenGame Maker API — Final Contract for the OASIS Backend (Batch 11, Phase 1)

> **Status:** Implemented and integration-tested on the OpenGame side.
> **Date:** 2026-12-11, updated 2026-12-15 (addon bundling, physics/
> navigation brief options, preview materialization). **OpenGame HEAD:**
> `8be8a394e` plus the 2026-12-15 addon/physics/preview fixes described
> in §8 (branch `batch5/godot-3d-foundation`).
> **Audience:** the OASIS backend adapter (`backend/maker/modules/opengame.js`,
> Gemini-owned). This document is the OpenGame-side contract Gemini's
> adapter calls against. It does not change any OASIS decision; where it
> disagrees with the Gemini decisions document it says so explicitly (§11).
>
> **Sources:** the Gemini decisions document
> (`Oasis_Maker_Integration_Decisions_0_xltk.md`, 2026-12-11, cited below as
> "contract §N"); the audit in `docs/OPENGAME_OASIS_COMPATIBILITY.md`
> (reconciliation §11, 2026-12-11); the three Batch 11 checks, OG-8
> measurements, and the end-to-end integration evidence (all 2026-12-11, in
> the goal workspace `hidden_files/` — see §11). Every endpoint, field, code,
> and limit below was read from the implementation files cited in §11, not
> assumed.

## 1. How to call OpenGame

### 1.1 Base URL (configurable)

The OASIS backend reads `OPENGAME_BASE_URL` (default
`http://127.0.0.1:4173`) and `OPENGAME_MCP_TOKEN` from `config/vm.env` /
`process.env` (contract §2, GM-5). OpenGame listens on port **4173** by
default (`server.ts`, `startServer()`).

| Mode | `OPENGAME_BASE_URL` | Auth |
|---|---|---|
| Termux HP (local) | `http://127.0.0.1:4173` | None (loopback, see §1.3) |
| Remote Linux host | `https://<host>[:port]` | `Authorization: Bearer <OPENGAME_MCP_TOKEN>` (§1.3) |

### 1.2 The path prefix — read this first

**Use the `/motion-api/` prefix on every OpenGame call in this document.**
The contract (§5.2) writes the paths without it (`POST /api/phase1/call`,
`GET /api/godot-archives/:archiveId/file`), but the real server only
treats a request as a motion request when the path starts with
`/motion-api/` (or `/design-api/`), and then rewrites the prefix to `/api/`
internally:

- `server.ts:560` — `motionRequest = /^\/(?:motion|design)-api\//`
- `server.ts:584` — prefix rewritten to `/api/` before routing
- `server.ts:1347` — the `phase1/call` handler branch
- `server.ts:1255` — the archive route, dispatched only after the same rewrite

Calling `/api/phase1/call` directly falls through to the Studio fallback
proxy and returns **503 `{ "error": "编辑服务尚未就绪" }`**
(`server.ts:1788`). This was reproduced in the end-to-end evidence run:
the first driver attempt with the bare `/api/` path returned 503; every
step passed after switching to `/motion-api/`. The repo's own HTTP tests
use the same prefix (`tests/maker-adapter.test.ts`).

So, in full:

| Contract §5.2 writes | Actually call |
|---|---|
| `POST /api/phase1/call` | `POST {OPENGAME_BASE_URL}/motion-api/phase1/call` |
| `GET /api/godot-archives/:archiveId/file` | `GET {OPENGAME_BASE_URL}/motion-api/godot-archives/:archiveId/file` |

This is a **contract correction / caller adjustment** (see §11.1), not a
code bug, and it was not changed unilaterally: the server behavior is
shared by all motion routes, and changing it would affect Studio.

### 1.3 Authentication

Implemented in `shared/maker-auth.ts` (`authorizeMakerRequest`), enforced
at the start of the `phase1/call` handler (`server.ts:1347-1359`) and at
the start of the archive route (`gateway/godot-archive-http.ts`), before
any body is read or any file is touched.

- **Loopback** (Host header loopback **and** socket remote address
  loopback — both must agree, fail-closed against `Host` spoofing):
  no token required.
- **Non-loopback:** `Authorization: Bearer <token>` is required, where
  `<token>` must equal the `OPENGAME_MCP_TOKEN` environment variable on
  the OpenGame server exactly (constant-time comparison; surrounding
  whitespace trimmed). `X-Forwarded-For` is deliberately not trusted.
- **Remote with `OPENGAME_MCP_TOKEN` unset/empty:** `401
  { "success": false, "error": "MAKER_AUTH_NOT_CONFIGURED", "message": ... }`.
- **Remote with a missing/wrong token:** `401
  { "success": false, "error": "MAKER_UNAUTHORIZED", "message": ... }`.

Non-GET/HEAD requests must also carry an `Origin` header whose host
equals the `Host` header (`server.ts` handler), and the `Host` must be
on the allowlist (loopback + `MOTION_ALLOWED_HOSTS` +
`MOTION_PUBLIC_ORIGIN` hostname). For the OASIS backend this means
sending `Origin: <OPENGAME_BASE_URL origin>` on every `POST`.

**Two different credentials — do not mix them up (§11.2).** The token
accepted here is the **environment variable** `OPENGAME_MCP_TOKEN`. It is
a different credential from the `om_mcp_*` tokens minted via
`POST /motion-api/mcp/tokens` and stored hashed in
`<workspace>/agents/mcp-tokens.json`: those are accepted only by
`POST /mcp`, never by `phase1/call` or the archive route. The OASIS
backend (GM-5) and the OpenGame server operator must put the **same
value** in both places — `OPENGAME_MCP_TOKEN` in OASIS `config/vm.env`
and in the OpenGame server environment. The env value is not required to
carry the `om_mcp_` prefix; only equality is checked.

Example (loopback, Termux):

```bash
curl -s -X POST http://127.0.0.1:4173/motion-api/phase1/call \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://127.0.0.1:4173' \
  -d '{"name":"motion_execution_plan","arguments":{"action":"get_plan","planId":"<uuid>"}}'
```

Example (remote):

```bash
curl -s -X POST https://opengame.example.invalid/motion-api/phase1/call \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${OPENGAME_MCP_TOKEN}" \
  -H 'Origin: https://opengame.example.invalid' \
  -d '{"name":"motion_maker_run","arguments":{...}}'
```

### 1.4 Transport notes

- `POST /motion-api/phase1/call` is a JSON RPC bridge: body
  `{ "name": "<motion_tool_name>", "arguments": { ... } }`, always
  HTTP 200 on dispatch (tool errors are reported inside the body, except
  auth failures at 401 and the adapter's contract errors, which keep
  their status — see §7). Tool names here use the `motion_*` prefix, not
  the MCP `openmotion_*` names.
- Long operations are never synchronous: `motion_maker_run` returns
  immediately with a `runId`; poll `motion_maker_job_status` every
  **2 s** (contract §4.2). Nothing in this contract may be called
  synchronously from the WebView bridge (30 s budget).
- Only **one heavy run executes at a time** on an OpenGame server
  (contract §6.2); a second `motion_maker_run` is accepted with status
  `queued` and starts when the first finishes.

## 2. Archive download (OG-1)

`GET {OPENGAME_BASE_URL}/motion-api/godot-archives/:archiveId/file`

Implemented in `gateway/godot-archive-http.ts` (dispatched from
`server.ts:1255`). Serves
`<workspace>/godot-archives/files/<archiveId>.zip` — the ZIP produced by
`motion_godot_export_archive` (`archiveId` is a UUID).

Auth: same Maker auth as §1.3 (loopback free, remote Bearer
`OPENGAME_MCP_TOKEN`), checked before any filesystem access, so an
unauthenticated request cannot probe whether an archive id exists.
`archiveId` must match `[A-Za-z0-9._-]+` and is not `.`/`..`; the file
is opened with `O_NOFOLLOW` and resolved inside
`<workspace>/godot-archives/files/`, so path traversal is impossible.

Success response:

```http
HTTP/1.1 200 OK
Content-Type: application/zip
Content-Disposition: attachment; filename="<archiveId>.zip"
X-Archive-Sha256: <sha256 hex of the ZIP bytes>
X-Content-Type-Options: nosniff
```

The SHA-256 is recomputed by streaming the file (never loaded into
memory) from the same open descriptor that is sent, so the bytes
delivered are exactly the bytes checksummed. The OASIS backend **must**
verify `X-Archive-Sha256` against the `sha256` returned by the run
result (job result `sha256`, §3.2) — in the integration evidence run all three matched
(`ca47802fc6ae52b341e28fcf3d2aa5e3e21bd49846e7d32b8e9329db612b946c`).

Errors (JSON body, shared error model §7):

| Status | `error` | Meaning |
|---|---|---|
| 401 | `MAKER_AUTH_NOT_CONFIGURED` / `MAKER_UNAUTHORIZED` | §1.3 |
| 400 | `INVALID_ARCHIVE_ID` | Malformed archive id |
| 404 | `NOT_FOUND` | No such archive |
| 500 | `ARCHIVE_UNAVAILABLE` | Archive file exists but cannot be read; retry later, do not fabricate a download |

Example:

```bash
curl -s -o platformer-2d.zip -D - \
  http://127.0.0.1:4173/motion-api/godot-archives/95529d9e-e52c-4bd8-878c-fba903bfc84a/file
# Verify: sha256sum platformer-2d.zip  ==  X-Archive-Sha256  ==  job result sha256
```

## 3. Maker adapter tools (OG-2)

Registered in `shared/mcp-profiles.json` (phase1 profile) and
`shared/maker-tools.ts`; implemented in `gateway/maker-adapter.ts`.
Both are called through `POST /motion-api/phase1/call` with the
`motion_*` names below. The adapter never uses the `/api/games` REST
routes (see §11.3).

### 3.1 `motion_maker_run` — start a run

Starts an async run and returns immediately. **Exactly one of `brief`
or `plan` is required** (`gateway/maker-adapter.ts`, `startMakerRun` —
supplying both, or neither, is `INVALID_ARGUMENT` 400);
`openGamePlanId` is an optional companion field, not an alternative
(see §5 for the two calling patterns).

Input (`arguments`):

| Field | Type | Required | Meaning |
|---|---|---|---|
| `brief` | object | exactly one of brief/plan | Structured Maker brief (MakerPlanDraft / GameBrief, contract §6.1): `id`, `projectId`, `engine`, `subtype`, `prompt`, `referenceImage` (accepted; degraded with a labeled warning, see §8), `summary`, `title`, `displayName`, `templateId`, `terrain`/`voxel`/`vfx`/`effectFiles` (addon options, §8), `physics`/`navigation` (structured engine options, §8), `genres`/`sections`, plus nested `scenes`, `entities`, `assets`, `files`, `features`. Planned by OG-3 (`shared/maker-planner.ts`) inside the adapter. |
| `plan` | object | exactly one of brief/plan | Planner output (`MakerExecutionPlan`) from `planMakerBrief`: `id`, `projectId`, `engine` (`godot`\|`web`), `subtype` (`2d`\|`3d`\|`web`), `tasks`, ordered `steps`. The adapter resolves the `{openGamePlanId}` / `{projectRevision}` gate placeholders itself. |
| `openGamePlanId` | string | no | Existing OpenGame plan id when OASIS already called `create_plan` / `approve_task` itself through `phase1/call`; the adapter then only verifies approvals with `get_plan` and never approves anything itself. Must match `plan.openGamePlanId` when both are given, or the run fails with `APPROVAL_BINDING_MISMATCH` (409). |
| `approval` | object | required when the adapter must approve itself | Explicit approval attestation: `approved` (boolean, **must be `true`**), `approvedBy` (string, **must be `"oasis-user"`** when the adapter runs `approve_task`), `approverNote` (string, max 500), `contentHash` (optional, 64-hex SHA-256 of the approved input — see "Content binding" below). When `openGamePlanId` is supplied the attestation is not required (the adapter only verifies) — but an explicit `approved: false` is still rejected with `GATE_REQUIRED` (409). |
| `runtime` | boolean | no | Runtime validation for the `validate_project` step. Default: `true` when `OPENGAME_GODOT_BIN` is configured on this host, else `false` (see §9). An explicit value always wins over the plan's baked flag, because the plan may have been built for a different host. |
| `timeoutMs` | integer | no | Overall run deadline, 30,000–1,800,000 ms; default **600,000 ms (10 min)**. Exceeding it fails the run with `TIMEOUT` (504). OG-8 recommends a job timeout ≥ 300 s (§9). |
| `idempotencyKey` | string | no | Caller-chosen key (1–100 word/hyphen chars). Repeating the call with the same key and identical brief/plan content returns the original `runId`/`job` (queued, running, or terminal) instead of executing twice; the same key with different content fails synchronously with `REQUEST_ID_CONFLICT` (409). Keys live as long as the run record (in memory, terminal TTL 1 hour); after eviction or a server restart the same key starts a new run. |
| `plannerModel` / `assignments` | string/object, list/map | no | User model selection sent beside the brief/plan; recorded on the plan/job and bound into the plan content hash (see §3.5). Malformed selections reject with `INVALID_ARGUMENT`. |

Success response (HTTP 200, immediate — the run has only been queued).
The `job` is the full `MakerJob` (§3.2), initially `status: "queued"`,
`progress: 0`, `step: "queued"`,
`message: "Maker run queued; waiting for an execution slot."`:

```json
{
  "success": true,
  "runId": "mk_job_43485e5ad6d4",
  "job": {
    "id": "mk_job_43485e5ad6d4",
    "projectId": "og11-e2e-main",
    "kind": "execute",
    "status": "queued",
    "progress": 0,
    "step": "queued",
    "message": "Maker run queued; waiting for an execution slot.",
    "result": null,
    "error": null,
    "updatedAt": "2026-12-11T00:29:55.000Z",
    "planId": "mk_plan_og11e2e",
    "contentHash": "<64-hex sha256 of the planned execution content>",
    "openGamePlanId": null
  }
}
```

Synchronous rejections (HTTP status preserved, shared error model §7,
before anything is written):

- No approval attestation (`approval.approved !== true` or
  `approvedBy !== "oasis-user"` when the adapter must approve) →
  **409 `GATE_REQUIRED`** — "Maker execution requires explicit user
  approval (approved: true, approvedBy \"oasis-user\"); refusing to
  execute." No plan or project is created.
- A non-null `referenceImage` is **not** rejected: the run proceeds
  from the text brief and the degradation is labeled in
  `job.warnings`, the plan `warnings`, and `README-MAKER.md`
  ("Reference image received but not used for generation yet (Maker
  Phase 2)…"). Skeletal animation and ENet dedicated-server multiplayer (VPS) are likewise
  implemented in the scaffold instead of rejecting the brief (§8);
  unimportable model assets are skipped with named warnings. Only a
  foreign engine (unity/unreal/…) or an unknown subtype still returns
  **400 `UNSUPPORTED`**.
- Brief exceeding a physical resource guard (file/project/archive
  size) → **400 `LIMIT_EXCEEDED`** with the guard named in `details`.
  There is no artificial scene-node cap.
- Approved content changed after approval (`approval.contentHash`
  does not match the received brief/plan, or a supplied plan's
  `contentHash` does not match its own steps) → **409
  `APPROVAL_BINDING_MISMATCH`**, before anything is queued or written.
- `openGamePlanId` not matching the plan → **409
  `APPROVAL_BINDING_MISMATCH`** (also when `brief` and `plan` are both
  given, or neither: **400 `INVALID_ARGUMENT`** — "Exactly one of brief
  or plan is required to start a Maker run.").

Example (Godot 2D, brief + approval — the pattern used in the
integration evidence run):

```bash
curl -s -X POST http://127.0.0.1:4173/motion-api/phase1/call \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://127.0.0.1:4173' \
  -d '{
    "name": "motion_maker_run",
    "arguments": {
      "brief": {
        "id": "mk_plan_og11e2e",
        "projectId": "og11-e2e-main",
        "engine": "godot",
        "subtype": "2d",
        "prompt": "Buat game platformer 2D sederhana dengan koin dan musuh patroli",
        "referenceImage": null,
        "scenes": [
          { "path": "scenes/main.tscn", "rootType": "Node2D", "nodes": [
            { "type": "CharacterBody2D", "name": "Player" },
            { "type": "Area2D", "name": "Coin" },
            { "type": "CharacterBody2D", "name": "Enemy" },
            { "type": "StaticBody2D", "name": "Ground" },
            { "type": "Camera2D", "name": "Camera" }
          ] }
        ],
        "templateId": "health-component",
        "files": [ { "path": "scripts/player.gd", "content": "extends CharacterBody2D\n" } ]
      },
      "approval": { "approved": true, "approvedBy": "oasis-user", "approverNote": "Disetujui user dari UI OASIS" },
      "runtime": true
    }
  }'
```

### 3.2 `motion_maker_job_status` — poll a run

Input (`arguments`): `{ "runId": "mk_job_<hex>" }` (string, 1–100 chars).

Response (HTTP 200) — a `MakerJob`:

```json
{
  "success": true,
  "job": {
    "id": "mk_job_43485e5ad6d4",
    "projectId": "og11-e2e-main",
    "kind": "execute",
    "status": "succeeded",
    "progress": 100,
    "step": "export_archive",
    "message": "Maker run completed: Godot archive 95529d9e-e52c-4bd8-878c-fba903bfc84a ready.",
    "result": {
      "archiveId": "95529d9e-e52c-4bd8-878c-fba903bfc84a",
      "sha256": "ca47802fc6ae52b341e28fcf3d2aa5e3e21bd49846e7d32b8e9329db612b946c",
      "projectId": "og11-e2e-main",
      "engine": "godot",
      "subtype": "2d",
      "runtime": "passed",
      "runtimeRequested": true,
      "openGamePlanId": "28148996-68c5-4ced-ba72-eb035ef4a067"
    },
    "error": null,
    "updatedAt": "2026-12-11T00:30:03.000Z",
    "planId": "mk_plan_og11e2e",
    "openGamePlanId": "28148996-68c5-4ced-ba72-eb035ef4a067",
    "warnings": []
  }
}
```

Field semantics:

- `status`: `queued` | `running` | `succeeded` | `failed`.
  (`cancelled` exists in the contract §6.2 `MakerJob` model but the
  OpenGame adapter has no cancel operation in Phase 1 — it is not
  returned here.)
- `progress`: 0–100, monotonic. Fast steps (`create_project`,
  `apply_template`, `build_scene`, `write_files`) can complete within
  one 2 s poll interval, so polling may jump e.g. 0% → 85% — that is a
  polling-granularity artifact, not a skipped step; the archive contents
  prove the steps ran.
- `step`: the active step label — `queued`, `verify_approval`, `create_plan`,
  `approve_task`, or a tool/task label from the plan steps
  (`create_project`, `import_asset`, `apply_template`, `build_scene` /
  `build_scene_3d`, `write_files`, `validate_project`,
  `export_archive`, `create_game` for web).
- `contentHash`: SHA-256 of the planned execution content
  (`makerPlanContentHash`), computed by the adapter from the plan it
  will execute. Compare it with the previewed plan to detect drift.
- `result`: present only on `succeeded`. `runtime` is the
  `validate_project` `runtime.status`: `passed` | `not_requested` |
  `skipped` | `unavailable` | `failed` | `timed_out` (§9).
  `runtimeRequested` records whether runtime validation was requested.
- `error`: present only on `failed`, in the shared error model
  (`{ "error", "message", "details"? }`, §7).
- `warnings`: plan warnings — implemented enrichments and labeled
  degradations (reference image not used yet, skipped FBX /
  non-self-contained / compression-declaring model assets, LAN-only
  multiplayer limits). Present on every poll, including `queued`, so
  the Maker UI can show them before execution finishes. The same notes
  are written into the generated `README-MAKER.md` for scaffold briefs.
- Unknown `runId` → **404 `NOT_FOUND`**. Run records are held **in
  memory only**: a server restart loses them, terminal records are
  evicted after 1 hour (at most 128 kept), and at most 16 runs may be
  queued+running at once (further `motion_maker_run` calls fail with
  `LIMIT_EXCEEDED`, HTTP 429, before anything is written). The OASIS
  job record is the durable source of truth; a 404 after a restart
  means "status unknown", not "run failed" — do not auto-retry.
- `timeoutMs` is measured from when the run starts executing (not
  from enqueue) and is checked between steps plus once after the
  final step; it does not interrupt a step already running.

Retry safety: without `idempotencyKey`, repeating `motion_maker_run`
queues a **new** run. With a stable key per OASIS job, retries after a
lost response return the original run instead of executing twice.

Poll every **2 s** until a terminal status (`succeeded` / `failed`).
Do not poll faster; do not treat a single `running` snapshot as a stall
— runtime validation alone takes a median 16.1 s on the VM (§9).

### 3.3 `motion_maker_preview` — preview before generate (no approval)

Starts an async **pre-approval preview** and returns immediately with
`{ success: true, previewId: "mk_preview_<12 hex>", job }`. Previewing
never creates or mutates a project and never approves anything: the
planned project is materialized in a throwaway temp directory, captured,
and deleted. Artifacts are written under
`<workspace>/maker-previews/<previewId>/` on the OpenGame host.

Input (`arguments`) — exactly one of `brief` / `revise`:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `brief` | object | exactly one of brief/revise | Same Maker brief as §3.1 (including `plannerModel` / `assignments`, §3.5). Planned with OG-3; planner errors reject synchronously with the shared error model. |
| `revise` | object | exactly one of brief/revise | Revision of an earlier preview without starting over: `previewId` (required), `feedback` (required, ≤ 20,000 chars; appended to the retained prompt as an explicit revision instruction), `patch` (optional structured brief patch: `title`, `summary`, `displayName`, `genre`, `style`, `setting`, `orientation`, `features`, `skeletalAnimation`, `multiplayer`, `templateId`, `plannerModel`, `assignments`, `referenceImage`; other fields are reported as ignored, project identity/structure is retained). The parent brief/context is retained (in memory, or from the on-disk `preview.json` manifest after a restart), the preview `revision` increments, and the package reports `changes` + `diff`. Unknown parents reject with `NOT_FOUND` (404). |
| `render` | boolean | no | Render image/video with Godot when available; default `true`. `false` returns plan/code/features/report only (`render.status: "not-requested"`). |
| `frames` | integer | no | Frames to capture for the video, 6–120; default 36 at 12 fps (3.0 s). |
| `timeoutMs` | integer | no | Preview deadline, 30,000–900,000 ms; default 240,000. |
| `plannerModel` / `assignments` | see §3.5 | no | User model selection sent beside the brief; folded into the brief the planner and approval binding see. |

### 3.4 `motion_maker_preview_status` — poll a preview

Input: `{ "previewId": "mk_preview_<hex>" }`. Poll every 2 s. The job is
`{ id, kind: "preview", status: queued|running|succeeded|failed,
progress, step, message, revision, parentPreviewId, result, error,
updatedAt }`. On success `result` is the preview package:

```json
{
  "previewId": "mk_preview_0bcbd901a2cf",
  "revision": 1,
  "parentPreviewId": null,
  "projectId": "probe-moba",
  "brief": { "...": "the exact brief previewed (revised brief on revision)" },
  "approvalBinding": {
    "briefContentHash": "<sha256>",
    "planContentHash": "<sha256>",
    "planId": "mk_plan_<hex>"
  },
  "content": {
    "title": "...", "summary": "...", "engine": "godot", "subtype": "3d",
    "genre": { "id": "moba", "label": "MOBA 5v5", "degraded": false, "core": true, "statusLabel": "MOBA 5v5 — core playable Maker" },
    "features": [{ "name": "...", "source": "genre-core|scaffold|readme|preview-task|plan", "detail": "..." }],
    "unmappedTasks": ["..."],
    "codeSamples": [{ "path": "scripts/main.gd", "language": "gdscript",
      "totalBytes": 51640, "startLine": 1, "excerpt": "...", "truncated": true }],
    "plannedFiles": [{ "path": "scripts/main.gd", "bytes": 51640 }],
    "scenes": [{ "scenePath": "main.tscn", "nodes": 136 }],
    "tasks": [{ "id": "create_project", "title": "...", "dependsOn": [] }],
    "estimates": { "...": "planner estimates" },
    "limitsAcknowledged": [],
    "warnings": ["..."],
    "modelSelection": { "plannerModel": "...", "assignments": [{ "role": "planner", "model": "..." }] },
    "openUi": { "source": "root = Card([...])", "validation": { "ok": true, "components": ["Card"] } },
    "sculta": { "program": "turret = ...", "part": "turret", "purpose": "..." }
  },
  "render":   { "status": "rendered|rendered-headless|unavailable|unsupported|not-requested|failed", "detail": "..." },
  "video":    { "status": "encoded|frames-only|unavailable", "detail": "...", "frames": 36, "fps": 12 },
  "geometry": { "status": "generated|unavailable|failed", "detail": "..." },
  "forma":    { "status": "responded|not-configured|failed", "detail": "..." },
  "skills":   { "status": "available|unavailable", "detail": "..." },
  "artifacts": [{ "kind": "image|video|frame|geometry-glb|geometry-image|report|manifest|openui|sculta-program",
    "path": "<abs path on OpenGame host>", "bytes": 123173, "sha256": "<hex>",
    "width": 960, "height": 540 }],
  "feedback": null,
  "changes": [],
  "diff": null
}
```

Stage honesty (never faked):

- `render` captures the autostarted planned scene with the configured
  Godot binary (`OPENGAME_GODOT_BIN`/PATH) at 960×540; on Linux it uses
  Xvfb + OpenGL when `xvfb-run` exists (`rendered`), else headless
  (`rendered-headless`, pixels may be blank). No binary (e.g. Termux
  alone) → `unavailable` with the reason; the rest of the package still
  succeeds. Web briefs → `unsupported`.
- `video` encodes the captured PNG frame sequence to `preview.mp4`
  (H.264, 12 fps) when `ffmpeg` exists (`encoded`); otherwise the frame
  sequence under `frames/` is delivered and labeled `frames-only`.
- `geometry` runs the real sculta WASM engine when
  `OPENGAME_SCULTA_HOME` (dir with `lib/index.mjs` + `wasm/sculta.wasm`),
  `OPENGAME_SCULTA_LIB`+`OPENGAME_SCULTA_WASM`, or an installed
  `sculta-3d` package is configured: `geometry.glb` + `geometry.png`
  with watertight invariants (`generated`). Otherwise `unavailable`;
  the `sculta.pipe` program is always included. Sculta is GPL-3.0 and
  is loaded as an external install, never bundled.
- `forma` POSTs `{OPENGAME_FORMA_WORKER_URL}/generate` (bearer
  `OPENGAME_FORMA_WORKER_TOKEN`) when configured; otherwise
  `not-configured`. The worker runs outside OpenGame.
- `content.openUi` is validated with the in-repo OpenUI subset
  validator before shipping; an invalid generated card fails the
  preview instead of shipping.

To generate exactly what was previewed: send `result.brief` to
`motion_maker_run` with `approval.contentHash =
result.approvalBinding.briefContentHash` (and the same
`plannerModel`/`assignments` when they were sent beside the brief).

### 3.5 User model selection (`plannerModel` / `assignments`)

The backend may send the user's chosen models inside the brief or beside
it on `motion_maker_preview` / `motion_maker_run`:

- `plannerModel`: model id string, or `{ model, provider }`.
- `assignments`: list of `{ role, model, provider? }`, or a
  role → model map (≤ 32 roles).

OpenGame normalizes and records the selection on the plan
(`plan.modelSelection`), the run job (`job.modelSelection`), and the
preview package (`content.modelSelection`), names it in plan warnings,
and binds it into the plan `contentHash` — swapping models after
approval changes the hash. A malformed selection rejects with
`INVALID_ARGUMENT` instead of being silently dropped. OpenGame's
planner is deterministic and does not call these models itself; the
record is the backend's attestation of which models drafted the
brief/plan, for downstream agent steps to honor.

## 4. Full tool sequence per run (with gate fields)

Contract §5.2 sequence, as executed by the adapter
(`gateway/maker-adapter.ts`). Every mutation carries `planId`, `taskId`,
`planRevision`, `expectedRevision`, and `requestId`; the adapter
resolves the project revision fresh before every mutation and completes
each task so the next chained task's dependency is satisfied.

| # | Call (`POST /motion-api/phase1/call`) | Gate / notes |
|---|---|---|
| 1 | `motion_execution_plan` `create_plan` | Validates the plan structure (engine `web`\|`godot`, 1–100 tasks, unique ids, acyclic `dependsOn`, Godot `projectId` matching `^[a-z][a-z0-9_-]{0,39}$`). Creates `game-execution/plans/<uuid>.json`, `revision: 1`, all tasks `pending`. The planner's step also carries `contentHash` (execution-content hash), stored on the plan and bound into the idempotency receipt: replaying the same `requestId` with different content is `REQUEST_ID_CONFLICT`, never a silent replay under earlier approvals. This is the approval surface OASIS shows in Preview (summary + task list + `limitsAcknowledged`). |
| 2 | `motion_execution_plan` `get_plan` | **Read-only preview source.** Returns the validated plan without executing anything. OASIS shows this as the Preview summary; the project directory must not exist yet at this point (verified in the evidence run). |
| 3 | `motion_execution_plan` `approve_task` (per task) | `approvedBy: "oasis-user"` — the OASIS backend attesting the explicit user tap on **Setujui & Jalankan**. Recorded verbatim, bound to project + plan revision + engine + task + `contentHash`. When the plan carries a `contentHash`, `approve_task` must repeat it exactly or the approval is rejected with `APPROVAL_BINDING_MISMATCH`. |
| 4 | `motion_execution_plan` `get_plan` (verify) | Adapter-only: re-reads the plan and verifies the stored task set matches the Maker plan exactly (ids, titles, dependencies), **every** task is approved by `"oasis-user"`, and any stored plan/approval `contentHash` equals the hash recomputed from the plan about to execute — all before any project mutation runs. |
| 5 | `motion_godot_create_project` | Creates `godot-projects/<projectId>/`. |
| 6 | `motion_godot_import_asset` (×N, optional) | One signature/container-checked asset per call (PNG/JPEG/WebP/WAV/Ogg/GLB). |
| 7 | `motion_godot_apply_template` (optional, OG-4) | One allowlisted `godot-templates/*.gd` / `*.gdshader` file (35 templates), copied byte-for-byte, recorded with SHA-256. A target holding different content is refused, not overwritten. |
| 8 | `motion_godot_build_scene` (2D) or `motion_godot_build_scene_3d` (3D) | Structured scene from the planner output (no artificial node cap). |
| 9 | `motion_godot_write_files` | Scripts and other text files (physical resource guards only). |
| 10 | `motion_godot_validate_project` | `runtime: true` only when a Godot binary is available on the host, else `runtime: false` (§9). |
| 11 | `motion_godot_export_archive` | Returns `{ archiveId, sha256 }` (archive ≤ 256 MiB). Download via §2. |

Web path (`engine: "web"`): steps 5–11 are replaced by
`motion_game_create` (brief) followed by agent-authored
`motion_game_write_files`; validation is `motion_game_simulate` /
`motion_game_playtest` / `motion_game_capture_cover` when used, and the
run result has `runtime: "not_requested"` with empty `archiveId`/`sha256`
(web games are delivered through the existing web export, not the
Godot archive route).

**Gate enforcement (verified by `tests/maker-execution-gate.test.ts`,
6 tests).** On the `phase1/call` seam there is no auto-approve:

- Mutation without gate fields → `EXECUTION_GATE_REQUIRED`
  (mapped to `GATE_REQUIRED` 409, §7).
- Mutation with a created but unapproved plan → `TASK_NOT_APPROVED`
  (→ `GATE_REQUIRED` 409); no project directory is created.
- Mutation with an OASIS-style plan id (`mk_plan_…`) → `PLAN_NOT_FOUND`
  (→ `GATE_REQUIRED` 409). OpenGame plan ids are always UUIDs from
  `create_plan`; there is no `mk_*` → auto-approve mapping.
- Wrong revision / project / engine binding →
  `PLAN_REVISION_CONFLICT` / `APPROVAL_BINDING_MISMATCH` (409).
- Unfinished dependency → `DEPENDENCY_INCOMPLETE` (→ `GATE_REQUIRED` 409).
- Changed project revision → `PROJECT_REVISION_CONFLICT`
  (→ `PLAN_REVISION_CONFLICT` 409).
- Same `requestId` with different input → `REQUEST_ID_CONFLICT` (409);
  same input replays idempotently.

`approvedBy` is a free-form attestation string (max 120 chars), not a
credential: anyone able to call `phase1/call` can write any value.
Trust rests on transport (§1.3: loopback or Bearer `OPENGAME_MCP_TOKEN`)
plus the OASIS backend's obligation to call `approve_task` only after
the user taps **Setujui & Jalankan** (contract §9). The adapter never
auto-approves a Maker run.

## 5. Calling patterns

**Pattern A — adapter does everything (recommended).** OASIS sends
`brief` + `approval` to `motion_maker_run`. The adapter plans the brief
(OG-3), creates the plan, records the approvals, verifies them, and runs
the sequence. This is the pattern proven in the integration evidence run
(8.1 s end-to-end for a small Godot 2D project).

**Pattern B — OASIS drives the plan itself.** OASIS calls
`motion_execution_plan` `create_plan` → `get_plan` (Preview) →
`approve_task` per task directly through `phase1/call`, then sends
`brief` (or `plan`) **plus** `openGamePlanId` to `motion_maker_run`. The adapter skips to `get_plan` verification and
never calls `approve_task`. `openGamePlanId` must match the plan the
adapter is given, or the run fails with `APPROVAL_BINDING_MISMATCH`
(409). Use this pattern only if OASIS needs the plan id before the run
starts (e.g. to store `MakerPlan.openGamePlanId` at approve time,
contract §5.1 step 3).

In both patterns, the Preview shown to the user comes from `get_plan`
(step 2 above) — a validated plan, read before any approval or
execution.

**Pattern B task identity.** The `create_plan` tasks must be the
planner's tasks for the same brief/plan (ids such as `create_project`,
`build_scene`, `validate_project`, `export_archive`), because the
adapter verifies approvals against the planned task set and executes
mutation steps under those task ids. A plan created with unrelated
task ids (for example OASIS-local preview/LLM tasks) plus
`brief` + `openGamePlanId` does **not** verify: the planned tasks have
no approvals in that plan and the run fails verification before any
mutation (`APPROVAL_BINDING_MISMATCH` when the stored task set differs
from the planned one, `GATE_REQUIRED` when planned tasks are simply
unapproved). OASIS-local preview tasks are not a substitute:
either use Pattern A (adapter creates and approves the planner plan
after the attestation), or create the Pattern B plan from the planner
output for the exact brief.

### Content binding (`contentHash`)

Approval is bound to execution content, not only to task ids:

- The planner stamps every plan with `contentHash` — SHA-256 hex over
  `opengame-maker-plan-v1\n` + canonical JSON (keys sorted recursively)
  of project/engine/subtype/title/summary, acknowledged limits, tasks,
  and mutation-step arguments, excluding volatile gate fields
  (`planId`, `expectedRevision`, `requestId`) and the host-decided
  validate `runtime` flag. Asset steps bind source/target paths, not
  the bytes at `sourcePath`.
- `create_plan` / `approve_task` carry that hash into the execution
  gate, which stores it on the plan and on each approval. Before
  mutating, the adapter recomputes the hash from the plan it is about
  to execute and rejects with `APPROVAL_BINDING_MISMATCH` (409) when a
  stored hash differs. Plans and approvals recorded without a hash
  (pre-binding callers) still verify on task identity alone.
- `approval.contentHash` binds the attestation itself to the approved
  input. For a brief run it is SHA-256 hex over
  `opengame-maker-brief-v1\n` + canonical JSON of the brief **exactly
  as previewed** (explicit-vs-absent fields matter, e.g.
  `referenceImage: null` vs omitted — send the stored brief object
  unchanged). For a plan run it is the plan `contentHash`. When
  present, a changed brief/plan is rejected synchronously with
  `APPROVAL_BINDING_MISMATCH` before anything is queued. Sending it is
  optional for compatibility, but Pattern A preview-to-execute binding
  only exists when OASIS sends it.

## 6. Engine / subtype mapping

Contract §7, as implemented by the OG-3 planner
(`shared/maker-planner.ts`) and the adapter:

| OASIS UI choice | `MakerPlan.engine` | `MakerPlan.subtype` | OpenGame path |
|---|---|---|---|
| Godot · 2D | `godot` | `2d` | `motion_godot_build_scene` |
| Godot · 3D | `godot` | `3d` | `motion_godot_build_scene_3d` |
| Web / HTML5 | `web` | `web` | `motion_game_create` |

Compatibility mapping (planner input): `html5` → `engine: "web"`;
`godot-2d` / `godot-3d` / `godot` as an `engine` value are accepted and
normalized to `godot` with subtype `2d` / `3d`; a bare `subtype: "2d"` or
`"3d"` without `engine` maps to `engine: "godot"`. There is no `html5`
term inside OpenGame — the web path is `engine: "web"`.

`MakerPlan.status` values (contract §6.1, OASIS-owned):
`draft` | `awaiting_approval` | `approved` | `rejected` | `executing` |
`done` | `failed`. OpenGame does not store `MakerPlan`; it stores the
execution plan (UUID) and the `MakerJob` (run record).

## 7. Shared error model

All adapter errors — synchronous rejections from `motion_maker_run`,
`error` on a failed `MakerJob`, and the archive route — use:

```json
{ "success": false, "error": "<CODE>", "message": "<human text>", "details": { ... } }
```

Codes (contract §9, as implemented in `gateway/maker-adapter.ts`
`MakerErrorCode` / `mapMakerError`):

| Code | HTTP | Meaning / when it is returned |
|---|---|---|
| `GATE_REQUIRED` | 409 | Execution before explicit approval: missing/invalid approval attestation; mutation without gate fields (`EXECUTION_GATE_REQUIRED`); unapproved task (`TASK_NOT_APPROVED`); unknown plan (`PLAN_NOT_FOUND`); unfinished dependency (`DEPENDENCY_INCOMPLETE`). On the OASIS side this is also the code for `POST /run` before `plan/approve`. |
| `PLAN_REVISION_CONFLICT` | 409 | `expectedRevision` / `planRevision` mismatch; also `PROJECT_REVISION_CONFLICT` (project revision changed between steps). |
| `APPROVAL_BINDING_MISMATCH` | 409 | Task/project/engine does not match the approved plan; `openGamePlanId` does not match the plan given to the adapter; or approved content (`contentHash`) does not match the brief/plan about to execute. |
| `REQUEST_ID_CONFLICT` | 409 | Same `requestId` reused with a different payload (also `REQUEST_STATE_UNKNOWN`). |
| `VALIDATION_FAILED` | 422 | `validate_project` failed; the validation report (errors, warnings, `runtime` status) is attached in `details`. |
| `LIMIT_EXCEEDED` | 400 | A physical resource guard was exceeded; the guard is named in `details`. No artificial scene-node cap exists. |
| `UNSUPPORTED` | 400 | Foreign engine or unknown subtype only, with the feature named in `details` (e.g. `{ "feature": "engine", "engine": "unity" }`). Skeletal animation, ENet dedicated-server multiplayer (VPS), reference images, and model formats no longer return this (§8). |
| `TIMEOUT` | 504 | Run exceeded `timeoutMs` (default 600 s); the job stays queryable as `failed`. |
| `NOT_FOUND` | 404 | Project, plan, task (`TASK_NOT_FOUND`), Godot project, template (`GODOT_TEMPLATE_NOT_FOUND`), job, or archive not found. |
| `INVALID_ARGUMENT` | 400 | Malformed input (also `INVALID_ARCHIVE_ID` on the archive route, 400). |
| `TOOL_FAILED` | 500 | Any other tool failure. |
| `MAKER_AUTH_NOT_CONFIGURED` | 401 | Remote call with `OPENGAME_MCP_TOKEN` unset on the server (§1.3). Not part of contract §9; transport-level. |
| `MAKER_UNAUTHORIZED` | 401 | Remote call with a missing/wrong Bearer token (§1.3). Not part of contract §9; transport-level. |

Example bodies (from the integration evidence run):

```json
{ "success": false, "error": "GATE_REQUIRED",
  "message": "Maker execution requires explicit user approval (approved: true, approvedBy \"oasis-user\"); refusing to execute." }
```

```json
{ "success": false, "error": "LIMIT_EXCEEDED",
  "message": "Project archive exceeds the physical resource guard.",
  "details": { "limit": "archive-resource-guard" } }
```

Note: the `phase1/call` HTTP wrapper itself returns HTTP 400 for
ordinary tool errors; the adapter's contract errors keep their status
above because `motion_maker_run` / `motion_maker_job_status` failures
are raised through the adapter error path, not the generic tool-error
path. OASIS should key on the `error` code, not only on the HTTP status.

## 8. Hard limits

Enforced by the builders and the OG-3 planner pre-check
(`shared/maker-planner.ts`: `MAKER_MAX_*`, `MAKER_LIMITS`). A supplied
`plan` is pre-checked the same way (`validateMakerPlanLimits`): scene
node counts, written-file sizes/count, and total inline content are
re-derived from the steps and rejected synchronously with
`LIMIT_EXCEEDED` before queueing. Asset byte sizes cannot be
re-derived from steps (`sourcePath` only); the import tool and archive
export keep their own bounds.

| Limit | Value | `details.limit` |
|---|---|---|
| Child nodes per scene (2D and 3D) | no artificial cap | — |
| Bytes per written file | 64 MiB resource guard | `file-resource-guard` |
| Files in one Godot project inventory | 50000 resource guard | `project-file-resource-guard` |
| Exported Godot archive | 2 GiB resource guard | `archive-resource-guard` |
| Runtime validation snapshot | 5,000 files / 512 MiB | (surfaced as `runtime: "unavailable"`, §9) |
| Node names | ≤ 64 chars; coordinates ±1,000,000 | — |
| `create_plan` tasks | 1–100 per plan | — |
| Brief `prompt` | 100,000 chars (tool schema); planner imposes no smaller cap and the full prompt is kept in `README-MAKER.md` | — |

Attachment contract: a GLB attachment arrives as an asset with
`targetPath` `models/<name>.glb` (imported and instanced per the
rules below) and attachment text inside the prompt. A
`models/<name>.glb` reference in the prompt with no matching asset or
written file produces a named plan warning instead of being silently
dropped. The delivered archive is a **Godot project ZIP — not an
installable APK or .exe**; per-game APK delivery stays Phase 3 and
must not be labeled installable before a real APK is built, installed
and verified.

Asset formats: PNG / JPEG / WebP / WAV / Ogg / **GLB, glTF, OBJ**
models. GLB/glTF must be self-contained (glTF 2.0, meshes and scenes
declared; external `.bin`/texture references fail the import by name)
and must not use Draco/Meshopt/BasisU compression extensions;
**skins and animations are supported** (Godot imports glTF skeletal
animation natively). OBJ imports as an `ArrayMesh` on a
`MeshInstance3D`; an external `.mtl` library is not bundled, so OBJ
materials may fall back (labeled in the plan warnings). An asset may
declare `sha256` (64 hex) to bind the import to the exact source
bytes; a mismatch fails the import. Duplicate asset `targetPath`
values and `ImportedModel3D` nodes whose `model` matches no imported
asset target or written file are rejected by the planner. A sceneless
Godot 3D brief with model assets instances them in the synthesized
scaffold scene (capped at 64 models, scene ≤ 200 nodes); model assets
on web/2D briefs produce an explicit plan warning instead of being
silently dropped. GLB/glTF imported-model children are not editable
and scripts cannot attach to them; OBJ models are plain
`MeshInstance3D` nodes and accept children/scripts/materials.

**Feature enrichment instead of rejection** (planner + adapter,
2026-12-13): a brief is no longer failed for asking for a feature the
scaffold can grow. Each item below is either implemented or degraded
with a named warning in `plan.warnings`, `job.warnings`, and
`README-MAKER.md` — never silently dropped, never claimed as done:

- **Skeletal animation — implemented.** Prompt-only Godot 3D briefs
  get a procedural rig on hero/bots/minions/jungle
  (`scripts/unit_rig.gd`): real `Skeleton3D` bones
  (hips/spine/head, upper/forearm, upper/lower leg),
  `BoneAttachment3D` body parts, and an `AnimationPlayer` library
  (idle/run/attack/skill/death) driven by velocity, attacks, skills,
  death, and respawn. Structured briefs may author
  `Skeleton3D` (`bones[]`), `BoneAttachment3D` (`boneName`),
  `AnimationPlayer` bone tracks (`tracks[].bone`), and
  `AnimationTree` nodes directly; the rig script is included for
  reuse. Godot 2D and web briefs degrade with a warning.
- **Multiplayer — implemented as ENet client-server** (only when the
  brief explicitly asks for online/LAN/host-join/dedicated server/
  remote human players; an offline MOBA versus bots/AI — including
  words like 5v5, tim, lawan — never enables it and offline bots stay
  the default). `scripts/net_session.gd` provides a dedicated
  headless server mode (`--server`), host/join (H/J keys or
  `--host` / `--join=<ip>`), lobby rooms (create/join/leave, player
  list, ready, start, quick match), and **server-authoritative
  player-hero state**: clients send move/action intents only, the
  server validates cooldown, mana, range, target, action spam and
  move speed (rejections are logged and counted), owns
  position/HP/mana/cooldown/gold/XP/level/K-D/score, and replicates
  20 Hz snapshots; remote avatars interpolate, the local hero is
  predicted and reconciled, and a stable player token restores the
  same state slot on reconnect. **Limits, labeled**: LAN/direct-IP
  only — no NAT traversal, matchmaking service, accounts or
  encryption; local bots/minions/structures run per peer and are not
  replicated. Transport is ENet (UDP) by default, with
  `--transport=websocket` (TCP) for environments where UDP is
  unavailable. Web briefs degrade to single-player with a warning.
- **Reference image — degraded, labeled.** Accepted (brief-level or
  run-level, any present form); generation proceeds from the text
  brief and the warnings/README state the image was not used yet
  (Phase 2). Approval `contentHash` binding is unchanged.
- **Model assets — supported or skipped per asset.** FBX, declared
  non-self-contained GLB/glTF (`selfContained: false`), and declared
  Draco/Meshopt/BasisU compression (`extensions` / `compression` on
  the asset) skip that one asset with a named warning; scene nodes
  instancing a skipped model are dropped with a warning and the rest
  of the brief generates. Undeclared compression/external references
  still fail the import step by name (the planner is pure and cannot
  inspect asset bytes; executing a different plan than the approved
  one would break `contentHash` binding).
- **Engine/subtype aliases**: `godot4`, `godot-4`, `godot_4`,
  `godot2d`, `godot3d`, engine `2d`/`3d`, and `html`/`browser` for
  web resolve normally. A foreign engine (unity/unreal/…) stays
  **400 `UNSUPPORTED`** — that is not a feature that can be enriched.

Still out of scope: 2D skeletal/TileMap authoring, Godot visual
preview (headless frame capture / Three.js stand-in — Phase 2,
OG-5), per-game APK build and delivery (Phase 3, OG-6).

**Prompt-only briefs** (no scenes/entities/files/template — the shape the
OASIS backend sends) are synthesized into a playable Godot 3D gameplay
core by the planner (`shared/maker-scaffold.ts`). The MOBA core is a
full loop: main menu (hero select — 10 heroes, 6 roles — plus 6 battle
spells, 6 emblems, mode and difficulty), loading, match, pause,
settings (volume/joystick sensitivity/quality), save/load of settings
and career progress, result screen and play-again. Combat: basic
attack, three skills (Q/E/R ultimate) with mana and cooldowns, battle
spell, physical/magic/true damage with armor and magic resist, crit,
lifesteal/spell vamp, stun/root/slow, shields/heals, level-scaled
respawn, K/D/A, gold/XP, levels 1–15, a 24-item shop (6 slots,
sell-back) and emblem passives that change real stats. World:
three lanes with river and brush, turrets (homing projectiles,
ramping hero damage), per-lane inhibitors gating the base and
spawning super minions while down, minion waves on all three lanes
(melee/caster/siege), jungle camps (red/blue buff, gold, wolves) with
leash and respawn, and a 5v5 roster (player plus four ally bots
against five enemy bots; top/mid/bottom/support/roam) that farm
lanes, use skills, push behind waves, retreat/heal and path with
`NavigationAgent3D` (steering fallback). Presentation: touch joystick
plus attack/skill/ultimate/spell/shop buttons with hold-to-aim rings,
camera follow/pan/minimap-tap, live minimap, HUD
(HP/mana/cooldowns/gold/score/timer/kill feed/respawn countdown),
health bars, damage numbers, skill/hit VFX, procedural SFX and
looping music, and the procedural skeletal rig on hero/bots/minions.
Structures, inhibitors, extra jungle camps, brush and the nav region
are built at runtime so the authored scene stays inside the 200-node
builder cap; runtime node count is therefore higher than the authored
count and is measured in the v13 probe evidence. The arena is
120×120 world units (a 240 m brief is not matched 1:1 — labeled
limitation). Briefs naming a genre instead get that genre's own
playable core (`shared/maker-genres.ts`, detected from Indonesian or
English prompt/title/tasks or the declared `genre` field; only an
explicit MOBA/5v5 brief keeps the MOBA scaffold, so incidental words
like turret/hero never swallow a genre brief): **platformer**
(side-view gravity/double jump, coins, stompable patrol enemies, goal
flag), **shooter** (TPS arena, aim-assist fire, magazine/reload, armed
enemies that shoot back), **racing** (checkpoint circuit, 3 laps,
rival AI, race position), **RPG** (NPC quest giver, dialog, slime
hunt, XP/levels, gold, potions), **puzzle** (grid crate pushing onto
target pads, move counter, reset), **survival** (3 zombie waves
against player and base core, supply drops), **tower defense** (build
pads, turret cost/upgrade, gold economy, pathing waves, base lives),
**runner** (three lanes, jump/slide/dodge obstacles, coins, distance),
**fighting** (1v1 light/heavy attacks, block, AI opponent, best-of-3
rounds), **sports** (soccer dribbling/kicking, goalkeeper AI,
first to 3 goals) and **horror** (dark forest, flashlight with
battery, 5 cursed pages, a stalker that freezes in the beam, sanity,
exit gate), **roguelike** (seeded dungeon floors, stairs locked
until cleared, melee, gold/potion drops, XP levels, brute finale,
permadeath) and **rhythm** (four direction lanes, 32-note chart,
Perfect/Good judgement, combo, Fever double score, synthesized
tones) and **battle royale** (11 bots that fight each other,
shrinking zone phases, loot and weapon tiers, placement) and **match-3** (7x7 board,
select-and-swap, cascades, hint, move limit) and **stealth**
(patrolling guards, vision cones, alert meter, sneak, pebble
lure, intel theft) and **strategy** (lane RTS: gold income,
soldiers/archers, enemy commander waves, base destruction) and **sandbox/crafting** (harvest wood/stone,
axe/campfire/shelter crafting chain, hunger, wolves) and
**visual novel** (branching dialog, affection/courage choices,
three endings) and **tycoon/idle** (tap income, six stalls,
passive income, upgrades, earnings goal) and **soulslike**
(stamina, dodge i-frames, estus, two-phase boss, souls retrieval) and **metroidvania**
(double-jump ability gating, key, locked door, exploration) and **card/memory** (4x4 pairs,
peek, move limit) and **basketball** (shooting meter, defender,
2/3-point range) and **sudoku** (generated 6x6, checks, hints).
Every genre core carries menu, HUD, Android touch
controls plus keyboard, pause, result screen and career save, with a
real win/lose or score condition. Genres without their own core
(MMORPG, dating, minesweeper/tetris,
non-basketball sports, or any unrecognized declared genre) **degrade
honestly**: the nearest playable core is generated and plan warnings
plus `README-MAKER.md` name the requested genre and state the result
is not that genre — never an error, never a generic scaffold claimed
as the requested genre. Genre cores are 3D (side-view where the genre
reads that way); a 2D brief naming a genre gets the 3D genre core with
the dimension change labeled in warnings/README. On web briefs an
unrecognized `genre` maps to the nearest web genre (rpg→story,
survival/horror→horror, puzzle/tower-defense/runner/fighting/sports→casual)
and unrecognized `style`/`setting` values are omitted, each with a
labeled warning instead of `INVALID_ARGUMENT`. Non-combat 3D briefs
instead get an explorer core
(menu/pause/settings/save, timer, orbs, beacon, win/lose result), and
the 2D scaffold is a playable core of its own (menu/pause/settings/
save, lives, timer, touch controls, coins, enemies, goal flag,
win/lose result). Preview tasks are mapped to these systems by
keyword (English/Indonesian): the plan `warnings` name each mapped
task with its system, and any task matching no implemented system is
reported as not executed and listed under "Preview tasks not
implemented yet" in the generated `README-MAKER.md` — the planner
never claims it executed a task it only listed. This is a playable
core with primitive visuals and simple balance/AI, not a finished
commercial game.

Addon, physics, navigation, and preview notes (2026-12-15): explicit
`terrain: 'terrain3d'`, `voxel: 'voxel-tools'`, or `vfx: 'effekseer'`
bundles the vendored official Android ARM64 libraries (pinned SHA-256
+ upstream LICENSE, `shared/maker-addon-bundle.ts`) into the game;
auto/keyword requests keep the labeled procedural/GPU-particle
fallbacks. `scripts/addon_world.gd` configures Terrain3D
(`data_directory=res://terrain_data`, `Terrain3DMaterial`
`max_regions=128` + auto shader, `Terrain3DAssets`, seeded runtime
heightmap via `data.import_images`) and VoxelTerrain
(`VoxelGeneratorNoise2D` TYPE channel, `VoxelMesherBlocky` +
`VoxelBlockyLibrary` empty/cube, `VoxelViewer` view_distance 64) via
guarded ClassDB calls, one addon per backdrop node, with labeled
node-only/fallback `last_mode` when the extension cannot load;
on-device loading is unverified. The Android preset (both
`prepare_android_export` and `scripts/prepare-game-export-preset.mjs`
in the APK workflow) enables `variant/extensions_support`, the Gradle
build, and an `include_filter` covering `*.so,*.gdextension` plus
addon `LICENSE*`/`COPYING*` notices exactly when a `.gdextension`
descriptor is present, preserving other presets, custom
`include_filter` patterns, and any user-set internet/custom
permissions; both preset paths also set
`permissions/internet=true` exactly when the game's own scripts or
scenes use a network peer (ENet/WebSocket/HTTP, including an authored
`HTTPRequest` node — Android otherwise blocks every
socket, so a multiplayer APK could never reach its server), and
`prepare_android_export` reports it as `readiness.internetPermission`.
The workflow installs the Android build template for Gradle presets and
fails (`scripts/check-apk-addon-libs.mjs`) if a debug-matching addon
library (`android.debug.arm64` / `android.arm64`, the ones Godot
exports into a debug APK) is missing from `lib/arm64-v8a/` in the APK;
the release library is correctly absent from a debug build. Structured brief
`physics` (`'jolt'` default | `'godot'` | `'off'`/`'mati'`) and
`navigation` (`'navmesh'` default | `'off'`/`'mati'`) are honored:
physics is written to `project.godot` at create time (`off` = Godot
Physics + `3d/default_gravity=0.0`, labeled, since Godot has no global
physics-off switch), and navigation off removes the Recast bake call
and `NavigationAgent3D` creation from the scaffold (bots steer
directly) and drops authored navigation nodes with a warning. Preview
materialization mirrors generate (write_files, `vendor:` addon
imports, `apply_template` fallbacks, build_scene); anything that
cannot be materialized makes the render status `failed` or
`rendered-partial`/`rendered-headless-partial` with the failures
named, never a plain `rendered`. Genre chip data
(`makerGenreChipData()`, preview `content.genre.core`/`statusLabel`)
labels non-core genres as degraded to the nearest core, and web genre
templates are labeled template scaffolds, not Maker cores.

What the builders **do** author (so OASIS need not reject these):
AnimationPlayer / AnimationTree (including bone tracks), Skeleton3D /
BoneAttachment3D, MultiplayerSpawner / MultiplayerSynchronizer,
NavigationRegion3D / NavigationAgent3D,
3D audio, shaders, channel-mapped PBR, UI/HUD controls, save/load,
combat, inventory, quest, NPC AI, terrain, world streaming, LOD —
via the 36 templates in `godot-templates/` and the `apply_template`
tool (§4 step 7). Terrain generation produces no collision; the
navigator follows paths on the horizontal plane only.

## 9. Runtime validation behavior (OG-8)

`motion_godot_validate_project` with `runtime: true` runs three steps
in a temporary copy of the project: `--version`, `--headless --import`,
`--headless --quit-after <iterations>` (default 5, range 1–600).
Static checks run first; nonzero exits, timeouts, and Godot/script
errors (even with exit code 0) are failures. Each validation does a
**cold import** (the temp copy has an isolated `HOME`, so `.godot/`
cache is not reused) — import dominates the cost.

Measured 2026-12-11 on this VM (Godot 4.7.2 headless, small sample
project: 9 nodes, 5 files, 6,407 bytes; n=3 per mode; VM under load
from parallel Batch 11 work):

| Mode | Median | Range | Peak memory |
|---|---|---|---|
| Static only (`runtime: false`) | **13 ms** | 10–17 ms | Node below 100 ms sampler resolution |
| Runtime (`runtime: true`) | **16.1 s** | 11.3–17.6 s | Godot ~703 MiB, Node 73–114 MiB |

Breakdown of the runtime median: `version` 0.08 s, `import` 15.6 s
(95–97% of the total), `boot` (5 iterations) 0.46 s. Per-stage timeout
in code: 120 s default, 300 s max (`GODOT_RUNTIME_DEFAULT_TIMEOUT_MS`).

Consequences for OASIS:

1. **Runtime validation must stay async** (job + 2 s polling). A 16.1 s
   median is already over half the 30 s WebView bridge budget, and a
   real Maker project (more nodes/assets, cold import, loaded host) can
   exceed 30 s. The full execute chain is far longer. Never call it
   synchronously.
2. **Job timeout ≥ 300 s** for `execute`/`validate` jobs (adapter
   default is 600 s). Do not set a 30/60 s job timeout.
3. **`runtime` in the job result must be read honestly** — it is the
   `validate_project` `runtime.status`:
   - `passed` — import + boot succeeded.
   - `not_requested` — Termux mode: no binary, `runtime: false`
     (static validation only). This is **not** a pass.
   - `unavailable` — no usable Godot binary found
     (`GODOT_BINARY_UNAVAILABLE`), or the project snapshot exceeds
     5,000 files / 512 MiB.
   - `skipped` — static validation failed first; fix the static
     errors, then re-validate.
   - `failed` / `timed_out` — runtime check itself failed / timed out.
4. **Validate only clean project directories.** A directory polluted
   with build output (e.g. `android/` + `builds/`, 1.2 GB) took 6.4 s
   for static validation alone (hashing cost scales with directory
   size, 13 ms → 6.4 s) and can never pass runtime validation
   (snapshot 1,124.5 MiB > 512 MiB cap). Maker projects created by
   `create_project` are clean; never point validation at a build-output
   directory.
5. **No Termux measurement exists.** Static validation on the HP was
   not measured directly (no execution path from this VM to the phone);
   the 13 ms VM figure is the nearest proxy, not a phone prediction.
   Re-measure on the HP before setting any Termux timeout/expectation.
   Runtime validation on the HP is impossible today (no native Godot
   binary in Termux, §11.4) — that is why Termux mode is
   `runtime: false`.

Runtime validation does **not** prove gameplay quality, visual output,
Android export, or on-device GDExtension loading.

## 10. Deployment — what is actually available

Contract §2 names Remote Linux Host as the main mode for runtime
validation. The honest state on 2026-12-11 (Check 3):

| Mode | Available? | What runs today |
|---|---|---|
| Termux HP, local `127.0.0.1:4173` | **Yes (server) / No (Godot binary)** | Plan → Execute → static validate (`runtime: false`) → export ZIP. Runtime validation is skipped and recorded as `not_requested`. This is the only mode that works end-to-end today with no unmet prerequisite. |
| This VM (Godot 4.7.2) as remote host | **Binary: yes. Reachable from the HP: NOT PROVEN** | Full runtime validation **only if** an access path from the HP exists. Today there is none: Tailscale `Not connected`, no listening ports, no public URL/HTTPS, private CGNAT address only. Do not promise this mode until a path is set up and tested from the HP. |
| Hugging Face Docker Space | **Not available** | No Space name, URL, or Dockerfile has been provided. Nothing to call. |
| GitHub Actions (`.so` / APK build) | **Yes, proven once (Batch 10, OG-P2-002)** | ARM64 `.so` + debug APK build — but it is a build path, not a runtime-validation path, and the workflow can only be dispatched from the default branch and has a known godot-cpp clone bug. Phase 3, not Phase 1. |

To make the remote mode real, one of: (a) Tailscale login on the VM +
HP joined to the same tailnet, then a `curl` test from the HP; (b) a
public HTTPS URL for the VM (reverse proxy / tunnel) + Bearer
`om_mcp_` + TLS certificate; or (c) port forwarding reachable from the
HP. Then: run the OpenGame server on the VM (port 4173, bind + auth per
§1), set `OPENGAME_BASE_URL` in OASIS `config/vm.env`, and test
end-to-end from the HP. Tailscale login needs a user action and was not
done in this batch. **Until one of these is proven from the HP, Phase 1
runs in local Termux mode with `runtime: false`.**

Security: never expose port 4173 without auth/TLS. Keep
`MOTION_BIND_HOST=127.0.0.1` on the phone; never set `0.0.0.0`.

## 11. Reconciliation notes — where this contract differs from the earlier documents

### 11.1 Prefix mismatch (contract correction needed — §1.2)

Contract §5.2 writes `POST /api/phase1/call` and
`GET /api/godot-archives/:archiveId/file`. The server requires the
`/motion-api/` prefix (`server.ts:560, 584, 1347, 1255`); a bare `/api/`
call returns 503 from the Studio fallback proxy. **Action for Gemini:**
call the `/motion-api/…` paths, or correct contract §5.2. Recorded in
the audit reconciliation (§11) and in the integration evidence (§5);
not changed unilaterally.

### 11.2 Two different tokens (§1.3)

Contract §2/§5.2 requires remote Bearer `om_mcp_<token>`
(`OPENGAME_MCP_TOKEN`). The `phase1/call` + archive routes accept only
the **env var** `OPENGAME_MCP_TOKEN`; the `om_mcp_*` tokens minted via
`POST /motion-api/mcp/tokens` (hashed in `agents/mcp-tokens.json`) are
accepted only by `POST /mcp`. OASIS (GM-5) and the OpenGame operator
must set the **same value** in both places. A future single-token
decision would be a new coordination item, not part of this batch.

### 11.3 Studio HTTP auto-approve stays — Maker must not use it

The `/api/games` REST routes still auto-approve web-game requests that
carry no gate fields, as `approvedBy: 'studio-http-user-action'`
(`game-projects.ts:2046-2076`, `autoWebGate` / `httpWebGate`). That is
Studio behavior, kept deliberately: closing it would break the Studio
flow and its tests. **The Maker adapter is forbidden from using
`/api/games` for Maker games** (`gateway/maker-adapter.ts` uses only
`phase1/call`); if it ever did, web execution would happen without
explicit approval. Closing the Studio route is a separate piece of work
requiring a Studio behavior-change decision.

### 11.4 On-device APK status: extension-load proof still open

The debug APK (OG-P2-002, Batch 10) was built, installed, and run
on-device with the Batch 5 scene rendered and no crash — but proof that
the GDExtension `.so` actually loads, via logcat, is still open (the
user deferred it on 2026-12-10; do not re-request it unprompted).
Per-game APK delivery remains Phase 3 (OG-6); Phase 1 delivers the
Godot project ZIP only.

### 11.5 What changed since the first audit

The first audit (`docs/OPENGAME_OASIS_COMPATIBILITY.md`, HEAD `04ef613`)
found: no archive download route, no Maker adapter, no brief→scene
planner, no template tool, no Bearer auth on `phase1/call`, and no
timing data. All of those are now implemented on the OpenGame side —
see §12. The audit's other findings stand: no Godot visual preview
(OG-5, Phase 2), no per-game APK pipeline (OG-6, Phase 3), and the
`callBackendJson` callback-arity bug is Gemini-confirmed at 100% and
fixed on the OASIS side (GM-1). The audit's §5.1 second-order mismatch
is therefore closed from the OASIS side; the 30 s timeout mismatch (§5.1
of the audit) is closed by the async job design on both sides.

## 12. Implementation map (OpenGame side, Batch 11)

| Work | Commit | Files | Tests / evidence |
|---|---|---|---|
| Check 1 — Maker Bearer auth on `phase1/call` | `9de59fa` (+ `9f8a08b` typecheck fix) | `shared/maker-auth.ts` (new), `server.ts` | `tests/maker-auth.test.ts` — 6/6 pass; fails on pre-change code (HTTP tests returned 400, not 401) |
| Check 2 — gate audit (no code change) | `0caea6c` | `tests/maker-execution-gate.test.ts` (new) | 6/6 pass; neighbor suites 192 pass / 0 fail / 7 skip |
| Check 3 — deployment audit (docs only) | — (no commit) | — | VM Godot 4.7.2 smoke: `--headless --import` exit 0, `SMOKE_BOOT_OK` |
| OG-3 — brief→scene planner + limit pre-check | `3d58f5e` | `shared/maker-planner.ts` (new) | `tests/maker-planner.test.ts` |
| OG-1 — archive download route | `0a6e9ef` | `gateway/godot-archive-http.ts` (new), `server.ts:1255` | Integration evidence §1 step 8 |
| OG-4 — template tool | `cb8cbd2` | `shared/godot-tools.ts` (`openmotion_godot_apply_template`), `shared/godot-templates.ts` | 36 templates in `godot-templates/` |
| OG-2 — Maker adapter | `7186060` | `gateway/maker-adapter.ts` (new), `shared/maker-tools.ts` | `tests/maker-adapter.test.ts`; integration evidence (full flow 8.1 s) |
| OG-8 — validation measurements | — (docs only) | — | Static median 13 ms; runtime median 16.1 s, Godot ~703 MiB (§9) |
| OG-7 — docs reconciliation | this change | `docs/OPENGAME_MAKER_API.md` (new), `docs/OPENGAME_OASIS_COMPATIBILITY.md` (§10), `docs/godot-adapter-mvp.md` (milestones) | `npm run check`; link/path verification (§13) |

Tool inventory note: the phase-one MCP profile now has 54 registered
domain names (4 capability/asset meta-tools, 18 video/workspace names,
4 Design Studio HTML tools, 13 Game Studio tools, 1 execution-plan
tool, 12 Godot tools, 2 Maker adapter tools) — see `AGENTS.md` and
`shared/mcp-profiles.json`.

## 13. Verification of this document

- Every file path cited above was checked to exist in the repo at HEAD
  `8be8a394e` (plus the 2026-12-15 fixes): `server.ts`,
  `gateway/maker-adapter.ts`, `gateway/godot-archive-http.ts`,
  `gateway/game-execution.ts`, `shared/maker-auth.ts`,
  `shared/maker-planner.ts`, `shared/maker-tools.ts`,
  `shared/mcp-profiles.json`, `shared/godot-tools.ts`,
  `shared/godot-templates.ts`, `shared/game-execution.ts`,
  `game-projects.ts`, `godot-projects.ts`, `godot-templates/` (36 files),
  `tests/maker-auth.test.ts`, `tests/maker-execution-gate.test.ts`,
  `tests/maker-planner.test.ts`, `tests/maker-adapter.test.ts`,
  `docs/OPENGAME_OASIS_COMPATIBILITY.md`, `docs/godot-adapter-mvp.md`.
- Line numbers cited (`server.ts:560, 584, 1255, 1347`,
  `game-projects.ts:2046-2076`) were re-read from the current source on
  2026-12-15.
- End-to-end proof: full Maker flow (plan → preview → approval →
  execute → runtime validate → ZIP download + SHA-256 match) passed
  twice in a row on 2026-12-11, 8.1 s for the small Godot 2D project,
  with 3 negative variants (no approval → 409 `GATE_REQUIRED`;
  `referenceImage` → 400 `UNSUPPORTED` at the time, superseded by the
  labeled degradation above; 245 nodes → 400
  `LIMIT_EXCEEDED`) and a web smoke test — see the goal workspace
  evidence files listed in §11 header. No bugs were found; no product
  code was changed for the evidence run.

## 14. External agent tool registry (honest status)

`shared/external-agent-tools.ts` registers every user-requested
external surface with an explicit status. `integrated` runs in OpenGame
code in this repo; `integrated-optional` runs in OpenGame only when the
host configures the external install/worker (labeled
unavailable/not-configured otherwise); `host-only` execution stays in
the OASIS backend/host and is never claimed as an OpenGame capability.

| id | repo | status |
|---|---|---|
| orca | stablyai/orca | host-only (not wired/audited in OpenGame) |
| rust-blender-mcp | melihbozkurt10/rust-blender-mcp | host-only (not bundled/executed by OpenGame) |
| forma | directed-games/forma-directed | integrated-optional (preview calls configured worker; §3.4) |
| sculta | wrong-nebula/sculta | integrated-optional (real WASM geometry when configured; GPL-3.0, not bundled; §3.4) |
| skills | — (none identified) | integrated (in-repo skills/openmotion-game; no external repo invented) |
| magnitude | magnitudedev/magnitude | host-only (registry + provider config helper only in OpenGame; backend/host executes, not wired to a live provider here) |
| opencli | jackwener/OpenCLI | host-only |
| openui | thesysdev/openui | integrated (in-repo subset validator gates preview cards; full renderer host-side) |
| chrome-devtools-mcp | ChromeDevTools/chrome-devtools-mcp | host-only |
| ruflo | ruvnet/ruflo | host-only (registry metadata only in OpenGame; no Ruflo command is executed here) |
| anti-slop | miqdadbadjuber/anti-slop | reference-only (design guidance) |
