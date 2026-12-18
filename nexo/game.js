/*! Nexo · lógica de jogo: entrada por ações, entidades + scripts, scripts prontos, máquina de estados, tempo/tweens,
 *  inventário, missões, salvamento, navegação A* em grade. */
import { THREE, PI, TAU, clamp, clamp01, lerp, deg, ease, Emitter, warn, uid, damp, dampAngle } from './core.js';

// ---------------------------------------------------------------------------------------------
//  ENTRADA
// ---------------------------------------------------------------------------------------------
export const DEFAULT_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space', 'Pad0'], run: ['ShiftLeft', 'ShiftRight', 'Pad10'], crouch: ['KeyC', 'ControlLeft', 'Pad11'], use: ['KeyE', 'Pad2'], fire: ['Mouse0', 'Pad7'], aim: ['Mouse2', 'Pad6'],
  pause: ['Escape', 'Pad9'], inventory: ['KeyI', 'Tab'], flashlight: ['KeyF'], reload: ['KeyR', 'Pad3'], camera: ['KeyV'], map: ['KeyM'],
  slot1: ['Digit1'], slot2: ['Digit2'], slot3: ['Digit3'], slot4: ['Digit4'], slot5: ['Digit5'],
};
export class Input {
  constructor(canvas, o = {}) {
    this.canvas = canvas; this.down = new Set(); this.pressedSet = new Set(); this.releasedSet = new Set(); this.mouse = { x: 0, y: 0, dx: 0, dy: 0, wheel: 0, nx: 0, ny: 0 }; this.locked = false; this.enabled = true;
    this.bindings = { ...DEFAULT_BINDINGS, ...(o.bindings || {}) }; this.stick = new THREE.Vector2(); this.virtualSet = new Set(); this.touchHeld = new Set(); this.drag = false; this.touch = matchMedia('(pointer: coarse)').matches; this.sensitivity = 1; this.invertY = false;
    const sig = (this.abort = new AbortController()).signal;
    addEventListener('keydown', e => { if (!this.enabled || e.repeat) return; if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; this.down.add(e.code); this.pressedSet.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault(); }, { signal: sig });
    addEventListener('keyup', e => { this.down.delete(e.code); this.releasedSet.add(e.code); }, { signal: sig });
    addEventListener('blur', () => this.down.clear(), { signal: sig });
    canvas.addEventListener('mousedown', e => { if (!this.enabled) return; const c = 'Mouse' + e.button; this.down.add(c); this.pressedSet.add(c); this.drag = true; }, { signal: sig });
    addEventListener('mouseup', e => { const c = 'Mouse' + e.button; this.down.delete(c); this.releasedSet.add(c); this.drag = false; }, { signal: sig });
    addEventListener('mousemove', e => { const r = canvas.getBoundingClientRect(); this.mouse.x = e.clientX - r.left; this.mouse.y = e.clientY - r.top; this.mouse.nx = this.mouse.x / r.width * 2 - 1; this.mouse.ny = -(this.mouse.y / r.height * 2 - 1); if (this.locked || this.drag) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } }, { signal: sig });
    canvas.addEventListener('wheel', e => { this.mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { signal: sig, passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal: sig });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; }, { signal: sig });
    // toque: arrastar na metade direita gira a câmera
    let tid = null, tx = 0, ty = 0; canvas.addEventListener('touchstart', e => { for (const t of e.changedTouches) if (t.clientX > innerWidth * 0.4 && tid === null) { tid = t.identifier; tx = t.clientX; ty = t.clientY; } }, { signal: sig, passive: true });
    canvas.addEventListener('touchmove', e => { for (const t of e.changedTouches) if (t.identifier === tid) { this.mouse.dx += (t.clientX - tx) * 1.5; this.mouse.dy += (t.clientY - ty) * 1.5; tx = t.clientX; ty = t.clientY; } }, { signal: sig, passive: true });
    canvas.addEventListener('touchend', e => { for (const t of e.changedTouches) if (t.identifier === tid) tid = null; }, { signal: sig, passive: true });
  }
  lock() { if (this.touch) return; try { const p = this.canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { } }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  bind(action, keys) { this.bindings[action] = Array.isArray(keys) ? keys : [keys]; return this; }
  _codes(a) { return this.bindings[a] || [a]; }
  /** ação segurada */
  held(a) { if (this.virtualSet.has(a) || this.touchHeld.has(a)) return true; for (const c of this._codes(a)) { if (this.down.has(c) || this._pad(c)) return true; } return false; }
  /** ação apertada neste quadro */
  pressed(a) { if (this.virtualSet.has(a)) return true; for (const c of this._codes(a)) if (this.pressedSet.has(c) || this._padPressed(c)) return true; return false; }
  released(a) { for (const c of this._codes(a)) if (this.releasedSet.has(c)) return true; return false; }
  virtual(a) { this.virtualSet.add(a); }
  /** eixo de movimento: x (direita +) e y (frente +), com teclado, gamepad e toque */
  move() {
    const v = new THREE.Vector2((this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0), (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0));
    const gp = this.gamepad; if (gp) { const x = gp.axes[0] || 0, y = -(gp.axes[1] || 0); if (Math.hypot(x, y) > 0.15) v.set(x, y); }
    if (this.stick.lengthSq() > 0.01) v.copy(this.stick);
    if (v.lengthSq() > 1) v.normalize(); return v;
  }
  /** delta de visão (mouse/gamepad/toque) já multiplicado pela sensibilidade */
  look() { const k = 0.0022 * this.sensitivity; let x = this.mouse.dx * k, y = this.mouse.dy * k * (this.invertY ? -1 : 1); const gp = this.gamepad; if (gp) { const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0; if (Math.abs(rx) > 0.12) x += rx * 0.045 * this.sensitivity; if (Math.abs(ry) > 0.12) y += ry * 0.045 * this.sensitivity * (this.invertY ? -1 : 1); }
    if (this.held('lookLeft')) x -= 0.03; if (this.held('lookRight')) x += 0.03; return { x, y }; }
  get gamepad() { const g = navigator.getGamepads ? navigator.getGamepads() : []; return g && [...g].find(p => p && p.connected) || null; }
  _pad(c) { if (!c.startsWith('Pad')) return false; const gp = this.gamepad; const b = gp && gp.buttons[+c.slice(3)]; return !!(b && b.pressed); }
  _padPressed(c) { if (!c.startsWith('Pad')) return false; const now = this._pad(c), was = this._padPrev && this._padPrev[c]; return now && !was; }
  endFrame() { this.pressedSet.clear(); this.releasedSet.clear(); this.virtualSet.clear(); this.mouse.dx = this.mouse.dy = 0; this.mouse.wheel = 0; const gp = this.gamepad; if (gp) { this._padPrev = {}; gp.buttons.forEach((b, i) => this._padPrev['Pad' + i] = b.pressed); } }
  dispose() { this.abort.abort(); this.unlock(); }
}

// ---------------------------------------------------------------------------------------------
//  SCRIPTS
// ---------------------------------------------------------------------------------------------
/** Base de scripts: start(), update(dt), lateUpdate(dt), onInteract(player), onTrigger(other, entered), onDamage(amount, src), onDestroy() */
export class Script {
  constructor(entity, params = {}) { this.entity = entity; this.game = entity.game; this.object = entity.object; this.params = { ...(this.constructor.params || {}), ...params }; this.enabled = true; }
  get position() { return this.object.position; }
  get player() { return this.game.player; }
  distanceToPlayer() { return this.game.player ? this.object.getWorldPosition(new THREE.Vector3()).distanceTo(this.game.player.position) : Infinity; }
}
export const SCRIPTS = {};
/** registra um script: classe (extends Script) ou objeto { params, start, update, ... } */
export function registerScript(name, def) {
  if (typeof def === 'function' && def.prototype instanceof Script) { SCRIPTS[name] = def; return def; }
  if (typeof def === 'function') { const C = class extends Script { }; C.prototype.update = def; SCRIPTS[name] = C; return C; }
  const C = class extends Script { }; C.params = def.params || {}; for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(def))) if (k !== 'params') Object.defineProperty(C.prototype, k, d); Object.defineProperty(C, 'name', { value: name }); SCRIPTS[name] = C; return C;
}

// ---------- scripts prontos ----------
registerScript('Rotate', { params: { speed: [0, 45, 0] }, update(dt) { const s = this.params.speed; this.object.rotation.x += deg(s[0]) * dt; this.object.rotation.y += deg(s[1]) * dt; this.object.rotation.z += deg(s[2]) * dt; } });
registerScript('Bob', { params: { height: 0.15, speed: 2 }, start() { this.y0 = this.object.position.y; this.t = Math.random() * 10; }, update(dt) { this.t += dt; this.object.position.y = this.y0 + Math.sin(this.t * this.params.speed) * this.params.height; } });
registerScript('Oscillate', { params: { axis: [1, 0, 0], distance: 2, speed: 1 }, start() { this.p0 = this.object.position.clone(); this.t = 0; }, update(dt) { this.t += dt; const k = Math.sin(this.t * this.params.speed) * this.params.distance; this.object.position.copy(this.p0).add(new THREE.Vector3(...this.params.axis).multiplyScalar(k)); this.entity.syncColliders(); } });
/** plataforma/elevador: vai e volta entre a posição inicial e "to" (relativo), esperando "wait" s */
registerScript('MovingPlatform', { params: { to: [0, 3, 0], speed: 1.5, wait: 1.5 }, start() { this.a = this.object.position.clone(); this.b = this.a.clone().add(new THREE.Vector3(...this.params.to)); this.t = 0; this.dir = 1; this.w = this.params.wait; },
  update(dt) { if (this.w > 0) { this.w -= dt; return; } const L = this.a.distanceTo(this.b) || 1, prev = this.object.position.clone(); this.t = clamp01(this.t + this.dir * dt * this.params.speed / L); this.object.position.lerpVectors(this.a, this.b, ease.inOutQuad(this.t)); if (this.t <= 0 || this.t >= 1) { this.dir *= -1; this.w = this.params.wait; }
    const d = this.object.position.clone().sub(prev); this.entity.syncColliders(); const P = this.game.player; if (P && P.ctrl.grounded && P.ctrl.hits && P.ctrl.hits.some(c => c.owner === this.entity)) P.ctrl.position.add(d); } });
registerScript('Door', { params: { angle: 95, locked: false, key: '', auto: false, label: 'Abrir', sound: true },
  start() { this.open = false; this.k = 0; this.pivot = this.object.userData.door ? this.object : this.object.getObjectByName('porta') || this.object; this.base = this.pivot.rotation.y; const d = this.pivot.userData.door || {}; this.ang = d.openAngle ?? deg(this.params.angle); if (d.locked) this.params.locked = true; if (d.key) this.params.key = d.key; },
  get interactLabel() { return this.params.locked ? 'Trancada' : this.open ? 'Fechar' : this.params.label; },
  onInteract() { if (this.params.locked) { const inv = this.game.inventory; if (this.params.key && inv.has(this.params.key)) { this.params.locked = false; this.game.ui.toast('Destrancou com ' + this.params.key); } else { this.game.ui.toast(this.params.key ? `Trancada. Precisa de: ${this.params.key}` : 'Trancada.'); this.game.audio.play('error', { position: this.object.getWorldPosition(new THREE.Vector3()) }); return; } }
    this.open = !this.open; if (this.params.sound) this.game.audio.play(this.open ? 'door' : 'doorClose', { position: this.object.getWorldPosition(new THREE.Vector3()) }); this.entity.emit('door', { open: this.open }); this.game.emit('door', { entity: this.entity, open: this.open }); },
  update(dt) { if (this.params.auto && this.game.player) { const near = this.distanceToPlayer() < 2.2; if (near !== this.open && !this.params.locked) this.onInteract(); }
    this.k = damp(this.k, this.open ? 1 : 0, 6, dt); this.pivot.rotation.y = this.base + this.ang * ease.inOutQuad(this.k); for (const c of this.entity.colliders) c.enabled = this.k < 0.05; } });
registerScript('Pickup', { params: { item: 'moeda', icon: '●', count: 1, score: 0, sound: 'pickup', effect: 'pickup', auto: true, label: 'Pegar', heal: 0 },
  get interactLabel() { return this.params.auto ? null : this.params.label + ' ' + this.params.item; },
  update(dt) { this.object.rotation.y += dt * 1.6; if (this.params.auto && this.distanceToPlayer() < 1.1) this.collect(); },
  onInteract() { this.collect(); },
  collect() { if (this.done) return; const g = this.game, p = this.params, pos = this.object.getWorldPosition(new THREE.Vector3());
    if (p.item && g.inventory.canAdd && !g.inventory.canAdd(p.item)) { if (!this._fullT || g.time - this._fullT > 3) { this._fullT = g.time; g.ui.toast('Mochila cheia: largue algo (I)'); } return; } this.done = true;
    if (p.item) g.inventory.add(p.item, p.count, p.icon); if (p.score) g.score += p.score; if (p.heal && g.player) g.player.heal(p.heal); g.audio.play(p.sound, { position: pos }); if (p.effect) g.fx.burst(p.effect, pos.toArray());
    g.emit('pickup', { item: p.item, count: p.count, entity: this.entity }); g.stateData.collected.add(this.entity.id); this.entity.destroy(); } });
registerScript('Interactable', { params: { label: 'Usar', message: '', event: '', once: false, sound: 'click' },
  get interactLabel() { return this.used && this.params.once ? null : this.params.label; },
  onInteract() { if (this.used && this.params.once) return; this.used = true; if (this.params.message) this.game.ui.toast(this.params.message, 4); if (this.params.sound) this.game.audio.play(this.params.sound); if (this.params.event) this.game.emit(this.params.event, { entity: this.entity }); this.entity.emit('use', {}); } });
registerScript('Note', { params: { title: 'Bilhete', text: '' }, get interactLabel() { return 'Ler'; }, onInteract() { this.game.read({ title: this.params.title, text: this.params.text, id: this.entity.id }); } });
registerScript('Trigger', { params: { event: 'trigger', message: '', once: true, size: [2, 2, 2] },
  onTrigger(other, entered) { if (!entered || (this.params.once && this.fired)) return; this.fired = true; if (this.params.message) this.game.ui.toast(this.params.message, 4); this.game.emit(this.params.event, { entity: this.entity, other }); } });
registerScript('Goal', { params: { message: 'Você chegou!', title: 'Vitória', anyone: false, requer: null, bloqueado: '' },
  start() { this.lidos = new Set(); this.conversas = new Set(); const g = this.game; if (g && g.on) {
    g.on('read', o => { this.lidos.add((o && (o.id || o.title)) || ('nota')); });
    g.on('talk', ev => { const e = ev && ev.entity; const n = e && (e.name || (e.getScript && e.getScript('NPC') && e.getScript('NPC').params.name)); if (n) this.conversas.add(n); }); } },
  /** lista o que ainda falta para liberar o Goal (cadeia: itens, bilhetes lidos, conversas) */
  falta() { const r = this.params.requer || {}, g = this.game, f = [];
    const itens = r.itens || r.items; if (itens) { const L = Array.isArray(itens) ? itens.map(x => [x, 1]) : Object.entries(itens); for (const [nome, q] of L) { const tem = g.inventory && g.inventory.count ? g.inventory.count(nome) : 0; if (tem < q) f.push(q > 1 ? `${q - tem}× ${nome}` : nome); } }
    if (r.notas && this.lidos.size < r.notas) f.push(`${r.notas - this.lidos.size} bilhete(s)`);
    for (const nome of (r.conversas || r.npcs || [])) { const alvo = String(nome); if (![...this.conversas].some(n => n === alvo || n.includes(alvo) || alvo.includes(n))) f.push('falar com ' + alvo); }
    return f; },
  onTrigger(o, entered) { const g = this.game; if (!entered || this.done || !(this.params.anyone || (o && (o.id === 'player' || o.entity === g.player)))) return;
    const falta = this.falta(); if (falta.length) { const msg = (this.params.bloqueado ? this.params.bloqueado + ' ' : '') + 'Ainda falta: ' + falta.join(', ') + '.'; const t = g.time || 0; if (!(this._avisoT !== undefined && Math.abs(t - this._avisoT) < 1.5)) { this._avisoT = t; g.ui.toast(msg, 4); g.audio.play('error'); } g.emit('goal_bloqueado', { entity: this.entity, falta }); return; }
    this.done = true; g.win({ title: this.params.title, text: this.params.message }); } });
registerScript('Hazard', { params: { damage: 25, interval: 0.6 }, start() { this.t = 0; }, update(dt) { this.t -= dt; }, onTrigger(o, entered) { this.inside = entered; }, lateUpdate() { if (this.inside && this.t <= 0 && this.game.player) { this.t = this.params.interval; this.game.player.damage(this.params.damage, this.entity); } } });
registerScript('Teleport', { params: { to: [0, 0, 0], yaw: null, label: 'Entrar' }, get interactLabel() { return this.params.label; }, onInteract() { this.game.teleport(this.params.to, this.params.yaw); } });
registerScript('LookAt', { params: { target: 'player', speed: 4 }, update(dt) { const t = this.params.target === 'player' ? this.game.player && this.game.player.position : new THREE.Vector3(...this.params.target); if (!t) return; const p = this.object.position, yaw = Math.atan2(t.x - p.x, t.z - p.z); this.object.rotation.y = dampAngle(this.object.rotation.y, yaw, this.params.speed, dt); } });
registerScript('Flicker', { params: { mode: 'broken' }, start() { for (const l of this.entity.lights) l.flicker = this.params.mode; } });
registerScript('Spawner', { params: { prefab: 'crate', type: 'prefab', interval: 3, max: 5, radius: 2, params: {} }, start() { this.t = 0; this.spawned = []; },
  update(dt) { this.t -= dt; this.spawned = this.spawned.filter(e => e.alive); if (this.t <= 0 && this.spawned.length < this.params.max) { this.t = this.params.interval; const p = this.object.position, a = Math.random() * TAU, r = Math.random() * this.params.radius;
    const e = this.game.spawn({ type: this.params.type, params: { name: this.params.prefab, ...this.params.params }, position: [p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r], ...(this.params.extra || {}) }); this.spawned.push(e); } } });
registerScript('Health', { params: { max: 100, destroyOnDeath: true, effect: 'explosion' }, start() { this.hp = this.params.max; },
  onDamage(n) { this.hp -= n; this.entity.emit('damage', { hp: this.hp }); if (this.hp <= 0 && !this.dead) { this.dead = true; this.game.emit('death', { entity: this.entity }); if (this.params.effect) this.game.fx.burst(this.params.effect, this.object.getWorldPosition(new THREE.Vector3()).toArray()); if (this.params.destroyOnDeath) this.entity.destroy(); } } });
/** gira em direção ao jogador e dispara diálogo ao interagir */
registerScript('NPC', { params: { name: 'Personagem', lines: ['Olá!'], face: true, choices: null },
  get interactLabel() { return 'Falar com ' + this.params.name; },
  async onInteract() { if (this.talking) return; this.talking = true; const c = this.entity.character; if (c) { c.play('talk', 99); c.lookAt(this.game.camera.position); }
    const lines = this.params.lines.map(l => typeof l === 'string' ? { speaker: this.params.name, text: l } : { speaker: this.params.name, ...l }); const res = await this.game.ui.conversation(lines);
    if (c) { c.play('idle'); c.lookAt(null); } this.talking = false; this.entity.emit('talked', res); this.game.emit('talk', { entity: this.entity, answers: res }); },
  update(dt) { const c = this.entity.character; if (c && this.params.face && this.distanceToPlayer() < 4) c.lookAt(this.game.camera.position); else if (c && !this.talking) c.lookAt(null); } });
/** IA de personagem: anda até pontos (patrulha), vagueia, segue ou foge do jogador; usa navegação se existir */
registerScript('Agent', { params: { mode: 'wander', speed: 1.2, runSpeed: 3.2, points: [], radius: 6, distance: 2.2, sight: 12, wait: [1, 4] },
  start() { this.home = this.object.position.clone(); this.i = 0; this.wait = 0; this.path = []; this.target = null; this.yaw = this.object.rotation.y; },
  _goto(p) { const nav = this.game.nav; this.path = nav && nav.ready ? nav.path(this.object.position, p) : [p.clone()]; },
  update(dt) {
    const g = this.game, o = this.object, P = this.params, c = this.entity.character, pl = g.player; let speed = 0;
    const dp = this.distanceToPlayer();
    if (P.mode === 'follow' || (P.mode === 'chase' && dp < P.sight)) { if (dp > P.distance) { if (!this.path.length || (this.repath -= dt) < 0) { this.repath = 0.6; this._goto(pl.position); } speed = P.mode === 'chase' ? P.runSpeed : (dp > 5 ? P.runSpeed : P.speed); } else { this.path = []; if (P.mode === 'chase' && (this.hitT = (this.hitT || 0) - dt) < 0) { this.hitT = 1; pl.damage(P.damage ?? 10, this.entity); } } if (c) c.lookAt(dp < 6 ? g.camera.position : null); }
    else if (P.mode === 'flee' && dp < P.sight) { const away = o.position.clone().sub(pl.position).setY(0).normalize().multiplyScalar(4).add(o.position); this.path = [away]; speed = P.runSpeed; }
    else if (this.wait > 0) this.wait -= dt;
    else if (!this.path.length) { this.wait = lerp(P.wait[0], P.wait[1], Math.random());
      if (P.mode === 'patrol' && P.points.length) { this._goto(new THREE.Vector3(...P.points[this.i % P.points.length])); this.i++; }
      else if (P.mode === 'wander') { const a = Math.random() * TAU, r = Math.random() * P.radius; this._goto(this.home.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r))); } }
    if (this.path.length && this.wait <= 0) { const t = this.path[0], d = new THREE.Vector3(t.x - o.position.x, 0, t.z - o.position.z), L = d.length(); if (L < 0.35) this.path.shift(); else { if (!speed) speed = P.speed; d.normalize(); this.yaw = dampAngle(this.yaw, Math.atan2(d.x, d.z), 8, dt); this.entity.move(d.multiplyScalar(speed), dt); } }
    else this.entity.move(null, dt);
    o.rotation.y = this.yaw; if (c) c.speed = damp(c.speed, this.path.length && this.wait <= 0 ? speed : 0, 8, dt);
  } });

// ---------------------------------------------------------------------------------------------
//  ENTIDADE
// ---------------------------------------------------------------------------------------------
export class Entity extends Emitter {
  constructor(game, object, o = {}) {
    super(); this.game = game; this.object = object; this.id = o.id || uid('e'); this.name = o.name || object.name || this.id; this.type = o.type || 'object'; this.tags = new Set(o.tags || []); this.scripts = []; this.colliders = []; this.lights = []; this.effects = []; this.body = null; this.data = o.data || {}; this.alive = true; this.spec = o.spec || null; this.character = null; this.ctrl = null;
    object.userData.entity = this; object.name = this.name;
  }
  get position() { return this.object.position; }
  get rotation() { return this.object.rotation; }
  setPosition(x, y, z) { if (Array.isArray(x)) [x, y, z] = x; this.object.position.set(x, y, z); if (this.ctrl) this.ctrl.position.set(x, y, z); if (this.body) this.body.pos.set(x, y, z); this.syncColliders(); return this; }
  setRotation(x, y, z) { this.object.rotation.set(deg(x), deg(y), deg(z), 'YXZ'); this.syncColliders(); return this; }
  lookAt(target) { const t = Array.isArray(target) ? new THREE.Vector3(...target) : target.isVector3 ? target : target.position; this.object.rotation.y = Math.atan2(t.x - this.object.position.x, t.z - this.object.position.z); return this; }
  hasTag(t) { return this.tags.has(t); }
  addScript(name, params = {}) { const C = typeof name === 'function' ? name : SCRIPTS[name]; if (!C) { warn(`script "${name}" não registrado. Prontos: ${Object.keys(SCRIPTS).join(', ')}`); return null; } const s = new C(this, params); s.name = typeof name === 'string' ? name : C.name; this.scripts.push(s); if (this.game.started || this.game.ready) this._start(s); return s; }
  getScript(name) { return this.scripts.find(s => s.name === name || s.constructor.name === name) || null; }
  _start(s) { if (s._started) return; s._started = true; try { s.start && s.start(); } catch (e) { console.error(`[Nexo] erro em ${s.name}.start (${this.name}):`, e); } }
  get interactLabel() { for (const s of this.scripts) if (s.onInteract && s.enabled) { const l = s.interactLabel; if (l !== null) return l || 'Usar'; } return this.data.interact ? this.data.interact.label || 'Usar' : null; }
  interact(player) { let any = false; for (const s of this.scripts) if (s.onInteract && s.enabled) { s.onInteract(player); any = true; } if (!any && this.data.interact) { const d = this.data.interact; if (d.kind === 'read') this.game.read({ title: d.title, text: d.text, id: this.id }); } this.game.emit('interact', { entity: this }); }
  damage(n, src) { for (const s of this.scripts) if (s.onDamage) s.onDamage(n, src); this.emit('hit', { amount: n, source: src }); }
  /** move um personagem/entidade com colisão (velocidade horizontal em m/s) */
  move(vel, dt) {
    if (!this.ctrl || this.data.remote) { if (vel) this.object.position.addScaledVector(vel, dt); return; }
    const c = this.ctrl; if (vel) { c.velocity.x = vel.x; c.velocity.z = vel.z; } else { c.velocity.x = 0; c.velocity.z = 0; }
    this.game.physics.moveCharacter(c, dt); this.object.position.copy(c.position);
  }
  /** recria colisores estáticos a partir do objeto (após mover/girar) */
  syncColliders() { if (!this.colliders.length || this.ctrl || this.body) return; this.game.physics.updateObject(this.object, this.colliders); }
  /** posição de mundo de um soquete */
  socket(name) { const s = (this.object.userData.sockets || {})[name]; if (!s) return null; this.object.updateMatrixWorld(true); return new THREE.Vector3(...s.position).applyMatrix4(this.object.matrixWorld); }
  /** encaixa OUTRA entidade neste objeto: this.socket(a) ↔ other.socket(b) */
  join(mySocket, other, otherSocket, opts) { return this.game.join(this, mySocket, other, otherSocket, opts); }
  destroy() {
    if (!this.alive) return; this.alive = false; for (const s of this.scripts) try { s.onDestroy && s.onDestroy(); } catch (e) { console.error(e); }
    for (const d of this.data.doors || []) d.destroy(); for (const c of this.children || []) c.destroy();
    this.game.physics.remove(this); this.game.lights.removeOwner(this); this.game.fx.stopOwner(this); if (this.object.parent) this.object.parent.remove(this.object);
    this.game._removeEntity(this); this.emit('destroy', {});
  }
}

// ---------------------------------------------------------------------------------------------
//  Máquina de estados
// ---------------------------------------------------------------------------------------------
/** const fsm = new StateMachine({ idle:{ enter, update(dt), exit }, run:{...} }, 'idle'); fsm.go('run'); fsm.update(dt) */
export class StateMachine {
  constructor(states, initial, ctx = null) { this.states = states; this.ctx = ctx; this.time = 0; this.current = null; if (initial) this.go(initial); }
  go(name, data) { if (!this.states[name]) { warn('estado inexistente: ' + name); return; } const prev = this.current; if (prev && this.states[prev].exit) this.states[prev].exit.call(this.ctx, name); this.current = name; this.time = 0; this.prev = prev; if (this.states[name].enter) this.states[name].enter.call(this.ctx, prev, data); return this; }
  update(dt) { this.time += dt; const s = this.states[this.current]; if (s && s.update) { const next = s.update.call(this.ctx, dt, this.time); if (typeof next === 'string' && next !== this.current) this.go(next); } }
  is(name) { return this.current === name; }
}

// ---------------------------------------------------------------------------------------------
//  Tempo: timers e tweens
// ---------------------------------------------------------------------------------------------
export class Timeline {
  constructor() { this.items = []; }
  after(secs, fn) { const t = { at: secs, fn, every: 0 }; this.items.push(t); return { cancel: () => t.dead = true }; }
  every(secs, fn) { const t = { at: secs, fn, every: secs }; this.items.push(t); return { cancel: () => t.dead = true }; }
  /** tween(objeto, { 'position.y': 3, opacity: 0 }, segundos, 'outCubic') → Promise */
  tween(obj, props, secs = 1, easing = 'inOutQuad') {
    return new Promise(res => { const tracks = Object.entries(props).map(([path, to]) => { const keys = path.split('.'), last = keys.pop(); let o = obj; for (const k of keys) o = o[k]; const from = o[last]; return { o, last, from, to }; });
      const e = typeof easing === 'function' ? easing : ease[easing] || ease.linear; const t = { at: 0, el: 0, dur: secs, tween: true, step: k => { for (const tr of tracks) { if (typeof tr.from === 'number') tr.o[tr.last] = tr.from + (tr.to - tr.from) * e(k); else if (tr.from && tr.from.lerpVectors) tr.o[tr.last].lerpVectors(tr.from.clone ? tr.from.clone() : tr.from, Array.isArray(tr.to) ? new THREE.Vector3(...tr.to) : tr.to, e(k)); } }, fn: res }; tracks.forEach(tr => { if (tr.from && tr.from.clone) tr.from = tr.from.clone(); }); this.items.push(t); });
  }
  update(dt) { for (const t of this.items) { if (t.dead) continue; if (t.tween) { t.el += dt; const k = Math.min(1, t.el / t.dur); t.step(k); if (k >= 1) { t.dead = true; t.fn(); } continue; } t.at -= dt; if (t.at <= 0) { try { t.fn(); } catch (e) { console.error(e); } if (t.every) t.at += t.every; else t.dead = true; } } this.items = this.items.filter(t => !t.dead); }
  clear() { this.items = []; }
}

// ---------------------------------------------------------------------------------------------
//  Inventário, missões, salvamento
// ---------------------------------------------------------------------------------------------
export class Inventory extends Emitter {
  constructor() { super(); this.items = new Map(); this.selected = 0; }
  add(name, n = 1, icon) { const it = this.items.get(name) || { name, count: 0, icon }; it.count += n; if (icon) it.icon = icon; this.items.set(name, it); this.emit('change', this.list()); return this; }
  remove(name, n = 1) { const it = this.items.get(name); if (!it) return false; it.count -= n; if (it.count <= 0) this.items.delete(name); this.emit('change', this.list()); return true; }
  has(name, n = 1) { const it = this.items.get(name); return !!it && it.count >= n; }
  count(name) { return (this.items.get(name) || { count: 0 }).count; }
  list() { return [...this.items.values()]; }
  toJSON() { return this.list(); } fromJSON(a) { this.items = new Map((a || []).map(i => [i.name, i])); this.emit('change', this.list()); }
}
/** missões: quests.add({ id, title, steps:[{ id, text }] }); quests.complete('id', 'passo') ; objetivo atual vai para o HUD */
export class Quests extends Emitter {
  constructor() { super(); this.list = []; }
  add(q) { const Q = { id: q.id || uid('q'), title: q.title || '', steps: (q.steps || [{ id: 'main', text: q.text || q.title }]).map((s, i) => typeof s === 'string' ? { id: 's' + (i + 1), text: s, done: false } : { id: s.id || 's' + (i + 1), ...s, done: false }), done: false }; this.list.push(Q); this.emit('change', this.current()); return Q; }
  complete(id, step) { const q = this.list.find(x => x.id === id); if (!q) return; const s = step ? q.steps.find(x => x.id === step) : q.steps.find(x => !x.done); if (s) s.done = true; if (q.steps.every(x => x.done) && !q.done) { q.done = true; this.emit('done', q); } this.emit('change', this.current()); }
  current() { for (const q of this.list) if (!q.done) { const s = q.steps.find(x => !x.done); return { quest: q, step: s, text: s ? s.text : q.title }; } return null; }
  toJSON() { return this.list; } fromJSON(a) { this.list = a || []; this.emit('change', this.current()); }
}
export const Save = {
  key: s => 'nexo:' + (location.pathname) + ':' + s,
  write(slot, data) { try { localStorage.setItem(Save.key(slot), JSON.stringify({ t: Date.now(), data })); return true; } catch (e) { warn('não foi possível salvar: ' + e.message); return false; } },
  read(slot) { try { const s = localStorage.getItem(Save.key(slot)); return s ? JSON.parse(s).data : null; } catch (e) { return null; } },
  has(slot) { return !!localStorage.getItem(Save.key(slot)); }, remove(slot) { localStorage.removeItem(Save.key(slot)); },
};

// ---------------------------------------------------------------------------------------------
//  Navegação: grade de ocupação + A* + suavização por linha de visão
// ---------------------------------------------------------------------------------------------
export class NavGrid {
  constructor(physics) { this.ph = physics; this.ready = false; }
  /** build({ rect:[x0,z0,x1,z1], cell:0.5, y:0, height:1.6, radius:0.3 }) */
  build(o = {}) {
    const [x0, z0, x1, z1] = o.rect || [-50, -50, 50, 50], cs = this.cell = o.cell ?? 0.5, nx = this.nx = Math.ceil((x1 - x0) / cs), nz = this.nz = Math.ceil((z1 - z0) / cs); this.x0 = x0; this.z0 = z0; this.y = o.y ?? 0;
    const blocked = this.blocked = new Uint8Array(nx * nz), r = o.radius ?? 0.3, h = o.height ?? 1.6;
    for (const c of this.ph.statics) { if (!c.enabled) continue; const bb = c.obb ? c.obb.aabb : c.aabb; if (bb.max.y < this.y + 0.35 || bb.min.y > this.y + h) continue;
      const i0 = Math.max(0, Math.floor((bb.min.x - r - x0) / cs)), i1 = Math.min(nx - 1, Math.floor((bb.max.x + r - x0) / cs)), j0 = Math.max(0, Math.floor((bb.min.z - r - z0) / cs)), j1 = Math.min(nz - 1, Math.floor((bb.max.z + r - z0) / cs));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { if (blocked[j * nx + i]) continue; const p = new THREE.Vector3(x0 + (i + 0.5) * cs, this.y + 0.9, z0 + (j + 0.5) * cs); if (c.obb) { const q = c.obb.closest(p, new THREE.Vector3()); if (Math.hypot(q.x - p.x, q.z - p.z) <= r + cs * 0.35 && q.y < this.y + h && q.y > this.y + 0.3) blocked[j * nx + i] = 1; } else if (c.sphere.c.distanceTo(p) < c.sphere.r + r) blocked[j * nx + i] = 1; } }
    this.ready = true; return this;
  }
  cellOf(p) { return [Math.floor((p.x - this.x0) / this.cell), Math.floor((p.z - this.z0) / this.cell)]; }
  free(i, j) { return i >= 0 && j >= 0 && i < this.nx && j < this.nz && !this.blocked[j * this.nx + i]; }
  center(i, j) { return new THREE.Vector3(this.x0 + (i + 0.5) * this.cell, this.y, this.z0 + (j + 0.5) * this.cell); }
  path(from, to) {
    let [si, sj] = this.cellOf(from), [ti, tj] = this.cellOf(to); if (!this.free(ti, tj)) { const n = this._nearestFree(ti, tj); if (!n) return []; [ti, tj] = n; } if (!this.free(si, sj)) { const n = this._nearestFree(si, sj); if (n) [si, sj] = n; }
    const N = this.nx, key = (i, j) => j * N + i, open = new Map(), g = new Map(), came = new Map(), hh = (i, j) => Math.hypot(i - ti, j - tj); const start = key(si, sj), goal = key(ti, tj);
    g.set(start, 0); open.set(start, hh(si, sj)); let iter = 0;
    while (open.size && iter++ < 20000) { let cur = null, best = Infinity; for (const [k, f] of open) if (f < best) { best = f; cur = k; } if (cur === goal) break; open.delete(cur); const ci = cur % N, cj = (cur - ci) / N;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const ni = ci + di, nj = cj + dj; if (!this.free(ni, nj)) continue; if (di && dj && (!this.free(ci + di, cj) || !this.free(ci, cj + dj))) continue;
        const nk = key(ni, nj), ng = g.get(cur) + (di && dj ? 1.414 : 1); if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); came.set(nk, cur); open.set(nk, ng + hh(ni, nj)); } } }
    if (!came.has(goal) && start !== goal) return [to.clone()];
    const cells = [goal]; let c = goal; while (came.has(c)) { c = came.get(c); cells.unshift(c); }
    const pts = cells.map(k => this.center(k % N, (k - k % N) / N)); pts[pts.length - 1] = to.clone();
    const out = [pts[0]]; let a = 0; for (let i = 2; i < pts.length; i++) if (!this._los(pts[a], pts[i])) { out.push(pts[i - 1]); a = i - 1; } out.push(pts[pts.length - 1]); return out.slice(1);
  }
  _los(a, b) { const d = a.distanceTo(b), n = Math.ceil(d / (this.cell * 0.5)); for (let i = 1; i < n; i++) { const p = a.clone().lerp(b, i / n), [ci, cj] = this.cellOf(p); if (!this.free(ci, cj)) return false; } return true; }
  _nearestFree(i, j) { for (let r = 1; r < 12; r++) for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) if (this.free(i + di, j + dj)) return [i + di, j + dj]; return null; }
  /** desenha a grade num canvas 2D (depuração/minimapa) */
  draw(g, size) { const s = size / Math.max(this.nx, this.nz); g.fillStyle = 'rgba(255,255,255,.35)'; for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) if (this.blocked[j * this.nx + i]) g.fillRect(i * s, j * s, s, s); }
}
