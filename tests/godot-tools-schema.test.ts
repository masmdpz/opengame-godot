import test from 'node:test';
import assert from 'node:assert/strict';
import { godotTools } from '../shared/godot-tools.ts';

test('Godot MCP tools expose unique names and strict object schemas', () => {
  const names = godotTools.map(tool => tool.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names, [
    'openmotion_godot_create_project',
    'openmotion_godot_get_project',
    'openmotion_godot_read_file',
    'openmotion_godot_write_files',
    'openmotion_godot_install_android_arm64_extension',
    'openmotion_godot_validate_project',
  ]);
  for (const tool of godotTools) {
    assert.equal(tool.inputSchema.type, 'object', tool.name);
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    assert.ok(Array.isArray(tool.inputSchema.required), tool.name);
  }
});

test('Android extension installation requires both artifacts and a valid entry symbol', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_install_android_arm64_extension');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'extensionName', 'entrySymbol', 'sourceDebugPath', 'sourceReleasePath',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.equal(tool.inputSchema.properties.sourceDebugPath.type, 'string');
  assert.equal(tool.inputSchema.properties.sourceReleasePath.type, 'string');
  assert.match(tool.inputSchema.properties.entrySymbol.pattern, /A-Za-z_/);
});
