/*! Nexo · dinâmica e lógica em uma linha.
 *  Entidades:  e.physics({ mass, bounce, breakable:true, sound:'thud' }) · e.push([0,5,0]) · e.spin([0,90,0]) · e.update((dt,t)=>{})
 *              e.motion({ y: t => Math.sin(t) }) · e.path([[0,0,0],[5,0,0]], 2, { loop:true }) · e.follow(alvo) · e.orbit([0,0,0], 4, 30)
 *              e.every(1, fn) · e.after(2, fn) · e.sound({ src:'sons/motor.mp3', loop:true }) · e.break() · e.clone()
 *  Jogo:       game.explode(pos, { radius, force, damage }) · game.shoot({ from, dir, speed, gravity, onHit }) · game.trajectory(...)
 *              game.field({ type:'vortex', ... }) · game.spring(a, b, {...}) · game.group('#tag') · game.timeScale = 0.3 */
import { dentFromHit } from './deform.js';
import { THREE, clamp, clamp01, lerp, warn } from './core.js';
import { Entity, registerScript, Script } from './game.js';
import { localBox } from './physics.js';
import { explosionFX } from './fx.js';
import { F, Shape } from './forge.js';
import { Rig } from './generators.js';

const D2R = Math.PI / 180, V = (a) => a && a.isVector3 ? a.clone() : new THREE.Vector3(...(a || [0, 0, 0]));
const posOf = (q) => q && q.isVector3 ? q.clone() : Array.isArray(q) ? new THREE.Vector3(...q) : q && q.object ? q.object.getWorldPosition(new THREE.Vector3()) : q && q.position ? q.position.clone() : new THREE.Vector3();

// =============================================================================================
//  scripts genéricos
// =============================================================================================
registerScript('Fn', { params: {}, start() { this.t = 0; }, update(dt) { this.t += dt; this.params.fn && this.params.fn.call(this.entity, dt, this.t, this.entity); } });
registerScript('Rig', { params: {}, update(dt) { const e = this.entity; if (e.rig) e.rig.updateFn(this.object, e.anim, dt); } });
registerScript('Motion', { params: {}, start() { this.t = 0; this.p0 = this.object.position.clone(); this.r0 = this.object.rotation.clone(); this.s0 = this.object.scale.clone(); },
  update(dt) { this.t += dt; const f = this.params, t = this.t, o = this.object;
    if (f.x) o.position.x = this.p0.x + f.x(t); if (f.y) o.position.y = this.p0.y + f.y(t); if (f.z) o.position.z = this.p0.z + f.z(t);
    if (f.rx) o.rotation.x = this.r0.x + f.rx(t) * D2R; if (f.ry) o.rotation.y = this.r0.y + f.ry(t) * D2R; if (f.rz) o.rotation.z = this.r0.z + f.rz(t) * D2R;
    if (f.s) o.scale.copy(this.s0).multiplyScalar(f.s(t)); if (f.sx) o.scale.x = this.s0.x * f.sx(t); if (f.sy) o.scale.y = this.s0.y * f.sy(t); if (f.sz) o.scale.z = this.s0.z * f.sz(t);
    if (this.entity.colliders.length && this.game.frame % 3 === 0) this.entity.syncColliders(); } });
registerScript('PathFollow', { params: { points: [], speed: 2, loop: true, face: true, pingpong: false }, start() { this.i = 1; this.dir = 1; },
  update(dt) { const P = this.params.points; if (P.length < 2) return; const o = this.object, target = V(P[this.i]), d = target.clone().sub(o.position), L = d.length(), step = this.params.speed * dt;
    if (this.params.face && L > 1e-3) o.rotation.y = Math.atan2(d.x, d.z);
    if (L <= step) { o.position.copy(target); this.i += this.dir; if (this.i >= P.length || this.i < 0) { if (this.params.pingpong) { this.dir *= -1; this.i += this.dir * 2; } else if (this.params.loop) this.i = 0; else { this.enabled = false; this.entity.emit('arrive', {}); } } }
    else o.position.addScaledVector(d, step / L);
    if (this.entity.ctrl) this.entity.ctrl.position.copy(o.position); if (this.entity.colliders.length) this.entity.syncColliders(); } });
registerScript('Follow', { params: { target: 'player', distance: 2, speed: 3, face: true },
  update(dt) { const t = this.params.target === 'player' ? this.game.player.position : posOf(typeof this.params.target === 'string' ? this.game.find(this.params.target) : this.params.target), o = this.object, d = t.clone().sub(o.position); d.y = 0; const L = d.length();
    if (this.params.face && L > 0.01) o.rotation.y = Math.atan2(d.x, d.z); if (L > this.params.distance) { const v = d.multiplyScalar(this.params.speed / L); if (this.entity.ctrl) this.entity.move(v, dt); else o.position.addScaledVector(v, dt); } } });
registerScript('Orbit', { params: { center: [0, 0, 0], radius: 4, speed: 30, height: null, face: true }, start() { const c = V(this.params.center), p = this.object.position; this.a = Math.atan2(p.z - c.z, p.x - c.x); },
  update(dt) { const c = V(this.params.center), o = this.object; this.a += this.params.speed * D2R * dt; o.position.set(c.x + Math.cos(this.a) * this.params.radius, this.params.height ?? o.position.y, c.z + Math.sin(this.a) * this.params.radius); if (this.params.face) o.rotation.y = -this.a; } });
/** anda à toa pelo chão (animais), desviando de obstáculos; fly = voa em círculos */
registerScript('Wander', { params: { speed: 1.2, radius: 8, fly: false, height: 4 }, start() { this.home = this.object.position.clone(); this.target = null; this.wait = Math.random() * 2; this.yaw = this.object.rotation.y; this.t = Math.random() * 10; },
  update(dt) { const o = this.object, a = this.entity.anim || (this.entity.anim = { speed: 0, phase: 0, t: 0 }), ph = this.game.physics; this.t += dt;
    if (this.params.fly) { const r = this.params.radius, s = this.params.speed / r; const x = this.home.x + Math.cos(this.t * s) * r, z = this.home.z + Math.sin(this.t * s) * r, y = (ph.groundAt(x, z) ?? 0) + this.params.height + Math.sin(this.t * 0.7) * 0.8; o.lookAt(x, y, z); o.position.set(x, y, z); a.speed = this.params.speed; return; }
    if (this.wait > 0) { this.wait -= dt; a.speed = Math.max(0, a.speed - dt * 3); }
    else { if (!this.target) { const ang = Math.random() * Math.PI * 2, d = Math.random() * this.params.radius; this.target = new THREE.Vector3(this.home.x + Math.cos(ang) * d, 0, this.home.z + Math.sin(ang) * d); }
      const d = this.target.clone().sub(o.position); d.y = 0; const L = d.length(); if (L < 0.4) { this.target = null; this.wait = 1 + Math.random() * 4; }
      else { const want = Math.atan2(d.x, d.z); let diff = want - this.yaw; while (diff > Math.PI) diff -= Math.PI * 2; while (diff < -Math.PI) diff += Math.PI * 2; this.yaw += clamp(diff, -2.5 * dt, 2.5 * dt);
        a.speed = Math.min(this.params.speed, a.speed + dt * 2); const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        const hit = ph.raycast(o.position.clone().add(new THREE.Vector3(0, 0.4, 0)), fwd, 1.2, c => c.owner !== this.entity); if (hit && hit.owner !== 'ground') { this.target = null; this.yaw += Math.PI * 0.6; }
        else o.position.addScaledVector(fwd, a.speed * dt); } }
    o.rotation.y = this.yaw; const gy = ph.groundAt(o.position.x, o.position.z); o.position.y = gy ?? 0; } });

/** veículo arcade: e.drive() entra; WASD dirige, Espaço freia, E sai. params: maxSpeed (m/s), accel, turn */
// =============================================================================================
//  métodos de uma linha nas entidades
// =============================================================================================
const EP = Entity.prototype;
/** física dinâmica: { mass:1, bounce:0.25, friction:0.6, shape:'box'|'sphere', velocity, spin (graus/s), gravityScale, drag, buoyancy,
 *                     sound:'thud' (ao bater), breakable:true|{ pieces, strength, sound, life }, explodeOnHit: {...} } */
EP.physics = function (o = {}) {
  const g = this.game, ph = g.physics; if (this.body) ph.bodies = ph.bodies.filter(b => b !== this.body);
  for (const c of this.colliders) ph.removeCollider(c); this.colliders = [];
  this.object.updateMatrixWorld(true); const lb = localBox(this.object), sz = lb.isEmpty() ? new THREE.Vector3(0.5, 0.5, 0.5) : lb.getSize(new THREE.Vector3()), ct = lb.isEmpty() ? new THREE.Vector3() : lb.getCenter(new THREE.Vector3()), sc = this.object.scale;
  const shape = o.shape || (this.type === 'sphere' ? 'sphere' : 'box'), size = [Math.max(0.02, sz.x * sc.x), Math.max(0.02, sz.y * sc.y), Math.max(0.02, sz.z * sc.z)];
  this._hitSound = o.sound ?? null; this._breakable = o.breakable ? { pieces: 8, strength: 5, ...(o.breakable === true ? {} : o.breakable) } : null; this._explodeOnHit = o.explodeOnHit || null; this._lastHit = 0;
  const self = this;
  this.body = ph.addBody({ object: this.object, shape, size, radius: o.radius ?? Math.max(...size) / 2, offset: ct.toArray(), mass: o.mass ?? 1, restitution: o.bounce ?? o.restitution ?? (shape === 'sphere' ? 0.5 : 0.2), friction: o.friction ?? 0.6,
    velocity: o.velocity, spin: o.spin ? o.spin.map(v => v * D2R) : undefined, gravityScale: o.gravityScale ?? 1, drag: o.drag ?? 0.02, buoyancy: o.buoyancy ?? 1, owner: this, onHit: (speed, n, other, p) => self._onHit(speed, n, other, p) });
  return this;
};
EP._onHit = function (speed, n, other, point) {
  const g = this.game; this.emit('hit', { speed, normal: n, other, point }); if (this._deform) dentFromHit(this, speed, n, point);
  if (this._hitSound && g.time - this._lastHit > 0.08) { this._lastHit = g.time; g.audio.play(this._hitSound, { position: this.object.position.clone(), volume: clamp(speed / 7, 0.15, 1) }); }
  if (this._explodeOnHit && speed > (this._explodeOnHit.minSpeed ?? 2)) { g._queue.push(() => { if (this.alive) { g.explode(this.object.position.clone(), this._explodeOnHit); this.destroy(); } }); return; }
  if (this._breakable && speed >= this._breakable.strength) g._queue.push(() => this.break({ impact: speed }));
};
/** impulso (m/s × massa) */
/** empurrão (impulso). at: ponto no mundo ou 'top' (empurra no alto: tomba em vez de deslizar) */
EP.push = function (v, at) { if (this.body) { let pt = at; if (at === 'top') { const b = this.body; pt = b.pos.clone().add(new THREE.Vector3(0, b.half ? b.half.y * 0.9 : b.radius || 0, 0).applyQuaternion(b.quat)); } else if (Array.isArray(at)) pt = new THREE.Vector3(...at); if (this.body.sleeping !== undefined) this.body.sleeping = false; this.body.sleep = 0; this.game.physics.applyImpulse(this.body, Array.isArray(v) ? v : v.toArray(), pt); } else if (this.ctrl) this.ctrl.velocity.add(V(v)); return this; };
/** giro: com física ajusta a velocidade angular; sem física gira continuamente (graus/s) */
EP.spin = function (v = [0, 90, 0]) { if (this.body) { this.body.angVel.set(v[0] * D2R, v[1] * D2R, v[2] * D2R); this.body.sleep = 0; } else this.addScript('Rotate', { speed: v }); return this; };
/** função por quadro: e.update((dt, t, e) => {...}) */
EP.update = function (fn) { this.addScript('Fn', { fn }); return this; };
/** movimento por fórmula no tempo (deslocamentos relativos; rotações em graus) */
EP.motion = function (f) { this.addScript('Motion', f); return this; };
EP.path = function (points, speed = 2, o = {}) { this.addScript('PathFollow', { points, speed, ...o }); return this; };
EP.follow = function (target = 'player', o = {}) { this.addScript('Follow', { target, ...o }); return this; };
EP.orbit = function (center = [0, 0, 0], radius = 4, speed = 30, o = {}) { this.addScript('Orbit', { center, radius, speed, ...o }); return this; };
EP.every = function (s, fn) { const h = this.game.every(s, () => { if (!this.alive) { h.cancel(); return; } fn.call(this, this); }); return this; };
EP.after = function (s, fn) { this.game.after(s, () => { if (this.alive) fn.call(this, this); }); return this; };
/** some depois de s segundos (com encolhimento) */
EP.lifetime = function (s) { this.game.after(s, () => { if (!this.alive) return; const o = this.object, s0 = o.scale.clone(), t = { k: 1 }; this.update(() => o.scale.copy(s0).multiplyScalar(Math.max(0.01, t.k))); this.game.tween(t, { k: 0.01 }, 0.35).then(() => this.destroy()); }); return this; };
/** som preso ao objeto: { src:'coin'|'sons/x.mp3', loop, start, end, volume, distance, rate, autoplay:true } */
EP.sound = function (o) { const s = this.game.audio.source({ ...(typeof o === 'string' ? { src: o } : o), object: this.object }); (this.sounds = this.sounds || []).push(s); this.on('destroy', () => s.stop()); return this; };
EP.breakable = function (o = {}) { this._breakable = { pieces: 8, strength: 5, ...o }; return this; };
/** quebra em pedaços com física */
EP.break = function (o = {}) { return this.game.shatter(this, o); };
/** cópia (mesma malha) — com ou sem física */
EP.clone = function (o = {}) { const sh = this.shape; let e; if (sh) e = sh.clone().at(...(o.position || this.object.position.toArray())).spawn({ name: this.name }); else { const obj = this.object.clone(true); if (o.position) obj.position.set(...o.position); e = this.game.wrap(obj, { name: this.name }); } if (o.physics) e.physics(o.physics === true ? {} : o.physics); return e; };
/** dirige um veículo (carro, ônibus...) */
EP.damage = function (n, src) { for (const s of this.scripts) if (s.onDamage) s.onDamage(n, src); this.emit('hit', { amount: n, source: src }); if (this._breakable && n >= this._breakable.strength * 4) this.game._queue.push(() => this.break({})); return this; };

// =============================================================================================
//  grupos: game.group('#moedas').each(...).update(...).physics(...)
// =============================================================================================
export class Group {
  constructor(game, list) { this.game = game; this.list = list; }
  get length() { return this.list.length; }
  each(fn) { this.list.forEach(fn); return this; }
  filter(fn) { return new Group(this.game, this.list.filter(fn)); }
  center() { const c = new THREE.Vector3(); for (const e of this.list) c.add(e.object.position); return c.divideScalar(Math.max(1, this.list.length)); }
}
for (const m of ['physics', 'push', 'spin', 'update', 'motion', 'path', 'follow', 'orbit', 'every', 'after', 'lifetime', 'sound', 'breakable', 'break', 'destroy', 'addScript', 'setPosition', 'setRotation', 'lookAt', 'damage', 'on', 'deformable'])
  Group.prototype[m] = function (...a) { for (const e of this.list) e[m] && e[m](...a); return this; };
Group.prototype.move = function (x = 0, y = 0, z = 0) { for (const e of this.list) { e.object.position.add(new THREE.Vector3(x, y, z)); e.syncColliders(); } return this; };

// =============================================================================================
//  instalação no jogo
// =============================================================================================
const FRACT = new WeakMap();
export function installDynamics(game) {
  Rig.GAME = game; game.timeScale = 1; game._queue = []; game.debris = []; game._shots = []; game.updaters = game.updaters || [];
  game.updaters.push(dt => {
    for (const f of game._queue.splice(0)) try { f(); } catch (e) { console.error(e); }
    // destroços: somem depois do tempo de vida
    for (const d of game.debris) { d.age += dt; if (d.age > d.life - 0.5) d.mesh.scale.setScalar(Math.max(0.01, d.s0 * (d.life - d.age) / 0.5)); if (d.age >= d.life) { game.scene.remove(d.mesh); game.physics.bodies = game.physics.bodies.filter(b => b !== d.body); d.dead = true; } }
    if (game.debris.some(d => d.dead)) game.debris = game.debris.filter(d => !d.dead);
    updateShots(game, dt);
    // (tremor de câmera: camfx.js, aplicado depois da câmera do jogador)
  });
  /** atalho de teclado/mouse/controle em uma linha: game.key('KeyB', () => ...) · game.key('fire', ...) · { hold:true } repete enquanto segura */
  game.key = (code, fn, o = {}) => { game.updaters.push(dt => { if (game.state !== 'playing' || game.ui.blocking) return; if (o.hold ? game.input.held(code) : game.input.pressed(code)) fn(dt); }); return game; };
  /** grupo de entidades: '#tag', 'Nome', lista ou função filtro */
  game.group = (q) => new Group(game, typeof q === 'function' ? game.entities.filter(q) : Array.isArray(q) ? q.map(x => game.find(x)).filter(Boolean) : typeof q === 'string' && q.startsWith('#') ? game.findAll(q) : game.entities.filter(e => e.name === q || e.type === q));
  game.field = (o) => game.physics.addField(o);
  game.spring = (a, b, o) => game.physics.addSpring(a.body || a, b.body || b, o);
  /** corda: cadeia de n esferas entre um ponto fixo e uma entidade */
  game.rope = (anchor, e, o = {}) => { const n = o.segments ?? 6, A = V(anchor), B = e.body ? e.body.pos : e.object.position, prev = []; let last = [A.x, A.y, A.z];
    for (let i = 1; i < n; i++) { const p = A.clone().lerp(B, i / n), node = F.sphere(o.radius ?? 0.04).mat(o.material || 'leather', { color: o.color ?? '#6a4a2a' }).at(p.x, p.y, p.z).spawn({ physics: { mass: 0.1, shape: 'sphere', drag: 0.3 } }); game.physics.addSpring(Array.isArray(last) ? last : last.body, node.body, { k: o.k ?? 300, damping: 3, rope: true }); prev.push(node); last = node; }
    game.physics.addSpring(Array.isArray(last) ? last : last.body, e.body, { k: o.k ?? 300, damping: 3, rope: true }); return prev; };
  /** explosão: onda de choque empurra corpos e personagens, causa dano, quebra o que for quebrável */
  game.explode = (pos, o = {}) => { const P = posOf(pos), R = o.radius ?? 6, force = o.force ?? 14, dmg = o.damage ?? 60;
    if (o.fx !== false) { const sc = o.scale ?? R / 6; if (typeof o.fx === 'string' && o.fx !== 'explosion') game.fx.emit(o.fx, { position: P.toArray(), scale: sc }); explosionFX(game.fx, P, sc); }
    if (o.sound !== false) game.audio.play(o.sound || 'explosion', { position: P, volume: 1 }); game.shake(o.shake ?? clamp(1.2 - game.camera.position.distanceTo(P) / (R * 4), 0, 1));
    for (const b of game.physics.bodies) { const d = b.pos.clone().sub(P), L = d.length(); if (L > R) continue; const k = (1 - L / R); d.y = Math.abs(d.y) + 0.5; d.normalize(); b.vel.addScaledVector(d, force * k / Math.max(0.3, Math.sqrt(b.mass))); b.angVel.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(force * k)); b.sleep = 0; }
    // multijogador: só quem tem autoridade (anfitrião) aplica dano nas entidades; os outros só veem e sofrem no próprio jogador
    const ents = o.entities ?? (game.authority ? game.authority() : true);
    for (const e of ents ? [...game.entities] : []) { if (!e.alive || e.debris) continue; const L = e.object.getWorldPosition(new THREE.Vector3()).distanceTo(P); if (L > R) continue; const k = 1 - L / R;
      if (e._breakable && !e.body) game._queue.push(() => e.break({ from: P, force: force * k })); else if (e._breakable && e.body) game._queue.push(() => e.break({ from: P, force: force * k }));
      if (e._deform && k > 0.15) { const ep = e.object.getWorldPosition(new THREE.Vector3()), into = ep.clone().sub(P).normalize(); game._queue.push(() => game.dent(e, ep.clone().addScaledVector(into, -2), into, { depth: e._deform.maxDepth * k, radius: e._deform.radius * (1 + k) })); }
      if (dmg) e.damage(dmg * k, 'explosion'); if (e.ctrl) { const d = e.object.position.clone().sub(P).setY(0.6).normalize(); e.ctrl.velocity.addScaledVector(d, force * k * 0.6); } }
    const pl = game.player; if (pl && pl.position) { const L = pl.position.distanceTo(P); if (L < R) { const k = 1 - L / R, d = pl.position.clone().sub(P).setY(0.5).normalize(); pl.ctrl.velocity.addScaledVector(d, force * k * 0.7); if (dmg && pl.damage) pl.damage(dmg * k * (o.playerDamage ?? 1)); } }
    game.emit('explode', { position: P, radius: R, damage: dmg, force, remote: !!o.remote }); };
  /** quebra uma entidade em pedaços com física (usa a forma original, cache por forma) */
  game.shatter = (e, o = {}) => { if (!e || !e.alive || e._broken) return; e._broken = true; const br = { pieces: 8, life: 5, ...(e._breakable || {}), ...o };
    const obj = e.object; obj.updateMatrixWorld(true); let shape = e.shape; if (!shape) shape = F.fromObject(obj); else shape = shape.clone(); shape.place = { p: [0, 0, 0], r: [0, 0, 0], s: 1 };
    let pieces = e.shape && FRACT.get(e.shape);
    if (!pieces) { const tris = shape.triangles; let list;
      if (tris > (br.maxTris ?? 20000)) { const b = shape.box, s = b.getSize(new THREE.Vector3()), n = Math.round(Math.cbrt(br.pieces)) || 2; list = []; const m = shape.parts[0] ? shape.parts[0].mat : { preset: 'default', opts: {} };
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) { const c = F.cube(s.x / n, s.y / n, s.z / n).move(b.min.x + (i + 0.5) * s.x / n, b.min.y + (j + 0.5) * s.y / n, b.min.z + (k + 0.5) * s.z / n); c.parts[0].mat = m; list.push(c); } }
      else { try { list = shape.fracture(br.pieces, (br.seed ?? 1), { inner: br.inner, innerColor: br.innerColor }); } catch (err) { warn('fratura falhou: ' + err.message); list = [shape]; } }
      pieces = list.filter(p => p.triangles > 0).map(p => { const c = new THREE.Vector3(...p.center3); p.move(-c.x, -c.y, -c.z); const m = p.mesh(); return { mesh: m, center: c, size: p.size }; });
      if (e.shape) FRACT.set(e.shape, pieces); }
    const base = e.body ? e.body.vel.clone() : new THREE.Vector3(), from = o.from ? posOf(o.from) : null, wq = obj.getWorldQuaternion(new THREE.Quaternion()), ws = obj.getWorldScale(new THREE.Vector3());
    for (const pc of pieces) { const m = pc.mesh.clone(); const wp = pc.center.clone().multiply(ws).applyQuaternion(wq).add(obj.getWorldPosition(new THREE.Vector3())); m.position.copy(wp); m.quaternion.copy(wq); m.scale.copy(ws); game.scene.add(m);
      const out = from ? wp.clone().sub(from).normalize() : wp.clone().sub(obj.getWorldPosition(new THREE.Vector3())).normalize(); const f = (o.force ?? 2) * (0.6 + Math.random() * 0.8);
      const body = game.physics.addBody({ object: m, shape: 'box', size: pc.size.map((v, i) => Math.max(0.01, v * [ws.x, ws.y, ws.z][i])), mass: 0.2, restitution: 0.25, friction: 0.7, velocity: base.clone().addScaledVector(out, f).add(new THREE.Vector3(0, f * 0.4, 0)).toArray(), spin: [(Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12], drag: 0.05, owner: 'debris' });
      game.debris.push({ mesh: m, body, age: 0, life: br.life + Math.random(), s0: 1 }); }
    while (game.debris.length > (game.maxDebris ?? 400)) { const d = game.debris.shift(); game.scene.remove(d.mesh); game.physics.bodies = game.physics.bodies.filter(b => b !== d.body); }
    game.audio.play(br.sound || e._hitSound === 'glass' && 'glass' || 'break', { position: obj.getWorldPosition(new THREE.Vector3()) }); if (br.fx !== false) game.fx.burst(br.fx || 'dust', obj.getWorldPosition(new THREE.Vector3()).toArray(), { scale: 0.5 });
    e.emit('break', {}); game.emit('break', { entity: e }); e.destroy(); };
  /** tiro / projétil: { from, dir | to, speed:60, gravity:-9.8 (0 = reto), drag, radius, damage:25, force:4, bounce:0, life:4, color, trail:true, model: Shape, explode:{...}, onHit(hit) } */
  game.shoot = (o = {}) => { const from = posOf(o.from ?? game.camera.position), dir = o.to ? posOf(o.to).sub(from).normalize() : o.dir ? V(o.dir).normalize() : new THREE.Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion);
    let mesh = null; if (o.model) { mesh = (o.model instanceof Shape ? o.model.mesh() : o.model.clone()); mesh.position.copy(from); game.scene.add(mesh); }
    const s = { p: from.clone(), v: dir.multiplyScalar(o.speed ?? 60), o: { gravity: -9.8, damage: 25, force: 4, life: 4, bounce: 0, radius: 0.03, trail: true, color: [3, 2.2, 1.2], ...o }, age: 0, mesh, bounces: 0 };
    game._shots.push(s); if (o.sound !== false) game.audio.play(o.sound || 'shoot', { position: from }); return s; };
  /** pontos da trajetória balística (para mira, previsão): trajectory(from, velocidade[x,y,z], gravidade, passos, dt) */
  game.trajectory = (from, vel, gravity = -9.8, steps = 40, dt = 0.05) => { const p = posOf(from), v = V(vel), out = [p.toArray()]; for (let i = 0; i < steps; i++) { v.y += gravity * dt; p.addScaledVector(v, dt); out.push(p.toArray()); const g = game.physics.groundAt(p.x, p.z); if (g !== null && p.y < g) break; } return out; };
}
function updateShots(game, dt) {
  if (!game._shots.length) return;
  for (const s of game._shots) {
    s.age += dt; const o = s.o; if (s.age > o.life) { s.dead = true; continue; }
    const p0 = s.p.clone(); s.v.y += o.gravity * dt; if (o.drag) s.v.multiplyScalar(Math.max(0, 1 - o.drag * dt)); const step = s.v.clone().multiplyScalar(dt), L = step.length();
    let hit = game.physics.raycast(p0, step.clone().normalize(), L, c => !(o.owner && c.owner === o.owner) && c.owner !== 'debris');
    // personagens (cápsulas)
    for (const ch of game.characters) { if (!ch.alive || ch === o.owner) continue; const cp = ch.object.position, d = distSegToVertical(p0, s.p.clone().add(step), cp, cp.y + 0.1, cp.y + (ch.character ? ch.character.height : 1.7)); if (d.dist < 0.3 && (!hit || d.t * L < hit.distance)) hit = { point: d.point, normal: step.clone().normalize().negate(), distance: d.t * L, owner: ch }; }
    if (hit) {
      const ent = hit.owner && hit.owner.isEntity !== false && hit.owner.game ? hit.owner : (hit.body && hit.body.owner && hit.body.owner.game ? hit.body.owner : null);
      if (hit.body) game.physics.applyImpulse(hit.body, step.clone().normalize().multiplyScalar(o.force));
      if (ent && ent._deform && o.dent !== false) { const D = ent._deform; game._queue.push(() => game.dent(ent, hit.point, step.clone().normalize(), { depth: Math.min(D.maxDepth, 0.012 * (o.force ?? 4) * D.strength + 0.02), radius: Math.min(D.radius, 0.12 + 0.02 * (o.force ?? 4)), crumple: 0.15 })); }
      if (ent) { ent.damage(o.damage, 'tiro'); if (ent.ctrl) ent.ctrl.velocity.addScaledVector(step.clone().normalize(), o.force * 0.3); if (ent._breakable) game._queue.push(() => ent.break({ from: hit.point, force: o.force })); }
      if (o.fx !== false) game.fx.burst(o.fx || 'hit', hit.point.toArray(), { scale: 0.6 });
      if (o.onHit) o.onHit({ ...hit, entity: ent, shot: s });
      if (o.explode) { game.explode(hit.point, o.explode); s.dead = true; }
      else if (s.bounces < o.bounce) { s.bounces++; const n = hit.normal; s.v.sub(n.clone().multiplyScalar(2 * s.v.dot(n))).multiplyScalar(0.6); s.p.copy(hit.point).addScaledVector(n, 0.02); }
      else { s.dead = true; game.audio.play(o.hitSound || 'hit', { position: hit.point, volume: 0.5 }); }
    } else s.p.add(step);
    if (s.mesh) { s.mesh.position.copy(s.p); s.mesh.lookAt(s.p.clone().add(s.v)); }
    if (o.trail) game.fx.trail(p0, s.p, o.radius * 1.5, o.color);
    if (s.dead && s.mesh) game.scene.remove(s.mesh);
  }
  game._shots = game._shots.filter(s => !s.dead);
}
function distSegToVertical(a, b, c, y0, y1) { let best = { dist: Infinity }; for (let i = 0; i <= 8; i++) { const t = i / 8, p = a.clone().lerp(b, t), y = clamp(p.y, y0, y1), d = Math.hypot(p.x - c.x, p.y - y, p.z - c.z); if (d < best.dist) best = { dist: d, t, point: p }; } return best; }
export { FRACT };
