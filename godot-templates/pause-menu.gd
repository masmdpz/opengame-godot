# PauseMenu — OpenGame Batch 6 reusable pause menu.
#
# Attach to a CanvasLayer that has a Panel child (the visible menu, built
# with the HUD controls). On `_ready` the menu hides itself and sets
# `process_mode` to ALWAYS so it still receives input while the tree is
# paused. `pause_game()` pauses the tree and shows the panel, `resume_game()`
# unpauses and hides it, `toggle_pause()` switches between them, and the
# `pause_action` input action (default "pause", falls back to "ui_cancel")
# toggles from `_unhandled_input`. `quit_requested` is emitted when the game
# should return to the main menu — connect it; the menu never changes scenes
# itself.
#
# Usage: copy this file into the project (for example scripts/pause_menu.gd),
# then attach it to the CanvasLayer with the builder's `script` field and
# build a Panel with Label/Button children under it. Define a "pause" input
# action (for example Escape) in project.godot, or rely on "ui_cancel".
extends CanvasLayer

signal quit_requested

@export var pause_action: String = "pause"

var _panel: Panel = null


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_panel = _find_panel()
	if _panel != null:
		_panel.visible = false


func _find_panel() -> Panel:
	for child in get_children():
		var panel = child as Panel
		if panel != null:
			return panel
	return null


func is_paused() -> bool:
	return get_tree().paused


func pause_game() -> void:
	get_tree().paused = true
	if _panel != null:
		_panel.visible = true


func resume_game() -> void:
	get_tree().paused = false
	if _panel != null:
		_panel.visible = false


func toggle_pause() -> void:
	if get_tree().paused:
		resume_game()
	else:
		pause_game()


func request_quit() -> void:
	resume_game()
	quit_requested.emit()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(pause_action) or event.is_action_pressed("ui_cancel"):
		toggle_pause()
		get_viewport().set_input_as_handled()
