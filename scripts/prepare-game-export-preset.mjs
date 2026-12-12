#!/usr/bin/env node
// Generate a per-game Android export preset (debug signing) inside a Godot
// project directory. Usage:
//   node scripts/prepare-game-export-preset.mjs <projectDir> <packageName> <appName> [versionName] [versionCode]
import { writeFileSync, existsSync } from "node:fs";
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
const preset = `[preset.0]

name="Android"
platform="Android"
runnable=true
dedicated_server=false
custom_features=""
export_filter="all_resources"
include_filter=""
exclude_filter=""
export_path=""
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false

[preset.0.options]

custom_template/debug=""
custom_template/release=""
variant/extensions_support=false
variant/thread_support=false
gradle_build/use_gradle_build=false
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
permissions/custom_permissions=PackedStringArray()
`;
writeFileSync(join(projectDir, "export_presets.cfg"), preset);
console.log(`export_presets.cfg written for ${packageName}`);
