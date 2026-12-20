// prepare_android_export INTERNET permission.
// Android blocks every socket unless the export preset sets
// permissions/internet=true (Godot defaults it to false). A Maker
// multiplayer game (ENet/WebSocket dedicated-server client) or an
// HTTP-using game prepared through this tool would ship an APK that can
// never connect. Network code in the game's own scripts must enable the
// permission; offline games must not gain it, and a permission the user
// already set in the preset must survive the rewrite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';

let request = 0;

async function preparedPreset(
  projectId: string,
  files: Array<{ path: string; content: string }>,
) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'opengame-android-preset-'));
  try {
    const store = new GameExecutionStore(workspace);
    const plan = await store.createPlan({
      engine: 'godot', projectId, title: 'Android preset test',
      requestId: `preset-plan-${++request}`,
      tasks: [
        { id: 'create', title: 'Create', dependsOn: [] },
        { id: 'write', title: 'Write', dependsOn: ['create'] },
        { id: 'prepare', title: 'Prepare', dependsOn: ['create'] },
        { id: 'validate', title: 'Validate', dependsOn: ['create'] },
      ],
    });
    for (const task of plan.tasks) {
      await store.approveTask({
        planId: plan.id, taskId: task.id, planRevision: plan.revision,
        projectId, engine: 'godot', requestId: `preset-approve-${task.id}-${++request}`,
      });
    }
    const gate = async (taskId: string) => {
      const project = await dispatchGodotTool(
        'motion_godot_get_project', { id: projectId }, workspace) as any;
      return {
        planId: plan.id, taskId, planRevision: plan.revision,
        expectedRevision: project.revision,
        requestId: `preset-${taskId}-${++request}`,
      };
    };
    await dispatchGodotTool('motion_godot_create_project', {
      name: projectId, planId: plan.id, taskId: 'create',
      planRevision: plan.revision, requestId: `preset-create-${++request}`,
    }, workspace);
    if (files.length) {
      await dispatchGodotTool('motion_godot_write_files', {
        id: projectId, ...await gate('write'), files,
      }, workspace);
    }
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: projectId, ...await gate('validate'),
    }, workspace) as any;
    const prepared = await dispatchGodotTool('motion_godot_prepare_android_export', {
      id: projectId, ...await gate('prepare'),
      packageName: 'com.example.presetgame', versionName: '1.0', versionCode: 1,
    }, workspace) as any;
    const presetText = await readFile(
      path.join(workspace, 'godot-projects', projectId, 'export_presets.cfg'), 'utf8');
    return { prepared, presetText, validation };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

test('prepare_android_export enables INTERNET for multiplayer game code', async () => {
  const { prepared, presetText } = await preparedPreset('net-game', [{
    path: 'scripts/net.gd',
    content: 'extends Node\nvar peer := ENetMultiplayerPeer.new()\n',
  }]);
  assert.match(presetText, /permissions\/internet=true/);
  assert.equal(prepared.readiness.internetPermission, true);
});

test('prepare_android_export keeps INTERNET off for offline games', async () => {
  const { prepared, presetText } = await preparedPreset('offline-game', []);
  assert.match(presetText, /permissions\/internet=false/);
  assert.equal(prepared.readiness.internetPermission, false);
});

test('prepare_android_export preserves user-set internet and custom permissions', async () => {
  const { presetText } = await preparedPreset('custom-perm-game', [{
    path: 'export_presets.cfg',
    content: [
      '[preset.0]', '', 'name="Android"', 'platform="Android"', '',
      '[preset.0.options]', '',
      'permissions/internet=true',
      'permissions/custom_permissions=PackedStringArray("android.permission.VIBRATE")',
      '',
    ].join('\n'),
  }]);
  assert.match(presetText, /permissions\/internet=true/);
  assert.match(presetText,
    /permissions\/custom_permissions=PackedStringArray\("android\.permission\.VIBRATE"\)/);
});

test('validate_project warns when network code meets an internet-off preset', async () => {
  const { validation } = await preparedPreset('warn-net-game', [
    {
      path: 'scripts/net.gd',
      content: 'extends Node\nvar peer := WebSocketMultiplayerPeer.new()\n',
    },
    {
      path: 'export_presets.cfg',
      content: [
        '[preset.0]', '', 'name="Android"', 'platform="Android"',
        'export_path="./builds/android/warn-net-game.apk"', '',
        '[preset.0.options]', '',
        'architectures/arm64-v8a=true',
        'package/unique_name="com.example.warngame"',
        'version/code=1', 'version/name="1.0"',
        'permissions/internet=false', '',
      ].join('\n'),
    },
  ]);
  assert.ok(validation.warnings.some((warning: string) =>
    warning.includes('permissions/internet')));
  assert.equal(validation.android.presets[0].internetPermission, false);
});

test('prepare_android_export preserves custom include_filter patterns', async () => {
  const { presetText } = await preparedPreset('include-game', [{
    path: 'export_presets.cfg',
    content: [
      '[preset.0]', '', 'name="Android"', 'platform="Android"',
      'include_filter="*.json,*.txt"', '', '[preset.0.options]', '',
      'permissions/internet=false', '',
    ].join('\n'),
  }]);
  assert.match(presetText, /include_filter="[^"]*\*\.json/);
  assert.match(presetText, /include_filter="[^"]*\*\.txt/);
});

test('prepare_android_export enables INTERNET for an authored HTTPRequest node', async () => {
  const { presetText } = await preparedPreset('scene-net-game', [{
    path: 'main.tscn',
    content: '[gd_scene format=3]\n[node name="Main" type="Node"]\n[node name="HTTPRequest" type="HTTPRequest" parent="."]\n',
  }]);
  assert.match(presetText, /permissions\/internet=true/);
});
