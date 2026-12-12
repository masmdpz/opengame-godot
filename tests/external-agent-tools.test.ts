import test from 'node:test';
import assert from 'node:assert/strict';
import { externalAgentTools, magnitudeProviderConfig } from '../shared/external-agent-tools.ts';
test('external agent tools register five verified surfaces', () => {
  assert.deepEqual(externalAgentTools.map(t => t.id), ['magnitude','opencli','openui','chrome-devtools-mcp','ruflo']);
  assert.equal(externalAgentTools.filter(t => t.mutatingRequiresApproval).length, 4);
});
test('magnitude provider config defaults to local inference endpoint', () => {
  assert.equal(magnitudeProviderConfig({}).baseUrl, 'http://127.0.0.1:10100/inference/v1');
  assert.equal(magnitudeProviderConfig({ MAGNITUDE_API_KEY: 'x' }).apiKeyConfigured, true);
});
