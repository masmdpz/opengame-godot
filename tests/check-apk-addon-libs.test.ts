// APK addon-library gate (Actions debug APK path).
// Godot exports only the GDExtension library whose feature tags match the
// export: a debug APK carries android.debug.arm64 (or a tag-less
// android.arm64) library, never the android.release.arm64 one. The old
// workflow gate demanded every .so in the project inside the APK, so a
// Terrain3D/Voxel debug APK always failed the gate even when the export
// was correct. The gate must require exactly the debug-matching
// libraries, at their native lib/arm64-v8a/ location.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs helper without type declarations
import { zip } from '../scripts/zip.mjs';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoRoot, 'scripts', 'check-apk-addon-libs.mjs');

const TERRAIN_DESCRIPTOR = [
  '[configuration]',
  'entry_symbol = "terrain_3d_init"',
  '',
  '[libraries]',
  'android.debug.arm64 = "res://addons/terrain_3d/bin/libterrain.android.debug.arm64.so"',
  'android.release.arm64 = "res://addons/terrain_3d/bin/libterrain.android.release.arm64.so"',
  '',
].join('\n');

function makeProject(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'opengame-apk-gate-'));
  writeFileSync(path.join(dir, 'project.godot'), 'config_version=5\n');
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

function runGate(dir: string, apkEntries: string[]) {
  const apkPath = path.join(dir, 'game.apk');
  writeFileSync(apkPath, zip(apkEntries.map((name) => ({
    name, data: Buffer.from('fake'),
  }))));
  return spawnSync(process.execPath, [script, dir, apkPath], { encoding: 'utf8' });
}

test('debug APK with only the debug addon library passes the gate', () => {
  const dir = makeProject({
    'addons/terrain_3d/terrain.gdextension': TERRAIN_DESCRIPTOR,
    'addons/terrain_3d/bin/libterrain.android.debug.arm64.so': 'fake-so',
    'addons/terrain_3d/bin/libterrain.android.release.arm64.so': 'fake-so',
  });
  try {
    const result = runGate(dir, [
      'AndroidManifest.xml',
      'lib/arm64-v8a/libgodot_android.so',
      'lib/arm64-v8a/libterrain.android.debug.arm64.so',
    ]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /libterrain\.android\.debug\.arm64\.so/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('debug APK missing the debug addon library fails the gate', () => {
  const dir = makeProject({
    'addons/terrain_3d/terrain.gdextension': TERRAIN_DESCRIPTOR,
    'addons/terrain_3d/bin/libterrain.android.debug.arm64.so': 'fake-so',
    'addons/terrain_3d/bin/libterrain.android.release.arm64.so': 'fake-so',
  });
  try {
    // Release library inside the APK must not satisfy the debug gate,
    // and a same-named file outside lib/arm64-v8a/ is not a native lib.
    const result = runGate(dir, [
      'lib/arm64-v8a/libterrain.android.release.arm64.so',
      'assets/libterrain.android.debug.arm64.so',
    ]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr + result.stdout,
      /libterrain\.android\.debug\.arm64\.so/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tag-less android.arm64 library (Effekseer) is required in a debug APK', () => {
  const dir = makeProject({
    'addons/effekseer/effekseer.gdextension': [
      '[configuration]', 'entry_symbol = "effekseer_library_init"', '',
      '[libraries]',
      'android.arm64 = "res://addons/effekseer/bin/android/libeffekseer.arm64.so"',
      '',
    ].join('\n'),
    'addons/effekseer/bin/android/libeffekseer.arm64.so': 'fake-so',
  });
  try {
    const missing = runGate(dir, ['lib/arm64-v8a/libgodot_android.so']);
    assert.equal(missing.status, 1, missing.stdout + missing.stderr);
    const present = runGate(dir, ['lib/arm64-v8a/libeffekseer.arm64.so']);
    assert.equal(present.status, 0, present.stdout + present.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('descriptor without a debug-matching library fails honestly', () => {
  const dir = makeProject({
    'addons/only_release/only.gdextension': [
      '[configuration]', 'entry_symbol = "only_init"', '',
      '[libraries]',
      'android.release.arm64 = "res://addons/only_release/bin/libonly.release.so"',
      '',
    ].join('\n'),
    'addons/only_release/bin/libonly.release.so': 'fake-so',
  });
  try {
    const result = runGate(dir, ['lib/arm64-v8a/libonly.release.so']);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr + result.stdout, /no .*debug/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('project without addons passes with nothing to check', () => {
  const dir = makeProject({});
  try {
    const result = runGate(dir, ['lib/arm64-v8a/libgodot_android.so']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-precision debug key (installed extension) is required and passes', () => {
  // motion_godot_install_android_arm64_extension writes
  // android.arm64.single.debug / .single.release keys; "single" is an
  // active feature tag of the default export template.
  const dir = makeProject({
    'bin/example_native.gdextension': [
      '[configuration]', 'entry_symbol = "example_library_init"', '',
      '[libraries]',
      'android.arm64.single.debug = "res://bin/android/libexample_native.android.template_debug.arm64.so"',
      'android.arm64.single.release = "res://bin/android/libexample_native.android.template_release.arm64.so"',
      '',
    ].join('\n'),
    'bin/android/libexample_native.android.template_debug.arm64.so': 'fake-so',
    'bin/android/libexample_native.android.template_release.arm64.so': 'fake-so',
  });
  try {
    const result = runGate(dir, [
      'lib/arm64-v8a/libexample_native.android.template_debug.arm64.so',
    ]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
