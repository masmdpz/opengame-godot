# Interaction3D — OpenGame Batch 6 reusable interaction system.
#
# Attach to a CharacterBody3D (the player). It watches a RayCast3D child
# (default path `InteractRay`, authored in the scene with the builder's
# `raycastTargetPosition`) and reports whatever the ray aims at. Any node
# can be interactable: it only needs an `interact(player)` method, and it
# may carry an `interact_prompt` String for the HUD (for example "Open
# chest" or "Talk to the merchant"). The ray's collider is checked first,
# then its parent, then its children, so the script can live on the body,
# on a parent container, or on a child marker. `current_target()` returns
# the aimed interactable (or null), `current_prompt()` returns its prompt
# (or ""), and `try_interact()` calls `interact(self)` on it and emits
# `interacted(target)`; with no target it returns false and emits
# `interact_failed("no_target")`. `target_changed(old_target, new_target)`
# fires whenever the aim moves on or off an interactable, so a HUD label
# can follow it. Pressing the `interact_action` input action (default
# "interact") also calls `try_interact()`; a missing action is ignored,
# so the scene boots cleanly before the project defines it. The ray does
# the aiming — the template never moves the player or the camera.
#
# Usage: copy this file into the project (for example
# scripts/interaction_3d.gd), attach it to the CharacterBody3D with the
# builder's `script` field, add a RayCast3D child aimed forward, and give
# every interactable an `interact(player)` method (plus an optional
# `interact_prompt`). Connect `target_changed` to a HUD Label and
# `interacted` to gameplay code (start a DialogueRunner, open a chest,
# advance a quest).
extends CharacterBody3D

signal target_changed(old_target: Node, new_target: Node)
signal interacted(target: Node)
signal interact_failed(reason: String)

@export var raycast_path: NodePath = NodePath("InteractRay")
@export var interact_action: String = "interact"

var _raycast: RayCast3D = null
var _current: Node = null


func _ready() -> void:
	_raycast = get_node_or_null(raycast_path) as RayCast3D


func current_target() -> Node:
	return _current


func current_prompt() -> String:
	if _current == null:
		return ""
	var prompt = _current.get("interact_prompt")
	if prompt is String:
		return prompt
	return ""


func try_interact() -> bool:
	if _current == null:
		interact_failed.emit("no_target")
		return false
	_current.call("interact", self)
	interacted.emit(_current)
	return true


func _find_interactable(collider: Object) -> Node:
	if collider == null:
		return null
	var node = collider as Node
	if node == null:
		return null
	if node.has_method("interact"):
		return node
	var parent = node.get_parent() as Node
	if parent != null and parent.has_method("interact"):
		return parent
	for child in node.get_children():
		if child.has_method("interact"):
			return child
	return null


func _physics_process(_delta: float) -> void:
	var next: Node = null
	if _raycast != null and _raycast.is_colliding():
		next = _find_interactable(_raycast.get_collider())
	if next != _current:
		var old = _current
		_current = next
		target_changed.emit(old, next)


func _unhandled_input(event: InputEvent) -> void:
	if interact_action.is_empty():
		return
	if not InputMap.has_action(interact_action):
		return
	if event.is_action_pressed(interact_action):
		try_interact()
