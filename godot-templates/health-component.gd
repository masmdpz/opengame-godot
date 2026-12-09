# HealthComponent — OpenGame Batch 6 reusable health/damage component.
#
# Attach to any Node (for example a CharacterBody3D enemy or the player).
# It tracks health, applies damage with a short invulnerability window so one
# hit does not apply twice, heals, and emits signals other systems can listen
# to: `health_changed(current, maximum)`, `damaged(amount, from)`,
# `healed(amount)`, and `died`. It never frees its owner — connect `died` to
# whatever the game should do (play a death animation, drop loot, respawn,
# show the game-over screen).
#
# Usage: copy this file into the project (for example scripts/health_component.gd),
# then attach it to the node with the builder's `script` field.
extends Node

signal health_changed(current: float, maximum: float)
signal damaged(amount: float, from: Node)
signal healed(amount: float)
signal died

@export var max_health: float = 100.0
@export var health: float = 100.0
@export var invulnerability_time: float = 0.5

var _invulnerability_timer: float = 0.0


func _ready() -> void:
	health = clampf(health, 0.0, max_health)


func is_alive() -> bool:
	return health > 0.0


func health_ratio() -> float:
	if max_health <= 0.0:
		return 0.0
	return clampf(health / max_health, 0.0, 1.0)


func take_damage(amount: float, from: Node = null) -> void:
	if not is_alive() or amount <= 0.0 or _invulnerability_timer > 0.0:
		return
	health = maxf(health - amount, 0.0)
	_invulnerability_timer = invulnerability_time
	damaged.emit(amount, from)
	health_changed.emit(health, max_health)
	if health <= 0.0:
		died.emit()


func heal(amount: float) -> void:
	if not is_alive() or amount <= 0.0:
		return
	health = minf(health + amount, max_health)
	healed.emit(amount)
	health_changed.emit(health, max_health)


func _process(delta: float) -> void:
	if _invulnerability_timer > 0.0:
		_invulnerability_timer = maxf(_invulnerability_timer - delta, 0.0)
