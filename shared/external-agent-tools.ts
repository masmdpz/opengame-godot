// Descriptors for optional external agent tools integrated via the OASIS
// backend (/api/tools5), referenced by the Maker pipeline, or executed by
// OpenGame itself when configured. OpenGame only registers surfaces with
// an honest status here; Maker approval and binding are untouched, and no
// upstream code is copied or bundled. Statuses:
//   integrated        - executed/validated by OpenGame code in this repo
//                       (subset validators, in-repo skills).
//   integrated-optional - OpenGame executes it when the host configures
//                       the external install/worker; labeled unavailable
//                       or not-configured otherwise, never faked.
//   host-only         - surface described and called by the backend/host;
//                       OpenGame itself does not execute it (PC/VM/Docker
//                       or desktop host required, not Termux alone).
//   planned           - user-requested integration, not wired or verified
//                       in OpenGame yet; no runtime claim.
//   reference-only    - design/process reference, not a runtime tool.
//   unidentified      - category requested without a specific repository;
//                       no URL is invented for it.
// Magnitude Apache-2.0, OpenCLI Apache-2.0, OpenUI MIT,
// chrome-devtools-mcp Apache-2.0, Ruflo MIT, sculta GPL-3.0-or-later
// (loaded as an external WASM install at runtime, never bundled).
export type ExternalAgentToolStatus =
  | 'integrated'
  | 'integrated-optional'
  | 'host-only'
  | 'planned'
  | 'reference-only'
  | 'unidentified';

export interface ExternalAgentTool {
  id: string;
  /** Upstream repository slug, or null when none was identified. */
  repo: string | null;
  status: ExternalAgentToolStatus;
  kind:
    | 'inference-provider'
    | 'cli'
    | 'generative-ui'
    | 'mcp-stdio'
    | 'swarm-harness'
    | 'agent-orchestrator'
    | 'mcp-3d'
    | 'procedural-3d'
    | 'design-reference'
    | 'skill-category';
  surface: string;
  mutatingRequiresApproval: boolean;
  hostRequirement: string;
}

export const externalAgentTools: readonly ExternalAgentTool[] = [
  { id: 'orca', repo: 'stablyai/orca', status: 'host-only', kind: 'agent-orchestrator', surface: 'No OpenGame surface wired; registration is metadata only until the upstream interface is audited and an adapter is verified. Execution, if any, stays on the backend/host.', mutatingRequiresApproval: true, hostRequirement: 'Desktop/host orchestrator; do not assume Android/Termux support.' },
  { id: 'rust-blender-mcp', repo: 'melihbozkurt10/rust-blender-mcp', status: 'host-only', kind: 'mcp-3d', surface: 'Blender MCP surface for 3D asset work. A separate Forma/Blender worker package exists outside OpenGame, but this MCP server is not bundled or executed by OpenGame.', mutatingRequiresApproval: true, hostRequirement: 'Blender-capable host/worker (PC/VM/Docker); not on the phone.' },
  { id: 'forma', repo: 'directed-games/forma-directed', status: 'integrated-optional', kind: 'procedural-3d', surface: 'Maker preview calls the Forma/HF worker (POST {OPENGAME_FORMA_WORKER_URL}/generate, bearer OPENGAME_FORMA_WORKER_TOKEN) when configured and records the response; labeled not-configured otherwise. The worker itself runs outside OpenGame.', mutatingRequiresApproval: true, hostRequirement: 'Worker host (PC/VM/Docker/HF Space); not on the phone.' },
  { id: 'sculta', repo: 'wrong-nebula/sculta', status: 'integrated-optional', kind: 'procedural-3d', surface: 'Maker preview generates representative structure geometry with the real sculta WASM engine when OPENGAME_SCULTA_HOME (or OPENGAME_SCULTA_LIB+OPENGAME_SCULTA_WASM, or an installed sculta-3d package) is configured: Sculta-Pipe program -> GLB + iso PNG with watertight invariants. Labeled unavailable otherwise; the GPL-3.0 engine is loaded as an external install, never bundled or copied.', mutatingRequiresApproval: true, hostRequirement: 'Any Node host with a sculta-3d install (VM/PC; WASM ~0.8 MB). Not bundled, so Termux needs the package installed explicitly.' },
  { id: 'skills', repo: null, status: 'integrated', kind: 'skill-category', surface: 'No external skills repository was identified by the user, so no repo or URL is registered. OpenGame in-repo skills (skills/openmotion-game and siblings) are registered and used by the Maker preview/report workflow.', mutatingRequiresApproval: true, hostRequirement: 'In-repo; no extra host requirement.' },
  { id: 'magnitude', repo: 'magnitudedev/magnitude', status: 'host-only', kind: 'inference-provider', surface: 'Registry + magnitudeProviderConfig helper only in OpenGame (no live call is wired here); host surface is the OpenAI-compatible http://127.0.0.1:10100/inference/v1 (GET /models, POST /chat/completions) executed by the backend/host', mutatingRequiresApproval: false, hostRequirement: 'PC/VM/Docker host running `magnitude serve`; no Android/Termux build.' },
  { id: 'opencli', repo: 'jackwener/OpenCLI', status: 'host-only', kind: 'cli', surface: 'opencli list --catalog; site commands with JSON envelope', mutatingRequiresApproval: true, hostRequirement: 'CLI on backend host; browser/login commands need Chrome desktop bridge. OASIS allows public-read only.' },
  { id: 'openui', repo: 'thesysdev/openui', status: 'integrated', kind: 'generative-ui', surface: 'Maker preview emits an OpenUI Lang card (root = Card([...]) allowlisted components) and validates it with the in-repo subset validator (shared/openui-validator.ts) before shipping; invalid cards fail the preview instead of shipping. Full rendering stays with the OASIS subset renderer / @openuidev/browser-bundle on the host.', mutatingRequiresApproval: true, hostRequirement: 'Validator runs anywhere Node runs; full renderer is host-side.' },
  { id: 'chrome-devtools-mcp', repo: 'ChromeDevTools/chrome-devtools-mcp', status: 'host-only', kind: 'mcp-stdio', surface: 'MCP stdio initialize/tools/list, pinned chrome-devtools-mcp@1.16.0', mutatingRequiresApproval: true, hostRequirement: 'Chrome desktop or Chrome for Testing on host; unavailable in Termux alone.' },
  { id: 'ruflo', repo: 'ruvnet/ruflo', status: 'host-only', kind: 'swarm-harness', surface: 'Registry metadata only in OpenGame (no Ruflo command is executed here); host surface is ruflo doctor --json, swarm/agent/task --format json, pinned ruflo@3.87.0', mutatingRequiresApproval: true, hostRequirement: 'Node >=20 CLI on backend host; coordinates agents, host agent executes.' },
  { id: 'anti-slop', repo: 'miqdadbadjuber/anti-slop', status: 'reference-only', kind: 'design-reference', surface: 'Design/UI quality reference studied for Studio, preview, controls, progress, error states and user documentation; not a runtime tool and not executed by OpenGame.', mutatingRequiresApproval: false, hostRequirement: 'None; documentation/design reference only.' },
];

export function magnitudeProviderConfig(env: Record<string, string | undefined> = process.env) {
  return {
    provider: 'magnitude',
    baseUrl: (env.MAGNITUDE_BASE_URL || 'http://127.0.0.1:10100/inference/v1').replace(/\/$/, ''),
    apiKeyConfigured: Boolean(env.MAGNITUDE_API_KEY),
    model: env.MAGNITUDE_MODEL || null,
  };
}
