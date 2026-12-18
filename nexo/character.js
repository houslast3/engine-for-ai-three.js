/*! Nexo · personagens humanos a partir de pontos de junta.
 *  1) pontos de junta (proporções por altura, sexo, biotipo, idade)  2) esqueleto (THREE.Bone) nesses pontos
 *  3) pele contínua: loft de seções elípticas entre as juntas, com pesos suavizados nas articulações (SkinnedMesh)
 *  4) cabeça modelada (crânio, mandíbula, queixo, maçãs, órbitas, nariz, lábios, orelhas, olhos com íris, pálpebras,
 *     sobrancelhas), cabelo, barba, mãos com dedos, sapatos  5) animação procedural misturada por velocidade. */
import { THREE, PI, TAU, clamp, clamp01, lerp, smoothstep as ss, deg, color, rng, damp, dampAngle, wrapAngle, segs, DETAIL } from './core.js';
import { material, glowMaterial } from './materials.js';
import { irisTexture } from './textures.js';
import { boxProjectUV, roundedBox, sphereGeo, loftGeo } from './geometry.js';

export const SKIN_TONES = { pale: 0xdcb49e, light: 0xd6a383, fair: 0xc89070, medium: 0xb07a58, tan: 0x956142, brown: 0x7a4a30, dark: 0x553422, deep: 0x3a2418 };
export const HAIR_COLORS = { black: 0x141010, darkBrown: 0x2e1e14, brown: 0x5a3a22, auburn: 0x7a3a1e, blonde: 0xc9a46a, platinum: 0xe6dcc6, red: 0x9a3a1a, grey: 0x9a9a98, white: 0xe8e8e6 };
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'clavicle_L', 'upperArm_L', 'forearm_L', 'hand_L', 'clavicle_R', 'upperArm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
const BI = Object.fromEntries(BONES.map((b, i) => [b, i]));
const PARENT = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', clavicle_L: 'chest', upperArm_L: 'clavicle_L', forearm_L: 'upperArm_L', hand_L: 'forearm_L', clavicle_R: 'chest', upperArm_R: 'clavicle_R', forearm_R: 'upperArm_R', hand_R: 'forearm_R', thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R' };

/** pontos de junta em metros (pose A, frente = +z, esquerda do personagem = +x) */
export function jointPoints(o = {}) {
  const H = o.height ?? 1.75, f = o.sex === 'f' || o.sex === 'female', age = o.age ?? 30, child = clamp01((16 - age) / 10);
  const sh = (f ? 0.093 : 0.1) * (1 - child * 0.12) * (1 + (o.shoulders ?? 0) * 0.15), hip = (f ? 0.056 : 0.05) * (1 + (o.hips ?? 0) * 0.15);
  const legK = 1 - child * 0.08;   // crianças: pernas proporcionalmente menores
  const P = (x, y, z = 0) => new THREE.Vector3(x * H, y * H, z * H);
  const hipY = 0.52 * legK + (1 - legK) * 0.2;
  const J = {
    hips: P(0, hipY + 0.04), spine: P(0, hipY + 0.11, -0.004), chest: P(0, 0.71 - child * 0.03, -0.006), neck: P(0, 0.825 - child * 0.02, -0.01), head: P(0, 0.865 - child * 0.025, -0.004),
    thigh_L: P(hip, hipY), shin_L: P(hip + 0.002, 0.285 * legK + (1 - legK) * 0.1, 0.006), foot_L: P(hip + 0.004, 0.046, -0.012),
    clavicle_L: P(0.018, 0.8 - child * 0.02, -0.006), upperArm_L: P(sh, 0.805 - child * 0.025, -0.008), forearm_L: P(sh + 0.03, 0.63 - child * 0.03, -0.016), hand_L: P(sh + 0.045, 0.483 - child * 0.03, 0.002),
  };
  for (const k of Object.keys(J)) if (k.endsWith('_L')) { const v = J[k].clone(); v.x = -v.x; J[k.replace('_L', '_R')] = v; }
  J.toe_L = P(hip + 0.006, 0.012, 0.085); J.toe_R = P(-hip - 0.006, 0.012, 0.085); J.top = P(0, 1); J.H = H;
  return J;
}

// perfis do tronco: [y (fração de H), meia-largura, meia-profundidade]
const TORSO_M = [[0.462, 0.07, 0.06], [0.48, 0.092, 0.074], [0.52, 0.101, 0.08], [0.56, 0.099, 0.076], [0.6, 0.091, 0.072], [0.65, 0.096, 0.076], [0.7, 0.106, 0.084], [0.745, 0.112, 0.084], [0.78, 0.113, 0.077], [0.802, 0.104, 0.066], [0.818, 0.08, 0.055], [0.83, 0.047, 0.042], [0.85, 0.035, 0.036], [0.885, 0.032, 0.034]];
const TORSO_F = [[0.462, 0.074, 0.062], [0.48, 0.098, 0.078], [0.52, 0.108, 0.083], [0.56, 0.102, 0.076], [0.6, 0.083, 0.066], [0.64, 0.085, 0.068], [0.69, 0.094, 0.076], [0.735, 0.097, 0.078], [0.775, 0.099, 0.07], [0.8, 0.095, 0.062], [0.816, 0.07, 0.05], [0.83, 0.037, 0.035], [0.85, 0.029, 0.031], [0.885, 0.027, 0.029]];
function profileAt(tab, y) { if (y <= tab[0][0]) return [tab[0][1], tab[0][2]]; for (let i = 1; i < tab.length; i++) if (y <= tab[i][0]) { const a = tab[i - 1], b = tab[i], t = (y - a[0]) / (b[0] - a[0]), s = t * t * (3 - 2 * t); return [lerp(a[1], b[1], s), lerp(a[2], b[2], s)]; } const l = tab[tab.length - 1]; return [l[1], l[2]]; }

// ---------------------------------------------------------------------------------------------
//  Malha com pele: acumulador de lofts com pesos e grupos de material
// ---------------------------------------------------------------------------------------------
class SkinBuilder {
  constructor(nMat) { this.pos = []; this.nrm = []; this.uv = []; this.si = []; this.sw = []; this.idx = Array.from({ length: nMat }, () => []); }
  /** pts: pontos do caminho; prof(s) → [rx, rz, ox?, oz?]; wfn(s, p) → [[bone, w], ...]; mfn(s) → índice de material */
  loft(pts, rings, prof, wfn, mfn, radial = 18, capStart = true, capEnd = true, fwd = new THREE.Vector3(0, 0, 1)) {
    const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + pts[i].distanceTo(pts[i - 1])); const total = L[L.length - 1];
    const at = s => { s = clamp(s, 0, total); for (let i = 1; i < pts.length; i++) if (s <= L[i] + 1e-9) { const t = (s - L[i - 1]) / ((L[i] - L[i - 1]) || 1); return { p: pts[i - 1].clone().lerp(pts[i], t), d: pts[i].clone().sub(pts[i - 1]).normalize() }; } return { p: pts[pts.length - 1].clone(), d: pts[pts.length - 1].clone().sub(pts[pts.length - 2]).normalize() }; };
    const base = this.pos.length / 3, R = radial + 1, ringS = [];
    let N = fwd.clone(), prevD = null;
    for (let i = 0; i < rings; i++) {
      const s = total * i / (rings - 1), { p } = at(s), d = at(Math.min(total, s + total * 0.02)).p.sub(at(Math.max(0, s - total * 0.02)).p).normalize();
      if (prevD) { const q = new THREE.Quaternion().setFromUnitVectors(prevD, d); N.applyQuaternion(q); } N.sub(d.clone().multiplyScalar(N.dot(d))).normalize(); prevD = d.clone();
      const B = new THREE.Vector3().crossVectors(d, N).normalize(), [rx, rz, ox = 0, oz = 0] = prof(s / total, s), w = wfn(s / total, p); ringS.push(s / total);
      for (let j = 0; j <= radial; j++) {
        const a = j / radial * TAU, c = Math.cos(a), sn = Math.sin(a);
        // seção "superelíptica" levemente achatada dá ao tronco um contorno menos tubular
        const e = 2.3, cc = Math.sign(c) * Math.pow(Math.abs(c), 2 / e), ssn = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e);
        const kx = prof.sq ? cc : c, kz = prof.sq ? ssn : sn;
        const v = p.clone().addScaledVector(B, kx * rx + ox).addScaledVector(N, kz * rz + oz);
        this.pos.push(v.x, v.y, v.z); this.uv.push(j / radial * 2, s * 4);
        const ww = w.slice(0, 4); while (ww.length < 4) ww.push([0, 0]); const sum = ww.reduce((a2, b2) => a2 + b2[1], 0) || 1;
        for (const [b, wt] of ww) { this.si.push(b); this.sw.push(wt / sum); }
      }
    }
    for (let i = 0; i < rings - 1; i++) { const mi = mfn((ringS[i] + ringS[i + 1]) / 2), I = this.idx[mi];
      for (let j = 0; j < radial; j++) { const a = base + i * R + j, b = a + R; I.push(a, b, a + 1, b, b + 1, a + 1); } }
    const cap = (ri, flip) => { const ctr = new THREE.Vector3(); for (let j = 0; j < radial; j++) ctr.add(new THREE.Vector3(this.pos[(base + ri * R + j) * 3], this.pos[(base + ri * R + j) * 3 + 1], this.pos[(base + ri * R + j) * 3 + 2])); ctr.divideScalar(radial);
      const ci = this.pos.length / 3; this.pos.push(ctr.x, ctr.y, ctr.z); this.uv.push(0.5, 0.5); for (let q = 0; q < 4; q++) { this.si.push(this.si[(base + ri * R) * 4 + q]); this.sw.push(this.sw[(base + ri * R) * 4 + q]); }
      const I = this.idx[mfn(ri === 0 ? 0 : 1)]; for (let j = 0; j < radial; j++) { const a = base + ri * R + j; if (flip) I.push(ci, a + 1, a); else I.push(ci, a, a + 1); } };
    if (capStart) cap(0, false); if (capEnd) cap(rings - 1, true);
  }
  build() {
    const g = new THREE.BufferGeometry(), all = []; let start = 0;
    for (let m = 0; m < this.idx.length; m++) { g.addGroup(start, this.idx[m].length, m); all.push(...this.idx[m]); start += this.idx[m].length; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(all); g.computeVertexNormals(); return g;
  }
}
const blend = (s, s0, w) => ss(s0 - w, s0 + w, s);

// ---------------------------------------------------------------------------------------------
//  Cabeça
// ---------------------------------------------------------------------------------------------
/** cabeça esculpida numa malha só: crânio, mandíbula, órbitas, NARIZ e LÁBIOS por deformação (nada de peças coladas) e
 *  cor por vértice (lábios, bochechas, olheiras) → tint = { lip:Color, cheek:Color, socket:Color } como multiplicadores da pele */
function headGeo(f, seed, tint = null, low = false) {
  const g = low ? new THREE.SphereGeometry(1, segs(36, 16), segs(28, 12)) : new THREE.SphereGeometry(1, segs(96, 24), segs(72, 18)), p = g.attributes.position; // low: multidões/zumbis (≈7x menos triângulos)
  const gauss = (x, y, z, cx, cy, cz, r) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (r * r));
  const g2 = (dx, dy) => Math.exp(-(dx * dx + dy * dy));
  const R = rng((seed ?? 7) * 7 + 3), noseL = 0.9 + R() * 0.25, noseW = 0.9 + R() * 0.3, lipF = (f ? 1.15 : 0.95) * (0.85 + R() * 0.3);
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const low = ss(0.05, -0.95, y);                                     // 0 no alto → 1 no queixo
    x *= 1 - low * (f ? 0.22 : 0.15) + gauss(x, y, z, 0, -0.55, -0.2, 0.5) * 0.06;
    if (y < -0.3) y = -0.3 + (y + 0.3) * 0.9;                            // terço inferior do rosto mais curto   // mandíbula afinando
    z *= 1 - low * 0.12 * (z < 0 ? 2.2 : 0.4);
    if (z > 0) z += gauss(x, y, z, 0, -0.85, 0.6, 0.32) * (f ? 0.08 : 0.13);     // queixo
    if (z < 0) { z *= 1.08 + ss(0, 0.8, y) * 0.05; y += ss(-0.2, -1, y) * (z < -0.3 ? 0.12 : 0); }   // nuca e occipital
    y *= 1 + ss(0.2, 1, y) * 0.04;                                        // topo do crânio
    // maçãs do rosto e testa
    const cheek = gauss(Math.abs(x), y, z, 0.58, -0.18, 0.68, 0.28); x += Math.sign(x) * cheek * 0.05; z += cheek * 0.04;
    z += gauss(x, y, z, 0, 0.42, 0.9, 0.45) * 0.03;
    // órbitas (afundam) e arco das sobrancelhas
    for (const sx of [-1, 1]) { z -= gauss(x, y, z, sx * 0.34, 0.1, 0.9, 0.2) * 0.13; z += gauss(x, y, z, sx * 0.34, 0.3, 0.9, 0.18) * 0.04; }
    // boca levemente para frente, área do nariz
    z += gauss(x, y, z, 0, -0.45, 0.95, 0.3) * 0.05;
    // lateral achatada (têmporas)
    x *= 1 - gauss(Math.abs(x), y, z, 0.9, 0.25, 0.2, 0.4) * 0.06;
    let lipMask = 0, cheekMask = 0, socketMask = 0;
    if (z > 0.25) {
      const front = ss(0.25, 0.6, z);
      // nariz: ponte que nasce entre os olhos e cresce até a ponta; asas laterais; base recolhida
      const ty = clamp01((0.12 - y) / (0.47 * noseL)), top = clamp01((0.17 - y) / 0.1), bot = clamp01((y + 0.47) / 0.08), w = (0.07 + 0.065 * ty) * noseW;
      z += (0.03 + 0.24 * Math.pow(ty, 1.7)) * Math.exp(-((x / w) ** 2)) * top * bot * (f ? 0.86 : 1) * front;
      for (const sx of [-1, 1]) z += g2((x - sx * 0.125 * noseW) / 0.075, (y + 0.385) / 0.065) * 0.075 * front;
      z -= g2(x / 0.2, (y + 0.47) / 0.035) * 0.02 * front;                          // sulco sob o nariz
      // lábios: superior, inferior e a linha da boca
      z += g2(x / 0.25, (y + 0.535) / 0.045) * 0.055 * lipF * front;
      z += g2(x / 0.215, (y + 0.645) / 0.05) * 0.065 * lipF * front;
      z -= g2(x / 0.26, (y + 0.588) / 0.014) * 0.03 * front;
      for (const sx of [-1, 1]) z -= g2((x - sx * 0.27) / 0.05, (y + 0.59) / 0.04) * 0.025 * front; // cantos da boca
      z -= g2(x / 0.16, (y + 0.74) / 0.05) * 0.025 * front;                          // covinha sob o lábio
      lipMask = Math.max(g2(x / 0.26, (y + 0.535) / 0.05), g2(x / 0.225, (y + 0.648) / 0.055)) * front;
      cheekMask = g2((Math.abs(x) - 0.5) / 0.25, (y + 0.22) / 0.2) * front;
      socketMask = g2((Math.abs(x) - 0.34) / 0.2, (y - 0.06) / 0.16) * front;
    }
    p.setXYZ(i, x, y, z);
    const c = [1, 1, 1];
    if (tint) for (let k = 0; k < 3; k++) { const ch = ['r', 'g', 'b'][k]; c[k] = lerp(lerp(lerp(1, tint.cheek[ch], cheekMask * 0.5), tint.socket[ch], socketMask * 0.35), tint.lip[ch], ss(0.25, 0.75, lipMask)); }
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); return g;
}
// casca de uma região da cabeça (cabelo, barba) afastada da pele. keep(x,y,z) → boolean (descarta triângulos inteiros)
// ou → número (≥ 0 dentro): aí cada triângulo é RECORTADO exatamente na linha (borda lisa, sem degraus da malha)
function shellFrom(src, keep, offset = 1.04, rough = 0, seed = 1) {
  const g = src.clone().toNonIndexed(), p = g.attributes.position, n = g.attributes.normal, out = [], nout = [], uv = [];
  const emit = (x, y, z, nx, ny, nz) => { const k = (typeof offset === 'function' ? offset(x, y, z) : offset) + (rough ? (Math.sin(x * 23 + seed) * Math.sin(y * 19) * Math.sin(z * 21 + seed)) * rough : 0); out.push(x * k, y * k, z * k); nout.push(nx, ny, nz); uv.push(Math.atan2(x, z), y * 2); };
  const V = [0, 1, 2].map(() => new Float32Array(6)), mix = (a, b, t) => a.map((v, q) => v + (b[q] - v) * t);
  for (let i = 0; i < p.count; i += 3) {
    const f = []; for (let j = 0; j < 3; j++) { const x = p.getX(i + j), y = p.getY(i + j), z = p.getZ(i + j); V[j].set([x, y, z, n.getX(i + j), n.getY(i + j), n.getZ(i + j)]); const r = keep(x, y, z); f.push(typeof r === 'number' ? r : r ? 1 : -1); }
    if (f[0] >= 0 && f[1] >= 0 && f[2] >= 0) { for (let j = 0; j < 3; j++) emit(...V[j]); continue; }
    if ((f[0] < 0 && f[1] < 0 && f[2] < 0) || typeof keep(V[0][0], V[0][1], V[0][2]) !== 'number') continue;
    // recorte: polígono da parte f ≥ 0 (Sutherland–Hodgman com um plano implícito), depois leque de triângulos
    const poly = []; for (let j = 0; j < 3; j++) { const a = j, b = (j + 1) % 3; if (f[a] >= 0) poly.push(Array.from(V[a])); if ((f[a] >= 0) !== (f[b] >= 0)) poly.push(mix(Array.from(V[a]), Array.from(V[b]), f[a] / (f[a] - f[b]))); }
    for (let j = 1; j + 1 < poly.length; j++) { emit(...poly[0]); emit(...poly[j]); emit(...poly[j + 1]); }
  }
  const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); h.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); h.setAttribute('normal', new THREE.Float32BufferAttribute(nout, 3)); return h;
}
const blobby = (r, sx, sy, sz) => { const g = new THREE.SphereGeometry(r, 20, 14); g.scale(sx, sy, sz); return g; };

// ---------------------------------------------------------------------------------------------
//  Personagem
// ---------------------------------------------------------------------------------------------
/**
 * new Character({ height:1.75, sex:'m'|'f', build:0 (−1 magro … 1 robusto), muscle:0, age:30, skin:'medium'|'#hex',
 *   hair:{ style:'short'|'long'|'bun'|'ponytail'|'curly'|'buzz'|'bald', color:'brown'|'#hex' }, beard:false|'full'|'goatee'|'stubble',
 *   eyes:'#5a3a1e', outfit:{ shirt, shirtStyle:'tshirt'|'long'|'tank'|'none', pants, pantsStyle:'long'|'shorts'|'skirt', shoes, dress:false }, seed })
 * c.root (Group) · c.bones · c.update(dt) · c.speed (m/s) · c.play('wave'|'sit'|'jump'|'idle'|'talk') · c.lookAt(v3) · c.pose({bone:[x,y,z]})
 */
/** junta os filhos Mesh diretos de um grupo (fora de `keep`) em uma malha por material */
function mergeRigid(group, keep) {
  const by = new Map();
  for (const m of [...group.children]) { if (!m.isMesh || keep.has(m) || m.children.length) continue; m.updateMatrix(); const k = m.material.uuid; if (!by.has(k)) by.set(k, []); by.get(k).push(m); }
  for (const list of by.values()) {
    if (list.length < 2) continue;
    let n = 0; const geos = list.map(m => { const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()); g.applyMatrix4(m.matrix); if (!g.attributes.normal) g.computeVertexNormals(); n += g.attributes.position.count; return g; });
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2); let o = 0;
    for (const g of geos) { const c = g.attributes.position.count; P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); if (g.attributes.uv) U.set(g.attributes.uv.array.subarray(0, c * 2), o * 2); o += c; g.dispose(); }
    const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(P, 3)); G.setAttribute('normal', new THREE.BufferAttribute(N, 3)); G.setAttribute('uv', new THREE.BufferAttribute(U, 2)); G.computeBoundingSphere();
    const M = new THREE.Mesh(G, list[0].material); M.castShadow = M.receiveShadow = true; M.name = 'rigido';
    for (const m of list) { group.remove(m); m.geometry.dispose(); } group.add(M);
  }
}
export class Character {
  constructor(o = {}) {
    if (o.zombie) o = zombify(o);
    this.o = o; const r = rng(o.seed ?? 7), f = o.sex === 'f' || o.sex === 'female'; this.female = f; this.style = o.zombie ? 'zombie' : null;
    const J = jointPoints(o), H = J.H; this.J = J; this.height = H;
    const build = o.build ?? 0, muscle = o.muscle ?? 0, alien = o.species === 'alien', skinCol = color(SKIN_TONES[o.skin] ?? o.skin ?? o.skinColor ?? (alien ? '#7ac87a' : SKIN_TONES.medium));
    const hairCol = color(HAIR_COLORS[o.hair && o.hair.color] ?? (o.hair && o.hair.color) ?? HAIR_COLORS.darkBrown);
    const of = { shirt: 0x2f5d8a, shirtStyle: 'tshirt', pants: 0x2a2d36, pantsStyle: 'long', shoes: 0x1c1c1e, ...(o.outfit || {}) };
    if (of.dress) { of.pantsStyle = 'skirt'; of.pants = of.shirt; }
    // materiais: 0 pele, 1 camisa, 2 calça
    this.mats = [material('skin', { color: skinCol, vc: false }), material('fabric', { color: color(of.shirt), vc: false, roughness: 0.95 }), material(of.pantsStyle === 'skirt' || of.dress ? 'fabric' : 'fabric', { color: color(of.pants), vc: false, roughness: 0.9, normalScale: 1.4 })];
    // ---------- esqueleto
    const bones = {}; for (const b of BONES) { const bone = new THREE.Bone(); bone.name = b; bones[b] = bone; }
    for (const b of BONES) { const p = PARENT[b]; if (p) { bones[p].add(bones[b]); bones[b].position.copy(J[b]).sub(J[p]); } else bones[b].position.copy(J[b]); }
    this.bones = bones;
    // ---------- pele contínua
    const SB = new SkinBuilder(3), torso = f ? TORSO_F : TORSO_M, sleeve = of.shirtStyle === 'long' ? 1.0 : of.shirtStyle === 'tshirt' ? 0.42 : of.shirtStyle === 'tank' || of.shirtStyle === 'none' ? -1 : 0.42;
    const waistY = (f ? 0.585 : 0.575), shirtTop = of.shirtStyle === 'none' ? 2 : 0.822, belly = Math.max(0, build) * 0.022, thin = Math.min(0, build) * 0.12;
    const tpts = []; for (let i = 0; i <= 10; i++) tpts.push(new THREE.Vector3(0, lerp(torso[0][0], torso[torso.length - 1][0], i / 10) * H, lerp(0.004, -0.012, i / 10) * H));
    const tprof = (t, s) => { const y = lerp(torso[0][0], torso[torso.length - 1][0], t); let [rx, rz] = profileAt(torso, y);
      const bel = Math.exp(-((y - 0.6) ** 2) / 0.0025); rx += bel * belly * 0.7; rz += bel * belly; rx *= 1 + thin + muscle * 0.05 * ss(0.68, 0.79, y); rz *= 1 + thin * 0.8 + muscle * 0.05 * ss(0.68, 0.79, y);
      const bu = f ? Math.exp(-((y - 0.712) ** 2) / 0.0011) * (0.012 + (o.bust ?? 0.5) * 0.016) : 0; rz += bu * 0.5; rx += bu * 0.15;
      const oz = (bel * belly * 0.5 + bu * 0.5 + (f ? Math.exp(-((y - 0.535) ** 2) / 0.0015) * -0.006 : 0)) * H; return [rx * H, rz * H, 0, oz]; };
    tprof.sq = true;
    const yH = J.hips.y / H, yS = J.spine.y / H, yC = J.chest.y / H, yN = J.neck.y / H, yHd = J.head.y / H;
    SB.loft(tpts, 34, tprof, (t) => { const y = lerp(torso[0][0], torso[torso.length - 1][0], t), w = [];
      const a = blend(y, (yH + yS) / 2 + 0.01, 0.03), b = blend(y, (yS + yC) / 2 + 0.02, 0.035), c = blend(y, yN - 0.005, 0.012), d = blend(y, yHd + 0.004, 0.006);
      w.push([BI.hips, 1 - a], [BI.spine, a * (1 - b)], [BI.chest, b * (1 - c)], [BI.neck, c * (1 - d)]); if (d > 0) w.push([BI.head, d]); return w.filter(q => q[1] > 1e-4).slice(0, 4); },
      t => { const y = lerp(torso[0][0], torso[torso.length - 1][0], t); return y > shirtTop ? 0 : y > waistY ? (of.shirtStyle === 'none' ? 0 : 1) : 2; }, 26, true, true);
    // braços
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1, sh = J['upperArm_' + side], el = J['forearm_' + side], wr = J['hand_' + side];
      const pts = [new THREE.Vector3(sh.x - sx * 0.05 * H, sh.y - 0.026 * H, sh.z), new THREE.Vector3(sh.x - sx * 0.006 * H, sh.y - 0.012 * H, sh.z), el.clone(), wr.clone()];
      const Ls = pts[0].distanceTo(pts[1]), Lu = pts[1].distanceTo(pts[2]), Lf = pts[2].distanceTo(pts[3]), T = Ls + Lu + Lf, sE = (Ls + Lu) / T, sS = Ls / T;
      const m = 1 + muscle * 0.15 + build * 0.08;
      SB.loft(pts, 30, (t) => { let r1, r2; if (t < sS) { const u = Math.sqrt(t / sS); r1 = lerp(0.022, 0.031, u); r2 = lerp(0.028, 0.035, u); } else if (t < sE) { const u = (t - sS) / (sE - sS); r1 = lerp(0.031, 0.027, u) + Math.sin(u * PI) * 0.004 * (1 + muscle); r2 = lerp(0.035, 0.029, u) + Math.sin(u * PI) * 0.006 * (1 + muscle); }
          else { const u = (t - sE) / (1 - sE); r1 = lerp(0.03, 0.021, u) + Math.sin(Math.min(1, u * 1.6) * PI) * 0.004; r2 = lerp(0.031, 0.016, u) + Math.sin(Math.min(1, u * 1.6) * PI) * 0.003; }
          const k = f ? 0.88 : 1; return [r1 * H * m * k, r2 * H * m * k]; },
        (t) => { const e = blend(t, sE, 0.04); const s0 = blend(t, sS * 0.8, 0.05); return [[BI['clavicle_' + side], (1 - s0) * 0.6], [BI['upperArm_' + side], (1 - e) * (s0 + (1 - s0) * 0.4)], [BI['forearm_' + side], e]].filter(q => q[1] > 1e-4); },
        (t) => (sleeve < 0 ? 0 : (t - sS) / (1 - sS) < sleeve * (sleeve >= 1 ? 1.01 : 1) ? 1 : 0), 16, false, false, new THREE.Vector3(0, 0, 1));
    }
    // pernas
    const pantsLen = of.pantsStyle === 'shorts' ? 0.42 : of.pantsStyle === 'skirt' ? 0.0 : 1.01;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1, hp = J['thigh_' + side], kn = J['shin_' + side], an = J['foot_' + side];
      const pts = [new THREE.Vector3(hp.x * 0.9, hp.y + 0.045 * H, hp.z), hp.clone(), kn.clone(), an.clone()];
      const L0 = pts[0].distanceTo(pts[1]), L1 = pts[1].distanceTo(pts[2]), L2 = pts[2].distanceTo(pts[3]), T = L0 + L1 + L2, sK = (L0 + L1) / T, sH = L0 / T;
      const m = 1 + build * 0.12 + muscle * 0.1 + (f ? 0.06 : 0);
      SB.loft(pts, 32, (t) => { let r1, r2, ox = 0; if (t < sK) { const u = clamp01((t - sH * 0.2) / (sK - sH * 0.2)); r1 = lerp(0.056, 0.033, Math.pow(u, 1.2)); r2 = lerp(0.058, 0.035, u); ox = (1 - u) * 0.008 * sx; }
          else { const u = (t - sK) / (1 - sK); r1 = lerp(0.033, 0.02, u) + Math.sin(Math.min(1, u * 1.4) * PI) * 0.007; r2 = lerp(0.035, 0.021, u) + Math.sin(Math.min(1, u * 1.5) * PI) * 0.012 * (1 + muscle * 0.5); }
          return [r1 * H * m, r2 * H * m, ox * H, (t > sK ? -Math.sin(Math.min(1, (t - sK) / (1 - sK) * 1.5) * PI) * 0.006 : 0) * H]; },
        (t) => { const k = blend(t, sK, 0.035), h = blend(t, sH * 0.5, 0.06); return [[BI.hips, 1 - h], [BI['thigh_' + side], h * (1 - k)], [BI['shin_' + side], k]].filter(q => q[1] > 1e-4); },
        (t) => (t < (pantsLen >= 1 ? 1.01 : sH + (sK - sH) * pantsLen * 1.6) ? 2 : 0), 18, false, true, new THREE.Vector3(0, 0, 1));
    }
    const geo = SB.build(), mesh = new THREE.SkinnedMesh(geo, this.mats); mesh.name = 'corpo'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    mesh.add(bones.hips); mesh.bind(new THREE.Skeleton(BONES.map(b => bones[b]))); this.mesh = mesh;
    // ---------- partes rígidas presas aos ossos
    const attach = (boneName, obj, worldPos) => { const b = bones[boneName]; obj.position.copy(worldPos).sub(J[boneName]); b.add(obj); obj.traverse(q => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } }); return obj; };
    const skinM = this.mats[0];
    // cabeça
    const hw = (f ? 0.041 : 0.044) * H, hh = 0.064 * H, hd = 0.056 * H, hc = new THREE.Vector3(0, J.head.y + 0.056 * H, 0.008 * H);
    // tons do rosto como multiplicadores da pele (lábios mais rosados/escuros, bochecha corada, olheira sutil)
    const ratio = (c2, k) => { const t = skinCol.clone().lerp(new THREE.Color(c2), k); return new THREE.Color(t.r / Math.max(0.02, skinCol.r), t.g / Math.max(0.02, skinCol.g), t.b / Math.max(0.02, skinCol.b)); };
    const tint = alien ? null : { lip: ratio(f ? 0xa8424e : 0x8e4c4a, f ? 0.5 : 0.32), cheek: ratio(0xd0605a, 0.22), socket: ratio(0x3a2a2a, 0.25) };
    const head = new THREE.Group(); head.name = 'cabeca'; const hg = headGeo(f, o.seed ?? 7, tint, o.detail === 'low'), faceM = material('skin', { color: skinCol, vc: true }), hm = new THREE.Mesh(hg, faceM); hm.scale.set(hw, hh, hd); head.add(hm);
    const S = (x, y, z) => new THREE.Vector3(x * hw, y * hh, z * hd);
    // boca: fenda escura na linha dos lábios — abre ao falar (this.jaw)
    const mouthM = material('plastic', { color: 0x2a0e0e, vc: false, roughness: 0.9 });
    const mouth = new THREE.Mesh(blobby(1, 0.24, 0.05, 0.05), mouthM); mouth.position.copy(S(0, -0.588, 0.9)); mouth.scale.set(hw, hh * 0.12, hd); head.add(mouth); this.jaw = mouth; this._mouthY = mouth.position.y; this._mouthS = mouth.scale.y;
    // orelhas
    for (const sx of [-1, 1]) { const ear = new THREE.Mesh(blobby(1, 0.075, 0.3, 0.17), skinM); ear.position.copy(S(sx * 0.98, -0.08, -0.05)); ear.rotation.set(0, sx * 0.35, 0); ear.scale.multiplyScalar(hw); head.add(ear);
      const lobe = new THREE.Mesh(blobby(1, 0.05, 0.07, 0.07), skinM); lobe.position.copy(S(sx * 0.97, -0.08, -0.02)).add(new THREE.Vector3(0, -0.26 * hw, 0)); lobe.scale.multiplyScalar(hw); head.add(lobe); }
    // olhos (globo com íris), pálpebras e sobrancelhas
    const eyeR = 0.0074 * H, eyeMat = new THREE.MeshPhysicalNodeMaterial({ map: irisTexture(o.eyes ?? (r() < 0.6 ? '#4a2e18' : r.pick(['#3a6a8a', '#4a6a3a', '#6a5a3a']))), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0 });
    this.eyes = []; this.lids = [];
    for (const sx of [-1, 1]) {
      let zs = 0.72; { const hp = hg.attributes.position; let best = 1e9; for (let i = 0; i < hp.count; i++) { const dx = hp.getX(i) - sx * 0.34, dy = hp.getY(i) - 0.08; if (hp.getZ(i) > 0 && dx * dx + dy * dy < best) { best = dx * dx + dy * dy; zs = hp.getZ(i); } } }
      const ep = S(sx * 0.34, 0.08, zs).add(new THREE.Vector3(0, 0, -eyeR * 0.78)); // fundo na órbita: só a frente do globo aparece
      const eg = new THREE.SphereGeometry(eyeR, 20, 14); // pupila no polo +z (UV reprojetada abaixo)
      // UV esférica centrada na frente: reprojetar
      { const pp = eg.attributes.position, uv = eg.attributes.uv; for (let i = 0; i < pp.count; i++) { const v = new THREE.Vector3(pp.getX(i), pp.getY(i), pp.getZ(i)).normalize(); uv.setXY(i, 0.5 + v.x * 0.5 * (v.z > 0 ? 1 : 1.6), 0.5 + v.y * 0.5 * (v.z > 0 ? 1 : 1.6)); } }
      const eye = new THREE.Mesh(eg, eyeMat); eye.position.copy(ep); head.add(eye); this.eyes.push(eye);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(eyeR * 1.05, 24, 10, 0, TAU, 0, PI * 0.4), skinM); lid.position.copy(ep); lid.rotation.x = -0.38; head.add(lid); this.lids.push(lid);
      const low = new THREE.Mesh(new THREE.SphereGeometry(eyeR * 1.04, 24, 8, 0, TAU, PI * 0.76, PI * 0.24), skinM); low.position.copy(ep); head.add(low);
      const brow = new THREE.Mesh(blobby(1, 0.21, 0.035, 0.06), (this._browM ||= material('hair', { color: hairCol.clone().multiplyScalar(0.8), vc: false }))); brow.position.copy(S(sx * 0.36, 0.3, 0.86)); brow.rotation.z = sx * (f ? -0.12 : -0.05); brow.scale.multiplyScalar(hw); head.add(brow);
    }
    // cabelo
    const hairStyle = (o.hair && o.hair.style) || (f ? 'long' : 'short'), hairM = material('hair', { color: hairCol, vc: false, side: 'double' });
    const sphere = hg, hairAdd = (g, pos = [0, 0, 0], sc = [1, 1, 1]) => { const m = new THREE.Mesh(g, hairM); m.position.copy(S(...pos)); m.scale.set(hw * sc[0], hh * sc[1], hd * sc[2]); head.add(m); return m; };
    const lineY = (x, z, front = 0.42, back = -0.55, side = 0.0) => lerp(lerp(back, side, ss(-0.9, 0.2, z)), front, ss(0.35, 0.95, z)) + (z > 0.5 ? Math.abs(x) * 0.25 : 0);
    const line = (x, y, z, front, back, side) => y > lineY(x, z, front, back, side);
    if (hairStyle !== 'bald') {
      const off0 = hairStyle === 'buzz' ? 1.02 : hairStyle === 'curly' ? 1.1 : 1.055, off = (x, y, z) => off0 + (hairStyle === 'buzz' ? 0 : Math.max(0, y) * 0.07 + Math.max(0, -z) * 0.02);
      // borda suave: a casca começa um pouco abaixo da linha do cabelo, colada na pele, e ganha volume acima dela (sem serrilhado)
      const fr = hairStyle === 'buzz' ? 0.5 : 0.38, edge = (x, y, z) => ss(-0.05, 0.16, y - lineY(x, z, fr));
      hairAdd(shellFrom(sphere, (x, y, z) => y - (lineY(x, z, fr) - 0.05), (x, y, z) => 1.006 + (off(x, y, z) - 1.006) * edge(x, y, z), hairStyle === 'curly' ? 0.05 : 0, o.seed ?? 1));
      if (hairStyle === 'long') { const back = shellFrom(sphere, (x, y, z) => z < 0.25 && y < 0.6, 1.0); hairAdd(back, [0, -0.75, -0.18], [1.08, 1.5, 0.75]); }
      if (hairStyle === 'bun') hairAdd(new THREE.SphereGeometry(1, 20, 14), [0, 0.55, -0.75], [0.33, 0.33, 0.33]);
      if (hairStyle === 'ponytail') { const pt = loftGeo([[0, 0.25, -1.0], [0, -0.2, -1.25], [0, -0.9, -1.2], [0, -1.5, -1.05]], (t) => [0.14 * (1 - t * 0.6), 0.12 * (1 - t * 0.6)], 12); hairAdd(pt); hairAdd(new THREE.TorusGeometry(0.12, 0.04, 8, 16), [0, 0.22, -1.02], [1, 1, 1]).rotation.x = PI / 2.6; }
    }
    if (o.beard) { // barba recortada por campo: costeletas → bochechas → abaixo do nariz; boca e nariz livres; borda lisa
      const kind = o.beard, mouthOut = (x, y) => Math.sqrt((x / 0.3) ** 2 + ((y + 0.6) / 0.11) ** 2) - 1;
      const cheekLine = x => lerp(-0.47, kind === 'stubble' ? -0.1 : -0.02, ss(0.12, 0.75, Math.abs(x))); // altura da borda superior
      const field = kind === 'goatee' ? (x, y, z) => Math.min(0.3 - Math.abs(x), -0.5 - y, z - 0.45, mouthOut(x, y) * 0.3)
        : (x, y, z) => Math.min(cheekLine(x) - y, z + 0.3, kind === 'stubble' ? 1 : mouthOut(x, y) * 0.25);
      const bm = kind === 'stubble' ? material('hair', { color: hairCol, vc: false, opacity: 0.38, transparent: true, depthWrite: false, roughness: 0.9 }) : material('hair', { color: hairCol, vc: false, roughness: 0.85 });
      const thick = kind === 'stubble' ? 1.006 : 1.045, off = (x, y, z) => 1.004 + (thick - 1.004) * ss(0, 0.1, field(x, y, z));
      const m = new THREE.Mesh(shellFrom(sphere, field, off, kind === 'full' ? 0.012 : 0), bm); m.scale.set(hw, hh, hd); head.add(m); }
    attach('head', head, hc); this.head = head;
    // gola, cinto, busto, saia
    if (of.shirtStyle !== 'none') { const col = new THREE.Mesh(new THREE.TorusGeometry(0.034 * H, 0.006 * H, 8, 24), this.mats[1]); col.rotation.x = PI / 2 + 0.25; attach('chest', col, new THREE.Vector3(0, J.neck.y - 0.003 * H, -0.004 * H)); }
    if (of.pantsStyle !== 'skirt') { const belt = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 6, 32), material('leather', { color: 0x2a1a12, vc: false })); belt.scale.set((f ? 0.084 : 0.093) * H, (f ? 0.067 : 0.073) * H, 0.08 * H); belt.rotation.x = PI / 2; attach('hips', belt, new THREE.Vector3(0, waistY * H + 0.004 * H, 0.0)); }
    if (of.pantsStyle === 'skirt') { const sk = new THREE.Mesh(new THREE.CylinderGeometry(0.098 * H, 0.15 * H, 0.27 * H, 28, 3, true), this.mats[2]); sk.material = material('fabric', { color: color(of.pants), vc: false, side: 'double' }); attach('hips', sk, new THREE.Vector3(0, waistY * H - 0.13 * H, 0)); }
    // mãos com dedos
    for (const side of ['L', 'R']) attach('hand_' + side, this._hand(side === 'L' ? 1 : -1, H, skinM, f), J['hand_' + side]);
    // sapatos
    const shoeM = material('leather', { color: color(of.shoes), vc: false, roughness: 0.45 }), soleM = material('rubber', { color: 0x2a2624, vc: false });
    for (const side of ['L', 'R']) {
      const g = new THREE.Group(), sl = 0.152 * H, sw = 0.055 * H, shh = 0.05 * H;
      const up = new THREE.Mesh(roundedBox(sw, shh, sl, Math.min(sw, shh) * 0.45, 3), shoeM); up.position.set(0, shh / 2 + 0.008 * H, sl * 0.33 - 0.03 * H); g.add(up);
      const toe = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), shoeM); toe.scale.set(sw * 0.52, shh * 0.5, sl * 0.22); toe.position.set(0, shh * 0.5, sl * 0.72 - 0.03 * H); g.add(toe);
      const sole = new THREE.Mesh(roundedBox(sw * 1.06, 0.012 * H, sl * 1.04, 0.004 * H, 2), soleM); sole.position.set(0, 0.006 * H, sl * 0.36 - 0.03 * H); g.add(sole);
      if (of.pantsStyle !== 'long') { const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.022 * H, 0.024 * H, 0.05 * H, 14), material('fabric', { color: 0xf0f0ee, vc: false })); sock.position.set(0, 0.06 * H, -0.004 * H); g.add(sock); }
      attach('foot_' + side, g, new THREE.Vector3(J['foot_' + side].x, 0, J['foot_' + side].z));
    }
    // ---------- espécie alienígena: cabeça grande, olhos negros amendoados, sem nariz/orelhas/cabelo, antenas
    if (alien) {
      const keepA = new Set([hm, this.jaw, ...this.lids]); for (const c of [...head.children]) if (!keepA.has(c)) head.remove(c); for (const l of this.lids) l.visible = false; this.jaw.scale.multiplyScalar(0.6);
      const hs = o.headScale ?? 1.45; head.scale.setScalar(hs); head.position.y += (hs - 1) * hh * 0.9; hm.scale.set(hw * 1.05, hh * 1.08, hd);
      const es = o.eyeScale ?? 1.6, em = material('glass', { color: color(o.eyeColor ?? '#050508'), vc: false, roughness: 0.05, metalness: 0.2, opacity: 1, transparent: false });
      for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), em); e.scale.set(hw * 0.3 * es, hh * 0.16 * es, hd * 0.12); e.position.copy(S(sx * 0.38, 0.0, 0.8)); e.rotation.set(0, sx * 0.45, sx * -0.45); head.add(e); this.eyes.push(e); }
      const n = o.antennae ?? 2; if (n) { const am = skinM, gm = glowMaterial(o.antennaColor ?? 0x9aff6a, 3); for (let i = 0; i < n; i++) { const sx = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2; const pts = [[sx * 0.25 * hw, 0.85 * hh, 0], [sx * 0.45 * hw, 1.5 * hh, -0.1 * hd], [sx * 0.7 * hw, 2.1 * hh, 0.05 * hd]]; head.add(new THREE.Mesh(loftGeo(pts, t => [0.05 * hw * (1 - t * 0.5), 0.05 * hw * (1 - t * 0.5)], 8), am)); const b = new THREE.Mesh(new THREE.SphereGeometry(0.12 * hw, 12, 8), gm); b.position.set(...pts[2]); head.add(b); } }
    }
    // ---------- acessórios: chapéu/boné, óculos, mochila
    if (o.hat) {
      const kind = o.hat === true ? 'cap' : o.hat.style || o.hat, hc2 = color(o.hat.color ?? o.hatColor ?? ({ cap: 0xb02020, beanie: 0x2a3a5a, tophat: 0x151515, helmet: 0xe8e4da, cowboy: 0x7a5232 }[kind] ?? 0x333333)), hmM = material(kind === 'helmet' ? 'plastic' : kind === 'cowboy' ? 'leather' : 'fabric', { color: hc2, vc: false, side: 'double' });
      const dome = (a, sc, y = 0.1) => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, TAU, 0, PI * a), hmM); m.scale.set(hw * sc, hh * sc * 0.95, hd * sc); m.position.copy(S(0, y, -0.03)); head.add(m); return m; };
      if (kind === 'cap') { dome(0.5, 1.1, 0.12); const v = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.04, 32, 1, false, -PI * 0.33, PI * 0.66), hmM); v.scale.set(hw * 0.95, hh * 0.25, hd * 1.15); v.position.copy(S(0, 0.16, 0.38)); v.rotation.x = 0.12; head.add(v); const bt = new THREE.Mesh(new THREE.SphereGeometry(0.06 * hw, 8, 6), hmM); bt.position.copy(S(0, 1.15, -0.03)); head.add(bt); }
      else if (kind === 'beanie') { dome(0.56, 1.1, 0.02); const rib = new THREE.Mesh(new THREE.TorusGeometry(1, 0.09, 8, 36), hmM); rib.scale.set(hw * 1.08, hd * 1.1, hh); rib.rotation.x = PI / 2; rib.position.copy(S(0, 0.05, -0.03)); head.add(rib); }
      else if (kind === 'tophat') { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.82, 1, 32), hmM); c.scale.set(hw, hh * 1.25, hd); c.position.copy(S(0, 1.15, -0.05)); head.add(c); const b = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.04, 36), hmM); b.scale.set(hw, hh, hd); b.position.copy(S(0, 0.55, -0.05)); head.add(b); }
      else if (kind === 'helmet') { dome(0.58, 1.2, 0.0); const vz = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 12, -PI * 0.3, PI * 0.6, PI * 0.3, PI * 0.25), material('tintGlass', { vc: false, side: 'double' })); vz.scale.set(hw * 1.24, hh * 1.2, hd * 1.24); vz.position.copy(S(0, 0.0, -0.03)); head.add(vz); }
      else if (kind === 'cowboy') { dome(0.5, 1.08, 0.2); const b = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.28, 8, 36), hmM); b.scale.set(hw, hd * 1.1, hh * 0.12); b.rotation.x = PI / 2; b.position.copy(S(0, 0.32, -0.03)); head.add(b); const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 32), material('leather', { color: 0x2a1a10, vc: false })); band.scale.set(hw * 1.06, hd * 1.07, hh); band.rotation.x = PI / 2; band.position.copy(S(0, 0.36, -0.03)); head.add(band); }
    }
    if (o.glasses) { const kind = o.glasses === true ? 'round' : o.glasses, fm = material(kind === 'sun' ? 'plastic' : 'metal', { color: kind === 'sun' ? 0x111111 : 0x2a2a2a, vc: false }), lm = material(kind === 'sun' ? 'tintGlass' : 'glass', { vc: false, color: kind === 'sun' ? 0x101010 : 0xffffff });
      for (const sx of [-1, 1]) { const fr = new THREE.Mesh(kind === 'square' ? new THREE.TorusGeometry(1, 0.08, 6, 4) : new THREE.TorusGeometry(1, 0.08, 6, 24), fm); fr.scale.set(hw * 0.22, hh * 0.15, hw * 0.22); if (kind === 'square') fr.rotation.z = PI / 4; fr.position.copy(S(sx * 0.35, 0.08, 1.02)); head.add(fr);
        const le = new THREE.Mesh(new THREE.CircleGeometry(1, 24), lm); le.scale.set(hw * 0.21, hh * 0.14, 1); le.position.copy(S(sx * 0.35, 0.08, 1.015)); head.add(le);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012 * hw, 0.03 * hw, hd * 0.95), fm); arm.position.copy(S(sx * 0.96, 0.1, 0.5)); head.add(arm); }
      const br2 = new THREE.Mesh(new THREE.BoxGeometry(hw * 0.2, 0.025 * hw, 0.02 * hw), fm); br2.position.copy(S(0, 0.14, 1.03)); head.add(br2); }
    if (o.backpack) { const bc = color(o.backpack === true ? 0x3a4a2a : o.backpack), bm = material('fabric', { color: bc, vc: false }), bp = new THREE.Group();
      const body = new THREE.Mesh(roundedBox(0.17 * H, 0.22 * H, 0.08 * H, 0.025 * H, 3), bm); bp.add(body); const pk = new THREE.Mesh(roundedBox(0.13 * H, 0.08 * H, 0.04 * H, 0.015 * H, 2), bm); pk.position.set(0, -0.05 * H, 0.05 * H); bp.add(pk);
      attach('chest', bp, new THREE.Vector3(0, J.chest.y + 0.0 * H, -0.12 * H)); }
    // ---------- funde as peças rígidas por material (menos draw calls); olhos, pálpebras e mandíbula continuam soltos
    const keep = new Set([...this.eyes, ...this.lids, this.jaw]);
    if (!globalThis.NEXO_NOMERGE) mergeRigid(head, keep); if (!globalThis.NEXO_NOMERGE) for (const sd of ['L', 'R']) { for (const c of [...bones['hand_' + sd].children, ...bones['foot_' + sd].children]) if (c.isGroup) mergeRigid(c, keep); }
    // ---------- raiz
    this.root = new THREE.Group(); this.root.name = o.name || 'personagem'; this.root.add(mesh); this.root.userData.character = this;
    this.rest = {}; for (const b of BONES) this.rest[b] = bones[b].position.clone();
    this.speed = 0; this.phase = 0; this.time = r() * 10; this.action = null; this.actionT = 0; this.blinkT = 2 + r() * 3; this.look = null; this.lookYaw = 0; this.lookPitch = 0; this.grounded = true; this.vy = 0; this.talking = 0;
    this.extra = {}; this.r = r;
    // celular (DETAIL.geo < 1) ou params.bake: o personagem inteiro vira UMA malha com pele — ~22 draws → 1
    if (o.bake ?? (DETAIL.geo < 1 && (o.detail === 'low' || o.zombie))) bakeSingle(this, mesh);
    this.update(0);
  }
  _hand(sx, H, skinM, f) {
    const g = new THREE.Group(), k = (f ? 0.9 : 1) * 1.12, pw = 0.046 * H * k, pl = 0.054 * H * k, pt = 0.016 * H * k;
    const palm = new THREE.Mesh(roundedBox(pt, pl, pw, pt * 0.45, 2), skinM); palm.position.set(-sx * 0.002 * H, -pl / 2 - 0.006 * H, 0.004 * H); g.add(palm);
    const fingers = [[0.017, 0.03, 0.026], [0.006, 0.034, 0.03], [-0.005, 0.032, 0.028], [-0.015, 0.026, 0.022]];
    for (const [z, l1, l2] of fingers) {
      const z0 = z * H * k, y0 = -pl - 0.004 * H, L = (l1 + l2) * 0.5 * H * k * 1.25;
      const pts = [[-sx * 0.0015 * H, y0 + 0.006 * H, z0], [-sx * 0.002 * H, y0 - L * 0.45, z0 + 0.002 * H], [-sx * 0.006 * H, y0 - L * 0.85, z0 + 0.004 * H], [-sx * 0.011 * H, y0 - L, z0 + 0.004 * H]];
      g.add(new THREE.Mesh(loftGeo(pts, t => [0.0052 * H * k * (1 - t * 0.25), 0.0058 * H * k * (1 - t * 0.2)], 10), skinM));
    }
    const tp = [[-sx * 0.0, -0.012 * H, 0.02 * H * k], [-sx * 0.012 * H, -0.03 * H, 0.03 * H * k], [-sx * 0.018 * H, -0.047 * H, 0.032 * H * k]];
    g.add(new THREE.Mesh(loftGeo(tp, t => [0.0068 * H * k * (1 - t * 0.2), 0.0062 * H * k], 10), skinM));
    return g;
  }
  /** ações: 'wave' (acenar), 'sit' (sentar), 'jump', 'talk', 'point', 'idle' (cancela). dur em segundos (0 = mantém) */
  play(name, dur) { if (name === 'idle' || !name) { this.action = null; return this; } this.action = name; this.actionT = 0; this.actionDur = dur ?? ({ wave: 2.4, jump: 0.9, point: 2, talk: 3, openDoor: 0.95, abrirPorta: 0.95, pickup: 0.8, pegar: 0.8, throw: 0.75, arremessar: 0.75, exitCar: 1.0, sair: 1.0 }[name] || 0); if (name === 'jump' && this.grounded) { this.vy = 4.2; this.grounded = false; } return this; }
  lookAt(target) { this.look = target ? (target.isVector3 ? target : new THREE.Vector3(...target)) : null; return this; }
  say(seconds = 2) { this.talking = seconds; return this; }
  /** pose manual: { upperArm_L:[x,y,z] graus, ... } aplicada por cima da animação */
  pose(p) { this.extra = {}; for (const [k, v] of Object.entries(p || {})) this.extra[k] = new THREE.Euler(deg(v[0]), deg(v[1]), deg(v[2]), 'XYZ'); return this; }
  /** LOD: 0 = completo · 1 = sem peças pequenas (olhos, pálpebras, sobrancelhas, orelhas, boca, cinto, solas…) — de longe ocupam
   *  menos de um pixel e cada uma é um draw call. O motor escolhe pela distância à câmera (game.lodDistance, padrão 16 m). */
  lod(level) { if (this.baked || level === this._lod) return; this._lod = level;
    if (!this._small) { this._small = []; const H = this.height || 1.7, box = new THREE.Box3(), sz = new THREE.Vector3(); this.root.updateMatrixWorld(true);
      this.root.traverse(o => { if (!o.isMesh || o.isSkinnedMesh || o.name === 'rigido' || o.userData.lodKeep) return; box.setFromObject(o).getSize(sz); if (Math.max(sz.x, sz.y, sz.z) < 0.09 * H) this._small.push(o); }); }
    for (const o of this._small) o.visible = level === 0; return this; }
  update(dt) {
    const B = this.bones, H = this.height, t = (this.time += dt), sp = this.speed;
    for (const b of BONES) { B[b].quaternion.identity(); B[b].position.copy(this.rest[b]); }
    const walk = clamp01(sp / 1.3), run = clamp01((sp - 2.2) / 2.2), stride = lerp(1.35, 2.6, run) * H / 1.75;
    this.phase = (this.phase + dt * sp / stride * TAU) % TAU; const p = this.phase;
    const AL = lerp(0.48, 0.85, run) * walk, AK = lerp(0.75, 1.5, run) * walk, AA = lerp(0.42, 0.9, run) * walk;
    const R = (b, x, y, z) => { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ')); B[b].quaternion.multiply(q); };
    // respiração e oscilação parada
    const br = Math.sin(t * 1.7) * (1 - walk), idleSway = Math.sin(t * 0.43) * (1 - walk);
    R('chest', -br * 0.015, 0, 0); R('spine', 0, idleSway * 0.02, idleSway * 0.01); R('neck', br * 0.01, Math.sin(t * 0.31) * 0.05 * (1 - walk), 0);
    // braços relaxados (de A para perto do corpo)
    const down = 0.06 - run * 0.04; R('upperArm_L', 0, 0, -down); R('upperArm_R', 0, 0, down); R('forearm_L', -0.12 - run * 1.1, 0, 0); R('forearm_R', -0.12 - run * 1.1, 0, 0);
    // caminhada / corrida
    if (walk > 0.001) {
      for (const [s, ph] of [['L', p], ['R', p + PI]]) {
        const sw = -Math.sin(ph) * AL, kb = (0.08 + Math.max(0, Math.cos(ph)) * AK * 0.85 + Math.max(0, -Math.sin(ph)) * AK * 0.15) * walk;
        R('thigh_' + s, sw, 0, 0); R('shin_' + s, kb, 0, 0); R('foot_' + s, -(sw + kb) * 0.55 + Math.max(0, Math.sin(ph)) * 0.25 * walk, 0, 0);
        R('upperArm_' + s, Math.sin(ph) * AA, 0, 0); R('forearm_' + s, -Math.max(0, -Math.sin(ph)) * AA * 0.6, 0, 0);
      }
      B.hips.position.y -= Math.abs(Math.cos(p)) * 0.025 * walk * (1 + run) * H / 1.75 - 0.012 * walk;
      R('hips', 0.04 * run, Math.sin(p) * 0.09 * walk, Math.cos(p) * 0.04 * walk); R('chest', 0.12 * run, -Math.sin(p) * 0.12 * walk, -Math.cos(p) * 0.03 * walk); R('spine', 0.06 * run, 0, 0);
    }
    // andar de zumbi: braços para a frente, cabeça caída, manca
    if (this.style === 'zombie' && !this.action) { const sw = Math.sin(t * 1.3) * 0.08, lim = Math.sin(p) * 0.06 * walk;
      R('upperArm_L', -1.3 + sw, 0, -0.12); R('upperArm_R', -1.2 - sw, 0, 0.1); R('forearm_L', -0.25, 0, 0); R('forearm_R', -0.4, 0, 0); R('hand_L', 0.3, 0, 0); R('hand_R', 0.2, 0, 0);
      R('spine', 0.18, 0, 0.05); R('neck', 0.3, 0.1, 0.22); R('head', 0.1, 0, 0.12); R('hips', 0, 0, lim); B.hips.position.y -= Math.max(0, Math.sin(p)) * 0.02 * walk; }
    // ações
    if (this.action) {
      this.actionT += dt; const a = this.action, at = this.actionT, k = clamp01(at * 4) * (this.actionDur ? clamp01((this.actionDur - at) * 4) : 1);
      if (a === 'wave') { R('upperArm_R', -0.2 * k, 0, -2.5 * k); R('forearm_R', -0.3 * k, 0, Math.sin(at * 9) * 0.45 * k - 0.4 * k); R('hand_R', 0, 0, 0); R('neck', 0, -0.15 * k, 0); }
      else if (a === 'point') { R('upperArm_R', -1.45 * k, 0, -0.1 * k); R('forearm_R', -0.1 * k, 0, 0); }
      else if (a === 'sit') { const sk = clamp01(at * 2.5); B.hips.position.y -= 0.235 * H * sk; for (const s of ['L', 'R']) { R('thigh_' + s, -1.5 * sk, 0, 0); R('shin_' + s, 1.5 * sk, 0, 0); R('forearm_' + s, -0.7 * sk, 0, 0); R('upperArm_' + s, -0.25 * sk, 0, 0); } }
      else if (a === 'talk') { this.talking = Math.max(this.talking, 0.2); R('upperArm_R', -0.35 * k, 0, -0.2 * k); R('forearm_R', -0.9 * k + Math.sin(at * 3) * 0.2 * k, 0, 0); R('hand_R', 0, Math.sin(at * 4) * 0.3 * k, 0); }
      else if (a === 'drive' || a === 'dirigir' || a === 'sitCar') this._seat(R, 1, true);
      else if (a === 'enterCar' || a === 'entrar') { const e = ss(0, 1, at / 1.1); this._seat(R, e, e > 0.8); R('spine', 0.35 * Math.sin(e * PI), 0, 0); R('neck', -0.2 * Math.sin(e * PI), 0, 0); }
      else if (a === 'exitCar' || a === 'sair') { const e = 1 - ss(0, 1, at / 1.0); this._seat(R, e, false); R('spine', 0.35 * Math.sin(e * PI), 0, 0); }
      else if (a === 'openDoor' || a === 'abrirPorta') { const u = clamp01(at / 0.9), reach = Math.sin(Math.min(1, u * 1.8) * PI * 0.5), pull = ss(0.45, 1, u), sd = this.doorSide ?? 1, arm = sd > 0 ? 'L' : 'R';
        R('upperArm_' + arm, -1.15 * reach + 0.35 * pull, 0, -sd * (0.15 * reach + 0.55 * pull)); R('forearm_' + arm, -0.45 * reach - 0.3 * pull, 0, 0); R('hand_' + arm, 0, 0, sd * 0.4 * reach); R('chest', 0, sd * 0.3 * pull, 0); R('spine', 0.12 * reach, 0, 0); }
      else if (a === 'pickup' || a === 'pegar') { const u = clamp01(at / 0.8), d = Math.sin(u * PI); B.hips.position.y -= 0.235 * H * d; R('hips', 0.25 * d, 0, 0); R('spine', 0.45 * d, 0, 0); R('chest', 0.3 * d, 0, 0); R('neck', -0.45 * d, 0, 0);
        for (const sd of ['L', 'R']) { R('thigh_' + sd, -1.7 * d, 0, (sd === 'L' ? 0.12 : -0.12) * d); R('shin_' + sd, 1.95 * d, 0, 0); R('foot_' + sd, -0.5 * d, 0, 0); R('upperArm_' + sd, -0.9 * d, 0, (sd === 'L' ? 0.1 : -0.1) * d); R('forearm_' + sd, -0.25 * d, 0, 0); } }
      else if (a === 'carry' || a === 'segurar') { for (const [sd, sx] of [['L', 1], ['R', -1]]) { R('upperArm_' + sd, -0.75 * k, 0, sx * 0.28 * k); R('forearm_' + sd, -1.15 * k, 0, 0); R('hand_' + sd, 0, 0, -sx * 0.5 * k); } R('chest', -0.06 * k, 0, 0); }
      else if (a === 'fly' || a === 'voar') { R('upperArm_L', -2.85 * k, 0, 0.18 * k); R('upperArm_R', -2.85 * k, 0, -0.18 * k); R('forearm_L', -0.1 * k, 0, 0); R('forearm_R', -0.1 * k, 0, 0); R('neck', -0.55 * k, 0, 0); R('head', -0.35 * k, 0, 0);
        for (const [sd, ph] of [['L', 0], ['R', 1.7]]) { R('thigh_' + sd, (0.1 + Math.sin(t * 2.6 + ph) * 0.06) * k, 0, 0); R('shin_' + sd, (0.2 + Math.sin(t * 2.6 + ph) * 0.08) * k, 0, 0); R('foot_' + sd, 0.7 * k, 0, 0); } }
      else if (a === 'throw' || a === 'arremessar') { const u = clamp01(at / 0.7), back = ss(0, 0.35, u) * (1 - ss(0.35, 0.6, u)), fwd = ss(0.35, 0.6, u) * (1 - ss(0.75, 1, u)); R('upperArm_R', -2.4 * back - 1.3 * fwd, 0, -0.3 * back); R('forearm_R', -1.2 * back - 0.2 * fwd, 0, 0); R('chest', 0, 0.45 * back - 0.4 * fwd, 0); R('spine', 0.25 * fwd, 0, 0); }
      else if (a === 'attack' || a === 'atacar') { const u = clamp01(at / 0.7), up = ss(0, 0.35, u) * (1 - ss(0.35, 0.6, u)), dn = ss(0.35, 0.55, u) * (1 - ss(0.8, 1, u));
        for (const [sd, sx] of [['L', 1], ['R', -1]]) { R('upperArm_' + sd, -1.3 - 1.0 * up + 0.4 * dn, 0, sx * -0.15 * up); R('forearm_' + sd, -0.9 * up - 0.1 * dn, 0, 0); } R('spine', 0.1 + 0.3 * dn, 0, 0); R('chest', -0.15 * up + 0.2 * dn, 0, 0); R('neck', 0.2, 0, 0); }
      else if (a === 'die' || a === 'morrer') { const u = clamp01(at / 0.95), e = u * u * (3 - 2 * u); B.hips.position.y -= (this.rest.hips.y - 0.12 * H) * e; R('hips', -1.5 * e, 0, 0.15 * e);
        R('thigh_L', 0.25 * e, 0, 0.1 * e); R('thigh_R', 0.1 * e, 0, -0.15 * e); R('shin_L', 0.5 * e, 0, 0); R('upperArm_L', -0.4 * e, 0, 0.9 * e); R('upperArm_R', -0.2 * e, 0, -1.1 * e); R('neck', -0.3 * e, 0.4 * e, 0); }
      else if (this.clips && this.clips[a]) { const c = this.clips[a]; this._applyClip(c, at, clamp01(at * 6), (b, x, y, z) => B[b] && R(b, x, y, z)); if (!c.loop && at > c.dur) this.action = null; }
      if (this.actionDur && at > this.actionDur) this.action = null;
    }
    if (!this.grounded) { const tuck = clamp01(1 - Math.abs(this.vy) / 4.5) * 0.6 + 0.2; for (const s of ['L', 'R']) { R('thigh_' + s, -0.5 * tuck, 0, 0); R('shin_' + s, 0.9 * tuck, 0, 0); } R('upperArm_L', -0.4, 0, -0.5); R('upperArm_R', -0.4, 0, 0.5); }
    // olhar (cabeça + pescoço) com limites
    if (this.look) { const hp = new THREE.Vector3(); this.head.getWorldPosition(hp); const loc = this.root.worldToLocal(this.look.clone()), hl = this.root.worldToLocal(hp.clone()), d = loc.sub(hl);
      const yaw = clamp(Math.atan2(d.x, d.z), -1.1, 1.1), pitch = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.6, 0.5); this.lookYaw = damp(this.lookYaw, yaw, 6, dt || 1); this.lookPitch = damp(this.lookPitch, pitch, 6, dt || 1); }
    else { this.lookYaw = damp(this.lookYaw, 0, 3, dt || 1); this.lookPitch = damp(this.lookPitch, 0, 3, dt || 1); }
    R('neck', this.lookPitch * 0.4, this.lookYaw * 0.4, 0); R('head', this.lookPitch * 0.6, this.lookYaw * 0.6, 0);
    // piscar e falar
    this.blinkT -= dt; const blink = this.blinkT < 0.12 && this.blinkT > 0 ? 1 : 0; if (this.blinkT < 0) this.blinkT = 2 + this.r() * 4;
    for (const l of this.lids) l.rotation.x = blink ? 1.3 : -0.38;
    if (this.talking > 0) { this.talking -= dt; const op = Math.abs(Math.sin(t * 14)); this.jaw.scale.y = this._mouthS * (1 + op * 5); this.jaw.position.y = this._mouthY - op * 0.004 * H; } else { this.jaw.scale.y = this._mouthS; this.jaw.position.y = this._mouthY; }
    for (const [k, e] of Object.entries(this.extra)) if (B[k]) B[k].quaternion.multiply(new THREE.Quaternion().setFromEuler(e));
  }
  /** pose sentada (e = 0..1); `hands` põe as mãos no volante (this.steer de −1 a 1 gira os braços) */
  _seat(R, e, hands) { const B = this.bones, H = this.height; B.hips.position.y -= (this.rest.hips.y - 0.075 * H) * e; R('hips', 0.32 * e, 0, 0); R('spine', 0.04 * e, 0, 0); R('neck', -0.2 * e, 0, 0); R('head', -0.12 * e, 0, 0);
    for (const [sd, sx] of [['L', 1], ['R', -1]]) { R('thigh_' + sd, -1.7 * e, 0, sx * 0.07 * e); R('shin_' + sd, 1.05 * e, 0, 0); R('foot_' + sd, -0.15 * e, 0, 0);
      if (hands) { const st = (this.steer || 0) * sx; R('upperArm_' + sd, -0.95 * e + st * 0.18, 0, -sx * 0.16 * e); R('forearm_' + sd, -0.62 * e - st * 0.12, 0, 0); R('hand_' + sd, 0, 0, -sx * 0.3 * e); }
      else { R('upperArm_' + sd, -0.25 * e, 0, 0); R('forearm_' + sd, -0.7 * e, 0, 0); } } }
  /** veste/prende qualquer objeto (Shape do F/G ou Object3D) a um osso: wear(G.rifle(), 'hand_R', [0,-0.05,0.02], [0,0,90]) */
  wear(obj, bone = 'head', offset = [0, 0, 0], rot = [0, 0, 0], scale = 1) { const o3 = obj && obj.mesh && !obj.isObject3D ? obj.mesh() : obj; o3.position.set(...offset); o3.rotation.set(deg(rot[0]), deg(rot[1]), deg(rot[2]), 'YXZ'); o3.scale.setScalar(scale); o3.traverse(m => { if (m.isMesh) { m.castShadow = true; m.userData.noCollide = true; } }); this.bones[bone].add(o3); (this.worn = this.worn || []).push(o3); return o3; }
  /** animação por quadros-chave nos ossos: clip('danca', [{ t:0, upperArm_L:[0,0,-80] }, { t:0.5, upperArm_L:[0,0,-20] }], { loop:true }) e depois play('danca') */
  clip(name, keys, o = {}) { (this.clips = this.clips || {})[name] = { keys: keys.slice().sort((a, b) => a.t - b.t), loop: o.loop ?? true, dur: keys.reduce((m, k) => Math.max(m, k.t), 0) }; return this; }
  _applyClip(c, at, k, R) { const T = c.loop && c.dur ? at % c.dur : Math.min(at, c.dur), K = c.keys; let i = 0; while (i < K.length - 1 && K[i + 1].t <= T) i++; const a = K[i], b = K[Math.min(K.length - 1, i + 1)], u = b.t > a.t ? (T - a.t) / (b.t - a.t) : 0, e = u * u * (3 - 2 * u);
    const names = new Set([...Object.keys(a), ...Object.keys(b)]); names.delete('t'); for (const n of names) { const va = a[n] || [0, 0, 0], vb = b[n] || va; if (n === 'hips_y') { this.bones.hips.position.y += lerp(+va, +vb, e) * k; continue; } R(n, deg(lerp(va[0], vb[0], e)) * k, deg(lerp(va[1], vb[1], e)) * k, deg(lerp(va[2], vb[2], e)) * k); } }
  /** soquetes do esqueleto: posição de mundo de um osso (para segurar objetos: mão, cabeça) */
  bonePosition(name, target = new THREE.Vector3()) { return this.bones[name].getWorldPosition(target); }
  /** prende um objeto a um osso (ex.: arma na mão) */
  hold(name, obj, offset = [0, 0, 0]) { this.bones[name].add(obj); obj.position.set(...offset); return obj; }
}
/** Funde corpo + cabeça + roupas + acessórios numa só SkinnedMesh: cor do material vira cor por vértice, peças rígidas ficam
 *  presas ao osso mais próximo com peso 1 (p = bind⁻¹ · (osso·inv)⁻¹ · W · v, vale em qualquer pose). Transparentes (córnea) saem.
 *  Custo: perde texturas finas e piscar/olhar dos olhos — de longe e em tela pequena não se nota; em troca ~20x menos draw calls. */
let BAKED_MAT = null;
function bakeSingle(ch, mesh) {
  ch.root.updateMatrixWorld(true); mesh.skeleton.update();
  const bones = mesh.skeleton.bones, bi = new Map(bones.map((b, i) => [b, i])), parts = [];
  const X = new THREE.Matrix4(), M = new THREE.Matrix4(), N = new THREE.Matrix3(), bindInv = mesh.bindMatrix.clone().invert(), c = new THREE.Color();
  const push = (g, mats, bone, mtx) => {
    g = g.index ? g.toNonIndexed() : g.clone(); const n = g.attributes.position.count, col = new Float32Array(n * 3), vc = g.attributes.color;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const gr of groups) { const m = Array.isArray(mats) ? mats[gr.materialIndex] : mats; if (!m || m.transparent) { for (let i = gr.start; i < gr.start + gr.count; i++) col[i * 3] = -1; continue; }
      c.copy(m.color || c.setRGB(0.5, 0.5, 0.5));
      for (let i = gr.start; i < Math.min(n, gr.start + gr.count); i++) { let r = c.r, gg = c.g, b = c.b; if (vc && m.vertexColors) { r *= vc.getX(i); gg *= vc.getY(i); b *= vc.getZ(i); } col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b; } }
    if (mtx) { g.applyMatrix4(mtx); }
    parts.push({ g, col, bone, n });
  };
  push(mesh.geometry, mesh.material, -1, null);
  const drop = [];
  mesh.traverse(o => { if (!o.isMesh || o === mesh || !o.visible) return; let b = o.parent; while (b && !b.isBone) b = b.parent; const k = b ? bi.get(b) : 0;
    X.multiplyMatrices(bones[k].matrixWorld, mesh.skeleton.boneInverses[k]).invert(); M.multiplyMatrices(bindInv, X).multiply(o.matrixWorld);
    push(o.geometry, o.material, k, M); drop.push(o); });
  let total = 0; for (const p of parts) for (let i = 0; i < p.n; i++) if (p.col[i * 3] >= 0) total++;
  const P = new Float32Array(total * 3), Nn = new Float32Array(total * 3), C = new Float32Array(total * 3), SI = new Uint16Array(total * 4), SW = new Float32Array(total * 4);
  let w = 0;
  for (const p of parts) { const pa = p.g.attributes.position, na = p.g.attributes.normal, si = p.g.attributes.skinIndex, sw = p.g.attributes.skinWeight;
    for (let i = 0; i < p.n; i += 3) { if (p.col[i * 3] < 0) continue; // triângulo inteiro (não-indexado)
      for (let j = i; j < i + 3; j++) { P.set([pa.getX(j), pa.getY(j), pa.getZ(j)], w * 3); if (na) Nn.set([na.getX(j), na.getY(j), na.getZ(j)], w * 3); C.set([p.col[j * 3], p.col[j * 3 + 1], p.col[j * 3 + 2]], w * 3);
        if (p.bone < 0 && si) { SI.set([si.getX(j), si.getY(j), si.getZ(j), si.getW(j)], w * 4); SW.set([sw.getX(j), sw.getY(j), sw.getZ(j), sw.getW(j)], w * 4); } else { SI[w * 4] = Math.max(0, p.bone); SW[w * 4] = 1; } w++; } } }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(P.subarray(0, w * 3), 3)); G.setAttribute('normal', new THREE.BufferAttribute(Nn.subarray(0, w * 3), 3));
  G.setAttribute('color', new THREE.BufferAttribute(C.subarray(0, w * 3), 3)); G.setAttribute('skinIndex', new THREE.BufferAttribute(SI.subarray(0, w * 4), 4)); G.setAttribute('skinWeight', new THREE.BufferAttribute(SW.subarray(0, w * 4), 4));
  G.computeBoundingBox(); G.computeBoundingSphere(); G.boundingSphere.radius *= 1.35; // folga para braços/passadas
  BAKED_MAT ??= new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  for (const o of drop) o.removeFromParent();
  mesh.geometry.dispose(); mesh.geometry = G; mesh.material = BAKED_MAT; mesh.boundingSphere = G.boundingSphere.clone(); mesh.frustumCulled = true;
  ch.baked = true; return mesh;
}

/** zumbi: pele acinzentada/esverdeada, olhos pálidos, roupa suja e desbotada (params.zombie = true) */
function zombify(o) {
  const base = new THREE.Color(SKIN_TONES[o.skin] ?? o.skin ?? o.skinColor ?? SKIN_TONES.medium).lerp(new THREE.Color('#8b9a7c'), 0.6).multiplyScalar(0.9);
  const dirty = c => { const k = new THREE.Color(c ?? 0x444444), h = {}; k.getHSL(h); k.setHSL(h.h, h.s * 0.35, h.l * 0.55 + 0.05); return k.getHex(); };
  const of = { ...(o.outfit || {}) }; for (const k of ['shirt', 'pants', 'shoes']) if (of[k] !== undefined) of[k] = dirty(of[k]);
  const hair = o.hair ? { ...o.hair, color: '#' + new THREE.Color(dirty(HAIR_COLORS[o.hair.color] ?? o.hair.color ?? 0x3a2a1a)).getHexString() } : o.hair;
  return { ...o, skin: undefined, skinColor: '#' + base.getHexString(), eyes: '#d6d2b4', outfit: of, hair, beard: o.beard === 'full' ? 'stubble' : o.beard };
}
export const createCharacter = o => new Character(o);
/** gera um personagem variado a partir de uma semente (multidões) */
export function randomCharacter(seed = 1, extra = {}) {
  const r = rng(seed * 7919 + 13), f = r() < 0.5, tones = Object.keys(SKIN_TONES), hair = Object.keys(HAIR_COLORS).slice(0, 7);
  const shirts = [0x2f5d8a, 0x8a2f2f, 0x3f7a4e, 0xd8d4cc, 0x2a2a2e, 0xc77a1f, 0x6a4a8a, 0x1f6d73, 0xe8c84a, 0xf2f2f2];
  return new Character({ seed, sex: f ? 'f' : 'm', height: r.range(f ? 1.55 : 1.66, f ? 1.75 : 1.92), build: r.range(-0.6, 0.8), muscle: r.range(-0.3, 0.6), skin: r.pick(tones),
    hair: { style: f ? r.pick(['long', 'bun', 'ponytail', 'short', 'curly']) : r.pick(['short', 'short', 'buzz', 'curly', 'bald']), color: r.pick(hair) }, beard: !f && r() < 0.35 ? r.pick(['full', 'goatee', 'stubble']) : false,
    outfit: { shirt: r.pick(shirts), shirtStyle: r.pick(['tshirt', 'tshirt', 'long']), pants: r.pick([0x2a2d36, 0x3a4a6a, 0x5a4a3a, 0x1a1a1a, 0x8a8070]), pantsStyle: f ? r.pick(['long', 'skirt', 'shorts']) : r.pick(['long', 'long', 'shorts']), shoes: r.pick([0x1c1c1e, 0x5a3a24, 0xe8e8e8, 0x2a3a5a]) }, ...extra });
}
