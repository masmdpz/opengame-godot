# EnemyAi3D — OpenGame Batch 6 reusable enemy AI state machine.
#
# Attach to a CharacterBody3D. The enemy cycles through three states:
# PATROL walks between Marker3D waypoints in a sibling "Waypoints" container
# (see the NPC patrol template — waypoints must live outside the enemy);
# CHASE moves toward the player once it comes within `detect_range`;
# ATTACK faces the player and emits `attacked` every `attack_cooldown`
# seconds while the player stays within `attack_range`. It returns to PATROL
# when the player leaves `lose_range`. `state_changed(old_state, new_state)`
# lets a HUD, an AnimationTree, or a sound cue follow the AI. It needs a
# floor (StaticBody3D with a CollisionShape3D) to stand on. Combat damage is
# separate: connect `attacked` to the player's HealthComponent, or to the
# AudioManager for a swing sound.
#
# Usage: copy this file into the project (for example scripts/enemy_ai_3d.gd),
# then attach it to the CharacterBody3D with the builder's `script` field,
# add a "Waypoints" Node3D with Marker3D children, and set `player_path` to
# the player node (for example "../Player").
extends CharacterBody3D

signal state_changed(old_state: String, new_state: String)
signal attacked

const STATE_PATROL := "patrol"
const STATE_CHASE := "chase"
const STATE_ATTACK := "attack"

@export var player_path: NodePath = NodePath("../Player")
@export var waypoints_path: NodePath = NodePath("../Waypoints")
@export var patrol_speed: float = 2.0
@export var chase_speed: float = 4.0
@export var detect_range: float = 8.0
@export var lose_range: float = 12.0
@export var attack_range: float = 1.5
@export var attack_cooldown: float = 1.0
@export var arrival_distance: float = 0.3
@export var gravity: float = 19.6

var _player: Node3D = null
var _waypoints: Array[Node3D] = []
var _current_waypoint: int = 0
var _state: String = STATE_PATROL
var _attack_timer: float = 0.0


func _ready() -> void:
	_player = get_node_or_null(player_path) as Node3D
	var container = get_node_or_null(waypoints_path) as Node3D
	if container != null:
		for child in container.get_children():
			var marker = child as Marker3D
			if marker != null:
				_waypoints.append(marker)


func current_state() -> String:
	return _state


func _set_state(next: String) -> void:
	if next == _state:
		return
	var old = _state
	_state = next
	state_changed.emit(old, next)


func _distance_to_player() -> float:
	if _player == null:
		return INF
	var to_player = _player.global_position - global_position
	to_player.y = 0.0
	return to_player.length()


func _face(direction: Vector3) -> void:
	if direction.length() < 0.01:
		return
	rotation.y = atan2(-direction.x, -direction.z)


func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y -= gravity * delta
	elif velocity.y < 0.0:
		velocity.y = 0.0
	_attack_timer = maxf(_attack_timer - delta, 0.0)
	var distance = _distance_to_player()
	if _state == STATE_PATROL and distance <= detect_range:
		_set_state(STATE_CHASE)
	elif _state == STATE_CHASE and distance > lose_range:
		_set_state(STATE_PATROL)
	elif _state == STATE_CHASE and distance <= attack_range:
		_set_state(STATE_ATTACK)
	elif _state == STATE_ATTACK and distance > attack_range:
		_set_state(STATE_CHASE)
	match _state:
		STATE_PATROL:
			_patrol_step(delta)
		STATE_CHASE:
			_chase_step(delta)
		STATE_ATTACK:
			_attack_step(delta)
	move_and_slide()


func _patrol_step(_delta: float) -> void:
	if _waypoints.is_empty():
		velocity.x = 0.0
		velocity.z = 0.0
		return
	var target = _waypoints[_current_waypoint].global_position
	var to_target = target - global_position
	to_target.y = 0.0
	if to_target.length() <= arrival_distance:
		_current_waypoint = (_current_waypoint + 1) % _waypoints.size()
		velocity.x = 0.0
		velocity.z = 0.0
		return
	var direction = to_target.normalized()
	velocity.x = direction.x * patrol_speed
	velocity.z = direction.z * patrol_speed
	_face(direction)


func _chase_step(_delta: float) -> void:
	if _player == null:
		velocity.x = 0.0
		velocity.z = 0.0
		return
	var to_player = _player.global_position - global_position
	to_player.y = 0.0
	var direction = to_player.normalized()
	velocity.x = direction.x * chase_speed
	velocity.z = direction.z * chase_speed
	_face(direction)


func _attack_step(_delta: float) -> void:
	velocity.x = 0.0
	velocity.z = 0.0
	if _player != null:
		var to_player = _player.global_position - global_position
		to_player.y = 0.0
		_face(to_player.normalized())
	if _attack_timer <= 0.0:
		_attack_timer = attack_cooldown
		attacked.emit()
