# Progression — OpenGame Batch 6 reusable experience and level system.
#
# Attach to any Node. It tracks experience points and levels: `add_xp`
# adds XP and returns how many levels were gained, `level` is the current
# level (starting at 1), `total_xp` is all XP ever earned, `xp_into_level()`
# is the XP earned toward the next level, and `xp_for_next_level()` is
# what the next level costs. The curve is simple and documented: reaching
# level N+1 from level N costs 100 * N XP (100 to reach level 2, 200 more
# to reach level 3, 300 more for level 4), so the totals are easy to
# balance by hand. A single award can cross several levels — `leveled_up`
# fires once per level gained, in order — and every award emits
# `xp_changed(total_xp, level, xp_into_level, xp_for_next_level)` so a HUD
# progress bar can follow it. `reset()` returns the tracker to level 1
# with 0 XP. Connect `leveled_up` to gameplay code (heal the player, grant
# a skill point, play a fanfare) and read `level` from quest rewards,
# combat kills, and event triggers.
#
# Usage: copy this file into the project (for example
# scripts/progression.gd), then attach it to the node with the builder's
# `script` field. Call `add_xp(amount)` from the quest tracker, the combat
# abilities, or an event trigger when the player earns experience.
extends Node

signal xp_changed(total_xp: int, level: int, xp_into_level: int, xp_for_next_level: int)
signal leveled_up(new_level: int)

var level: int = 1
var total_xp: int = 0


func xp_for_next_level() -> int:
	return 100 * level


func xp_into_level() -> int:
	return total_xp - _xp_spent_below(level)


func add_xp(amount: int) -> int:
	if amount <= 0:
		return 0
	var old_level = level
	total_xp += amount
	level = _level_for_total(total_xp)
	var gained = level - old_level
	for new_level in range(old_level + 1, level + 1):
		leveled_up.emit(new_level)
	xp_changed.emit(total_xp, level, xp_into_level(), xp_for_next_level())
	return gained


func reset() -> void:
	level = 1
	total_xp = 0
	xp_changed.emit(total_xp, level, xp_into_level(), xp_for_next_level())


func _xp_spent_below(target_level: int) -> int:
	var spent: int = 0
	for n in range(1, target_level):
		spent += 100 * n
	return spent


func _level_for_total(total: int) -> int:
	var found: int = 1
	var spent: int = 0
	while spent + 100 * found <= total:
		spent += 100 * found
		found += 1
	return found
