/*! Nexo · veículos dirigíveis e pilotáveis com animação de entrada, peças animadas, pegar/soltar/arremessar objetos,
 *  voo do jogador e atalhos de hora do dia e clima.
 *
 *  G.car().at(0,0,0).spawn({ scripts:['Vehicle'] })      // E perto da porta: anda até ela, abre, senta, fecha e dirige
 *  G.airplane().at(0,0,40).spawn({ scripts:['Airplane'] })  // E: abre a cabine, senta e pilota (W/S motor, A/D rolar, mouse/setas arfagem)
 *  e.animatePart('porta_fe', { ry:-65 }, 0.6)  ·  e.openPart('porta_fe')  ·  e.closePart('porta_fe')
 *  game.player.toggleFly()  ·  game.weather('chuva')  ·  game.timeOfDay('por-do-sol')  ·  game.worldKeys() (1–9 trocam hora/clima) */
import { THREE, PI, clamp, clamp01, lerp, damp, dampAngle } from './core.js';
import { registerScript, Entity } from './game.js';
import { Player } from './controllers.js';

const D2R = PI / 180, EP = Entity.prototype, ss = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const V = a => a.isVector3 ? a.clone() : new THREE.Vector3(...a);

// =============================================================================================
//  peças animadas (Model): porta, capô, cabine, hélice...
// =============================================================================================
EP.part = function (name) { return this.object.getObjectByName(name); };
/** anima uma peça até { rx, ry, rz (graus), x, y, z (metros) } relativos ao repouso, em `secs` → Promise */
EP.animatePart = function (name, to = {}, secs = 0.6) {
  const n = this.part(name); if (!n) return Promise.resolve(null); const ud = n.userData;
  if (!ud.rest) ud.rest = { p: n.position.clone(), q: n.quaternion.clone() };
  const from = { p: n.position.clone(), q: n.quaternion.clone() }, qt = ud.rest.q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((to.rx || 0) * D2R, (to.ry || 0) * D2R, (to.rz || 0) * D2R))), pt = ud.rest.p.clone().add(new THREE.Vector3(to.x || 0, to.y || 0, to.z || 0));
  const token = ud._anim = {}; let t = 0;
  return new Promise(res => { const step = dt => { if (ud._anim !== token) return true; t += dt; const k = ss(0, 1, t / Math.max(0.001, secs)); n.position.lerpVectors(from.p, pt, k); n.quaternion.slerpQuaternions(from.q, qt, k); if (t >= secs) { res(n); return true; } return false; };
    (this.game._partAnims ||= []).push(step); });
};
/** abre (k=1) ou fecha (k=0) uma peça que sabe abrir (userData.open em graus, axis 'x'|'y'|'z') */
EP.openPart = function (name, k = 1, secs = 0.6) { const n = this.part(name); if (!n) return Promise.resolve(null); const d = n.userData, ax = d.axis || 'y'; return this.animatePart(name, { ['r' + ax]: (d.open ?? 70) * k }, secs); };
EP.closePart = function (name, secs = 0.5) { return this.openPart(name, 0, secs); };

// =============================================================================================
//  entrar/sair: anda até o soquete de entrada, abre a porta, senta no soquete do banco, fecha
// =============================================================================================
function socketWorld(obj, name) { const s = obj.userData.sockets && obj.userData.sockets[name]; if (!s) return null; obj.updateMatrixWorld(true); return new THREE.Vector3(...s.position).applyMatrix4(obj.matrixWorld); }
function socketLocal(obj, name) { const s = obj.userData.sockets && obj.userData.sockets[name]; return s ? new THREE.Vector3(...s.position) : null; }
function boardStart(sc, seatName, door) {
  const g = sc.game, P = g.player, o = sc.object; sc.prevMode = P.mode; if (!P.character) P.setCharacter(P.o.character || {});
  const ch = sc.ch = P.character; P.setMode('none'); P.inVehicle = sc; ch.root.visible = true; ch.head && (ch.head.visible = true);
  sc.entry = socketWorld(o, sc.entryName) || o.position.clone().add(new THREE.Vector3(2, 0, 0)); sc.entry.y = g.physics.groundAt(sc.entry.x, sc.entry.z) ?? o.position.y;
  sc.walkFrom = ch.root.position.clone(); sc.seatLocal = socketLocal(o, seatName); sc.door = door; sc.state = 'entering'; sc.t = 0;
  ch.doorSide = 1; ch.speed = 0; g.emit('vehicleEnter', { vehicle: sc.entity });
}
/** linha do tempo de entrada; devolve true quando terminou */
function boardUpdate(sc, dt, lean = 0) {
  const g = sc.game, ch = sc.ch, o = sc.object, H = ch.height; sc.t += dt; const t = sc.t;
  const faceDoor = Math.atan2(o.position.x - sc.entry.x, o.position.z - sc.entry.z);
  if (t < 0.7) { const k = ss(0, 0.7, t); ch.root.position.lerpVectors(sc.walkFrom, sc.entry, k); ch.speed = 1.3 * (1 - k); ch.root.rotation.y = dampAngle(ch.root.rotation.y, faceDoor, 10, dt); ch.update(dt); return false; }
  if (!sc._opened) { sc._opened = true; ch.speed = 0; ch.play('openDoor'); if (sc.door) setTimeout(() => sc.entity.openPart(sc.door, 1, 0.55), 280); g.audio.play('door', { position: o.position, volume: 0.6 }); }
  if (t < 1.45) { ch.root.rotation.y = dampAngle(ch.root.rotation.y, faceDoor, 10, dt); ch.update(dt); return false; }
  if (!sc._seated) { sc._seated = true; const wp = ch.root.position.clone(), wr = ch.root.rotation.y; o.add(ch.root); o.updateMatrixWorld(true); ch.root.position.copy(o.worldToLocal(wp)); ch.root.rotation.set(0, wr - o.rotation.y, 0); sc.fromLocal = ch.root.position.clone(); sc.fromYaw = ch.root.rotation.y; ch.play('enterCar'); }
  const seat = sc.seatLocal.clone().add(new THREE.Vector3(0, -0.075 * H - 0.02, -0.1)), k = ss(1.45, 2.55, t);
  const mid = sc.fromLocal.clone().lerp(seat, 0.5); mid.y = Math.max(sc.fromLocal.y, seat.y) + 0.15 + lean;
  const a = sc.fromLocal.clone().lerp(mid, k), b = mid.clone().lerp(seat, k); ch.root.position.copy(a.lerp(b, k)); ch.root.rotation.y = lerp(sc.fromYaw, 0, ss(1.45, 2.3, t)); ch.update(dt);
  if (t > 2.55 && !sc._closed) { sc._closed = true; ch.play('drive'); if (sc.door) sc.entity.closePart(sc.door, 0.45).then(() => g.audio.play('doorClose', { position: o.position, volume: 0.6 })); }
  if (t > 3.0) { sc._opened = sc._seated = sc._closed = false; return true; }
  return false;
}
function alightStart(sc) { sc.state = 'exiting'; sc.t = 0; sc.ch.play('exitCar'); if (sc.door) sc.entity.openPart(sc.door, 1, 0.5); sc.game.audio.play('door', { position: sc.object.position, volume: 0.6 }); sc.exitFrom = sc.ch.root.position.clone(); const e = socketLocal(sc.object, sc.entryName); sc.exitTo = e ? e.clone().setY(0) : new THREE.Vector3(2, 0, 0); }
function alightUpdate(sc, dt) {
  const g = sc.game, ch = sc.ch, o = sc.object, P = g.player; sc.t += dt; const t = sc.t, k = ss(0.35, 1.3, t);
  const mid = sc.exitFrom.clone().lerp(sc.exitTo, 0.5); mid.y = Math.max(sc.exitFrom.y, 0) + 0.15; const a = sc.exitFrom.clone().lerp(mid, k), b = mid.clone().lerp(sc.exitTo, k); ch.root.position.copy(a.lerp(b, k));
  ch.root.rotation.y = lerp(0, Math.atan2(sc.exitTo.x, 0) > 0 ? PI / 2 : -PI / 2, ss(0.3, 1.1, t)); ch.update(dt);
  if (t > 1.35 && !sc._closed2) { sc._closed2 = true; if (sc.door) sc.entity.closePart(sc.door, 0.45).then(() => g.audio.play('doorClose', { position: o.position, volume: 0.6 })); }
  if (t < 1.5) return false;
  sc._closed2 = false; o.updateMatrixWorld(true); const wp = ch.root.getWorldPosition(new THREE.Vector3()), yaw = o.rotation.y + ch.root.rotation.y; g.scene.add(ch.root); ch.root.position.copy(wp); ch.root.rotation.set(0, yaw, 0); ch.head && (ch.head.visible = true); ch.play('idle');
  const gy = g.physics.groundAt(wp.x, wp.z); P.inVehicle = null; P.setMode(sc.prevMode || 'third'); P.teleport([wp.x, gy ?? wp.y, wp.z]); P.yaw = yaw + PI; P.camYaw = P.yaw; sc.state = 'idle'; g.emit('vehicleExit', { vehicle: sc.entity }); return true;
}
/** câmera de perseguição (sem atraso de posição: gira atrás do veículo com suavidade, sobe com a velocidade, olha à frente) ou de dentro (olhos do motorista).
 *  Tudo vem de C (game.config.vehicle / airplane, ou params do script): camDistance, camHeight, camStiffness, camLookAhead, camFovBoost. 'camera' (V) alterna. */
function vehicleCamera(sc, dt, C) {
  const g = sc.game, c = g.camera, o = sc.object, I = g.input; if (I.pressed('camera')) sc.view = sc.view === 'inside' ? 'chase' : 'inside';
  const back0 = C.camDistance ?? 6, up0 = C.camHeight ?? 2.2, stiff = C.camStiffness ?? 6, sp = Math.abs(sc.speed || 0), k = clamp01(sp / (C.maxSpeed || 20));
  const lk = I.look(); sc.lookYaw = (sc.lookYaw || 0) - lk.x; sc.lookPitch = clamp((sc.lookPitch || 0) - lk.y, -0.8, 0.6); if (!I.locked && !I.held('Mouse2')) sc.lookYaw = damp(sc.lookYaw, 0, 2, dt); else if (Math.abs(lk.x) < 1e-4 && sp > 3) sc.lookYaw = damp(sc.lookYaw, 0, 0.8, dt);
  if (I.mouse.wheel) sc.camZoom = clamp((sc.camZoom ?? 1) + I.mouse.wheel * 0.08, 0.4, 2.5);
  sc.fovB = damp(sc.fovB || 0, k * (C.camFovBoost ?? 0), 3, dt); g._fovBoost = sc.fovB;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(sc.lookPitch * (sc.view === 'inside' ? 1 : 0.4), sc.lookYaw, 0, 'YXZ'));
  if (sc.view === 'inside') { const eye = socketWorld(o, 'olhos') || o.position.clone().add(new THREE.Vector3(0, 1.2, 0)); c.position.copy(eye); c.quaternion.copy(o.getWorldQuaternion(new THREE.Quaternion())).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, PI, 0))).multiply(q); if (sc.ch && sc.ch.head) sc.ch.head.visible = false; return; }
  if (sc.ch && sc.ch.head) sc.ch.head.visible = true;
  const oq = o.getWorldQuaternion(new THREE.Quaternion()), eo = new THREE.Euler().setFromQuaternion(oq, 'YXZ'), dir = (sc.speed || 0) < -1 ? 0 : 0;
  sc.camYaw = sc.camYaw === undefined ? eo.y : dampAngle(sc.camYaw, eo.y + dir, stiff, dt);
  sc.camY = sc.camY === undefined ? o.position.y : damp(sc.camY, o.position.y, stiff * 1.5, dt);
  const back = back0 * (sc.camZoom ?? 1) * (1 + k * 0.12), up = up0 * (sc.camZoom ?? 1);
  let rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sc.camYaw, 0));
  if (sc.followFull) { const fullK = clamp01(stiff * dt * 1.2); sc.camQ = sc.camQ ? sc.camQ.slerp(oq, fullK) : oq.clone(); rot = sc.camQ.clone(); }
  const base = new THREE.Vector3(o.position.x, sc.followFull ? o.position.y : sc.camY, o.position.z), off = new THREE.Vector3(0, up, -back).applyQuaternion(q).applyQuaternion(rot);
  c.position.copy(base).add(off);
  const gy = g.physics.groundAt(c.position.x, c.position.z); if (gy !== null && c.position.y < gy + 0.4) c.position.y = gy + 0.4;
  const ahead = new THREE.Vector3(0, up * 0.35, (C.camLookAhead ?? 0.5) * back * k).applyQuaternion(rot); c.lookAt(base.x + ahead.x, base.y + ahead.y, base.z + ahead.z);
}
const cfgOf = (sc, key) => ({ ...(sc.game.config ? sc.game.config[key] : {}), ...sc.params });

// =============================================================================================
//  Carro
// =============================================================================================
registerScript('Vehicle', {
  params: {}, // padrões em game.config.vehicle (game.tune('vehicle', {...})); params da entidade têm prioridade
  start() { const o = this.object; this.speed = 0; this.steer = 0; this.state = 'idle'; this.view = cfgOf(this, 'vehicle').view || 'chase'; this.wheels = []; this.steerWheels = [];
    o.traverse(m => { if (m.name && m.name.startsWith('roda') && !m.name.endsWith('_malha') && (m.userData.wheel || m.userData.part || !m.isMesh)) { this.wheels.push(m); if (m.userData.steer) this.steerWheels.push(m); } });
    const meta = o.userData.meta || {}; this.R = meta.R || 0.33; this.door = meta.driverDoor || null; this.entryName = 'entrada_e'; const sw = o.getObjectByName(meta.steering || 'volante'); this.swInner = sw && sw.children[0]; this.entity.data.interactRange ??= 3.2; },
  get interactLabel() { return this.state === 'idle' ? 'Dirigir' : null; },
  onInteract() { this.enter(); },
  enter() { if (this.state !== 'idle') return; boardStart(this, 'motorista', this.door); },
  exit() { if (this.state === 'driving' && Math.abs(this.speed) < 3) alightStart(this); },
  update(dt) {
    const g = this.game, I = g.input, o = this.object, P = cfgOf(this, 'vehicle');
    if (this.state === 'entering') { if (boardUpdate(this, dt)) { this.state = 'driving'; g.toast('W/S acelera · A/D vira · Espaço freia · V câmera · E sai'); } vehicleCamera(this, dt, P); return; }
    if (this.state === 'exiting') { this.speed *= 0.9; vehicleCamera(this, dt, P); alightUpdate(this, dt); return; }
    let thr = 0, st = 0, braking = false; const driving = this.state === 'driving' && !g.ui.blocking;
    if (driving) { const m = I.move(); thr = m.y; st = -m.x; braking = I.held('jump'); if (I.pressed('use')) this.exit(); }
    if (thr) this.speed += thr * P.accel * dt * (Math.sign(thr) !== Math.sign(this.speed) && Math.abs(this.speed) > 0.5 ? 1.8 : 1); else this.speed *= Math.max(0, 1 - 0.6 * dt);
    if (braking) this.speed *= Math.max(0, 1 - P.brake * dt / Math.max(1, Math.abs(this.speed)));
    this.speed = clamp(this.speed, -P.maxSpeed * P.reverse, P.maxSpeed);
    this.steer = damp(this.steer, st * (1 - clamp01(Math.abs(this.speed) / P.maxSpeed) * 0.55), 6, dt);
    o.rotation.y += this.steer * P.turn * (P.grip ?? 1) * dt * clamp(this.speed / 5, -1, 1);
    const fwd = new THREE.Vector3(Math.sin(o.rotation.y), 0, Math.cos(o.rotation.y)), hit = Math.abs(this.speed) > 0.1 && g.physics.raycast(o.position.clone().add(new THREE.Vector3(0, 0.6, 0)), fwd.clone().multiplyScalar(Math.sign(this.speed)), 2.6 + Math.abs(this.speed) * dt, c => c.owner !== this.entity);
    if (hit && hit.owner !== 'ground') { if (Math.abs(this.speed) > 6) { const k = clamp01(Math.abs(this.speed) / P.maxSpeed); g.audio.play('metal', { position: o.position }); if (P.shakeOnHit) g.shake(P.shakeOnHit * (0.4 + k), { vibrate: P.vibrateOnHit !== false }); g.emit('vehicleHit', { vehicle: this.entity, speed: this.speed, hit }); const sp = Math.abs(this.speed);
      if (this.entity._deform) g.dent(this.entity, hit.point, fwd.clone().multiplyScalar(-Math.sign(this.speed)), { depth: Math.min(this.entity._deform.maxDepth, sp * 0.018), radius: this.entity._deform.radius * (0.8 + sp / 25) });
      if (hit.owner && hit.owner._deform && hit.owner !== this.entity) g.dent(hit.owner, hit.point, fwd.clone().multiplyScalar(Math.sign(this.speed)), { depth: Math.min(hit.owner._deform.maxDepth, sp * 0.018) }); } this.speed *= -0.25; }
    o.position.addScaledVector(fwd, this.speed * dt);
    // segue o terreno (altura e inclinação)
    const L = 1.4, gy = g.physics.groundAt(o.position.x, o.position.z), gf = g.physics.groundAt(o.position.x + fwd.x * L, o.position.z + fwd.z * L), gb = g.physics.groundAt(o.position.x - fwd.x * L, o.position.z - fwd.z * L);
    if (gy !== null) { o.position.y = gy; if (gf !== null && gb !== null) o.rotation.x = damp(o.rotation.x, -Math.atan2(gf - gb, 2 * L), 8, dt); }
    for (const w of this.wheels) { w.userData.spin = (w.userData.spin || 0) + this.speed * dt / this.R; w.rotation.set(w.userData.spin, w.userData.steer ? this.steer * 0.55 : 0, 0, 'YXZ'); }
    if (this.swInner) this.swInner.rotation.z = -this.steer * 2.2;
    if (this.ch && this.state === 'driving') { this.ch.steer = this.steer; this.ch.update(dt); }
    if (this.entity.colliders.length && g.frame % 3 === 0) this.entity.syncColliders();
    if (this.state === 'driving') { vehicleCamera(this, dt, P); g.player.ctrl.position.copy(o.position); }
    if (driving && Math.abs(this.speed) > 0.5 && g.frame % 20 === 0 && g.audio.ctx) g.audio.play('engine', { position: o.position, volume: 0.15 + Math.abs(this.speed) / P.maxSpeed * 0.3 });
  },
});
EP.drive = function () { const s = this.getScript('Vehicle') || this.getScript('Airplane') || this.addScript('Vehicle'); s.enter(); return this; };

// =============================================================================================
//  Avião (modelo arcade: empuxo, sustentação por velocidade, estol, decolagem e pouso)
// =============================================================================================
registerScript('Airplane', {
  params: {}, // padrões em game.config.airplane
  start() { const o = this.object, m = o.userData.meta || {}; this.state = 'idle'; this.speed = 0; this.throttle = 0; this.onGround = true; this.view = cfgOf(this, 'airplane').view || 'chase'; this.followFull = true; this.entryName = 'entrada_e'; this.door = m.canopy || 'cabine';
    this.prop = o.getObjectByName('helice'); this.ail = ['aileron_e', 'aileron_d'].map(n => o.getObjectByName(n)); this.elev = o.getObjectByName('profundor'); this.rud = o.getObjectByName('leme'); this.stick = o.getObjectByName('manche');
    this.wheels = []; o.traverse(m2 => { if (m2.userData.wheel) this.wheels.push(m2); }); this.q = o.quaternion.clone(); this.vy = 0; this.entity.data.interactRange ??= 4.5; },
  get interactLabel() { return this.state === 'idle' ? 'Pilotar' : null; },
  onInteract() { if (this.state === 'idle') boardStart(this, 'piloto', this.door); },
  update(dt) {
    const g = this.game, I = g.input, o = this.object, P = cfgOf(this, 'airplane');
    if (this.state === 'entering') { if (boardUpdate(this, dt, 0.5)) { this.state = 'flying'; g.toast('W/S motor · A/D inclina · mouse/↑↓ sobe/desce · Q/Z leme · V câmera · E sai (parado)'); } vehicleCamera(this, dt, P); return; }
    if (this.state === 'exiting') { vehicleCamera(this, dt, P); alightUpdate(this, dt); if (this.state === 'idle') this.q.copy(o.quaternion); return; }
    const pilot = this.state === 'flying' && !g.ui.blocking; let roll = 0, pitch = 0, yaw = 0;
    if (pilot) { const m = I.move(); this.throttle = clamp01(this.throttle + m.y * dt * 0.6); roll = -m.x; pitch = (I.held('ArrowDown') ? 1 : 0) - (I.held('ArrowUp') ? 1 : 0) + (I.locked ? clamp(I.mouse.dy * 0.05, -1, 1) : 0); yaw = (I.held('KeyQ') ? 1 : 0) - (I.held('KeyZ') ? 1 : 0);
      if (I.pressed('use') && this.onGround && this.speed < 2) { alightStart(this); return; } }
    // velocidade
    const drag = 0.0025 * this.speed * this.speed + (this.onGround ? (I.held('jump') && pilot ? 6 : 0.4) : 0);
    this.speed = clamp(this.speed + (this.throttle * P.thrust - drag) * dt, 0, P.maxSpeed);
    const lift = clamp01((this.speed - P.stall) / (P.takeoff - P.stall)), auth = clamp01(this.speed / P.takeoff);
    // rotações (locais)
    const q = this.q, rx = pitch * P.pitch * auth * dt, rz = roll * P.roll * auth * dt * (this.onGround ? 0 : 1), ry = yaw * P.yaw * dt * (this.onGround ? clamp01(this.speed / 3) : auth);
    if (!this.onGround || pitch < 0 && lift > 0.95) q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
    else q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry - roll * 0.6 * dt * clamp01(this.speed / 3), 0)));
    // curva coordenada: a inclinação faz o avião girar em volta do eixo vertical do mundo
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); if (!this.onGround) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.sin(e.z) * 0.6 * auth * dt));
    // estol: nariz cai
    if (!this.onGround && lift < 1) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0).applyQuaternion(q), (1 - lift) * 0.8 * dt));
    q.normalize(); const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    this.vy = this.onGround ? 0 : damp(this.vy, -(1 - lift) * 9, 1.5, dt);
    o.position.addScaledVector(fwd, this.speed * dt); o.position.y += this.vy * dt;
    const gy = g.physics.groundAt(o.position.x, o.position.z) ?? 0;
    if (o.position.y <= gy + 0.001) { const vDown = -(fwd.y * this.speed + this.vy);
      if (!this.onGround && (vDown > 7 || Math.abs(e.z) > 0.6)) { g.explode(o.position.clone().add(new THREE.Vector3(0, 1, 0)), { radius: 5, damage: 0, force: 6 }); g.shake(1, { duration: 1.2 }); this.speed = 0; this.throttle = 0; }
      o.position.y = gy; this.onGround = true; const e2 = new THREE.Euler().setFromQuaternion(q, 'YXZ'); e2.x = damp(e2.x, Math.min(0, e2.x), 6, dt); e2.z = damp(e2.z, 0, 6, dt); q.setFromEuler(e2); }
    else if (o.position.y > gy + 0.3) this.onGround = false;
    if (this.onGround && fwd.y > 0.03 && lift > 0.95) { this.onGround = false; o.position.y += 0.05; }
    o.quaternion.copy(q);
    // superfícies de controle e hélice
    if (this.prop) { this.prop.userData.ang = (this.prop.userData.ang || 0) + (this.throttle * 55 + (this.speed > 1 ? 4 : 0)) * dt; this.prop.children[0].rotation.z = this.prop.userData.ang; }
    this.ail.forEach((a, i) => { if (a) a.children[0].rotation.x = roll * (i ? -0.35 : 0.35); }); if (this.elev) this.elev.children[0].rotation.x = -pitch * 0.4; if (this.rud) this.rud.children[0].rotation.y = yaw * 0.4;
    if (this.stick) this.stick.children[0].rotation.set(pitch * 0.25, 0, -roll * 0.25);
    if (this.onGround) for (const w of this.wheels) w.children[0].rotation.x += this.speed * dt / (w.userData.radius || 0.25);
    if (this.ch && this.state === 'flying') { this.ch.steer = -roll * 0.3; this.ch.update(dt); }
    if (this.state === 'flying') { vehicleCamera(this, dt, P); g.player.ctrl.position.copy(o.position); if (pilot && g.frame % 12 === 0 && g.audio.ctx && this.throttle > 0.05) g.audio.play('engine', { position: o.position, volume: 0.1 + this.throttle * 0.35 }); g.emit('flight', { speed: this.speed, altitude: o.position.y - gy, throttle: this.throttle }); }
    if (this.entity.colliders.length && g.frame % 3 === 0) this.entity.syncColliders();
  },
});

// =============================================================================================
//  voo do jogador (estilo super-herói) — game.player.toggleFly()
// =============================================================================================
Player.prototype.toggleFly = function (on) { this.flying = on ?? !this.flying; this.ctrl.fly = this.flying; if (this.flying) { this.ctrl.velocity.y = 2; if (this.mode === 'fps' || this.mode === 'third') { if (!this.character) this.setCharacter(this.o.character || {}); } this.character && this.character.play('fly'); this.game.toast('Voando: WASD + Espaço sobe · Ctrl desce · X pousa'); } else { this.character && this.character.play('idle'); if (this.character) this.character.root.rotation.x = 0; } return this.flying; };
const _upd = Player.prototype.update;
Player.prototype.update = function (dt, active) {
  if (this.inVehicle) return;
  if (!this.flying || this.mode === 'none' || this.mode === 'orbit' || this.mode === 'fly') return _upd.call(this, dt, active);
  const g = this.game, I = g.input, c = this.ctrl, look = active ? I.look() : { x: 0, y: 0 };
  if (this.mode === 'fps') { this.yaw -= look.x; this.pitch = clamp(this.pitch - look.y, -1.45, 1.45); } else { this.camYaw -= look.x; this.camPitch = clamp(this.camPitch - look.y, -1.2, 0.85); if (active && I.mouse.wheel) this.dist = clamp(this.dist + I.mouse.wheel * 0.4, 1.4, 12); }
  const yaw = this.mode === 'fps' ? this.yaw : this.camYaw, pit = this.mode === 'fps' ? this.pitch : -this.camPitch * 0.6, f3 = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pit, yaw, 0, 'YXZ')), r3 = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, yaw, 0));
  const mv = active ? I.move() : new THREE.Vector2(), pc = g.config ? g.config.player : {}, sp = (I.held('run') ? (pc.flyRunSpeed ?? 16) : (pc.flySpeed ?? 7)), up = (I.held('jump') ? 1 : 0) - (I.held('crouch') ? 1 : 0);
  const want = f3.multiplyScalar(mv.y * sp).addScaledVector(r3, mv.x * sp); want.y += up * sp * 0.7; c.velocity.lerp(want, Math.min(1, dt * 3));
  g.physics.moveCharacter(c, dt); if (c.grounded && up < 0) this.toggleFly(false);
  const ch = this.character, hs = c.velocity.length(); if (ch) { ch.root.position.copy(c.position); if (hs > 0.5) this.yaw = dampAngle(this.yaw, Math.atan2(c.velocity.x, c.velocity.z) + PI, 6, dt); ch.root.rotation.order = 'YXZ'; ch.root.rotation.y = this.yaw + PI; ch.root.rotation.x = damp(ch.root.rotation.x, clamp01(hs / sp) * 1.25 * (mv.y >= 0 ? 1 : -0.3), 4, dt); if (ch.action !== 'fly') ch.play('fly'); ch.speed = 0; ch.update(dt); }
  if (this.mode === 'fps') this._camFPS(g.camera, dt, 0); else this._camThird(g.camera, dt);
};

// =============================================================================================
//  pegar, carregar, soltar e arremessar objetos com física (E pega/solta, clique arremessa)
// =============================================================================================
export function installHands(game) {
  const hold = { body: null, ent: null };
  game.grab = { get held() { return hold.ent; }, drop() { release(false); }, throw(force = 12) { release(true, force); }, enabled: game.spec.player.grab !== false, maxMass: game.config ? game.config.grab.maxMass : 60, distance: game.config ? game.config.grab.distance : 1.7, throwForce: game.config ? game.config.grab.throwForce : 12 };
  const release = (throwIt, force = 12) => { const b = hold.body; if (!b) return; b.gravityScale = hold.gs; b.angDrag = hold.ad; b.sleep = 0; const ch = game.player.character;
    if (throwIt) { const d = new THREE.Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion); d.y += 0.15; b.vel.copy(d.normalize().multiplyScalar(force / Math.sqrt(Math.max(0.3, b.mass)))); ch && ch.play('throw'); game.audio.play('whoosh', { volume: 0.5 }); }
    else ch && ch.play('idle'); game.emit(throwIt ? 'throw' : 'drop', { entity: hold.ent }); hold.body = hold.ent = null; };
  game.updaters.push(dt => {
    const G = game.grab, P = game.player, I = game.input; if (!G.enabled || game.state !== 'playing' || game.ui.blocking || P.inVehicle || P.mode === 'none' || P.mode === 'orbit') return;
    const cam = game.camera, dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    if (hold.body) { const b = hold.body; if (!b.enabled || !game.physics.bodies.includes(b)) { hold.body = null; return; }
      const ch0 = P.character, third = P.mode !== 'fps' && ch0, fwC = third ? new THREE.Vector3(0, 0, 1).applyQuaternion(ch0.root.getWorldQuaternion(new THREE.Quaternion())).setY(0).normalize() : dir;
      const base = third ? ch0.root.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, P.ctrl.height * 0.55, 0)) : cam.position.clone();
      const target = base.addScaledVector(fwC, third ? 0.32 + b.bound * 0.75 : G.distance + b.bound * 0.6); b.vel.copy(target.sub(b.pos).multiplyScalar(12)); b.angVel.multiplyScalar(0.8); b.sleep = 0;
      const ch = P.character; if (ch && ch.action !== 'carry' && ch.action !== 'pickup') ch.play('carry');
      if (I.pressed('fire')) release(true, G.throwForce ?? 12); else if (I.pressed('use')) release(false); return; }
    if (!I.pressed('use') || game.focus) return;
    const from = P.mode === 'fps' ? cam.position.clone() : P.position.clone().add(new THREE.Vector3(0, 1.0, 0)), d = P.mode === 'fps' ? dir : new THREE.Vector3(dir.x, Math.min(0, dir.y) - 0.25, dir.z).normalize();
    let best = null, bd = 1e9; for (const b of game.physics.bodies) { if (!b.enabled || !b.invMass || b.mass > G.maxMass || (b.owner && b.owner.noGrab)) continue; const v = b.pos.clone().sub(from), dist = v.length(); if (dist > 2.6 + b.bound) continue; const along = v.dot(d); if (along < 0) continue; const off = v.clone().addScaledVector(d, -along).length(); if (off > 0.6 + b.bound) continue; if (dist < bd) { bd = dist; best = b; } }
    if (!best) return; hold.body = best; hold.ent = best.owner && best.owner.game ? best.owner : null; hold.gs = best.gravityScale; hold.ad = best.angDrag; best.gravityScale = 0; best.angDrag = 3; best.sleep = 0;
    P.character && P.character.play('pickup'); game.audio.play('pickup', { volume: 0.5 }); game.emit('grab', { entity: hold.ent });
  });
}

// =============================================================================================
//  hora do dia e clima
// =============================================================================================
const TIMES = { madrugada: 4.5, amanhecer: 6.2, manha: 9, 'manhã': 9, meiodia: 12, 'meio-dia': 12, tarde: 15.5, 'por-do-sol': 18.3, 'pôr-do-sol': 18.3, entardecer: 18.9, anoitecer: 19.6, noite: 22, meianoite: 0 };
export function installWorld(game) {
  let dust = null;
  game.timeOfDay = (t) => { const v = typeof t === 'number' ? t : TIMES[t] ?? 12; game.setTime(v); return v; };
  /** clima: 'limpo'|'nublado'|'chuva'|'tempestade'|'neve'|'nevasca'|'neblina'|'poeira' ou { rain, snow, fog, clouds, dust } */
  game.weather = (w) => { const P = typeof w === 'object' ? w : ({ limpo: { clouds: 0.15 }, nublado: { clouds: 0.85 }, chuva: { rain: 0.7, clouds: 0.95, fog: 0.012 }, tempestade: { rain: 1, clouds: 1, fog: 0.02, thunder: true }, neve: { snow: 0.7, clouds: 0.9, fog: 0.01 }, nevasca: { snow: 1, clouds: 1, fog: 0.035 }, neblina: { fog: 0.06, clouds: 0.6 }, poeira: { dust: 1, fog: 0.03, fogColor: '#b89a6a', clouds: 0.3 } }[w] || {});
    game.setWeather({ rain: P.rain ?? 0, snow: P.snow ?? 0 }); if (P.clouds !== undefined) game.setClouds(P.clouds);
    game.env.o.fogColor = P.fogColor ?? null; game.env.setFog(P.fog ?? null);
    if (dust) { dust.stop(); dust = null; } if (P.dust) dust = game.fx.custom({ object: game.camera, rate: 220 * P.dust, life: [2, 4], size: [0.04, 0.09, 0.02], colors: [[0.75, 0.62, 0.42, 0], [0.75, 0.62, 0.42, 0.55], [0.7, 0.58, 0.4, 0]], shape: 'box', size3: [30, 8, 30], vel: [6, 0.3, 1], turbulence: 2, sprite: 'smoke', wind: 1 });
    if (P.thunder) { clearInterval(game._thunder); game._thunder = setInterval(() => { if (game.state === 'playing' && Math.random() < 0.4) { game.audio.play('thunder', { volume: 0.8 }); game.shake && game.shake(0.15); } }, 5000); } else clearInterval(game._thunder);
    game.emit('weather', { weather: w }); return P; };
  /** atalhos: 1 manhã · 2 tarde · 3 pôr do sol · 4 noite · 5 chuva · 6 neve · 7 neblina · 8 poeira · 9 limpo */
  game.worldKeys = (o = {}) => { const map = [['Digit1', () => game.timeOfDay('manha'), 'Manhã'], ['Digit2', () => game.timeOfDay('tarde'), 'Tarde'], ['Digit3', () => game.timeOfDay('por-do-sol'), 'Pôr do sol'], ['Digit4', () => game.timeOfDay('noite'), 'Noite'],
    ['Digit5', () => game.weather('chuva'), 'Chuva'], ['Digit6', () => game.weather('neve'), 'Neve'], ['Digit7', () => game.weather('neblina'), 'Neblina'], ['Digit8', () => game.weather('poeira'), 'Tempestade de poeira'], ['Digit9', () => game.weather('limpo'), 'Tempo limpo'], ['Digit0', () => game.weather('tempestade'), 'Tempestade']];
    for (const [k, fn, label] of map) game.key(k, () => { fn(); if (o.toast !== false) game.toast(label); }); return map.map(m => m[2]); };
  game.updaters.push(dt => { if (!game._partAnims || !game._partAnims.length) return; game._partAnims = game._partAnims.filter(f => !f(game.realDt ?? dt)); });
}
