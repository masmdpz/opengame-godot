// Descriptors for optional external agent tools integrated via the OASIS
// backend (/api/tools5). OpenGame only registers their real, verified
// surfaces here; execution stays in the backend/host, Maker approval and
// binding are untouched. No upstream code is copied.
// Magnitude Apache-2.0, OpenCLI Apache-2.0, OpenUI MIT,
// chrome-devtools-mcp Apache-2.0, Ruflo MIT.
export interface ExternalAgentTool {
  id: string;
  kind: 'inference-provider' | 'cli' | 'generative-ui' | 'mcp-stdio' | 'swarm-harness';
  surface: string;
  mutatingRequiresApproval: boolean;
  hostRequirement: string;
}
export const externalAgentTools: readonly ExternalAgentTool[] = [
  { id: 'magnitude', kind: 'inference-provider', surface: 'OpenAI-compatible http://127.0.0.1:10100/inference/v1 (GET /models, POST /chat/completions)', mutatingRequiresApproval: false, hostRequirement: 'PC/VM/Docker host running `magnitude serve`; no Android/Termux build.' },
  { id: 'opencli', kind: 'cli', surface: 'opencli list --catalog; site commands with JSON envelope', mutatingRequiresApproval: true, hostRequirement: 'CLI on backend host; browser/login commands need Chrome desktop bridge. OASIS allows public-read only.' },
  { id: 'openui', kind: 'generative-ui', surface: 'OpenUI Lang assignments with root = Card([...]) allowlisted components', mutatingRequiresApproval: true, hostRequirement: 'OASIS subset validator/renderer; full renderer is @openuidev/browser-bundle.' },
  { id: 'chrome-devtools-mcp', kind: 'mcp-stdio', surface: 'MCP stdio initialize/tools/list, pinned chrome-devtools-mcp@1.16.0', mutatingRequiresApproval: true, hostRequirement: 'Chrome desktop or Chrome for Testing on host; unavailable in Termux alone.' },
  { id: 'ruflo', kind: 'swarm-harness', surface: 'ruflo doctor --json, swarm/agent/task --format json, pinned ruflo@3.87.0', mutatingRequiresApproval: true, hostRequirement: 'Node >=20 CLI on backend host; coordinates agents, host agent executes.' },
];
export function magnitudeProviderConfig(env: Record<string, string | undefined> = process.env) {
  return {
    provider: 'magnitude',
    baseUrl: (env.MAGNITUDE_BASE_URL || 'http://127.0.0.1:10100/inference/v1').replace(/\/$/, ''),
    apiKeyConfigured: Boolean(env.MAGNITUDE_API_KEY),
    model: env.MAGNITUDE_MODEL || null,
  };
}
