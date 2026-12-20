// Bundled Godot GDExtension addons (Android ARM64 only, trimmed).
//
// Explicit user direction 2026-12-15: choosing Terrain3D / Voxel Tools /
// Effekseer in the Maker card must really work, not degrade to a
// "not bundled" label. OpenGame therefore vendors the official upstream
// Android ARM64 libraries (debug/editor + release where upstream ships
// both), pinned to the releases below with SHA-256 per file and the
// upstream LICENSE text. Only ARM64 Android libraries ship: no desktop,
// iOS, web, or arm32 binaries. On-device loading remains unverified
// until the user runs an APK on the phone; detection + labeled fallback
// in maker-terrain-voxel.ts / maker-vfx.ts still apply when a project
// does not carry the addon.

export type BundledAddonId = 'terrain3d' | 'voxel-tools' | 'effekseer';

export type BundledAddonFile = {
  /** Vendor source reference resolved by godot-projects import_asset. */
  sourcePath: string;
  /** Project-relative target path inside the generated game. */
  targetPath: string;
  sha256: string;
  sizeBytes: number;
};

export type BundledAddon = {
  id: BundledAddonId;
  label: string;
  repository: string;
  release: string;
  releaseArchiveSha256: string;
  license: string;
  addonDir: string;
  descriptorPath: string;
  descriptorText: string;
  licensePath: string;
  licenseText: string;
  pluginCfgPath?: string;
  pluginCfgText?: string;
  pluginGdPath?: string;
  pluginGdText?: string;
  libraries: BundledAddonFile[];
};

const TERRAIN_DESCRIPTOR = `[configuration]
entry_symbol = "terrain_3d_init"
compatibility_minimum = 4.5

[libraries]
android.debug.arm64 = "res://addons/terrain_3d/bin/libterrain.android.debug.arm64.so"
android.release.arm64 = "res://addons/terrain_3d/bin/libterrain.android.release.arm64.so"
`;

const VOXEL_DESCRIPTOR = `[configuration]
entry_symbol = "voxel_library_init"
compatibility_minimum = "4.4.1"

[libraries]
android.debug.arm64 = "./bin/libvoxel.android.editor.arm64.so"
android.release.arm64 = "./bin/libvoxel.android.template_release.arm64.so"
`;

const EFFEKSEER_DESCRIPTOR = `[configuration]
entry_symbol = "effekseer_library_init"
compatibility_minimum = 4.2

[libraries]
android.arm64 = "res://addons/effekseer/bin/android/libeffekseer.arm64.so"
`;

export const BUNDLED_ADDONS: Record<BundledAddonId, BundledAddon> = {
  terrain3d: {
    id: 'terrain3d', label: 'Terrain3D', repository: 'TokisanGames/Terrain3D',
    release: 'v1.1.0-stable',
    releaseArchiveSha256: '51b78bc758f5759cbc8eaaab14e5cf4e8661717e265fdd760f5abf945f15b243',
    license: 'MIT', addonDir: 'addons/terrain_3d',
    descriptorPath: 'addons/terrain_3d/terrain.gdextension', descriptorText: TERRAIN_DESCRIPTOR,
    licensePath: 'addons/terrain_3d/LICENSE.txt',
    licenseText: "MIT License\n\nCopyright (c) 2023-2026 Cory Petkovsek, Roope Palmroos, and Contributors.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n\n",
    libraries: [
      { sourcePath: 'vendor:terrain3d/addons/terrain_3d/bin/libterrain.android.debug.arm64.so', targetPath: 'addons/terrain_3d/bin/libterrain.android.debug.arm64.so', sha256: '6db6d56e1a28d528c1f32a725414232806634c2fae84f102e60faf0a045c99b4', sizeBytes: 3499544 },
      { sourcePath: 'vendor:terrain3d/addons/terrain_3d/bin/libterrain.android.release.arm64.so', targetPath: 'addons/terrain_3d/bin/libterrain.android.release.arm64.so', sha256: '1b898230838f32df9d712f604767cbad6dcfba2763c6858484ef46f0d61f973a', sizeBytes: 2771808 },
    ],
  },
  'voxel-tools': {
    id: 'voxel-tools', label: 'Voxel Tools', repository: 'Zylann/godot_voxel',
    release: 'v1.7x GDExtension',
    releaseArchiveSha256: '600737572a5e25541ba6f503e842a3717ba19afafa5474510a6ceff995a1d2d8',
    license: 'MIT', addonDir: 'addons/zylann.voxel',
    descriptorPath: 'addons/zylann.voxel/voxel.gdextension', descriptorText: VOXEL_DESCRIPTOR,
    licensePath: 'addons/zylann.voxel/LICENSE.md',
    licenseText: "MIT License\n\nCopyright (c) 2016-2024 Marc Gilleron\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n",
    libraries: [
      { sourcePath: 'vendor:voxel-tools/addons/zylann.voxel/bin/libvoxel.android.editor.arm64.so', targetPath: 'addons/zylann.voxel/bin/libvoxel.android.editor.arm64.so', sha256: '641f87ad6e0402d47240a4d3344fead59f72537230abbc4d98ab7ef962dc225a', sizeBytes: 9031288 },
      { sourcePath: 'vendor:voxel-tools/addons/zylann.voxel/bin/libvoxel.android.template_release.arm64.so', targetPath: 'addons/zylann.voxel/bin/libvoxel.android.template_release.arm64.so', sha256: '09d696b76112fbd0445a07d0ccc08fede1dee606d827a98611e5f4c1e12e79ec', sizeBytes: 7301800 },
    ],
  },
  effekseer: {
    id: 'effekseer', label: 'Effekseer', repository: 'effekseer/EffekseerForGodot4',
    release: '1.80.5.1',
    releaseArchiveSha256: '1a4987f748156b4707659e9b96b9e28dad42614e2862dc63ec0da8408e089cb6',
    license: 'MIT', addonDir: 'addons/effekseer',
    descriptorPath: 'addons/effekseer/effekseer.gdextension', descriptorText: EFFEKSEER_DESCRIPTOR,
    licensePath: 'addons/effekseer/LICENSE',
    licenseText: "MIT License\n\nCopyright (c) 2020 Effekseer\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n",
    pluginCfgPath: 'addons/effekseer/plugin.cfg',
    pluginCfgText: '[plugin]\nname="Effekseer"\ndescription="Effekseer GDExtension (bundled Android ARM64 by OpenGame)"\nauthor="Effekseer Project"\nversion="1.80.5.1"\nscript="plugin.gd"\n',
    pluginGdPath: 'addons/effekseer/plugin.gd',
    pluginGdText: '@tool\nextends EditorPlugin\n# Minimal editor stub: the runtime GDExtension classes load from\n# effekseer.gdextension; upstream editor inspectors are not bundled.\n',
    libraries: [
      { sourcePath: 'vendor:effekseer/addons/effekseer/bin/android/libeffekseer.arm64.so', targetPath: 'addons/effekseer/bin/android/libeffekseer.arm64.so', sha256: '8646256cd7780a84d0355da81c985830830822b937a6a12384ceda63c786c418', sizeBytes: 2630568 },
    ],
  },
};

/** Text files (descriptor, LICENSE, plugin.cfg) written with the game. */
export function bundledAddonTextFiles(id: BundledAddonId): Array<{ path: string; content: string }> {
  const addon = BUNDLED_ADDONS[id];
  const files = [
    { path: addon.descriptorPath, content: addon.descriptorText },
    { path: addon.licensePath, content: addon.licenseText },
  ];
  if (addon.pluginCfgPath && addon.pluginCfgText) {
    files.push({ path: addon.pluginCfgPath, content: addon.pluginCfgText });
  }
  if (addon.pluginGdPath && addon.pluginGdText) {
    files.push({ path: addon.pluginGdPath, content: addon.pluginGdText });
  }
  return files;
}

export function bundledAddonTotalBytes(id: BundledAddonId): number {
  return BUNDLED_ADDONS[id].libraries.reduce((sum, file) => sum + file.sizeBytes, 0);
}
