# Inventory — OpenGame Batch 6 reusable inventory system.
#
# Attach to any Node (for example a Node3D child of the player, or an
# autoload). It holds a list of stacked items — each item is a Dictionary
# with `id` (String), `name` (String), and `quantity` (int) — up to
# `capacity` total units, and emits `inventory_changed` whenever the contents
# change so a HUD can refresh. It holds no UI itself; connect the signal to
# HUD controls and drive it from gameplay code (pickup areas, shop UI, quest
# rewards).
#
# Usage: copy this file into the project (for example scripts/inventory.gd),
# then attach it to a node with the builder's `script` field.
extends Node

signal inventory_changed

@export var capacity: int = 20

var _items: Array[Dictionary] = []


func total_units() -> int:
	var total = 0
	for item in _items:
		total += int(item.get("quantity", 0))
	return total


func get_items() -> Array:
	return _items.duplicate(true)


func count_item(id: String) -> int:
	for item in _items:
		if str(item.get("id", "")) == id:
			return int(item.get("quantity", 0))
	return 0


func has_item(id: String, quantity: int = 1) -> bool:
	return count_item(id) >= quantity


func add_item(id: String, item_name: String, quantity: int = 1) -> int:
	if quantity <= 0:
		return 0
	var room = capacity - total_units()
	if room <= 0:
		return 0
	var added = mini(quantity, room)
	for item in _items:
		if str(item.get("id", "")) == id:
			item["quantity"] = int(item.get("quantity", 0)) + added
			inventory_changed.emit()
			return added
	_items.append({"id": id, "name": item_name, "quantity": added})
	inventory_changed.emit()
	return added


func remove_item(id: String, quantity: int = 1) -> bool:
	if quantity <= 0 or not has_item(id, quantity):
		return false
	for index in _items.size():
		var item = _items[index]
		if str(item.get("id", "")) == id:
			var left = int(item.get("quantity", 0)) - quantity
			if left <= 0:
				_items.remove_at(index)
			else:
				item["quantity"] = left
			inventory_changed.emit()
			return true
	return false


func clear() -> void:
	_items = []
	inventory_changed.emit()
