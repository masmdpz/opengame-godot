# CombatAbilities — OpenGame Batch 6 reusable combat and abilities component.
#
# Attach to a CharacterBody3D (the player, or any attacker). It owns two
# attacks with independent cooldowns and ranges: a light attack
# (`attack()`) and a heavy attack (`heavy_attack()`). Both take a target
# node, check the 3D distance against the attack range, find the target's
# damageable part (the target itself when it has `take_damage`, otherwise
# the first child that has it — the HealthComponent template), and apply
# damage through it. An attack that cannot run returns false and emits
# `attack_blocked(kind, reason)` with `cooldown`, `out_of_range`, or
# `no_health`; a successful attack emits `attack_performed(kind, target,
# damage)`. Cooldowns tick down in `_process`, and `can_attack()`,
# `can_heavy_attack()`, `cooldown_remaining()`, and
# `heavy_cooldown_remaining()` let a HUD, an AnimationTree, or input code
# show and gate them. Damage itself stays in the HealthComponent, so the
# invulnerability window and the `died` signal still apply; connect
# `attack_performed` to an AnimationTree or the AudioManager for feedback.
#
# Usage: copy this file into the project (for example
# scripts/combat_abilities.gd), then attach it to the CharacterBody3D
# with the builder's `script` field. Call `attack(target)` from an input
# action or an AnimationTree callback, passing the enemy node (or its
# HealthComponent child) as the target.
extends CharacterBody3D

signal attack_performed(kind: String, target: Node, damage: float)
signal attack_blocked(kind: String, reason: String)

const KIND_LIGHT := "light"
const KIND_HEAVY := "heavy"

@export var attack_damage: float = 10.0
@export var attack_cooldown: float = 0.5
@export var attack_range: float = 2.0
@export var heavy_damage: float = 25.0
@export var heavy_cooldown: float = 1.5
@export var heavy_range: float = 2.0

var _attack_timer: float = 0.0
var _heavy_timer: float = 0.0


func can_attack() -> bool:
	return _attack_timer <= 0.0


func can_heavy_attack() -> bool:
	return _heavy_timer <= 0.0


func cooldown_remaining() -> float:
	return maxf(_attack_timer, 0.0)


func heavy_cooldown_remaining() -> float:
	return maxf(_heavy_timer, 0.0)


func reset_cooldowns() -> void:
	_attack_timer = 0.0
	_heavy_timer = 0.0


func attack(target: Node) -> bool:
	return _try_attack(KIND_LIGHT, target, attack_damage, attack_range)


func heavy_attack(target: Node) -> bool:
	return _try_attack(KIND_HEAVY, target, heavy_damage, heavy_range)


func _find_damageable(target: Node) -> Node:
	if target == null:
		return null
	if target.has_method("take_damage"):
		return target
	for child in target.get_children():
		if child.has_method("take_damage"):
			return child
	return null


func _try_attack(kind: String, target: Node, damage: float, attack_range_value: float) -> bool:
	var timer = _attack_timer if kind == KIND_LIGHT else _heavy_timer
	if timer > 0.0:
		attack_blocked.emit(kind, "cooldown")
		return false
	var damageable = _find_damageable(target)
	if damageable == null:
		attack_blocked.emit(kind, "no_health")
		return false
	var target_body = target as Node3D
	if target_body == null:
		attack_blocked.emit(kind, "no_health")
		return false
	if global_position.distance_to(target_body.global_position) > attack_range_value:
		attack_blocked.emit(kind, "out_of_range")
		return false
	if kind == KIND_LIGHT:
		_attack_timer = attack_cooldown
	else:
		_heavy_timer = heavy_cooldown
	damageable.call("take_damage", damage, self)
	attack_performed.emit(kind, target, damage)
	return true


func _process(delta: float) -> void:
	if _attack_timer > 0.0:
		_attack_timer = maxf(_attack_timer - delta, 0.0)
	if _heavy_timer > 0.0:
		_heavy_timer = maxf(_heavy_timer - delta, 0.0)
