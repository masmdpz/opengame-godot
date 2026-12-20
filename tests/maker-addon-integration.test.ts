// Unified addon integration contract: Jolt consistency across genres,
// GDExtension descriptor parsing (all library key forms, res:// paths),
// license attribution labeling, addon-aware Android preset settings, and
// the runtime probe report parser. No addon binary is bundled anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { godotStarterProjectText } from '../godot-projects.ts';
import { MAKER_GENRES } from '../shared/maker-genres.ts';
import { detectPhysicsEngine } from '../shared/maker-physics-nav.ts';
import {
  INTEGRATION_PROBE_GD,
  androidPresetAddonSettings,
  auditAddonIntegrations,
  parseGdextensionDescriptor,
  parseIntegrationProbeOutput,
} from '../shared/maker-addon-integration.ts';

const JOLT_PROJECT = 'config_version=5\n\n[physics]\n\n3d/physics_engine="Jolt Physics"\n';

test('every genre scaffold starts from a project that selects built-in Jolt', () => {
  assert.ok(MAKER_GENRES.length >= 10);
  for (const genre of MAKER_GENRES) {
    const detected = detectPhysicsEngine(godotStarterProjectText(`Genre ${genre}`));
    assert.equal(detected.effective, 'Jolt Physics', genre);
    assert.equal(detected.degraded, false, genre);
  }
});

test('descriptor parser accepts plain android.arm64 with res:// path (Effekseer form)', () => {
  const descriptor = [
    '[configuration]',
    'entry_symbol = "effekseer_library_init"',
    'compatibility_minimum = "4.2"',
    '',
    '[libraries]',
    'android.arm64 = "res://addons/effekseer/bin/android/libeffekseer.arm64.so"',
    'linux.x86_64 = "res://addons/effekseer/bin/linux/libeffekseer.so"',
  ].join('\n');
  const parsed = parseGdextensionDescriptor(
    'addons/effekseer/effekseer.gdextension',
    descriptor,
    ['addons/effekseer/effekseer.gdextension', 'addons/effekseer/bin/android/libeffekseer.arm64.so'],
  );
  assert.equal(parsed.entrySymbol, 'effekseer_library_init');
  assert.deepEqual(parsed.androidArm64Libraries, ['addons/effekseer/bin/android/libeffekseer.arm64.so']);
  assert.deepEqual(parsed.missingAndroidArm64, []);
  assert.equal(parsed.incompatibleWithTarget, false);
});

test('descriptor parser resolves relative debug/release libraries and reports missing .so', () => {
  const descriptor = [
    '[configuration]',
    'entry_symbol = "terrain_library_init"',
    'compatibility_minimum = "4.6"',
    '[libraries]',
    'android.arm64.single.debug = "bin/libterrain.android.debug.arm64.so"',
    'android.arm64.single.release = "bin/libterrain.android.release.arm64.so"',
  ].join('\n');
  const parsed = parseGdextensionDescriptor(
    'addons/terrain_3d/terrain.gdextension',
    descriptor,
    ['addons/terrain_3d/bin/libterrain.android.debug.arm64.so'],
  );
  assert.deepEqual(parsed.missingAndroidArm64, ['addons/terrain_3d/bin/libterrain.android.release.arm64.so']);
});

test('descriptor newer than Godot 4.7.2 is labeled incompatible, missing minimum is unverified', () => {
  const future = parseGdextensionDescriptor('addons/x/x.gdextension', [
    '[configuration]', 'entry_symbol = "x_init"', 'compatibility_minimum = "4.9"',
    '[libraries]', 'android.arm64 = "bin/libx.so"',
  ].join('\n'), ['addons/x/bin/libx.so']);
  assert.equal(future.incompatibleWithTarget, true);
  assert.ok(future.warnings.some(warning => warning.includes('newer than the target')));
  const unknown = parseGdextensionDescriptor('addons/x/x.gdextension', [
    '[configuration]', 'entry_symbol = "x_init"',
    '[libraries]', 'android.arm64 = "bin/libx.so"',
  ].join('\n'), ['addons/x/bin/libx.so']);
  assert.ok(unknown.warnings.some(warning => warning.includes('unverified')));
});

test('audit labels absent addons as fallback and never claims them', () => {
  const audit = auditAddonIntegrations({ projectFiles: ['project.godot'], projectText: JOLT_PROJECT });
  const byId = Object.fromEntries(audit.integrations.map(entry => [entry.id, entry]));
  assert.equal(byId.jolt.status, 'builtin-ready');
  assert.equal(byId.recast.status, 'builtin-ready');
  for (const id of ['terrain3d', 'voxel-tools', 'effekseer']) {
    assert.equal(byId[id].status, 'absent-fallback', id);
    assert.match(byId[id].statusLabel, /absent; fallback/, id);
  }
  assert.ok(audit.attributions.some(line => line.includes('Jolt Physics')));
  assert.ok(!audit.attributions.some(line => line.includes('Terrain3D')));
});

test('audit flags present addon without LICENSE and missing .so as unusable', () => {
  const descriptor = [
    '[configuration]', 'entry_symbol = "effekseer_library_init"', 'compatibility_minimum = "4.2"',
    '[libraries]', 'android.arm64 = "res://addons/effekseer/bin/android/libeffekseer.arm64.so"',
  ].join('\n');
  const audit = auditAddonIntegrations({
    projectFiles: ['project.godot', 'addons/effekseer/effekseer.gdextension'],
    projectText: 'config_version=5\n',
    descriptorTexts: { 'addons/effekseer/effekseer.gdextension': descriptor },
  });
  const effekseer = audit.integrations.find(entry => entry.id === 'effekseer')!;
  assert.equal(effekseer.status, 'present-unusable');
  assert.equal(effekseer.licenseFilePresent, false);
  assert.ok(effekseer.missing.includes('addons/effekseer/bin/android/libeffekseer.arm64.so'));
  assert.ok(audit.warnings.some(warning => warning.includes('no upstream LICENSE')));
  const jolt = audit.integrations.find(entry => entry.id === 'jolt')!;
  assert.equal(jolt.status, 'builtin-degraded');
});

test('audit marks complete addon usable with attribution', () => {
  const descriptor = [
    '[configuration]', 'entry_symbol = "terrain_library_init"', 'compatibility_minimum = "4.6"',
    '[libraries]', 'android.arm64.single.release = "bin/libterrain.android.release.arm64.so"',
  ].join('\n');
  const audit = auditAddonIntegrations({
    projectFiles: [
      'project.godot',
      'addons/terrain_3d/terrain.gdextension',
      'addons/terrain_3d/bin/libterrain.android.release.arm64.so',
      'addons/terrain_3d/LICENSE',
    ],
    projectText: JOLT_PROJECT,
    descriptorTexts: { 'addons/terrain_3d/terrain.gdextension': descriptor },
  });
  const terrain = audit.integrations.find(entry => entry.id === 'terrain3d')!;
  assert.equal(terrain.status, 'present-usable');
  assert.match(terrain.statusLabel, /release library only/);
  assert.ok(audit.warnings.some(warning => warning.includes('no debug/editor library')));
  assert.equal(terrain.licenseFilePresent, true);
  assert.ok(audit.attributions.some(line => line.includes('Terrain3D')));
});

test('android preset settings are addon-aware and keep plain games non-Gradle', () => {
  const plain = androidPresetAddonSettings(false);
  assert.deepEqual(
    { e: plain.extensionsSupport, g: plain.gradleBuild, f: plain.includeFilter },
    { e: false, g: false, f: '' },
  );
  const addon = androidPresetAddonSettings(true);
  assert.equal(addon.extensionsSupport, true);
  assert.equal(addon.gradleBuild, true);
  assert.ok(addon.includeFilter.includes('*.so'));
  assert.ok(addon.includeFilter.includes('*.gdextension'));
  assert.ok(addon.includeFilter.includes('LICENSE'),
    'addon LICENSE notices must be included in the APK, not only the ZIP');
  assert.match(addon.label, /unverified/);
});

test('probe script and parser round-trip the integration report', () => {
  assert.match(INTEGRATION_PROBE_GD, /OPENGAME_PROBE/);
  assert.match(INTEGRATION_PROBE_GD, /ClassDB\.class_exists/);
  assert.ok(INTEGRATION_PROBE_GD.includes('Terrain3D'));
  assert.ok(INTEGRATION_PROBE_GD.includes('EffekseerEmitter3D'));
  const parsed = parseIntegrationProbeOutput([
    'Godot Engine v4.7.2.stable',
    'OPENGAME_PROBE {"godot":"4.7.2-stable","physics_engine":"Jolt Physics","classes":{"Terrain3D":false,"NavigationServer3D":true}}',
  ].join('\n'));
  assert.equal(parsed?.physicsEngine, 'Jolt Physics');
  assert.equal(parsed?.classes.NavigationServer3D, true);
  assert.equal(parsed?.classes.Terrain3D, false);
  assert.equal(parseIntegrationProbeOutput('no probe here'), null);
  assert.equal(parseIntegrationProbeOutput('OPENGAME_PROBE {broken'), null);
});
