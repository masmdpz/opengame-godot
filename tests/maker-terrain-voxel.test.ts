import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { findGodotTemplate } from '../shared/godot-templates.ts';
import {
  TERRAIN_VOXEL_ADDONS,
  detectTerrainVoxelAddons,
  resolveTerrainVoxel,
} from '../shared/maker-terrain-voxel.ts';

test('addon catalogue pins MIT upstreams verified for Godot 4.7.2', () => {
  assert.equal(TERRAIN_VOXEL_ADDONS.terrain3d.repository, 'TokisanGames/Terrain3D');
  assert.equal(TERRAIN_VOXEL_ADDONS.terrain3d.license, 'MIT');
  assert.match(TERRAIN_VOXEL_ADDONS.terrain3d.godotSupport, /4\.5-4\.8/);
  assert.equal(TERRAIN_VOXEL_ADDONS['voxel-tools'].repository, 'Zylann/godot_voxel');
  assert.equal(TERRAIN_VOXEL_ADDONS['voxel-tools'].license, 'MIT');
  assert.match(TERRAIN_VOXEL_ADDONS['voxel-tools'].verifiedRelease, /GDExtension/);
});

test('detection requires descriptor plus Android ARM64 library', () => {
  const empty = detectTerrainVoxelAddons(['project.godot', 'main.tscn']);
  assert.equal(empty.terrain3d.usableForAndroid, false);
  assert.equal(empty['voxel-tools'].usableForAndroid, false);
  assert.ok(empty.terrain3d.missing.length >= 3);

  const descriptorOnly = detectTerrainVoxelAddons([
    'addons/terrain_3d/terrain.gdextension',
    'addons/zylann.voxel/voxel.gdextension',
  ]);
  assert.equal(descriptorOnly.terrain3d.descriptorPresent, true);
  assert.equal(descriptorOnly.terrain3d.usableForAndroid, false);
  assert.equal(descriptorOnly['voxel-tools'].usableForAndroid, false);

  const full = detectTerrainVoxelAddons([
    'addons/terrain_3d/terrain.gdextension',
    'addons/terrain_3d/bin/libterrain.android.debug.arm64.so',
    'addons/terrain_3d/bin/libterrain.android.release.arm64.so',
    'addons/zylann.voxel/voxel.gdextension',
    'addons/zylann.voxel/bin/libvoxel.android.editor.arm64.so',
    'addons/zylann.voxel/bin/libvoxel.android.template_release.arm64.so',
  ]);
  assert.equal(full.terrain3d.usableForAndroid, true);
  assert.deepEqual(full.terrain3d.missing, []);
  assert.equal(full['voxel-tools'].usableForAndroid, true);
  assert.deepEqual(full['voxel-tools'].missing, []);

  // Desktop-only libraries never count as Android-ready.
  const desktopOnly = detectTerrainVoxelAddons([
    'addons/terrain_3d/terrain.gdextension',
    'addons/terrain_3d/bin/libterrain.linux.debug.x86_64.so',
    'addons/terrain_3d/bin/libterrain.windows.release.x86_64.dll',
  ]);
  assert.equal(desktopOnly.terrain3d.usableForAndroid, false);
});

test('terrain prompt without addon degrades to labeled procedural fallback', () => {
  const resolved = resolveTerrainVoxel({
    prompt: 'Game open world dengan terrain perbukitan luas untuk dijelajahi',
  });
  assert.equal(resolved.terrain.requested, true);
  assert.equal(resolved.terrain.mode, 'procedural-fallback');
  assert.equal(resolved.terrain.fallback?.template, 'terrain-generator');
  assert.match(resolved.terrain.warning ?? '', /Terrain3D degraded \(labeled\)/);
  assert.match(resolved.terrain.warning ?? '', /not explicitly selected/);
  assert.doesNotMatch(resolved.terrain.warning ?? '', /not bundled with OpenGame/);
  assert.equal(resolved.voxel.mode, 'none');
  assert.equal(resolved.warnings.length, 1);
  assert.match(resolved.planLines.join('\n'), /Procedural terrain fallback/);
});

test('explicit Terrain3D request with addon present resolves to addon mode', () => {
  const resolved = resolveTerrainVoxel(
    { prompt: 'Pakai Terrain3D untuk map besar', terrain: 'terrain3d' },
    {
      projectFiles: [
        'addons/terrain_3d/terrain.gdextension',
        'addons/terrain_3d/bin/libterrain.android.release.arm64.so',
      ],
    },
  );
  assert.equal(resolved.terrain.explicitAddon, true);
  assert.equal(resolved.terrain.mode, 'addon');
  assert.equal(resolved.terrain.warning, undefined);
  assert.match(resolved.planLines.join('\n'), /max_regions=128/);
  assert.match(resolved.planLines.join('\n'), /data_directory=res:\/\/terrain_data/);
  assert.match(resolved.planLines.join('\n'), /import_images/);
  assert.match(resolved.planLines.join('\n'), /on-device loading is unverified/);
});

test('voxel prompt without addon degrades; explicit none and negation win', () => {
  const voxel = resolveTerrainVoxel({
    prompt: 'Game voxel seperti Minecraft, blok bisa digali dan dihancurkan',
  });
  assert.equal(voxel.voxel.mode, 'procedural-fallback');
  assert.equal(voxel.voxel.fallback?.template, 'voxel-terrain-fallback');
  assert.match(voxel.voxel.warning ?? '', /Voxel Tools degraded \(labeled\)/);
  assert.match(voxel.voxel.warning ?? '', /no infinite streaming/);

  const disabled = resolveTerrainVoxel({
    prompt: 'Game voxel minecraft',
    voxel: 'none',
    terrain: 'none',
  });
  assert.equal(disabled.voxel.mode, 'none');
  assert.equal(disabled.terrain.mode, 'none');
  assert.deepEqual(disabled.warnings, []);

  const negated = resolveTerrainVoxel({
    prompt: 'Game balap arena datar, tanpa terrain dan tanpa voxel',
  });
  assert.equal(negated.terrain.mode, 'none');
  assert.equal(negated.voxel.mode, 'none');
});

test('procedural option forces fallback even when the addon is present', () => {
  const resolved = resolveTerrainVoxel(
    { prompt: 'terrain bukit', terrain: 'procedural' },
    {
      projectFiles: [
        'addons/terrain_3d/terrain.gdextension',
        'addons/terrain_3d/bin/libterrain.android.debug.arm64.so',
        'addons/terrain_3d/bin/libterrain.android.release.arm64.so',
      ],
    },
  );
  assert.equal(resolved.terrain.mode, 'procedural-fallback');
  assert.match(resolved.terrain.warning ?? '', /selected the procedural fallback/);
});

test('fallback templates are allowlisted and carry collision + editing', async () => {
  assert.ok(findGodotTemplate('terrain-generator'));
  assert.ok(findGodotTemplate('voxel-terrain-fallback'));

  const terrain = await readFile(
    path.join(process.cwd(), 'godot-templates', 'terrain-generator.gd'), 'utf8');
  assert.match(terrain, /HeightMapShape3D/);
  assert.match(terrain, /generate_collision/);
  assert.match(terrain, /func height_at/);

  const voxel = await readFile(
    path.join(process.cwd(), 'godot-templates', 'voxel-terrain-fallback.gd'), 'utf8');
  assert.match(voxel, /NOT the Voxel Tools addon/);
  assert.match(voxel, /func set_block/);
  assert.match(voxel, /func get_block/);
  assert.match(voxel, /ConcavePolygonShape3D/);
  assert.match(voxel, /vertex_color_as_albedo/);
  // Exposed-face meshing: neighbors that are solid cull the shared face.
  assert.match(voxel, /get_block\(cell \+ face\[0\]\) != TYPE_AIR/);
});
