# NpcPatrol3D — OpenGame Batch 6 reusable NPC patrol behaviour.
#
# Attach to a CharacterBody3D, with a sibling "Waypoints" container (a Node3D)
# holding Marker3D children as the waypoints. The waypoints must live outside
# the NPC: Marker3D children of the NPC move with it, so the NPC would chase
# a target that orbits it and never arrive. Set `waypoints_path` to a
# different container when the scene names it otherwise. The NPC walks from
# waypoint to waypoint with gravity, faces its movement direction, pauses at
# each waypoint for `idle_time` seconds, and emits `waypoint_reached(index)`
# on arrival. It loops through the waypoints forever; call `stop_patrol()` to
# hold position and `start_patrol()` to resume. It needs a floor (StaticBody3D
# with a CollisionShape3D) to stand on. For pathfinding around obstacles,
# pair it with the NavigationRegion3D / NavigationAgent3D builder support
# instead.
#
# Usage: copy this file into the project (for example scripts/npc_patrol_3d.gd),
# then attach it to the CharacterBody3D with the builder's `script` field
# and add a "Waypoints" Node3D with Marker3D children.
extends CharacterBody3D

signal waypoint_reached(index: int)

@export var speed: float = 2.0
@export var arrival_distance: float = 0.3
@export var idle_time: float = 1.0
@export var gravity: float = 19.6
@export var waypoints_path: NodePath = NodePath("../Waypoints")

var _waypoints: Array[Node3D] = []
var _current: int = 0
var _idle_timer: float = 0.0
var _patrolling: bool = true


func _ready() -> void:
	# Waypoints must live OUTSIDE the NPC (for example in a sibling
	# "Waypoints" container): Marker3D children of the NPC move with it, so
	# the NPC would chase a target that orbits it and never arrive.
	var container = get_node_or_null(waypoints_path) as Node3D
	if container == null:
		return
	for child in container.get_children():
		var marker = child as Marker3D
		if marker != null:
			_waypoints.append(marker)


func start_patrol() -> void:
	_patrolling = true


func stop_patrol() -> void:
	_patrolling = false
	velocity.x = 0.0
	velocity.z = 0.0


func current_waypoint_index() -> int:
	return _current


func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y -= gravity * delta
	elif velocity.y < 0.0:
		velocity.y = 0.0
	if not _patrolling or _waypoints.is_empty():
		velocity.x = 0.0
		velocity.z = 0.0
		move_and_slide()
		return
	if _idle_timer > 0.0:
		_idle_timer = maxf(_idle_timer - delta, 0.0)
		velocity.x = 0.0
		velocity.z = 0.0
		move_and_slide()
		return
	var target = _waypoints[_current].global_position
	var to_target = target - global_position
	to_target.y = 0.0
	if to_target.length() <= arrival_distance:
		waypoint_reached.emit(_current)
		_current = (_current + 1) % _waypoints.size()
		_idle_timer = idle_time
		velocity.x = 0.0
		velocity.z = 0.0
		move_and_slide()
		return
	var direction = to_target.normalized()
	velocity.x = direction.x * speed
	velocity.z = direction.z * speed
	rotation.y = atan2(-direction.x, -direction.z)
	move_and_slide()
