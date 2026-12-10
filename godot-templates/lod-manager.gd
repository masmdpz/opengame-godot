# LodManager — OpenGame Batch 7 reusable level-of-detail and culling manager.
#
# Attach to any Node3D. It switches the detail shown for the node by the
# camera distance: give it child groups named `High`, `Medium`, and `Low`
# (any subset — a missing band falls back to the nearest coarser group
# that exists) and it shows one group at a time. Within `high_distance`
# (default 15) the High group shows, within `medium_distance` (default 40)
# the Medium group shows, beyond that the Low group shows, and when
# `cull_distance` is set above 0 everything hides past that distance.
# The camera comes from `camera_path` when set, otherwise from the
# viewport's current camera. `level_changed(old_level, new_level)` fires
# on every switch with levels "high", "medium", "low", "culled", or "none"
# (no detail groups at all); `current_level()` reports the state. The
# distance is re-checked every `update_interval` seconds (default 0.1) so
# a scene full of LOD nodes does not pay a per-frame cost. The manager
# only toggles visibility — it never frees or rebuilds anything, so a
# culled node returns exactly as it was. Pair it with MultiMeshInstance3D
# fields and FogVolume/ReflectionProbe volumes for large scenes, and keep
# the High group cheap enough that a nearby player never waits on it.
#
# Usage: copy this file into the project (for example
# scripts/lod_manager.gd), then attach it to the Node3D with the builder's
# `script` field and add `High` / `Medium` / `Low` child groups under it
# (for example a detailed MeshInstance3D, a simplified one, and a
# billboard Sprite3D). Set `camera_path` in the scene file (after the
# script line) when the camera is not the viewport's current one.
extends Node3D

signal level_changed(old_level: String, new_level: String)

@export var high_distance: float = 15.0
@export var medium_distance: float = 40.0
@export var cull_distance: float = 0.0
@export var camera_path: NodePath = NodePath("")
@export var update_interval: float = 0.1

var _level: String = "none"
var _timer: float = 0.0


func current_level() -> String:
	return _level


func _camera() -> Camera3D:
	if not camera_path.is_empty():
		return get_node_or_null(camera_path) as Camera3D
	var viewport = get_viewport()
	if viewport == null:
		return null
	return viewport.get_camera_3d()


func _group(level_name: String) -> Node3D:
	return get_node_or_null(level_name) as Node3D


func _pick_level(distance: float) -> String:
	if cull_distance > 0.0 and distance > cull_distance:
		return "culled"
	if distance <= high_distance:
		if _group("High") != null:
			return "high"
		if _group("Medium") != null:
			return "medium"
		if _group("Low") != null:
			return "low"
		return "none"
	if distance <= medium_distance:
		if _group("Medium") != null:
			return "medium"
		if _group("Low") != null:
			return "low"
		return "none"
	if _group("Low") != null:
		return "low"
	return "none"


func _apply_level(next: String) -> void:
	for level_name in ["High", "Medium", "Low"]:
		var group = _group(level_name)
		if group != null:
			group.visible = (next == level_name.to_lower())
	if next != _level:
		var old = _level
		_level = next
		level_changed.emit(old, next)


func _process(delta: float) -> void:
	_timer += delta
	if _timer < update_interval:
		return
	_timer = 0.0
	var camera = _camera()
	if camera == null:
		return
	_apply_level(_pick_level(global_position.distance_to(camera.global_position)))
