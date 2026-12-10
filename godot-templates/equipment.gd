# Equipment — OpenGame Batch 6 reusable equipment system.
#
# Attach to any Node (for example the player). It owns named equipment
# slots (`weapon`, `armor`, and `accessory` by default) and the item
# equipped in each one. Items are Dictionaries in the inventory shape
# (`{"id", "name", "quantity"}`) with an optional `stats` Dictionary of
# numeric bonuses (`{"damage": 5, "defense": 3}`); `total_stat(name)`
# sums one stat across every equipped item, so combat code can read the
# player's effective damage or defense without knowing the slots.
# `equip(slot, item)` puts an item into a slot (replacing whatever was
# there, which is reported through `unequipped`), `unequip(slot)` removes
# and returns it, and `get_equipped(slot)` / `is_equipped(slot)` read the
# current state. Equipping into a slot that is not listed in `slots`
# fails and emits `equip_failed(slot, reason)`; `equipped` and
# `unequipped` let a HUD or the AudioManager follow changes. The system
# never touches the Inventory template itself — game code moves items
# between the two (remove from inventory, then equip, and the reverse on
# unequip).
#
# Usage: copy this file into the project (for example
# scripts/equipment.gd), then attach it to the node with the builder's
# `script` field. Set `slots` in the scene file (after the script line)
# when the game needs different slot names.
extends Node

signal equipped(slot: String, item: Dictionary)
signal unequipped(slot: String, item: Dictionary)
signal equip_failed(slot: String, reason: String)

@export var slots: Array[String] = ["weapon", "armor", "accessory"]

var _equipped: Dictionary = {}


func is_equipped(slot: String) -> bool:
	return _equipped.has(slot)


func get_equipped(slot: String) -> Dictionary:
	return _equipped.get(slot, {})


func equipped_items() -> Array:
	var items: Array = []
	for slot in slots:
		if _equipped.has(slot):
			items.append(_equipped[slot])
	return items


func total_stat(stat_name: String) -> float:
	var total: float = 0.0
	for slot in slots:
		if not _equipped.has(slot):
			continue
		var stats = (_equipped[slot] as Dictionary).get("stats", {})
		if stats is Dictionary and (stats as Dictionary).has(stat_name):
			total += float((stats as Dictionary)[stat_name])
	return total


func equip(slot: String, item: Dictionary) -> bool:
	if not slots.has(slot):
		equip_failed.emit(slot, "unknown_slot")
		return false
	if (item as Dictionary).is_empty() or not (item as Dictionary).has("id"):
		equip_failed.emit(slot, "invalid_item")
		return false
	if _equipped.has(slot):
		var old = _equipped[slot] as Dictionary
		_equipped.erase(slot)
		unequipped.emit(slot, old)
	_equipped[slot] = item
	equipped.emit(slot, item)
	return true


func unequip(slot: String) -> Dictionary:
	if not _equipped.has(slot):
		return {}
	var item = _equipped[slot] as Dictionary
	_equipped.erase(slot)
	unequipped.emit(slot, item)
	return item


func clear() -> void:
	for slot in slots:
		if _equipped.has(slot):
			var item = _equipped[slot] as Dictionary
			_equipped.erase(slot)
			unequipped.emit(slot, item)
