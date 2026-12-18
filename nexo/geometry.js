/*! Nexo · geometria procedural (UV em metros) + Kit: monta objetos compostos e funde as peças por material. */
import { THREE, PI, TAU, color, clamp01, segs } from './core.js';
import { material, glowMaterial } from './materials.js';

// ---------------------------------------------------------------------------------------------
//  UV em metros
// ---------------------------------------------------------------------------------------------
/** Projeta UVs "de caixa" em metros: cada vértice usa o plano do eixo dominante da sua normal. */
export function boxProjectUV(g, scale = 1) {
  const p = g.attributes.position, n = g.attributes.normal; if (!n) g.computeVertexNormals();
  const N = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
    let u, v; if (ay >= ax && ay >= az) { u = x; v = z * Math.sign(N.getY(i) || 1); } else if (ax >= az) { u = -z * Math.sign(N.getX(i)); v = y; } else { u = x * Math.sign(N.getZ(i)); v = y; }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
/** multiplica as UVs (para geometrias com UV 0..1, ex.: esfera, cilindro) */
export function scaleUV(g, su, sv = su) { const uv = g.attributes.uv; if (!uv) return g; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv); return g; }

// ---------------------------------------------------------------------------------------------
//  Primitivas (cache por parâmetros: geometria unitária reaproveitada)
// ---------------------------------------------------------------------------------------------
const GCACHE = new Map();
const cached = (k, f) => { let g = GCACHE.get(k); if (!g) { g = f(); GCACHE.set(k, g); } return g; };

/** caixa com chanfro opcional (bevel em metros) e UV em metros */
export function boxGeo(w = 1, h = 1, d = 1, bevel = 0) {
  if (bevel > 0) {
    const b = Math.min(bevel, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
    return cached(`rb${w}|${h}|${d}|${b}`, () => boxProjectUV(roundedBox(w, h, d, b, 2)));
  }
  return cached(`b${w}|${h}|${d}`, () => boxProjectUV(new THREE.BoxGeometry(w, h, d)));
}
/** caixa arredondada (sem dependências externas): grade remapeada + projeção sobre a caixa interna */
export function roundedBox(w, h, d, r, seg = 2) {
  const N = 2 * seg + 1, g = new THREE.BoxGeometry(1, 1, 1, N, N, N), p = g.attributes.position;
  const map = (t, half) => { const i = Math.round((t + 0.5) * N); if (i <= seg) return -half - r * (1 - i / seg); if (i >= N - seg) return half + r * ((i - (N - seg)) / seg); return 0; };
  const hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r, v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(map(p.getX(i), hw), map(p.getY(i), hh), map(p.getZ(i), hd));
    c.set(Math.max(-hw, Math.min(hw, v.x)), Math.max(-hh, Math.min(hh, v.y)), Math.max(-hd, Math.min(hd, v.z)));
    v.sub(c).normalize().multiplyScalar(r).add(c); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}

export function cylinderGeo(rt = 0.5, rb = 0.5, h = 1, seg = 24, open = false) {
  seg = segs(seg); return cached(`c${rt}|${rb}|${h}|${seg}|${open}`, () => scaleUV(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), TAU * Math.max(rt, rb), h));
}
export function sphereGeo(r = 0.5, ws = 32, hs = 20) { ws = segs(ws); hs = segs(hs, 4); return cached(`s${r}|${ws}|${hs}`, () => scaleUV(new THREE.SphereGeometry(r, ws, hs), TAU * r, PI * r)); }
export function coneGeo(r = 0.5, h = 1, seg = 24) { return cylinderGeo(0.0001, r, h, seg); }
export function capsuleGeo(r = 0.3, len = 1, seg = 16) { seg = segs(seg); return cached(`cp${r}|${len}|${seg}`, () => scaleUV(new THREE.CapsuleGeometry(r, len, 6, seg), TAU * r, len + 2 * r)); }
export function torusGeo(R = 0.5, r = 0.15, rs = 16, ts = 48) { return cached(`t${R}|${r}|${rs}|${ts}`, () => scaleUV(new THREE.TorusGeometry(R, r, rs, ts), TAU * R, TAU * r)); }
export function planeGeo(w = 1, d = 1, sx = 1, sz = 1) { return cached(`p${w}|${d}|${sx}|${sz}`, () => { const g = new THREE.PlaneGeometry(w, d, sx, sz); g.rotateX(-PI / 2); return scaleUV(g, w, d); }); }

/** sólido de revolução: pts = [[raio, y], ...] */
export function latheGeo(pts, seg = 32) {
  let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const maxR = Math.max(...pts.map(p => p[0]));
  return scaleUV(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1])), segs(seg)), TAU * maxR, L);
}
/** extrusão de um contorno 2D (x,y) com furos; profundidade ao longo de +z */
export function extrudeGeo(outline, depth = 0.1, holes = [], bevel = 0) {
  const s = new THREE.Shape(outline.map(p => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 16 });
  return boxProjectUV(g.toNonIndexed ? g : g);
}
/** tubo ao longo de pontos (curva Catmull-Rom) */
export function tubeGeo(points, radius = 0.05, seg = 32, radial = 8, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => Array.isArray(p) ? new THREE.Vector3(...p) : p), closed);
  return scaleUV(new THREE.TubeGeometry(curve, segs(seg), radius, segs(radial, 5), closed), curve.getLength(), TAU * radius);
}
/**
 * loft: seções elípticas ao longo de um caminho. path = [[x,y,z]...]; radius(t, i) → [rx, rz] ou número.
 * Usado em membros, troncos, cabos, chifres. caps = fecha as pontas.
 */
export function loftGeo(path, radius, radial = 16, caps = true, up = [0, 0, 1]) {
  const P = path.map(p => Array.isArray(p) ? new THREE.Vector3(...p) : p), n = P.length, pos = [], uv = [], idx = [];
  let L = [0]; for (let i = 1; i < n; i++) L.push(L[i - 1] + P[i].distanceTo(P[i - 1])); const total = L[n - 1] || 1;
  let prevN = new THREE.Vector3(...up);
  for (let i = 0; i < n; i++) {
    const T = new THREE.Vector3().subVectors(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]).normalize();
    const N = prevN.clone().sub(T.clone().multiplyScalar(prevN.dot(T))); if (N.lengthSq() < 1e-6) N.set(1, 0, 0).sub(T.clone().multiplyScalar(T.x)); N.normalize(); prevN = N;
    const B = new THREE.Vector3().crossVectors(T, N), rr = radius(L[i] / total, i), rx = Array.isArray(rr) ? rr[0] : rr, rz = Array.isArray(rr) ? rr[1] : rr;
    for (let j = 0; j <= radial; j++) { const a = j / radial * TAU, c = Math.cos(a), s = Math.sin(a); pos.push(P[i].x + B.x * c * rx + N.x * s * rz, P[i].y + B.y * c * rx + N.y * s * rz, P[i].z + B.z * c * rx + N.z * s * rz); uv.push(j / radial * TAU * Math.max(rx, rz), L[i]); }
  }
  const R = radial + 1;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) { const a = i * R + j, b = a + R; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  if (caps) for (const [i, flip] of [[0, true], [n - 1, false]]) {
    const c = pos.length / 3; pos.push(P[i].x, P[i].y, P[i].z); uv.push(0, 0);
    for (let j = 0; j < radial; j++) { const a = i * R + j; if (flip) idx.push(c, a + 1, a); else idx.push(c, a, a + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** terreno por função de altura h(x,z) */
export function heightfieldGeo(w, d, segX, segZ, h) {
  const g = new THREE.PlaneGeometry(w, d, segX, segZ); g.rotateX(-PI / 2); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, h(p.getX(i), p.getZ(i))); g.computeVertexNormals(); scaleUV(g, w, d); return g;
}

// ---------------------------------------------------------------------------------------------
//  Batch: acumula geometrias transformadas com cor por vértice, para uma malha única por material
// ---------------------------------------------------------------------------------------------
const _nm = new THREE.Matrix3(), _pn = new THREE.Matrix3();
export class Batch {
  constructor(mat) { this.mat = mat; this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.v = 0; }
  /** proj (Matrix4 opcional): projeta UVs de caixa no espaço dado (peças vizinhas continuam o padrão) */
  add(g, m, col, uvRect, proj) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, VC = g.attributes.color, I = g.index, k = color(col ?? 0xffffff), base = this.v;
    _nm.getNormalMatrix(m); const e = m.elements, ne = _nm.elements;
    if (proj) { _pn.getNormalMatrix(proj); }
    const pe = proj ? proj.elements : null, pne = _pn.elements;
    for (let j = 0; j < P.count; j++) {
      const x = P.getX(j), y = P.getY(j), z = P.getZ(j);
      this.p.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      if (N) { const a = N.getX(j), b = N.getY(j), c = N.getZ(j); let nx = ne[0] * a + ne[3] * b + ne[6] * c, ny = ne[1] * a + ne[4] * b + ne[7] * c, nz = ne[2] * a + ne[5] * b + ne[8] * c; const l = Math.hypot(nx, ny, nz) || 1; this.n.push(nx / l, ny / l, nz / l); } else this.n.push(0, 1, 0);
      if (pe) {
        const px = pe[0] * x + pe[4] * y + pe[8] * z + pe[12], py = pe[1] * x + pe[5] * y + pe[9] * z + pe[13], pz = pe[2] * x + pe[6] * y + pe[10] * z + pe[14];
        const a = N ? N.getX(j) : 0, b = N ? N.getY(j) : 1, c = N ? N.getZ(j) : 0, nx = pne[0] * a + pne[3] * b + pne[6] * c, ny = pne[1] * a + pne[4] * b + pne[7] * c, nz = pne[2] * a + pne[5] * b + pne[8] * c;
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        if (ay >= ax && ay >= az) this.u.push(px, pz * Math.sign(ny || 1)); else if (ax >= az) this.u.push(-pz * Math.sign(nx), py); else this.u.push(px * Math.sign(nz), py);
      } else if (U) { let uu = U.getX(j), vv = U.getY(j); if (uvRect) { uu = uvRect[0] + uu * uvRect[2]; vv = uvRect[1] + vv * uvRect[3]; } this.u.push(uu, vv); } else this.u.push(0, 0);
      if (VC) this.c.push(k.r * VC.getX(j), k.g * VC.getY(j), k.b * VC.getZ(j)); else this.c.push(k.r, k.g, k.b);
    }
    const flip = m.determinant() < 0;
    if (I) for (let j = 0; j < I.count; j += 3) { const a = I.getX(j), b = I.getX(j + 1), c = I.getX(j + 2); if (flip) this.i.push(base + a, base + c, base + b); else this.i.push(base + a, base + b, base + c); }
    else for (let j = 0; j < P.count; j += 3) { if (flip) this.i.push(base + j, base + j + 2, base + j + 1); else this.i.push(base + j, base + j + 1, base + j + 2); }
    this.v += P.count;
  }
  get triangles() { return this.i.length / 3; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.v > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1)); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}

// ---------------------------------------------------------------------------------------------
//  Kit: linguagem de montagem de objetos (usada por prefabs, construtor e personagens)
// ---------------------------------------------------------------------------------------------
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
/**
 * const k = new Kit();
 * k.box('wood', 1.2, 0.05, 0.6, 0, 0.75, 0, { color: '#a07050' });   // material, tamanho, posição, opções
 * k.push(0, 0, 1, Math.PI / 2); ... k.pop();                          // pilha de transformações
 * k.solid(1.2, 0.8, 0.6, 0, 0.4, 0);                                  // colisor (caixa) no referencial atual
 * const group = k.build();                                            // Group com 1 malha por material
 * Opções de peça: color, rx, ry, rz (radianos), sx, sy, sz, bevel, seg, cast (sombra), uvRect
 */
export class Kit {
  constructor(o = {}) { this.batches = new Map(); this.extra = []; this.colliders = []; this.sockets = {}; this.lights = []; this.stack = [new THREE.Matrix4()]; this.shadows = o.shadows !== false; this.interact = []; this.triggers = []; }
  get top() { return this.stack[this.stack.length - 1]; }
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) { _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); const m = new THREE.Matrix4().compose(_v.set(x, y, z), _q, _s.set(s, s, s)); this.stack.push(this.top.clone().multiply(m)); return this; }
  pop() { if (this.stack.length > 1) this.stack.pop(); return this; }
  /** a partir daqui as UVs são projetadas no referencial atual (texturas contínuas entre peças) até endUV() */
  beginUV() { this.uvBase = this.top.clone().invert(); return this; }
  endUV() { this.uvBase = null; return this; }
  xf(x, y, z, sx, sy, sz, o = {}) { _e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ'); _q.setFromEuler(_e); _m.compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz)); return this.top.clone().multiply(_m); }
  batch(mat) {
    const key = typeof mat === 'string' ? mat : (mat && mat.isMaterial ? 'M' + mat.uuid : JSON.stringify(mat));
    let b = this.batches.get(key); if (!b) { b = new Batch(mat); this.batches.set(key, b); } return b;
  }
  /** geometria qualquer, com transformação local (objeto {x,y,z,rx,ry,rz,sx,sy,sz} ou Matrix4) */
  geo(mat, g, t = {}, col) {
    const m = t.isMatrix4 ? this.top.clone().multiply(t) : this.xf(t.x || 0, t.y || 0, t.z || 0, t.sx ?? 1, t.sy ?? 1, t.sz ?? 1, t);
    this.batch(mat).add(g, m, col ?? t.color, t.uvRect, this.uvBase ? this.uvBase.clone().multiply(m) : null); return this;
  }
  box(mat, sx, sy, sz, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, boxGeo(round(sx), round(sy), round(sz), o.bevel || 0), { ...o, x, y, z }, o.color); }
  cyl(mat, rt, rb, h, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, cylinderGeo(round(rt), round(rb), round(h), o.seg || 20, !!o.open), { ...o, x, y, z }, o.color); }
  sphere(mat, r, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, sphereGeo(round(r), o.seg || 24, Math.max(8, (o.seg || 24) * 0.66 | 0)), { ...o, x, y, z }, o.color); }
  cone(mat, r, h, x = 0, y = 0, z = 0, o = {}) { return this.cyl(mat, 0.0001, r, h, x, y, z, o); }
  capsule(mat, r, len, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, capsuleGeo(round(r), round(len), o.seg || 14), { ...o, x, y, z }, o.color); }
  torus(mat, R, r, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, torusGeo(round(R), round(r), o.rs || 12, o.ts || 36), { ...o, x, y, z }, o.color); }
  lathe(mat, pts, x = 0, y = 0, z = 0, o = {}) { return this.geo(mat, latheGeo(pts, o.seg || 28), { ...o, x, y, z }, o.color); }
  /** tubo entre pontos (no referencial atual) */
  tube(mat, pts, r, o = {}) { return this.geo(mat, tubeGeo(pts, r, o.seg || Math.max(4, pts.length * 6), o.radial || 8), {}, o.color); }
  /** barra cilíndrica reta entre dois pontos */
  rod(mat, a, b, r, o = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    const m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    return this.geo(mat, cylinderGeo(round(r), round(o.r2 ?? r), round(L), o.seg || 10), m, o.color);
  }
  /** colisor caixa (centro e tamanho no referencial atual) */
  solid(sx, sy, sz, x = 0, y = 0, z = 0, ry = 0) { this.colliders.push({ type: 'box', size: [sx, sy, sz], matrix: this.xf(x, y, z, 1, 1, 1, { ry }) }); return this; }
  /** soquete: ponto de encaixe com direção (para juntar partes) */
  socket(name, x, y, z, dir = [0, 1, 0]) { const p = new THREE.Vector3(x, y, z).applyMatrix4(this.top), d = new THREE.Vector3(...dir).transformDirection(this.top); this.sockets[name] = { position: p.toArray(), dir: d.toArray() }; return this; }
  /** luz: tipo 'point' | 'spot', posição local; opções color, intensity, distance, shadow, flicker, angle, target */
  light(type, x, y, z, o = {}) { this.lights.push({ type, position: new THREE.Vector3(x, y, z).applyMatrix4(this.top).toArray(), o }); return this; }
  /** painel emissivo (lâmpada, tela) que não sofre iluminação */
  glow(sx, sy, sz, x, y, z, hex = 0xfff4e0, k = 2, o = {}) { const mesh = new THREE.Mesh(boxGeo(sx, sy, sz), glowMaterial(hex, k)); mesh.applyMatrix4(this.xf(x, y, z, 1, 1, 1, o)); mesh.userData.glow = true; this.extra.push(mesh); return mesh; }
  /** malha avulsa já pronta (vidro, materiais únicos) */
  mesh(m, t = {}) { if (!t.isMatrix4) m.applyMatrix4(this.xf(t.x || 0, t.y || 0, t.z || 0, t.sx ?? 1, t.sy ?? 1, t.sz ?? 1, t)); else m.applyMatrix4(this.top.clone().multiply(t)); this.extra.push(m); return m; }
  /** efeito de partículas (fogo, fumaça...) criado pelo jogo ao montar o objeto */
  effect(type, x, y, z, o = {}) { (this.fxList = this.fxList || []).push({ type, position: new THREE.Vector3(x, y, z).applyMatrix4(this.top).toArray(), ...o }); return this; }
  /** ponto de interação (E) */
  interactive(x, y, z, data) { this.interact.push({ position: new THREE.Vector3(x, y, z).applyMatrix4(this.top).toArray(), ...data }); return this; }
  get triangles() { let t = 0; for (const b of this.batches.values()) t += b.triangles; return t; }
  /** monta o Group final. Materiais em string viram presets com cor por vértice. */
  build(name = 'kit') {
    const g = new THREE.Group(); g.name = name;
    for (const b of this.batches.values()) {
      if (!b.v) continue; const mat = resolveMat(b.mat), mesh = new THREE.Mesh(b.build(), mat);
      mesh.name = name + ':' + (mat.name || 'mat'); const transp = mat.transparent;
      mesh.castShadow = this.shadows && !transp && !mat.userData.noShadow; mesh.receiveShadow = !transp; if (transp) mesh.renderOrder = 2; g.add(mesh);
    }
    for (const m of this.extra) g.add(m);
    g.userData.colliders = this.colliders; g.userData.sockets = this.sockets; g.userData.lightDefs = this.lights; g.userData.interact = this.interact; g.userData.fx = this.fxList || []; g.userData.doors = this.doors || [];
    for (const d of this.doors || []) g.add(d);
    return g;
  }
}
const round = v => Math.round(v * 1e4) / 1e4;
function resolveMat(m) {
  if (m && m.isMaterial) return m;
  if (typeof m === 'string') return material(m, { vc: true });
  return material(m.preset || 'default', { ...m, vc: true });
}

/** InstancedMesh a partir de transformações [{position, rotation(rad), scale, color}] */
export function instanced(geo, mat, items, o = {}) {
  const im = new THREE.InstancedMesh(geo, typeof mat === 'string' ? material(mat, { vc: false }) : mat, items.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  items.forEach((it, i) => {
    const p = it.position || [0, 0, 0], r = it.rotation || [0, 0, 0], s = typeof it.scale === 'number' ? [it.scale, it.scale, it.scale] : (it.scale || [1, 1, 1]);
    e.set(r[0], r[1], r[2], 'YXZ'); q.setFromEuler(e); m.compose(new THREE.Vector3(...p), q, new THREE.Vector3(...s)); im.setMatrixAt(i, m);
    if (it.color !== undefined) im.setColorAt(i, color(it.color));
  });
  im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = o.cast !== false; im.receiveShadow = true; im.computeBoundingSphere(); return im;
}
