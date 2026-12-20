// Per-game Android export preset generation (Actions APK path).
// Regression: the script used to rewrite export_presets.cfg with
// include_filter="", extensions_support=false and Gradle off, so an APK
// built by .github/workflows/build-game-apk.yml silently dropped every
// bundled GDExtension addon (Terrain3D / Voxel Tools / Effekseer .so +
// descriptor) even though prepare_android_export had set the preset up
// correctly. The script must synthesize the same addon settings as
// androidPresetAddonSettings() and preserve non-Android presets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoRoot, 'scripts', 'prepare-game-export-preset.mjs');

function makeProject(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'opengame-preset-'));
  writeFileSync(path.join(dir, 'project.godot'), 'config_version=5\n');
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

function runPreset(dir: string): string {
  execFileSync(process.execPath,
    [script, dir, 'com.oasis.maker.game', 'Addon Game', '0.2.0', '7'],
    { encoding: 'utf8' });
  return readFileSync(path.join(dir, 'export_presets.cfg'), 'utf8');
}

test('addon project preset keeps extensions, Gradle and .so/descriptor include filter', () => {
  const dir = makeProject({
    'addons/terrain_3d/terrain.gdextension': '[configuration]\nentry_symbol="terrain_3d_init"\n',
    'addons/terrain_3d/bin/libterrain.android.release.arm64.so': 'fake-so',
    'addons/effekseer/effekseer.gdextension': '[configuration]\nentry_symbol="effekseer_library_init"\n',
    'export_presets.cfg': [
      '[preset.0]', '', 'name="Linux Dedicated Server"', 'platform="Linux"',
      'include_filter=""', '', '[preset.0.options]', '',
      'variant/extensions_support=false', '',
      '[preset.1]', '', 'name="Android"', 'platform="Android"',
      'include_filter="*.json"', '', '[preset.1.options]', '',
      'variant/extensions_support=true', 'gradle_build/use_gradle_build=true', '',
    ].join('\n'),
  });
  try {
    const preset = runPreset(dir);
    // Non-Android preset (dedicated server) survives untouched.
    assert.match(preset, /name="Linux Dedicated Server"/);
    // Android preset is preset.1 (existing index reused), addon-ready.
    assert.match(preset, /\[preset\.1\][\s\S]*platform="Android"/);
    assert.match(preset, /variant\/extensions_support=true/);
    assert.match(preset, /gradle_build\/use_gradle_build=true/);
    const include = preset.match(/\[preset\.1\][\s\S]*?include_filter="([^"]*)"/);
    assert.ok(include, 'android include_filter present');
    for (const pattern of ['*.so', '*.gdextension', '*.json']) {
      assert.ok(include[1].split(',').includes(pattern),
        `include_filter ${include[1]} must contain ${pattern}`);
    }
    assert.match(preset, /package\/unique_name="com\.oasis\.maker\.game"/);
    assert.match(preset, /version\/code=7/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plain project keeps the proven non-Gradle preset', () => {
  const dir = makeProject({});
  try {
    const preset = runPreset(dir);
    assert.match(preset, /platform="Android"/);
    assert.match(preset, /variant\/extensions_support=false/);
    assert.match(preset, /gradle_build\/use_gradle_build=false/);
    assert.match(preset, /include_filter=""/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('descriptor without existing preset still synthesizes addon settings', () => {
  const dir = makeProject({
    'addons/zylann.voxel/voxel.gdextension': '[configuration]\nentry_symbol="voxel_library_init"\n',
  });
  try {
    const preset = runPreset(dir);
    assert.match(preset, /variant\/extensions_support=true/);
    assert.match(preset, /gradle_build\/use_gradle_build=true/);
    assert.match(preset, /include_filter="\*\.so,\*\.gdextension,LICENSE\*/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('multiplayer project preset enables the INTERNET permission, plain project does not', () => {
  // Android blocks every socket (ENet/WebSocket/HTTP) unless the export
  // preset sets permissions/internet=true; Godot defaults it to false, so
  // a Maker multiplayer APK could never reach its dedicated server.
  const dir = makeProject({
    'scripts/net.gd': 'extends Node\nvar peer := ENetMultiplayerPeer.new()\n',
  });
  try {
    assert.match(runPreset(dir), /permissions\/internet=true/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const plain = makeProject({ 'scripts/main.gd': 'extends Node\n' });
  try {
    assert.match(runPreset(plain), /permissions\/internet=false/);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

test('preset rewrite preserves existing internet and custom permissions', () => {
  const dir = makeProject({
    'export_presets.cfg': [
      '[preset.0]', '', 'name="Android"', 'platform="Android"',
      'include_filter=""', '', '[preset.0.options]', '',
      'permissions/internet=true',
      'permissions/custom_permissions=PackedStringArray("android.permission.VIBRATE")', '',
    ].join('\n'),
  });
  try {
    const preset = runPreset(dir);
    assert.match(preset, /permissions\/internet=true/);
    assert.match(preset,
      /permissions\/custom_permissions=PackedStringArray\("android\.permission\.VIBRATE"\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('authored HTTPRequest scene node enables the INTERNET permission', () => {
  // A scene can carry an HTTPRequest node while no script names the
  // class ($HTTPRequest.request(...)); the APK still needs INTERNET.
  const dir = makeProject({
    'main.tscn': '[gd_scene format=3]\n[node name="Main" type="Node"]\n[node name="HTTPRequest" type="HTTPRequest" parent="."]\n',
    'scripts/main.gd': 'extends Node\nfunc go(): $HTTPRequest.request("https://example.com")\n',
  });
  try {
    assert.match(runPreset(dir), /permissions\/internet=true/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
