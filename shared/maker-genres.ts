// Maker genre cores (Batch 11 generate quality, genre enrichment).
//
// Prompt-only briefs used to fall into the MOBA arena (or explorer/2D
// core) whatever genre they asked for. This module owns genre detection
// (English + Indonesian) and the self-contained GDScript genre core:
// one script, parameterized by GENRE, implementing a real playable loop
// per supported genre (menu, HUD, touch + keyboard controls, pause,
// result, save) with genre-specific objectives, enemies/obstacles and
// win/lose or score conditions. Genres outside the supported list are
// degraded honestly: the nearest playable core is generated and the
// requested-vs-delivered genre is named in plan warnings and the
// generated README instead of erroring or claiming the requested genre.

export type MakerGenre =
  | 'platformer' | 'shooter' | 'racing' | 'rpg' | 'puzzle' | 'survival'
  | 'tower-defense' | 'runner' | 'fighting' | 'sports';

export type GenreDetection = {
  /** Playable core that will be generated. */
  genre: MakerGenre;
  /** Genre the brief asked for, when it differs from the delivered core. */
  requestedLabel?: string;
  /** True when the requested genre is only approximated by the core. */
  degraded: boolean;
};

export type GenreInfo = {
  label: string;
  objective: string;
  controls: string;
  actionLabel: string;
  secondaryLabel: string;
  systems: string[];
};

export const MAKER_GENRES: MakerGenre[] = [
  'platformer', 'shooter', 'racing', 'rpg', 'puzzle', 'survival',
  'tower-defense', 'runner', 'fighting', 'sports',
];

export const GENRE_INFO: Record<MakerGenre, GenreInfo> = {
  platformer: {
    label: 'Platformer',
    objective: 'Lompat antar platform, kumpulkan minimal 4 dari 6 koin, injak atau hindari musuh patroli, lalu capai bendera sebelum waktu habis.',
    controls: 'A/D atau panah / tombol sentuh bergerak, Space/W atau LOMPAT melompat (2x untuk double jump), Esc/P pause.',
    actionLabel: 'LOMPAT',
    secondaryLabel: 'LOMPAT',
    systems: [
      'side-view platforming with gravity, double jump and one-way platform landing',
      '6 collectible coins, patrolling enemies (stomp to defeat, contact damage with knockback), 3-heart HP and a timer',
      'goal flag that wins only after at least 4 coins, menu/pause/result and career save',
    ],
  },
  shooter: {
    label: 'Shooter (TPS arena)',
    objective: 'Tembak 8 musuh bersenjata yang mendekat dan menembak balik. Jaga HP, reload saat peluru habis.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau TEMBAK menembak (aim assist ke musuh terdekat), R/E atau RELOAD reload, Esc/P pause.',
    actionLabel: 'TEMBAK',
    secondaryLabel: 'RELOAD',
    systems: [
      'third-person arena shooter: move, aim-assist hitscan fire with tracers, 12-round magazine and reload',
      'armed enemies that advance, strafe and shoot back with visible projectiles; cover blocks in the arena',
      'kill target (8) to win, HP loss to lose, score/HUD/menu/pause/result and career save',
    ],
  },
  racing: {
    label: 'Racing',
    objective: 'Balapan 3 lap melewati 4 checkpoint berurutan melawan mobil rival AI. Finis duluan untuk menang.',
    controls: 'W/atas atau GAS mempercepat, S/bawah atau REM mengerem/mundur, A/D atau kiri/kanan menyetir, Esc/P pause.',
    actionLabel: 'GAS',
    secondaryLabel: 'REM',
    systems: [
      'arcade car handling (accelerate/brake/steer, off-track drag) on a checkpoint circuit',
      '3 laps, ordered checkpoints, lap/best-lap timing and live race position',
      'rival AI car following the same checkpoints; win by finishing first, menu/pause/result and career save',
    ],
  },
  rpg: {
    label: 'RPG (quest)',
    objective: 'Bicara dengan Tetua Desa (E/INTERAKSI), kalahkan 4 slime untuk XP/gold dan naik level, lalu kembali melapor untuk menyelesaikan quest.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau SERANG menyerang, E atau INTERAKSI bicara/minum potion, Esc/P pause.',
    actionLabel: 'SERANG',
    secondaryLabel: 'INTERAKSI',
    systems: [
      'quest loop with an NPC quest giver, dialog HUD and quest stages (talk, hunt, report)',
      'melee combat against slimes, XP/levels with stat growth, gold drops and healing potions',
      'village arena with houses/trees, HP/XP/level HUD, menu/pause/result and career save',
    ],
  },
  puzzle: {
    label: 'Puzzle (dorong kotak)',
    objective: 'Dorong 3 kotak ke 3 alas bercahaya. Kotak tidak bisa ditarik, jadi rencanakan langkahmu.',
    controls: 'WASD/panah atau tombol sentuh melangkah/mendorong, R/E atau ULANG mengulang level, Esc/P pause.',
    actionLabel: 'ULANG',
    secondaryLabel: 'ULANG',
    systems: [
      'grid push-box (Sokoban-style) puzzle: step movement, crate pushing, walls and target pads',
      'move counter, pads-filled tracking and one-tap level reset',
      'win when every pad holds a crate, menu/pause/result and career save',
    ],
  },
  survival: {
    label: 'Survival (wave defense)',
    objective: 'Bertahan 3 gelombang zombie yang menyerang kamu dan inti markas. Ambil suplai untuk peluru dan HP.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau TEMBAK menembak, R/E atau RELOAD reload, Esc/P pause.',
    actionLabel: 'TEMBAK',
    secondaryLabel: 'RELOAD',
    systems: [
      'wave survival: 3 escalating zombie waves targeting the player and the base core',
      'rifle with magazine/reload, supply drops (ammo and healing), player HP and base-core HP',
      'win by clearing wave 3, lose when player or core falls, menu/pause/result and career save',
    ],
  },
  'tower-defense': {
    label: 'Tower Defense',
    objective: 'Bangun turret di alas (50 gold) dan upgrade (40 gold) untuk menghentikan 3 gelombang musuh sebelum markas jebol.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau BANGUN bangun/upgrade turret terdekat, E atau GELOMBANG panggil gelombang, Esc/P pause.',
    actionLabel: 'BANGUN',
    secondaryLabel: 'GELOMBANG',
    systems: [
      'tower defense on a winding path: build pads, turret cost/upgrade, gold economy and base lives',
      'turrets that acquire and shoot pathing enemies with tracers; 3 escalating waves',
      'win by surviving wave 3, lose when base lives reach zero, menu/pause/result and career save',
    ],
  },
  runner: {
    label: 'Endless Runner',
    objective: 'Lari sejauh 500m: pindah jalur, lompat rintangan rendah, merunduk di bawah palang, kumpulkan koin. 3 nyawa.',
    controls: 'A/D atau kiri/kanan pindah jalur, Space/W atau LOMPAT melompat, S/bawah atau RUNDUK merunduk, Esc/P pause.',
    actionLabel: 'LOMPAT',
    secondaryLabel: 'RUNDUK',
    systems: [
      'three-lane endless runner with lane switching, jump and slide, and rising speed',
      'deterministic obstacle patterns (jump/slide/dodge), coins, distance/score and 3 lives',
      'win at 500m, lose when lives run out, menu/pause/result and career save',
    ],
  },
  fighting: {
    label: 'Fighting (1v1)',
    objective: 'Kalahkan lawan AI dalam format best-of-3 ronde. Pukulan ringan cepat, pukulan berat sakit, tahan bawah untuk block.',
    controls: 'A/D atau kiri/kanan bergerak, W/Space atau LOMPAT melompat, F atau PUKUL pukulan ringan, G/E atau BERAT pukulan berat, S/bawah block, Esc/P pause.',
    actionLabel: 'PUKUL',
    secondaryLabel: 'BERAT',
    systems: [
      '1v1 fighting: light/heavy attacks with range and cooldowns, blocking, jumping and knockback',
      'AI opponent that approaches, attacks, blocks and retreats; HP bars and round timer',
      'best-of-3 rounds with KO/timeout decisions, menu/pause/result and career save',
    ],
  },
  sports: {
    label: 'Sports (sepak bola)',
    objective: 'Cetak 3 gol melewati kiper AI sebelum waktu habis. Giring bola, lalu tendang ke gawang kanan.',
    controls: 'WASD/panah atau tombol sentuh bergerak/menggiring, Space/F atau TENDANG menendang ke gawang, Esc/P pause.',
    actionLabel: 'TENDANG',
    secondaryLabel: 'TENDANG',
    systems: [
      'soccer scoring core: dribble physics, aimed kicks, goal posts and goal detection',
      'goalkeeper AI that tracks the ball and blocks shots, kickoff resets after goals',
      'first to 3 goals before the timer ends, score HUD, menu/pause/result and career save',
    ],
  },
};

/**
 * Genre patterns in priority order. Specific phrases first so e.g.
 * "tower defense" never reads as a MOBA turret brief and an explicit
 * MOBA brief (handled by the caller) always wins. `degraded` entries
 * name the requested genre honestly and deliver the nearest core.
 */
const GENRE_PATTERNS: Array<{
  genre: MakerGenre;
  pattern: RegExp;
  requestedLabel?: string;
}> = [
  { genre: 'tower-defense', pattern: /(tower defen[cs]e|pertahanan menara|menara pertahanan|defend the (base|tower|castle)|pertahankan (markas|menara|kastil))/ },
  { genre: 'runner', pattern: /(endless runner|endless run|lari tanpa henti|lari terus|game lari|runner game|subway surfer|temple run)/ },
  { genre: 'platformer', pattern: /(platformer|platform game|game platform|side[- ]scroll|lompat platform|game lompat|mario)/ },
  { genre: 'platformer', pattern: /(metroidvania)/, requestedLabel: 'metroidvania' },
  { genre: 'racing', pattern: /(racing|balap|balapan|race game|game race|racer|drift|grand prix|sirkuit|lap balap|mobil balap|motor balap)/ },
  { genre: 'shooter', pattern: /(battle royale)/, requestedLabel: 'battle royale' },
  { genre: 'shooter', pattern: /(stealth|siluman|menyusup)/, requestedLabel: 'stealth' },
  { genre: 'shooter', pattern: /(shooter|\bfps\b|\btps\b|first person|third person shooter|tembak|menembak|penembak|sniper|game tank|perang tank)/ },
  { genre: 'fighting', pattern: /(soulslike|souls[- ]like)/, requestedLabel: 'soulslike' },
  { genre: 'fighting', pattern: /(fighting|berantem|bela diri|tinju|boxing|adu jotos|martial|duel 1 ?(v|vs|lawan) ?1|pertarungan 1 lawan 1|game duel)/ },
  { genre: 'sports', pattern: /(sepak ?bola|soccer|football|futsal|penalti|penalty kick)/ },
  { genre: 'sports', pattern: /(basket|basketball|tenis|tennis|voli|volleyball|badminton|bulu tangkis|baseball|bisbol|golf|olahraga|sports game|game sport)/, requestedLabel: 'sports (non-soccer)' },
  { genre: 'puzzle', pattern: /(match[- ]?3|sudoku|minesweeper|tetris)/, requestedLabel: 'match/board puzzle' },
  { genre: 'puzzle', pattern: /(puzzle|teka[- ]teki|sokoban|dorong kotak|geser kotak|game blok|brain teaser)/ },
  { genre: 'survival', pattern: /(horror|horor|game hantu|jumpscare)/, requestedLabel: 'horror' },
  { genre: 'survival', pattern: /(sandbox|crafting|game bangun dunia)/, requestedLabel: 'sandbox/crafting' },
  { genre: 'survival', pattern: /(survival|bertahan hidup|zombie|horde|kiamat|apocalypse|gelombang musuh)/ },
  { genre: 'rpg', pattern: /(roguelike|roguelite)/, requestedLabel: 'roguelike' },
  { genre: 'rpg', pattern: /(visual novel|novel visual|cerita interaktif|story game|game cerita)/, requestedLabel: 'visual novel/story' },
  { genre: 'rpg', pattern: /(mmorpg)/, requestedLabel: 'MMORPG' },
  { genre: 'rpg', pattern: /(\brpg\b|role[- ]playing|quest|dungeon|game petualangan|adventure rpg|npc quest|misi npc)/ },
  { genre: 'tower-defense', pattern: /(strategi|strategy|\brts\b|real[- ]time strategy)/, requestedLabel: 'strategy/RTS' },
  { genre: 'tower-defense', pattern: /(tycoon|simulasi|simulation|manajemen|management game|game bisnis)/, requestedLabel: 'tycoon/simulation' },
  { genre: 'runner', pattern: /(rhythm|ritme|game musik|music game)/, requestedLabel: 'rhythm/music' },
  { genre: 'puzzle', pattern: /(card game|game kartu|board game|game papan|catur|chess|idle game|clicker|game klik)/, requestedLabel: 'card/board/idle' },
  { genre: 'rpg', pattern: /(dating|kencan)/, requestedLabel: 'dating' },
];

export type GenreBriefLike = {
  title?: string;
  summary?: string;
  prompt: string;
  genre?: string;
  tasks?: Array<{ title?: string; kind?: string }>;
  features?: string[];
};

/**
 * Detect the requested genre from the brief (prompt, title, summary,
 * declared genre field, preview tasks, features). Returns null when no
 * genre is recognizable, and also for explicit MOBA briefs, which keep
 * the dedicated MOBA scaffold. Never throws: an unrecognized declared
 * genre degrades to the puzzle core with a label instead of erroring.
 */
export function detectMakerGenre(brief: GenreBriefLike): GenreDetection | null {
  const declared = typeof brief.genre === 'string'
    ? brief.genre.trim().toLowerCase().replace(/[-_]+/g, ' ')
    : '';
  const tasks = (brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`).join(' ');
  const features = (brief.features ?? []).join(' ');
  const context = `${declared} ${brief.title ?? ''} ${brief.summary ?? ''} ${brief.prompt} ${tasks} ${features}`
    .toLowerCase().replace(/[-_]+/g, ' ');
  if (/(moba|5v5|5 vs 5)/.test(context)) return null;
  for (const entry of GENRE_PATTERNS) {
    if (entry.pattern.test(context)) {
      return {
        genre: entry.genre,
        degraded: Boolean(entry.requestedLabel),
        ...(entry.requestedLabel ? { requestedLabel: entry.requestedLabel } : {}),
      };
    }
  }
  if (declared) {
    // A declared genre we do not recognize still generates: nearest
    // playable core, labeled, instead of an INVALID_ARGUMENT error.
    return { genre: 'puzzle', degraded: true, requestedLabel: declared };
  }
  return null;
}

/** Nearest web Game Studio genre for a Maker genre core (web briefs). */
export const GENRE_TO_WEB: Record<MakerGenre, string> = {
  platformer: 'platformer',
  shooter: 'shooter',
  racing: 'racing',
  rpg: 'story',
  puzzle: 'casual',
  survival: 'horror',
  'tower-defense': 'casual',
  runner: 'casual',
  fighting: 'casual',
  sports: 'casual',
};

/** Human-readable genre status lines for plan warnings and README. */
export function genreStatusLines(detection: GenreDetection): string[] {
  const info = GENRE_INFO[detection.genre];
  const lines = [
    `Genre core generated: ${info.label} — ${info.systems.join('; ')}.`,
  ];
  if (detection.degraded) {
    lines.push(
      `Genre degraded (labeled): the brief asked for '${detection.requestedLabel}', which Maker does not implement as its own core yet; the nearest playable core (${info.label}) was generated instead. The result is not a ${detection.requestedLabel} game.`,
    );
  }
  return lines;
}

/**
 * Self-contained genre core script. The planner substitutes GENRE,
 * title/objective/controls/button labels and the skeletal flag. The
 * authored scene stays tiny (sun, environment, ground, hero, camera,
 * HUD layer); the world, enemies/obstacles, HUD and touch controls are
 * built at runtime so the 200-node builder cap keeps room for imported
 * GLB instances. Movement is manual (no physics floor dependency) so
 * every loop is deterministic and headless-provable. Touch buttons and
 * the probe drive the same touch_* input variables the keyboard merges
 * into, so input paths cannot drift apart.
 */
export const GENRE_MAIN_GD = `extends Node3D
## Maker genre core: one playable loop per genre (platformer, shooter,
## racing, RPG, puzzle, survival, tower defense, runner, fighting,
## sports) with menu, HUD, touch + keyboard controls, pause, result
## screen and career save. Primitive visuals, real mechanics.

const GENRE := "__MAKER_GENRE__"
const GENRE_TITLE := "__MAKER_GENRE_TITLE__"
const GENRE_OBJECTIVE := "__MAKER_GENRE_OBJECTIVE__"
const GENRE_CONTROLS := "__MAKER_GENRE_CONTROLS__"
const ACTION_LABEL := "__MAKER_ACTION_LABEL__"
const SECONDARY_LABEL := "__MAKER_SECONDARY_LABEL__"
const SKELETAL := __MAKER_SKELETAL__
const SAVE_PATH := "user://maker_genre_save.cfg"
const UnitRigScript = preload("res://scripts/unit_rig.gd")

var started := false
var won := false
var lost := false
var score := 0
var coins := 0
var total_coins := 0
var kills := 0
var player_hp := 100.0
var max_hp := 100.0
var lives := 3
var match_time := 0.0
var time_limit := 0.0
var wave := 0
var gold := 0
var level := 1
var xp := 0
var ammo := 0
var lap := 1
var checkpoint := 0
var quest_stage := 0
var quest_kills := 0
var distance_m := 0.0
var opponent_hp := 100.0
var player_rounds := 0
var opponent_rounds := 0
var goals := 0
var base_hp := 0.0
var crates_on_pads := 0
var moves := 0
var dialog_text := ""
var banner_text := ""
var banner_left := 0.0

var player: Node3D = null
var camera: Camera3D = null
var hud_label: Label = null
var objective_label: Label = null
var hp_bar: ProgressBar = null
var dialog_label: Label = null
var menu_layer: CanvasLayer = null
var pause_layer: CanvasLayer = null
var result_layer: CanvasLayer = null
var volume_setting := 0.8
var career_wins := 0
var career_best := 0

# Unified input: keyboard polling merges with these touch variables.
var touch_move := Vector2.ZERO
var touch_action := false
var touch_secondary := false
var _prev_action := false
var _prev_secondary := false
var action_held := false
var secondary_held := false
var action_pressed := false
var secondary_pressed := false
var move_input := Vector2.ZERO
var _prev_move := Vector2.ZERO
var move_pressed := Vector2.ZERO

var enemies: Array = []
var projectiles: Array = []
var pickups: Array = []
var tracers: Array = []
var invulnerable_left := 0.0
var attack_cooldown_left := 0.0
var reload_left := 0.0
var spawn_left := 0.0
var rng := RandomNumberGenerator.new()
var state := {}

func _ready() -> void:
    rng.seed = 20261213
    _load_progress()
    player = get_node_or_null("Hero") as Node3D
    if player == null:
        player = Node3D.new()
        player.name = "Hero"
        add_child(player)
    camera = get_node_or_null("Camera") as Camera3D
    if camera == null:
        camera = Camera3D.new()
        camera.name = "Camera"
        camera.current = true
        add_child(camera)
    var authored_visual = player.get_node_or_null("Visual")
    if authored_visual != null:
        authored_visual.visible = false
    var authored_label = player.get_node_or_null("Label")
    if authored_label != null:
        authored_label.visible = false
    match GENRE:
        "platformer":
            _setup_platformer()
        "shooter":
            _setup_shooter()
        "racing":
            _setup_racing()
        "rpg":
            _setup_rpg()
        "puzzle":
            _setup_puzzle()
        "survival":
            _setup_survival()
        "tower-defense":
            _setup_tower_defense()
        "runner":
            _setup_runner()
        "fighting":
            _setup_fighting()
        "sports":
            _setup_sports()
    _build_hud()
    _build_menu()
    _build_pause()
    AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
    if "--maker-autostart" in OS.get_cmdline_user_args():
        start_game()
    print("Maker genre core ready: ", GENRE, ". Menu shown.")

func start_game() -> void:
    started = true
    if menu_layer != null:
        menu_layer.visible = false
    _sfx("start")

func set_paused(value: bool) -> void:
    get_tree().paused = value
    if pause_layer != null:
        pause_layer.visible = value

func _unhandled_input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        if event.physical_keycode in [KEY_ESCAPE, KEY_P] and started and not won and not lost:
            set_paused(not get_tree().paused)
        if event.physical_keycode in [KEY_ENTER, KEY_KP_ENTER] and not started:
            start_game()

func _read_input() -> void:
    var kb := Vector2.ZERO
    if Input.is_physical_key_pressed(KEY_A) or Input.is_physical_key_pressed(KEY_LEFT):
        kb.x -= 1.0
    if Input.is_physical_key_pressed(KEY_D) or Input.is_physical_key_pressed(KEY_RIGHT):
        kb.x += 1.0
    if Input.is_physical_key_pressed(KEY_W) or Input.is_physical_key_pressed(KEY_UP):
        kb.y -= 1.0
    if Input.is_physical_key_pressed(KEY_S) or Input.is_physical_key_pressed(KEY_DOWN):
        kb.y += 1.0
    move_input = kb
    if touch_move.length() > 0.1:
        move_input = touch_move
    move_pressed = Vector2.ZERO
    if move_input.x != 0.0 and _prev_move.x == 0.0:
        move_pressed.x = signf(move_input.x)
    if move_input.y != 0.0 and _prev_move.y == 0.0:
        move_pressed.y = signf(move_input.y)
    _prev_move = move_input
    var jump_key := Input.is_physical_key_pressed(KEY_SPACE)
    action_held = touch_action or jump_key or Input.is_physical_key_pressed(KEY_F) or Input.is_physical_key_pressed(KEY_J)
    if GENRE == "racing":
        action_held = touch_action or Input.is_physical_key_pressed(KEY_W) or Input.is_physical_key_pressed(KEY_UP)
    secondary_held = touch_secondary or Input.is_physical_key_pressed(KEY_E) or Input.is_physical_key_pressed(KEY_R) or Input.is_physical_key_pressed(KEY_G) or Input.is_physical_key_pressed(KEY_K)
    if GENRE == "racing":
        secondary_held = touch_secondary or Input.is_physical_key_pressed(KEY_S) or Input.is_physical_key_pressed(KEY_DOWN)
    action_pressed = action_held and not _prev_action
    secondary_pressed = secondary_held and not _prev_secondary
    _prev_action = action_held
    _prev_secondary = secondary_held

func _process(delta: float) -> void:
    var dt := minf(delta, 0.05)
    _read_input()
    banner_left = maxf(0.0, banner_left - dt)
    _update_tracers(dt)
    _update_pickup_spin(dt)
    if started and not won and not lost:
        match_time += dt
        invulnerable_left = maxf(0.0, invulnerable_left - dt)
        attack_cooldown_left = maxf(0.0, attack_cooldown_left - dt)
        if reload_left > 0.0:
            reload_left -= dt
            if reload_left <= 0.0 and GENRE in ["shooter", "survival"]:
                ammo = 12
        match GENRE:
            "platformer":
                _tick_platformer(dt)
            "shooter":
                _tick_shooter(dt)
            "racing":
                _tick_racing(dt)
            "rpg":
                _tick_rpg(dt)
            "puzzle":
                _tick_puzzle(dt)
            "survival":
                _tick_survival(dt)
            "tower-defense":
                _tick_tower_defense(dt)
            "runner":
                _tick_runner(dt)
            "fighting":
                _tick_fighting(dt)
            "sports":
                _tick_sports(dt)
        if time_limit > 0.0 and match_time >= time_limit and not won and not lost:
            _lose("Waktu habis.")
    _update_camera(dt)
    _update_hud()

# --- Shared world helpers -------------------------------------------------

func _material(color: Color, emission: float = 0.0) -> StandardMaterial3D:
    var mat := StandardMaterial3D.new()
    mat.albedo_color = color
    mat.roughness = 0.8
    if emission > 0.0:
        mat.emission_enabled = true
        mat.emission = color
        mat.emission_energy_multiplier = emission
    return mat

func _box(parent: Node, pos: Vector3, size: Vector3, color: Color, emission: float = 0.0) -> MeshInstance3D:
    var mesh := BoxMesh.new()
    mesh.size = size
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    instance.material_override = _material(color, emission)
    instance.position = pos
    parent.add_child(instance)
    return instance

func _sphere(parent: Node, pos: Vector3, radius: float, color: Color, emission: float = 0.0) -> MeshInstance3D:
    var mesh := SphereMesh.new()
    mesh.radius = radius
    mesh.height = radius * 2.0
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    instance.material_override = _material(color, emission)
    instance.position = pos
    parent.add_child(instance)
    return instance

func _capsule(parent: Node, pos: Vector3, radius: float, height: float, color: Color) -> MeshInstance3D:
    var mesh := CapsuleMesh.new()
    mesh.radius = radius
    mesh.height = height
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    instance.material_override = _material(color)
    instance.position = pos
    parent.add_child(instance)
    return instance

func _cylinder(parent: Node, pos: Vector3, radius: float, height: float, color: Color, emission: float = 0.0) -> MeshInstance3D:
    var mesh := CylinderMesh.new()
    mesh.top_radius = radius
    mesh.bottom_radius = radius
    mesh.height = height
    var instance := MeshInstance3D.new()
    instance.mesh = mesh
    instance.material_override = _material(color, emission)
    instance.position = pos
    parent.add_child(instance)
    return instance

func _label3d(parent: Node, pos: Vector3, text: String, color: Color = Color.WHITE) -> Label3D:
    var label := Label3D.new()
    label.text = text
    label.font_size = 64
    label.pixel_size = 0.012
    label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
    label.modulate = color
    label.position = pos
    parent.add_child(label)
    return label

func _make_unit(pos: Vector3, color: Color, label_text: String, unit_scale: float = 1.0) -> Node3D:
    var unit := Node3D.new()
    unit.position = pos
    add_child(unit)
    _capsule(unit, Vector3(0, 0.95, 0), 0.5, 1.9, color)
    _sphere(unit, Vector3(0, 1.95, 0), 0.34, color.lightened(0.35))
    _box(unit, Vector3(0, 1.15, -0.42), Vector3(0.7, 0.5, 0.18), color.darkened(0.35))
    if label_text != "":
        _label3d(unit, Vector3(0, 2.7, 0), label_text)
    unit.scale = Vector3.ONE * unit_scale
    return unit

func _dress_player(color: Color, with_rig: bool = true) -> void:
    if SKELETAL and with_rig:
        var visual := _capsule(player, Vector3(0, 0.95, 0), 0.5, 1.9, color)
        visual.name = "Visual"
        var rig := Node3D.new()
        rig.name = "Rig"
        rig.set_script(UnitRigScript)
        player.add_child(rig)
        rig.call("build", 1.0)
        state["rig"] = rig
    elif with_rig:
        _capsule(player, Vector3(0, 0.95, 0), 0.5, 1.9, color)
        _sphere(player, Vector3(0, 1.95, 0), 0.34, Color(0.95, 0.8, 0.65))
        _box(player, Vector3(0, 2.25, 0), Vector3(0.75, 0.22, 0.75), color.darkened(0.3))
        _box(player, Vector3(0.62, 1.05, -0.3), Vector3(0.16, 0.16, 0.9), Color(0.15, 0.15, 0.2))

func _rig_action(action: String) -> void:
    var rig = state.get("rig", null)
    if rig != null and is_instance_valid(rig):
        rig.call("play_action", action)

func _decor_tree(pos: Vector3, tree_scale: float = 1.0) -> void:
    _cylinder(self, pos + Vector3(0, 1.1 * tree_scale, 0), 0.32 * tree_scale, 2.2 * tree_scale, Color(0.4, 0.26, 0.14))
    _sphere(self, pos + Vector3(0, 3.1 * tree_scale, 0), 1.6 * tree_scale, Color(0.13, 0.42, 0.18))

func _spawn_enemy(pos: Vector3, hp: float, speed: float, color: Color, label_text: String, kind: String = "enemy", unit_scale: float = 1.0) -> Dictionary:
    var node := _make_unit(pos, color, label_text, unit_scale)
    var enemy := {
        "node": node, "hp": hp, "max_hp": hp, "speed": speed, "kind": kind,
        "cooldown": rng.randf_range(0.6, 1.4), "spawn": pos, "dir": 1.0,
        "label": node.get_child(node.get_child_count() - 1) if label_text != "" else null,
        "base_label": label_text, "flash": 0.0,
    }
    enemies.append(enemy)
    return enemy

func _enemy_alive(enemy: Dictionary) -> bool:
    return float(enemy["hp"]) > 0.0 and is_instance_valid(enemy["node"])

func _damage_enemy(enemy: Dictionary, amount: float) -> bool:
    if not _enemy_alive(enemy):
        return false
    enemy["hp"] = float(enemy["hp"]) - amount
    enemy["flash"] = 0.12
    var label = enemy.get("label", null)
    if label != null and is_instance_valid(label):
        label.text = str(enemy["base_label"]) + " " + str(int(maxf(float(enemy["hp"]), 0.0)))
    if float(enemy["hp"]) <= 0.0:
        kills += 1
        score += 100
        _sfx("enemy_down")
        var node = enemy["node"]
        if is_instance_valid(node):
            node.queue_free()
        return true
    _sfx("hit")
    return false

func _damage_player(amount: float) -> void:
    if invulnerable_left > 0.0 or won or lost or not started:
        return
    player_hp -= amount
    invulnerable_left = 0.5
    _sfx("hurt")
    if player_hp <= 0.0:
        player_hp = 0.0
        _lose("HP habis.")

func _nearest_enemy(max_range: float) -> Dictionary:
    var best := {}
    var best_distance := max_range
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var dist: float = player.global_position.distance_to(enemy["node"].global_position)
        if dist <= best_distance:
            best_distance = dist
            best = enemy
    return best

func _tracer(from_pos: Vector3, to_pos: Vector3, color: Color) -> void:
    var mid := (from_pos + to_pos) * 0.5
    var length := from_pos.distance_to(to_pos)
    var beam := _box(self, mid, Vector3(0.07, 0.07, maxf(length, 0.1)), color, 1.6)
    beam.look_at_from_position(mid, to_pos, Vector3.UP)
    tracers.append({"node": beam, "left": 0.09})

func _update_tracers(dt: float) -> void:
    for i in range(tracers.size() - 1, -1, -1):
        var tracer: Dictionary = tracers[i]
        tracer["left"] = float(tracer["left"]) - dt
        if float(tracer["left"]) <= 0.0:
            if is_instance_valid(tracer["node"]):
                tracer["node"].queue_free()
            tracers.remove_at(i)

func _spawn_pickup(pos: Vector3, kind: String, color: Color) -> void:
    var node := Node3D.new()
    node.position = pos
    add_child(node)
    if kind == "coin":
        var coin := _cylinder(node, Vector3.ZERO, 0.45, 0.12, color, 0.9)
        coin.rotation.x = PI * 0.5
    else:
        _box(node, Vector3.ZERO, Vector3(0.8, 0.8, 0.8), color, 0.5)
        _label3d(node, Vector3(0, 0.95, 0), kind.to_upper())
    pickups.append({"node": node, "kind": kind, "taken": false})

func _update_pickup_spin(dt: float) -> void:
    for pickup in pickups:
        if not bool(pickup["taken"]) and is_instance_valid(pickup["node"]):
            pickup["node"].rotation.y += 2.4 * dt

func _collect_pickups(radius: float = 1.7) -> Array:
    var collected: Array = []
    for pickup in pickups:
        if bool(pickup["taken"]) or not is_instance_valid(pickup["node"]):
            continue
        if player.global_position.distance_to(pickup["node"].global_position) <= radius:
            pickup["taken"] = true
            pickup["node"].queue_free()
            collected.append(str(pickup["kind"]))
    return collected

func _move_player_arena(dt: float, speed: float, bound_x: float, bound_z: float) -> void:
    var dir := Vector3(move_input.x, 0, move_input.y)
    if dir.length() > 1.0:
        dir = dir.normalized()
    player.position += dir * speed * dt
    player.position.x = clampf(player.position.x, -bound_x, bound_x)
    player.position.z = clampf(player.position.z, -bound_z, bound_z)
    player.position.y = 0.0
    if dir.length() > 0.1:
        player.rotation.y = atan2(-dir.x, -dir.z)

func _banner(text: String) -> void:
    banner_text = text
    banner_left = 2.6

func _win(detail: String = "") -> void:
    if won or lost:
        return
    won = true
    career_wins += 1
    career_best = maxi(career_best, score)
    _save_progress()
    _sfx("victory")
    _show_result(true, detail)

func _lose(detail: String = "") -> void:
    if won or lost:
        return
    lost = true
    career_best = maxi(career_best, score)
    _save_progress()
    _sfx("defeat")
    _show_result(false, detail)

# --- HUD / menu / pause / result -------------------------------------------

func _panel(layer: CanvasLayer, title: String) -> VBoxContainer:
    var panel := PanelContainer.new()
    panel.set_anchors_preset(Control.PRESET_CENTER)
    panel.position = Vector2(-320, -250)
    panel.size = Vector2(640, 500)
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.05, 0.09, 0.11, 0.96)
    style.corner_radius_top_left = 16
    style.corner_radius_top_right = 16
    style.corner_radius_bottom_left = 16
    style.corner_radius_bottom_right = 16
    style.content_margin_left = 26
    style.content_margin_right = 26
    style.content_margin_top = 22
    style.content_margin_bottom = 22
    panel.add_theme_stylebox_override("panel", style)
    layer.add_child(panel)
    var box := VBoxContainer.new()
    box.add_theme_constant_override("separation", 12)
    panel.add_child(box)
    var title_label := Label.new()
    title_label.text = title
    title_label.add_theme_font_size_override("font_size", 36)
    box.add_child(title_label)
    return box

func _add_button(box: VBoxContainer, text: String, callable: Callable) -> void:
    var button := Button.new()
    button.text = text
    button.custom_minimum_size = Vector2(0, 52)
    button.add_theme_font_size_override("font_size", 21)
    button.pressed.connect(callable)
    box.add_child(button)

func _add_label(box: VBoxContainer, text: String) -> Label:
    var label := Label.new()
    label.text = text
    label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    label.add_theme_font_size_override("font_size", 19)
    box.add_child(label)
    return label

func _build_hud() -> void:
    var layer := CanvasLayer.new()
    add_child(layer)
    objective_label = Label.new()
    objective_label.position = Vector2(24, 14)
    objective_label.size = Vector2(1140, 30)
    objective_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    objective_label.add_theme_font_size_override("font_size", 18)
    objective_label.text = GENRE_TITLE + " — " + GENRE_OBJECTIVE
    layer.add_child(objective_label)
    hud_label = Label.new()
    hud_label.position = Vector2(24, 48)
    hud_label.size = Vector2(1000, 34)
    hud_label.add_theme_font_size_override("font_size", 26)
    layer.add_child(hud_label)
    hp_bar = ProgressBar.new()
    hp_bar.position = Vector2(24, 90)
    hp_bar.size = Vector2(300, 20)
    hp_bar.show_percentage = false
    layer.add_child(hp_bar)
    dialog_label = Label.new()
    dialog_label.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
    dialog_label.position = Vector2(-420, -150)
    dialog_label.size = Vector2(840, 64)
    dialog_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    dialog_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    dialog_label.add_theme_font_size_override("font_size", 22)
    layer.add_child(dialog_label)
    if GENRE == "shooter":
        var crosshair := Label.new()
        crosshair.text = "+"
        crosshair.set_anchors_preset(Control.PRESET_CENTER)
        crosshair.position = Vector2(-10, -24)
        crosshair.add_theme_font_size_override("font_size", 36)
        layer.add_child(crosshair)
    _build_touch_controls(layer)

func _touch_button(layer: CanvasLayer, text: String, anchor: int, pos: Vector2, size: Vector2) -> Button:
    var button := Button.new()
    button.text = text
    button.set_anchors_preset(anchor)
    button.position = pos
    button.size = size
    button.add_theme_font_size_override("font_size", 20)
    button.modulate.a = 0.85
    layer.add_child(button)
    return button

func _build_touch_controls(layer: CanvasLayer) -> void:
    var directions := [
        ["<", Vector2(-1, 0), Vector2(24, -170)],
        [">", Vector2(1, 0), Vector2(190, -170)],
        ["^", Vector2(0, -1), Vector2(107, -253)],
        ["v", Vector2(0, 1), Vector2(107, -87)],
    ]
    for entry in directions:
        var dir: Vector2 = entry[1]
        var button := _touch_button(layer, entry[0], Control.PRESET_BOTTOM_LEFT, entry[2], Vector2(76, 76))
        button.button_down.connect(func() -> void: touch_move = dir)
        button.button_up.connect(func() -> void:
            if touch_move == dir:
                touch_move = Vector2.ZERO)
    var action := _touch_button(layer, ACTION_LABEL, Control.PRESET_BOTTOM_RIGHT, Vector2(-186, -186), Vector2(162, 162))
    action.button_down.connect(func() -> void: touch_action = true)
    action.button_up.connect(func() -> void: touch_action = false)
    if SECONDARY_LABEL != ACTION_LABEL:
        var secondary := _touch_button(layer, SECONDARY_LABEL, Control.PRESET_BOTTOM_RIGHT, Vector2(-316, -140), Vector2(118, 92))
        secondary.button_down.connect(func() -> void: touch_secondary = true)
        secondary.button_up.connect(func() -> void: touch_secondary = false)
    var pause_button := _touch_button(layer, "II", Control.PRESET_TOP_RIGHT, Vector2(-76, 14), Vector2(60, 48))
    pause_button.pressed.connect(func() -> void: set_paused(true))

func _build_menu() -> void:
    menu_layer = CanvasLayer.new()
    menu_layer.layer = 10
    add_child(menu_layer)
    var box := _panel(menu_layer, GENRE_TITLE.to_upper())
    _add_label(box, GENRE_OBJECTIVE)
    _add_label(box, "Kontrol: " + GENRE_CONTROLS)
    _add_label(box, "Menang tersimpan: " + str(career_wins) + "   Skor terbaik: " + str(career_best))
    _add_button(box, "MULAI", func() -> void: start_game())
    _add_button(box, "Volume +/-", func() -> void:
        volume_setting = 0.4 if volume_setting > 0.7 else (1.0 if volume_setting > 0.5 else 0.8)
        AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume_setting, 0.001)))
        _save_progress())

func _build_pause() -> void:
    pause_layer = CanvasLayer.new()
    pause_layer.layer = 11
    pause_layer.process_mode = Node.PROCESS_MODE_ALWAYS
    pause_layer.visible = false
    add_child(pause_layer)
    var box := _panel(pause_layer, "PAUSE")
    _add_label(box, GENRE_CONTROLS)
    _add_button(box, "Lanjut", func() -> void: set_paused(false))
    _add_button(box, "Restart", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())
    _add_button(box, "Menu utama", func() -> void:
        set_paused(false)
        get_tree().reload_current_scene())

func _show_result(victory: bool, detail: String) -> void:
    if result_layer != null:
        return
    result_layer = CanvasLayer.new()
    result_layer.layer = 12
    add_child(result_layer)
    var box := _panel(result_layer, "YOU WIN!" if victory else "GAME OVER")
    _add_label(box, detail)
    _add_label(box, "Skor " + str(score) + "   Koin " + str(coins) + "   Kill " + str(kills) + "   Waktu " + str(int(match_time)) + "s   Total menang " + str(career_wins))
    _add_button(box, "Main lagi", func() -> void: get_tree().reload_current_scene())
    _add_button(box, "Menu utama", func() -> void: get_tree().reload_current_scene())

func _status_text() -> String:
    var time_text := str(int(match_time)) + "s"
    if time_limit > 0.0:
        time_text = str(int(maxf(time_limit - match_time, 0.0))) + "s"
    match GENRE:
        "platformer":
            return "HP " + str(int(player_hp)) + "  Koin " + str(coins) + "/" + str(total_coins) + " (perlu 4)  Skor " + str(score) + "  Waktu " + time_text
        "shooter":
            return "HP " + str(int(player_hp)) + "  Peluru " + str(ammo) + "/12" + (" RELOAD..." if reload_left > 0.0 else "") + "  Kill " + str(kills) + "/8  Skor " + str(score)
        "racing":
            return "Lap " + str(mini(lap, 3)) + "/3  Checkpoint " + str(checkpoint + 1) + "/4  Posisi " + str(int(state.get("position", 1))) + "/2  Kecepatan " + str(int(absf(float(state.get("speed", 0.0))) * 3.6)) + " km/j  Waktu " + time_text
        "rpg":
            return "HP " + str(int(player_hp)) + "/" + str(int(max_hp)) + "  Lv " + str(level) + "  XP " + str(xp) + "  Gold " + str(gold) + "  Quest " + str(quest_stage) + "/2  Slime " + str(quest_kills) + "/4"
        "puzzle":
            return "Kotak di alas " + str(crates_on_pads) + "/3  Langkah " + str(moves) + "  Skor " + str(score)
        "survival":
            return "HP " + str(int(player_hp)) + "  Inti " + str(int(base_hp)) + "  Gelombang " + str(wave) + "/3  Peluru " + str(ammo) + "  Kill " + str(kills) + "  Skor " + str(score)
        "tower-defense":
            return "Gold " + str(gold) + "  Nyawa markas " + str(int(base_hp)) + "  Gelombang " + str(wave) + "/3  Turret " + str((state.get("turrets", []) as Array).size()) + "  Kill " + str(kills)
        "runner":
            return "Jarak " + str(int(distance_m)) + "/500m  Koin " + str(coins) + "  Nyawa " + str(lives) + "  Skor " + str(score)
        "fighting":
            return "HP Kamu " + str(int(player_hp)) + "  HP Lawan " + str(int(opponent_hp)) + "  Ronde " + str(player_rounds) + "-" + str(opponent_rounds) + "  Waktu " + time_text
        "sports":
            return "Gol " + str(goals) + "/3  Skor " + str(score) + "  Waktu " + time_text
    return "Skor " + str(score)

func _update_hud() -> void:
    if hud_label == null:
        return
    if won:
        hud_label.text = "YOU WIN!  " + _status_text()
    elif lost:
        hud_label.text = "GAME OVER  " + _status_text()
    elif not started:
        hud_label.text = GENRE_TITLE + " — tekan MULAI"
    else:
        hud_label.text = _status_text()
    hp_bar.max_value = max_hp
    hp_bar.value = clampf(player_hp, 0.0, max_hp)
    if banner_left > 0.0:
        dialog_label.text = banner_text
    else:
        dialog_label.text = dialog_text

func _update_camera(dt: float) -> void:
    if camera == null or player == null:
        return
    var target := player.global_position
    var desired := target + Vector3(0, 17, 19)
    var look := target + Vector3(0, 1, 0)
    match GENRE:
        "platformer", "fighting":
            desired = Vector3(target.x, 7.5, 26)
            look = Vector3(target.x, 3.2, 0)
        "puzzle":
            desired = Vector3(0, 30, 17)
            look = Vector3(0, 0, 0)
        "racing":
            var heading := float(state.get("heading", 0.0))
            var back := Vector3(sin(heading), 0, cos(heading))
            desired = target + back * 13.0 + Vector3(0, 7, 0)
            look = target - back * 8.0 + Vector3(0, 1, 0)
        "runner":
            desired = Vector3(target.x * 0.55, 6.5, 11)
            look = Vector3(target.x * 0.7, 1.4, -14)
        "tower-defense":
            desired = Vector3(0, 34, 30)
            look = Vector3(0, 0, -2)
        "sports":
            desired = Vector3(target.x * 0.4, 24, 30)
            look = Vector3(target.x * 0.4, 0, 0)
    camera.global_position = camera.global_position.lerp(desired, clampf(dt * 5.0, 0.0, 1.0)) if started else desired
    if camera.global_position.distance_to(look) > 0.1:
        camera.look_at(look, Vector3.UP)

func _sfx(kind: String) -> void:
    var frequency := 440.0
    var duration := 0.12
    match kind:
        "start":
            frequency = 660.0
        "coin":
            frequency = 1180.0
        "hit":
            frequency = 300.0
        "shoot":
            frequency = 190.0
            duration = 0.07
        "hurt":
            frequency = 150.0
            duration = 0.2
        "enemy_down":
            frequency = 340.0
            duration = 0.25
        "jump":
            frequency = 520.0
        "goal":
            frequency = 880.0
            duration = 0.4
        "build":
            frequency = 480.0
            duration = 0.2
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
        data[i] = int(clampf(128.0 + sin(TAU * frequency * t) * envelope * 80.0 * volume_setting, 0.0, 255.0))
    var stream := AudioStreamWAV.new()
    stream.format = AudioStreamWAV.FORMAT_8_BITS
    stream.mix_rate = sample_rate
    stream.data = data
    var audio_player := AudioStreamPlayer.new()
    add_child(audio_player)
    audio_player.stream = stream
    audio_player.finished.connect(audio_player.queue_free)
    audio_player.play()

func _save_progress() -> void:
    var cfg := ConfigFile.new()
    cfg.load(SAVE_PATH)
    cfg.set_value("settings", "volume", volume_setting)
    cfg.set_value(GENRE, "wins", career_wins)
    cfg.set_value(GENRE, "best", career_best)
    cfg.save(SAVE_PATH)

func _load_progress() -> void:
    var cfg := ConfigFile.new()
    if cfg.load(SAVE_PATH) != OK:
        return
    volume_setting = float(cfg.get_value("settings", "volume", volume_setting))
    career_wins = int(cfg.get_value(GENRE, "wins", 0))
    career_best = int(cfg.get_value(GENRE, "best", 0))

# --- Platformer -------------------------------------------------------------

func _setup_platformer() -> void:
    time_limit = 180.0
    player.position = Vector3(-26, 0, 0)
    _dress_player(Color(0.1, 0.85, 0.75))
    state["vel_y"] = 0.0
    state["jumps"] = 0
    var platforms: Array = []
    var specs := [[-16.0, 2.2, 9.0], [-5.0, 4.2, 8.0], [6.0, 2.6, 9.0], [16.0, 4.8, 8.0], [25.0, 2.4, 9.0]]
    for spec in specs:
        var cx: float = spec[0]
        var top: float = spec[1]
        var width: float = spec[2]
        _box(self, Vector3(cx, top - 0.35, 0), Vector3(width, 0.7, 4.5), Color(0.35, 0.55, 0.3))
        _box(self, Vector3(cx, top - 1.4, 0), Vector3(0.7, top, 0.7), Color(0.4, 0.28, 0.16))
        platforms.append({"x": cx, "top": top, "half": width * 0.5})
    state["platforms"] = platforms
    var coin_spots := [Vector3(-20, 1.4, 0), Vector3(-16, 3.6, 0), Vector3(-5, 5.6, 0), Vector3(6, 4.0, 0), Vector3(16, 6.2, 0), Vector3(25, 3.8, 0)]
    for spot in coin_spots:
        _spawn_pickup(spot, "coin", Color(1, 0.8, 0.15))
    total_coins = coin_spots.size()
    for spot in [Vector3(-9, 0, 0), Vector3(11, 0, 0), Vector3(21, 0, 0)]:
        _spawn_enemy(spot, 40.0, 2.6, Color(0.9, 0.25, 0.25), "MUSUH")
    _cylinder(self, Vector3(31, 2.2, 0), 0.12, 4.4, Color(0.85, 0.85, 0.9))
    _box(self, Vector3(32.1, 3.9, 0), Vector3(2.2, 1.1, 0.1), Color(0.2, 0.95, 0.4), 0.7)
    _label3d(self, Vector3(31, 5.4, 0), "FINISH", Color(0.4, 1, 0.55))
    for x in [-28.0, -12.0, 2.0, 20.0]:
        _decor_tree(Vector3(x, 0, -7), 1.1)

func _tick_platformer(dt: float) -> void:
    var vel_y := float(state["vel_y"])
    var on_ground := player.position.y <= 0.01
    for platform in state["platforms"]:
        if absf(player.position.x - float(platform["x"])) <= float(platform["half"]) and absf(player.position.y - float(platform["top"])) < 0.05:
            on_ground = true
    if on_ground:
        state["jumps"] = 0
    if action_pressed and int(state["jumps"]) < 2:
        vel_y = 11.5
        state["jumps"] = int(state["jumps"]) + 1
        _sfx("jump")
        _rig_action("attack")
    vel_y -= 27.0 * dt
    var previous_y := player.position.y
    player.position.y += vel_y * dt
    player.position.x = clampf(player.position.x + move_input.x * 9.5 * dt, -29.0, 33.0)
    player.position.z = 0.0
    if absf(move_input.x) > 0.1:
        player.rotation.y = -PI * 0.5 if move_input.x > 0.0 else PI * 0.5
    if vel_y <= 0.0:
        var floor_y := 0.0
        for platform in state["platforms"]:
            var top := float(platform["top"])
            if absf(player.position.x - float(platform["x"])) <= float(platform["half"]) and previous_y >= top - 0.05 and player.position.y <= top:
                floor_y = maxf(floor_y, top)
        if player.position.y <= floor_y:
            player.position.y = floor_y
            vel_y = 0.0
    state["vel_y"] = vel_y
    for kind in _collect_pickups(1.9):
        if kind == "coin":
            coins += 1
            score += 50
            _sfx("coin")
            _banner("Koin " + str(coins) + "/" + str(total_coins))
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var node: Node3D = enemy["node"]
        node.position.x += float(enemy["dir"]) * float(enemy["speed"]) * dt
        if absf(node.position.x - float(enemy["spawn"].x)) > 4.5:
            enemy["dir"] = -signf(node.position.x - float(enemy["spawn"].x))
            node.position.x = float(enemy["spawn"].x) + signf(node.position.x - float(enemy["spawn"].x)) * 4.5
        var dist := player.global_position.distance_to(node.global_position + Vector3(0, 0.9, 0))
        if dist < 1.6:
            if vel_y < -2.0 and player.position.y > node.position.y + 1.0:
                _damage_enemy(enemy, 999.0)
                state["vel_y"] = 8.5
                _banner("Musuh diinjak!")
            else:
                _damage_player(20.0)
                player.position.x += -3.0 if player.position.x < node.position.x else 3.0
    if player.position.x >= 30.2:
        if coins >= 4:
            score += int(maxf(time_limit - match_time, 0.0)) * 2
            _win("Bendera tercapai dengan " + str(coins) + " koin.")
        else:
            dialog_text = "Kumpulkan minimal 4 koin dulu (" + str(coins) + "/4)."

# --- Shooter ----------------------------------------------------------------

func _setup_shooter() -> void:
    ammo = 12
    player.position = Vector3(0, 0, 20)
    _dress_player(Color(0.2, 0.5, 1.0))
    for spot in [Vector3(-10, 1, 6), Vector3(10, 1, 6), Vector3(-14, 1, -10), Vector3(14, 1, -10), Vector3(0, 1, -18)]:
        _box(self, spot, Vector3(5, 2, 1.2), Color(0.45, 0.42, 0.4))
    for x in [-24.0, 24.0]:
        _box(self, Vector3(x, 2, 0), Vector3(1, 4, 52), Color(0.3, 0.34, 0.42))
    _box(self, Vector3(0, 2, -26), Vector3(50, 4, 1), Color(0.3, 0.34, 0.42))
    state["spawned"] = 0
    spawn_left = 0.4
    dialog_text = "Musuh datang dari gerbang utara!"

func _tick_shooter(dt: float) -> void:
    _move_player_arena(dt, 10.0, 23.0, 24.0)
    var spawned := int(state["spawned"])
    var alive_count := 0
    for enemy in enemies:
        if _enemy_alive(enemy):
            alive_count += 1
    spawn_left -= dt
    if spawned < 12 and alive_count < 4 and spawn_left <= 0.0:
        spawn_left = 1.6
        var gate_x: float = [-18.0, -6.0, 6.0, 18.0][spawned % 4]
        _spawn_enemy(Vector3(gate_x, 0, -23), 68.0, 4.6, Color(0.9, 0.3, 0.25), "MUSUH")
        state["spawned"] = spawned + 1
    if secondary_pressed and ammo < 12 and reload_left <= 0.0:
        reload_left = 1.1
        _banner("Reload...")
    if action_held and attack_cooldown_left <= 0.0 and reload_left <= 0.0:
        if ammo <= 0:
            reload_left = 1.1
            _banner("Peluru habis, reload!")
        else:
            ammo -= 1
            attack_cooldown_left = 0.24
            _sfx("shoot")
            _rig_action("attack")
            var target := _nearest_enemy(34.0)
            var from_pos := player.global_position + Vector3(0, 1.4, 0)
            if not target.is_empty():
                var to_pos: Vector3 = target["node"].global_position + Vector3(0, 1.2, 0)
                player.rotation.y = atan2(-(to_pos.x - from_pos.x), -(to_pos.z - from_pos.z))
                _tracer(from_pos, to_pos, Color(1, 0.85, 0.3))
                _damage_enemy(target, 34.0)
            else:
                _tracer(from_pos, from_pos + Vector3(-sin(player.rotation.y), 0, -cos(player.rotation.y)) * 18.0, Color(1, 0.85, 0.3))
    _tick_hostiles(dt, true)
    if kills >= 8:
        _win("8 musuh dilumpuhkan.")

func _tick_hostiles(dt: float, shoots: bool) -> void:
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var node: Node3D = enemy["node"]
        var target_pos := player.global_position
        if str(enemy["kind"]) == "core" and state.has("core_pos"):
            target_pos = state["core_pos"]
        var to_target := target_pos - node.global_position
        to_target.y = 0.0
        var dist := to_target.length()
        if dist > 2.4:
            node.position += to_target.normalized() * float(enemy["speed"]) * dt
            node.rotation.y = atan2(-to_target.x, -to_target.z)
        enemy["cooldown"] = float(enemy["cooldown"]) - dt
        if float(enemy["cooldown"]) <= 0.0:
            if shoots and dist < 24.0 and dist > 3.0:
                enemy["cooldown"] = rng.randf_range(1.5, 2.3)
                var from_pos := node.global_position + Vector3(0, 1.4, 0)
                var velocity := (target_pos + Vector3(0, 1.1, 0) - from_pos).normalized() * 17.0
                var bullet := _sphere(self, from_pos, 0.16, Color(1, 0.35, 0.25), 1.4)
                projectiles.append({"node": bullet, "velocity": velocity, "left": 2.2, "damage": 7.0, "kind": str(enemy["kind"])})
            elif dist <= 2.8:
                enemy["cooldown"] = 0.9
                if str(enemy["kind"]) == "core":
                    base_hp = maxf(base_hp - 6.0, 0.0)
                    _sfx("hurt")
                    if base_hp <= 0.0:
                        _lose("Inti markas hancur.")
                else:
                    _damage_player(9.0)
    for i in range(projectiles.size() - 1, -1, -1):
        var projectile: Dictionary = projectiles[i]
        projectile["left"] = float(projectile["left"]) - dt
        var node: Node3D = projectile["node"]
        node.position += (projectile["velocity"] as Vector3) * dt
        var hit := false
        if str(projectile["kind"]) == "core" and state.has("core_pos"):
            hit = node.position.distance_to(state["core_pos"] + Vector3(0, 1.2, 0)) < 1.8
            if hit:
                base_hp = maxf(base_hp - float(projectile["damage"]), 0.0)
                if base_hp <= 0.0:
                    _lose("Inti markas hancur.")
        elif node.position.distance_to(player.global_position + Vector3(0, 1.1, 0)) < 1.15:
            hit = true
            _damage_player(float(projectile["damage"]))
        if hit or float(projectile["left"]) <= 0.0 or node.position.y < 0.0:
            node.queue_free()
            projectiles.remove_at(i)

# --- Racing -----------------------------------------------------------------

func _setup_racing() -> void:
    player.position = Vector3(-8, 0, 34)
    state["heading"] = PI * 0.5
    state["speed"] = 0.0
    state["position"] = 2
    state["lap_time"] = 0.0
    state["best_lap"] = 0.0
    var checkpoints := [Vector3(34, 0, 0), Vector3(0, 0, -34), Vector3(-34, 0, 0), Vector3(0, 0, 34)]
    state["checkpoints"] = checkpoints
    checkpoint = 0
    for i in range(checkpoints.size()):
        var point: Vector3 = checkpoints[i]
        var side := Vector3(point.z, 0, point.x).normalized() * 6.0
        if side.length() < 0.1:
            side = Vector3(6, 0, 0)
        for offset in [-side, side]:
            _cylinder(self, point + offset + Vector3(0, 2.5, 0), 0.22, 5.0, Color(1, 0.55, 0.15), 0.4)
        _label3d(self, point + Vector3(0, 6, 0), "CP" + str(i + 1), Color(1, 0.75, 0.3))
    # Track ribbon: four straights forming the circuit rectangle.
    _box(self, Vector3(0, 0.04, 34), Vector3(80, 0.08, 11), Color(0.16, 0.16, 0.19))
    _box(self, Vector3(0, 0.04, -34), Vector3(80, 0.08, 11), Color(0.16, 0.16, 0.19))
    _box(self, Vector3(34, 0.04, 0), Vector3(11, 0.08, 80), Color(0.16, 0.16, 0.19))
    _box(self, Vector3(-34, 0.04, 0), Vector3(11, 0.08, 80), Color(0.16, 0.16, 0.19))
    for i in range(9):
        _box(self, Vector3(-32 + i * 8, 0.1, 34), Vector3(3, 0.05, 0.5), Color(0.95, 0.95, 0.95))
    _build_car(player, Color(0.1, 0.7, 0.95))
    var rival := Node3D.new()
    rival.name = "Rival"
    rival.position = Vector3(-16, 0, 34)
    add_child(rival)
    _build_car(rival, Color(0.95, 0.3, 0.25))
    _label3d(rival, Vector3(0, 2.6, 0), "RIVAL", Color(1, 0.6, 0.5))
    state["rival"] = rival
    state["rival_checkpoint"] = 0
    state["rival_lap"] = 1
    state["rival_speed"] = 15.0
    state["rival_corners"] = [Vector3(34, 0, 34), Vector3(34, 0, -34), Vector3(-34, 0, -34), Vector3(-34, 0, 34)]
    state["rival_waypoint"] = 0
    for spot in [Vector3(0, 0, 0), Vector3(-16, 0, -14), Vector3(16, 0, 14), Vector3(18, 0, -18), Vector3(-18, 0, 18)]:
        _decor_tree(spot, 1.25)
    dialog_text = "Ikuti checkpoint CP1 sampai CP4, 3 lap!"

func _build_car(parent: Node3D, color: Color) -> void:
    _box(parent, Vector3(0, 0.55, 0), Vector3(1.9, 0.55, 3.6), color)
    _box(parent, Vector3(0, 1.05, 0.25), Vector3(1.6, 0.55, 1.7), color.darkened(0.35))
    _box(parent, Vector3(0, 0.95, 1.85), Vector3(2.0, 0.16, 0.5), Color(0.12, 0.12, 0.16))
    for wheel_pos in [Vector3(-0.95, 0.42, -1.25), Vector3(0.95, 0.42, -1.25), Vector3(-0.95, 0.42, 1.25), Vector3(0.95, 0.42, 1.25)]:
        var wheel := _cylinder(parent, wheel_pos, 0.42, 0.34, Color(0.08, 0.08, 0.1))
        wheel.rotation.z = PI * 0.5

func _track_distance(pos: Vector3) -> float:
    var dx := absf(absf(pos.x) - 34.0)
    var dz := absf(absf(pos.z) - 34.0)
    if absf(pos.x) <= 34.0:
        return dz
    if absf(pos.z) <= 34.0:
        return dx
    return minf(dx, dz)

func _tick_racing(dt: float) -> void:
    var speed := float(state["speed"])
    var heading := float(state["heading"])
    if action_held:
        speed += 15.0 * dt
    elif secondary_held:
        speed -= 20.0 * dt
    else:
        speed = move_toward(speed, 0.0, 5.0 * dt)
    var max_speed := 27.0
    if _track_distance(player.position) > 6.0:
        max_speed = 11.0
    speed = clampf(speed, -8.0, max_speed)
    if absf(speed) > 0.4:
        heading -= move_input.x * 1.55 * dt * signf(speed) * clampf(absf(speed) / 12.0, 0.35, 1.0)
    var forward := Vector3(-sin(heading), 0, -cos(heading))
    player.position += forward * speed * dt
    player.position.x = clampf(player.position.x, -46.0, 46.0)
    player.position.z = clampf(player.position.z, -46.0, 46.0)
    player.position.y = 0.0
    player.rotation.y = heading
    state["speed"] = speed
    state["heading"] = heading
    state["lap_time"] = float(state["lap_time"]) + dt
    var checkpoints: Array = state["checkpoints"]
    var target: Vector3 = checkpoints[checkpoint]
    if player.position.distance_to(target) < 8.5:
        checkpoint += 1
        score += 100
        _sfx("goal")
        if checkpoint >= checkpoints.size():
            checkpoint = 0
            var lap_time := float(state["lap_time"])
            if float(state["best_lap"]) <= 0.0 or lap_time < float(state["best_lap"]):
                state["best_lap"] = lap_time
            state["lap_time"] = 0.0
            lap += 1
            if lap > 3:
                score += 500
                _win("Finis 3 lap! Lap terbaik " + str(int(float(state["best_lap"]))) + "s.")
                return
            _banner("Lap " + str(lap) + "/3")
        else:
            _banner("Checkpoint " + str(checkpoint) + "/4")
    # Rival AI drives checkpoint to checkpoint.
    var rival: Node3D = state["rival"]
    var rival_corners: Array = state["rival_corners"]
    var rival_target: Vector3 = rival_corners[int(state["rival_waypoint"])]
    var to_target := rival_target - rival.position
    to_target.y = 0.0
    var player_progress := float((lap - 1) * 4 + checkpoint)
    var rival_progress := float((int(state["rival_lap"]) - 1) * 4 + int(state["rival_checkpoint"]))
    var rival_speed := float(state["rival_speed"]) + clampf((player_progress - rival_progress) * 0.5, -2.0, 1.0)
    if to_target.length() > 0.5:
        rival.position += to_target.normalized() * rival_speed * dt
        rival.rotation.y = atan2(-to_target.x, -to_target.z)
    if rival.position.distance_to(rival_target) < 7.0:
        state["rival_waypoint"] = int(state["rival_waypoint"]) + 1
        state["rival_checkpoint"] = int(state["rival_waypoint"]) % checkpoints.size()
        if int(state["rival_waypoint"]) >= rival_corners.size():
            state["rival_waypoint"] = 0
            state["rival_lap"] = int(state["rival_lap"]) + 1
            if int(state["rival_lap"]) > 3:
                _lose("Rival finis duluan.")
                return
    var player_total := player_progress - player.position.distance_to(target) / 100.0
    var rival_total := rival_progress - rival.position.distance_to(rival_target) / 100.0
    state["position"] = 1 if player_total >= rival_total else 2
    dialog_text = "Checkpoint berikutnya: CP" + str(checkpoint + 1) + "  Lap terbaik: " + (str(int(float(state["best_lap"]))) + "s" if float(state["best_lap"]) > 0.0 else "-")

# --- RPG --------------------------------------------------------------------

func _setup_rpg() -> void:
    player.position = Vector3(0, 0, 16)
    _dress_player(Color(0.25, 0.75, 0.4))
    gold = 20
    state["potions"] = 3
    state["attack_damage"] = 26.0
    var npc := _make_unit(Vector3(0, 0, -12), Color(0.85, 0.7, 0.3), "TETUA DESA")
    state["npc"] = npc
    _label3d(self, Vector3(0, 4.6, -12), "!", Color(1, 0.85, 0.25))
    for house in [Vector3(-14, 0, -14), Vector3(14, 0, -14), Vector3(-16, 0, 4), Vector3(16, 0, 4)]:
        _box(self, house + Vector3(0, 2, 0), Vector3(7, 4, 6), Color(0.75, 0.62, 0.45))
        var roof := _box(self, house + Vector3(0, 4.7, 0), Vector3(8, 0.5, 7), Color(0.6, 0.28, 0.18))
        roof.rotation.z = 0.0
        _box(self, house + Vector3(0, 1.2, 3.05), Vector3(1.4, 2.4, 0.15), Color(0.35, 0.22, 0.12))
    for spot in [Vector3(-8, 0, -4), Vector3(9, 0, -6), Vector3(-10, 0, 12), Vector3(11, 0, 11), Vector3(0, 0, -20)]:
        _decor_tree(spot, 1.15)
    var slime_spots := [Vector3(-7, 0, 2), Vector3(7, 0, 1), Vector3(-4, 0, -6), Vector3(5, 0, -7), Vector3(0, 0, 6)]
    for spot in slime_spots:
        var slime := _spawn_enemy(spot, 52.0, 3.1, Color(0.35, 0.9, 0.45), "SLIME", "slime", 0.85)
        slime["xp"] = 34
        slime["gold"] = 14
    dialog_text = "Tetua Desa menunggu di utara (tanda !). Dekati lalu tekan E/INTERAKSI."

func _tick_rpg(dt: float) -> void:
    _move_player_arena(dt, 9.0, 22.0, 22.0)
    var npc: Node3D = state["npc"]
    var near_npc := player.global_position.distance_to(npc.global_position) < 4.2
    if secondary_pressed:
        if near_npc:
            if quest_stage == 0:
                quest_stage = 1
                dialog_text = "Tetua: Slime mengganggu desa! Kalahkan 4 slime, lalu kembali padaku."
                _banner("Quest diterima: kalahkan 4 slime")
                _sfx("goal")
            elif quest_stage == 1 and quest_kills >= 4:
                quest_stage = 2
                gold += 80
                score += 400
                dialog_text = "Tetua: Desa aman berkatmu. Ini hadiah 80 gold!"
                _win("Quest selesai. Level " + str(level) + ", gold " + str(gold) + ".")
            elif quest_stage == 1:
                dialog_text = "Tetua: Slime terkalahkan " + str(quest_kills) + "/4. Semangat!"
        elif int(state["potions"]) > 0 and player_hp < max_hp:
            state["potions"] = int(state["potions"]) - 1
            player_hp = minf(max_hp, player_hp + 45.0)
            _banner("Potion dipakai (" + str(int(state["potions"])) + " tersisa)")
            _sfx("coin")
    if action_pressed and attack_cooldown_left <= 0.0:
        attack_cooldown_left = 0.42
        _sfx("hit")
        _rig_action("attack")
        var target := _nearest_enemy(3.6)
        if not target.is_empty():
            var was_alive := _enemy_alive(target)
            var died := _damage_enemy(target, float(state["attack_damage"]))
            if was_alive and died:
                quest_kills += 1
                gold += int(target.get("gold", 10))
                xp += int(target.get("xp", 25))
                _banner("Slime kalah! +" + str(int(target.get("xp", 25))) + " XP, +" + str(int(target.get("gold", 10))) + " gold")
                while xp >= level * 60:
                    xp -= level * 60
                    level += 1
                    max_hp += 25.0
                    player_hp = max_hp
                    state["attack_damage"] = float(state["attack_damage"]) + 9.0
                    _banner("LEVEL UP! Level " + str(level))
                    _sfx("goal")
                if quest_stage == 1 and quest_kills >= 4:
                    dialog_text = "Quest hunt selesai! Kembali ke Tetua Desa dan tekan E/INTERAKSI."
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var node: Node3D = enemy["node"]
        var to_player := player.global_position - node.global_position
        to_player.y = 0.0
        var dist := to_player.length()
        node.scale.y = 0.85 + sin(match_time * 7.0 + node.position.x) * 0.1
        if dist < 15.0 and dist > 2.0:
            node.position += to_player.normalized() * float(enemy["speed"]) * dt
        enemy["cooldown"] = float(enemy["cooldown"]) - dt
        if dist <= 2.3 and float(enemy["cooldown"]) <= 0.0:
            enemy["cooldown"] = 1.0
            _damage_player(8.0)

# --- Puzzle -----------------------------------------------------------------

func _setup_puzzle() -> void:
    player.position = _grid_to_world(Vector2i(1, 3))
    _dress_player(Color(0.9, 0.6, 0.2))
    state["player_grid"] = Vector2i(1, 3)
    state["crates"] = [Vector2i(3, 1), Vector2i(3, 3), Vector2i(3, 5)]
    state["pads"] = [Vector2i(5, 1), Vector2i(5, 3), Vector2i(5, 5)]
    state["walls"] = [Vector2i(1, 1), Vector2i(1, 5), Vector2i(5, 0), Vector2i(5, 6), Vector2i(0, 3)]
    state["step_cooldown"] = 0.0
    for x in range(7):
        for z in range(7):
            var color := Color(0.32, 0.38, 0.44) if (x + z) % 2 == 0 else Color(0.26, 0.31, 0.37)
            _box(self, _grid_to_world(Vector2i(x, z)) + Vector3(0, -0.06, 0), Vector3(2.92, 0.12, 2.92), color)
    for pad in state["pads"]:
        _cylinder(self, _grid_to_world(pad) + Vector3(0, 0.08, 0), 1.05, 0.16, Color(0.25, 0.95, 0.5), 0.9)
    for wall in state["walls"]:
        _box(self, _grid_to_world(wall) + Vector3(0, 1.1, 0), Vector3(2.7, 2.2, 2.7), Color(0.5, 0.36, 0.24))
    var crate_nodes: Array = []
    for crate in state["crates"]:
        var node := Node3D.new()
        node.position = _grid_to_world(crate)
        add_child(node)
        _box(node, Vector3(0, 1.05, 0), Vector3(2.1, 2.1, 2.1), Color(0.72, 0.5, 0.28))
        _box(node, Vector3(0, 1.05, 0), Vector3(2.25, 0.35, 2.25), Color(0.55, 0.36, 0.18))
        crate_nodes.append(node)
    state["crate_nodes"] = crate_nodes
    _label3d(self, Vector3(0, 5.5, -13), "DORONG KOTAK KE ALAS HIJAU", Color(0.6, 1, 0.7))
    dialog_text = "Dorong 3 kotak ke alas hijau. R/ULANG bila buntu."

func _grid_to_world(cell: Vector2i) -> Vector3:
    return Vector3(float(cell.x - 3) * 3.0, 0, float(cell.y - 3) * 3.0)

func _puzzle_reset() -> void:
    state["player_grid"] = Vector2i(1, 3)
    state["crates"] = [Vector2i(3, 1), Vector2i(3, 3), Vector2i(3, 5)]
    moves = 0
    crates_on_pads = 0
    _puzzle_sync()
    _banner("Level diulang")

func _puzzle_sync() -> void:
    player.position = _grid_to_world(state["player_grid"])
    var crate_nodes: Array = state["crate_nodes"]
    var crates: Array = state["crates"]
    for i in range(crates.size()):
        crate_nodes[i].position = _grid_to_world(crates[i])
    crates_on_pads = 0
    for crate in crates:
        if crate in state["pads"]:
            crates_on_pads += 1

func _tick_puzzle(dt: float) -> void:
    state["step_cooldown"] = maxf(0.0, float(state["step_cooldown"]) - dt)
    if secondary_pressed or action_pressed:
        _puzzle_reset()
        return
    var step := Vector2i.ZERO
    if move_pressed.x != 0.0:
        step = Vector2i(int(move_pressed.x), 0)
    elif move_pressed.y != 0.0:
        step = Vector2i(0, int(move_pressed.y))
    elif float(state["step_cooldown"]) <= 0.0 and move_input.length() > 0.1:
        if absf(move_input.x) >= absf(move_input.y):
            step = Vector2i(int(signf(move_input.x)), 0)
        else:
            step = Vector2i(0, int(signf(move_input.y)))
    if step == Vector2i.ZERO:
        return
    state["step_cooldown"] = 0.22
    var player_grid: Vector2i = state["player_grid"]
    var next: Vector2i = player_grid + step
    if next.x < 0 or next.x > 6 or next.y < 0 or next.y > 6 or next in state["walls"]:
        return
    var crates: Array = state["crates"]
    var crate_index := crates.find(next)
    if crate_index >= 0:
        var beyond: Vector2i = next + step
        if beyond.x < 0 or beyond.x > 6 or beyond.y < 0 or beyond.y > 6 or beyond in state["walls"] or beyond in crates:
            _banner("Kotak terhalang!")
            return
        crates[crate_index] = beyond
        state["crates"] = crates
        _sfx("build")
    state["player_grid"] = next
    moves += 1
    player.rotation.y = atan2(-float(step.x), -float(step.y))
    _puzzle_sync()
    score = maxi(0, 600 - moves * 5) + crates_on_pads * 150
    if crates_on_pads >= 3:
        _win("Semua kotak di alas dalam " + str(moves) + " langkah.")

# --- Survival ---------------------------------------------------------------

func _setup_survival() -> void:
    ammo = 12
    base_hp = 220.0
    player.position = Vector3(0, 0, 10)
    _dress_player(Color(0.75, 0.45, 0.2))
    var core := _cylinder(self, Vector3(0, 1.6, 0), 1.7, 3.2, Color(0.25, 0.8, 0.95), 0.8)
    core.name = "BaseCore"
    _sphere(self, Vector3(0, 3.9, 0), 0.85, Color(0.5, 0.95, 1), 1.2)
    _label3d(self, Vector3(0, 5.4, 0), "INTI MARKAS", Color(0.6, 0.95, 1))
    state["core_pos"] = Vector3.ZERO
    state["wave_spawned"] = 0
    state["wave_total"] = 0
    state["between_waves"] = 1.2
    state["supply_left"] = 6.0
    for spot in [Vector3(-14, 0, -12), Vector3(14, 0, -12), Vector3(-16, 0, 10), Vector3(16, 0, 10)]:
        _box(self, spot + Vector3(0, 1, 0), Vector3(4.5, 2, 1.1), Color(0.42, 0.36, 0.3))
    dialog_text = "Zombie menyerang kamu dan inti markas. Bertahan 3 gelombang!"

func _tick_survival(dt: float) -> void:
    _move_player_arena(dt, 10.0, 24.0, 24.0)
    var alive_count := 0
    for enemy in enemies:
        if _enemy_alive(enemy):
            alive_count += 1
    if int(state["wave_spawned"]) >= int(state["wave_total"]) and alive_count == 0 and not won:
        state["between_waves"] = float(state["between_waves"]) - dt
        if float(state["between_waves"]) <= 0.0:
            if wave >= 3:
                _win("3 gelombang zombie berhasil ditahan.")
                return
            wave += 1
            state["wave_total"] = 4 + wave * 2
            state["wave_spawned"] = 0
            state["between_waves"] = 4.0
            spawn_left = 0.2
            _banner("Gelombang " + str(wave) + "/3")
            _sfx("goal")
    spawn_left -= dt
    if wave > 0 and int(state["wave_spawned"]) < int(state["wave_total"]) and spawn_left <= 0.0:
        spawn_left = 1.35
        var index := int(state["wave_spawned"])
        var angle := float(index) * 2.4 + float(wave)
        var pos := Vector3(sin(angle) * 26.0, 0, cos(angle) * 26.0)
        var kind := "core" if index % 3 == 2 else "enemy"
        _spawn_enemy(pos, 46.0 + float(wave) * 16.0, 3.6 + float(wave) * 0.35, Color(0.45, 0.75, 0.35), "ZOMBIE", kind)
        state["wave_spawned"] = index + 1
    state["supply_left"] = float(state["supply_left"]) - dt
    if float(state["supply_left"]) <= 0.0:
        state["supply_left"] = 11.0
        var kind := "ammo" if rng.randf() < 0.55 else "food"
        _spawn_pickup(Vector3(rng.randf_range(-16.0, 16.0), 0.8, rng.randf_range(-16.0, 16.0)), kind, Color(0.95, 0.7, 0.2) if kind == "ammo" else Color(0.4, 0.95, 0.45))
    for kind in _collect_pickups(2.0):
        if kind == "ammo":
            ammo = 12
            _banner("Peluru penuh!")
        elif kind == "food":
            player_hp = minf(max_hp, player_hp + 35.0)
            _banner("Makanan: HP +35")
        _sfx("coin")
    if secondary_pressed and ammo < 12 and reload_left <= 0.0:
        reload_left = 1.1
    if action_held and attack_cooldown_left <= 0.0 and reload_left <= 0.0:
        if ammo <= 0:
            reload_left = 1.1
            _banner("Peluru habis, reload!")
        else:
            ammo -= 1
            attack_cooldown_left = 0.26
            _sfx("shoot")
            _rig_action("attack")
            var target := _nearest_enemy(34.0)
            var from_pos := player.global_position + Vector3(0, 1.4, 0)
            if not target.is_empty():
                var to_pos: Vector3 = target["node"].global_position + Vector3(0, 1.2, 0)
                player.rotation.y = atan2(-(to_pos.x - from_pos.x), -(to_pos.z - from_pos.z))
                _tracer(from_pos, to_pos, Color(1, 0.8, 0.35))
                if _damage_enemy(target, 38.0) and rng.randf() < 0.3:
                    _spawn_pickup(target["node"].global_position + Vector3(0, 0.8, 0) if is_instance_valid(target["node"]) else player.global_position, "food", Color(0.4, 0.95, 0.45))
    _tick_hostiles(dt, false)

# --- Tower defense ------------------------------------------------------------

func _setup_tower_defense() -> void:
    gold = 160
    base_hp = 10.0
    player.position = Vector3(0, 0, 18)
    _dress_player(Color(0.55, 0.4, 0.9))
    var path := [Vector3(-30, 0, -16), Vector3(-12, 0, -16), Vector3(-12, 0, 2), Vector3(10, 0, 2), Vector3(10, 0, -14), Vector3(28, 0, -14)]
    state["path"] = path
    for i in range(path.size() - 1):
        var a: Vector3 = path[i]
        var b: Vector3 = path[i + 1]
        var mid := (a + b) * 0.5
        var size := Vector3(absf(b.x - a.x) + 4.4, 0.09, absf(b.z - a.z) + 4.4)
        _box(self, mid + Vector3(0, 0.05, 0), size, Color(0.62, 0.52, 0.38))
    _box(self, Vector3(31, 2.2, -14), Vector3(4.5, 4.4, 6), Color(0.25, 0.55, 0.95))
    _label3d(self, Vector3(31, 5.6, -14), "MARKAS", Color(0.6, 0.85, 1))
    _label3d(self, Vector3(-30, 3.4, -16), "MUSUH MASUK", Color(1, 0.55, 0.45))
    var pads := [Vector3(-20, 0, -8), Vector3(-4, 0, -9), Vector3(-20, 0, 9), Vector3(0, 0, 10), Vector3(18, 0, -5), Vector3(19, 0, 8)]
    state["pads"] = pads
    state["turrets"] = []
    for pad in pads:
        _cylinder(self, pad + Vector3(0, 0.16, 0), 1.9, 0.32, Color(0.55, 0.58, 0.62), 0.25)
        _label3d(self, pad + Vector3(0, 1.3, 0), "50", Color(1, 0.9, 0.5))
    state["wave_spawned"] = 0
    state["wave_total"] = 0
    state["between_waves"] = 999.0
    dialog_text = "Dekati alas lalu BANGUN turret (50 gold). E/GELOMBANG memulai gelombang."

func _td_start_wave() -> void:
    if wave >= 3 or int(state["wave_spawned"]) < int(state["wave_total"]):
        return
    wave += 1
    state["wave_total"] = 5 + wave * 2
    state["wave_spawned"] = 0
    spawn_left = 0.3
    _banner("Gelombang " + str(wave) + "/3 datang!")
    _sfx("goal")

func _tick_tower_defense(dt: float) -> void:
    _move_player_arena(dt, 11.0, 30.0, 24.0)
    if secondary_pressed:
        _td_start_wave()
    if action_pressed:
        var pads: Array = state["pads"]
        var turrets: Array = state["turrets"]
        var nearest_pad := -1
        var nearest_dist := 7.0
        for i in range(pads.size()):
            var dist: float = player.global_position.distance_to(pads[i])
            if dist < nearest_dist:
                nearest_dist = dist
                nearest_pad = i
        if nearest_pad >= 0:
            var existing := {}
            for turret in turrets:
                if int(turret["pad"]) == nearest_pad:
                    existing = turret
            if existing.is_empty():
                if gold >= 50:
                    gold -= 50
                    var pad: Vector3 = pads[nearest_pad]
                    var node := Node3D.new()
                    node.position = pad
                    add_child(node)
                    _cylinder(node, Vector3(0, 1.5, 0), 1.05, 3.0, Color(0.35, 0.6, 0.95))
                    _sphere(node, Vector3(0, 3.4, 0), 0.72, Color(0.55, 0.85, 1), 0.7)
                    _box(node, Vector3(0, 3.4, -1.1), Vector3(0.28, 0.28, 1.7), Color(0.15, 0.15, 0.2))
                    _label3d(node, Vector3(0, 4.8, 0), "TURRET Lv1", Color(0.7, 0.9, 1))
                    turrets.append({"node": node, "pad": nearest_pad, "damage": 17.0, "range": 14.0, "cooldown": 0.0, "level": 1})
                    state["turrets"] = turrets
                    _banner("Turret dibangun! Gold " + str(gold))
                    _sfx("build")
                else:
                    _banner("Gold kurang (perlu 50)")
            elif gold >= 40 and int(existing["level"]) < 3:
                gold -= 40
                existing["level"] = int(existing["level"]) + 1
                existing["damage"] = float(existing["damage"]) + 13.0
                existing["range"] = float(existing["range"]) + 2.0
                _banner("Turret upgrade Lv" + str(int(existing["level"])))
                _sfx("build")
            else:
                _banner("Upgrade perlu 40 gold (maks Lv3)")
        else:
            _banner("Dekati alas turret dulu")
    spawn_left -= dt
    if wave > 0 and int(state["wave_spawned"]) < int(state["wave_total"]) and spawn_left <= 0.0:
        spawn_left = 1.25
        var path: Array = state["path"]
        var enemy := _spawn_enemy(path[0] + Vector3(0, 0, 0), 42.0 + float(wave) * 24.0, 3.3 + float(wave) * 0.3, Color(0.9, 0.35, 0.3), "PENYERANG", "path")
        enemy["waypoint"] = 1
        enemy["reward"] = 12 + wave * 3
        state["wave_spawned"] = int(state["wave_spawned"]) + 1
    var path_points: Array = state["path"]
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var node: Node3D = enemy["node"]
        var waypoint := int(enemy.get("waypoint", 1))
        if waypoint >= path_points.size():
            enemy["hp"] = 0.0
            node.queue_free()
            base_hp -= 1.0
            _banner("Musuh menembus markas! Nyawa " + str(int(base_hp)))
            _sfx("hurt")
            if base_hp <= 0.0:
                _lose("Markas jebol.")
            continue
        var target: Vector3 = path_points[waypoint]
        var to_target := target - node.global_position
        to_target.y = 0.0
        if to_target.length() < 0.8:
            enemy["waypoint"] = waypoint + 1
        else:
            node.position += to_target.normalized() * float(enemy["speed"]) * dt
            node.rotation.y = atan2(-to_target.x, -to_target.z)
    for turret in state["turrets"]:
        turret["cooldown"] = maxf(0.0, float(turret["cooldown"]) - dt)
        if float(turret["cooldown"]) > 0.0:
            continue
        var best := {}
        var best_dist := float(turret["range"])
        for enemy in enemies:
            if not _enemy_alive(enemy):
                continue
            var dist: float = turret["node"].global_position.distance_to(enemy["node"].global_position)
            if dist <= best_dist:
                best_dist = dist
                best = enemy
        if not best.is_empty():
            turret["cooldown"] = 0.55
            var from_pos: Vector3 = turret["node"].global_position + Vector3(0, 3.4, 0)
            var to_pos: Vector3 = best["node"].global_position + Vector3(0, 1.1, 0)
            turret["node"].rotation.y = atan2(-(to_pos.x - from_pos.x), -(to_pos.z - from_pos.z))
            _tracer(from_pos, to_pos, Color(0.55, 0.9, 1))
            _sfx("shoot")
            if _damage_enemy(best, float(turret["damage"])):
                gold += int(best.get("reward", 12))
    var alive_count := 0
    for enemy in enemies:
        if _enemy_alive(enemy):
            alive_count += 1
    if wave > 0 and int(state["wave_spawned"]) >= int(state["wave_total"]) and alive_count == 0 and not won and not lost:
        if wave >= 3:
            _win("Markas bertahan 3 gelombang. Nyawa tersisa " + str(int(base_hp)) + ".")
        else:
            gold += 30
            dialog_text = "Gelombang bersih! Bonus 30 gold. Bangun/upgrade, lalu E/GELOMBANG."
            state["wave_total"] = 0
            state["wave_spawned"] = 0

# --- Runner -------------------------------------------------------------------

func _setup_runner() -> void:
    player.position = Vector3(0, 0, 0)
    _dress_player(Color(0.95, 0.55, 0.15))
    state["lane"] = 1
    state["vel_y"] = 0.0
    state["slide_left"] = 0.0
    state["spawn_index"] = 0
    state["next_spawn_z"] = -26.0
    state["obstacles"] = []
    for lane_x in [-3.0, 0.0, 3.0]:
        _box(self, Vector3(lane_x, 0.03, -45), Vector3(2.7, 0.06, 110), Color(0.2, 0.24, 0.32))
    for x in [-5.2, 5.2]:
        _box(self, Vector3(x, 0.5, -45), Vector3(0.4, 1.0, 110), Color(0.9, 0.75, 0.25), 0.3)
    for i in range(8):
        _decor_tree(Vector3(-9.0 if i % 2 == 0 else 9.0, 0, -8.0 - float(i) * 11.0), 1.1)
    dialog_text = "Pindah jalur, lompat, merunduk. Capai 500m!"

func _runner_spawn() -> void:
    var index := int(state["spawn_index"])
    state["spawn_index"] = index + 1
    var pattern := [
        ["coin", 1], ["barrier", 1], ["coin", 0], ["overhead", 2],
        ["block", 0], ["coin", 2], ["barrier", 2], ["overhead", 1],
        ["coin", 1], ["block", 2], ["barrier", 0], ["coin", 0],
    ]
    var entry: Array = pattern[index % pattern.size()]
    var kind := str(entry[0])
    var lane := int(entry[1])
    var z := -78.0
    if kind == "coin":
        for i in range(4):
            _spawn_pickup(Vector3(float(lane - 1) * 3.0, 1.1, z - float(i) * 3.2), "coin", Color(1, 0.8, 0.15))
        total_coins += 4
        return
    var node := Node3D.new()
    node.position = Vector3(float(lane - 1) * 3.0, 0, z)
    add_child(node)
    if kind == "barrier":
        _box(node, Vector3(0, 0.55, 0), Vector3(2.5, 1.1, 0.45), Color(0.95, 0.45, 0.15), 0.3)
        _label3d(node, Vector3(0, 1.9, 0), "LOMPAT", Color(1, 0.8, 0.5))
    elif kind == "overhead":
        _box(node, Vector3(0, 2.15, 0), Vector3(2.5, 0.9, 0.45), Color(0.6, 0.35, 0.95), 0.3)
        _box(node, Vector3(-1.15, 1.0, 0), Vector3(0.25, 2.0, 0.35), Color(0.4, 0.4, 0.48))
        _box(node, Vector3(1.15, 1.0, 0), Vector3(0.25, 2.0, 0.35), Color(0.4, 0.4, 0.48))
        _label3d(node, Vector3(0, 3.2, 0), "RUNDUK", Color(0.85, 0.7, 1))
    else:
        _box(node, Vector3(0, 1.35, 0), Vector3(2.5, 2.7, 0.8), Color(0.85, 0.25, 0.3), 0.25)
        _label3d(node, Vector3(0, 3.4, 0), "HINDARI", Color(1, 0.6, 0.55))
    var obstacles: Array = state["obstacles"]
    obstacles.append({"node": node, "kind": kind, "lane": lane, "hit": false})
    state["obstacles"] = obstacles

func _tick_runner(dt: float) -> void:
    var speed := minf(14.0 + distance_m * 0.022, 25.0)
    distance_m += speed * dt
    score = int(distance_m) + coins * 25
    if move_pressed.x != 0.0:
        state["lane"] = clampi(int(state["lane"]) + int(move_pressed.x), 0, 2)
    var target_x := float(int(state["lane"]) - 1) * 3.0
    player.position.x = move_toward(player.position.x, target_x, 22.0 * dt)
    player.rotation.y = 0.0
    var vel_y := float(state["vel_y"])
    if (action_pressed or move_pressed.y < 0.0) and player.position.y <= 0.01:
        vel_y = 10.5
        _sfx("jump")
    vel_y -= 27.0 * dt
    player.position.y = maxf(player.position.y + vel_y * dt, 0.0)
    if player.position.y <= 0.0:
        vel_y = 0.0
    state["vel_y"] = vel_y
    if secondary_pressed or move_pressed.y > 0.0:
        state["slide_left"] = 0.65
    state["slide_left"] = maxf(0.0, float(state["slide_left"]) - dt)
    player.scale.y = 0.55 if float(state["slide_left"]) > 0.0 else 1.0
    state["next_spawn_z"] = float(state["next_spawn_z"]) + speed * dt
    if float(state["next_spawn_z"]) >= 0.0:
        state["next_spawn_z"] = -17.0
        _runner_spawn()
    var obstacles: Array = state["obstacles"]
    for i in range(obstacles.size() - 1, -1, -1):
        var obstacle: Dictionary = obstacles[i]
        var node: Node3D = obstacle["node"]
        node.position.z += speed * dt
        if not bool(obstacle["hit"]) and absf(node.position.z) < 1.0 and int(obstacle["lane"]) == int(state["lane"]):
            var cleared := false
            if str(obstacle["kind"]) == "barrier" and player.position.y > 0.85:
                cleared = true
            if str(obstacle["kind"]) == "overhead" and float(state["slide_left"]) > 0.0:
                cleared = true
            if not cleared:
                obstacle["hit"] = true
                lives -= 1
                player_hp = float(lives) / 3.0 * 100.0
                invulnerable_left = 1.0
                _banner("Nabrak! Nyawa " + str(lives))
                _sfx("hurt")
                if lives <= 0:
                    _lose("Jarak tercapai " + str(int(distance_m)) + "m.")
        if node.position.z > 9.0:
            node.queue_free()
            obstacles.remove_at(i)
    state["obstacles"] = obstacles
    for pickup in pickups:
        if is_instance_valid(pickup["node"]) and not bool(pickup["taken"]):
            pickup["node"].position.z += speed * dt
    for kind in _collect_pickups(1.8):
        if kind == "coin":
            coins += 1
            _sfx("coin")
    if distance_m >= 500.0:
        _win("500m tercapai dengan " + str(coins) + " koin.")

# --- Fighting -----------------------------------------------------------------

func _setup_fighting() -> void:
    time_limit = 60.0
    player.position = Vector3(-5, 0, 0)
    _dress_player(Color(0.2, 0.55, 1.0))
    var opponent := _make_unit(Vector3(5, 0, 0), Color(0.9, 0.3, 0.3), "LAWAN")
    state["opponent"] = opponent
    state["vel_y"] = 0.0
    state["opp_vel_y"] = 0.0
    state["opp_cooldown"] = 1.2
    state["opp_block_left"] = 0.0
    state["round_banner_left"] = 0.0
    _box(self, Vector3(0, 0.04, 0), Vector3(34, 0.08, 9), Color(0.55, 0.42, 0.3))
    _cylinder(self, Vector3(0, 0.1, 0), 5.5, 0.1, Color(0.7, 0.55, 0.35))
    for x in [-15.0, 15.0]:
        _cylinder(self, Vector3(x, 2.2, -3.5), 0.3, 4.4, Color(0.35, 0.3, 0.42))
        _cylinder(self, Vector3(x, 2.2, 3.5), 0.3, 4.4, Color(0.35, 0.3, 0.42))
    _label3d(self, Vector3(0, 6.2, -5), "ARENA DUEL", Color(1, 0.85, 0.5))
    dialog_text = "Ronde 1. F/PUKUL ringan, G/BERAT berat, tahan bawah untuk block."

func _fighting_reset_round() -> void:
    player_hp = 100.0
    opponent_hp = 100.0
    player.position = Vector3(-5, 0, 0)
    var opponent: Node3D = state["opponent"]
    opponent.position = Vector3(5, 0, 0)
    match_time = 0.0
    state["round_banner_left"] = 1.6

func _fighting_round_end(player_won_round: bool, detail: String) -> void:
    if player_won_round:
        player_rounds += 1
    else:
        opponent_rounds += 1
    score = player_rounds * 300
    _banner(detail + " Ronde " + str(player_rounds) + "-" + str(opponent_rounds))
    _sfx("goal" if player_won_round else "hurt")
    if player_rounds >= 2:
        _win("Menang best-of-3 dengan skor ronde " + str(player_rounds) + "-" + str(opponent_rounds) + ".")
    elif opponent_rounds >= 2:
        _lose("Kalah best-of-3 dengan skor ronde " + str(player_rounds) + "-" + str(opponent_rounds) + ".")
    else:
        _fighting_reset_round()

func _tick_fighting(dt: float) -> void:
    var opponent: Node3D = state["opponent"]
    var blocking := move_input.y > 0.1
    var vel_y := float(state["vel_y"])
    if action_pressed and false:
        pass
    if Input.is_physical_key_pressed(KEY_W) and player.position.y <= 0.01:
        vel_y = 10.0
    if touch_move.y < -0.1 and player.position.y <= 0.01:
        vel_y = 10.0
    vel_y -= 27.0 * dt
    player.position.y = maxf(player.position.y + vel_y * dt, 0.0)
    if player.position.y <= 0.0:
        vel_y = 0.0
    state["vel_y"] = vel_y
    if not blocking:
        player.position.x = clampf(player.position.x + move_input.x * 8.5 * dt, -14.0, 14.0)
    player.position.z = 0.0
    player.rotation.y = -PI * 0.5 if opponent.position.x >= player.position.x else PI * 0.5
    player.scale.y = 0.82 if blocking else 1.0
    var dist := absf(opponent.position.x - player.position.x)
    if attack_cooldown_left <= 0.0 and (action_pressed or secondary_pressed):
        var heavy := secondary_pressed
        attack_cooldown_left = 0.85 if heavy else 0.38
        _rig_action("attack")
        _sfx("hit")
        if dist <= (3.0 if heavy else 2.7) and absf(player.position.y - opponent.position.y) < 1.8:
            var damage := 17.0 if heavy else 9.0
            if float(state["opp_block_left"]) > 0.0:
                damage *= 0.2
                _banner("Lawan block!")
            opponent_hp = maxf(opponent_hp - damage, 0.0)
            opponent.position.x = clampf(opponent.position.x + (1.2 if heavy else 0.6) * signf(opponent.position.x - player.position.x), -14.0, 14.0)
            _banner("Kena! HP lawan " + str(int(opponent_hp)))
            if opponent_hp <= 0.0:
                _fighting_round_end(true, "KO!")
                return
    # Opponent AI: approach, strike in range, block sometimes, retreat hurt.
    state["opp_cooldown"] = float(state["opp_cooldown"]) - dt
    state["opp_block_left"] = maxf(0.0, float(state["opp_block_left"]) - dt)
    var opp_vel_y := float(state["opp_vel_y"])
    opp_vel_y -= 27.0 * dt
    opponent.position.y = maxf(opponent.position.y + opp_vel_y * dt, 0.0)
    if opponent.position.y <= 0.0:
        opp_vel_y = 0.0
    state["opp_vel_y"] = opp_vel_y
    opponent.rotation.y = -PI * 0.5 if player.position.x >= opponent.position.x else PI * 0.5
    if dist > 2.5:
        opponent.position.x += signf(player.position.x - opponent.position.x) * 6.2 * dt
    elif float(state["opp_cooldown"]) <= 0.0:
        state["opp_cooldown"] = rng.randf_range(0.85, 1.5)
        var roll := rng.randf()
        if roll < 0.22:
            state["opp_block_left"] = 0.7
            _banner("Lawan bersiap block")
        elif roll < 0.32 and opponent.position.y <= 0.01:
            state["opp_vel_y"] = 9.5
        else:
            var damage := rng.randf_range(7.0, 13.0)
            if blocking:
                damage *= 0.2
                _banner("Block berhasil!")
            invulnerable_left = 0.0
            player_hp = maxf(player_hp - damage, 0.0)
            _sfx("hurt")
            player.position.x = clampf(player.position.x + signf(player.position.x - opponent.position.x) * 0.7, -14.0, 14.0)
            if player_hp <= 0.0:
                _fighting_round_end(false, "KO!")
                return
    if opponent_hp < 35.0 and dist < 3.2:
        opponent.position.x = clampf(opponent.position.x + signf(opponent.position.x - player.position.x) * 3.4 * dt, -14.0, 14.0)
    if match_time >= time_limit:
        _fighting_round_end(player_hp >= opponent_hp, "Waktu ronde habis.")

# --- Sports -------------------------------------------------------------------

func _setup_sports() -> void:
    time_limit = 150.0
    player.position = Vector3(-8, 0, 0)
    _dress_player(Color(0.2, 0.8, 0.35))
    var goalie := _make_unit(Vector3(22.5, 0, 0), Color(0.95, 0.75, 0.2), "KIPER")
    state["goalie"] = goalie
    var ball := Node3D.new()
    ball.name = "Ball"
    ball.position = Vector3(-5, 0.55, 0)
    add_child(ball)
    _sphere(ball, Vector3.ZERO, 0.55, Color(0.96, 0.96, 0.96))
    _sphere(ball, Vector3(0.3, 0.3, 0.3), 0.2, Color(0.1, 0.1, 0.12))
    state["ball"] = ball
    state["ball_velocity"] = Vector3.ZERO
    state["kick_cooldown"] = 0.0
    _box(self, Vector3(0, 0.03, 0), Vector3(52, 0.06, 32), Color(0.18, 0.5, 0.24))
    for i in range(7):
        _box(self, Vector3(-24 + i * 8, 0.07, 0), Vector3(0.35, 0.04, 30), Color(0.9, 0.95, 0.9))
    _cylinder(self, Vector3(0, 0.08, 0), 4.5, 0.05, Color(0.22, 0.58, 0.28))
    for goal_x in [-25.0, 25.0]:
        for post_z in [-4.2, 4.2]:
            _cylinder(self, Vector3(goal_x, 1.8, post_z), 0.16, 3.6, Color(0.95, 0.95, 0.95))
        var bar := _cylinder(self, Vector3(goal_x, 3.6, 0), 0.16, 8.7, Color(0.95, 0.95, 0.95))
        bar.rotation.x = PI * 0.5
        _label3d(self, Vector3(goal_x, 5.2, 0), "GOL!" if goal_x > 0.0 else "GAWANGMU", Color(0.7, 1, 0.75) if goal_x > 0.0 else Color(1, 0.7, 0.6))
    dialog_text = "Giring bola ke kanan, TENDANG melewati kiper. Cetak 3 gol!"

func _sports_kickoff() -> void:
    player.position = Vector3(-8, 0, 0)
    var ball: Node3D = state["ball"]
    ball.position = Vector3(-5, 0.55, 0)
    state["ball_velocity"] = Vector3.ZERO

func _tick_sports(dt: float) -> void:
    _move_player_arena(dt, 10.5, 24.0, 14.5)
    var ball: Node3D = state["ball"]
    var goalie: Node3D = state["goalie"]
    var velocity: Vector3 = state["ball_velocity"]
    state["kick_cooldown"] = maxf(0.0, float(state["kick_cooldown"]) - dt)
    var to_ball := ball.position - player.global_position
    to_ball.y = 0.0
    if to_ball.length() < 1.55 and velocity.length() < 9.0:
        var push_dir := to_ball.normalized() if to_ball.length() > 0.05 else Vector3.RIGHT
        velocity = push_dir * 6.5
        ball.position = player.global_position + push_dir * 1.55 + Vector3(0, 0.55, 0)
    if action_pressed and float(state["kick_cooldown"]) <= 0.0 and to_ball.length() < 3.4:
        state["kick_cooldown"] = 0.6
        var aim_z := clampf(ball.position.z + move_input.y * 5.0, -3.6, 3.6)
        if absf(move_input.y) < 0.1:
            aim_z = 3.8 if ball.position.z <= 0.0 else -3.8
        var target := Vector3(26.0, 0.55, aim_z)
        velocity = (target - ball.position).normalized() * 34.0
        _sfx("hit")
        _rig_action("attack")
        _banner("Tendangan ke gawang!")
    ball.position += velocity * dt
    ball.position.y = 0.55
    velocity = velocity.move_toward(Vector3.ZERO, 7.5 * dt)
    if absf(ball.position.z) > 15.2:
        ball.position.z = clampf(ball.position.z, -15.2, 15.2)
        velocity.z = -velocity.z * 0.55
    # Goalkeeper tracks the ball and blocks close shots.
    var goalie_speed := 5.4 if ball.position.x > 8.0 else 4.0
    if velocity.x > 12.0:
        goalie_speed = 3.0
    goalie.position.z = move_toward(goalie.position.z, clampf(ball.position.z, -4.4, 4.4), goalie_speed * dt)
    goalie.position.x = 22.5
    if ball.position.distance_to(goalie.position + Vector3(0, 0.55, 0)) < 1.35 and velocity.x > 3.0:
        velocity = Vector3(-13.0, 0, rng.randf_range(-7.0, 7.0))
        ball.position.x = 21.2
        _banner("Ditepis kiper!")
        _sfx("hurt")
    state["ball_velocity"] = velocity
    if ball.position.x >= 25.2 and absf(ball.position.z) <= 4.2:
        goals += 1
        score += 300
        _sfx("goal")
        _banner("GOL! " + str(goals) + "/3")
        if goals >= 3:
            _win("Hat-trick! 3 gol tercetak.")
        else:
            _sports_kickoff()
    elif ball.position.x <= -25.2 and absf(ball.position.z) <= 4.2:
        score = maxi(score - 150, 0)
        _banner("Bola masuk gawangmu. Ambil lagi!")
        _sports_kickoff()
    elif absf(ball.position.x) > 27.0:
        _banner("Bola keluar. Kickoff ulang.")
        _sports_kickoff()
`;
