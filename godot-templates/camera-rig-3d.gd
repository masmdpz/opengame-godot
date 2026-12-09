# CameraRig3D — OpenGame Batch 6 reusable follow-camera rig.
#
# Attach to a Node3D that has a Camera3D child. The rig follows a target
# node with exponential smoothing, keeps a fixed world offset, and looks at
# the target (optionally a point above it). Call `add_shake(strength)` for
# impact shake; the shake decays to zero on its own.
#
# Usage: copy this file into the project (for example scripts/camera_rig_3d.gd),
# then attach it to the rig Node3D with the builder's `script` field and set
# `targetPath` to the node to follow (for example the player CharacterBody3D).
# The rig snaps to the target on `_ready`, so the first frame is already
# framed correctly.
extends Node3D

@export var target_path: NodePath = NodePath("")
@export var follow_offset: Vector3 = Vector3(0, 6, 8)
@export var look_height: float = 1.0
@export var smoothing: float = 5.0
@export var look_at_target: bool = true
@export var shake_decay: float = 3.0

var _target: Node3D = null
var _camera: Camera3D = null
var _shake_strength: float = 0.0


func _find_camera() -> Camera3D:
	for child in get_children():
		var camera = child as Camera3D
		if camera != null:
			return camera
	return null


func _ready() -> void:
	_target = get_node_or_null(target_path) as Node3D
	_camera = _find_camera()
	if _target != null:
		global_position = _target.global_position + follow_offset


func add_shake(strength: float) -> void:
	_shake_strength = maxf(_shake_strength, strength)


func _process(delta: float) -> void:
	if _target == null:
		return
	var desired = _target.global_position + follow_offset
	var blend = 1.0 - exp(-smoothing * delta)
	global_position = global_position.lerp(desired, blend)
	if look_at_target:
		look_at(_target.global_position + Vector3(0, look_height, 0), Vector3.UP)
	if _shake_strength > 0.001:
		if _camera != null:
			_camera.position = Vector3(randf_range(-1.0, 1.0), randf_range(-1.0, 1.0), 0.0) * _shake_strength * 0.1
		_shake_strength = move_toward(_shake_strength, 0.0, shake_decay * delta)
	elif _camera != null and _camera.position != Vector3.ZERO:
		_camera.position = Vector3.ZERO
