# ResourcePreloader — OpenGame Batch 7 reusable background resource loader.
#
# Attach to any Node3D. It loads a list of scenes or resources in the
# background (threaded) so a large world can stream assets in without
# freezing the game on a loading screen. Register paths with
# `add_resource(path)` (duplicates are ignored) or set the exported
# `resource_paths` list, then call `preload_all()`. `progress()` reports
# 0.0-1.0 across all registered paths, `progress_changed(value)` fires
# when it moves, `preload_finished` fires when every path is loaded or
# has failed, and `get_resource(path)` returns the loaded Resource (or
# null when it is not ready). `failed_paths()` lists the paths that
# failed so the caller can retry or fall back instead of crashing on a
# missing asset. `is_loading()` / `is_ready()` report the state. The
# preloader only loads — it never instantiates anything, so a loaded
# chunk scene still goes through the world chunk streamer or a manual
# instantiate. Keep the list to what the next area actually needs; a
# preloader that loads everything is just a loading screen with extra
# steps.
#
# Usage: copy this file into the project (for example
# scripts/resource_preloader.gd), then attach it to the node with the
# builder's `script` field. Call `add_resource` for every scene the next
# area needs, then `preload_all()` while the player is busy elsewhere.
extends Node3D

signal progress_changed(value: float)
signal preload_finished

# Godot 4.7.2 exposes no named constant for the "not requested" thread
# status — load_threaded_get_status returns 0 for it, while
# THREAD_LOAD_IN_PROGRESS / FAILED / LOADED are 1 / 2 / 3.
const _THREAD_LOAD_INVALID: int = 0

@export var resource_paths: Array[String] = []

var _loading: bool = false
var _loaded: Dictionary = {}
var _failed: Array[String] = []
var _last_progress: float = -1.0


func add_resource(path: String) -> void:
	if not resource_paths.has(path):
		resource_paths.append(path)


func is_loading() -> bool:
	return _loading


func is_ready() -> bool:
	return not _loading and _failed.is_empty() and not resource_paths.is_empty()


func progress() -> float:
	if resource_paths.is_empty():
		return 1.0
	var total: float = 0.0
	for path in resource_paths:
		if _loaded.has(path):
			total += 1.0
			continue
		var stage: Array = []
		var status = ResourceLoader.load_threaded_get_status(path, stage)
		if status == ResourceLoader.THREAD_LOAD_LOADED:
			total += 1.0
		elif status == ResourceLoader.THREAD_LOAD_IN_PROGRESS:
			total += clampf(stage[0], 0.0, 1.0)
	return total / resource_paths.size()


func get_resource(path: String) -> Resource:
	if _loaded.has(path):
		# Already retrieved once: the threaded status was reset by the
		# first load_threaded_get, so serve it from the loader cache.
		return load(path)
	if ResourceLoader.load_threaded_get_status(path) != ResourceLoader.THREAD_LOAD_LOADED:
		return null
	return ResourceLoader.load_threaded_get(path)


func failed_paths() -> Array:
	return _failed.duplicate()


func preload_all() -> void:
	_loaded.clear()
	_failed.clear()
	_last_progress = -1.0
	if resource_paths.is_empty():
		preload_finished.emit()
		return
	for path in resource_paths:
		if ResourceLoader.load_threaded_get_status(path) == _THREAD_LOAD_INVALID:
			ResourceLoader.load_threaded_request(path)
	_loading = true


func _process(_delta: float) -> void:
	if not _loading:
		return
	var current = progress()
	if absf(current - _last_progress) > 0.01:
		_last_progress = current
		progress_changed.emit(current)
	var done: bool = true
	for path in resource_paths:
		var status = ResourceLoader.load_threaded_get_status(path)
		if status == ResourceLoader.THREAD_LOAD_IN_PROGRESS:
			done = false
		elif status == ResourceLoader.THREAD_LOAD_LOADED:
			# Remember it: load_threaded_get resets the threaded status
			# for a path, so progress() must not lose a loaded resource
			# the moment the caller retrieves it.
			_loaded[path] = true
		elif status == ResourceLoader.THREAD_LOAD_FAILED:
			if not _failed.has(path):
				_failed.append(path)
		elif status == _THREAD_LOAD_INVALID:
			done = false
	if done:
		_loading = false
		preload_finished.emit()
