// Regression: validate_project rejected every project carrying a .so
// because assetSignatureMatches had no 'gdextension-lib' case. A Maker
// game with an explicitly selected bundled addon (Terrain3D / Voxel
// Tools / Effekseer) therefore failed the adapter's validate step and
// never reached the ZIP. The bundled library must validate clean.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchGodotTool } from '../godot-projects.ts';
import { GameExecutionStore } from '../gateway/game-execution.ts';
import { BUNDLED_ADDONS } from '../shared/maker-addon-bundle.ts';

test('validate_project accepts a bundled addon .so in the project', async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'opengame-addon-validate-'));
  try {
    const projectId = 'terrain-game';
    const store = new GameExecutionStore(workspace);
    const plan = await store.createPlan({
      engine: 'godot', projectId, title: 'Addon validate test',
      requestId: 'addon-validate-plan',
      tasks: [
        { id: 'create', title: 'Create', dependsOn: [] },
        { id: 'write', title: 'Write', dependsOn: ['create'] },
        { id: 'import', title: 'Import', dependsOn: ['create'] },
        { id: 'validate', title: 'Validate', dependsOn: ['create'] },
      ],
    });
    for (const task of plan.tasks) {
      await store.approveTask({
        planId: plan.id, taskId: task.id, planRevision: plan.revision,
        projectId, engine: 'godot', requestId: `addon-validate-approve-${task.id}`,
      });
    }
    let gateCount = 0;
    const gate = async (taskId: string) => {
      const project = await dispatchGodotTool(
        'motion_godot_get_project', { id: projectId }, workspace) as any;
      return {
        planId: plan.id, taskId, planRevision: plan.revision,
        expectedRevision: project.revision,
        requestId: `addon-validate-${taskId}-${++gateCount}`,
      };
    };
    await dispatchGodotTool('motion_godot_create_project', {
      name: projectId, planId: plan.id, taskId: 'create',
      planRevision: plan.revision, requestId: 'addon-validate-create',
    }, workspace);
    const addon = BUNDLED_ADDONS.terrain3d;
    await dispatchGodotTool('motion_godot_write_files', {
      id: projectId, ...await gate('write'),
      files: [{ path: addon.descriptorPath, content: addon.descriptorText }],
    }, workspace);
    for (const library of addon.libraries) {
      await dispatchGodotTool('motion_godot_import_asset', {
        id: projectId, ...await gate('import'),
        sourcePath: library.sourcePath, targetPath: library.targetPath,
        sha256: library.sha256,
      }, workspace);
    }
    const validation = await dispatchGodotTool('motion_godot_validate_project', {
      id: projectId, ...await gate('validate'),
    }, workspace) as any;
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.ok(!validation.errors.some((error: string) =>
      error.includes('signature does not match')));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
