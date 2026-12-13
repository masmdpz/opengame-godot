import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';
import { readProjectZip } from '../shared/project-zip.ts';

async function temporaryWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opengame-godot-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

let godotRequest = 0;
async function godotExecution(workspace: string, projectId: string) {
  const store = new GameExecutionStore(workspace);
  const plan = await store.createPlan({
    engine: 'godot', projectId, title: 'Godot test plan', requestId: `godot-plan-${++godotRequest}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'write', title: 'Write', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'import', title: 'Import asset', dependsOn: ['create'] },
      { id: 'install', title: 'Install', dependsOn: ['create'] },
      { id: 'prepare', title: 'Prepare Android export', dependsOn: ['create'] },
      { id: 'archive', title: 'Export archive', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `godot-approve-${task.id}-${++godotRequest}` });
  }
  return {
    plan,
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `godot-create-${++godotRequest}` },
    gate: async (taskId: string) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace) as any;
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `godot-${taskId}-${++godotRequest}` };
    },
  };
}

async function withGodotBinary(binary: string, run: () => Promise<void>) {
  const previous = process.env.OPENGAME_GODOT_BIN;
  process.env.OPENGAME_GODOT_BIN = binary;
  try { await run(); }
  finally {
    if (previous === undefined) delete process.env.OPENGAME_GODOT_BIN;
    else process.env.OPENGAME_GODOT_BIN = previous;
  }
}

async function fakeGodotBinary(workspace: string, body: string) {
  const directory = path.join(workspace, 'fake-godot');
  await mkdir(directory, { recursive: true });
  const binary = path.join(directory, 'godot');
  await writeFile(binary, body);
  await chmod(binary, 0o755);
  return binary;
}

const fakeGodotPass = `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "4.7.2.stable.official"
  exit 0
fi
project=""
previous=""
for arg in "$@"; do
  if [ "$previous" = "--path" ]; then project="$arg"; fi
  previous="$arg"
done
if [ -z "$project" ] || [ ! -f "$project/project.godot" ]; then
  echo "ERROR: missing project" >&2
  exit 2
fi
case " $* " in
  *" --import "*)
    mkdir -p "$project/.godot"
    echo imported > "$project/.godot/imported.txt"
    echo "import ok"
    ;;
  *" --quit-after "*)
    echo "boot ok"
    ;;
  *)
    echo "ERROR: unexpected args $*" >&2
    exit 3
    ;;
esac
exit 0
`;

function minimalGlb(overrides: Record<string, unknown> = {}) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const binary = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer)]);
  const binaryChunk = Buffer.alloc(Math.ceil(binary.length / 4) * 4);
  binary.copy(binaryChunk);
  const gltf = {
    asset: { version: '2.0', generator: 'OpenGame test fixture' },
    scene: 0,
    scenes: [{ name: 'Scene', nodes: [0] }],
    nodes: [{ name: 'Triangle', mesh: 0 }],
    meshes: [{ name: 'TriangleMesh', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ name: 'TriangleMaterial', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.15, 0.78, 0.67, 1], metallicFactor: 0, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 72, byteLength: 6, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    ...overrides,
  };
  const json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonChunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(jsonChunk);
  const totalLength = 12 + 8 + jsonChunk.length + 8 + binaryChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.write('JSON', 4, 'ascii');
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(binaryChunk.length, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binaryHeader, binaryChunk]);
}

function minimalWav() {
  const sampleRate = 8000;
  const sampleCount = 800;
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < sampleCount; index += 1) {
    const sample = Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * 440) * 12000);
    buffer.writeInt16LE(sample, 44 + index * 2);
  }
  return buffer;
}

test('Godot MCP creates a valid starter project and reads its source files', () => temporaryWorkspace(async workspace => {
  const samplePlan = await godotExecution(workspace, 'sample-game');
  const created = await dispatchGodotTool('motion_godot_create_project', { name: 'sample-game', displayName: 'Sample Game', ...samplePlan.createGate }, workspace) as any;
  assert.equal(created.id, 'sample-game');
  assert.deepEqual(created.files, ['project.godot', 'main.tscn', 'scripts/main.gd', 'project.json']);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'sample-game', ...await samplePlan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));

  const source = await dispatchGodotTool('motion_godot_read_file', { id: 'sample-game', path: 'scripts/main.gd' }, workspace) as any;
  assert.match(source.content, /extends Node2D/);
  assert.match(source.content, /Godot project started successfully/);

  const projectFile = await readFile(path.join(workspace, 'godot-projects', 'sample-game', 'project.godot'), 'utf8');
  assert.match(projectFile, /renderer\/rendering_method="gl_compatibility"/);
  // Android export requires ETC2/ASTC texture compression; generated projects
  // must carry it so a real `godot --export-debug` does not fail at preset time.
  assert.match(projectFile, /textures\/vram_compression\/import_etc2_astc=true/);
}));

test('Godot MCP writes source files while rejecting traversal and unsupported binary extensions', () => temporaryWorkspace(async workspace => {
  const safePlan = await godotExecution(workspace, 'safe-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'safe-game', ...safePlan.createGate }, workspace);
  const written = await dispatchGodotTool('motion_godot_write_files', {
    id: 'safe-game', ...await safePlan.gate('write'),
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
    dispatchGodotTool('motion_godot_write_files', { id: 'safe-game', ...await safePlan.gate('write'), files: [{ path: '../outside.gd', content: 'bad' }] }, workspace),
    /Invalid project-relative file path|not allowed/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_write_files', { id: 'safe-game', ...await safePlan.gate('write'), files: [{ path: 'assets/player.png', content: 'not binary' }] }, workspace),
    /Unsupported text source extension/,
  );
}));

test('Godot validation reports missing Android ARM64 GDExtension libraries', () => temporaryWorkspace(async workspace => {
  const nativePlan = await godotExecution(workspace, 'native-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'native-game', ...nativePlan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'native-game', ...await nativePlan.gate('write'),
    files: [{
      path: 'bin/native.gdextension',
      content: '[configuration]\nentry_symbol = "example_library_init"\n\n[libraries]\nandroid.arm64.single.debug = "./android/libnative.android.template_debug.arm64.so"\n',
    }],
  }, workspace);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'native-game', ...await nativePlan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error: string) => error.includes('Missing Android ARM64 library')));
}));


test('Godot MCP installs verified Android ARM64 Debug and Release GDExtension libraries', () => temporaryWorkspace(async workspace => {
  const installPlan = await godotExecution(workspace, 'native-install');
  await dispatchGodotTool('motion_godot_create_project', { name: 'native-install', ...installPlan.createGate }, workspace);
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
    id: 'native-install', ...await installPlan.gate('install'),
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

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'native-install', ...await installPlan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.equal(validation.warnings.some((warning: string) => warning.includes('No Android ARM64 library entries')), false);
}));

test('Godot MCP rejects non-ELF and non-AArch64 native libraries', () => temporaryWorkspace(async workspace => {
  const badPlan = await godotExecution(workspace, 'bad-native');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-native', ...badPlan.createGate }, workspace);
  const artifactDirectory = path.join(workspace, 'bad-artifacts');
  await mkdir(artifactDirectory);
  const badPath = path.join(artifactDirectory, 'not-arm64.so');
  await writeFile(badPath, Buffer.alloc(64, 1));
  await assert.rejects(
    dispatchGodotTool('motion_godot_install_android_arm64_extension', {
      id: 'bad-native', ...await badPlan.gate('install'),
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
    const sharedPlan = await godotExecution(workspace, 'shared-game');
    const created = await dispatchGodotTool('motion_godot_create_project', {
      name: 'shared-game', displayName: 'Shared Game', ...sharedPlan.createGate,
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

test('Godot gate rejects stale revisions and failed extension installs leave no partial files', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'gate-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'gate-game', ...plan.createGate }, workspace);
  const gate = await plan.gate('write');
  await assert.rejects(
    dispatchGodotTool('motion_godot_write_files', { id: 'gate-game', ...gate, expectedRevision: '0'.repeat(64), files: [{ path: 'scripts/blocked.gd', content: 'extends Node\n' }] }, workspace),
    /PROJECT_REVISION_CONFLICT/,
  );
  const installGate = await plan.gate('install');
  await assert.rejects(
    dispatchGodotTool('motion_godot_install_android_arm64_extension', {
      id: 'gate-game', ...installGate, extensionName: 'missing_native', entrySymbol: 'example_library_init',
      sourceDebugPath: path.join(workspace, 'missing-debug.so'), sourceReleasePath: path.join(workspace, 'missing-release.so'),
    }, workspace),
    /regular, non-symlink file|ENOENT/,
  );
  const project = await dispatchGodotTool('motion_godot_get_project', { id: 'gate-game' }, workspace) as any;
  assert.equal(project.files.some((file: any) => file.path.startsWith('bin/')), false);
}));

test('Godot structured scene builder emits a gated 2D scene with shapes and script resources', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'scene-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'scene-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'scene-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/player.gd', content: 'extends CharacterBody2D\n' }],
  }, workspace);
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene', {
    id: 'scene-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node2D', rootScript: 'scripts/main.gd',
    nodes: [
      { name: 'Player', type: 'CharacterBody2D', position: [100, 200], script: 'scripts/player.gd' },
      { name: 'Collision', type: 'CollisionShape2D', parent: 'Player', shape: { kind: 'rectangle', size: [32, 48] } },
      { name: 'Visual', type: 'Polygon2D', parent: 'Player', polygon: [[-16, -24], [16, -24], [0, 24]], color: [0.15, 0.78, 0.67] },
      { name: 'Ground', type: 'StaticBody2D', position: [640, 680] },
      { name: 'GroundShape', type: 'CollisionShape2D', parent: 'Ground', shape: { kind: 'rectangle', size: [1280, 80] } },
      { name: 'Camera', type: 'Camera2D', parent: 'Player' },
    ],
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 7);
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['scripts/main.gd', 'scripts/player.gd']);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), ['RectangleShape2D', 'RectangleShape2D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'scene-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[gd_scene load_steps=5 format=3\]/);
  assert.match(scene.content, /\[sub_resource type="RectangleShape2D" id="RectangleShape2D_1"\]\nsize = Vector2\(32, 48\)/);
  assert.match(scene.content, /\[node name="Collision" type="CollisionShape2D" parent="Player"\]\nshape = SubResource\("RectangleShape2D_1"\)/);
  assert.match(scene.content, /polygon = PackedVector2Array\(-16, -24, 16, -24, 0, 24\)/);
  assert.match(scene.content, /script = ExtResource\("2_ext2"\)/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene', {
    id: 'scene-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node2D', rootScript: 'scripts/main.gd',
    nodes: [
      { name: 'Player', type: 'CharacterBody2D', position: [100, 200], script: 'scripts/player.gd' },
      { name: 'Collision', type: 'CollisionShape2D', parent: 'Player', shape: { kind: 'rectangle', size: [32, 48] } },
      { name: 'Visual', type: 'Polygon2D', parent: 'Player', polygon: [[-16, -24], [16, -24], [0, 24]], color: [0.15, 0.78, 0.67] },
      { name: 'Ground', type: 'StaticBody2D', position: [640, 680] },
      { name: 'GroundShape', type: 'CollisionShape2D', parent: 'Ground', shape: { kind: 'rectangle', size: [1280, 80] } },
      { name: 'Camera', type: 'Camera2D', parent: 'Player' },
    ],
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'scene-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured scene builder rejects missing resources and invalid trees without writing', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-scene-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-scene-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-scene-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene', {
      id: 'bad-scene-game', ...await plan.gate('build'),
      scenePath: 'levels/broken.tscn', rootName: 'Level', rootType: 'Node2D',
      nodes: [{ name: 'Player', type: 'CharacterBody2D', script: 'scripts/missing.gd' }],
    }, workspace),
    /Scene resource does not exist: scripts\/missing\.gd/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene', {
      id: 'bad-scene-game', ...await plan.gate('build'),
      scenePath: 'levels/broken.tscn', rootName: 'Level', rootType: 'Node2D',
      nodes: [{ name: 'Shape', type: 'CollisionShape2D', shape: { kind: 'circle', radius: 12 } }],
    }, workspace),
    /must be a child of CharacterBody2D, StaticBody2D, or Area2D/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene', {
      id: 'bad-scene-game', ...await plan.gate('build'),
      scenePath: 'levels/broken.tscn', rootName: 'Level', rootType: 'Node2D',
      nodes: [
        { name: 'Player', type: 'Node2D' },
        { name: 'Player', type: 'Node2D' },
      ],
    }, workspace),
    /Duplicate scene node path: Player/,
  );
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-scene-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken.tscn'), false);
}));

test('Godot structured 3D scene builder emits a gated foundation scene with meshes, physics, camera, light, and environment', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'scene-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'scene-3d-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'scene-3d-game', ...await plan.gate('write'),
    files: [
      { path: 'scripts/main_3d.gd', content: 'extends Node3D\n' },
      { path: 'scripts/player_3d.gd', content: 'extends CharacterBody3D\n' },
    ],
  }, workspace);
  const nodes = [
    { name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/player_3d.gd', collisionLayer: 2, collisionMask: 1 },
    { name: 'PlayerShape', type: 'CollisionShape3D', parent: 'Player', position: [0, 0.9, 0], shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
    { name: 'PlayerVisual', type: 'MeshInstance3D', parent: 'Player', position: [0, 0.9, 0], mesh: { kind: 'capsule', radius: 0.4, height: 1.8 }, material: { albedoColor: [0.15, 0.78, 0.67], roughness: 0.6 } },
    { name: 'Ground', type: 'StaticBody3D', position: [0, -0.5, 0] },
    { name: 'GroundShape', type: 'CollisionShape3D', parent: 'Ground', shape: { kind: 'box', size: [20, 1, 20] } },
    { name: 'GroundVisual', type: 'MeshInstance3D', parent: 'Ground', mesh: { kind: 'box', size: [20, 1, 20] }, material: { albedoColor: [0.2, 0.25, 0.3] } },
    { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], rotation: [-0.4, 0, 0], current: true, fov: 70, near: 0.1, far: 200 },
    { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.8, -0.4, 0], lightColor: [1, 0.95, 0.85], lightEnergy: 1.2, shadowEnabled: true },
    { name: 'Environment', type: 'WorldEnvironment', environment: { backgroundColor: [0.05, 0.07, 0.1], ambientColor: [0.8, 0.9, 1], ambientEnergy: 0.7 } },
    { name: 'Spawn', type: 'Marker3D', position: [0, 1, 2] },
  ];
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'scene-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', rootScript: 'scripts/main_3d.gd', nodes,
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 11);
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['scripts/main_3d.gd', 'scripts/player_3d.gd']);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), [
    'CapsuleShape3D', 'CapsuleMesh', 'StandardMaterial3D',
    'BoxShape3D', 'BoxMesh', 'StandardMaterial3D', 'Environment',
  ]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'scene-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[gd_scene load_steps=10 format=3\]/);
  assert.match(scene.content, /\[node name="Player" type="CharacterBody3D" parent="\."\]\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0\)/);
  assert.match(scene.content, /collision_layer = 2/);
  assert.match(scene.content, /\[sub_resource type="BoxMesh" id="BoxMesh_5"\]\nsize = Vector3\(20, 1, 20\)/);
  assert.match(scene.content, /surface_material_override\/0 = SubResource\("StandardMaterial3D_3"\)/);
  assert.match(scene.content, /\[node name="Camera" type="Camera3D" parent="\."\][\s\S]*current = true[\s\S]*fov = 70/);
  // Regression OG-P1-004: rotation [-0.4,0,0] must serialize as Godot's
  // Basis.from_euler matrix rows (pitch down), not the transposed inverse that
  // pointed generated cameras at the sky.
  assert.match(scene.content, /\[node name="Camera" type="Camera3D" parent="\."\]\ntransform = Transform3D\(1, 0, 0, 0, 0\.921061, 0\.389418, 0, -0\.389418, 0\.921061, 0, 3, 6\)/);
  assert.match(scene.content, /shadow_enabled = true/);
  assert.match(scene.content, /background_mode = 1/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'scene-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', rootScript: 'scripts/main_3d.gd', nodes,
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'scene-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits fog, glow, and tonemap environment settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'environment-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'environment-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'environment-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
      {
        name: 'Environment', type: 'WorldEnvironment',
        environment: {
          backgroundColor: [0.05, 0.07, 0.1], ambientColor: [0.8, 0.9, 1], ambientEnergy: 0.7,
          fogEnabled: true, fogLightColor: [0.7, 0.8, 0.9], fogLightEnergy: 0.8, fogSunScatter: 0.3,
          fogDensity: 0.01, fogHeight: 10, fogHeightDensity: 0.02, fogAerialPerspective: 0.5, fogSkyAffect: 0.7,
          glowEnabled: true, glowIntensity: 0.8, glowStrength: 1.2, glowBloom: 0.1, glowBlendMode: 'screen',
          tonemapMode: 'aces', tonemapExposure: 1.1, tonemapWhite: 0.9,
          adjustmentEnabled: true, adjustmentBrightness: 1.1, adjustmentContrast: 1.2, adjustmentSaturation: 0.9,
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), ['BoxMesh', 'Environment']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'environment-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="Environment" id="Environment_2"\]\nbackground_mode = 1\nbackground_color = Color\(0\.05, 0\.07, 0\.1, 1\)\nambient_light_source = 2\nambient_light_color = Color\(0\.8, 0\.9, 1, 1\)\nambient_light_energy = 0\.7\ntonemap_mode = 3\ntonemap_exposure = 1\.1\ntonemap_white = 0\.9\nglow_enabled = true\nglow_intensity = 0\.8\nglow_strength = 1\.2\nglow_bloom = 0\.1\nglow_blend_mode = 1\nfog_enabled = true\nfog_light_color = Color\(0\.7, 0\.8, 0\.9, 1\)\nfog_light_energy = 0\.8\nfog_sun_scatter = 0\.3\nfog_density = 0\.01\nfog_aerial_perspective = 0\.5\nfog_sky_affect = 0\.7\nfog_height = 10\nfog_height_density = 0\.02\nadjustment_enabled = true\nadjustment_brightness = 1\.1\nadjustment_contrast = 1\.2\nadjustment_saturation = 0\.9/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'environment-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits volumetric fog environment settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'volfog-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'volfog-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'volfog-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Environment', type: 'WorldEnvironment',
        environment: {
          backgroundColor: [0.1, 0.1, 0.15],
          volumetricFogEnabled: true, volumetricFogDensity: 0.02, volumetricFogAlbedo: [0.8, 0.9, 1],
          volumetricFogEmission: [0.1, 0.1, 0.2], volumetricFogEmissionEnergy: 0.5,
          volumetricFogLength: 32, volumetricFogTemporalReprojectionAmount: 0.8,
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'volfog-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /volumetric_fog_enabled = true\nvolumetric_fog_density = 0\.02\nvolumetric_fog_albedo = Color\(0\.8, 0\.9, 1, 1\)\nvolumetric_fog_emission = Color\(0\.1, 0\.1, 0\.2, 1\)\nvolumetric_fog_emission_energy = 0\.5\nvolumetric_fog_length = 32\nvolumetric_fog_temporal_reprojection_amount = 0\.8/);
}));

test('Godot structured 3D scene builder emits SSAO, SSIL, and SDFGI environment settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'ssao-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'ssao-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'ssao-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Environment', type: 'WorldEnvironment',
        environment: {
          backgroundColor: [0.1, 0.1, 0.15],
          ssaoEnabled: true, ssaoRadius: 1.5, ssaoIntensity: 1.2,
          ssilEnabled: true, ssilRadius: 2, ssilIntensity: 1.5,
          sdfgiEnabled: true, sdfgiEnergy: 1.5, sdfgiUseOcclusion: true, sdfgiBounceFeedback: 0.7, sdfgiCascades: 6,
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'ssao-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /ssao_enabled = true\nssao_radius = 1\.5\nssao_intensity = 1\.2\nssil_enabled = true\nssil_radius = 2\nssil_intensity = 1\.5\nsdfgi_enabled = true\nsdfgi_use_occlusion = true\nsdfgi_bounce_feedback = 0\.7\nsdfgi_cascades = 6\nsdfgi_energy = 1\.5/);
}));

test('Godot structured 3D scene builder emits PhysicsMaterial surface overrides', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'physmat-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'physmat-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'physmat-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Ball', type: 'RigidBody3D', position: [0, 2, 0], mass: 2, physicsMaterial: { friction: 0.8, bounce: 0.6, rough: true } },
      { name: 'Shape', type: 'CollisionShape3D', parent: 'Ball', shape: { kind: 'sphere', radius: 0.5 } },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'physmat-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="PhysicsMaterial" id="PhysicsMaterial_1"\]\nfriction = 0\.8\nrough = true\nbounce = 0\.6/);
  assert.match(scene.content, /\[node name="Ball" type="RigidBody3D" parent="\."\]?[\s\S]*physics_material_override = SubResource\("PhysicsMaterial_1"\)/);
}));

test('Godot structured 3D scene builder rejects invalid physics materials', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-physmat-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-physmat-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-physmat-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-physmat-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_physmat.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Ball', type: 'RigidBody3D', physicsMaterial: { friction: -1 } },
  ]), /friction of Ball must be a finite number between 0 and 16/);
  await assert.rejects(buildWithNodes([
    { name: 'Ball', type: 'RigidBody3D', physicsMaterial: { rough: 'yes' } },
  ]), /rough of Ball must be a boolean/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, physicsMaterial: { friction: 0.5 } },
  ]), /physicsMaterial is only supported on physics body nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-physmat-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_physmat.tscn'), false);
}));

test('Godot structured 3D scene builder emits a procedural sky background', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'sky-environment-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'sky-environment-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'sky-environment-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
      {
        name: 'Environment', type: 'WorldEnvironment',
        environment: {
          sky: {
            skyTopColor: [0.2, 0.4, 0.8], skyHorizonColor: [0.7, 0.8, 0.9], skyCurve: 0.15,
            groundBottomColor: [0.1, 0.1, 0.1], groundHorizonColor: [0.5, 0.5, 0.5], groundCurve: 0.1,
            sunAngleMax: 30, sunCurve: 0.05,
          },
          ambientEnergy: 0.6,
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), ['BoxMesh', 'ProceduralSkyMaterial', 'Sky', 'Environment']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'sky-environment-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="ProceduralSkyMaterial" id="ProceduralSkyMaterial_2"\]\nsky_top_color = Color\(0\.2, 0\.4, 0\.8, 1\)\nsky_horizon_color = Color\(0\.7, 0\.8, 0\.9, 1\)\nsky_curve = 0\.15\nground_bottom_color = Color\(0\.1, 0\.1, 0\.1, 1\)\nground_horizon_color = Color\(0\.5, 0\.5, 0\.5, 1\)\nground_curve = 0\.1\nsun_angle_max = 30\nsun_curve = 0\.05/);
  assert.match(scene.content, /\[sub_resource type="Sky" id="Sky_3"\]\nsky_material = SubResource\("ProceduralSkyMaterial_2"\)/);
  assert.match(scene.content, /\[sub_resource type="Environment" id="Environment_4"\]\nbackground_mode = 2\nsky = SubResource\("Sky_3"\)\nambient_light_source = 0\nambient_light_energy = 0\.6/);
  assert.doesNotMatch(scene.content, /background_color/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'sky-environment-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits CanvasLayer HUD controls', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'hud-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'hud-3d-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const sourcePath = path.join(workspace, 'logo.png');
  await writeFile(sourcePath, png);
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'hud-3d-game', ...await plan.gate('import'), sourcePath, targetPath: 'textures/logo.png',
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'hud-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
      { name: 'HUD', type: 'CanvasLayer' },
      { name: 'StatusPanel', type: 'Panel', parent: 'HUD', position: [16, 16], size: [220, 90] },
      { name: 'TitleLabel', type: 'Label', parent: 'HUD/StatusPanel', position: [8, 8], size: [100, 24], text: 'Health' },
      { name: 'HealthBar', type: 'ProgressBar', parent: 'HUD/StatusPanel', position: [8, 40], size: [204, 20], minValue: 0, maxValue: 100, value: 75, showPercentage: false },
      { name: 'PauseButton', type: 'Button', parent: 'HUD', anchorsPreset: 'topRight', position: [-116, 16], size: [100, 36], text: 'Pause' },
      { name: 'Logo', type: 'TextureRect', parent: 'HUD', anchorsPreset: 'center', position: [-100, -50], size: [200, 100], texture: 'textures/logo.png', expandMode: 'ignoreSize', stretchMode: 'keepAspectCentered' },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 9);
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['textures/logo.png']);
  assert.deepEqual(built.extResources.map((resource: any) => resource.type), ['Texture2D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'hud-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="HUD" type="CanvasLayer" parent="\."\]/);
  assert.match(scene.content, /\[node name="StatusPanel" type="Panel" parent="HUD"\]\noffset_left = 16\noffset_top = 16\noffset_right = 236\noffset_bottom = 106/);
  assert.match(scene.content, /\[node name="TitleLabel" type="Label" parent="HUD\/StatusPanel"\]\nlayout_mode = 0\noffset_left = 8\noffset_top = 8\noffset_right = 108\noffset_bottom = 32\ntext = "Health"/);
  assert.match(scene.content, /\[node name="HealthBar" type="ProgressBar" parent="HUD\/StatusPanel"\]\nlayout_mode = 0\noffset_left = 8\noffset_top = 40\noffset_right = 212\noffset_bottom = 60\nvalue = 75\nshow_percentage = false/);
  assert.match(scene.content, /\[node name="PauseButton" type="Button" parent="HUD"\]\nanchors_preset = 1\nanchor_left = 1\nanchor_right = 1\noffset_left = -116\noffset_top = 16\noffset_right = -16\noffset_bottom = 52\ntext = "Pause"/);
  assert.match(scene.content, /\[node name="Logo" type="TextureRect" parent="HUD"\]\nanchors_preset = 8\nanchor_left = 0\.5\nanchor_top = 0\.5\nanchor_right = 0\.5\nanchor_bottom = 0\.5\noffset_left = -100\noffset_top = -50\noffset_right = 100\noffset_bottom = 50\ntexture = ExtResource\("1_ext1"\)\nexpand_mode = 1\nstretch_mode = 5/);
  assert.doesNotMatch(scene.content, /anchors_preset = 0/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'hud-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid HUD control definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-hud-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-hud-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-hud-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-hud-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_hud.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Label', type: 'Label' },
  ]), /Control Label of type Label must be a child of a CanvasLayer or another Control/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Panel', type: 'Panel', parent: 'HUD', rotation: [0, 0, 0] },
  ]), /Node HUD\/Panel of type Panel does not support a 3D transform/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Panel', type: 'Panel', parent: 'HUD', text: 'Hi' },
  ]), /text is only supported on Label and Button nodes: HUD\/Panel/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Bar', type: 'ProgressBar', parent: 'HUD', minValue: 100, maxValue: 0, value: 50 },
  ]), /maxValue of HUD\/Bar must be greater than minValue/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Bar', type: 'ProgressBar', parent: 'HUD', minValue: 0, maxValue: 100, value: 150 },
  ]), /value of HUD\/Bar must be between minValue and maxValue/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Button', type: 'Button', parent: 'HUD', anchorsPreset: 'middle' },
  ]), /anchorsPreset of HUD\/Button must be one of: /);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Logo', type: 'TextureRect', parent: 'HUD' },
  ]), /TextureRect HUD\/Logo requires a texture/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Panel', type: 'Panel', parent: 'HUD', texture: 'textures/logo.png' },
  ]), /texture, expandMode, and stretchMode are only supported on TextureRect nodes: HUD\/Panel/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Logo', type: 'TextureRect', parent: 'HUD', texture: 'textures/logo.png', expandMode: 'wide' },
  ]), /expandMode of HUD\/Logo must be keepSize, ignoreSize, fitWidth, fitWidthProportional, fitHeight, or fitHeightProportional/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Logo', type: 'TextureRect', parent: 'HUD', texture: 'textures/logo.png', stretchMode: 'stretchy' },
  ]), /stretchMode of HUD\/Logo must be scale, tile, keep, keepCentered, keepAspect, keepAspectCentered, or keepAspectCovered/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Logo', type: 'TextureRect', parent: 'HUD', texture: '../logo.png' },
  ]), /Hidden folders, traversal and empty path segments are not allowed/);
  await assert.rejects(buildWithNodes([
    { name: 'HUD', type: 'CanvasLayer' },
    { name: 'Panel', type: 'Panel', parent: 'HUD' },
    { name: 'InnerLayer', type: 'CanvasLayer', parent: 'HUD/Panel' },
  ]), /CanvasLayer HUD\/Panel\/InnerLayer must be a child of a 3D node/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-hud-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_hud.tscn'), false);
}));

test('Godot structured 3D scene builder emits Decal projected textures', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'decal-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'decal-3d-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const sourcePath = path.join(workspace, 'logo.png');
  await writeFile(sourcePath, png);
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'decal-3d-game', ...await plan.gate('import'), sourcePath, targetPath: 'textures/logo.png',
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'decal-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Scorch', type: 'Decal', position: [0, 0.05, 0], decalTexture: 'textures/logo.png', decalSize: [1, 1, 0.1], modulate: [0.8, 0.8, 0.8, 1], normalFade: 0.2 },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['textures/logo.png']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'decal-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Scorch" type="Decal" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0\.05, 0\)\nsize = Vector3\(1, 1, 0\.1\)\ntexture_albedo = ExtResource\("1_ext1"\)\nmodulate = Color\(0\.8, 0\.8, 0\.8, 1\)\nnormal_fade = 0\.2/);
}));

test('Godot structured 3D scene builder rejects invalid Decal definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-decal-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-decal-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-decal-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-decal-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_decal.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Scorch', type: 'Decal' },
  ]), /Decal Scorch requires a decalTexture/);
  await assert.rejects(buildWithNodes([
    { name: 'Scorch', type: 'Decal', decalTexture: 'textures/logo.png', normalFade: 1.5 },
  ]), /normalFade of Scorch must be a finite number between 0 and 1/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, decalTexture: 'textures/logo.png' },
  ]), /decalTexture is only supported on Decal nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-decal-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_decal.tscn'), false);
}));

test('Godot structured 3D scene builder emits CSG shapes with materials', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'csg-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'csg-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'csg-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Block', type: 'CSGBox3D', csgSize: [2, 1, 1], material: { albedoColor: [0.2, 0.5, 0.8, 1] } },
      { name: 'Ball', type: 'CSGSphere3D', position: [3, 0.5, 0], csgRadius: 0.5, radialSegments: 24, rings: 12 },
      { name: 'Pillar', type: 'CSGCylinder3D', position: [-3, 1, 0], csgRadius: 0.3, csgHeight: 2, sides: 16 },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 5);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), ['StandardMaterial3D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'csg-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="StandardMaterial3D" id="StandardMaterial3D_1"\]\nalbedo_color = Color\(0\.2, 0\.5, 0\.8, 1\)/);
  assert.match(scene.content, /\[node name="Block" type="CSGBox3D" parent="\."\]?\nsize = Vector3\(2, 1, 1\)\nmaterial = SubResource\("StandardMaterial3D_1"\)/);
  assert.match(scene.content, /\[node name="Ball" type="CSGSphere3D" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 3, 0\.5, 0\)\nradial_segments = 24\nrings = 12/);
  assert.match(scene.content, /\[node name="Pillar" type="CSGCylinder3D" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, -3, 1, 0\)\nradius = 0\.3\nsides = 16/);
  assert.doesNotMatch(scene.content, /height = 2/);
}));

test('Godot structured 3D scene builder rejects invalid CSG definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-csg-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-csg-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-csg-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-csg-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_csg.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Block', type: 'CSGBox3D', csgRadius: 1 },
  ]), /csgRadius is only supported on CSGSphere3D and CSGCylinder3D nodes: Block/);
  await assert.rejects(buildWithNodes([
    { name: 'Ball', type: 'CSGSphere3D', csgHeight: 2 },
  ]), /csgHeight is only supported on CSGCylinder3D nodes: Ball/);
  await assert.rejects(buildWithNodes([
    { name: 'Ball', type: 'CSGSphere3D', radialSegments: 2 },
  ]), /radialSegments of Ball must be an integer between 3 and 1024/);
  await assert.rejects(buildWithNodes([
    { name: 'Pillar', type: 'CSGCylinder3D', sides: 2 },
  ]), /sides of Pillar must be an integer between 3 and 1024/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, csgSize: [1, 1, 1] },
  ]), /csgSize is only supported on CSGBox3D nodes: Box/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, material: { albedoColor: [1, 0, 0, 1] }, csgSize: [1, 1, 1] },
  ]), /csgSize is only supported on CSGBox3D nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-csg-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_csg.tscn'), false);
}));

test('Godot structured 3D scene builder emits Sprite3D billboarded textures', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'sprite3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'sprite3d-3d-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const sourcePath = path.join(workspace, 'logo.png');
  await writeFile(sourcePath, png);
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'sprite3d-3d-game', ...await plan.gate('import'), sourcePath, targetPath: 'textures/logo.png',
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'sprite3d-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Pickup', type: 'Sprite3D', position: [1, 1, 0], texture: 'textures/logo.png', billboard: 'enabled', shaded: true, alphaCut: 'discard' },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['textures/logo.png']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'sprite3d-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Pickup" type="Sprite3D" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0\)\nbillboard = 1\nshaded = true\nalpha_cut = 1\ntexture = ExtResource\("1_ext1"\)/);
  assert.doesNotMatch(scene.content, /pixel_size/);
  assert.doesNotMatch(scene.content, /double_sided/);
}));

test('Godot structured 3D scene builder rejects invalid Sprite3D definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-sprite3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-sprite3d-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-sprite3d-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-sprite3d-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_sprite3d.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Pickup', type: 'Sprite3D' },
  ]), /Sprite3D Pickup requires a texture/);
  await assert.rejects(buildWithNodes([
    { name: 'Pickup', type: 'Sprite3D', texture: 'textures/logo.png', alphaCut: 'cutout' },
  ]), /alphaCut of Pickup must be disabled, discard, or opacity/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, shaded: true },
  ]), /shaded is only supported on Sprite3D nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-sprite3d-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_sprite3d.tscn'), false);
}));

test('Godot structured 3D scene builder emits Label3D world-space text', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'label3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'label3d-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'label3d-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Sign', type: 'Label3D', position: [0, 2, 0], text: 'Welcome', fontSize: 64, pixelSize: 0.01, billboard: 'enabled', noDepthTest: true, modulate: [1, 0.9, 0.2, 1], outlineSize: 8, horizontalAlignment: 'center' },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'label3d-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Sign" type="Label3D" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0\)\npixel_size = 0\.01\nbillboard = 1\nno_depth_test = true\nmodulate = Color\(1, 0\.9, 0\.2, 1\)\ntext = "Welcome"\nfont_size = 64\noutline_size = 8/);
  assert.doesNotMatch(scene.content, /horizontal_alignment/);
}));

test('Godot structured 3D scene builder rejects invalid Label3D definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-label3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-label3d-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-label3d-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-label3d-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_label3d.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Sign', type: 'Label3D' },
  ]), /Label3D Sign requires text/);
  await assert.rejects(buildWithNodes([
    { name: 'Sign', type: 'Label3D', text: 'Hi', billboard: 'spinning' },
  ]), /billboard of Sign must be disabled, enabled, fixedY, or particles/);
  await assert.rejects(buildWithNodes([
    { name: 'Sign', type: 'Label3D', text: 'Hi', horizontalAlignment: 'justified' },
  ]), /horizontalAlignment of Sign must be left, center, right, or fill/);
  await assert.rejects(buildWithNodes([
    { name: 'Sign', type: 'Label3D', text: 'Hi', fontSize: 0 },
  ]), /fontSize of Sign must be an integer between 1 and 4096/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, fontSize: 32 },
  ]), /fontSize is only supported on Label3D nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-label3d-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_label3d.tscn'), false);
}));

test('Godot structured 3D scene builder emits GPUParticles3D emitters with a process material', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'particles-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'particles-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'particles-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Sparks', type: 'GPUParticles3D', position: [0, 1, 0], particles: {
        amount: 64, lifetime: 1.5, explosiveness: 0.2, randomness: 0.1, oneShot: false, emitting: true,
        visibilityAabb: [-2, -2, -2, 4, 4, 4],
        processMaterial: { emissionShape: 'sphere', emissionSphereRadius: 0.5, direction: [0, 1, 0], spread: 30, gravity: [0, -9.8, 0], initialVelocityMin: 2, initialVelocityMax: 4, scaleMin: 0.05, scaleMax: 0.15, color: [1, 0.6, 0.2, 1] },
        drawPassMesh: { kind: 'quad', size: [0.1, 0.1] },
      } },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), ['ParticleProcessMaterial', 'QuadMesh']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'particles-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="ParticleProcessMaterial" id="ParticleProcessMaterial_1"\]\nemission_shape = 1\nemission_sphere_radius = 0\.5\ndirection = Vector3\(0, 1, 0\)\nspread = 30\ninitial_velocity_min = 2\ninitial_velocity_max = 4\nscale_min = 0\.05\nscale_max = 0\.15\ncolor = Color\(1, 0\.6, 0\.2, 1\)/);
  assert.match(scene.content, /\[sub_resource type="QuadMesh" id="QuadMesh_2"\]\nsize = Vector2\(0\.1, 0\.1\)/);
  assert.match(scene.content, /\[node name="Sparks" type="GPUParticles3D" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0\)\namount = 64\nlifetime = 1\.5\nexplosiveness = 0\.2\nrandomness = 0\.1\nvisibility_aabb = AABB\(-2, -2, -2, 4, 4, 4\)\nprocess_material = SubResource\("ParticleProcessMaterial_1"\)\ndraw_pass_1 = SubResource\("QuadMesh_2"\)/);
}));

test('Godot structured 3D scene builder rejects invalid particle definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-particles-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-particles-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-particles-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-particles-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_particles.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  const baseMaterial = { emissionShape: 'sphere', emissionSphereRadius: 0.5 };
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { amount: 64 } },
  ]), /particles of Sparks requires a processMaterial/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: baseMaterial } },
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, particles: { processMaterial: baseMaterial } },
  ]), /particles is only supported on GPUParticles3D nodes: Box/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { amount: 0, processMaterial: baseMaterial } },
  ]), /amount of Sparks must be an integer between 1 and 100000/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: { emissionShape: 'sphere' } } },
  ]), /emissionSphereRadius of Sparks is required for the sphere emission shape/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: { emissionShape: 'box' } } },
  ]), /emissionBoxExtents of Sparks is required for the box emission shape/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: { emissionShape: 'cone' } } },
  ]), /emissionShape of Sparks must be point, sphere, or box/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: { ...baseMaterial, initialVelocityMin: 4, initialVelocityMax: 2 } } },
  ]), /initialVelocityMax of Sparks must be at least initialVelocityMin/);
  await assert.rejects(buildWithNodes([
    { name: 'Sparks', type: 'GPUParticles3D', particles: { processMaterial: { ...baseMaterial, scaleMin: 0.2, scaleMax: 0.1 } } },
  ]), /scaleMax of Sparks must be at least scaleMin/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-particles-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_particles.tscn'), false);
}));

test('Godot structured 3D scene builder emits orthogonal cameras with size', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'camera-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'camera-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'camera-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] } },
      { name: 'OrthoCamera', type: 'Camera3D', position: [0, 3, 6], projection: 'orthogonal', size: 8, current: true, near: 0.1, far: 100 },
      { name: 'PerspCamera', type: 'Camera3D', position: [0, 3, 6], fov: 70, near: 0.1, far: 200 },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'camera-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="OrthoCamera" type="Camera3D" parent="\."\][\s\S]*?current = true\nprojection = 1\nsize = 8\nnear = 0\.1\nfar = 100/);
  assert.match(scene.content, /\[node name="PerspCamera" type="Camera3D" parent="\."\][\s\S]*?fov = 70\nnear = 0\.1\nfar = 200/);
  assert.doesNotMatch(scene.content, /projection = 0/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'camera-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits a control size and an orthogonal camera size in one scene', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'mixed-size-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'mixed-size-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'mixed-size-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'HUD', type: 'CanvasLayer' },
      { name: 'StatusPanel', type: 'Panel', parent: 'HUD', position: [16, 16], size: [220, 90] },
      { name: 'OrthoCamera', type: 'Camera3D', position: [0, 3, 6], projection: 'orthogonal', size: 8, current: true, near: 0.1, far: 100 },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'mixed-size-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="StatusPanel" type="Panel" parent="HUD"\]\noffset_left = 16\noffset_top = 16\noffset_right = 236\noffset_bottom = 106/);
  assert.match(scene.content, /\[node name="OrthoCamera" type="Camera3D" parent="\."\][\s\S]*?current = true\nprojection = 1\nsize = 8\nnear = 0\.1\nfar = 100/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'mixed-size-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects mismatched camera projection settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-camera-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-camera-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-camera-3d-game' }, workspace) as any;
  const buildWithCamera = async (camera: Record<string, unknown>) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-camera-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_camera.tscn', rootName: 'Level', rootType: 'Node3D',
    nodes: [{ name: 'Camera', type: 'Camera3D', ...camera }],
  }, workspace);
  await assert.rejects(buildWithCamera({ projection: 'frustum' }), /projection of Camera must be perspective or orthogonal/);
  await assert.rejects(buildWithCamera({ projection: 'orthogonal', fov: 70 }), /fov of Camera requires projection perspective/);
  await assert.rejects(buildWithCamera({ size: 8 }), /size of Camera requires projection orthogonal/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-camera-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_camera.tscn'), false);
}));

test('Godot structured 3D scene builder rejects conflicting sky and ambient settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-sky-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-sky-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-sky-3d-game' }, workspace) as any;
  const buildWithEnvironment = async (environment: Record<string, unknown>) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-sky-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_sky.tscn', rootName: 'Level', rootType: 'Node3D',
    nodes: [{ name: 'Environment', type: 'WorldEnvironment', environment }],
  }, workspace);
  await assert.rejects(buildWithEnvironment({ sky: {}, backgroundColor: [0, 0, 0] }), /environment backgroundColor of Environment conflicts with sky/);
  await assert.rejects(buildWithEnvironment({ sky: {}, ambientColor: [1, 1, 1] }), /environment ambientColor of Environment requires ambientLightSource color/);
  await assert.rejects(buildWithEnvironment({ sky: {}, ambientLightSource: 'sky' }), /environment ambientLightSource of Environment must be background, disabled, or color/);
  await assert.rejects(buildWithEnvironment({ sky: { sunAngleMax: 200 } }), /environment sky sunAngleMax of Environment must be a finite number between 0 and 180/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-sky-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_sky.tscn'), false);
}));

test('Godot structured 3D scene builder rejects fog and glow settings without their enable flags', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-environment-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-environment-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-environment-3d-game' }, workspace) as any;
  const buildWithEnvironment = async (environment: Record<string, unknown>) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-environment-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_environment.tscn', rootName: 'Level', rootType: 'Node3D',
    nodes: [{ name: 'Environment', type: 'WorldEnvironment', environment }],
  }, workspace);
  await assert.rejects(buildWithEnvironment({ fogDensity: 0.02 }), /environment fog settings of Environment require fogEnabled/);
  await assert.rejects(buildWithEnvironment({ glowIntensity: 1 }), /environment glow settings of Environment require glowEnabled/);
  await assert.rejects(buildWithEnvironment({ adjustmentBrightness: 1.1 }), /environment adjustment settings of Environment require adjustmentEnabled/);
  await assert.rejects(buildWithEnvironment({ volumetricFogDensity: 0.02 }), /environment volumetric fog settings of Environment require volumetricFogEnabled/);
  await assert.rejects(buildWithEnvironment({ ssaoRadius: 1.5 }), /environment SSAO settings of Environment require ssaoEnabled/);
  await assert.rejects(buildWithEnvironment({ ssilRadius: 2 }), /environment SSIL settings of Environment require ssilEnabled/);
  await assert.rejects(buildWithEnvironment({ sdfgiEnergy: 1.5 }), /environment SDFGI settings of Environment require sdfgiEnabled/);
  await assert.rejects(buildWithEnvironment({ fogEnabled: true, tonemapMode: 'vivid' }), /environment tonemapMode of Environment must be linear, reinhard, filmic, aces, or agx/);
  await assert.rejects(buildWithEnvironment({ glowEnabled: true, glowBlendMode: 'neon' }), /environment glowBlendMode of Environment must be additive, screen, softlight, replace, or mix/);
  await assert.rejects(buildWithEnvironment({ fogEnabled: true, fogDensity: 2 }), /environment fogDensity of Environment must be a finite number between 0 and 1/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-environment-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_environment.tscn'), false);
}));

test('Godot structured 3D scene builder emits AnimationPlayer libraries with position, rotation, and scale tracks', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-3d-game', ...plan.createGate }, workspace);
  const nodes = [
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, material: { albedoColor: [0.8, 0.3, 0.2], roughness: 0.5 } },
    {
      name: 'Anim', type: 'AnimationPlayer', autoplay: 'bounce',
      animations: [
        {
          name: 'bounce', length: 1, loopMode: 'linear',
          tracks: [
            { type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }, { time: 0.5, value: [0, 2, 0], transition: 0.25 }, { time: 1, value: [0, 1, 0] }] },
            { type: 'rotation', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0, 1] }, { time: 1, value: [0, 0.7071, 0, 0.7071] }] },
            { type: 'scale', nodePath: 'Box', keys: [{ time: 0, value: [1, 1, 1] }, { time: 0.5, value: [1.2, 0.8, 1.2] }, { time: 1, value: [1, 1, 1] }] },
          ],
        },
        {
          name: 'slide', length: 2.5, loopMode: 'pingpong',
          tracks: [{ type: 'position', nodePath: '', keys: [{ time: 0, value: [0, 0, 0] }, { time: 2.5, value: [3, 0, 0] }] }],
        },
      ],
    },
  ];
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 3);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), [
    'BoxMesh', 'StandardMaterial3D', 'Animation', 'Animation', 'AnimationLibrary',
  ]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'animation-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="Animation" id="Animation_3"\]\nresource_name = "bounce"\nloop_mode = 1\ntracks\/0\/type = "position_3d"/);
  assert.match(scene.content, /tracks\/0\/path = NodePath\("Box:position"\)/);
  assert.match(scene.content, /tracks\/0\/keys = PackedFloat32Array\(0, 1, 0, 1, 0, 0\.5, 0\.25, 0, 2, 0, 1, 1, 0, 1, 0\)/);
  assert.match(scene.content, /tracks\/1\/type = "rotation_3d"/);
  assert.match(scene.content, /tracks\/1\/keys = PackedFloat32Array\(0, 1, 0, 0, 0, 1, 1, 1, 0, 0\.7071, 0, 0\.7071\)/);
  assert.match(scene.content, /\[sub_resource type="Animation" id="Animation_4"\]\nresource_name = "slide"\nlength = 2\.5\nloop_mode = 2/);
  assert.match(scene.content, /tracks\/0\/path = NodePath\("\.:position"\)/);
  assert.match(scene.content, /\[sub_resource type="AnimationLibrary" id="AnimationLibrary_5"\]\n_data = \{\n&"bounce": SubResource\("Animation_3"\),\n&"slide": SubResource\("Animation_4"\)\n\}/);
  assert.match(scene.content, /\[node name="Anim" type="AnimationPlayer" parent="\."\]\nlibraries\/ = SubResource\("AnimationLibrary_5"\)\nautoplay = &"bounce"/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'animation-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid AnimationPlayer definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-invalid-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-invalid-game', ...plan.createGate }, workspace);
  const build = async (nodes: unknown[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-invalid-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace);
  const box = { name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] } };
  const player = (animations: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'Anim', type: 'AnimationPlayer', animations, ...extra,
  });
  await assert.rejects(
    build([box, player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] }], { autoplay: 'missing' })]),
    /autoplay of Anim must name one of its animations/,
  );
  await assert.rejects(
    build([{ ...box, animations: [{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] }] }]),
    /animations is only supported on AnimationPlayer nodes/,
  );
  await assert.rejects(
    build([box, player([
      { name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] },
      { name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] },
    ])]),
    /Duplicate animation name bounce/,
  );
  await assert.rejects(
    build([box, player([{ name: 'spin', length: 1, tracks: [{ type: 'rotation', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0, 0.5] }] }] }])]),
    /must be a unit quaternion/,
  );
  await assert.rejects(
    build([box, player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0.5, value: [0, 0, 0] }, { time: 0.5, value: [0, 1, 0] }] }] }])]),
    /must have strictly increasing times/,
  );
  await assert.rejects(
    build([box, player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 1.5, value: [0, 0, 0] }] }] }])]),
    /must be a finite number between 0 and 1/,
  );
  await assert.rejects(
    build([box, player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Missing', keys: [{ time: 0, value: [0, 0, 0] }] }] }])]),
    /must be declared before the AnimationPlayer/,
  );
  await assert.rejects(
    build([box, player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Anim', keys: [{ time: 0, value: [0, 0, 0] }] }] }])]),
    /cannot target the AnimationPlayer itself/,
  );
  await assert.rejects(
    build([player([{ name: 'bounce', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] }]), box]),
    /must be declared before the AnimationPlayer/,
  );
}));

test('Godot structured 3D scene builder emits AnimationTree state machines over an AnimationPlayer library', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-tree-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-tree-3d-game', ...plan.createGate }, workspace);
  const nodes = [
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, material: { albedoColor: [0.8, 0.3, 0.2], roughness: 0.5 } },
    {
      name: 'AnimPlayer', type: 'AnimationPlayer',
      animations: [
        { name: 'idle', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }] }] },
        { name: 'walk', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }, { time: 1, value: [2, 1, 0] }] }] },
      ],
    },
    {
      name: 'AnimTree', type: 'AnimationTree', animPlayer: 'AnimPlayer',
      stateMachine: {
        states: [
          { name: 'idle', animation: 'idle' },
          { name: 'walk', animation: 'walk', position: [180, 0] },
        ],
        transitions: [
          { from: 'Start', to: 'idle' },
          { from: 'idle', to: 'walk', xfadeTime: 0.2, advanceMode: 'auto', advanceCondition: 'walk', switchMode: 'sync', priority: 2 },
        ],
        conditions: { walk: false },
      },
    },
  ];
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-tree-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 4);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), [
    'BoxMesh', 'StandardMaterial3D', 'Animation', 'Animation', 'AnimationLibrary',
    'AnimationNodeAnimation', 'AnimationNodeAnimation',
    'AnimationNodeStateMachineTransition', 'AnimationNodeStateMachineTransition',
    'AnimationNodeStateMachine',
  ]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'animation-tree-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="AnimationNodeAnimation" id="AnimationNodeAnimation_6"\]\nanimation = &"idle"/);
  assert.match(scene.content, /\[sub_resource type="AnimationNodeStateMachineTransition" id="AnimationNodeStateMachineTransition_8"\]\nadvance_mode = 2/);
  assert.match(scene.content, /\[sub_resource type="AnimationNodeStateMachineTransition" id="AnimationNodeStateMachineTransition_9"\]\nxfade_time = 0\.2\nadvance_mode = 2\nadvance_condition = &"walk"\nswitch_mode = 1\npriority = 2/);
  assert.match(scene.content, /\[sub_resource type="AnimationNodeStateMachine" id="AnimationNodeStateMachine_10"\]\nstates\/idle\/node = SubResource\("AnimationNodeAnimation_6"\)\nstates\/idle\/position = Vector2\(0, 0\)\nstates\/walk\/node = SubResource\("AnimationNodeAnimation_7"\)\nstates\/walk\/position = Vector2\(180, 0\)\ntransitions = \["Start", "idle", SubResource\("AnimationNodeStateMachineTransition_8"\), "idle", "walk", SubResource\("AnimationNodeStateMachineTransition_9"\)\]/);
  assert.match(scene.content, /\[node name="AnimTree" type="AnimationTree" parent="\."\]\ntree_root = SubResource\("AnimationNodeStateMachine_10"\)\nanim_player = NodePath\("\.\.\/AnimPlayer"\)\nparameters\/conditions\/walk = false/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-tree-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'animation-tree-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid AnimationTree definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-tree-invalid-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-tree-invalid-game', ...plan.createGate }, workspace);
  const build = async (nodes: unknown[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-tree-invalid-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace);
  const box = { name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] } };
  const player = {
    name: 'AnimPlayer', type: 'AnimationPlayer',
    animations: [
      { name: 'idle', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] },
      { name: 'walk', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [1, 0, 0] }] }] },
    ],
  };
  const tree = (stateMachine: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'AnimTree', type: 'AnimationTree', animPlayer: 'AnimPlayer', stateMachine, ...extra,
  });
  const validMachine = {
    states: [{ name: 'idle', animation: 'idle' }, { name: 'walk', animation: 'walk' }],
    transitions: [
      { from: 'Start', to: 'idle' },
      { from: 'idle', to: 'walk', advanceMode: 'auto', advanceCondition: 'walk' },
    ],
  };
  await assert.rejects(
    build([box, player, tree(validMachine, { animPlayer: 'Box' })]),
    /must be an AnimationPlayer declared before the AnimationTree/,
  );
  await assert.rejects(
    build([box, tree(validMachine), player]),
    /must be an AnimationPlayer declared before the AnimationTree/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, states: [{ name: 'idle', animation: 'idle' }, { name: 'walk', animation: 'missing' }] })]),
    /is not in the AnimationPlayer AnimPlayer library/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'idle', to: 'walk' }] })]),
    /requires exactly one transition from Start/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'Start', to: 'idle' }, { from: 'Start', to: 'walk' }, { from: 'idle', to: 'walk' }] })]),
    /requires exactly one transition from Start/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'Start', to: 'idle' }, { from: 'missing', to: 'walk' }] })]),
    /starts from unknown state missing/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'Start', to: 'idle' }, { from: 'idle', to: 'missing' }] })]),
    /ends at unknown state missing/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'Start', to: 'idle' }, { from: 'idle', to: 'idle' }] })]),
    /cannot start and end at idle/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, transitions: [{ from: 'Start', to: 'idle' }, { from: 'idle', to: 'walk' }, { from: 'idle', to: 'walk' }] })]),
    /Duplicate transition idle -> walk/,
  );
  await assert.rejects(
    build([box, player, tree({ ...validMachine, states: [{ name: 'Start', animation: 'idle' }] })]),
    /State name Start is reserved/,
  );
  await assert.rejects(
    build([{ ...box, animPlayer: 'AnimPlayer', stateMachine: validMachine }]),
    /animPlayer is only supported on AnimationTree nodes/,
  );
}));

test('Godot structured 3D scene builder emits navigation regions and agents', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'navigation-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'navigation-3d-game', ...plan.createGate }, workspace);
  const nodes = [
    { name: 'Ground', type: 'MeshInstance3D', position: [0, -0.5, 0], mesh: { kind: 'box', size: [10, 1, 10] }, material: { albedoColor: [0.2, 0.25, 0.3] } },
    {
      name: 'NavRegion', type: 'NavigationRegion3D',
      navigationMesh: {
        vertices: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]],
        polygons: [[0, 2, 1], [0, 3, 2]],
      },
      useEdgeConnections: false, navigationLayers: 3, enterCost: 1, travelCost: 2,
    },
    { name: 'NPC', type: 'CharacterBody3D', position: [1, 0, 1] },
    {
      name: 'Agent', type: 'NavigationAgent3D', parent: 'NPC',
      radius: 0.5, height: 1.8, pathDesiredDistance: 0.5, targetDesiredDistance: 0.5,
      pathMaxDistance: 100, maxSpeed: 4, navigationLayers: 1, avoidanceEnabled: true, targetPosition: [9, 0, 9],
    },
  ];
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'navigation-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 5);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), [
    'BoxMesh', 'StandardMaterial3D', 'NavigationMesh',
  ]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'navigation-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="NavigationMesh" id="NavigationMesh_3"\]\nvertices = PackedVector3Array\(0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10\)\npolygons = \[PackedInt32Array\(0, 2, 1\), PackedInt32Array\(0, 3, 2\)\]/);
  assert.match(scene.content, /\[node name="NavRegion" type="NavigationRegion3D" parent="\."\]\nnavigation_mesh = SubResource\("NavigationMesh_3"\)\nuse_edge_connections = false\nnavigation_layers = 3\nenter_cost = 1\ntravel_cost = 2/);
  assert.match(scene.content, /\[node name="Agent" type="NavigationAgent3D" parent="NPC"\]\nradius = 0\.5\nheight = 1\.8\npath_desired_distance = 0\.5\ntarget_desired_distance = 0\.5\npath_max_distance = 100\nmax_speed = 4\nnavigation_layers = 1\navoidance_enabled = true\ntarget_position = Vector3\(9, 0, 9\)/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'navigation-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'navigation-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid navigation definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'navigation-invalid-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'navigation-invalid-game', ...plan.createGate }, workspace);
  const build = async (nodes: unknown[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'navigation-invalid-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace);
  const quadMesh = {
    vertices: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]],
    polygons: [[0, 2, 1], [0, 3, 2]],
  };
  const region = { name: 'NavRegion', type: 'NavigationRegion3D', navigationMesh: quadMesh };
  const npc = { name: 'NPC', type: 'CharacterBody3D', position: [1, 0, 1] };
  const agent = { name: 'Agent', type: 'NavigationAgent3D', parent: 'NPC', targetPosition: [9, 0, 9] };
  const player = {
    name: 'AnimPlayer', type: 'AnimationPlayer',
    animations: [{ name: 'idle', length: 1, tracks: [{ type: 'position', nodePath: 'NPC', keys: [{ time: 0, value: [0, 0, 0] }] }] }],
  };
  await assert.rejects(
    build([{ name: 'NavRegion', type: 'NavigationRegion3D' }]),
    /navigationMesh of NavRegion must be an object/,
  );
  await assert.rejects(
    build([{ ...region, navigationMesh: { ...quadMesh, polygons: [[0, 1, 2], [0, 3, 2]] } }]),
    /must wind so its normal faces up/,
  );
  await assert.rejects(
    build([{ ...region, navigationMesh: { ...quadMesh, polygons: [[0, 2, 9]] } }]),
    /references missing vertex 9/,
  );
  await assert.rejects(
    build([npc, player, { ...agent, parent: 'AnimPlayer' }]),
    /must be a child of a Node3D node/,
  );
  await assert.rejects(
    build([{ name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, radius: 0.5 }]),
    /radius is only supported on NavigationAgent3D nodes/,
  );
  await assert.rejects(
    build([{ name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, navigationMesh: quadMesh }]),
    /navigationMesh is only supported on NavigationRegion3D nodes/,
  );
  await assert.rejects(
    build([{ name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, enabled: false }]),
    /enabled is only supported on NavigationRegion3D nodes/,
  );
  await assert.rejects(
    build([{ name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, navigationLayers: 2 }]),
    /navigationLayers is only supported on NavigationRegion3D and NavigationAgent3D nodes/,
  );
}));

test('Godot structured 3D scene builder emits AnimationTree blend trees with 1D blend spaces', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-blend-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-blend-3d-game', ...plan.createGate }, workspace);
  const nodes = [
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, material: { albedoColor: [0.8, 0.3, 0.2], roughness: 0.5 } },
    {
      name: 'AnimPlayer', type: 'AnimationPlayer',
      animations: [
        { name: 'idle', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }] }] },
        { name: 'walk', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }, { time: 1, value: [2, 1, 0] }] }] },
        { name: 'run', length: 1, loopMode: 'linear', tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 1, 0] }, { time: 1, value: [4, 1, 0] }] }] },
      ],
    },
    {
      name: 'AnimTree', type: 'AnimationTree', animPlayer: 'AnimPlayer',
      blendTree: {
        nodes: [
          { name: 'idle', animation: 'idle' },
          { name: 'walk', animation: 'walk' },
          { name: 'run', animation: 'run' },
          {
            name: 'speed', blendSpace: {
              min: 0, max: 1, blendPosition: 0.5,
              points: [
                { node: 'idle', position: 0 },
                { node: 'walk', position: 0.5 },
                { node: 'run', position: 1 },
              ],
            },
          },
        ],
        connections: [{ input: 'output', inputIndex: 0, output: 'speed' }],
      },
    },
  ];
  const buildGate = await plan.gate('build');
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-blend-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(built.scenePath, 'main.tscn');
  assert.equal(built.nodeCount, 4);
  assert.deepEqual(built.subResources.map((resource: any) => resource.type), [
    'BoxMesh', 'StandardMaterial3D', 'Animation', 'Animation', 'Animation', 'AnimationLibrary',
    'AnimationNodeAnimation', 'AnimationNodeAnimation', 'AnimationNodeAnimation',
    'AnimationNodeBlendSpace1D', 'AnimationNodeBlendTree',
  ]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'animation-blend-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="AnimationNodeBlendSpace1D" id="AnimationNodeBlendSpace1D_10"\]\nmin_space = 0\nblend_point_0\/node = SubResource\("AnimationNodeAnimation_7"\)\nblend_point_0\/pos = 0\nblend_point_0\/name = &"0"\nblend_point_1\/node = SubResource\("AnimationNodeAnimation_8"\)\nblend_point_1\/pos = 0\.5\nblend_point_1\/name = &"1"\nblend_point_2\/node = SubResource\("AnimationNodeAnimation_9"\)\nblend_point_2\/pos = 1\nblend_point_2\/name = &"2"/);
  assert.match(scene.content, /\[sub_resource type="AnimationNodeBlendTree" id="AnimationNodeBlendTree_11"\]\nnodes\/idle\/node = SubResource\("AnimationNodeAnimation_7"\)\nnodes\/idle\/position = Vector2\(0, 0\)\nnodes\/walk\/node = SubResource\("AnimationNodeAnimation_8"\)\nnodes\/walk\/position = Vector2\(180, 0\)\nnodes\/run\/node = SubResource\("AnimationNodeAnimation_9"\)\nnodes\/run\/position = Vector2\(360, 0\)\nnodes\/speed\/node = SubResource\("AnimationNodeBlendSpace1D_10"\)\nnodes\/speed\/position = Vector2\(540, 0\)\nnode_connections = \[&"output", 0, &"speed"\]/);
  assert.match(scene.content, /\[node name="AnimTree" type="AnimationTree" parent="\."\]\ntree_root = SubResource\("AnimationNodeBlendTree_11"\)\nanim_player = NodePath\("\.\.\/AnimPlayer"\)\nparameters\/speed\/blend_position = 0\.5/);

  const replayed = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-blend-3d-game', ...buildGate,
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.revision, built.revision);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'animation-blend-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid AnimationTree blend trees', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'animation-blend-invalid-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'animation-blend-invalid-game', ...plan.createGate }, workspace);
  const build = async (nodes: unknown[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'animation-blend-invalid-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D', nodes,
  }, workspace);
  const box = { name: 'Box', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] } };
  const player = {
    name: 'AnimPlayer', type: 'AnimationPlayer',
    animations: [
      { name: 'idle', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }] }] },
      { name: 'walk', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [1, 0, 0] }] }] },
      { name: 'run', length: 1, tracks: [{ type: 'position', nodePath: 'Box', keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [2, 0, 0] }] }] },
    ],
  };
  const blendTree = (nodes: unknown, connections: unknown = [{ input: 'output', inputIndex: 0, output: 'speed' }]) => ({
    nodes, connections,
  });
  const validNodes = [
    { name: 'idle', animation: 'idle' },
    { name: 'walk', animation: 'walk' },
    { name: 'run', animation: 'run' },
    {
      name: 'speed', blendSpace: {
        min: 0, max: 1,
        points: [{ node: 'idle', position: 0 }, { node: 'walk', position: 0.5 }, { node: 'run', position: 1 }],
      },
    },
  ];
  const tree = (blendTreeValue: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'AnimTree', type: 'AnimationTree', animPlayer: 'AnimPlayer', blendTree: blendTreeValue, ...extra,
  });
  const stateMachine = {
    states: [{ name: 'idle', animation: 'idle' }],
    transitions: [{ from: 'Start', to: 'idle' }],
  };
  await assert.rejects(
    build([box, player, tree(blendTree(validNodes), { stateMachine })]),
    /requires exactly one of stateMachine or blendTree/,
  );
  await assert.rejects(
    build([box, player, { name: 'AnimTree', type: 'AnimationTree', animPlayer: 'AnimPlayer' }]),
    /requires exactly one of stateMachine or blendTree/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([
      { name: 'idle', animation: 'idle' },
      { name: 'walk', animation: 'walk' },
      { name: 'speed', blendSpace: { points: [{ node: 'speed', position: 0 }, { node: 'walk', position: 1 }] } },
    ]))]),
    /must name an animation node in the blend tree/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([
      { name: 'idle', animation: 'idle' },
      { name: 'walk', animation: 'walk' },
      { name: 'speed', blendSpace: { points: [{ node: 'missing', position: 0 }, { node: 'walk', position: 1 }] } },
    ]))]),
    /must name an animation node in the blend tree/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([
      { name: 'idle', animation: 'idle' },
      { name: 'walk', animation: 'walk' },
      { name: 'speed', blendSpace: { points: [{ node: 'walk', position: 0.5 }, { node: 'idle', position: 0.5 }] } },
    ]))]),
    /must have strictly increasing positions/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([
      { name: 'idle', animation: 'idle' },
      { name: 'walk', animation: 'walk' },
      { name: 'speed', blendSpace: { min: 0, max: 1, points: [{ node: 'idle', position: -1 }, { node: 'walk', position: 1 }] } },
    ]))]),
    /must be within the blend space range/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree(validNodes, [{ input: 'speed', inputIndex: 0, output: 'idle' }]))]),
    /must target the output/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree(validNodes, [{ input: 'output', inputIndex: 1, output: 'speed' }]))]),
    /must use inputIndex 0/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([
      { name: 'idle', animation: 'idle' },
      { name: 'idle', animation: 'walk' },
    ]))]),
    /Duplicate blend tree node name idle/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([{ name: 'speed', blendSpace: { points: [{ node: 'idle', position: 0 }, { node: 'walk', position: 1 }] } }]))]),
    /must name an animation node in the blend tree/,
  );
  await assert.rejects(
    build([box, player, tree(blendTree([{ name: 'plain' }]))]),
    /requires exactly one of animation or blendSpace/,
  );
  await assert.rejects(
    build([{ ...box, blendTree: blendTree(validNodes) }]),
    /blendTree is only supported on AnimationTree nodes/,
  );
}));

test('Godot structured 3D scene builder emits textured materials with normal, emission, and UV settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'material-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'material-3d-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  for (const [source, target] of [['ground.png', 'textures/ground.png'], ['ground_normal.png', 'textures/ground_normal.png']] as const) {
    const sourcePath = path.join(workspace, source);
    await writeFile(sourcePath, png);
    await dispatchGodotTool('motion_godot_import_asset', {
      id: 'material-3d-game', ...await plan.gate('import'), sourcePath, targetPath: target,
    }, workspace);
  }
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'material-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Ground', type: 'StaticBody3D', position: [0, -0.5, 0] },
      { name: 'GroundShape', type: 'CollisionShape3D', parent: 'Ground', shape: { kind: 'box', size: [20, 1, 20] } },
      {
        name: 'GroundVisual', type: 'MeshInstance3D', parent: 'Ground', mesh: { kind: 'box', size: [20, 1, 20] },
        material: {
          albedoTexture: 'textures/ground.png', normalTexture: 'textures/ground_normal.png', normalScale: 1.5,
          roughness: 0.8, uvScale: [4, 4], uvOffset: [0.5, 0.25], textureRepeat: 'mirror',
        },
      },
      {
        name: 'Lamp', type: 'MeshInstance3D', position: [0, 2, 0], mesh: { kind: 'sphere', radius: 0.3 },
        material: { albedoColor: [1, 0.8, 0.4], emissionColor: [1, 0.6, 0.2], emissionEnergy: 2, metallic: 0.2, metallicSpecular: 0.5 },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['textures/ground.png', 'textures/ground_normal.png']);
  assert.deepEqual(built.extResources.map((resource: any) => resource.type), ['Texture2D', 'Texture2D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'material-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Texture2D" path="res:\/\/textures\/ground\.png"/);
  assert.match(scene.content, /albedo_texture = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /normal_enabled = true\nnormal_texture = ExtResource\("2_ext2"\)\nnormal_scale = 1\.5/);
  assert.match(scene.content, /uv1_scale = Vector3\(4, 4, 1\)/);
  assert.match(scene.content, /uv1_offset = Vector3\(0\.5, 0\.25, 0\)/);
  assert.match(scene.content, /texture_repeat = 2/);
  assert.match(scene.content, /emission_enabled = true\nemission = Color\(1, 0\.6, 0\.2, 1\)\nemission_energy_multiplier = 2/);
  assert.match(scene.content, /metallic_specular = 0\.5/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'material-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits ShaderMaterial overrides with typed shader parameters', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'shader-material-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'shader-material-3d-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'shader-material-3d-game', ...await plan.gate('write'),
    files: [{ path: 'shaders/pulse.gdshader', content: 'shader_type spatial;\nuniform vec4 albedo : source_color = vec4(0.8, 0.3, 0.2, 1.0);\nuniform float pulse_speed = 1.0;\nuniform int iterations = 1;\nuniform bool use_pulse = true;\nuniform vec2 offset = vec2(0.0);\nuniform vec3 tint = vec3(1.0);\nuniform vec4 direction = vec4(0.0, 1.0, 0.0, 0.0);\nuniform sampler2D noise_tex;\nvoid fragment() { ALBEDO = albedo.rgb; }\n' }],
  }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const sourcePath = path.join(workspace, 'noise.png');
  await writeFile(sourcePath, png);
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'shader-material-3d-game', ...await plan.gate('import'), sourcePath, targetPath: 'textures/noise.png',
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'shader-material-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] },
        material: {
          shader: 'shaders/pulse.gdshader',
          shaderParams: {
            albedo: { kind: 'color', value: [0.8, 0.3, 0.2, 1] },
            pulse_speed: { kind: 'float', value: 1.5 },
            iterations: { kind: 'int', value: 3 },
            use_pulse: { kind: 'bool', value: true },
            offset: { kind: 'vec2', value: [0.1, 0.2] },
            tint: { kind: 'vec3', value: [1, 0.5, 0] },
            direction: { kind: 'vec4', value: [0, 1, 0, 0] },
            noise_tex: { kind: 'texture', value: 'textures/noise.png' },
          },
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['shaders/pulse.gdshader', 'textures/noise.png']);
  assert.deepEqual(built.extResources.map((resource: any) => resource.type), ['Shader', 'Texture2D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'shader-material-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="Shader" path="res:\/\/shaders\/pulse\.gdshader"/);
  assert.match(scene.content, /\[sub_resource type="ShaderMaterial" id="ShaderMaterial_2"\]\nshader = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /shader_parameter\/albedo = Color\(0\.8, 0\.3, 0\.2, 1\)/);
  assert.match(scene.content, /shader_parameter\/pulse_speed = 1\.5/);
  assert.match(scene.content, /shader_parameter\/iterations = 3/);
  assert.match(scene.content, /shader_parameter\/use_pulse = true/);
  assert.match(scene.content, /shader_parameter\/offset = Vector2\(0\.1, 0\.2\)/);
  assert.match(scene.content, /shader_parameter\/tint = Vector3\(1, 0\.5, 0\)/);
  assert.match(scene.content, /shader_parameter\/direction = Vector4\(0, 1, 0, 0\)/);
  assert.match(scene.content, /shader_parameter\/noise_tex = ExtResource\("2_ext2"\)/);
  assert.match(scene.content, /surface_material_override\/0 = SubResource\("ShaderMaterial_2"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'shader-material-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits channel-mapped PBR textures', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'pbr-material-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'pbr-material-3d-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  for (const [source, target] of [['rough.png', 'textures/rough.png'], ['metal.png', 'textures/metal.png'], ['ao.png', 'textures/ao.png']] as const) {
    const sourcePath = path.join(workspace, source);
    await writeFile(sourcePath, png);
    await dispatchGodotTool('motion_godot_import_asset', {
      id: 'pbr-material-3d-game', ...await plan.gate('import'), sourcePath, targetPath: target,
    }, workspace);
  }
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'pbr-material-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] },
        material: {
          albedoColor: [0.8, 0.3, 0.2], roughness: 0.6, roughnessTexture: 'textures/rough.png',
          metallic: 0.3, metallicTexture: 'textures/metal.png', aoTexture: 'textures/ao.png', aoLightAffect: 0.5,
        },
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['textures/rough.png', 'textures/metal.png', 'textures/ao.png']);
  assert.deepEqual(built.extResources.map((resource: any) => resource.type), ['Texture2D', 'Texture2D', 'Texture2D']);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'pbr-material-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /roughness = 0\.6\nroughness_texture = ExtResource\("1_ext1"\)/);
  assert.match(scene.content, /metallic = 0\.3\nmetallic_texture = ExtResource\("2_ext2"\)/);
  assert.match(scene.content, /ao_light_affect = 0\.5\nao_texture = ExtResource\("3_ext3"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'pbr-material-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid materials without writing', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-material-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-material-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-material-3d-game' }, workspace) as any;
  const buildWithMaterial = async (material: Record<string, unknown>) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-material-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_material.tscn', rootName: 'Level', rootType: 'Node3D',
    nodes: [{ name: 'Visual', type: 'MeshInstance3D', mesh: { kind: 'box', size: [1, 1, 1] }, material }],
  }, workspace);
  await assert.rejects(buildWithMaterial({ normalScale: 2 }), /normalScale of Visual requires normalTexture/);
  await assert.rejects(buildWithMaterial({ emissionEnergy: 2 }), /emissionEnergy of Visual requires emissionColor or emissionTexture/);
  await assert.rejects(buildWithMaterial({ albedoTexture: 'scripts/not-a-texture.gd' }), /albedoTexture of Visual must reference a supported image file/);
  await assert.rejects(buildWithMaterial({ albedoTexture: 'textures/missing.png' }), /Scene resource does not exist: textures\/missing\.png/);
  await assert.rejects(buildWithMaterial({ aoLightAffect: 0.5 }), /aoLightAffect of Visual requires aoTexture/);
  await assert.rejects(buildWithMaterial({ roughnessTexture: 'scripts/not-a-texture.gd' }), /roughnessTexture of Visual must reference a supported image file/);
  await assert.rejects(buildWithMaterial({ metallicTexture: 'textures/missing.png' }), /Scene resource does not exist: textures\/missing\.png/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gd', shaderParams: {} }), /shader of Visual must reference a \.gdshader shader/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/missing.gdshader' }), /Scene resource does not exist: shaders\/missing\.gdshader/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', albedoColor: [1, 0, 0] }), /albedoColor is not supported for material of Visual/);
  await assert.rejects(buildWithMaterial({ shaderParams: { albedo: { kind: 'color', value: [1, 0, 0] } } }), /shaderParams of Visual requires shader/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', shaderParams: { speed: { kind: 'vec5', value: 1 } } }), /shader parameter speed of Visual kind must be float, int, bool, vec2, vec3, vec4, color, or texture/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', shaderParams: { speed: { kind: 'float', value: 'fast' } } }), /shader parameter speed of Visual must be a finite number/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', shaderParams: { count: { kind: 'int', value: 1.5 } } }), /shader parameter count of Visual must be an integer/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', shaderParams: { offset: { kind: 'vec2', value: [0, 1, 2] } } }), /shader parameter offset of Visual must be a pair of finite numbers/);
  await assert.rejects(buildWithMaterial({ shader: 'shaders/pulse.gdshader', shaderParams: { 'bad-name': { kind: 'float', value: 1 } } }), /shader parameter name of Visual must be a valid shader identifier/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-material-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_material.tscn'), false);
}));

test('Godot structured 3D scene builder emits omni and spot lights with range and attenuation', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'light-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'light-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'light-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Torch', type: 'OmniLight3D', position: [1, 2, 0], lightColor: [1, 0.7, 0.4], lightEnergy: 1.5, shadowEnabled: true, omniRange: 8, omniAttenuation: 1.2 },
      { name: 'Spot', type: 'SpotLight3D', position: [0, 4, 0], rotation: [-1.2, 0, 0], spotRange: 12, spotAngle: 35, spotAttenuation: 0.8 },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'light-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Torch" type="OmniLight3D" parent="\."\][\s\S]*omni_range = 8[\s\S]*omni_attenuation = 1\.2/);
  assert.match(scene.content, /light_energy = 1\.5/);
  assert.match(scene.content, /\[node name="Spot" type="SpotLight3D" parent="\."\][\s\S]*spot_range = 12[\s\S]*spot_angle = 35[\s\S]*spot_attenuation = 0\.8/);

  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'light-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_light.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Torch', type: 'OmniLight3D', spotAngle: 30 }],
    }, workspace),
    /spotAngle is only supported on SpotLight3D nodes: Torch/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'light-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_light.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Anchor', type: 'Node3D', omniRange: 5 }],
    }, workspace),
    /omniRange is only supported on OmniLight3D nodes: Anchor/,
  );

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'light-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits AudioStreamPlayer3D emitters with attenuation settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'audio-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'audio-3d-game', ...plan.createGate }, workspace);
  const sourcePath = path.join(workspace, 'tone.wav');
  await writeFile(sourcePath, minimalWav());
  const imported = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'audio-3d-game', ...await plan.gate('import'), sourcePath, targetPath: 'audio/tone.wav',
  }, workspace) as any;
  assert.equal(imported.kind, 'wav');

  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'audio-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Ground', type: 'MeshInstance3D', position: [0, -0.5, 0], mesh: { kind: 'box', size: [12, 1, 12] } },
      {
        name: 'FountainAudio', type: 'AudioStreamPlayer3D', position: [0, 1, 0], audioStream: 'audio/tone.wav',
        autoplay: true, volumeDb: -6, pitchScale: 1.25, maxDistance: 40, unitSize: 4, maxDb: 2,
        panningStrength: 1.5, attenuationModel: 'inverseSquare', maxPolyphony: 4,
      },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);
  assert.deepEqual(built.extResources, [{ id: '1_ext1', type: 'AudioStream', path: 'audio/tone.wav' }]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'audio-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="AudioStream" path="res:\/\/audio\/tone\.wav" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="FountainAudio" type="AudioStreamPlayer3D" parent="\."\][\s\S]*stream = ExtResource\("1_ext1"\)[\s\S]*autoplay = true[\s\S]*volume_db = -6[\s\S]*pitch_scale = 1\.25/);
  assert.match(scene.content, /max_distance = 40/);
  assert.match(scene.content, /unit_size = 4/);
  assert.match(scene.content, /max_db = 2/);
  assert.match(scene.content, /panning_strength = 1\.5/);
  assert.match(scene.content, /attenuation_model = 1/);
  assert.match(scene.content, /max_polyphony = 4/);

  const afterBuild = await dispatchGodotTool('motion_godot_get_project', { id: 'audio-3d-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'audio-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_audio.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Emitter', type: 'AudioStreamPlayer3D' }],
    }, workspace),
    /AudioStreamPlayer3D Emitter requires an audioStream/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'audio-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_audio.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Emitter', type: 'AudioStreamPlayer3D', audioStream: 'textures/not-audio.png' }],
    }, workspace),
    /audioStream of Emitter must reference a supported audio file/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'audio-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_audio.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Emitter', type: 'AudioStreamPlayer3D', audioStream: 'audio/missing.wav' }],
    }, workspace),
    /Scene resource does not exist: audio\/missing\.wav/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'audio-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_audio.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Anchor', type: 'Node3D', volumeDb: -3 }],
    }, workspace),
    /volumeDb is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: Anchor/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'audio-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_audio.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Emitter', type: 'AudioStreamPlayer3D', audioStream: 'audio/tone.wav', attenuationModel: 'linear' }],
    }, workspace),
    /attenuationModel of Emitter must be inverse, inverseSquare, logarithmic, or disabled/,
  );
  const afterRejects = await dispatchGodotTool('motion_godot_get_project', { id: 'audio-3d-game' }, workspace) as any;
  assert.equal(afterRejects.revision, afterBuild.revision);
  assert.equal(afterRejects.files.some((file: any) => file.path === 'levels/broken_audio.tscn'), false);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'audio-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder emits ReflectionProbe environment reflections', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'reflection-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'reflection-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'reflection-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'RoomProbe', type: 'ReflectionProbe', position: [0, 2, 0], updateMode: 'once', intensity: 1.5, maxDistance: 50, probeSize: [10, 4, 10], originOffset: [0, 1, 0], boxProjection: true },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'reflection-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="RoomProbe" type="ReflectionProbe" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0\)\nintensity = 1\.5\nmax_distance = 50\nsize = Vector3\(10, 4, 10\)\norigin_offset = Vector3\(0, 1, 0\)\nbox_projection = true/);
  assert.doesNotMatch(scene.content, /update_mode/);
  assert.doesNotMatch(scene.content, /interior/);
}));

test('Godot structured 3D scene builder rejects invalid ReflectionProbe definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-reflection-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-reflection-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-reflection-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-reflection-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_reflection.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'RoomProbe', type: 'ReflectionProbe', updateMode: 'continuous' },
  ]), /updateMode of RoomProbe must be once or always/);
  await assert.rejects(buildWithNodes([
    { name: 'RoomProbe', type: 'ReflectionProbe', intensity: -1 },
  ]), /intensity of RoomProbe must be a finite number between 0 and 100/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, boxProjection: true },
  ]), /boxProjection is only supported on ReflectionProbe nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-reflection-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_reflection.tscn'), false);
}));

test('Godot structured 3D scene builder emits MultiMeshInstance3D GPU-instanced meshes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'multimesh-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'multimesh-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'multimesh-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'GrassField', type: 'MultiMeshInstance3D', multimesh: { mesh: { kind: 'box', size: [0.2, 0.5, 0.2] }, instances: [{ position: [0, 0.25, 0] }, { position: [1, 0.25, 0], scale: [2, 1, 1] }, { position: [2, 0.25, 0], rotation: [-0.4, 0, 0] }] } },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'multimesh-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="MultiMesh" id="MultiMesh_2"\]\ntransform_format = 1\ninstance_count = 3\nmesh = SubResource\("BoxMesh_1"\)\nbuffer = PackedFloat32Array\(1, 0, 0, 0, 0, 1, 0, 0\.25, 0, 0, 1, 0, 2, 0, 0, 1, 0, 1, 0, 0\.25, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0\.921061, 0\.389418, 0\.25, 0, -0\.389418, 0\.921061, 0\)/);
  assert.match(scene.content, /\[node name="GrassField" type="MultiMeshInstance3D" parent="\."\]?\nmultimesh = SubResource\("MultiMesh_2"\)/);
}));

test('Godot structured 3D scene builder rejects invalid MultiMeshInstance3D definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-multimesh-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-multimesh-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-multimesh-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-multimesh-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_multimesh.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Field', type: 'MultiMeshInstance3D' },
  ]), /MultiMeshInstance3D Field requires a multimesh/);
  await assert.rejects(buildWithNodes([
    { name: 'Field', type: 'MultiMeshInstance3D', multimesh: { mesh: { kind: 'box', size: [1, 1, 1] }, instances: [] } },
  ]), /instances of Field must be an array of 1 to 1024 instance transforms/);
  await assert.rejects(buildWithNodes([
    { name: 'Field', type: 'MultiMeshInstance3D', multimesh: { mesh: { kind: 'box', size: [1, 1, 1] }, instances: [{ position: [0, 0, 0], scale: [1, 0, 1] }] } },
  ]), /scale of instance 0 of Field must not contain zero/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, multimesh: { mesh: { kind: 'box', size: [1, 1, 1] }, instances: [{ position: [0, 0, 0] }] } },
  ]), /multimesh is only supported on MultiMeshInstance3D nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-multimesh-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_multimesh.tscn'), false);
}));

test('Godot structured 3D scene builder emits FogVolume volumetric fog', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'fogvolume-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'fogvolume-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'fogvolume-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'ValleyFog', type: 'FogVolume', position: [0, 2, 0], fogSize: [20, 4, 20], fogMaterial: { density: 0.02, albedo: [0.7, 0.8, 0.9], emission: [0.1, 0.1, 0.15], heightFalloff: 0.5 } },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'fogvolume-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="FogMaterial" id="FogMaterial_1"\]\ndensity = 0\.02\nalbedo = Color\(0\.7, 0\.8, 0\.9, 1\)\nemission = Color\(0\.1, 0\.1, 0\.15, 1\)\nheight_falloff = 0\.5/);
  assert.match(scene.content, /\[node name="ValleyFog" type="FogVolume" parent="\."\]?\ntransform = Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0\)\nsize = Vector3\(20, 4, 20\)\nmaterial = SubResource\("FogMaterial_1"\)/);
  assert.doesNotMatch(scene.content, /edge_fade/);
}));

test('Godot structured 3D scene builder rejects invalid FogVolume definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-fogvolume-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-fogvolume-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-fogvolume-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-fogvolume-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_fogvolume.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'ValleyFog', type: 'FogVolume', fogSize: [20, 4, 20] },
  ]), /FogVolume ValleyFog requires a fogMaterial/);
  await assert.rejects(buildWithNodes([
    { name: 'ValleyFog', type: 'FogVolume', fogMaterial: { density: -1 } },
  ]), /density of ValleyFog must be a finite number between 0 and 100/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, fogSize: [20, 4, 20] },
  ]), /fogSize is only supported on FogVolume nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-fogvolume-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_fogvolume.tscn'), false);
}));

test('Godot structured 3D scene builder emits Path3D camera paths with PathFollow3D followers', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'path3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'path3d-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'path3d-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'CameraPath', type: 'Path3D', curvePoints: [{ position: [0, 2, 0], in: [0, 0, -1], out: [0, 0, 1] }, { position: [4, 2, 4], in: [-1, 0, 0], out: [1, 0, 0] }, { position: [8, 3, 0], in: [0, 0, 1], out: [0, 0, -1] }] },
      { name: 'CameraRig', type: 'PathFollow3D', parent: 'CameraPath', progress: 1.5, rotationMode: 'oriented' },
      { name: 'Camera', type: 'Camera3D', parent: 'CameraPath/CameraRig', current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'path3d-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="Curve3D" id="Curve3D_1"\]\n_data = \{\n"points": PackedVector3Array\(0, 0, -1, 0, 0, 1, 0, 2, 0, -1, 0, 0, 1, 0, 0, 4, 2, 4, 0, 0, 1, 0, 0, -1, 8, 3, 0\),\n"tilts": PackedFloat32Array\(0, 0, 0\)\n\}\npoint_count = 3/);
  assert.match(scene.content, /\[node name="CameraPath" type="Path3D" parent="\."\]?\ncurve = SubResource\("Curve3D_1"\)/);
  assert.match(scene.content, /\[node name="CameraRig" type="PathFollow3D" parent="CameraPath"\]\nprogress = 1\.5\nrotation_mode = 4/);
  assert.doesNotMatch(scene.content, /bake_interval/);
  assert.doesNotMatch(scene.content, /loop = false/);
}));

test('Godot structured 3D scene builder rejects invalid Path3D definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-path3d-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-path3d-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-path3d-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-path3d-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_path3d.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'CameraPath', type: 'Path3D' },
  ]), /Path3D CameraPath requires curvePoints/);
  await assert.rejects(buildWithNodes([
    { name: 'CameraPath', type: 'Path3D', curvePoints: [{ position: [0, 2, 0] }] },
  ]), /curvePoints of CameraPath must be an array of 2 to 64 curve points/);
  await assert.rejects(buildWithNodes([
    { name: 'CameraRig', type: 'PathFollow3D', progress: 1.5 },
  ]), /PathFollow3D CameraRig must be a child of a Path3D node/);
  await assert.rejects(buildWithNodes([
    { name: 'CameraPath', type: 'Path3D', curvePoints: [{ position: [0, 2, 0] }, { position: [4, 2, 4] }] },
    { name: 'CameraRig', type: 'PathFollow3D', parent: 'CameraPath', rotationMode: 'spin' },
  ]), /rotationMode of CameraPath\/CameraRig must be none, y, xy, xyz, or oriented/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-path3d-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_path3d.tscn'), false);
}));

test('Godot structured 3D scene builder emits Camera3D physical camera attributes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'cameraattrs-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'cameraattrs-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'cameraattrs-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true, fov: 60, cameraAttributes: { exposureAperture: 2.8, exposureShutterSpeed: 125, exposureSensitivity: 400, frustumFocusDistance: 5, frustumFocalLength: 50, autoExposureEnabled: true } },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 2);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'cameraattrs-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[sub_resource type="CameraAttributesPhysical" id="CameraAttributesPhysical_1"\]\nexposure_sensitivity = 400\nauto_exposure_enabled = true\nfrustum_focus_distance = 5\nfrustum_focal_length = 50\nexposure_aperture = 2\.8\nexposure_shutter_speed = 125/);
  assert.match(scene.content, /\[node name="Camera" type="Camera3D" parent="\."\]?[\s\S]*current = true\nfov = 60\nattributes = SubResource\("CameraAttributesPhysical_1"\)/);
}));

test('Godot structured 3D scene builder rejects invalid camera attributes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-cameraattrs-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-cameraattrs-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-cameraattrs-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-cameraattrs-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_cameraattrs.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], cameraAttributes: { exposureAperture: 100 } },
  ]), /exposureAperture of Camera must be a finite number between 0 and 64/);
  await assert.rejects(buildWithNodes([
    { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], cameraAttributes: { autoExposureEnabled: 'yes' } },
  ]), /autoExposureEnabled of Camera must be a boolean/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, cameraAttributes: { exposureAperture: 2.8 } },
  ]), /cameraAttributes is only supported on Camera3D nodes: Box/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-cameraattrs-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_cameraattrs.tscn'), false);
}));

test('Godot structured 3D scene builder emits GeometryInstance3D shadow and GI modes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'gishadow-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'gishadow-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'gishadow-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'ShadowCaster', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, castShadow: 'off', giMode: 'dynamic' },
      { name: 'Pillar', type: 'CSGBox3D', position: [2, 1, 0], csgSize: [1, 2, 1], giMode: 'disabled' },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'gishadow-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="ShadowCaster" type="MeshInstance3D" parent="\."\]?[\s\S]*cast_shadow = 0\ngi_mode = 2\nmesh = SubResource\("BoxMesh_1"\)/);
  assert.match(scene.content, /\[node name="Pillar" type="CSGBox3D" parent="\."\]?[\s\S]*gi_mode = 0\nsize = Vector3\(1, 2, 1\)/);
}));

test('Godot structured 3D scene builder rejects invalid shadow and GI modes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-gishadow-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-gishadow-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-gishadow-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-gishadow-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_gishadow.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, castShadow: 'sometimes' },
  ]), /castShadow of Box must be off, on, doubleSided, or shadowsOnly/);
  await assert.rejects(buildWithNodes([
    { name: 'Box', type: 'MeshInstance3D', position: [0, 1, 0], mesh: { kind: 'box', size: [1, 1, 1] }, giMode: 'baked' },
  ]), /giMode of Box must be disabled, static, or dynamic/);
  await assert.rejects(buildWithNodes([
    { name: 'Light', type: 'OmniLight3D', position: [0, 3, 0], castShadow: 'off' },
  ]), /castShadow is only supported on mesh nodes: Light/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-gishadow-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_gishadow.tscn'), false);
}));

test('Godot structured 3D scene builder emits light shadow settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'lightshadow-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'lightshadow-3d-game', ...plan.createGate }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'lightshadow-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.8, 0, 0], shadowEnabled: true, shadowBlur: 1.5, shadowBias: 0.05, shadowNormalBias: 0.4, shadowOpacity: 0.8, directionalShadowMode: 'orthogonal' },
      { name: 'Lamp', type: 'OmniLight3D', position: [0, 3, 0], shadowEnabled: true, shadowBlur: 0.5, omniRange: 8 },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'lightshadow-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Sun" type="DirectionalLight3D" parent="\."\]?[\s\S]*shadow_enabled = true\nshadow_bias = 0\.05\nshadow_normal_bias = 0\.4\nshadow_opacity = 0\.8\nshadow_blur = 1\.5\ndirectional_shadow_mode = 0/);
  assert.match(scene.content, /\[node name="Lamp" type="OmniLight3D" parent="\."\]?[\s\S]*shadow_enabled = true\nshadow_blur = 0\.5\nomni_range = 8/);
}));

test('Godot structured 3D scene builder rejects invalid light shadow settings', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-lightshadow-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-lightshadow-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-lightshadow-3d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-lightshadow-3d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_lightshadow.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'Sun', type: 'DirectionalLight3D', shadowBlur: -1 },
  ]), /shadowBlur of Sun must be a finite number between 0 and 16/);
  await assert.rejects(buildWithNodes([
    { name: 'Sun', type: 'DirectionalLight3D', directionalShadowMode: 'cascaded' },
  ]), /directionalShadowMode of Sun must be orthogonal, parallel2, or parallel4/);
  await assert.rejects(buildWithNodes([
    { name: 'Lamp', type: 'OmniLight3D', directionalShadowMaxDistance: 200 },
  ]), /directionalShadowMaxDistance is only supported on DirectionalLight3D nodes: Lamp/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-lightshadow-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_lightshadow.tscn'), false);
}));

test('Godot structured 3D scene builder emits AudioStreamPlayer UI sounds', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'audio-2d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'audio-2d-game', ...plan.createGate }, workspace);
  const sourcePath = path.join(workspace, 'click.wav');
  await writeFile(sourcePath, minimalWav());
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'audio-2d-game', ...await plan.gate('import'), sourcePath, targetPath: 'audio/click.wav',
  }, workspace);
  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'audio-2d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'ClickSound', type: 'AudioStreamPlayer', audioStream: 'audio/click.wav', autoplay: true, volumeDb: -6, pitchScale: 1.25, bus: 'Effects', maxPolyphony: 4 },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 3);
  assert.deepEqual(built.extResources, [{ id: '1_ext1', type: 'AudioStream', path: 'audio/click.wav' }]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'audio-2d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="ClickSound" type="AudioStreamPlayer" parent="\."\]?\nstream = ExtResource\("1_ext1"\)\nautoplay = true\nvolume_db = -6\npitch_scale = 1\.25\nbus = "Effects"\nmax_polyphony = 4/);
  assert.doesNotMatch(scene.content, /attenuation_model/);
  assert.doesNotMatch(scene.content, /max_distance/);
}));

test('Godot structured 3D scene builder rejects invalid AudioStreamPlayer definitions', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-audio-2d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-audio-2d-game', ...plan.createGate }, workspace);
  const sourcePath = path.join(workspace, 'click.wav');
  await writeFile(sourcePath, minimalWav());
  await dispatchGodotTool('motion_godot_import_asset', {
    id: 'bad-audio-2d-game', ...await plan.gate('import'), sourcePath, targetPath: 'audio/click.wav',
  }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-audio-2d-game' }, workspace) as any;
  const buildWithNodes = async (nodes: Record<string, unknown>[]) => dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'bad-audio-2d-game', ...await plan.gate('build'),
    scenePath: 'levels/broken_audio2d.tscn', rootName: 'Level', rootType: 'Node3D', nodes,
  }, workspace);
  await assert.rejects(buildWithNodes([
    { name: 'ClickSound', type: 'AudioStreamPlayer' },
  ]), /AudioStreamPlayer ClickSound requires an audioStream/);
  await assert.rejects(buildWithNodes([
    { name: 'ClickSound', type: 'AudioStreamPlayer', audioStream: 'audio/click.wav', attenuationModel: 'inverse' },
  ]), /attenuationModel is only supported on AudioStreamPlayer3D nodes: ClickSound/);
  await assert.rejects(buildWithNodes([
    { name: 'ClickSound', type: 'AudioStreamPlayer', audioStream: 'audio/click.wav', maxDistance: 40 },
  ]), /maxDistance is only supported on AudioStreamPlayer3D nodes: ClickSound/);
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-audio-2d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_audio2d.tscn'), false);
}));

test('Godot structured 3D scene builder emits character movement settings and raycast sensors', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'character-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'character-3d-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'character-3d-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/player_3d.gd', content: 'extends CharacterBody3D\n' }],
  }, workspace);

  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'character-3d-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Player', type: 'CharacterBody3D', position: [0, 1, 0], script: 'scripts/player_3d.gd',
        collisionLayer: 2, collisionMask: 1, motionMode: 'grounded', upDirection: [0, 1, 0],
        slideOnCeiling: false, floorStopOnSlope: false, floorConstantSpeed: true, floorBlockOnWall: false,
        floorMaxAngleDegrees: 50, wallMinSlideAngleDegrees: 20, floorSnapLength: 0.25, safeMargin: 0.02,
        maxSlides: 8, platformOnLeave: 'addUpwardVelocity', platformFloorLayers: 3, platformWallLayers: 4,
      },
      { name: 'PlayerShape', type: 'CollisionShape3D', parent: 'Player', position: [0, 0.9, 0], shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
      {
        name: 'GroundCheck', type: 'RayCast3D', parent: 'Player', position: [0, 0.1, 0],
        raycastTargetPosition: [0, -1.2, 0], raycastCollisionMask: 1, raycastCollideWithAreas: true,
        raycastHitFromInside: true, raycastHitBackFaces: false, raycastExcludeParent: false,
      },
      { name: 'Ground', type: 'StaticBody3D', position: [0, -0.5, 0] },
      { name: 'GroundShape', type: 'CollisionShape3D', parent: 'Ground', shape: { kind: 'box', size: [20, 1, 20] } },
      { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
      { name: 'InteractRay', type: 'RayCast3D', parent: 'Camera', raycastTargetPosition: [0, 0, -3], raycastEnabled: false },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 8);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'character-3d-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Player" type="CharacterBody3D" parent="\."\][\s\S]*motion_mode = 0[\s\S]*up_direction = Vector3\(0, 1, 0\)/);
  assert.match(scene.content, /slide_on_ceiling = false/);
  assert.match(scene.content, /floor_stop_on_slope = false/);
  assert.match(scene.content, /floor_constant_speed = true/);
  assert.match(scene.content, /floor_block_on_wall = false/);
  assert.match(scene.content, /floor_max_angle = 0\.872665/);
  assert.match(scene.content, /wall_min_slide_angle = 0\.349066/);
  assert.match(scene.content, /floor_snap_length = 0\.25/);
  assert.match(scene.content, /safe_margin = 0\.02/);
  assert.match(scene.content, /max_slides = 8/);
  assert.match(scene.content, /platform_on_leave = 1/);
  assert.match(scene.content, /platform_floor_layers = 3/);
  assert.match(scene.content, /platform_wall_layers = 4/);
  assert.match(scene.content, /\[node name="GroundCheck" type="RayCast3D" parent="Player"\][\s\S]*target_position = Vector3\(0, -1\.2, 0\)[\s\S]*collision_mask = 1/);
  assert.match(scene.content, /collide_with_areas = true/);
  assert.match(scene.content, /hit_from_inside = true/);
  assert.match(scene.content, /hit_back_faces = false/);
  assert.match(scene.content, /exclude_parent = false/);
  assert.match(scene.content, /\[node name="InteractRay" type="RayCast3D" parent="Camera"\][\s\S]*enabled = false/);

  const afterBuild = await dispatchGodotTool('motion_godot_get_project', { id: 'character-3d-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'character-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_character.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Anchor', type: 'Node3D', floorSnapLength: 0.2 }],
    }, workspace),
    /floorSnapLength is only supported on CharacterBody3D nodes: Anchor/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'character-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_character.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Player', type: 'CharacterBody3D', upDirection: [0, 0, 0] }],
    }, workspace),
    /upDirection of Player must not be zero/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'character-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_character.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Player', type: 'CharacterBody3D', motionMode: 'swimming' }],
    }, workspace),
    /motionMode of Player must be grounded or floating/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'character-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_character.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Ray', type: 'RayCast3D', raycastTargetPosition: [0, 0, 0] }],
    }, workspace),
    /raycastTargetPosition of Ray must not be zero/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'character-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_character.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Anchor', type: 'Node3D', raycastTargetPosition: [0, -1, 0] }],
    }, workspace),
    /raycastTargetPosition is only supported on RayCast3D nodes: Anchor/,
  );
  const afterRejects = await dispatchGodotTool('motion_godot_get_project', { id: 'character-3d-game' }, workspace) as any;
  assert.equal(afterRejects.revision, afterBuild.revision);
  assert.equal(afterRejects.files.some((file: any) => file.path === 'levels/broken_character.tscn'), false);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'character-3d-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot structured 3D scene builder rejects invalid trees without writing', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'bad-scene-3d-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'bad-scene-3d-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-scene-3d-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'bad-scene-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_3d.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Player', type: 'CharacterBody3D', script: 'scripts/missing_3d.gd' }],
    }, workspace),
    /Scene resource does not exist: scripts\/missing_3d\.gd/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'bad-scene-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_3d.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Shape', type: 'CollisionShape3D', shape: { kind: 'sphere', radius: 1 } }],
    }, workspace),
    /must be a child of CharacterBody3D, StaticBody3D, RigidBody3D, or Area3D/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'bad-scene-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_3d.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Visual', type: 'MeshInstance3D' }],
    }, workspace),
    /requires a primitive mesh/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'bad-scene-3d-game', ...await plan.gate('build'),
      scenePath: 'levels/broken_3d.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [{ name: 'Camera', type: 'Camera3D', near: 10, far: 5 }],
    }, workspace),
    /far of Camera must be greater than near/,
  );
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'bad-scene-3d-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.equal(after.files.some((file: any) => file.path === 'levels/broken_3d.tscn'), false);
}));

test('Godot asset import copies signature-checked binaries through the gate', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'asset-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'asset-game', ...plan.createGate }, workspace);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const sourcePath = path.join(workspace, 'player.png');
  await writeFile(sourcePath, png);
  const gate = await plan.gate('import');
  const imported = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'asset-game', ...gate, sourcePath, targetPath: 'assets/player.png',
  }, workspace) as any;
  assert.equal(imported.kind, 'png');
  assert.equal(imported.size, png.length);
  assert.equal(imported.hash, createHash('sha256').update(png).digest('hex'));
  const copied = await readFile(path.join(workspace, 'godot-projects', 'asset-game', 'assets', 'player.png'));
  assert.deepEqual(copied, png);

  const replayed = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'asset-game', ...gate, sourcePath, targetPath: 'assets/player.png',
  }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.hash, imported.hash);

  const built = await dispatchGodotTool('motion_godot_build_scene', {
    id: 'asset-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node2D',
    nodes: [{ name: 'Player', type: 'Sprite2D', texture: 'assets/player.png' }],
  }, workspace) as any;
  assert.deepEqual(built.extResources.map((resource: any) => resource.path), ['assets/player.png']);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'asset-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));

  const fakeWav = path.join(workspace, 'fake.wav');
  await writeFile(fakeWav, 'not a wave file at all');
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', { id: 'asset-game', ...await plan.gate('import'), sourcePath: fakeWav, targetPath: 'audio/fake.wav' }, workspace),
    /signature does not match/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', { id: 'asset-game', ...await plan.gate('import'), sourcePath, targetPath: 'assets/player.wav' }, workspace),
    /targetPath extension must match/,
  );
  const project = await dispatchGodotTool('motion_godot_get_project', { id: 'asset-game' }, workspace) as any;
  assert.ok(!project.files.some((file: any) => file.path === 'audio/fake.wav'));
}));

test('Godot GLB model import instances an imported model in a structured 3D scene', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'model-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'model-game', ...plan.createGate }, workspace);
  const glb = minimalGlb();
  const sourcePath = path.join(workspace, 'triangle.glb');
  await writeFile(sourcePath, glb);
  const imported = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'model-game', ...await plan.gate('import'), sourcePath, targetPath: 'models/triangle.glb',
  }, workspace) as any;
  assert.equal(imported.kind, 'glb');
  assert.equal(imported.size, glb.length);
  assert.equal(imported.hash, createHash('sha256').update(glb).digest('hex'));

  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'model-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'TriangleModel', type: 'ImportedModel3D', model: 'models/triangle.glb', position: [1, 2, 3], rotation: [0, 0.5, 0], scale: [2, 2, 2] },
      { name: 'Camera', type: 'Camera3D', position: [0, 2, 6], current: true },
      { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.8, -0.4, 0], shadowEnabled: true },
    ],
  }, workspace) as any;
  assert.equal(built.nodeCount, 4);
  assert.deepEqual(built.extResources, [{ id: '1_ext1', type: 'PackedScene', path: 'models/triangle.glb' }]);

  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'model-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[ext_resource type="PackedScene" path="res:\/\/models\/triangle\.glb" id="1_ext1"\]/);
  assert.match(scene.content, /\[node name="TriangleModel" parent="\." instance=ExtResource\("1_ext1"\)\]\ntransform = Transform3D\(/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'model-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));

  const fakeGlb = path.join(workspace, 'fake.glb');
  await writeFile(fakeGlb, Buffer.from('glTF-not-a-real-container'));
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', { id: 'model-game', ...await plan.gate('import'), sourcePath: fakeGlb, targetPath: 'models/fake.glb' }, workspace),
    /Invalid GLB asset fake\.glb/,
  );
  // Self-contained only: a valid GLB container that references external
  // buffer/image files must be rejected, because those files would not
  // be inside the exported archive for Godot to import.
  const externalJson = Buffer.from(JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ byteLength: 4, uri: 'geometry.bin' }],
    images: [{ uri: 'textures/skin.png' }],
  }), 'utf8');
  const externalChunk = Buffer.alloc(Math.ceil(externalJson.length / 4) * 4, 0x20);
  externalJson.copy(externalChunk);
  const externalHeader = Buffer.alloc(12);
  externalHeader.write('glTF', 0, 'ascii');
  externalHeader.writeUInt32LE(2, 4);
  externalHeader.writeUInt32LE(12 + 8 + externalChunk.length, 8);
  const externalJsonHeader = Buffer.alloc(8);
  externalJsonHeader.writeUInt32LE(externalChunk.length, 0);
  externalJsonHeader.write('JSON', 4, 'ascii');
  const externalGlb = path.join(workspace, 'external.glb');
  await writeFile(externalGlb, Buffer.concat([externalHeader, externalJsonHeader, externalChunk]));
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', { id: 'model-game', ...await plan.gate('import'), sourcePath: externalGlb, targetPath: 'models/external.glb' }, workspace),
    /self-contained; external buffer\/image URIs/,
  );
  // Compression extensions and empty meshes/scenes are rejected by
  // name, not left to fail in Godot. Skins and animations are supported
  // (Godot imports glTF skeletal animation natively) and pass below.
  const rejectedGlbs: Array<[string, Record<string, unknown>, RegExp]> = [
    ['draco', { extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] }, /KHR_draco_mesh_compression is not supported/],
    ['meshopt', { extensionsRequired: ['EXT_meshopt_compression'] }, /EXT_meshopt_compression is not supported/],
    ['basisu', { extensionsRequired: ['KHR_texture_basisu'] }, /KHR_texture_basisu is not supported/],
    ['meshless', { meshes: [] }, /declares no meshes/],
    ['sceneless', { scenes: [] }, /declares no scenes/],
  ];
  for (const [label, overrides, pattern] of rejectedGlbs) {
    const variantPath = path.join(workspace, `${label}.glb`);
    await writeFile(variantPath, minimalGlb(overrides));
    await assert.rejects(
      dispatchGodotTool('motion_godot_import_asset', { id: 'model-game', ...await plan.gate('import'), sourcePath: variantPath, targetPath: `models/${label}.glb` }, workspace),
      pattern,
      label,
    );
  }
  // A declared sha256 binds the import to the exact source bytes.
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', {
      id: 'model-game', ...await plan.gate('import'), sourcePath,
      targetPath: 'models/triangle-copy.glb', sha256: '0'.repeat(64),
    }, workspace),
    /Asset sha256 mismatch for triangle\.glb: expected 0{64}, actual [a-f0-9]{64}/,
  );
  const bound = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'model-game', ...await plan.gate('import'), sourcePath,
    targetPath: 'models/triangle-copy.glb',
    sha256: createHash('sha256').update(glb).digest('hex'),
  }, workspace) as any;
  assert.equal(bound.sha256, createHash('sha256').update(glb).digest('hex'));
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'model-game', ...await plan.gate('build'),
      scenePath: 'levels/model-child.tscn', rootName: 'Level', rootType: 'Node3D',
      nodes: [
        { name: 'TriangleModel', type: 'ImportedModel3D', model: 'models/triangle.glb' },
        { name: 'Child', type: 'Node3D', parent: 'TriangleModel' },
      ],
    }, workspace),
    /imported model children are not editable/,
  );
}));

test('Godot skinned and animated GLB, self-contained glTF, and OBJ models import and instance', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'rigged-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'rigged-game', ...plan.createGate }, workspace);

  // A GLB carrying a skin and an animation passes container inspection:
  // Godot imports glTF skeletal animation natively.
  const riggedPath = path.join(workspace, 'hero.glb');
  await writeFile(riggedPath, minimalGlb({
    skins: [{ name: 'HeroSkin', joints: [0], skeleton: 0 }],
    animations: [{ name: 'idle', channels: [], samplers: [] }],
  }));
  const rigged = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'rigged-game', ...await plan.gate('import'), sourcePath: riggedPath, targetPath: 'models/hero.glb',
  }, workspace) as any;
  assert.equal(rigged.kind, 'glb');

  // Self-contained text glTF (data-URI buffer) imports as a scene model;
  // a multi-file glTF referencing an external .bin is rejected by name.
  const gltfDocument = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, skin: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    skins: [{ joints: [0] }],
    animations: [{ name: 'run', channels: [], samplers: [] }],
    buffers: [{ byteLength: 4, uri: 'data:application/octet-stream;base64,AAAAAA==' }],
  };
  const gltfPath = path.join(workspace, 'hero.gltf');
  await writeFile(gltfPath, JSON.stringify(gltfDocument));
  const gltf = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'rigged-game', ...await plan.gate('import'), sourcePath: gltfPath, targetPath: 'models/hero.gltf',
  }, workspace) as any;
  assert.equal(gltf.kind, 'gltf');
  const externalGltfPath = path.join(workspace, 'external.gltf');
  await writeFile(externalGltfPath, JSON.stringify({
    ...gltfDocument, buffers: [{ byteLength: 4, uri: 'hero.bin' }],
  }));
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', {
      id: 'rigged-game', ...await plan.gate('import'), sourcePath: externalGltfPath, targetPath: 'models/external.gltf',
    }, workspace),
    /self-contained; external buffer\/image URIs/,
  );

  // OBJ imports as a mesh and instances as MeshInstance3D + ArrayMesh.
  const objPath = path.join(workspace, 'tree.obj');
  await writeFile(objPath, [
    'mtllib tree.mtl', 'o Tree',
    'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'v 0 0 1',
    'f 1 2 3', 'f 1 2 4', '',
  ].join('\n'));
  const obj = await dispatchGodotTool('motion_godot_import_asset', {
    id: 'rigged-game', ...await plan.gate('import'), sourcePath: objPath, targetPath: 'models/tree.obj',
  }, workspace) as any;
  assert.equal(obj.kind, 'obj');
  const fakeObjPath = path.join(workspace, 'fake.obj');
  await writeFile(fakeObjPath, 'this is not an obj mesh at all\n');
  await assert.rejects(
    dispatchGodotTool('motion_godot_import_asset', {
      id: 'rigged-game', ...await plan.gate('import'), sourcePath: fakeObjPath, targetPath: 'models/fake.obj',
    }, workspace),
    /Invalid OBJ asset fake\.obj/,
  );

  const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'rigged-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      { name: 'HeroModel', type: 'ImportedModel3D', model: 'models/hero.glb' },
      { name: 'GltfModel', type: 'ImportedModel3D', model: 'models/hero.gltf', position: [3, 0, 0] },
      { name: 'TreeModel', type: 'ImportedModel3D', model: 'models/tree.obj', position: [-3, 0, 0] },
    ],
  }, workspace) as any;
  assert.deepEqual(built.extResources.map((entry: any) => entry.type),
    ['PackedScene', 'PackedScene', 'ArrayMesh']);
  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'rigged-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="TreeModel" type="MeshInstance3D" parent="\."\]/);
  assert.match(scene.content, /mesh = ExtResource\("3_ext3"\)/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', {
    id: 'rigged-game', ...await plan.gate('validate'),
  }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
}));

test('Godot 3D scene builder serializes Skeleton3D, BoneAttachment3D, and multiplayer nodes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'skeleton-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'skeleton-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_build_scene_3d', {
    id: 'skeleton-game', ...await plan.gate('build'),
    scenePath: 'main.tscn', rootName: 'Main', rootType: 'Node3D',
    nodes: [
      {
        name: 'Hero', type: 'CharacterBody3D', position: [0, 1, 0],
      },
      {
        name: 'Skeleton3D', type: 'Skeleton3D', parent: 'Hero',
        bones: [
          { name: 'hips', position: [0, 0.85, 0] },
          { name: 'spine', parent: 'hips', position: [0, 0.35, 0] },
          { name: 'upper_arm_r', parent: 'spine', position: [-0.45, 0.28, 0], rotation: [0, 0, -0.1] },
        ],
      },
      { name: 'Torso', type: 'BoneAttachment3D', parent: 'Hero/Skeleton3D', boneName: 'spine' },
      {
        name: 'TorsoMesh', type: 'MeshInstance3D', parent: 'Hero/Skeleton3D/Torso',
        mesh: { kind: 'capsule', radius: 0.33, height: 0.82 },
        material: { albedoColor: [0.1, 0.85, 0.75, 1] },
      },
      {
        name: 'AnimationPlayer', type: 'AnimationPlayer', parent: 'Hero', autoplay: 'attack',
        animations: [{
          name: 'attack', length: 0.45, loopMode: 'none',
          tracks: [{
            type: 'rotation', nodePath: 'Hero/Skeleton3D', bone: 'upper_arm_r',
            keys: [
              { time: 0, value: [0, 0, 0, 1] },
              { time: 0.3, value: [0.555, 0, 0, 0.832] },
            ],
          }],
        }],
      },
      { name: 'PlayerSpawner', type: 'MultiplayerSpawner', spawnPath: '..', spawnLimit: 16 },
      {
        name: 'HeroSync', type: 'MultiplayerSynchronizer', parent: 'Hero', rootPath: '..',
        replicationInterval: 0.05, replicationProperties: ['.:position', 'rotation'],
      },
    ],
  }, workspace);
  const scene = await dispatchGodotTool('motion_godot_read_file', { id: 'skeleton-game', path: 'main.tscn' }, workspace) as any;
  assert.match(scene.content, /\[node name="Skeleton3D" type="Skeleton3D" parent="Hero"\]/);
  assert.match(scene.content, /bones\/0\/name = "hips"/);
  assert.match(scene.content, /bones\/1\/parent = 0/);
  assert.match(scene.content, /bones\/2\/parent = 1/);
  assert.match(scene.content, /bones\/2\/rest = Transform3D\(/);
  assert.match(scene.content, /\[node name="Torso" type="BoneAttachment3D" parent="Hero\/Skeleton3D"\]\nbone_name = "spine"/);
  assert.match(scene.content, /tracks\/0\/path = NodePath\("Skeleton3D:upper_arm_r"\)/);
  assert.match(scene.content, /\[node name="PlayerSpawner" type="MultiplayerSpawner" parent="\."\]\nspawn_path = NodePath\("\.\."\)\nspawn_limit = 16/);
  assert.match(scene.content, /type="SceneReplicationConfig"/);
  assert.match(scene.content, /properties\/0\/path = NodePath\("\.:position"\)/);
  assert.match(scene.content, /properties\/1\/path = NodePath\("\.:rotation"\)/);
  assert.match(scene.content, /replication_config = SubResource\("SceneReplicationConfig_\d+"\)/);

  // Misuse is rejected by name: unknown parent bone, attachment outside
  // a skeleton, bone track targeting a non-skeleton.
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'skeleton-game', ...await plan.gate('build'),
      scenePath: 'bad.tscn', rootName: 'Main', rootType: 'Node3D',
      nodes: [{ name: 'Skeleton3D', type: 'Skeleton3D', bones: [{ name: 'hips', parent: 'missing' }] }],
    }, workspace),
    /must name an earlier bone/,
  );
  await assert.rejects(
    dispatchGodotTool('motion_godot_build_scene_3d', {
      id: 'skeleton-game', ...await plan.gate('build'),
      scenePath: 'bad.tscn', rootName: 'Main', rootType: 'Node3D',
      nodes: [{ name: 'Torso', type: 'BoneAttachment3D', boneName: 'spine' }],
    }, workspace),
    /must be a child of a Skeleton3D/,
  );
}));

test('Godot validation reports undefined scene resource references', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'graph-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'graph-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'graph-game', ...await plan.gate('write'),
    files: [{
      path: 'main.tscn',
      content: '[gd_scene load_steps=2 format=3]\n\n[node name="Main" type="Node2D"]\n\n[node name="Shape" type="CollisionShape2D" parent="."]\nshape = SubResource("MissingShape_1")\n',
    }],
  }, workspace);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'graph-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error: string) => error.includes('references undefined SubResource: MissingShape_1')));
}));

test('Godot runtime validation reports unavailable when the configured binary cannot be used', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'runtime-missing');
  await dispatchGodotTool('motion_godot_create_project', { name: 'runtime-missing', ...plan.createGate }, workspace);
  await withGodotBinary(path.join(workspace, 'missing-godot'), async () => {
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: 'runtime-missing', ...await plan.gate('validate'), runtime: true, runtimeIterations: 2, runtimeTimeoutMs: 5000,
    }, workspace) as any;
    assert.equal(validation.ok, false);
    assert.equal(validation.runtime.status, 'unavailable');
    assert.ok(validation.errors.some((error: string) => error.includes('GODOT_BINARY_UNAVAILABLE')));
  });
  const savedPlan = await new GameExecutionStore(workspace).getPlan(plan.plan.id);
  assert.ok(savedPlan.evidence.some(item => item.kind === 'godot-runtime-validation' && item.passed === false));
  await assert.rejects(
    dispatchGodotTool('motion_godot_validate_project', { id: 'runtime-missing', ...await plan.gate('validate'), runtime: true, runtimeIterations: 0 }, workspace),
    /runtimeIterations must be an integer/,
  );
}));

test('Godot runtime validation runs import and boot checks in a temporary copy', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'runtime-pass');
  await dispatchGodotTool('motion_godot_create_project', { name: 'runtime-pass', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'runtime-pass' }, workspace) as any;
  const binary = await fakeGodotBinary(workspace, fakeGodotPass);
  await withGodotBinary(binary, async () => {
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: 'runtime-pass', ...await plan.gate('validate'), runtime: true, runtimeIterations: 3, runtimeTimeoutMs: 5000,
    }, workspace) as any;
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.equal(validation.runtime.status, 'passed');
    assert.equal(validation.runtime.binary.source, 'env');
    assert.match(validation.runtime.binary.version, /4\.7\.2/);
    assert.deepEqual(validation.runtime.commands.map((command: any) => command.name), ['version', 'import', 'boot']);
    assert.ok(validation.runtime.copiedFiles >= 3);
  });
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'runtime-pass' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  await assert.rejects(readFile(path.join(workspace, 'godot-projects', 'runtime-pass', '.godot', 'imported.txt'), 'utf8'), /ENOENT/);
  const savedPlan = await new GameExecutionStore(workspace).getPlan(plan.plan.id);
  assert.ok(savedPlan.evidence.some(item => item.kind === 'godot-runtime-validation' && item.passed === true && item.projectRevision === after.revision));
}));

test('Godot runtime validation fails on script errors even when the process exits zero', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'runtime-error');
  await dispatchGodotTool('motion_godot_create_project', { name: 'runtime-error', ...plan.createGate }, workspace);
  const binary = await fakeGodotBinary(workspace, fakeGodotPass.replace('echo "boot ok"', 'echo "SCRIPT ERROR: Parse Error: Expected expression" >&2'));
  await withGodotBinary(binary, async () => {
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: 'runtime-error', ...await plan.gate('validate'), runtime: true, runtimeTimeoutMs: 5000,
    }, workspace) as any;
    assert.equal(validation.ok, false);
    assert.equal(validation.runtime.status, 'failed');
    assert.ok(validation.errors.some((error: string) => error.includes('Godot boot error: SCRIPT ERROR')));
  });
}));

test('Godot runtime validation times out a hanging headless command', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'runtime-timeout');
  await dispatchGodotTool('motion_godot_create_project', { name: 'runtime-timeout', ...plan.createGate }, workspace);
  const binary = await fakeGodotBinary(workspace, fakeGodotPass.replace('echo "import ok"', 'sleep 5'));
  await withGodotBinary(binary, async () => {
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: 'runtime-timeout', ...await plan.gate('validate'), runtime: true, runtimeTimeoutMs: 1000,
    }, workspace) as any;
    assert.equal(validation.ok, false);
    assert.equal(validation.runtime.status, 'timed_out');
    assert.ok(validation.errors.some((error: string) => error.includes('Godot import command timed out')));
  });
}));

test('Godot Android export preparation writes a gated preset, placeholder icon, and orientation without claiming an APK', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'android-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'android-game', displayName: 'Android Game', ...plan.createGate }, workspace);
  const prepared = await dispatchGodotTool('motion_godot_prepare_android_export', {
    id: 'android-game', ...await plan.gate('prepare'),
    packageName: 'com.example.androidgame', versionName: '1.2.0', versionCode: 12, orientation: 'portrait',
  }, workspace) as any;
  assert.equal(prepared.apkBuilt, false);
  assert.equal(prepared.presetPath, 'export_presets.cfg');
  assert.equal(prepared.presetIndex, 0);
  assert.equal(prepared.packageName, 'com.example.androidgame');
  assert.equal(prepared.versionCode, 12);
  assert.equal(prepared.orientation, 'portrait');
  assert.deepEqual(prepared.icon, { path: 'icon.svg', generated: true });
  assert.equal(prepared.exportPath, './builds/android/android-game.apk');
  assert.equal(prepared.readiness.exportTemplates, 'unverified');
  assert.equal(prepared.readiness.signing, 'debug-default');
  assert.ok(prepared.warnings.some((warning: string) => warning.includes('no APK or AAB was built')));

  const directory = path.join(workspace, 'godot-projects', 'android-game');
  const presetText = await readFile(path.join(directory, 'export_presets.cfg'), 'utf8');
  assert.match(presetText, /\[preset\.0\]/);
  assert.match(presetText, /platform="Android"/);
  assert.match(presetText, /architectures\/arm64-v8a=true/);
  assert.match(presetText, /package\/unique_name="com\.example\.androidgame"/);
  assert.match(presetText, /version\/code=12/);
  assert.match(presetText, /version\/name="1\.2\.0"/);
  const projectText = await readFile(path.join(directory, 'project.godot'), 'utf8');
  assert.match(projectText, /config\/icon="res:\/\/icon\.svg"/);
  assert.match(projectText, /window\/handheld\/orientation="portrait"/);
  assert.match(await readFile(path.join(directory, 'icon.svg'), 'utf8'), /<svg/);

  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'android-game', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.equal(validation.android.presetPresent, true);
  assert.equal(validation.android.presets.length, 1);
  assert.equal(validation.android.presets[0].packageName, 'com.example.androidgame');
  assert.equal(validation.android.presets[0].arm64, true);
  assert.ok(validation.warnings.some((warning: string) => warning.includes('Android preset checks are static')));
}));

test('Godot Android export preparation preserves other presets and reuses an existing icon', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'preset-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'preset-game', ...plan.createGate }, workspace);
  const customIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#123456"/></svg>\n';
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'preset-game', ...await plan.gate('write'),
    files: [
      { path: 'art/launcher.svg', content: customIcon },
      {
        path: 'export_presets.cfg',
        content: '[preset.0]\n\nname="Windows Desktop"\nplatform="Windows Desktop"\nrunnable=true\nexport_path="./builds/windows/preset-game.exe"\n\n[preset.0.options]\n\ncustom_template/debug=""\n\n[preset.1]\n\nname="Android"\nplatform="Android"\nrunnable=true\nexport_path="./old.apk"\n\n[preset.1.options]\n\npackage/unique_name="com.stale.old"\nversion/code=1\nversion/name="0.1"\n',
      },
    ],
  }, workspace);
  const prepared = await dispatchGodotTool('motion_godot_prepare_android_export', {
    id: 'preset-game', ...await plan.gate('prepare'),
    packageName: 'org.example.presetgame', versionName: '2.0', versionCode: 20, iconPath: 'art/launcher.svg',
  }, workspace) as any;
  assert.equal(prepared.presetIndex, 1);
  assert.deepEqual(prepared.icon, { path: 'art/launcher.svg', generated: false });
  const directory = path.join(workspace, 'godot-projects', 'preset-game');
  const presetText = await readFile(path.join(directory, 'export_presets.cfg'), 'utf8');
  assert.match(presetText, /name="Windows Desktop"/);
  assert.match(presetText, /preset-game\.exe/);
  assert.match(presetText, /package\/unique_name="org\.example\.presetgame"/);
  assert.doesNotMatch(presetText, /com\.stale\.old/);
  assert.equal((presetText.match(/platform="Android"/g) ?? []).length, 1);
  assert.equal(await readFile(path.join(directory, 'art', 'launcher.svg'), 'utf8'), customIcon);
  const projectText = await readFile(path.join(directory, 'project.godot'), 'utf8');
  assert.match(projectText, /config\/icon="res:\/\/art\/launcher\.svg"/);
}));

test('Godot Android export preparation rejects invalid inputs without writing', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'reject-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'reject-game', ...plan.createGate }, workspace);
  const before = await dispatchGodotTool('motion_godot_get_project', { id: 'reject-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_prepare_android_export', {
      id: 'reject-game', ...await plan.gate('prepare'),
      packageName: 'Not A Package', versionName: '1.0', versionCode: 1,
    }, workspace),
    /packageName/,
  );
  const after = await dispatchGodotTool('motion_godot_get_project', { id: 'reject-game' }, workspace) as any;
  assert.equal(after.revision, before.revision);
  assert.ok(!after.files.some((file: any) => file.path === 'export_presets.cfg'));
}));

test('Godot validation reports invalid Android export presets', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'broken-preset');
  await dispatchGodotTool('motion_godot_create_project', { name: 'broken-preset', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'broken-preset', ...await plan.gate('write'),
    files: [{
      path: 'export_presets.cfg',
      content: '[preset.0]\n\nname="Android"\nplatform="Android"\nrunnable=true\nexport_path="./builds/android/broken-preset.apk"\n\n[preset.0.options]\n\narchitectures/arm64-v8a=true\npackage/unique_name="invalid package"\n',
    }],
  }, workspace);
  const validation = await dispatchGodotTool('motion_godot_validate_project', { id: 'broken-preset', ...await plan.gate('validate') }, workspace) as any;
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error: string) => error.includes('package/unique_name')));
  assert.ok(validation.errors.some((error: string) => error.includes('version/code')));
  assert.equal(validation.android.presets.length, 1);
}));

test('Godot archive export writes a revision-bound ZIP without cache or transaction files', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'archive-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'archive-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_prepare_android_export', {
    id: 'archive-game', ...await plan.gate('prepare'),
    packageName: 'com.example.archivegame', versionName: '1.0', versionCode: 1,
  }, workspace);
  const gate = await plan.gate('archive');
  const archived = await dispatchGodotTool('motion_godot_export_archive', { id: 'archive-game', ...gate }, workspace) as any;
  assert.equal(archived.filename, 'archive-game.zip');
  assert.equal(archived.revision, gate.expectedRevision);
  assert.ok(archived.fileCount >= 6);
  const bytes = await readFile(archived.archivePath);
  assert.equal(bytes.length, archived.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), archived.sha256);
  const entries = readProjectZip(bytes);
  for (const expected of [
    'archive-game/project.godot',
    'archive-game/main.tscn',
    'archive-game/scripts/main.gd',
    'archive-game/export_presets.cfg',
    'archive-game/icon.svg',
    'archive-game/project.json',
  ]) {
    assert.ok(entries.has(expected), expected);
  }
  for (const name of entries.keys()) {
    assert.ok(!name.includes('.opengame-transactions'), name);
    assert.ok(!name.includes('/.godot/'), name);
  }
  const replayed = await dispatchGodotTool('motion_godot_export_archive', { id: 'archive-game', ...gate }, workspace) as any;
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.archiveId, archived.archiveId);
  const project = await dispatchGodotTool('motion_godot_get_project', { id: 'archive-game' }, workspace) as any;
  assert.equal(project.revision, archived.revision);
  // If the archived ZIP disappeared, the same request must re-export
  // instead of replaying a dead archiveId.
  await rm(archived.archivePath);
  const reexported = await dispatchGodotTool('motion_godot_export_archive', { id: 'archive-game', ...gate }, workspace) as any;
  assert.notEqual(reexported.replayed, true);
  assert.notEqual(reexported.archiveId, archived.archiveId);
  const reexportedBytes = await readFile(reexported.archivePath);
  assert.equal(createHash('sha256').update(reexportedBytes).digest('hex'), reexported.sha256);
  // After the project changes, reusing the requestId with the new
  // expectedRevision conflicts explicitly instead of replaying stale data.
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'archive-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/extra.gd', content: 'extends Node\n' }],
  }, workspace);
  const changed = await dispatchGodotTool('motion_godot_get_project', { id: 'archive-game' }, workspace) as any;
  await assert.rejects(
    dispatchGodotTool('motion_godot_export_archive', { id: 'archive-game', ...gate, expectedRevision: changed.revision }, workspace),
    /REQUEST_ID_CONFLICT/,
  );
}));

test('Godot archive export rejects a stale revision', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'stale-archive');
  await dispatchGodotTool('motion_godot_create_project', { name: 'stale-archive', ...plan.createGate }, workspace);
  const gate = await plan.gate('archive');
  await assert.rejects(
    dispatchGodotTool('motion_godot_export_archive', { id: 'stale-archive', ...gate, expectedRevision: '0'.repeat(64) }, workspace),
    /REVISION|revision/,
  );
}));

test('Godot prepared transaction recovery rolls back partial writes without overwriting foreign changes', () => temporaryWorkspace(async workspace => {
  const plan = await godotExecution(workspace, 'recover-game');
  await dispatchGodotTool('motion_godot_create_project', { name: 'recover-game', ...plan.createGate }, workspace);
  await dispatchGodotTool('motion_godot_write_files', {
    id: 'recover-game', ...await plan.gate('write'),
    files: [{ path: 'scripts/state.gd', content: 'extends Node\n# old\n' }],
  }, workspace);
  const directory = path.join(workspace, 'godot-projects', 'recover-game');
  const target = path.join(directory, 'scripts', 'state.gd');
  const oldContent = await readFile(target, 'utf8');
  const newContent = 'extends Node\n# partial\n';
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const transaction = path.join(directory, '.opengame-transactions', 'fixture');
  await mkdir(path.join(transaction, 'old'), { recursive: true });
  await writeFile(path.join(transaction, 'old', '0'), oldContent);
  const metadataHash = hash(await readFile(path.join(directory, 'project.json'), 'utf8'));
  await writeFile(path.join(transaction, 'journal.json'), JSON.stringify({
    state: 'prepared',
    changes: [{ path: 'scripts/state.gd', before: hash(oldContent), after: hash(newContent) }],
    directories: [],
    metadataBefore: metadataHash,
    metadataAfter: metadataHash,
  }));
  await writeFile(target, newContent);
  await dispatchGodotTool('motion_godot_get_project', { id: 'recover-game' }, workspace);
  assert.equal(await readFile(target, 'utf8'), oldContent);
}));
