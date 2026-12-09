extends Node
## Game state recorder: a small automated-gameplay-testing and debugging
## aid. Attach to any node, watch the values a playtest should prove with
## watch_property(key, node_path, property) or watch_callable(key,
## callable), then snapshot() manually or start_recording(interval) to
## capture one every interval. Each snapshot is {"t": seconds, "values":
## {key: value}}; Vector2/Vector3 become arrays so the report stays JSON.
## save_report(path) writes {"snapshots": [...]} to the user data directory
## (default user://game-state-report.json) for diffing against a later run.
## Use it to prove a mechanic — health drops, the player moves, a quest
## completes — instead of eyeballing it.

var snapshots: Array = []

var _watched_properties: Array = []
var _watched_callables: Dictionary = {}
var _recording: bool = false
var _interval: float = 0.5
var _elapsed: float = 0.0
var _since_snapshot: float = 0.0

func watch_property(key: String, node_path: NodePath, property: String) -> void:
	_watched_properties.append({"key": key, "path": node_path, "property": property})

func watch_callable(key: String, callable: Callable) -> void:
	_watched_callables[key] = callable

func is_recording() -> bool:
	return _recording

func start_recording(interval: float = 0.5) -> void:
	_interval = maxf(interval, 0.05)
	_recording = true
	_since_snapshot = 0.0

func stop_recording() -> void:
	_recording = false

func clear() -> void:
	snapshots.clear()

func get_snapshots() -> Array:
	return snapshots.duplicate(true)

func snapshot() -> Dictionary:
	var values: Dictionary = {}
	for entry in _watched_properties:
		var node = get_node_or_null(entry["path"])
		if node == null:
			values[entry["key"]] = null
			continue
		values[entry["key"]] = _to_json_value(node.get(entry["property"]))
	for key in _watched_callables.keys():
		values[key] = _to_json_value((_watched_callables[key] as Callable).call())
	var taken: Dictionary = {"t": _elapsed, "values": values}
	snapshots.append(taken)
	return taken.duplicate(true)

func save_report(path: String = "user://game-state-report.json") -> bool:
	var file = FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		return false
	file.store_string(JSON.stringify({"snapshots": snapshots}, "\t"))
	file.close()
	return true

func _to_json_value(value: Variant) -> Variant:
	if value is Vector3:
		return [value.x, value.y, value.z]
	if value is Vector2:
		return [value.x, value.y]
	if value is String or value is int or value is float or value is bool:
		return value
	if value == null:
		return null
	return str(value)

func _process(delta: float) -> void:
	_elapsed += delta
	if not _recording:
		return
	_since_snapshot += delta
	if _since_snapshot >= _interval:
		_since_snapshot = 0.0
		snapshot()
