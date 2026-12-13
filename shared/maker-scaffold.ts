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
  const moba = /(moba|5v5|lane|turret|hero)/.test(context);
  // Offline MOBA melawan AI/bot bukan multiplayer jaringan: deklarasi
  // multiplayer yang dinegasikan atau dalam konteks offline tidak
  // mengaktifkan scaffold LAN. Flag eksplisit brief.multiplayer menang.
  const offlineContext = /(offline|tanpa multiplayer|no multiplayer|melawan ai|ai utility)/.test(context);
  const declaredItems = [
    ...(brief.features ?? []).map((feature) => String(feature)),
    ...(brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`),
    brief.prompt,
  ];
  const declaredMultiplayer = declaredItems.some((item) =>
    /(multiplayer|multi-player|enet)/.test(item.toLowerCase())
    && !/(tanpa|bukan|no |not |non-|offline|bot|\bai\b|lawan komputer)/.test(item.toLowerCase()));
  return {
    moba,
    skeletal: brief.skeletalAnimation === true
      || /(skeletal|skeleton|rigged|retarget|animasi tulang)/.test(context),
    multiplayer: brief.multiplayer === true || (!offlineContext && declaredMultiplayer),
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
const TASK_SYSTEMS: Array<{ system: string; pattern: RegExp }> = [
  { system: 'skeletal animation rig', pattern: /(skeletal|skeleton|rig|animasi|animation)/ },
  { system: 'LAN multiplayer session', pattern: /(multiplayer|multi-player|enet|lan\b|online|jaringan)/ },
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

/** Map each preview task to an implemented scaffold system, or report it. */
export function mapPreviewTasks(
  tasks: Array<{ id?: string; title?: string; kind?: string }> | undefined,
): PreviewTaskMapping {
  const mapped: PreviewTaskMapping['mapped'] = [];
  const unmapped: string[] = [];
  for (const task of tasks ?? []) {
    const title = (task.title ?? task.id ?? '').trim();
    if (!title) continue;
    const haystack = `${title} ${task.kind ?? ''}`.toLowerCase();
    const hit = TASK_SYSTEMS.find((entry) => entry.pattern.test(haystack));
    if (hit) mapped.push({ title, system: hit.system });
    else unmapped.push(title);
  }
  return { mapped, unmapped };
}

/** Human-readable list of systems the synthesized scaffold implements. */
export function scaffoldSystemList(features: ScaffoldFeatures): string[] {
  const systems = ['arena with three lanes and two bases', 'hero movement, basic attack, skills, shop and respawn', 'procedural skeletal animation rig (Skeleton3D + BoneAttachment3D body parts + AnimationPlayer idle/run/attack/skill/death) on hero, bots and minions', 'HUD with health, gold, level and objective'];
  if (features.multiplayer) systems.push('ENet LAN multiplayer scaffold (host/join, peer avatars replicated with MultiplayerSpawner + MultiplayerSynchronizer; no online matchmaking or authoritative server)');
  if (features.minions) systems.push('minion waves that push the mid lane');
  if (features.turrets) systems.push('turrets that target and shoot enemy units');
  if (features.bots) systems.push('5v5 roster: player plus 4 ally bots against 5 enemy bots (top/mid/bottom/support/roam roles) that follow lanes, fight, heal and retreat');
  if (features.jungle) systems.push('a neutral jungle camp that fights back and respawns');
  systems.push('win/lose condition when a base is destroyed');
  return systems;
}

const UNIT_HELPERS = `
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

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 64
        label.pixel_size = 0.012
        label.text = "%s %d/%d" % [display_name, int(ceil(health)), int(max_health)]
`;

export const SCAFFOLD_HERO_GD = `extends CharacterBody3D
## Player hero: WASD/arrows move, Space/F basic attack, Q area skill,
## E heal, B buy an item with gold. Dies and respawns at the ally base.

signal died(unit, attacker)

const SPEED := 14.0
const ARENA_LIMIT := 56.0

var team := 0
var unit_kind := "hero"
var display_name := "HERO"
var max_health := 650.0
var health := 650.0
var alive := true
var damage := 70.0
var attack_range := 7.5
var gold := 300
var level := 1
var xp := 0
var xp_next := 100
var items_bought := 0
var attack_cooldown_left := 0.0
var q_cooldown_left := 0.0
var e_cooldown_left := 0.0
var respawn_left := 0.0
var spawn_position := Vector3.ZERO
var touch_active := false
var touch_origin := Vector2.ZERO
var touch_current := Vector2.ZERO

func _ready() -> void:
    add_to_group("combat_units")
    collision_layer = 2
    collision_mask = 4
    spawn_position = global_position
    _attach_rig(1.0)
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null) -> void:
    if not alive:
        return
    health -= amount
    if health <= 0.0:
        health = 0.0
        alive = false
        # Stay visible: the rig plays the death animation while the
        # respawn timer runs, then _respawn returns it to idle.
        velocity = Vector3.ZERO
        respawn_left = 5.0
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        died.emit(self, attacker)
    _update_label()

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
        max_health += 90.0
        health += 90.0
        damage += 8.0
    _update_label()

func _respawn() -> void:
    global_position = spawn_position
    health = max_health
    alive = true
    visible = true
    var collision = get_node_or_null("Collision")
    if collision != null:
        collision.set_deferred("disabled", false)
    _update_label()

func _jump() -> void:
    if alive and global_position.y <= 1.05:
        velocity.y = 11.0

func _basic_attack() -> void:
    if attack_cooldown_left > 0.0:
        return
    var target = _nearest_enemy(attack_range)
    if target == null:
        return
    attack_cooldown_left = 0.8
    _play_rig_action("attack")
    target.call("take_damage", damage, self)
    _sfx("attack")

func _sfx(kind: String) -> void:
    var parent = get_parent()
    if parent != null and parent.has_method("play_sfx"):
        parent.call("play_sfx", kind)

func _skill_q() -> void:
    if q_cooldown_left > 0.0:
        return
    q_cooldown_left = 6.0
    _play_rig_action("skill")
    _sfx("skill")
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) == team:
            continue
        if not bool(unit.call("is_alive")):
            continue
        if global_position.distance_to(unit.global_position) <= 9.0:
            unit.call("take_damage", 130.0 + 10.0 * float(level), self)

func _skill_e() -> void:
    if e_cooldown_left > 0.0:
        return
    e_cooldown_left = 10.0
    _play_rig_action("skill")
    _sfx("heal")
    heal(160.0 + 15.0 * float(level))

func _buy_item() -> void:
    if gold < 200:
        return
    gold -= 200
    _sfx("shop")
    items_bought += 1
    damage += 15.0
    max_health += 100.0
    heal(100.0)

func touch_move_vector() -> Vector2:
    if not touch_active:
        return Vector2.ZERO
    var drag := touch_current - touch_origin
    if drag.length() < 12.0:
        return Vector2.ZERO
    return drag.normalized() * clampf(drag.length() / 90.0, 0.0, 1.0)

func _unhandled_input(event: InputEvent) -> void:
    # Virtual joystick: drag anywhere on the left half of the screen.
    # HUD buttons on the right consume their own touches first.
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
    if not alive:
        respawn_left -= delta
        if respawn_left <= 0.0:
            _respawn()
        return
    var input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
    var touch_dir := touch_move_vector()
    if touch_dir.length() > 0.12:
        input_dir = touch_dir
    var direction := Vector3(input_dir.x, 0.0, input_dir.y)
    velocity.x = direction.x * SPEED
    velocity.z = direction.z * SPEED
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
    if Input.is_physical_key_pressed(KEY_B):
        _buy_item()
${UNIT_HELPERS}`;

export const SCAFFOLD_BOT_GD = `extends CharacterBody3D
## Lane bot / neutral jungle camp. Team comes from the node name:
## Ally* is team 0, Enemy* is team 1, anything else is neutral (team 2)
## and guards its spawn point instead of following a lane.

signal died(unit, attacker)

const ARENA_LIMIT := 56.0

var team := 2
var unit_kind := "bot"
var display_name := "BOT"
var max_health := 600.0
var health := 600.0
var alive := true
var damage := 45.0
var attack_range := 6.5
var aggro_range := 15.0
var move_speed := 6.5
var gold := 300
var level := 1
var xp := 0
var xp_next := 100
var attack_cooldown_left := 0.0
var heal_cooldown_left := 0.0
var skill_cooldown_left := 6.0
var respawn_left := 0.0
var retreating := false
var spawn_position := Vector3.ZERO
var waypoints: Array[Vector3] = []
var waypoint_index := 0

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
        max_health = 900.0
        health = 900.0
        damage = 35.0
        aggro_range = 9.0
    _apply_role()
    waypoints = _lane_waypoints()
    _attach_rig(1.45 if unit_kind == "jungle" else 1.0)
    _update_label()

func _apply_role() -> void:
    # Role comes from the node name suffix (builder cannot set exports).
    if name.contains("Top"):
        display_name = display_name + " TOP"
        max_health = 820.0
        damage = 36.0
    elif name.contains("Mid"):
        display_name = display_name + " MID"
        max_health = 560.0
        damage = 62.0
    elif name.contains("Support"):
        display_name = display_name + " SUPPORT"
        max_health = 520.0
        damage = 26.0
        move_speed = 6.0
    elif name.contains("Bottom"):
        display_name = display_name + " BOTTOM"
        max_health = 540.0
        damage = 56.0
        attack_range = 9.0
    elif name.contains("Roam"):
        display_name = display_name + " ROAM"
        max_health = 600.0
        damage = 44.0
        move_speed = 8.0
    health = max_health

func _lane_waypoints() -> Array[Vector3]:
    if team == 2:
        return []
    var mid: Array[Vector3] = [
        Vector3(-30, 1, 30), Vector3(-18, 1, 18), Vector3(0, 1, 0),
        Vector3(18, 1, -18), Vector3(30, 1, -30), Vector3(42, 1, -42), Vector3(46, 1, -46),
    ]
    var top: Array[Vector3] = [
        Vector3(-48, 1, 0), Vector3(-48, 1, -52), Vector3(0, 1, -52),
        Vector3(48, 1, -52), Vector3(46, 1, -46),
    ]
    var bottom: Array[Vector3] = [
        Vector3(-46, 1, 46), Vector3(0, 1, 52), Vector3(48, 1, 52),
        Vector3(48, 1, 0), Vector3(46, 1, -46),
    ]
    var route := mid
    if name.contains("Top"):
        route = top
    elif name.contains("Bottom"):
        route = bottom
    if team == 1:
        route.reverse()
    return route

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null) -> void:
    if not alive:
        return
    health -= amount
    if health <= 0.0:
        health = 0.0
        alive = false
        velocity = Vector3.ZERO
        respawn_left = 20.0 if unit_kind == "jungle" else 6.0
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        died.emit(self, attacker)
    _update_label()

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
        max_health += 80.0
        health += 80.0
        damage += 6.0
    _update_label()

func _respawn() -> void:
    global_position = spawn_position
    health = max_health
    alive = true
    visible = true
    retreating = false
    waypoint_index = 0
    var collision = get_node_or_null("Collision")
    if collision != null:
        collision.set_deferred("disabled", false)
    _update_label()

func _move_toward(goal: Vector3, delta: float) -> void:
    var to_goal := goal - global_position
    to_goal.y = 0.0
    if to_goal.length() < 0.4:
        velocity = Vector3.ZERO
        return
    var direction := to_goal.normalized()
    velocity = direction * move_speed
    velocity.y = 0.0
    move_and_slide()
    global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.y = 1.0
    look_at(global_position + direction, Vector3.UP)

func _nearest_wounded_ally(max_range: float):
    var best = null
    var best_ratio := 0.95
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

func _physics_process(delta: float) -> void:
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    if not alive:
        respawn_left -= delta
        if respawn_left <= 0.0:
            _respawn()
        return
    if team == 2:
        var intruder = _nearest_enemy(aggro_range)
        if intruder != null:
            if global_position.distance_to(intruder.global_position) <= attack_range:
                if attack_cooldown_left <= 0.0:
                    attack_cooldown_left = 1.0
                    _play_rig_action("attack")
                    intruder.call("take_damage", damage, self)
            else:
                _move_toward(intruder.global_position, delta)
        elif global_position.distance_to(spawn_position) > 1.0:
            _move_toward(spawn_position, delta)
            heal(30.0 * delta)
        return
    if name.contains("Support"):
        heal_cooldown_left = maxf(0.0, heal_cooldown_left - delta)
        if heal_cooldown_left <= 0.0:
            var patient = _nearest_wounded_ally(14.0)
            if patient != null:
                heal_cooldown_left = 4.0
                _play_rig_action("skill")
                patient.call("heal", 70.0)
    if health_ratio() < 0.25:
        retreating = true
    elif health_ratio() > 0.65:
        retreating = false
    if retreating:
        _move_toward(spawn_position, delta)
        if global_position.distance_to(spawn_position) < 12.0:
            heal(50.0 * delta)
        return
    skill_cooldown_left = maxf(0.0, skill_cooldown_left - delta)
    var target = _nearest_enemy(aggro_range)
    if target != null:
        if skill_cooldown_left <= 0.0 and global_position.distance_to(target.global_position) <= 8.0:
            skill_cooldown_left = 9.0
            _play_rig_action("skill")
            for unit in get_tree().get_nodes_in_group("combat_units"):
                if unit == self or int(unit.get("team")) == team:
                    continue
                if bool(unit.call("is_alive")) and global_position.distance_to(unit.global_position) <= 7.5:
                    unit.call("take_damage", 70.0, self)
            var parent = get_parent()
            if parent != null and parent.has_method("play_sfx"):
                parent.call("play_sfx", "skill")
        if global_position.distance_to(target.global_position) <= attack_range:
            velocity = Vector3.ZERO
            if attack_cooldown_left <= 0.0:
                attack_cooldown_left = 0.9
                _play_rig_action("attack")
                target.call("take_damage", damage, self)
        else:
            _move_toward(target.global_position, delta)
        return
    if waypoint_index < waypoints.size():
        var goal := waypoints[waypoint_index]
        if global_position.distance_to(goal) < 2.0:
            waypoint_index += 1
        else:
            _move_toward(goal, delta)
${UNIT_HELPERS}`;

export const SCAFFOLD_MINION_GD = `extends CharacterBody3D
## Lane minion spawned in waves by the main script. setup() is called
## before add_child(), so _ready() sees the final team and stats.

signal died(unit, attacker)

const ARENA_LIMIT := 56.0

var team := 0
var unit_kind := "minion"
var display_name := "MINION"
var max_health := 320.0
var health := 320.0
var alive := true
var damage := 18.0
var attack_range := 4.5
var aggro_range := 13.0
var move_speed := 5.0
var reward_gold := 20
var reward_xp := 30
var attack_cooldown_left := 0.0
var waypoints: Array[Vector3] = []
var waypoint_index := 0

func setup(p_team: int, p_waypoints: Array[Vector3], p_health: float, p_damage: float, p_speed: float, p_display_name: String) -> void:
    team = p_team
    waypoints = p_waypoints
    max_health = p_health
    health = p_health
    damage = p_damage
    move_speed = p_speed
    display_name = p_display_name

func _ready() -> void:
    add_to_group("combat_units")
    collision_layer = 2
    collision_mask = 0
    _attach_rig(1.2 if display_name == "SIEGE" else 0.75)
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null) -> void:
    if not alive:
        return
    health -= amount
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        # Play the rig death animation, then free the corpse.
        var collision = get_node_or_null("Collision")
        if collision != null:
            collision.set_deferred("disabled", true)
        _play_rig_action("death")
        await get_tree().create_timer(0.95).timeout
        queue_free()
        return
    _update_label()

func _physics_process(delta: float) -> void:
    if not alive:
        return
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    var target = _nearest_enemy(aggro_range)
    if target != null:
        if global_position.distance_to(target.global_position) <= attack_range:
            velocity = Vector3.ZERO
            if attack_cooldown_left <= 0.0:
                attack_cooldown_left = 1.0
                _play_rig_action("attack")
                target.call("take_damage", damage, self)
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
    var to_goal := goal - global_position
    to_goal.y = 0.0
    if to_goal.length() < 0.4:
        velocity = Vector3.ZERO
        return
    var direction := to_goal.normalized()
    velocity = direction * move_speed
    velocity.y = 0.0
    move_and_slide()
    global_position.x = clampf(global_position.x, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.z = clampf(global_position.z, -ARENA_LIMIT, ARENA_LIMIT)
    global_position.y = 1.0
    look_at(global_position + direction, Vector3.UP)
${UNIT_HELPERS}`;

export const SCAFFOLD_TURRET_GD = `extends StaticBody3D
## Defensive turret: acquires the nearest enemy in range (minions and bots
## before the hero), fires a visible projectile, and can be destroyed.

signal died(unit, attacker)

var team := 0
var unit_kind := "turret"
var display_name := "TURRET"
var max_health := 1300.0
var health := 1300.0
var alive := true
var damage := 95.0
var attack_range := 17.0
var cooldown_left := 0.0
var projectiles: Array = []

func _ready() -> void:
    add_to_group("combat_units")
    add_to_group("turrets")
    collision_layer = 4
    collision_mask = 0
    team = 0 if name.begins_with("Ally") else 1
    display_name = "ALLY TURRET" if team == 0 else "ENEMY TURRET"
    _update_label()

func is_alive() -> bool:
    return alive

func health_ratio() -> float:
    return clampf(health / max_health, 0.0, 1.0)

func take_damage(amount: float, attacker = null) -> void:
    if not alive:
        return
    health -= amount
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        queue_free()
        return
    _update_label()

func _acquire_target():
    var best = null
    var best_score := 1.0e9
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit == self or int(unit.get("team")) == team:
            continue
        if not bool(unit.call("is_alive")):
            continue
        var distance := global_position.distance_to(unit.global_position)
        if distance > attack_range:
            continue
        # Prefer lane units over the hero, like a MOBA turret.
        var score := distance + (100.0 if String(unit.get("unit_kind")) == "hero" else 0.0)
        if score < best_score:
            best_score = score
            best = unit
    return best

func _fire(target) -> void:
    var projectile := MeshInstance3D.new()
    var mesh := SphereMesh.new()
    mesh.radius = 0.28
    mesh.height = 0.56
    projectile.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(1.0, 0.55, 0.1)
    material.emission_enabled = true
    material.emission = Color(1.0, 0.4, 0.05)
    projectile.material_override = material
    add_child(projectile)
    projectile.global_position = global_position + Vector3(0, 4.5, 0)
    projectiles.append({"node": projectile, "target": target})

func _process(delta: float) -> void:
    if not alive:
        return
    cooldown_left = maxf(0.0, cooldown_left - delta)
    if cooldown_left <= 0.0:
        var target = _acquire_target()
        if target != null:
            cooldown_left = 1.3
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
        if to_goal.length() <= 30.0 * delta + 0.6:
            target.call("take_damage", damage, self)
            node.queue_free()
            continue
        node.global_position += to_goal.normalized() * 30.0 * delta
        remaining.append(entry)
    projectiles = remaining

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 64
        label.pixel_size = 0.012
        label.text = "%s %d/%d" % [display_name, int(ceil(health)), int(max_health)]
`;

export const SCAFFOLD_BASE_GD = `extends StaticBody3D
## Team base. Protected until at least one of its turrets has fallen;
## destroying it ends the match (the main script shows victory/defeat).

signal died(unit, attacker)

var team := 0
var unit_kind := "base"
var display_name := "BASE"
var max_health := 2200.0
var health := 2200.0
var alive := true
var initial_turrets := 0

func _ready() -> void:
    add_to_group("combat_units")
    add_to_group("bases")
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
    var own_alive := 0
    for turret in get_tree().get_nodes_in_group("turrets"):
        if int(turret.get("team")) == team and bool(turret.call("is_alive")):
            own_alive += 1
    if initial_turrets == 0:
        initial_turrets = own_alive
    return initial_turrets > 0 and own_alive >= initial_turrets

func take_damage(amount: float, attacker = null) -> void:
    if not alive or is_protected():
        return
    health -= amount
    if health <= 0.0:
        health = 0.0
        alive = false
        died.emit(self, attacker)
        queue_free()
        return
    _update_label()

func _process(delta: float) -> void:
    var crystal = get_node_or_null("Crystal")
    if crystal != null:
        crystal.rotate_y(1.2 * delta)

func _update_label() -> void:
    var label = get_node_or_null("Label")
    if label != null:
        label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
        label.font_size = 72
        label.pixel_size = 0.012
        var suffix := " (protected)" if is_protected() else ""
        label.text = "%s %d/%d%s" % [display_name, int(ceil(health)), int(max_health), suffix]
`;

/**
 * Main scene script. `__MAKER_MINION_WAVES__` is replaced by the planner
 * with true/false so non-MOBA briefs do not get lane waves they never
 * asked for; everything else (HUD, rewards, win condition) always runs.
 */
export const SCAFFOLD_MAIN_GD = `extends Node3D
## Maker gameplay scaffold orchestrator: minion waves, kill rewards,
## HUD updates, and the base-destruction win condition.
## Controls: WASD/arrows move, Space/F attack, Q skill, E heal, B shop.

const ENABLE_MINION_WAVES := __MAKER_MINION_WAVES__
const MinionScript = preload("res://scripts/minion.gd")

var wave_timer := 3.0
var wave_number := 0
var game_over := false
var match_time := 0.0
var ally_kills := 0
var enemy_kills := 0
var hero_kills := 0
var hero_deaths := 0
var hero = null
var health_bar = null
var health_label = null
var gold_label = null
var skill_label = null
var objective_label = null
var score_label = null
var sfx_players: Array = []
var sfx_index := 0
var last_sfx := ""

func play_sfx(kind: String) -> void:
    # Procedural tone SFX: no audio assets are generated by the brief, so
    # feedback sounds are synthesized as short sine envelopes at runtime.
    last_sfx = kind
    if sfx_players.is_empty():
        for i in range(6):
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
        data[i] = int(clampf(128.0 + sample * 90.0, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var player = sfx_players[sfx_index % sfx_players.size()]
    sfx_index += 1
    player.stream = stream
    player.play()

func _ready() -> void:
    hero = get_node_or_null("Hero")
    health_bar = get_node_or_null("Hud/HealthBar")
    health_label = get_node_or_null("Hud/HealthLabel")
    gold_label = get_node_or_null("Hud/GoldLabel")
    skill_label = get_node_or_null("Hud/SkillLabel")
    objective_label = get_node_or_null("Hud/ObjectiveLabel")
    score_label = get_node_or_null("Hud/ScoreLabel")
    for unit in get_tree().get_nodes_in_group("combat_units"):
        if unit.has_signal("died"):
            unit.died.connect(_on_unit_died)
    _wire_button("Hud/AttackButton", "_basic_attack")
    _wire_button("Hud/SkillQButton", "_skill_q")
    _wire_button("Hud/SkillEButton", "_skill_e")
    _wire_button("Hud/ShopButton", "_buy_item")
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
        objective_label.text = "Objective: destroy an enemy turret, then the enemy base."
    print("Maker scaffold ready. WASD move, Space attack, Q skill, E heal, B shop.")

func _wire_button(node_path: String, method: String) -> void:
    var button = get_node_or_null(node_path)
    if button != null and hero != null:
        button.pressed.connect(func() -> void: hero.call(method))

func _process(delta: float) -> void:
    if not game_over:
        match_time += delta
    _update_hud()
    if game_over or not ENABLE_MINION_WAVES:
        return
    wave_timer -= delta
    if wave_timer <= 0.0:
        wave_timer = 25.0
        _spawn_wave()

func _update_hud() -> void:
    if hero == null or not is_instance_valid(hero):
        return
    if health_bar != null:
        health_bar.max_value = hero.get("max_health")
        health_bar.value = hero.get("health")
    if health_label != null:
        health_label.text = "HP %d/%d  Lv %d" % [int(hero.get("health")), int(hero.get("max_health")), int(hero.get("level"))]
    if gold_label != null:
        gold_label.text = "Gold %d  Items %d (B: buy 200g)" % [int(hero.get("gold")), int(hero.get("items_bought"))]
    if skill_label != null:
        skill_label.text = "Space attack  Q skill %.0fs  E heal %.0fs" % [float(hero.get("q_cooldown_left")), float(hero.get("e_cooldown_left"))]
    if score_label != null:
        var minutes := int(match_time) / 60
        var seconds := int(match_time) % 60
        score_label.text = "ALLY %d - %d ENEMY   %02d:%02d   K/D %d/%d" % [ally_kills, enemy_kills, minutes, seconds, hero_kills, hero_deaths]

func _lane_waypoints(team: int) -> Array[Vector3]:
    var route: Array[Vector3] = [
        Vector3(-30, 1, 30), Vector3(-18, 1, 18), Vector3(0, 1, 0),
        Vector3(18, 1, -18), Vector3(30, 1, -30), Vector3(42, 1, -42),
        Vector3(46, 1, -46),
    ]
    if team == 1:
        route.reverse()
    return route

func _spawn_minion(team: int, offset: Vector3, siege: bool) -> void:
    var minion = CharacterBody3D.new()
    minion.set_script(MinionScript)
    var start := Vector3(-44, 1, 44) if team == 0 else Vector3(44, 1, -44)
    minion.position = start + offset
    var health := 850.0 if siege else 320.0
    var damage := 30.0 if siege else 18.0
    var label_text := "SIEGE" if siege else "MINION"
    minion.call("setup", team, _lane_waypoints(team), health, damage, 5.0, label_text)
    var visual := MeshInstance3D.new()
    visual.name = "Visual"
    var mesh := CapsuleMesh.new()
    mesh.radius = 0.75 if siege else 0.45
    mesh.height = 2.4 if siege else 1.5
    visual.mesh = mesh
    var material := StandardMaterial3D.new()
    material.albedo_color = Color(0.25, 0.55, 1.0) if team == 0 else Color(1.0, 0.35, 0.3)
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
    if alive_minions > 30:
        return
    for team in [0, 1]:
        var side := 1.0 if team == 0 else -1.0
        _spawn_minion(team, Vector3(2.0 * side, 0, 0), false)
        _spawn_minion(team, Vector3(0, 0, 2.0 * side), false)
        _spawn_minion(team, Vector3(-2.0 * side, 0, -2.0 * side), false)
        if wave_number % 3 == 0:
            _spawn_minion(team, Vector3(4.0 * side, 0, 4.0 * side), true)
    print("Minion wave ", wave_number, " spawned.")

func _on_unit_died(unit, attacker) -> void:
    var kind := String(unit.get("unit_kind"))
    if kind == "bot" or kind == "hero":
        if int(unit.get("team")) == 1:
            ally_kills += 1
        elif int(unit.get("team")) == 0:
            enemy_kills += 1
        if is_instance_valid(attacker) and attacker == hero:
            hero_kills += 1
        if unit == hero:
            hero_deaths += 1
    if is_instance_valid(attacker) and attacker.has_method("gain_rewards"):
        var reward_gold := 0
        var reward_xp := 0
        match kind:
            "minion":
                reward_gold = 20
                reward_xp = 30
            "bot", "hero":
                reward_gold = 200
                reward_xp = 150
            "turret":
                reward_gold = 250
                reward_xp = 100
            "jungle":
                reward_gold = 120
                reward_xp = 120
                if attacker.has_method("heal"):
                    attacker.call("heal", 200.0)
        if reward_gold > 0:
            attacker.call("gain_rewards", reward_gold, reward_xp)
    if kind == "turret" or kind == "hero" or kind == "bot":
        play_sfx("death")
    if kind == "turret" and objective_label != null and not game_over:
        objective_label.text = "A turret has fallen. The base on that side is now vulnerable."
    if kind == "base" and not game_over:
        game_over = true
        var victory := int(unit.get("team")) == 1
        if objective_label != null:
            objective_label.text = "VICTORY! Enemy base destroyed." if victory else "DEFEAT. Your base was destroyed."
        play_sfx("victory" if victory else "defeat")
        print("Match over: ", "victory" if victory else "defeat")
`;

export const SCAFFOLD_CAMERA_RIG_GD = `extends Node3D
## Smooth camera follow for the hero.

@export var target_path: NodePath = NodePath("../Hero")
@export var follow_speed := 6.0

var _target: Node3D

func _ready() -> void:
    _target = get_node_or_null(target_path) as Node3D

func _process(delta: float) -> void:
    if _target == null:
        return
    var goal := Vector3(_target.global_position.x, 0.0, _target.global_position.z)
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
## 2D scaffold orchestrator: runtime HUD, coin count, win condition.
## Collect every coin, then reach the flag. WASD/arrows move, Space attacks.

var player = null
var goal = null
var hud_label: Label = null
var total_coins := 0
var won := false

func _ready() -> void:
    player = get_node_or_null("Player")
    goal = get_node_or_null("Goal")
    total_coins = get_tree().get_nodes_in_group("coins2d").size()
    var layer := CanvasLayer.new()
    add_child(layer)
    hud_label = Label.new()
    hud_label.position = Vector2(24, 18)
    hud_label.add_theme_font_size_override("font_size", 28)
    layer.add_child(hud_label)
    print("Maker 2D scaffold ready. Collect coins, avoid or fight enemies, reach the flag.")

func _process(_delta: float) -> void:
    if player == null or hud_label == null:
        return
    var coins := int(player.get("coins"))
    if won:
        hud_label.text = "YOU WIN! Coins %d/%d" % [coins, total_coins]
        return
    hud_label.text = "HP %d  Coins %d/%d  %s" % [
        int(player.get("health")), coins, total_coins,
        "Reach the flag!" if coins >= total_coins else "Collect every coin, then reach the flag.",
    ]
    if goal != null and coins >= total_coins:
        var visual = goal.get_node_or_null("Visual")
        if visual != null:
            visual.color = Color(0.2, 0.95, 0.4)
        if player.global_position.distance_to(goal.global_position) < 70.0:
            won = true
`;

export const SCAFFOLD_2D_PLAYER_GD = `extends CharacterBody2D
## Player: WASD/arrows move, Space attacks the nearest enemy in range.
## Collects coins, takes contact damage, respawns at spawn when defeated.

const SPEED := 320.0

var max_health := 100.0
var health := 100.0
var coins := 0
var damage := 34.0
var attack_range := 95.0
var attack_cooldown_left := 0.0
var spawn_position := Vector2.ZERO

func _ready() -> void:
    add_to_group("player2d")
    spawn_position = global_position

func is_alive() -> bool:
    return health > 0.0

func gain_coin() -> void:
    coins += 1

func take_damage(amount: float) -> void:
    health -= amount
    if health <= 0.0:
        health = max_health
        global_position = spawn_position
        print("Player defeated; respawned at spawn.")

func _attack() -> void:
    if attack_cooldown_left > 0.0:
        return
    var best = null
    var best_distance := attack_range
    for enemy in get_tree().get_nodes_in_group("enemies2d"):
        var distance := global_position.distance_to(enemy.global_position)
        if distance <= best_distance:
            best_distance = distance
            best = enemy
    if best != null:
        attack_cooldown_left = 0.45
        best.call("take_damage", damage)

func _physics_process(delta: float) -> void:
    attack_cooldown_left = maxf(0.0, attack_cooldown_left - delta)
    var direction := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
    velocity = direction * SPEED
    move_and_slide()
    global_position.x = clampf(global_position.x, 40.0, 1240.0)
    global_position.y = clampf(global_position.y, 40.0, 680.0)
    if Input.is_physical_key_pressed(KEY_SPACE) or Input.is_physical_key_pressed(KEY_F):
        _attack()
`;

export const SCAFFOLD_2D_ENEMY_GD = `extends CharacterBody2D
## Enemy: patrols around its spawn, chases the player when close, and
## deals contact damage on a cooldown. Defeated by player attacks.

var max_health := 70.0
var health := 70.0
var damage := 12.0
var patrol_speed := 90.0
var chase_speed := 150.0
var spawn_position := Vector2.ZERO
var patrol_direction := 1.0
var damage_cooldown_left := 0.0

func _ready() -> void:
    add_to_group("enemies2d")
    spawn_position = global_position

func is_alive() -> bool:
    return health > 0.0

func take_damage(amount: float) -> void:
    health -= amount
    if health <= 0.0:
        queue_free()

func _physics_process(delta: float) -> void:
    damage_cooldown_left = maxf(0.0, damage_cooldown_left - delta)
    var players := get_tree().get_nodes_in_group("player2d")
    var player = players[0] if players.size() > 0 else null
    if player != null and global_position.distance_to(player.global_position) < 240.0:
        var to_player: Vector2 = player.global_position - global_position
        if to_player.length() > 46.0:
            velocity = to_player.normalized() * chase_speed
        else:
            velocity = Vector2.ZERO
            if damage_cooldown_left <= 0.0:
                damage_cooldown_left = 0.8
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
## Explorer scaffold orchestrator for non-combat 3D briefs: collect every
## orb, then reach the beacon. WASD/touch-drag move, Space or JUMP jumps.

var hero = null
var beacon = null
var objective_label = null
var health_bar = null
var health_label = null
var total_orbs := 0
var collected_orbs := 0
var won := false
var last_sfx := ""
var sfx_players: Array = []
var sfx_index := 0

func play_sfx(kind: String) -> void:
    last_sfx = kind
    if sfx_players.is_empty():
        for i in range(4):
            var player := AudioStreamPlayer.new()
            add_child(player)
            sfx_players.append(player)
    var frequency := 880.0 if kind == "orb" else 784.0
    var duration := 0.18 if kind == "orb" else 0.6
    var sample_rate := 22050
    var frames := int(sample_rate * duration)
    var data := PackedByteArray()
    data.resize(frames)
    for i in range(frames):
        var t := float(i) / float(sample_rate)
        var envelope := 1.0 - float(i) / float(frames)
        data[i] = int(clampf(128.0 + sin(TAU * frequency * t) * envelope * 90.0, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var player = sfx_players[sfx_index % sfx_players.size()]
    sfx_index += 1
    player.stream = stream
    player.play()

func _ready() -> void:
    hero = get_node_or_null("Hero")
    beacon = get_node_or_null("Beacon")
    objective_label = get_node_or_null("Hud/ObjectiveLabel")
    health_bar = get_node_or_null("Hud/HealthBar")
    health_label = get_node_or_null("Hud/HealthLabel")
    total_orbs = get_tree().get_nodes_in_group("orbs").size()
    var jump_button = get_node_or_null("Hud/JumpButton")
    if jump_button != null and hero != null:
        jump_button.pressed.connect(func() -> void: hero.call("_jump"))
    _update_objective()
    print("Maker explorer scaffold ready. Collect every orb, then reach the beacon.")

func on_orb_collected(_orb) -> void:
    collected_orbs += 1
    play_sfx("orb")
    _update_objective()

func _update_objective() -> void:
    if objective_label == null:
        return
    if won:
        objective_label.text = "YOU WIN! Orbs %d/%d" % [collected_orbs, total_orbs]
    elif collected_orbs >= total_orbs:
        objective_label.text = "All orbs collected (%d/%d). Reach the beacon!" % [collected_orbs, total_orbs]
    else:
        objective_label.text = "Objective: collect the orbs (%d/%d), then reach the beacon." % [collected_orbs, total_orbs]

func _process(_delta: float) -> void:
    if hero != null and is_instance_valid(hero):
        if health_bar != null:
            health_bar.max_value = hero.get("max_health")
            health_bar.value = hero.get("health")
        if health_label != null:
            health_label.text = "HP %d/%d" % [int(hero.get("health")), int(hero.get("max_health"))]
    if won or hero == null or beacon == null:
        return
    if collected_orbs >= total_orbs and hero.global_position.distance_to(beacon.global_position) < 5.0:
        won = true
        play_sfx("victory")
        _update_objective()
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
 * ENet LAN multiplayer scaffold. Offline bots stay the default: no peer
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
## ENet LAN session scaffold. Press H to host, J to join 127.0.0.1,
## L to leave; or launch with --host / --join=<ip> [--port=<n>].
## Offline bots are the default and keep running locally on every peer;
## only peer hero avatars are replicated. LAN only: no matchmaking,
## NAT traversal, authentication, or authoritative server simulation.

const DEFAULT_PORT := 7777
const MAX_CLIENTS := 9

var status := "offline (H host, J join LAN)"
var hero = null
var spawner = null
var net_label = null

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
        elif arg.begins_with("--join="):
            join_address = arg.trim_prefix("--join=")
        elif arg.begins_with("--port="):
            port = int(arg.trim_prefix("--port="))
    if host:
        host_game(port)
    elif join_address != "":
        join_game(join_address, port)
    _update_label()

func is_online() -> bool:
    return multiplayer.multiplayer_peer != null \\
        and multiplayer.multiplayer_peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTED

func peer_count() -> int:
    return multiplayer.get_peers().size() if is_online() else 0

func host_game(port: int = DEFAULT_PORT) -> Error:
    leave_game()
    var peer := ENetMultiplayerPeer.new()
    var error := peer.create_server(port, MAX_CLIENTS)
    if error != OK:
        status = "host failed (error %d)" % error
        _update_label()
        return error
    multiplayer.multiplayer_peer = peer
    status = "hosting LAN on port %d (id %d)" % [port, multiplayer.get_unique_id()]
    _spawn_avatar_for(multiplayer.get_unique_id())
    _update_label()
    print("Maker net: ", status)
    return OK

func join_game(address: String = "127.0.0.1", port: int = DEFAULT_PORT) -> Error:
    leave_game()
    var peer := ENetMultiplayerPeer.new()
    var error := peer.create_client(address, port)
    if error != OK:
        status = "join failed (error %d)" % error
        _update_label()
        return error
    multiplayer.multiplayer_peer = peer
    status = "joining %s:%d ..." % [address, port]
    _update_label()
    print("Maker net: ", status)
    return OK

func leave_game() -> void:
    if multiplayer.multiplayer_peer != null:
        multiplayer.multiplayer_peer.close()
        multiplayer.multiplayer_peer = null
    status = "offline (H host, J join LAN)"
    _update_label()

func _spawn_avatar_for(peer_id: int) -> void:
    # Only the server spawns; the MultiplayerSpawner replicates the
    # avatar node to every connected peer (and to later joiners).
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
    label.text = "PEER %d" % peer_id
    label.position = Vector3(0, 2.3, 0)
    label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
    label.font_size = 64
    label.pixel_size = 0.012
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
    avatar.set_multiplayer_authority(peer_id)
    # Each peer hides its own avatar; the local hero is already visible.
    avatar.visible = peer_id != multiplayer.get_unique_id()
    return avatar

@rpc("any_peer", "call_remote", "reliable")
func net_ping(from_peer: int) -> void:
    print("Maker net: ping from peer ", from_peer, " (I am ", multiplayer.get_unique_id(), ")")

func _on_peer_connected(peer_id: int) -> void:
    print("Maker net: peer connected ", peer_id)
    _spawn_avatar_for(peer_id)
    net_ping.rpc_id(peer_id, multiplayer.get_unique_id())
    _update_label()

func _on_peer_disconnected(peer_id: int) -> void:
    print("Maker net: peer disconnected ", peer_id)
    var avatar = get_parent().get_node_or_null("PeerAvatar_%d" % peer_id) if get_parent() != null else null
    if avatar != null and multiplayer.is_server():
        avatar.queue_free()
    _update_label()

func _on_connected_to_server() -> void:
    status = "connected to LAN host (id %d)" % multiplayer.get_unique_id()
    _update_label()
    print("Maker net: ", status)

func _on_connection_failed() -> void:
    status = "connection failed (offline bots still running)"
    multiplayer.multiplayer_peer = null
    _update_label()

func _on_server_disconnected() -> void:
    status = "host disconnected (offline bots still running)"
    multiplayer.multiplayer_peer = null
    _update_label()

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        match event.physical_keycode:
            KEY_H:
                host_game()
            KEY_J:
                join_game()
            KEY_L:
                leave_game()

func _process(_delta: float) -> void:
    if not is_online() or hero == null or not is_instance_valid(hero):
        return
    # Copy the local hero transform onto our own avatar; its
    # MultiplayerSynchronizer (authority = this peer) replicates it.
    var own = get_parent().get_node_or_null("PeerAvatar_%d" % multiplayer.get_unique_id())
    if own != null:
        own.global_position = hero.global_position
        own.rotation.y = hero.rotation.y

func _update_label() -> void:
    if net_label != null:
        net_label.text = "Net: " + status + ("  peers %d" % peer_count() if is_online() else "")
`;
