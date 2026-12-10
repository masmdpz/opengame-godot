# CinematicSequence — OpenGame Batch 6 reusable cinematic sequence player.
#
# Attach to any Node. It plays a sequence of camera shots: call
# `play_sequence(shots)` with an Array of Dictionaries, each
# `{"camera": Camera3D, "duration": seconds}`. The first shot's camera
# becomes current, `shot_started(index, camera)` fires per shot, and after
# each shot's duration the next camera takes over; after the last shot
# `sequence_finished` fires and the player goes idle. `stop_sequence()`
# ends a running sequence early (emits `sequence_stopped`), `skip()`
# finishes it immediately (emits `sequence_finished`), `current_shot()`
# returns the playing shot index (-1 when idle), and `is_playing()`
# reports the state. Shots without a valid camera are skipped when the
# sequence starts, and an empty (or all-invalid) list returns false
# without starting. Durations shorter than 0.05 seconds are clamped to
# 0.05. The player never moves cameras itself — pair it with Path3D /
# PathFollow3D camera rigs or static shot cameras for moving shots, and
# connect `sequence_finished` to gameplay code (resume player control,
# start a DialogueRunner, trigger the next quest step).
#
# Usage: copy this file into the project (for example
# scripts/cinematic_sequence.gd), then attach it to the node with the
# builder's `script` field. Build the shot list from gameplay code and
# call `play_sequence(shots)` when the cutscene should start.
extends Node

signal shot_started(index: int, camera: Camera3D)
signal sequence_finished
signal sequence_stopped

var _shots: Array = []
var _current: int = -1
var _elapsed: float = 0.0


func is_playing() -> bool:
	return _current >= 0


func current_shot() -> int:
	return _current


func play_sequence(shots: Array) -> bool:
	var valid: Array = []
	for shot in shots:
		if shot is Dictionary and (shot as Dictionary).get("camera") is Camera3D:
			valid.append(shot)
	if valid.is_empty():
		return false
	_shots = valid
	_current = 0
	_elapsed = 0.0
	_start_shot(0)
	return true


func stop_sequence() -> void:
	if not is_playing():
		return
	_current = -1
	_shots = []
	sequence_stopped.emit()


func skip() -> void:
	if not is_playing():
		return
	_current = -1
	_shots = []
	sequence_finished.emit()


func _shot_duration(index: int) -> float:
	return maxf(float((_shots[index] as Dictionary).get("duration", 1.0)), 0.05)


func _start_shot(index: int) -> void:
	var camera = (_shots[index] as Dictionary)["camera"] as Camera3D
	camera.current = true
	_elapsed = 0.0
	shot_started.emit(index, camera)


func _process(delta: float) -> void:
	if not is_playing():
		return
	_elapsed += delta
	if _elapsed < _shot_duration(_current):
		return
	var next = _current + 1
	if next >= _shots.size():
		_current = -1
		_shots = []
		sequence_finished.emit()
		return
	_current = next
	_start_shot(next)
