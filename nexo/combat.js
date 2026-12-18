/*! Nexo · combate, mochila, inimigos e modo cooperativo em rede.
 *
 *  ARMAS (primeira pessoa): game.weapons.give('pistol', { ammo: 24 }) · equip('knife') · next() · current
 *    tipos prontos: fists knife bat axe (corpo a corpo) · pistol shotgun rifle (tiro) · bomb (arremesso)
 *    controles: fire = atacar/atirar · reload = recarregar · slot1..5 / roda do mouse = trocar · throw (G) = jogar bomba
 *    game.melee({ range, arc, damage }) · game.hitscan({ from, dir, damage, spread, pellets, range }) · game.throwBomb()
 *  ITENS e MOCHILA: game.items.define('Bandagem', { icon:'🩹', heal: 25 }) · game.items.spawn('Faca', [x,y,z])
 *    (vira um objeto com Pickup: E pega) · game.backpack.open() (tecla inventory = I/Tab) · inventory.capacity = 12
 *    itens com weapon viram armas; com heal curam ao usar; "Chave …" abre portas com key igual.
 *  SCRIPTS: "Zombie" { hp, speed, runSpeed, damage, sight, hearing } — persegue jogadores (inclusive os da rede) no mesmo andar,
 *    ataca, abre portas a pancadas, geme · "Explosive" { hp, radius, damage } — barril/botijão que explode ao levar dano.
 *  COOPERATIVO: game.coop(room) — o anfitrião da sala (room.isHost) simula zumbis e barris; todos veem os mesmos zumbis,
 *    itens pegos, portas, explosões, blocos quebrados e tiros. Quem entra depois recebe o estado. (A cena com
 *    "multiplayer": { "lobby": true } chama sozinha.) */
import { THREE, clamp, clamp01, lerp, damp, dampAngle, deg, TAU, PI } from './core.js';
import { registerScript, Script, Entity } from './game.js';
import { F } from './forge.js';
import { G } from './generators.js';

const V3 = (a, b, c) => new THREE.Vector3(a, b, c), UP = V3(0, 1, 0);
// ------------------------------------------------------------------------------------------------ modelos simples
const M = {
  knife: () => F.join(F.cyl(0.014, 0.016, 0.11).rot(90, 0, 0).mat('rubber'), F.extrude([[0, -0.012], [0.17, -0.004], [0.19, 0.012], [0, 0.016]], 0.003).rot(0, -90, 0).move(0.0015, 0, 0.055).mat('steel'), F.cube(0.05, 0.012, 0.012).move(0, 0, 0.055).mat('steel')),
  bat: () => F.join(F.cyl(0.04, 0.018, 0.75, { seg: 16 }).rot(90, 0, 0).move(0, 0, 0.33).mat('wood', '#b88a5a'), F.cyl(0.022, 0.022, 0.03).rot(90, 0, 0).move(0, 0, -0.06).mat('wood', '#6a4a2a')),
  axe: () => F.join(F.cyl(0.018, 0.018, 0.6).rot(90, 0, 0).move(0, 0, 0.25).mat('wood', '#8a6038'), F.extrude([[0, 0], [0.12, -0.05], [0.13, 0.07], [0, 0.03]], 0.012).rot(0, -90, 0).rot(0, 0, 90).move(0, 0.0, 0.5).mat('steel')),
  bomb: () => F.join(F.cyl(0.045, 0.045, 0.2, { seg: 14 }).mat('iron', '#3a3a36'), F.cyl(0.05, 0.05, 0.03).move(0, 0.1, 0).mat('iron', '#2a2a28'), F.cyl(0.05, 0.05, 0.03).move(0, -0.1, 0).mat('iron', '#2a2a28'), F.cyl(0.004, 0.004, 0.07).move(0, 0.14, 0).mat('rubber', '#c8b080')),
  ammo: c => F.cube(0.11, 0.06, 0.07, { bevel: 0.005 }).mat('paint', c || '#4a5a3a'),
  bandage: () => F.cyl(0.04, 0.04, 0.07, { seg: 16 }).rot(90, 0, 0).mat('fabric', '#ece6da'),
  medkit: () => F.join(F.cube(0.26, 0.16, 0.09, { bevel: 0.01 }).mat('plastic', '#c8302a'), F.cube(0.1, 0.03, 0.095).mat('plastic', '#f4f4f4'), F.cube(0.03, 0.1, 0.095).mat('plastic', '#f4f4f4')),
  can: () => F.cyl(0.035, 0.035, 0.1, { seg: 16 }).mat('metal', '#b8a070'),
  water: () => G.bottle ? G.bottle({ color: '#7ab8d8' }) : F.cyl(0.03, 0.03, 0.22).mat('glass'),
  key: () => F.join(F.torus(0.018, 0.005).mat('brass'), F.cube(0.008, 0.06, 0.004).move(0, -0.045, 0).mat('brass'), F.cube(0.018, 0.006, 0.004).move(0.008, -0.07, 0).mat('brass')).glow('#ffcf6a', 0.9),
  pistol: () => G.pistol(), shotgun: () => G.rifle({ scope: false, furniture: 'wood', barrel: 0.5, mag: 'straight', stock: 'wood' }), rifle: () => G.rifle({ scope: false }),
};
// ------------------------------------------------------------------------------------------------ armas
export const WEAPONS = {
  fists: { name: 'Mãos', icon: '✊', kind: 'melee', damage: 12, range: 1.55, rate: 0.5, arc: 0.55, force: 2, sound: 'swing' },
  knife: { name: 'Faca', icon: '🔪', kind: 'melee', damage: 40, range: 1.8, rate: 0.36, arc: 0.5, force: 1.5, sound: 'swing', model: M.knife, hold: [0.2, -0.2, -0.34], rot: [10, 180, 0] },
  bat: { name: 'Taco', icon: '🏏', kind: 'melee', damage: 55, range: 2.1, rate: 0.7, arc: 0.75, force: 6, sound: 'swing', model: M.bat, hold: [0.24, -0.3, -0.3], rot: [-60, 190, 0] },
  axe: { name: 'Machado', icon: '🪓', kind: 'melee', damage: 80, range: 2.0, rate: 0.85, arc: 0.6, force: 4, sound: 'swing', model: M.axe, hold: [0.24, -0.3, -0.3], rot: [-55, 190, 0] },
  pistol: { name: 'Pistola', icon: '🔫', kind: 'gun', damage: 34, rate: 0.24, mag: 12, ammo: 'Munição 9mm', spread: 0.008, range: 70, sound: 'shot', recoil: 0.06, model: M.pistol, hold: [0.17, -0.17, -0.36], rot: [0, 180, 0] },
  shotgun: { name: 'Espingarda', icon: '🔫', kind: 'gun', damage: 15, pellets: 8, rate: 0.9, mag: 6, ammo: 'Cartuchos', spread: 0.07, range: 35, sound: 'shotgun', recoil: 0.16, force: 3, model: M.shotgun, hold: [0.2, -0.2, -0.42], rot: [0, 180, 0], reload: 2.4 },
  rifle: { name: 'Fuzil', icon: '🔫', kind: 'gun', damage: 30, rate: 0.1, auto: true, mag: 30, ammo: 'Munição 5.56', spread: 0.016, range: 90, sound: 'rifle', recoil: 0.05, model: M.rifle, hold: [0.18, -0.2, -0.36], rot: [0, 180, 0], reload: 2.0 },
  bomb: { name: 'Bomba', icon: '💣', kind: 'throw', item: 'Bomba', fuse: 2.6, radius: 6, damage: 150, force: 18, speed: 12, model: M.bomb, hold: [0.2, -0.22, -0.4], rot: [20, 0, 0] },
};
// ------------------------------------------------------------------------------------------------ itens
export const ITEMS = {
  'Faca': { icon: '🔪', weapon: 'knife', model: M.knife, desc: 'Silenciosa e rápida.' }, 'Taco': { icon: '🏏', weapon: 'bat', model: M.bat, desc: 'Empurra para longe.' },
  'Machado': { icon: '🪓', weapon: 'axe', model: M.axe, desc: 'Lento, mas forte.' }, 'Pistola': { icon: '🔫', weapon: 'pistol', model: M.pistol, desc: 'Usa munição 9mm.' },
  'Espingarda': { icon: '🔫', weapon: 'shotgun', model: M.shotgun, desc: 'Usa cartuchos.' }, 'Fuzil': { icon: '🔫', weapon: 'rifle', model: M.rifle, desc: 'Automático. Munição 5.56.' },
  'Bomba': { icon: '💣', weapon: 'bomb', model: M.bomb, desc: 'G arremessa. Abre paredes, lajes e entulho.' },
  'Munição 9mm': { icon: '▮', model: () => M.ammo('#5a4a2a'), ammo: true }, 'Cartuchos': { icon: '▯', model: () => M.ammo('#8a2a20'), ammo: true }, 'Munição 5.56': { icon: '▮', model: () => M.ammo('#3a4a2a'), ammo: true },
  'Bandagem': { icon: '🩹', heal: 25, model: M.bandage, desc: 'Cura 25.' }, 'Kit médico': { icon: '➕', heal: 70, model: M.medkit, desc: 'Cura 70.' },
  'Comida enlatada': { icon: '🥫', heal: 12, model: M.can, desc: 'Cura 12.' }, 'Água': { icon: '💧', heal: 6, stamina: true, model: M.water, desc: 'Cura 6 e recupera o fôlego.' },
};
const itemDef = name => ITEMS[name] || (/^chave/i.test(name) ? { icon: '🔑', key: true, model: M.key, desc: 'Abre uma porta.' } : { icon: '•', model: () => F.cube(0.12).mat('paint', '#888') });

// ================================================================================================ instalação
export function installCombat(game) {
  game.items = {
    define(name, def) { ITEMS[name] = { ...(ITEMS[name] || {}), ...def }; return this; },
    get: itemDef,
    /** coloca um item no mundo (E pega). id fixo = o mesmo item em todos os jogadores da sala */
    spawn(name, pos, o = {}) { const d = itemDef(name), sh = (d.model || M.ammo)(), obj = sh.mesh(); obj.position.set(pos[0], pos[1] + (o.lift ?? 0.12), pos[2]); obj.rotation.y = Math.random() * TAU;
      obj.traverse(m => { if (m.isMesh) m.castShadow = false; });
      const e = game.wrap(obj, { name, collider: 'none', tags: ['item'] }); if (o.id) { game.byId.delete(e.id); e.id = o.id; game.byId.set(o.id, e); } e.data.interactRange = 2.2;
      e.addScript('Pickup', { item: name, icon: d.icon, count: o.count ?? 1, auto: false, label: 'Pegar', effect: '', sound: d.key ? 'metal' : 'pickup' }); if (game.ready) for (const s of e.scripts) e._start(s);
      return e; },
  };
  const inv = game.inventory; inv.capacity = game.spec && game.spec.player && game.spec.player.backpack || 12;
  // mochila cheia: o Pickup consulta inventory.canAdd
  inv.canAdd = name => inv.items.has(name) || inv.items.size < inv.capacity;
  game.weapons = new Weapons(game); game.backpack = new Backpack(game);
  game.melee = o => melee(game, o); game.hitscan = o => hitscan(game, o); game.throwBomb = o => game.weapons.throw(o);
  game.coop = room => coop(game, room);
  game.authority = () => !game.room || !game.room.connected || game.room.isHost;
  game.on('pickup', ({ item }) => { const d = itemDef(item); if (d.weapon && !game.weapons.owned.has(d.weapon)) game.weapons.give(d.weapon, { equip: d.weapon !== 'bomb' && game.weapons.current === 'fists' }); });
  game.on('room', room => game.coop(room));
}

// ================================================================================================ armas em 1ª pessoa
class Weapons {
  constructor(game) {
    this.game = game; this.owned = new Map([['fists', { clip: 0 }]]); this.current = 'fists'; this.cool = 0; this.swing = 0; this.kick = 0; this.reloading = 0; this.raise = 0; this.models = {};
    this.view = new THREE.Group(); this.view.name = 'arma'; game.camera.add(this.view); this.sway = new THREE.Vector2();
    const I = game.input; I.bindings.throw ||= ['KeyG', 'Pad1']; I.bindings.nextWeapon ||= ['Pad5', 'KeyQ']; I.bindings.prevWeapon ||= ['Pad4'];
    game.on('update', ({ dt }) => this.update(dt)); game.on('start', () => this._touch());
    this.ammoEl = document.createElement('div'); Object.assign(this.ammoEl.style, game.input.touch ? { position: 'absolute', right: '22px', top: '64px' } : { position: 'absolute', right: '22px', bottom: '22px' }, { font: '600 22px var(--nx-display)', textShadow: '0 2px 6px rgba(0,0,0,.7)', textAlign: 'right' }); game.ui.hud.appendChild(this.ammoEl);
  }
  get def() { return WEAPONS[this.current]; }
  get list() { return [...this.owned.keys()]; }
  give(id, o = {}) { const d = WEAPONS[id]; if (!d) return this; const inv = this.game.inventory;
    if (!this.owned.has(id)) this.owned.set(id, { clip: d.mag ?? 0 }); if (o.ammo && d.ammo) inv.add(d.ammo, o.ammo, itemDef(d.ammo).icon);
    if (d.item && !inv.has(d.item)) inv.add(d.item, o.count ?? 1, itemDef(d.item).icon); const nm = Object.keys(ITEMS).find(k => ITEMS[k].weapon === id); if (nm && !inv.has(nm) && !d.item) inv.add(nm, 1, ITEMS[nm].icon);
    if (o.equip || this.current === 'fists') this.equip(id); this._hud(); return this; }
  has(id) { return this.owned.has(id); }
  equip(id) { if (!this.owned.has(id) || (id === this.current && this.models[id])) return this; this.current = id; this.reloading = 0; this.raise = 1; this.view.clear(); const d = WEAPONS[id];
    if (d.model) { const m = this.models[id] ||= (() => { const o = d.model().mesh(); o.traverse(x => { if (x.isMesh) { x.castShadow = false; x.frustumCulled = false; } }); return o; })(); m.position.set(...d.hold); m.rotation.set(deg(d.rot[0]), deg(d.rot[1]), deg(d.rot[2])); m.userData.base = m.position.clone(); m.userData.rot = m.rotation.clone(); this.view.add(m); }
    this.game.audio.play('metal', { volume: 0.25 }); this.game.emit('weapon', { id }); this._hud(); return this; }
  next(dir = 1) { const L = this.list.filter(id => id !== 'bomb'); const i = L.indexOf(this.current); this.equip(L[(i + dir + L.length) % L.length]); }
  drop(id) { if (id === 'fists') return; this.owned.delete(id); if (this.current === id) this.equip('fists'); this._hud(); }
  get reserve() { const d = this.def; return d.ammo ? this.game.inventory.count(d.ammo) : d.item ? this.game.inventory.count(d.item) : 0; }
  _hud() { const d = this.def, st = this.owned.get(this.current); this.ammoEl.innerHTML = d.kind === 'gun' ? `${st.clip}<span style="opacity:.55;font-size:15px"> / ${this.reserve}</span><div style="font:12px var(--nx-font);opacity:.7">${d.name}${this.reloading > 0 ? ' · recarregando' : ''}</div>` : `<div style="font:13px var(--nx-font);opacity:.8">${d.name}</div>`;
    const bombs = this.game.inventory.count('Bomba'); if (bombs) this.ammoEl.innerHTML += `<div style="font:13px var(--nx-font);opacity:.8">💣 ${bombs} <kbd class="nx-k">G</kbd></div>`; }
  reload() { const d = this.def, st = this.owned.get(this.current); if (d.kind !== 'gun' || this.reloading > 0 || st.clip >= d.mag || !this.reserve) return; this.reloading = d.reload ?? 1.5; this.game.audio.play('metal', { volume: 0.5 }); this._hud(); }
  attack() { const g = this.game, d = this.def, st = this.owned.get(this.current); if (this.cool > 0 || this.reloading > 0) return;
    const cam = g.camera, from = cam.getWorldPosition(new THREE.Vector3()), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    if (d.kind === 'melee') { this.cool = d.rate; this.swing = 1; g.audio.play(d.sound, { volume: 0.7 }); g.after(0.09, () => g.melee({ from, dir, range: d.range, arc: d.arc, damage: d.damage, force: d.force, weapon: this.current })); if (g.player.character) g.player.character.play('throw', 0.45); }
    else if (d.kind === 'gun') { if (st.clip <= 0) { this.cool = 0.3; g.audio.play('metal', { volume: 0.4 }); if (this.reserve) this.reload(); else g.ui.toast('Sem munição: ' + d.ammo); return; }
      st.clip--; this.cool = d.rate; this.kick = 1; g.player.pitch = clamp(g.player.pitch + (d.recoil ?? 0.05) * 0.5, -1.5, 1.5); g.shake(0.08 + (d.recoil ?? 0.05));
      const muzzle = this.view.children[0] ? this.view.children[0].localToWorld(V3(0, 0.04, 0.5)) : from.clone().addScaledVector(dir, 0.6);
      g.fx.burst('sparks', muzzle.toArray(), { scale: 0.5 }); this._flash(muzzle); g.audio.play(d.sound, { volume: 0.9 });
      g.hitscan({ from, dir, damage: d.damage, pellets: d.pellets || 1, spread: d.spread, range: d.range, force: d.force ?? 1.2, tracer: muzzle });
      g.noise = { pos: from.clone(), t: g.time, r: 26 }; if (st.clip === 0 && this.reserve) g.after(0.25, () => this.reload()); }
    else if (d.kind === 'throw') this.throw();
    this._hud(); }
  _flash(p) { const L = this.game.lights.add({ type: 'point', position: p.toArray(), color: 0xffc070, intensity: 14, distance: 7, priority: 5 }); this.game.after(0.05, () => this.game.lights.remove && this.game.lights.remove(L)); }
  /** arremessa uma bomba (item "Bomba"): explode depois do pavio */
  throw(o = {}) { const g = this.game, d = WEAPONS.bomb; if (!g.inventory.has('Bomba')) { g.ui.toast('Você não tem bombas.'); return null; } if (this.cool > 0) return null;
    g.inventory.remove('Bomba'); this.cool = 0.8; this.swing = 1; g.audio.play('swing', { volume: 0.6 });
    const cam = g.camera, dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion())), from = cam.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.5);
    const vel = dir.clone().multiplyScalar(o.speed ?? d.speed).add(V3(0, 3.2, 0)).add(g.player.ctrl.velocity.clone().multiplyScalar(0.5));
    const e = M.bomb().spawn({ position: from.toArray(), physics: { mass: 1.2, bounce: 0.25, shape: 'box', velocity: vel.toArray(), spin: [300, 120, 0] } });
    const fx = g.fx.emit('sparks', { object: e.object, scale: 0.3, owner: e });
    g.after(o.fuse ?? d.fuse, () => { if (!e.alive) return; const p = e.object.getWorldPosition(new THREE.Vector3()); e.destroy(); g.explode(p, { radius: d.radius, damage: d.damage, force: d.force }); });
    if (!g.inventory.has('Bomba') && this.current === 'bomb') this.equip('fists'); this._hud(); return e; }
  update(dt) {
    const g = this.game, I = g.input, playing = g.state === 'playing' && !g.ui.blocking && g.player.alive !== false; this.cool -= dt;
    if (this.reloading > 0) { this.reloading -= dt; if (this.reloading <= 0) { const d = this.def, st = this.owned.get(this.current), n = Math.min(d.mag - st.clip, this.reserve); st.clip += n; g.inventory.remove(d.ammo, n); g.audio.play('metal', { volume: 0.5 }); this._hud(); } }
    if (playing && g.player.mode === 'fps') {
      if (this.def.auto ? I.held('fire') : I.pressed('fire')) this.attack();
      if (I.pressed('reload')) this.reload(); if (I.pressed('throw')) this.throw();
      if (I.pressed('nextWeapon') || I.mouse.wheel > 0) this.next(1); else if (I.pressed('prevWeapon') || I.mouse.wheel < 0) this.next(-1);
      const L = this.list.filter(id => id !== 'bomb'); for (let i = 0; i < 5; i++) if (I.pressed('slot' + (i + 1)) && L[i]) this.equip(L[i]);
    }
    this.view.visible = g.player.mode === 'fps' && g.state !== 'menu';
    const m = this.view.children[0]; if (!m) return; const b = m.userData.base, r0 = m.userData.rot, sp = g.player.ctrl ? Math.hypot(g.player.ctrl.velocity.x, g.player.ctrl.velocity.z) : 0, t = g.time;
    this.swing = Math.max(0, this.swing - dt * 3.2); this.kick = damp(this.kick, 0, 14, dt); this.raise = damp(this.raise, 0, 9, dt); const sw = Math.sin((1 - this.swing) * PI) * (this.swing > 0 ? 1 : 0), rl = this.reloading > 0 ? 1 : 0;
    m.position.set(b.x + Math.sin(t * 7) * 0.008 * clamp01(sp / 4) - sw * 0.16, b.y + Math.abs(Math.cos(t * 7)) * 0.01 * clamp01(sp / 4) - this.raise * 0.25 - rl * 0.08 + sw * 0.05, b.z + this.kick * 0.06 - sw * 0.12);
    m.rotation.set(r0.x + this.kick * 0.25 - sw * 1.1 + rl * 0.5, r0.y + sw * 0.6, r0.z - sw * 0.5 - rl * 0.3);
  }
  _touch() { const g = this.game, ui = g.ui; if (!g.input.touch || this._tb) return; this._tb = true;
    ui._input = ui._input || g.input; // layout: joystick à esquerda; Atacar grande no canto direito com Pular/Usar/Recarregar em arco; Bomba à esquerda; menus no topo
    ui.touchButton('Atacar', 'fire', 'attack'); ui.touchButton('Recarregar', 'reload', 'reload'); ui.touchButton('Bomba', 'throw', 'bomb'); ui.touchButton('🎒 Mochila', 'inventory', 'menu1'); ui.touchButton('⟳ Arma', 'nextWeapon', 'menu2'); }
}

// ================================================================================================ golpes e tiros
function targetsOf(game) { return game.entities.filter(e => e.alive && !e.data.remote && !e.dead && e.scripts.some(s => s.onDamage) && e !== game.player); }
function melee(game, o = {}) {
  const from = o.from || game.camera.position.clone(), dir = (o.dir || new THREE.Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion)).clone().normalize(), range = o.range ?? 1.6, arc = o.arc ?? 0.5, hits = [];
  for (const e of targetsOf(game)) { const c = e.object.getWorldPosition(new THREE.Vector3()); if (e.character) { const base = c.y, hd = Math.hypot(c.x - from.x, c.z - from.z); c.y = clamp(from.y + dir.y * hd, base + 0.4, base + 1.6); } const to = c.clone().sub(from), d = to.length(); if (d > range + 0.4) continue; if (to.normalize().dot(dir) < Math.cos(arc)) continue;
    const wall = game.physics.raycast(from, to, d, cc => cc.owner !== e && !cc.trigger); if (wall && wall.distance < d - 0.4) continue; hits.push({ e, d, c }); }
  hits.sort((a, b) => a.d - b.d); const out = hits.slice(0, o.max ?? 2);
  for (const h of out) { h.e.damage(o.damage ?? 20, { type: 'melee', from, dir, weapon: o.weapon }); if (h.e.ctrl) h.e.ctrl.velocity.addScaledVector(dir.clone().setY(0).normalize(), o.force ?? 2); game.fx.burst(h.e.character ? 'blood' : 'hit', h.c.toArray(), { scale: 1 }); game.audio.play('hit', { position: h.c, volume: 0.8 }); }
  if (!out.length) { const w = game.physics.raycast(from, dir, range, c => !c.trigger); if (w) { game.fx.burst('hit', w.point.toArray(), { scale: 0.6 }); game.audio.play('thud', { position: w.point, volume: 0.5 }); if (w.collider && w.collider.structure) { if (w.collider.structure.hit(w.collider, o.damage ?? 20, from)) game.emit('blockHit', { structure: w.collider.structure, block: w.collider.block }); } else if (w.owner && w.owner._breakable) w.owner.break({ from, force: 3 }); } }
  game.emit('melee', { hits: out.map(h => h.e) }); return out.map(h => h.e);
}
/** raio contra cápsula vertical de personagem */
function rayCapsule(o, d, base, h, r) { const ox = o.x - base.x, oz = o.z - base.z, a = d.x * d.x + d.z * d.z, b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r; if (a < 1e-6) return null; const disc = b * b - 4 * a * c; if (disc < 0) return null; const t = (-b - Math.sqrt(disc)) / (2 * a); if (t < 0) return null; const y = o.y + d.y * t; if (y < base.y || y > base.y + h) return null; return t; }
function hitscan(game, o = {}) {
  const from = o.from || game.camera.position.clone(), dir0 = (o.dir || new THREE.Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion)).clone().normalize(), range = o.range ?? 60, results = [];
  const T = targetsOf(game).filter(e => e.character || e.getScript('Explosive'));
  for (let p = 0; p < (o.pellets || 1); p++) { const s = o.spread ?? 0.01, dir = dir0.clone().add(V3((Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s)).normalize();
    const w = game.physics.raycast(from, dir, range, c => !c.trigger && !(c.owner && c.owner.debris)); let best = w ? w.distance : range, hitE = null;
    for (const e of T) { const base = e.object.getWorldPosition(new THREE.Vector3()), h = e.character ? e.character.height : 1.0, t = rayCapsule(from, dir, base, h, e.character ? 0.32 : 0.35); if (t !== null && t < best) { best = t; hitE = e; } }
    const pt = from.clone().addScaledVector(dir, best);
    if (hitE) { const base = hitE.object.position, head = hitE.character && pt.y > base.y + hitE.character.height * 0.84; hitE.damage((o.damage ?? 25) * (head ? 2.5 : 1), { type: 'shot', from, dir, head }); if (hitE.ctrl) hitE.ctrl.velocity.addScaledVector(dir.clone().setY(0), o.force ?? 1); game.fx.burst(hitE.character ? 'blood' : 'hit', pt.toArray(), { scale: head ? 1.6 : 1 }); }
    else if (w) { game.fx.burst('hit', pt.toArray(), { scale: 0.7 }); if (w.collider && w.collider.structure) w.collider.structure.hit(w.collider, (o.damage ?? 25), from) && game.emit('blockHit', { structure: w.collider.structure, block: w.collider.block }); else if (w.body && w.body.vel) w.body.vel.addScaledVector(dir, 3); }
    if (o.tracer && p < 3) tracer(game, o.tracer, pt);
    results.push({ point: pt, entity: hitE }); }
  game.emit('shot', { from: (o.tracer || from).toArray ? (o.tracer || from).toArray() : from, to: results[0].point.toArray(), local: true });
  return results;
}
const TRACER_MAT = new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.8 });
export function tracer(game, a, b) { const geo = new THREE.BufferGeometry().setFromPoints([a.isVector3 ? a : V3(...a), b.isVector3 ? b : V3(...b)]), line = new THREE.Line(geo, TRACER_MAT); game.scene.add(line); game.after(0.05, () => { game.scene.remove(line); geo.dispose(); }); }

// ================================================================================================ zumbi
registerScript('Zombie', class Zombie extends Script {
  static params = { hp: 100, speed: 0.9, runSpeed: 2.5, damage: 12, rate: 1.2, reach: 1.35, sight: 13, hearing: 24, floorTol: 1.6 };
  start() { const P = this.params; this.hp = P.hp; this.home = this.object.position.clone(); this.yaw = this.object.rotation.y; this.t = Math.random() * 3; this.groanT = 2 + Math.random() * 8; this.atk = 0; this.stuck = 0; this.side = 0; this.wanderT = 0; this.goal = null;
    this.entity.selfMove = true; this.entity.tags.add('zumbi'); this.entity.zombie = this; const c = this.entity.character; if (c) { c.style = 'zombie'; c.speed = 0; } this.last = this.object.position.clone(); }
  get dead() { return this.hp <= 0; }
  targets() { const g = this.game, out = []; if (g.player && g.player.alive !== false && g.state !== 'menu') out.push({ id: 'local', pos: g.player.position });
    const room = g.room; if (room) for (const [id, r] of room.players) if (r.entity && r.entity.alive && !r.dead && r.entity.object.position.y > -50) out.push({ id, pos: r.entity.object.position }); return out; }
  update(dt) {
    const g = this.game, o = this.object, P = this.params, c = this.entity.character; if (this.hp <= 0) { if (c) c.speed = 0; return; }
    if (!g.authority()) { const n = this.net; if (n) { const k = Math.min(1, dt * 8); o.position.x += (n.p[0] - o.position.x) * k; o.position.y += (n.p[1] - o.position.y) * k; o.position.z += (n.p[2] - o.position.z) * k; o.rotation.y = dampAngle(o.rotation.y, n.y, 10, dt); if (c) c.speed = damp(c.speed, n.s, 8, dt); if (this.entity.ctrl) this.entity.ctrl.position.copy(o.position); if (n.a && n.a !== this._na) { this._na = n.a; if (c) c.play(n.a); } } return; }
    this.t += dt; this.atk -= dt; this.groanT -= dt;
    if (this.groanT < 0) { this.groanT = 4 + Math.random() * 8; if (o.position.distanceTo(g.camera.position) < 22) g.audio.play('groan', { position: o.position.clone().setY(o.position.y + 1.6), volume: 0.7 }); }
    // escolhe o alvo visível mais perto no mesmo andar (ou o barulho de um tiro)
    if ((this.scan = (this.scan ?? 0) - dt) < 0) { this.scan = 0.35 + Math.random() * 0.2; let best = null, bd = 1e9;
      for (const t of this.targets()) { const dy = Math.abs(t.pos.y - o.position.y), d = Math.hypot(t.pos.x - o.position.x, t.pos.z - o.position.z); if (dy > P.floorTol || d > (this.target ? P.sight * 1.6 : P.sight)) continue;
        const eye = o.position.clone().setY(o.position.y + 1.5), to = t.pos.clone().setY(t.pos.y + 1.4).sub(eye), L = to.length(), hit = g.physics.raycast(eye, to, L, cc => !cc.trigger && !(cc.owner && cc.owner.debris)); if (hit && hit.distance < L - 0.3 && d > 2) continue; if (d < bd) { bd = d; best = t; } }
      if (best) { this.target = best; this.goal = best.pos.clone(); } else { this.target = null; const nz = g.noise; if (nz && g.time - nz.t < 1 && nz.pos.distanceTo(o.position) < P.hearing && Math.abs(nz.pos.y - 1.5 - o.position.y) < P.floorTol + 1.5) this.goal = nz.pos.clone().setY(o.position.y); } }
    let want = null, speed = 0;
    if (this.target) { const tp = this.target.pos, d = Math.hypot(tp.x - o.position.x, tp.z - o.position.z); this.goal = tp.clone();
      if (d < P.reach) { if (this.atk <= 0) this._attack(this.target); } else { want = tp; speed = P.runSpeed; } }
    else if (this.goal) { if (this.goal.distanceTo(o.position) < 0.8) this.goal = null; else { want = this.goal; speed = P.speed * 1.6; } }
    else { this.wanderT -= dt; if (this.wanderT < 0) { this.wanderT = 3 + Math.random() * 5; const a = Math.random() * TAU; this.wp = this.home.clone().add(V3(Math.cos(a) * 2.5, 0, Math.sin(a) * 2.5)); } if (this.wp && this.wp.distanceTo(o.position) > 0.6 && this.wanderT < 2.5) { want = this.wp; speed = P.speed * 0.6; } }
    let vel = null; if (want) { const d = V3(want.x - o.position.x, 0, want.z - o.position.z); if (d.lengthSq() > 0.01) { d.normalize(); if (this.side) d.applyAxisAngle(UP, this.side * 1.2); this.yaw = dampAngle(this.yaw, Math.atan2(d.x, d.z), 6, dt); vel = V3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(speed * (this.atk > P.rate - 0.6 ? 0.2 : 1)); } }
    this.entity.move(vel, dt); o.rotation.y = this.yaw;
    // preso: tenta contornar; porta fechada à frente → bate até abrir
    const moved = o.position.distanceTo(this.last); this.last.copy(o.position);
    if (vel && moved < speed * dt * 0.25) { this.stuck += dt; if (this.stuck > 0.5) { this.stuck = 0; this.side = this.side ? 0 : (Math.random() < 0.5 ? -1 : 1); this._door(); } } else if (this.side && Math.random() < dt * 0.8) this.side = 0;
    if (c) c.speed = damp(c.speed, vel ? vel.length() : 0, 8, dt);
  }
  _door() { const g = this.game, o = this.object, f = V3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); for (const e of g.entities) { if (e.type !== 'door' || !e.alive) continue; const s = e.getScript('Door'); if (!s || s.open) continue; const p = e.object.getWorldPosition(new THREE.Vector3()); if (p.distanceTo(o.position) > 2.2) continue;
      this.bang = (this.bang || 0) + 1; g.audio.play('knock', { position: p, volume: 0.6 }); if (this.bang >= 4) { this.bang = 0; s.params.locked = false; if (!s.open) s.onInteract(); } return; } }
  _attack(t) { const g = this.game, P = this.params, c = this.entity.character; this.atk = P.rate; if (c) c.play('attack', 0.7); this._act = 'attack'; g.after(0.35, () => { if (this.hp <= 0) return; const d = t.pos.distanceTo(this.object.position); if (d > P.reach + 0.5) return;
      if (t.id === 'local') g.player.damage(P.damage, this.entity); else if (g.room) g.room.send('__ph', { n: P.damage }, t.id); g.audio.play('hit', { position: t.pos, volume: 0.6 }); }); }
  onDamage(n, src) { const g = this.game; if (this.hp <= 0) return;
    if (!g.authority()) { if (g.room && (!src || !src.remote)) g.room.send('__zd', { id: this.entity.id, n }, g.room.host); return; }
    this.hp -= n; this.groanT = Math.min(this.groanT, 0.3); if (src && src.from) { this.goal = src.from.clone().setY(this.object.position.y); this.scan = 0; }
    if (this.hp <= 0) this.die(); }
  die() { const g = this.game, c = this.entity.character; this.hp = 0; this.entity.dead = true; if (c) { c.speed = 0; c.play('die', 0); } this._act = 'die'; g.audio.play('thud', { position: this.object.position, volume: 0.8 }); g.emit('zombieDeath', { entity: this.entity }); g.emit('death', { entity: this.entity });
    g.after(30, () => { if (!this.entity.alive) return; g.tween(this.object.position, { y: this.object.position.y - 0.6 }, 3).then(() => this.entity.alive && this.entity.destroy()); }); }
});
/** barril/botijão: explode ao levar dano */
registerScript('Explosive', { params: { hp: 20, radius: 6, damage: 130, force: 20, delay: 0.12 },
  start() { this.hp = this.params.hp; this.entity.tags.add('explosivo'); },
  onDamage(n, src) { const g = this.game; if (this.done) return; if (!g.authority()) { if (g.room && (!src || !src.remote)) g.room.send('__zd', { id: this.entity.id, n }, g.room.host); return; }
    this.hp -= n; if (this.hp > 0) return; this.done = true; const p = this.object.getWorldPosition(new THREE.Vector3()).setY(this.object.position.y + 0.5);
    g.after(this.params.delay, () => { if (this.entity.alive) this.entity.destroy(); g.explode(p, { radius: this.params.radius, damage: this.params.damage, force: this.params.force }); }); } });

// ================================================================================================ mochila
class Backpack {
  constructor(game) { this.game = game; game.inventory.on('change', () => { if (this.isOpen && this.draw) this.draw(); if (game.weapons) game.weapons._hud(); });
    // a tecla da mochila funciona com ela aberta (o jogo para de ler as ações enquanto há uma tela na frente)
    addEventListener('keydown', e => { if (e.repeat || game.state !== 'playing') return; const codes = game.input.bindings.inventory || []; if (!codes.includes(e.code)) return; if (game.ui.current && game.ui.current !== 'backpack') return; e.preventDefault(); this.toggle(); });
    game.on('update', () => { if (game.input.virtualSet.has('inventory')) this.toggle(); }); }
  toggle() { this.isOpen ? this.close() : this.open(); }
  open() { const g = this.game, ui = g.ui, inv = g.inventory; this.isOpen = true; g.input.unlock();
    const s = ui.screen('backpack', 'nx-scrim'); const draw = this.draw = () => { const items = inv.list(), W = g.weapons;
      s.innerHTML = `<div class="nx-card" style="width:min(640px,100%)"><h1 class="nx-title" style="font-size:44px">Mochila</h1><p class="nx-sub" style="margin-bottom:18px">${items.length}/${inv.capacity} espaços · vida ${Math.round(g.player.health)}/${g.player.maxHealth}</p>
        <div class="nx-bp" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px"></div>
        <div class="nx-menu" style="margin-top:22px"><button class="nx-btn nx-bpclose">Fechar (I)</button></div></div>`;
      const grid = s.querySelector('.nx-bp');
      for (const it of items) { const d = itemDef(it.name), wid = d.weapon, eq = wid && W.current === wid, el = document.createElement('div');
        Object.assign(el.style, { border: '1px solid ' + (eq ? 'var(--nx-accent)' : 'var(--nx-line)'), background: 'rgba(6,8,12,.6)', padding: '10px', borderRadius: '3px', display: 'flex', flexDirection: 'column', gap: '6px' });
        el.innerHTML = `<div style="font-size:26px">${d.icon || it.icon || '•'}</div><div style="font-size:14px">${it.name}${it.count > 1 ? ` <span style="color:var(--nx-dim)">×${it.count}</span>` : ''}</div><div style="font-size:12px;color:var(--nx-dim);min-height:2.4em">${d.desc || ''}</div>`;
        const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
        const btn = (label, fn) => { const b = document.createElement('button'); b.className = 'nx-act'; b.style.cssText = 'padding:4px 8px;font-size:12px'; b.textContent = label; b.onclick = () => { fn(); g.audio.play('click'); draw(); }; row.appendChild(b); };
        if (wid && wid !== 'bomb') btn(eq ? 'Na mão' : 'Equipar', () => W.equip(wid));
        if (d.heal) btn('Usar', () => { g.player.heal(d.heal); if (d.stamina) g.player.stamina = 1; inv.remove(it.name); g.ui.toast(`${it.name}: +${d.heal} de vida`); });
        if (!d.key) btn('Largar', () => this.drop(it.name)); el.appendChild(row); grid.appendChild(el); }
      if (!items.length) grid.innerHTML = '<div class="nx-empty" style="padding:12px;color:var(--nx-dim)">Vazia. Procure nos apartamentos: chaves, armas, munição, remédios e bombas.</div>';
      s.querySelector('.nx-bpclose').onclick = () => this.close(); };
    draw(); ui.show('backpack'); }
  close() { const g = this.game; this.isOpen = false; g.ui.hideScreens(); if (g.state === 'playing' && !g.input.touch) g.input.lock(); }
  /** larga 1 unidade (ou o pacote de munição) na frente do jogador */
  drop(name) { const g = this.game, inv = g.inventory, d = itemDef(name), n = d.ammo ? inv.count(name) : 1; if (!inv.remove(name, n)) return; if (d.weapon && !inv.has(name)) g.weapons.drop(d.weapon);
    const p = g.player.position.clone().add(V3(-Math.sin(g.player.yaw), 0, -Math.cos(g.player.yaw)).multiplyScalar(1)); const id = 'drop-' + Math.random().toString(36).slice(2, 8);
    g.items.spawn(name, p.toArray(), { count: n, id }); if (g.room) g.room.send('__drop', { name, p: p.toArray(), n, id }); }
}

// ================================================================================================ cooperativo em rede
function coop(game, room) {
  if (!room || room._coop) return; room._coop = true; const g = game, taken = new Set(), doors = new Map(), blocks = new Map();
  const zombies = () => g.entities.filter(e => e.zombie);
  // anfitrião → todos: estado dos zumbis 10x/s
  let acc = 0; g.on('update', ({ dt }) => { acc += dt; if (acc < 0.1 || !room.connected || !room.isHost || room.players.size === 0) return; acc = 0;
    room.send('__z', zombies().map(e => { const o = e.object, z = e.zombie; return [e.id, +o.position.x.toFixed(2), +o.position.y.toFixed(2), +o.position.z.toFixed(2), +o.rotation.y.toFixed(2), +((e.character && e.character.speed) || 0).toFixed(2), z._act || '', Math.round(z.hp)]; })); });
  room.on('__z', list => { if (room.isHost) return; for (const [id, x, y, z, yaw, s, a, hp] of list) { const e = g.find(id); if (!e || !e.zombie) continue; const Z = e.zombie; Z.net = { p: [x, y, z], y: yaw, s, a: a === 'die' ? '' : a }; if (a === 'attack') Z._act = ''; if (hp <= 0 && Z.hp > 0) { Z.hp = 0; Z.die(); } } });
  room.on('__zd', d => { const e = g.find(d.id); if (e && g.authority()) e.damage(d.n, { remote: true }); });
  room.on('__ph', d => { if (g.player && g.player.alive !== false) g.player.damage(d.n, 'zumbi'); });
  // itens, portas, blocos, explosões, tiros
  g.on('pickup', ({ entity }) => { if (!entity || entity._net) return; taken.add(entity.id); room.send('__pk', { id: entity.id }); });
  room.on('__pk', d => { taken.add(d.id); const e = g.find(d.id); if (e) { e._net = true; e.destroy(); } });
  room.on('__drop', d => g.items.spawn(d.name, d.p, { count: d.n, id: d.id }));
  g.on('door', ({ entity, open }) => { if (!entity || entity._netDoor) return; const s = entity.getScript('Door'); doors.set(entity.id, [open, s ? !!s.params.locked : false]); room.send('__door', { id: entity.id, open, locked: s ? !!s.params.locked : false }); });
  const setDoor = (id, open, locked) => { const e = g.find(id), s = e && e.getScript('Door'); doors.set(id, [open, locked]); if (!s) return; s.params.locked = locked; if (s.open !== open) { e._netDoor = true; s.open = open; g.audio.play(open ? 'door' : 'doorClose', { position: e.object.getWorldPosition(new THREE.Vector3()), volume: 0.7 }); e._netDoor = false; } };
  room.on('__door', d => setDoor(d.id, d.open, d.locked));
  g.on('explode', ev => { if (ev.remote) return; room.send('__boom', { p: ev.position.toArray(), r: ev.radius, d: ev.damage, f: ev.force }); });
  room.on('__boom', d => g.explode(d.p, { radius: d.r, damage: d.d, force: d.f, remote: true, entities: g.authority(), playerDamage: 1 }));
  g.on('blockHit', ({ structure, block }) => room.send('__blk', { s: structure.id, i: block.i }));
  room.on('__blk', d => { const s = g.structures.find(x => x.id === d.s), b = s && s.blocks[d.i]; if (b && b.alive) s.destroyBlock(b, null); });
  g.on('shot', ev => { if (ev.local) room.send('__shot', { a: ev.from, b: ev.to }); });
  room.on('__shot', d => { tracer(g, d.a, d.b); g.audio.play('shot', { position: V3(...d.a), volume: 0.8 }); g.noise = { pos: V3(...d.a), t: g.time, r: 26 }; });
  // quem entra recebe o estado do anfitrião
  room.on('enter', p => { if (!room.isHost) return; room.send('__snap', { taken: [...taken], doors: [...doors], structures: g.structures.map(s => [s.id, s.snapshot()]), zombies: zombies().map(e => [e.id, Math.round(e.zombie.hp)]), vars: g.vars.coop || {} }, p.id); });
  room.on('__snap', d => { for (const id of d.taken) { taken.add(id); const e = g.find(id); if (e) { e._net = true; e.destroy(); } } for (const [id, [o, l]] of d.doors) setDoor(id, o, l);
    for (const [id, s] of d.structures) { const st = g.structures.find(x => x.id === id); if (st) st.restore(s); } for (const [id, hp] of d.zombies) { const e = g.find(id); if (e && e.zombie && hp <= 0 && e.zombie.hp > 0) { e.zombie.hp = 0; e.zombie.die(); } } g.emit('coopSnapshot', d); });
  room.on('host', h => { if (h.me) g.ui.toast('Você agora é o anfitrião da sala'); });
}
