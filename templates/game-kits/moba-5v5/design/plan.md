# MOBA 5v5 lane push — design

One lane, two teams (red/blue, up to 5v5). The match is driven entirely by
the authoritative server tick (20 Hz); clients only send move/attack intents.

## Match flow

- Setup assigns each player a team (from the room's team assignment, or
  alternating by join order when none is given) and a start position
  (red 10, blue 90 on a 0–100 lane).
- Minion waves (3 per team) spawn every 100 ticks (5 s), first wave at
  tick 40. Minions march toward the enemy side at 1 unit/tick.
- A minion attacks the nearest enemy within 2 units (enemy minion, player,
  tower, base) for 5 damage every 20 ticks. Red minions act first each
  tick, so a killing blow lands in order instead of both bases falling
  on the same tick.
- Towers (120 HP at 25/75) block the lane; the base (250 HP at 0/100) ends
  the match when destroyed. The surviving team wins.
- Players move 2 units/tick while their move input is fresh (8 ticks) and
  attack the nearest enemy within 5 units for 10 damage, once every
  20 ticks. A killed player respawns at base after 100 ticks (5 s).
- Hero skills: `dash` surges 10 units in the facing direction (80-tick
  cooldown); `nova` damages every enemy minion and player within 8 units
  for 5 (160-tick cooldown, structures excluded).
- Jungle: two neutral camps (60 HP at 35/65). The `jungle` action lets a
  player clear one from attack range (sharing the attack cooldown);
  clearing one grants that team +2 minion damage for the rest of the
  match, and the camp respawns after 300 ticks. Minions never touch camps.

## Why idle games still end

Minion duels are not symmetric: the red minion attacks first each round,
so it wins 1v1s with a sliver of health left, and red survivors grind the
blue tower down. An idle 1v1 therefore ends with red winning; a blue
player who pushes and attacks flips the outcome, which is what the
simulation tests prove.

## Balance (config in logic.js)

- Lane 100, tower 120 HP, base 250 HP, minion 20 HP / 5 dmg / 20-tick
  cooldown, player 100 HP / 10 dmg / 20-tick cooldown, respawn 100 ticks.
- Tune from simulation evidence, not by feel: run `service.simulate`
  with idle and reference routes and read the end tick and winner.

## Not in this slice

- Jungle camps, multiple lanes, hero abilities, items, and a 3D lane
  client. The logic is the authoritative match core; presentation and
  hero systems build on it.
