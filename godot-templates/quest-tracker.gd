# QuestTracker — OpenGame Batch 6 reusable quest/progression tracker.
#
# Attach to any Node (for example a Node3D child of the scene root, or an
# autoload). It tracks quests made of sequential objectives and emits signals
# a HUD or dialogue system can listen to: `quest_started(id, title)`,
# `quest_progress(id, objective_index, current, required)`, and
# `quest_completed(id, title)`. A quest is started with a title and an array
# of objective dictionaries — each with `description` (String) and `required`
# (int, how many times the objective must be advanced, default 1). Call
# `advance_objective(id, amount)` from gameplay code (pickups, kills,
# dialogue lines, reaching a place) to progress the current objective; when
# every objective is done the quest completes. Completed quests stay
# recorded; starting the same id again restarts it from the first objective.
#
# Usage: copy this file into the project (for example scripts/quest_tracker.gd),
# then attach it to a node with the builder's `script` field.
extends Node

signal quest_started(id: String, title: String)
signal quest_progress(id: String, objective_index: int, current: int, required: int)
signal quest_completed(id: String, title: String)

var _quests: Dictionary = {}


func start_quest(id: String, title: String, objectives: Array) -> void:
	var parsed: Array = []
	for objective in objectives:
		var entry = objective as Dictionary
		if entry == null:
			continue
		parsed.append({
			"description": str(entry.get("description", "")),
			"required": maxi(int(entry.get("required", 1)), 1),
			"current": 0,
		})
	if parsed.is_empty():
		return
	_quests[id] = {"title": title, "objectives": parsed, "index": 0, "completed": false}
	quest_started.emit(id, title)
	_emit_progress(id)


func get_quest(id: String) -> Dictionary:
	return (_quests.get(id, {}) as Dictionary).duplicate(true)


func is_quest_active(id: String) -> bool:
	var quest = _quests.get(id, null) as Dictionary
	return quest != null and not bool(quest.get("completed", false))


func is_quest_complete(id: String) -> bool:
	var quest = _quests.get(id, null) as Dictionary
	return quest != null and bool(quest.get("completed", false))


func advance_objective(id: String, amount: int = 1) -> void:
	var quest = _quests.get(id, null) as Dictionary
	if quest == null or bool(quest.get("completed", false)) or amount <= 0:
		return
	var objectives = quest["objectives"] as Array
	var index = int(quest["index"])
	var objective = objectives[index] as Dictionary
	objective["current"] = mini(int(objective["current"]) + amount, int(objective["required"]))
	if int(objective["current"]) >= int(objective["required"]):
		index += 1
		quest["index"] = index
		if index >= objectives.size():
			quest["completed"] = true
			quest_completed.emit(id, str(quest["title"]))
			return
	_emit_progress(id)


func _emit_progress(id: String) -> void:
	var quest = _quests.get(id, null) as Dictionary
	if quest == null:
		return
	var index = int(quest["index"])
	var objectives = quest["objectives"] as Array
	if index >= objectives.size():
		return
	var objective = objectives[index] as Dictionary
	quest_progress.emit(id, index, int(objective["current"]), int(objective["required"]))
