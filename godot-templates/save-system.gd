# SaveSystem — OpenGame Batch 6 reusable save/load system.
#
# Attach to any Node (for example a Node3D child of the scene root, or an
# autoload). It persists one game-state dictionary as JSON in the user data
# directory (`user://savegame.json` by default). Values must be JSON-safe
# (numbers, strings, booleans, arrays, dictionaries); store positions as
# arrays, not Vector3, and rebuild them on load.
#
# Usage: copy this file into the project (for example scripts/save_system.gd),
# then attach it to a node with the builder's `script` field. Call
# `save_game(state)` after a checkpoint or when the player saves, and
# `load_game()` on start; `has_save()` tells the menu whether to offer
# Continue.
extends Node

@export var save_path: String = "user://savegame.json"


func has_save() -> bool:
	return FileAccess.file_exists(save_path)


func save_game(state: Dictionary) -> bool:
	var file = FileAccess.open(save_path, FileAccess.WRITE)
	if file == null:
		push_error("SaveSystem: cannot open " + save_path + " for writing: " + str(FileAccess.get_open_error()))
		return false
	file.store_string(JSON.stringify(state))
	return true


func load_game() -> Dictionary:
	if not has_save():
		return {}
	var file = FileAccess.open(save_path, FileAccess.READ)
	if file == null:
		push_error("SaveSystem: cannot open " + save_path + " for reading: " + str(FileAccess.get_open_error()))
		return {}
	var parsed = JSON.parse_string(file.get_as_text())
	if parsed is Dictionary:
		return parsed
	push_error("SaveSystem: save file is not a JSON object: " + save_path)
	return {}


func delete_save() -> bool:
	if not has_save():
		return false
	return DirAccess.remove_absolute(save_path) == OK
