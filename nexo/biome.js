/*! Nexo · biomas: vegetação procedural otimizada (árvores + sub-bosque) gerada pela biblioteca BIOMA.
 *
 *  A BIOMA (vendorizada em ./vendor/bioma/ — só a parte de GERAÇÃO DE DADOS, nunca o adaptador Three.js dela,
 *  que usa sua própria cópia de 'three') devolve tudo como dados puros: typed arrays de posição/normal/uv por
 *  geometria e uma matriz 4×4 por instância (árvore/planta). Este arquivo converte esses dados em
 *  THREE.InstancedMesh (poucos draw calls — 1 por par espécie/parte, nunca 1 por planta) usando os materiais
 *  procedurais da própria Nexo (bark, leafCard, needleCard, fernCard + recortes próprios de copa/flor) em vez de
 *  qualquer material da BIOMA, para ficar visualmente consistente com o resto do jogo e não duplicar shaders.
 *
 *    { "id": "mata", "type": "biome", "position": [0,0,0],
 *      "params": { "preset": "humid", "seed": 7, "size": 120, "density": 1, "trees": 90, "understory": 1200,
 *                  "viewDistance": 180, "nearDistance": 44, "understoryDistance": 65,
 *                  "spread": "even", "spreadUnderstory": true,
 *                  "avoid": [[x,z,raio]], "avoidUnderstory": [[x,z,raio]] } }
 *
 *  presets: humid | autumn | alien | arid  (aliases pt-BR: floresta-umida, bosque-de-outono, jardim-alienigeno, ambiente-arido)
 *  a altura de cada planta é reassentada no terreno de verdade da Nexo (game.physics.groundAt) — o terreno
 *  próprio da BIOMA só serve para gerar a posição/inclinação das plantas durante a geração, não é desenhado.
 *
 *  Desempenho e detalhe:
 *   - árvores até nearDistance (padrão 42 m) usam a malha completa da BIOMA (galhos + cartões de folha detalhados);
 *   - de nearDistance até viewDistance (padrão 150 m, aceita "distance" como apelido) usam um LOD leve: tronco
 *     afunilado + copa em cartões cruzados recortados (silhueta da espécie: frondosa, conífera ou palmeira);
 *   - sub-bosque (samambaias, grama, flores, arbustos, cipós, bambu…) é desenhado até understoryDistance.
 *   - spread:'even' redistribui as árvores por todo o bloco (grade com ruído) e, com spreadUnderstory !== false,
 *     também o sub-bosque — a mata e o chão vegetal cobrem a área inteira, sem "clareiras artificiais".
 *   - avoid: círculos [[x, z, raio]] em coordenadas de MUNDO onde não nascem árvores; avoidUnderstory: idem para
 *     o sub-bosque (padrão = avoid) — permets árvores longe das cabanas mas grama/flores crescendo ao redor.
 */
import { THREE } from './core.js';
import { instanced } from './geometry.js';
import { material, registerCutout } from './materials.js';
import { generateBiome } from './vendor/bioma/lib/index.js';

// =============================================================================================
//  Recortes próprios (canvas): copas de LOD, flores do sub-bosque
// =============================================================================================
const TAU = Math.PI * 2;
/** folha/folíolo: cresce a partir de (x,y) na direção ang (radianos, +x = 0) */
function leafBlob(g, x, y, len, wid, ang, fill) {
  g.save(); g.translate(x, y); g.rotate(ang + Math.PI / 2); g.fillStyle = fill;
  g.beginPath(); g.moveTo(0, 0);
  g.bezierCurveTo(wid, -len * 0.22, wid * 0.82, -len * 0.78, 0, -len);
  g.bezierCurveTo(-wid * 0.82, -len * 0.78, -wid, -len * 0.22, 0, 0); g.fill(); g.restore();
}
// flores silvestres: hastes, folhas e 5–7 flores de cores variadas (multiplicado por branco no material)
registerCutout('biomaFlower', (g, S, r) => {
  g.lineCap = 'round';
  const pal = [['#f6f3e6', '#e8c85a'], ['#f2c84a', '#b87a2a'], ['#ea8fae', '#f7d36a'], ['#a98ade', '#f7e28a'], ['#7fa8e8', '#f5f0d8'], ['#ef8a52', '#f7d36a'], ['#f0f0f4', '#e8c85a']];
  const n = 5 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const bx = S * (0.14 + r() * 0.72), top = S * (0.16 + r() * 0.3), bend = (r() - 0.5) * S * 0.22;
    g.strokeStyle = `rgb(${92 + r() * 30 | 0},${134 + r() * 30 | 0},${58 + r() * 20 | 0})`; g.lineWidth = S * 0.011;
    g.beginPath(); g.moveTo(bx, S * 0.99); g.quadraticCurveTo(bx + bend * 0.2, S * 0.6, bx + bend, top); g.stroke();
    for (let k = 0; k < 3; k++) { const t = 0.2 + k * 0.21 + r() * 0.07, lx = bx + bend * t * t, ly = S * 0.99 - (S * 0.99 - top) * t, sd = k % 2 ? 1 : -1;
      leafBlob(g, lx, ly, S * (0.09 + r() * 0.05), S * 0.03, sd > 0 ? 0.5 + r() * 0.4 : Math.PI - 0.5 - r() * 0.4, `rgb(${92 + r() * 34 | 0},${142 + r() * 34 | 0},${62 + r() * 24 | 0})`); }
    const fx = bx + bend, fy = top, R = S * (0.042 + r() * 0.03), c = pal[Math.floor(r() * pal.length)];
    for (let p = 0; p < 5; p++) { g.save(); g.translate(fx, fy); g.rotate(p / 5 * TAU + r()); g.fillStyle = c[0]; g.beginPath(); g.ellipse(0, -R * 0.95, R * 0.5, R * 0.95, 0, 0, TAU); g.fill(); g.restore(); }
    g.fillStyle = c[1]; g.beginPath(); g.arc(fx, fy, R * 0.42, 0, TAU); g.fill();
  }
});
// copa frondosa (LOD): massa oval de folhas em 3 camadas de profundidade (tons claros: o material tinge de verde)
registerCutout('biomaCanopy', (g, S, r) => {
  const cx = S * 0.5, cy = S * 0.5;
  g.lineCap = 'round'; g.strokeStyle = 'rgba(78,92,60,0.85)';
  for (let i = 0; i < 7; i++) { const a = -Math.PI * 0.5 + (i - 3) * 0.38 + (r() - 0.5) * 0.2, L = S * (0.2 + r() * 0.16); g.lineWidth = S * (0.012 + r() * 0.008);
    g.beginPath(); g.moveTo(cx + (r() - 0.5) * S * 0.08, cy + S * 0.32); g.quadraticCurveTo(cx + Math.cos(a) * L * 0.5, cy + S * 0.16 + Math.sin(a) * L * 0.4, cx + Math.cos(a) * L * 1.3, cy + Math.sin(a) * L * 1.25); g.stroke(); }
  const layers = [{ n: 150, rad: 0.42, k: [0.55, 0.8] }, { n: 170, rad: 0.37, k: [0.72, 0.92] }, { n: 130, rad: 0.3, k: [0.86, 1.05] }];
  for (const L of layers) for (let i = 0; i < L.n; i++) {
    const a = r() * TAU, rr = Math.sqrt(r()) * L.rad * S, x = cx + Math.cos(a) * rr * 1.02, y = cy + Math.sin(a) * rr * 0.94;
    const len = S * (0.055 + r() * 0.055), wid = len * (0.36 + r() * 0.16), k = L.k[0] + r() * (L.k[1] - L.k[0]) + (r() - 0.5) * 0.08;
    leafBlob(g, x, y, len, wid, r() * TAU, `rgb(${Math.min(255, 224 * k + r() * 14) | 0},${Math.min(255, 240 * k + r() * 10) | 0},${Math.min(255, 204 * k + r() * 16) | 0})`);
  }
});
// copa de conífera (LOD): ramos em camadas triangulares com agulhas pendendo para fora
registerCutout('biomaPine', (g, S, r) => {
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(66,72,52,0.9)'; g.lineWidth = S * 0.022; g.beginPath(); g.moveTo(S * 0.5, S * 0.98); g.lineTo(S * 0.5, S * 0.06); g.stroke();
  const tiers = 10;
  for (let t = tiers - 1; t >= 0; t--) {
    const f = t / (tiers - 1), y = S * (0.11 + f * 0.8), hw = S * (0.025 + f * 0.43), n = 5 + Math.round(f * 11);
    for (let i = 0; i < n; i++) {
      const sd = i % 2 ? 1 : -1, u = 0.12 + 0.88 * r(), bx = S * 0.5 + sd * hw * u, by = y + (r() - 0.5) * S * 0.025 + u * f * S * 0.055, k = 0.6 + r() * 0.46;
      g.strokeStyle = `rgb(${Math.min(255, 208 * k + r() * 14) | 0},${Math.min(255, 234 * k + r() * 10) | 0},${Math.min(255, 204 * k + r() * 14) | 0})`;
      for (let j = 0; j < 7; j++) { const L = S * (0.035 + r() * 0.05) * (1.16 - f * 0.36), a = Math.PI / 2 - sd * (0.3 + r() * 0.62) * (1 - u * 0.25) + (r() - 0.5) * 0.3;
        g.lineWidth = S * (0.0055 + r() * 0.004); g.beginPath(); g.moveTo(bx + (r() - 0.5) * S * 0.03, by + (r() - 0.5) * S * 0.025); g.lineTo(bx + Math.cos(a) * L, by + Math.sin(a) * L); g.stroke(); }
    }
  }
  for (let i = 0; i < 30; i++) { const sd = i % 2 ? 1 : -1, a = Math.PI / 2 - sd * (0.25 + r() * 0.55), L = S * (0.04 + r() * 0.045), k = 0.68 + r() * 0.32;
    g.strokeStyle = `rgb(${206 * k | 0},${232 * k | 0},${202 * k | 0})`; g.lineWidth = S * 0.006; g.beginPath(); g.moveTo(S * 0.5, S * 0.1); g.lineTo(S * 0.5 + Math.cos(a) * L, S * 0.1 + Math.sin(a) * L); g.stroke(); }
});
// copa de palmeira/bananeira (LOD): frondes radiais com folíolos
registerCutout('biomaPalm', (g, S, r) => {
  const cx = S * 0.5, cy = S * 0.48, n = 12;
  g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + (r() - 0.5) * 0.35, len = S * (0.3 + r() * 0.14), droop = S * (0.05 + r() * 0.13);
    const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len * 0.72 + droop, mx = cx + Math.cos(a) * len * 0.55, my = cy + Math.sin(a) * len * 0.55 - S * 0.03;
    const segs = 15;
    for (let s2 = 1; s2 <= segs; s2++) {
      const t = s2 / segs, u = 1 - t, x = u * u * cx + 2 * u * t * mx + t * t * ex, y = u * u * cy + 2 * u * t * my + t * t * ey;
      const dx = 2 * u * (mx - cx) + 2 * t * (ex - mx), dy = 2 * u * (my - cy) + 2 * t * (ey - my), ang = Math.atan2(dy, dx);
      const k = (0.66 + 0.42 * t) * (0.82 + r() * 0.28), w = S * 0.026 * Math.sin(Math.min(1, t * 1.12 + 0.1) * Math.PI) + S * 0.006;
      for (const sd of [-1, 1]) { const la = ang + sd * (0.92 + 0.28 * r()), ll = w * (1.9 + r() * 0.9); leafBlob(g, x, y, ll, ll * 0.3, la, `rgb(${Math.min(255, 222 * k + r() * 12) | 0},${Math.min(255, 240 * k + r() * 8) | 0},${Math.min(255, 196 * k + r() * 14) | 0})`); }
    }
    g.strokeStyle = 'rgba(154,166,116,0.85)'; g.lineWidth = S * 0.006; g.beginPath(); g.moveTo(cx, cy); g.quadraticCurveTo(mx, my, ex, ey); g.stroke();
  }
  g.fillStyle = 'rgb(178,178,124)'; g.beginPath(); g.arc(cx, cy, S * 0.035, 0, TAU); g.fill();
});

// =============================================================================================
//  Cores e materiais (a BIOMA gera tudo em branco; o verde/outono/alien vem daqui + cores de instância)
// =============================================================================================
const DEFAULT_LEAF = '#4e8036';
const LEAF_COLORS = {
  'leaf.broadleaf': '#4e8036', 'leaf.birch': '#7ba842', 'leaf.willow': '#79a347',
  'leaf.needle': '#3f623d', 'leaf.cypress': '#46683f', 'leaf.baobab': '#6a903c',
  'leaf.palmFrond': '#6f9c3e', 'leaf.banana': '#7da945', 'leaf.fern': '#4b7f36',
  'leaf.shrub': '#487434', 'leaf.vine': '#578838', 'leaf.bamboo': '#6c9c3e', 'leaf.alien': '#6c9c3e',
};
const BARK_COLORS = { 'bark.birch': '#e6dfd2', 'bark.palm': '#a89478', 'bark.bamboo': '#b4a462' };
const matCache = new Map();
/** material Nexo para uma chave de material da BIOMA ('bark.oak', 'leaf.broadleaf', 'leaf.fern', 'grass', 'stem'…) */
function matFor(key) {
  const k = key || '';
  let m = matCache.get(k); if (m) return m;
  if (!k) m = material('leafCard', { color: DEFAULT_LEAF, vc: true, side: 'double' });
  else if (k.startsWith('bark.')) m = material('bark', { color: BARK_COLORS[k] || '#ffffff', vc: true });
  else if (k === 'grass') m = material('default', { color: '#ffffff', roughness: 0.86, side: 'double' }); // cores por vértice da BIOMA
  else if (k === 'stem' || k === 'stemGreen') m = material('default', { color: '#557f3a', roughness: 0.8, side: 'double', vc: true });
  else if (k === 'stemBrown') m = material('default', { color: '#67543d', roughness: 0.85, side: 'double', vc: true });
  else if (k === 'cactus' || k === 'succulent') m = material('default', { color: k === 'cactus' ? '#5a8445' : '#7b9a58', roughness: 0.72, side: 'double', vc: true });
  else if (k.startsWith('leaf.flower')) m = material('leafCard', { cutout: 'biomaFlower', color: '#ffffff', roughness: 0.82, side: 'double', vc: true });
  else if (k === 'leaf.fern') m = material('fernCard', { color: LEAF_COLORS[k], side: 'double', vc: true });
  else if (k === 'leaf.needle' || k === 'leaf.cypress') m = material('needleCard', { color: LEAF_COLORS[k] || '#3f623d', side: 'double', vc: true });
  else if (k.startsWith('leaf.')) m = material('leafCard', { color: LEAF_COLORS[k] || DEFAULT_LEAF, side: 'double', vc: true });
  else m = material('leafCard', { color: DEFAULT_LEAF, side: 'double', vc: true });
  matCache.set(k, m); return m;
}
/** material do cartão de copa do LOD distante (recorte e cor conforme a espécie) */
const crownCache = new Map();
function crownMatFor(leafKey) {
  const k = leafKey || ''; let m = crownCache.get(k); if (m) return m;
  const cut = /needle|cypress/i.test(k) ? 'biomaPine' : /palmFrond|banana/i.test(k) ? 'biomaPalm' : 'biomaCanopy';
  m = material('leafCard', { cutout: cut, color: LEAF_COLORS[k] || DEFAULT_LEAF, roughness: 0.82, side: 'double', vc: true });
  crownCache.set(k, m); return m;
}

// =============================================================================================
//  LOD distante: derivado da própria geometria da BIOMA (caixa da copa + tronco simples)
// =============================================================================================
function aabb(pos) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) { const x = pos[i], y = pos[i + 1], z = pos[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  return { x0, x1, y0, y1, z0, z1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, h: y1 - y0, d: z1 - z0 };
}
/** tronco afunilado de 6 lados na posição do tronco real (média dos vértices baixos da casca) */
function lodTrunkData(barkPos) {
  const B = aabb(barkPos), yb = Math.max(0, B.y0), h = Math.max(1.2, B.y1 - yb), yCut = yb + Math.min(1.4, Math.max(0.5, h * 0.28));
  let rSum = 0, rN = 0, cx = 0, cz = 0;
  for (let i = 0; i < barkPos.length; i += 3) if (barkPos[i + 1] <= yCut) { rSum += Math.hypot(barkPos[i] - B.cx, barkPos[i + 2] - B.cz); rN++; }
  const r0 = Math.min(0.9, Math.max(0.07, rN ? (rSum / rN) * 0.85 : 0.16)), yTop = yb + h * 0.74, sides = 6;
  const pos = [], uv = [], idx = [], rings = [[yb, r0 * 1.2], [yb + (yTop - yb) * 0.42, r0 * 0.86], [yTop, r0 * 0.42]];
  rings.forEach(([y, rad], ri) => { for (let k = 0; k <= sides; k++) { const a = k / sides * TAU; pos.push(cx + Math.cos(a) * rad, y, cz + Math.sin(a) * rad); uv.push(k / sides, ri / 2); } });
  for (let ri = 0; ri < rings.length - 1; ri++) for (let k = 0; k < sides; k++) { const a = ri * (sides + 1) + k, b = a + 1, c = a + sides + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  return { position: new Float32Array(pos), normal: null, uv: new Float32Array(uv), index: new Uint16Array(idx) };
}
/** copa do LOD: 4 cartões verticais cruzados + 1 de topo, no centro da caixa da folhagem real */
function lodCrownData(leafPos) {
  const L = aabb(leafPos), w = Math.max(1.2, Math.max(L.w, L.d)) * 1.08, h = Math.max(1.4, L.h) * 1.08;
  const pos = [], uv = [], idx = []; let base = 0;
  const quad = (cx, cy, cz, ax, ay, az, bx, by, bz) => {
    for (const [sa, sb] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(cx + ax * sa * w / 2 + bx * sb * h / 2, cy + ay * sa * w / 2 + by * sb * h / 2, cz + az * sa * w / 2 + bz * sb * h / 2); uv.push((sa + 1) / 2, (sb + 1) / 2); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3); base += 4;
  };
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI; quad(L.cx, L.cy, L.cz, Math.cos(a), 0, -Math.sin(a), 0, 1, 0); }
  quad(L.cx, L.cy + L.h * 0.07, L.cz, 1, 0, 0, 0, 0, 1);
  return { position: new Float32Array(pos), normal: null, uv: new Float32Array(uv), index: new Uint16Array(idx) };
}

/** redistribui as instâncias de todas as espécies numa grade com ruído cobrindo [-150,150]² (bloco inteiro) */
function spreadEven(recs, seed) {
  const N = recs.reduce((a, r) => a + ((r.instances && r.instances.count) || 0), 0); if (!N) return;
  let sd = ((seed * 9301 + 49297) >>> 0) || 1; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const c = Math.ceil(Math.sqrt(N)), cell = 300 / c, slots = [];
  for (let i = 0; i < c; i++) for (let j = 0; j < c; j++) slots.push([-150 + (i + 0.15 + rnd() * 0.7) * cell, -150 + (j + 0.15 + rnd() * 0.7) * cell]);
  for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }
  let k = 0; for (const r of recs) { const n = r.instances && r.instances.count; if (!n) continue; const m = r.instances.matrices;
    for (let i = 0; i < n; i++, k++) { m[i * 16 + 12] = slots[k][0]; m[i * 16 + 14] = slots[k][1]; } }
}

/** chamado por nexo.js (import dinâmico) para preencher o grupo vazio que já está na cena */
export function fillBiome(game, s, group) {
  const p = s.params || {};
  const biome = generateBiome({ preset: p.preset ?? p.bioma, seed: p.seed, trees: p.trees, understory: p.understory ?? p.subBosque, density: p.density ?? 1 });
  // reassenta cada planta no terreno de verdade da Nexo (a mesma conta que CX.scatter usa em scene.js: soma a
  // posição do objeto, pergunta ao terreno real e tira a posição de volta — aqui já ficamos direto em mundo).
  const off = s.position || [0, 0, 0];
  const groundY = (x, z) => { if (!game.physics.ground) return null; const h = game.physics.groundAt(x + off[0], z + off[2]); return h === null ? null : h - off[1]; };
  // a BIOMA sempre gera num terreno fixo de 300×300 m (TERRAIN_SIZE); `size` só reamostra o espaçamento das
  // plantas nessa área para caber no `size` pedido — não redimensiona a planta em si, só a distribuição no chão.
  const K = Math.max(0.1, (p.size ?? 300) / 300);
  const meshes = [];
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
  // clareiras: nada nasce dentro de avoid / avoidUnderstory: [[x,z,raio]] em coordenadas de mundo
  const avoid = p.avoid || [], avoidU = p.avoidUnderstory || avoid;
  const keepMask = (matrices, count, list) => { const k = new Uint8Array(count); if (!list.length) { k.fill(1); return k; }
    for (let i = 0; i < count; i++) { const x = matrices[i * 16 + 12] * K + off[0], z = matrices[i * 16 + 14] * K + off[2]; k[i] = list.some(([ax, az, r]) => (x - ax) * (x - ax) + (z - az) * (z - az) < r * r) ? 0 : 1; }
    return k; };
  /** monta 1 InstancedMesh a partir de uma geometria extraída/gerada + matrizes + cores por instância opcionais */
  function addInstanced(geoData, count, matrices, colors, mat, keep, o = {}) {
    if (!geoData || !count || !geoData.position || !geoData.position.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(geoData.position, 3));
    if (geoData.normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(geoData.normal, 3)); else geo.computeVertexNormals();
    if (geoData.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(geoData.uv, 2));
    if (geoData.color) geo.setAttribute('color', new THREE.Float32BufferAttribute(geoData.color, 3));
    if (geoData.index) geo.setIndex(new THREE.BufferAttribute(geoData.index, 1));
    const items = [];
    for (let i = 0; i < count; i++) {
      if (keep && !keep[i]) continue;
      _m.fromArray(matrices, i * 16); _m.decompose(_p, _q, _s); _p.x *= K; _p.z *= K;
      const gy = groundY(_p.x, _p.z); if (gy !== null) _p.y = gy;
      _e.setFromQuaternion(_q, 'YXZ');
      const it = { position: [_p.x, _p.y, _p.z], rotation: [_e.x, _e.y, _e.z], scale: [_s.x, _s.y, _s.z] };
      if (colors) it.color = new THREE.Color(colors[i * 3] ?? 1, colors[i * 3 + 1] ?? 1, colors[i * 3 + 2] ?? 1);
      items.push(it);
    }
    if (!items.length) return null;
    const im = instanced(geo, mat, items, { cast: o.cast !== false });
    im.receiveShadow = true; im.userData.noCollide = true; im.name = o.name || mat.name || 'biome';
    // cópia de todas as instâncias: o recorte por distância reescreve só as próximas no buffer que vai para a GPU
    const xz = new Float32Array(items.length * 2); items.forEach((it, i) => { xz[i * 2] = it.position[0] + off[0]; xz[i * 2 + 1] = it.position[2] + off[2]; });
    Object.assign(im.userData, { tree: !!o.tree, lod: o.lod || null, n: items.length, xz, allM: im.instanceMatrix.array.slice(), allC: im.instanceColor ? im.instanceColor.array.slice() : null });
    group.add(im); meshes.push(im); return items;
  }
  // troncos sólidos (solid:true, padrão): 1 caixa estática por árvore, do tamanho do tronco — jogador, inimigos e robô não atravessam
  const solid = p.solid !== false, trunk = p.trunk ?? 0.5, colliders = [];
  const addTrunks = items => { if (!solid || !items) return; const M = new THREE.Matrix4();
    for (const it of items) { const sc = Math.max(0.3, it.scale[1]); M.makeTranslation(it.position[0] + off[0], it.position[1] + off[1] + 2 * sc, it.position[2] + off[2]); colliders.push(game.physics.addBox(M, [trunk * sc, 4 * sc, trunk * sc], null)); } };

  // spread:'even' → mata fechada cobrindo o bloco inteiro (árvores e, por padrão, também o sub-bosque)
  if (p.spread === 'even') { const sd = p.seed ?? 1; spreadEven(biome.trees, sd); if (p.spreadUnderstory !== false) spreadEven(biome.understory, (sd * 7 + 7919) >>> 0); }

  const lodOn = p.lod !== false, nearT = p.nearDistance ?? 42;
  let arvores = 0, lodCount = 0;
  for (const rec of biome.trees) {
    const n = rec.instances.count; if (!n) continue; const keep = keepMask(rec.instances.matrices, n, avoid);
    const barkKey = rec.bark && rec.bark.material, leafKey = rec.leaf && rec.leaf.material;
    const placed = rec.bark ? addInstanced(rec.bark.geometry, n, rec.instances.matrices, rec.instances.barkColors, matFor(barkKey), keep, { tree: true, lod: 'near', cast: true, name: 'bark' }) : null;
    if (rec.leaf) addInstanced(rec.leaf.geometry, n, rec.instances.matrices, rec.instances.leafColors, matFor(leafKey), keep, { tree: true, lod: 'near', cast: true, name: /needle|cypress/i.test(leafKey || '') ? 'needleCard' : 'leafCard' });
    addTrunks(placed); arvores += placed ? placed.length : 0;
    if (lodOn && rec.leaf && rec.leaf.geometry && rec.leaf.geometry.position && rec.bark && rec.bark.geometry && rec.bark.geometry.position) {
      const crown = lodCrownData(rec.leaf.geometry.position), trunkG = lodTrunkData(rec.bark.geometry.position);
      if (addInstanced(crown, n, rec.instances.matrices, rec.instances.leafColors, crownMatFor(leafKey), keep, { tree: true, lod: 'far', cast: false, name: 'lodCrown' }) && addInstanced(trunkG, n, rec.instances.matrices, rec.instances.barkColors, matFor(barkKey), keep, { tree: true, lod: 'far', cast: false, name: 'lodTrunk' })) lodCount++;
    }
  }
  for (const rec of biome.understory) {
    const n = rec.instances.count; if (!n) continue; const keep = keepMask(rec.instances.matrices, n, avoidU);
    for (const part of rec.parts) { const key = part.material || ''; addInstanced(part.geometry, n, rec.instances.matrices, rec.instances.colors, matFor(key), keep, { cast: !!rec.shadow, name: key || 'under' }); }
  }
  // recorte POR PLANTA (não por bloco): a cada ~10 quadros, se a câmera andou, cada InstancedMesh passa a desenhar só as
  // instâncias perto dela — árvores: malha completa até nearDistance e LOD até viewDistance; sub-bosque até understoryDistance.
  // Mesmos draw calls, uma fração dos triângulos.
  const viewT = viewT_(p), viewU = p.understoryDistance ?? Math.min(viewT, 62);
  const near2 = Math.min(nearT, viewT) ** 2, view2 = viewT * viewT, viewU2 = viewU * viewU, last = new THREE.Vector3(1e9, 0, 0);
  let n = 0;
  game.updaters.push(() => {
    if (++n % 10 !== 1) return; const cam = game.camera.position; if (cam.distanceToSquared(last) < 4) return; last.copy(cam);
    for (const m of meshes) {
      const U = m.userData, A = m.instanceMatrix.array, C = m.instanceColor && U.allC ? m.instanceColor.array : null; let k = 0;
      for (let i = 0; i < U.n; i++) {
        const dx = U.xz[i * 2] - cam.x, dz = U.xz[i * 2 + 1] - cam.z, d2 = dx * dx + dz * dz;
        if (U.tree) { if (U.lod === 'far' ? !(d2 > near2 && d2 <= view2) : !(d2 <= near2)) continue; }
        else if (d2 > viewU2) continue;
        A.set(U.allM.subarray(i * 16, i * 16 + 16), k * 16); if (C) C.set(U.allC.subarray(i * 3, i * 3 + 3), k * 3); k++;
      }
      m.count = k; m.visible = k > 0; m.instanceMatrix.needsUpdate = true; if (C) m.instanceColor.needsUpdate = true;
    }
  });
  group.userData.bioma = { preset: biome.preset.id, seed: biome.seed, arvores, troncos: colliders.length, lod: lodCount, subBosque: biome.stats.understory, triangulos: biome.stats.triangles };
  return group;
}
function viewT_(p) { return p.viewDistance ?? p.distance ?? 150; }
