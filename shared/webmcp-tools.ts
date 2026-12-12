import { ToolInputError } from './tool-input-error.ts';
import { phase1Tools, validateInput } from './phase1-tools.ts';
import { assetReadToolResult } from './asset-library.ts';

function failure(message: string, applied: boolean | 'unknown', fallback = 'WEBMCP_CALL_FAILED', validation?: { invalid_field?: string; validation_rule?: string }) {
  const code = /^([A-Z][A-Z_]+)(?::|$)/.exec(message)?.[1] ?? fallback;
  return { isError: true, error: { code, message, applied, ...(validation?.invalid_field ? { invalid_field: validation.invalid_field, validation_rule: validation.validation_rule } : {}) } };
}

/**
 * Tools exposed to the in-page WebMCP surface, by explicit name.
 *
 * Fail-closed by design: a newly registered phase1 tool is NOT exposed to
 * page agents until its name is added here deliberately. The previous
 * prefix-exclusion filter (game_/godot_/maker_/execution-plan) silently
 * exposed any new tool family whose name did not match those prefixes.
 * Game, Godot, Maker, and execution-plan tools serve the user's external
 * Agent over MCP; they are deliberately absent from this list.
 */
export const WEBMCP_TOOL_NAMES: ReadonlySet<string> = new Set([
  'openmotion_capability_discover',
  'openmotion_capability_run',
  'openmotion_job_manage',
  'openmotion_asset_manage',
  'openmotion_assets_use',
  'openmotion_assets',
  'openmotion_project_archive',
  'openmotion_manage_project',
  'openmotion_media_use',
  'openmotion_list_templates',
  'openmotion_get_template',
  'openmotion_list_skills',
  'openmotion_get_skill',
  'openmotion_create_project',
  'openmotion_open_preview',
  'openmotion_import_assets',
  'openmotion_get_project',
  'openmotion_edit_project',
  'openmotion_export_request',
  'openmotion_list_versions',
  'openmotion_restore_version',
  'openmotion_export_cancel',
  'openmotion_design_catalog',
  'openmotion_design_project',
  'openmotion_design_edit',
  'openmotion_design_comments',
]);

/** Page registration reuses the public contract and the existing service authority. */
export function buildOpenMotionWebMcpTools(request: (url: string, init?: RequestInit) => Promise<Response>) {
  return phase1Tools.filter(tool => WEBMCP_TOOL_NAMES.has(tool.name)).map(tool => ({
    name: tool.name,
    title: tool.title,
    description: tool.description + ' WebMCP returns the existing service result on success, or isError=true with error={code,message,applied}. After an uncertain write, read the project or original job before retrying; retain the original requestId.',
    inputSchema: tool.inputSchema,
    annotations: { readOnlyHint: tool.annotations.readOnlyHint, untrustedContentHint: true },
    execute: async (input: object, options?: { signal: AbortSignal }) => {
      let dispatched = false;
      try {
        options?.signal.throwIfAborted();
        validateInput(tool.inputSchema, input);
        const body = JSON.stringify({ name: tool.name, arguments: input });
        dispatched = true;
        const response = await request('/motion-api/phase1/call', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: options?.signal,
        });
        // The service returns the internal upgrade-link telemetry for the stdio MCP boundary; WebMCP never shows or counts it.
        const { _upgradeLinkResult: _ignored, ...result } = await response.json();
        if (!response.ok) return { ...result, ...failure(typeof result.error === 'string' ? result.error : `HTTP ${response.status}`,
          typeof result.applied === 'boolean' ? result.applied : 'unknown', result.code ?? 'WEBMCP_CALL_FAILED', result) };
        return (tool.name === 'openmotion_assets_use' || tool.name === 'openmotion_asset_manage') && (input as { action?: string }).action === 'read'
          ? assetReadToolResult(result) : result;
      } catch (error) {
        return failure(error instanceof Error ? error.message : String(error), dispatched ? 'unknown' : false,
          options?.signal.aborted ? 'ABORTED' : dispatched ? 'WEBMCP_TRANSPORT_ERROR' : 'INVALID_ARGUMENT',
          error instanceof ToolInputError ? error : undefined);
      }
    },
  }));
}
