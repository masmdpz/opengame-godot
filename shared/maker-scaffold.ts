// Maker gameplay scaffold synthesis support (Batch 11 generate quality).
//
// The OASIS backend sends prompt-only briefs: a natural-language prompt plus
// preview tasks drafted by its model. Those tasks are an approval surface,
// not structured scene content, so the planner must translate them into real
// gameplay itself. This module owns that translation's vocabulary:
//
//   - detectScaffoldFeatures: which gameplay systems the brief asks for
//     (English + Indonesian keywords, prompt + task titles/kinds).
//   - mapPreviewTasks: which preview tasks map to an implemented system and
//     which do not, so the plan can warn honestly instead of implying every
//     preview task was executed.
//   - The GDScript sources for the synthesized Godot 3D scaffold: hero with
//     movement/basic attack/skills/shop/respawn, lane bots, minion waves,
//     attacking turrets, protected bases with a win condition, a neutral
//     jungle camp, and a HUD driven by the main script.
//
// The scripts are self-contained role scripts (one per node type) instead of
// copies of godot-templates/*.gd: the scene builder cannot set per-instance
// @export values, templates such as combat-abilities/enemy-ai would replace
// the hero movement script, and their gravity assumes a physical floor the
// scaffold does not have. Units therefore keep velocity.y = 0 and clamp to
// the arena, register in the "combat_units" group from _ready (the builder
// cannot emit groups), and derive team from their node name (Ally*/Enemy*,
// anything else is neutral). All cross-unit access is duck-typed through
// get()/call()/has_method() because the scripts carry no class_name.

export type ScaffoldFeatures = {
  moba: boolean;
  skeletal: boolean;
  multiplayer: boolean;
  minions: boolean;
  turrets: boolean;
  bots: boolean;
  combat: boolean;
  skills: boolean;
  jungle: boolean;
  progression: boolean;
};

export type ScaffoldBriefLike = {
  title?: string;
  summary?: string;
  prompt: string;
  tasks?: Array<{ id?: string; title?: string; kind?: string }>;
  features?: string[];
  skeletalAnimation?: boolean;
  multiplayer?: boolean;
};

function briefContext(brief: ScaffoldBriefLike): string {
  const tasks = (brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`).join(' ');
  const features = (brief.features ?? []).join(' ');
  return `${brief.title ?? ''} ${brief.summary ?? ''} ${brief.prompt} ${tasks} ${features}`.toLowerCase();
}

/** Gameplay systems the brief asks for, from prompt + preview tasks. */
export function detectScaffoldFeatures(brief: ScaffoldBriefLike): ScaffoldFeatures {
  const context = briefContext(brief);
  const moba = /(moba|5v5|lane|turret|hero)/.test(context)
    && !/(action rpg|open world|mmorpg)/.test(context);
  // Negasi dinilai per klausa, bukan per seluruh prompt panjang: kata
  // "AI"/"bot" di bagian lain master prompt tidak membatalkan permintaan
  // multiplayer online/co-op/server yang eksplisit di klausa lain.
  const clauses = [
    ...(brief.features ?? []).map((feature) => String(feature)),
    ...(brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`),
    ...String(brief.prompt ?? '').split(/[\n.;!?]+/),
    brief.title ?? '', brief.summary ?? '',
  ].map((item) => item.toLowerCase()).filter(Boolean);
  const multiplayerClause = /(multiplayer|multi-player|co[- ]?op|\bonline\b|\blan\b|dedicated server|server (godot|vps|khusus)|\bvps\b|host\b|join\b|pemain manusia|remote player|antar pemain|main bareng)/;
  const negatedClause = /(tanpa|bukan|no multiplayer|not multiplayer|non[- ]?multiplayer|offline saja|single[- ]?player saja)/;
  const declaredMultiplayer = clauses.some((clause) =>
    multiplayerClause.test(clause) && !negatedClause.test(clause));
  const offlineOnly = clauses.some((clause) =>
    /(offline saja|single[- ]?player saja|tanpa multiplayer|no multiplayer)/.test(clause));
  return {
    moba,
    skeletal: brief.skeletalAnimation === true
      || /(skeletal|skeleton|rigged|retarget|animasi tulang|animasi karakter|character animation|\b3d\b|tiga dimensi)/.test(context),
    multiplayer: brief.multiplayer === true || (declaredMultiplayer && !offlineOnly),
    minions: moba || /(minion|creep|gelombang pasukan|pasukan)/.test(context),
    turrets: moba || /(turret|tower|menara)/.test(context),
    bots: moba || /(bot|npc|\bai\b|musuh|enemy|komputer)/.test(context),
    combat: moba || /(combat|attack|fight|damage|battle|serang|tempur|bertarung|perang)/.test(context),
    skills: moba || /(skill|ability|abilities|jurus|kemampuan|ultimate|ulti)/.test(context),
    jungle: moba || /(jungle|hutan|monster)/.test(context),
    progression: moba || /(level|xp|experience|gold|emas|item|shop|toko|respawn|hidup lagi)/.test(context),
  };
}

/**
 * Implemented scaffold systems and the task keywords that map to them.
 * A preview task matching none of these is reported as unmapped: the plan
 * must not claim it executed a task it only listed in the README.
 */
const TASK_SYSTEMS: Array<{ system: string; pattern: RegExp; genres?: string[] }> = [
  // Genre-core systems first, scoped to their genre so a task is only
  // claimed when the generated core actually implements it.
  { system: 'platformer jump, coins and goal flag', pattern: /(lompat|jump|double jump|platform|bendera|flag|koin|coin)/, genres: ['platformer'] },
  { system: 'shooter fire, reload and armed enemies', pattern: /(tembak|shoot|reload|peluru|ammo|sniper|senjata|weapon)/, genres: ['shooter'] },
  { system: 'racing checkpoints, laps and rival AI', pattern: /(checkpoint|lap|balap|race|drift|sirkuit|mobil|car)/, genres: ['racing'] },
  { system: 'RPG quest, NPC dialog, XP and levels', pattern: /(quest|npc|dialog|xp|level|gold|potion|slime|desa|village)/, genres: ['rpg'] },
  { system: 'puzzle crate pushing and target pads', pattern: /(kotak|crate|box|alas|pad|sokoban|dorong|push)/, genres: ['puzzle'] },
  { system: 'survival waves, base core and supplies', pattern: /(gelombang|wave|zombie|suplai|supply|inti|core|bertahan|survive)/, genres: ['survival'] },
  { system: 'tower defense build pads, turrets and waves', pattern: /(turret|menara|tower|bangun|build|upgrade|gelombang|wave|markas|base)/, genres: ['tower-defense'] },
  { system: 'runner lanes, jump/slide and obstacles', pattern: /(jalur|lane|rintangan|obstacle|merunduk|slide|jarak|distance|koin|coin)/, genres: ['runner'] },
  { system: 'fighting rounds, light/heavy attacks and block', pattern: /(ronde|round|pukul|punch|block|tangkis|ko\b|duel|lawan)/, genres: ['fighting'] },
  { system: 'sports dribbling, kicking and goalkeeper AI', pattern: /(gol|goal|tendang|kick|kiper|goalkeeper|bola|ball|gawang)/, genres: ['sports'] },
  { system: 'horror pages, flashlight, stalker and sanity', pattern: /(halaman|page|senter|flashlight|hantu|ghost|stalker|penguntit|sanity|kewarasan|baterai|battery|gerbang keluar|jumpscare)/, genres: ['horror'] },
  { system: 'roguelike dungeon floors, stairs and permadeath', pattern: /(roguelike|dungeon|lantai|floor|tangga|stairs|permadeath|monster|brute|potion)/, genres: ['roguelike'] },
  { system: 'rhythm lanes, combo and fever', pattern: /(rhythm|ritme|nada|note|combo|fever|musik|music|jalur nada)/, genres: ['rhythm'] },
  { system: 'battle royale zone, bots and loot', pattern: /(battle royale|zona|zone|booyah|loot|bot|terakhir bertahan|placement)/, genres: ['battle-royale'] },
  { system: 'match-3 board, cascades and hint', pattern: /(match|permata|gem|cocok|papan|board|cascade|petunjuk|hint)/, genres: ['match3'] },
  { system: 'stealth guards, vision cones and alert meter', pattern: /(stealth|menyusup|penjaga|guard|alarm|intel|senyap|sneak|penglihatan|vision)/, genres: ['stealth'] },
  { system: 'strategy gold economy, units and bases', pattern: /(strategi|strategy|rts|pasukan|prajurit|pemanah|markas|gold|komandan)/, genres: ['strategy'] },
  { system: 'sandbox harvesting, crafting and shelter', pattern: /(sandbox|crafting|panen|harvest|kayu|wood|batu|stone|pondok|shelter|kapak|axe)/, genres: ['sandbox'] },
  { system: 'visual novel dialog, choices and endings', pattern: /(visual novel|dialog|cerita|story|pilihan|choice|ending|afeksi)/, genres: ['visual-novel'] },
  { system: 'tycoon stalls, passive income and upgrades', pattern: /(tycoon|idle|kios|stall|bisnis|pelanggan|customer|upgrade|pendapatan)/, genres: ['tycoon'] },
  { system: 'soulslike stamina, dodge, estus and boss phases', pattern: /(soulslike|stamina|dodge|hindar|estus|boss|souls|bonfire)/, genres: ['soulslike'] },
  { system: 'metroidvania ability gating, key and locked door', pattern: /(metroidvania|double jump|kunci|key|pintu terkunci|locked door|reruntuhan|ruins)/, genres: ['metroidvania'] },
  { system: 'card memory pairs, flips and peek', pattern: /(kartu|card|memori|memory|pasangan|pair|balik|flip|intip|peek)/, genres: ['card'] },
  { system: 'basketball shooting meter, defender and hoops', pattern: /(basket|ring|hoop|tembak|shoot|dunk|defender|meter)/, genres: ['basketball'] },
  { system: 'sudoku grid, checks and hints', pattern: /(sudoku|angka|grid|kotak|petunjuk|hint|periksa|check)/, genres: ['sudoku'] },
  { system: 'skeletal animation rig', pattern: /(skeletal|skeleton|rig|animasi|animation)/ },
  { system: 'ENet dedicated-server multiplayer session', pattern: /(multiplayer|multi-player|enet|lan\b|online|jaringan|dedicated server|lobby|room)/ },
  { system: 'menu, hero select, pause and settings', pattern: /(menu|pilih hero|hero select|pause|pengaturan|settings|loading|layar hasil|result screen|simpan|save|progres)/ },
  { system: 'shop, items, emblems and battle spells', pattern: /(emblem|battle spell|spell|item|shop|toko)/ },
  { system: 'inhibitors and base gating', pattern: /(inhibitor|nexus|base|markas)/ },
  // Specific systems first: "minion wave pushes the mid lane" is a minion
  // task, not an arena task, even though it mentions a lane.
  { system: 'minion waves', pattern: /(minion|creep|wave|gelombang|pasukan)/ },
  { system: 'attacking turrets', pattern: /(turret|tower|menara)/ },
  { system: 'bot AI', pattern: /(bot|\bai\b|npc|musuh|enemy|komputer|ally|rekan)/ },
  { system: 'hero skills', pattern: /(skill|ability|abilities|jurus|kemampuan|ultimate|ulti)/ },
  { system: 'gold, shop and progression', pattern: /(gold|emas|item|shop|toko|level|xp|experience|progres|respawn|hidup lagi)/ },
  { system: 'jungle camp', pattern: /(jungle|hutan|monster|buff)/ },
  { system: 'collectibles and goal', pattern: /(collect|coin|orb|koin|kumpulkan|goal|beacon|flag|bendera|explore|jelajah|garden|taman)/ },
  { system: 'win condition', pattern: /(win|victory|menang|kondisi menang|objective|tujuan|destroy|hancur)/ },
  { system: 'combat and damage', pattern: /(combat|attack|damage|fight|battle|serang|tempur|bertarung|health|darah|hp\b)/ },
  { system: 'HUD', pattern: /(hud|health bar|minimap|antarmuka|interface|ui\b|tampilan)/ },
  { system: 'hero movement and camera', pattern: /(hero|movement|gerak|kamera|camera|kontrol|control|player|pemain|karakter|character)/ },
  { system: 'arena and lanes', pattern: /(arena|lane|map|peta|jalur|base|markas)/ },
];

export type PreviewTaskMapping = {
  mapped: Array<{ title: string; system: string }>;
  unmapped: string[];
};

/**
 * Map each preview task to an implemented scaffold system, or report it.
 * Genre-scoped systems only match when `genre` is that genre core, so a
 * MOBA brief never claims a racing checkpoint task as executed.
 */
export function mapPreviewTasks(
  tasks: Array<{ id?: string; title?: string; kind?: string }> | undefined,
  genre?: string | null,
): PreviewTaskMapping {
  const mapped: PreviewTaskMapping['mapped'] = [];
  const unmapped: string[] = [];
  for (const task of tasks ?? []) {
    const title = (task.title ?? task.id ?? '').trim();
    if (!title) continue;
    const haystack = `${title} ${task.kind ?? ''}`.toLowerCase();
    const hit = TASK_SYSTEMS.find((entry) => entry.pattern.test(haystack)
      && (!entry.genres || (genre != null && entry.genres.includes(genre))));
    if (hit) mapped.push({ title, system: hit.system });
    else unmapped.push(title);
  }
  return { mapped, unmapped };
}

/** Human-readable list of systems the synthesized scaffold implements. */
export function scaffoldSystemList(features: ScaffoldFeatures): string[] {
  const systems = [
    'main menu with hero select (10 heroes, 6 roles), 6 battle spells, 6 emblems, mode and difficulty, loading, pause, settings (volume/sensitivity/quality) and save/load of settings plus career progress',
    'arena with three lanes, river and brush, two bases, and per-lane inhibitors that gate the base and spawn super minions while down',
    'combat core: basic attack, 3 hero skills (Q/E/R ultimate) with mana and cooldowns, battle spell, physical/magic/true damage, armor and magic resist, crit, lifesteal and spell vamp, stun/root/slow crowd control, shields and heals, death with level-scaled respawn timer, K/D/A, gold and XP, levels 1-15 with stat growth',
    'shop with 24 real items (6 slots, sell-back) and emblem passives that change real stats',
    'procedural skeletal animation rig (Skeleton3D + BoneAttachment3D body parts + AnimationPlayer idle/run/attack/skill/death) on hero, bots and minions',
    'touch controls: left-half virtual joystick, attack/skill/ultimate/spell/shop buttons with hold-to-aim range rings, camera follow with pan and minimap tap, live minimap, HUD with HP/mana/cooldowns/gold/score/timer/kill feed/respawn countdown, health bars, damage numbers, skill/hit VFX, procedural SFX and looping music',
    'result screen with score, K/D/A and career record, plus play-again',
  ];
  if (features.multiplayer) systems.push('ENet client-server multiplayer: dedicated headless server mode (--server), lobby rooms with ready/start and quick match, server-authoritative player-hero state (position/HP/mana/cooldown/gold/XP/level/K-D/score) with intent validation and anti-cheat rejection, snapshot replication with remote interpolation and local prediction/reconciliation, reconnect by player token; plus oasis-ws transport (--transport=oasis-ws --join=<ip> --port=<port>) joining the OASIS backend Node server (protocol oasis-net-v1, JSON WebSocket, server-authoritative) for hosts without a Godot binary such as Termux on a phone; LAN/direct-IP only, no NAT traversal or matchmaking service, and local bots/minions/structures are not replicated');
  if (features.minions) systems.push('minion waves on all three lanes (melee/caster/siege, super minions while an inhibitor is down) that push, fight and scale over time');
  if (features.turrets) systems.push('turrets that target lane units before heroes, fire homing projectiles with ramping hero damage, and can be destroyed');
  if (features.bots) systems.push('5v5 roster: player plus 4 ally bots against 5 enemy bots (top/mid/bottom/support/roam) with lane farming, skill use, turret pushes behind waves, retreat/heal, support healing and NavigationAgent3D pathing with steering fallback');
  if (features.jungle) systems.push('jungle camps (red buff, blue buff, gold camp, wolves) that fight back, leash home and regenerate, respawn, and grant buffs/gold');
  systems.push('win/lose condition when a base is destroyed');
  return systems;
}

const UNIT_HELPERS = `
# --- Shared combat core (appended to hero/bot/minion scripts) ---
# Damage types: "physical" is reduced by armor, "magic" by magic_resist,
# "true" ignores both. Shields absorb before health. Crowd control:
# stun (cannot act), root (cannot move), slow (reduced move speed).
var armor := 12.0
var magic_resist := 10.0
var magic_power := 0.0
var crit_chance := 0.0
var crit_damage := 1.8
var lifesteal := 0.0
var spell_vamp := 0.0
var shield := 0.0
var cooldown_reduction := 0.0
var move_speed_bonus := 0.0
var max_mana := 300.0
var mana := 300.0
var mana_regen := 6.0
var health_regen := 1.5
var stun_left := 0.0
var root_left := 0.0
var slow_left := 0.0
var slow_factor := 0.0
var haste_left := 0.0
var haste_factor := 0.0
var red_buff_left := 0.0
var blue_buff_left := 0.0
var recent_attackers := {}
var last_damage_type := ""
var total_damage_dealt := 0.0
var total_damage_taken := 0.0
var in_brush := false
var in_river := false
var _bar_bg = null
var _bar_fg = null
var _bar_shield = null

func apply_cc(kind: String, duration: float, magnitude: float = 0.0) -> void:
    if not alive:
        return
    match kind:
        "stun":
            stun_left = maxf(stun_left, duration)
        "root":
            root_left = maxf(root_left, duration)
        "slow":
            slow_left = maxf(slow_left, duration)
            slow_factor = maxf(slow_factor, clampf(magnitude, 0.0, 0.85))
    _update_label()

func apply_shield(amount: float) -> void:
    if alive:
        shield += amount
        _update_label()

func is_stunned() -> bool:
    return stun_left > 0.0

func speed_factor() -> float:
    var factor := 1.0 + move_speed_bonus
    if slow_left > 0.0:
        factor *= 1.0 - slow_factor
    if haste_left > 0.0:
        factor *= 1.0 + haste_factor
    if root_left > 0.0 or stun_left > 0.0:
        return 0.0
    return maxf(factor, 0.05)

func _tick_combat(delta: float) -> void:
    stun_left = maxf(0.0, stun_left - delta)
    root_left = maxf(0.0, root_left - delta)
    slow_left = maxf(0.0, slow_left - delta)
    if slow_left <= 0.0:
        slow_factor = 0.0
    haste_left = maxf(0.0, haste_left - delta)
    red_buff_left = maxf(0.0, red_buff_left - delta)
    blue_buff_left = maxf(0.0, blue_buff_left - delta)
    if alive:
        var regen := health_regen
        var mana_rate := mana_regen
        if blue_buff_left > 0.0:
            mana_rate += 14.0
        mana = minf(max_mana, mana + mana_rate * delta)
        if regen > 0.0 and health < max_health:
            health = minf(max_health, health + regen * delta)

func mitigate(amount: float, damage_type: String) -> float:
    if damage_type == "true":
        return amount
    var defense := armor if damage_type == "physical" else magic_resist
    return amount * 100.0 / (100.0 + maxf(defense, 0.0))

# Applies mitigated damage through shield into health. Returns the
# amount that actually landed (for lifesteal / spell vamp / stats).
func _apply_damage(amount: float, attacker, damage_type: String) -> float:
    if not alive or amount <= 0.0:
        return 0.0
    var dealt := mitigate(amount, damage_type)
    last_damage_type = damage_type
    total_damage_taken += dealt
    if attacker != null and is_instance_valid(attacker):
        recent_attackers[attacker.get_instance_id()] = {"unit": attacker, "time": Time.get_ticks_msec() / 1000.0}
    var remaining := dealt
    if shield > 0.0:
        var absorbed := minf(shield, remaining)
        shield -= absorbed
        remaining -= absorbed
    health -= remaining
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_damage_number"):
        parent.call("spawn_damage_number", global_position + Vector3(0, 2.6, 0), dealt, damage_type, team)
    if parent != null and parent.has_method("spawn_hit_vfx"):
        parent.call("spawn_hit_vfx", global_position + Vector3(0, 1.2, 0), damage_type)
    return dealt

# Deals damage to a target with crit + lifesteal/spell-vamp handling.
func _deal_damage(target, base_amount: float, damage_type: String, can_crit: bool = false) -> float:
    if target == null or not is_instance_valid(target) or not bool(target.call("is_alive")):
        return 0.0
    var amount := base_amount
    var crit := false
    if can_crit and crit_chance > 0.0 and randf() < crit_chance:
        amount *= crit_damage
        crit = true
    if red_buff_left > 0.0 and damage_type == "physical":
        amount *= 1.15
    var dealt := float(target.call("take_damage", amount, self, damage_type))
    total_damage_dealt += dealt
    if crit and dealt > 0.0:
        var parent = get_parent()
        if parent != null and parent.has_method("spawn_damage_number"):
            parent.call("spawn_damage_number", target.global_position + Vector3(0, 3.2, 0), dealt, "crit", int(target.get("team")))
    var vamp := lifesteal if damage_type == "physical" else spell_vamp
    if vamp > 0.0 and dealt > 0.0 and has_method("heal"):
        call("heal", dealt * vamp)
    return dealt

func _nearest_enemy(max_range: float):
    var best = null
    var best_distance := max_range
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self:
            continue
        if int(unit.get("team")) == team:
            continue
        if not bool(unit.call("is_alive")):
            continue
        var distance := global_position.distance_to(unit.global_position)
        if distance <= best_distance:
            best_distance = distance
            best = unit
    return best

func _enemies_in_radius(radius: float) -> Array:
    var found: Array = []
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) == team:
            continue
        if bool(unit.call("is_alive")) and global_position.distance_to(unit.global_position) <= radius:
            found.append(unit)
    return found

const UnitRigScript = preload("res://scripts/unit_rig.gd")

var rig = null

func _attach_rig(rig_scale: float) -> void:
    # Procedural Skeleton3D rig replaces the capsule Visual. The rig
    # reads the Visual material color, hides the capsule, and drives
    # idle/run from this body's velocity and death from alive.
    rig = Node3D.new()
    rig.name = "Rig"
    rig.set_script(UnitRigScript)
    add_child(rig)
    rig.call("build", rig_scale)

func _play_rig_action(action: String) -> void:
    if rig != null and is_instance_valid(rig):
        rig.call("play_action", action)

func _ensure_health_bar() -> void:
    if _bar_bg != null and is_instance_valid(_bar_bg):
        return
    var bar_root := Node3D.new()
    bar_root.name = "HealthBar3D"
    bar_root.position = Vector3(0, 2.35, 0)
    add_child(bar_root)
    var bg_mesh := BoxMesh.new()
    bg_mesh.size = Vector3(1.7, 0.18, 0.05)
    _bar_bg = MeshInstance3D.new()
    _bar_bg.mesh = bg_mesh
    var bg_mat := StandardMaterial3D.new()
    bg_mat.albedo_color = Color(0.05, 0.05, 0.05, 0.85)
    bg_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    bg_mat.no_depth_test = true
    _bar_bg.material_override = bg_mat
    bar_root.add_child(_bar_bg)
    var fg_mesh := BoxMesh.new()
    fg_mesh.size = Vector3(1.62, 0.12, 0.06)
    _bar_fg = MeshInstance3D.new()
    _bar_fg.mesh = fg_mesh
    var fg_mat := StandardMaterial3D.new()
    fg_mat.albedo_color = Color(0.2, 0.9, 0.35) if team == 0 else (Color(0.95, 0.3, 0.25) if team == 1 else Color(0.75, 0.45, 1.0))
    fg_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    fg_mat.no_depth_test = true
    _bar_fg.material_override = fg_mat
    bar_root.add_child(_bar_fg)
    var shield_mesh := BoxMesh.new()
    shield_mesh.size = Vector3(1.62, 0.07, 0.06)
    _bar_shield = MeshInstance3D.new()
    _bar_shield.mesh = shield_mesh
    _bar_shield.position = Vector3(0, 0.14, 0)
    var shield_mat := StandardMaterial3D.new()
    shield_mat.albedo_color = Color(0.9, 0.95, 1.0)
    shield_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    shield_mat.no_depth_test = true
    _bar_shield.material_override = shield_mat
    bar_root.add_child(_bar_shield)
func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 56
        label.pixel_size = 0.011
        var cc := ""
        if stun_left > 0.0:
            cc = " [STUN]"
        elif root_left > 0.0:
            cc = " [ROOT]"
        elif slow_left > 0.0:
            cc = " [SLOW]"
        label.text = "%s Lv%d %d/%d%s" % [display_name, int(get("level")) if get("level") != null else 1, int(ceil(maxf(health, 0.0))), int(max_health), cc]
    _ensure_health_bar()
    var ratio := clampf(health / max_health, 0.0, 1.0) if max_health > 0.0 else 0.0
    _bar_fg.scale.x = maxf(ratio, 0.001)
    _bar_fg.position.x = -0.81 * (1.0 - ratio)
    var shield_ratio := clampf(shield / max_health, 0.0, 1.0) if max_health > 0.0 else 0.0
    _bar_shield.visible = shield > 0.0
    _bar_shield.scale.x = maxf(shield_ratio, 0.001)
    _bar_shield.position.x = -0.81 * (1.0 - shield_ratio)
    var bar_root = get_node_or_null("HealthBar3D")
    if bar_root != null:
        # Billboard the bar toward the camera without a shader.
        var camera := get_viewport().get_camera_3d()
        if camera != null:
            bar_root.global_rotation = camera.global_rotation
`;

export const SCAFFOLD_HERO_GD = `extends CharacterBody3D
## Player hero. Kit: basic attack (physical, can crit, lifesteal),
## Q magic burst + slow, E heal + shield, R ultimate (magic AoE + stun),
## plus one battle spell chosen in the menu (heal/sprint/flicker/
## execute/shield/stun bolt). Hero profile, emblem and items modify the
## real stats. WASD/arrows or left-half touch drag move; Space/F attack,
## Q/E/R skills, G battle spell, B shop, Ctrl jump.

signal died(unit, attacker)

const SPEED := 14.0
const ARENA_LIMIT := 56.0

var team := 0
var unit_kind := "hero"
var display_name := "HERO"
var hero_id := "knight"
var hero_role := "Fighter"
var max_health := 680.0
var health := 680.0
var alive := true
var damage := 72.0
var attack_range := 7.5
var attack_interval := 0.8
var gold := 300
var level := 1
var xp := 0
var xp_next := 100
var items_bought := 0
var owned_items: Array = []
var kills := 0
var deaths := 0
var assists := 0
var attack_cooldown_left := 0.0
var q_cooldown_left := 0.0
var e_cooldown_left := 0.0
var r_cooldown_left := 0.0
var spell_cooldown_left := 0.0
var battle_spell := "heal"
var emblem := "fighter"
var respawn_left := 0.0
var spawn_position := Vector3.ZERO
var touch_active := false
var touch_origin := Vector2.ZERO
var touch_current := Vector2.ZERO
var joystick_sensitivity := 1.0
var match_started := false

func _ready() -> void:
    add_to_group("combat_units")
    collision_layer = 2
    collision_mask = 4
    spawn_position = global_position
    _attach_rig(1.0)
    _update_label()

func apply_hero_profile(profile: Dictionary) -> void:
    hero_id = String(profile.get("id", hero_id))
    display_name = String(profile.get("name", display_name)).to_upper()
    hero_role = String(profile.get("role", hero_role))
    max_health = float(profile.get("hp", max_health))
    health = max_health
    damage = float(profile.get("damage", damage))
    magic_power = float(profile.get("magic", 0.0))
    armor = float(profile.get("armor", armor))
    magic_resist = float(profile.get("resist", magic_resist))
    attack_range = float(profile.get("range", attack_range))
    attack_interval = float(profile.get("attack_interval", attack_interval))
    crit_chance = float(profile.get("crit", 0.0))
    lifesteal = float(profile.get("lifesteal", 0.0))
    max_mana = float(profile.get("mana", max_mana))
    mana = max_mana
    _update_label()

func apply_emblem(emblem_id: String) -> void:
    emblem = emblem_id
    match emblem_id:
        "fighter":
            damage += 12.0
            lifesteal += 0.06
        "mage":
            magic_power += 35.0
            cooldown_reduction += 0.10
        "tank":
            max_health += 220.0
            health += 220.0
            armor += 14.0
            magic_resist += 10.0
        "assassin":
            damage += 18.0
            crit_chance += 0.12
            move_speed_bonus += 0.06
        "marksman":
            damage += 10.0
            crit_chance += 0.15
            attack_interval *= 0.88
        "support":
            max_mana += 120.0
            mana += 120.0
            health_regen += 3.0
            cooldown_reduction += 0.10
    _update_label()

func apply_item(item: Dictionary) -> void:
    owned_items.append(String(item.get("id", "item")))
    items_bought = owned_items.size()
    damage += float(item.get("damage", 0.0))
    magic_power += float(item.get("magic", 0.0))
    var hp_bonus := float(item.get("hp", 0.0))
    max_health += hp_bonus
    health += hp_bonus
    armor += float(item.get("armor", 0.0))
    magic_resist += float(item.get("resist", 0.0))
    crit_chance = minf(0.85, crit_chance + float(item.get("crit", 0.0)))
    lifesteal += float(item.get("lifesteal", 0.0))
    spell_vamp += float(item.get("spell_vamp", 0.0))
    move_speed_bonus += float(item.get("speed", 0.0))
    cooldown_reduction = minf(0.45, cooldown_reduction + float(item.get("cdr", 0.0)))
    var mana_bonus := float(item.get("mana", 0.0))
    max_mana += mana_bonus
    mana += mana_bonus
    health_regen += float(item.get("regen", 0.0))
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive:
        return 0.0
    var dealt := _apply_damage(amount, attacker, damage_type)
    if health <= 0.0:
        health = 0.0
        alive = false
        deaths += 1
        velocity = Vector3.ZERO
        respawn_left = 4.0 + 1.2 * float(level)
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        _play_rig_action("death")
        died.emit(self, attacker)
    _update_label()
    return dealt

func heal(amount: float) -> void:
    if not alive:
        return
    health = minf(max_health, health + amount)
    _update_label()

func gain_rewards(gold_amount: int, xp_amount: int) -> void:
    gold += gold_amount
    xp += xp_amount
    while xp >= xp_next and level < 15:
        xp -= xp_next
        level += 1
        xp_next = 100 * level
        max_health += 95.0
        health += 95.0
        damage += 8.0
        magic_power += 6.0
        armor += 2.0
        magic_resist += 1.5
        max_mana += 35.0
        mana += 35.0
        var parent = get_parent()
        if parent != null and parent.has_method("on_hero_level_up"):
            parent.call("on_hero_level_up", level)
    _update_label()

func _respawn() -> void:
    global_position = spawn_position
    health = max_health
    mana = max_mana
    shield = 0.0
    stun_left = 0.0
    root_left = 0.0
    slow_left = 0.0
    alive = true
    visible = true
    var collision = get_node_or_null("Collision")
    if collision != null:
        collision.set_deferred("disabled", false)
    _update_label()

func _jump() -> void:
    if alive and global_position.y <= 1.05:
        velocity.y = 11.0

func _sfx(kind: String) -> void:
    var parent = get_parent()
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", kind)

func _vfx(radius: float, color: Color) -> void:
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_skill_vfx"):
        parent.call("spawn_skill_vfx", global_position, radius, color)

func _basic_attack() -> void:
    if not alive or is_stunned() or attack_cooldown_left > 0.0:
        return
    var target = _nearest_enemy(attack_range)
    if target == null:
        return
    attack_cooldown_left = attack_interval
    _play_rig_action("attack")
    look_at(Vector3(target.global_position.x, global_position.y, target.global_position.z), Vector3.UP)
    _deal_damage(target, damage, "physical", true)
    _sfx("attack")

func _skill_q() -> void:
    if not alive or is_stunned() or q_cooldown_left > 0.0 or mana < 45.0:
        return
    mana -= 45.0
    q_cooldown_left = 6.0 * (1.0 - cooldown_reduction)
    _play_rig_action("skill")
    _sfx("skill")
    _vfx(9.0, Color(0.35, 0.7, 1.0, 0.55))
    for unit in _enemies_in_radius(9.0):
        _deal_damage(unit, 120.0 + magic_power * 0.9 + 10.0 * float(level), "magic")
        if unit.has_method("apply_cc"):
            unit.call("apply_cc", "slow", 1.6, 0.4)

func _skill_e() -> void:
    if not alive or is_stunned() or e_cooldown_left > 0.0 or mana < 55.0:
        return
    mana -= 55.0
    e_cooldown_left = 10.0 * (1.0 - cooldown_reduction)
    _play_rig_action("skill")
    _sfx("heal")
    _vfx(6.0, Color(0.3, 1.0, 0.5, 0.5))
    heal(150.0 + magic_power * 0.5 + 15.0 * float(level))
    apply_shield(90.0 + 8.0 * float(level))
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit != self and int(unit.get("team")) == team and bool(unit.call("is_alive")):
            if global_position.distance_to(unit.global_position) <= 11.0 and unit.has_method("heal"):
                unit.call("heal", 80.0 + 8.0 * float(level))

func _skill_r() -> void:
    if not alive or is_stunned() or r_cooldown_left > 0.0 or mana < 100.0:
        return
    mana -= 100.0
    r_cooldown_left = 32.0 * (1.0 - cooldown_reduction)
    _play_rig_action("skill")
    _sfx("ultimate")
    _vfx(12.0, Color(1.0, 0.55, 0.15, 0.65))
    for unit in _enemies_in_radius(12.0):
        _deal_damage(unit, 280.0 + magic_power * 1.3 + damage * 0.8 + 22.0 * float(level), "magic")
        if unit.has_method("apply_cc"):
            unit.call("apply_cc", "stun", 1.1, 0.0)

func _battle_spell() -> void:
    if not alive or is_stunned() or spell_cooldown_left > 0.0:
        return
    spell_cooldown_left = 45.0
    _play_rig_action("skill")
    match battle_spell:
        "heal":
            _sfx("heal")
            heal(max_health * 0.28)
            _vfx(5.0, Color(0.3, 1.0, 0.5, 0.5))
        "sprint":
            _sfx("skill")
            haste_left = 4.0
            haste_factor = 0.45
        "flicker":
            _sfx("skill")
            var forward := -global_transform.basis.z
            forward.y = 0.0
            global_position += forward.normalized() * 13.0
            global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
            global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
            _vfx(4.0, Color(0.8, 0.6, 1.0, 0.6))
        "execute":
            _sfx("ultimate")
            var target = _nearest_enemy(11.0)
            if target != null:
                _deal_damage(target, 240.0 + 30.0 * float(level), "true")
        "shield":
            _sfx("heal")
            apply_shield(320.0 + 25.0 * float(level))
        "stun_bolt":
            _sfx("skill")
            var bolt_target = _nearest_enemy(13.0)
            if bolt_target != null:
                _deal_damage(bolt_target, 120.0 + magic_power * 0.5, "magic")
                if bolt_target.has_method("apply_cc"):
                    bolt_target.call("apply_cc", "stun", 1.5, 0.0)
        _:
            spell_cooldown_left = 0.0

func _buy_item() -> void:
    # Keyboard/touch shortcut: buy the recommended next item via the
    # shop owned by the main script (the full 24-item panel is there).
    var parent = get_parent()
    if parent != null and parent.has_method("buy_recommended_item"):
        parent.call("buy_recommended_item")

func touch_move_vector() -> Vector2:
    if not touch_active:
        return Vector2.ZERO
    var drag := touch_current - touch_origin
    if drag.length() < 10.0:
        return Vector2.ZERO
    return drag.normalized() * clampf(drag.length() / (80.0 / maxf(joystick_sensitivity, 0.2)), 0.0, 1.0)

func _unhandled_input(event: InputEvent) -> void:
    var viewport_width := get_viewport().get_visible_rect().size.x
    var left_limit := viewport_width * 0.55 if viewport_width > 0.0 else 100000.0
    if event is InputEventScreenTouch:
        var touch := event as InputEventScreenTouch
        if touch.pressed and touch.position.x < left_limit:
            touch_active = true
            touch_origin = touch.position
            touch_current = touch.position
        elif not touch.pressed:
            touch_active = false
    elif event is InputEventScreenDrag and touch_active:
        touch_current = (event as InputEventScreenDrag).position
    elif event is InputEventMouseButton:
        var click := event as InputEventMouseButton
        if click.button_index == MOUSE_BUTTON_LEFT and click.pressed and click.position.x < left_limit:
            touch_active = true
            touch_origin = click.position
            touch_current = click.position
        elif click.button_index == MOUSE_BUTTON_LEFT and not click.pressed:
            touch_active = false
    elif event is InputEventMouseMotion and touch_active:
        touch_current = (event as InputEventMouseMotion).position

func _physics_process(delta: float) -> void:
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    q_cooldown_left = maxf(0.0, q_cooldown_left - delta)
    e_cooldown_left = maxf(0.0, e_cooldown_left - delta)
    r_cooldown_left = maxf(0.0, r_cooldown_left - delta)
    spell_cooldown_left = maxf(0.0, spell_cooldown_left - delta)
    _tick_combat(delta)
    if not alive:
        respawn_left -= delta
        if respawn_left <= 0.0:
            _respawn()
        return
    if not match_started:
        velocity = Vector3.ZERO
        return
    var input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
    var touch_dir := touch_move_vector()
    if touch_dir.length() > 0.12:
        input_dir = touch_dir
    var direction := Vector3(input_dir.x, 0.0, input_dir.y)
    var speed := SPEED * speed_factor() * (1.15 if in_river else 1.0)
    velocity.x = direction.x * speed
    velocity.z = direction.z * speed
    if global_position.y > 1.01:
        velocity.y -= 30.0 * delta
    elif velocity.y < 0.0:
        velocity.y = 0.0
    if Input.is_physical_key_pressed(KEY_CTRL):
        _jump()
    move_and_slide()
    global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
    if global_position.y < 1.0:
        global_position.y = 1.0
        velocity.y = 0.0
    if direction.length() > 0.01:
        look_at(global_position + direction, Vector3.UP)
    if Input.is_physical_key_pressed(KEY_SPACE) or Input.is_physical_key_pressed(KEY_F):
        _basic_attack()
    if Input.is_physical_key_pressed(KEY_Q):
        _skill_q()
    if Input.is_physical_key_pressed(KEY_E):
        _skill_e()
    if Input.is_physical_key_pressed(KEY_R):
        _skill_r()
    if Input.is_physical_key_pressed(KEY_G):
        _battle_spell()
    if Input.is_physical_key_pressed(KEY_B):
        _buy_item()
${UNIT_HELPERS}`;

export const SCAFFOLD_BOT_GD = `extends CharacterBody3D
## Lane bot / neutral jungle camp. Team from node name: Ally* team 0,
## Enemy* team 1, anything else neutral jungle (team 2) that guards its
## camp, leashes back home when pulled too far, and respawns.
## Bot AI: farm lane minions, poke/fight heroes when healthy, use skills,
## push turrets behind a minion wave, retreat and heal when hurt,
## support heals allies, roam rotates to mid. Pathing uses a
## NavigationAgent3D over the main script's Recast-baked navmesh
## (floor + turret/base/inhibitor colliders), so bots route around
## structures instead of through them; direct steering is the labeled
## fallback when no path exists yet.

signal died(unit, attacker)

const ARENA_LIMIT := 56.0
const LEASH_RANGE := 24.0

var team := 2
var unit_kind := "bot"
var display_name := "BOT"
var role := "mid"
var max_health := 620.0
var health := 620.0
var alive := true
var damage := 46.0
var attack_range := 6.5
var aggro_range := 16.0
var move_speed := 7.2
var gold := 300
var level := 1
var xp := 0
var xp_next := 100
var kills := 0
var deaths := 0
var assists := 0
var attack_cooldown_left := 0.0
var heal_cooldown_left := 0.0
var skill_cooldown_left := 5.0
var ult_cooldown_left := 25.0
var respawn_left := 0.0
var retreating := false
var spawn_position := Vector3.ZERO
var waypoints: Array[Vector3] = []
var waypoint_index := 0
var lane := "mid"
var think_left := 0.0
var current_target = null
var nav_agent: NavigationAgent3D = null
var match_started := false
var difficulty_scale := 1.0

func _ready() -> void:
    add_to_group("combat_units")
    collision_layer = 2
    collision_mask = 0
    spawn_position = global_position
    if name.begins_with("Ally"):
        team = 0
        display_name = "ALLY BOT"
    elif name.begins_with("Enemy"):
        team = 1
        display_name = "ENEMY BOT"
    else:
        team = 2
        unit_kind = "jungle"
        display_name = "JUNGLE"
        max_health = 950.0
        damage = 36.0
        aggro_range = 10.0
        armor = 18.0
        magic_resist = 14.0
        if name.contains("RedBuff") or name == "JungleMonster":
            display_name = "RED BUFF"
            max_health = 1250.0
            damage = 48.0
        elif name.contains("BlueBuff"):
            display_name = "BLUE BUFF"
            max_health = 1150.0
            damage = 42.0
        elif name.contains("Gold"):
            display_name = "GOLD CAMP"
            max_health = 800.0
            damage = 30.0
    _apply_role()
    health = max_health
    mana = max_mana
    waypoints = _lane_waypoints()
    nav_agent = NavigationAgent3D.new()
    nav_agent.name = "NavAgent"
    nav_agent.path_desired_distance = 1.2
    nav_agent.target_desired_distance = 1.2
    add_child(nav_agent)
    _attach_rig(1.45 if unit_kind == "jungle" else 1.0)
    _update_label()

func _apply_role() -> void:
    if name.contains("Top"):
        role = "top"
        lane = "top"
        display_name += " TOP"
        max_health = 860.0
        damage = 38.0
        armor = 30.0
        magic_resist = 22.0
    elif name.contains("Mid"):
        role = "mid"
        lane = "mid"
        display_name += " MID"
        max_health = 580.0
        damage = 40.0
        magic_power = 55.0
        armor = 14.0
        magic_resist = 20.0
    elif name.contains("Support"):
        role = "support"
        lane = "bottom"
        display_name += " SUPPORT"
        max_health = 560.0
        damage = 28.0
        magic_power = 35.0
        move_speed = 6.8
    elif name.contains("Bottom"):
        role = "marksman"
        lane = "bottom"
        display_name += " BOTTOM"
        max_health = 560.0
        damage = 58.0
        attack_range = 9.5
        crit_chance = 0.18
        lifesteal = 0.08
    elif name.contains("Roam"):
        role = "roam"
        lane = "mid"
        display_name += " ROAM"
        max_health = 640.0
        damage = 48.0
        move_speed = 8.6
        crit_chance = 0.1

func apply_difficulty(scale: float) -> void:
    difficulty_scale = scale
    if team == 1:
        max_health *= scale
        health = max_health
        damage *= scale
        magic_power *= scale
    _update_label()

func _lane_waypoints() -> Array[Vector3]:
    if team == 2:
        return []
    var mid: Array[Vector3] = [
        Vector3(-30, 1, 30), Vector3(-18, 1, 18), Vector3(0, 1, 0),
        Vector3(18, 1, -18), Vector3(30, 1, -30), Vector3(42, 1, -42), Vector3(46, 1, -46),
    ]
    var top: Array[Vector3] = [
        Vector3(-48, 1, 0), Vector3(-48, 1, -52), Vector3(-30, 1, -52),
        Vector3(0, 1, -52), Vector3(30, 1, -52), Vector3(48, 1, -52), Vector3(46, 1, -46),
    ]
    var bottom: Array[Vector3] = [
        Vector3(-46, 1, 46), Vector3(-30, 1, 52), Vector3(0, 1, 52),
        Vector3(30, 1, 52), Vector3(48, 1, 52), Vector3(48, 1, 0), Vector3(46, 1, -46),
    ]
    var route := mid
    if lane == "top":
        route = top
    elif lane == "bottom":
        route = bottom
    if team == 1:
        route.reverse()
    return route

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive:
        return 0.0
    var dealt := _apply_damage(amount, attacker, damage_type)
    if health <= 0.0:
        health = 0.0
        alive = false
        deaths += 1
        velocity = Vector3.ZERO
        respawn_left = 25.0 if unit_kind == "jungle" else 5.0 + 1.1 * float(level)
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        _play_rig_action("death")
        died.emit(self, attacker)
    _update_label()
    return dealt

func heal(amount: float) -> void:
    if not alive:
        return
    health = minf(max_health, health + amount)
    _update_label()

func gain_rewards(gold_amount: int, xp_amount: int) -> void:
    gold += gold_amount
    xp += xp_amount
    while xp >= xp_next and level < 15:
        xp -= xp_next
        level += 1
        xp_next = 100 * level
        max_health += 85.0
        health += 85.0
        damage += 6.0
        magic_power += 5.0
        armor += 1.8
        magic_resist += 1.4
    # Bots spend gold on simple stat growth so shop pressure exists on
    # both teams even though only the player sees the shop panel.
    while gold >= 450:
        gold -= 450
        damage += 9.0
        max_health += 70.0
        health += 70.0
    _update_label()

func _respawn() -> void:
    global_position = spawn_position
    health = max_health
    mana = max_mana
    shield = 0.0
    stun_left = 0.0
    root_left = 0.0
    slow_left = 0.0
    alive = true
    visible = true
    retreating = false
    waypoint_index = 0
    current_target = null
    var collision = get_node_or_null("Collision")
    if collision != null:
        collision.set_deferred("disabled", false)
    _update_label()

func _move_toward(goal: Vector3, _delta: float) -> void:
    if is_stunned() or root_left > 0.0:
        velocity = Vector3.ZERO
        return
    var steer_goal := goal
    if nav_agent != null and is_instance_valid(nav_agent):
        nav_agent.target_position = goal
        if not nav_agent.is_navigation_finished():
            var next_pos := nav_agent.get_next_path_position()
            if next_pos.distance_to(global_position) > 0.3:
                steer_goal = next_pos
    var to_goal := steer_goal - global_position
    to_goal.y = 0.0
    if to_goal.length() < 0.4:
        velocity = Vector3.ZERO
        return
    var direction := to_goal.normalized()
    velocity = direction * move_speed * speed_factor() * (1.15 if in_river else 1.0)
    velocity.y = 0.0
    move_and_slide()
    global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.y = 1.0
    look_at(global_position + direction, Vector3.UP)

func _nearest_wounded_ally(max_range: float):
    var best = null
    var best_ratio := 0.92
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) != team:
            continue
        if not bool(unit.call("is_alive")) or not unit.has_method("heal"):
            continue
        if global_position.distance_to(unit.global_position) > max_range:
            continue
        var ratio := float(unit.call("health_ratio"))
        if ratio < best_ratio:
            best_ratio = ratio
            best = unit
    return best

func _pick_target():
    # Priority: finish a low enemy hero/bot in range, farm minions,
    # fight healthy heroes only with ally support nearby, push a
    # turret/inhibitor/base only behind allied minions.
    var best = null
    var best_score := -1.0e9
    var allies_near := 0
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit != self and int(unit.get("team")) == team and bool(unit.call("is_alive")):
            if String(unit.get("unit_kind")) in ["hero", "bot"] and global_position.distance_to(unit.global_position) < 18.0:
                allies_near += 1
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) == team or int(unit.get("team")) == 2:
            continue
        if not bool(unit.call("is_alive")):
            continue
        var distance := global_position.distance_to(unit.global_position)
        if distance > aggro_range + 6.0:
            continue
        var kind := String(unit.get("unit_kind"))
        if kind == "hero" and bool(unit.get("in_brush")) and distance > 8.0:
            continue
        var score := -distance
        if kind == "minion":
            score += 40.0
            if float(unit.call("health_ratio")) < 0.35:
                score += 30.0
        elif kind == "bot" or kind == "hero":
            score += 55.0 if float(unit.call("health_ratio")) < 0.4 else (18.0 + 12.0 * float(allies_near))
            if health_ratio() < 0.45:
                score -= 60.0
        elif kind in ["turret", "inhibitor", "base"]:
            var minions_near := 0
            for other in get_tree().get_nodes_in_group("combat_units"):
                if int(other.get("team")) == team and String(other.get("unit_kind")) == "minion" and bool(other.call("is_alive")):
                    if other.global_position.distance_to(unit.global_position) < 20.0:
                        minions_near += 1
            if minions_near == 0 and health_ratio() < 0.85:
                continue
            score += 25.0 + 10.0 * float(minions_near)
        if score > best_score:
            best_score = score
            best = unit
    return best

func _use_skill(target) -> void:
    if skill_cooldown_left > 0.0 or mana < 40.0 or is_stunned():
        return
    if global_position.distance_to(target.global_position) > 9.0:
        return
    skill_cooldown_left = 8.0
    mana -= 40.0
    _play_rig_action("skill")
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_skill_vfx"):
        parent.call("spawn_skill_vfx", global_position, 7.5, Color(1.0, 0.6, 0.2, 0.5) if team == 1 else Color(0.35, 0.7, 1.0, 0.5))
    for unit in _enemies_in_radius(7.5):
        if int(unit.get("team")) == 2:
            continue
        _deal_damage(unit, 55.0 + magic_power * 0.8 + 6.0 * float(level), "magic")
        if unit.has_method("apply_cc") and role in ["mid", "support"]:
            unit.call("apply_cc", "slow", 1.4, 0.35)
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", "skill")

func _physics_process(delta: float) -> void:
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    skill_cooldown_left = maxf(0.0, skill_cooldown_left - delta)
    ult_cooldown_left = maxf(0.0, ult_cooldown_left - delta)
    heal_cooldown_left = maxf(0.0, heal_cooldown_left - delta)
    _tick_combat(delta)
    if not alive:
        respawn_left -= delta
        if respawn_left <= 0.0:
            _respawn()
        return
    if team == 2:
        var intruder = _nearest_enemy(aggro_range)
        var pulled := global_position.distance_to(spawn_position)
        if intruder != null and pulled < LEASH_RANGE:
            if global_position.distance_to(intruder.global_position) <= attack_range:
                if attack_cooldown_left <= 0.0 and not is_stunned():
                    attack_cooldown_left = 1.0
                    _play_rig_action("attack")
                    _deal_damage(intruder, damage, "physical")
            else:
                _move_toward(intruder.global_position, delta)
        elif pulled > 1.0:
            # Leash: walk home and regenerate, ignoring pursuers.
            _move_toward(spawn_position, delta)
            heal(45.0 * delta)
        return
    if not match_started:
        velocity = Vector3.ZERO
        return
    if role == "support" and heal_cooldown_left <= 0.0:
        var patient = _nearest_wounded_ally(15.0)
        if patient != null:
            heal_cooldown_left = 4.5
            _play_rig_action("skill")
            patient.call("heal", 75.0 + magic_power * 0.6)
            if patient.has_method("apply_shield"):
                patient.call("apply_shield", 50.0)
    var retreat_at := 0.3 if role in ["marksman", "mid", "support"] else 0.22
    if health_ratio() < retreat_at:
        retreating = true
    elif health_ratio() > 0.7:
        retreating = false
    if retreating:
        _move_toward(spawn_position, delta)
        if global_position.distance_to(spawn_position) < 13.0:
            heal(70.0 * delta)
            mana = minf(max_mana, mana + 30.0 * delta)
        return
    think_left -= delta
    if think_left <= 0.0:
        think_left = 0.35
        current_target = _pick_target()
    var target = current_target
    if target != null and (not is_instance_valid(target) or not bool(target.call("is_alive"))):
        target = null
        current_target = null
    if target != null:
        _use_skill(target)
        var distance := global_position.distance_to(target.global_position)
        var reach := attack_range + (3.5 if String(target.get("unit_kind")) in ["turret", "inhibitor", "base"] else 0.0)
        if distance <= reach:
            velocity = Vector3.ZERO
            look_at(Vector3(target.global_position.x, global_position.y, target.global_position.z), Vector3.UP)
            if attack_cooldown_left <= 0.0 and not is_stunned():
                attack_cooldown_left = 0.9
                _play_rig_action("attack")
                _deal_damage(target, damage, "physical", true)
        else:
            _move_toward(target.global_position, delta)
        return
    if waypoint_index < waypoints.size():
        var goal := waypoints[waypoint_index]
        if global_position.distance_to(goal) < 2.2:
            waypoint_index += 1
        else:
            _move_toward(goal, delta)
    else:
        # Lane finished: hold near the enemy base and fight what comes.
        var enemy_base = null
        for unit in get_tree().get_nodes_in_group("bases"):
            if int(unit.get("team")) != team:
                enemy_base = unit
        if enemy_base != null and global_position.distance_to(enemy_base.global_position) > 14.0:
            _move_toward(enemy_base.global_position, delta)
${UNIT_HELPERS}`;

export const SCAFFOLD_MINION_GD = `extends CharacterBody3D
## Lane minion spawned in waves by the main script (three lanes).
## Types: melee, caster (ranged magic), siege (tank, bonus vs structures),
## super (spawned while the enemy inhibitor of that lane is down).

signal died(unit, attacker)

const ARENA_LIMIT := 56.0

var team := 0
var unit_kind := "minion"
var display_name := "MINION"
var minion_type := "melee"
var lane := "mid"
var max_health := 340.0
var health := 340.0
var alive := true
var damage := 19.0
var attack_range := 4.5
var aggro_range := 14.0
var move_speed := 5.2
var reward_gold := 20
var reward_xp := 32
var attack_cooldown_left := 0.0
var level := 1
var waypoints: Array[Vector3] = []
var waypoint_index := 0
var nav_agent: NavigationAgent3D = null

func setup(p_team: int, p_waypoints: Array[Vector3], p_health: float, p_damage: float, p_speed: float, p_display_name: String, p_type: String = "melee", p_lane: String = "mid") -> void:
    team = p_team
    waypoints = p_waypoints
    max_health = p_health
    health = p_health
    damage = p_damage
    move_speed = p_speed
    display_name = p_display_name
    minion_type = p_type
    lane = p_lane
    if p_type == "caster":
        attack_range = 10.0
        magic_power = 30.0
        reward_gold = 16
    elif p_type == "siege":
        armor = 45.0
        magic_resist = 30.0
        reward_gold = 55
        reward_xp = 55
    elif p_type == "super":
        armor = 60.0
        magic_resist = 45.0
        reward_gold = 80
        reward_xp = 80

func _ready() -> void:
    add_to_group("combat_units")
    collision_layer = 2
    collision_mask = 0
    nav_agent = NavigationAgent3D.new()
    nav_agent.name = "NavAgent"
    nav_agent.path_desired_distance = 1.0
    nav_agent.target_desired_distance = 1.0
    add_child(nav_agent)
    _attach_rig(1.35 if minion_type in ["siege", "super"] else 0.75)
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive:
        return 0.0
    var dealt := _apply_damage(amount, attacker, damage_type)
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        _play_rig_action("death")
        get_tree().create_timer(0.95).timeout.connect(queue_free)
        return dealt
    _update_label()
    return dealt

func heal(amount: float) -> void:
    if alive:
        health = minf(max_health, health + amount)
        _update_label()

func _physics_process(delta: float) -> void:
    if not alive:
        return
    _tick_combat(delta)
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    var target = _nearest_enemy(aggro_range)
    if target != null and int(target.get("team")) == 2:
        target = null
    if target != null:
        var reach := attack_range + (3.5 if String(target.get("unit_kind")) in ["turret", "inhibitor", "base"] else 0.0)
        if global_position.distance_to(target.global_position) <= reach:
            velocity = Vector3.ZERO
            look_at(Vector3(target.global_position.x, global_position.y, target.global_position.z), Vector3.UP)
            if attack_cooldown_left <= 0.0 and not is_stunned():
                attack_cooldown_left = 1.0
                _play_rig_action("attack")
                var amount := damage
                if minion_type in ["siege", "super"] and String(target.get("unit_kind")) in ["turret", "inhibitor", "base"]:
                    amount *= 2.2
                if minion_type == "caster":
                    _deal_damage(target, amount + magic_power * 0.5, "magic")
                else:
                    _deal_damage(target, amount, "physical")
        else:
            _move_toward(target.global_position)
        return
    if waypoint_index < waypoints.size():
        var goal := waypoints[waypoint_index]
        if global_position.distance_to(goal) < 2.0:
            waypoint_index += 1
        else:
            _move_toward(goal)

func _move_toward(goal: Vector3) -> void:
    if is_stunned() or root_left > 0.0:
        velocity = Vector3.ZERO
        return
    var steer_goal := goal
    if nav_agent != null and is_instance_valid(nav_agent):
        nav_agent.target_position = goal
        if not nav_agent.is_navigation_finished():
            var next_pos := nav_agent.get_next_path_position()
            if next_pos.distance_to(global_position) > 0.3:
                steer_goal = next_pos
    var to_goal := steer_goal - global_position
    to_goal.y = 0.0
    if to_goal.length() < 0.4:
        velocity = Vector3.ZERO
        return
    var direction := to_goal.normalized()
    velocity = direction * move_speed * speed_factor()
    velocity.y = 0.0
    move_and_slide()
    global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.y = 1.0
    look_at(global_position + direction, Vector3.UP)
${UNIT_HELPERS}`;

export const SCAFFOLD_TURRET_GD = `extends StaticBody3D
## Defensive turret: acquires the nearest enemy in range (lane units
## before heroes), fires a visible homing projectile, ramps damage on
## repeated hero hits, and can be destroyed. Armor/magic resist apply;
## true damage ignores both.

signal died(unit, attacker)

var team := 0
var unit_kind := "turret"
var display_name := "TURRET"
var lane := "mid"
var max_health := 1500.0
var health := 1500.0
var alive := true
var damage := 105.0
var attack_range := 17.0
var armor := 55.0
var magic_resist := 45.0
var cooldown_left := 0.0
var projectiles: Array = []
var hero_hit_streak := 0
var level := 1

func _ready() -> void:
    add_to_group("combat_units")
    add_to_group("turrets")
    add_to_group("navmesh_source")
    collision_layer = 4
    collision_mask = 0
    team = 0 if name.begins_with("Ally") else 1
    display_name = "ALLY TURRET" if team == 0 else "ENEMY TURRET"
    if name.contains("Top"):
        lane = "top"
    elif name.contains("Bottom"):
        lane = "bottom"
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func mitigate(amount: float, damage_type: String) -> float:
    if damage_type == "true":
        return amount
    var defense := armor if damage_type == "physical" else magic_resist
    return amount * 100.0 / (100.0 + defense)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive:
        return 0.0
    var dealt := mitigate(amount, damage_type)
    health -= dealt
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_damage_number"):
        parent.call("spawn_damage_number", global_position + Vector3(0, 6.0, 0), dealt, damage_type, team)
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        if parent != null and parent.has_method("spawn_skill_vfx"):
            parent.call("spawn_skill_vfx", global_position + Vector3(0, 2, 0), 8.0, Color(1.0, 0.6, 0.2, 0.7))
        queue_free()
        return dealt
    _update_label()
    return dealt

func _acquire_target():
    var best = null
    var best_score := 1.0e9
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) == team or int(unit.get("team")) == 2:
            continue
        if not bool(unit.call("is_alive")):
            continue
        var distance := global_position.distance_to(unit.global_position)
        if distance > attack_range:
            continue
        var score := distance + (100.0 if String(unit.get("unit_kind")) in ["hero", "bot"] else 0.0)
        if score < best_score:
            best_score = score
            best = unit
    return best

func _fire(target) -> void:
    var projectile := MeshInstance3D.new()
    var mesh := SphereMesh.new()
    mesh.radius = 0.3
    mesh.height = 0.6
    projectile.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(1.0, 0.55, 0.1)
    material.emission_enabled = true
    material.emission = Color(1.0, 0.4, 0.05)
    material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    projectile.material_override = material
    add_child(projectile)
    projectile.global_position = global_position + Vector3(0, 4.8, 0)
    var shot_damage := damage
    if String(target.get("unit_kind")) in ["hero", "bot"]:
        hero_hit_streak += 1
        shot_damage = damage * (1.0 + 0.25 * float(mini(hero_hit_streak, 4)))
    else:
        hero_hit_streak = 0
    projectiles.append({"node": projectile, "target": target, "damage": shot_damage})

func _process(delta: float) -> void:
    if not alive:
        return
    cooldown_left = maxf(0.0, cooldown_left - delta)
    if cooldown_left <= 0.0:
        var target = _acquire_target()
        if target != null:
            cooldown_left = 1.25
            _fire(target)
            var parent = get_parent()
            if parent != null and parent.has_method("play_sfx"):
                parent.call("play_sfx", "turret")
    var remaining: Array = []
    for entry in projectiles:
        var node = entry["node"]
        var target = entry["target"]
        if not is_instance_valid(node):
            continue
        if not is_instance_valid(target) or not bool(target.call("is_alive")):
            node.queue_free()
            continue
        var goal: Vector3 = target.global_position + Vector3(0, 1, 0)
        var to_goal: Vector3 = goal - node.global_position
        if to_goal.length() <= 32.0 * delta + 0.6:
            target.call("take_damage", float(entry["damage"]), self, "physical")
            node.queue_free()
            continue
        node.global_position += to_goal.normalized() * 32.0 * delta
        remaining.append(entry)
    projectiles = remaining

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 56
        label.pixel_size = 0.011
        label.text = "%s %d/%d" % [display_name, int(ceil(maxf(health, 0.0))), int(max_health)]
`;

export const SCAFFOLD_BASE_GD = `extends StaticBody3D
## Team base / nexus. Protected while all of its inhibitors stand (or,
## in scenes without inhibitors, until a turret falls). Destroying it
## ends the match. Heals nearby allied heroes/bots (fountain).

signal died(unit, attacker)

var team := 0
var unit_kind := "base"
var display_name := "BASE"
var max_health := 2600.0
var health := 2600.0
var alive := true
var armor := 40.0
var magic_resist := 40.0
var initial_turrets := 0
var level := 1

func _ready() -> void:
    add_to_group("combat_units")
    add_to_group("bases")
    add_to_group("navmesh_source")
    collision_layer = 4
    collision_mask = 0
    team = 0 if name.begins_with("Ally") else 1
    display_name = "ALLY BASE" if team == 0 else "ENEMY BASE"
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func is_protected() -> bool:
    var own_inhibitors := 0
    var alive_inhibitors := 0
    for inhibitor in get_tree().get_nodes_in_group("inhibitors"):
        if int(inhibitor.get("team")) == team:
            own_inhibitors += 1
            if bool(inhibitor.call("is_alive")):
                alive_inhibitors += 1
    if own_inhibitors > 0:
        return alive_inhibitors >= own_inhibitors
    var own_alive := 0
    for turret in get_tree().get_nodes_in_group("turrets"):
        if int(turret.get("team")) == team and bool(turret.call("is_alive")):
            own_alive += 1
    if initial_turrets == 0:
        initial_turrets = own_alive
    return initial_turrets > 0 and own_alive >= initial_turrets

func mitigate(amount: float, damage_type: String) -> float:
    if damage_type == "true":
        return amount
    var defense := armor if damage_type == "physical" else magic_resist
    return amount * 100.0 / (100.0 + defense)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive or is_protected():
        return 0.0
    var dealt := mitigate(amount, damage_type)
    health -= dealt
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_damage_number"):
        parent.call("spawn_damage_number", global_position + Vector3(0, 6.5, 0), dealt, damage_type, team)
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        if parent != null and parent.has_method("spawn_skill_vfx"):
            parent.call("spawn_skill_vfx", global_position + Vector3(0, 3, 0), 14.0, Color(1.0, 0.7, 0.2, 0.8))
        queue_free()
        return dealt
    _update_label()
    return dealt

func _process(delta: float) -> void:
    var crystal = get_node_or_null("Crystal")
    if crystal != null:
        crystal.rotate_y(1.2 * delta)
    if not alive:
        return
    # Fountain: allied heroes/bots near their base regenerate fast.
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if int(unit.get("team")) != team:
            continue
        if String(unit.get("unit_kind")) in ["hero", "bot"] and bool(unit.call("is_alive")):
            if global_position.distance_to(unit.global_position) < 15.0 and unit.has_method("heal"):
                unit.call("heal", 55.0 * delta)

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 64
        label.pixel_size = 0.011
        var suffix := " (protected)" if is_protected() else ""
        label.text = "%s %d/%d%s" % [display_name, int(ceil(maxf(health, 0.0))), int(max_health), suffix]
`;

/**
 * Main scene script. `__MAKER_MINION_WAVES__` is replaced by the planner
 * with true/false so non-MOBA briefs do not get lane waves they never
 * asked for; everything else (HUD, rewards, win condition) always runs.
 */
export const SCAFFOLD_INHIBITOR_GD = `extends StaticBody3D
## Lane inhibitor, spawned at runtime by the main script (one per lane
## per team) so the authored scene stays inside the builder node cap.
## Protected while its lane turret stands. While destroyed, the
## opposing team spawns super minions in that lane; it respawns after
## a timer. The base is protected while all inhibitors stand.

signal died(unit, attacker)

var team := 0
var unit_kind := "inhibitor"
var display_name := "INHIBITOR"
var lane := "mid"
var max_health := 1700.0
var health := 1700.0
var alive := true
var armor := 35.0
var magic_resist := 35.0
var respawn_left := 0.0
var level := 1

func setup(p_team: int, p_lane: String) -> void:
    team = p_team
    lane = p_lane
    display_name = ("ALLY " if team == 0 else "ENEMY ") + lane.to_upper() + " INHIBITOR"

func _ready() -> void:
    add_to_group("combat_units")
    add_to_group("inhibitors")
    add_to_group("navmesh_source")
    collision_layer = 4
    collision_mask = 0
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func is_protected() -> bool:
    for turret in get_tree().get_nodes_in_group("turrets"):
        if int(turret.get("team")) == team and String(turret.get("lane")) == lane and bool(turret.call("is_alive")):
            return true
    return false

func mitigate(amount: float, damage_type: String) -> float:
    if damage_type == "true":
        return amount
    var defense := armor if damage_type == "physical" else magic_resist
    return amount * 100.0 / (100.0 + defense)

func take_damage(amount: float, attacker = null, damage_type: String = "physical") -> float:
    if not alive or is_protected():
        return 0.0
    var dealt := mitigate(amount, damage_type)
    health -= dealt
    var parent = get_parent()
    if parent != null and parent.has_method("spawn_damage_number"):
        parent.call("spawn_damage_number", global_position + Vector3(0, 5.5, 0), dealt, damage_type, team)
    if health <= 0.0:
        health = 0.0
        alive = false
        respawn_left = 150.0
        died.emit(self, attacker)
        visible = false
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        if parent != null and parent.has_method("spawn_skill_vfx"):
            parent.call("spawn_skill_vfx", global_position + Vector3(0, 2, 0), 9.0, Color(0.7, 0.4, 1.0, 0.7))
        return dealt
    _update_label()
    return dealt

func _process(delta: float) -> void:
    if alive:
        var crystal = get_node_or_null("Crystal")
        if crystal != null:
            crystal.rotate_y(0.9 * delta)
        return
    respawn_left -= delta
    if respawn_left <= 0.0:
        health = max_health
        alive = true
        visible = true
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", false)
        _update_label()
        var parent = get_parent()
        if parent != null and parent.has_method("on_inhibitor_respawned"):
            parent.call("on_inhibitor_respawned", self)

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 52
        label.pixel_size = 0.011
        var suffix := " (protected)" if is_protected() else ""
        label.text = "%s %d/%d%s" % [display_name, int(ceil(maxf(health, 0.0))), int(max_health), suffix]
`;

export const SCAFFOLD_MAIN_GD = `extends Node3D
## Maker MOBA orchestrator: main menu (hero / battle spell / emblem /
## mode / difficulty), loading, match (3-lane minion waves, inhibitors,
## jungle buff camps, brush, passive gold/XP, kill feed, damage
## numbers, VFX, procedural SFX + music), pause, settings, shop with
## 24 real items, result screen, play again, and save/load of settings
## and career progress (user://maker_save.cfg).
## Controls: WASD/arrows or left-half drag move, Space/F attack,
## Q/E/R skills, G battle spell, B shop, Esc/P pause, Ctrl jump.

const ENABLE_MINION_WAVES := __MAKER_MINION_WAVES__
const MinionScript = preload("res://scripts/minion.gd")
const BotScript = preload("res://scripts/bot.gd")
const InhibitorScript = preload("res://scripts/inhibitor.gd")
const SAVE_PATH := "user://maker_save.cfg"

const HEROES := [
    {"id": "knight", "name": "Knight", "role": "Fighter", "hp": 720.0, "damage": 74.0, "magic": 0.0, "armor": 26.0, "resist": 20.0, "range": 7.5, "attack_interval": 0.8, "crit": 0.05, "lifesteal": 0.05, "mana": 320.0},
    {"id": "blade", "name": "Blade", "role": "Assassin", "hp": 580.0, "damage": 92.0, "magic": 0.0, "armor": 16.0, "resist": 16.0, "range": 7.0, "attack_interval": 0.7, "crit": 0.2, "lifesteal": 0.08, "mana": 280.0},
    {"id": "pyro", "name": "Pyro", "role": "Mage", "hp": 560.0, "damage": 52.0, "magic": 85.0, "armor": 14.0, "resist": 24.0, "range": 10.0, "attack_interval": 0.95, "crit": 0.0, "lifesteal": 0.0, "mana": 460.0},
    {"id": "ranger", "name": "Ranger", "role": "Marksman", "hp": 580.0, "damage": 80.0, "magic": 0.0, "armor": 15.0, "resist": 15.0, "range": 11.0, "attack_interval": 0.65, "crit": 0.22, "lifesteal": 0.1, "mana": 300.0},
    {"id": "warden", "name": "Warden", "role": "Tank", "hp": 980.0, "damage": 56.0, "magic": 10.0, "armor": 42.0, "resist": 36.0, "range": 7.0, "attack_interval": 0.95, "crit": 0.0, "lifesteal": 0.0, "mana": 340.0},
    {"id": "cleric", "name": "Cleric", "role": "Support", "hp": 620.0, "damage": 50.0, "magic": 60.0, "armor": 18.0, "resist": 26.0, "range": 9.5, "attack_interval": 0.9, "crit": 0.0, "lifesteal": 0.0, "mana": 480.0},
    {"id": "duelist", "name": "Duelist", "role": "Fighter", "hp": 680.0, "damage": 82.0, "magic": 0.0, "armor": 22.0, "resist": 18.0, "range": 7.5, "attack_interval": 0.72, "crit": 0.15, "lifesteal": 0.12, "mana": 300.0},
    {"id": "frost", "name": "Frost", "role": "Mage", "hp": 590.0, "damage": 54.0, "magic": 78.0, "armor": 15.0, "resist": 28.0, "range": 10.5, "attack_interval": 0.9, "crit": 0.0, "lifesteal": 0.0, "mana": 440.0},
    {"id": "siege", "name": "Siege", "role": "Tank", "hp": 900.0, "damage": 64.0, "magic": 0.0, "armor": 38.0, "resist": 30.0, "range": 8.5, "attack_interval": 1.0, "crit": 0.05, "lifesteal": 0.04, "mana": 320.0},
    {"id": "shadow", "name": "Shadow", "role": "Assassin", "hp": 600.0, "damage": 88.0, "magic": 25.0, "armor": 17.0, "resist": 19.0, "range": 7.0, "attack_interval": 0.68, "crit": 0.18, "lifesteal": 0.06, "mana": 310.0},
]
const SPELLS := [
    {"id": "heal", "name": "Heal"}, {"id": "sprint", "name": "Sprint"},
    {"id": "flicker", "name": "Flicker"}, {"id": "execute", "name": "Execute"},
    {"id": "shield", "name": "Shield"}, {"id": "stun_bolt", "name": "Stun Bolt"},
]
const EMBLEMS := [
    {"id": "fighter", "name": "Fighter"}, {"id": "mage", "name": "Mage"},
    {"id": "tank", "name": "Tank"}, {"id": "assassin", "name": "Assassin"},
    {"id": "marksman", "name": "Marksman"}, {"id": "support", "name": "Support"},
]
const ITEMS := [
    {"id": "blade1", "name": "Iron Blade", "cost": 300, "damage": 18.0},
    {"id": "blade2", "name": "War Axe", "cost": 650, "damage": 38.0, "hp": 80.0},
    {"id": "blade3", "name": "Doom Edge", "cost": 1200, "damage": 72.0, "crit": 0.12},
    {"id": "crit1", "name": "Lucky Charm", "cost": 400, "crit": 0.14},
    {"id": "crit2", "name": "Deadeye Scope", "cost": 950, "damage": 30.0, "crit": 0.2},
    {"id": "life1", "name": "Vamp Fang", "cost": 550, "damage": 14.0, "lifesteal": 0.12},
    {"id": "life2", "name": "Blood Chalice", "cost": 1100, "damage": 34.0, "lifesteal": 0.2, "hp": 150.0},
    {"id": "magic1", "name": "Apprentice Wand", "cost": 320, "magic": 32.0},
    {"id": "magic2", "name": "Storm Staff", "cost": 750, "magic": 68.0, "mana": 120.0},
    {"id": "magic3", "name": "Void Scepter", "cost": 1300, "magic": 120.0, "cdr": 0.1},
    {"id": "vamp1", "name": "Soul Tome", "cost": 800, "magic": 45.0, "spell_vamp": 0.16},
    {"id": "armor1", "name": "Chain Vest", "cost": 380, "armor": 30.0, "hp": 60.0},
    {"id": "armor2", "name": "Aegis Plate", "cost": 900, "armor": 62.0, "hp": 220.0},
    {"id": "resist1", "name": "Rune Cloak", "cost": 380, "resist": 32.0, "hp": 60.0},
    {"id": "resist2", "name": "Mirror Ward", "cost": 900, "resist": 64.0, "hp": 200.0},
    {"id": "hp1", "name": "Giant Belt", "cost": 450, "hp": 320.0},
    {"id": "hp2", "name": "Titan Heart", "cost": 1150, "hp": 650.0, "regen": 6.0},
    {"id": "speed1", "name": "Swift Boots", "cost": 350, "speed": 0.12},
    {"id": "speed2", "name": "Wind Boots", "cost": 700, "speed": 0.2, "damage": 12.0},
    {"id": "cdr1", "name": "Chrono Gem", "cost": 600, "cdr": 0.15, "mana": 100.0},
    {"id": "mana1", "name": "Mana Crystal", "cost": 300, "mana": 220.0, "magic": 12.0},
    {"id": "regen1", "name": "Regen Charm", "cost": 400, "regen": 9.0, "hp": 100.0},
    {"id": "hybrid1", "name": "Hybrid Sigil", "cost": 1000, "damage": 30.0, "magic": 45.0, "hp": 120.0},
    {"id": "hybrid2", "name": "Champion Crown", "cost": 1600, "damage": 45.0, "magic": 55.0, "hp": 260.0, "crit": 0.1, "cdr": 0.1},
]
const BRUSH_SPOTS := [Vector3(-10, 0, -18), Vector3(10, 0, 18), Vector3(-24, 0, 8), Vector3(24, 0, -8), Vector3(0, 0, -34), Vector3(0, 0, 34)]

var wave_timer := 4.0
var wave_number := 0
var game_over := false
var match_started := false
var match_time := 0.0
var ally_kills := 0
var enemy_kills := 0
var hero = null
var selected_hero := 0
var selected_spell := 0
var selected_emblem := 0
var selected_mode := "classic"
var selected_difficulty := "normal"
var volume_setting := 0.8
var sensitivity_setting := 1.0
var quality_setting := "medium"
var career_wins := 0
var career_losses := 0
var best_kda := ""
var passive_timer := 0.0
var kill_feed: Array = []
var damage_numbers: Array = []
var vfx_nodes: Array = []
var sfx_players: Array = []
var sfx_index := 0
var last_sfx := ""
var music_player: AudioStreamPlayer = null
var menu_layer: CanvasLayer = null
var pause_layer: CanvasLayer = null
var shop_layer: CanvasLayer = null
var result_layer: CanvasLayer = null
var loading_label: Label = null
var menu_status: Label = null
var shop_status: Label = null
var kill_feed_label: Label = null
var mana_bar: ProgressBar = null
var respawn_label: Label = null
var aim_ring: MeshInstance3D = null
var health_bar = null
var health_label = null
var gold_label = null
var skill_label = null
var objective_label = null
var score_label = null

func play_sfx(kind: String) -> void:
    last_sfx = kind
    if sfx_players.is_empty():
        for i in range(8):
            var player := AudioStreamPlayer.new()
            add_child(player)
            sfx_players.append(player)
    var frequency := 440.0
    var duration := 0.12
    match kind:
        "attack":
            frequency = 220.0
        "skill":
            frequency = 660.0
            duration = 0.2
        "ultimate":
            frequency = 330.0
            duration = 0.45
        "heal":
            frequency = 880.0
            duration = 0.25
        "shop":
            frequency = 990.0
            duration = 0.18
        "turret":
            frequency = 160.0
        "death":
            frequency = 110.0
            duration = 0.35
        "levelup":
            frequency = 1046.0
            duration = 0.3
        "victory":
            frequency = 784.0
            duration = 0.6
        "defeat":
            frequency = 98.0
            duration = 0.6
    var sample_rate := 22050
    var frames := int(sample_rate * duration)
    var data := PackedByteArray()
    data.resize(frames)
    for i in range(frames):
        var t := float(i) / float(sample_rate)
        var envelope := 1.0 - float(i) / float(frames)
        var sample := sin(TAU * frequency * t) * envelope
        data[i] = int(clampf(128.0 + sample * 90.0 * volume_setting, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var player = sfx_players[sfx_index % sfx_players.size()]
    sfx_index += 1
    player.stream = stream
    player.play()

func _start_music() -> void:
    # Procedural looping pad/arpeggio: no audio assets in the brief.
    if music_player != null:
        return
    var sample_rate := 22050
    var seconds := 8.0
    var frames := int(sample_rate * seconds)
    var data := PackedByteArray()
    data.resize(frames)
    var chords := [[220.0, 261.63, 329.63], [174.61, 220.0, 261.63], [196.0, 246.94, 293.66], [164.81, 196.0, 246.94]]
    for i in range(frames):
        var t := float(i) / float(sample_rate)
        var chord: Array = chords[int(t / 2.0) % 4]
        var sample := 0.0
        for freq in chord:
            sample += sin(TAU * float(freq) * t) * 0.16
        var arp_freq: float = chord[int(t * 2.0) % 3] * 2.0
        sample += sin(TAU * arp_freq * t) * 0.08
        data[i] = int(clampf(128.0 + sample * 70.0 * volume_setting, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    stream.loop_mode = AudioStreamWAV.LOOP_FORWARD
    stream.loop_begin = 0
    stream.loop_end = frames
    music_player = AudioStreamPlayer.new()
    music_player.stream = stream
    music_player.volume_db = -14.0
    add_child(music_player)
    music_player.play()

func spawn_damage_number(world_pos: Vector3, amount: float, damage_type: String, victim_team: int) -> void:
    if damage_numbers.size() > 40:
        var oldest = damage_numbers.pop_front()
        if is_instance_valid(oldest["node"]):
            oldest["node"].queue_free()
    var label := Label3D.new()
    label.text = str(int(round(amount))) + (" CRIT" if damage_type == "crit" else "")
    label.font_size = 72 if damage_type == "crit" else 56
    label.pixel_size = 0.01
    label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
    label.no_depth_test = true
    label.modulate = Color(1.0, 0.85, 0.2) if damage_type == "crit" else (Color(0.55, 0.8, 1.0) if damage_type == "magic" else (Color(1, 1, 1) if damage_type == "true" else Color(1.0, 0.55, 0.35)))
    if victim_team == 0 and damage_type != "crit":
        label.modulate = Color(1.0, 0.35, 0.3)
    add_child(label)
    label.global_position = world_pos
    damage_numbers.append({"node": label, "life": 0.85})

func spawn_skill_vfx(world_pos: Vector3, radius: float, color: Color) -> void:
    if vfx_nodes.size() > 24:
        return
    var node := MeshInstance3D.new()
    var mesh := SphereMesh.new()
    mesh.radius = 1.0
    mesh.height = 2.0
    node.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = color
    material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
    material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    node.material_override = material
    node.scale = Vector3(radius * 0.3, radius * 0.18, radius * 0.3)
    add_child(node)
    node.global_position = world_pos + Vector3(0, 0.6, 0)
    vfx_nodes.append({"node": node, "life": 0.45, "radius": radius})

func spawn_hit_vfx(world_pos: Vector3, damage_type: String) -> void:
    var color := Color(0.55, 0.8, 1.0, 0.6) if damage_type == "magic" else Color(1.0, 0.6, 0.25, 0.6)
    spawn_skill_vfx(world_pos, 1.6, color)

func _save_progress() -> void:
    var cfg := ConfigFile.new()
    cfg.set_value("settings", "volume", volume_setting)
    cfg.set_value("settings", "sensitivity", sensitivity_setting)
    cfg.set_value("settings", "quality", quality_setting)
    cfg.set_value("selection", "hero", selected_hero)
    cfg.set_value("selection", "spell", selected_spell)
    cfg.set_value("selection", "emblem", selected_emblem)
    cfg.set_value("selection", "mode", selected_mode)
    cfg.set_value("selection", "difficulty", selected_difficulty)
    cfg.set_value("career", "wins", career_wins)
    cfg.set_value("career", "losses", career_losses)
    cfg.set_value("career", "best_kda", best_kda)
    cfg.save(SAVE_PATH)

func _load_progress() -> void:
    var cfg := ConfigFile.new()
    if cfg.load(SAVE_PATH) != OK:
        return
    volume_setting = float(cfg.get_value("settings", "volume", volume_setting))
    sensitivity_setting = float(cfg.get_value("settings", "sensitivity", sensitivity_setting))
    quality_setting = String(cfg.get_value("settings", "quality", quality_setting))
    selected_hero = clampi(int(cfg.get_value("selection", "hero", 0)), 0, HEROES.size() - 1)
    selected_spell = clampi(int(cfg.get_value("selection", "spell", 0)), 0, SPELLS.size() - 1)
    selected_emblem = clampi(int(cfg.get_value("selection", "emblem", 0)), 0, EMBLEMS.size() - 1)
    selected_mode = String(cfg.get_value("selection", "mode", "classic"))
    selected_difficulty = String(cfg.get_value("selection", "difficulty", "normal"))
    career_wins = int(cfg.get_value("career", "wins", 0))
    career_losses = int(cfg.get_value("career", "losses", 0))
    best_kda = String(cfg.get_value("career", "best_kda", ""))

func _apply_settings() -> void:
    AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
    if hero != null:
        hero.set("joystick_sensitivity", sensitivity_setting)
    var sun = get_node_or_null("Sun")
    if sun != null:
        sun.shadow_enabled = quality_setting != "low"
    var env_node = get_node_or_null("Environment")
    if env_node != null and env_node.environment != null:
        env_node.environment.fog_enabled = quality_setting == "high"

func _panel(layer: CanvasLayer) -> PanelContainer:
    var panel := PanelContainer.new()
    panel.set_anchors_preset(Control.PRESET_CENTER)
    panel.position = Vector2(-340, -300)
    panel.size = Vector2(680, 600)
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.05, 0.09, 0.1, 0.94)
    style.corner_radius_top_left = 16
    style.corner_radius_top_right = 16
    style.corner_radius_bottom_left = 16
    style.corner_radius_bottom_right = 16
    style.content_margin_left = 24
    style.content_margin_right = 24
    style.content_margin_top = 20
    style.content_margin_bottom = 20
    panel.add_theme_stylebox_override("panel", style)
    layer.add_child(panel)
    return panel

func _label(parent: Node, text: String, size_px: int = 20) -> Label:
    var label := Label.new()
    label.text = text
    label.add_theme_font_size_override("font_size", size_px)
    label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    parent.add_child(label)
    return label

func _button(parent: Node, text: String, callable: Callable) -> Button:
    var button := Button.new()
    button.text = text
    button.custom_minimum_size = Vector2(0, 44)
    button.add_theme_font_size_override("font_size", 19)
    button.pressed.connect(callable)
    parent.add_child(button)
    return button

func _menu_status_text() -> String:
    var hero_data: Dictionary = HEROES[selected_hero]
    return "Hero: %s (%s)   Spell: %s   Emblem: %s\nMode: %s   Difficulty: %s   Career W/L: %d/%d%s" % [
        hero_data["name"], hero_data["role"], SPELLS[selected_spell]["name"],
        EMBLEMS[selected_emblem]["name"], selected_mode, selected_difficulty,
        career_wins, career_losses, ("   Best K/D/A " + best_kda) if best_kda != "" else ""]

func _build_menu() -> void:
    menu_layer = CanvasLayer.new()
    menu_layer.layer = 10
    add_child(menu_layer)
    var panel := _panel(menu_layer)
    var scroll := ScrollContainer.new()
    panel.add_child(scroll)
    var box := VBoxContainer.new()
    box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    box.add_theme_constant_override("separation", 8)
    scroll.add_child(box)
    _label(box, "MOBA OFFLINE 5v5", 36)
    menu_status = _label(box, _menu_status_text(), 19)
    _label(box, "Pilih hero (10 hero, 6 role):", 18)
    var hero_grid := GridContainer.new()
    hero_grid.columns = 5
    box.add_child(hero_grid)
    for i in range(HEROES.size()):
        var idx := i
        _button(hero_grid, "%s\n%s" % [HEROES[i]["name"], HEROES[i]["role"]], func() -> void:
            selected_hero = idx
            menu_status.text = _menu_status_text())
    var row := HBoxContainer.new()
    box.add_child(row)
    _button(row, "Battle Spell: ganti", func() -> void:
        selected_spell = (selected_spell + 1) % SPELLS.size()
        menu_status.text = _menu_status_text())
    _button(row, "Emblem: ganti", func() -> void:
        selected_emblem = (selected_emblem + 1) % EMBLEMS.size()
        menu_status.text = _menu_status_text())
    var row2 := HBoxContainer.new()
    box.add_child(row2)
    _button(row2, "Mode: Classic/Quick", func() -> void:
        selected_mode = "quick" if selected_mode == "classic" else "classic"
        menu_status.text = _menu_status_text())
    _button(row2, "Difficulty: Easy/Normal/Hard", func() -> void:
        selected_difficulty = "normal" if selected_difficulty == "easy" else ("hard" if selected_difficulty == "normal" else "easy")
        menu_status.text = _menu_status_text())
    _label(box, "Pengaturan (tersimpan):", 18)
    var vol_row := HBoxContainer.new()
    box.add_child(vol_row)
    _label(vol_row, "Volume", 17)
    var vol := HSlider.new()
    vol.min_value = 0.0
    vol.max_value = 1.0
    vol.step = 0.05
    vol.value = volume_setting
    vol.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    vol.value_changed.connect(func(value: float) -> void:
        volume_setting = value
        _apply_settings()
        _save_progress())
    vol_row.add_child(vol)
    var sens_row := HBoxContainer.new()
    box.add_child(sens_row)
    _label(sens_row, "Sensitivitas joystick", 17)
    var sens := HSlider.new()
    sens.min_value = 0.4
    sens.max_value = 2.0
    sens.step = 0.1
    sens.value = sensitivity_setting
    sens.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    sens.value_changed.connect(func(value: float) -> void:
        sensitivity_setting = value
        _apply_settings()
        _save_progress())
    sens_row.add_child(sens)
    _button(box, "Kualitas grafis: ganti (low/medium/high)", func() -> void:
        quality_setting = "medium" if quality_setting == "low" else ("high" if quality_setting == "medium" else "low")
        _apply_settings()
        _save_progress()
        menu_status.text = _menu_status_text() + "\nKualitas: " + quality_setting)
    _button(box, "▶  MULAI MATCH", func() -> void: start_match())
    _label(box, "Kontrol: drag kiri / WASD gerak, ATTACK, Q/E/R skill, SPELL, SHOP 24 item, pause kanan atas / Esc. Hancurkan inhibitor lalu base musuh.", 16)

func _build_pause() -> void:
    pause_layer = CanvasLayer.new()
    pause_layer.layer = 11
    pause_layer.process_mode = Node.PROCESS_MODE_ALWAYS
    pause_layer.visible = false
    add_child(pause_layer)
    var panel := _panel(pause_layer)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 10)
    panel.add_child(box)
    _label(box, "PAUSE", 34)
    _button(box, "Lanjut", func() -> void: set_paused(false))
    _button(box, "Pengaturan volume +/-", func() -> void:
        volume_setting = 0.4 if volume_setting > 0.7 else (1.0 if volume_setting > 0.5 else 0.8)
        _apply_settings()
        _save_progress())
    _button(box, "Sensitivitas joystick +/-", func() -> void:
        sensitivity_setting = 0.7 if sensitivity_setting > 1.3 else (1.6 if sensitivity_setting > 0.9 else 1.0)
        _apply_settings()
        _save_progress())
    _button(box, "Restart match", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    _button(box, "Keluar ke menu utama", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())

func set_paused(value: bool) -> void:
    get_tree().paused = value
    if pause_layer != null:
        pause_layer.visible = value

func _build_shop() -> void:
    shop_layer = CanvasLayer.new()
    shop_layer.layer = 9
    shop_layer.visible = false
    add_child(shop_layer)
    var panel := _panel(shop_layer)
    panel.position = Vector2(-380, -320)
    panel.size = Vector2(760, 640)
    var scroll := ScrollContainer.new()
    panel.add_child(scroll)
    var box := VBoxContainer.new()
    box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    box.add_theme_constant_override("separation", 6)
    scroll.add_child(box)
    _label(box, "SHOP — 24 item (maks 6 slot)", 28)
    shop_status = _label(box, "", 18)
    var grid := GridContainer.new()
    grid.columns = 3
    box.add_child(grid)
    for item in ITEMS:
        var item_data: Dictionary = item
        _button(grid, "%s\n%dg" % [item_data["name"], int(item_data["cost"])], func() -> void: buy_item(String(item_data["id"])))
    var row := HBoxContainer.new()
    box.add_child(row)
    _button(row, "Jual item terakhir (70%)", func() -> void: sell_last_item())
    _button(row, "Tutup shop", func() -> void: shop_layer.visible = false)

func _refresh_shop() -> void:
    if shop_status != null and hero != null:
        shop_status.text = "Gold %d   Slot %d/6   Item: %s" % [int(hero.get("gold")), (hero.get("owned_items") as Array).size(), ", ".join(hero.get("owned_items"))]

func buy_item(item_id: String) -> bool:
    if hero == null or not match_started or game_over:
        return false
    var owned: Array = hero.get("owned_items")
    if owned.size() >= 6 or owned.has(item_id):
        _refresh_shop()
        return false
    for item in ITEMS:
        if String(item["id"]) == item_id:
            var cost := int(item["cost"])
            if int(hero.get("gold")) < cost:
                _refresh_shop()
                return false
            hero.set("gold", int(hero.get("gold")) - cost)
            hero.call("apply_item", item)
            play_sfx("shop")
            _refresh_shop()
            return true
    return false

func sell_last_item() -> void:
    if hero == null:
        return
    var owned: Array = hero.get("owned_items")
    if owned.is_empty():
        return
    var last_id := String(owned[owned.size() - 1])
    for item in ITEMS:
        if String(item["id"]) == last_id:
            # Refund only; stat removal is approximated by reversing the
            # item bonuses through apply_item with negated values.
            var negated := {"id": last_id}
            for key in item.keys():
                if key != "id" and key != "name" and key != "cost":
                    negated[key] = -float(item[key])
            owned.remove_at(owned.size() - 1)
            hero.set("owned_items", owned)
            hero.call("apply_item", negated)
            owned = hero.get("owned_items")
            owned.remove_at(owned.size() - 1)
            hero.set("owned_items", owned)
            hero.set("items_bought", owned.size())
            hero.set("gold", int(hero.get("gold")) + int(float(item["cost"]) * 0.7))
            play_sfx("shop")
            _refresh_shop()
            return

func buy_recommended_item() -> void:
    if hero == null:
        return
    var owned: Array = hero.get("owned_items")
    for item in ITEMS:
        if not owned.has(String(item["id"])) and int(hero.get("gold")) >= int(item["cost"]):
            buy_item(String(item["id"]))
            return
    if shop_layer != null:
        shop_layer.visible = true
        _refresh_shop()

func toggle_shop() -> void:
    if shop_layer != null:
        shop_layer.visible = not shop_layer.visible
        _refresh_shop()

func _build_result(victory: bool) -> void:
    result_layer = CanvasLayer.new()
    result_layer.layer = 12
    add_child(result_layer)
    var panel := _panel(result_layer)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 10)
    panel.add_child(box)
    _label(box, "VICTORY!" if victory else "DEFEAT", 40)
    var minutes := int(match_time) / 60
    var seconds := int(match_time) % 60
    _label(box, "Skor tim %d - %d   Waktu %02d:%02d\nK/D/A kamu %d/%d/%d   Level %d   Gold %d   Item %d\nCareer W/L %d/%d" % [
        ally_kills, enemy_kills, minutes, seconds,
        int(hero.get("kills")), int(hero.get("deaths")), int(hero.get("assists")),
        int(hero.get("level")), int(hero.get("gold")), int(hero.get("items_bought")),
        career_wins, career_losses], 20)
    _button(box, "Main lagi", func() -> void: get_tree().reload_current_scene())
    _button(box, "Menu utama", func() -> void: get_tree().reload_current_scene())

func _ready() -> void:
    _load_progress()
    hero = get_node_or_null("Hero")
    health_bar = get_node_or_null("Hud/HealthBar")
    health_label = get_node_or_null("Hud/HealthLabel")
    gold_label = get_node_or_null("Hud/GoldLabel")
    skill_label = get_node_or_null("Hud/SkillLabel")
    objective_label = get_node_or_null("Hud/ObjectiveLabel")
    score_label = get_node_or_null("Hud/ScoreLabel")
    _build_world_extras()
    _build_hud_extras()
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit.has_signal("died") and not unit.died.is_connected(_on_unit_died):
            unit.died.connect(_on_unit_died)
    _wire_button("Hud/AttackButton", "_basic_attack")
    _wire_aim_button("Hud/SkillQButton", "_skill_q", 9.0)
    _wire_aim_button("Hud/SkillEButton", "_skill_e", 6.0)
    var shop_button = get_node_or_null("Hud/ShopButton")
    if shop_button != null:
        shop_button.pressed.connect(func() -> void: toggle_shop())
    if health_bar != null:
        var fill := StyleBoxFlat.new()
        fill.bg_color = Color(0.15, 0.85, 0.35)
        fill.corner_radius_top_left = 4
        fill.corner_radius_top_right = 4
        fill.corner_radius_bottom_left = 4
        fill.corner_radius_bottom_right = 4
        var background := StyleBoxFlat.new()
        background.bg_color = Color(0.08, 0.1, 0.1, 0.8)
        background.corner_radius_top_left = 4
        background.corner_radius_top_right = 4
        background.corner_radius_bottom_left = 4
        background.corner_radius_bottom_right = 4
        health_bar.add_theme_stylebox_override("fill", fill)
        health_bar.add_theme_stylebox_override("background", background)
    if objective_label != null:
        objective_label.text = "Objective: destroy a lane turret, then its inhibitor, then the enemy base."
    _apply_settings()
    _build_menu()
    _build_pause()
    _build_shop()
    var args := OS.get_cmdline_user_args()
    var auto_start := false
    for arg in args:
        if arg in ["--maker-autostart", "--server", "--host"] or arg.begins_with("--join="):
            auto_start = true
    if auto_start:
        start_match()
    print("Maker MOBA ready. Menu: pick hero/spell/emblem, then start.")

func _wire_button(node_path: String, method: String) -> void:
    var button = get_node_or_null(node_path)
    if button != null and hero != null:
        button.pressed.connect(func() -> void: hero.call(method))

func _wire_aim_button(node_path: String, method: String, radius: float) -> void:
    # Hold to preview the skill radius ring, release to cast.
    var button = get_node_or_null(node_path)
    if button == null or hero == null:
        return
    button.button_down.connect(func() -> void: _show_aim_ring(radius))
    button.button_up.connect(func() -> void:
        _hide_aim_ring()
        hero.call(method))

func _show_aim_ring(radius: float) -> void:
    _hide_aim_ring()
    aim_ring = MeshInstance3D.new()
    var mesh := TorusMesh.new()
    mesh.inner_radius = radius - 0.18
    mesh.outer_radius = radius
    aim_ring.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(0.4, 0.85, 1.0, 0.75)
    material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
    material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    aim_ring.material_override = material
    aim_ring.rotation_degrees = Vector3(90, 0, 0)
    add_child(aim_ring)
    if hero != null:
        aim_ring.global_position = hero.global_position + Vector3(0, 0.15, 0)

func _hide_aim_ring() -> void:
    if aim_ring != null and is_instance_valid(aim_ring):
        aim_ring.queue_free()
    aim_ring = null

func _build_hud_extras() -> void:
    var hud = get_node_or_null("Hud")
    if hud == null:
        return
    mana_bar = ProgressBar.new()
    mana_bar.name = "ManaBar"
    mana_bar.position = Vector2(24, 108)
    mana_bar.size = Vector2(320, 14)
    mana_bar.show_percentage = false
    hud.add_child(mana_bar)
    kill_feed_label = Label.new()
    kill_feed_label.name = "KillFeed"
    kill_feed_label.set_anchors_preset(Control.PRESET_TOP_RIGHT)
    kill_feed_label.position = Vector2(-430, 54)
    kill_feed_label.size = Vector2(410, 110)
    kill_feed_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
    kill_feed_label.add_theme_font_size_override("font_size", 17)
    hud.add_child(kill_feed_label)
    respawn_label = Label.new()
    respawn_label.name = "RespawnLabel"
    respawn_label.set_anchors_preset(Control.PRESET_CENTER)
    respawn_label.position = Vector2(-220, -40)
    respawn_label.size = Vector2(440, 60)
    respawn_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    respawn_label.add_theme_font_size_override("font_size", 34)
    hud.add_child(respawn_label)
    var pause_button := Button.new()
    pause_button.name = "PauseButton"
    pause_button.text = "II"
    pause_button.set_anchors_preset(Control.PRESET_TOP_RIGHT)
    pause_button.position = Vector2(-76, 14)
    pause_button.size = Vector2(60, 48)
    pause_button.pressed.connect(func() -> void: set_paused(true))
    hud.add_child(pause_button)
    var ult_button := Button.new()
    ult_button.name = "SkillRButton"
    ult_button.text = "R ULT"
    ult_button.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
    ult_button.position = Vector2(-396, -116)
    ult_button.size = Vector2(104, 92)
    hud.add_child(ult_button)
    ult_button.button_down.connect(func() -> void: _show_aim_ring(12.0))
    ult_button.button_up.connect(func() -> void:
        _hide_aim_ring()
        if hero != null:
            hero.call("_skill_r"))
    var spell_button := Button.new()
    spell_button.name = "SpellButton"
    spell_button.text = "SPELL"
    spell_button.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
    spell_button.position = Vector2(-396, -216)
    spell_button.size = Vector2(104, 76)
    hud.add_child(spell_button)
    spell_button.pressed.connect(func() -> void:
        if hero != null:
            hero.call("_battle_spell"))

func _build_world_extras() -> void:
    # Runtime-built structures keep the authored scene inside the
    # 200-node builder cap; runtime node count is documented in README.
    # Inhibitors first: they are navmesh_source colliders, so they must
    # exist before the Recast bake or bots would path through them.
    _spawn_inhibitors()
    _build_nav_region()
    _spawn_jungle_camps()
    _spawn_brush()
    _spawn_vfx_emitter()

func _spawn_vfx_emitter() -> void:
    # Runtime-spawned (not an authored scene node) so the MOBA scene
    # keeps its node budget for imported models. The planner writes
    # scripts/vfx_emitter.gd with the genre/explicit preset; when the
    # brief disables VFX the file is absent and nothing spawns.
    if not ResourceLoader.exists("res://scripts/vfx_emitter.gd"):
        return
    var emitter := Node3D.new()
    emitter.name = "VfxEmitter"
    emitter.set_script(load("res://scripts/vfx_emitter.gd"))
    emitter.position = Vector3(-48, 2.5, 48)
    add_child(emitter)

func _build_nav_region() -> void:
    # Real Recast bake (built into Godot's NavigationServer3D) from the
    # static colliders in the "navmesh_source" group: turrets, bases and
    # inhibitors tag themselves in _ready, and the inert NavFloor below
    # supplies the walkable surface (the authored Ground is a visual
    # plane with no collider). Bots/minions therefore path around
    # structures instead of through them. Baking is synchronous and
    # one-off; the source set is arena-scale (14 colliders).
    var floor_body := StaticBody3D.new()
    floor_body.name = "NavFloor"
    floor_body.collision_layer = 8 # inert layer: nothing masks it, but layer 0 is skipped by the bake parser
    floor_body.collision_mask = 0
    floor_body.add_to_group("navmesh_source")
    var floor_collision := CollisionShape3D.new()
    floor_collision.name = "Collision"
    var floor_shape := BoxShape3D.new()
    floor_shape.size = Vector3(116, 1, 116)
    floor_collision.shape = floor_shape
    floor_collision.position = Vector3(0, -0.5, 0)
    floor_body.add_child(floor_collision)
    add_child(floor_body)
    var region := NavigationRegion3D.new()
    region.name = "NavRegion"
    var navmesh := NavigationMesh.new()
    navmesh.geometry_parsed_geometry_type = NavigationMesh.PARSED_GEOMETRY_STATIC_COLLIDERS
    navmesh.geometry_source_geometry_mode = NavigationMesh.SOURCE_GEOMETRY_GROUPS_WITH_CHILDREN
    navmesh.geometry_source_group_name = "navmesh_source"
    navmesh.cell_size = 0.25
    navmesh.cell_height = 0.25
    navmesh.agent_radius = 0.6
    navmesh.agent_height = 1.9
    navmesh.agent_max_climb = 0.5
    navmesh.agent_max_slope = 45.0
    region.navigation_mesh = navmesh
    add_child(region)
    region.bake_navigation_mesh(false)
    if navmesh.get_polygon_count() == 0:
        # Degraded: bake found no source geometry. The flat quad keeps
        # NavigationAgent3D pathing alive but ignores obstacles; label
        # it instead of pretending it is a baked mesh.
        push_warning("NavRegion: Recast bake empty, using flat fallback quad (obstacles ignored)")
        navmesh.vertices = PackedVector3Array([
            Vector3(-58, 0.5, -58), Vector3(58, 0.5, -58),
            Vector3(58, 0.5, 58), Vector3(-58, 0.5, 58)])
        navmesh.add_polygon(PackedInt32Array([0, 1, 2]))
        navmesh.add_polygon(PackedInt32Array([0, 2, 3]))
        region.navigation_mesh = navmesh
    else:
        print("NavRegion: Recast bake polygons=", navmesh.get_polygon_count(),
            " vertices=", navmesh.get_vertices().size())

func _structure_visual(parent: Node3D, color: Color, radius: float, height: float) -> void:
    var visual := MeshInstance3D.new()
    visual.name = "Visual"
    var mesh := CylinderMesh.new()
    mesh.top_radius = radius * 0.75
    mesh.bottom_radius = radius
    mesh.height = height
    visual.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = color
    visual.material_override = material
    visual.position = Vector3(0, height / 2.0, 0)
    parent.add_child(visual)
    var crystal := MeshInstance3D.new()
    crystal.name = "Crystal"
    var crystal_mesh := SphereMesh.new()
    crystal_mesh.radius = 0.65
    crystal_mesh.height = 1.7
    crystal.mesh = crystal_mesh
    var crystal_mat := StandardMaterial3D.new()
    crystal_mat.albedo_color = color
    crystal_mat.emission_enabled = true
    crystal_mat.emission = color
    crystal_mat.emission_energy_multiplier = 1.5
    crystal.material_override = crystal_mat
    crystal.position = Vector3(0, height + 0.9, 0)
    parent.add_child(crystal)
    var collision := CollisionShape3D.new()
    collision.name = "Collision"
    var shape := BoxShape3D.new()
    shape.size = Vector3(radius * 2.0, height, radius * 2.0)
    collision.shape = shape
    collision.position = Vector3(0, height / 2.0, 0)
    parent.add_child(collision)
    var label := Label3D.new()
    label.name = "Label"
    label.position = Vector3(0, height + 2.2, 0)
    parent.add_child(label)

func _spawn_inhibitors() -> void:
    var spots := {
        "mid": [Vector3(-34, 0, 34), Vector3(34, 0, -34)],
        "top": [Vector3(-46, 0, -34), Vector3(46, 0, -44)],
        "bottom": [Vector3(-34, 0, 50), Vector3(46, 0, 34)],
    }
    for lane in spots.keys():
        for team in [0, 1]:
            var inhibitor = StaticBody3D.new()
            inhibitor.name = ("Ally" if team == 0 else "Enemy") + "Inhibitor" + lane.capitalize()
            inhibitor.set_script(InhibitorScript)
            inhibitor.position = spots[lane][team]
            inhibitor.call("setup", team, lane)
            _structure_visual(inhibitor, Color(0.3, 0.55, 1.0) if team == 0 else Color(1.0, 0.35, 0.3), 1.9, 3.6)
            add_child(inhibitor)
            inhibitor.died.connect(_on_unit_died)

func _spawn_jungle_camps() -> void:
    var camps := [
        ["JungleBlueBuff", Vector3(14, 1, 22), Color(0.3, 0.5, 1.0)],
        ["JungleGoldCamp", Vector3(24, 1, 16), Color(1.0, 0.8, 0.2)],
        ["JungleWolfCamp", Vector3(-24, 1, -22), Color(0.55, 0.4, 0.85)],
    ]
    for camp in camps:
        var unit = CharacterBody3D.new()
        unit.name = camp[0]
        unit.set_script(BotScript)
        unit.position = camp[1]
        var visual := MeshInstance3D.new()
        visual.name = "Visual"
        var mesh := CapsuleMesh.new()
        mesh.radius = 0.8
        mesh.height = 2.4
        visual.mesh = mesh
        var material := StandardMaterial3D.new()
        material.albedo_color = camp[2]
        visual.material_override = material
        visual.position = Vector3(0, 0.9, 0)
        unit.add_child(visual)
        var collision := CollisionShape3D.new()
        collision.name = "Collision"
        var shape := CapsuleShape3D.new()
        shape.radius = 0.8
        shape.height = 2.4
        collision.shape = shape
        collision.position = Vector3(0, 0.9, 0)
        unit.add_child(collision)
        var label := Label3D.new()
        label.name = "Label"
        label.position = Vector3(0, 2.8, 0)
        unit.add_child(label)
        add_child(unit)
        unit.died.connect(_on_unit_died)

func _spawn_brush() -> void:
    for i in range(BRUSH_SPOTS.size()):
        var brush := MeshInstance3D.new()
        brush.name = "Brush%d" % (i + 1)
        var mesh := BoxMesh.new()
        mesh.size = Vector3(9, 1.6, 6)
        brush.mesh = mesh
        var material := StandardMaterial3D.new()
        material.albedo_color = Color(0.1, 0.45, 0.18, 0.55)
        material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
        brush.material_override = material
        brush.position = BRUSH_SPOTS[i] + Vector3(0, 0.8, 0)
        add_child(brush)

func start_match() -> void:
    if match_started:
        return
    if menu_layer != null:
        menu_layer.visible = false
    loading_label = Label.new()
    loading_label.text = "Loading match..."
    loading_label.set_anchors_preset(Control.PRESET_CENTER)
    loading_label.position = Vector2(-160, -30)
    loading_label.size = Vector2(320, 60)
    loading_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    loading_label.add_theme_font_size_override("font_size", 32)
    var hud = get_node_or_null("Hud")
    if hud != null:
        hud.add_child(loading_label)
    await get_tree().create_timer(0.7).timeout
    if loading_label != null:
        loading_label.queue_free()
        loading_label = null
    if hero != null:
        hero.call("apply_hero_profile", HEROES[selected_hero])
        hero.set("battle_spell", String(SPELLS[selected_spell]["id"]))
        hero.call("apply_emblem", String(EMBLEMS[selected_emblem]["id"]))
        hero.set("match_started", true)
    var difficulty_scale := 0.8 if selected_difficulty == "easy" else (1.25 if selected_difficulty == "hard" else 1.0)
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if String(unit.get("unit_kind")) == "bot":
            unit.set("match_started", true)
            if unit.has_method("apply_difficulty"):
                unit.call("apply_difficulty", difficulty_scale)
        if selected_mode == "quick" and String(unit.get("unit_kind")) in ["turret", "inhibitor", "base"]:
            unit.set("max_health", float(unit.get("max_health")) * 0.6)
            unit.set("health", float(unit.get("health")) * 0.6)
            if unit.has_method("_update_label"):
                unit.call("_update_label")
    match_started = true
    _save_progress()
    _start_music()
    play_sfx("levelup")
    if objective_label != null:
        objective_label.text = "Match started (%s, %s). Destroy a turret, its inhibitor, then the base." % [selected_mode, selected_difficulty]
    print("Maker MOBA match started: hero=", HEROES[selected_hero]["name"], " spell=", SPELLS[selected_spell]["id"], " emblem=", EMBLEMS[selected_emblem]["id"])

func on_hero_level_up(new_level: int) -> void:
    play_sfx("levelup")
    if hero != null:
        spawn_skill_vfx(hero.global_position, 5.0, Color(1.0, 0.9, 0.3, 0.6))
    _add_kill_feed("Level up! Lv %d" % new_level)

func on_inhibitor_respawned(inhibitor) -> void:
    _add_kill_feed("%s respawned" % String(inhibitor.get("display_name")))

func _add_kill_feed(text: String) -> void:
    kill_feed.append(text)
    while kill_feed.size() > 5:
        kill_feed.pop_front()
    if kill_feed_label != null:
        kill_feed_label.text = "\n".join(kill_feed)

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        if event.physical_keycode in [KEY_ESCAPE, KEY_P] and match_started and not game_over:
            set_paused(not get_tree().paused)
        elif event.physical_keycode == KEY_TAB:
            toggle_shop()

func _process(delta: float) -> void:
    _update_transients(delta)
    if aim_ring != null and is_instance_valid(aim_ring) and hero != null:
        aim_ring.global_position = hero.global_position + Vector3(0, 0.15, 0)
    if not match_started:
        _update_hud()
        return
    if not game_over:
        match_time += delta
        passive_timer += delta
        if passive_timer >= 1.0:
            passive_timer = 0.0
            var gold_tick := 4 if selected_mode == "quick" else 2
            for unit in get_tree().get_nodes_in_group("combat_units"):
                if String(unit.get("unit_kind")) in ["hero", "bot"] and bool(unit.call("is_alive")) and unit.has_method("gain_rewards"):
                    unit.call("gain_rewards", gold_tick, 6)
        _update_terrain_state()
    _update_hud()
    if game_over or not ENABLE_MINION_WAVES:
        return
    wave_timer -= delta
    if wave_timer <= 0.0:
        wave_timer = 25.0
        _spawn_wave()

func _update_transients(delta: float) -> void:
    var remaining_numbers: Array = []
    for entry in damage_numbers:
        var node = entry["node"]
        if not is_instance_valid(node):
            continue
        entry["life"] = float(entry["life"]) - delta
        node.global_position += Vector3(0, 2.2 * delta, 0)
        if float(entry["life"]) <= 0.0:
            node.queue_free()
            continue
        remaining_numbers.append(entry)
    damage_numbers = remaining_numbers
    var remaining_vfx: Array = []
    for entry in vfx_nodes:
        var node = entry["node"]
        if not is_instance_valid(node):
            continue
        entry["life"] = float(entry["life"]) - delta
        var radius := float(entry["radius"])
        var t := clampf(1.0 - float(entry["life"]) / 0.45, 0.0, 1.0)
        node.scale = Vector3(radius * (0.3 + 0.7 * t), radius * 0.18, radius * (0.3 + 0.7 * t))
        if float(entry["life"]) <= 0.0:
            node.queue_free()
            continue
        remaining_vfx.append(entry)
    vfx_nodes = remaining_vfx

func _update_terrain_state() -> void:
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if String(unit.get("unit_kind")) not in ["hero", "bot"]:
            continue
        var pos: Vector3 = unit.global_position
        var in_brush := false
        for spot in BRUSH_SPOTS:
            if absf(pos.x - spot.x) < 4.5 and absf(pos.z - spot.z) < 3.0:
                in_brush = true
        unit.set("in_brush", in_brush)
        # River runs along the anti-diagonal x + z = 0 band.
        unit.set("in_river", absf(pos.x + pos.z) < 4.5 and absf(pos.x) > 6.0)

func _update_hud() -> void:
    if hero == null or not is_instance_valid(hero):
        return
    if health_bar != null:
        health_bar.max_value = hero.get("max_health")
        health_bar.value = hero.get("health")
    if mana_bar != null:
        mana_bar.max_value = hero.get("max_mana")
        mana_bar.value = hero.get("mana")
    if health_label != null:
        health_label.text = "HP %d/%d  Lv %d  MP %d/%d" % [int(hero.get("health")), int(hero.get("max_health")), int(hero.get("level")), int(hero.get("mana")), int(hero.get("max_mana"))]
    if gold_label != null:
        gold_label.text = "Gold %d  Items %d/6  (B/Tab shop)" % [int(hero.get("gold")), int(hero.get("items_bought"))]
    if skill_label != null:
        skill_label.text = "ATK  Q %.0fs  E %.0fs  R %.0fs  SPELL(%s) %.0fs" % [
            float(hero.get("q_cooldown_left")), float(hero.get("e_cooldown_left")),
            float(hero.get("r_cooldown_left")), String(hero.get("battle_spell")),
            float(hero.get("spell_cooldown_left"))]
    if score_label != null:
        var minutes := int(match_time) / 60
        var seconds := int(match_time) % 60
        score_label.text = "ALLY %d - %d ENEMY   %02d:%02d   K/D/A %d/%d/%d" % [
            ally_kills, enemy_kills, minutes, seconds,
            int(hero.get("kills")), int(hero.get("deaths")), int(hero.get("assists"))]
    if respawn_label != null:
        if match_started and not bool(hero.call("is_alive")):
            respawn_label.text = "Respawn in %d..." % int(ceil(float(hero.get("respawn_left"))))
        else:
            respawn_label.text = ""

func _lane_waypoints(team: int, lane: String) -> Array[Vector3]:
    var route: Array[Vector3]
    match lane:
        "top":
            route = [Vector3(-48, 1, 0), Vector3(-48, 1, -52), Vector3(-30, 1, -52), Vector3(0, 1, -52), Vector3(30, 1, -52), Vector3(48, 1, -52), Vector3(46, 1, -46)]
        "bottom":
            route = [Vector3(-46, 1, 46), Vector3(-30, 1, 52), Vector3(0, 1, 52), Vector3(30, 1, 52), Vector3(48, 1, 52), Vector3(48, 1, 0), Vector3(46, 1, -46)]
        _:
            route = [Vector3(-30, 1, 30), Vector3(-18, 1, 18), Vector3(0, 1, 0), Vector3(18, 1, -18), Vector3(30, 1, -30), Vector3(42, 1, -42), Vector3(46, 1, -46)]
    if team == 1:
        route.reverse()
    return route

func _inhibitor_down(team: int, lane: String) -> bool:
    for inhibitor in get_tree().get_nodes_in_group("inhibitors"):
        if int(inhibitor.get("team")) == team and String(inhibitor.get("lane")) == lane:
            return not bool(inhibitor.call("is_alive"))
    return false

func _spawn_minion(team: int, lane: String, offset: Vector3, minion_type: String) -> void:
    var minion = CharacterBody3D.new()
    minion.set_script(MinionScript)
    var start := Vector3(-44, 1, 44) if team == 0 else Vector3(44, 1, -44)
    minion.position = start + offset
    var scale_factor := 1.0 + 0.06 * float(wave_number)
    var health := 340.0
    var damage := 19.0
    var label_text := "MINION"
    match minion_type:
        "caster":
            health = 240.0
            damage = 24.0
            label_text = "CASTER"
        "siege":
            health = 950.0
            damage = 34.0
            label_text = "SIEGE"
        "super":
            health = 1500.0
            damage = 48.0
            label_text = "SUPER"
    minion.call("setup", team, _lane_waypoints(team, lane), health * scale_factor, damage * scale_factor, 5.2, label_text, minion_type, lane)
    var visual := MeshInstance3D.new()
    visual.name = "Visual"
    var mesh := CapsuleMesh.new()
    mesh.radius = 0.8 if minion_type in ["siege", "super"] else 0.45
    mesh.height = 2.6 if minion_type in ["siege", "super"] else 1.5
    visual.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(0.25, 0.55, 1.0) if team == 0 else Color(1.0, 0.35, 0.3)
    if minion_type == "super":
        material.albedo_color = Color(0.4, 0.8, 1.0) if team == 0 else Color(1.0, 0.55, 0.2)
    visual.material_override = material
    visual.position = Vector3(0, 0.8, 0)
    minion.add_child(visual)
    var collision := CollisionShape3D.new()
    collision.name = "Collision"
    var shape := CapsuleShape3D.new()
    shape.radius = mesh.radius
    shape.height = mesh.height
    collision.shape = shape
    collision.position = Vector3(0, 0.8, 0)
    minion.add_child(collision)
    var label := Label3D.new()
    label.name = "Label"
    label.position = Vector3(0, 2.2, 0)
    minion.add_child(label)
    add_child(minion)
    minion.died.connect(_on_unit_died)

func _spawn_wave() -> void:
    wave_number += 1
    var alive_minions := 0
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if String(unit.get("unit_kind")) == "minion":
            alive_minions += 1
    if alive_minions > 54:
        return
    for team in [0, 1]:
        var side := 1.0 if team == 0 else -1.0
        for lane in ["top", "mid", "bottom"]:
            var lane_offset := Vector3.ZERO
            if lane == "top":
                lane_offset = Vector3(-3.0 * side, 0, -3.0 * side)
            elif lane == "bottom":
                lane_offset = Vector3(3.0 * side, 0, 3.0 * side)
            _spawn_minion(team, lane, lane_offset + Vector3(2.0 * side, 0, 0), "melee")
            _spawn_minion(team, lane, lane_offset + Vector3(0, 0, 2.0 * side), "melee")
            _spawn_minion(team, lane, lane_offset + Vector3(-2.0 * side, 0, -2.0 * side), "caster")
            if wave_number % 3 == 0:
                _spawn_minion(team, lane, lane_offset + Vector3(4.0 * side, 0, 4.0 * side), "siege")
            if _inhibitor_down(1 - team, lane):
                _spawn_minion(team, lane, lane_offset + Vector3(-4.0 * side, 0, 4.0 * side), "super")
    print("Minion wave ", wave_number, " spawned on 3 lanes.")

func _on_unit_died(unit, attacker) -> void:
    var kind := String(unit.get("unit_kind"))
    var unit_team := int(unit.get("team"))
    if kind == "bot" or kind == "hero":
        if unit_team == 1:
            ally_kills += 1
        elif unit_team == 0:
            enemy_kills += 1
        if is_instance_valid(attacker) and attacker.has_method("gain_rewards"):
            if attacker.get("kills") != null:
                attacker.set("kills", int(attacker.get("kills")) + 1)
        # Assists: recent attackers other than the killer.
        var recent: Dictionary = unit.get("recent_attackers") if unit.get("recent_attackers") != null else {}
        var now := Time.get_ticks_msec() / 1000.0
        for entry in recent.values():
            var helper = entry["unit"]
            if is_instance_valid(helper) and helper != attacker and helper != unit:
                if now - float(entry["time"]) <= 8.0 and helper.get("assists") != null:
                    helper.set("assists", int(helper.get("assists")) + 1)
                    if helper.has_method("gain_rewards"):
                        helper.call("gain_rewards", 60, 50)
        var killer_name := String(attacker.get("display_name")) if is_instance_valid(attacker) and attacker.get("display_name") != null else "?"
        _add_kill_feed("%s killed %s" % [killer_name, String(unit.get("display_name"))])
    if is_instance_valid(attacker) and attacker.has_method("gain_rewards"):
        var reward_gold := 0
        var reward_xp := 0
        match kind:
            "minion":
                reward_gold = int(unit.get("reward_gold"))
                reward_xp = int(unit.get("reward_xp"))
            "bot", "hero":
                reward_gold = 220
                reward_xp = 160
            "turret":
                reward_gold = 280
                reward_xp = 110
                for ally in get_tree().get_nodes_in_group("combat_units"):
                    if int(ally.get("team")) == int(attacker.get("team")) and String(ally.get("unit_kind")) in ["hero", "bot"] and ally != attacker and ally.has_method("gain_rewards"):
                        ally.call("gain_rewards", 60, 30)
            "inhibitor":
                reward_gold = 320
                reward_xp = 140
            "jungle":
                reward_gold = 130
                reward_xp = 130
                if attacker.has_method("heal"):
                    attacker.call("heal", 180.0)
                var camp_name := String(unit.name)
                if camp_name == "JungleMonster" or camp_name.contains("RedBuff"):
                    attacker.set("red_buff_left", 90.0)
                    _add_kill_feed("%s took RED BUFF (+damage)" % String(attacker.get("display_name")))
                elif camp_name.contains("BlueBuff"):
                    attacker.set("blue_buff_left", 90.0)
                    _add_kill_feed("%s took BLUE BUFF (+mana regen)" % String(attacker.get("display_name")))
                elif camp_name.contains("Gold"):
                    reward_gold = 260
        if reward_gold > 0:
            attacker.call("gain_rewards", reward_gold, reward_xp)
    if kind in ["turret", "inhibitor", "hero", "bot"]:
        play_sfx("death")
    if kind == "turret":
        _add_kill_feed("%s destroyed" % String(unit.get("display_name")))
        if objective_label != null and not game_over:
            objective_label.text = "A turret fell. Its lane inhibitor is now vulnerable."
    if kind == "inhibitor":
        _add_kill_feed("%s destroyed - super minions incoming" % String(unit.get("display_name")))
        if objective_label != null and not game_over:
            objective_label.text = "An inhibitor fell. The base on that side is now vulnerable."
    if kind == "base" and not game_over:
        game_over = true
        var victory := unit_team == 1
        if victory:
            career_wins += 1
        else:
            career_losses += 1
        var kda := "%d/%d/%d" % [int(hero.get("kills")), int(hero.get("deaths")), int(hero.get("assists"))]
        if best_kda == "":
            best_kda = kda
        _save_progress()
        if objective_label != null:
            objective_label.text = "VICTORY! Enemy base destroyed." if victory else "DEFEAT. Your base was destroyed."
        play_sfx("victory" if victory else "defeat")
        _build_result(victory)
        print("Match over: ", "victory" if victory else "defeat")
`;

export const SCAFFOLD_CAMERA_RIG_GD = `extends Node3D
## Camera: smooth hero follow, right-mouse / two-finger style drag pan
## (right half drag with mouse), C toggles follow lock, minimap click
## pans to that arena point. Pan decays back to the hero when locked.

@export var target_path: NodePath = NodePath("../Hero")
@export var follow_speed := 6.0

var _target: Node3D
var pan_offset := Vector3.ZERO
var locked := true
var dragging := false
var drag_last := Vector2.ZERO

func _ready() -> void:
    _target = get_node_or_null(target_path) as Node3D
    var minimap = get_parent().get_node_or_null("Hud/Minimap") if get_parent() != null else null
    if minimap != null:
        minimap.gui_input.connect(_on_minimap_input)

func _on_minimap_input(event: InputEvent) -> void:
    var minimap = get_parent().get_node_or_null("Hud/Minimap")
    if minimap == null:
        return
    if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
        var local: Vector2 = event.position / minimap.size
        var world := Vector3(local.x * 120.0 - 60.0, 0, local.y * 120.0 - 60.0)
        if _target != null:
            pan_offset = world - Vector3(_target.global_position.x, 0, _target.global_position.z)
            locked = false

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo and event.physical_keycode == KEY_C:
        locked = not locked
        if locked:
            pan_offset = Vector3.ZERO
    elif event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_RIGHT:
        dragging = event.pressed
        drag_last = event.position
    elif event is InputEventMouseMotion and dragging:
        var motion := event as InputEventMouseMotion
        var sensitivity := 1.0
        if _target != null and _target.get("joystick_sensitivity") != null:
            sensitivity = float(_target.get("joystick_sensitivity"))
        pan_offset += Vector3(-motion.relative.x, 0, -motion.relative.y) * 0.06 * sensitivity
        pan_offset.x = clampf(pan_offset.x, -45.0, 45.0)
        pan_offset.z = clampf(pan_offset.z, -45.0, 45.0)
        locked = false

func _process(delta: float) -> void:
    if _target == null:
        return
    if locked:
        pan_offset = pan_offset.lerp(Vector3.ZERO, clampf(3.0 * delta, 0.0, 1.0))
    var goal := Vector3(_target.global_position.x, 0.0, _target.global_position.z) + pan_offset
    goal.x = clampf(goal.x, -58.0, 58.0)
    goal.z = clampf(goal.z, -58.0, 58.0)
    global_position = global_position.lerp(goal, clampf(follow_speed * delta, 0.0, 1.0))
`;

/**
 * Godot 2D prompt-only scaffold scripts. The structured 2D scene builder
 * only supports Node/Node2D/bodies/Area2D/CollisionShape2D/Polygon2D/
 * Line2D/Sprite2D/Camera2D/Marker2D — no Label/CanvasLayer — so the HUD is
 * created at runtime by the main script. (The previous 2D scaffold emitted
 * a Polygon2D without polygon points and a Label node, so every prompt-only
 * 2D Maker run failed at build_scene; OG-P1-003.)
 */
export const SCAFFOLD_2D_MAIN_GD = `extends Node2D
## 2D scaffold orchestrator: menu, pause, settings, save/load, runtime
## HUD (HP bar, coins, lives, timer), touch controls, win/lose result.
## Collect every coin, then reach the flag. WASD/arrows or touch move,
## Space/F or ATTACK button attacks, Esc/P pauses.

var player = null
var goal = null
var hud_label: Label = null
var hp_bar: ProgressBar = null
var total_coins := 0
var won := false
var lost := false
var started := false
var match_time := 0.0
var time_limit := 180.0
var volume_setting := 0.8
var career_wins := 0
var best_time := 0.0
var menu_layer: CanvasLayer = null
var result_layer: CanvasLayer = null
var pause_layer: CanvasLayer = null
var last_sfx := ""
var sfx_players: Array = []
var sfx_index := 0

const SAVE_PATH := "user://maker_2d_save.cfg"

func play_sfx(kind: String) -> void:
    last_sfx = kind
    if sfx_players.is_empty():
        for i in range(6):
            var player_node := AudioStreamPlayer.new()
            add_child(player_node)
            sfx_players.append(player_node)
    var frequency := 440.0
    var duration := 0.14
    match kind:
        "coin":
            frequency = 1180.0
        "attack":
            frequency = 240.0
        "hurt":
            frequency = 150.0
            duration = 0.2
        "enemy_down":
            frequency = 320.0
            duration = 0.25
        "victory":
            frequency = 784.0
            duration = 0.6
        "defeat":
            frequency = 98.0
            duration = 0.6
    var sample_rate := 22050
    var frames := int(sample_rate * duration)
    var data := PackedByteArray()
    data.resize(frames)
    for i in range(frames):
        var t := float(i) / float(sample_rate)
        var envelope := 1.0 - float(i) / float(frames)
        data[i] = int(clampf(128.0 + sin(TAU * frequency * t) * envelope * 85.0 * volume_setting, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var audio_player = sfx_players[sfx_index % sfx_players.size()]
    sfx_index += 1
    audio_player.stream = stream
    audio_player.play()

func _save_progress() -> void:
    var cfg := ConfigFile.new()
    cfg.set_value("settings", "volume", volume_setting)
    cfg.set_value("career", "wins", career_wins)
    cfg.set_value("career", "best_time", best_time)
    cfg.save(SAVE_PATH)

func _load_progress() -> void:
    var cfg := ConfigFile.new()
    if cfg.load(SAVE_PATH) != OK:
        return
    volume_setting = float(cfg.get_value("settings", "volume", volume_setting))
    career_wins = int(cfg.get_value("career", "wins", 0))
    best_time = float(cfg.get_value("career", "best_time", 0.0))

func _panel(layer: CanvasLayer, title: String) -> VBoxContainer:
    var panel := PanelContainer.new()
    panel.set_anchors_preset(Control.PRESET_CENTER)
    panel.position = Vector2(-300, -240)
    panel.size = Vector2(600, 480)
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.06, 0.1, 0.09, 0.95)
    style.corner_radius_top_left = 16
    style.corner_radius_top_right = 16
    style.corner_radius_bottom_left = 16
    style.corner_radius_bottom_right = 16
    style.content_margin_left = 24
    style.content_margin_right = 24
    style.content_margin_top = 20
    style.content_margin_bottom = 20
    panel.add_theme_stylebox_override("panel", style)
    layer.add_child(panel)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 10)
    panel.add_child(box)
    var title_label := Label.new()
    title_label.text = title
    title_label.add_theme_font_size_override("font_size", 34)
    box.add_child(title_label)
    return box

func _add_button(box: VBoxContainer, text: String, callable: Callable) -> void:
    var button := Button.new()
    button.text = text
    button.custom_minimum_size = Vector2(0, 48)
    button.add_theme_font_size_override("font_size", 20)
    button.pressed.connect(callable)
    box.add_child(button)

func _add_label(box: VBoxContainer, text: String) -> Label:
    var label := Label.new()
    label.text = text
    label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    label.add_theme_font_size_override("font_size", 18)
    box.add_child(label)
    return label

func _ready() -> void:
    _load_progress()
    player = get_node_or_null("Player")
    goal = get_node_or_null("Goal")
    total_coins = get_tree().get_nodes_in_group("coins2d").size()
    var layer := CanvasLayer.new()
    add_child(layer)
    hud_label = Label.new()
    hud_label.position = Vector2(24, 18)
    hud_label.add_theme_font_size_override("font_size", 26)
    layer.add_child(hud_label)
    hp_bar = ProgressBar.new()
    hp_bar.position = Vector2(24, 58)
    hp_bar.size = Vector2(280, 20)
    hp_bar.show_percentage = false
    layer.add_child(hp_bar)
    _build_touch_controls(layer)
    menu_layer = CanvasLayer.new()
    menu_layer.layer = 10
    add_child(menu_layer)
    var box := _panel(menu_layer, "2D ADVENTURE")
    _add_label(box, "Kumpulkan semua koin, lawan musuh, capai bendera sebelum waktu habis. Nyawa 3. Menang tersimpan: %d%s" % [career_wins, ("  Waktu terbaik %.0fs" % best_time) if best_time > 0.0 else ""])
    _add_button(box, "▶  MULAI", func() -> void: start_game())
    _add_button(box, "Volume +/-", func() -> void:
        volume_setting = 0.4 if volume_setting > 0.7 else (1.0 if volume_setting > 0.5 else 0.8)
        AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
        _save_progress())
    _add_label(box, "Kontrol: WASD/panah atau tombol sentuh, Space/ATTACK serang, Esc pause.")
    pause_layer = CanvasLayer.new()
    pause_layer.layer = 11
    pause_layer.process_mode = Node.PROCESS_MODE_ALWAYS
    pause_layer.visible = false
    add_child(pause_layer)
    var pause_box := _panel(pause_layer, "PAUSE")
    _add_button(pause_box, "Lanjut", func() -> void: set_paused(false))
    _add_button(pause_box, "Restart", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    _add_button(pause_box, "Menu utama", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
    var args := OS.get_cmdline_user_args()
    if "--maker-autostart" in args:
        start_game()
    print("Maker 2D scaffold ready. Menu shown; collect coins, reach the flag.")

func _build_touch_controls(layer: CanvasLayer) -> void:
    var directions := [["◀", Vector2(-1, 0), Vector2(24, -170)], ["▶", Vector2(1, 0), Vector2(190, -170)], ["▲", Vector2(0, -1), Vector2(107, -253)], ["▼", Vector2(0, 1), Vector2(107, -87)]]
    for entry in directions:
        var button := Button.new()
        button.text = entry[0]
        button.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
        button.position = entry[2]
        button.size = Vector2(76, 76)
        button.add_theme_font_size_override("font_size", 26)
        var dir: Vector2 = entry[1]
        button.button_down.connect(func() -> void:
            if player != null:
                player.set("touch_direction", dir))
        button.button_up.connect(func() -> void:
            if player != null:
                player.set("touch_direction", Vector2.ZERO))
        layer.add_child(button)
    var attack := Button.new()
    attack.text = "ATTACK"
    attack.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
    attack.position = Vector2(-176, -176)
    attack.size = Vector2(152, 152)
    attack.add_theme_font_size_override("font_size", 22)
    attack.pressed.connect(func() -> void:
        if player != null:
            player.call("_attack"))
    layer.add_child(attack)
    var pause_button := Button.new()
    pause_button.text = "II"
    pause_button.set_anchors_preset(Control.PRESET_TOP_RIGHT)
    pause_button.position = Vector2(-76, 14)
    pause_button.size = Vector2(60, 48)
    pause_button.pressed.connect(func() -> void: set_paused(true))
    layer.add_child(pause_button)

func start_game() -> void:
    started = true
    if menu_layer != null:
        menu_layer.visible = false
    if player != null:
        player.set("started", true)
    play_sfx("coin")

func set_paused(value: bool) -> void:
    get_tree().paused = value
    if pause_layer != null:
        pause_layer.visible = value

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        if event.physical_keycode in [KEY_ESCAPE, KEY_P] and started and not won and not lost:
            set_paused(not get_tree().paused)

func on_player_defeated() -> void:
    play_sfx("hurt")
    if player != null and int(player.get("lives")) <= 0 and not lost:
        lost = true
        play_sfx("defeat")
        _show_result(false)

func _show_result(victory: bool) -> void:
    if result_layer != null:
        return
    if victory:
        career_wins += 1
        if best_time <= 0.0 or match_time < best_time:
            best_time = match_time
        _save_progress()
    result_layer = CanvasLayer.new()
    result_layer.layer = 12
    add_child(result_layer)
    var box := _panel(result_layer, "YOU WIN!" if victory else "GAME OVER")
    _add_label(box, "Koin %d/%d   Waktu %.0fs   Nyawa %d   Total menang %d" % [
        int(player.get("coins")), total_coins, match_time, int(player.get("lives")), career_wins])
    _add_button(box, "Main lagi", func() -> void: get_tree().reload_current_scene())
    _add_button(box, "Menu utama", func() -> void: get_tree().reload_current_scene())

func _process(delta: float) -> void:
    if player == null or hud_label == null:
        return
    if started and not won and not lost:
        match_time += delta
        if match_time >= time_limit:
            lost = true
            play_sfx("defeat")
            _show_result(false)
    var coins := int(player.get("coins"))
    hp_bar.max_value = float(player.get("max_health"))
    hp_bar.value = float(player.get("health"))
    if won:
        hud_label.text = "YOU WIN! Coins %d/%d" % [coins, total_coins]
        return
    if lost:
        hud_label.text = "GAME OVER  Coins %d/%d" % [coins, total_coins]
        return
    hud_label.text = "HP %d  Lives %d  Coins %d/%d  Time %ds  %s" % [
        int(player.get("health")), int(player.get("lives")), coins, total_coins,
        int(maxf(time_limit - match_time, 0.0)),
        "Reach the flag!" if coins >= total_coins else "Collect every coin, then reach the flag."]
    if started and goal != null and coins >= total_coins:
        var visual = goal.get_node_or_null("Visual")
        if visual != null:
            visual.color = Color(0.2, 0.95, 0.4)
        if player.global_position.distance_to(goal.global_position) < 70.0:
            won = true
            play_sfx("victory")
            _show_result(true)
`;

export const SCAFFOLD_2D_PLAYER_GD = `extends CharacterBody2D
## Player: WASD/arrows or touch buttons move, Space/F or ATTACK button
## attacks the nearest enemy. Collects coins, takes contact damage with
## brief invulnerability, loses a life and respawns when defeated.

const SPEED := 330.0

var max_health := 100.0
var health := 100.0
var coins := 0
var lives := 3
var damage := 36.0
var attack_range := 100.0
var attack_cooldown_left := 0.0
var invulnerable_left := 0.0
var spawn_position := Vector2.ZERO
var touch_direction := Vector2.ZERO
var started := false
var facing := 1.0

func _ready() -> void:
    add_to_group("player2d")
    spawn_position = global_position

func is_alive() -> bool:
    return health > 0.0 and lives > 0

func gain_coin() -> void:
    coins += 1
    var parent = get_parent()
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", "coin")

func take_damage(amount: float) -> void:
    if invulnerable_left > 0.0 or lives <= 0:
        return
    health -= amount
    invulnerable_left = 0.6
    var parent = get_parent()
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", "hurt")
    if health <= 0.0:
        lives -= 1
        health = max_health
        global_position = spawn_position
        invulnerable_left = 1.5
        print("Player defeated; lives left ", lives)
        if parent != null and parent.has_method("on_player_defeated"):
            parent.call("on_player_defeated")

func heal(amount: float) -> void:
    health = minf(max_health, health + amount)

func _attack() -> void:
    if not started or attack_cooldown_left > 0.0:
        return
    var best = null
    var best_distance := attack_range
    for enemy in get_tree().get_nodes_in_group("enemies2d"):
        var distance := global_position.distance_to(enemy.global_position)
        if distance <= best_distance:
            best_distance = distance
            best = enemy
    attack_cooldown_left = 0.45
    var parent = get_parent()
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", "attack")
    if best != null:
        best.call("take_damage", damage)

func _physics_process(delta: float) -> void:
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    invulnerable_left = maxf(0.0, invulnerable_left - delta)
    var visual = get_node_or_null("Visual")
    if visual != null:
        visual.modulate.a = 0.45 if invulnerable_left > 0.0 and int(invulnerable_left * 12.0) % 2 == 0 else 1.0
    if not started or lives <= 0:
        velocity = Vector2.ZERO
        return
    var direction := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
    if touch_direction.length() > 0.1:
        direction = touch_direction
    velocity = direction * SPEED
    move_and_slide()
    global_position.x = clampf(global_position.x, 40.0, 1240.0)
    global_position.y = clampf(global_position.y, 40.0, 680.0)
    if absf(direction.x) > 0.1:
        facing = signf(direction.x)
        if visual != null:
            visual.scale.x = facing
    if Input.is_physical_key_pressed(KEY_SPACE) or Input.is_physical_key_pressed(KEY_F):
        _attack()
`;

export const SCAFFOLD_2D_ENEMY_GD = `extends CharacterBody2D
## Enemy: patrols, chases the player when close, deals contact damage
## on a cooldown, flashes when hit, drops a heart sometimes, and shows
## an HP label. Defeated by player attacks.

var max_health := 72.0
var health := 72.0
var damage := 13.0
var patrol_speed := 95.0
var chase_speed := 155.0
var spawn_position := Vector2.ZERO
var patrol_direction := 1.0
var damage_cooldown_left := 0.0
var flash_left := 0.0
var hp_label: Label = null

func _ready() -> void:
    add_to_group("enemies2d")
    spawn_position = global_position
    hp_label = Label.new()
    hp_label.position = Vector2(-24, -52)
    hp_label.add_theme_font_size_override("font_size", 16)
    add_child(hp_label)
    _update_hp()

func _update_hp() -> void:
    if hp_label != null:
        hp_label.text = "%d/%d" % [int(maxf(health, 0.0)), int(max_health)]

func is_alive() -> bool:
    return health > 0.0

func take_damage(amount: float) -> void:
    health -= amount
    flash_left = 0.15
    _update_hp()
    if health <= 0.0:
        var parent = get_parent()
        if parent != null and parent.has_method("play_sfx"):
            parent.call("play_sfx", "enemy_down")
        queue_free()

func _physics_process(delta: float) -> void:
    damage_cooldown_left = maxf(0.0, damage_cooldown_left - delta)
    flash_left = maxf(0.0, flash_left - delta)
    var visual = get_node_or_null("Visual")
    if visual != null:
        visual.modulate = Color(1.6, 1.6, 1.6) if flash_left > 0.0 else Color.WHITE
    var players := get_tree().get_nodes_in_group("player2d")
    var player = players[0] if players.size() > 0 else null
    if player != null and bool(player.get("started")) and global_position.distance_to(player.global_position) < 250.0:
        var to_player: Vector2 = player.global_position - global_position
        if to_player.length() > 48.0:
            velocity = to_player.normalized() * chase_speed
        else:
            velocity = Vector2.ZERO
            if damage_cooldown_left <= 0.0:
                damage_cooldown_left = 0.85
                player.call("take_damage", damage)
    else:
        if absf(global_position.x - spawn_position.x) > 130.0:
            patrol_direction = -signf(global_position.x - spawn_position.x)
        velocity = Vector2(patrol_direction * patrol_speed, 0.0)
    move_and_slide()
    global_position.y = spawn_position.y
`;

export const SCAFFOLD_2D_COIN_GD = `extends Area2D
## Collectible coin: spins in place and is collected on player contact.

func _ready() -> void:
    add_to_group("coins2d")
    body_entered.connect(_on_body_entered)

func _process(delta: float) -> void:
    rotation += 2.4 * delta

func _on_body_entered(body: Node2D) -> void:
    if body.is_in_group("player2d"):
        body.call("gain_coin")
        queue_free()
`;

export const SCAFFOLD_MINIMAP_GD = `extends Panel
## Live minimap: arena lanes plus one dot per combat unit (blue ally,
## red enemy, purple neutral, white hero; squares are turrets/bases).

func _process(_delta: float) -> void:
    queue_redraw()

func _map(world_position: Vector3) -> Vector2:
    var normalized := Vector2(
        clampf((world_position.x + 60.0) / 120.0, 0.0, 1.0),
        clampf((world_position.z + 60.0) / 120.0, 0.0, 1.0))
    return normalized * size

func _draw() -> void:
    draw_rect(Rect2(Vector2.ZERO, size), Color(0.05, 0.09, 0.07, 0.85), true)
    draw_rect(Rect2(Vector2.ZERO, size), Color(0.7, 0.75, 0.7, 0.9), false, 2.0)
    var lane_color := Color(0.55, 0.5, 0.42, 0.8)
    draw_line(_map(Vector3(-52, 0, 52)), _map(Vector3(52, 0, -52)), lane_color, 3.0)
    draw_line(_map(Vector3(-52, 0, -52)), _map(Vector3(52, 0, -52)), lane_color, 3.0)
    draw_line(_map(Vector3(-52, 0, 52)), _map(Vector3(52, 0, 52)), lane_color, 3.0)
    draw_line(_map(Vector3(-52, 0, -52)), _map(Vector3(-52, 0, 52)), lane_color, 3.0)
    draw_line(_map(Vector3(52, 0, -52)), _map(Vector3(52, 0, 52)), lane_color, 3.0)
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if not bool(unit.call("is_alive")):
            continue
        var team := int(unit.get("team"))
        var color := Color(0.3, 0.6, 1.0) if team == 0 else (Color(1.0, 0.35, 0.3) if team == 1 else Color(0.65, 0.4, 0.95))
        var kind := String(unit.get("unit_kind"))
        var point := _map(unit.global_position)
        if kind == "hero":
            draw_circle(point, 5.0, Color.WHITE)
            draw_circle(point, 3.5, color)
        elif kind == "turret" or kind == "base":
            draw_rect(Rect2(point - Vector2(3, 3), Vector2(6, 6)), color, true)
        else:
            draw_circle(point, 3.0, color)
`;

export const SCAFFOLD_ORB_GD = `extends Area3D
## Collectible orb for the explorer scaffold: spins, bobs, and is
## collected when the hero touches it.

var collected := false
var base_y := 1.4
var time := 0.0

func _ready() -> void:
    add_to_group("orbs")
    # The hero body lives on collision layer 2; the Area3D default mask
    # (layer 1) would never see it enter.
    collision_mask = 2
    base_y = global_position.y
    body_entered.connect(_on_body_entered)

func _process(delta: float) -> void:
    time += delta
    rotate_y(2.2 * delta)
    global_position.y = base_y + sin(time * 2.4) * 0.25

func _on_body_entered(body: Node3D) -> void:
    if collected:
        return
    if body.name == "Hero":
        collected = true
        var parent = get_parent()
        if parent != null and parent.has_method("on_orb_collected"):
            parent.call("on_orb_collected", self)
        queue_free()
`;

export const SCAFFOLD_EXPLORER_MAIN_GD = `extends Node3D
## Explorer scaffold: menu, pause, settings, save/load, timer, HUD,
## collect every orb then reach the beacon. WASD/touch-drag move,
## Space/Ctrl or JUMP jumps, Esc/P pauses. Win/lose result + restart.

var hero = null
var beacon = null
var objective_label = null
var health_bar = null
var health_label = null
var total_orbs := 0
var collected_orbs := 0
var won := false
var lost := false
var started := false
var match_time := 0.0
var time_limit := 240.0
var volume_setting := 0.8
var career_wins := 0
var best_time := 0.0
var menu_layer: CanvasLayer = null
var pause_layer: CanvasLayer = null
var result_layer: CanvasLayer = null
var last_sfx := ""
var sfx_players: Array = []
var sfx_index := 0

const SAVE_PATH := "user://maker_explorer_save.cfg"

func play_sfx(kind: String) -> void:
    last_sfx = kind
    if sfx_players.is_empty():
        for i in range(5):
            var player := AudioStreamPlayer.new()
            add_child(player)
            sfx_players.append(player)
    var frequency := 880.0
    var duration := 0.18
    match kind:
        "victory":
            frequency = 784.0
            duration = 0.6
        "defeat":
            frequency = 98.0
            duration = 0.6
        "jump":
            frequency = 520.0
    var sample_rate := 22050
    var frames := int(sample_rate * duration)
    var data := PackedByteArray()
    data.resize(frames)
    for i in range(frames):
        var t := float(i) / float(sample_rate)
        var envelope := 1.0 - float(i) / float(frames)
        data[i] = int(clampf(128.0 + sin(TAU * frequency * t) * envelope * 85.0 * volume_setting, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var audio_player = sfx_players[sfx_index % sfx_players.size()]
    sfx_index += 1
    audio_player.stream = stream
    audio_player.play()

func spawn_damage_number(_pos: Vector3, _amount: float, _type: String, _team: int) -> void:
    pass

func spawn_hit_vfx(_pos: Vector3, _type: String) -> void:
    pass

func spawn_skill_vfx(world_pos: Vector3, radius: float, color: Color) -> void:
    var node := MeshInstance3D.new()
    var mesh := SphereMesh.new()
    mesh.radius = radius * 0.4
    mesh.height = radius * 0.8
    node.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = color
    material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
    material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    node.material_override = material
    node.global_position = world_pos + Vector3(0, 1, 0)
    add_child(node)
    var tween := create_tween()
    tween.tween_property(node, "scale", Vector3(2.2, 1.2, 2.2), 0.45)
    tween.tween_callback(node.queue_free)

func _save_progress() -> void:
    var cfg := ConfigFile.new()
    cfg.set_value("settings", "volume", volume_setting)
    cfg.set_value("career", "wins", career_wins)
    cfg.set_value("career", "best_time", best_time)
    cfg.save(SAVE_PATH)

func _load_progress() -> void:
    var cfg := ConfigFile.new()
    if cfg.load(SAVE_PATH) != OK:
        return
    volume_setting = float(cfg.get_value("settings", "volume", volume_setting))
    career_wins = int(cfg.get_value("career", "wins", 0))
    best_time = float(cfg.get_value("career", "best_time", 0.0))

func _panel(layer: CanvasLayer, title: String) -> VBoxContainer:
    var panel := PanelContainer.new()
    panel.set_anchors_preset(Control.PRESET_CENTER)
    panel.position = Vector2(-300, -240)
    panel.size = Vector2(600, 480)
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.05, 0.1, 0.09, 0.95)
    style.corner_radius_top_left = 16
    style.corner_radius_top_right = 16
    style.corner_radius_bottom_left = 16
    style.corner_radius_bottom_right = 16
    style.content_margin_left = 24
    style.content_margin_right = 24
    style.content_margin_top = 20
    style.content_margin_bottom = 20
    panel.add_theme_stylebox_override("panel", style)
    layer.add_child(panel)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 10)
    panel.add_child(box)
    var title_label := Label.new()
    title_label.text = title
    title_label.add_theme_font_size_override("font_size", 34)
    box.add_child(title_label)
    return box

func _add_button(box: VBoxContainer, text: String, callable: Callable) -> void:
    var button := Button.new()
    button.text = text
    button.custom_minimum_size = Vector2(0, 48)
    button.add_theme_font_size_override("font_size", 20)
    button.pressed.connect(callable)
    box.add_child(button)

func _add_label(box: VBoxContainer, text: String) -> void:
    var label := Label.new()
    label.text = text
    label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    label.add_theme_font_size_override("font_size", 18)
    box.add_child(label)

func _ready() -> void:
    _load_progress()
    hero = get_node_or_null("Hero")
    beacon = get_node_or_null("Beacon")
    objective_label = get_node_or_null("Hud/ObjectiveLabel")
    health_bar = get_node_or_null("Hud/HealthBar")
    health_label = get_node_or_null("Hud/HealthLabel")
    total_orbs = get_tree().get_nodes_in_group("orbs").size()
    var jump_button = get_node_or_null("Hud/JumpButton")
    if jump_button != null and hero != null:
        jump_button.pressed.connect(func() -> void:
            hero.call("_jump")
            play_sfx("jump"))
    var hud = get_node_or_null("Hud")
    if hud != null:
        var pause_button := Button.new()
        pause_button.text = "II"
        pause_button.set_anchors_preset(Control.PRESET_TOP_RIGHT)
        pause_button.position = Vector2(-76, 14)
        pause_button.size = Vector2(60, 48)
        pause_button.pressed.connect(func() -> void: set_paused(true))
        hud.add_child(pause_button)
    menu_layer = CanvasLayer.new()
    menu_layer.layer = 10
    add_child(menu_layer)
    var box := _panel(menu_layer, "EXPLORER")
    _add_label(box, "Kumpulkan semua orb lalu capai beacon sebelum waktu habis. Menang tersimpan: %d%s" % [career_wins, ("  Waktu terbaik %.0fs" % best_time) if best_time > 0.0 else ""])
    _add_button(box, "▶  MULAI", func() -> void: start_game())
    _add_button(box, "Volume +/-", func() -> void:
        volume_setting = 0.4 if volume_setting > 0.7 else (1.0 if volume_setting > 0.5 else 0.8)
        AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
        _save_progress())
    _add_label(box, "Kontrol: drag kiri/WASD gerak, JUMP lompat, Esc pause.")
    pause_layer = CanvasLayer.new()
    pause_layer.layer = 11
    pause_layer.process_mode = Node.PROCESS_MODE_ALWAYS
    pause_layer.visible = false
    add_child(pause_layer)
    var pause_box := _panel(pause_layer, "PAUSE")
    _add_button(pause_box, "Lanjut", func() -> void: set_paused(false))
    _add_button(pause_box, "Restart", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    _add_button(pause_box, "Menu utama", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
    _update_objective()
    if "--maker-autostart" in OS.get_cmdline_user_args():
        start_game()
    print("Maker explorer scaffold ready. Menu shown; collect orbs, reach beacon.")

func start_game() -> void:
    started = true
    if menu_layer != null:
        menu_layer.visible = false
    if hero != null:
        hero.set("match_started", true)
    play_sfx("orb")

func set_paused(value: bool) -> void:
    get_tree().paused = value
    if pause_layer != null:
        pause_layer.visible = value

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        if event.physical_keycode in [KEY_ESCAPE, KEY_P] and started and not won and not lost:
            set_paused(not get_tree().paused)

func on_orb_collected(orb) -> void:
    collected_orbs += 1
    play_sfx("orb")
    if orb != null and is_instance_valid(orb):
        spawn_skill_vfx(orb.global_position, 3.0, Color(1.0, 0.85, 0.25, 0.65))
    _update_objective()

func _update_objective() -> void:
    if objective_label == null:
        return
    if won:
        objective_label.text = "YOU WIN! Orbs %d/%d  Time %.0fs" % [collected_orbs, total_orbs, match_time]
    elif lost:
        objective_label.text = "TIME UP. Orbs %d/%d" % [collected_orbs, total_orbs]
    elif collected_orbs >= total_orbs:
        objective_label.text = "All orbs collected (%d/%d). Reach the beacon!  %ds" % [collected_orbs, total_orbs, int(maxf(time_limit - match_time, 0.0))]
    else:
        objective_label.text = "Objective: collect the orbs (%d/%d), then reach the beacon.  %ds" % [collected_orbs, total_orbs, int(maxf(time_limit - match_time, 0.0))]

func _show_result(victory: bool) -> void:
    if result_layer != null:
        return
    if victory:
        career_wins += 1
        if best_time <= 0.0 or match_time < best_time:
            best_time = match_time
        _save_progress()
    result_layer = CanvasLayer.new()
    result_layer.layer = 12
    add_child(result_layer)
    var box := _panel(result_layer, "YOU WIN!" if victory else "TIME UP")
    _add_label(box, "Orb %d/%d   Waktu %.0fs   Total menang %d" % [collected_orbs, total_orbs, match_time, career_wins])
    _add_button(box, "Main lagi", func() -> void: get_tree().reload_current_scene())
    _add_button(box, "Menu utama", func() -> void: get_tree().reload_current_scene())

func _process(delta: float) -> void:
    if hero != null and is_instance_valid(hero):
        if health_bar != null:
            health_bar.max_value = hero.get("max_health")
            health_bar.value = hero.get("health")
        if health_label != null:
            health_label.text = "HP %d/%d" % [int(hero.get("health")), int(hero.get("max_health"))]
    if not started or won or lost:
        return
    match_time += delta
    _update_objective()
    if match_time >= time_limit:
        lost = true
        play_sfx("defeat")
        _show_result(false)
        return
    if hero == null or beacon == null:
        return
    if collected_orbs >= total_orbs and hero.global_position.distance_to(beacon.global_position) < 5.0:
        won = true
        play_sfx("victory")
        _update_objective()
        _show_result(true)
        print("Explorer goal reached: victory")
`;

/**
 * Procedural skeletal rig for scaffold combat units (hero, bots,
 * minions, jungle). Built at runtime by each unit's _ready so the
 * authored scene stays inside the 200-node builder cap: a real
 * Skeleton3D (hips/spine/head, upper+forearm, upper+lower leg),
 * BoneAttachment3D body-part meshes, and an AnimationPlayer whose
 * AnimationLibrary (idle/run/attack/skill/death) is authored in code
 * with bone rotation/position tracks. Locomotion follows the parent
 * body's horizontal velocity; death follows its alive flag and
 * respawn returns to idle. One-shot attack/skill come from
 * play_action() calls in the unit scripts.
 */
export const SCAFFOLD_UNIT_RIG_GD = `extends Node3D
## Procedural skeletal animation rig: Skeleton3D bones, BoneAttachment3D
## body parts, and a code-authored AnimationLibrary (idle, run, attack,
## skill, death). build(scale) is called by the owning unit in _ready.

var skeleton: Skeleton3D = null
var player: AnimationPlayer = null
var attachments := {}
var action := ""
var dead := false
var built := false

# Bone table: name, parent bone ("" for root), rest offset from parent.
const BONES := [
    ["hips", "", Vector3(0, 0.85, 0)],
    ["spine", "hips", Vector3(0, 0.35, 0)],
    ["head", "spine", Vector3(0, 0.42, 0)],
    ["upper_arm_l", "spine", Vector3(0.45, 0.28, 0)],
    ["forearm_l", "upper_arm_l", Vector3(0, -0.36, 0)],
    ["upper_arm_r", "spine", Vector3(-0.45, 0.28, 0)],
    ["forearm_r", "upper_arm_r", Vector3(0, -0.36, 0)],
    ["upper_leg_l", "hips", Vector3(0.2, -0.05, 0)],
    ["lower_leg_l", "upper_leg_l", Vector3(0, -0.4, 0)],
    ["upper_leg_r", "hips", Vector3(-0.2, -0.05, 0)],
    ["lower_leg_r", "upper_leg_r", Vector3(0, -0.4, 0)],
]

func build(rig_scale: float) -> void:
    if built:
        return
    built = true
    scale = Vector3.ONE * rig_scale
    var primary := _unit_color()
    var dark := primary.darkened(0.4)
    var light := primary.lightened(0.35)
    skeleton = Skeleton3D.new()
    skeleton.name = "Skeleton3D"
    add_child(skeleton)
    for entry in BONES:
        skeleton.add_bone(entry[0])
    for entry in BONES:
        var index := skeleton.find_bone(entry[0])
        if entry[1] != "":
            skeleton.set_bone_parent(index, skeleton.find_bone(entry[1]))
        skeleton.set_bone_rest(index, Transform3D(Basis.IDENTITY, entry[2]))
    skeleton.reset_bone_poses()
    for entry in BONES:
        var attachment := BoneAttachment3D.new()
        attachment.name = "Attach_" + entry[0]
        skeleton.add_child(attachment)
        attachment.bone_name = entry[0]
        attachments[entry[0]] = attachment
    _part("hips", _box(Vector3(0.52, 0.34, 0.34)), dark, Vector3.ZERO)
    _part("spine", _capsule(0.33, 0.82), primary, Vector3(0, 0.16, 0))
    _part("spine", _box(Vector3(0.56, 0.2, 0.4)), light, Vector3(0, 0.34, 0))
    _part("head", _sphere(0.3), light, Vector3(0, 0.06, 0))
    _part("head", _box(Vector3(0.38, 0.13, 0.12)), Color(0.08, 0.1, 0.14), Vector3(0, 0.1, -0.25))
    for side in ["l", "r"]:
        _part("upper_arm_" + side, _capsule(0.14, 0.44), primary, Vector3(0, -0.18, 0))
        _part("forearm_" + side, _capsule(0.11, 0.42), dark, Vector3(0, -0.18, 0))
        _part("forearm_" + side, _sphere(0.13), light, Vector3(0, -0.4, 0))
        _part("upper_leg_" + side, _capsule(0.17, 0.5), dark, Vector3(0, -0.2, 0))
        _part("lower_leg_" + side, _capsule(0.13, 0.48), primary, Vector3(0, -0.2, 0))
        _part("lower_leg_" + side, _box(Vector3(0.2, 0.1, 0.36)), Color(0.1, 0.1, 0.12), Vector3(0, -0.42, -0.07))
    _adopt_weapon()
    player = AnimationPlayer.new()
    player.name = "AnimationPlayer"
    add_child(player)
    var library := AnimationLibrary.new()
    library.add_animation("idle", _idle_animation())
    library.add_animation("run", _run_animation())
    library.add_animation("attack", _attack_animation())
    library.add_animation("skill", _skill_animation())
    library.add_animation("death", _death_animation())
    player.add_animation_library("", library)
    player.animation_finished.connect(_on_animation_finished)
    player.play("idle")

func _unit_color() -> Color:
    var unit = get_parent()
    if unit != null:
        var visual = unit.get_node_or_null("Visual")
        if visual != null:
            var material = visual.get("material_override")
            if material == null and visual.has_method("get_surface_override_material"):
                material = visual.call("get_surface_override_material", 0)
            if material != null and material.get("albedo_color") != null:
                visual.visible = false
                return material.get("albedo_color")
            visual.visible = false
    return Color(0.3, 0.6, 1.0)

func _adopt_weapon() -> void:
    # The hero scene weapon becomes a real forearm attachment so it
    # follows the attack swing instead of floating beside the capsule.
    var unit = get_parent()
    if unit == null:
        return
    var weapon = unit.get_node_or_null("Weapon")
    if weapon == null:
        return
    unit.remove_child(weapon)
    attachments["forearm_r"].add_child(weapon)
    weapon.position = Vector3(0, -0.42, -0.05)
    weapon.rotation = Vector3(0.9, 0, -0.2)

func _material(color: Color) -> StandardMaterial3D:
    var material := StandardMaterial3D.new()
    material.albedo_color = color
    material.roughness = 0.65
    return material

func _box(size: Vector3) -> BoxMesh:
    var mesh := BoxMesh.new()
    mesh.size = size
    return mesh

func _capsule(radius: float, height: float) -> CapsuleMesh:
    var mesh := CapsuleMesh.new()
    mesh.radius = radius
    mesh.height = height
    return mesh

func _sphere(radius: float) -> SphereMesh:
    var mesh := SphereMesh.new()
    mesh.radius = radius
    mesh.height = radius * 2.0
    return mesh

func _part(bone: String, mesh: Mesh, color: Color, offset: Vector3) -> void:
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    instance.material_override = _material(color)
    instance.position = offset
    attachments[bone].add_child(instance)

# Animation authoring: tracks maps bone name to rotation keys
# [time, euler Vector3] and optional position keys [time, Vector3].
# Bone track paths use the Skeleton3D:bone form Godot itself writes.
func _make_animation(length: float, loop: bool, tracks: Dictionary) -> Animation:
    var animation := Animation.new()
    animation.length = length
    animation.loop_mode = Animation.LOOP_LINEAR if loop else Animation.LOOP_NONE
    for bone in tracks.keys():
        var spec: Dictionary = tracks[bone]
        if spec.has("rot"):
            var track := animation.add_track(Animation.TYPE_ROTATION_3D)
            animation.track_set_path(track, NodePath("Skeleton3D:" + bone))
            for key in spec["rot"]:
                animation.rotation_track_insert_key(track, key[0], Quaternion.from_euler(key[1]))
        if spec.has("pos"):
            var track := animation.add_track(Animation.TYPE_POSITION_3D)
            animation.track_set_path(track, NodePath("Skeleton3D:" + bone))
            for key in spec["pos"]:
                animation.position_track_insert_key(track, key[0], key[1])
    return animation

func _idle_animation() -> Animation:
    return _make_animation(2.0, true, {
        "hips": {"pos": [[0.0, Vector3(0, 0.85, 0)], [1.0, Vector3(0, 0.87, 0)], [2.0, Vector3(0, 0.85, 0)]]},
        "spine": {"rot": [[0.0, Vector3(0.03, 0, 0)], [1.0, Vector3(0.06, 0.04, 0)], [2.0, Vector3(0.03, 0, 0)]]},
        "head": {"rot": [[0.0, Vector3(0, -0.12, 0)], [1.0, Vector3(0, 0.12, 0)], [2.0, Vector3(0, -0.12, 0)]]},
        "upper_arm_l": {"rot": [[0.0, Vector3(0, 0, 0.08)], [1.0, Vector3(0.06, 0, 0.13)], [2.0, Vector3(0, 0, 0.08)]]},
        "upper_arm_r": {"rot": [[0.0, Vector3(0, 0, -0.08)], [1.0, Vector3(-0.06, 0, -0.13)], [2.0, Vector3(0, 0, -0.08)]]},
        "forearm_l": {"rot": [[0.0, Vector3(0.18, 0, 0)], [2.0, Vector3(0.18, 0, 0)]]},
        "forearm_r": {"rot": [[0.0, Vector3(0.18, 0, 0)], [2.0, Vector3(0.18, 0, 0)]]},
        "upper_leg_l": {"rot": [[0.0, Vector3.ZERO], [2.0, Vector3.ZERO]]},
        "upper_leg_r": {"rot": [[0.0, Vector3.ZERO], [2.0, Vector3.ZERO]]},
        "lower_leg_l": {"rot": [[0.0, Vector3(-0.06, 0, 0)], [2.0, Vector3(-0.06, 0, 0)]]},
        "lower_leg_r": {"rot": [[0.0, Vector3(-0.06, 0, 0)], [2.0, Vector3(-0.06, 0, 0)]]},
    })

func _run_animation() -> Animation:
    return _make_animation(0.6, true, {
        "hips": {"pos": [[0.0, Vector3(0, 0.88, 0)], [0.15, Vector3(0, 0.82, 0)], [0.3, Vector3(0, 0.88, 0)], [0.45, Vector3(0, 0.82, 0)], [0.6, Vector3(0, 0.88, 0)]]},
        "spine": {"rot": [[0.0, Vector3(0.14, 0.1, 0)], [0.3, Vector3(0.14, -0.1, 0)], [0.6, Vector3(0.14, 0.1, 0)]]},
        "upper_leg_l": {"rot": [[0.0, Vector3(0.8, 0, 0)], [0.3, Vector3(-0.7, 0, 0)], [0.6, Vector3(0.8, 0, 0)]]},
        "upper_leg_r": {"rot": [[0.0, Vector3(-0.7, 0, 0)], [0.3, Vector3(0.8, 0, 0)], [0.6, Vector3(-0.7, 0, 0)]]},
        "lower_leg_l": {"rot": [[0.0, Vector3(-0.25, 0, 0)], [0.15, Vector3(-1.0, 0, 0)], [0.3, Vector3(-0.15, 0, 0)], [0.45, Vector3(-0.5, 0, 0)], [0.6, Vector3(-0.25, 0, 0)]]},
        "lower_leg_r": {"rot": [[0.0, Vector3(-0.15, 0, 0)], [0.15, Vector3(-0.5, 0, 0)], [0.3, Vector3(-0.25, 0, 0)], [0.45, Vector3(-1.0, 0, 0)], [0.6, Vector3(-0.15, 0, 0)]]},
        "upper_arm_l": {"rot": [[0.0, Vector3(-0.75, 0, 0.1)], [0.3, Vector3(0.75, 0, 0.1)], [0.6, Vector3(-0.75, 0, 0.1)]]},
        "upper_arm_r": {"rot": [[0.0, Vector3(0.75, 0, -0.1)], [0.3, Vector3(-0.75, 0, -0.1)], [0.6, Vector3(0.75, 0, -0.1)]]},
        "forearm_l": {"rot": [[0.0, Vector3(0.7, 0, 0)], [0.6, Vector3(0.7, 0, 0)]]},
        "forearm_r": {"rot": [[0.0, Vector3(0.7, 0, 0)], [0.6, Vector3(0.7, 0, 0)]]},
    })

func _attack_animation() -> Animation:
    return _make_animation(0.45, false, {
        "spine": {"rot": [[0.0, Vector3(0.05, 0, 0)], [0.15, Vector3(-0.08, -0.35, 0)], [0.3, Vector3(0.22, 0.4, 0)], [0.45, Vector3(0.05, 0, 0)]]},
        "upper_arm_r": {"rot": [[0.0, Vector3(0, 0, -0.08)], [0.15, Vector3(-2.5, 0, -0.3)], [0.3, Vector3(1.25, 0, 0.15)], [0.45, Vector3(0, 0, -0.08)]]},
        "forearm_r": {"rot": [[0.0, Vector3(0.18, 0, 0)], [0.15, Vector3(-0.7, 0, 0)], [0.3, Vector3(0.25, 0, 0)], [0.45, Vector3(0.18, 0, 0)]]},
        "upper_arm_l": {"rot": [[0.0, Vector3(0, 0, 0.08)], [0.3, Vector3(-0.5, 0, 0.35)], [0.45, Vector3(0, 0, 0.08)]]},
        "hips": {"pos": [[0.0, Vector3(0, 0.85, 0)], [0.3, Vector3(0, 0.8, -0.12)], [0.45, Vector3(0, 0.85, 0)]]},
    })

func _skill_animation() -> Animation:
    return _make_animation(0.7, false, {
        "hips": {"pos": [[0.0, Vector3(0, 0.85, 0)], [0.25, Vector3(0, 0.72, 0)], [0.45, Vector3(0, 1.02, 0)], [0.7, Vector3(0, 0.85, 0)]]},
        "spine": {"rot": [[0.0, Vector3(0.03, 0, 0)], [0.25, Vector3(0.3, 0, 0)], [0.45, Vector3(-0.22, 0, 0)], [0.7, Vector3(0.03, 0, 0)]]},
        "head": {"rot": [[0.0, Vector3(0, 0, 0)], [0.45, Vector3(-0.3, 0, 0)], [0.7, Vector3(0, 0, 0)]]},
        "upper_arm_l": {"rot": [[0.0, Vector3(0, 0, 0.08)], [0.25, Vector3(0.4, 0, 0.5)], [0.45, Vector3(0, 0, 2.7)], [0.7, Vector3(0, 0, 0.08)]]},
        "upper_arm_r": {"rot": [[0.0, Vector3(0, 0, -0.08)], [0.25, Vector3(0.4, 0, -0.5)], [0.45, Vector3(0, 0, -2.7)], [0.7, Vector3(0, 0, -0.08)]]},
        "forearm_l": {"rot": [[0.0, Vector3(0.18, 0, 0)], [0.45, Vector3(0.5, 0, 0)], [0.7, Vector3(0.18, 0, 0)]]},
        "forearm_r": {"rot": [[0.0, Vector3(0.18, 0, 0)], [0.45, Vector3(0.5, 0, 0)], [0.7, Vector3(0.18, 0, 0)]]},
        "upper_leg_l": {"rot": [[0.0, Vector3(0, 0, 0)], [0.25, Vector3(0.45, 0, 0.1)], [0.7, Vector3(0, 0, 0)]]},
        "upper_leg_r": {"rot": [[0.0, Vector3(0, 0, 0)], [0.25, Vector3(-0.3, 0, -0.1)], [0.7, Vector3(0, 0, 0)]]},
    })

func _death_animation() -> Animation:
    return _make_animation(0.9, false, {
        "hips": {
            "pos": [[0.0, Vector3(0, 0.85, 0)], [0.35, Vector3(0, 0.45, 0.15)], [0.9, Vector3(0, 0.22, 0.3)]],
            "rot": [[0.0, Vector3(0, 0, 0)], [0.35, Vector3(-0.7, 0, 0.15)], [0.9, Vector3(-1.5, 0, 0.2)]],
        },
        "spine": {"rot": [[0.0, Vector3(0.03, 0, 0)], [0.9, Vector3(-0.25, 0.2, 0)]]},
        "head": {"rot": [[0.0, Vector3(0, 0, 0)], [0.9, Vector3(-0.4, 0.5, 0)]]},
        "upper_arm_l": {"rot": [[0.0, Vector3(0, 0, 0.08)], [0.9, Vector3(-0.4, 0, 1.25)]]},
        "upper_arm_r": {"rot": [[0.0, Vector3(0, 0, -0.08)], [0.9, Vector3(0.3, 0, -1.1)]]},
        "upper_leg_l": {"rot": [[0.0, Vector3(0, 0, 0)], [0.9, Vector3(0.35, 0, 0.12)]]},
        "upper_leg_r": {"rot": [[0.0, Vector3(0, 0, 0)], [0.9, Vector3(-0.15, 0, -0.1)]]},
        "lower_leg_l": {"rot": [[0.0, Vector3(0, 0, 0)], [0.9, Vector3(-0.5, 0, 0)]]},
    })

func play_action(action_name: String) -> void:
    if player == null:
        return
    if dead and action_name != "death":
        return
    if not player.has_animation(action_name):
        return
    action = action_name
    player.speed_scale = 1.0
    player.play(action_name, 0.08)

func _on_animation_finished(finished: StringName) -> void:
    if String(finished) == action and action != "death":
        action = ""

func _process(_delta: float) -> void:
    if player == null:
        return
    var unit = get_parent()
    if unit == null:
        return
    var unit_alive := true
    if unit.get("alive") != null:
        unit_alive = bool(unit.get("alive"))
    if not unit_alive and not dead:
        dead = true
        action = "death"
        player.speed_scale = 1.0
        player.play("death", 0.1)
        return
    if unit_alive and dead:
        dead = false
        action = ""
        player.play("idle", 0.15)
        return
    if dead:
        return
    if action != "" and player.is_playing():
        return
    action = ""
    var speed := 0.0
    if unit is CharacterBody3D:
        var velocity: Vector3 = unit.velocity
        speed = Vector2(velocity.x, velocity.z).length()
    if speed > 0.6:
        player.speed_scale = clampf(speed / 6.0, 0.7, 1.9)
        if player.current_animation != "run":
            player.play("run", 0.15)
    else:
        player.speed_scale = 1.0
        if player.current_animation != "idle":
            player.play("idle", 0.2)
`;

/**
 * ENet dedicated-server multiplayer scaffold. Offline bots stay the default: no peer
 * is created until host/join is requested (H/J keys, --host / --join=IP
 * user args, or host_game()/join_game() calls). The host spawns one
 * avatar per peer through the scene MultiplayerSpawner; each avatar
 * carries a MultiplayerSynchronizer (authority = owning peer) that
 * replicates its transform, and the owning peer copies its hero
 * transform onto its avatar every frame. This is a LAN scaffold only:
 * no online matchmaking, NAT traversal, authentication, or
 * authoritative simulation of bots/minions/combat (those stay local
 * per peer).
 */
export const SCAFFOLD_NET_SESSION_GD = `extends Node
## ENet client-server session with lobby/rooms and server-authoritative
## player-hero state. Modes:
##   --server [--port=N]            dedicated headless server (no local hero)
##   --host [--port=N]              listen server + local player
##   --join=<ip> [--port=N]         client
##   --transport=oasis-ws --join=<ip> [--port=N]
##       client of the OASIS backend Node server (oasis-net-v1 JSON
##       WebSocket, server-authoritative). Use this when the host has
##       no Godot binary (e.g. OASIS backend in Termux on a phone):
##       create the session in OASIS, then join its LAN address here.
## Keys: H host, J join 127.0.0.1, L leave.
## Lobby: create_room / join_room / quick_match / set_ready / start;
## the server validates every intent (cooldown, mana, range, target,
## action spam, move speed) and owns HP/mana/gold/XP/level/K-D/score.
## Clients send intents only; snapshots (20 Hz, unreliable) replicate
## authoritative state, remote avatars interpolate toward it, and the
## local hero is predicted locally then reconciled with the server.
## Reconnect: a stable player token restores the same state slot.
## Scope honesty: LAN/direct-IP only. No NAT traversal, matchmaking
## service, accounts, or encryption. Local bots/minions/structures run
## per-peer and are NOT replicated; player heroes and match score are.

const DEFAULT_PORT := 7777
const MAX_CLIENTS := 16
const TICK_INTERVAL := 0.05
const MOVE_SPEED := 14.0
const ARENA_LIMIT := 56.0
const ACTION_LIMIT_PER_SECOND := 12
const RECONNECT_WINDOW_SECONDS := 180.0

var status := "offline (tombol Server VPS untuk gabung)"
var hero = null
var spawner = null
var net_label = null
var dedicated_server := false
var transport := "enet"
var player_token := ""
var player_name := "Player"
var server_host := ""
var server_port := DEFAULT_PORT
var _host_edit: LineEdit = null
var _port_edit: LineEdit = null
var _server_panel: PanelContainer = null
var my_room := ""
var rooms := {}
var players := {}
var score := [0, 0]
var match_running := false
var rejected_actions := 0
var rejection_reasons := {}
var accepted_actions := 0
var snapshot_bytes_total := 0
var snapshot_count := 0
var tick_time_total_ms := 0.0
var tick_count := 0
var rtt_ms := -1.0
var _ping_sent_at := 0.0
var _tick_accumulator := 0.0
var _action_times := {}
var _remote_targets := {}
var _probe_mode := false
var _probe_room := ""
var _probe_started_at := 0.0
var _probe_next_action := 0.0
var _probe_events: Array = []
var _probe_out := ""
var _probe_duration := 20.0
var _probe_cheat_done := false
var _auto_start := false
var _stats_write_accumulator := 0.0
var _oasis_ws: WebSocketPeer = null
var _oasis_join_sent := false
var _oasis_welcomed := false
var _oasis_player_id := ""
var _oasis_team := -1
var _oasis_players := {}
var _oasis_targets := {}
var _oasis_input_accumulator := 0.0
var _oasis_ready_sent := false
var _oasis_start_pos := Vector3.ZERO
var _oasis_last_pos := Vector3.ZERO
var _oasis_max_players_seen := 0
var _oasis_states_received := 0

func _ready() -> void:
    hero = get_parent().get_node_or_null("Hero") if get_parent() != null else null
    spawner = get_parent().get_node_or_null("PlayerSpawner") if get_parent() != null else null
    net_label = get_parent().get_node_or_null("Hud/NetLabel") if get_parent() != null else null
    if spawner != null:
        spawner.spawn_function = Callable(self, "_make_peer_avatar")
    multiplayer.peer_connected.connect(_on_peer_connected)
    multiplayer.peer_disconnected.connect(_on_peer_disconnected)
    multiplayer.connected_to_server.connect(_on_connected_to_server)
    multiplayer.connection_failed.connect(_on_connection_failed)
    multiplayer.server_disconnected.connect(_on_server_disconnected)
    var port := DEFAULT_PORT
    var join_address := ""
    var host := false
    for arg in OS.get_cmdline_user_args():
        if arg == "--host":
            host = true
        elif arg == "--server":
            dedicated_server = true
            host = true
        elif arg.begins_with("--join="):
            join_address = arg.trim_prefix("--join=")
        elif arg.begins_with("--port="):
            port = int(arg.trim_prefix("--port="))
        elif arg.begins_with("--player-token="):
            player_token = arg.trim_prefix("--player-token=")
        elif arg.begins_with("--player-name="):
            player_name = arg.trim_prefix("--player-name=")
        elif arg == "--probe-client":
            _probe_mode = true
        elif arg.begins_with("--probe-room="):
            _probe_room = arg.trim_prefix("--probe-room=")
        elif arg.begins_with("--probe-out="):
            _probe_out = arg.trim_prefix("--probe-out=")
        elif arg.begins_with("--probe-duration="):
            _probe_duration = float(arg.trim_prefix("--probe-duration="))
        elif arg == "--auto-start":
            _auto_start = true
        elif arg.begins_with("--transport="):
            transport = arg.trim_prefix("--transport=")
    if player_token == "":
        var cfg := ConfigFile.new()
        if cfg.load("user://maker_net.cfg") == OK:
            server_host = str(cfg.get_value("net", "server_host", ""))
            server_port = int(cfg.get_value("net", "server_port", DEFAULT_PORT))
            player_token = String(cfg.get_value("net", "token", ""))
        if player_token == "":
            player_token = "tok-%d-%d" % [Time.get_ticks_msec(), randi() % 1000000]
            cfg.set_value("net", "token", player_token)
            cfg.save("user://maker_net.cfg")
    _probe_started_at = Time.get_ticks_msec() / 1000.0
    if transport == "oasis-ws":
        if join_address != "":
            join_oasis_ws(join_address, port)
        else:
            status = "oasis-ws is client-only; create the session in the OASIS backend and pass --join=<ip> --port=<port>"
    elif host:
        host_game(port)
    elif join_address != "":
        server_host = join_address
        server_port = port
        join_game(join_address, port)
    if not dedicated_server and not _probe_mode:
        _build_server_panel()
    _update_label()

func is_online() -> bool:
    if transport == "oasis-ws":
        return _oasis_ws != null and _oasis_ws.get_ready_state() == WebSocketPeer.STATE_OPEN
    return multiplayer.multiplayer_peer != null and multiplayer.multiplayer_peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTED

func peer_count() -> int:
    if transport == "oasis-ws":
        return _oasis_players.size()
    return multiplayer.get_peers().size() if is_online() else 0

func host_game(port: int = DEFAULT_PORT) -> Error:
    leave_game()
    var error := OK
    if transport == "websocket":
        # TCP transport for environments where UDP is unavailable
        # (some VMs/sandboxes); ENet remains the LAN default.
        var ws_peer := WebSocketMultiplayerPeer.new()
        error = ws_peer.create_server(port)
        if error == OK:
            multiplayer.multiplayer_peer = ws_peer
    else:
        var peer := ENetMultiplayerPeer.new()
        error = peer.create_server(port, MAX_CLIENTS)
        if error == OK:
            multiplayer.multiplayer_peer = peer
    if error != OK:
        status = "host failed (error %d)" % error
        _update_label()
        return error
    status = ("dedicated server" if dedicated_server else "hosting LAN") + " (%s) on port %d (id %d)" % [transport, port, multiplayer.get_unique_id()]
    if not dedicated_server:
        _register_player(multiplayer.get_unique_id(), player_token, player_name)
        _spawn_avatar_for(multiplayer.get_unique_id())
    _update_label()
    print("Maker net: ", status)
    return OK

func join_game(address: String = "127.0.0.1", port: int = DEFAULT_PORT) -> Error:
    server_host = address.strip_edges()
    server_port = port
    _save_net_config()
    leave_game()
    var error := OK
    if transport == "websocket":
        var ws_peer := WebSocketMultiplayerPeer.new()
        error = ws_peer.create_client("ws://%s:%d" % [address, port])
        if error == OK:
            multiplayer.multiplayer_peer = ws_peer
    else:
        var peer := ENetMultiplayerPeer.new()
        error = peer.create_client(address, port)
        if error == OK:
            multiplayer.multiplayer_peer = peer
    if error != OK:
        status = "join failed (error %d)" % error
        _update_label()
        return error
    status = "joining %s:%d ..." % [address, port]
    _update_label()
    print("Maker net: ", status)
    return OK

func leave_game() -> void:
    if _oasis_ws != null:
        _oasis_ws.close()
        _oasis_ws = null
        _oasis_welcomed = false
        _oasis_join_sent = false
    if multiplayer.multiplayer_peer != null:
        multiplayer.multiplayer_peer.close()
        multiplayer.multiplayer_peer = null
    status = "offline (H host, J join LAN)"
    _update_label()

# --- Lobby / rooms (server-owned) ---

func _new_player_state(peer_id: int, token: String, display_name: String, team: int) -> Dictionary:
    var spawn := Vector3(-42, 1, 42) if team == 0 else Vector3(42, 1, -42)
    return {
        "peer_id": peer_id, "token": token, "name": display_name, "team": team,
        "ready": false, "connected": true, "room": "",
        "pos": spawn, "hp": 680.0, "max_hp": 680.0, "mana": 320.0, "max_mana": 320.0,
        "level": 1, "gold": 300, "xp": 0, "kills": 0, "deaths": 0,
        "alive": true, "respawn_at": 0.0, "move_dir": Vector3.ZERO,
        "cooldowns": {"attack": 0.0, "q": 0.0, "e": 0.0, "r": 0.0, "spell": 0.0},
        "disconnected_at": 0.0,
    }

func _register_player(peer_id: int, token: String, display_name: String) -> Dictionary:
    # Reconnect: same token restores the previous slot and state.
    for key in players.keys():
        var existing: Dictionary = players[key]
        if String(existing["token"]) == token:
            players.erase(key)
            existing["peer_id"] = peer_id
            existing["connected"] = true
            existing["name"] = display_name
            players[peer_id] = existing
            print("Maker net: player reconnected, state restored for ", display_name)
            return existing
    var team := players.size() % 2
    var state := _new_player_state(peer_id, token, display_name, team)
    players[peer_id] = state
    return state

@rpc("any_peer", "call_remote", "reliable")
func rpc_hello(token: String, display_name: String) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    var state := _register_player(peer_id, token, display_name)
    _spawn_avatar_for(peer_id)
    rpc_welcome.rpc_id(peer_id, int(state["team"]), state["pos"])
    _broadcast_lobby()

@rpc("authority", "call_remote", "reliable")
func rpc_welcome(team: int, spawn_pos: Vector3) -> void:
    status = "connected (team %d)" % team
    if hero != null and not dedicated_server:
        hero.global_position = spawn_pos
        hero.set("team", team)
        hero.set("spawn_position", spawn_pos)
    _probe_events.append("welcome team=%d" % team)
    _update_label()
    if _probe_mode and _probe_room != "":
        rpc_join_room.rpc_id(1, _probe_room)

@rpc("any_peer", "call_remote", "reliable")
func rpc_create_room(code: String) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if rooms.has(code):
        rpc_room_result.rpc_id(peer_id, false, "room exists")
        return
    rooms[code] = {"code": code, "members": [], "started": false}
    _join_room(peer_id, code)

@rpc("any_peer", "call_remote", "reliable")
func rpc_join_room(code: String) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if not rooms.has(code):
        rooms[code] = {"code": code, "members": [], "started": false}
    _join_room(peer_id, code)

@rpc("any_peer", "call_remote", "reliable")
func rpc_quick_match() -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    for code in rooms.keys():
        if not bool(rooms[code]["started"]) and (rooms[code]["members"] as Array).size() < 10:
            _join_room(peer_id, code)
            return
    var code := "room-%d" % (rooms.size() + 1)
    rooms[code] = {"code": code, "members": [], "started": false}
    _join_room(peer_id, code)

func _join_room(peer_id: int, code: String) -> void:
    if not players.has(peer_id):
        rpc_room_result.rpc_id(peer_id, false, "not registered")
        return
    var members: Array = rooms[code]["members"]
    if not members.has(peer_id):
        members.append(peer_id)
    players[peer_id]["room"] = code
    # Team by slot inside the room: even slots ally, odd slots enemy.
    players[peer_id]["team"] = members.find(peer_id) % 2
    players[peer_id]["pos"] = Vector3(-42, 1, 42) if int(players[peer_id]["team"]) == 0 else Vector3(42, 1, -42)
    rpc_room_result.rpc_id(peer_id, true, code)
    _broadcast_lobby()
    print("Maker net: peer ", peer_id, " joined room ", code)

@rpc("authority", "call_remote", "reliable")
func rpc_room_result(ok: bool, info: String) -> void:
    if ok:
        my_room = info
        _probe_events.append("room=" + info)
        if _probe_mode:
            rpc_set_ready.rpc_id(1, true)
    else:
        _probe_events.append("room_error=" + info)
    _update_label()

@rpc("any_peer", "call_remote", "reliable")
func rpc_leave_room() -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if players.has(peer_id):
        var code := String(players[peer_id]["room"])
        if rooms.has(code):
            (rooms[code]["members"] as Array).erase(peer_id)
        players[peer_id]["room"] = ""
        players[peer_id]["ready"] = false
    _broadcast_lobby()

@rpc("any_peer", "call_remote", "reliable")
func rpc_set_ready(ready: bool) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if players.has(peer_id):
        players[peer_id]["ready"] = ready
    _broadcast_lobby()
    _maybe_auto_start()

@rpc("any_peer", "call_remote", "reliable")
func rpc_start_match() -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if players.has(peer_id):
        _start_room_match(String(players[peer_id]["room"]))

func _maybe_auto_start() -> void:
    if not _auto_start:
        return
    for code in rooms.keys():
        var members: Array = rooms[code]["members"]
        if members.size() >= 2 and not bool(rooms[code]["started"]):
            var all_ready := true
            for member in members:
                if players.has(member) and not bool(players[member]["ready"]):
                    all_ready = false
            if all_ready:
                _start_room_match(code)

func _start_room_match(code: String) -> void:
    if code == "" or not rooms.has(code):
        return
    rooms[code]["started"] = true
    match_running = true
    rpc_match_started.rpc(code)
    print("Maker net: match started in room ", code)

@rpc("authority", "call_local", "reliable")
func rpc_match_started(code: String) -> void:
    match_running = true
    my_room = code
    _probe_events.append("match_started")
    var parent = get_parent()
    if parent != null and parent.has_method("start_match"):
        parent.call("start_match")
    _update_label()

func _lobby_snapshot() -> Dictionary:
    var room_list: Array = []
    for code in rooms.keys():
        var member_info: Array = []
        for member in rooms[code]["members"]:
            if players.has(member):
                member_info.append({
                    "peer_id": member, "name": players[member]["name"],
                    "team": players[member]["team"], "ready": players[member]["ready"],
                    "connected": players[member]["connected"]})
        room_list.append({"code": code, "started": rooms[code]["started"], "members": member_info})
    return {"rooms": room_list, "score": score, "match_running": match_running}

@rpc("authority", "call_remote", "reliable")
func rpc_lobby_state(state: Dictionary) -> void:
    score = state.get("score", score)
    match_running = bool(state.get("match_running", match_running))
    _update_label()

func _broadcast_lobby() -> void:
    if multiplayer.is_server():
        rpc_lobby_state.rpc(_lobby_snapshot())

# --- Server-authoritative intents + validation (anti-cheat basics) ---

func _reject(peer_id: int, reason: String) -> void:
    rejected_actions += 1
    rejection_reasons[reason] = int(rejection_reasons.get(reason, 0)) + 1
    print("Maker net: REJECTED intent from peer ", peer_id, ": ", reason)
    rpc_action_rejected.rpc_id(peer_id, reason)

@rpc("authority", "call_remote", "reliable")
func rpc_action_rejected(reason: String) -> void:
    _probe_events.append("rejected:" + reason)
    status = "action rejected: " + reason
    _update_label()

func _rate_ok(peer_id: int) -> bool:
    var now := Time.get_ticks_msec() / 1000.0
    var times: Array = _action_times.get(peer_id, [])
    times = times.filter(func(t): return now - float(t) < 1.0)
    times.append(now)
    _action_times[peer_id] = times
    return times.size() <= ACTION_LIMIT_PER_SECOND

@rpc("any_peer", "call_remote", "unreliable")
func rpc_move_intent(direction: Vector3) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if not players.has(peer_id):
        return
    var dir := direction
    dir.y = 0.0
    if dir.length() > 1.0:
        dir = dir.normalized()
    players[peer_id]["move_dir"] = dir

@rpc("any_peer", "call_remote", "reliable")
func rpc_action_intent(action: String, target_peer: int) -> void:
    if not multiplayer.is_server():
        return
    var peer_id := multiplayer.get_remote_sender_id()
    if not _rate_ok(peer_id):
        _reject(peer_id, "action_spam")
        return
    if not players.has(peer_id):
        _reject(peer_id, "not_registered")
        return
    var me: Dictionary = players[peer_id]
    if not bool(me["alive"]):
        _reject(peer_id, "dead")
        return
    var costs := {"attack": [0.8, 0.0, 8.5, 74.0], "q": [6.0, 45.0, 10.0, 140.0],
        "e": [10.0, 55.0, 0.0, -170.0], "r": [32.0, 100.0, 13.0, 320.0],
        "spell": [45.0, 0.0, 0.0, -200.0]}
    if not costs.has(action):
        _reject(peer_id, "unknown_action")
        return
    var spec: Array = costs[action]
    var cooldowns: Dictionary = me["cooldowns"]
    if float(cooldowns.get(action, 0.0)) > 0.0:
        _reject(peer_id, "cooldown")
        return
    if float(me["mana"]) < float(spec[1]):
        _reject(peer_id, "mana")
        return
    var target: Dictionary = {}
    if action in ["attack", "q", "r"]:
        if not players.has(target_peer):
            _reject(peer_id, "invalid_target")
            return
        target = players[target_peer]
        if int(target["team"]) == int(me["team"]) or not bool(target["alive"]):
            _reject(peer_id, "invalid_target")
            return
        var distance: float = (me["pos"] as Vector3).distance_to(target["pos"])
        if distance > float(spec[2]):
            _reject(peer_id, "out_of_range")
            return
    cooldowns[action] = float(spec[0])
    me["cooldowns"] = cooldowns
    me["mana"] = float(me["mana"]) - float(spec[1])
    accepted_actions += 1
    if action in ["e", "spell"]:
        me["hp"] = minf(float(me["max_hp"]), float(me["hp"]) + absf(float(spec[3])))
        rpc_event.rpc("heal", peer_id, peer_id, absf(float(spec[3])))
        return
    var damage := float(spec[3]) + 8.0 * float(int(me["level"]) - 1)
    target["hp"] = float(target["hp"]) - damage
    rpc_event.rpc(action, peer_id, target_peer, damage)
    print("Maker net: peer ", peer_id, " ", action, " -> peer ", target_peer, " dmg ", damage, " hp ", target["hp"])
    if float(target["hp"]) <= 0.0 and bool(target["alive"]):
        target["hp"] = 0.0
        target["alive"] = false
        target["deaths"] = int(target["deaths"]) + 1
        target["respawn_at"] = Time.get_ticks_msec() / 1000.0 + 5.0 + 1.2 * float(target["level"])
        me["kills"] = int(me["kills"]) + 1
        me["gold"] = int(me["gold"]) + 220
        me["xp"] = int(me["xp"]) + 160
        while int(me["xp"]) >= 100 * int(me["level"]) and int(me["level"]) < 15:
            me["xp"] = int(me["xp"]) - 100 * int(me["level"])
            me["level"] = int(me["level"]) + 1
            me["max_hp"] = float(me["max_hp"]) + 95.0
            me["hp"] = float(me["hp"]) + 95.0
        score[int(me["team"])] = int(score[int(me["team"])]) + 1
        rpc_event.rpc("kill", peer_id, target_peer, float(score[int(me["team"])]))
        _broadcast_lobby()

@rpc("authority", "call_remote", "reliable")
func rpc_event(kind: String, from_peer: int, to_peer: int, amount: float) -> void:
    _probe_events.append("event:%s:%d->%d:%d" % [kind, from_peer, to_peer, int(amount)])
    print("Maker net event: ", kind, " ", from_peer, " -> ", to_peer, " ", amount)

@rpc("any_peer", "call_remote", "reliable")
func rpc_ping(client_time: float) -> void:
    if multiplayer.is_server():
        rpc_pong.rpc_id(multiplayer.get_remote_sender_id(), client_time)

@rpc("authority", "call_remote", "reliable")
func rpc_pong(client_time: float) -> void:
    rtt_ms = (Time.get_ticks_msec() / 1000.0 - client_time) * 1000.0

func _server_tick(delta: float) -> void:
    var started := Time.get_ticks_usec()
    var now := Time.get_ticks_msec() / 1000.0
    for peer_id in players.keys():
        var state: Dictionary = players[peer_id]
        var cooldowns: Dictionary = state["cooldowns"]
        for key in cooldowns.keys():
            cooldowns[key] = maxf(0.0, float(cooldowns[key]) - delta)
        state["cooldowns"] = cooldowns
        state["mana"] = minf(float(state["max_mana"]), float(state["mana"]) + 6.0 * delta)
        if not bool(state["alive"]) and now >= float(state["respawn_at"]):
            state["alive"] = true
            state["hp"] = state["max_hp"]
            state["mana"] = state["max_mana"]
            state["pos"] = Vector3(-42, 1, 42) if int(state["team"]) == 0 else Vector3(42, 1, -42)
            rpc_event.rpc("respawn", peer_id, peer_id, 0.0)
        if bool(state["alive"]) and bool(state["connected"]):
            var dir: Vector3 = state["move_dir"]
            var pos: Vector3 = state["pos"] + dir * MOVE_SPEED * delta
            pos.x = clampf(pos.x, -ARENA_LIMIT, ARENA_LIMIT)
            pos.z = clampf(pos.z, -ARENA_LIMIT, ARENA_LIMIT)
            pos.y = 1.0
            state["pos"] = pos
        if not bool(state["connected"]) and now - float(state["disconnected_at"]) > RECONNECT_WINDOW_SECONDS:
            players.erase(peer_id)
    tick_time_total_ms += float(Time.get_ticks_usec() - started) / 1000.0
    tick_count += 1
    _broadcast_snapshot()

func _snapshot() -> Dictionary:
    var list: Array = []
    for peer_id in players.keys():
        var s: Dictionary = players[peer_id]
        list.append({
            "peer_id": peer_id, "name": s["name"], "team": s["team"], "pos": s["pos"],
            "hp": s["hp"], "max_hp": s["max_hp"], "mana": s["mana"], "level": s["level"],
            "gold": s["gold"], "xp": s["xp"], "kills": s["kills"], "deaths": s["deaths"],
            "alive": s["alive"], "connected": s["connected"], "cooldowns": s["cooldowns"]})
    return {"players": list, "score": score, "match_running": match_running,
        "rejected": rejected_actions, "accepted": accepted_actions}

@rpc("authority", "call_remote", "unreliable")
func rpc_snapshot(state: Dictionary) -> void:
    score = state.get("score", score)
    match_running = bool(state.get("match_running", match_running))
    for entry in state.get("players", []):
        var peer_id := int(entry["peer_id"])
        players[peer_id] = entry
        _remote_targets[peer_id] = entry["pos"]
        if peer_id == multiplayer.get_unique_id():
            _reconcile_local(entry)

func _broadcast_snapshot() -> void:
    var state := _snapshot()
    snapshot_bytes_total += JSON.stringify(state).length()
    snapshot_count += 1
    rpc_snapshot.rpc(state)
    # Server-side avatars follow authoritative positions; their
    # MultiplayerSynchronizer replicates the transform to clients.
    for peer_id in players.keys():
        var avatar = get_parent().get_node_or_null("PeerAvatar_%d" % peer_id) if get_parent() != null else null
        if avatar != null:
            avatar.global_position = players[peer_id]["pos"]
            avatar.visible = bool(players[peer_id]["alive"])

func _reconcile_local(entry: Dictionary) -> void:
    # Server wins on HP/mana/gold/level; position is predicted locally
    # and only blended back when drift exceeds a threshold.
    if hero == null or dedicated_server:
        return
    hero.set("health", float(entry["hp"]))
    hero.set("max_health", float(entry["max_hp"]))
    hero.set("mana", float(entry["mana"]))
    hero.set("gold", int(entry["gold"]))
    hero.set("level", int(entry["level"]))
    hero.set("kills", int(entry["kills"]))
    hero.set("deaths", int(entry["deaths"]))
    var server_pos: Vector3 = entry["pos"]
    var drift: float = hero.global_position.distance_to(server_pos)
    if drift > 7.0:
        hero.global_position = hero.global_position.lerp(server_pos, 0.6)
    if hero.has_method("_update_label"):
        hero.call("_update_label")

func net_stats() -> Dictionary:
    return {
        "peers": peer_count(), "players": players.size(), "rooms": rooms.size(),
        "score": score, "match_running": match_running,
        "accepted_actions": accepted_actions, "rejected_actions": rejected_actions,
        "rejection_reasons": rejection_reasons,
        "avg_tick_ms": tick_time_total_ms / maxf(float(tick_count), 1.0),
        "avg_snapshot_bytes": float(snapshot_bytes_total) / maxf(float(snapshot_count), 1.0),
        "snapshots": snapshot_count, "rtt_ms": rtt_ms,
    }

# --- Avatars (transform replication + client interpolation) ---

func _spawn_avatar_for(peer_id: int) -> void:
    if spawner == null or not multiplayer.is_server():
        return
    if get_parent().get_node_or_null("PeerAvatar_%d" % peer_id) != null:
        return
    spawner.spawn({"peer_id": peer_id})

func _make_peer_avatar(data) -> Node:
    var peer_id := 0
    if data is Dictionary:
        peer_id = int(data.get("peer_id", 0))
    var avatar := Node3D.new()
    avatar.name = "PeerAvatar_%d" % peer_id
    var visual := MeshInstance3D.new()
    visual.name = "Visual"
    var mesh := CapsuleMesh.new()
    mesh.radius = 0.55
    mesh.height = 1.9
    visual.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color.from_hsv(fmod(float(peer_id) * 0.37, 1.0), 0.65, 0.95)
    visual.material_override = material
    visual.position = Vector3(0, 0.9, 0)
    avatar.add_child(visual)
    var label := Label3D.new()
    label.name = "Label"
    label.text = "PEER %d" % peer_id
    label.position = Vector3(0, 2.3, 0)
    label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
    label.font_size = 56
    label.pixel_size = 0.011
    avatar.add_child(label)
    var config := SceneReplicationConfig.new()
    config.add_property(NodePath(".:position"))
    config.property_set_spawn(NodePath(".:position"), true)
    config.property_set_replication_mode(NodePath(".:position"), SceneReplicationConfig.REPLICATION_MODE_ALWAYS)
    config.add_property(NodePath(".:rotation"))
    config.property_set_spawn(NodePath(".:rotation"), true)
    config.property_set_replication_mode(NodePath(".:rotation"), SceneReplicationConfig.REPLICATION_MODE_ALWAYS)
    var synchronizer := MultiplayerSynchronizer.new()
    synchronizer.name = "Sync"
    synchronizer.replication_config = config
    synchronizer.root_path = NodePath("..")
    avatar.add_child(synchronizer)
    avatar.set_multiplayer_authority(1)
    avatar.visible = peer_id != multiplayer.get_unique_id()
    return avatar

@rpc("any_peer", "call_remote", "reliable")
func net_ping(from_peer: int) -> void:
    print("Maker net: ping from peer ", from_peer, " (I am ", multiplayer.get_unique_id(), ")")

func _on_peer_connected(peer_id: int) -> void:
    print("Maker net: peer connected ", peer_id)
    net_ping.rpc_id(peer_id, multiplayer.get_unique_id())
    _update_label()

func _on_peer_disconnected(peer_id: int) -> void:
    print("Maker net: peer disconnected ", peer_id)
    if multiplayer.is_server() and players.has(peer_id):
        # Keep the slot for reconnect; avatar hides until they return.
        players[peer_id]["connected"] = false
        players[peer_id]["move_dir"] = Vector3.ZERO
        players[peer_id]["disconnected_at"] = Time.get_ticks_msec() / 1000.0
        var avatar = get_parent().get_node_or_null("PeerAvatar_%d" % peer_id) if get_parent() != null else null
        if avatar != null:
            avatar.visible = false
        _broadcast_lobby()
    _update_label()

func _on_connected_to_server() -> void:
    status = "connected to server (id %d)" % multiplayer.get_unique_id()
    rpc_hello.rpc_id(1, player_token, player_name)
    _update_label()
    print("Maker net: ", status)

func _on_connection_failed() -> void:
    status = "connection failed (offline bots still running)"
    multiplayer.multiplayer_peer = null
    _update_label()

func _on_server_disconnected() -> void:
    status = "server disconnected (offline bots still running)"
    multiplayer.multiplayer_peer = null
    _update_label()

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        match event.physical_keycode:
            KEY_H:
                host_game()
            KEY_J:
                if server_host != "":
                    join_game(server_host, server_port)
                elif _server_panel != null:
                    _server_panel.visible = true
            KEY_L:
                leave_game()

func _process(delta: float) -> void:
    if transport == "oasis-ws":
        _oasis_process(delta)
        if _probe_mode:
            _oasis_probe_step()
        return
    if not is_online():
        return
    if multiplayer.is_server():
        _tick_accumulator += delta
        if _tick_accumulator >= TICK_INTERVAL:
            _server_tick(_tick_accumulator)
            _tick_accumulator = 0.0
        if _probe_out != "":
            _stats_write_accumulator += delta
            if _stats_write_accumulator >= 5.0:
                _stats_write_accumulator = 0.0
                var file := FileAccess.open(_probe_out, FileAccess.WRITE)
                if file != null:
                    file.store_string(JSON.stringify({"stats": net_stats(), "players": _snapshot()["players"]}, "  "))
                    file.close()
    else:
        # Send local move intent; server integrates with speed cap.
        if hero != null and is_instance_valid(hero) and match_running and not _probe_mode:
            var input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
            var touch_dir: Vector2 = hero.call("touch_move_vector") if hero.has_method("touch_move_vector") else Vector2.ZERO
            if touch_dir.length() > 0.12:
                input_dir = touch_dir
            rpc_move_intent.rpc_id(1, Vector3(input_dir.x, 0, input_dir.y))
        # Interpolate remote avatars toward authoritative snapshots.
        for peer_id in _remote_targets.keys():
            if int(peer_id) == multiplayer.get_unique_id():
                continue
            var avatar = get_parent().get_node_or_null("PeerAvatar_%d" % int(peer_id)) if get_parent() != null else null
            if avatar != null:
                var target_pos: Vector3 = _remote_targets[peer_id]
                avatar.global_position = avatar.global_position.lerp(target_pos, clampf(10.0 * delta, 0.0, 1.0))
                var label = avatar.get_node_or_null("Label")
                if label != null and players.has(peer_id):
                    var entry: Dictionary = players[peer_id]
                    label.text = "%s HP %d Lv%d" % [String(entry.get("name", "PEER")), int(entry.get("hp", 0)), int(entry.get("level", 1))]
    if _probe_mode:
        _probe_step(delta)

func _probe_step(_delta: float) -> void:
    var now := Time.get_ticks_msec() / 1000.0
    var elapsed := now - _probe_started_at
    if elapsed >= _probe_duration:
        _write_probe_result()
        get_tree().quit()
        return
    if now < _probe_next_action or not match_running:
        return
    _probe_next_action = now + 0.3
    rpc_ping.rpc_id(1, now)
    var me: Dictionary = players.get(multiplayer.get_unique_id(), {})
    if me.is_empty():
        return
    var target_peer := -1
    var target_pos := Vector3.ZERO
    var best_distance := 1.0e9
    for peer_id in players.keys():
        var entry: Dictionary = players[peer_id]
        if int(entry.get("team", -1)) == int(me.get("team", -2)):
            continue
        if not bool(entry.get("alive", false)):
            continue
        var distance: float = (me["pos"] as Vector3).distance_to(entry["pos"])
        if distance < best_distance:
            best_distance = distance
            target_peer = int(peer_id)
            target_pos = entry["pos"]
    if target_peer == -1:
        return
    if not _probe_cheat_done and elapsed > 2.0:
        _probe_cheat_done = true
        # Impossible actions the server must reject: spam + far target
        # is exercised by attacking before closing distance if far.
        for i in range(16):
            rpc_action_intent.rpc_id(1, "attack", target_peer)
        _probe_events.append("cheat_spam_sent")
    if best_distance > 7.5:
        var dir: Vector3 = (target_pos - (me["pos"] as Vector3))
        dir.y = 0.0
        rpc_move_intent.rpc_id(1, dir.normalized())
        if hero != null:
            hero.global_position += dir.normalized() * 0.3
    else:
        rpc_move_intent.rpc_id(1, Vector3.ZERO)
        rpc_action_intent.rpc_id(1, "attack", target_peer)
        rpc_action_intent.rpc_id(1, "q", target_peer)

func _write_probe_result() -> void:
    var result := {
        "peer_id": multiplayer.get_unique_id(), "name": player_name,
        "room": my_room, "match_running": match_running, "score": score,
        "rtt_ms": rtt_ms, "events": _probe_events,
        "players": _snapshot()["players"], "stats": net_stats(),
    }
    print("PROBE_RESULT ", JSON.stringify(result))
    if _probe_out != "":
        var file := FileAccess.open(_probe_out, FileAccess.WRITE)
        if file != null:
            file.store_string(JSON.stringify(result, "  "))
            file.close()


# --- oasis-ws transport: OASIS backend Node server (oasis-net-v1) ---
# JSON WebSocket, server-authoritative. The backend (Termux on a phone,
# no Godot binary) owns position/HP/mana/cooldown/score; this client
# sends join/ready/input/action intents and renders replicated state.

func join_oasis_ws(address: String, port: int) -> Error:
    leave_game()
    _oasis_ws = WebSocketPeer.new()
    var url := "ws://%s:%d" % [address, port]
    var error := _oasis_ws.connect_to_url(url)
    if error != OK:
        status = "oasis-ws connect failed (error %d)" % error
        _oasis_ws = null
        _update_label()
        return error
    status = "oasis-ws joining %s ..." % url
    print("Maker net: ", status)
    _update_label()
    return OK

func _oasis_send(msg: Dictionary) -> void:
    if _oasis_ws != null and _oasis_ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
        _oasis_ws.send_text(JSON.stringify(msg))

func _oasis_process(delta: float) -> void:
    if _oasis_ws == null:
        return
    _oasis_ws.poll()
    var state := _oasis_ws.get_ready_state()
    if state == WebSocketPeer.STATE_OPEN:
        if not _oasis_join_sent:
            _oasis_join_sent = true
            _oasis_send({"type": "join", "name": player_name, "token": player_token, "room": _probe_room})
        while _oasis_ws.get_available_packet_count() > 0:
            var text := _oasis_ws.get_packet().get_string_from_utf8()
            var msg = JSON.parse_string(text)
            if msg is Dictionary:
                _oasis_handle(msg)
        # Local move intent at 20 Hz; server integrates with speed cap.
        _oasis_input_accumulator += delta
        if _oasis_welcomed and match_running and not _probe_mode and _oasis_input_accumulator >= 0.05:
            _oasis_input_accumulator = 0.0
            var input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
            var touch_dir: Vector2 = hero.call("touch_move_vector") if hero != null and hero.has_method("touch_move_vector") else Vector2.ZERO
            if touch_dir.length() > 0.12:
                input_dir = touch_dir
            _oasis_send({"type": "input", "move": {"x": input_dir.x, "z": input_dir.y}})
        # Interpolate remote avatars toward authoritative positions.
        for pid in _oasis_targets.keys():
            if String(pid) == _oasis_player_id:
                continue
            var avatar = get_parent().get_node_or_null("OasisAvatar_%s" % String(pid)) if get_parent() != null else null
            if avatar != null:
                avatar.global_position = avatar.global_position.lerp(_oasis_targets[pid], clampf(10.0 * delta, 0.0, 1.0))
    elif state == WebSocketPeer.STATE_CLOSED:
        _probe_events.append("oasis_closed welcomed=%s" % str(_oasis_welcomed))
        status = "oasis-ws disconnected (offline bots still running)"
        _oasis_ws = null
        _oasis_welcomed = false
        _oasis_join_sent = false
        _update_label()

func _oasis_handle(msg: Dictionary) -> void:
    var kind := String(msg.get("type", ""))
    if kind == "welcome":
        _oasis_welcomed = true
        _oasis_player_id = String(msg.get("playerId", ""))
        _oasis_team = int(msg.get("team", -1))
        var spawn: Dictionary = msg.get("spawn", {})
        _oasis_start_pos = Vector3(float(spawn.get("x", 0)), float(spawn.get("y", 1)), float(spawn.get("z", 0)))
        _oasis_last_pos = _oasis_start_pos
        status = "oasis-ws connected (team %d, id %s)" % [_oasis_team, _oasis_player_id]
        _probe_events.append("oasis_welcome team=%d id=%s" % [_oasis_team, _oasis_player_id])
        if hero != null and not dedicated_server:
            hero.global_position = _oasis_start_pos
            hero.set("team", _oasis_team)
            hero.set("spawn_position", _oasis_start_pos)
        print("Maker net: ", status)
        if msg.get("state") is Dictionary:
            _oasis_handle(msg["state"])
        _update_label()
    elif kind == "state":
        _oasis_states_received += 1
        match_running = bool(msg.get("matchRunning", match_running))
        var sc = msg.get("score", score)
        if sc is Array and sc.size() >= 2:
            score = [int(sc[0]), int(sc[1])]
        var list: Array = msg.get("players", [])
        _oasis_max_players_seen = maxi(_oasis_max_players_seen, list.size())
        for entry in list:
            if not (entry is Dictionary):
                continue
            var pid := String(entry.get("playerId", ""))
            if pid == "":
                continue
            _oasis_players[pid] = entry
            var pos := Vector3(float(entry.get("x", 0)), float(entry.get("y", 1)), float(entry.get("z", 0)))
            _oasis_targets[pid] = pos
            if pid == _oasis_player_id:
                _oasis_last_pos = pos
                if hero != null and not dedicated_server:
                    hero.set("health", float(entry.get("hp", 680)))
                    hero.set("max_health", float(entry.get("maxHp", 680)))
                    hero.set("mana", float(entry.get("mana", 320)))
                    hero.set("gold", int(entry.get("gold", 300)))
                    hero.set("level", int(entry.get("level", 1)))
                    hero.set("kills", int(entry.get("kills", 0)))
                    hero.set("deaths", int(entry.get("deaths", 0)))
                    if hero.global_position.distance_to(pos) > 7.0:
                        hero.global_position = hero.global_position.lerp(pos, 0.6)
                    if hero.has_method("_update_label"):
                        hero.call("_update_label")
            else:
                _oasis_ensure_avatar(pid, entry)
    elif kind == "event":
        _probe_events.append("oasis_event:%s" % String(msg.get("kind", "")))
        print("Maker net oasis event: ", msg.get("kind", ""), " ", msg.get("fromId", ""), " -> ", msg.get("toId", ""))
    elif kind == "pong":
        rtt_ms = (Time.get_ticks_msec() / 1000.0 - float(msg.get("t", 0))) * 1000.0
    elif kind == "error":
        _probe_events.append("oasis_error:%s" % String(msg.get("code", "")))
        status = "oasis-ws error: %s" % String(msg.get("message", ""))

func _oasis_ensure_avatar(pid: String, entry: Dictionary) -> void:
    if get_parent() == null:
        return
    var node_name := "OasisAvatar_%s" % pid
    var avatar = get_parent().get_node_or_null(node_name)
    if avatar == null:
        avatar = Node3D.new()
        avatar.name = node_name
        var visual := MeshInstance3D.new()
        visual.name = "Visual"
        var mesh := CapsuleMesh.new()
        mesh.radius = 0.55
        mesh.height = 1.9
        visual.mesh = mesh
        var material := StandardMaterial3D.new()
        material.albedo_color = Color(0.25, 0.75, 1.0) if int(entry.get("team", 0)) == 0 else Color(1.0, 0.45, 0.3)
        visual.material_override = material
        visual.position = Vector3(0, 0.9, 0)
        avatar.add_child(visual)
        var label := Label3D.new()
        label.name = "Label"
        label.position = Vector3(0, 2.3, 0)
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 56
        label.pixel_size = 0.011
        avatar.add_child(label)
        avatar.global_position = _oasis_targets.get(pid, Vector3.ZERO)
        get_parent().add_child(avatar)
    avatar.visible = bool(entry.get("alive", true)) and bool(entry.get("connected", true))
    var lbl = avatar.get_node_or_null("Label")
    if lbl != null:
        lbl.text = "%s HP %d Lv%d" % [String(entry.get("name", "PEER")), int(entry.get("hp", 0)), int(entry.get("level", 1))]

func _oasis_probe_step() -> void:
    var now := Time.get_ticks_msec() / 1000.0
    var elapsed := now - _probe_started_at
    if elapsed >= _probe_duration:
        _oasis_write_probe_result()
        get_tree().quit()
        return
    if not _oasis_welcomed:
        return
    if not _oasis_ready_sent:
        _oasis_ready_sent = true
        _oasis_send({"type": "ready", "ready": true})
        _probe_events.append("oasis_ready_sent")
    if now < _probe_next_action:
        return
    _probe_next_action = now + 0.1
    _oasis_send({"type": "ping", "t": now})
    # Move toward nearest enemy from replicated state (or +x when alone);
    # the server integrates and replicates the authoritative position.
    var dir := Vector3(1, 0, 0) if _oasis_team == 0 else Vector3(-1, 0, 0)
    var best := 1.0e9
    for pid in _oasis_players.keys():
        if String(pid) == _oasis_player_id:
            continue
        var entry: Dictionary = _oasis_players[pid]
        if int(entry.get("team", -1)) == _oasis_team:
            continue
        var target := Vector3(float(entry.get("x", 0)), 1, float(entry.get("z", 0)))
        var dist: float = _oasis_last_pos.distance_to(target)
        if dist < best:
            best = dist
            dir = target - _oasis_last_pos
            dir.y = 0.0
            dir = dir.normalized() if dir.length() > 0.01 else Vector3.ZERO
    _oasis_send({"type": "input", "move": {"x": dir.x, "z": dir.z}})

func _oasis_write_probe_result() -> void:
    var plist: Array = []
    for pid in _oasis_players.keys():
        plist.append(_oasis_players[pid])
    var result := {
        "transport": "oasis-ws", "protocol": "oasis-net-v1",
        "player_id": _oasis_player_id, "name": player_name,
        "team": _oasis_team, "welcomed": _oasis_welcomed,
        "match_running": match_running, "score": score,
        "rtt_ms": rtt_ms, "events": _probe_events,
        "players": plist, "max_players_seen": _oasis_max_players_seen,
        "states_received": _oasis_states_received,
        "start_pos": [_oasis_start_pos.x, _oasis_start_pos.y, _oasis_start_pos.z],
        "last_pos": [_oasis_last_pos.x, _oasis_last_pos.y, _oasis_last_pos.z],
        "moved_distance": _oasis_start_pos.distance_to(_oasis_last_pos),
    }
    print("PROBE_RESULT ", JSON.stringify(result))
    if _probe_out != "":
        var file := FileAccess.open(_probe_out, FileAccess.WRITE)
        if file != null:
            file.store_string(JSON.stringify(result, "  "))
            file.close()

func _save_net_config() -> void:
    var cfg := ConfigFile.new()
    cfg.load("user://maker_net.cfg")
    cfg.set_value("net", "server_host", server_host)
    cfg.set_value("net", "server_port", server_port)
    cfg.save("user://maker_net.cfg")

func _build_server_panel() -> void:
    var layer := CanvasLayer.new()
    layer.layer = 40
    add_child(layer)
    var toggle := Button.new()
    toggle.text = "Server VPS"
    toggle.position = Vector2(16, 64)
    toggle.custom_minimum_size = Vector2(132, 44)
    layer.add_child(toggle)
    _server_panel = PanelContainer.new()
    _server_panel.position = Vector2(16, 116)
    _server_panel.custom_minimum_size = Vector2(320, 0)
    _server_panel.visible = false
    layer.add_child(_server_panel)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 8)
    _server_panel.add_child(box)
    var title := Label.new()
    title.text = "Gabung server Godot di VPS"
    box.add_child(title)
    _host_edit = LineEdit.new()
    _host_edit.placeholder_text = "Host/domain/IP VPS, mis. play.contoh.com"
    _host_edit.text = server_host
    _host_edit.custom_minimum_size = Vector2(300, 44)
    box.add_child(_host_edit)
    _port_edit = LineEdit.new()
    _port_edit.placeholder_text = "Port (default 7777)"
    _port_edit.text = str(server_port)
    _port_edit.custom_minimum_size = Vector2(300, 44)
    box.add_child(_port_edit)
    var join_btn := Button.new()
    join_btn.text = "Gabung"
    join_btn.custom_minimum_size = Vector2(300, 48)
    box.add_child(join_btn)
    toggle.pressed.connect(func() -> void: _server_panel.visible = not _server_panel.visible)
    join_btn.pressed.connect(func() -> void:
        var host_text := _host_edit.text.strip_edges()
        var port_text := int(_port_edit.text.strip_edges())
        if host_text == "":
            status = "isi host/domain VPS dulu"
            _update_label()
            return
        if port_text <= 0 or port_text > 65535:
            port_text = DEFAULT_PORT
        _server_panel.visible = false
        join_game(host_text, port_text)
    )

func _update_label() -> void:
    if net_label != null:
        net_label.text = "Net: " + status + ("  peers %d" % peer_count() if is_online() else "") + ("  room " + my_room if my_room != "" else "")
`;

/** Deploy package for the Godot dedicated server on a VPS (not LAN/local). */
export const VPS_SERVER_FILES: Array<{ path: string; content: string }> = [
  {
    path: 'server/README-VPS.md',
    content: [
      '# Server Godot di VPS',
      '',
      'Ini server dedicated Godot (ENet), bukan server LAN/lokal dan bukan server Node.',
      '',
      '## 1. Export binary server (Linux x86_64)',
      'Di Godot 4.7.2 buka proyek ini, pasang export templates, lalu export preset',
      '"Linux Dedicated Server" (export_presets.cfg sudah disertakan) ke server/game-server.x86_64.',
      'Atau pakai workflow GitHub Actions build-game-server.yml dari OpenGame.',
      '',
      '## 2. Pasang di VPS (Ubuntu/Debian)',
      '```bash',
      'sudo useradd --system --home /opt/game-server --shell /usr/sbin/nologin game-server || true',
      'sudo mkdir -p /opt/game-server',
      'sudo cp game-server.x86_64 game-server.pck run.sh /opt/game-server/ 2>/dev/null || sudo cp game-server.x86_64 run.sh /opt/game-server/',
      'sudo chmod +x /opt/game-server/game-server.x86_64 /opt/game-server/run.sh',
      'sudo cp game-server.service /etc/systemd/system/',
      'sudo systemctl daemon-reload',
      'sudo systemctl enable --now game-server',
      'sudo systemctl status game-server',
      '```',
      '',
      '## 3. Firewall',
      'Buka UDP 7777 di firewall VPS dan panel cloud:',
      '```bash',
      'sudo ufw allow 7777/udp',
      '```',
      '',
      '## 4. Gabung dari game',
      'Tekan tombol "Server VPS" di dalam game, isi host/domain/IP VPS dan port 7777, lalu Gabung.',
      'Alamat tersimpan di user://maker_net.cfg. CLI: --join=<host> --port=7777.',
      '',
      'Catatan jujur: ENet UDP tanpa TLS/akun/matchmaking. Jangan buka publik tanpa',
      'membatasi port dan memantau log: journalctl -u game-server -f.',
      '',
    ].join('\n'),
  },
  {
    path: 'server/run.sh',
    content: '#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")"\nexec ./game-server.x86_64 --headless -- --server --port="${GAME_SERVER_PORT:-7777}"\n',
  },
  {
    path: 'server/game-server.service',
    content: [
      '[Unit]',
      'Description=Godot dedicated game server (OASIS Maker)',
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      'User=game-server',
      'WorkingDirectory=/opt/game-server',
      'Environment=GAME_SERVER_PORT=7777',
      'ExecStart=/opt/game-server/run.sh',
      'Restart=on-failure',
      'RestartSec=3',
      'NoNewPrivileges=true',
      'PrivateTmp=true',
      'ProtectSystem=strict',
      'ProtectHome=true',
      'ReadWritePaths=/opt/game-server',
      '',
      '[Install]',
      'WantedBy=multi-user.target',
      '',
    ].join('\n'),
  },
  {
    path: 'export_presets.cfg',
    content: [
      '[preset.0]',
      '',
      'name="Linux Dedicated Server"',
      'platform="Linux"',
      'runnable=true',
      'dedicated_server=true',
      'custom_features=""',
      'export_filter="all_resources"',
      'include_filter=""',
      'exclude_filter=""',
      'export_path="server/game-server.x86_64"',
      'encryption_include_filters=""',
      'encryption_exclude_filters=""',
      'encrypt_pck=false',
      'encrypt_directory=false',
      'script_export_mode=2',
      '',
      '[preset.0.options]',
      '',
      'custom_template/debug=""',
      'custom_template/release=""',
      'variant/extensions_support=false',
      'variant/thread_support=false',
      'vram_texture_compression/for_desktop=true',
      'vram_texture_compression/import_etc2_astc=false',
      'binary_format/architecture="x86_64"',
      'binary_format/embed_pck=false',
      'texture_format/s3tc_bptc=true',
      'texture_format/etc2_astc=false',
      'ssh_remote_deploy/enabled=false',
      '',
    ].join('\n'),
  },
];
