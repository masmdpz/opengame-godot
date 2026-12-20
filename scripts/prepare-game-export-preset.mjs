#!/usr/bin/env node
// Generate a per-game Android export preset (debug signing) inside a Godot
// project directory. Usage:
//   node scripts/prepare-game-export-preset.mjs <projectDir> <packageName> <appName> [versionName] [versionCode]
//
// Addon rule (mirrors androidPresetAddonSettings in
// shared/maker-addon-integration.ts, used by prepare_android_export): a
// project that declares a GDExtension (.gdextension descriptor anywhere in
// the project, e.g. bundled Terrain3D / Voxel Tools / Effekseer) needs
// variant/extensions_support=true, the Gradle build, and an include_filter
// covering *.so/*.gdextension plus addon LICENSE/COPYING notices (the
// notices must ship inside the APK), or the exported APK silently drops the
// addon libraries. Plain games keep the proven non-Gradle preset.
// Non-Android presets already in export_presets.cfg (e.g. the Linux
// Dedicated Server preset) and any custom Android include_filter patterns
// are preserved; only the Android preset block is rewritten.
// INTERNET rule (mirrors prepare_android_export in godot-projects.ts):
// Android blocks every socket unless permissions/internet=true, and
// Godot defaults it to false, so a multiplayer/HTTP game whose own
// scripts use a network peer gets the permission; offline games do not.
// An internet/custom permission already in the preset is preserved.
import { writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [projectDir, packageName, appName, versionName = "0.1.0", versionCode = "1"] = process.argv.slice(2);
if (!projectDir || !existsSync(join(projectDir, "project.godot"))) {
  console.error("project.godot not found in project directory");
  process.exit(1);
}
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName || "")) {
  console.error("invalid Android package name");
  process.exit(1);
}
const safeName = String(appName || "OASIS Game").replace(/["\\]/g, "").slice(0, 60);

function hasGdextension(directory, depth = 0) {
  if (depth > 8) return false;
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "android") continue;
    if (entry.isFile() && entry.name.endsWith(".gdextension")) return true;
    if (entry.isDirectory() && hasGdextension(join(directory, entry.name), depth + 1)) return true;
  }
  return false;
}

// Network peers in the game's own scripts/scenes (addons/ excluded:
// editor plugin code must not grant the game a permission it never
// uses; an authored HTTPRequest node in a .tscn counts).
const NETWORK_CODE = /\b(ENetMultiplayerPeer|WebSocketMultiplayerPeer|WebSocketPeer|HTTPRequest|HTTPClient|HttpClient|StreamPeerTCP|PacketPeerUDP|TCPServer|UDPServer)\b/;

function usesNetwork(directory, depth = 0) {
  if (depth > 8) return false;
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules"
      || entry.name === "android" || entry.name === "addons") continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory() && usesNetwork(full, depth + 1)) return true;
    if (entry.isFile() && /\.(gd|cs|tscn|tres)$/.test(entry.name)) {
      try {
        if (NETWORK_CODE.test(readFileSync(full, "utf8"))) return true;
      } catch { /* Unreadable script: not evidence of network use. */ }
    }
  }
  return false;
}

function splitBlocks(text) {
  const blocks = [];
  const headerPattern = /^\[([^\]]+)\][^\S\r\n]*$/gm;
  let lastIndex = 0;
  let lastHeader = null;
  let match;
  while ((match = headerPattern.exec(text)) !== null) {
    const blockText = text.slice(lastIndex, match.index);
    if (lastHeader !== null || blockText.trim()) blocks.push({ header: lastHeader, text: blockText });
    lastHeader = match[1];
    lastIndex = match.index;
  }
  const tail = text.slice(lastIndex);
  if (lastHeader !== null || tail.trim()) blocks.push({ header: lastHeader, text: tail });
  return blocks;
}

function cfgValue(blockText, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = blockText.match(new RegExp(`^${escaped}\\s*=\\s*(.+)$`, "m"));
  if (!match) return null;
  const raw = match[1].trim();
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
  }
  return raw;
}

const presetPath = join(projectDir, "export_presets.cfg");
const existingText = existsSync(presetPath) ? readFileSync(presetPath, "utf8") : null;
const blocks = existingText ? splitBlocks(existingText) : [];
let androidIndex = null;
let maxIndex = -1;
for (const block of blocks) {
  const presetMatch = block.header?.match(/^preset\.(\d+)$/);
  if (!presetMatch) continue;
  const index = Number(presetMatch[1]);
  maxIndex = Math.max(maxIndex, index);
  if (cfgValue(block.text, "platform") === "Android") androidIndex = index;
}
const index = androidIndex ?? maxIndex + 1;

const previousAndroid = androidIndex === null
  ? null
  : blocks.find((block) => block.header === `preset.${androidIndex}`);
const includePatterns = new Set(
  (previousAndroid ? cfgValue(previousAndroid.text, "include_filter") ?? "" : "")
    .split(",").map((pattern) => pattern.trim()).filter(Boolean),
);
const extensionsSupport = hasGdextension(projectDir);
if (extensionsSupport) {
  includePatterns.add("*.so");
  includePatterns.add("*.gdextension");
  includePatterns.add("LICENSE*");
  includePatterns.add("addons/*/LICENSE*");
  includePatterns.add("COPYING*");
  includePatterns.add("addons/*/COPYING*");
}
const includeFilter = [...includePatterns].join(",");
const gradleBuild = extensionsSupport;
const previousOptions = androidIndex === null
  ? null
  : blocks.find((block) => block.header === `preset.${androidIndex}.options`);
const internetPermission = usesNetwork(projectDir)
  || (previousOptions
    ? cfgValue(previousOptions.text, "permissions/internet") === "true"
    : false);
const customPermissions = previousOptions
  ? cfgValue(previousOptions.text, "permissions/custom_permissions")
  : null;

const preset = `[preset.${index}]

name="Android"
platform="Android"
runnable=true
dedicated_server=false
custom_features=""
export_filter="all_resources"
include_filter=${JSON.stringify(includeFilter)}
exclude_filter=""
export_path=""
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false
script_export_mode=2`;

const options = `[preset.${index}.options]

custom_template/debug=""
custom_template/release=""
variant/extensions_support=${extensionsSupport}
variant/thread_support=false
gradle_build/use_gradle_build=${gradleBuild}
gradle_build/gradle_build_directory=""
gradle_build/android_source_template=""
gradle_build/compress_native_libraries=false
gradle_build/export_format=0
gradle_build/min_sdk=""
gradle_build/target_sdk=""
architectures/armeabi-v7a=false
architectures/arm64-v8a=true
architectures/x86=false
architectures/x86_64=false
version/code=${Number.parseInt(versionCode, 10) || 1}
version/name="${String(versionName).replace(/["\\]/g, "")}"
package/unique_name="${packageName}"
package/name="${safeName}"
package/signed=true
package/app_category=2
package/retain_data_on_uninstall=false
package/exclude_from_recents=false
package/show_in_android_tv=false
package/show_in_launcher=true
package/show_as_launcher_app=false
launcher_icons/main_192x192=""
launcher_icons/adaptive_foreground_432x432=""
launcher_icons/adaptive_background_432x432=""
graphics/opengl_debug=false
shader_baker/enabled=false
xr_features/xr_mode=0
screen/immersive_mode=true
screen/support_small=true
screen/support_normal=true
screen/support_large=true
screen/support_xlarge=true
user_data_backup/allow=false
command_line/extra_args=""
apk_expansion/enable=false
permissions/internet=${internetPermission}
permissions/custom_permissions=${customPermissions ?? "PackedStringArray()"}`;

const presetBlock = { header: `preset.${index}`, text: preset };
const optionsBlock = { header: `preset.${index}.options`, text: options };
if (androidIndex === null) {
  blocks.push(presetBlock, optionsBlock);
} else {
  const presetPosition = blocks.findIndex((block) => block.header === presetBlock.header);
  blocks[presetPosition] = presetBlock;
  const optionsPosition = blocks.findIndex((block) => block.header === optionsBlock.header);
  if (optionsPosition === -1) blocks.splice(presetPosition + 1, 0, optionsBlock);
  else blocks[optionsPosition] = optionsBlock;
}
const content = blocks.map((block) => block.text.replace(/\s+$/, "")).filter(Boolean).join("\n\n") + "\n";
writeFileSync(presetPath, content);
console.log(
  `export_presets.cfg written for ${packageName} (preset.${index}, `
  + `extensions_support=${extensionsSupport}, gradle=${gradleBuild}, `
  + `include_filter=${JSON.stringify(includeFilter)}, internet=${internetPermission})`,
);
