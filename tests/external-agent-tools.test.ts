import test from 'node:test';
import assert from 'node:assert/strict';
import { externalAgentTools, magnitudeProviderConfig } from '../shared/external-agent-tools.ts';
test('external agent tools register every requested repo with honest status', () => {
  assert.deepEqual(externalAgentTools.map(t => t.id), [
    'orca', 'rust-blender-mcp', 'forma', 'sculta', 'skills',
    'magnitude', 'opencli', 'openui', 'chrome-devtools-mcp', 'ruflo', 'anti-slop',
  ]);
  const byId = new Map(externalAgentTools.map(t => [t.id, t]));
  assert.equal(byId.get('orca')?.repo, 'stablyai/orca');
  assert.equal(byId.get('rust-blender-mcp')?.repo, 'melihbozkurt10/rust-blender-mcp');
  assert.equal(byId.get('forma')?.repo, 'directed-games/forma-directed');
  assert.equal(byId.get('sculta')?.repo, 'wrong-nebula/sculta');
  assert.equal(byId.get('magnitude')?.repo, 'magnitudedev/magnitude');
  assert.equal(byId.get('opencli')?.repo, 'jackwener/OpenCLI');
  assert.equal(byId.get('openui')?.repo, 'thesysdev/openui');
  assert.equal(byId.get('chrome-devtools-mcp')?.repo, 'ChromeDevTools/chrome-devtools-mcp');
  assert.equal(byId.get('ruflo')?.repo, 'ruvnet/ruflo');
  assert.equal(byId.get('anti-slop')?.repo, 'miqdadbadjuber/anti-slop');
  // Skills has no identified external repository: no invented URL; the
  // in-repo OpenGame skills are the integrated surface.
  assert.equal(byId.get('skills')?.repo, null);
  assert.equal(byId.get('skills')?.status, 'integrated');
  // Executed/validated by OpenGame code in this repo.
  assert.equal(byId.get('openui')?.status, 'integrated');
  // Executed by OpenGame only when the host configures the external
  // install/worker; labeled unavailable/not-configured otherwise.
  for (const id of ['forma', 'sculta']) {
    assert.equal(byId.get(id)?.status, 'integrated-optional', id);
  }
  // Backend/host executes; OpenGame does not (no Termux claim).
  for (const id of ['orca', 'rust-blender-mcp', 'magnitude', 'opencli', 'chrome-devtools-mcp', 'ruflo']) {
    assert.equal(byId.get(id)?.status, 'host-only', id);
  }
  assert.equal(byId.get('anti-slop')?.status, 'reference-only');
});
test('magnitude provider config defaults to local inference endpoint', () => {
  assert.equal(magnitudeProviderConfig({}).baseUrl, 'http://127.0.0.1:10100/inference/v1');
  assert.equal(magnitudeProviderConfig({ MAGNITUDE_API_KEY: 'x' }).apiKeyConfigured, true);
});
