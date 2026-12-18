/*! Nexo · Forja — modelagem por código no estilo Blender/AutoCAD, encadeável em uma linha.
 *
 *  F.cube(1, 0.2, 1, { bevel: 0.02 }).mat('wood').sub(F.cyl(0.1, 0.1, 1)).twist(30).at(0, 1, 0).spawn()
 *
 *  F  = primitivas e construtores (cube, sphere, cyl, lathe, extrude, sweep, loft, sdf, text...)
 *  P  = perfis 2D (rect, round, circle, ngon, star, superellipse)
 *  S  = campos de distância (escultura orgânica): ball, box, capsule, cone, ellipsoid, torus + união suave, subtração...
 *  D  = deformadores combináveis (CPU com .apply ou GPU animado com .live): wave, ripple, pulse, noise, twist, sway, flag...
 *
 *  Uma Shape guarda peças (geometria não indexada + material). Operações de modelagem mudam a geometria;
 *  .at()/.face() só definem onde o objeto nasce no mundo. Unidades: metros; ângulos em graus. */
import { THREE, TSL, PI, TAU, clamp, clamp01, lerp, color as toColor, rng, segs } from './core.js';
import { material, glowMaterial, PRESETS as MAT_PRESETS } from './materials.js';
/** clona um Object3D compartilhando geometria/material e copiando userData por referência
 *  (o clone padrão do three passa userData por JSON — com userData.model/shape isso serializa a geometria inteira) */
export function cloneShared(src) { const uds = []; src.traverse(o => { uds.push(o.userData); o.userData = {}; });
  let c; try { c = src.clone(); } finally { let i = 0; src.traverse(o => { o.userData = uds[i++]; }); }
  let i = 0; c.traverse(o => { o.userData = { ...uds[i++] }; }); return c; }
/** a cor pode ir para os vértices quando ela só tinge a cor difusa (não vale para brilho, vidro, recorte, transparência) */
function colorToVertexOK(mat) {
  if (!Shape.colorToVertex || !mat || mat.preset === '__glow') return false; const o = mat.opts || {}; if (o.color === undefined || o.color === null || o.vc === false || o.__live) return false;
  const P = MAT_PRESETS[mat.preset] || {}; if (P.cutout || o.cutout || P.transparent || o.transparent || (o.opacity ?? P.opacity ?? 1) < 1 || P.water || o.transmission || (P.phys && P.phys.transmission) || P.video || o.video) return false;
  return true;
}
import { boxProjectUV, roundedBox } from './geometry.js';
import { design } from './variants.js';
import { voronoiPieces, openEdgeCount } from './volume.js';

let GAME = null;
export const setForgeGame = g => { GAME = g; };
const D2R = PI / 180;
const _v = new THREE.Vector3(), _m = new THREE.Matrix4();

// =============================================================================================
//  utilidades de geometria (sempre não indexada, com position/normal/uv/color)
// =============================================================================================
function prep(g) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.attributes.color) { const c = new Float32Array(n * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  if (!g.attributes.normal) g.computeVertexNormals();
  g.clearGroups(); return g;
}
function geoFrom(pos, uv, col) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); if (col) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  return prep(g);
}
function mergeGeos(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), C = new Float32Array(n * 3); let o = 0;
  for (const g of list) { const c = g.attributes.position.count; P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); U.set(g.attributes.uv.array, o * 2); C.set(g.attributes.color.array, o * 3); o += c; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); return g;
}
const keyOf = (x, y, z) => Math.round(x * 1e4) + '_' + Math.round(y * 1e4) + '_' + Math.round(z * 1e4);
/** normais com ângulo de suavização (Auto Smooth): faces com diferença menor que `angle` graus ficam lisas entre si */
export function autoNormals(g, angle = 45) {
  if (angle === 'keep' && g.attributes.normal) return g;
  const p = g.attributes.position.array, n = p.length / 9 | 0, fn = new Float32Array(n * 3), cos = Math.cos(angle * D2R), map = new Map();
  for (let f = 0; f < n; f++) { const o = f * 9, ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2], bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
    fn[f * 3] = ay * bz - az * by; fn[f * 3 + 1] = az * bx - ax * bz; fn[f * 3 + 2] = ax * by - ay * bx;
    for (let k = 0; k < 3; k++) { const key = keyOf(p[o + k * 3], p[o + k * 3 + 1], p[o + k * 3 + 2]); let l = map.get(key); if (!l) map.set(key, l = []); l.push(f); } }
  const out = new Float32Array(p.length), len = f => Math.hypot(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) || 1;
  for (let f = 0; f < n; f++) { const L = len(f), ox = fn[f * 3] / L, oy = fn[f * 3 + 1] / L, oz = fn[f * 3 + 2] / L;
    for (let k = 0; k < 3; k++) { const o = f * 9 + k * 3; let sx = 0, sy = 0, sz = 0;
      if (angle <= 0) { sx = ox; sy = oy; sz = oz; } else for (const q of map.get(keyOf(p[o], p[o + 1], p[o + 2]))) { const Lq = len(q), qx = fn[q * 3], qy = fn[q * 3 + 1], qz = fn[q * 3 + 2]; if ((qx * ox + qy * oy + qz * oz) / Lq >= cos || angle >= 180) { sx += qx; sy += qy; sz += qz; } }
      let l = Math.hypot(sx, sy, sz); if (l < 1e-12) { if (L > 1e-9 && fn[f * 3] * fn[f * 3] + fn[f * 3 + 1] * fn[f * 3 + 1] + fn[f * 3 + 2] * fn[f * 3 + 2] > 0) { sx = ox; sy = oy; sz = oz; l = 1; } else { sx = 0; sy = 1; sz = 0; l = 1; } } out[o] = sx / l; out[o + 1] = sy / l; out[o + 2] = sz / l; } }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3)); return g;
}
function bbox(parts) { const b = new THREE.Box3(); for (const pt of parts) { pt.g.computeBoundingBox(); b.union(pt.g.boundingBox); } return b; }
function flipWinding(g) { for (const k of ['position', 'normal', 'uv', 'color']) { const a = g.attributes[k], s = a.itemSize, arr = a.array; for (let f = 0; f < a.count; f += 3) for (let j = 0; j < s; j++) { const t = arr[(f + 1) * s + j]; arr[(f + 1) * s + j] = arr[(f + 2) * s + j]; arr[(f + 2) * s + j] = t; } a.needsUpdate = true; } }

// ---- ruído 3D (valor) para modificadores na CPU
const h3 = (x, y, z, s) => { let h = (x * 374761393 + y * 668265263 + z * 1442695041 + s * 2654435761) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise3(x, y, z, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const c = (a, b, d) => h3(xi + a, yi + b, zi + d, s);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
export const fbm3 = (x, y, z, oct = 4, s = 0) => { let a = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { a += noise3(x * f, y * f, z * f, s + i) * amp; f *= 2; amp *= 0.5; } return a; };

// =============================================================================================
//  CSG (BSP) — união, subtração, interseção, preservando material de cada peça
// =============================================================================================
const EPS = 1e-5;
class Vtx { constructor(p, n, uv, c) { this.p = p; this.n = n; this.uv = uv; this.c = c; } clone() { return new Vtx(this.p.clone(), this.n.clone(), this.uv.clone(), this.c.clone()); } flip() { this.n.negate(); }
  lerp(o, t) { return new Vtx(this.p.clone().lerp(o.p, t), this.n.clone().lerp(o.n, t), this.uv.clone().lerp(o.uv, t), this.c.clone().lerp(o.c, t)); } }
class Plane { constructor(n, w) { this.n = n; this.w = w; } clone() { return new Plane(this.n.clone(), this.w); } flip() { this.n.negate(); this.w = -this.w; }
  static from(a, b, c) { const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize(); return new Plane(n, n.dot(a)); }
  split(poly, cpF, cpB, F, B) {
    let type = 0; const types = [];
    for (const v of poly.v) { const t = this.n.dot(v.p) - this.w, ty = t < -EPS ? 2 : t > EPS ? 1 : 0; type |= ty; types.push(ty); }
    if (type === 0) (this.n.dot(poly.plane.n) > 0 ? cpF : cpB).push(poly);
    else if (type === 1) F.push(poly); else if (type === 2) B.push(poly);
    else { const f = [], b = [];
      for (let i = 0; i < poly.v.length; i++) { const j = (i + 1) % poly.v.length, ti = types[i], tj = types[j], vi = poly.v[i], vj = poly.v[j];
        if (ti !== 2) f.push(vi); if (ti !== 1) b.push(ti !== 2 ? vi.clone() : vi);
        if ((ti | tj) === 3) { const t = (this.w - this.n.dot(vi.p)) / this.n.dot(vj.p.clone().sub(vi.p)), v = vi.lerp(vj, t); f.push(v); b.push(v.clone()); } }
      if (f.length >= 3) F.push(new Poly(f, poly.shared)); if (b.length >= 3) B.push(new Poly(b, poly.shared)); }
  }
}
class Poly { constructor(v, shared) { this.v = v; this.shared = shared; this.plane = Plane.from(v[0].p, v[1].p, v[2].p); } clone() { return new Poly(this.v.map(v => v.clone()), this.shared); } flip() { this.v.reverse().forEach(v => v.flip()); this.plane.flip(); } }
class Node {
  constructor(polys) { this.plane = null; this.front = null; this.back = null; this.polys = []; if (polys) this.build(polys); }
  clone() { const n = new Node(); n.plane = this.plane && this.plane.clone(); n.front = this.front && this.front.clone(); n.back = this.back && this.back.clone(); n.polys = this.polys.map(p => p.clone()); return n; }
  invert() { for (const p of this.polys) p.flip(); if (this.plane) this.plane.flip(); if (this.front) this.front.invert(); if (this.back) this.back.invert(); const t = this.front; this.front = this.back; this.back = t; }
  clipPolygons(polys) { if (!this.plane) return polys.slice(); let f = [], b = []; for (const p of polys) this.plane.split(p, f, b, f, b); if (this.front) f = this.front.clipPolygons(f); b = this.back ? this.back.clipPolygons(b) : []; return f.concat(b); }
  clipTo(bsp) { this.polys = bsp.clipPolygons(this.polys); if (this.front) this.front.clipTo(bsp); if (this.back) this.back.clipTo(bsp); }
  all() { let p = this.polys.slice(); if (this.front) p = p.concat(this.front.all()); if (this.back) p = p.concat(this.back.all()); return p; }
  build(polys) { if (!polys.length) return; if (!this.plane) this.plane = polys[0].plane.clone(); const f = [], b = []; for (const p of polys) this.plane.split(p, this.polys, this.polys, f, b);
    if (f.length) { if (!this.front) this.front = new Node(); this.front.build(f); } if (b.length) { if (!this.back) this.back = new Node(); this.back.build(b); } }
}
function toPolys(parts, sharedBase = 0) {
  const out = [];
  parts.forEach((pt, pi) => { const g = pt.g, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, C = g.attributes.color;
    for (let i = 0; i < P.count; i += 3) { const vs = []; for (let k = 0; k < 3; k++) { const j = i + k; vs.push(new Vtx(new THREE.Vector3(P.getX(j), P.getY(j), P.getZ(j)), new THREE.Vector3(N.getX(j), N.getY(j), N.getZ(j)), new THREE.Vector2(U.getX(j), U.getY(j)), new THREE.Vector3(C.getX(j), C.getY(j), C.getZ(j)))); }
      const a = vs[1].p.clone().sub(vs[0].p), b = vs[2].p.clone().sub(vs[0].p); if (a.cross(b).lengthSq() < 1e-14) continue; out.push(new Poly(vs, sharedBase + pi)); } });
  return out;
}
function fromPolys(polys, parts) {
  const by = new Map();
  for (const p of polys) { let a = by.get(p.shared); if (!a) by.set(p.shared, a = { P: [], N: [], U: [], C: [] });
    for (let i = 2; i < p.v.length; i++) for (const v of [p.v[0], p.v[i - 1], p.v[i]]) { a.P.push(v.p.x, v.p.y, v.p.z); a.N.push(v.n.x, v.n.y, v.n.z); a.U.push(v.uv.x, v.uv.y); a.C.push(v.c.x, v.c.y, v.c.z); } }
  const out = []; for (const [s, a] of by) { const g = geoFrom(a.P, a.U, a.C); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(a.N), 3)); out.push({ ...parts[s], g }); }
  return out;
}
function csg(A, B, op) {
  const pa = A.parts, pb = B.parts, all = pa.concat(pb), a = new Node(toPolys(pa, 0)), b = new Node(toPolys(pb, pa.length));
  if (op === 'union') { a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); }
  else if (op === 'sub') { a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert(); }
  else { a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.all()); a.invert(); }
  return fromPolys(a.all(), all);
}

// =============================================================================================
//  Shape
// =============================================================================================
const DEF_MAT = { preset: 'default', opts: {} };
export class Shape {
  /** true: cores de material viram cores por vértice (menos materiais/shaders). Desligue com Shape.colorToVertex = false */
  static colorToVertex = true;
  constructor(parts = []) { this.parts = parts; this.place = { p: [0, 0, 0], r: [0, 0, 0], s: 1 }; this.label = null; this.liveDef = null; this.smoothAngle = 40; this.uvMode = 'box'; this.uvScale = 1; this.sockets = {}; this.id = ++Shape._id; }
  static from(geo, mat = DEF_MAT, o = {}) { const s = new Shape([{ g: prep(geo), mat: { ...mat }, name: o.name || null }]); if (o.smooth !== undefined) s.smoothAngle = o.smooth; if (o.uv) s.uvMode = o.uv; return s; }
  clone() { const s = new Shape(this.parts.map(p => ({ ...p, g: p.g.clone(), mat: { ...p.mat, opts: { ...p.mat.opts } } }))); s.place = JSON.parse(JSON.stringify(this.place)); s._q = this._q && this._q.clone(); Object.assign(s, { label: this.label, liveDef: this.liveDef, smoothAngle: this.smoothAngle, uvMode: this.uvMode, uvScale: this.uvScale, sockets: { ...this.sockets } }); return s; }
  get box() { return bbox(this.parts); }
  get size() { return this.box.getSize(new THREE.Vector3()).toArray(); }
  get center3() { return this.box.getCenter(new THREE.Vector3()).toArray(); }
  get triangles() { let n = 0; for (const p of this.parts) n += p.g.attributes.position.count / 3; return n; }
  _eachPos(fn) { for (const pt of this.parts) { const a = pt.g.attributes.position, arr = a.array; for (let i = 0; i < a.count; i++) { const r = fn(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2], i, pt); if (r) { arr[i * 3] = r[0]; arr[i * 3 + 1] = r[1]; arr[i * 3 + 2] = r[2]; } } a.needsUpdate = true; } return this; }
  _matrix(m) { const neg = m.determinant() < 0; for (const pt of this.parts) { pt.g.applyMatrix4(m); if (neg) flipWinding(pt.g); } for (const k in this.sockets) { const s = this.sockets[k]; s.position = new THREE.Vector3(...s.position).applyMatrix4(m).toArray(); s.dir = new THREE.Vector3(...s.dir).transformDirection(m).toArray(); } return this; }

  // ---------------- colocação no mundo (não muda a malha)
  /** posição onde o objeto nasce */
  at(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; this.place.p = [x, y, z]; return this; }
  /** rotação do objeto no mundo (graus) */
  face(ry = 0, rx = 0, rz = 0) { this.place.r = [rx, ry, rz]; return this; }
  /** escala do objeto no mundo */
  worldScale(s) { this.place.s = s; return this; }
  name(n) { this.label = n; for (const p of this.parts) if (!p.name) p.name = n; return this; }

  // ---------------- transformação da malha (Blender "Apply")
  move(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return this._matrix(_m.makeTranslation(x, y, z)); }
  rot(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; const e = new THREE.Euler(x * D2R, y * D2R, z * D2R, 'YXZ'); this._q = (this._q || new THREE.Quaternion()).premultiply(new THREE.Quaternion().setFromEuler(e)); return this._matrix(_m.makeRotationFromEuler(e)); }
  scale(x = 1, y, z) { if (Array.isArray(x)) [x, y, z] = x; y ??= x; z ??= x; return this._matrix(_m.makeScale(x, y, z)); }
  shear(xy = 0, xz = 0, yz = 0) { return this._matrix(new THREE.Matrix4().set(1, xy, xz, 0, 0, 1, yz, 0, 0, 0, 1, 0, 0, 0, 0, 1)); }
  mirror(axis = 'x') { return this.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1, axis === 'z' ? -1 : 1); }
  /** corta pela metade e espelha o lado positivo (modelagem simétrica) */
  symmetry(axis = 'x') { const n = { x: [-1, 0, 0], y: [0, -1, 0], z: [0, 0, -1] }[axis]; this.slice(n, 0); return this.add(this.clone().mirror(axis)); }
  center(axes = 'xyz') { const c = this.box.getCenter(new THREE.Vector3()); return this.move(axes.includes('x') ? -c.x : 0, axes.includes('y') ? -c.y : 0, axes.includes('z') ? -c.z : 0); }
  /** apoia a base em y = 0 (centraliza em x/z) */
  ground() { const b = this.box, c = b.getCenter(new THREE.Vector3()); return this.move(-c.x, -b.min.y, -c.z); }
  align(axis = 'y', where = 'min', value = 0) { const b = this.box, i = 'xyz'.indexOf(axis), cur = where === 'min' ? b.min.getComponent(i) : where === 'max' ? b.max.getComponent(i) : b.getCenter(_v).getComponent(i); const d = [0, 0, 0]; d[i] = value - cur; return this.move(d); }
  /** encaixa o tamanho em [w,h,d] (proporcional se `keep`) */
  fit(w, h, d, keep = true) { const s = this.size, k = [w / s[0], (h ?? w) / s[1], (d ?? w) / s[2]]; return keep ? this.scale(Math.min(...k.filter(Number.isFinite))) : this.scale(...k); }

  // ---------------- juntar e repetir (JOIN, ARRAY)
  /** junta outras formas (cada uma mantém seu material) */
  add(...others) { for (const o of others.flat()) { if (!o) continue; const c = (o instanceof Model ? o.toShape() : o.clone())._bakePlace(); this.parts.push(...c.parts); Object.assign(this.sockets, c.sockets); } return this; }
  _bakePlace() { const { p, r, s } = this.place; if (p.some(Boolean) || r.some(Boolean) || s !== 1) { this._matrix(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'YXZ')), new THREE.Vector3(s, s, s))); this.place = { p: [0, 0, 0], r: [0, 0, 0], s: 1 }; } return this; }
  array(n, step = [1, 0, 0], rotStep = [0, 0, 0]) { const base = this.clone(); for (let i = 1; i < n; i++) this.add(base.clone().rot(rotStep[0] * i, rotStep[1] * i, rotStep[2] * i).move(step[0] * i, step[1] * i, step[2] * i)); return this; }
  grid(nx, nz, dx = 1, dz = 1) { const base = this.clone(); this.parts = []; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) this.add(base.clone().move(i * dx, 0, j * dz)); return this; }
  /** n cópias em volta do eixo (ARRAYPOLAR); `radius` afasta a peça do centro antes */
  radial(n, axis = 'y', radius = 0, total = 360) { const base = this.clone(); if (radius) base.move(axis === 'x' ? 0 : radius, axis === 'x' ? radius : 0, 0); this.parts = []; for (let i = 0; i < n; i++) { const a = total / (total === 360 ? n : Math.max(1, n - 1)) * i; this.add(base.clone().rot(axis === 'x' ? a : 0, axis === 'y' ? a : 0, axis === 'z' ? a : 0)); } return this; }
  /** n cópias ao longo de um caminho [[x,y,z],...] orientadas pela tangente (ARRAYPATH) */
  along(path, n, orient = true) { const curve = new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p))), base = this.clone(); this.parts = [];
    for (let i = 0; i < n; i++) { const t = n === 1 ? 0 : i / (n - 1), p = curve.getPointAt(t), d = curve.getTangentAt(t), c = base.clone(); if (orient) c._matrix(new THREE.Matrix4().makeRotationY(Math.atan2(d.x, d.z))); this.add(c.move(p.x, p.y, p.z)); } return this; }

  // ---------------- booleanas e cortes
  union(...o) { for (const s of o) { this.parts = csg(this, s.clone()._bakePlace(), 'union'); } return this; }
  /** subtrai (vários cortadores que não se sobrepõem viram um corte só, mais rápido) */
  sub(...o) { o = o.flat().filter(Boolean); if (!o.length) return this; const cut = o.length === 1 ? o[0].clone()._bakePlace() : F.join(...o); this.parts = csg(this, cut, 'sub'); return this; }
  intersect(...o) { for (const s of o) { this.parts = csg(this, s.clone()._bakePlace(), 'and'); } return this; }
  /** corta por um plano (normal n, distância d) e mantém o lado de trás (n·p < d); `cap` fecha o corte */
  slice(n = [0, 1, 0], d = 0) { const N = new THREE.Vector3(...n).normalize(), b = this.box, R = b.getSize(_v).length() + Math.abs(d) + 10;
    const cutter = F.cube(R * 2, R * 2, R * 2).move(0, -R, 0); cutter.parts[0].mat = this.parts[0] ? this.parts[0].mat : DEF_MAT; cutter.parts[0].name = this.parts[0] && this.parts[0].name;
    cutter._matrix(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), N))).move(N.x * d, N.y * d, N.z * d);
    const keepMats = this.parts.length; this.parts = csg(this, cutter, 'and').filter(p => true); void keepMats; return this; }
  split(n = [0, 1, 0], d = 0) { const a = this.clone().slice(n, d), b = this.clone().slice(n.map(v => -v), -d); return [a, b]; }
  /** quebra em ~n pedaços fechados (Cell Fracture). Devolve Shape[] na posição original */
  /** arestas abertas (0 = sólido fechado; > 0 = casca/superfície) */
  get openEdges() { return openEdgeCount(this.parts); }
  /** transforma a forma em volume: se for casca aberta, ganha espessura e fecha (pedaços de quebra saem sólidos) */
  volume(t) { if (openEdgeCount(this.parts) > 0) { const s = this.size; this.solidify(t ?? Math.max(0.006, Math.min(...s.filter(v => v > 1e-4)) * 0.06)); } this._solid = true; return this; }
  /** quebra em n pedaços SÓLIDOS e irregulares (Voronoi + tampas nos cortes). o = { from:[x,y,z] (concentra perto do impacto), inner:'material', innerColor } */
  fracture(n = 8, seed = 1, o = {}) {
    if (o.method === 'bsp') return this.fractureBSP(n, seed);
    const src = this.openEdges > 0 && o.close !== false ? this.clone().volume() : this;
    const pcs = voronoiPieces(src.parts, src.box, n, seed, o).map(pc => { const s = new Shape(pc.parts.map(p => ({ ...src.parts[0], g: prep(p.g), mat: p.mat }))); s.smoothAngle = 30; return s; }).filter(s => s.triangles > 0);
    return pcs.length ? pcs : this.shards(n, seed);
  }
  fractureBSP(n = 8, seed = 1) {
    const r = rng(seed), B0 = this.box.clone(), lim = B0.clone().expandByScalar(B0.getSize(new THREE.Vector3()).length() * 0.02 + 1e-3); let pieces = [this.clone()], ok = true;
    try { while (pieces.length < n) { pieces.sort((a, b) => b.box.getSize(_v).lengthSq() - a.box.getSize(new THREE.Vector3()).lengthSq()); const p = pieces.shift(), c = p.box.getCenter(new THREE.Vector3()), sz = p.box.getSize(new THREE.Vector3());
      const nrm = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(); nrm.x *= sz.x; nrm.y *= sz.y; nrm.z *= sz.z; nrm.normalize(); const off = c.dot(nrm) + (r() - 0.5) * 0.3 * sz.dot(new THREE.Vector3(Math.abs(nrm.x), Math.abs(nrm.y), Math.abs(nrm.z)));
      const [a, b] = p.split(nrm.toArray(), off); for (const q of [a, b]) { if (q.triangles === 0) continue; if (!lim.containsBox(q.box)) { ok = false; break; } pieces.push(q); } if (!ok || pieces.length > n * 3) break; } }
    catch (e) { ok = false; }
    return ok ? pieces : this.shards(n, seed);
  }
  /** quebra rápida sem CSG (funciona com malhas abertas/sobrepostas): agrupa triângulos por proximidade a n sementes */
  shards(n = 8, seed = 1) {
    const r = rng(seed), b = this.box, sz = b.getSize(new THREE.Vector3()), seeds = []; for (let i = 0; i < n; i++) seeds.push(new THREE.Vector3(b.min.x + r() * sz.x, b.min.y + r() * sz.y, b.min.z + r() * sz.z));
    const out = seeds.map(() => new Shape([]));
    for (const pt of this.parts) { const g = pt.g.index ? pt.g.toNonIndexed() : pt.g, P = g.attributes.position, C = g.attributes.color, lists = seeds.map(() => ({ p: [], c: [] }));
      for (let t = 0; t < P.count; t += 3) { const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cy = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3; let bi = 0, bd = Infinity;
        for (let i = 0; i < n; i++) { const d = (seeds[i].x - cx) ** 2 + (seeds[i].y - cy) ** 2 + (seeds[i].z - cz) ** 2; if (d < bd) { bd = d; bi = i; } }
        const L = lists[bi]; for (let k = 0; k < 3; k++) { L.p.push(P.getX(t + k), P.getY(t + k), P.getZ(t + k)); if (C) L.c.push(C.getX(t + k), C.getY(t + k), C.getZ(t + k)); } }
      lists.forEach((L, i) => { if (!L.p.length) return; const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(L.p, 3)); if (C) ng.setAttribute('color', new THREE.Float32BufferAttribute(L.c, 3)); out[i].parts.push({ ...pt, g: prep(ng), mat: { ...pt.mat, opts: { ...pt.mat.opts, side: THREE.DoubleSide } } }); }); }
    return out.filter(s => s.parts.length);
  }

  // ---------------- modificadores (Blender Modifiers)
  /** deforma cada vértice: fn(x,y,z, u,v,w) → [x,y,z]; u,v,w ∈ 0..1 na caixa envolvente */
  warp(fn) { const b = this.box, mn = b.min, s = b.getSize(new THREE.Vector3()); return this._eachPos((x, y, z) => fn(x, y, z, (x - mn.x) / (s.x || 1), (y - mn.y) / (s.y || 1), (z - mn.z) / (s.z || 1))); }
  lattice(fn) { return this.warp((x, y, z, u, v, w) => { const d = fn(u, v, w); return [x + d[0], y + d[1], z + d[2]]; }); }
  twist(deg = 90, axis = 'y') { const b = this.box, c = b.getCenter(new THREE.Vector3()), i = 'xyz'.indexOf(axis), lo = b.min.getComponent(i), L = b.max.getComponent(i) - lo || 1;
    return this._eachPos((x, y, z) => { const p = [x - c.x, y - c.y, z - c.z], t = ((axis === 'x' ? x : axis === 'y' ? y : z) - lo) / L, a = deg * D2R * t, co = Math.cos(a), si = Math.sin(a);
      if (axis === 'y') return [c.x + p[0] * co - p[2] * si, y, c.z + p[0] * si + p[2] * co]; if (axis === 'x') return [x, c.y + p[1] * co - p[2] * si, c.z + p[1] * si + p[2] * co]; return [c.x + p[0] * co - p[1] * si, c.y + p[0] * si + p[1] * co, z]; }); }
  /** dobra ao longo de `axis` (comprimento) para o lado `toward` */
  bend(deg = 90, axis = 'y', toward = 'x') { const b = this.box, i = 'xyz'.indexOf(axis), j = 'xyz'.indexOf(toward), lo = b.min.getComponent(i), L = b.max.getComponent(i) - lo || 1, cj = b.getCenter(new THREE.Vector3()).getComponent(j), tot = deg * D2R;
    if (Math.abs(tot) < 1e-4) return this; const R = L / tot;
    return this._eachPos((x, y, z) => { const p = [x, y, z], u = p[i] - lo, xo = p[j] - cj, th = u / R; p[j] = cj + R - (R - xo) * Math.cos(th); p[i] = lo + (R - xo) * Math.sin(th); return p; }); }
  taper(k = 0.5, axis = 'y') { const b = this.box, c = b.getCenter(new THREE.Vector3()), i = 'xyz'.indexOf(axis), lo = b.min.getComponent(i), L = b.max.getComponent(i) - lo || 1;
    return this._eachPos((x, y, z) => { const p = [x, y, z], s = lerp(1, k, (p[i] - lo) / L); for (let a = 0; a < 3; a++) if (a !== i) p[a] = c.getComponent(a) + (p[a] - c.getComponent(a)) * s; return p; }); }
  stretch(k = 1.5, axis = 'y') { const s = [1, 1, 1], i = 'xyz'.indexOf(axis), q = 1 / Math.sqrt(k); for (let a = 0; a < 3; a++) s[a] = a === i ? k : q; const c = this.center3; return this.move(-c[0], -c[1], -c[2]).scale(...s).move(...c); }
  wave(amp = 0.1, freq = 4, axis = 'y', along = 'x', phase = 0) { const i = 'xyz'.indexOf(axis), j = 'xyz'.indexOf(along); return this._eachPos((x, y, z) => { const p = [x, y, z]; p[i] += amp * Math.sin(p[j] * freq + phase); return p; }); }
  /** desloca pela normal suavizada: fn(x,y,z,nx,ny,nz) → distância */
  displace(fn) { for (const pt of this.parts) { autoNormals(pt.g, 180); const a = pt.g.attributes.position, n = pt.g.attributes.normal; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i), d = fn(x, y, z, nx, ny, nz); a.setXYZ(i, x + nx * d, y + ny * d, z + nz * d); } a.needsUpdate = true; } return this; }
  noise(amp = 0.05, freq = 3, seed = 1) { return this.displace((x, y, z) => fbm3(x * freq, y * freq, z * freq, 3, seed) * amp); }
  inflate(d = 0.02) { return this.displace(() => d); }
  spherify(k = 1) { const c = new THREE.Vector3(...this.center3); let R = 0, n = 0; this._eachPos((x, y, z) => { R += Math.hypot(x - c.x, y - c.y, z - c.z); n++; }); R /= n || 1;
    return this._eachPos((x, y, z) => { const d = Math.hypot(x - c.x, y - c.y, z - c.z) || 1, s = lerp(1, R / d, k); return [c.x + (x - c.x) * s, c.y + (y - c.y) * s, c.z + (z - c.z) * s]; }); }
  /** subdivide cada triângulo em 4 (n vezes) */
  subdivide(n = 1) { for (let it = 0; it < n; it++) for (const pt of this.parts) { const g = pt.g, P = g.attributes.position.array, U = g.attributes.uv.array, C = g.attributes.color.array, oP = [], oU = [], oC = [];
      for (let f = 0; f < P.length / 9; f++) { const v = k => [P[f * 9 + k * 3], P[f * 9 + k * 3 + 1], P[f * 9 + k * 3 + 2], U[f * 6 + k * 2], U[f * 6 + k * 2 + 1], C[f * 9 + k * 3], C[f * 9 + k * 3 + 1], C[f * 9 + k * 3 + 2]];
        const a = v(0), b = v(1), c = v(2), mid = (p, q) => p.map((x, i) => (x + q[i]) / 2), ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        for (const t of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) for (const q of t) { oP.push(q[0], q[1], q[2]); oU.push(q[3], q[4]); oC.push(q[5], q[6], q[7]); } }
      pt.g = geoFrom(oP, oU, oC); } return this; }
  /** suavização (Taubin: não encolhe) */
  smooth(iter = 2, k = 0.5) { for (const pt of this.parts) { const P = pt.g.attributes.position.array, n = P.length / 3, keys = new Array(n), nb = new Map(), pos = new Map();
      for (let i = 0; i < n; i++) { keys[i] = keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); pos.set(keys[i], [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]); }
      for (let f = 0; f < n / 3; f++) for (let a = 0; a < 3; a++) { const ka = keys[f * 3 + a], kb = keys[f * 3 + (a + 1) % 3]; if (!nb.has(ka)) nb.set(ka, new Set()); if (!nb.has(kb)) nb.set(kb, new Set()); nb.get(ka).add(kb); nb.get(kb).add(ka); }
      for (let it = 0; it < iter * 2; it++) { const f = it % 2 === 0 ? k : -k * 1.04, next = new Map(); for (const [key, p] of pos) { const s = nb.get(key); if (!s || !s.size) { next.set(key, p); continue; } let ax = 0, ay = 0, az = 0; for (const q of s) { const v = pos.get(q); ax += v[0]; ay += v[1]; az += v[2]; } const m = s.size; next.set(key, [p[0] + (ax / m - p[0]) * f, p[1] + (ay / m - p[1]) * f, p[2] + (az / m - p[2]) * f]); } for (const [kk, v] of next) pos.set(kk, v); }
      for (let i = 0; i < n; i++) { const v = pos.get(keys[i]); P[i * 3] = v[0]; P[i * 3 + 1] = v[1]; P[i * 3 + 2] = v[2]; } pt.g.attributes.position.needsUpdate = true; } return this; }
  /** casca com espessura (Solidify) */
  solidify(t = 0.02) { for (const pt of this.parts) { const g = pt.g; autoNormals(g, 180); const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array, C = g.attributes.color.array, n = P.length / 3;
      const oP = Array.from(P), oU = Array.from(U), oC = Array.from(C), inner = new Map(), edges = new Map();
      for (let i = 0; i < n; i++) inner.set(keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), [P[i * 3] - N[i * 3] * t, P[i * 3 + 1] - N[i * 3 + 1] * t, P[i * 3 + 2] - N[i * 3 + 2] * t]);
      for (let f = 0; f < n / 3; f++) { for (const k of [0, 2, 1]) { const i = f * 3 + k, q = inner.get(keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])); oP.push(...q); oU.push(U[i * 2], U[i * 2 + 1]); oC.push(C[i * 3], C[i * 3 + 1], C[i * 3 + 2]); }
        for (let a = 0; a < 3; a++) { const i = f * 3 + a, j = f * 3 + (a + 1) % 3, ka = keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), kb = keyOf(P[j * 3], P[j * 3 + 1], P[j * 3 + 2]), ek = ka < kb ? ka + '|' + kb : kb + '|' + ka; const e = edges.get(ek); if (e) e.n++; else edges.set(ek, { n: 1, i, j }); } }
      for (const e of edges.values()) if (e.n === 1) { const a = [P[e.i * 3], P[e.i * 3 + 1], P[e.i * 3 + 2]], b = [P[e.j * 3], P[e.j * 3 + 1], P[e.j * 3 + 2]], ai = inner.get(keyOf(...a)), bi = inner.get(keyOf(...b));
        for (const q of [b, a, ai, b, ai, bi]) { oP.push(...q); oU.push(0, 0); oC.push(C[e.i * 3], C[e.i * 3 + 1], C[e.i * 3 + 2]); } }
      pt.g = geoFrom(oP, oU, oC); } return this; }
  /** reduz polígonos agrupando vértices numa grade de `cell` metros (Decimate) */
  decimate(cell = 0.05) { for (const pt of this.parts) { const P = pt.g.attributes.position.array, U = pt.g.attributes.uv.array, C = pt.g.attributes.color.array, cl = new Map(), oP = [], oU = [], oC = [];
      const ck = (x, y, z) => Math.round(x / cell) + '_' + Math.round(y / cell) + '_' + Math.round(z / cell);
      for (let i = 0; i < P.length / 3; i++) { const k = ck(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); let c = cl.get(k); if (!c) cl.set(k, c = [0, 0, 0, 0]); c[0] += P[i * 3]; c[1] += P[i * 3 + 1]; c[2] += P[i * 3 + 2]; c[3]++; }
      for (let f = 0; f < P.length / 9; f++) { const ks = [0, 1, 2].map(a => ck(P[(f * 3 + a) * 3], P[(f * 3 + a) * 3 + 1], P[(f * 3 + a) * 3 + 2])); if (ks[0] === ks[1] || ks[1] === ks[2] || ks[0] === ks[2]) continue;
        for (let a = 0; a < 3; a++) { const c = cl.get(ks[a]), i = f * 3 + a; oP.push(c[0] / c[3], c[1] / c[3], c[2] / c[3]); oU.push(U[i * 2], U[i * 2 + 1]); oC.push(C[i * 3], C[i * 3 + 1], C[i * 3 + 2]); } }
      pt.g = geoFrom(oP, oU, oC); } return this; }
  /** junta vértices a menos de `eps` (Merge by Distance) */
  weld(eps = 1e-3) { const cl = new Map(); const ck = (x, y, z) => Math.round(x / eps) + '_' + Math.round(y / eps) + '_' + Math.round(z / eps); this._eachPos((x, y, z) => { const k = ck(x, y, z); if (!cl.has(k)) cl.set(k, [x, y, z]); }); return this._eachPos((x, y, z) => cl.get(ck(x, y, z))); }
  /** aplica um deformador D (na CPU, no instante t) */
  apply(def, t = 0) { for (const pt of this.parts) { autoNormals(pt.g, 180); const a = pt.g.attributes.position, n = pt.g.attributes.normal; for (let i = 0; i < a.count; i++) { const p = [a.getX(i), a.getY(i), a.getZ(i)], o = def.js(p, [n.getX(i), n.getY(i), n.getZ(i)], t); a.setXYZ(i, p[0] + o[0], p[1] + o[1], p[2] + o[2]); } a.needsUpdate = true; } return this; }
  /** deformação animada na GPU (a malha "vive"): .live(D.wave({ amp: 0.1, speed: 2 })) */
  live(def) { this.liveDef = this.liveDef ? this.liveDef.add(def) : def; return this; }

  // ---------------- aparência
  /** material: .mat('metal') · .mat('glass', { opacity: 0.4 }) · .mat('paint', '#c22') — a cor é a do material */
  mat(preset = 'default', opts = {}) { if (typeof opts === 'string') opts = { color: opts }; for (const p of this.parts) p.mat = { preset, opts: { ...opts } }; return this; }
  color(c) { const col = toColor(c); for (const pt of this.parts) { const a = pt.g.attributes.color; for (let i = 0; i < a.count; i++) a.setXYZ(i, col.r, col.g, col.b); a.needsUpdate = true; } return this; }
  /** brilho próprio (luz neon, faróis, telas) */
  glow(c = '#ffffff', intensity = 3) { for (const p of this.parts) p.mat = { preset: '__glow', opts: { color: c, intensity } }; return this; }
  /** pinta por função: fn(x,y,z, u,v,w) → cor (hex, '#rgb', [r,g,b] 0..1) */
  paint(fn) { const b = this.box, mn = b.min, s = b.getSize(new THREE.Vector3()), tmp = new THREE.Color();
    for (const pt of this.parts) { const a = pt.g.attributes.position, c = pt.g.attributes.color; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), r = fn(x, y, z, (x - mn.x) / (s.x || 1), (y - mn.y) / (s.y || 1), (z - mn.z) / (s.z || 1));
      if (r === null || r === undefined) continue; if (Array.isArray(r)) c.setXYZ(i, r[0], r[1], r[2]); else { tmp.copy(toColor(r)); c.setXYZ(i, tmp.r, tmp.g, tmp.b); } } c.needsUpdate = true; } return this; }
  gradient(c1, c2, axis = 'y') { const A = toColor(c1), B = toColor(c2), i = 'xyz'.indexOf(axis); return this.paint((x, y, z, u, v, w) => { const t = [u, v, w][i]; return [lerp(A.r, B.r, t), lerp(A.g, B.g, t), lerp(A.b, B.b, t)]; }); }
  /** varia a cor com ruído (manchas, sujeira) */
  mottle(amount = 0.15, freq = 4, seed = 3) { for (const pt of this.parts) { const a = pt.g.attributes.position, c = pt.g.attributes.color; for (let i = 0; i < a.count; i++) { const k = 1 + fbm3(a.getX(i) * freq, a.getY(i) * freq, a.getZ(i) * freq, 3, seed) * amount * 2; c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); } c.needsUpdate = true; } return this; }
  flat() { this.smoothAngle = 0; return this; }
  smoothShade(angle = 180) { this.smoothAngle = angle; return this; }
  uv(mode = 'box', scale = 1) { this.uvMode = mode; this.uvScale = scale; return this; }
  /** ponto de encaixe nomeado (para juntar peças e prender armas, rodas...) */
  // ---- modificadores abertos: qualquer operação, em qualquer ordem, inclusive as suas ----
  /** .mod('twist', 90) · .mod(s => s.scale(2)) · .mod('meuModificador', ...args) (registerModifier) */
  mod(m, ...args) { if (typeof m === 'function') return m(this, ...args) || this; const f = MODIFIERS[m]; if (f) return f(this, ...args) || this; if (typeof this[m] === 'function' && !['mod', 'stack', 'mesh', 'spawn', 'clone'].includes(m)) return this[m](...args); throw new Error(`[Nexo] modificador desconhecido "${m}". Use um método do Shape, registerModifier('${m}', (shape, ...args) => shape) ou .mod(fn)`); }
  /** pilha de modificadores como dados: .stack([['twist', 90], ['bend', 30], ['noise', 0.02]]) */
  stack(list = []) { for (const it of list) { const [m, ...a] = Array.isArray(it) ? it : [it]; this.mod(m, ...a); } return this; }
  /** acesso direto ao BufferGeometry de cada parte (three.js puro): .geometry((g, parte) => g.rotateX(0.1)) — pode devolver outra geometria */
  geometry(fn) { for (const pt of this.parts) { const r = fn(pt.g, pt); if (r && r.isBufferGeometry) pt.g = prep(r); } return this; }
  /** por vértice com tudo: fn({ x, y, z, nx, ny, nz, u, v, i, part }) → [x, y, z] | undefined */
  vertices(fn) { for (const pt of this.parts) { autoNormals(pt.g, 180); const a = pt.g.attributes.position, n = pt.g.attributes.normal, uv = pt.g.attributes.uv; for (let i = 0; i < a.count; i++) { const r = fn({ x: a.getX(i), y: a.getY(i), z: a.getZ(i), nx: n.getX(i), ny: n.getY(i), nz: n.getZ(i), u: uv ? uv.getX(i) : 0, v: uv ? uv.getY(i) : 0, i, part: pt }); if (r) a.setXYZ(i, r[0], r[1], r[2]); } a.needsUpdate = true; pt.g.deleteAttribute('normal'); } return this; }
  /** inverte as faces (vira o objeto do avesso: útil para céus, salas vistas de dentro) */
  flip() { for (const pt of this.parts) { const g = pt.g; if (g.index) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.index.needsUpdate = true; } else { const a = g.attributes.position; for (let i = 0; i < a.count; i += 3) { const x = a.getX(i + 1), y = a.getY(i + 1), z = a.getZ(i + 1); a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2)); a.setXYZ(i + 2, x, y, z); } a.needsUpdate = true; } g.deleteAttribute('normal'); } return this; }
  /** aramado sólido: tubos nas arestas (r = raio, angle = só arestas mais vivas que isso) */
  wireframe(r = 0.02, angle = 1, sides = 5) { const out = []; for (const pt of this.parts) { const e = new THREE.EdgesGeometry(pt.g, angle).attributes.position, gs = []; for (let i = 0; i < e.count; i += 2) { const A = new THREE.Vector3().fromBufferAttribute(e, i), B = new THREE.Vector3().fromBufferAttribute(e, i + 1), L = A.distanceTo(B); if (L < 1e-5) continue; const c = new THREE.CylinderGeometry(r, r, L, sides, 1, true); c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())); c.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2); gs.push(prep(c)); const s = new THREE.SphereGeometry(r * 1.05, sides + 1, 4); s.translate(A.x, A.y, A.z); gs.push(prep(s)); } if (gs.length) out.push({ ...pt, g: mergeGeos(gs) }); } this.parts = out; return this; }
  socket(name, pos, dir = [0, 0, 1]) { this.sockets[name] = { position: pos, dir }; return this; }

  // ---------------- saída
  /** THREE.Group com uma malha por material */
  /** partes com normais e UV já calculadas pelas regras desta forma (para fundir com outras sem mudar o visual) */
  _baked() { const out = [];
    const groups = new Map(); for (const pt of this.parts) { const k = pt.mat.preset + JSON.stringify(pt.mat.opts); let l = groups.get(k); if (!l) groups.set(k, l = { pt, geos: [] }); l.geos.push(pt.g); }
    for (const { pt, geos } of groups.values()) { const g = mergeGeos(geos); autoNormals(g, this.smoothAngle);
      if (this.uvMode === 'box') boxProjectUV(g, this.uvScale); else if (this.uvMode === 'sphere' || this.uvMode === 'cyl') sphUV(g, this.uvMode, this.uvScale);
      out.push({ ...pt, g }); } return out; }
  mesh() {
    const groups = new Map();
    for (const pt of this.parts) { let mat = pt.mat, g = pt.g;
      // cor do material → cor por vértice: peças com o mesmo tipo de material compartilham 1 material/shader (muito menos compilação)
      if (colorToVertexOK(mat)) { const c = toColor(mat.opts.color), C = g.attributes.color.array, C2 = new Float32Array(C.length); for (let i = 0; i < C.length; i += 3) { C2[i] = C[i] * c.r; C2[i + 1] = C[i + 1] * c.g; C2[i + 2] = C[i + 2] * c.b; }
        const g2 = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv']) if (g.attributes[k]) g2.setAttribute(k, g.attributes[k]); g2.setAttribute('color', new THREE.BufferAttribute(C2, 3)); g = g2; mat = { preset: mat.preset, opts: { ...mat.opts, color: '#ffffff' } }; }
      const k = mat.preset + JSON.stringify(mat.opts); let l = groups.get(k); if (!l) groups.set(k, l = { mat, geos: [] }); l.geos.push(g); }
    const root = new THREE.Group(); root.name = this.label || 'forma';
    for (const { mat, geos } of groups.values()) {
      const g = mergeGeos(geos.map(x => x)); autoNormals(g, this.smoothAngle);
      if (this.uvMode === 'box') boxProjectUV(g, this.uvScale); else if (this.uvMode === 'sphere' || this.uvMode === 'cyl') sphUV(g, this.uvMode, this.uvScale);
      g.computeBoundingSphere(); g.computeBoundingBox();
      let m; if (mat.preset === '__glow') m = glowMaterial(mat.opts.color, mat.opts.intensity);
      else if (this.liveDef) { m = material(mat.preset, { ...mat.opts, __live: ++Shape._id }); applyLive(m, this.liveDef); }
      else m = material(mat.preset, mat.opts);
      const mesh = new THREE.Mesh(g, m); mesh.castShadow = !m.transparent; mesh.receiveShadow = true; if (this.liveDef) mesh.frustumCulled = false; root.add(mesh);
    }
    root.userData.sockets = this.sockets; root.userData.shape = this;
    const { p, r, s } = this.place; root.position.set(...p); root.rotation.set(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'YXZ'); root.scale.setScalar(s);
    return root;
  }
  /** coloca na cena como entidade: .spawn({ physics:{mass:1, breakable:true}, name, tags, scripts }) */
  spawn(o = {}) {
    const game = o.game || GAME; if (!game) throw new Error('[Nexo] F.*.spawn(): crie o jogo antes (Nexo.create)');
    // com física: a rotação acumulada por .rot() vira orientação do objeto (o corpo nasce girado, com a caixa justa)
    let obj; if (o.physics && this._q && Math.abs(this._q.w) < 0.99999) { const c = this.clone(); c._matrix(new THREE.Matrix4().makeRotationFromQuaternion(this._q.clone().invert())); c.place = this.place; obj = c.mesh(); obj.quaternion.multiply(this._q); }
    // reuse: a malha é construída uma vez e clonada (geometria e materiais compartilhados; amassar clona só a geometria tocada)
    else if (o.reuse) { obj = cloneShared(this._meshCache ||= this.mesh()); const { p, r, s } = this.place; obj.position.set(...p); obj.rotation.set(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'YXZ'); obj.scale.setScalar(s); } else obj = this.mesh(); if (o.position) obj.position.set(...o.position); if (o.rotation) obj.rotation.set(o.rotation[0] * D2R, o.rotation[1] * D2R, o.rotation[2] * D2R, 'YXZ');
    const e = game.wrap(obj, { name: o.name || this.label || 'forma', tags: o.tags, collider: o.physics ? 'none' : o.collider, type: 'shape' }); e.shape = this;
    if (o.physics) e.physics(o.physics === true ? {} : o.physics);
    for (const sc of o.scripts || []) e.addScript(typeof sc === 'string' ? sc : sc.name, sc.params || {});
    if (o.sound) e.sound(o.sound);
    return e;
  }
}
Shape._id = 0;
function sphUV(g, mode, sc) { const p = g.attributes.position, uv = new Float32Array(p.count * 2); g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()), h = g.boundingBox.getSize(new THREE.Vector3());
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) - c.x, y = p.getY(i) - c.y, z = p.getZ(i) - c.z; uv[i * 2] = (Math.atan2(z, x) / TAU + 0.5) * sc * (mode === 'cyl' ? TAU * Math.max(h.x, h.z) / 2 : 1); uv[i * 2 + 1] = mode === 'cyl' ? (y + h.y / 2) * sc : (Math.asin(clamp(y / (Math.hypot(x, y, z) || 1), -1, 1)) / PI + 0.5) * sc; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }

// =============================================================================================
//  D — deformadores combináveis (mesma fórmula na CPU e na GPU)
// =============================================================================================
const T_ = () => TSL;
class Def {
  constructor(kind, js, tsl) { this.kind = kind; this.js = js; this.tsl = tsl; }
  add(b) { b = lift(b, this.kind); return new Def(this.kind, (p, n, t) => opJ(this.js(p, n, t), b.js(p, n, t), (x, y) => x + y), (P, N, T) => this.tsl(P, N, T).add(b.tsl(P, N, T))); }
  sub(b) { b = lift(b, this.kind); return new Def(this.kind, (p, n, t) => opJ(this.js(p, n, t), b.js(p, n, t), (x, y) => x - y), (P, N, T) => this.tsl(P, N, T).sub(b.tsl(P, N, T))); }
  mul(b) { b = lift(b, 'scalar'); return new Def(this.kind === 'vec' || b.kind === 'vec' ? 'vec' : 'scalar', (p, n, t) => opJ(this.js(p, n, t), b.js(p, n, t), (x, y) => x * y), (P, N, T) => this.tsl(P, N, T).mul(b.tsl(P, N, T))); }
  div(b) { b = lift(b, 'scalar'); return new Def(this.kind, (p, n, t) => opJ(this.js(p, n, t), b.js(p, n, t), (x, y) => x / y), (P, N, T) => this.tsl(P, N, T).div(b.tsl(P, N, T))); }
  /** multiplica por uma máscara (0..1) */
  mask(s) { return this.mul(s); }
  mix(b, s) { s = lift(s, 'scalar'); b = lift(b, this.kind); return new Def(this.kind, (p, n, t) => { const k = s.js(p, n, t); return opJ(this.js(p, n, t), b.js(p, n, t), (x, y) => x + (y - x) * k); }, (P, N, T) => T_().mix(this.tsl(P, N, T), b.tsl(P, N, T), s.tsl(P, N, T))); }
  // escalares
  sin() { return this._u(Math.sin, x => T_().sin(x)); } cos() { return this._u(Math.cos, x => T_().cos(x)); } abs() { return this._u(Math.abs, x => T_().abs(x)); }
  gt(v) { return this._u(x => x > v ? 1 : 0, x => T_().step(T_().float(v), x)); }
  lt(v) { return this._u(x => x < v ? 1 : 0, x => T_().float(1).sub(T_().step(T_().float(v), x))); }
  pow(k) { return this._u(x => Math.sign(x) * Math.pow(Math.abs(x), k), x => T_().pow(T_().abs(x), T_().float(k)).mul(T_().sign(x))); }
  _u(fj, ft) { return new Def(this.kind, (p, n, t) => { const v = this.js(p, n, t); return Array.isArray(v) ? v.map(fj) : fj(v); }, (P, N, T) => ft(this.tsl(P, N, T))); }
}
const opJ = (a, b, f) => Array.isArray(a) ? (Array.isArray(b) ? a.map((x, i) => f(x, b[i])) : a.map(x => f(x, b))) : (Array.isArray(b) ? b.map(y => f(a, y)) : f(a, b));
function lift(b, kind) { if (b instanceof Def) return b; if (typeof b === 'number') return D.num(b); if (Array.isArray(b)) return D.offset(b); return b; }
const AX = { x: 0, y: 1, z: 2 };
const comp = (P, a) => a === 'x' ? P.x : a === 'y' ? P.y : P.z;
const dirVec = (a, s) => { const { vec3, float } = T_(); return a === 'x' ? vec3(s, float(0), float(0)) : a === 'y' ? vec3(float(0), s, float(0)) : vec3(float(0), float(0), s); };
const dirJ = (a, s) => { const o = [0, 0, 0]; o[AX[a]] = s; return o; };
export const D = {
  num: v => new Def('scalar', () => v, () => T_().float(v)),
  time: (speed = 1) => new Def('scalar', (p, n, t) => t * speed, (P, N, T) => T.mul(speed)),
  x: () => new Def('scalar', p => p[0], P => P.x), y: () => new Def('scalar', p => p[1], P => P.y), z: () => new Def('scalar', p => p[2], P => P.z),
  /** máscara 0..1 pela altura (suave entre a e b) */
  height: (a = 0, b = 1) => new Def('scalar', p => { const t = clamp01((p[1] - a) / (b - a)); return t * t * (3 - 2 * t); }, P => T_().smoothstep(T_().float(a), T_().float(b), P.y)),
  /** máscara 0..1 pela distância ao eixo Y */
  radial: (a = 0, b = 1) => new Def('scalar', p => { const t = clamp01((Math.hypot(p[0], p[2]) - a) / (b - a)); return t * t * (3 - 2 * t); }, P => T_().smoothstep(T_().float(a), T_().float(b), T_().length(P.xz))),
  offset: v => new Def('vec', () => v.slice(), () => T_().vec3(...v)),
  along: (axis, s) => { s = lift(s, 'scalar'); return new Def('vec', (p, n, t) => dirJ(axis, s.js(p, n, t)), (P, N, T) => dirVec(axis, s.tsl(P, N, T))); },
  /** onda: desloca em `axis` com fase pela coordenada `along` */
  wave: ({ amp = 0.1, freq = 4, speed = 2, axis = 'y', along = 'x' } = {}) => new Def('vec', (p, n, t) => dirJ(axis, amp * Math.sin(p[AX[along]] * freq + t * speed)), (P, N, T) => dirVec(axis, T_().sin(comp(P, along).mul(freq).add(T.mul(speed))).mul(amp))),
  /** ondulação circular a partir do centro (gota na água) */
  ripple: ({ amp = 0.08, freq = 8, speed = 3, center = [0, 0], axis = 'y' } = {}) => new Def('vec', (p, n, t) => dirJ(axis, amp * Math.sin(Math.hypot(p[0] - center[0], p[2] - center[1]) * freq - t * speed)), (P, N, T) => dirVec(axis, T_().sin(T_().length(P.xz.sub(T_().vec2(center[0], center[1]))).mul(freq).sub(T.mul(speed))).mul(amp))),
  /** respira/pulsa pela normal */
  pulse: ({ amp = 0.05, speed = 3 } = {}) => new Def('vec', (p, n, t) => n.map(v => v * amp * Math.sin(t * speed)), (P, N, T) => N.mul(T_().sin(T.mul(speed)).mul(amp))),
  /** ruído animado pela normal (superfície viva, lava, alien) */
  noise: ({ amp = 0.05, freq = 3, speed = 0.5 } = {}) => new Def('vec', (p, n, t) => { const v = noise3(p[0] * freq + t * speed, p[1] * freq, p[2] * freq + t * speed * 0.7) * amp; return n.map(q => q * v); }, (P, N, T) => N.mul(T_().mx_noise_float(P.mul(freq).add(T_().vec3(T.mul(speed), T_().float(0), T.mul(speed * 0.7)))).mul(amp))),
  /** torção oscilante ou contínua em volta de Y */
  twist: ({ angle = 45, speed = 1, oscillate = true } = {}) => new Def('vec', (p, n, t) => { const a = angle * D2R * p[1] * (oscillate ? Math.sin(t * speed) : t * speed), c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[2] * s - p[0], 0, p[0] * s + p[2] * c - p[2]]; },
    (P, N, T) => { const { cos, sin, vec3, float } = T_(); const a = P.y.mul(angle * D2R).mul(oscillate ? sin(T.mul(speed)) : T.mul(speed)), c = cos(a), s = sin(a); return vec3(P.x.mul(c).sub(P.z.mul(s)).sub(P.x), float(0), P.x.mul(s).add(P.z.mul(c)).sub(P.z)); }),
  /** balanço ao vento (mais forte em cima): plantas, árvores, cabelo */
  sway: ({ amp = 0.15, speed = 1.6, height = 1, freq = 0.5 } = {}) => new Def('vec', (p, n, t) => { const k = Math.pow(Math.max(0, p[1]) / height, 2) * amp; return [Math.sin(t * speed + p[0] * freq) * k, 0, Math.cos(t * speed * 0.8 + p[2] * freq) * k * 0.6]; },
    (P, N, T) => { const { sin, cos, vec3, float, pow, max } = T_(); const k = pow(max(P.y, float(0)).div(height), float(2)).mul(amp); return vec3(sin(T.mul(speed).add(P.x.mul(freq))).mul(k), float(0), cos(T.mul(speed * 0.8).add(P.z.mul(freq))).mul(k.mul(0.6))); }),
  /** bandeira presa em x = 0 */
  flag: ({ amp = 0.12, freq = 3, speed = 4, length = 1 } = {}) => new Def('vec', (p, n, t) => [0, 0, Math.sin(p[0] * freq - t * speed) * amp * clamp01(p[0] / length)], (P, N, T) => { const { sin, vec3, float, clamp } = T_(); return vec3(float(0), float(0), sin(P.x.mul(freq).sub(T.mul(speed))).mul(amp).mul(clamp(P.x.div(length), float(0), float(1)))); }),
  /** tremor gelatinoso */
  jiggle: ({ amp = 0.03, speed = 8 } = {}) => new Def('vec', (p, n, t) => [Math.sin(t * speed * 1.3 + p[1] * 3) * amp, Math.sin(t * speed + p[0] * 3) * amp, Math.cos(t * speed * 0.7 + p[2] * 3) * amp], (P, N, T) => { const { sin, cos, vec3 } = T_(); return vec3(sin(T.mul(speed * 1.3).add(P.y.mul(3))), sin(T.mul(speed).add(P.x.mul(3))), cos(T.mul(speed * 0.7).add(P.z.mul(3)))).mul(amp); }),
  /** derrete para baixo e espalha */
  melt: ({ amount = 0.3, speed = 0.5 } = {}) => new Def('vec', (p, n, t) => { const k = (0.5 + 0.5 * Math.sin(t * speed)) * amount, h = Math.max(0, p[1]); return [p[0] * k * 0.5 / (1 + h), -k * h * 0.5, p[2] * k * 0.5 / (1 + h)]; },
    (P, N, T) => { const { sin, vec3, max, float } = T_(); const k = sin(T.mul(speed)).mul(0.5).add(0.5).mul(amount), h = max(P.y, float(0)), w = k.mul(0.5).div(h.add(1)); return vec3(P.x.mul(w), h.mul(k).mul(-0.5), P.z.mul(w)); }),
  inflate: (d = 0.02) => new Def('vec', (p, n) => n.map(v => v * d), (P, N) => N.mul(d)),
  /** escolhe a se cond > 0.5, senão b */
  when: (cond, a, b) => { cond = lift(cond, 'scalar'); a = lift(a, 'vec'); b = lift(b ?? D.offset([0, 0, 0]), 'vec'); return new Def('vec', (p, n, t) => cond.js(p, n, t) > 0.5 ? a.js(p, n, t) : b.js(p, n, t), (P, N, T) => T_().mix(b.tsl(P, N, T), a.tsl(P, N, T), T_().step(T_().float(0.5), cond.tsl(P, N, T)))); },
  /** deformador próprio: D.custom((p, n, t) => [dx,dy,dz], (P, N, T, tsl) => nó vec3) */
  custom: (js, tsl) => new Def('vec', js, (P, N, T) => tsl ? tsl(P, N, T, T_()) : T_().vec3(0, 0, 0)),
};
function applyLive(m, def) { const { positionLocal, normalLocal, time } = TSL; m.positionNode = positionLocal.add(def.tsl(positionLocal, normalLocal, time)); m.needsUpdate = true; }

// =============================================================================================
//  P — perfis 2D
// =============================================================================================
export const P = {
  rect: (w = 1, h = 1) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]],
  circle: (r = 0.5, n = 32) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * TAU) * r, Math.sin(i / n * TAU) * r]),
  ngon: (n = 6, r = 0.5) => P.circle(r, n),
  star: (n = 5, r1 = 0.5, r2 = 0.22) => Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 ? r2 : r1, a = i / (n * 2) * TAU + PI / 2; return [Math.cos(a) * r, Math.sin(a) * r]; }),
  /** retângulo de cantos arredondados */
  round: (w = 1, h = 1, r = 0.1, seg = 6) => { const out = [], c = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]]; for (const [x, y, q] of c) for (let i = 0; i <= seg; i++) { const a = (q + i / seg) * PI / 2; out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); } return out; },
  /** superelipse (e=2 elipse, e>2 mais quadrada) */
  superellipse: (w = 1, h = 1, e = 3, n = 32) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.pow(Math.abs(c), 2 / e) * w / 2, Math.sign(s) * Math.pow(Math.abs(s), 2 / e) * h / 2]; }),
  arc: (r = 1, a0 = 0, a1 = 180, n = 16) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * D2R; return [Math.cos(a) * r, Math.sin(a) * r]; }),
};

// =============================================================================================
//  S — campos de distância (escultura): F.sdf(S.smooth(0.1, S.ball([0,1,0], .5), S.capsule([0,0,0],[0,1,0], .2)))
// =============================================================================================
class SDF {
  constructor(d, box, col) { this.d = d; this.box = box; this.col = col || (() => null); }
  color(c) { const C = toColor(c), arr = [C.r, C.g, C.b]; return new SDF(this.d, this.box, () => arr); }
  move(x, y, z) { const b = this.box.clone().translate(new THREE.Vector3(x, y, z)); return new SDF((px, py, pz) => this.d(px - x, py - y, pz - z), b, (px, py, pz) => this.col(px - x, py - y, pz - z)); }
  /** rotação em graus (YXZ) */
  rot(rx = 0, ry = 0, rz = 0) { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * D2R, ry * D2R, rz * D2R, 'YXZ')), qi = q.clone().invert(), v = new THREE.Vector3(); const b = this.box.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
    return new SDF((x, y, z) => { v.set(x, y, z).applyQuaternion(qi); return this.d(v.x, v.y, v.z); }, b, (x, y, z) => { v.set(x, y, z).applyQuaternion(qi); return this.col(v.x, v.y, v.z); }); }
  /** espelha em x (cria o lado esquerdo a partir do direito) */
  mirror(axis = 'x') { const i = AX[axis], b = this.box.clone(); const mn = b.min.getComponent(i), mx = b.max.getComponent(i), m = Math.max(Math.abs(mn), Math.abs(mx)); b.min.setComponent(i, -m); b.max.setComponent(i, m);
    const f = (x, y, z, fn) => fn(i === 0 ? Math.abs(x) : x, i === 1 ? Math.abs(y) : y, i === 2 ? Math.abs(z) : z); return new SDF((x, y, z) => f(x, y, z, this.d), b, (x, y, z) => f(x, y, z, this.col)); }
  /** deslocamento por ruído (pele, pedra) */
  rough(amp = 0.02, freq = 8, seed = 1) { const b = this.box.clone().expandByScalar(amp); return new SDF((x, y, z) => this.d(x, y, z) + noise3(x * freq, y * freq, z * freq, seed) * amp, b, this.col); }
  inflate(r) { return new SDF((x, y, z) => this.d(x, y, z) - r, this.box.clone().expandByScalar(Math.max(0, r)), this.col); }
}
const bx = (a, b) => new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b));
const smin = (a, b, k) => { const h = clamp01(0.5 + 0.5 * (b - a) / k); return lerp(b, a, h) - k * h * (1 - h); };
export const S = {
  ball: (c = [0, 0, 0], r = 0.5) => new SDF((x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r, bx([c[0] - r, c[1] - r, c[2] - r], [c[0] + r, c[1] + r, c[2] + r])),
  ellipsoid: (c = [0, 0, 0], r = [0.5, 0.3, 0.4]) => new SDF((x, y, z) => { const X = (x - c[0]) / r[0], Y = (y - c[1]) / r[1], Z = (z - c[2]) / r[2], k0 = Math.hypot(X, Y, Z), k1 = Math.hypot(X / r[0], Y / r[1], Z / r[2]); return k1 > 0 ? k0 * (k0 - 1) / k1 : -Math.min(...r); }, bx([c[0] - r[0], c[1] - r[1], c[2] - r[2]], [c[0] + r[0], c[1] + r[1], c[2] + r[2]])),
  box: (c = [0, 0, 0], s = [1, 1, 1], round = 0) => new SDF((x, y, z) => { const qx = Math.abs(x - c[0]) - s[0] / 2 + round, qy = Math.abs(y - c[1]) - s[1] / 2 + round, qz = Math.abs(z - c[2]) - s[2] / 2 + round; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round; }, bx([c[0] - s[0] / 2, c[1] - s[1] / 2, c[2] - s[2] / 2], [c[0] + s[0] / 2, c[1] + s[1] / 2, c[2] + s[2] / 2])),
  /** cápsula com raios diferentes nas pontas (membros, pescoço, cauda) */
  capsule: (a, b, r1 = 0.1, r2 = r1) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), ba = B.clone().sub(A), l2 = ba.lengthSq() || 1e-9, R = Math.max(r1, r2);
    return new SDF((x, y, z) => { const px = x - A.x, py = y - A.y, pz = z - A.z, h = clamp01((px * ba.x + py * ba.y + pz * ba.z) / l2); return Math.hypot(px - ba.x * h, py - ba.y * h, pz - ba.z * h) - lerp(r1, r2, h); },
      new THREE.Box3().setFromPoints([A, B]).expandByScalar(R)); },
  torus: (c = [0, 0, 0], R = 0.5, r = 0.15) => new SDF((x, y, z) => Math.hypot(Math.hypot(x - c[0], z - c[2]) - R, y - c[1]) - r, bx([c[0] - R - r, c[1] - r, c[2] - R - r], [c[0] + R + r, c[1] + r, c[2] + R + r])),
  cyl: (c = [0, 0, 0], r = 0.3, h = 1) => new SDF((x, y, z) => { const dx = Math.hypot(x - c[0], z - c[2]) - r, dy = Math.abs(y - c[1]) - h / 2; return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)); }, bx([c[0] - r, c[1] - h / 2, c[2] - r], [c[0] + r, c[1] + h / 2, c[2] + r])),
  union: (...a) => new SDF((x, y, z) => { let d = Infinity; for (const s of a) d = Math.min(d, s.d(x, y, z)); return d; }, a.reduce((b, s) => b.union(s.box), new THREE.Box3()), (x, y, z) => { let best = Infinity, c = null; for (const s of a) { const d = s.d(x, y, z), cc = s.col(x, y, z); if (d < best && cc) { best = d; c = cc; } else if (d < best) best = d; } return c; }),
  /** união suave (k = raio da mistura): o jeito de "derreter" partes umas nas outras */
  smooth: (k, ...a) => new SDF((x, y, z) => { let d = a[0].d(x, y, z); for (let i = 1; i < a.length; i++) d = smin(d, a[i].d(x, y, z), k); return d; }, a.reduce((b, s) => b.union(s.box), new THREE.Box3()).expandByScalar(k * 0.5),
    (x, y, z) => { let wsum = 0, r = 0, g = 0, b = 0; for (const s of a) { const c = s.col(x, y, z); if (!c) continue; const w = 1 / Math.max(1e-4, Math.pow(Math.max(0, s.d(x, y, z)) + k * 0.3, 3)); wsum += w; r += c[0] * w; g += c[1] * w; b += c[2] * w; } return wsum ? [r / wsum, g / wsum, b / wsum] : null; }),
  sub: (a, ...b) => new SDF((x, y, z) => { let d = a.d(x, y, z); for (const s of b) d = Math.max(d, -s.d(x, y, z)); return d; }, a.box, a.col),
  smoothSub: (k, a, b) => new SDF((x, y, z) => -smin(-a.d(x, y, z), b.d(x, y, z), k), a.box, a.col),
  intersect: (...a) => new SDF((x, y, z) => { let d = -Infinity; for (const s of a) d = Math.max(d, s.d(x, y, z)); return d; }, a.reduce((b, s) => b.intersect(s.box), a[0].box.clone()), a[0].col),
  /** função livre: S.fn((x,y,z) => distância, [min], [max]) */
  fn: (f, min, max) => new SDF(f, bx(min, max)),
};
/** malha a partir de campo de distância (surface nets): suave, sem costuras */
function sdfMesh(sdf, o = {}) {
  const b = sdf.box.clone().expandByScalar(o.pad ?? 0.05), size = b.getSize(new THREE.Vector3()), res = o.res ?? 56, cell = o.cell ?? Math.max(size.x, size.y, size.z) / res;
  const nx = Math.ceil(size.x / cell) + 2, ny = Math.ceil(size.y / cell) + 2, nz = Math.ceil(size.z / cell) + 2, ox = b.min.x - cell, oy = b.min.y - cell, oz = b.min.z - cell;
  const F = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) F[id(i, j, k)] = sdf.d(ox + i * cell, oy + j * cell, oz + k * cell);
  const vIdx = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1), verts = [], cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const E = [[0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1], [0, 1, 1, 1, 1, 1], [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [0, 0, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1], [0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1], [1, 1, 0, 1, 1, 1]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const e of E) { const a = F[id(i + e[0], j + e[1], k + e[2])], c = F[id(i + e[3], j + e[4], k + e[5])]; if ((a < 0) === (c < 0)) continue; const t = a / (a - c); sx += lerp(e[0], e[3], t); sy += lerp(e[1], e[4], t); sz += lerp(e[2], e[5], t); cnt++; }
    if (!cnt) continue; vIdx[cid(i, j, k)] = verts.length / 3; verts.push(ox + (i + sx / cnt) * cell, oy + (j + sy / cnt) * cell, oz + (k + sz / cnt) * cell);
  }
  const pos = [], quad = (a, b, c, d, flip) => { const q = flip ? [a, d, c, b] : [a, b, c, d]; for (const t of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) for (const v of t) pos.push(verts[v * 3], verts[v * 3 + 1], verts[v * 3 + 2]); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = F[id(i, j, k)] < 0;
    if ((F[id(i + 1, j, k)] < 0) !== a && i < nx - 1) { const v = [cid(i, j - 1, k - 1), cid(i, j, k - 1), cid(i, j, k), cid(i, j - 1, k)].map(c => vIdx[c]); if (v.every(x => x >= 0)) quad(...v, !a); }
    if ((F[id(i, j + 1, k)] < 0) !== a && j < ny - 1) { const v = [cid(i - 1, j, k - 1), cid(i - 1, j, k), cid(i, j, k), cid(i, j, k - 1)].map(c => vIdx[c]); if (v.every(x => x >= 0)) quad(...v, !a); }
    if ((F[id(i, j, k + 1)] < 0) !== a && k < nz - 1) { const v = [cid(i - 1, j - 1, k), cid(i, j - 1, k), cid(i, j, k), cid(i - 1, j, k)].map(c => vIdx[c]); if (v.every(x => x >= 0)) quad(...v, !a); }
  }
  const col = new Float32Array(pos.length).fill(1);
  for (let i = 0; i < pos.length; i += 3) { const c = sdf.col(pos[i], pos[i + 1], pos[i + 2]); if (c) { col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2]; } }
  return orient(geoFrom(pos, null, col));
}

// =============================================================================================
//  F — construtores
// =============================================================================================
const three = (g, o = {}) => Shape.from(g, DEF_MAT, o);
const v2 = a => a.map(p => new THREE.Vector2(p[0], p[1]));
function loftRings(rings, closed = true, caps = true) {
  const pos = [], uv = [], n = rings[0].length, L = rings.length; let acc = [0];
  for (let i = 1; i < L; i++) { let d = 0; for (let j = 0; j < n; j++) d += Math.hypot(...[0, 1, 2].map(a => rings[i][j][a] - rings[i - 1][j][a])); acc.push(acc[i - 1] + d / n); }
  const per = []; { let s = 0; per.push(0); for (let j = 1; j <= n; j++) { const a = rings[0][j - 1], b = rings[0][j % n]; s += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); per.push(s); } }
  const push = (r, j, i) => { const p = rings[r][j % n]; pos.push(p[0], p[1], p[2]); uv.push(per[i], acc[r]); };
  const segs = closed ? n : n - 1;
  for (let r = 0; r < L - 1; r++) for (let j = 0; j < segs; j++) { push(r, j, j); push(r + 1, j, j); push(r + 1, j + 1, j + 1); push(r, j, j); push(r + 1, j + 1, j + 1); push(r, j + 1, j + 1); }
  if (caps && closed) for (const [r, flip] of [[0, true], [L - 1, false]]) { const c = [0, 0, 0]; for (const p of rings[r]) for (let a = 0; a < 3; a++) c[a] += p[a] / n;
    for (let j = 0; j < n; j++) { const a = rings[r][j], b = rings[r][(j + 1) % n], t = flip ? [c, b, a] : [c, a, b]; for (const q of t) { pos.push(q[0], q[1], q[2]); uv.push(q[0], q[2]); } } }
  return orient(geoFrom(pos, uv));
}
/** vira a malha para fora se o volume com sinal for negativo */
function orient(g) { const p = g.attributes.position.array; let v = 0; for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]); if (v < 0) flipWinding(g); g.computeVertexNormals(); return g; }
// fonte 5x7 para texto 3D
const FONT = { A: '01110/10001/10001/11111/10001/10001/10001', B: '11110/10001/10001/11110/10001/10001/11110', C: '01110/10001/10000/10000/10000/10001/01110', D: '11110/10001/10001/10001/10001/10001/11110', E: '11111/10000/10000/11110/10000/10000/11111', F: '11111/10000/10000/11110/10000/10000/10000', G: '01110/10001/10000/10111/10001/10001/01111', H: '10001/10001/10001/11111/10001/10001/10001', I: '01110/00100/00100/00100/00100/00100/01110', J: '00111/00010/00010/00010/00010/10010/01100', K: '10001/10010/10100/11000/10100/10010/10001', L: '10000/10000/10000/10000/10000/10000/11111', M: '10001/11011/10101/10101/10001/10001/10001', N: '10001/10001/11001/10101/10011/10001/10001', O: '01110/10001/10001/10001/10001/10001/01110', P: '11110/10001/10001/11110/10000/10000/10000', Q: '01110/10001/10001/10001/10101/10010/01101', R: '11110/10001/10001/11110/10100/10010/10001', S: '01111/10000/10000/01110/00001/00001/11110', T: '11111/00100/00100/00100/00100/00100/00100', U: '10001/10001/10001/10001/10001/10001/01110', V: '10001/10001/10001/10001/10001/01010/00100', W: '10001/10001/10001/10101/10101/10101/01010', X: '10001/10001/01010/00100/01010/10001/10001', Y: '10001/10001/01010/00100/00100/00100/00100', Z: '11111/00001/00010/00100/01000/10000/11111', 0: '01110/10001/10011/10101/11001/10001/01110', 1: '00100/01100/00100/00100/00100/00100/01110', 2: '01110/10001/00001/00010/00100/01000/11111', 3: '11111/00010/00100/00010/00001/10001/01110', 4: '00010/00110/01010/10010/11111/00010/00010', 5: '11111/10000/11110/00001/00001/10001/01110', 6: '00110/01000/10000/11110/10001/10001/01110', 7: '11111/00001/00010/00100/01000/01000/01000', 8: '01110/10001/10001/01110/10001/10001/01110', 9: '01110/10001/10001/01111/00001/00010/01100', '.': '00000/00000/00000/00000/00000/01100/01100', ',': '00000/00000/00000/00000/01100/00100/01000', '!': '00100/00100/00100/00100/00100/00000/00100', '?': '01110/10001/00001/00010/00100/00000/00100', '-': '00000/00000/00000/11111/00000/00000/00000', ':': '00000/01100/01100/00000/01100/01100/00000', ' ': '00000/00000/00000/00000/00000/00000/00000' };
const ACC = { 'Á': 'A', 'À': 'A', 'Â': 'A', 'Ã': 'A', 'É': 'E', 'Ê': 'E', 'Í': 'I', 'Ó': 'O', 'Ô': 'O', 'Õ': 'O', 'Ú': 'U', 'Ç': 'C' };


// =============================================================================================
//  Model — montagem por peças nomeadas com pivô (porta gira na dobradiça, roda no eixo, hélice...)
//  F.model('carro').add('corpo', casca).add('porta_e', porta, { pivot:[x,y,z] }).add('roda_fe', roda, { at:[x,y,z], pivot:'center' })
// =============================================================================================
export class Model {
  constructor(name = 'modelo') { this.label = name; this.items = []; this.place = { p: [0, 0, 0], r: [0, 0, 0], s: 1 }; this.sockets = {}; this.meta = {}; }
  /** adiciona uma peça: item = Shape ou Model; o = { at:[x,y,z], rot:[x,y,z], pivot:[x,y,z]|'center'|'min'|'max', data:{...} } */
  add(name, item, o = {}) {
    if (typeof name !== 'string') { o = item || {}; item = name; name = item.label || 'peca' + this.items.length; }
    if (!item) return this; let it = item.clone(); it._bakePlace();
    if (o.scale) it.scale(...(Array.isArray(o.scale) ? o.scale : [o.scale]));
    // peça "local": geometria em volta da origem, nó posicionado em `at` e girado por `orient` (volante inclinado, hélice, leme)
    if (o.orient) { const rec = { name, item: it, pivot: (o.at || [0, 0, 0]).slice(), orientQ: new THREE.Quaternion().setFromEuler(new THREE.Euler(o.orient[0] * D2R, o.orient[1] * D2R, o.orient[2] * D2R, 'YXZ')), data: o.data || {} };
      const prev = this.items.findIndex(x => x.name === name); if (prev >= 0) this.items[prev] = rec; else this.items.push(rec); return this; }
    if (o.rot) it.rot(...o.rot); if (o.at) it.move(...o.at);
    let pv = o.pivot ?? null; if (typeof pv === 'string') { const b = it.box; pv = (pv === 'center' ? b.getCenter(new THREE.Vector3()) : pv === 'min' ? b.min.clone() : b.max.clone()).toArray(); }
    const prev = this.items.findIndex(x => x.name === name); const rec = { name, item: it, pivot: pv, data: o.data || {} };
    if (prev >= 0 && !o.keep) this.items[prev] = rec; else this.items.push(rec); return this;
  }
  /** peça pelo nome (para continuar editando: m.part('porta_e').color('#f00')) */
  part(name) { const r = this.items.find(x => x.name === name); return r ? r.item : null; }
  remove(name) { this.items = this.items.filter(x => x.name !== name); return this; }
  names() { return this.items.map(x => x.name); }
  /** aplica uma função a cada peça cujo nome casa com o padrão: m.each(/^roda/, r => r.color('#333')) */
  each(pat, fn) { for (const r of this.items) if (!pat || (pat instanceof RegExp ? pat.test(r.name) : r.name.startsWith(pat))) fn(r.item, r.name, r); return this; }
  clone() { const m = new Model(this.label); m.items = this.items.map(r => ({ ...r, item: r.item.clone(), pivot: r.pivot && r.pivot.slice(), orientQ: r.orientQ && r.orientQ.clone(), data: { ...r.data } })); m.place = JSON.parse(JSON.stringify(this.place)); m.sockets = JSON.parse(JSON.stringify(this.sockets)); m.meta = { ...this.meta }; m.mergeStatic = this.mergeStatic; return m; }
  _matrix(m) { const mp = new THREE.Vector3(), mq = new THREE.Quaternion(), ms = new THREE.Vector3(); m.decompose(mp, mq, ms);
    for (const r of this.items) { if (r.orientQ) { r.orientQ.premultiply(mq); if (ms.x !== 1 || ms.y !== 1 || ms.z !== 1) r.item._matrix(new THREE.Matrix4().makeScale(Math.abs(ms.x), Math.abs(ms.y), Math.abs(ms.z))); } else r.item._matrix(m); if (r.pivot) r.pivot = new THREE.Vector3(...r.pivot).applyMatrix4(m).toArray(); }
    const nm = new THREE.Matrix3().getNormalMatrix(m); for (const k in this.sockets) { const s = this.sockets[k]; s.position = new THREE.Vector3(...s.position).applyMatrix4(m).toArray(); s.dir = new THREE.Vector3(...s.dir).applyMatrix3(nm).normalize().toArray(); } return this; }
  _bakePlace() { return Shape.prototype._bakePlace.call(this); }
  move(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return this._matrix(new THREE.Matrix4().makeTranslation(x, y, z)); }
  rot(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return this._matrix(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x * D2R, y * D2R, z * D2R, 'YXZ'))); }
  scale(x = 1, y, z) { if (Array.isArray(x)) [x, y, z] = x; y ??= x; z ??= x; return this._matrix(new THREE.Matrix4().makeScale(x, y, z)); }
  mirror(axis = 'x') { return this.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1, axis === 'z' ? -1 : 1); }
  get box() { const b = new THREE.Box3(); for (const r of this.items) b.union(r.orientQ ? r.item.box.clone().applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...r.pivot), r.orientQ, new THREE.Vector3(1, 1, 1))) : r.item.box); return b; }
  get size() { return this.box.getSize(new THREE.Vector3()).toArray(); }
  get triangles() { return this.items.reduce((n, r) => n + r.item.triangles, 0); }
  ground() { const b = this.box, c = b.getCenter(new THREE.Vector3()); return this.move(-c.x, -b.min.y, -c.z); }
  center() { const c = this.box.getCenter(new THREE.Vector3()); return this.move(-c.x, -c.y, -c.z); }
  at(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; this.place.p = [x, y, z]; return this; }
  face(ry = 0, rx = 0, rz = 0) { this.place.r = [rx, ry, rz]; return this; }
  worldScale(s) { this.place.s = s; return this; }
  name(n) { this.label = n; return this; }
  socket(name, pos, dir = [0, 0, 1]) { this.sockets[name] = { position: pos, dir }; return this; }
  /** cor/material em todas as peças (ou nas que casam com o padrão) */
  color(c, pat) { return this.each(pat, it => it.color(c)); }
  /** funde tudo numa Shape só (estático, menos draw calls) */
  toShape() { const s = new Shape([]); for (const r of this.items) { let it = r.item instanceof Model ? r.item.toShape() : r.item.clone(); if (r.orientQ) it._matrix(new THREE.Matrix4().compose(new THREE.Vector3(...r.pivot), r.orientQ, new THREE.Vector3(1, 1, 1))); s.add(it); } Object.assign(s.sockets, this.sockets); s.label = this.label; s.place = JSON.parse(JSON.stringify(this.place)); return s; }
  /** funde as peças fixas (sem pivô/orient e sem data.keep) numa malha só por material ao gerar: muito menos draw calls.
   *  As peças com pivô (rodas, portas, volante, hélice) continuam separadas e animáveis. m.optimize(false) desliga.
   *  m.optimize('all') funde TUDO (inclusive rodas/portas): para objetos que só caem/quebram, sem animar peças. */
  optimize(on = true) { this.mergeStatic = on; return this; }
  mesh() {
    const root = new THREE.Group(); root.name = this.label;
    let items = this.items;
    if (this.mergeStatic) { const all = this.mergeStatic === 'all';
      const fixed = items.filter(r => (all || (!r.pivot && !r.orientQ && !r.data.keep)) && !(r.item instanceof Model) && !r.item.liveDef && !r.item.place.r.some(Boolean) && r.item.place.s === 1 && !r.item.place.p.some(Boolean)); if (fixed.length > 1) {
      const s = new Shape([]); s.label = 'estatico'; s.smoothAngle = 'keep'; s.uvMode = 'keep';
      for (const r of fixed) { let it = r.item; if (r.orientQ) { it = it.clone(); const sa = it.smoothAngle, um = it.uvMode; it._matrix(new THREE.Matrix4().compose(new THREE.Vector3(...r.pivot), r.orientQ, new THREE.Vector3(1, 1, 1))); it.smoothAngle = sa; it.uvMode = um; } s.parts.push(...it._baked()); } items = [{ name: 'estatico', item: s, pivot: null, data: { merged: fixed.map(r => r.name) } }, ...items.filter(r => !fixed.includes(r))]; } }
    for (const r of items) { const node = new THREE.Group(); node.name = r.name; const child = r.item.mesh(); child.name = r.name + '_malha';
      if (r.orientQ) { node.position.set(...r.pivot); node.quaternion.copy(r.orientQ); }
      else if (r.pivot) { node.position.set(...r.pivot); child.position.sub(new THREE.Vector3(...r.pivot)); } node.add(child); node.userData = { ...r.data, part: true, pivot: r.pivot }; root.add(node); }
    root.userData.sockets = this.sockets; root.userData.model = this; root.userData.meta = this.meta;
    const { p, r, s } = this.place; root.position.set(...p); root.rotation.set(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'YXZ'); root.scale.setScalar(s); return root;
  }
  spawn(o = {}) { return Shape.prototype.spawn.call(this, o); }
}

export const F = {
  /** projeto com variações: F.design('nome', { params, rules, build }) — veja variants.js */
  design,
  Model, model: (name) => new Model(name),
  Shape, from: (geo, o) => Shape.from(geo, DEF_MAT, o),
  cube: (w = 1, h = w, d = w, o = {}) => o.bevel ? three(roundedBox(w, h, d, o.bevel, segs(o.seg || 3)).clone(), { smooth: 50 }) : three(new THREE.BoxGeometry(w, h, d, segs(o.seg || 1), segs(o.seg || 1), segs(o.seg || 1)), { smooth: 0 }),
  box: (...a) => F.cube(...a),
  sphere: (r = 0.5, o = {}) => three(new THREE.SphereGeometry(r, segs(o.seg || 32), Math.max(8, (segs(o.seg || 32)) * 0.6 | 0)), { smooth: 180 }),
  ico: (r = 0.5, detail = 2) => three(new THREE.IcosahedronGeometry(r, detail), { smooth: detail > 0 ? 180 : 0 }),
  cyl: (rt = 0.5, rb = rt, h = 1, o = {}) => three(new THREE.CylinderGeometry(rt, rb, h, segs(o.seg || 32), o.hseg || 1, !!o.open), { smooth: 50 }),
  cone: (r = 0.5, h = 1, o = {}) => three(new THREE.ConeGeometry(r, h, segs(o.seg || 32)), { smooth: 50 }),
  pyramid: (w = 1, h = 1) => three(new THREE.ConeGeometry(w / Math.SQRT2, h, 4).rotateY(PI / 4), { smooth: 0 }),
  prism: (n = 6, r = 0.5, h = 1) => three(new THREE.CylinderGeometry(r, r, h, n), { smooth: 0 }),
  torus: (R = 0.5, r = 0.15, o = {}) => three(new THREE.TorusGeometry(R, r, o.rs || 16, o.ts || 48, (o.arc ?? 360) * D2R).rotateX(-PI / 2), { smooth: 180 }),
  capsule: (r = 0.3, len = 1, o = {}) => three(new THREE.CapsuleGeometry(r, len, 8, segs(o.seg || 20)), { smooth: 180 }),
  plane: (w = 1, d = 1, o = {}) => three(new THREE.PlaneGeometry(w, d, segs(o.seg || 1), segs(o.seg || 1)).rotateX(-PI / 2), { smooth: 180 }),
  disc: (r = 0.5, o = {}) => three(new THREE.CircleGeometry(r, segs(o.seg || 32)).rotateX(-PI / 2), { smooth: 0 }),
  ring: (r1 = 0.3, r2 = 0.5, o = {}) => three(new THREE.RingGeometry(r1, r2, segs(o.seg || 32)).rotateX(-PI / 2), { smooth: 0 }),
  tetra: (r = 0.5) => three(new THREE.TetrahedronGeometry(r), { smooth: 0 }), octa: (r = 0.5) => three(new THREE.OctahedronGeometry(r), { smooth: 0 }), dodeca: (r = 0.5) => three(new THREE.DodecahedronGeometry(r), { smooth: 0 }),
  /** revolução: pontos [[raio, y], ...] de baixo para cima */
  lathe: (pts, o = {}) => three(new THREE.LatheGeometry(v2(pts), segs(o.seg || 40)), { smooth: o.smooth ?? 60 }),
  /** extrusão de perfil 2D (x, y) na direção z, centrada; furos = lista de perfis */
  extrude: (pts, depth = 0.2, o = {}) => { const sh = new THREE.Shape(v2(pts)); for (const h of o.holes || []) sh.holes.push(new THREE.Path(v2(h)));
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: !!o.bevel, bevelSize: o.bevel || 0, bevelThickness: o.bevel || 0, bevelSegments: o.bevelSeg || 3, curveSegments: o.curve || 16, steps: o.steps || 1 }); g.translate(0, 0, -depth / 2); return three(g, { smooth: o.smooth ?? 30 }); },
  /** varre um perfil 2D ao longo de um caminho 3D */
  sweep: (profile, path, o = {}) => { const curve = path.isCurve ? path : new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p)), !!o.closedPath), N = o.steps || Math.max(8, path.length * 8), fr = curve.computeFrenetFrames(N, !!o.closedPath), rings = [];
    for (let i = 0; i <= N; i++) { const p = curve.getPointAt(i / N), n = fr.normals[i], b = fr.binormals[i], sc = o.scale ? (typeof o.scale === 'function' ? o.scale(i / N) : o.scale) : 1; rings.push(profile.map(([x, y]) => [p.x + (n.x * x + b.x * y) * sc, p.y + (n.y * x + b.y * y) * sc, p.z + (n.z * x + b.z * y) * sc])); }
    return Shape.from(loftRings(rings, true, o.caps !== false), DEF_MAT, { smooth: o.smooth ?? 60 }); },
  tube: (path, r = 0.05, o = {}) => F.sweep(P.circle(r, o.radial || 12), path, { ...o, smooth: 180 }),
  /** loft entre seções: cada seção é uma lista de pontos 3D com a mesma quantidade */
  loft: (sections, o = {}) => Shape.from(loftRings(sections, o.closed !== false, o.caps !== false), DEF_MAT, { smooth: o.smooth ?? 60 }),
  /** superfície y = fn(x, z) */
  surface: (w = 4, d = 4, fn = () => 0, seg = 64) => { const g = new THREE.PlaneGeometry(w, d, seg, seg).rotateX(-PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, fn(p.getX(i), p.getZ(i))); return three(g, { smooth: 180 }); },
  /** escultura por campo de distância (veja S) */
  sdf: (field, o = {}) => Shape.from(sdfMesh(field, o), DEF_MAT, { smooth: 180 }),
  /** texto 3D em blocos (A-Z, 0-9, . , ! ? - :) */
  text: (str, o = {}) => { const s = (o.size ?? 0.5) / 7, dep = o.depth ?? 0.1, sh = new Shape([]); let x = 0;
    for (const ch0 of String(str).toUpperCase()) { const ch = ACC[ch0] || ch0, gl = FONT[ch] || FONT['?'], rows = gl.split('/');
      rows.forEach((row, ry) => { for (let cx = 0; cx < 5; cx++) if (row[cx] === '1') sh.add(F.cube(s * 1.02, s * 1.02, dep).move(x + cx * s, (6 - ry) * s, 0)); }); x += s * 6; }
    sh.smoothAngle = 0; return sh.center('xz'); },
  /** junta várias formas */
  join: (...a) => { const s = new Shape([]); return s.add(...a); },
  /** grupo com peças nomeadas: F.group({ corpo: ..., roda: ... }) */
  group: obj => { const s = new Shape([]); for (const [k, v] of Object.entries(obj)) { const c = v.clone(); for (const p of c.parts) p.name = k; s.add(c); } return s; },
  /** forma a partir de um objeto 3D existente (para fraturar, deformar...) */
  fromObject: (obj) => { obj.updateMatrixWorld(true); const inv = obj.matrixWorld.clone().invert(), s = new Shape([]);
    obj.traverse(m => { if (!m.isMesh || m.isInstancedMesh || m.isSkinnedMesh) return; const g = prep(m.geometry.clone()); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)); const mat = Array.isArray(m.material) ? m.material[0] : m.material; s.parts.push({ g, mat: mat.userData && mat.userData.preset ? { preset: mat.userData.preset, opts: mat.userData.opts || {} } : { preset: 'default', opts: {} }, name: m.name, material: mat }); });
    return s; },
};
/** modificadores registrados pelo usuário: registerModifier('ondular', (shape, amp = 0.1) => shape.warp((x, y, z) => [x, y + Math.sin(x * 4) * amp, z])) */
export const MODIFIERS = {};
export function registerModifier(name, fn) { MODIFIERS[name] = fn; Shape.prototype[name] ??= function (...a) { return this.mod(name, ...a); }; }
export { sdfMesh, mergeGeos, prep as prepGeometry };
