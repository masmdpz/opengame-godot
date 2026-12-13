// Descriptors for optional external agent tools integrated via the OASIS
// backend (/api/tools5) or referenced by the Maker pipeline. OpenGame
// only registers surfaces with an honest status here; execution stays
// in the backend/host, Maker approval and binding are untouched, and
// no upstream code is copied. Statuses:
//   adapter-only  - surface described and called by the backend/host;
//                   OpenGame itself does not execute it.
//   planned       - user-requested integration, not wired or verified
//                   in OpenGame yet; no runtime claim.
//   reference-only- design/process reference, not a runtime tool.
//   unidentified  - category requested without a specific repository;
//                   no URL is invented for it.
// Magnitude Apache-2.0, OpenCLI Apache-2.0, OpenUI MIT,
// chrome-devtools-mcp Apache-2.0, Ruflo MIT.
export type ExternalAgentToolStatus =
  | 'adapter-only'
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
  { id: 'orca', repo: 'stablyai/orca', status: 'planned', kind: 'agent-orchestrator', surface: 'No OpenGame surface wired yet; registration is metadata only until the upstream interface is audited and an adapter is verified.', mutatingRequiresApproval: true, hostRequirement: 'Unknown until audited; do not assume Android/Termux support.' },
  { id: 'rust-blender-mcp', repo: 'melihbozkurt10/rust-blender-mcp', status: 'planned', kind: 'mcp-3d', surface: 'Planned Blender MCP surface for 3D asset work. A separate Forma/Blender worker package exists outside OpenGame, but this MCP server is not bundled or verified in OpenGame.', mutatingRequiresApproval: true, hostRequirement: 'Blender-capable host/worker (PC/VM/Docker); not on the phone.' },
  { id: 'forma', repo: 'directed-games/forma-directed', status: 'planned', kind: 'procedural-3d', surface: 'Planned procedural 3D generation surface for the Maker pipeline; not wired or verified in OpenGame yet.', mutatingRequiresApproval: true, hostRequirement: 'Worker host (PC/VM/Docker); not on the phone.' },
  { id: 'sculta', repo: 'wrong-nebula/sculta', status: 'planned', kind: 'procedural-3d', surface: 'Planned 3D sculpting/generation surface for the Maker pipeline; not wired or verified in OpenGame yet, and not claimed as an OpenGame capability.', mutatingRequiresApproval: true, hostRequirement: 'Worker host (PC/VM/Docker); not on the phone.' },
  { id: 'skills', repo: null, status: 'unidentified', kind: 'skill-category', surface: 'Generic skills category requested without a specific repository; no repo or URL is registered until the user identifies one. Existing OpenGame skills are separate and already registered elsewhere.', mutatingRequiresApproval: true, hostRequirement: 'Depends on the repository once identified.' },
  { id: 'magnitude', repo: 'magnitudedev/magnitude', status: 'adapter-only', kind: 'inference-provider', surface: 'OpenAI-compatible http://127.0.0.1:10100/inference/v1 (GET /models, POST /chat/completions)', mutatingRequiresApproval: false, hostRequirement: 'PC/VM/Docker host running `magnitude serve`; no Android/Termux build.' },
  { id: 'opencli', repo: 'jackwener/OpenCLI', status: 'adapter-only', kind: 'cli', surface: 'opencli list --catalog; site commands with JSON envelope', mutatingRequiresApproval: true, hostRequirement: 'CLI on backend host; browser/login commands need Chrome desktop bridge. OASIS allows public-read only.' },
  { id: 'openui', repo: 'thesysdev/openui', status: 'adapter-only', kind: 'generative-ui', surface: 'OpenUI Lang assignments with root = Card([...]) allowlisted components', mutatingRequiresApproval: true, hostRequirement: 'OASIS subset validator/renderer; full renderer is @openuidev/browser-bundle.' },
  { id: 'chrome-devtools-mcp', repo: 'ChromeDevTools/chrome-devtools-mcp', status: 'adapter-only', kind: 'mcp-stdio', surface: 'MCP stdio initialize/tools/list, pinned chrome-devtools-mcp@1.16.0', mutatingRequiresApproval: true, hostRequirement: 'Chrome desktop or Chrome for Testing on host; unavailable in Termux alone.' },
  { id: 'ruflo', repo: 'ruvnet/ruflo', status: 'adapter-only', kind: 'swarm-harness', surface: 'ruflo doctor --json, swarm/agent/task --format json, pinned ruflo@3.87.0', mutatingRequiresApproval: true, hostRequirement: 'Node >=20 CLI on backend host; coordinates agents, host agent executes.' },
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
