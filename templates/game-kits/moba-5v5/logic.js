// MOBA lane push: two teams fight down one lane. Minion waves spawn on a
// schedule, march toward the enemy tower, then the enemy base. Players move
// along the lane and attack. The first team to destroy the enemy base wins.
// All balance values live here; time is measured in authoritative ticks.
const config = {
  laneLength: 100, redTowerPos: 25, blueTowerPos: 75, towerHP: 120, baseHP: 250,
  waveInterval: 100, firstWave: 40, minionsPerWave: 3,
  minionHP: 20, minionDamage: 5, minionSpeed: 1, minionRange: 2, minionAttackCooldown: 20,
  playerHP: 100, playerSpeed: 2, attackRange: 5, attackDamage: 10, attackCooldown: 20,
  dashDistance: 10, dashCooldown: 80, novaRadius: 8, novaDamage: 5, novaCooldown: 160,
  campHP: 60, campBuffDamage: 2, campRespawnTicks: 300,
  minionGold: 20, playerGold: 50, towerGold: 100,
  shop: { blade: { cost: 100, damage: 5 }, boots: { cost: 80, speed: 1 }, armor: { cost: 120, health: 50 } },
  respawnTicks: 100, inputExpiry: 8,
};
export const meta = { minPlayers: 2, maxPlayers: 10, tickRate: 20, serverTick: true, teams: ['red', 'blue'] };
function player(id, team, pos, lane) {
  return { id, team, lane, pos, hp: config.playerHP, maxHP: config.playerHP, downed: false, downTick: -100,
    dir: 0, lastInput: -100, attackReady: 0, dashReady: 0, novaReady: 0, gold: 0, items: [], connected: true };
}
function attackDamage(p) { return config.attackDamage + (p.items.includes('blade') ? config.shop.blade.damage : 0); }
function moveSpeed(p) { return config.playerSpeed + (p.items.includes('boots') ? config.shop.boots.speed : 0); }
export function setup(ctx, players, teams) {
  teams = teams ?? {};
  const assigned = {};
  players.forEach((id, i) => { assigned[id] = teams[id] ?? (i % 2 === 0 ? 'red' : 'blue'); });
  // Lane split: the first three players of a team go top, the rest bot, so
  // a 1v1 shares one lane and a 5v5 splits 3 top / 2 bot per team.
  const laneCount = { red: 0, blue: 0 };
  const laneOf = {};
  players.forEach(id => { laneOf[id] = laneCount[assigned[id]]++ < 3 ? 'top' : 'bot'; });
  return {
    players: Object.fromEntries(players.map(id => [id, player(id, assigned[id], assigned[id] === 'red' ? 10 : 90, laneOf[id])])),
    minions: [], serial: 0, wave: 0, nextWave: ctx.tick + config.firstWave,
    towers: {
      top: {
        red: { pos: config.redTowerPos, hp: config.towerHP, maxHP: config.towerHP },
        blue: { pos: config.blueTowerPos, hp: config.towerHP, maxHP: config.towerHP },
      },
      bot: {
        red: { pos: config.redTowerPos, hp: config.towerHP, maxHP: config.towerHP },
        blue: { pos: config.blueTowerPos, hp: config.towerHP, maxHP: config.towerHP },
      },
    },
    bases: {
      red: { hp: config.baseHP, maxHP: config.baseHP },
      blue: { hp: config.baseHP, maxHP: config.baseHP },
    },
    // Neutral jungle camps: one per lane, either team may clear one for a
    // lasting lane buff. Minions never touch them; only players do, with
    // the 'jungle' action.
    camps: [
      { id: 'camp-top', lane: 'top', pos: 35, hp: config.campHP, maxHP: config.campHP, respawnAt: 0 },
      { id: 'camp-bot', lane: 'bot', pos: 65, hp: config.campHP, maxHP: config.campHP, respawnAt: 0 },
    ],
    buffs: { red: 0, blue: 0 },
    result: null, tick: ctx.tick,
  };
}
export function validateAction(state, playerId, action, ctx) {
  const p = state.players[playerId];
  if (!p?.connected || !action || typeof action !== 'object') return false;
  if (state.result || p.downed) return false;
  if (action.type === 'move') return [-1, 0, 1].includes(action.dir);
  if (action.type === 'attack') return ctx.tick >= p.attackReady;
  if (action.type === 'buy') {
    const item = config.shop[action.item];
    return !!item && !p.items.includes(action.item) && p.gold >= item.cost;
  }
  if (action.type === 'jungle') {
    const camp = state.camps.find(c => c.id === action.camp);
    return !!camp && camp.lane === p.lane && camp.hp > 0 && Math.abs(camp.pos - p.pos) <= config.attackRange
      && ctx.tick >= p.attackReady;
  }
  if (action.type === 'skill') {
    return (action.skill === 'dash' && ctx.tick >= p.dashReady)
      || (action.skill === 'nova' && ctx.tick >= p.novaReady);
  }
  return false;
}
// Nearest enemy of a team in a lane, within range: enemy minions, enemy
// players, that lane's enemy tower (while it stands), then the shared base.
function nearestTarget(state, team, lane, pos, range) {
  const foe = team === 'red' ? 'blue' : 'red';
  let best = null;
  const consider = (kind, ref, at) => {
    const distance = Math.abs(at - pos);
    if (distance <= range && (!best || distance < best.distance)) best = { kind, ref, distance };
  };
  for (const m of state.minions) if (m.team === foe && m.lane === lane && m.hp > 0) consider('minion', m, m.pos);
  for (const p of Object.values(state.players)) if (p.team === foe && p.lane === lane && p.connected && !p.downed) consider('player', p, p.pos);
  if (state.towers[lane][foe].hp > 0) consider('tower', state.towers[lane][foe], state.towers[lane][foe].pos);
  // The base is only targetable once that lane's tower has fallen: towers
  // block the lane, and a player cannot walk past one to hit the base.
  if (state.towers[lane][foe].hp <= 0) consider('base', state.bases[foe], foe === 'red' ? 0 : config.laneLength);
  return best;
}
function damage(state, target, amount, byTeam) {
  if (!target) return;
  if (target.kind === 'minion') target.ref.hp -= amount;
  else if (target.kind === 'player') {
    target.ref.hp -= amount;
    if (target.ref.hp <= 0) { target.ref.hp = 0; target.ref.downed = true; target.ref.downTick = state.tick; target.ref.dir = 0; }
  } else if (target.kind === 'tower') target.ref.hp = Math.max(0, target.ref.hp - amount);
  else if (target.kind === 'base') {
    target.ref.hp = Math.max(0, target.ref.hp - amount);
    if (target.ref.hp <= 0) state.result = byTeam;
  }
}
export function applyAction(state, playerId, action, ctx) {
  if (playerId === null && action.type === 'membership') {
    if (action.expired) delete state.players[action.player];
    else if (action.connected && !state.players[action.player]) {
      const team = action.team || 'red';
      // Late joiners take the lane with fewer players of their team.
      const inLane = lane => Object.values(state.players).filter(p => p.team === team && p.lane === lane).length;
      const lane = inLane('top') <= inLane('bot') ? 'top' : 'bot';
      state.players[action.player] = player(action.player, team, team === 'red' ? 10 : 90, lane);
    }
    const p = state.players[action.player];
    if (p) { p.connected = action.connected; p.dir = 0; }
    return state;
  }
  if (playerId !== null) {
    if (!validateAction(state, playerId, action, ctx)) return state;
    const p = state.players[playerId];
    if (action.type === 'move') { p.dir = action.dir; p.lastInput = ctx.tick; }
    else if (action.type === 'attack') {
      p.attackReady = ctx.tick + config.attackCooldown;
      const target = nearestTarget(state, p.team, p.lane, p.pos, config.attackRange);
      damage(state, target, attackDamage(p), p.team);
      if (target) {
        if (target.kind === 'minion' && target.ref.hp <= 0) p.gold += config.minionGold;
        else if (target.kind === 'tower' && target.ref.hp <= 0) p.gold += config.towerGold;
        else if (target.kind === 'player' && target.ref.downed) p.gold += config.playerGold;
      }
    } else if (action.type === 'buy') {
      const item = config.shop[action.item];
      p.gold -= item.cost;
      p.items.push(action.item);
      if (action.item === 'armor') { p.maxHP += config.shop.armor.health; p.hp += config.shop.armor.health; }
    } else if (action.type === 'jungle') {
      const camp = state.camps.find(c => c.id === action.camp);
      p.attackReady = ctx.tick + config.attackCooldown;
      camp.hp -= config.attackDamage;
      if (camp.hp <= 0) {
        camp.hp = 0;
        camp.respawnAt = ctx.tick + config.campRespawnTicks;
        state.buffs[p.team] += config.campBuffDamage;
      }
    } else if (action.type === 'skill') {
      if (action.skill === 'dash') {
        // A quick surge in the facing direction (or toward the enemy base).
        const dir = p.dir !== 0 ? p.dir : (p.team === 'red' ? 1 : -1);
        p.pos = Math.max(0, Math.min(config.laneLength, p.pos + dir * config.dashDistance));
        p.dashReady = ctx.tick + config.dashCooldown;
      } else if (action.skill === 'nova') {
        p.novaReady = ctx.tick + config.novaCooldown;
        for (const m of state.minions) {
          if (m.team !== p.team && m.lane === p.lane && m.hp > 0 && Math.abs(m.pos - p.pos) <= config.novaRadius) {
            m.hp -= config.novaDamage;
            if (m.hp <= 0) p.gold += config.minionGold;
          }
        }
        for (const other of Object.values(state.players)) {
          if (other.team !== p.team && other.lane === p.lane && other.connected && !other.downed && Math.abs(other.pos - p.pos) <= config.novaRadius) {
            other.hp -= config.novaDamage;
            if (other.hp <= 0) { other.hp = 0; other.downed = true; other.downTick = state.tick; other.dir = 0; p.gold += config.playerGold; }
          }
        }
      }
    }
    return state;
  }
  if (action.type !== 'tick' || state.result || ctx.tick <= state.tick) return state;
  state.tick = ctx.tick;
  for (const camp of state.camps) {
    if (camp.hp <= 0 && ctx.tick >= camp.respawnAt) { camp.hp = camp.maxHP; camp.respawnAt = 0; }
  }
  for (const p of Object.values(state.players)) {
    if (p.downed && ctx.tick - p.downTick >= config.respawnTicks) {
      p.downed = false; p.hp = p.maxHP; p.pos = p.team === 'red' ? 10 : 90; p.dir = 0;
    }
  }
  if (ctx.tick >= state.nextWave) {
    state.wave++;
    for (const lane of ['top', 'bot']) {
      for (const team of ['red', 'blue']) {
        for (let i = 0; i < config.minionsPerWave; i++) {
          state.minions.push({ id: ++state.serial, team, lane, pos: team === 'red' ? 5 : 95,
            hp: config.minionHP, maxHP: config.minionHP, attackReady: 0 });
        }
      }
    }
    state.nextWave = ctx.tick + config.waveInterval;
  }
  for (const p of Object.values(state.players)) {
    if (p.downed || !p.connected) continue;
    if (ctx.tick - p.lastInput <= config.inputExpiry) {
      p.pos = Math.max(0, Math.min(config.laneLength, p.pos + p.dir * moveSpeed(p)));
    }
  }
  state.minions = state.minions.filter(m => m.hp > 0);
  // Red acts first each tick, so a killing blow lands in order instead of
  // both bases falling on the same tick.
  for (const team of ['red', 'blue']) {
    for (const m of state.minions.filter(m => m.team === team && m.hp > 0)) {
      const target = nearestTarget(state, team, m.lane, m.pos, config.minionRange);
      if (target && ctx.tick >= m.attackReady) {
        m.attackReady = ctx.tick + config.minionAttackCooldown;
        damage(state, target, config.minionDamage + (state.buffs[team] || 0), team);
      } else if (!target) {
        m.pos = Math.max(0, Math.min(config.laneLength, m.pos + (team === 'red' ? 1 : -1) * config.minionSpeed));
      }
    }
    if (state.result) return state;
  }
  state.minions = state.minions.filter(m => m.hp > 0);
  return state;
}
export function isGameOver(state, ctx) {
  if (!state.result) return { over: false };
  return { over: true, winners: Object.keys(state.players).filter(id => state.players[id].team === state.result) };
}
export function viewFor(state, playerId, ctx) { return { ...state, rules: config, tickRate: meta.tickRate }; }

// Optional test contract: ordinary validated inputs, not a second combat implementation.
export function referenceRoute(playerIndex) {
  // The sim assigns teams alternating by player index: even is red (pushes
  // toward 100), odd is blue (pushes toward 0).
  const dir = playerIndex % 2 === 0 ? 1 : -1;
  // Play the lane: advance to the enemy tower and hold there, attacking
  // every 25 ticks (the tower gates the base, so camping the base is
  // useless until it falls), then advance to the base and finish it.
  // The walk ends early so the move input expires and the player stops
  // near the tower instead of drifting past it.
  const route = [{ fromTick: 1, toTick: 24, action: { type: 'move', dir } }];
  for (let tick = 25; tick <= 600; tick += 25) route.push({ fromTick: tick, toTick: tick, action: { type: 'attack' } });
  route.push({ fromTick: 601, toTick: 615, action: { type: 'move', dir } });
  for (let tick = 625; tick <= 10000; tick += 25) route.push({ fromTick: tick, toTick: tick, action: { type: 'attack' } });
  for (let tick = 180; tick <= 10000; tick += config.novaCooldown) route.push({ fromTick: tick, toTick: tick, action: { type: 'skill', skill: 'nova' } });
  return route;
}
export function summarize(state) {
  return { result: state.result, wave: state.wave, tick: state.tick,
    towers: { top: { red: state.towers.top.red.hp, blue: state.towers.top.blue.hp },
      bot: { red: state.towers.bot.red.hp, blue: state.towers.bot.blue.hp } },
    bases: { red: state.bases.red.hp, blue: state.bases.blue.hp },
    minions: state.minions.filter(m => m.hp > 0).length,
    camps: Object.fromEntries(state.camps.map(c => [c.id, c.hp])),
    buffs: { ...state.buffs },
    players: Object.fromEntries(Object.entries(state.players).map(([id, p]) => [id, { team: p.team, lane: p.lane, hp: p.hp, pos: p.pos, downed: p.downed, gold: p.gold, items: [...p.items] }])) };
}
