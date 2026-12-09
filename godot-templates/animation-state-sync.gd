# AnimationStateSync — OpenGame Batch 6 animation/gameplay synchronization.
#
# Attach to a Node (for example a child of the player CharacterBody3D). Every
# frame it reads the player controller's movement state (`is_moving`,
# `is_sprinting`) and plays the matching animation on an AnimationPlayer:
# `run_animation` while sprinting, `walk_animation` while moving,
# `idle_animation` otherwise. It only switches animations when the state
# changes, and it skips names the player does not have, so a missing or
# partially built animation library never logs errors. `current_state()`
# returns "idle", "walk", or "run" for HUD or gameplay code.
#
# Default paths assume the sync node is a child of the player: the controller
# is the parent ("..") and the AnimationPlayer is a sibling ("../AnimPlayer").
# Set `controller_path` / `animation_player_path` explicitly for other
# layouts.
#
# Usage: copy this file into the project (for example scripts/animation_state_sync.gd),
# then attach it to a node with the builder's `script` field.
extends Node

@export var controller_path: NodePath = NodePath("..")
@export var animation_player_path: NodePath = NodePath("../AnimPlayer")
@export var idle_animation: String = "idle"
@export var walk_animation: String = "walk"
@export var run_animation: String = "run"

var _controller: Node = null
var _player: AnimationPlayer = null
var _state: String = ""


func _ready() -> void:
	_controller = get_node_or_null(controller_path)
	_player = get_node_or_null(animation_player_path) as AnimationPlayer


func current_state() -> String:
	return _state


func _process(_delta: float) -> void:
	if _controller == null or _player == null:
		return
	var moving = bool(_controller.get("is_moving"))
	var sprinting = bool(_controller.get("is_sprinting"))
	var target = idle_animation
	if sprinting and moving:
		target = run_animation
	elif moving:
		target = walk_animation
	if target == _state:
		return
	_state = target
	if _player.has_animation(target):
		_player.play(target)
