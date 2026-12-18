/*! Nexo · física leve: caixas orientadas (OBB) e esferas estáticas com grade espacial, terreno por função,
 *  controlador de personagem (cápsula, degraus, rampas, pulo), corpos dinâmicos (esfera/caixa), gatilhos, raycast. */
import { THREE, clamp } from './core.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3();
const _iq = new THREE.Quaternion(), _t = new THREE.Vector3();
const _q = new THREE.Quaternion(), _N = new THREE.Vector3(), _E = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const CELL = 4;

function obbVerts(o) { const out = []; for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(o.center.clone().addScaledVector(o.ax[0], sx * o.half.x).addScaledVector(o.ax[1], sy * o.half.y).addScaledVector(o.ax[2], sz * o.half.z)); return out; }
/** caixa orientada: centro, meia-extensão, eixos (colunas de rot) */
export class OBB {
  constructor(center, half, quat = new THREE.Quaternion()) { this.center = center.clone(); this.half = half.clone(); this.quat = quat.clone(); this.update(); }
  update() {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(this.quat); this.ax = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]; m.extractBasis(this.ax[0], this.ax[1], this.ax[2]);
    const e = new THREE.Vector3(); for (let i = 0; i < 3; i++) { const a = this.ax[i], h = this.half.getComponent(i); e.x += Math.abs(a.x) * h; e.y += Math.abs(a.y) * h; e.z += Math.abs(a.z) * h; }
    this.aabb = new THREE.Box3(this.center.clone().sub(e), this.center.clone().add(e)); return this;
  }
  /** ponto mais próximo dentro da caixa */
  closest(p, out = new THREE.Vector3()) {
    _v.subVectors(p, this.center); out.copy(this.center);
    for (let i = 0; i < 3; i++) { const h = this.half.getComponent(i), d = clamp(_v.dot(this.ax[i]), -h, h); out.addScaledVector(this.ax[i], d); } return out;
  }
  contains(p, m = 0) { _v.subVectors(p, this.center); for (let i = 0; i < 3; i++) if (Math.abs(_v.dot(this.ax[i])) > this.half.getComponent(i) + m) return false; return true; }
  /** saída mínima de um ponto interno: { n, depth } */
  pushOut(p) { _v.subVectors(p, this.center); let best = 1e9, n = null; for (let i = 0; i < 3; i++) { const d = _v.dot(this.ax[i]), pen = this.half.getComponent(i) - Math.abs(d); if (pen < best) { best = pen; n = this.ax[i].clone().multiplyScalar(Math.sign(d) || 1); } } return { n, depth: best }; }
  raycast(o, dir, max) {
    _v.subVectors(o, this.center); let t0 = 0, t1 = max, nAx = -1, nSign = 1;
    for (let i = 0; i < 3; i++) { const e = this.ax[i].dot(_v), f = this.ax[i].dot(dir), h = this.half.getComponent(i);
      if (Math.abs(f) < 1e-9) { if (e < -h || e > h) return null; continue; }
      let ta = (-h - e) / f, tb = (h - e) / f; if (ta > tb) [ta, tb] = [tb, ta]; if (ta > t0) { t0 = ta; nAx = i; nSign = f > 0 ? -1 : 1; } if (tb < t1) t1 = tb; if (t0 > t1) return null; }
    if (nAx < 0) return null; return { distance: t0, normal: this.ax[nAx].clone().multiplyScalar(nSign) };
  }
}
/** caixa envolvente no espaço local do objeto (respeita rotação: o colisor gira junto) */
export function localBox(obj) {
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert(), box = new THREE.Box3(), tmp = new THREE.Box3();
  obj.traverse(m => { if (!m.isMesh || !m.geometry || m.userData.helper || m.userData.noCollide) return; if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); tmp.copy(m.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)); box.union(tmp); });
  return box;
}
function segClosest(a, b, p, out) { _w.subVectors(b, a); const t = clamp(_w.dot(_c.subVectors(p, a)) / (_w.lengthSq() || 1), 0, 1); return out.copy(a).addScaledVector(_w, t); }

export class Physics {
  static _bid = 0;
  constructor(o = {}) {
    this.gravity = o.gravity ?? -9.81; this.fields = []; this.springs = []; this.waters = []; this.statics = []; this.grid = new Map(); this.bodies = []; this.triggers = []; this.ground = null; this.groundMin = o.groundMin ?? -50; this.agents = []; this._q = 0;
  }
  // ---------------------------------------------------------------- estáticos
  _cells(aabb, fn) { const x0 = Math.floor(aabb.min.x / CELL), x1 = Math.floor(aabb.max.x / CELL), z0 = Math.floor(aabb.min.z / CELL), z1 = Math.floor(aabb.max.z / CELL); for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) fn((x + 32768) * 65536 + (z + 32768)); } // chave numérica: sem criar strings
  _index(c) { this._cells(c.obb ? c.obb.aabb : c.aabb, k => { let l = this.grid.get(k); if (!l) { l = []; this.grid.set(k, l); } l.push(c); }); }
  /** caixa estática a partir de matriz de mundo (posição/rotação/escala) e tamanho local */
  addBox(matrixWorld, size = [1, 1, 1], owner = null, o = {}) {
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); matrixWorld.decompose(p, q, s);
    const half = new THREE.Vector3(Math.abs(size[0] * s.x) / 2, Math.abs(size[1] * s.y) / 2, Math.abs(size[2] * s.z) / 2);
    const c = { obb: new OBB(p, half, q), owner, trigger: !!o.trigger, layer: o.layer || 'default', id: ++this._q, enabled: true };
    if (c.trigger) { c.inside = new Set(); c.onEnter = o.onEnter; c.onExit = o.onExit; this.triggers.push(c); } else { this.statics.push(c); this._index(c); }
    return c;
  }
  addSphere(center, r, owner = null, o = {}) { const c = { sphere: { c: center.clone(), r }, aabb: new THREE.Box3(center.clone().subScalar(r), center.clone().addScalar(r)), owner, trigger: !!o.trigger, id: ++this._q, enabled: true };
    if (c.trigger) { c.inside = new Set(); c.onEnter = o.onEnter; c.onExit = o.onExit; this.triggers.push(c); } else { this.statics.push(c); this._index(c); } return c; }
  /** colisores a partir de um Object3D: usa userData.colliders (Kit) ou a caixa envolvente */
  addObject(obj, owner = null, o = {}) {
    obj.updateMatrixWorld(true); const out = [], defs = obj.userData.colliders;
    const add = d => { const c = this.addBox(obj.matrixWorld.clone().multiply(d.matrix), d.size, owner, o); c.local = d; out.push(c); };
    if (defs && defs.length) for (const d of defs) add(d);
    else if (o.auto !== false) { const bb = localBox(obj); if (!bb.isEmpty()) { const sz = bb.getSize(new THREE.Vector3()), ct = bb.getCenter(new THREE.Vector3()); add({ matrix: new THREE.Matrix4().makeTranslation(ct.x, ct.y, ct.z), size: [Math.max(sz.x, 0.02), Math.max(sz.y, 0.02), Math.max(sz.z, 0.02)] }); } }
    return out;
  }
  /** reposiciona colisores de um objeto que se moveu (plataformas, portas, objetos editados) */
  updateObject(obj, colliders) {
    obj.updateMatrixWorld(true); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const c of colliders) { if (!c.obb || !c.local) continue; obj.matrixWorld.clone().multiply(c.local.matrix).decompose(p, q, s); if (!c.trigger) this._unindex(c);
      c.obb.center.copy(p); c.obb.quat.copy(q); c.obb.half.set(Math.abs(c.local.size[0] * s.x) / 2, Math.abs(c.local.size[1] * s.y) / 2, Math.abs(c.local.size[2] * s.z) / 2); c.obb.update(); if (!c.trigger) this._index(c); }
  }
  _unindex(c) { this._cells(c.obb ? c.obb.aabb : c.aabb, k => { const l = this.grid.get(k); if (l) { const i = l.indexOf(c); if (i >= 0) l.splice(i, 1); } }); }
  remove(owner) {
    const keep = c => c.owner !== owner;
    const gone = this.statics.filter(c => !keep(c)); if (gone.length) { this.statics = this.statics.filter(keep); for (const [k, l] of this.grid) this.grid.set(k, l.filter(keep)); }
    this.triggers = this.triggers.filter(keep); this.bodies = this.bodies.filter(b => b.owner !== owner);
  }
  removeCollider(c) { if (c.trigger) { this.triggers = this.triggers.filter(x => x !== c); return; } this.statics = this.statics.filter(x => x !== c); this._unindex(c); }
  /** fase larga: células da grade + teste AABB×AABB (descarta outros andares/paredes longe antes do teste fino). Marca por consulta em vez de Set. */
  query(aabb) { const out = this._qOut || (this._qOut = []), stamp = this._qStamp = (this._qStamp || 0) + 1; const res = [];
    this._cells(aabb, k => { const l = this.grid.get(k); if (l) for (const c of l) { if (!c.enabled || c._qs === stamp) continue; c._qs = stamp; const b = c.obb ? c.obb.aabb : c.aabb; if (b.max.x < aabb.min.x || b.min.x > aabb.max.x || b.max.y < aabb.min.y || b.min.y > aabb.max.y || b.max.z < aabb.min.z || b.min.z > aabb.max.z) continue; res.push(c); } });
    return res; }
  groundAt(x, z) { return this.ground ? this.ground(x, z) : null; }

  // ---------------------------------------------------------------- personagem (cápsula vertical)
  /**
   * ctrl = { position:Vector3 (pés), velocity:Vector3, radius:0.3, height:1.75, stepHeight:0.38, grounded, slopeLimit:0.65 }
   * Integra gravidade, resolve colisões e degraus. Retorna ctrl.
   */
  moveCharacter(ctrl, dt) {
    const r = ctrl.radius ?? 0.3, h = ctrl.height ?? 1.75, step = ctrl.stepHeight ?? 0.38, P = ctrl.position, V = ctrl.velocity, wasG = ctrl.grounded;
    // REPOUSO: parado no chão não precisa resolver colisão todo quadro (revalida a cada 8 quadros: chão explodido, empurrões)
    if (wasG && !ctrl.fly && !ctrl.jumping && V.x * V.x + V.z * V.z < 1e-6 && V.y <= 0 && !this.bodies.length) { ctrl._rest = (ctrl._rest || 0) + 1; if (ctrl._rest % 8 !== 0) { V.y = 0; return ctrl; } } else ctrl._rest = 0;
    if (!ctrl.fly) V.y += this.gravity * dt * (ctrl.gravityScale ?? 1);
    const subs = Math.max(1, Math.ceil(V.length() * dt / (r * 0.8)));
    ctrl.grounded = false; ctrl.groundNormal = null; ctrl.hits = ctrl.hits || []; ctrl.hits.length = 0;
    for (let s = 0; s < subs; s++) {
      P.addScaledVector(V, dt / subs);
      for (let it = 0; it < 4; it++) {
        const bb = this._bb || (this._bb = new THREE.Box3()); bb.min.set(P.x - r - 0.1, P.y - 0.1, P.z - r - 0.1); bb.max.set(P.x + r + 0.1, P.y + h + 0.1, P.z + r + 0.1);
        let moved = false;
        for (const c of this.query(bb)) {
          if (c.owner && c.owner === ctrl.owner) continue;
          const res = this._capsule(P, r, h, c); if (!res) continue;
          const { n, depth } = res;
          // degrau: obstáculo lateral cujo topo está ao alcance do pé
          const top = c.obb ? c.obb.aabb.max.y : c.aabb.max.y;
          if (Math.abs(n.y) < 0.5 && (wasG || ctrl.grounded) && top - P.y > 0.01 && top - P.y <= step && V.y <= 0.5) {
            const head = this._clearAbove(P, r, h, top, c); if (head) { P.y = top + 0.001; ctrl.grounded = true; V.y = Math.max(0, V.y); moved = true; ctrl.stepped = true; continue; }
          }
          if (n.y > (ctrl.slopeLimit ?? 0.65)) { P.y += depth / n.y; if (V.y < 0) V.y = 0; ctrl.grounded = true; ctrl.groundNormal = n.clone(); }
          else { P.addScaledVector(n, depth); const vn = V.dot(n); if (vn < 0) V.addScaledVector(n, -vn); if (n.y < -0.5 && V.y > 0) V.y = 0; }
          ctrl.hits.push(c); moved = true;
        }
        if (!moved) break;
      }
      // terreno
      const gy = this.groundAt(P.x, P.z);
      if (gy !== null && (P.y < gy || (P.y <= gy + 0.02 && !ctrl.grounded))) { P.y = gy; if (V.y < 0) V.y = 0; ctrl.grounded = true; } // sobre um piso (colisor) não puxa para o terreno logo abaixo
      if (P.y < this.groundMin) { P.y = this.groundMin; V.y = 0; ctrl.grounded = true; }
    }
    // gruda no chão ao descer rampas/degraus
    if (wasG && !ctrl.grounded && V.y <= 0 && !ctrl.jumping) {
      const hit = this.raycast(new THREE.Vector3(P.x, P.y + 0.05, P.z), new THREE.Vector3(0, -1, 0), step + 0.05, c => c.owner !== ctrl.owner);
      const gy = this.groundAt(P.x, P.z), ty = gy !== null && P.y - gy <= step + 0.05 ? gy : -Infinity, hy = hit && hit.normal.y > 0.6 ? hit.point.y : -Infinity, y = Math.max(ty, hy);
      if (y > -Infinity) { P.y = y; V.y = 0; ctrl.grounded = true; }
    }
    // empurra corpos dinâmicos
    for (const b of this.bodies) { if (b.owner === ctrl.owner) continue; _a.set(P.x, clamp(b.pos.y, P.y + r, P.y + h - r), P.z); const d = _a.distanceTo(b.pos), rr = r + b.radius;
      if (d < rr && d > 1e-5) { _n.subVectors(b.pos, _a).normalize(); _n.y = Math.max(0, _n.y); const pen = rr - d, k = b.mass < 20 ? 0.85 : 0.2; b.pos.addScaledVector(_n, pen * k); P.addScaledVector(_n, -pen * (1 - k)); const hv = new THREE.Vector3(V.x, 0, V.z); b.vel.addScaledVector(_n, Math.max(0, hv.dot(_n)) * 1.1 / Math.max(1, b.mass * 0.2)); b.sleep = 0; } }
    if (ctrl.grounded) ctrl.jumping = false;
    return ctrl;
  }
  _capsule(P, r, h, c) {
    _a.set(P.x, P.y + r, P.z); _b.set(P.x, P.y + h - r, P.z);
    if (c.sphere) { const q = segClosest(_a, _b, c.sphere.c, new THREE.Vector3()), d = q.distanceTo(c.sphere.c), rr = r + c.sphere.r; if (d >= rr) return null; const n = d > 1e-6 ? q.sub(c.sphere.c).divideScalar(d) : new THREE.Vector3(0, 1, 0); return { n, depth: rr - d }; }
    const o = c.obb; let s = segClosest(_a, _b, o.center, this._s || (this._s = new THREE.Vector3())), bp = this._bp || (this._bp = new THREE.Vector3());
    for (let i = 0; i < 3; i++) { o.closest(s, bp); segClosest(_a, _b, bp, s); }
    o.closest(s, bp); const d = s.distanceTo(bp);
    if (d > 1e-6) { if (d >= r) return null; return { n: s.clone().sub(bp).divideScalar(d), depth: r - d }; }
    const po = o.pushOut(s); return { n: po.n, depth: po.depth + r };
  }
  _clearAbove(P, r, h, top, ignore) { const T = new THREE.Vector3(P.x, top + 0.002, P.z); for (const c of this.query(new THREE.Box3(new THREE.Vector3(P.x - r, top, P.z - r), new THREE.Vector3(P.x + r, top + h, P.z + r)))) { if (c === ignore) continue; const res = this._capsule(T, r * 0.9, h, c); if (res && res.depth > 0.02) return false; } return true; }

  // ---------------------------------------------------------------- corpos dinâmicos
  /** addBody({ object, shape:'sphere'|'box', radius | size:[x,y,z], offset:[x,y,z] (centro local), mass:1, restitution:0.3, friction:0.6,
   *            velocity, spin:[x,y,z] (rad/s), gravityScale:1, drag:0.02, angDrag:0.4, buoyancy:1, onHit(velocidade, normal, outro), owner }) */
  addBody(o) {
    const obj = o.object, off = new THREE.Vector3(...(o.offset || [0, 0, 0])), quat = obj ? obj.quaternion.clone() : new THREE.Quaternion();
    const pos = obj ? obj.position.clone().add(off.clone().multiply(obj.scale).applyQuaternion(quat)) : new THREE.Vector3(...(o.position || [0, 0, 0]));
    const b = { object: obj, shape: o.shape || 'sphere', pos, vel: new THREE.Vector3(...(o.velocity || [0, 0, 0])), mass: o.mass ?? 1, restitution: o.restitution ?? 0.3, friction: o.friction ?? 0.6, owner: o.owner || null, sleep: 0,
      angVel: new THREE.Vector3(...(o.spin || [0, 0, 0])), quat, offset: obj ? off.multiply(obj.scale) : off, gravityScale: o.gravityScale ?? 1, drag: o.drag ?? 0.02, angDrag: o.angDrag ?? 0.08, buoyancy: o.buoyancy ?? 1, onHit: o.onHit || null, enabled: true, kinematic: !!o.kinematic };
    if (b.shape === 'box') { b.half = new THREE.Vector3(...(o.size || [1, 1, 1])).multiplyScalar(0.5); b.radius = (b.half.x + b.half.y + b.half.z) / 3; b.bound = b.half.length(); }
    else { b.radius = o.radius ?? 0.5; b.bound = b.radius; }
    this._mass(b); this.bodies.push(b); return b;
  }
  /** massa e inércia (caixa: m/3·(b²+c²) com meias medidas; esfera: 2/5·m·r²) */
  _mass(b) { b.invMass = b.kinematic || !(b.mass > 0) ? 0 : 1 / b.mass; const m = b.mass;
    if (b.invMass === 0) b.invI = new THREE.Vector3(0, 0, 0);
    else if (b.shape === 'box') { const h = b.half; b.invI = new THREE.Vector3(3 / (m * (h.y * h.y + h.z * h.z)), 3 / (m * (h.x * h.x + h.z * h.z)), 3 / (m * (h.x * h.x + h.y * h.y))); }
    else { const I = 0.4 * m * b.radius * b.radius; b.invI = new THREE.Vector3(1 / I, 1 / I, 1 / I); } }
  applyImpulse(b, imp, point) { const J = new THREE.Vector3(...(imp.isVector3 ? imp.toArray() : imp)); b.vel.addScaledVector(J, b.invMass ?? 1 / b.mass); if (point) { const r = new THREE.Vector3(...(point.isVector3 ? point.toArray() : point)).sub(b.pos); this._addAng(b, r.cross(J)); } b.sleep = 0; }
  /** w += I⁻¹·τ (no espaço do mundo) */
  _addAng(b, t, k = 1) { if (!b.invMass) return; _iq.copy(b.quat).invert(); _t.copy(t).applyQuaternion(_iq).multiply(b.invI).applyQuaternion(b.quat); b.angVel.addScaledVector(_t, k); }
  _invI(b, v, out) { if (!b.invMass) return out.set(0, 0, 0); _iq.copy(b.quat).invert(); return out.copy(v).applyQuaternion(_iq).multiply(b.invI).applyQuaternion(b.quat); }
  /** campo de força: { type:'wind'|'attract'|'repel'|'vortex'|'gravity'|'drag', position, radius (0 = infinito), strength, dir } */
  addField(f) { const F = { type: f.type || 'wind', position: new THREE.Vector3(...(f.position || [0, 0, 0])), radius: f.radius ?? 0, strength: f.strength ?? 5, dir: new THREE.Vector3(...(f.dir || [1, 0, 0])).normalize(), enabled: true, affectsPlayer: f.affectsPlayer ?? true }; this.fields.push(F); F.remove = () => { this.fields = this.fields.filter(x => x !== F); }; return F; }
  _field(F, p, vel, h, mass = 1) {
    _a.subVectors(p, F.position); const d = _a.length(); if (F.radius && d > F.radius) return false; const fall = F.radius ? 1 - d / F.radius : 1, k = F.strength * fall * h; if (d > 1e-5) _a.divideScalar(d);
    if (F.type === 'wind') vel.addScaledVector(F.dir, k / Math.sqrt(mass)); else if (F.type === 'attract') vel.addScaledVector(_a, -k); else if (F.type === 'repel') vel.addScaledVector(_a, k);
    else if (F.type === 'vortex') { _b.set(-_a.z, 0, _a.x); vel.addScaledVector(_b, k).addScaledVector(_a, -k * 0.35); vel.y += k * 0.25; } else if (F.type === 'gravity') vel.addScaledVector(F.dir, k); else if (F.type === 'drag') vel.multiplyScalar(Math.max(0, 1 - F.strength * fall * h));
    return true;
  }
  /** mola entre dois corpos (ou corpo e ponto fixo [x,y,z]): { length, k:40, damping:2 } */
  addSpring(a, b, o = {}) { const sp = { a, b, length: o.length ?? null, k: o.k ?? 40, damping: o.damping ?? 2, rope: !!o.rope }; const pa = a.pos || new THREE.Vector3(...a), pb = b.pos || new THREE.Vector3(...b); if (sp.length === null) sp.length = pa.distanceTo(pb); this.springs.push(sp); sp.remove = () => { this.springs = this.springs.filter(x => x !== sp); }; return sp; }
  _springs(h) { for (const s of this.springs) { const A = s.a.pos ? s.a : null, B = s.b.pos ? s.b : null, pa = A ? A.pos : _c.set(...s.a), pb = B ? B.pos : _v.set(...s.b);
    _a.subVectors(pb, pa); const L = _a.length(); if (L < 1e-6 || (s.rope && L <= s.length)) continue; _a.divideScalar(L); const rv = (B ? B.vel.dot(_a) : 0) - (A ? A.vel.dot(_a) : 0), f = (s.k * (L - s.length) + s.damping * rv) * h;
    if (A) { A.vel.addScaledVector(_a, f / A.mass); A.sleep = 0; } if (B) { B.vel.addScaledVector(_a, -f / B.mass); B.sleep = 0; } } }
  _extentY(b) { if (b.shape !== 'box') return b.radius; const e = b.quat; let s = 0; for (const [ax, hh] of [[_E.x, b.half.x], [_E.y, b.half.y], [_E.z, b.half.z]]) s += Math.abs(_c.copy(ax).applyQuaternion(e).y) * hh; return s; }
  /** passo da simulação: corpo rígido com contatos por vértice, inércia, atrito de Coulomb e impulsos sequenciais */
  step(dt) {
    const sub = this.substeps ?? 3, h = dt / sub, iters = this.iterations ?? 10;
    for (let s = 0; s < sub; s++) {
      if (this.springs.length) this._springs(h);
      // 1) forças
      for (const b of this.bodies) {
        if (!b.enabled || b.invMass === 0 || b.sleep > 0.6) continue;
        b.vel.y += this.gravity * b.gravityScale * h;
        for (const F of this.fields) if (F.enabled) this._field(F, b.pos, b.vel, h, b.mass);
        b.inWater = false;
        for (const w of this.waters) { if (b.pos.x < w.x0 || b.pos.x > w.x1 || b.pos.z < w.z0 || b.pos.z > w.z1) continue; const r = b.radius, depth = w.level - (b.pos.y - r); if (depth <= 0) continue; const k = clamp(depth / (2 * r), 0, 1);
          b.vel.y += -this.gravity * k * 1.6 * b.buoyancy * h; b.vel.multiplyScalar(1 - Math.min(1, 1.8 * k * h)); b.angVel.multiplyScalar(1 - Math.min(1, 1.5 * k * h)); if (!b._wet && b.vel.y < -1.5 && b.onHit) b.onHit(-b.vel.y, new THREE.Vector3(0, 1, 0), 'water'); b.inWater = true; }
        b._wet = b.inWater;
        if (b.drag) b.vel.multiplyScalar(Math.max(0, 1 - b.drag * h)); if (b.angDrag) b.angVel.multiplyScalar(Math.max(0, 1 - b.angDrag * h));
      }
      // 2) contatos
      const C = this._contacts();
      // acorda quem dorme ao ser tocado por um corpo em movimento (velocidade linear ou de giro): dominós, pilhas
      const moving = x => x.sleep <= 0.6 && (x.vel.lengthSq() + x.angVel.lengthSq() * x.bound * x.bound) > 0.004;
      for (const c of C) if (c.b) { if (c.a.sleep > 0.6 && moving(c.b)) c.a.sleep = 0; else if (c.b.sleep > 0.6 && moving(c.a)) c.b.sleep = 0; }
      // 3) prepara
      for (const c of C) { const A = c.a, B = c.b; c.ra = c.p.clone().sub(A.pos); c.rb = B ? c.p.clone().sub(B.pos) : null;
        c.kn = this._k(A, c.ra, c.n) + (B ? this._k(B, c.rb, c.n) : 0); const vn = this._vrel(c, _v).dot(c.n);
        c.bias = Math.min(3, 0.25 / h * Math.max(0, c.depth - 0.004)); c.e = vn < -1.2 ? -vn * Math.min(A.restitution, B ? B.restitution : A.restitution) : 0; c.jn = 0; c.jt = 0; c.mu = Math.sqrt(A.friction * (B ? B.friction : 0.8)); c.vn0 = -vn; }
      // 4) resolve
      for (let it = 0; it < iters; it++) for (const c of C) {
        const vr = this._vrel(c, _v), vn = vr.dot(c.n); let dj = (-vn + c.bias + c.e) / c.kn; const nj = Math.max(0, c.jn + dj); dj = nj - c.jn; c.jn = nj; if (dj) this._apply(c, _w.copy(c.n).multiplyScalar(dj));
        const vr2 = this._vrel(c, _v), vt = vr2.addScaledVector(c.n, -vr2.dot(c.n)), vl = vt.length(); if (vl < 1e-6) continue; const t = vt.divideScalar(vl), kt = this._k(c.a, c.ra, t) + (c.b ? this._k(c.b, c.rb, t) : 0);
        const lim = c.mu * c.jn; let jt = Math.min(vl / kt, Math.max(0, lim - c.jt)); c.jt += jt; if (jt > 0) this._apply(c, _w.copy(t).multiplyScalar(-jt));
      }
      // 5) integra posições e eventos
      const hits = new Set();
      for (const c of C) if (c.vn0 > 1.2) { const key = c.a.id + ':' + (c.b ? c.b.id : c.other); if (hits.has(key)) continue; hits.add(key); if (c.a.onHit) c.a.onHit(c.vn0, c.n.clone(), c.b ? c.b.owner : c.other, c.p && c.p.clone()); if (c.b && c.b.onHit) c.b.onHit(c.vn0, c.n.clone().negate(), c.a.owner, c.p && c.p.clone()); }
      for (const b of this.bodies) { b.onGround = false; }
      for (const c of C) { if (c.n.y > 0.6) c.a.onGround = true; if (c.b && c.n.y < -0.6) c.b.onGround = true; if (c.b && c.b.sleep <= 0.6 && (c.a.sleep > 0.6) && c.b.vel.lengthSq() > 0.05) c.a.sleep = 0; if (c.b && c.a.sleep <= 0.6 && c.b.sleep > 0.6 && c.a.vel.lengthSq() > 0.05) c.b.sleep = 0; }
      for (const b of this.bodies) {
        if (!b.enabled || b.invMass === 0) continue; if (b.sleep > 0.6) { b.vel.set(0, 0, 0); b.angVel.set(0, 0, 0); continue; }
        b.pos.addScaledVector(b.vel, h); const w = b.angVel, wl = w.length(); if (wl > 1e-6) { if (wl > 60) w.multiplyScalar(60 / wl); _q.setFromAxisAngle(_c.copy(w).normalize(), Math.min(wl, 60) * h); b.quat.premultiply(_q).normalize(); }
        if (b.pos.y < this.groundMin) { b.pos.y = this.groundMin; b.vel.set(0, 0, 0); }
        b.sleep = b.vel.lengthSq() < 0.01 && b.angVel.lengthSq() < 0.02 && b.onGround ? b.sleep + h : 0;
      }
    }
    for (const b of this.bodies) if (b.object && b.enabled) { b.object.quaternion.copy(b.quat); b.object.position.copy(b.pos).sub(_c.copy(b.offset).applyQuaternion(b.quat)); }
  }
  _k(b, r, n) { if (!b.invMass) return 0; _a.copy(r).cross(n); this._invI(b, _a, _b); return b.invMass + _b.cross(r).dot(n); }
  _vrel(c, out) { const A = c.a, B = c.b; out.copy(A.angVel).cross(c.ra).add(A.vel); if (B) { _n.copy(B.angVel).cross(c.rb).add(B.vel); out.sub(_n); } return out; }
  _apply(c, J) { const A = c.a, B = c.b; if (A.invMass) { A.vel.addScaledVector(J, A.invMass); this._addAng(A, _a.copy(c.ra).cross(J)); } if (B && B.invMass) { B.vel.addScaledVector(J, -B.invMass); this._addAng(B, _a.copy(c.rb).cross(J), -1); } }
  _verts(b) { const out = [], h = b.half; for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(new THREE.Vector3(sx * h.x, sy * h.y, sz * h.z).applyQuaternion(b.quat).add(b.pos)); return out; }
  _groundN(x, z) { const e = 0.15, g = this.ground; if (!g) return new THREE.Vector3(0, 1, 0); const a = g(x - e, z), b = g(x + e, z), c = g(x, z - e), d = g(x, z + e); if (a === null || b === null || c === null || d === null) return new THREE.Vector3(0, 1, 0); return new THREE.Vector3(a - b, 2 * e, c - d).normalize(); }
  /** gera contatos { a, b|null, p, n (empurra a), depth, other } */
  _contacts() {
    const C = [], add = (a, b, p, n, depth, other) => C.push({ a, b, p, n, depth, other }); let id = 0;
    for (const b of this.bodies) b.id ??= ++Physics._bid;
    for (const A of this.bodies) {
      if (!A.enabled || A.invMass === 0 || A.sleep > 0.6) continue;
      const box = A.shape === 'box', V = box ? this._verts(A) : null, R = A.bound;
      // chão / terreno
      if (box) { for (const v of V) { const gy = this.groundAt(v.x, v.z) ?? this.groundMin; if (v.y < gy) { const n = this._groundN(v.x, v.z); add(A, null, v, n, (gy - v.y) * n.y, 'ground'); } } }
      else { const gy = this.groundAt(A.pos.x, A.pos.z) ?? this.groundMin; if (A.pos.y - A.radius < gy) { const n = this._groundN(A.pos.x, A.pos.z); add(A, null, A.pos.clone().addScaledVector(n, -A.radius), n, (gy - (A.pos.y - A.radius)) * n.y, 'ground'); } }
      // estáticos
      const bb = new THREE.Box3(A.pos.clone().subScalar(R + 0.02), A.pos.clone().addScalar(R + 0.02));
      for (const c of this.query(bb)) { if (c.owner && c.owner === A.owner) continue;
        if (c.obb) {
          if (box) boxBox(new OBB(A.pos, A.half, A.quat), c.obb, V, (p, n, d) => add(A, null, p, n, d, c.owner));
          else { const q = c.obb.closest(A.pos, new THREE.Vector3()), d = q.distanceTo(A.pos); if (d < A.radius) { if (d > 1e-6) add(A, null, q, A.pos.clone().sub(q).divideScalar(d), A.radius - d, c.owner); else { const po = c.obb.pushOut(A.pos); add(A, null, A.pos.clone(), po.n, po.depth + A.radius, c.owner); } } }
        } else if (c.sphere) {
          if (box) { for (const v of V) { const d = v.distanceTo(c.sphere.c); if (d < c.sphere.r && d > 1e-6) add(A, null, v, v.clone().sub(c.sphere.c).divideScalar(d), c.sphere.r - d, c.owner); } }
          else { const d = A.pos.distanceTo(c.sphere.c), rr = A.radius + c.sphere.r; if (d < rr && d > 1e-6) { const n = A.pos.clone().sub(c.sphere.c).divideScalar(d); add(A, null, A.pos.clone().addScaledVector(n, -A.radius), n, rr - d, c.owner); } }
        }
      }
    }
    // corpo × corpo
    const B = this.bodies;
    for (let i = 0; i < B.length; i++) { const a = B[i]; if (!a.enabled) continue;
      for (let j = i + 1; j < B.length; j++) { const b = B[j]; if (!b.enabled || ((a.sleep > 0.6 || !a.invMass) && (b.sleep > 0.6 || !b.invMass))) continue; if (a.owner && a.owner === b.owner) continue;
        const d = a.pos.distanceTo(b.pos); if (d > a.bound + b.bound) continue;
        // a precisa ser dinâmico (é quem recebe o empurrão "n")
        let A = a, Bb = b; if (!A.invMass) { A = b; Bb = a; }
        if (A.shape === 'box' && Bb.shape === 'box') boxBox(new OBB(A.pos, A.half, A.quat), new OBB(Bb.pos, Bb.half, Bb.quat), this._verts(A), (p, n, dd) => add(A, Bb, p, n, dd));
        else if (A.shape === 'sphere' && Bb.shape === 'sphere') { const rr = A.radius + Bb.radius; if (d < rr && d > 1e-6) { const n = A.pos.clone().sub(Bb.pos).divideScalar(d); add(A, Bb, Bb.pos.clone().addScaledVector(n, Bb.radius), n, rr - d); } }
        else { const S = A.shape === 'sphere' ? A : Bb, X = S === A ? Bb : A, O = new OBB(X.pos, X.half, X.quat), q = O.closest(S.pos, new THREE.Vector3()), dd = q.distanceTo(S.pos);
          if (dd < S.radius) { let n = dd > 1e-6 ? S.pos.clone().sub(q).divideScalar(dd) : O.pushOut(S.pos).n, dep = S.radius - dd; if (S !== A) n = n.negate(); add(A, Bb, q, n, dep); } }
      } }
    return C;
  }
  // ---------------------------------------------------------------- consultas
  /** raycast(origem, direção, distância, filtro(c)) → { point, normal, distance, collider, owner, body } | null */
  raycast(origin, dir, max = 100, filter = null) {
    const d = dir.clone().normalize(), end = origin.clone().addScaledVector(d, max), bb = new THREE.Box3().setFromPoints([origin, end]).expandByScalar(0.01);
    let best = null; const consider = (dist, n, c, body) => { if (dist >= 0 && dist <= max && (!best || dist < best.distance)) best = { distance: dist, normal: n, collider: c, owner: c ? c.owner : body.owner, body }; };
    // percorre a grade ao longo do raio em blocos (evita consultar uma caixa gigante)
    const steps = Math.max(1, Math.ceil(max / CELL)), seen = new Set();
    for (let i = 0; i < steps; i++) { const a = origin.clone().addScaledVector(d, i * CELL), b = origin.clone().addScaledVector(d, Math.min(max, (i + 1) * CELL)); for (const c of this.query(new THREE.Box3().setFromPoints([a, b]).expandByScalar(0.05))) {
      if (seen.has(c)) continue; seen.add(c); if (filter && !filter(c)) continue;
      if (c.obb) { const h = c.obb.raycast(origin, d, max); if (h) consider(h.distance, h.normal, c); }
      else { const oc = origin.clone().sub(c.sphere.c), bq = oc.dot(d), cq = oc.lengthSq() - c.sphere.r ** 2, disc = bq * bq - cq; if (disc >= 0) { const t = -bq - Math.sqrt(disc); if (t >= 0) consider(t, origin.clone().addScaledVector(d, t).sub(c.sphere.c).normalize(), c); } }
    } if (best && best.distance < (i + 1) * CELL) break; }
    for (const b of this.bodies) { if (filter && !filter({ owner: b.owner, body: b })) continue; const oc = origin.clone().sub(b.pos), bq = oc.dot(d), cq = oc.lengthSq() - b.radius ** 2, disc = bq * bq - cq; if (disc >= 0) { const t = -bq - Math.sqrt(disc); if (t >= 0) consider(t, origin.clone().addScaledVector(d, t).sub(b.pos).normalize(), null, b); } }
    if (this.ground && d.y < 0) { let prev = 0; for (let t = 0.25; t <= max; t += 0.25) { const p = origin.clone().addScaledVector(d, t), g = this.ground(p.x, p.z); if (g !== null && p.y <= g) { let lo = prev, hi = t; for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2, q = origin.clone().addScaledVector(d, m); if (q.y <= this.ground(q.x, q.z)) hi = m; else lo = m; }
      if (!best || hi < best.distance) { const q = origin.clone().addScaledVector(d, hi), e = 0.2, nx = this.ground(q.x - e, q.z) - this.ground(q.x + e, q.z), nz = this.ground(q.x, q.z - e) - this.ground(q.x, q.z + e); best = { distance: hi, normal: new THREE.Vector3(nx, 2 * e, nz).normalize(), collider: null, owner: 'ground' }; } break; } prev = t; if (best && t > best.distance) break; } }
    if (best) best.point = origin.clone().addScaledVector(d, best.distance);
    return best;
  }
  /** colisores e corpos que tocam uma esfera */
  overlapSphere(center, r) { const out = []; for (const c of this.query(new THREE.Box3(center.clone().subScalar(r), center.clone().addScalar(r)))) { if (c.obb ? c.obb.closest(center, _v).distanceTo(center) <= r : c.sphere.c.distanceTo(center) <= r + c.sphere.r) out.push(c); } for (const b of this.bodies) if (b.pos.distanceTo(center) <= r + b.radius) out.push({ body: b, owner: b.owner }); return out; }
  /** atualiza gatilhos para os "agentes" (posições a testar): [{ id, position, height }] */
  updateTriggers(agents) {
    for (const t of this.triggers) { if (!t.enabled) continue;
      for (const a of agents) { const p = _c.set(a.position.x, a.position.y + (a.height || 1.7) * 0.5, a.position.z), inside = t.obb ? t.obb.contains(p, 0.2) : p.distanceTo(t.sphere.c) < t.sphere.r, was = t.inside.has(a.id);
        if (inside && !was) { t.inside.add(a.id); t.onEnter && t.onEnter(a, t); } else if (!inside && was) { t.inside.delete(a.id); t.onExit && t.onExit(a, t); } } }
  }
  stats() { return { statics: this.statics.length, bodies: this.bodies.length, triggers: this.triggers.length, cells: this.grid.size }; }
}

/** contato caixa × caixa: normal única pelo SAT (eixos de face preferidos) e pontos = vértices de cada uma dentro da outra */
function boxBox(OA, OB, VA, emit) {
  const sat = satOBB(OA, OB, true); if (!sat) return; const n = sat.n, sB = OB.center.dot(n) + OB.half.x * Math.abs(OB.ax[0].dot(n)) + OB.half.y * Math.abs(OB.ax[1].dot(n)) + OB.half.z * Math.abs(OB.ax[2].dot(n));
  const sA = OA.center.dot(n) - (OA.half.x * Math.abs(OA.ax[0].dot(n)) + OA.half.y * Math.abs(OA.ax[1].dot(n)) + OA.half.z * Math.abs(OA.ax[2].dot(n))); let k = 0;
  for (const v of VA) { const pen = sB - v.dot(n); if (pen > -0.002 && OB.contains(v, 0.01)) { emit(v, n, Math.max(0, pen)); k++; } }
  for (const v of obbVerts(OB)) { const pen = v.dot(n) - sA; if (pen > -0.002 && OA.contains(v, 0.01)) { emit(v, n, Math.max(0, pen)); k++; } }
  if (!k) emit(OA.closest(OB.center, new THREE.Vector3()).add(OB.closest(OA.center, new THREE.Vector3())).multiplyScalar(0.5), n, sat.depth);
}
/** SAT entre duas OBBs → { n (empurra a para fora de b), depth } | null */
export function satOBB(a, b, preferFace = false) {
  const axes = [...a.ax, ...b.ax]; for (const x of a.ax) for (const y of b.ax) { const c = new THREE.Vector3().crossVectors(x, y); if (c.lengthSq() > 1e-8) axes.push(c.normalize()); }
  const T = b.center.clone().sub(a.center); let best = 1e9, bestK = 1e9, bn = null;
  for (const L of axes) {
    const ra = a.half.x * Math.abs(a.ax[0].dot(L)) + a.half.y * Math.abs(a.ax[1].dot(L)) + a.half.z * Math.abs(a.ax[2].dot(L));
    const rb = b.half.x * Math.abs(b.ax[0].dot(L)) + b.half.y * Math.abs(b.ax[1].dot(L)) + b.half.z * Math.abs(b.ax[2].dot(L));
    const dist = Math.abs(T.dot(L)), pen = ra + rb - dist; if (pen <= 0) return null;
    const pk = preferFace && axes.indexOf(L) >= 6 ? pen * 1.05 + 0.002 : pen;
    if (pk < bestK) { bestK = pk; best = pen; bn = L.clone().multiplyScalar(T.dot(L) > 0 ? -1 : 1); }
  }
  return { n: bn, depth: best };
}
