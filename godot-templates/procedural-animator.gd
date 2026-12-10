# ProceduralAnimator — OpenGame Batch 7 reusable procedural animation.
#
# Attach to any Node3D. It animates the node without keyframes: a gentle
# vertical bob (`bob_amplitude` in meters, default 0.1, at `bob_speed`
# radians per second, default 2.0) plus a slow sway in rotation
# (`sway_amplitude` in radians, default 0.05, at `sway_speed`, default
# 1.5, with a half-strength roll on the other axis). The motion is a pure
# function of elapsed time, so it is deterministic and cheap — no
# AnimationPlayer, no curves, no per-frame allocation. `start()` resumes
# the motion, `stop()` halts it and restores the base transform exactly,
# and `is_animating()` reports the state. Use it for idle life — floating
# pickups, swaying trees and grass, bobbing buoys, hovering drones — and
# layer it under the animation state sync template when a character also
# needs authored clips. Keep amplitudes small: procedural motion should
# read as life, not as the node drifting away from its authored place.
#
# Usage: copy this file into the project (for example
# scripts/procedural_animator.gd), then attach it to the node with the
# builder's `script` field. The bob and sway start automatically; call
# `stop()` to freeze the node at its base transform.
extends Node3D

@export var bob_amplitude: float = 0.1
@export var bob_speed: float = 2.0
@export var sway_amplitude: float = 0.05
@export var sway_speed: float = 1.5
@export var playing: bool = true

var _base_position: Vector3 = Vector3.ZERO
var _base_rotation: Vector3 = Vector3.ZERO
var _time: float = 0.0


func is_animating() -> bool:
	return playing


func start() -> void:
	playing = true


func stop() -> void:
	playing = false
	position = _base_position
	rotation = _base_rotation


func _ready() -> void:
	_base_position = position
	_base_rotation = rotation


func _process(delta: float) -> void:
	if not playing:
		return
	_time += delta
	position.y = _base_position.y + sin(_time * bob_speed) * bob_amplitude
	rotation.z = _base_rotation.z + sin(_time * sway_speed) * sway_amplitude
	rotation.x = _base_rotation.x + cos(_time * sway_speed * 0.7) * sway_amplitude * 0.5
