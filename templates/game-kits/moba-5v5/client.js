// MOBA lane-push client: two lanes, two teams, one shared base per team.
// Renders the authoritative room view with Three.js primitives (no assets),
// sends move/attack/skill/jungle/buy inputs through the room protocol, and
// exposes window.__omGame for playtests (state carries world x/z per player).
import * as THREE from './vendor/three.module.min.js';

const $ = id => document.getElementById(id), canvas = $('arena');
const LANE_Z = { top: -6, bot: 6 };
const worldX = pos => pos - 50;
const worldZ = lane => LANE_Z[lane] ?? 0;
const TEAM_COLOR = { red: 0xc0392b, blue: 0x2471a3 };

let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); }
catch { $('status').textContent = 'WebGL unavailable. Enable hardware acceleration and reload.'; throw Error('WebGL unavailable'); }
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x232830); scene.fog = new THREE.Fog(0x232830, 40, 90);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xf2f4f7, 0x454a52, 2));
const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(10, 25, 12); scene.add(sun);
const ground = new THREE.Mesh(new THREE.BoxGeometry(116, .3, 30), new THREE.MeshStandardMaterial({ color: 0x3d4a35, roughness: .95 })); ground.position.y = -.2; scene.add(ground);
for (const lane of ['top', 'bot']) {
  const strip = new THREE.Mesh(new THREE.BoxGeometry(104, .1, 5), new THREE.MeshStandardMaterial({ color: 0x8a7a5a, roughness: .9 }));
  strip.position.set(0, -.05, worldZ(lane)); scene.add(strip);
}
// Towers and bases: one tower pair per lane, one shared base per team.
const structures = {};
function structureMesh(color, w, h, d) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: .7 }));
  scene.add(mesh); return mesh;
}
for (const lane of ['top', 'bot']) for (const team of ['red', 'blue']) {
  structures[`${lane}-${team}-tower`] = structureMesh(TEAM_COLOR[team], 2.4, 5, 2.4);
}
structures['red-base'] = structureMesh(TEAM_COLOR.red, 6, 7, 10);
structures['blue-base'] = structureMesh(TEAM_COLOR.blue, 6, 7, 10);
structures['red-base'].position.set(-52, 3.5, 0); structures['blue-base'].position.set(52, 3.5, 0);
const campMeshes = {};
for (const camp of [{ id: 'camp-top', lane: 'top', pos: 35 }, { id: 'camp-bot', lane: 'bot', pos: 65 }]) {
  const mesh = new THREE.Mesh(new THREE.ConeGeometry(1.6, 3, 6), new THREE.MeshStandardMaterial({ color: 0x27ae60, roughness: .7 }));
  mesh.position.set(worldX(camp.pos), 1.5, worldZ(camp.lane)); scene.add(mesh); campMeshes[camp.id] = mesh;
}
const minions = new THREE.InstancedMesh(new THREE.BoxGeometry(.9, 1, .9), new THREE.MeshStandardMaterial({ roughness: .8 }), 128);
minions.count = 0; scene.add(minions);
const dummy = new THREE.Object3D(), minionColor = new THREE.Color();
const actors = new Map();
function actorFor(id, team) {
  let actor = actors.get(id);
  if (actor) return actor;
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.7, .9, 1.8, 10), new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], roughness: .6 }));
  body.position.y = .9; group.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.55, 12, 10), new THREE.MeshStandardMaterial({ color: 0xf2f4f7, roughness: .5 }));
  head.position.y = 2.2; group.add(head);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.95, 1.15, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: .8 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .05; ring.visible = false; group.add(ring);
  scene.add(group); actor = { group, ring }; actors.set(id, actor); return actor;
}
function updateHUD() {
  const p = view?.players[playerId];
  const tower = lane => team => view?.towers?.[lane]?.[team]?.hp ?? 0;
  $('status').textContent = view ? `Wave ${view.wave} · Towers top ${tower('top')('red')}/${tower('top')('blue')} bot ${tower('bot')('red')}/${tower('bot')('blue')} · Bases ${view.bases?.red ?? 0}/${view.bases?.blue ?? 0}${view.result ? ` · ${view.result === p?.team ? 'Victory!' : 'Defeat'} · Rematch below` : ''}` : 'Waiting for the room…';
  $('hp').max = p?.maxHP ?? 100; $('hp').value = p?.hp ?? 0;
  $('gold').textContent = p?.gold ?? 0;
  $('items').textContent = p?.items?.length ? p.items.join(', ') : '—';
  $('team').textContent = p ? `${p.team} · ${p.lane} lane${p.downed ? ' · Downed, respawning…' : ''}` : '';
  for (const [skill, key] of [['dash', 'Space'], ['nova', 'E']]) {
    const left = Math.max(0, ((p?.[skill + 'Ready'] ?? 0) - (view?.tick ?? 0)) / 20);
    $(skill).textContent = `${skill === 'dash' ? 'Dash' : 'Nova'} · ${left > 0 ? left.toFixed(1) + 's' : key}`;
    $(skill).disabled = !p || p.downed || !!view?.result || left > 0;
  }
  $('attack').disabled = !p || p.downed || !!view?.result;
  const camp = nearestCamp();
  $('jungle').disabled = !camp;
  $('jungle').textContent = camp ? `Clear camp · C (${camp.id})` : 'Clear camp · C';
  for (const [item, cost] of [['blade', 100], ['boots', 80], ['armor', 120]]) {
    $(`buy-${item}`).disabled = !p || p.downed || !!view?.result || (p.gold ?? 0) < cost || p.items?.includes(item);
  }
  $('wave-banner').textContent = view?.result ? (view.result === p?.team ? 'VICTORY' : 'DEFEAT') : '';
}
function nearestCamp() {
  const p = view?.players[playerId];
  if (!p || p.downed || view?.result) return null;
  return (view.camps ?? []).find(c => c.lane === p.lane && c.hp > 0 && Math.abs(c.pos - p.pos) <= 5) ?? null;
}
let view, playerId, socket, reconnectTimer, stopped = false, muted = false, audio;
let measuredFPS = 0, frameCount = 0, frameWindow = performance.now();
window.__omGame = Object.freeze({
  // Playtests read world x/z and a phase; the server view is 1D (pos/lane).
  getState: () => {
    if (!view) return null;
    const players = Object.fromEntries(Object.entries(view.players ?? {}).map(([id, p]) => [id, { ...p, x: worldX(p.pos), z: worldZ(p.lane) }]));
    return JSON.parse(JSON.stringify({ ...view, players, selfId: playerId, phase: view.result ? 'over' : 'playing' }));
  },
  getStats: () => ({ fps: measuredFPS, drawCalls: renderer.info.render.calls, entities: view ? Object.keys(view.players ?? {}).length + (view.minions ?? []).length : 0, tick: view?.tick ?? 0, phase: view?.result ? 'over' : 'playing' }),
  sendAction: action => { if (socket?.readyState !== WebSocket.OPEN) return false; send({ type: 'input', action }); return true; },
});
const debugPanel = new URLSearchParams(location.search).has('debug') ? document.createElement('pre') : null;
if (debugPanel) { debugPanel.id = 'debug'; debugPanel.setAttribute('aria-hidden', 'true'); document.body.append(debugPanel); }
const room = new URLSearchParams(location.search).get('room') || 'arena-' + Math.random().toString(36).slice(2, 8);
let roomId, tokenKey;
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => $('toast').hidden = true, 3000); }
function sound(kind) {
  const frequency = ({ hit: 660, hurt: 130, down: 90, win: 880, lose: 110, death: 240, nova: 320, dash: 400 })[kind];
  if (!frequency || muted || !audio || audio.state !== 'running') return;
  const oscillator = audio.createOscillator(), gain = audio.createGain();
  oscillator.frequency.setValueAtTime(frequency, audio.currentTime); gain.gain.setValueAtTime(.035, audio.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .08);
  oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + .08);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
}
function unlockAudio() { try { audio ??= new AudioContext(); void audio.resume(); } catch { /* sound is optional */ } }
function send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
function storedToken() { try { return sessionStorage.getItem(tokenKey); } catch { return null; } }
function connect() {
  clearTimeout(reconnectTimer);
  const roomUrl = new URL(location.href);
  roomUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  roomUrl.pathname = location.pathname.split('/play/')[0] + '/rooms/' + encodeURIComponent(roomId);
  roomUrl.search = ''; roomUrl.hash = '';
  socket = new WebSocket(roomUrl.href);
  socket.onopen = () => send({ type: 'join', reconnectToken: storedToken() || undefined });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === 'joined') {
      playerId = message.playerId;
      try { sessionStorage.setItem(tokenKey, message.reconnectToken); } catch { toast('Session storage unavailable; refresh cannot reclaim this player.'); }
      const team = message.players.find(p => p.id === playerId)?.team;
      $('roster').textContent = `Room ${message.room} · ${message.players.length}/${message.maxPlayers} players${team ? ` · Team ${team}` : ''}`;
      $('start').disabled = false;
    } else if (message.type === 'state') {
      const wasOver = view?.result;
      // Delta state sync: a delta carries only changed top-level keys.
      view = message.delta && view ? { ...view, ...message.view } : message.view; $('lobby').hidden = !view.result; $('restart').hidden = !view.result;
      updateHUD();
      if (view.result && !wasOver) sound(view.result === view.players[playerId]?.team ? 'win' : 'lose');
    } else if (message.type === 'error') {
      toast(message.message);
      if (message.message.startsWith('Reconnect token expired')) { try { sessionStorage.removeItem(tokenKey); } catch {} send({ type: 'join' }); }
    }
  };
  socket.onclose = () => { if (!stopped) { toast('Disconnected. Retrying; seat reserved for 30 seconds.'); reconnectTimer = setTimeout(connect, 1000); } };
  socket.onerror = () => toast('Room connection failed. Keep the local OpenMotion process running.');
}
// Players never type a room: the page joins one on load and friends join through the invite link.
const copyInvite = async () => { const url = new URL(location.href); url.searchParams.set('room', roomId); try { await navigator.clipboard.writeText(url.href); toast('Invite copied. Local browsers only.'); } catch { toast('Clipboard unavailable. Copy the address bar after joining.'); } };
$('copy').onclick = copyInvite; $('invite').onclick = copyInvite;
$('start').onclick = () => { unlockAudio(); send({ type: 'start' }); };
$('restart').onclick = () => send({ type: 'restart' });
$('attack').onclick = () => { unlockAudio(); send({ type: 'input', action: { type: 'attack' } }); };
$('dash').onclick = () => { unlockAudio(); send({ type: 'input', action: { type: 'skill', skill: 'dash' } }); };
$('nova').onclick = () => { unlockAudio(); send({ type: 'input', action: { type: 'skill', skill: 'nova' } }); };
$('jungle').onclick = () => { const camp = nearestCamp(); if (camp) send({ type: 'input', action: { type: 'jungle', camp: camp.id } }); };
for (const item of ['blade', 'boots', 'armor']) $(`buy-${item}`).onclick = () => send({ type: 'input', action: { type: 'buy', item } });
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? 'Unmute' : 'Mute'; };
const keys = new Set(), stick = { x: 0 };
addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  unlockAudio();
  if (e.code === 'Space') send({ type: 'input', action: { type: 'skill', skill: 'dash' } });
  else if (e.code === 'KeyE') send({ type: 'input', action: { type: 'skill', skill: 'nova' } });
  else if (e.code === 'KeyJ') $('attack').onclick();
  else if (e.code === 'KeyC') $('jungle').onclick();
  else if (e.code === 'Digit1') $('buy-blade').onclick();
  else if (e.code === 'Digit2') $('buy-boots').onclick();
  else if (e.code === 'Digit3') $('buy-armor').onclick();
});
addEventListener('keyup', e => keys.delete(e.code));
function resetInput() { keys.clear(); stick.x = 0; $('joystick').firstElementChild.style.transform = ''; }
addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => { resetInput(); if (document.hidden) void audio?.suspend(); else if (!muted) void audio?.resume(); });
let stickPointer;
$('joystick').onpointerdown = e => { stickPointer = e.pointerId; $('joystick').setPointerCapture(e.pointerId); unlockAudio(); updateStick(e); };
function updateStick(e) {
  if (stickPointer !== e.pointerId) return;
  const r = $('joystick').getBoundingClientRect(), x = (e.clientX - r.left - r.width / 2) / 40, n = Math.max(1, Math.abs(x));
  stick.x = x / n; $('joystick').firstElementChild.style.transform = `translate(${stick.x * 35}px,0)`;
}
$('joystick').onpointermove = updateStick;
$('joystick').onlostpointercapture = $('joystick').onpointerup = $('joystick').onpointercancel = () => { stickPointer = undefined; stick.x = 0; $('joystick').firstElementChild.style.transform = ''; };
// Forward is toward the enemy base; the move input is resent every 100 ms
// so a held key keeps the player walking and a released key stops them.
const inputTimer = setInterval(() => {
  if (!view || view.result) return;
  const p = view.players[playerId];
  if (!p) return;
  const forward = Math.max(-1, Math.min(1, stick.x + Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'))));
  send({ type: 'input', action: { type: 'move', dir: forward * (p.team === 'red' ? 1 : -1) } });
}, 100);
function resize() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight, false); } addEventListener('resize', resize); resize();
const clock = new THREE.Clock();
function draw() {
  requestAnimationFrame(draw); const dt = Math.min(clock.getDelta(), .05); if (document.hidden) return;
  if (view) {
    for (const lane of ['top', 'bot']) for (const team of ['red', 'blue']) {
      const tower = view.towers?.[lane]?.[team];
      const mesh = structures[`${lane}-${team}-tower`];
      mesh.visible = (tower?.hp ?? 0) > 0;
      mesh.position.set(worldX(tower?.pos ?? (team === 'red' ? 25 : 75)), 2.5, worldZ(lane));
    }
    structures['red-base'].visible = (view.bases?.red?.hp ?? 0) > 0;
    structures['blue-base'].visible = (view.bases?.blue?.hp ?? 0) > 0;
    for (const camp of view.camps ?? []) { const mesh = campMeshes[camp.id]; if (mesh) { mesh.visible = camp.hp > 0; mesh.rotation.y += dt; } }
    minions.count = Math.min(view.minions?.length ?? 0, 128);
    (view.minions ?? []).slice(0, 128).forEach((m, i) => {
      dummy.position.set(worldX(m.pos), .5, worldZ(m.lane)); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      minions.setMatrixAt(i, dummy.matrix); minionColor.setHex(TEAM_COLOR[m.team]); minions.setColorAt(i, minionColor);
    });
    minions.instanceMatrix.needsUpdate = true; if (minions.instanceColor) minions.instanceColor.needsUpdate = true;
    for (const [id, p] of Object.entries(view.players ?? {})) {
      const actor = actorFor(id, p.team);
      actor.group.visible = p.connected; if (!p.connected) continue;
      actor.group.position.set(worldX(p.pos), 0, worldZ(p.lane));
      actor.group.rotation.y = p.team === 'red' ? Math.PI / 2 : -Math.PI / 2;
      actor.ring.visible = id === playerId;
    }
    for (const [id, actor] of actors) if (!view.players?.[id]) { scene.remove(actor.group); actors.delete(id); }
    const me = view.players?.[playerId];
    if (me) { camera.position.set(worldX(me.pos), 26, worldZ(me.lane) + 17); camera.lookAt(worldX(me.pos), 0, worldZ(me.lane)); }
  }
  renderer.render(scene, camera);
  frameCount++; const now = performance.now(); if (now - frameWindow >= 500) { measuredFPS = frameCount * 1000 / (now - frameWindow); frameCount = 0; frameWindow = now; }
  if (debugPanel) { const stats = window.__omGame.getStats(); debugPanel.textContent = `FPS ${stats.fps.toFixed(1)} · draws ${stats.drawCalls}\nEntities ${stats.entities} · tick ${stats.tick} · ${stats.phase}`; }
} draw();
$('status').textContent = 'Lane ready. Press Start, or invite friends first.';
roomId = room; tokenKey = `openmotion-room:${location.pathname}:${roomId}`; $('room-code').textContent = roomId;
{ const url = new URL(location.href); url.searchParams.set('room', roomId); try { history.replaceState(null, '', url); } catch { /* Opaque sandbox origins may deny history changes. */ } }
connect();
addEventListener('pagehide', () => { stopped = true; clearTimeout(reconnectTimer); clearInterval(inputTimer); socket?.close(); void audio?.close(); renderer.dispose(); });
