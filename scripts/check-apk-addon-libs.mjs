#!/usr/bin/env node
// Honest addon gate for the per-game debug APK workflow.
// Usage: node scripts/check-apk-addon-libs.mjs <projectDir> <apkPath>
//
// Godot exports only the GDExtension library whose feature tags match
// the export (docs: "filter which version should be loaded and exported
// ... depending on which feature tags are active"). A debug ARM64 APK
// therefore carries the android.debug.arm64 library (or a build-tag-less
// android.arm64 one, e.g. Effekseer) and never the
// android.release.arm64 one. Demanding every .so in the project inside
// the APK false-fails every Terrain3D/Voxel debug build; demanding none
// would ship a silently degraded game. This gate requires exactly the
// debug-matching libraries, at the native lib/arm64-v8a/ location, and
// fails when a descriptor declares no debug-matching library at all.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const [projectDir, apkPath] = process.argv.slice(2);
if (!projectDir || !existsSync(join(projectDir, "project.godot"))) {
  console.error("project.godot not found in project directory");
  process.exit(1);
}
if (!apkPath || !existsSync(apkPath)) {
  console.error("APK not found: " + (apkPath || "(missing argument)"));
  process.exit(1);
}

// Feature tags active for the workflow's --export-debug ARM64 build.
// "single" is the default template precision tag (installed extensions
// declare android.arm64.single.debug); "double" builds are not exported.
const ACTIVE_TAGS = new Set(["android", "debug", "arm64", "template", "mobile", "single"]);

function findDescriptors(directory, depth = 0, found = []) {
  if (depth > 8) return found;
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules"
      || entry.name === "android") continue;
    const full = join(directory, entry.name);
    if (entry.isFile() && entry.name.endsWith(".gdextension")) found.push(full);
    else if (entry.isDirectory()) findDescriptors(full, depth + 1, found);
  }
  return found;
}

/** [libraries] / [dependencies] entries of a .gdextension descriptor. */
function descriptorEntries(text) {
  const entries = [];
  let section = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim().toLowerCase();
      continue;
    }
    if (section !== "libraries" && section !== "dependencies") continue;
    const match = trimmed.match(/^([A-Za-z0-9_.]+)\s*=\s*"([^"]+)"/);
    if (match) entries.push({ key: match[1], value: match[2] });
  }
  return entries;
}

function matchesDebugExport(key) {
  const tags = key.toLowerCase().split(".").filter(Boolean);
  return tags.includes("android") && tags.every((tag) => ACTIVE_TAGS.has(tag));
}

/** Project-relative path for a descriptor library value. */
function resolveLibraryPath(descriptorPath, value) {
  if (value.startsWith("res://")) return value.slice("res://".length);
  // "./bin/lib.so" and bare relative paths resolve beside the descriptor.
  const relative = value.replace(/^\.\//, "");
  const descriptorDir = dirname(descriptorPath);
  const absolute = resolve(descriptorDir, relative);
  const root = resolve(projectDir);
  return absolute.startsWith(root + "/") ? absolute.slice(root.length + 1) : relative;
}

/** Entry names from a ZIP/APK central directory (no external tools). */
function zipEntryNames(buffer) {
  // End of central directory record: scan the trailing comment window.
  const windowStart = Math.max(0, buffer.length - (22 + 65535));
  let eocd = -1;
  for (let i = buffer.length - 22; i >= windowStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error("APK is not a readable ZIP archive");
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || offset === 0xffffffff) {
    throw new Error("ZIP64 APK archives are not supported by this gate");
  }
  const names = [];
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("APK central directory is malformed");
    }
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    names.push(buffer.toString("utf8", offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

const descriptors = findDescriptors(projectDir);
if (descriptors.length === 0) {
  console.log("No GDExtension descriptors in project; no addon libraries to check.");
  process.exit(0);
}

let apkEntries;
try {
  apkEntries = new Set(zipEntryNames(readFileSync(apkPath)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const failures = [];
for (const descriptorPath of descriptors) {
  const descriptorName = descriptorPath.slice(resolve(projectDir).length + 1);
  const entries = descriptorEntries(readFileSync(descriptorPath, "utf8"))
    .filter((entry) => entry.value.endsWith(".so"));
  const required = entries.filter((entry) => matchesDebugExport(entry.key));
  if (required.length === 0) {
    failures.push(
      `${descriptorName} declares no android.debug.arm64 (or android.arm64) `
      + "library, so a debug APK cannot load this extension");
    continue;
  }
  for (const entry of required) {
    const projectPath = resolveLibraryPath(descriptorPath, entry.value);
    if (!existsSync(join(projectDir, projectPath))) {
      failures.push(
        `${descriptorName} references ${projectPath}, which is missing from the project`);
      continue;
    }
    const apkEntry = `lib/arm64-v8a/${basename(projectPath)}`;
    if (apkEntries.has(apkEntry)) {
      console.log(`APK contains addon library ${apkEntry} (${descriptorName})`);
    } else {
      failures.push(
        `APK is missing addon library ${apkEntry} (from ${descriptorName}); `
        + "the export dropped the extension and the game would fall back on-device");
    }
  }
}

if (failures.length) {
  for (const failure of failures) console.error(failure);
  console.error("Addon library gate failed; refusing to ship a degraded build.");
  process.exit(1);
}
console.log("Addon library gate passed: every debug-matching library is in the APK.");
