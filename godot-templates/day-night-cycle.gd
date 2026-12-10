# DayNightCycle — OpenGame Batch 7 reusable day/night simulation.
#
# Attach to a DirectionalLight3D. It turns that light into the sun: the
# clock runs from `time_of_day` (hours, 0-24, default 8.0) through a full
# day every `day_length_seconds` (default 240), and the light follows —
# rotation.x tracks the sun's elevation (straight down at noon, level at
# sunrise and sunset), `light_energy` fades from `day_energy` (default
# 1.0) to `night_energy` (default 0.05) as the sun sets, and `light_color`
# warms toward orange at low elevations and cools toward white at noon.
# `hour_changed(new_hour)` fires when the floored hour changes, so quest
# or event code can hook dawn and dusk without polling. `set_time(hour)`
# jumps the clock (and applies it immediately), `hour()` reports the
# clock, and `is_day()` is true while the sun is above the horizon.
# `playing` pauses the clock without touching the light. The cycle only
# drives its own light — pair it with a WorldEnvironment whose ambient
# energy you adjust from `hour_changed` when the scene needs the sky to
# follow, and keep `day_length_seconds` long enough that the player
# notices the change instead of the sun racing across the sky.
#
# Usage: copy this file into the project (for example
# scripts/day_night_cycle.gd), then attach it to a DirectionalLight3D
# with the builder's `script` field. The sun starts moving on its own;
# call `set_time(12.0)` for noon or `set_time(0.0)` for midnight.
extends DirectionalLight3D

signal hour_changed(new_hour: int)

@export var time_of_day: float = 8.0
@export var day_length_seconds: float = 240.0
@export var playing: bool = true
@export var night_energy: float = 0.05
@export var day_energy: float = 1.0

var _last_hour: int = -1


func hour() -> float:
	return time_of_day


func is_day() -> bool:
	# A small epsilon keeps the exact sunrise/sunset boundary (where
	# sin(PI) is a float-sized residue, not zero) from reading as day.
	return _elevation() > 0.001


func set_time(new_hour: float) -> void:
	time_of_day = fposmod(new_hour, 24.0)
	_apply_time()


func _elevation() -> float:
	return sin((time_of_day - 6.0) / 12.0 * PI)


func _apply_time() -> void:
	var elevation = _elevation()
	rotation.x = -elevation * PI / 2.0
	var daylight = clampf(elevation, 0.0, 1.0)
	light_energy = lerpf(night_energy, day_energy, daylight)
	if elevation >= 0.0:
		light_color = Color(1.0, 0.6, 0.35).lerp(Color(1.0, 1.0, 1.0), daylight)
	else:
		light_color = Color(0.4, 0.5, 0.8)
	var floored = int(floor(time_of_day))
	if floored != _last_hour:
		_last_hour = floored
		hour_changed.emit(floored)


func _ready() -> void:
	_apply_time()


func _process(delta: float) -> void:
	if not playing:
		return
	time_of_day = fposmod(time_of_day + delta * (24.0 / day_length_seconds), 24.0)
	_apply_time()
