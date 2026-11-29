import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-godot-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test('Godot MCP creates a valid starter project and reads its source files', () => temporaryWorkspace(async workspace => {
  const created = await dispatchGodotTool('motion_godot_create_project', { name: 'sample-game', displayName: 'Sample Game' }, workspace) as any;
  assert.equal(created.id, 'sample-game');
  assert.deepEqual(created.files, ['project.godot', 'main.tscn', 'scripts/main.gd', 'project.json']);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'sample-game' }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));

  const source = await dispatchGodotTool('motion_godot_read_file', { id: 'sample-game', path: 'scripts/main.gd' }, workspace) as any;
  assert.match(source.content, /extends Node2D/);
  assert.match(source.content, /Godot project started successfully/);

  const projectFile = await readFile(path.join(workspace, 'godot-projects', 'sample-game', 'project.godot'), 'utf8');
  assert.match(projectFile, /renderer\/rendering_method="gl_compatibility"/);
}));

test('Godot MCP writes source files while rejecting traversal and unsupported binary extensions', () => temporaryWorkspace(async workspace => {
  await dispatchGodotTool('motion_godot_create_project', { name: 'safe-game' }, workspace);
  const written = await dispatchGodotTool('motion_godot_write_files', {
    id: 'safe-game',
    files: [
      { path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' },
      { path: 'native/src/player_controller.cpp', content: '#include "godot_cpp/classes/node2d.hpp"\n' },
      { path: 'native/src/player_controller.h', content: '#pragma once\n' },
      { path: 'native/SConstruct', content: '# Native extension build entry\n' },
    ],
  }, workspace) as any;
  assert.deepEqual(written.written.map((file: any) => file.path), [
    'scripts/player.gd', 'native/src/player_controller.cpp', 'native/src/player_controller.h', 'native/SConstruct',
  ]);
  const nativeSource = await dispatchGodotTool('motion_godot_read_file', {
    id: 'safe-game', path: 'native/src/player_controller.cpp',
  }, workspace) as any;
  assert.match(nativeSource.content, /godot_cpp/);

  await assert.rejects(
    dispatchGodotTool('motion_godot_write_files', { id: 'safe-game', files: [{ path: '../outside.gd', content: 'bad' }] }, workspace),
    /Invalid project-relative file path|not allowed/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_write_files', { id: 'safe-game', files: [{ path: 'assets/player.png', content: 'not binary' }] }, workspace),
    /Unsupported text source extension/,
  );
}));

test('Godot validation reports missing Android ARM64 GDExtension libraries', () => temporaryWorkspace(async workspace => {
  await dispatchGodotTool('motion_godot_create_project', { name: 'native-game' }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'native-game',
    files: [{
      path: 'bin/native.gdextension',
      content: '[configuration]\nentry_symbol = "example_library_init"\n\n[libraries]\nandroid.arm64.single.debug = "./android/libnative.android.template_debug.arm64.so"\n',
    }],
  }, workspace);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'native-game' }, workspace) as any;
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error: string) => error.includes('Missing Android ARM64 library')));
}));
