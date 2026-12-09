# EventTrigger3D — OpenGame Batch 6 reusable gameplay event trigger.
#
# Attach to an Area3D that has a CollisionShape3D child defining the trigger
# zone. When a physics body enters the zone it emits `triggered(body)`, and
# when a body leaves it emits `exited(body)`. With `one_shot` (default true)
# the trigger fires once and then stops monitoring until `reset()` is called —
# the right shape for cutscenes, quest updates, checkpoints, and one-time
# pickups. With `one_shot` false it fires on every entry. Connect
# `triggered` to gameplay code: start a DialogueRunner, advance a quest
# objective, spawn enemies, play a sound through the AudioManager, or open a
# door. The trigger never moves or frees anything itself.
#
# Usage: copy this file into the project (for example scripts/event_trigger_3d.gd),
# then attach it to the Area3D with the builder's `script` field and give
# the Area3D a CollisionShape3D child.
extends Area3D

signal triggered(body: Node3D)
signal exited(body: Node3D)

@export var one_shot: bool = true

var _fired: bool = false


func _ready() -> void:
	body_entered.connect(_on_body_entered)
	body_exited.connect(_on_body_exited)


func reset() -> void:
	_fired = false
	set_deferred("monitoring", true)


func _on_body_entered(body: Node3D) -> void:
	if one_shot and _fired:
		return
	_fired = true
	triggered.emit(body)
	if one_shot:
		set_deferred("monitoring", false)


func _on_body_exited(body: Node3D) -> void:
	exited.emit(body)
