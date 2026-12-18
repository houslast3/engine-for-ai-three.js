/*! Nexo · árvores procedurais: galhos ramificados (tubos afinando, tortos) + folhagem em cartões recortados
 *  (textura com transparência) e normais "da copa" para luz suave. Tipos: carvalho (oak), bétula (birch), pinheiro (pine),
 *  palmeira (palm), salgueiro (willow), seca (dead), arbusto (bush).
 *    G.tree({ kind:'oak', height:8, seed:3, leaves:'#4f7d2c', bark:'#6b5240', autumn:0, density:1 }).at(5,0,2).spawn()
 *    game.add.prefab('tree', { position:[x,0,z], params:{ kind:'birch', height:9 } })   ·   scatter(k, { prefab:['tree','pine','bush'] }) */
import { THREE, PI, TAU, rng, color, lerp, clamp01, DETAIL } from './core.js';
// celular (DETAIL.geo < 1): 35% dos cartões de folha, cada um maior (~70% da área): menos triângulos e menos overdraw do recorte (discard)
const folhasQ = () => (DETAIL.geo < 1 ? 0.35 : 1);
import { Shape } from './forge.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const KINDS = {
  oak: { h: 8, trunk: 0.42, rad: 0.032, depth: 4, kids: [3, 4], spread: 0.85, up: 0.35, shrink: [0.6, 0.78], gnarl: 0.18, leafDepth: 2, card: 1.45, cards: 4, crown: 0.95, bark: '#8a7262', leaves: '#5d8f36', mat: 'leafCard' },
  birch: { h: 10, trunk: 0.55, rad: 0.018, depth: 3, kids: [3, 4], spread: 0.55, up: 0.75, shrink: [0.55, 0.72], gnarl: 0.1, leafDepth: 2, card: 0.9, cards: 7, crown: 0.75, bark: '#e8e4dc', leaves: '#7aa83a', mat: 'leafCard', birch: true },
  willow: { h: 8, trunk: 0.35, rad: 0.034, depth: 3, kids: [4, 5], spread: 1.0, up: 0.45, shrink: [0.62, 0.78], gnarl: 0.15, leafDepth: 2, card: 1.5, cards: 3, droop: true, crown: 1, bark: '#7a6a58', leaves: '#86a844', mat: 'leafCard' },
  dead: { h: 7, trunk: 0.4, rad: 0.03, depth: 4, kids: [2, 3], spread: 0.95, up: 0.3, shrink: [0.55, 0.75], gnarl: 0.3, leafDepth: 99, card: 0, cards: 0, bark: '#5d5048', mat: 'leafCard' },
  bush: { h: 1.6, trunk: 0.3, rad: 0.025, depth: 2, kids: [5, 7], spread: 1.2, up: 0.5, shrink: [0.7, 0.9], gnarl: 0.2, leafDepth: 1, card: 0.75, cards: 6, crown: 0.9, bark: '#6a5642', leaves: '#4f8236', mat: 'leafCard' },
};

// ---------------------------------------------------------------- buffers
class Buf {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; }
  tri(a, b, c, na, nb, nc, ua, ub, uc, col) { this.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); this.n.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z); this.u.push(...ua, ...ub, ...uc); for (let i = 0; i < 3; i++) this.c.push(col[i * 3] ?? col[0], col[i * 3 + 1] ?? col[1], col[i * 3 + 2] ?? col[2]); }
  geo() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); return g; }
}
/** tubo afinando por uma lista de pontos (transporte paralelo dos referenciais) */
function tube(B, pts, r0, r1, sides, vLen, shadeFn) {
  const n = pts.length, rings = []; let normal = null;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), T = (i < n - 1 ? pts[i + 1].clone().sub(pts[i]) : pts[i].clone().sub(pts[i - 1])).normalize();
    if (!normal) { normal = Math.abs(T.y) < 0.9 ? V(0, 1, 0).cross(T).normalize() : V(1, 0, 0).cross(T).normalize(); } else normal.sub(T.clone().multiplyScalar(normal.dot(T))).normalize();
    const bin = T.clone().cross(normal), r = lerp(r0, r1, t) * (i === 0 ? 1.12 : 1), ring = [];
    for (let k = 0; k <= sides; k++) { const a = k / sides * TAU, d = normal.clone().multiplyScalar(Math.cos(a)).add(bin.clone().multiplyScalar(Math.sin(a))); ring.push({ p: pts[i].clone().add(d.clone().multiplyScalar(r)), n: d, u: [k / sides * 2, t * vLen] }); }
    rings.push(ring);
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
    const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k + 1], d = rings[i + 1][k], s0 = shadeFn(pts[i]), s1 = shadeFn(pts[i + 1]);
    B.tri(a.p, d.p, c.p, a.n, d.n, c.n, a.u, d.u, c.u, [s0, s0, s0, s1, s1, s1, s1, s1, s1]); B.tri(a.p, c.p, b.p, a.n, c.n, b.n, a.u, c.u, b.u, [s0, s0, s0, s1, s1, s1, s0, s0, s0]);
  }
}
/** cartão de folhas (quad, opcionalmente curvado em `seg` partes); normais puxadas para fora da copa */
function card(L, c, up, side, w, h, center, col, o = {}) {
  const seg = o.seg || 1, bend = o.bend || 0, out = c.clone().sub(center).normalize(), fn = up.clone().cross(side).normalize();
  const nrm = fn.clone().multiplyScalar(0.35).add(out.clone().multiplyScalar(0.9)).normalize(), nrmB = fn.clone().multiplyScalar(-0.35).add(out.clone().multiplyScalar(0.9)).normalize();
  const P = (s, t) => c.clone().add(side.clone().multiplyScalar((s - 0.5) * w)).add(up.clone().multiplyScalar(t * h)).add(V(0, -bend * t * t * h, 0));
  for (let i = 0; i < seg; i++) { const t0 = i / seg, t1 = (i + 1) / seg, a = P(0, t0), b = P(1, t0), cc = P(1, t1), d = P(0, t1), k0 = col.k0 ?? 1, k1 = col.k1 ?? 1;
    const c0 = [col[0] * k0, col[1] * k0, col[2] * k0], c1 = [col[0] * k1, col[1] * k1, col[2] * k1], cl = [...c0, ...c0, ...c1], cl2 = [...c0, ...c1, ...c1];
    L.tri(a, b, cc, nrm, nrm, nrm, [0, t0], [1, t0], [1, t1], cl); L.tri(a, cc, d, nrm, nrm, nrm, [0, t0], [1, t1], [0, t1], cl2);
    L.tri(a, cc, b, nrmB, nrmB, nrmB, [0, t0], [1, t1], [1, t0], cl2); L.tri(a, d, cc, nrmB, nrmB, nrmB, [0, t0], [0, t1], [1, t1], cl); }
}

// ---------------------------------------------------------------- geradores
const CACHE = new Map();
/** gera { bark, leaves (BufferGeometry), leafMat, height, radius } — com cache por parâmetros */
export function treeGeometry(o = {}) {
  const kind = o.kind || 'oak', key = JSON.stringify({ ...o, kind }); if (CACHE.has(key)) return CACHE.get(key);
  const out = kind === 'pine' ? pineGeo(o) : kind === 'palm' ? palmGeo(o) : branchyGeo(o, KINDS[kind] || KINDS.oak);
  CACHE.set(key, out); return out;
}
function branchyGeo(o, K) {
  const r = rng((o.seed ?? 1) * 977 + 13), h = o.height ?? K.h, B = new Buf(), L = new Buf(), tips = [], lc = color(o.leaves ?? K.leaves), autumn = o.autumn ?? 0, dens = (o.density ?? 1) * folhasQ();
  const shadeB = p => 0.75 + 0.25 * clamp01(p.y / h);
  const branch = (a, dir, len, rad, depth) => {
    const n = depth === 0 ? 7 : depth === 1 ? 5 : 4, pts = [a.clone()], d = dir.clone(); let p = a.clone();
    for (let i = 1; i <= n; i++) { d.add(V(r.range(-1, 1), r.range(-0.5, 0.6) * (K.droop && depth > 0 ? -0.6 : 1), r.range(-1, 1)).multiplyScalar(K.gnarl)); if (K.droop && depth >= 1) d.y -= 0.12 * i / n; d.normalize(); p = p.clone().add(d.clone().multiplyScalar(len / n)); pts.push(p); }
    const r1 = rad * K.shrink[0] * 0.9; tube(B, pts, rad, depth >= K.depth ? rad * 0.25 : r1, depth >= 3 ? 3 : Math.max(4, 9 - depth * 2), len / (rad * TAU * 3), shadeB);
    if (K.birch && depth === 0) for (let i = 0; i < 18; i++) { const t = r.range(0.05, 0.95), q = pts[Math.min(pts.length - 1, Math.round(t * (pts.length - 1)))]; B.tri(q.clone().add(V(rad * 1.02, 0, 0)), q.clone().add(V(0, 0.04, rad * 1.02)), q.clone().add(V(rad * 0.8, 0.07, rad * 0.6)), V(1, 0, 0), V(0, 0, 1), V(0.7, 0, 0.7), [0, 0], [1, 0], [1, 1], [0.12, 0.11, 0.1]); }
    if (depth >= K.leafDepth) for (let i = Math.floor(n / 2); i <= n; i++) tips.push({ p: pts[i], d: d.clone(), depth });
    if (depth >= K.depth || len < 0.12) return;
    const kids = r.int(K.kids[0], K.kids[1]);
    for (let i = 0; i < kids; i++) {
      const t = depth === 0 ? r.range(0.45, 0.95) : r.range(0.35, 1), at = pts[Math.min(pts.length - 1, Math.round(t * (pts.length - 1)))], ang = (i / kids + r.range(-0.15, 0.15)) * TAU;
      const nd = d.clone().multiplyScalar(K.up).add(V(Math.cos(ang) * K.spread, r.range(0.15, 0.55), Math.sin(ang) * K.spread)).normalize();
      branch(at, nd, len * r.range(K.shrink[0], K.shrink[1]) * (depth === 0 ? 1.05 - t * 0.35 : 1), rad * lerp(0.72, 0.45, t) * (depth === 0 ? 0.85 : 0.75), depth + 1);
    }
    if (depth === 0) { const top = pts[pts.length - 1]; branch(top, V(r.range(-0.2, 0.2), 1, r.range(-0.2, 0.2)).normalize(), len * K.shrink[1] * 0.75, rad * 0.5, 1); }
  };
  // raízes (alargam a base)
  for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + r() * 0.5, R0 = h * K.rad; tube(B, [V(Math.cos(a) * R0 * 0.3, h * 0.1, Math.sin(a) * R0 * 0.3), V(Math.cos(a) * R0 * 1.2, h * 0.015, Math.sin(a) * R0 * 1.2), V(Math.cos(a) * R0 * 2.4, -0.05, Math.sin(a) * R0 * 2.4)], R0 * 0.55, R0 * 0.12, 5, 1, shadeB); }
  branch(V(0, -0.05, 0), V(r.range(-0.06, 0.06), 1, r.range(-0.06, 0.06)).normalize(), h * K.trunk, h * K.rad, 0);
  // folhagem
  let cx = 0, cy = 0, cz = 0; for (const t of tips) { cx += t.p.x; cy += t.p.y; cz += t.p.z; } const n = Math.max(1, tips.length), center = V(cx / n, cy / n, cz / n);
  let rad = 0; for (const t of tips) rad = Math.max(rad, t.p.distanceTo(center));
  const base = new THREE.Color(lc), aut = new THREE.Color(0xc8701a), tmp = new THREE.Color(), cs = K.card * h / K.h * (o.leafSize ?? 1) * Math.min(1.4, 1 / Math.sqrt(folhasQ()));
  for (const t of tips) for (let j = 0; j < Math.round(K.cards * dens * (t.depth >= K.depth ? 1 : 0.5)); j++) {
    const c = t.p.clone().add(V(r.range(-1, 1), r.range(-0.7, 0.8), r.range(-1, 1)).multiplyScalar(cs * 0.45));
    let up = t.d.clone().add(V(r.range(-0.8, 0.8), r.range(-0.2, 0.9), r.range(-0.8, 0.8))).normalize(); if (K.droop) up = V(r.range(-0.15, 0.15), -1, r.range(-0.15, 0.15)).normalize();
    const side = up.clone().cross(V(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1))).normalize(); if (side.lengthSq() < 0.01) continue;
    const inner = clamp01(1 - c.distanceTo(center) / Math.max(0.5, rad)), hgt = clamp01((c.y - (center.y - rad)) / (2 * rad + 0.01));
    tmp.copy(base).offsetHSL(r.range(-0.03, 0.03), r.range(-0.08, 0.06), r.range(-0.07, 0.07)); if (autumn > 0) tmp.lerp(aut.clone().offsetHSL(r.range(-0.05, 0.05), 0, r.range(-0.1, 0.05)), clamp01(autumn * r.range(0.5, 1.4)));
    const sh = (0.7 + 0.45 * hgt) * (1 - inner * 0.3), col = [tmp.r * sh, tmp.g * sh, tmp.b * sh]; col.k0 = 0.85; col.k1 = 1.08;
    const w = cs * r.range(0.75, 1.15), hh = K.droop ? cs * r.range(1.4, 2.2) : w * r.range(0.9, 1.15);
    card(L, K.droop ? c.clone().add(V(0, hh * 0.3, 0)) : c.clone().sub(up.clone().multiplyScalar(hh * 0.4)), up, side, w, hh, center, col, { seg: K.droop ? 3 : 1 });
  }
  return { bark: B.geo(), leaves: L.p.length ? L.geo() : null, leafMat: K.mat, barkColor: o.bark ?? K.bark, height: h, radius: rad, center: center.toArray() };
}
function pineGeo(o) {
  const r = rng((o.seed ?? 1) * 577 + 5), h = o.height ?? 10, B = new Buf(), L = new Buf(), lc = new THREE.Color(color(o.leaves ?? o.color ?? '#4a7c48')), tmp = new THREE.Color(), dens = (o.density ?? 1) * folhasQ();
  const shadeB = p => 0.7 + 0.3 * clamp01(p.y / h), pts = []; for (let i = 0; i <= 10; i++) pts.push(V(r.range(-0.03, 0.03) * i / 10 * h * 0.1, -0.05 + i / 10 * h, r.range(-0.03, 0.03) * i / 10 * h * 0.1));
  tube(B, pts, h * 0.026, h * 0.004, 9, h / 1.2, shadeB); const center = V(0, h * 0.5, 0);
  const whorls = Math.round(h * 1.6);
  for (let w = 0; w < whorls; w++) {
    const t = w / whorls, y = h * (0.18 + 0.8 * t), len = h * 0.36 * Math.pow(1 - t, 0.9) + 0.25, nb = Math.max(3, Math.round(7 - t * 3)), off = r() * TAU;
    for (let b = 0; b < nb; b++) {
      const a = off + b / nb * TAU + r.range(-0.2, 0.2), dir = V(Math.cos(a), -0.18 - 0.25 * (1 - t) + r.range(-0.08, 0.08), Math.sin(a)).normalize(), a0 = V(0, y, 0), bp = [a0];
      for (let i = 1; i <= 3; i++) bp.push(a0.clone().add(dir.clone().multiplyScalar(len * i / 3)).add(V(0, Math.sin(i / 3 * PI) * len * 0.08 - (i / 3) * (i / 3) * len * 0.12, 0)));
      tube(B, bp, h * 0.006 * (1 - t * 0.5), h * 0.0015, 4, 1, shadeB);
      // cartões de agulhas ao longo do galho: um horizontal + um cruzado
      const nc = Math.max(2, Math.round(len / 0.55 * dens));
      for (let i = 0; i < nc; i++) { const s = (i + 0.5) / nc, p = bp[0].clone().lerp(bp[3], s).add(V(0, -s * s * len * 0.08, 0)), side = V(-dir.z, 0, dir.x).normalize(), sh = 0.55 + 0.45 * t + 0.15 * s;
        tmp.copy(lc).offsetHSL(r.range(-0.02, 0.02), 0, r.range(-0.05, 0.05)); const col = [tmp.r * sh, tmp.g * sh, tmp.b * sh];
        const cw = len / nc * 2.1, ch = (0.85 + (1 - t) * 0.45) * Math.min(1.4, h / 9);
        card(L, p.clone().sub(dir.clone().multiplyScalar(cw * 0.2)), dir.clone().add(V(0, 0.1, 0)).normalize(), side, ch, cw, center, col);
        card(L, p.clone().sub(dir.clone().multiplyScalar(cw * 0.2)), dir, V(0, 1, 0), ch * 0.6, cw, center, col); }
    }
  }
  // ponta
  for (let i = 0; i < 3; i++) { const a = i / 3 * PI; card(L, V(0, h * 0.94, 0), V(0, 1, 0), V(Math.cos(a), 0, Math.sin(a)), h * 0.08, h * 0.12, center, [lc.r, lc.g, lc.b]); }
  return { bark: B.geo(), leaves: L.geo(), leafMat: 'needleCard', barkColor: o.bark ?? '#7a5a44', height: h, radius: h * 0.36, center: center.toArray() };
}
function palmGeo(o) {
  const r = rng((o.seed ?? 1) * 311 + 7), h = o.height ?? 9, B = new Buf(), L = new Buf(), lc = new THREE.Color(color(o.leaves ?? '#5a8a2c')), tmp = new THREE.Color();
  const lean = V(r.range(-1, 1), 0, r.range(-1, 1)).normalize().multiplyScalar(h * 0.12), pts = [];
  for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(V(lean.x * t * t, t * h, lean.z * t * t)); }
  // tronco com anéis (cicatrizes das folhas): um tubo por anel, levemente cônico
  for (let i = 0; i < 14; i++) tube(B, [pts[i], pts[i + 1]], h * 0.03 * (1.15 - i / 14 * 0.35), h * 0.026 * (1.15 - (i + 1) / 14 * 0.35), 10, 1, () => 0.7 + 0.3 * (i % 2));
  const top = pts[14], center = top.clone();
  const nf = Math.round(13 * (o.density ?? 1));
  for (let f = 0; f < nf; f++) { const a = f / nf * TAU + r.range(-0.1, 0.1), el = r.range(-0.1, 0.55), dir = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)), side = V(-Math.sin(a), 0, Math.cos(a));
    tmp.copy(lc).offsetHSL(r.range(-0.03, 0.03), 0, r.range(-0.06, 0.05)); const col = [tmp.r, tmp.g, tmp.b]; col.k0 = 0.75; col.k1 = 1.1;
    card(L, top.clone().add(V(0, 0.1, 0)), dir, side, h * 0.22, h * 0.4, center.clone().add(V(0, -h * 0.3, 0)), col, { seg: 6, bend: 0.45 }); }
  for (let i = 0; i < 4; i++) B.tri(top.clone().add(V(0.15, 0, 0)), top.clone().add(V(-0.1, -0.3, 0.12)), top.clone().add(V(0, -0.1, -0.15)), V(1, 0, 0), V(0, 0, 1), V(0, 1, 0), [0, 0], [1, 0], [0, 1], [0.35, 0.25, 0.1]);
  return { bark: B.geo(), leaves: L.geo(), leafMat: 'fernCard', barkColor: o.bark ?? '#8a7356', height: h, radius: h * 0.4, center: center.toArray() };
}

/** forma (Shape) pronta para F/G: tronco 'bark' + folhagem recortada; .spawn() cria colisor no tronco */
export function tree(o = {}) {
  const g = treeGeometry(o), s = Shape.from(g.bark.clone()).mat('bark', { color: g.barkColor });
  if (g.leaves) { const l = Shape.from(g.leaves.clone()).mat(g.leafMat, { color: '#ffffff' }); s.parts.push(...l.parts); }
  s.smoothAngle = 'keep'; s.uvMode = 'keep'; s.label = 'arvore_' + (o.kind || 'oak'); return s;
}
export const TREE_KINDS = ['oak', 'birch', 'pine', 'palm', 'willow', 'dead', 'bush'];
