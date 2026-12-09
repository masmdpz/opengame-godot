# DialogueRunner — OpenGame Batch 6 reusable dialogue runner.
#
# Attach to any Node (for example a Node3D child of the scene root). It walks
# through a list of dialogue lines and emits signals a HUD can listen to:
# `line_changed(speaker, text, index, total)` when a line starts and
# `dialogue_finished` when the last line is advanced past. It holds no UI
# itself — connect the signals to Labels (see the Batch 6 HUD controls) and
# call `advance()` from an input action or a UI button.
#
# A line is a Dictionary with `speaker` (String) and `text` (String).
# Example: start_dialogue([{"speaker": "Elder", "text": "The road is long."},
# {"speaker": "Hero", "text": "Then we walk it."}])
#
# Usage: copy this file into the project (for example scripts/dialogue_runner.gd),
# then attach it to a node with the builder's `script` field.
extends Node

signal line_changed(speaker: String, text: String, index: int, total: int)
signal dialogue_finished

var _lines: Array = []
var _index: int = -1


func is_active() -> bool:
	return _index >= 0 and _index < _lines.size()


func current_line() -> Dictionary:
	if not is_active():
		return {}
	return _lines[_index]


func start_dialogue(lines: Array) -> void:
	_lines = lines.duplicate()
	if _lines.is_empty():
		_index = -1
		dialogue_finished.emit()
		return
	_index = 0
	_emit_current()


func advance() -> void:
	if not is_active():
		return
	_index += 1
	if _index >= _lines.size():
		_index = -1
		dialogue_finished.emit()
		return
	_emit_current()


func stop_dialogue() -> void:
	_lines = []
	_index = -1


func _emit_current() -> void:
	var line = _lines[_index] as Dictionary
	var speaker = str(line.get("speaker", ""))
	var text = str(line.get("text", ""))
	line_changed.emit(speaker, text, _index, _lines.size())
