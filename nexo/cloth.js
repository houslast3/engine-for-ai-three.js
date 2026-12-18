/*! Nexo · tecido (Verlet): bandeiras, cortinas, toalhas sobre mesas, capas, lençóis.
 *  game.cloth({ size:[2,1.5], res:[24,18], position:[0,3,0], rotation:[0,0,0], pin:'top'|'corners'|'left'|'none'|[índices], attach: entidade,
 *               material:'fabric', color:'#a33', texture, stiffness:1, mass:1, wind:1, drop:true (cai sobre objetos), collide:true, damping:0.02 })
 *  → { mesh, release(i), pin(i), setWind(k), destroy() } */
import { THREE, clamp } from './core.js';
import { material } from './materials.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Vector3();

export class Cloth {
  constructor(game, o = {}) {
    this.game = game; this.o = o; const [W, H] = o.size || [2, 1.5], [nx, ny] = o.res || [Math.max(8, Math.round(W * 12)), Math.max(8, Math.round(H * 12))];
    this.nx = nx; this.ny = ny; const N = (nx + 1) * (ny + 1); this.N = N;
    this.p = new Float32Array(N * 3); this.pp = new Float32Array(N * 3); this.inv = new Float32Array(N).fill(1); this.pinPos = new Map();
    // orientação: horizontal (toalha) se drop / horizontal:true, senão vertical (bandeira/cortina)
    const horiz = o.horizontal ?? !!o.drop, m = new THREE.Matrix4().compose(new THREE.Vector3(...(o.position || [0, 2, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.rotation || [0, 0, 0]).map(v => v * Math.PI / 180), 'YXZ')), new THREE.Vector3(1, 1, 1));
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const k = j * (nx + 1) + i, x = (i / nx - 0.5) * W, y = horiz ? 0 : (1 - j / ny) * -H, z = horiz ? (j / ny - 0.5) * H : 0; _a.set(x, y, z).applyMatrix4(m); this.p.set([_a.x, _a.y, _a.z], k * 3); }
    this.pp.set(this.p);
    // restrições: estrutura + cisalhamento + flexão
    const C = []; const id = (i, j) => j * (nx + 1) + i, add = (a, b, s) => { const dx = this.p[a * 3] - this.p[b * 3], dy = this.p[a * 3 + 1] - this.p[b * 3 + 1], dz = this.p[a * 3 + 2] - this.p[b * 3 + 2]; C.push(a, b, Math.hypot(dx, dy, dz), s); };
    const st = o.stiffness ?? 1;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { if (i < nx) add(id(i, j), id(i + 1, j), 1); if (j < ny) add(id(i, j), id(i, j + 1), 1); if (i < nx && j < ny) { add(id(i, j), id(i + 1, j + 1), 0.6 * st); add(id(i + 1, j), id(i, j + 1), 0.6 * st); } if (i < nx - 1) add(id(i, j), id(i + 2, j), 0.25 * st); if (j < ny - 1) add(id(i, j), id(i, j + 2), 0.25 * st); }
    this.c = new Float32Array(C);
    // fixações
    const pin = o.pin ?? (o.drop ? 'none' : 'top'), P = [];
    if (pin === 'top') for (let i = 0; i <= nx; i++) P.push(id(i, 0)); else if (pin === 'left') for (let j = 0; j <= ny; j++) P.push(id(0, j)); else if (pin === 'corners') P.push(id(0, 0), id(nx, 0)); else if (pin === 'all4') P.push(id(0, 0), id(nx, 0), id(0, ny), id(nx, ny)); else if (Array.isArray(pin)) P.push(...pin);
    for (const k of P) this.pin(k);
    if (o.attach) { const obj = o.attach.object || o.attach; obj.updateMatrixWorld(true); this.attach = { obj, inv: obj.matrixWorld.clone().invert(), local: new Map() }; for (const k of P) this.attach.local.set(k, new THREE.Vector3(this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]).applyMatrix4(this.attach.inv)); }
    // malha
    const g = new THREE.BufferGeometry(), uv = new Float32Array(N * 2), idx = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const k = id(i, j); uv[k * 2] = i / nx * (o.uvRepeat ?? 1); uv[k * 2 + 1] = 1 - j / ny * (o.uvRepeat ?? 1); if (i < nx && j < ny) idx.push(k, id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)); }
    this.pos = new THREE.BufferAttribute(this.p.slice(), 3); this.pos.setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', this.pos); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const mat = material(o.material || 'fabric', { color: o.color ?? 0xa83a3a, texture: o.texture, side: THREE.DoubleSide, vertexColors: false, ...(o.matOpts || {}) });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.name = o.name || 'tecido'; game.scene.add(this.mesh);
    this.wind = o.wind ?? 1; this.t = Math.random() * 10; this.iter = o.iterations ?? 8; this.sleep = 0;
    this.spheres = o.spheres || []; // [{ center:Vector3|entidade, radius }]
  }
  pin(k) { this.inv[k] = 0; this.pinPos.set(k, [this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]]); return this; }
  release(k) { if (k === undefined) { for (const key of this.pinPos.keys()) this.inv[key] = 1; this.pinPos.clear(); } else { this.inv[k] = 1; this.pinPos.delete(k); } this.sleep = 0; return this; }
  setWind(k) { this.wind = k; return this; }
  addSphere(center, radius) { this.spheres.push({ center, radius }); return this; }
  update(dt) {
    dt = Math.min(dt, 1 / 30); this.t += dt; const p = this.p, pp = this.pp, inv = this.inv, N = this.N, g = this.game, ph = g.physics, W = g.fx ? g.fx.wind : new THREE.Vector3(1, 0, 0.4), drag = 1 - (this.o.damping ?? 0.02);
    if (this.attach) { this.attach.obj.updateMatrixWorld(true); for (const [k, l] of this.attach.local) { _a.copy(l).applyMatrix4(this.attach.obj.matrixWorld); this.pinPos.set(k, [_a.x, _a.y, _a.z]); } }
    const sub = 2, h = dt / sub, gy = ph.gravity * h * h, wk = this.wind * h * h * 2.5;
    const box = new THREE.Box3(); for (let k = 0; k < N; k++) box.expandByPoint(_a.set(p[k * 3], p[k * 3 + 1], p[k * 3 + 2])); box.expandByScalar(0.5);
    const statics = this.o.collide === false ? [] : [...ph.query(box)].filter(c => !c.trigger);
    const bodies = this.o.collide === false ? [] : ph.bodies.filter(b => box.distanceToPoint(b.pos) < b.radius);
    for (let s = 0; s < sub; s++) {
      for (let k = 0; k < N; k++) { if (!inv[k]) continue; const i = k * 3, x = p[i], y = p[i + 1], z = p[i + 2];
        const gust = 0.6 + 0.4 * Math.sin(this.t * 2.1 + x * 0.7 + z * 0.5) * Math.sin(this.t * 1.3 + y); p[i] += (x - pp[i]) * drag + W.x * wk * gust; p[i + 1] += (y - pp[i + 1]) * drag + gy + W.y * wk * gust; p[i + 2] += (z - pp[i + 2]) * drag + W.z * wk * gust; pp[i] = x; pp[i + 1] = y; pp[i + 2] = z; }
      const C = this.c;
      for (let it = 0; it < this.iter; it++) {
        for (let c = 0; c < C.length; c += 4) { const a = C[c] * 3, b = C[c + 1] * 3, wa = inv[C[c]], wb = inv[C[c + 1]], w = wa + wb; if (!w) continue; const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], L = Math.hypot(dx, dy, dz) || 1e-6, f = (L - C[c + 2]) / L * C[c + 3] / w;
          p[a] += dx * f * wa; p[a + 1] += dy * f * wa; p[a + 2] += dz * f * wa; p[b] -= dx * f * wb; p[b + 1] -= dy * f * wb; p[b + 2] -= dz * f * wb; }
        for (const [k, v] of this.pinPos) { p[k * 3] = v[0]; p[k * 3 + 1] = v[1]; p[k * 3 + 2] = v[2]; }
      }
      // colisões
      const th = this.o.thickness ?? 0.02;
      for (let k = 0; k < N; k++) { if (!inv[k]) continue; const i = k * 3; _a.set(p[i], p[i + 1], p[i + 2]);
        const gyv = ph.groundAt(_a.x, _a.z) ?? (ph.ground ? null : 0); if (gyv !== null && _a.y < gyv + th) { _a.y = gyv + th; pp[i] = lerpF(pp[i], _a.x, 0.6); pp[i + 2] = lerpF(pp[i + 2], _a.z, 0.6); }
        for (const c of statics) { if (c.obb) { if (c.obb.contains(_a, th)) { const r = c.obb.pushOut(_a); _a.addScaledVector(r.n, r.depth + th); pp[i] = lerpF(pp[i], _a.x, 0.9); pp[i + 2] = lerpF(pp[i + 2], _a.z, 0.9); } } else { const sp = c.sphere; _b.subVectors(_a, sp.c); const L = _b.length(); if (L < sp.r + th) _a.copy(sp.c).addScaledVector(_b, (sp.r + th) / (L || 1)); } }
        for (const b of bodies) { _b.subVectors(_a, b.pos); const L = _b.length(); if (L < b.radius + th) _a.copy(b.pos).addScaledVector(_b, (b.radius + th) / (L || 1)); }
        for (const s of this.spheres) { const c = s.center.object ? s.center.object.getWorldPosition(_q) : s.center; _b.subVectors(_a, c); const L = _b.length(); if (L < s.radius + th) _a.copy(c).addScaledVector(_b, (s.radius + th) / (L || 1)); }
        p[i] = _a.x; p[i + 1] = _a.y; p[i + 2] = _a.z; }
    }
    this.pos.array.set(p); this.pos.needsUpdate = true; this.mesh.geometry.computeVertexNormals(); this.mesh.geometry.computeBoundingSphere();
  }
  destroy() { this.game.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.game.cloths = this.game.cloths.filter(c => c !== this); }
}
const lerpF = (a, b, t) => a + (b - a) * t;
void clamp;
