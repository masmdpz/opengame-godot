# PerformanceProfiler — OpenGame Batch 7 reusable performance profiler.
#
# Attach to any Node3D. It records frame times while profiling and reports
# the numbers a bottleneck diagnosis starts from: frame count, average /
# minimum / maximum frame time, the 95th percentile, and how many frames
# were slower than the `slow_threshold_ms` budget (default 33.3 ms, one
# 30 fps frame). `start_profiling()` clears the samples and starts
# recording every `_process` delta; `stop_profiling()` stops and emits
# `profile_ready(report)`; `report()` returns the same Dictionary at any
# time (`{"frames": n, "avg_ms": x, "min_ms": x, "max_ms": x, "p95_ms": x,
# "slow_frames": n, "slow_threshold_ms": x}`), or an empty Dictionary when
# nothing was recorded. `record_frame(delta_seconds)` feeds one sample
# manually, so gameplay code can profile a subsystem (physics, AI, a
# single expensive call) with the same statistics instead of only whole
# frames. Samples are capped at `max_samples` (default 3600, one minute at
# 60 fps) — older samples drop first, so a long session reports the recent
# window, not the whole run. The profiler measures; it never changes the
# game. Pair it with the debug overlay (show `avg_ms` as a watch line) or
# the game-state recorder (save reports for diffing runs).
#
# Usage: copy this file into the project (for example
# scripts/performance_profiler.gd), then attach it to the node with the
# builder's `script` field. Call `start_profiling()` when the scene to
# measure begins and `stop_profiling()` when it ends, or read `report()`
# on demand from a debug key.
extends Node3D

signal profile_ready(report: Dictionary)

@export var slow_threshold_ms: float = 33.3
@export var max_samples: int = 3600

var _samples: Array[float] = []
var _profiling: bool = false


func is_profiling() -> bool:
	return _profiling


func start_profiling() -> void:
	_samples.clear()
	_profiling = true


func stop_profiling() -> Dictionary:
	_profiling = false
	var result = report()
	profile_ready.emit(result)
	return result


func record_frame(delta_seconds: float) -> void:
	if delta_seconds < 0.0:
		return
	_samples.append(delta_seconds * 1000.0)
	while _samples.size() > max_samples:
		_samples.pop_front()


func report() -> Dictionary:
	if _samples.is_empty():
		return {}
	var total: float = 0.0
	var minimum: float = INF
	var maximum: float = 0.0
	var slow: int = 0
	for ms in _samples:
		total += ms
		minimum = minf(minimum, ms)
		maximum = maxf(maximum, ms)
		if ms > slow_threshold_ms:
			slow += 1
	var ordered = _samples.duplicate()
	ordered.sort()
	var p95_index = maxi(0, int(ceil(ordered.size() * 0.95)) - 1)
	return {
		"frames": _samples.size(),
		"avg_ms": total / _samples.size(),
		"min_ms": minimum,
		"max_ms": maximum,
		"p95_ms": ordered[p95_index],
		"slow_frames": slow,
		"slow_threshold_ms": slow_threshold_ms,
	}


func _process(delta: float) -> void:
	if _profiling:
		record_frame(delta)
