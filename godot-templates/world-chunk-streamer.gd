# WorldChunkStreamer — OpenGame Batch 7 reusable world streaming manager.
#
# Attach to any Node3D. It loads and unloads scene chunks by camera
# distance so a large world never holds every chunk in memory at once.
# Register each chunk with `register_chunk(id, scene_path, position)` —
# `scene_path` is a `res://` scene (build it with the structured 3D scene
# builder) and `position` is where the chunk's root lands in the world.
# Within `load_distance` (default 30) the chunk scene is loaded and
# instantiated as a child named after its id; past `unload_distance`
# (default 45) the instance is freed. Keep `unload_distance` above
# `load_distance` so a chunk on the boundary does not flicker in and out
# every frame. The camera comes from `camera_path` when set, otherwise
# from the viewport's current camera, and distances are re-checked every
# `update_interval` seconds (default 0.25). `chunk_loaded(id)` and
# `chunk_unloaded(id)` fire on every swap, and `loaded_chunks()` lists
# the ids currently in memory. Chunks are only ever loaded or freed —
# the streamer never edits chunk content, so a reloaded chunk returns
# exactly as authored. Pair it with the LOD manager (LOD inside each
# chunk) and the performance profiler (measure streaming cost).
#
# Usage: copy this file into the project (for example
# scripts/world_chunk_streamer.gd), then attach it to the node with the
# builder's `script` field and call `register_chunk` for every chunk from
# the main scene's `_ready` (or from a level-design script).
extends Node3D

signal chunk_loaded(chunk_id: String)
signal chunk_unloaded(chunk_id: String)

@export var load_distance: float = 30.0
@export var unload_distance: float = 45.0
@export var update_interval: float = 0.25
@export var camera_path: NodePath = NodePath("")

var _chunks: Dictionary = {}
var _timer: float = 0.0


func register_chunk(chunk_id: String, scene_path: String, chunk_position: Vector3) -> void:
	_chunks[chunk_id] = {"scene_path": scene_path, "position": chunk_position, "instance": null}


func loaded_chunks() -> Array:
	var loaded: Array = []
	for chunk_id in _chunks:
		if _chunks[chunk_id]["instance"] != null:
			loaded.append(chunk_id)
	return loaded


func _camera() -> Camera3D:
	if not camera_path.is_empty():
		return get_node_or_null(camera_path) as Camera3D
	var viewport = get_viewport()
	if viewport == null:
		return null
	return viewport.get_camera_3d()


func _process(delta: float) -> void:
	_timer += delta
	if _timer < update_interval:
		return
	_timer = 0.0
	var camera = _camera()
	if camera == null:
		return
	for chunk_id in _chunks:
		var chunk = _chunks[chunk_id]
		var distance = camera.global_position.distance_to(chunk["position"])
		if chunk["instance"] == null and distance <= load_distance:
			var packed = load(chunk["scene_path"]) as PackedScene
			if packed == null:
				continue
			var instance = packed.instantiate()
			instance.name = chunk_id
			add_child(instance)
			instance.global_position = chunk["position"]
			chunk["instance"] = instance
			chunk_loaded.emit(chunk_id)
		elif chunk["instance"] != null and distance > unload_distance:
			var old = chunk["instance"]
			chunk["instance"] = null
			old.queue_free()
			chunk_unloaded.emit(chunk_id)
