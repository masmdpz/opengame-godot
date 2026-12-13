import test from 'node:test';
import assert from 'node:assert/strict';
import { godotTools } from '../shared/godot-tools.ts';

test('Godot MCP tools expose unique names and strict object schemas', () => {
  const names = godotTools.map(tool => tool.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names, [
    'openmotion_godot_create_project',
    'openmotion_godot_get_project',
    'openmotion_godot_read_file',
    'openmotion_godot_write_files',
    'openmotion_godot_build_scene',
    'openmotion_godot_build_scene_3d',
    'openmotion_godot_import_asset',
    'openmotion_godot_apply_template',
    'openmotion_godot_install_android_arm64_extension',
    'openmotion_godot_prepare_android_export',
    'openmotion_godot_export_archive',
    'openmotion_godot_validate_project',
  ]);
  for (const tool of godotTools) {
    assert.equal(tool.inputSchema.type, 'object', tool.name);
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    assert.ok(Array.isArray(tool.inputSchema.required), tool.name);
  }
});

test('Structured 2D scene building requires a scene tree and the execution gate', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_build_scene');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'scenePath', 'rootName', 'rootType', 'nodes',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.equal(tool.inputSchema.properties.nodes.type, 'array');
  assert.equal(tool.inputSchema.properties.nodes.maxItems, 200);
  assert.deepEqual(tool.inputSchema.properties.rootType.enum, ['Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'Node']);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.shape);
});

test('Structured 3D scene building requires a 3D scene tree and the execution gate', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_build_scene_3d');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'scenePath', 'rootName', 'rootType', 'nodes',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.equal(tool.inputSchema.properties.nodes.type, 'array');
  assert.equal(tool.inputSchema.properties.nodes.maxItems, 200);
  assert.deepEqual(tool.inputSchema.properties.rootType.enum, ['Node3D', 'CharacterBody3D', 'StaticBody3D', 'RigidBody3D', 'Area3D']);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.mesh);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.model);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('ImportedModel3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('OmniLight3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('SpotLight3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('AudioStreamPlayer3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('RayCast3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('AnimationPlayer'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('AnimationTree'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('NavigationRegion3D'));
  assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes('NavigationAgent3D'));
  for (const nodeType of ['Skeleton3D', 'BoneAttachment3D', 'MultiplayerSpawner', 'MultiplayerSynchronizer']) {
    assert.ok(tool.inputSchema.properties.nodes.items.properties.type.enum.includes(nodeType), nodeType);
  }
  assert.ok(tool.inputSchema.properties.nodes.items.properties.bones);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.replicationProperties);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.navigationMesh);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.targetPosition);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.blendTree);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.blendTree.properties.nodes.items.properties.blendSpace.properties.points.items.properties.node.type, 'string');
  assert.match(tool.description, /AnimationTree blend trees with 1D blend spaces/);
  assert.match(tool.description, /NavigationRegion3D walkable areas with hand-authored navigation meshes/);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.animPlayer);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.stateMachine.properties.transitions.items.properties.advanceMode.enum, ['disabled', 'manual', 'auto']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.stateMachine.properties.transitions.items.properties.switchMode.enum, ['immediate', 'sync', 'atEnd']);
  assert.match(tool.description, /AnimationTree state machines over an AnimationPlayer library/);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.animations);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.animations.items.properties.loopMode.enum, ['none', 'linear', 'pingpong']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.animations.items.properties.tracks.items.properties.type.enum, ['position', 'rotation', 'scale']);
  assert.match(tool.description, /AnimationPlayer nodes with named Animation libraries/);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.spotAngle);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.motionMode.enum, ['grounded', 'floating']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.platformOnLeave.enum, ['addVelocity', 'addUpwardVelocity', 'doNothing']);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.raycastTargetPosition);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.audioStream);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.attenuationModel.enum, ['inverse', 'inverseSquare', 'logarithmic', 'disabled']);
  assert.equal(tool.inputSchema.properties.nodes.items.properties.maxPolyphony.maximum, 1024);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.shape);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.environment);
  const environment = tool.inputSchema.properties.nodes.items.properties.environment;
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.projection.enum, ['perspective', 'orthogonal']);
  assert.ok(tool.description.includes('cameras with perspective and orthogonal projection'), 'tool description mentions camera projections');
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.anchorsPreset.enum, ['topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'centerLeft', 'centerTop', 'centerRight', 'centerBottom', 'center', 'leftWide', 'topWide', 'rightWide', 'bottomWide', 'vcenterWide', 'hcenterWide', 'fullRect']);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.text);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.size);
  // `size` is shared by Control nodes ([width, height] in pixels) and
  // orthogonal Camera3D nodes (a number in meters); the schema keeps both
  // shapes in one property so neither silently overwrites the other.
  const nodeSize = tool.inputSchema.properties.nodes.items.properties.size;
  assert.deepEqual(nodeSize.oneOf.map((branch: any) => branch.type), ['array', 'number']);
  assert.match(nodeSize.oneOf[0].description, /Control size as \[width, height\] in pixels/);
  assert.match(nodeSize.oneOf[1].description, /Camera3D orthogonal size/);
  // `maxDistance` is likewise shared by ReflectionProbe and AudioStreamPlayer3D.
  const maxDistance = tool.inputSchema.properties.nodes.items.properties.maxDistance;
  assert.match(maxDistance.description, /ReflectionProbe/);
  assert.match(maxDistance.description, /AudioStreamPlayer3D/);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.texture);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.expandMode.enum, ['keepSize', 'ignoreSize', 'fitWidth', 'fitWidthProportional', 'fitHeight', 'fitHeightProportional']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.stretchMode.enum, ['scale', 'tile', 'keep', 'keepCentered', 'keepAspect', 'keepAspectCentered', 'keepAspectCovered']);
  assert.ok(tool.description.includes('CanvasLayer HUD layers with Panel, Label, Button, ProgressBar, and TextureRect controls'), 'tool description mentions the HUD controls');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.particles);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.particles.properties.processMaterial.properties.emissionShape.enum, ['point', 'sphere', 'box']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.particles.properties.drawPassMesh.properties.kind.enum, ['quad']);
  assert.ok(tool.description.includes('GPUParticles3D emitters with ParticleProcessMaterial settings'), 'tool description mentions GPUParticles3D');
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.billboard.enum, ['disabled', 'enabled', 'fixedY', 'particles']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.horizontalAlignment.enum, ['left', 'center', 'right', 'fill']);
  assert.ok(tool.description.includes('Label3D world-space text'), 'tool description mentions Label3D');
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.alphaCut.enum, ['disabled', 'discard', 'opacity']);
  assert.ok(tool.description.includes('Sprite3D billboarded textures'), 'tool description mentions Sprite3D');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.csgSize);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.csgRadius);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.csgHeight);
  assert.ok(tool.description.includes('CSGBox3D/CSGSphere3D/CSGCylinder3D constructive-solid-geometry shapes'), 'tool description mentions CSG shapes');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.decalTexture);
  assert.ok(tool.description.includes('Decal projected textures'), 'tool description mentions Decal');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.bus);
  assert.ok(tool.description.includes('AudioStreamPlayer UI/menu sounds with imported WAV/Ogg streams'), 'tool description mentions AudioStreamPlayer');
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.updateMode.enum, ['once', 'always']);
  assert.ok(tool.description.includes('ReflectionProbe environment reflections'), 'tool description mentions ReflectionProbe');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.multimesh);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.multimesh.required, ['mesh', 'instances']);
  assert.ok(tool.description.includes('MultiMeshInstance3D GPU-instanced primitive meshes'), 'tool description mentions MultiMeshInstance3D');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.fogSize);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.fogMaterial);
  assert.ok(tool.description.includes('FogVolume volumetric fog volumes'), 'tool description mentions FogVolume');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.curvePoints);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.rotationMode.enum, ['none', 'y', 'xy', 'xyz', 'oriented']);
  assert.ok(tool.description.includes('Path3D camera paths and PathFollow3D path followers'), 'tool description mentions Path3D');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.cameraAttributes);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.cameraAttributes.properties.exposureAperture);
  assert.ok(tool.description.includes('Camera3D physical camera attributes'), 'tool description mentions camera attributes');
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.castShadow.enum, ['off', 'on', 'doubleSided', 'shadowsOnly']);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.giMode.enum, ['disabled', 'static', 'dynamic']);
  assert.ok(tool.description.includes('GeometryInstance3D shadow-casting and global-illumination modes'), 'tool description mentions geometry shadow and GI modes');
  assert.ok(tool.inputSchema.properties.nodes.items.properties.shadowBlur);
  assert.deepEqual(tool.inputSchema.properties.nodes.items.properties.directionalShadowMode.enum, ['orthogonal', 'parallel2', 'parallel4']);
  assert.ok(tool.description.includes('light shadow blur/bias/opacity and DirectionalLight3D shadow modes'), 'tool description mentions light shadow settings');
  assert.deepEqual(environment.properties.tonemapMode.enum, ['linear', 'reinhard', 'filmic', 'aces', 'agx']);
  assert.deepEqual(environment.properties.glowBlendMode.enum, ['additive', 'screen', 'softlight', 'replace', 'mix']);
  assert.ok(tool.description.includes('WorldEnvironment settings (background color or procedural sky, ambient light, fog, glow, tonemapping, color adjustment, volumetric fog, SSAO, SSIL, and SDFGI)'), 'tool description mentions the extended environment settings');
  assert.ok(environment.properties.adjustmentEnabled);
  assert.ok(environment.properties.adjustmentBrightness);
  assert.ok(environment.properties.volumetricFogEnabled);
  assert.ok(environment.properties.volumetricFogDensity);
  assert.ok(environment.properties.ssaoEnabled);
  assert.ok(environment.properties.ssilEnabled);
  assert.ok(environment.properties.sdfgiEnabled);
  assert.ok(environment.properties.sdfgiCascades);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.physicsMaterial);
  assert.ok(tool.inputSchema.properties.nodes.items.properties.physicsMaterial.properties.friction);
  assert.ok(tool.description.includes('PhysicsMaterial surface overrides for physics bodies'), 'tool description mentions PhysicsMaterial');
  assert.deepEqual(environment.properties.ambientLightSource.enum, ['background', 'disabled', 'color']);
  assert.ok(environment.properties.sky.properties.skyTopColor);
  assert.ok(environment.properties.sky.properties.sunAngleMax);
  const material = tool.inputSchema.properties.nodes.items.properties.material;
  assert.ok(material.properties.albedoTexture);
  assert.ok(material.properties.normalTexture);
  assert.ok(material.properties.emissionColor);
  assert.ok(material.properties.uvScale);
  assert.deepEqual(material.properties.textureRepeat.enum, ['disabled', 'enabled', 'mirror']);
  assert.ok(material.properties.roughnessTexture.description.includes('roughness texture'));
  assert.ok(material.properties.metallicTexture.description.includes('metallic texture'));
  assert.ok(material.properties.aoTexture.description.includes('ambient occlusion'));
  assert.ok(tool.description.includes('channel-mapped roughness/metallic/ambient-occlusion textures'), 'tool description mentions channel-mapped PBR textures');
  assert.ok(material.properties.shader.description.includes('.gdshader'), 'material shader field describes the .gdshader path');
  const shaderParams = material.properties.shaderParams;
  assert.equal(shaderParams.type, 'object');
  assert.deepEqual(shaderParams.additionalProperties.properties.kind.enum, ['float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'color', 'texture']);
  assert.deepEqual(shaderParams.additionalProperties.required, ['kind', 'value'], 'shader params require kind and value');
  assert.ok(tool.description.includes('ShaderMaterial'), 'tool description mentions ShaderMaterial');
  assert.match(tool.description, /albedo color and texture/);
  assert.match(tool.description, /ImportedModel3D instances of imported GLB\/glTF models/);
  assert.match(tool.description, /AudioStreamPlayer3D emitters with imported WAV\/Ogg streams/);
  assert.match(tool.description, /CharacterBody3D movement settings/);
  assert.match(tool.description, /RayCast3D interaction sensors/);
  assert.match(tool.description, /does not run the Godot editor/);
});

test('Godot template application only accepts allowlisted templates and the execution gate', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_apply_template');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'template', 'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.deepEqual(tool.inputSchema.properties.template.enum.slice(0, 3), ['adaptive-music', 'animation-state-sync', 'audio-manager']);
  assert.ok(tool.inputSchema.properties.template.enum.includes('player-controller-3d'));
  assert.ok(tool.inputSchema.properties.template.enum.includes('wind-sway'));
  assert.equal(tool.inputSchema.properties.template.enum.length, 35);
  assert.match(tool.inputSchema.properties.targetPath.pattern, /gdshader/);
  assert.match(tool.description, /byte-for-byte/);
});

test('Godot asset import accepts GLB models without weakening the gate', () => {  const tool = godotTools.find(item => item.name === 'openmotion_godot_import_asset');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'sourcePath', 'targetPath',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.match(tool.inputSchema.properties.targetPath.pattern, /glb/);
  assert.match(tool.description, /GLB\/glTF model, or OBJ mesh/);
});

test('Godot validation exposes optional bounded runtime checks without weakening the gate', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_validate_project');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.equal(tool.inputSchema.properties.runtime.type, 'boolean');
  assert.equal(tool.inputSchema.properties.runtimeIterations.minimum, 1);
  assert.equal(tool.inputSchema.properties.runtimeIterations.maximum, 600);
  assert.equal(tool.inputSchema.properties.runtimeTimeoutMs.minimum, 1000);
  assert.equal(tool.inputSchema.properties.runtimeTimeoutMs.maximum, 300000);
});

test('Android export preparation requires package identity, version, and the execution gate', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_prepare_android_export');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'packageName', 'versionName', 'versionCode',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.match(tool.inputSchema.properties.packageName.pattern, /a-z0-9_/);
  assert.equal(tool.inputSchema.properties.versionCode.minimum, 1);
  assert.deepEqual(tool.inputSchema.properties.orientation.enum, ['landscape', 'portrait']);
  assert.match(tool.description, /never claims APK success/);
});

test('Android extension installation requires both artifacts and a valid entry symbol', () => {
  const tool = godotTools.find(item => item.name === 'openmotion_godot_install_android_arm64_extension');
  assert.ok(tool);
  assert.deepEqual(tool.inputSchema.required, [
    'id', 'extensionName', 'entrySymbol', 'sourceDebugPath', 'sourceReleasePath',
    'planId', 'taskId', 'planRevision', 'expectedRevision', 'requestId',
  ]);
  assert.equal(tool.inputSchema.properties.sourceDebugPath.type, 'string');
  assert.equal(tool.inputSchema.properties.sourceReleasePath.type, 'string');
  assert.match(tool.inputSchema.properties.entrySymbol.pattern, /A-Za-z_/);
});
