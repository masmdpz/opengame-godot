// Build the combined Batch 5 Godot project used for the first real Android
// debug APK: GLB model import/instancing, textured StandardMaterial3D,
// OmniLight3D/SpotLight3D, AudioStreamPlayer3D, CharacterBody3D movement
// with a controller script, and RayCast3D sensors. Optionally installs a
// prebuilt Android ARM64 GDExtension .so pair, prepares the Android export
// preset, and validates the project (headless runtime validation when
// OPENGAME_GODOT_BIN points at a Godot binary, unless --skip-runtime).
//
// This script only generates and prepares the project. It never builds an
// APK: the actual export needs matching Godot export templates plus an
// Android SDK/JDK, and runs through the Godot editor/CLI afterwards
// (see .github/workflows/build-android.yml).
//
// Usage (from the repository root):
//   node --experimental-strip-types scripts/build-godot-android-apk-project.mjs \
//     --workspace /path/to/workspace --project-id apk-scene \
//     --package com.opengame.apkscene --version-name 0.1.0 --version-code 1 \
//     [--extension-name opengame_native --entry-symbol opengame_native_library_init \
//      --debug-so /path/to/libopengame_native.android.template_debug.arm64.so \
//      --release-so /path/to/libopengame_native.android.template_release.arm64.so] \
//     [--out /path/to/result.json] [--skip-runtime]
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
function hasFlag(name) {
  return process.argv.includes(name);
}

const workspaceArg = argValue('--workspace', null);
const projectId = argValue('--project-id', 'apk-scene');
const packageName = argValue('--package', 'com.opengame.apkscene');
const versionName = argValue('--version-name', '0.1.0');
const versionCode = Number.parseInt(argValue('--version-code', '1'), 10);
const extensionName = argValue('--extension-name', null);
const entrySymbol = argValue('--entry-symbol', null);
const className = argValue('--class-name', null);
const debugSo = argValue('--debug-so', null);
const releaseSo = argValue('--release-so', null);
const outPath = argValue('--out', null);
const skipRuntime = hasFlag('--skip-runtime');

if ((debugSo && !releaseSo) || (!debugSo && releaseSo)) {
  throw new Error('--debug-so and --release-so must be supplied together');
}
if ((debugSo || extensionName || entrySymbol) && (!extensionName || !entrySymbol || !debugSo || !releaseSo)) {
  throw new Error('Extension install requires --extension-name, --entry-symbol, --debug-so, and --release-so');
}
if (!Number.isInteger(versionCode) || versionCode < 1) {
  throw new Error('--version-code must be a positive integer');
}

let requestCounter = 0;
async function godotExecution(workspace) {
  const store = new GameExecutionStore(workspace);
  const plan = await store.createPlan({
    engine: 'godot', projectId, title: 'Android APK scene build plan', requestId: `apk-build-plan-${++requestCounter}`,
    tasks: [
      { id: 'create', title: 'Create', dependsOn: [] },
      { id: 'import', title: 'Import assets', dependsOn: ['create'] },
      { id: 'write', title: 'Write script', dependsOn: ['create'] },
      { id: 'build', title: 'Build scene', dependsOn: ['create'] },
      { id: 'install', title: 'Install extension', dependsOn: ['create'] },
      { id: 'prepare', title: 'Prepare Android export', dependsOn: ['create'] },
      { id: 'validate', title: 'Validate', dependsOn: ['create'] },
    ],
  });
  for (const task of plan.tasks) {
    await store.approveTask({ planId: plan.id, taskId: task.id, planRevision: plan.revision, projectId, engine: 'godot', requestId: `apk-build-approve-${task.id}-${++requestCounter}` });
  }
  return {
    createGate: { planId: plan.id, taskId: 'create', planRevision: plan.revision, requestId: `apk-build-create-${++requestCounter}` },
    gate: async (taskId) => {
      const project = await dispatchGodotTool('motion_godot_get_project', { id: projectId }, workspace);
      return { planId: plan.id, taskId, planRevision: plan.revision, expectedRevision: project.revision, requestId: `apk-build-${taskId}-${++requestCounter}` };
    },
  };
}

function minimalGlb() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const binary = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer)]);
  const binaryChunk = Buffer.alloc(Math.ceil(binary.length / 4) * 4);
  binary.copy(binaryChunk);
  const gltf = {
    asset: { version: '2.0', generator: 'OpenGame APK scene fixture' },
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
  const sampleCount = 8000;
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

// Minimal valid 4x4 RGBA PNG encoder (the 1x1 fixture used in unit tests has
// a bad IDAT check value that Godot's PNG decoder rejects).
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}
function solidPng(r, g, b) {
  const size = 4;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = y * (1 + size * 4) + 1 + x * 4;
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const workspace = workspaceArg ?? await mkdtemp(path.join(os.tmpdir(), 'opengame-apk-project-'));
const plan = await godotExecution(workspace);
await dispatchGodotTool('motion_godot_create_project', { name: projectId, displayName: 'APK Scene', ...plan.createGate }, workspace);
const imported = [];
for (const [source, target, bytes] of [
  ['triangle.glb', 'models/triangle.glb', minimalGlb()],
  ['tone.wav', 'audio/tone.wav', minimalWav()],
  ['ground.png', 'textures/ground.png', solidPng(90, 120, 70)],
  ['ground_normal.png', 'textures/ground_normal.png', solidPng(128, 128, 255)],
]) {
  const sourcePath = path.join(workspace, source);
  await writeFile(sourcePath, bytes);
  const result = await dispatchGodotTool('motion_godot_import_asset', {
    id: projectId, ...(await plan.gate('import')), sourcePath, targetPath: target,
  }, workspace);
  imported.push({ kind: result.kind, size: result.size, hash: result.hash, path: result.path });
}
await dispatchGodotTool('motion_godot_write_files', {
  id: projectId, ...(await plan.gate('write')),
  files: [{
    path: 'scripts/player_3d.gd',
    content: [
      'extends CharacterBody3D',
      '',
      'func _physics_process(delta: float) -> void:',
      '\tif not is_on_floor():',
      '\t\tvelocity.y -= 9.8 * delta',
      '\tvelocity.x = 0.5',
      '\tvelocity.z = 0.0',
      '\tmove_and_slide()',
      '\tvar ground_check := $GroundCheck as RayCast3D',
      '\tif ground_check != null and ground_check.is_colliding():',
      '\t\tpass',
      '',
    ].join('\n'),
  }],
}, workspace);
const built = await dispatchGodotTool('motion_godot_build_scene_3d', {
  id: projectId, ...(await plan.gate('build')),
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
    { name: 'TriangleModel', type: 'ImportedModel3D', model: 'models/triangle.glb', position: [2, 0.5, 0], scale: [2, 2, 2] },
    {
      name: 'Lamp', type: 'MeshInstance3D', position: [-2, 2, 0], mesh: { kind: 'sphere', radius: 0.3 },
      material: { albedoColor: [1, 0.8, 0.4], emissionColor: [1, 0.6, 0.2], emissionEnergy: 2, metallic: 0.2, metallicSpecular: 0.5 },
    },
    { name: 'Torch', type: 'OmniLight3D', position: [1, 2, 0], lightColor: [1, 0.7, 0.4], lightEnergy: 1.5, shadowEnabled: true, omniRange: 8, omniAttenuation: 1.2 },
    { name: 'Spot', type: 'SpotLight3D', position: [0, 4, 0], rotation: [-1.2, 0, 0], spotRange: 12, spotAngle: 35, spotAttenuation: 0.8 },
    {
      name: 'Player', type: 'CharacterBody3D', position: [0, 1, 2], script: 'scripts/player_3d.gd',
      collisionLayer: 2, collisionMask: 1, motionMode: 'grounded', upDirection: [0, 1, 0],
      slideOnCeiling: false, floorStopOnSlope: false, floorConstantSpeed: true, floorBlockOnWall: false,
      floorMaxAngleDegrees: 50, wallMinSlideAngleDegrees: 20, floorSnapLength: 0.25, safeMargin: 0.02,
      maxSlides: 8, platformOnLeave: 'addUpwardVelocity', platformFloorLayers: 3, platformWallLayers: 4,
    },
    { name: 'PlayerShape', type: 'CollisionShape3D', parent: 'Player', position: [0, 0.9, 0], shape: { kind: 'capsule', radius: 0.4, height: 1.8 } },
    { name: 'PlayerVisual', type: 'MeshInstance3D', parent: 'Player', position: [0, 0.9, 0], mesh: { kind: 'capsule', radius: 0.4, height: 1.8 } },
    {
      name: 'GroundCheck', type: 'RayCast3D', parent: 'Player', position: [0, 0.1, 0],
      raycastTargetPosition: [0, -1.2, 0], raycastCollisionMask: 1, raycastCollideWithAreas: true,
      raycastHitFromInside: true, raycastHitBackFaces: false, raycastExcludeParent: false,
    },
    {
      name: 'FountainAudio', type: 'AudioStreamPlayer3D', position: [0, 1, 0], audioStream: 'audio/tone.wav',
      autoplay: true, volumeDb: -6, pitchScale: 1.25, maxDistance: 40, unitSize: 4, maxDb: 2,
      panningStrength: 1.5, attenuationModel: 'inverseSquare', maxPolyphony: 4,
    },
    { name: 'Camera', type: 'Camera3D', position: [0, 3, 6], current: true },
    { name: 'InteractRay', type: 'RayCast3D', parent: 'Camera', raycastTargetPosition: [0, 0, -3], raycastEnabled: false },
    { name: 'Sun', type: 'DirectionalLight3D', rotation: [-0.8, -0.4, 0], shadowEnabled: true },
    { name: 'Environment', type: 'WorldEnvironment', environment: { backgroundColor: [0.05, 0.07, 0.1], ambientEnergy: 0.7 } },
  ],
}, workspace);
let installed = null;
if (debugSo && releaseSo) {
  installed = await dispatchGodotTool('motion_godot_install_android_arm64_extension', {
    id: projectId, ...(await plan.gate('install')),
    extensionName, entrySymbol, ...(className ? { className } : {}),
    sourceDebugPath: path.resolve(debugSo), sourceReleasePath: path.resolve(releaseSo),
  }, workspace);
}
const prepared = await dispatchGodotTool('motion_godot_prepare_android_export', {
  id: projectId, ...(await plan.gate('prepare')),
  packageName, versionName, versionCode, orientation: 'landscape',
}, workspace);
const validation = await dispatchGodotTool('motion_godot_validate_project', {
  id: projectId, runtime: !skipRuntime && Boolean(process.env.OPENGAME_GODOT_BIN), runtimeIterations: 180, ...(await plan.gate('validate')),
}, workspace);
const projectDirectory = path.join(workspace, 'godot-projects', projectId);
const results = {
  workspace,
  projectId,
  projectDirectory,
  apkExportPath: path.join(projectDirectory, 'builds', 'android', `${projectId}.apk`),
  imported,
  built: { nodeCount: built.nodeCount, extResources: built.extResources, subResources: built.subResources },
  installed: installed ? { extensionName: installed.extensionName, descriptorPath: installed.descriptorPath, entrySymbol: installed.entrySymbol, libraries: installed.libraries } : null,
  prepared: { apkBuilt: prepared.apkBuilt, warnings: prepared.warnings ?? [] },
  validation: { ok: validation.ok, errors: validation.errors, warnings: validation.warnings, runtime: validation.runtime ?? null },
  pending: 'The actual APK export needs matching Godot export templates plus an Android SDK/JDK, and on-device testing needs a real device (OG-P2-002).',
};
const output = JSON.stringify(results, null, 2);
if (outPath) await writeFile(outPath, output);
console.log(output);
if (!validation.ok) process.exitCode = 1;
