// Append a Linux Dedicated Server export preset (Godot 4.7) to the
// project's export_presets.cfg, preserving existing presets (Android).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const projectDir = process.argv[2];
if (!projectDir) { console.error("usage: prepare-game-server-preset.mjs <projectDir>"); process.exit(1); }
const file = join(projectDir, "export_presets.cfg");
let text = existsSync(file) ? readFileSync(file, "utf8") : "";
if (text.includes('name="Linux Dedicated Server"')) {
  console.log("Linux Dedicated Server preset already present");
  process.exit(0);
}
const indexes = [...text.matchAll(/\[preset\.(\d+)\]/g)].map(m => Number(m[1]));
const index = indexes.length ? Math.max(...indexes) + 1 : 0;
text += `
[preset.${index}]

name="Linux Dedicated Server"
platform="Linux"
runnable=true
dedicated_server=true
custom_features=""
export_filter="all_resources"
include_filter=""
exclude_filter=""
export_path="server/game-server.x86_64"
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false
script_export_mode=2

[preset.${index}.options]

custom_template/debug=""
custom_template/release=""
variant/extensions_support=false
variant/thread_support=false
vram_texture_compression/for_desktop=true
vram_texture_compression/import_etc2_astc=false
binary_format/architecture="x86_64"
binary_format/embed_pck=false
texture_format/s3tc_bptc=true
texture_format/etc2_astc=false
ssh_remote_deploy/enabled=false
`;
writeFileSync(file, text);
console.log(`Linux Dedicated Server preset written as preset.${index}`);
