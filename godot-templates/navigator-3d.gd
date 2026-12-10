# Navigator3D — OpenGame Batch 7 reusable navigation-driven movement.
#
# Attach to a CharacterBody3D that has a NavigationAgent3D child (named
# `Agent` by default — see `agent_path`). It walks the body along the
# navigation mesh to a destination: call `set_destination(target)` and
# the body follows the path at `speed` (default 4.0) until it arrives,
# then stops and emits `destination_reached`. `stop()` halts it mid-path,
# `is_moving()` reports the state, and `destination_set(target)` fires on
# every new order. The walker moves on the horizontal plane only —
# gravity is not applied, so put the body on a flat navmesh or add
# gravity in a subclass for slopes and stairs. The path comes from a
# synchronous NavigationServer3D query (using the agent's map and
# navigation layers) instead of the agent's asynchronous path update, so
# the order takes effect immediately and the walker never waits on a
# background query; while no path exists the fetch retries every 0.5 s.
# Pair it with the enemy AI template (let the AI choose destinations
# and the navigator walk them), the NPC patrol template (waypoints as
# destinations), and the chunk streamer (register the region per chunk).
#
# Usage: copy this file into the project (for example
# scripts/navigator_3d.gd), then attach it to a CharacterBody3D with the
# builder's `script` field and give the body a NavigationAgent3D child.
# Build the NavigationRegion3D with the builder's `navigationMesh`
# (vertices wound so the normals face up) and call `set_destination`
# from gameplay code.
extends CharacterBody3D

signal destination_set(target: Vector3)
signal destination_reached

@export var speed: float = 4.0
@export var arrival_distance: float = 0.3
@export var agent_path: NodePath = NodePath("Agent")

var _agent: NavigationAgent3D = null
var _moving: bool = false
var _destination: Vector3 = Vector3.ZERO
var _waypoints: PackedVector3Array = []
var _waypoint_index: int = 0
var _retry_timer: float = 0.0


func is_moving() -> bool:
	return _moving


func set_destination(target: Vector3) -> bool:
	_agent = get_node_or_null(agent_path) as NavigationAgent3D
	if _agent == null:
		return false
	_destination = target
	_fetch_path()
	_moving = true
	destination_set.emit(target)
	return true


func stop() -> void:
	_moving = false
	velocity = Vector3.ZERO


func _fetch_path() -> void:
	if _agent == null:
		return
	_waypoints = NavigationServer3D.map_get_path(_agent.get_navigation_map(), global_position, _destination, true, _agent.navigation_layers)
	_waypoint_index = 0


func _physics_process(delta: float) -> void:
	if not _moving or _agent == null:
		return
	if _waypoints.is_empty():
		_retry_timer += delta
		if _retry_timer >= 0.5:
			_retry_timer = 0.0
			_fetch_path()
		return
	_retry_timer = 0.0
	if global_position.distance_to(_destination) <= arrival_distance:
		_moving = false
		velocity = Vector3.ZERO
		destination_reached.emit()
		return
	while _waypoint_index < _waypoints.size() and global_position.distance_to(_waypoints[_waypoint_index]) <= arrival_distance:
		_waypoint_index += 1
	if _waypoint_index >= _waypoints.size():
		_moving = false
		velocity = Vector3.ZERO
		destination_reached.emit()
		return
	var next_position = _waypoints[_waypoint_index]
	var direction = next_position - global_position
	direction.y = 0.0
	if direction.length() < 0.05:
		_waypoint_index += 1
		return
	velocity = direction.normalized() * speed
	move_and_slide()
