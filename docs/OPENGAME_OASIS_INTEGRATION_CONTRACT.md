# OpenGame ↔ OASIS Maker Integration Contract (Batch 11, Phase 1)

> **Status:** Phase 1 implemented and integration-tested on the OpenGame
> side; OASIS side (GM-1..GM-5) pending. **Date:** 2026-12-11.
> **Ownership:** Gemini owns the OASIS Android app and the OASIS Termux
> backend. Muse owns this OpenGame repository. Neither side changes the
> other's architecture unilaterally; mismatches are documented here and
> coordinated before the contract changes.
>
> **Relationship to the other documents** (read in this order):
> 1. This document — the two-sided integration map: who calls what, in
>    which order, and what each side must still do.
> 2. [`OPENGAME_MAKER_API.md`](OPENGAME_MAKER_API.md) — the wire-format
>    contract for every OpenGame call (schemas, examples, error table,
>    limits, measurements). It is the single source for wire details;
>    this document references it instead of copying it.
> 3. [`OPENGAME_OASIS_COMPATIBILITY.md`](OPENGAME_OASIS_COMPATIBILITY.md)
>    — the pre-implementation audit (historical, HEAD `04ef613`) plus
>    the §10 reconciliation against Gemini's decisions. Do not quote
>    its §1–§9 as current state.
> 4. Gemini's decisions document
>    (`Oasis_Maker_Integration_Decisions_0_xltk.md`, 2026-12-11) — the
>    agreed architecture. Where the real OpenGame server differs from
>    it, §2 below and MAKER_API §11 say so explicitly.

## 1. Architecture in one paragraph

OASIS-orchestrated async job bridge. The OASIS backend
(`127.0.0.1:8765`, Gemini-owned) owns the LLM planner, the durable
job queue (`data/maker/jobs.json`, one heavy job at a time), the
preview/approval UX, and artifact delivery to Android. OpenGame
(port `4173`, configurable via `OPENGAME_BASE_URL`) owns plan/task
creation under its execution gate, project generation (Godot 2D/3D,
Web/Three.js), runtime validation, and ZIP archive production with
SHA-256. Phase 1 flow: **Prompt → Plan → Preview (summary) →
Explicit Approval → Execute → Runtime Validate → Deliver Godot ZIP**.
Phase 2 (reference image + visual preview) and Phase 3 (per-game APK)
are not started and must not be assumed by either side.

## 2. Two mandatory adjustments to the decisions document

These are corrections against the real server, verified in code. The
OASIS caller must implement both; OpenGame will not change to match
the earlier draft.

### 2.1 Every OpenGame path carries the `/motion-api/` prefix

1. **Actual implementation:** the server routes Maker calls only
   under `/motion-api/` — `POST {OPENGAME_BASE_URL}/motion-api/phase1/call`
   and `GET {OPENGAME_BASE_URL}/motion-api/godot-archives/:archiveId/file`.
   A bare `/api/phase1/call` falls through to the Studio proxy and
   returns 503. (MAKER_API §1.2, §11.1.)
2. **Requested contract:** the decisions document §5.2 writes
   `POST /api/phase1/call` without the prefix.
3. **Impact:** an OASIS adapter built to the draft path gets 503 on
   every call; nothing else fails, which makes it easy to misdiagnose
   as a server outage.
4. **Recommended solution:** OASIS builds all OpenGame URLs with the
   `/motion-api/` prefix. No OpenGame change.

### 2.2 Two different tokens must hold the same value

1. **Actual implementation:** remote Maker calls authenticate with
   `Authorization: Bearer <value of env OPENGAME_MCP_TOKEN>` on the
   OpenGame host. Separately, the `/mcp` endpoint verifies a stored
   SHA-256 hash of an `om_mcp_…` token. They are two credentials in
   two stores. Loopback calls need no token. (MAKER_API §1.3, §11.2.)
2. **Requested contract:** the decisions document speaks of one
   Bearer `om_mcp_` token for remote access.
3. **Impact:** configuring only one side yields 401s on the other
   surface; the failure looks like a wrong token rather than a
   missing second store.
4. **Recommended solution:** set `OPENGAME_MCP_TOKEN` to the same
   value in the OASIS backend config and the OpenGame host env, and
   register that same value as the `/mcp` token if `/mcp` is used.
   Remote mode additionally requires HTTPS (or a private tunnel),
   `MOTION_ALLOWED_HOSTS`, and a matching `Origin`
   (`MOTION_PUBLIC_ORIGIN`) — Bearer alone is not sufficient
   (MAKER_API §1.3, §10).

## 3. Topology and runtime modes — what is actually available

| Mode | Runtime validation | Status |
|---|---|---|
| Termux local (OpenGame on the phone) | `runtime:false`, static validation only, recorded as `not_requested` — never reported as passed | **The realistic Phase 1 mode today.** Termux has no native Godot binary. |
| Remote Linux host | `runtime:true` with a real Godot 4.7.2 binary (`OPENGAME_GODOT_BIN` must be set explicitly; a `godot` on PATH alone does not enable it) | Implemented and measured on the dev VM (median 16.1 s, cold import 15.6 s, ~703 MiB RSS; MAKER_API §9). Reachability from the phone is **not proven** — no tunnel/public URL exists yet. Do not promise this mode to users until it is demonstrated end-to-end from the device. |
| Hugging Face Docker | — | Not available: no Space/Dockerfile has been provided. |

Static validation (`runtime:false`) median is 13 ms; runtime
validation takes seconds to minutes. Both are async from OASIS's
point of view: start the run, poll every 2 s, job timeout ≥ 300 s
recommended (MAKER_API §3, §9).

## 4. End-to-end flow: OASIS endpoint ↔ OpenGame call

Wire formats for every OpenGame call are in MAKER_API; this table is
the sequencing contract.

| Step | OASIS side (Gemini) | OpenGame call | Rules |
|---|---|---|---|
| 1. Plan | `POST /plan` — LLM planner produces the brief/plan; persist the job in `data/maker/jobs.json` | none yet, or `create_plan` + `get_plan` to validate before preview (MAKER_API §4–§5) | The plan and tasks must exist and validate **before** the user sees the preview. Nothing is approved at this step. |
| 2. Preview | Summary screen from the plan | `get_plan` (read-only) if Pattern B | Preview shows what will actually execute. No project files are written before approval. |
| 3. Approval | `POST /plan/approve` after the user's explicit tap | none | `approve_task` may only run after this tap. `approvedBy: "oasis-user"` is an attestation by the OASIS backend, not a credential — trust comes from transport auth plus OASIS discipline. **Never** use the Studio `/api/games` auto-approve path for Maker (MAKER_API §11.3). |
| 4. Execute | `POST /run` → `202`, job queued | `motion_maker_run` (Pattern A recommended, MAKER_API §5) with the approval attestation | One heavy run at a time on the OpenGame side; further runs queue. Do not blindly retry `motion_maker_run` on network error — a retry starts a second run (no idempotency key, no cancel in Phase 1). Check the job first. |
| 5. Poll | `GET /jobs/:jobId` every 2 s; progress bar from `progress`/`step`/`message` | `motion_maker_job_status` | Progress is step-based and monotonic 0–100, not a time estimate; the runtime-validation step is the long one. Terminal states: `succeeded` / `failed` only — there is no `cancelled` in Phase 1. |
| 6. Deliver | `GET /artifacts/:id/file` → Android download bridge (`ACTION_CREATE_DOCUMENT`, 120 s timeout) | `GET /motion-api/godot-archives/:archiveId/file` | Verify SHA-256 three ways before telling the user the download is good: job result `sha256` == `X-Archive-Sha256` header == hash of the saved file (MAKER_API §2). A mismatch is a failed delivery, not a success with a warning. |

### Job-state ownership (read carefully)

OpenGame job state is **in memory only**. If the OpenGame server
restarts, `motion_maker_job_status` returns `404 NOT_FOUND` for runs
that were queued, running, or finished. Therefore:

- The OASIS job record (`data/maker/jobs.json`) is the durable source
  of truth for the user-visible job. OpenGame status is a live view,
  not the record.
- A 404 after a restart does **not** prove the run failed; it proves
  OpenGame lost the record. OASIS should surface "status unknown —
  check the project/archive" rather than fabricating success or
  failure, and must not auto-retry the run (the project may already
  exist).
- Persisting OpenGame-side job state is a known Phase 1 limitation
  (§7), not a hidden behavior.

### Timeout semantics

`timeoutMs` (30 s–1.8 M ms, default 600 s) is checked between
execution steps, not as a hard interrupt of a step already running;
a single runtime-validation step can legitimately run ~250 s. Set
the OASIS-side job timeout ≥ 300 s and treat OpenGame `TIMEOUT` as
"deadline exceeded between steps", then read the job's final state
before deciding anything.

## 5. Approval and gate invariants (both sides)

- Explicit user approval is required before any project mutation.
  There is no auto-approval anywhere on the Maker path; six
  regression tests guard this seam.
- Approval binds to project, engine, plan revision, task IDs, and —
  since the content-binding patch — the execution content hash
  (`contentHash`, MAKER_API §5 "Content binding"). The planner stamps
  the hash into `create_plan`/`approve_task`; the gate stores it on
  the plan and each approval; the adapter recomputes it from the plan
  about to execute and rejects mismatches with
  `409 APPROVAL_BINDING_MISMATCH` before mutating. OpenGame also
  re-verifies approval (`get_plan`) immediately before mutating;
  missing approval fails with `409 GATE_REQUIRED` and writes nothing.
- Preview-to-execute binding in Pattern A additionally needs OASIS to
  send `approval.contentHash` (hash of the brief exactly as
  previewed). Without it, the adapter can only guarantee the executed
  content matches the brief it received, not the preview the user
  saw; the OASIS backend must still not modify the brief between
  preview and execute.
- Error model is shared: `GATE_REQUIRED`/`PLAN_REVISION_CONFLICT`/
  `APPROVAL_BINDING_MISMATCH`/`REQUEST_ID_CONFLICT` (409),
  `VALIDATION_FAILED` (422), `LIMIT_EXCEEDED` (400, named limit),
  `UNSUPPORTED` (400), `TIMEOUT` (504), `NOT_FOUND` (404). Full table
  and gate-code mapping: MAKER_API §7. Raw `phase1/call` errors
  outside the Maker tools may carry internal codes; the Maker
  adapter maps its own surface to the shared model.

## 6. Limits and unsupported input (Phase 1)

Pre-checked before files are written (MAKER_API §8): ≤ 200 scene
nodes, ≤ 8 MiB per brief-declared asset, ≤ 500 files, ≤ 256 MiB
archive. Rejected as `UNSUPPORTED`: reference image (Phase 2),
skeletal animation, OBJ/FBX, non-self-contained GLB, Godot
multiplayer. Note the 8 MiB figure is the Maker brief pre-check;
other OpenGame import paths accept larger assets — do not reuse the
Maker limit as a global OpenGame limit.

## 7. Known limitations and open mismatches

Honest list; none of these are silently "handled":

1. **OpenGame job state is in-memory** (see §4). Restart → 404.
   Durable state is OASIS's job. Fix candidate: persist run records
   OpenGame-side; not scheduled in Phase 1.
2. **Approval content binding is opt-in on the attestation** (see
   §5). Execution-content binding is implemented OpenGame-side;
   Pattern A preview binding closes only when OASIS sends
   `approval.contentHash`. Plans/approvals recorded without a hash
   still verify on task identity alone (compatibility).
3. **No cancel** for `motion_maker_run`. Idempotency key is
   implemented: send a stable `idempotencyKey` per OASIS job and
   retries return the original run (same content) or
   `REQUEST_ID_CONFLICT` (different content). Without a key, retry =
   new run.
4. **Timeout is between-steps**, not a hard interrupt (see §4).
5. **Remote mode unproven from the phone** (see §3). Bearer auth is
   implemented and tested; reachability is not.
6. **On-device GDExtension load proof still open**: the debug APK
   with the ARM64 `.so` is built, verified locally, and runs on the
   device (screenshot evidence), but logcat proof that the extension
   actually loads was deferred by the user. Phase 3 APK delivery
   must not claim more than this.
7. **Web engine runs** succeed with project creation only — no
   archive/SHA-256 delivery in Phase 1 (`archiveId`/`sha256` empty).
   OASIS UI must not offer a ZIP download for web runs.
8. **Full-suite flake OG-P2-010**: the browser playtest test has
   timed out under load in three full-suite runs (passes isolated
   every time). Run #9 is 1,920 tests — 1,899 pass / 0 fail /
   21 skip **counting the group-01 re-run**; the main pass had that
   one failure. It does not affect the Maker path, but "0 fail"
   must always carry this note.

If Gemini sends a new contract that disagrees with the implemented
behavior above, the disagreement gets a four-part entry here
(actual implementation / requested contract / impact / recommended
solution) and OpenGame does not change to match an unproven
assumption.

## 8. Checklist for Gemini (GM-1..GM-5) with testable done-criteria

1. **GM-1** Fix the callback-arity bug in `runBackendApi`
   (`MainActivity.java`) and `callBackendJson` (`app.js`).
   Done when: a Maker backend call from the app returns its real
   response body (not undefined/empty) in an on-device log.
2. **GM-2** Async Job Manager: durable `data/maker/jobs.json`, one
   heavy job at a time, LLM Planner `POST /plan`, `approve`,
   `run` (202), `jobs/:jobId`, `artifacts` endpoints.
   Done when: killing and restarting the backend mid-job preserves
   the job record and its last known state.
3. **GM-3** 2 s polling in the UI + binary download bridge
   `downloadMakerArtifact` (`ACTION_CREATE_DOCUMENT`, 120 s
   timeout). Done when: a delivered ZIP saved via the bridge hashes
   to the job's `sha256` on-device.
4. **GM-4** `openMakerPage` UI: engine + dimension selection,
   Preview Summary and Explicit Approval screens, polling progress,
   Download Godot ZIP button. Done when: no path from prompt to
   execute skips the approval tap, and failed jobs show as failed.
5. **GM-5** Configure `OPENGAME_BASE_URL` and `OPENGAME_MCP_TOKEN`
   in the OASIS backend (`config/vm.env`), with the `/motion-api/`
   prefix and the same-token-value rule from §2.
   Done when: the full flow — prompt → plan → preview → approval →
   execute → validate (`runtime:false` locally) → ZIP download with
   matching SHA-256 — is demonstrated from the phone, with
   log/screenshot evidence returned for joint verification.

## 9. References

- Wire contract: [`OPENGAME_MAKER_API.md`](OPENGAME_MAKER_API.md)
  (auth §1.3, archive §2, tools §3, sequence §4, patterns §5,
  errors §7, limits §8, runtime §9, deployment §10,
  reconciliation §11, implementation map §12).
- Audit history: [`OPENGAME_OASIS_COMPATIBILITY.md`](OPENGAME_OASIS_COMPATIBILITY.md) §10.
- Godot capability status: [`godot-adapter-mvp.md`](godot-adapter-mvp.md).
- Gemini decisions: `Oasis_Maker_Integration_Decisions_0_xltk.md`
  (2026-12-11, held by the user; not in this repo).

## 10. Reconciliation against contract v1.2 and OASIS v50/v28 (2026-12-11)

The user supplied Gemini's contract v1.2 plus the OASIS v50 (app) /
v28 (backend) patches. The OpenGame side verified every claim
against the implemented server and the shipped `opengame.js`. Route,
prefix, archive path, and Bearer auth are correct. **The argument
schemas in v1.2 and in `opengame.js` do not match the server, so
the Phase 1 flow as shipped fails at `create_plan` and would fail
again at every following step.** All fixes below are on the OASIS
side plus this contract; no OpenGame route/schema change is needed
or recommended. Transport validation is strict
(`additionalProperties: false`): unknown fields are rejected, not
ignored.

### 10.1 `create_plan` / `approve_task` schemas

1. **Actual:** `create_plan` requires `{action, engine, tasks,
   requestId}` (`projectId` required for Godot, pattern
   `^[a-z][a-z0-9_-]{0,39}$`; `title` optional); task items are
   `{id, title, dependsOn?}` only — no `kind`, no `status`.
   `approve_task` requires `{action, planId, taskId, planRevision,
   projectId, engine, requestId}` plus `approvedBy: "oasis-user"`;
   there is no `note` field (approver notes belong in
   `approval.approverNote` on `motion_maker_run`). Approval is
   bound to project, plan revision, engine, and task; a wrong
   revision fails `PLAN_REVISION_CONFLICT`.
2. **Requested (v1.2 + code):** `create_plan {engine, projectId,
   tasks:[{id,title,kind}]}` without `requestId`;
   `approve_task {planId, taskId, approvedBy, note}`.
3. **Impact:** rejected by transport validation (`kind`/`note`
   unknown); plan registration never succeeds, so the fail-closed
   preview never appears. Security posture is correct; integration
   is dead.
4. **Recommended:** OASIS sends the full schemas above, keeps
   `kind` as a local preview label only, and uses a stable
   `requestId` per plan/task attempt (idempotent receipts).

### 10.2 `motion_maker_run` / `motion_maker_job_status` shapes

1. **Actual:** run accepts only `{brief XOR plan, openGamePlanId?,
   approval?, runtime?, timeoutMs?}`; without `openGamePlanId`,
   `approval:{approved:true, approvedBy:"oasis-user"}` is required
   or the call fails `409 GATE_REQUIRED` before writing anything.
   Response: `{success:true, runId, job:{id, status, progress,
   step, message, result, error, …}}`. Job status takes `{runId}`;
   statuses are only `queued|running|succeeded|failed`.
2. **Requested:** v1.2 claims flat `{projectId, planId, requestId,
   engine, subtype, prompt, summary, runtime}` and `{jobId}`
   polling; `opengame.js` sends flat fields plus `tasks`, reads
   `jobId`/`status` at the top level, and polls `{jobId}`.
3. **Impact:** the run call is rejected `INVALID_ARGUMENT`; even if
   fixed alone, OASIS would throw `INVALID_OPENGAME_RESPONSE`
   while the OpenGame job runs unmonitored (orphan), and polling
   would end in a false `TIMEOUT`. Retry then duplicates execution.
4. **Recommended (Pattern A):** OASIS previews its local LLM plan,
   and after the explicit tap sends `motion_maker_run
   {brief:{id, projectId, engine, subtype, prompt, summary,
   referenceImage:null, scenes/files/assets when present},
   approval:{approved:true, approvedBy:"oasis-user",
   approverNote}, runtime, timeoutMs}`; the adapter creates the
   plan, records per-task approval, verifies, and executes. Read
   `runId` + `job.*`, poll `{runId}` every 2 s. Honest consequence:
   what executes is OpenGame's planning of the brief, not the OASIS
   task list verbatim — the OASIS summary is the preview surface.
   Note the brief is also where assets/scenes/files must be
   structured; task `kind` labels alone execute nothing (see 10.4).

### 10.3 Health probe

1. **Actual:** there is no `GET /health` (404 JSON). Health is
   `GET /motion-api/health` → 200 `{service, version, ready, mcp,
   …}`. `connected/degraded/offline` semantics are OASIS-side
   interpretation.
2. **Requested:** probe `GET /health`, treating 200–499 except
   401/403 as connected.
3. **Impact:** the 404 counts as "connected" by accident — for any
   HTTP server at that base URL, OpenGame or not; a wrong token
   never shows degraded through this probe.
4. **Recommended:** probe `GET /motion-api/health` and require 200
   plus an OpenGame marker in the body (e.g. `service`/`mcp`
   tools including the Maker tools); 401/403 = degraded, anything
   else offline/degraded honestly.

### 10.4 Task kinds and the 3D toolchain

1. **Actual:** the seven Godot kinds map 1:1 to real tools
   (`motion_godot_create_project`, `import_asset`,
   `apply_template`, `build_scene`/`build_scene_3d`,
   `write_files`, `validate_project`, `export_archive`) and are
   executed from brief contents (`assets[]` with absolute
   `sourcePath` on the OpenGame host + `targetPath`, `templateId`,
   `scenes[]`, `files[]` with `content`). `kind` itself is a
   planner/preview label: OpenGame does not validate or dispatch
   on kinds sent by OASIS, and assets/files lacking path/content
   are skipped with a warning. `web.generate_files` does not
   exist; the web path is `web.create_game` → `motion_game_create`,
   which scaffolds a starter and returns an agent instruction —
   no file generation, validation, or ZIP.
2. **Requested:** eight allowed kinds as execution units,
   including `web.generate_files`; Sculta/Forma/Blender artifacts
   flowing into the Godot project.
3. **Impact:** an approved plan can "succeed" without importing or
   writing anything if the brief lacks the data behind the kinds;
   web preview over-promises. The 3D toolchain is not connected:
   Sculta writes GLB files + metadata on the OASIS host, Forma is
   QA-only, the Blender gateway is an unconfigured remote client,
   and nothing builds `brief.assets[]`/`ImportedModel3D` nodes.
   These are external OASIS adapters, not OpenGame capabilities.
4. **Recommended:** make the brief (scenes/assets/files) the
   approval surface; rename the web kind to `web.create_game`
   ("scaffold draft") in contract and allowlist; add an explicit
   OASIS step that, after a successful GLB export + QA, builds
   `brief.assets=[{sourcePath, targetPath:"models/<name>.glb",
   sizeBytes, selfContained:true}]` and an `ImportedModel3D`
   scene node before approval, proven by one Sculta→ZIP E2E.
   OpenGame now enforces self-contained GLB at import (external
   buffer/image URIs rejected); Maker-path asset limit is 8 MiB.

### 10.5 No fake success — verified, with three OASIS-side gaps

OpenGame jobs reach `succeeded` only after approval verification,
all mutation steps, validation, and export with `archiveId` +
`sha256`; failures carry structured errors; replay cannot return
stale results (receipt binding + archive existence check). The
fail-closed logic in `opengame.js` is correct for the flat shape
it assumes. Remaining gaps, all OASIS-side: (a) `ok:true` is
returned even when `archiveId`/`sha256` are missing — for Godot,
require both plus `size > 0` before success; (b) the archive proxy
drops `X-Archive-Sha256` and performs no hash verification despite
the contract claim — forward the header and/or verify the stream
against the job `sha256`; (c) polling budget 300 s (including
queue time) is shorter than the OpenGame run deadline default
600 s (from execution start) — send `timeoutMs: 600000`
explicitly and poll up to 720000 ms, keep `runId` for
reconciliation within the 1-hour terminal-record TTL, and never
retry a timed-out run as a new run without checking the old one.
