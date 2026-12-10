# MOBA 5v5 lane push — design

Two lanes (top/bot), two teams (red/blue, up to 5v5). The match is driven
entirely by the authoritative server tick (20 Hz); clients only send
move/attack/skill/jungle intents.

## Match flow

- Setup assigns each player a team (from the room's team assignment, or
  alternating by join order when none is given) and a lane: the first
  three players of a team go top, the rest bot, so a 1v1 shares one lane
  and a 5v5 splits 3 top / 2 bot per team. Start positions are red 10,
  blue 90 on a 0–100 lane.
- Minion waves (3 per team per lane) spawn every 100 ticks (5 s), first
  wave at tick 40. Minions march toward the enemy side at 1 unit/tick.
- A minion attacks the nearest enemy in its lane within 2 units (enemy
  minion, player, that lane's tower, then the shared base) for 5 damage
  every 20 ticks. Red minions act first each tick, so a killing blow
  lands in order instead of both bases falling on the same tick.
- Each lane has its own tower pair (120 HP at 25/75). A tower blocks its
  lane: the shared base (250 HP) is only targetable in a lane once that
  lane's tower has fallen, so a player cannot walk past a standing tower
  to hit the base. The first team to destroy the enemy base wins.
- Players move 2 units/tick while their move input is fresh (8 ticks) and
  attack the nearest enemy in their lane within 5 units for 10 damage,
  once every 20 ticks. A killed player respawns at base after 100 ticks
  (5 s).
- Hero skills: `dash` surges 10 units in the facing direction (80-tick
  cooldown); `nova` damages every enemy minion and player in the same
  lane within 8 units for 5 (160-tick cooldown, structures excluded).
- Jungle: two neutral camps (60 HP, camp-top at 35 in top lane, camp-bot
  at 65 in bot lane). The `jungle` action lets a player in the same lane
  clear one from attack range (sharing the attack cooldown); clearing
  one grants that team +2 minion damage for the rest of the match, and
  the camp respawns after 300 ticks. Minions never touch camps.
- Items: gold is earned from kills the player credits (20 per minion,
  50 per player, 100 per tower). The `buy` action spends it in the
  shop — blade (100, +5 attack damage), boots (80, +1 move speed),
  armor (120, +50 max HP and heal) — one of each per player.
- Client: a Three.js lane view (`client.js`, `index.html`, `style.css`)
  renders both lanes, towers, bases, camps, minions, and players from
  the authoritative room view; the camera follows the local player.
  A/D moves along the lane (forward is toward the enemy base), J
  attacks, Space dashes, E novas, C clears a camp in range, 1/2/3 buy
  items, and Rematch sends the room `restart` message. A `moba` genre
  brief creates this kit (up to 10 players), and `window.__omGame`
  exposes the state with world x/z per player for playtests.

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
