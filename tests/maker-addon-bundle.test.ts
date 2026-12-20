import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_ADDONS, bundledAddonTextFiles } from '../shared/maker-addon-bundle.ts';
import { parseGdextensionDescriptor } from '../shared/maker-addon-integration.ts';
import { ADDON_WORLD_GD, planMakerBrief } from '../shared/maker-planner.ts';

const vendorRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'godot-addons');

test('bundled addon libraries exist on disk, are ARM64 ELF, and match pinned SHA-256', () => {
  for (const addon of Object.values(BUNDLED_ADDONS)) {
    assert.ok(addon.libraries.length > 0, addon.id);
    for (const library of addon.libraries) {
      const relative = library.sourcePath.replace(/^vendor:/, '');
      const file = path.join(vendorRoot, relative);
      assert.ok(existsSync(file), file);
      const bytes = readFileSync(file);
      assert.equal(bytes.length, library.sizeBytes, relative);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), library.sha256, relative);
      assert.deepEqual([...bytes.subarray(0, 4)], [0x7f, 0x45, 0x4c, 0x46], relative);
      assert.equal(bytes.readUInt16LE(18), 183, `${relative} must be AArch64`);
      assert.ok(library.targetPath.startsWith('addons/'), library.targetPath);
    }
    assert.match(addon.licenseText, /MIT/, addon.id);
  }
});

test('bundled descriptors parse with Android ARM64 libraries', () => {
  for (const addon of Object.values(BUNDLED_ADDONS)) {
    const parsed = parseGdextensionDescriptor(addon.descriptorPath, addon.descriptorText, addon.libraries.map((l) => l.targetPath));
    assert.deepEqual(parsed.missingAndroidArm64, [], addon.id);
    assert.equal(parsed.androidArm64Libraries.length, addon.libraries.length, addon.id);
  }
});

test('explicit addon selections bundle libraries into the plan; auto does not', () => {
  const explicit = planMakerBrief({
    projectId: 'p1', title: 'T', prompt: 'game MOBA arena', engine: 'godot',
    genre: 'moba', terrain: 'terrain3d', voxel: 'voxel-tools', vfx: 'effekseer',
  } as never);
  assert.equal(explicit.success, true);
  const imports = explicit.plan!.steps
    .filter((step) => step.tool === 'motion_godot_import_asset')
    .map((step) => String(step.args.targetPath));
  assert.ok(imports.some((p) => p.endsWith('libterrain.android.release.arm64.so')));
  assert.ok(imports.some((p) => p.endsWith('libvoxel.android.template_release.arm64.so')));
  assert.ok(imports.some((p) => p.endsWith('libeffekseer.arm64.so')));
  const written = explicit.plan!.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => (step.args.files as Array<{ path: string }>).map((f) => f.path));
  for (const id of ['terrain3d', 'voxel-tools', 'effekseer'] as const) {
    for (const file of bundledAddonTextFiles(id)) assert.ok(written.includes(file.path), file.path);
  }
  assert.ok(!explicit.plan!.warnings.some((w) => /belum dibundel|not bundled|addon unavailable/i.test(w)));

  const auto = planMakerBrief({
    projectId: 'p2', title: 'T', prompt: 'game MOBA arena', engine: 'godot', genre: 'moba',
  } as never);
  assert.equal(auto.success, true);
  assert.ok(!auto.plan!.steps.some((step) => String(step.args.targetPath ?? '').endsWith('.so')));
});


test('addon_world configures Terrain3D and Voxel Tools for real, per node', () => {
  // Terrain3D: data directory, material, assets, runtime heightmap.
  assert.match(ADDON_WORLD_GD, /data_directory", "res:\/\/terrain_data"/);
  assert.match(ADDON_WORLD_GD, /Terrain3DMaterial/);
  assert.match(ADDON_WORLD_GD, /max_regions", 128/);
  assert.match(ADDON_WORLD_GD, /auto_shader_enabled", true/);
  assert.match(ADDON_WORLD_GD, /Terrain3DAssets/);
  assert.match(ADDON_WORLD_GD, /import_images/);
  assert.match(ADDON_WORLD_GD, /FORMAT_RF/);
  // Voxel Tools: generator TYPE channel, blocky mesher + library, viewer.
  assert.match(ADDON_WORLD_GD, /VoxelGeneratorNoise2D/);
  assert.match(ADDON_WORLD_GD, /"channel", 0/);
  assert.match(ADDON_WORLD_GD, /VoxelMesherBlocky/);
  assert.match(ADDON_WORLD_GD, /VoxelBlockyLibrary/);
  assert.match(ADDON_WORLD_GD, /VoxelBlockyModelEmpty/);
  assert.match(ADDON_WORLD_GD, /VoxelBlockyModelCube/);
  assert.match(ADDON_WORLD_GD, /VoxelViewer/);
  assert.match(ADDON_WORLD_GD, /view_distance", 64/);
  // One node per addon: the node name selects the addon, no duplicates.
  assert.match(ADDON_WORLD_GD, /begins_with\("Voxel"\)/);
  assert.match(ADDON_WORLD_GD, /begins_with\("Terrain"\)/);
  // Honest degradation when the extension/API is absent.
  assert.match(ADDON_WORLD_GD, /terrain3d-node-only/);
  assert.match(ADDON_WORLD_GD, /voxel-tools-node-only/);
  assert.match(ADDON_WORLD_GD, /class_exists\("Terrain3D"\)/);
  assert.match(ADDON_WORLD_GD, /class_exists\("VoxelTerrain"\)/);
});

test('pure 2D brief does not bundle 3D terrain/voxel addons', () => {
  const result = planMakerBrief({
    projectId: 'p2d', title: 'T', prompt: 'aplikasi gambar 2d', engine: 'godot',
    subtype: '2d', terrain: 'terrain3d', voxel: 'voxel-tools',
  } as never);
  assert.equal(result.success, true);
  assert.ok(!result.plan!.steps.some((step) => String(step.args.targetPath ?? '').endsWith('.so')),
    'no 3D addon library in a 2D game');
  assert.ok(result.plan!.warnings.some((w) => /Terrain\/voxel degraded/.test(w)));
  assert.ok(!result.plan!.warnings.some((w) => /addon bundled/.test(w)));
});

test('brief file cannot shadow the pinned bundled descriptor', () => {
  const result = planMakerBrief({
    projectId: 'pshadow', title: 'T', prompt: 'survival 3d', engine: 'godot',
    subtype: '3d', terrain: 'terrain3d',
    files: [{ path: 'addons/terrain_3d/terrain.gdextension', content: '[configuration]\nentry_symbol="x"\n' }],
  } as never);
  assert.equal(result.success, true);
  const written = result.plan!.steps
    .filter((step) => step.tool === 'motion_godot_write_files')
    .flatMap((step) => step.args.files as Array<{ path: string; content: string }>);
  const descriptor = written.find((file) => file.path === 'addons/terrain_3d/terrain.gdextension');
  assert.ok(descriptor?.content.includes('android.debug.arm64'),
    'pinned descriptor with library entries wins');
  assert.ok(result.plan!.warnings.some((w) => w.includes('pinned descriptor/LICENSE')));
});
