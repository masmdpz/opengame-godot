import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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


test('Godot MCP installs verified Android ARM64 Debug and Release GDExtension libraries', () => temporaryWorkspace(async workspace => {
  await dispatchGodotTool('motion_godot_create_project', { name: 'native-install' }, workspace);
  const artifactDirectory = path.join(workspace, 'build-artifacts');
  await mkdir(artifactDirectory);
  const debugPath = path.join(artifactDirectory, 'libnative.template_debug.arm64.so');
  const releasePath = path.join(artifactDirectory, 'libnative.template_release.arm64.so');

  const makeElfHeader = () => {
    const header = Buffer.alloc(64);
    header.set([0x7f, 0x45, 0x4c, 0x46], 0);
    header[4] = 2;
    header[5] = 1;
    header.writeUInt16LE(183, 18);
    return header;
  };
  await writeFile(debugPath, makeElfHeader());
  await writeFile(releasePath, makeElfHeader());

  const installed = await dispatchGodotTool('motion_godot_install_android_arm64_extension', {
    id: 'native-install',
    extensionName: 'example_native',
    entrySymbol: 'example_library_init',
    className: 'ExampleClass',
    sourceDebugPath: debugPath,
    sourceReleasePath: releasePath,
  }, workspace) as any;

  assert.equal(installed.architecture, 'aarch64');
  assert.equal(installed.className, 'ExampleClass');
  assert.equal(installed.libraries.length, 2);
  const descriptor = await readFile(path.join(workspace, 'godot-projects', 'native-install', 'bin', 'example_native.gdextension'), 'utf8');
  assert.match(descriptor, /entry_symbol = "example_library_init"/);
  assert.match(descriptor, /compatibility_minimum = "4.7"/);
  assert.match(descriptor, /android\.arm64\.single\.debug/);
  assert.match(descriptor, /android\.arm64\.single\.release/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'native-install' }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.equal(validation.warnings.some((warning: string) => warning.includes('No Android ARM64 library entries')), false);
}));

test('Godot MCP rejects non-ELF and non-AArch64 native libraries', () => temporaryWorkspace(async workspace => {
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-native' }, workspace);
  const artifactDirectory = path.join(workspace, 'bad-artifacts');
  await mkdir(artifactDirectory);
  const badPath = path.join(artifactDirectory, 'not-arm64.so');
  await writeFile(badPath, Buffer.alloc(64, 1));
  await assert.rejects(
    dispatchGodotTool('motion_godot_install_android_arm64_extension', {
      id: 'bad-native',
      extensionName: 'bad_native',
      entrySymbol: 'example_library_init',
      sourceDebugPath: badPath,
      sourceReleasePath: badPath + '.different',
    }, workspace),
    /regular, non-symlink file|ELF 64-bit AArch64/,
  );
}));


test('Godot projects can be placed in a configured shared directory', () => temporaryWorkspace(async workspace => {
  const sharedRoot = await mkdtemp(path.join(os.tmpdir(), 'godot-shared-'));
  const previousRoot = process.env.OPENGAME_GODOT_PROJECTS_DIR;
  process.env.OPENGAME_GODOT_PROJECTS_DIR = sharedRoot;
  try {
    const created = await dispatchGodotTool('motion_godot_create_project', {
      name: 'shared-game', displayName: 'Shared Game',
    }, workspace) as any;
    assert.equal(created.directory, path.join(sharedRoot, 'shared-game'));
    assert.equal(created.relativeDirectory, undefined);

    const metadata = await dispatchGodotTool('motion_godot_get_project', {
      id: 'shared-game',
    }, workspace) as any;
    assert.equal(metadata.directory, path.join(sharedRoot, 'shared-game'));
    assert.ok(await readFile(path.join(sharedRoot, 'shared-game', 'project.godot'), 'utf8'));
  } finally {
    if (previousRoot === undefined) delete process.env.OPENGAME_GODOT_PROJECTS_DIR;
    else process.env.OPENGAME_GODOT_PROJECTS_DIR = previousRoot;
    await rm(sharedRoot, { recursive: true, force: true });
  }
}));
