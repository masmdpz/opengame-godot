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
  | 'tower-defense' | 'runner' | 'fighting' | 'sports' | 'horror' | 'roguelike' | 'rhythm' | 'battle-royale' | 'match3' | 'stealth' | 'strategy' | 'sandbox' | 'visual-novel' | 'tycoon' | 'soulslike' | 'metroidvania' | 'card' | 'basketball' | 'sudoku';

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
  'tower-defense', 'runner', 'fighting', 'sports', 'horror', 'roguelike', 'rhythm', 'battle-royale', 'match3', 'stealth', 'strategy', 'sandbox', 'visual-novel', 'tycoon', 'soulslike', 'metroidvania', 'card', 'basketball', 'sudoku',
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
  horror: {
    label: 'Horror (kumpulkan halaman)',
    objective: 'Kumpulkan 5 halaman terkutuk di hutan gelap, lalu kabur lewat gerbang utara. Sosok penguntit bergerak saat tidak disorot senter; jaga baterai dan kewarasanmu.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau SENTER nyala/matikan senter, tahan E/R atau LARI untuk berlari, Esc/P pause.',
    actionLabel: 'SENTER',
    secondaryLabel: 'LARI',
    systems: [
      'dark forest arena: dimmed sun, fog, dead trees and ruins, flashlight spotlight with draining battery and battery pickups',
      '5 cursed pages to collect, then an exit gate that only opens once every page is held',
      'stalker that advances while unlit or unseen and freezes in the flashlight beam, faster with every page; sanity drains in darkness and near the stalker, contact or zero sanity loses, menu/pause/result and career save',
    ],
  },
  roguelike: {
    label: 'Roguelike (dungeon lantai)',
    objective: 'Turuni 3 lantai dungeon yang susunannya berubah tiap lantai: kalahkan semua monster untuk membuka tangga, kumpulkan gold dan potion, kalahkan brute di lantai terakhir. Mati berarti run berakhir (permadeath).',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau SERANG serangan melee, E/R atau POTION minum potion, Esc/P pause.',
    actionLabel: 'SERANG',
    secondaryLabel: 'POTION',
    systems: [
      'procedural dungeon floors: seeded wall blocks, pillars and enemy spawns reshuffle every floor, stairs locked until the floor is cleared',
      'melee combat with cooldown, chasing monsters that hit back, gold and potion drops, XP levels that raise damage and max HP',
      '3 floors ending in a brute fight, permadeath run reset, menu/pause/result and career save',
    ],
  },
  rhythm: {
    label: 'Rhythm (ketuk jalur)',
    objective: 'Ketuk arah yang tepat saat nada mencapai garis: kiri, bawah, atas, kanan. Jaga combo, aktifkan Fever untuk skor ganda, selesaikan lagu tanpa HP habis.',
    controls: 'Panah/WASD atau tombol sentuh arah = 4 jalur nada (kiri/bawah/atas/kanan), Space/F atau FEVER mengaktifkan Fever saat combo 16+, Esc/P pause.',
    actionLabel: 'FEVER',
    secondaryLabel: 'FEVER',
    systems: [
      'four-lane rhythm chart (32 notes) scrolling to a hit line, deterministic pattern, synthesized lane tones (no licensed song file)',
      'Perfect/Good judgement windows, combo and max-combo tracking, miss damage, Fever double-score at combo 16+',
      'win by finishing the chart with HP left (grade by score), lose when misses drain HP, menu/pause/result and career save',
    ],
  },
  'battle-royale': {
    label: 'Battle Royale',
    objective: 'Jadi yang terakhir bertahan dari 12 pemain: loot senjata dan suplai, tetap di dalam zona yang menyusut, kalahkan bot yang saling bertarung juga. #1 untuk Booyah!',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau TEMBAK menembak (aim assist), R/E atau RELOAD reload, Esc/P pause.',
    actionLabel: 'TEMBAK',
    secondaryLabel: 'RELOAD',
    systems: [
      '12-player battle royale against 11 bots that loot, fight each other and flee the zone; live placement counter',
      'shrinking zone in phases with rising outside-zone damage, loot pickups (ammo, healing, weapon damage tiers), cover and trees',
      'aim-assist rifle with magazine/reload, win as last player standing (#1), lose with placement shown, menu/pause/result and career save',
    ],
  },
  match3: {
    label: 'Match-3 (cocokkan 3)',
    objective: 'Tukar permata bersebelahan untuk mencocokkan 3 atau lebih sewarna. Capai 1600 poin dalam 20 langkah; cascade beruntun memberi poin berlipat.',
    controls: 'WASD/panah atau tombol sentuh arah memindah kursor, Space/F atau PILIH memilih permata lalu arah untuk menukar, E/R atau PETUNJUK minta petunjuk, Esc/P pause.',
    actionLabel: 'PILIH',
    secondaryLabel: 'PETUNJUK',
    systems: [
      '7x7 match-3 board with cursor, select-and-swap, invalid swaps bounce back without consuming a move',
      'match resolution with column gravity, refills and cascading chains that multiply score, dead-board reshuffle',
      'hint button that finds a real valid swap, 20 moves to reach 1600 points, menu/pause/result and career save',
    ],
  },
  stealth: {
    label: 'Stealth (menyusup)',
    objective: 'Curi 3 intel di markas musuh lalu kabur lewat gerbang utara tanpa alarm penuh. Penjaga berpatroli dengan kerucut penglihatan; mode senyap membuatmu lebih sulit terlihat, lempar batu untuk mengalihkan mereka.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau BATU lempar batu pengalih, E/R atau SENYAP mode senyap, Esc/P pause.',
    actionLabel: 'BATU',
    secondaryLabel: 'SENYAP',
    systems: [
      'patrolling guards with vision cones (distance plus facing angle), alert meter that fills while seen and decays hidden',
      'sneak toggle (slower, shorter detection range), thrown-pebble distraction that lures nearby guards',
      '3 intel to steal, exit gate opens with all intel, full alarm or guard contact loses, menu/pause/result and career save',
    ],
  },
  strategy: {
    label: 'Strategy (RTS lane)',
    objective: 'Pimpin pasukanmu menghancurkan markas musuh sebelum markasmu runtuh. Gold bertambah tiap detik: latih prajurit dan pemanah, atur timing gelombang seranganmu.',
    controls: 'Space/F atau PRAJURIT latih prajurit (50 gold), E/R atau PEMANAH latih pemanah (80 gold), WASD/panah menggerakkan kamera komandan, Esc/P pause.',
    actionLabel: 'PRAJURIT',
    secondaryLabel: 'PEMANAH',
    systems: [
      'lane RTS: gold economy with per-second income, trainable melee soldiers and ranged archers with unit caps',
      'units auto-march, acquire targets and fight; enemy commander spawns escalating waves including brutes',
      'destroy the enemy base to win, lose when your base falls, menu/pause/result and career save',
    ],
  },
  sandbox: {
    label: 'Sandbox / Crafting',
    objective: 'Panen kayu dan batu, craft kapak lalu api unggun, dan bangun pondok untuk menang. Jaga lapar dengan buah beri dan waspadai serigala.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau PANEN panen/serang, E/R atau CRAFT membuat item berikutnya, Esc/P pause.',
    actionLabel: 'PANEN',
    secondaryLabel: 'CRAFT',
    systems: [
      'harvestable trees and rocks that deplete and regrow, wood/stone resources, berry bushes for hunger',
      'crafting chain: stone axe (faster harvesting), campfire (healing zone), then a shelter built in stages to win',
      'hunger that drains over time and starves HP at zero, periodic wolves that hunt the player, menu/pause/result and career save',
    ],
  },
  'visual-novel': {
    label: 'Visual Novel (cerita interaktif)',
    objective: 'Ikuti kisah festival sekolah: baca dialog, buat pilihan yang mengubah afeksi dan keberanianmu, dan capai ending terbaik.',
    controls: 'Space/F atau LANJUT dialog berikutnya/konfirmasi pilihan, kiri/kanan memilih opsi, E/R atau CEPAT lompat ke pilihan berikutnya, Esc/P pause.',
    actionLabel: 'LANJUT',
    secondaryLabel: 'CEPAT',
    systems: [
      'branching visual-novel script with named speakers, scene backdrops that change per chapter and a dialog box',
      'choice points that raise affection or courage stats, fast-forward to the next choice',
      'three endings (best, normal, bad) decided by accumulated stats, menu/pause/result and career save',
    ],
  },
  tycoon: {
    label: 'Tycoon / Idle',
    objective: 'Bangun kerajaan kiosmu: layani pelanggan untuk gold, beli dan upgrade 6 kios penghasil pasif, capai total pendapatan 6000 gold sebelum waktu habis.',
    controls: 'Space/F atau LAYANI melayani pelanggan (gold per ketuk), E/R atau KIOS beli/upgrade kios termurah, WASD/panah bergerak, Esc/P pause.',
    actionLabel: 'LAYANI',
    secondaryLabel: 'KIOS',
    systems: [
      'idle tycoon economy: tap income, six stalls with escalating buy/upgrade costs and passive gold per second',
      'customers strolling the market street, stall visuals that appear and grow per level',
      'win at 6000 total gold earned before the timer ends, menu/pause/result and career save',
    ],
  },
  soulslike: {
    label: 'Soulslike (boss arena)',
    objective: 'Kalahkan Penjaga Gerbang: atur stamina, hindari serangan dengan dodge i-frame, minum estus dengan menahan tombol serang, dan ambil kembali souls yang jatuh saat kamu mati.',
    controls: 'WASD/panah atau tombol sentuh bergerak, Space/F atau SERANG serangan (tahan untuk minum estus), E/R atau HINDAR dodge roll, Esc/P pause.',
    actionLabel: 'SERANG',
    secondaryLabel: 'HINDAR',
    systems: [
      'stamina-managed combat: attacks and dodges cost stamina, dodge roll grants i-frames, estus flask heals with limited charges',
      'two-phase boss with telegraphed swings and a phase-2 slam, souls earned per hit and dropped on death for retrieval',
      'three lives at the bonfire, win by felling the boss, menu/pause/result and career save',
    ],
  },
  metroidvania: {
    label: 'Metroidvania',
    objective: 'Jelajahi reruntuhan: ambil kemampuan double jump, capai kunci di tebing tinggi, buka pintu terkunci, kalahkan/hindari guardian, dan capai gerbang keluar.',
    controls: 'A/D atau panah/tombol sentuh bergerak, Space/W atau LOMPAT melompat (2x setelah dapat double jump), E/R atau SERANG menyerang, Esc/P pause.',
    actionLabel: 'LOMPAT',
    secondaryLabel: 'SERANG',
    systems: [
      'interconnected side-view ruins with ability gating: double-jump orb unlocks a high ledge holding the key',
      'locked door, patrolling guardians, heart HP, exploration percentage across zones',
      'reach the exit gate with the key to win, menu/pause/result and career save',
    ],
  },
  card: {
    label: 'Card / Memory Pairs',
    objective: 'Balik dua kartu untuk menemukan 8 pasangan simbol yang sama. Selesaikan papan dalam 30 langkah; gunakan intip terbatas dengan bijak.',
    controls: 'WASD/panah atau tombol sentuh arah memindah kursor, Space/F atau BALIK membalik kartu, E/R atau INTIP mengintip semua kartu (3x), Esc/P pause.',
    actionLabel: 'BALIK',
    secondaryLabel: 'INTIP',
    systems: [
      '4x4 memory-pairs board with seeded shuffle, cursor, flip-two matching and mismatch flip-back',
      'limited peek power-up, move counter and pair tracking',
      'win by matching all 8 pairs within 30 moves, menu/pause/result and career save',
    ],
  },
  basketball: {
    label: 'Basketball (tembak ring)',
    objective: 'Cetak 20 poin sebelum waktu habis: atur meter tembakan di zona hijau, hindari defender, tembakan jauh bernilai 3 poin.',
    controls: 'WASD/panah atau tombol sentuh bergerak/menggiring, Space/F atau TEMBAK mulai meter lalu tekan lagi untuk melepas, Esc/P pause.',
    actionLabel: 'TEMBAK',
    secondaryLabel: 'TEMBAK',
    systems: [
      'basketball shooting with a timing meter, arcing ball flight, rim misses and rebounds',
      'defender AI that shadows the shooter and lowers accuracy up close, 2-point and 3-point range',
      'first to 20 points before the clock ends wins, menu/pause/result and career save',
    ],
  },
  sudoku: {
    label: 'Sudoku 6x6',
    objective: 'Isi papan 6x6 agar tiap baris, kolom, dan kotak 2x3 berisi angka 1-6 tanpa pengulangan. Tiga kesalahan periksa mengakhiri permainan.',
    controls: 'WASD/panah atau tombol sentuh arah memindah kursor, Space/F atau ANGKA mengganti angka sel, E/R atau PERIKSA memeriksa (di sel kosong: petunjuk, 3x), Esc/P pause.',
    actionLabel: 'ANGKA',
    secondaryLabel: 'PERIKSA',
    systems: [
      'generated 6x6 sudoku with a valid solution, given clues, cursor and number cycling',
      'check button that counts mistakes, limited hints that reveal a cell',
      'win by completing the grid correctly, lose after three failed checks, menu/pause/result and career save',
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
  { genre: 'metroidvania', pattern: /(metroidvania|hollow knight|castlevania|jelajah reruntuhan)/ },
  { genre: 'racing', pattern: /(racing|balap|balapan|race game|game race|racer|drift|grand prix|sirkuit|lap balap|mobil balap|motor balap)/ },
  { genre: 'battle-royale', pattern: /(battle royale|free fire|pubg|booyah|last man standing|terakhir bertahan)/ },
  { genre: 'stealth', pattern: /(stealth|siluman|menyusup|infiltrasi|mata[- ]mata|spy game)/ },
  { genre: 'shooter', pattern: /(shooter|\bfps\b|\btps\b|first person|third person shooter|tembak|menembak|penembak|sniper|game tank|perang tank)/ },
  { genre: 'soulslike', pattern: /(soulslike|souls[- ]like|dark souls|elden ring|boss sulit|estus|bonfire)/ },
  { genre: 'fighting', pattern: /(fighting|berantem|bela diri|tinju|boxing|adu jotos|martial|duel 1 ?(v|vs|lawan) ?1|pertarungan 1 lawan 1|game duel)/ },
  { genre: 'sports', pattern: /(sepak ?bola|soccer|football|futsal|penalti|penalty kick)/ },
  { genre: 'basketball', pattern: /(basketball|game basket|bola basket|tembak ring|slam dunk|three point)/ },
  { genre: 'sports', pattern: /(tenis|tennis|voli|volleyball|badminton|bulu tangkis|baseball|bisbol|golf|olahraga|sports game|game sport)/, requestedLabel: 'sports (non-soccer)' },
  { genre: 'match3', pattern: /(match[- ]?3|cocokkan 3|cocok 3|permen|gem match|jewel)/ },
  { genre: 'sudoku', pattern: /(sudoku|isi angka|teka angka)/ },
  { genre: 'puzzle', pattern: /(minesweeper|tetris)/, requestedLabel: 'minesweeper/tetris' },
  { genre: 'puzzle', pattern: /(puzzle|teka[- ]teki|sokoban|dorong kotak|geser kotak|game blok|brain teaser)/ },
  { genre: 'horror', pattern: /(horror|horor|game hantu|rumah hantu|jumpscare|slenderman|game seram|menyeramkan|penguntit|stalker)/ },
  { genre: 'sandbox', pattern: /(sandbox|crafting|game bangun dunia|minecraft|bangun pondok|bertahan di hutan)/ },
  { genre: 'survival', pattern: /(survival|bertahan hidup|zombie|horde|kiamat|apocalypse|gelombang musuh)/ },
  { genre: 'roguelike', pattern: /(roguelike|roguelite|dungeon crawler|turun dungeon|lantai dungeon)/ },
  { genre: 'visual-novel', pattern: /(visual novel|novel visual|cerita interaktif|story game|game cerita|otome)/ },
  { genre: 'rpg', pattern: /(mmorpg)/, requestedLabel: 'MMORPG' },
  { genre: 'rpg', pattern: /(\brpg\b|role[- ]playing|quest|dungeon|game petualangan|adventure rpg|npc quest|misi npc)/ },
  { genre: 'strategy', pattern: /(strategi|strategy|\brts\b|real[- ]time strategy|pasukan|komandan perang)/ },
  { genre: 'tycoon', pattern: /(tycoon|idle game|clicker|game klik|simulasi bisnis|manajemen toko|game bisnis|pengusaha)/ },
  { genre: 'tycoon', pattern: /(simulasi|simulation|manajemen|management game)/, requestedLabel: 'simulation/management' },
  { genre: 'rhythm', pattern: /(rhythm|ritme|game musik|music game|ketuk nada|dance dance|ddr)/ },
  { genre: 'card', pattern: /(card game|game kartu|memory game|game memori|pasangan kartu|board game|game papan)/ },
  { genre: 'card', pattern: /(catur|chess)/, requestedLabel: 'chess' },
  { genre: 'visual-novel', pattern: /(dating|kencan)/, requestedLabel: 'dating' },
];

export type GenreBriefLike = {
  title?: string;
  summary?: string;
  prompt: string;
  genre?: string;
  tasks?: Array<{ title?: string; kind?: string }>;
  features?: string[];
  genres?: Array<{ id: string; label?: string; source?: string }>;
};

/**
 * Detect the requested genre from the brief (prompt, title, summary,
 * declared genre field, preview tasks, features). Returns null when no
 * genre is recognizable, and also for explicit MOBA briefs, which keep
 * the dedicated MOBA scaffold. Never throws: an unrecognized declared
 * genre degrades to the puzzle core with a label instead of erroring.
 */
export function detectMakerGenre(brief: GenreBriefLike): GenreDetection | null {
  // Genre pilihan pengguna (template yang diklik di kartu Maker) adalah
  // ketetapan: core pertama yang dikenal dari daftar itu menang atas
  // regex prompt. MOBA tetap jalur scaffold khusus (null).
  const userGenres = (brief.genres ?? []).map((g) => String(g.id || '').toLowerCase());
  if (userGenres.includes('moba')
      && !userGenres.some((g) => g === 'rpg' || g === 'open-world')) return null;
  const coreIds: MakerGenre[] = ['platformer', 'shooter', 'racing', 'rpg', 'puzzle',
    'survival', 'tower-defense', 'runner', 'fighting', 'sports', 'horror', 'roguelike', 'rhythm', 'battle-royale', 'match3', 'stealth', 'strategy', 'sandbox', 'visual-novel', 'tycoon', 'soulslike', 'metroidvania', 'card', 'basketball', 'sudoku'];
  const userCore = userGenres.find((g) => (coreIds as string[]).includes(g));
  if (userCore) return { genre: userCore as MakerGenre, degraded: false };
  const declared = typeof brief.genre === 'string'
    ? brief.genre.trim().toLowerCase().replace(/[-_]+/g, ' ')
    : '';
  const tasks = (brief.tasks ?? []).map((task) => `${task.title ?? ''} ${task.kind ?? ''}`).join(' ');
  const features = (brief.features ?? []).join(' ');
  const norm = (v: string) => v.toLowerCase().replace(/[-_]+/g, ' ');
  const fields: Array<{ text: string; weight: number }> = [
    { text: norm(declared), weight: 100 },
    { text: norm(brief.title ?? ''), weight: 30 },
    // Judul/genre biasanya di awal prompt panjang (mis. master prompt);
    // sebutan insidental di tengah tidak boleh mengalahkan judul.
    { text: norm(brief.prompt.slice(0, 600)), weight: 24 },
    { text: norm(brief.summary ?? ''), weight: 10 },
    { text: norm(brief.prompt), weight: 2 },
    { text: norm(`${tasks} ${features}`), weight: 4 },
  ];
  const context = fields.map((f) => f.text).join(' ');
  if (/(moba|5v5|5 vs 5)/.test(context)
      && !/(action rpg|open world rpg|mmorpg)/.test(context)) return null;
  type Scored = { genre: MakerGenre; requestedLabel?: string; score: number; order: number };
  const scored: Scored[] = [];
  GENRE_PATTERNS.forEach((entry, order) => {
    let score = 0;
    for (const field of fields) {
      const matches = field.text.match(new RegExp(entry.pattern.source, 'g'));
      if (matches) score += field.weight * Math.min(matches.length, 4);
    }
    if (score > 0) scored.push({ genre: entry.genre, requestedLabel: entry.requestedLabel, score, order });
  });
  // Frasa genre eksplisit adalah deklarasi, bukan sebutan insidental.
  const explicit: Array<[RegExp, MakerGenre, number]> = [
    [/(action rpg|open world( action)? rpg|mmorpg|role playing game)/, 'rpg', 160],
    [/(genre\s*:\s*(puzzle|teka teki)|puzzle game|game puzzle)/, 'puzzle', 160],
    [/(genre\s*:\s*(shooter|fps|tps)|shooter game|game shooter)/, 'shooter', 160],
    [/(genre\s*:\s*(platformer)|platformer game|game platformer)/, 'platformer', 160],
    [/(genre\s*:\s*(racing|balap)|racing game|game balap)/, 'racing', 160],
    [/(roguelike|roguelite|dungeon crawler)/, 'roguelike', 160],
    [/(genre\s*:\s*(horror|horor)|horror game|game horror|game horor)/, 'horror', 160],
  ];
  for (const [pattern, genre, bonus] of explicit) {
    if (!pattern.test(context)) continue;
    const hit = scored.find((entry) => entry.genre === genre && !entry.requestedLabel)
      ?? scored.find((entry) => entry.genre === genre);
    if (hit) hit.score += bonus;
    else scored.push({ genre, score: bonus, order: GENRE_PATTERNS.length });
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const best = scored[0];
  if (best) {
    return {
      genre: best.genre,
      degraded: Boolean(best.requestedLabel),
      ...(best.requestedLabel ? { requestedLabel: best.requestedLabel } : {}),
    };
  }
  if (declared) {
    // Genre tak dikenal tetap digenerate dengan core petualangan terdekat,
    // berlabel jujur; bukan diam-diam jadi puzzle.
    return { genre: 'rpg', degraded: true, requestedLabel: declared };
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
  horror: 'horror',
  roguelike: 'story',
  rhythm: 'casual',
  'battle-royale': 'shooter',
  match3: 'casual',
  stealth: 'horror',
  strategy: 'casual',
  sandbox: 'casual',
  'visual-novel': 'story',
  tycoon: 'casual',
  soulslike: 'story',
  metroidvania: 'platformer',
  card: 'casual',
  basketball: 'casual',
  sudoku: 'casual',
};

export type MakerGenreChip = {
  id: string;
  label: string;
  /** True when Maker generates this genre's own playable core. */
  core: boolean;
  /** Honest chip label for UI data: non-core chips name the core used. */
  statusLabel: string;
};

/**
 * Genre chip data sent to UI surfaces. Every MAKER_GENRES entry is a real
 * playable core; known non-core requests (MMORPG, chess, tetris, ...)
 * are listed as non-core chips that degrade to the nearest core, so a UI
 * never presents them as implemented genres. Web genre templates are a
 * separate scaffold catalogue (shared/game-contract.ts gameGenres) and
 * are labeled as scaffolds in plan warnings, not as Maker cores.
 */
export function makerGenreChipData(): MakerGenreChip[] {
  const chips: MakerGenreChip[] = MAKER_GENRES.map((genre) => ({
    id: genre,
    label: GENRE_INFO[genre].label,
    core: true,
    statusLabel: `${GENRE_INFO[genre].label} — core playable Maker`,
  }));
  const nonCore: Array<{ id: string; label: string; core: MakerGenre }> = [
    { id: 'mmorpg', label: 'MMORPG', core: 'rpg' },
    { id: 'chess', label: 'Catur/Chess', core: 'card' },
    { id: 'minesweeper-tetris', label: 'Minesweeper/Tetris', core: 'puzzle' },
    { id: 'dating', label: 'Dating', core: 'visual-novel' },
    { id: 'simulation-management', label: 'Simulasi/Manajemen', core: 'tycoon' },
    { id: 'sports-non-soccer', label: 'Sports (non-sepak bola)', core: 'sports' },
  ];
  for (const entry of nonCore) {
    chips.push({
      id: entry.id,
      label: entry.label,
      core: false,
      statusLabel: `${entry.label} — belum ada core sendiri; didegradasi berlabel ke core ${GENRE_INFO[entry.core].label} (bukan game ${entry.label})`,
    });
  }
  return chips;
}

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
## Maker genre core: one playable loop per genre (25 cores:
## platformer, shooter, racing, RPG, puzzle, survival, tower defense,
## runner, fighting, sports, horror, roguelike, rhythm, battle royale,
## match3, stealth, strategy, sandbox, visual novel, tycoon,
## soulslike, metroidvania, card, basketball, sudoku) with menu, HUD,
## touch + keyboard controls, pause, result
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
        "horror":
            _setup_horror()
        "roguelike":
            _setup_roguelike()
        "rhythm":
            _setup_rhythm()
        "battle-royale":
            _setup_battle_royale()
        "match3":
            _setup_match3()
        "stealth":
            _setup_stealth()
        "strategy":
            _setup_strategy()
        "sandbox":
            _setup_sandbox()
        "visual-novel":
            _setup_visual_novel()
        "tycoon":
            _setup_tycoon()
        "soulslike":
            _setup_soulslike()
        "metroidvania":
            _setup_metroidvania()
        "card":
            _setup_card()
        "basketball":
            _setup_basketball()
        "sudoku":
            _setup_sudoku()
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
            if reload_left <= 0.0 and GENRE in ["shooter", "survival", "battle-royale"]:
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
            "horror":
                _tick_horror(dt)
            "roguelike":
                _tick_roguelike(dt)
            "rhythm":
                _tick_rhythm(dt)
            "battle-royale":
                _tick_battle_royale(dt)
            "match3":
                _tick_match3(dt)
            "stealth":
                _tick_stealth(dt)
            "strategy":
                _tick_strategy(dt)
            "sandbox":
                _tick_sandbox(dt)
            "visual-novel":
                _tick_visual_novel(dt)
            "tycoon":
                _tick_tycoon(dt)
            "soulslike":
                _tick_soulslike(dt)
            "metroidvania":
                _tick_metroidvania(dt)
            "card":
                _tick_card(dt)
            "basketball":
                _tick_basketball(dt)
            "sudoku":
                _tick_sudoku(dt)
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

func _damage_enemy(enemy: Dictionary, amount: float, count_kill: bool = true) -> bool:
    if not _enemy_alive(enemy):
        return false
    enemy["hp"] = float(enemy["hp"]) - amount
    enemy["flash"] = 0.12
    var label = enemy.get("label", null)
    if label != null and is_instance_valid(label):
        label.text = str(enemy["base_label"]) + " " + str(int(maxf(float(enemy["hp"]), 0.0)))
    if float(enemy["hp"]) <= 0.0:
        if count_kill:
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
    if GENRE in ["shooter", "battle-royale"]:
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
        "sudoku":
            return "Terisi " + str(int(state.get("su_filled", 0))) + "/36  Salah " + str(int(state.get("su_mistakes", 0))) + "/3  Petunjuk " + str(int(state.get("su_hints", 3))) + "  Skor " + str(score)
        "basketball":
            return "Poin " + str(int(state.get("bb_points", 0))) + "/20  Masuk " + str(int(state.get("bb_made", 0))) + "/" + str(int(state.get("bb_shots", 0))) + "  Meter " + str(int(float(state.get("bb_meter", 0.0)) * 100.0)) + "%  Waktu " + time_text
        "card":
            return "Pasangan " + str(int(state.get("cd_pairs", 0))) + "/8  Langkah " + str(int(state.get("cd_moves", 0))) + "/30  Intip " + str(int(state.get("cd_peeks", 3))) + "  Skor " + str(score)
        "metroidvania":
            return "HP " + str(int(player_hp)) + "  Double jump " + ("YA" if bool(state.get("mv_double", false)) else "belum") + "  Kunci " + ("YA" if bool(state.get("mv_key", false)) else "belum") + "  Jelajah " + str(int(state.get("mv_explored", 0))) + "%"
        "soulslike":
            return "HP " + str(int(player_hp)) + "  Stamina " + str(int(state.get("so_stamina", 100.0))) + "  Estus " + str(int(state.get("so_estus", 3))) + "  Souls " + str(int(state.get("so_souls", 0))) + "  Boss " + str(int(state.get("so_boss_hp", 900.0))) + "  Nyawa " + str(lives)
        "tycoon":
            return "Gold " + str(gold) + "  Pendapatan " + str(int(state.get("ty_earned", 0))) + "/6000  Pasif " + str(int(state.get("ty_income", 0))) + "/dtk  Kios " + str(int(state.get("ty_stall_count", 0))) + "/6"
        "visual-novel":
            return "Bab " + str(int(state.get("vn_index", 0)) + 1) + "  Afeksi " + str(int(state.get("vn_affection", 0))) + "  Berani " + str(int(state.get("vn_courage", 0)))
        "sandbox":
            return "Kayu " + str(int(state.get("sb_wood", 0))) + "  Batu " + str(int(state.get("sb_stone", 0))) + "  Lapar " + str(int(state.get("sb_hunger", 100.0))) + "  HP " + str(int(player_hp)) + "  Craft: " + str(state.get("sb_next_craft", "kapak"))
        "strategy":
            return "Gold " + str(gold) + "  Markasmu " + str(int(state.get("rts_player_base", 600.0))) + "  Markas musuh " + str(int(state.get("rts_enemy_base", 600.0))) + "  Pasukan " + str(int(state.get("rts_player_units", 0))) + "v" + str(int(state.get("rts_enemy_units", 0)))
        "stealth":
            return "Intel " + str(int(state.get("st_intel", 0))) + "/3  Alarm " + str(int(state.get("st_alert", 0.0))) + "%" + ("  SENYAP" if bool(state.get("st_sneak", false)) else "") + "  Skor " + str(score)
        "match3":
            return "Skor " + str(score) + "/1600  Langkah " + str(int(state.get("m3_moves_left", 20))) + "  Combo maks " + str(int(state.get("m3_best_chain", 0)))
        "battle-royale":
            return "HP " + str(int(player_hp)) + "  Sisa " + str(int(state.get("br_alive", 11)) + 1) + "/12  Kill " + str(kills) + "  Peluru " + str(ammo) + "/12  Zona " + str(int(state.get("br_zone_radius", 44.0))) + "m"
        "rhythm":
            return "Skor " + str(score) + "  Combo " + str(int(state.get("rhythm_combo", 0))) + "  Nada " + str(int(state.get("rhythm_hit", 0))) + "/32  HP " + str(int(player_hp)) + ("  FEVER!" if float(state.get("rhythm_fever_left", 0.0)) > 0.0 else "")
        "roguelike":
            return "HP " + str(int(player_hp)) + "/" + str(int(max_hp)) + "  Lantai " + str(int(state.get("floor", 1))) + "/3  Monster " + str(int(state.get("alive", 0))) + "  Lv " + str(level) + "  Gold " + str(gold) + "  Potion " + str(int(state.get("potions", 0)))
        "horror":
            return "Halaman " + str(int(state.get("pages", 0))) + "/5  Baterai " + str(int(state.get("battery", 0.0))) + "%  Waras " + str(int(state.get("sanity", 0.0))) + "%  Skor " + str(score)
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
        "platformer", "fighting", "metroidvania":
            desired = Vector3(target.x, 7.5, 26)
            look = Vector3(target.x, 3.2, 0)
        "puzzle", "match3", "card", "sudoku":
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
        "tycoon":
            desired = Vector3(0, 26, 30)
            look = Vector3(0, 0, -2)
        "visual-novel":
            desired = Vector3(0, 6.5, 17)
            look = Vector3(0, 2.2, 0)
        "strategy":
            desired = Vector3(target.x * 0.5, 34, 34)
            look = Vector3(target.x * 0.5, 0, 0)
        "stealth":
            desired = target + Vector3(0, 20, 20)
            look = target + Vector3(0, 1, 0)
        "rhythm":
            desired = Vector3(0, 17, 17)
            look = Vector3(0, 0, -14)
        "horror":
            desired = target + Vector3(0, 13, 15)
            look = target + Vector3(0, 1, 0)
        "sports", "basketball":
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
        "note0":
            frequency = 523.25
        "note1":
            frequency = 587.33
        "note2":
            frequency = 659.25
        "note3":
            frequency = 783.99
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

# --- Horror -----------------------------------------------------------------

func _setup_horror() -> void:
    player.position = Vector3(0, 0, 20)
    _dress_player(Color(0.25, 0.28, 0.38))
    # Night: dim the authored sun and thicken fog so the flashlight and
    # the glowing pages carry the scene. Guarded lookups keep the core
    # working if a brief scene names its nodes differently.
    var sun = get_node_or_null("Sun") as DirectionalLight3D
    if sun != null:
        sun.light_energy = 0.14
        sun.light_color = Color(0.45, 0.55, 0.85)
        sun.shadow_enabled = false
    var world_env = get_node_or_null("Environment") as WorldEnvironment
    if world_env != null and world_env.environment != null:
        world_env.environment.ambient_light_energy = 0.16
        world_env.environment.fog_enabled = true
        world_env.environment.fog_light_color = Color(0.05, 0.07, 0.12)
        world_env.environment.fog_density = 0.012
    var flashlight := SpotLight3D.new()
    flashlight.name = "Flashlight"
    flashlight.position = Vector3(0, 1.7, 0)
    flashlight.rotation_degrees = Vector3(-14, 0, 0)
    flashlight.spot_range = 26.0
    flashlight.spot_angle = 34.0
    flashlight.light_energy = 3.2
    flashlight.light_color = Color(1, 0.93, 0.78)
    player.add_child(flashlight)
    state["flashlight"] = flashlight
    state["flashlight_on"] = true
    state["battery"] = 100.0
    state["sanity"] = 100.0
    state["pages"] = 0
    state["gate_open"] = false
    state["stalker_grace"] = 6.0
    # Dead trees and ruins scattered deterministically (seeded rng).
    for i in range(26):
        var spot := Vector3(rng.randf_range(-25.0, 25.0), 0, rng.randf_range(-25.0, 25.0))
        if spot.distance_to(player.position) < 5.0:
            continue
        _cylinder(self, spot + Vector3(0, 2.2, 0), 0.3, 4.4, Color(0.16, 0.13, 0.11))
        _box(self, spot + Vector3(0.9, 4.1, 0), Vector3(2.0, 0.22, 0.22), Color(0.16, 0.13, 0.11))
    for spot in [Vector3(-15, 0, -6), Vector3(13, 0, 4), Vector3(-6, 0, 13), Vector3(18, 0, -16)]:
        _box(self, spot + Vector3(0, 1.5, 0), Vector3(5.0, 3.0, 0.8), Color(0.22, 0.22, 0.26))
    var page_spots := [Vector3(-18, 1.1, -18), Vector3(17, 1.1, -11), Vector3(-13, 1.1, 6), Vector3(11, 1.1, 14), Vector3(0, 1.1, -21)]
    for spot in page_spots:
        _spawn_pickup(spot, "page", Color(0.95, 0.92, 0.8))
    for spot in [Vector3(-8, 0.8, -13), Vector3(15, 0.8, 8), Vector3(-19, 0.8, 15)]:
        _spawn_pickup(spot, "battery", Color(0.95, 0.75, 0.2))
    # Exit gate on the north edge; the bars only lift with all 5 pages.
    _box(self, Vector3(-3.2, 2.6, -26), Vector3(0.9, 5.2, 0.9), Color(0.3, 0.3, 0.36))
    _box(self, Vector3(3.2, 2.6, -26), Vector3(0.9, 5.2, 0.9), Color(0.3, 0.3, 0.36))
    _box(self, Vector3(0, 5.4, -26), Vector3(7.4, 0.8, 0.9), Color(0.3, 0.3, 0.36))
    var bars := _box(self, Vector3(0, 2.4, -26), Vector3(5.6, 4.8, 0.35), Color(0.55, 0.12, 0.12), 0.5)
    bars.name = "GateBars"
    state["gate_bars"] = bars
    _label3d(self, Vector3(0, 6.6, -26), "GERBANG KELUAR", Color(1, 0.55, 0.45))
    var stalker := _make_unit(Vector3(0, 0, -14), Color(0.05, 0.05, 0.08), "SOSOK ITU", 1.45)
    state["stalker"] = stalker
    dialog_text = "Kumpulkan 5 halaman. Sorot sosok itu agar ia berhenti."

func _tick_horror(dt: float) -> void:
    var sprinting := secondary_held and move_input.length() > 0.1
    _move_player_arena(dt, 12.5 if sprinting else 8.0, 25.0, 25.0)
    if action_pressed:
        if bool(state["flashlight_on"]):
            state["flashlight_on"] = false
            _banner("Senter mati.")
        elif float(state["battery"]) > 0.0:
            state["flashlight_on"] = true
            _banner("Senter menyala.")
        else:
            _banner("Baterai habis! Cari baterai.")
    var flashlight: SpotLight3D = state["flashlight"]
    if bool(state["flashlight_on"]):
        state["battery"] = maxf(0.0, float(state["battery"]) - 1.5 * dt)
        if float(state["battery"]) <= 0.0:
            state["flashlight_on"] = false
            _banner("Baterai senter habis!")
    flashlight.visible = bool(state["flashlight_on"])
    flashlight.light_energy = 3.2 if float(state["battery"]) > 18.0 else 1.4
    for kind in _collect_pickups(2.0):
        if kind == "page":
            state["pages"] = int(state["pages"]) + 1
            score += 200
            _sfx("goal")
            if int(state["pages"]) >= 5:
                state["gate_open"] = true
                var bars: MeshInstance3D = state["gate_bars"]
                bars.visible = false
                _banner("5 halaman terkumpul! Kabur lewat gerbang utara!")
            else:
                _banner("Halaman " + str(int(state["pages"])) + "/5. Ia semakin dekat...")
            # Each page enrages the stalker but buys a short grace window
            # while it repositions away from the player.
            state["stalker_grace"] = 4.0
            var stalker_node: Node3D = state["stalker"]
            var away := (stalker_node.position - player.global_position)
            away.y = 0.0
            if away.length() < 0.1:
                away = Vector3(0, 0, -1)
            stalker_node.position = player.global_position + away.normalized() * 24.0
            stalker_node.position.x = clampf(stalker_node.position.x, -25.0, 25.0)
            stalker_node.position.z = clampf(stalker_node.position.z, -25.0, 25.0)
            stalker_node.position.y = 0.0
        elif kind == "battery":
            state["battery"] = minf(100.0, float(state["battery"]) + 45.0)
            _sfx("coin")
            _banner("Baterai +45")
    var stalker: Node3D = state["stalker"]
    var to_stalker := stalker.position - player.global_position
    to_stalker.y = 0.0
    var stalker_distance := to_stalker.length()
    var forward := -player.global_transform.basis.z
    forward.y = 0.0
    var facing := 0.0
    if stalker_distance > 0.05 and forward.length() > 0.05:
        facing = forward.normalized().dot(to_stalker.normalized())
    var lit := bool(state["flashlight_on"]) and facing > 0.55 and stalker_distance < 26.0
    state["stalker_lit"] = lit
    state["stalker_grace"] = maxf(0.0, float(state["stalker_grace"]) - dt)
    if float(state["stalker_grace"]) <= 0.0 and not lit and stalker_distance > 0.05:
        var speed := 3.1 + float(int(state["pages"])) * 0.85
        if sprinting:
            speed += 1.1
        stalker.position += to_stalker.normalized() * -speed * dt
        stalker.position.y = 0.0
        stalker.rotation.y = atan2(to_stalker.x, to_stalker.z)
    # Sanity: darkness and a near stalker erode it; light at a safe
    # distance restores it slowly.
    var sanity := float(state["sanity"])
    if not bool(state["flashlight_on"]):
        sanity -= 2.2 * dt
    if stalker_distance < 9.0:
        sanity -= 4.5 * dt
    elif bool(state["flashlight_on"]):
        sanity += 1.6 * dt
    state["sanity"] = clampf(sanity, 0.0, 100.0)
    player_hp = float(state["sanity"])
    if stalker_distance < 1.7 and float(state["stalker_grace"]) <= 0.0:
        _sfx("defeat")
        _lose("Sosok itu menangkapmu. Jumpscare!")
        return
    if float(state["sanity"]) <= 0.0:
        _lose("Kewarasanmu habis di kegelapan.")
        return
    if bool(state["gate_open"]) and player.global_position.z <= -24.2 and absf(player.global_position.x) <= 3.0:
        score += 500
        _win("Kamu kabur dengan 5 halaman terkutuk.")

# --- Roguelike ----------------------------------------------------------------

func _setup_roguelike() -> void:
    player.position = Vector3(0, 0, 18)
    _dress_player(Color(0.55, 0.3, 0.85))
    state["floor"] = 1
    state["potions"] = 1
    state["alive"] = 0
    state["floor_nodes"] = []
    state["stairs_pos"] = Vector3(0, 0, -20)
    _roguelike_build_floor()
    dialog_text = "Kalahkan semua monster untuk membuka tangga turun."

func _roguelike_build_floor() -> void:
    for node in state["floor_nodes"]:
        if is_instance_valid(node):
            node.queue_free()
    state["floor_nodes"] = []
    enemies.clear()
    for pickup in pickups:
        if is_instance_valid(pickup["node"]):
            pickup["node"].queue_free()
    pickups.clear()
    var floor_no := int(state["floor"])
    player.position = Vector3(0, 0, 18)
    # Seeded per floor: same run layout for every player of this build,
    # different arrangement on each descent.
    var floor_rng := RandomNumberGenerator.new()
    floor_rng.seed = 20261215 + floor_no * 7919
    var nodes: Array = state["floor_nodes"]
    for i in range(10 + floor_no * 2):
        var spot := Vector3(floor_rng.randf_range(-20.0, 20.0), 0, floor_rng.randf_range(-18.0, 14.0))
        if spot.distance_to(player.position) < 6.0 or spot.distance_to(state["stairs_pos"]) < 5.0:
            continue
        nodes.append(_box(self, spot + Vector3(0, 1.6, 0), Vector3(2.6, 3.2, 2.6), Color(0.24, 0.22, 0.3)))
    for x in [-22.0, 22.0]:
        nodes.append(_box(self, Vector3(x, 2.0, 0), Vector3(1.2, 4.0, 46.0), Color(0.18, 0.17, 0.24)))
    nodes.append(_box(self, Vector3(0, 2.0, -23), Vector3(46.0, 4.0, 1.2), Color(0.18, 0.17, 0.24)))
    var stairs := _cylinder(self, Vector3(0, 0.35, -20), 2.2, 0.7, Color(0.45, 0.2, 0.2), 0.6)
    stairs.name = "Stairs"
    nodes.append(stairs)
    nodes.append(_label3d(self, Vector3(0, 3.4, -20), "TANGGA TURUN", Color(1, 0.6, 0.5)))
    state["stairs_node"] = stairs
    var monster_count := 3 + floor_no * 2
    for i in range(monster_count):
        var spot := Vector3(floor_rng.randf_range(-18.0, 18.0), 0, floor_rng.randf_range(-16.0, 8.0))
        var brute := floor_no == 3 and i == 0
        _spawn_enemy(spot, 260.0 if brute else 55.0 + float(floor_no) * 22.0,
            2.5 if brute else 3.4 + float(floor_no) * 0.3,
            Color(0.75, 0.2, 0.2) if brute else Color(0.35, 0.6, 0.3),
            "BRUTE" if brute else "MONSTER", "brute" if brute else "monster",
            1.7 if brute else 1.0)
    state["alive"] = monster_count

func _tick_roguelike(dt: float) -> void:
    _move_player_arena(dt, 9.5, 20.5, 21.0)
    if secondary_pressed and int(state["potions"]) > 0 and player_hp < max_hp:
        state["potions"] = int(state["potions"]) - 1
        player_hp = minf(max_hp, player_hp + 45.0)
        _sfx("coin")
        _banner("Potion diminum: HP +45")
    if action_pressed and attack_cooldown_left <= 0.0:
        attack_cooldown_left = 0.42
        _sfx("hit")
        _rig_action("attack")
        var target := _nearest_enemy(3.6)
        if not target.is_empty():
            var damage := 30.0 + float(level - 1) * 8.0
            var target_pos: Vector3 = target["node"].global_position
            if _damage_enemy(target, damage):
                gold += 15 + int(state["floor"]) * 5
                xp += 40
                if xp >= level * 100:
                    xp -= level * 100
                    level += 1
                    max_hp += 15.0
                    player_hp = minf(max_hp, player_hp + 30.0)
                    _banner("Naik level " + str(level) + "! Damage dan HP naik.")
                    _sfx("goal")
                if rng.randf() < 0.4:
                    _spawn_pickup(target_pos + Vector3(0, 0.8, 0), "potion", Color(0.9, 0.3, 0.55))
    var alive := 0
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        alive += 1
        var node: Node3D = enemy["node"]
        var to_player := player.global_position - node.position
        to_player.y = 0.0
        var dist := to_player.length()
        enemy["cooldown"] = float(enemy["cooldown"]) - dt
        if dist > 1.8 and dist < 30.0:
            node.position += to_player.normalized() * float(enemy["speed"]) * dt
            node.position.y = 0.0
            node.rotation.y = atan2(-to_player.x, -to_player.z)
        elif dist <= 1.9 and float(enemy["cooldown"]) <= 0.0:
            enemy["cooldown"] = 1.45
            _damage_player(15.0 if str(enemy["kind"]) == "brute" else 6.0 + float(int(state["floor"])) * 1.5)
    state["alive"] = alive
    for kind in _collect_pickups(1.9):
        if kind == "potion":
            state["potions"] = int(state["potions"]) + 1
            _sfx("coin")
            _banner("Potion +1 (total " + str(int(state["potions"])) + ")")
    var stairs_pos: Vector3 = state["stairs_pos"]
    if alive == 0:
        var stairs: MeshInstance3D = state["stairs_node"]
        if is_instance_valid(stairs):
            stairs.material_override = _material(Color(0.25, 0.9, 0.45), 1.0)
        if player.global_position.distance_to(stairs_pos) < 2.6:
            if int(state["floor"]) >= 3:
                score += 500 + gold
                _win("Brute tumbang dan kamu keluar dari dungeon. Gold " + str(gold) + ".")
            else:
                state["floor"] = int(state["floor"]) + 1
                score += 250
                _sfx("goal")
                _banner("Turun ke lantai " + str(int(state["floor"])) + "/3")
                _roguelike_build_floor()
    elif player.global_position.distance_to(stairs_pos) < 2.6 and banner_left <= 0.0:
        _banner("Tangga terkunci: kalahkan " + str(alive) + " monster lagi.")

# --- Rhythm -------------------------------------------------------------------

const RHYTHM_LANES := [-4.5, -1.5, 1.5, 4.5]
const RHYTHM_PATTERN := [0, 1, 2, 3, 2, 1, 0, 1, 3, 2, 1, 0, 1, 2, 3, 2,
    0, 0, 1, 2, 3, 3, 2, 1, 0, 1, 2, 3, 1, 2, 0, 3]
const RHYTHM_COLORS := [Color(0.95, 0.35, 0.45), Color(0.35, 0.85, 0.95),
    Color(0.55, 0.95, 0.4), Color(0.98, 0.8, 0.3)]

func _setup_rhythm() -> void:
    player.position = Vector3(7.5, 0, 2)
    _dress_player(Color(0.9, 0.4, 0.75))
    state["rhythm_notes"] = []
    state["rhythm_spawned"] = 0
    state["rhythm_combo"] = 0
    state["rhythm_max_combo"] = 0
    state["rhythm_hit"] = 0
    state["rhythm_misses"] = 0
    state["rhythm_perfects"] = 0
    state["rhythm_fever_left"] = 0.0
    state["rhythm_receptors"] = []
    state["rhythm_flash"] = [0.0, 0.0, 0.0, 0.0]
    for lane in range(4):
        var x: float = RHYTHM_LANES[lane]
        _box(self, Vector3(x, 0.06, -21), Vector3(2.4, 0.12, 46), Color(0.16, 0.16, 0.24))
        var receptor := _box(self, Vector3(x, 0.35, 0), Vector3(2.2, 0.5, 2.2), RHYTHM_COLORS[lane], 0.35)
        state["rhythm_receptors"].append(receptor)
        _label3d(self, Vector3(x, 1.7, 1.8), ["KIRI", "BAWAH", "ATAS", "KANAN"][lane], RHYTHM_COLORS[lane])
    _box(self, Vector3(0, 0.2, 0), Vector3(13.5, 0.18, 0.35), Color(1, 1, 1), 1.0)
    _label3d(self, Vector3(0, 3.2, -8), "KETUK SAAT NADA DI GARIS", Color(1, 0.9, 0.6))
    dialog_text = "Kiri, bawah, atas, kanan mengikuti nada yang datang."

func _rhythm_beat(index: int) -> float:
    return 3.2 + float(index) * 0.8

func _tick_rhythm(dt: float) -> void:
    # Avatar dances beside the lanes.
    player.position.y = absf(sin(match_time * 6.0)) * 0.35
    player.rotation.y = sin(match_time * 3.0) * 0.6
    state["rhythm_fever_left"] = maxf(0.0, float(state["rhythm_fever_left"]) - dt)
    if action_pressed and int(state["rhythm_combo"]) >= 16 and float(state["rhythm_fever_left"]) <= 0.0:
        state["rhythm_fever_left"] = 8.0
        _banner("FEVER! Skor ganda 8 detik")
        _sfx("goal")
    # Spawn notes so each reaches the hit line exactly on its beat
    # (42 units at 14 units/s = 3s of travel).
    while int(state["rhythm_spawned"]) < RHYTHM_PATTERN.size() \
            and match_time >= _rhythm_beat(int(state["rhythm_spawned"])) - 3.0:
        var index := int(state["rhythm_spawned"])
        var lane: int = RHYTHM_PATTERN[index]
        var node := _box(self, Vector3(RHYTHM_LANES[lane], 0.55, -42), Vector3(1.9, 0.7, 1.9), RHYTHM_COLORS[lane], 0.9)
        state["rhythm_notes"].append({"node": node, "lane": lane, "beat": _rhythm_beat(index), "done": false})
        state["rhythm_spawned"] = index + 1
    # Lane presses: the four directions are the four lanes.
    var pressed_lane := -1
    if move_pressed.x < 0.0:
        pressed_lane = 0
    elif move_pressed.y > 0.0:
        pressed_lane = 1
    elif move_pressed.y < 0.0:
        pressed_lane = 2
    elif move_pressed.x > 0.0:
        pressed_lane = 3
    if pressed_lane >= 0:
        state["rhythm_flash"][pressed_lane] = 0.18
        var best = null
        var best_abs := 1.7
        for note in state["rhythm_notes"]:
            if bool(note["done"]) or int(note["lane"]) != pressed_lane:
                continue
            var z: float = note["node"].position.z
            if absf(z) <= best_abs:
                best_abs = absf(z)
                best = note
        if best != null:
            best["done"] = true
            best["node"].queue_free()
            state["rhythm_combo"] = int(state["rhythm_combo"]) + 1
            state["rhythm_max_combo"] = maxi(int(state["rhythm_max_combo"]), int(state["rhythm_combo"]))
            state["rhythm_hit"] = int(state["rhythm_hit"]) + 1
            var perfect := best_abs <= 0.7
            if perfect:
                state["rhythm_perfects"] = int(state["rhythm_perfects"]) + 1
            var points := (300 if perfect else 100) + int(state["rhythm_combo"]) * 10
            if float(state["rhythm_fever_left"]) > 0.0:
                points *= 2
            score += points
            _sfx("note" + str(pressed_lane))
            if int(state["rhythm_combo"]) == 16:
                _banner("Combo 16! Tekan FEVER untuk skor ganda")
    for lane in range(4):
        state["rhythm_flash"][lane] = maxf(0.0, float(state["rhythm_flash"][lane]) - dt)
        var receptor: MeshInstance3D = state["rhythm_receptors"][lane]
        var lit := float(state["rhythm_flash"][lane]) > 0.0
        receptor.material_override = _material(RHYTHM_COLORS[lane], 1.8 if lit else 0.35)
    for note in state["rhythm_notes"]:
        if bool(note["done"]):
            continue
        note["node"].position.z = -(float(note["beat"]) - match_time) * 14.0
        if float(note["node"].position.z) > 1.7:
            note["done"] = true
            note["node"].queue_free()
            state["rhythm_combo"] = 0
            state["rhythm_misses"] = int(state["rhythm_misses"]) + 1
            player_hp -= 6.0
            _sfx("hurt")
            _banner("Miss! HP " + str(int(maxf(player_hp, 0.0))))
            if player_hp <= 0.0:
                player_hp = 0.0
                _lose("Terlalu banyak nada terlewat.")
                return
    if match_time > _rhythm_beat(RHYTHM_PATTERN.size() - 1) + 1.2 and not won and not lost:
        var grade := "C"
        if score >= 9000:
            grade = "S"
        elif score >= 6500:
            grade = "A"
        elif score >= 4000:
            grade = "B"
        score += int(player_hp) * 5
        _win("Lagu selesai! Grade " + grade + ", combo maks " + str(int(state["rhythm_max_combo"])) + ", perfect " + str(int(state["rhythm_perfects"])) + "/32.")

# --- Battle royale --------------------------------------------------------------

func _setup_battle_royale() -> void:
    ammo = 12
    player.position = Vector3(0, 0, 30)
    _dress_player(Color(0.15, 0.75, 0.45))
    state["br_alive"] = 11
    state["br_zone_radius"] = 44.0
    state["br_zone_center"] = Vector3.ZERO
    state["br_zone_phase"] = 0
    state["br_weapon_tier"] = 0
    state["br_ring"] = []
    for i in range(28):
        var marker := _box(self, Vector3.ZERO, Vector3(1.4, 3.2, 0.35), Color(0.35, 0.6, 1), 1.1)
        state["br_ring"].append(marker)
    for spot in [Vector3(-14, 0, -10), Vector3(15, 0, 6), Vector3(-8, 0, 16), Vector3(10, 0, -20), Vector3(0, 0, -2), Vector3(-24, 0, 4), Vector3(24, 0, -14)]:
        _box(self, spot + Vector3(0, 1.4, 0), Vector3(5.5, 2.8, 1.2), Color(0.45, 0.4, 0.34))
    for i in range(18):
        var spot := Vector3(rng.randf_range(-34.0, 34.0), 0, rng.randf_range(-34.0, 34.0))
        if spot.distance_to(player.position) > 6.0:
            _decor_tree(spot, rng.randf_range(0.9, 1.4))
    var bot_colors := [Color(0.9, 0.3, 0.3), Color(0.3, 0.5, 0.95), Color(0.95, 0.7, 0.2),
        Color(0.7, 0.35, 0.9), Color(0.3, 0.85, 0.8), Color(0.95, 0.5, 0.25)]
    for i in range(11):
        var angle := TAU * float(i) / 11.0 + 0.35
        var pos := Vector3(sin(angle) * 29.0, 0, cos(angle) * 29.0)
        _spawn_enemy(pos, 100.0, 5.4, bot_colors[i % bot_colors.size()], "BOT " + str(i + 1), "bot")
    for i in range(14):
        var spot := Vector3(rng.randf_range(-30.0, 30.0), 0.8, rng.randf_range(-30.0, 30.0))
        var kind: String = ["ammo", "food", "senjata"][i % 3]
        var color := Color(0.95, 0.7, 0.2) if kind == "ammo" else (Color(0.4, 0.95, 0.45) if kind == "food" else Color(0.85, 0.35, 0.95))
        _spawn_pickup(spot, kind, color)
    dialog_text = "12 pemain turun. Tetap di zona, jadi yang terakhir!"

func _br_zone_target(phase: int) -> Array:
    # [radius, center] per phase; phase advances every 25 seconds and
    # the ring lerps to the new target over the following 10 seconds.
    match phase:
        0:
            return [44.0, Vector3.ZERO]
        1:
            return [30.0, Vector3(6, 0, -4)]
        2:
            return [20.0, Vector3(-5, 0, 5)]
        3:
            return [12.0, Vector3(3, 0, 3)]
        _:
            return [7.0, Vector3.ZERO]

func _tick_battle_royale(dt: float) -> void:
    _move_player_arena(dt, 10.0, 37.0, 37.0)
    var phase := mini(int(match_time / 25.0), 4)
    if phase != int(state["br_zone_phase"]):
        state["br_zone_phase"] = phase
        _banner("Zona menyusut! Fase " + str(phase))
        _sfx("goal")
    var target := _br_zone_target(phase)
    var shrink := clampf(dt / 2.5, 0.0, 1.0)
    state["br_zone_radius"] = lerpf(float(state["br_zone_radius"]), float(target[0]), shrink)
    state["br_zone_center"] = (state["br_zone_center"] as Vector3).lerp(target[1], shrink)
    var center: Vector3 = state["br_zone_center"]
    var radius := float(state["br_zone_radius"])
    var ring: Array = state["br_ring"]
    for i in range(ring.size()):
        var angle := TAU * float(i) / float(ring.size())
        ring[i].position = center + Vector3(sin(angle) * radius, 1.6, cos(angle) * radius)
        ring[i].rotation.y = angle
    var zone_dps := 3.0 + float(phase) * 3.0
    # Player zone damage bypasses the hit-invulnerability window.
    var player_flat := Vector3(player.global_position.x, 0, player.global_position.z)
    if player_flat.distance_to(center) > radius:
        player_hp -= zone_dps * dt
        if banner_left <= 0.0:
            _banner("Di luar zona! HP berkurang")
        if player_hp <= 0.0:
            player_hp = 0.0
            _lose("Tumbang di luar zona. Placement #" + str(int(state["br_alive"]) + 1) + " dari 12.")
            return
    for kind in _collect_pickups(2.0):
        if kind == "ammo":
            ammo = 12
            _banner("Peluru penuh!")
        elif kind == "food":
            player_hp = minf(max_hp, player_hp + 35.0)
            _banner("Medkit: HP +35")
        elif kind == "senjata":
            state["br_weapon_tier"] = mini(int(state["br_weapon_tier"]) + 1, 3)
            _banner("Senjata tier " + str(int(state["br_weapon_tier"])) + "! Damage naik")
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
            var target_enemy := _nearest_enemy(36.0)
            var from_pos := player.global_position + Vector3(0, 1.4, 0)
            if not target_enemy.is_empty():
                var to_pos: Vector3 = target_enemy["node"].global_position + Vector3(0, 1.2, 0)
                player.rotation.y = atan2(-(to_pos.x - from_pos.x), -(to_pos.z - from_pos.z))
                _tracer(from_pos, to_pos, Color(1, 0.8, 0.35))
                _damage_enemy(target_enemy, 34.0 + float(int(state["br_weapon_tier"])) * 12.0)
    # Bots: fight the nearest opponent (bot or player), flee the zone.
    var alive := 0
    for bot in enemies:
        if not _enemy_alive(bot):
            continue
        alive += 1
        var node: Node3D = bot["node"]
        var flat := Vector3(node.position.x, 0, node.position.z)
        if flat.distance_to(center) > radius:
            _damage_enemy(bot, zone_dps * dt, false)
            if not _enemy_alive(bot):
                continue
            var to_center := center - flat
            node.position += to_center.normalized() * float(bot["speed"]) * dt
            node.position.y = 0.0
            continue
        var nearest_pos := player.global_position
        var nearest_dist := node.position.distance_to(player.global_position)
        var nearest_bot := {}
        for other in enemies:
            if other == bot or not _enemy_alive(other):
                continue
            var dist: float = node.position.distance_to(other["node"].position)
            if dist < nearest_dist:
                nearest_dist = dist
                nearest_pos = other["node"].position
                nearest_bot = other
        bot["cooldown"] = float(bot["cooldown"]) - dt
        if nearest_dist > 11.0:
            var dir := nearest_pos - node.position
            dir.y = 0.0
            if dir.length() > 0.05:
                node.position += dir.normalized() * float(bot["speed"]) * dt
                node.position.y = 0.0
                node.rotation.y = atan2(-dir.x, -dir.z)
        elif float(bot["cooldown"]) <= 0.0:
            bot["cooldown"] = rng.randf_range(1.15, 1.9)
            var from_pos := node.position + Vector3(0, 1.4, 0)
            var to_pos := nearest_pos + Vector3(0, 1.2, 0)
            _tracer(from_pos, to_pos, Color(1, 0.45, 0.35))
            _sfx("shoot")
            if rng.randf() < clampf(0.85 - nearest_dist * 0.02, 0.35, 0.8):
                if nearest_bot.is_empty():
                    _damage_player(7.0)
                else:
                    _damage_enemy(nearest_bot, 20.0, false)
    state["br_alive"] = alive
    if alive == 0 and not won and not lost:
        score += 1000
        _win("BOOYAH! Kamu yang terakhir bertahan. Kill " + str(kills) + ".")

# --- Match-3 --------------------------------------------------------------------

const M3_COLORS := [Color(0.92, 0.3, 0.38), Color(0.3, 0.6, 0.98),
    Color(0.35, 0.9, 0.45), Color(0.98, 0.82, 0.28), Color(0.72, 0.4, 0.95)]
const M3_SIZE := 7
const M3_TARGET := 1600
const M3_MOVES := 20

func _m3_pos(col: int, row: int) -> Vector3:
    return Vector3(float(col - 3) * 2.3, 0.55, float(row - 3) * 2.3)

func _m3_new_board() -> Array:
    var board: Array = []
    for attempt in range(60):
        board = []
        for row in range(M3_SIZE):
            for col in range(M3_SIZE):
                var value := rng.randi_range(0, 4)
                var guard := 0
                while guard < 12 and ((col >= 2 and int(board[row * M3_SIZE + col - 1]) == value
                        and int(board[row * M3_SIZE + col - 2]) == value)
                        or (row >= 2 and int(board[(row - 1) * M3_SIZE + col]) == value
                        and int(board[(row - 2) * M3_SIZE + col]) == value)):
                    value = rng.randi_range(0, 4)
                    guard += 1
                board.append(value)
        if _m3_find_matches(board).is_empty() and not _m3_valid_swap(board).is_empty():
            return board
    return board

func _m3_find_matches(board: Array) -> Dictionary:
    var matched := {}
    for row in range(M3_SIZE):
        var run_start := 0
        for col in range(1, M3_SIZE + 1):
            var same := col < M3_SIZE and int(board[row * M3_SIZE + col]) >= 0 \
                and int(board[row * M3_SIZE + col]) == int(board[row * M3_SIZE + run_start])
            if not same:
                if col - run_start >= 3 and int(board[row * M3_SIZE + run_start]) >= 0:
                    for c in range(run_start, col):
                        matched[row * M3_SIZE + c] = true
                run_start = col
    for col in range(M3_SIZE):
        var run_start := 0
        for row in range(1, M3_SIZE + 1):
            var same := row < M3_SIZE and int(board[row * M3_SIZE + col]) >= 0 \
                and int(board[row * M3_SIZE + col]) == int(board[run_start * M3_SIZE + col])
            if not same:
                if row - run_start >= 3 and int(board[run_start * M3_SIZE + col]) >= 0:
                    for r in range(run_start, row):
                        matched[r * M3_SIZE + col] = true
                run_start = row
    return matched

func _m3_valid_swap(board: Array) -> Array:
    for row in range(M3_SIZE):
        for col in range(M3_SIZE):
            for dir in [Vector2i(1, 0), Vector2i(0, 1)]:
                var ncol: int = col + dir.x
                var nrow: int = row + dir.y
                if ncol >= M3_SIZE or nrow >= M3_SIZE:
                    continue
                var copy := board.duplicate()
                var a := row * M3_SIZE + col
                var b := nrow * M3_SIZE + ncol
                var tmp = copy[a]
                copy[a] = copy[b]
                copy[b] = tmp
                if not _m3_find_matches(copy).is_empty():
                    return [a, b]
    return []

func _setup_match3() -> void:
    player.position = Vector3(10.5, 0, 0)
    _dress_player(Color(0.95, 0.55, 0.3))
    state["m3_board"] = _m3_new_board()
    state["m3_tiles"] = []
    state["m3_cursor"] = Vector2i(3, 3)
    state["m3_selected"] = -1
    state["m3_moves_left"] = M3_MOVES
    state["m3_best_chain"] = 0
    state["m3_hint"] = []
    _box(self, Vector3(0, 0.08, 0), Vector3(17.5, 0.16, 17.5), Color(0.14, 0.14, 0.22))
    for row in range(M3_SIZE):
        for col in range(M3_SIZE):
            var tile := _box(self, _m3_pos(col, row), Vector3(2.0, 1.1, 2.0), Color.WHITE)
            state["m3_tiles"].append(tile)
    var cursor := _box(self, _m3_pos(3, 3) + Vector3(0, -0.42, 0), Vector3(2.25, 0.18, 2.25), Color(1, 1, 1), 1.4)
    cursor.name = "Cursor"
    state["m3_cursor_node"] = cursor
    var selected := _box(self, Vector3(0, -3, 0), Vector3(2.25, 0.18, 2.25), Color(1, 0.85, 0.25), 1.6)
    selected.name = "Selected"
    state["m3_selected_node"] = selected
    _label3d(self, Vector3(0, 2.6, -9.5), "MATCH-3: CAPAI 1600 POIN", Color(1, 0.9, 0.6))
    _m3_refresh()
    dialog_text = "Pilih permata, lalu arah untuk menukar."

func _m3_refresh() -> void:
    var board: Array = state["m3_board"]
    var hint: Array = state["m3_hint"]
    for i in range(board.size()):
        var tile: MeshInstance3D = state["m3_tiles"][i]
        var value := int(board[i])
        tile.visible = value >= 0
        if value >= 0:
            tile.material_override = _material(M3_COLORS[value], 1.5 if hint.has(i) else 0.45)
    var cursor: Vector2i = state["m3_cursor"]
    state["m3_cursor_node"].position = _m3_pos(cursor.x, cursor.y) + Vector3(0, -0.42, 0)
    var selected := int(state["m3_selected"])
    if selected >= 0:
        state["m3_selected_node"].position = _m3_pos(selected % M3_SIZE, selected / M3_SIZE) + Vector3(0, 0.75, 0)
    else:
        state["m3_selected_node"].position = Vector3(0, -3, 0)

func _m3_resolve() -> void:
    var board: Array = state["m3_board"]
    var chain := 0
    while chain < 10:
        var matched := _m3_find_matches(board)
        if matched.is_empty():
            break
        chain += 1
        score += matched.size() * 20 * chain
        _sfx("coin" if chain == 1 else "goal")
        for index in matched.keys():
            board[int(index)] = -1
        for col in range(M3_SIZE):
            var write_row := M3_SIZE - 1
            for row in range(M3_SIZE - 1, -1, -1):
                var value := int(board[row * M3_SIZE + col])
                if value >= 0:
                    board[write_row * M3_SIZE + col] = value
                    if write_row != row:
                        board[row * M3_SIZE + col] = -1
                    write_row -= 1
            while write_row >= 0:
                board[write_row * M3_SIZE + col] = rng.randi_range(0, 4)
                write_row -= 1
    state["m3_best_chain"] = maxi(int(state["m3_best_chain"]), chain)
    if chain >= 2:
        _banner("Cascade x" + str(chain) + "!")
    state["m3_board"] = board
    _m3_refresh()

func _m3_try_swap(a: int, b: int) -> void:
    var board: Array = state["m3_board"]
    var tmp = board[a]
    board[a] = board[b]
    board[b] = tmp
    if _m3_find_matches(board).is_empty():
        tmp = board[a]
        board[a] = board[b]
        board[b] = tmp
        state["m3_board"] = board
        _banner("Tidak cocok, tukar dibatalkan.")
        _sfx("hurt")
        _m3_refresh()
        return
    state["m3_board"] = board
    state["m3_moves_left"] = int(state["m3_moves_left"]) - 1
    state["m3_hint"] = []
    _m3_resolve()
    if score >= M3_TARGET:
        _win("Target tercapai! Skor " + str(score) + " dengan sisa langkah " + str(int(state["m3_moves_left"])) + ".")
    elif int(state["m3_moves_left"]) <= 0:
        _lose("Langkah habis di skor " + str(score) + "/1600.")
    elif _m3_valid_swap(state["m3_board"]).is_empty():
        state["m3_board"] = _m3_new_board()
        _banner("Papan buntu, diacak ulang!")
        _m3_refresh()

func _tick_match3(dt: float) -> void:
    player.position.y = absf(sin(match_time * 5.0)) * 0.3
    var cursor: Vector2i = state["m3_cursor"]
    var selected := int(state["m3_selected"])
    if move_pressed != Vector2.ZERO:
        var dir := Vector2i(int(signf(move_pressed.x)), int(signf(move_pressed.y)))
        if selected >= 0:
            var scol := selected % M3_SIZE
            var srow := selected / M3_SIZE
            var ncol := clampi(scol + dir.x, 0, M3_SIZE - 1)
            var nrow := clampi(srow + dir.y, 0, M3_SIZE - 1)
            state["m3_selected"] = -1
            if ncol != scol or nrow != srow:
                state["m3_cursor"] = Vector2i(ncol, nrow)
                _m3_try_swap(selected, nrow * M3_SIZE + ncol)
            else:
                _m3_refresh()
            return
        cursor.x = clampi(cursor.x + dir.x, 0, M3_SIZE - 1)
        cursor.y = clampi(cursor.y + dir.y, 0, M3_SIZE - 1)
        state["m3_cursor"] = cursor
        _m3_refresh()
    if action_pressed:
        var index := cursor.y * M3_SIZE + cursor.x
        state["m3_selected"] = -1 if selected == index else index
        _sfx("hit")
        _m3_refresh()
    if secondary_pressed:
        var hint := _m3_valid_swap(state["m3_board"])
        state["m3_hint"] = hint
        if not hint.is_empty():
            _banner("Petunjuk: tukar dua permata bercahaya.")
            _sfx("goal")
        _m3_refresh()

# --- Stealth --------------------------------------------------------------------

func _setup_stealth() -> void:
    player.position = Vector3(0, 0, 22)
    _dress_player(Color(0.18, 0.22, 0.3))
    state["st_intel"] = 0
    state["st_alert"] = 0.0
    state["st_sneak"] = false
    state["st_gate_open"] = false
    state["st_pebble_left"] = 0.0
    for spot in [Vector3(-12, 0, 8), Vector3(12, 0, 8), Vector3(-12, 0, -10), Vector3(12, 0, -10), Vector3(0, 0, -2)]:
        _box(self, spot + Vector3(0, 1.8, 0), Vector3(7, 3.6, 1.1), Color(0.3, 0.32, 0.38))
        _box(self, spot + Vector3(0, 3.9, 0), Vector3(7.4, 0.5, 1.5), Color(0.22, 0.24, 0.3))
    for spot in [Vector3(-19, 0, -18), Vector3(18, 0, 14), Vector3(-4, 0, -19)]:
        _spawn_pickup(spot + Vector3(0, 1.0, 0), "intel", Color(0.35, 0.9, 1))
    _box(self, Vector3(-3.2, 2.6, -25), Vector3(0.9, 5.2, 0.9), Color(0.35, 0.35, 0.42))
    _box(self, Vector3(3.2, 2.6, -25), Vector3(0.9, 5.2, 0.9), Color(0.35, 0.35, 0.42))
    _box(self, Vector3(0, 5.4, -25), Vector3(7.4, 0.8, 0.9), Color(0.35, 0.35, 0.42))
    var bars := _box(self, Vector3(0, 2.4, -25), Vector3(5.6, 4.8, 0.35), Color(0.8, 0.55, 0.15), 0.5)
    bars.name = "GateBars"
    state["st_gate_bars"] = bars
    _label3d(self, Vector3(0, 6.6, -25), "GERBANG KELUAR", Color(1, 0.8, 0.45))
    var patrols := [
        [Vector3(-16, 0, 2), Vector3(16, 0, 2)],
        [Vector3(16, 0, -14), Vector3(-16, 0, -14)],
        [Vector3(-6, 0, 16), Vector3(-6, 0, -18)],
        [Vector3(8, 0, -20), Vector3(8, 0, 12)],
    ]
    for patrol in patrols:
        var guard := _spawn_enemy(patrol[0], 999.0, 3.1, Color(0.75, 0.25, 0.2), "PENJAGA", "guard")
        guard["waypoints"] = patrol
        guard["wp"] = 1
        guard["lure"] = Vector3.ZERO
        guard["lure_left"] = 0.0
        # Vision cone visual: a flat translucent-looking wedge marker.
        var cone := _box(guard["node"], Vector3(0, 0.25, -6.5), Vector3(5.5, 0.12, 11), Color(1, 0.85, 0.3), 0.55)
        cone.name = "VisionCone"
    dialog_text = "Curi 3 intel. Jangan sampai alarm penuh!"

func _tick_stealth(dt: float) -> void:
    if secondary_pressed:
        state["st_sneak"] = not bool(state["st_sneak"])
        _banner("Mode senyap " + ("aktif." if bool(state["st_sneak"]) else "mati."))
    _move_player_arena(dt, 5.2 if bool(state["st_sneak"]) else 9.0, 24.0, 24.0)
    state["st_pebble_left"] = maxf(0.0, float(state["st_pebble_left"]) - dt)
    if action_pressed and float(state["st_pebble_left"]) <= 0.0:
        state["st_pebble_left"] = 2.5
        var forward := -player.global_transform.basis.z
        forward.y = 0.0
        var lure_pos := player.global_position + forward.normalized() * 9.0
        lure_pos.x = clampf(lure_pos.x, -24.0, 24.0)
        lure_pos.z = clampf(lure_pos.z, -24.0, 24.0)
        lure_pos.y = 0.0
        _sphere(self, lure_pos + Vector3(0, 0.4, 0), 0.35, Color(0.9, 0.9, 0.9), 0.8)
        _sfx("hit")
        _banner("Batu dilempar!")
        for guard in enemies:
            if guard["node"].global_position.distance_to(lure_pos) < 17.0:
                guard["lure"] = lure_pos
                guard["lure_left"] = 3.5
    for kind in _collect_pickups(2.0):
        if kind == "intel":
            state["st_intel"] = int(state["st_intel"]) + 1
            score += 300
            _sfx("goal")
            if int(state["st_intel"]) >= 3:
                state["st_gate_open"] = true
                state["st_gate_bars"].visible = false
                _banner("3 intel terkumpul! Kabur lewat gerbang utara!")
            else:
                _banner("Intel " + str(int(state["st_intel"])) + "/3")
    var seen := false
    var detect_range := 9.0 if bool(state["st_sneak"]) else 14.0
    for guard in enemies:
        var node: Node3D = guard["node"]
        var to_player := player.global_position - node.position
        to_player.y = 0.0
        var dist := to_player.length()
        var forward := -node.global_transform.basis.z
        forward.y = 0.0
        var facing := 0.0
        if dist > 0.05 and forward.length() > 0.05:
            facing = forward.normalized().dot(to_player.normalized())
        var guard_sees := dist < 3.0 or (dist < detect_range and facing > 0.5)
        if guard_sees:
            seen = true
        guard["lure_left"] = maxf(0.0, float(guard["lure_left"]) - dt)
        var target: Vector3
        var speed := float(guard["speed"])
        if float(state["st_alert"]) > 45.0 and guard_sees:
            target = player.global_position
            speed = 5.6
        elif float(guard["lure_left"]) > 0.0:
            target = guard["lure"]
            speed = 4.2
        else:
            target = guard["waypoints"][int(guard["wp"])]
            if node.position.distance_to(target) < 1.2:
                guard["wp"] = 1 - int(guard["wp"])
                target = guard["waypoints"][int(guard["wp"])]
        var dir := target - node.position
        dir.y = 0.0
        if dir.length() > 0.4:
            node.position += dir.normalized() * speed * dt
            node.position.y = 0.0
            node.rotation.y = atan2(-dir.x, -dir.z)
        if dist < 1.6:
            _lose("Tertangkap penjaga!")
            return
    if seen:
        state["st_alert"] = minf(100.0, float(state["st_alert"]) + 34.0 * dt)
        if float(state["st_alert"]) >= 100.0:
            _lose("Alarm penuh! Markas terkunci.")
            return
    else:
        state["st_alert"] = maxf(0.0, float(state["st_alert"]) - 11.0 * dt)
    player_hp = 100.0 - float(state["st_alert"])
    if bool(state["st_gate_open"]) and player.global_position.z <= -23.4 and absf(player.global_position.x) <= 3.0:
        score += 500
        _win("Menyusup sempurna: 3 intel dicuri dan kabur.")

# --- Strategy (lane RTS) --------------------------------------------------------

func _setup_strategy() -> void:
    gold = 140
    player.position = Vector3(-20, 0, 14)
    _dress_player(Color(0.2, 0.45, 0.95))
    state["rts_units"] = []
    state["rts_player_base"] = 650.0
    state["rts_enemy_base"] = 650.0
    state["rts_player_units"] = 0
    state["rts_enemy_units"] = 0
    state["rts_enemy_timer"] = 5.0
    state["rts_income_left"] = 1.0
    state["rts_lane"] = 0
    _box(self, Vector3(0, 0.06, 0), Vector3(58, 0.12, 7), Color(0.42, 0.36, 0.26))
    _box(self, Vector3(0, 0.06, -10), Vector3(58, 0.12, 5), Color(0.38, 0.34, 0.24))
    _box(self, Vector3(0, 0.06, 10), Vector3(58, 0.12, 5), Color(0.38, 0.34, 0.24))
    var player_base := _box(self, Vector3(-26, 3.2, 0), Vector3(5, 6.4, 9), Color(0.2, 0.45, 0.95), 0.35)
    player_base.name = "PlayerBase"
    _cylinder(self, Vector3(-26, 8.2, 0), 1.6, 3.6, Color(0.3, 0.6, 1), 0.5)
    _label3d(self, Vector3(-26, 11, 0), "MARKASMU", Color(0.55, 0.8, 1))
    var enemy_base := _box(self, Vector3(26, 3.2, 0), Vector3(5, 6.4, 9), Color(0.85, 0.25, 0.22), 0.35)
    enemy_base.name = "EnemyBase"
    _cylinder(self, Vector3(26, 8.2, 0), 1.6, 3.6, Color(1, 0.4, 0.35), 0.5)
    _label3d(self, Vector3(26, 11, 0), "MARKAS MUSUH", Color(1, 0.6, 0.55))
    for spot in [Vector3(-14, 0, -16), Vector3(14, 0, 16), Vector3(0, 0, -17), Vector3(6, 0, 17)]:
        _decor_tree(spot, 1.2)
    dialog_text = "Latih pasukan, hancurkan markas musuh!"

func _rts_spawn(team: String, kind: String) -> bool:
    var count := 0
    for unit in state["rts_units"]:
        if str(unit["team"]) == team and float(unit["hp"]) > 0.0:
            count += 1
    if count >= 22:
        return false
    var lanes := [0.0, -10.0, 10.0]
    var lane_z: float = lanes[int(state["rts_lane"]) % 3]
    state["rts_lane"] = int(state["rts_lane"]) + 1
    var x := -22.5 if team == "player" else 22.5
    var pos := Vector3(x, 0, lane_z + rng.randf_range(-1.2, 1.2))
    var color := Color(0.25, 0.5, 0.98) if team == "player" else Color(0.92, 0.3, 0.26)
    if kind == "archer":
        color = color.lightened(0.3)
    var brute := kind == "brute"
    var node := _make_unit(pos, color, kind.to_upper(), 1.55 if brute else 1.0)
    state["rts_units"].append({
        "node": node, "team": team, "kind": kind,
        "hp": 340.0 if brute else (75.0 if kind == "archer" else 130.0),
        "damage": 26.0 if brute else (13.0 if kind == "archer" else 16.0),
        "range": 9.5 if kind == "archer" else 2.1,
        "speed": 2.7 if brute else 3.6,
        "cooldown": rng.randf_range(0.2, 0.7),
    })
    return true

func _tick_strategy(dt: float) -> void:
    _move_player_arena(dt, 11.0, 26.0, 18.0)
    state["rts_income_left"] = float(state["rts_income_left"]) - dt
    if float(state["rts_income_left"]) <= 0.0:
        state["rts_income_left"] = 1.0
        gold += 7
    if action_pressed:
        if gold >= 50 and _rts_spawn("player", "soldier"):
            gold -= 50
            _sfx("build")
            _banner("Prajurit dilatih (50 gold).")
        else:
            _banner("Gold kurang untuk prajurit (50).")
    if secondary_pressed:
        if gold >= 80 and _rts_spawn("player", "archer"):
            gold -= 80
            _sfx("build")
            _banner("Pemanah dilatih (80 gold).")
        else:
            _banner("Gold kurang untuk pemanah (80).")
    state["rts_enemy_timer"] = float(state["rts_enemy_timer"]) - dt
    if float(state["rts_enemy_timer"]) <= 0.0:
        var wave := int(match_time / 45.0)
        state["rts_enemy_timer"] = maxf(3.6, 6.5 - float(wave) * 0.5)
        var roll := rng.randf()
        if wave >= 2 and roll < 0.16:
            _rts_spawn("enemy", "brute")
            _banner("Brute musuh datang!")
        elif roll < 0.42:
            _rts_spawn("enemy", "archer")
        else:
            _rts_spawn("enemy", "soldier")
    var player_count := 0
    var enemy_count := 0
    for unit in state["rts_units"]:
        if float(unit["hp"]) <= 0.0 or not is_instance_valid(unit["node"]):
            continue
        if str(unit["team"]) == "player":
            player_count += 1
        else:
            enemy_count += 1
        var node: Node3D = unit["node"]
        var nearest = null
        var nearest_dist := 999.0
        for other in state["rts_units"]:
            if str(other["team"]) == str(unit["team"]) or float(other["hp"]) <= 0.0 \
                    or not is_instance_valid(other["node"]):
                continue
            var dist: float = node.position.distance_to(other["node"].position)
            if dist < nearest_dist:
                nearest_dist = dist
                nearest = other
        var base_x := 26.0 if str(unit["team"]) == "player" else -26.0
        var base_dist := absf(node.position.x - base_x)
        unit["cooldown"] = float(unit["cooldown"]) - dt
        if nearest != null and nearest_dist <= float(unit["range"]):
            if float(unit["cooldown"]) <= 0.0:
                unit["cooldown"] = 0.85
                nearest["hp"] = float(nearest["hp"]) - float(unit["damage"])
                if str(unit["kind"]) == "archer":
                    _tracer(node.position + Vector3(0, 1.4, 0),
                        nearest["node"].position + Vector3(0, 1.1, 0), Color(1, 0.9, 0.5))
                _sfx("hit")
                if float(nearest["hp"]) <= 0.0 and is_instance_valid(nearest["node"]):
                    nearest["node"].queue_free()
                    if str(unit["team"]) == "player":
                        kills += 1
                        score += 40
                        gold += 9
        elif nearest != null and nearest_dist < 26.0:
            var dir: Vector3 = nearest["node"].position - node.position
            dir.y = 0.0
            if dir.length() > 0.05:
                node.position += dir.normalized() * float(unit["speed"]) * dt
                node.position.y = 0.0
                node.rotation.y = atan2(-dir.x, -dir.z)
        elif base_dist <= float(unit["range"]) + 2.6:
            if float(unit["cooldown"]) <= 0.0:
                unit["cooldown"] = 0.85
                if str(unit["team"]) == "player":
                    state["rts_enemy_base"] = float(state["rts_enemy_base"]) - float(unit["damage"])
                    score += 10
                else:
                    state["rts_player_base"] = float(state["rts_player_base"]) - float(unit["damage"])
                _sfx("hit")
        else:
            var dir := Vector3(signf(base_x - node.position.x), 0, 0)
            node.position += dir * float(unit["speed"]) * dt
            node.position.y = 0.0
            node.rotation.y = atan2(-dir.x, -dir.z)
    state["rts_player_units"] = player_count
    state["rts_enemy_units"] = enemy_count
    player_hp = clampf(float(state["rts_player_base"]) / 6.5, 0.0, 100.0)
    if float(state["rts_enemy_base"]) <= 0.0:
        score += 800
        _win("Markas musuh runtuh! Pasukanmu menang.")
    elif float(state["rts_player_base"]) <= 0.0:
        _lose("Markasmu runtuh.")

# --- Sandbox / crafting -----------------------------------------------------------

func _setup_sandbox() -> void:
    time_limit = 540.0
    player.position = Vector3(0, 0, 14)
    _dress_player(Color(0.45, 0.65, 0.3))
    state["sb_wood"] = 0
    state["sb_stone"] = 0
    state["sb_hunger"] = 100.0
    state["sb_axe"] = false
    state["sb_fire"] = false
    state["sb_shelter"] = 0
    state["sb_next_craft"] = "kapak (5 kayu, 3 batu)"
    state["sb_nodes"] = []
    state["sb_wolf_left"] = 40.0
    state["sb_berry_left"] = 9.0
    for i in range(14):
        var spot := Vector3(rng.randf_range(-24.0, 24.0), 0, rng.randf_range(-24.0, 24.0))
        if spot.distance_to(player.position) < 5.0:
            continue
        var tree := Node3D.new()
        tree.position = spot
        add_child(tree)
        _cylinder(tree, Vector3(0, 1.4, 0), 0.42, 2.8, Color(0.42, 0.28, 0.15))
        _sphere(tree, Vector3(0, 4.0, 0), 1.9, Color(0.16, 0.5, 0.2))
        state["sb_nodes"].append({"node": tree, "kind": "wood", "hp": 3, "respawn": 0.0})
    for i in range(10):
        var spot := Vector3(rng.randf_range(-24.0, 24.0), 0, rng.randf_range(-24.0, 24.0))
        if spot.distance_to(player.position) < 5.0:
            continue
        var rock := _sphere(self, spot + Vector3(0, 0.8, 0), 1.25, Color(0.5, 0.52, 0.58))
        state["sb_nodes"].append({"node": rock, "kind": "stone", "hp": 3, "respawn": 0.0})
    for spot in [Vector3(-9, 0.8, 6), Vector3(11, 0.8, -6), Vector3(-15, 0.8, -15)]:
        _spawn_pickup(spot, "berry", Color(0.85, 0.25, 0.55))
    _label3d(self, Vector3(0, 4.5, -20), "LOKASI PONDOK", Color(0.6, 1, 0.65))
    dialog_text = "Panen kayu dan batu, craft kapak dulu."

func _sb_update_next_craft() -> void:
    if not bool(state["sb_axe"]):
        state["sb_next_craft"] = "kapak (5 kayu, 3 batu)"
    elif not bool(state["sb_fire"]):
        state["sb_next_craft"] = "api unggun (8 kayu, 5 batu)"
    elif int(state["sb_shelter"]) < 3:
        state["sb_next_craft"] = "pondok tahap " + str(int(state["sb_shelter"]) + 1) + "/3 (10 kayu, 6 batu)"
    else:
        state["sb_next_craft"] = "selesai"

func _tick_sandbox(dt: float) -> void:
    _move_player_arena(dt, 9.5, 25.0, 25.0)
    state["sb_hunger"] = maxf(0.0, float(state["sb_hunger"]) - 0.5 * dt)
    if float(state["sb_hunger"]) <= 0.0:
        player_hp -= 2.2 * dt
        if banner_left <= 0.0:
            _banner("Kelaparan! Makan buah beri.")
        if player_hp <= 0.0:
            player_hp = 0.0
            _lose("Mati kelaparan di hutan.")
            return
    if bool(state["sb_fire"]) and player.global_position.distance_to(Vector3(0, 0, -14)) < 5.0:
        player_hp = minf(max_hp, player_hp + 3.5 * dt)
    for kind in _collect_pickups(1.9):
        if kind == "berry":
            state["sb_hunger"] = minf(100.0, float(state["sb_hunger"]) + 32.0)
            _sfx("coin")
            _banner("Buah beri: lapar +32")
    state["sb_berry_left"] = float(state["sb_berry_left"]) - dt
    if float(state["sb_berry_left"]) <= 0.0:
        state["sb_berry_left"] = 16.0
        _spawn_pickup(Vector3(rng.randf_range(-20.0, 20.0), 0.8, rng.randf_range(-20.0, 20.0)), "berry", Color(0.85, 0.25, 0.55))
    for entry in state["sb_nodes"]:
        if int(entry["hp"]) <= 0:
            entry["respawn"] = float(entry["respawn"]) - dt
            if float(entry["respawn"]) <= 0.0:
                entry["hp"] = 3
                entry["node"].visible = true
    if action_pressed and attack_cooldown_left <= 0.0:
        attack_cooldown_left = 0.42
        _rig_action("attack")
        var nearest = null
        var nearest_dist := 3.4
        for entry in state["sb_nodes"]:
            if int(entry["hp"]) <= 0:
                continue
            var dist: float = player.global_position.distance_to(entry["node"].global_position)
            if dist < nearest_dist:
                nearest_dist = dist
                nearest = entry
        var wolf := _nearest_enemy(3.4)
        if not wolf.is_empty() and (nearest == null or player.global_position.distance_to(wolf["node"].global_position) < nearest_dist):
            _damage_enemy(wolf, 42.0 if bool(state["sb_axe"]) else 26.0)
            _sfx("hit")
        elif nearest != null:
            nearest["hp"] = int(nearest["hp"]) - (2 if bool(state["sb_axe"]) else 1)
            var yield_amount := 2 if bool(state["sb_axe"]) else 1
            if str(nearest["kind"]) == "wood":
                state["sb_wood"] = int(state["sb_wood"]) + yield_amount
                _banner("Kayu +" + str(yield_amount) + " (total " + str(int(state["sb_wood"])) + ")")
            else:
                state["sb_stone"] = int(state["sb_stone"]) + yield_amount
                _banner("Batu +" + str(yield_amount) + " (total " + str(int(state["sb_stone"])) + ")")
            _sfx("hit")
            if int(nearest["hp"]) <= 0:
                nearest["node"].visible = false
                nearest["respawn"] = 22.0
                score += 25
    if secondary_pressed:
        if not bool(state["sb_axe"]):
            if int(state["sb_wood"]) >= 5 and int(state["sb_stone"]) >= 3:
                state["sb_wood"] = int(state["sb_wood"]) - 5
                state["sb_stone"] = int(state["sb_stone"]) - 3
                state["sb_axe"] = true
                score += 150
                _sfx("build")
                _banner("Kapak batu jadi! Panen 2x lebih cepat.")
            else:
                _banner("Kapak butuh 5 kayu dan 3 batu.")
        elif not bool(state["sb_fire"]):
            if int(state["sb_wood"]) >= 8 and int(state["sb_stone"]) >= 5:
                state["sb_wood"] = int(state["sb_wood"]) - 8
                state["sb_stone"] = int(state["sb_stone"]) - 5
                state["sb_fire"] = true
                score += 200
                _cylinder(self, Vector3(0, 0.35, -14), 1.5, 0.7, Color(0.35, 0.3, 0.3))
                _sphere(self, Vector3(0, 1.15, -14), 0.85, Color(1, 0.55, 0.15), 1.8)
                var fire_light := OmniLight3D.new()
                fire_light.position = Vector3(0, 2.2, -14)
                fire_light.light_color = Color(1, 0.62, 0.3)
                fire_light.light_energy = 2.2
                fire_light.omni_range = 13.0
                add_child(fire_light)
                _label3d(self, Vector3(0, 3.4, -14), "API UNGGUN", Color(1, 0.75, 0.45))
                _sfx("build")
                _banner("Api unggun menyala. Dekat api HP pulih.")
            else:
                _banner("Api unggun butuh 8 kayu dan 5 batu.")
        elif int(state["sb_shelter"]) < 3:
            if int(state["sb_wood"]) >= 10 and int(state["sb_stone"]) >= 6:
                state["sb_wood"] = int(state["sb_wood"]) - 10
                state["sb_stone"] = int(state["sb_stone"]) - 6
                state["sb_shelter"] = int(state["sb_shelter"]) + 1
                score += 250
                var stage := int(state["sb_shelter"])
                if stage == 1:
                    _box(self, Vector3(0, 0.25, -20), Vector3(9, 0.5, 8), Color(0.5, 0.38, 0.24))
                elif stage == 2:
                    _box(self, Vector3(-4.2, 2.2, -20), Vector3(0.6, 4.4, 8), Color(0.55, 0.42, 0.27))
                    _box(self, Vector3(4.2, 2.2, -20), Vector3(0.6, 4.4, 8), Color(0.55, 0.42, 0.27))
                    _box(self, Vector3(0, 2.2, -23.8), Vector3(9, 4.4, 0.6), Color(0.55, 0.42, 0.27))
                else:
                    _box(self, Vector3(0, 5.0, -20), Vector3(10, 0.7, 9.5), Color(0.4, 0.26, 0.16))
                    _label3d(self, Vector3(0, 7.2, -20), "PONDOK JADI!", Color(0.6, 1, 0.65))
                _sfx("build")
                _banner("Pondok tahap " + str(stage) + "/3 dibangun.")
                if stage >= 3:
                    score += 600
                    _win("Pondok selesai dibangun. Kamu bertahan di hutan!")
            else:
                _banner("Pondok butuh 10 kayu dan 6 batu per tahap.")
        _sb_update_next_craft()
    state["sb_wolf_left"] = float(state["sb_wolf_left"]) - dt
    if float(state["sb_wolf_left"]) <= 0.0:
        state["sb_wolf_left"] = 38.0
        var angle := rng.randf_range(0.0, TAU)
        _spawn_enemy(player.global_position + Vector3(sin(angle) * 24.0, 0, cos(angle) * 24.0),
            70.0, 5.2, Color(0.42, 0.42, 0.48), "SERIGALA", "wolf", 0.85)
        _banner("Serigala mendekat!")
        _sfx("hurt")
    for wolf in enemies:
        if not _enemy_alive(wolf):
            continue
        var node: Node3D = wolf["node"]
        var to_player := player.global_position - node.position
        to_player.y = 0.0
        var dist := to_player.length()
        wolf["cooldown"] = float(wolf["cooldown"]) - dt
        if dist > 1.7:
            node.position += to_player.normalized() * float(wolf["speed"]) * dt
            node.position.y = 0.0
            node.rotation.y = atan2(-to_player.x, -to_player.z)
        elif float(wolf["cooldown"]) <= 0.0:
            wolf["cooldown"] = 1.15
            _damage_player(11.0)

# --- Visual novel -----------------------------------------------------------------

# Script entries: [speaker, text] for dialog, or
# ["PILIHAN", "option A|option B", stat_for_A, stat_for_B] for choices.
const VN_SCRIPT := [
    ["Narasi", "Festival sekolah tinggal tiga hari. Kelasmu harus tampil, tapi vokalis utama tiba-tiba sakit."],
    ["Sinta", "Kita butuh pengganti... Kamu bisa nyanyi, kan? Tolong ya?"],
    ["PILIHAN", "Siap, aku bantu!|Aku latihan dulu sendiri", "affection", "courage"],
    ["Raka", "Panggungnya belum beres, kabel sound juga kusut semua."],
    ["Narasi", "Kamu membantu membereskan panggung sampai sore. Sinta membawakan minuman dingin."],
    ["Sinta", "Besok gladi bersih. Kamu gugup nggak? Aku sih deg-degan banget."],
    ["PILIHAN", "Tenang, kita latihan bareng|Gugup itu wajar, hadapi saja", "affection", "courage"],
    ["Narasi", "Hari festival tiba. Hujan gerimis, tapi penonton tetap ramai di depan panggung."],
    ["Raka", "Sound check terakhir! Mikrofon cadangan ada di gudang, ambilkan dong!"],
    ["PILIHAN", "Ambil mikrofon untuk Sinta|Cek sound sendiri di panggung", "affection", "courage"],
    ["Sinta", "Sebentar lagi kita tampil. Apa pun hasilnya, makasih ya sudah berjuang bareng."],
    ["Narasi", "Lampu panggung menyala. Musik mulai, dan semua mata tertuju ke kalian."],
    ["PILIHAN", "Nyanyi sambil tersenyum ke Sinta|Nyanyi sekuat tenaga untuk penonton", "affection", "courage"],
    ["Narasi", "Lagu selesai. Tepuk tangan menggema, dan festival ditutup dengan kembang api."],
]

func _setup_visual_novel() -> void:
    player.position = Vector3(-3.2, 0, 0)
    _dress_player(Color(0.3, 0.55, 0.95))
    state["vn_index"] = 0
    state["vn_affection"] = 0
    state["vn_courage"] = 0
    state["vn_selected"] = 0
    var backdrop := _box(self, Vector3(0, 5, -7), Vector3(30, 11, 0.6), Color(0.45, 0.55, 0.85))
    backdrop.name = "Backdrop"
    state["vn_backdrop"] = backdrop
    _make_unit(Vector3(3.2, 0, 0), Color(0.95, 0.55, 0.7), "SINTA")
    _make_unit(Vector3(7.5, 0, -1), Color(0.4, 0.8, 0.45), "RAKA", 0.95)
    for x in [-9.0, -6.0, 6.0, 9.0]:
        _sphere(self, Vector3(x, 7.6, -5), 0.55, Color(1, 0.8, 0.4), 1.2)
    _vn_show()

func _vn_is_choice() -> bool:
    var index := int(state["vn_index"])
    return index < VN_SCRIPT.size() and str(VN_SCRIPT[index][0]) == "PILIHAN"

func _vn_show() -> void:
    var index := int(state["vn_index"])
    if index >= VN_SCRIPT.size():
        return
    var entry: Array = VN_SCRIPT[index]
    var chapter_colors := [Color(0.45, 0.55, 0.85), Color(0.9, 0.62, 0.45),
        Color(0.35, 0.4, 0.75), Color(0.25, 0.3, 0.6)]
    var backdrop: MeshInstance3D = state["vn_backdrop"]
    backdrop.material_override = _material(chapter_colors[mini(index / 4, 3)])
    if str(entry[0]) == "PILIHAN":
        var options := str(entry[1]).split("|")
        var selected := int(state["vn_selected"])
        dialog_text = "Pilih: " + ("[> " if selected == 0 else "[  ") + options[0] + "]   " \
            + ("[> " if selected == 1 else "[  ") + options[1] + "]  (kiri/kanan, LANJUT konfirmasi)"
    else:
        dialog_text = str(entry[0]) + ": " + str(entry[1])

func _vn_finish() -> void:
    var affection := int(state["vn_affection"])
    var courage := int(state["vn_courage"])
    var total := affection + courage
    score = total * 250
    if affection >= 3 and courage >= 1:
        _win("Ending terbaik: Sinta mengajakmu tampil lagi tahun depan. Afeksi " + str(affection) + ", berani " + str(courage) + ".")
    elif total >= 3:
        _win("Ending normal: festival sukses dan kalian tetap kompak. Afeksi " + str(affection) + ", berani " + str(courage) + ".")
    else:
        _lose("Ending buruk: penampilan berantakan dan kalian canggung. Afeksi " + str(affection) + ", berani " + str(courage) + ".")

func _tick_visual_novel(dt: float) -> void:
    player.rotation.y = sin(match_time * 1.4) * 0.25
    if _vn_is_choice() and move_pressed.x != 0.0:
        state["vn_selected"] = 1 - int(state["vn_selected"])
        _sfx("hit")
        _vn_show()
    if secondary_pressed and not _vn_is_choice():
        # Fast-forward to the next choice (or the end).
        while int(state["vn_index"]) < VN_SCRIPT.size() - 1 and not _vn_is_choice():
            state["vn_index"] = int(state["vn_index"]) + 1
            if _vn_is_choice():
                break
        _vn_show()
        return
    if not action_pressed:
        return
    var index := int(state["vn_index"])
    if index >= VN_SCRIPT.size():
        return
    if _vn_is_choice():
        var entry: Array = VN_SCRIPT[index]
        var stat := str(entry[2 + int(state["vn_selected"])])
        if stat == "affection":
            state["vn_affection"] = int(state["vn_affection"]) + 1
        else:
            state["vn_courage"] = int(state["vn_courage"]) + 1
        _sfx("goal")
        state["vn_selected"] = 0
    else:
        _sfx("coin")
    state["vn_index"] = index + 1
    if int(state["vn_index"]) >= VN_SCRIPT.size():
        dialog_text = "Tamat."
        _vn_finish()
    else:
        _vn_show()

# --- Tycoon / idle ----------------------------------------------------------------

const TY_STALL_NAMES := ["Kopi", "Bakso", "Sate", "Roti", "Es Teh", "Oleh-oleh"]
const TY_STALL_BASE_COST := [60, 180, 450, 1000, 2200, 4500]
const TY_STALL_BASE_INCOME := [2, 6, 15, 34, 72, 145]

func _setup_tycoon() -> void:
    time_limit = 420.0
    gold = 40
    player.position = Vector3(0, 0, 8)
    _dress_player(Color(0.9, 0.7, 0.25))
    state["ty_earned"] = 0
    state["ty_income"] = 0
    state["ty_levels"] = [0, 0, 0, 0, 0, 0]
    state["ty_stall_nodes"] = []
    state["ty_stall_count"] = 0
    state["ty_income_left"] = 1.0
    state["ty_customers"] = []
    state["ty_customer_left"] = 1.2
    _box(self, Vector3(0, 0.06, 4), Vector3(52, 0.12, 8), Color(0.45, 0.4, 0.34))
    var colors := [Color(0.85, 0.45, 0.3), Color(0.9, 0.65, 0.3), Color(0.75, 0.35, 0.3),
        Color(0.95, 0.8, 0.5), Color(0.4, 0.75, 0.85), Color(0.7, 0.5, 0.9)]
    for i in range(6):
        var x := -20.0 + float(i) * 8.0
        _box(self, Vector3(x, 0.15, -6), Vector3(6.4, 0.3, 6), Color(0.35, 0.33, 0.3))
        var stall := Node3D.new()
        stall.position = Vector3(x, 0, -6)
        stall.visible = false
        add_child(stall)
        _box(stall, Vector3(0, 1.5, 0), Vector3(5.4, 3.0, 4.6), colors[i])
        _box(stall, Vector3(0, 3.5, 0), Vector3(6.2, 0.7, 5.4), colors[i].darkened(0.3))
        _label3d(stall, Vector3(0, 5.0, 0), TY_STALL_NAMES[i].to_upper(), Color(1, 0.92, 0.6))
        state["ty_stall_nodes"].append(stall)
    _label3d(self, Vector3(0, 6.5, -12), "PASAR TYCOON", Color(1, 0.85, 0.4))
    dialog_text = "Ketuk LAYANI, lalu beli kios pertamamu (60 gold)."

func _ty_stall_cost(index: int) -> int:
    var level := int(state["ty_levels"][index])
    return int(float(TY_STALL_BASE_COST[index]) * pow(1.65, float(level)))

func _ty_recalc_income() -> void:
    var income := 0
    var count := 0
    for i in range(6):
        var level := int(state["ty_levels"][i])
        if level > 0:
            count += 1
            income += TY_STALL_BASE_INCOME[i] * level
    state["ty_income"] = income
    state["ty_stall_count"] = count

func _tick_tycoon(dt: float) -> void:
    _move_player_arena(dt, 10.0, 24.0, 16.0)
    if action_pressed:
        var tap := 6 + int(state["ty_income"]) / 2
        gold += tap
        state["ty_earned"] = int(state["ty_earned"]) + tap
        score += tap
        _sfx("coin")
        _rig_action("attack")
        _banner("Pelanggan dilayani +" + str(tap) + " gold")
    if secondary_pressed:
        var best := -1
        var best_cost := 999999999
        for i in range(6):
            var cost := _ty_stall_cost(i)
            if cost < best_cost:
                best_cost = cost
                best = i
        if gold >= best_cost:
            gold -= best_cost
            state["ty_levels"][best] = int(state["ty_levels"][best]) + 1
            var stall: Node3D = state["ty_stall_nodes"][best]
            stall.visible = true
            var level := int(state["ty_levels"][best])
            stall.scale = Vector3.ONE * (1.0 + float(level - 1) * 0.12)
            _ty_recalc_income()
            _sfx("build")
            _banner(TY_STALL_NAMES[best] + " level " + str(level) + "! Pasif " + str(int(state["ty_income"])) + "/dtk")
        else:
            _banner("Kios termurah " + TY_STALL_NAMES[best] + " butuh " + str(best_cost) + " gold.")
    state["ty_income_left"] = float(state["ty_income_left"]) - dt
    if float(state["ty_income_left"]) <= 0.0:
        state["ty_income_left"] = 1.0
        var income := int(state["ty_income"])
        if income > 0:
            gold += income
            state["ty_earned"] = int(state["ty_earned"]) + income
            score += income
    state["ty_customer_left"] = float(state["ty_customer_left"]) - dt
    if float(state["ty_customer_left"]) <= 0.0 and state["ty_customers"].size() < 14:
        state["ty_customer_left"] = rng.randf_range(0.8, 1.8)
        var from_left := rng.randf() < 0.5
        var customer := _make_unit(Vector3(-25.0 if from_left else 25.0, 0, rng.randf_range(1.5, 6.5)),
            Color(rng.randf_range(0.3, 0.95), rng.randf_range(0.3, 0.95), rng.randf_range(0.3, 0.95)), "", 0.92)
        state["ty_customers"].append({"node": customer, "dir": 1.0 if from_left else -1.0,
            "speed": rng.randf_range(2.6, 4.2)})
    for i in range(state["ty_customers"].size() - 1, -1, -1):
        var customer: Dictionary = state["ty_customers"][i]
        customer["node"].position.x += float(customer["dir"]) * float(customer["speed"]) * dt
        customer["node"].position.y = absf(sin(match_time * 7.0 + float(i))) * 0.12
        if absf(customer["node"].position.x) > 27.0:
            customer["node"].queue_free()
            state["ty_customers"].remove_at(i)
    if int(state["ty_earned"]) >= 6000:
        _win("Kerajaan kiosmu mencapai 6000 gold pendapatan!")

# --- Soulslike --------------------------------------------------------------------

func _setup_soulslike() -> void:
    lives = 3
    player.position = Vector3(0, 0, 16)
    _dress_player(Color(0.35, 0.38, 0.48))
    state["so_stamina"] = 100.0
    state["so_stamina_delay"] = 0.0
    state["so_estus"] = 3
    state["so_souls"] = 0
    state["so_dropped_souls"] = 0
    state["so_drop_pos"] = Vector3(0, -5, 0)
    state["so_dodge_left"] = 0.0
    state["so_dodge_dir"] = Vector3.ZERO
    state["so_action_hold"] = 0.0
    state["so_boss_hp"] = 900.0
    state["so_boss_phase"] = 1
    state["so_boss_state"] = "chase"
    state["so_boss_timer"] = 1.2
    for i in range(10):
        var angle := TAU * float(i) / 10.0
        _cylinder(self, Vector3(sin(angle) * 21.0, 3.4, cos(angle) * 21.0), 0.9, 6.8, Color(0.32, 0.3, 0.36))
    _sphere(self, Vector3(0, 1.0, 19), 0.7, Color(1, 0.6, 0.2), 1.7)
    _label3d(self, Vector3(0, 2.8, 19), "BONFIRE", Color(1, 0.75, 0.45))
    var boss := _make_unit(Vector3(0, 0, -12), Color(0.22, 0.2, 0.3), "PENJAGA GERBANG", 2.1)
    state["so_boss"] = boss
    _box(boss, Vector3(1.1, 1.5, -0.4), Vector3(0.28, 3.4, 0.28), Color(0.75, 0.78, 0.85))
    var drop := _sphere(self, Vector3(0, -5, 0), 0.55, Color(0.55, 0.95, 1), 1.8)
    drop.name = "SoulsDrop"
    state["so_drop_node"] = drop
    dialog_text = "Atur stamina. Dodge saat ia mengayun!"

func _so_die() -> void:
    lives -= 1
    state["so_dropped_souls"] = int(state["so_souls"])
    state["so_souls"] = 0
    state["so_drop_pos"] = player.global_position
    state["so_drop_node"].position = player.global_position + Vector3(0, 0.8, 0)
    if lives <= 0:
        _lose("YOU DIED. Souls hilang selamanya.")
        return
    player_hp = max_hp
    state["so_stamina"] = 100.0
    state["so_estus"] = 3
    player.position = Vector3(0, 0, 16)
    state["so_boss"].position = Vector3(0, 0, -12)
    state["so_boss_state"] = "chase"
    state["so_boss_timer"] = 1.6
    _banner("YOU DIED. Nyawa tersisa " + str(lives) + ". Ambil souls-mu!")
    _sfx("defeat")

func _tick_soulslike(dt: float) -> void:
    var boss: Node3D = state["so_boss"]
    # Dodge roll with i-frames.
    if secondary_pressed and float(state["so_stamina"]) >= 22.0 and float(state["so_dodge_left"]) <= 0.0:
        state["so_stamina"] = float(state["so_stamina"]) - 22.0
        state["so_stamina_delay"] = 0.55
        state["so_dodge_left"] = 0.38
        var dir := Vector3(move_input.x, 0, move_input.y)
        if dir.length() < 0.1:
            dir = -player.global_transform.basis.z
            dir.y = 0.0
        state["so_dodge_dir"] = dir.normalized()
        invulnerable_left = maxf(invulnerable_left, 0.42)
        _sfx("jump")
    if float(state["so_dodge_left"]) > 0.0:
        state["so_dodge_left"] = float(state["so_dodge_left"]) - dt
        player.position += (state["so_dodge_dir"] as Vector3) * 15.0 * dt
        player.position.x = clampf(player.position.x, -20.0, 20.0)
        player.position.z = clampf(player.position.z, -20.0, 20.0)
        player.position.y = 0.0
    else:
        _move_player_arena(dt, 8.2, 20.0, 20.0)
    state["so_stamina_delay"] = maxf(0.0, float(state["so_stamina_delay"]) - dt)
    if float(state["so_stamina_delay"]) <= 0.0:
        state["so_stamina"] = minf(100.0, float(state["so_stamina"]) + 34.0 * dt)
    # Hold attack to drink estus; tap to swing.
    if action_held:
        state["so_action_hold"] = float(state["so_action_hold"]) + dt
        if float(state["so_action_hold"]) >= 0.65 and int(state["so_estus"]) > 0 and player_hp < max_hp:
            state["so_action_hold"] = -10.0
            state["so_estus"] = int(state["so_estus"]) - 1
            player_hp = minf(max_hp, player_hp + 55.0)
            _sfx("coin")
            _banner("Estus diminum. HP +55 (sisa " + str(int(state["so_estus"])) + ")")
    else:
        state["so_action_hold"] = 0.0
    if action_pressed and attack_cooldown_left <= 0.0:
        if float(state["so_stamina"]) < 26.0:
            _banner("Stamina habis!")
        else:
            state["so_stamina"] = float(state["so_stamina"]) - 26.0
            state["so_stamina_delay"] = 0.55
            attack_cooldown_left = 0.55
            _rig_action("attack")
            _sfx("hit")
            if player.global_position.distance_to(boss.global_position) < 4.6:
                state["so_boss_hp"] = float(state["so_boss_hp"]) - 48.0
                state["so_souls"] = int(state["so_souls"]) + 35
                score += 35
                if float(state["so_boss_hp"]) <= 450.0 and int(state["so_boss_phase"]) == 1:
                    state["so_boss_phase"] = 2
                    _banner("Fase 2! Penjaga mengamuk!")
                    _sfx("goal")
                if float(state["so_boss_hp"]) <= 0.0:
                    boss.visible = false
                    score += 1000 + int(state["so_souls"])
                    _win("PENJAGA GERBANG TUMBANG. Souls " + str(int(state["so_souls"])) + ".")
                    return
    # Retrieve dropped souls.
    if int(state["so_dropped_souls"]) > 0 and player.global_position.distance_to(state["so_drop_pos"]) < 2.2:
        state["so_souls"] = int(state["so_souls"]) + int(state["so_dropped_souls"])
        _banner("Souls diambil kembali +" + str(int(state["so_dropped_souls"])))
        state["so_dropped_souls"] = 0
        state["so_drop_node"].position = Vector3(0, -5, 0)
        _sfx("goal")
    # Boss AI: chase, telegraphed windup, swing (phase 2 adds slam).
    var phase := int(state["so_boss_phase"])
    var to_player := player.global_position - boss.position
    to_player.y = 0.0
    var dist := to_player.length()
    state["so_boss_timer"] = float(state["so_boss_timer"]) - dt
    match str(state["so_boss_state"]):
        "chase":
            if dist > 3.6:
                boss.position += to_player.normalized() * (3.4 if phase == 1 else 4.4) * dt
                boss.position.y = 0.0
            boss.rotation.y = atan2(-to_player.x, -to_player.z)
            if dist < 5.2 and float(state["so_boss_timer"]) <= 0.0:
                state["so_boss_state"] = "windup"
                state["so_boss_timer"] = 0.75 if phase == 1 else 0.55
                _banner("Ia mengayun! DODGE!")
        "windup":
            boss.rotation.y = atan2(-to_player.x, -to_player.z)
            if float(state["so_boss_timer"]) <= 0.0:
                state["so_boss_state"] = "recover"
                state["so_boss_timer"] = 1.15 if phase == 1 else 0.8
                var slam := phase == 2 and rng.randf() < 0.4
                var reach := 6.4 if slam else 5.0
                _sfx("hurt")
                if dist < reach and invulnerable_left <= 0.0:
                    # Direct HP loss (not _damage_player) so death runs
                    # the bonfire/souls loop instead of ending the run.
                    player_hp -= 42.0 if slam else 30.0
                    invulnerable_left = 0.6
                    if player_hp <= 0.0:
                        _so_die()
                        return
        "recover":
            if float(state["so_boss_timer"]) <= 0.0:
                state["so_boss_state"] = "chase"
                state["so_boss_timer"] = rng.randf_range(0.5, 1.1)

# --- Metroidvania -----------------------------------------------------------------

func _setup_metroidvania() -> void:
    time_limit = 360.0
    player.position = Vector3(-28, 0, 0)
    _dress_player(Color(0.25, 0.8, 0.85))
    state["mv_double"] = false
    state["mv_key"] = false
    state["mv_door_open"] = false
    state["mv_vel_y"] = 0.0
    state["mv_jumps"] = 0
    state["mv_zones"] = {}
    state["mv_explored"] = 0
    var platforms: Array = []
    # [center_x, top_y, width] — orb ledge reachable with one jump,
    # key ledge needs the double jump, exit beyond the locked door.
    var specs := [[-20.0, 2.4, 8.0], [-11.0, 4.6, 7.0], [-2.0, 7.4, 7.0],
        [8.0, 4.2, 8.0], [17.0, 2.4, 8.0], [34.0, 3.2, 9.0]]
    for spec in specs:
        var cx: float = spec[0]
        var top: float = spec[1]
        var width: float = spec[2]
        _box(self, Vector3(cx, top - 0.35, 0), Vector3(width, 0.7, 4.5), Color(0.3, 0.42, 0.5))
        _box(self, Vector3(cx, top - 1.6, 0), Vector3(0.8, top, 0.8), Color(0.24, 0.3, 0.38))
        platforms.append({"x": cx, "top": top, "half": width * 0.5})
    state["mv_platforms"] = platforms
    _spawn_pickup(Vector3(-11, 5.9, 0), "double", Color(0.45, 0.95, 1))
    _label3d(self, Vector3(-11, 8.2, 0), "DOUBLE JUMP", Color(0.6, 0.95, 1))
    _spawn_pickup(Vector3(-2, 8.7, 0), "key", Color(1, 0.85, 0.3))
    _label3d(self, Vector3(-2, 11.0, 0), "KUNCI", Color(1, 0.9, 0.5))
    var door := _box(self, Vector3(25, 3.4, 0), Vector3(1.2, 6.8, 5), Color(0.75, 0.55, 0.2), 0.5)
    door.name = "LockedDoor"
    state["mv_door"] = door
    _label3d(self, Vector3(25, 8.2, 0), "PINTU TERKUNCI", Color(1, 0.85, 0.45))
    _cylinder(self, Vector3(40, 2.6, 0), 0.35, 5.2, Color(0.85, 0.85, 0.9))
    _box(self, Vector3(41.3, 4.6, 0), Vector3(2.6, 1.3, 0.12), Color(0.25, 0.95, 0.45), 0.8)
    _label3d(self, Vector3(40, 6.6, 0), "KELUAR", Color(0.5, 1, 0.6))
    for spot in [Vector3(2, 0, 0), Vector3(20, 0, 0), Vector3(31, 0, 0)]:
        _spawn_enemy(spot, 70.0, 2.8, Color(0.65, 0.3, 0.75), "GUARDIAN")
    for x in [-26.0, -14.0, 4.0, 14.0, 28.0, 38.0]:
        _cylinder(self, Vector3(x, 3.0, -6), 0.7, 6.0, Color(0.3, 0.36, 0.44))
    dialog_text = "Ambil double jump di platform kiri atas."

func _tick_metroidvania(dt: float) -> void:
    var vel_y := float(state["mv_vel_y"])
    var on_ground := player.position.y <= 0.01
    for platform in state["mv_platforms"]:
        if absf(player.position.x - float(platform["x"])) <= float(platform["half"]) \
                and absf(player.position.y - float(platform["top"])) < 0.05:
            on_ground = true
    if on_ground:
        state["mv_jumps"] = 0
    var max_jumps := 2 if bool(state["mv_double"]) else 1
    if action_pressed and int(state["mv_jumps"]) < max_jumps:
        vel_y = 11.8
        state["mv_jumps"] = int(state["mv_jumps"]) + 1
        _sfx("jump")
    vel_y -= 27.0 * dt
    var previous_y := player.position.y
    var previous_x := player.position.x
    player.position.y += vel_y * dt
    player.position.x = clampf(player.position.x + move_input.x * 9.5 * dt, -30.0, 43.0)
    player.position.z = 0.0
    if absf(move_input.x) > 0.1:
        player.rotation.y = -PI * 0.5 if move_input.x > 0.0 else PI * 0.5
    # Locked door blocks the corridor until the key opens it.
    if not bool(state["mv_door_open"]) and previous_x <= 24.25 and player.position.x > 24.2:
        if bool(state["mv_key"]):
            state["mv_door_open"] = true
            state["mv_door"].visible = false
            _sfx("goal")
            _banner("Pintu terbuka dengan kunci!")
            score += 300
        else:
            player.position.x = 24.2
            if banner_left <= 0.0:
                _banner("Terkunci. Cari kunci di tebing tinggi (butuh double jump).")
    if vel_y <= 0.0:
        var floor_y := 0.0
        for platform in state["mv_platforms"]:
            var top := float(platform["top"])
            if absf(player.position.x - float(platform["x"])) <= float(platform["half"]) \
                    and previous_y >= top - 0.05 and player.position.y <= top:
                floor_y = maxf(floor_y, top)
        if player.position.y <= floor_y:
            player.position.y = floor_y
            vel_y = 0.0
    state["mv_vel_y"] = vel_y
    var zone := clampi(int((player.position.x + 30.0) / 12.0), 0, 5)
    state["mv_zones"][zone] = true
    state["mv_explored"] = int(round(float(state["mv_zones"].size()) / 6.0 * 100.0))
    for kind in _collect_pickups(1.9):
        if kind == "double":
            state["mv_double"] = true
            score += 250
            _sfx("goal")
            _banner("Double jump terbuka! Lompat 2x untuk kunci.")
        elif kind == "key":
            state["mv_key"] = true
            score += 250
            _sfx("goal")
            _banner("Kunci didapat! Ke pintu terkunci di kanan.")
    if secondary_pressed and attack_cooldown_left <= 0.0:
        attack_cooldown_left = 0.45
        _rig_action("attack")
        _sfx("hit")
        var target := _nearest_enemy(3.4)
        if not target.is_empty():
            _damage_enemy(target, 38.0)
    for enemy in enemies:
        if not _enemy_alive(enemy):
            continue
        var node: Node3D = enemy["node"]
        node.position.x += float(enemy["dir"]) * float(enemy["speed"]) * dt
        if absf(node.position.x - float(enemy["spawn"].x)) > 5.0:
            enemy["dir"] = -signf(node.position.x - float(enemy["spawn"].x))
            node.position.x = float(enemy["spawn"].x) + signf(node.position.x - float(enemy["spawn"].x)) * 5.0
        if player.global_position.distance_to(node.global_position + Vector3(0, 0.9, 0)) < 1.6:
            if vel_y < -2.0 and player.position.y > node.position.y + 1.0:
                _damage_enemy(enemy, 999.0)
                state["mv_vel_y"] = 8.5
                _banner("Guardian diinjak!")
            else:
                _damage_player(18.0)
                player.position.x += -3.0 if player.position.x < node.position.x else 3.0
                if lost:
                    return
    if player.position.x >= 39.2 and bool(state["mv_door_open"]):
        score += int(state["mv_explored"]) * 5
        _win("Kamu keluar dari reruntuhan. Jelajah " + str(int(state["mv_explored"])) + "%.")

# --- Card / memory pairs ------------------------------------------------------------

const CD_SYMBOLS := ["A", "B", "C", "D", "E", "F", "G", "H"]
const CD_COLORS := [Color(0.92, 0.35, 0.4), Color(0.35, 0.6, 0.98),
    Color(0.4, 0.9, 0.45), Color(0.98, 0.82, 0.3), Color(0.72, 0.45, 0.95),
    Color(0.35, 0.85, 0.85), Color(0.95, 0.55, 0.3), Color(0.9, 0.5, 0.75)]

func _cd_pos(index: int) -> Vector3:
    return Vector3(float(index % 4 - 2) * 3.4 + 1.7, 0.55, float(index / 4 - 2) * 3.4 + 1.7)

func _setup_card() -> void:
    player.position = Vector3(11, 0, 0)
    _dress_player(Color(0.3, 0.7, 0.55))
    var values: Array = []
    for i in range(8):
        values.append(i)
        values.append(i)
    for i in range(values.size() - 1, 0, -1):
        var j := rng.randi_range(0, i)
        var tmp = values[i]
        values[i] = values[j]
        values[j] = tmp
    state["cd_values"] = values
    state["cd_faceup"] = []
    state["cd_matched"] = []
    state["cd_tiles"] = []
    state["cd_labels"] = []
    state["cd_first"] = -1
    state["cd_pairs"] = 0
    state["cd_moves"] = 0
    state["cd_peeks"] = 3
    state["cd_peek_left"] = 0.0
    state["cd_flipback_left"] = 0.0
    state["cd_flipback"] = []
    state["cd_cursor"] = Vector2i(0, 0)
    _box(self, Vector3(0, 0.08, 0), Vector3(15.5, 0.16, 15.5), Color(0.16, 0.3, 0.24))
    for i in range(16):
        state["cd_faceup"].append(false)
        state["cd_matched"].append(false)
        var tile := _box(self, _cd_pos(i), Vector3(2.9, 1.1, 2.9), Color(0.25, 0.3, 0.55))
        state["cd_tiles"].append(tile)
        var label := _label3d(self, _cd_pos(i) + Vector3(0, 1.15, 0), CD_SYMBOLS[int(values[i])], Color.WHITE)
        label.visible = false
        state["cd_labels"].append(label)
    var cursor := _box(self, _cd_pos(0) + Vector3(0, -0.42, 0), Vector3(3.2, 0.18, 3.2), Color(1, 1, 1), 1.4)
    cursor.name = "Cursor"
    state["cd_cursor_node"] = cursor
    _label3d(self, Vector3(0, 3.0, -9.5), "CARI 8 PASANGAN", Color(0.7, 1, 0.8))
    dialog_text = "Balik dua kartu yang sama."

func _cd_refresh() -> void:
    var peeking := float(state["cd_peek_left"]) > 0.0
    for i in range(16):
        var shown := peeking or bool(state["cd_faceup"][i]) or bool(state["cd_matched"][i])
        state["cd_labels"][i].visible = shown
        var value := int(state["cd_values"][i])
        state["cd_tiles"][i].material_override = _material(
            CD_COLORS[value] if shown else Color(0.25, 0.3, 0.55),
            0.9 if bool(state["cd_matched"][i]) else 0.35)
    var cursor: Vector2i = state["cd_cursor"]
    state["cd_cursor_node"].position = _cd_pos(cursor.y * 4 + cursor.x) + Vector3(0, -0.42, 0)

func _tick_card(dt: float) -> void:
    player.position.y = absf(sin(match_time * 5.0)) * 0.3
    if float(state["cd_peek_left"]) > 0.0:
        state["cd_peek_left"] = float(state["cd_peek_left"]) - dt
        if float(state["cd_peek_left"]) <= 0.0:
            _cd_refresh()
    if float(state["cd_flipback_left"]) > 0.0:
        state["cd_flipback_left"] = float(state["cd_flipback_left"]) - dt
        if float(state["cd_flipback_left"]) <= 0.0:
            for index in state["cd_flipback"]:
                state["cd_faceup"][int(index)] = false
            state["cd_flipback"] = []
            _cd_refresh()
        return
    var cursor: Vector2i = state["cd_cursor"]
    if move_pressed != Vector2.ZERO:
        cursor.x = clampi(cursor.x + int(signf(move_pressed.x)), 0, 3)
        cursor.y = clampi(cursor.y + int(signf(move_pressed.y)), 0, 3)
        state["cd_cursor"] = cursor
        _cd_refresh()
    if secondary_pressed and int(state["cd_peeks"]) > 0:
        state["cd_peeks"] = int(state["cd_peeks"]) - 1
        state["cd_peek_left"] = 1.4
        _sfx("goal")
        _banner("Intip! Sisa " + str(int(state["cd_peeks"])))
        _cd_refresh()
    if not action_pressed:
        return
    var index := cursor.y * 4 + cursor.x
    if bool(state["cd_faceup"][index]) or bool(state["cd_matched"][index]):
        return
    state["cd_faceup"][index] = true
    _sfx("hit")
    var first := int(state["cd_first"])
    if first < 0:
        state["cd_first"] = index
        _cd_refresh()
        return
    state["cd_first"] = -1
    state["cd_moves"] = int(state["cd_moves"]) + 1
    if int(state["cd_values"][first]) == int(state["cd_values"][index]):
        state["cd_matched"][first] = true
        state["cd_matched"][index] = true
        state["cd_pairs"] = int(state["cd_pairs"]) + 1
        score += 150
        _sfx("goal")
        _banner("Pasangan " + CD_SYMBOLS[int(state["cd_values"][index])] + "! " + str(int(state["cd_pairs"])) + "/8")
        _cd_refresh()
        if int(state["cd_pairs"]) >= 8:
            score += maxi(0, 30 - int(state["cd_moves"])) * 20
            _win("Semua pasangan ketemu dalam " + str(int(state["cd_moves"])) + " langkah!")
        elif int(state["cd_moves"]) >= 30:
            _lose("Langkah habis, pasangan baru " + str(int(state["cd_pairs"])) + "/8.")
    else:
        state["cd_flipback"] = [first, index]
        state["cd_flipback_left"] = 0.85
        _banner("Bukan pasangan.")
        _cd_refresh()
        if int(state["cd_moves"]) >= 30:
            _lose("Langkah habis, pasangan baru " + str(int(state["cd_pairs"])) + "/8.")

# --- Basketball -------------------------------------------------------------------

func _setup_basketball() -> void:
    time_limit = 120.0
    player.position = Vector3(-8, 0, 0)
    _dress_player(Color(0.95, 0.5, 0.2))
    state["bb_points"] = 0
    state["bb_shots"] = 0
    state["bb_made"] = 0
    state["bb_meter"] = 0.0
    state["bb_meter_dir"] = 1.0
    state["bb_meter_active"] = false
    state["bb_ball_state"] = "held"
    state["bb_flight_t"] = 0.0
    state["bb_flight_from"] = Vector3.ZERO
    state["bb_flight_to"] = Vector3.ZERO
    state["bb_shot_value"] = 2
    state["bb_shot_made"] = false
    _box(self, Vector3(0, 0.06, 0), Vector3(46, 0.12, 24), Color(0.72, 0.52, 0.32))
    _box(self, Vector3(14, 0.14, 0), Vector3(0.35, 0.06, 20), Color(1, 1, 1))
    _cylinder(self, Vector3(21, 2.2, 0), 0.28, 4.4, Color(0.3, 0.3, 0.36))
    _box(self, Vector3(20.2, 4.6, 0), Vector3(0.25, 2.2, 3.2), Color(0.92, 0.94, 0.98))
    var rim := _cylinder(self, Vector3(19.2, 3.9, 0), 0.85, 0.16, Color(0.95, 0.45, 0.15), 0.7)
    rim.name = "Rim"
    _label3d(self, Vector3(19.2, 6.4, 0), "RING", Color(1, 0.8, 0.5))
    var ball := _sphere(self, player.position + Vector3(0.9, 0.55, 0), 0.52, Color(0.92, 0.48, 0.18))
    ball.name = "Ball"
    state["bb_ball"] = ball
    var defender := _make_unit(Vector3(8, 0, 0), Color(0.25, 0.35, 0.9), "DEFENDER")
    state["bb_defender"] = defender
    dialog_text = "Tekan TEMBAK untuk meter, tekan lagi di zona hijau (~75%)."

func _tick_basketball(dt: float) -> void:
    _move_player_arena(dt, 9.5, 20.0, 10.5)
    var defender: Node3D = state["bb_defender"]
    var guard_pos := player.global_position + Vector3(2.6, 0, 0)
    defender.position = defender.position.move_toward(guard_pos, 5.6 * dt)
    defender.position.y = 0.0
    defender.rotation.y = atan2(-(player.global_position.x - defender.position.x),
        -(player.global_position.z - defender.position.z))
    var ball: MeshInstance3D = state["bb_ball"]
    if str(state["bb_ball_state"]) == "held":
        ball.position = player.global_position + Vector3(0.9, 0.55 + absf(sin(match_time * 9.0)) * 0.35, 0)
        if bool(state["bb_meter_active"]):
            state["bb_meter"] = float(state["bb_meter"]) + float(state["bb_meter_dir"]) * 1.45 * dt
            if float(state["bb_meter"]) >= 1.0:
                state["bb_meter"] = 1.0
                state["bb_meter_dir"] = -1.0
            elif float(state["bb_meter"]) <= 0.0:
                state["bb_meter"] = 0.0
                state["bb_meter_dir"] = 1.0
        if action_pressed:
            if not bool(state["bb_meter_active"]):
                state["bb_meter_active"] = true
                state["bb_meter"] = 0.0
                state["bb_meter_dir"] = 1.0
                _banner("Meter jalan... lepas di ~75%!")
            else:
                state["bb_meter_active"] = false
                var meter := float(state["bb_meter"])
                var dist := player.global_position.distance_to(Vector3(19.2, 0, 0))
                var defender_dist := player.global_position.distance_to(defender.global_position)
                var accuracy := 1.0 - absf(meter - 0.75) * 2.4
                accuracy -= maxf(0.0, dist - 14.0) * 0.012
                if defender_dist < 3.4:
                    accuracy -= 0.16
                var made := accuracy > 0.68
                state["bb_shots"] = int(state["bb_shots"]) + 1
                state["bb_shot_value"] = 3 if dist > 15.0 else 2
                state["bb_shot_made"] = made
                state["bb_ball_state"] = "flying"
                state["bb_flight_t"] = 0.0
                state["bb_flight_from"] = ball.position
                state["bb_flight_to"] = Vector3(19.2, 3.9, 0) if made else Vector3(19.2, 4.05, rng.randf_range(-1.3, 1.3))
                _sfx("shoot")
                _rig_action("attack")
    elif str(state["bb_ball_state"]) == "flying":
        state["bb_flight_t"] = float(state["bb_flight_t"]) + dt / 0.85
        var t := clampf(float(state["bb_flight_t"]), 0.0, 1.0)
        var from_pos: Vector3 = state["bb_flight_from"]
        var to_pos: Vector3 = state["bb_flight_to"]
        ball.position = from_pos.lerp(to_pos, t) + Vector3(0, sin(t * PI) * 3.4, 0)
        if t >= 1.0:
            if bool(state["bb_shot_made"]):
                state["bb_made"] = int(state["bb_made"]) + 1
                state["bb_points"] = int(state["bb_points"]) + int(state["bb_shot_value"])
                score += int(state["bb_shot_value"]) * 100
                _sfx("goal")
                _banner("MASUK! +" + str(int(state["bb_shot_value"])) + " poin (" + str(int(state["bb_points"])) + "/20)")
                if int(state["bb_points"]) >= 20:
                    _win("20 poin tercapai! Tembakan masuk " + str(int(state["bb_made"])) + "/" + str(int(state["bb_shots"])) + ".")
                    return
            else:
                _sfx("hurt")
                _banner("Meleset dari ring.")
            state["bb_ball_state"] = "held"

# --- Sudoku 6x6 -------------------------------------------------------------------

func _su_pos(index: int) -> Vector3:
    return Vector3(float(index % 6 - 3) * 2.5 + 1.25, 0.55, float(index / 6 - 3) * 2.5 + 1.25)

func _setup_sudoku() -> void:
    player.position = Vector3(11, 0, 0)
    _dress_player(Color(0.35, 0.45, 0.85))
    # Valid 6x6 solution: base pattern with permuted digits and row
    # swaps inside each band, then blank out 18 cells.
    var digits := [1, 2, 3, 4, 5, 6]
    for i in range(digits.size() - 1, 0, -1):
        var j := rng.randi_range(0, i)
        var tmp = digits[i]
        digits[i] = digits[j]
        digits[j] = tmp
    var solution: Array = []
    for row in range(6):
        for col in range(6):
            solution.append(digits[(row * 2 + row / 3 + col) % 6])
    var board := solution.duplicate()
    var blanks := {}
    while blanks.size() < 18:
        blanks[rng.randi_range(0, 35)] = true
    var given: Array = []
    for i in range(36):
        if blanks.has(i):
            board[i] = 0
            given.append(false)
        else:
            given.append(true)
    state["su_solution"] = solution
    state["su_board"] = board
    state["su_given"] = given
    state["su_tiles"] = []
    state["su_labels"] = []
    state["su_cursor"] = Vector2i(0, 0)
    state["su_mistakes"] = 0
    state["su_hints"] = 3
    state["su_filled"] = 18
    _box(self, Vector3(0, 0.08, 0), Vector3(16.5, 0.16, 16.5), Color(0.2, 0.22, 0.3))
    for i in range(36):
        var band := (i / 6 / 2 + i % 6 / 3) % 2
        var tile := _box(self, _su_pos(i), Vector3(2.3, 1.0, 2.3),
            Color(0.92, 0.93, 0.96) if band == 0 else Color(0.78, 0.84, 0.95))
        state["su_tiles"].append(tile)
        var label := _label3d(self, _su_pos(i) + Vector3(0, 1.05, 0), "", Color(0.15, 0.18, 0.3))
        state["su_labels"].append(label)
    var cursor := _box(self, _su_pos(0) + Vector3(0, -0.42, 0), Vector3(2.55, 0.18, 2.55), Color(0.95, 0.6, 0.2), 1.3)
    cursor.name = "Cursor"
    state["su_cursor_node"] = cursor
    _label3d(self, Vector3(0, 3.0, -10), "SUDOKU 6x6", Color(0.85, 0.9, 1))
    _su_refresh()
    dialog_text = "Isi angka 1-6 tanpa pengulangan."

func _su_refresh() -> void:
    var filled := 0
    for i in range(36):
        var value := int(state["su_board"][i])
        if value > 0:
            filled += 1
        state["su_labels"][i].text = str(value) if value > 0 else ""
        state["su_labels"][i].modulate = Color(0.15, 0.18, 0.3) if bool(state["su_given"][i]) else Color(0.15, 0.45, 0.9)
    state["su_filled"] = filled
    var cursor: Vector2i = state["su_cursor"]
    state["su_cursor_node"].position = _su_pos(cursor.y * 6 + cursor.x) + Vector3(0, -0.42, 0)

func _tick_sudoku(dt: float) -> void:
    player.position.y = absf(sin(match_time * 5.0)) * 0.3
    var cursor: Vector2i = state["su_cursor"]
    if move_pressed != Vector2.ZERO:
        cursor.x = clampi(cursor.x + int(signf(move_pressed.x)), 0, 5)
        cursor.y = clampi(cursor.y + int(signf(move_pressed.y)), 0, 5)
        state["su_cursor"] = cursor
        _su_refresh()
    var index := cursor.y * 6 + cursor.x
    if action_pressed and not bool(state["su_given"][index]):
        state["su_board"][index] = (int(state["su_board"][index]) + 1) % 7
        _sfx("hit")
        _su_refresh()
    if secondary_pressed:
        if int(state["su_board"][index]) == 0 and int(state["su_hints"]) > 0:
            state["su_hints"] = int(state["su_hints"]) - 1
            state["su_board"][index] = int(state["su_solution"][index])
            score = maxi(0, score - 40)
            _sfx("goal")
            _banner("Petunjuk: angka " + str(int(state["su_solution"][index])) + ". Sisa " + str(int(state["su_hints"])))
            _su_refresh()
            return
        var wrong := 0
        var empty := 0
        for i in range(36):
            if int(state["su_board"][i]) == 0:
                empty += 1
            elif int(state["su_board"][i]) != int(state["su_solution"][i]):
                wrong += 1
        if wrong == 0 and empty == 0:
            score += 900 - int(state["su_mistakes"]) * 120
            _win("Sudoku selesai dengan benar! Salah periksa " + str(int(state["su_mistakes"])) + ".")
        elif wrong > 0:
            state["su_mistakes"] = int(state["su_mistakes"]) + 1
            _sfx("hurt")
            if int(state["su_mistakes"]) >= 3:
                _lose("Tiga kali periksa salah. Papan belum benar.")
            else:
                _banner(str(wrong) + " sel salah. Kesalahan " + str(int(state["su_mistakes"])) + "/3")
        else:
            _banner("Belum ada yang salah, " + str(empty) + " sel kosong.")
            _sfx("coin")
`;
