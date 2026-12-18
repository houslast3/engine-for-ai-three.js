/*! Nexo · geradores prontos (uma linha, muitos parâmetros): veículos, naves, armas, animais, objetos e plantas.
 *  G.car({ style:'suv', color:'#b22' }).at(0,0,5).spawn()
 *  Todos devolvem Shape (estáticos) ou Rig (animados: animais, pássaros). Os dois têm .at() .face() .spawn() .mesh(). */
import { THREE, PI, TAU, clamp, clamp01, lerp, smoothstep as ss, rng, color as toColor } from './core.js';
import { registerMaterial } from './materials.js';
import { F, P, S, D, Shape, noise3, fbm3 } from './forge.js';
import { car as carParts, plane, part, CAR_STYLES, carDesign } from './vehicles.js';
import { tree, TREE_KINDS } from './trees.js';

registerMaterial('carPaint', { c: 0xffffff, r: 0.28, m: 0.35, phys: { clearcoat: 1, clearcoatRoughness: 0.06 } });
registerMaterial('tintGlass', { c: 0x18222c, r: 0.04, m: 0.6, phys: { clearcoat: 1, clearcoatRoughness: 0.02 } });
registerMaterial('chromeTrim', { c: 0xe8e8ea, r: 0.12, m: 1 });
registerMaterial('blackPlastic', { c: 0x141516, r: 0.55, m: 0 });
registerMaterial('tire', { c: 0x1b1b1c, r: 0.85, m: 0 });
registerMaterial('gunMetal', { c: 0x2b2d30, r: 0.38, m: 0.85 });
registerMaterial('polymer', { c: 0x1d1e20, r: 0.6, m: 0 });
registerMaterial('hull', { c: 0xffffff, r: 0.4, m: 0.6 });
registerMaterial('fur', { c: 0xffffff, r: 0.9, m: 0, phys: { sheen: 0.6, sheenRoughness: 0.8, sheenColor: 0xffffff } });

const knots = (k, t) => { if (t <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const a = k[i - 1], b = k[i], u = (t - a[0]) / (b[0] - a[0] || 1), s = u * u * (3 - 2 * u); return lerp(a[1], b[1], s); } return k[k.length - 1][1]; };
const pick = (o, k, d) => o[k] ?? d;

// =============================================================================================
//  rodas
// =============================================================================================
function wheel(o = {}) {
  const R = o.radius ?? 0.33, w = o.width ?? 0.24, rimR = R * (o.rimRatio ?? 0.62), style = o.rims ?? 'spokes', spokes = o.spokes ?? 5;
  const tire = F.lathe([[rimR * 0.98, -w / 2], [R * 0.9, -w / 2], [R * 0.98, -w * 0.42], [R, -w * 0.25], [R, w * 0.25], [R * 0.98, w * 0.42], [R * 0.9, w / 2], [rimR * 0.98, w / 2]], { seg: 48 }).mat('tire');
  // banda de rodagem: sulcos por ruído radial
  tire.displace((x, y, z) => { const r = Math.hypot(x, z); return r > R * 0.97 ? -Math.max(0, Math.sin(Math.atan2(z, x) * 36)) * 0.006 : 0; });
  const rim = F.cyl(rimR, rimR, w * 0.7, { seg: 40 }).mat('chromeTrim', { color: o.rimColor ?? '#c8cacc' });
  rim.sub(F.cyl(rimR * 0.86, rimR * 0.86, w * 0.5).move(0, w * 0.2, 0));
  let sp;
  if (style === 'steel') sp = F.cyl(rimR * 0.86, rimR * 0.86, 0.02).add(F.cyl(0.035, 0.035, 0.03).radial(8, 'y', rimR * 0.55)).mat('chromeTrim', { color: '#9a9ea2' });
  else if (style === 'sport') sp = F.cube(rimR * 1.75, 0.03, 0.05).radial(spokes * 2, 'y').add(F.cyl(rimR * 0.3, rimR * 0.3, 0.04)).mat('chromeTrim', { color: o.rimColor ?? '#2a2c30' });
  else sp = F.cube(rimR * 0.9, 0.035, rimR * 0.28, { bevel: 0.008 }).move(rimR * 0.45, 0, 0).taper(0.6, 'x').radial(spokes, 'y').add(F.cyl(rimR * 0.28, rimR * 0.28, 0.05)).mat('chromeTrim', { color: o.rimColor ?? '#c8cacc' });
  sp.move(0, w * 0.22, 0);
  const nuts = F.cyl(0.012, 0.012, 0.02).radial(5, 'y', rimR * 0.18).move(0, w * 0.25, 0).mat('chromeTrim');
  const brake = F.cyl(rimR * 0.8, rimR * 0.8, 0.02).move(0, -w * 0.1, 0).mat('metal', { color: '#6a6c70' });
  return F.join(tire, rim, sp, nuts, brake).rot(0, 0, -90).name('roda');
}

// =============================================================================================
//  carro — carroceria por loft de seções (perfil de teto, linha de cintura, planta arredondada)
// =============================================================================================
const CAR = {
  sedan: { L: 4.6, W: 1.82, top: [[0, 0.7], [0.05, 0.94], [0.2, 1.0], [0.26, 1.04], [0.38, 1.42], [0.58, 1.45], [0.73, 1.02], [0.94, 0.9], [1, 0.62]], belt: 0.98, fo: 0.95, ro: 1.05, R: 0.33, clear: 0.17 },
  hatch: { L: 4.05, W: 1.76, top: [[0, 0.78], [0.03, 1.05], [0.09, 1.42], [0.22, 1.5], [0.56, 1.5], [0.72, 1.04], [0.94, 0.9], [1, 0.62]], belt: 1.0, fo: 0.85, ro: 0.72, R: 0.31, clear: 0.16 },
  suv: { L: 4.75, W: 1.92, top: [[0, 0.95], [0.025, 1.3], [0.07, 1.72], [0.2, 1.8], [0.58, 1.8], [0.72, 1.22], [0.94, 1.08], [1, 0.82]], belt: 1.17, fo: 0.95, ro: 0.95, R: 0.37, clear: 0.24 },
  sport: { L: 4.45, W: 1.92, top: [[0, 0.7], [0.08, 0.92], [0.3, 1.14], [0.45, 1.22], [0.6, 1.2], [0.72, 0.92], [0.94, 0.78], [1, 0.5]], belt: 0.86, fo: 1.05, ro: 0.95, R: 0.34, clear: 0.12 },
  van: { L: 4.95, W: 1.95, top: [[0, 0.9], [0.02, 1.95], [0.06, 2.02], [0.78, 2.02], [0.86, 1.32], [0.95, 1.1], [1, 0.85]], belt: 1.12, fo: 0.85, ro: 0.9, R: 0.34, clear: 0.2 },
  pickup: { L: 5.2, W: 1.9, top: [[0, 1.05], [0.36, 1.08], [0.38, 1.78], [0.62, 1.82], [0.74, 1.24], [0.95, 1.12], [1, 0.85]], belt: 1.14, fo: 0.95, ro: 1.0, R: 0.38, clear: 0.26, bed: [0.02, 0.36] },
};
function carBody(c, o) {
  const L = c.L, W = c.W / 2, N = 56, K = 36, rings = [], belt = t => Math.min(knots(c.top, t) - 0.03, c.belt + (0.5 - t) * 0.05), y0 = t => c.clear + 0.22 * ss(0.86, 1, t) + 0.2 * ss(0.14, 0, t);
  const plan = t => Math.max(0.55, Math.pow(1 - Math.pow(Math.abs(2 * t - 1), 10), 0.35));
  for (let i = 0; i <= N; i++) { const t = i / N, z = -L / 2 + t * L, top = knots(c.top, t), b = belt(t), bot = y0(t), Wl = W * plan(t), Wb = Wl * 0.97, Wc = Wl * 0.76, hu = Math.max(0.03, top - b), ring = [];
    for (let k = 0; k < K; k++) { const a = k / K * TAU, co = Math.cos(a), si = Math.sin(a);
      if (si >= 0) { const e = 3, ux = Math.sign(co) * Math.pow(Math.abs(co), 2 / e), uy = Math.pow(si, 2 / e); ring.push([ux * lerp(Wb, Wc, Math.pow(uy, 0.8)), b + uy * hu, z]); }
      else { const e = 5, lx = Math.sign(co) * Math.pow(Math.abs(co), 2 / e), ly = Math.pow(-si, 2 / e); ring.push([lx * Wl, b - ly * (b - bot), z]); } }
    rings.push(ring); }
  const body = F.loft(rings, { smooth: 35 });
  // separa vidros: superfícies acima da cintura dentro da cabine, fora das colunas e do teto
  const g = body.parts[0].g, Pp = g.attributes.position.array, paint = [], glass = [], cab = t => knots(c.top, t) - belt(t) > 0.16;
  let tA = 1, tC = 0; for (let i = 0; i <= 200; i++) { const t = i / 200; if (cab(t)) { tA = Math.min(tA, t); tC = Math.max(tC, t); } }
  const tB = lerp(tC, tA, 0.5) - 0.02;
  for (let f = 0; f < Pp.length / 9; f++) { const o9 = f * 9, cx = (Pp[o9] + Pp[o9 + 3] + Pp[o9 + 6]) / 3, cy = (Pp[o9 + 1] + Pp[o9 + 4] + Pp[o9 + 7]) / 3, cz = (Pp[o9 + 2] + Pp[o9 + 5] + Pp[o9 + 8]) / 3;
    const ax = Pp[o9 + 3] - Pp[o9], ay = Pp[o9 + 4] - Pp[o9 + 1], az = Pp[o9 + 5] - Pp[o9 + 2], bx = Pp[o9 + 6] - Pp[o9], by = Pp[o9 + 7] - Pp[o9 + 1], bz = Pp[o9 + 8] - Pp[o9 + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const t = (cz + L / 2) / L, top = knots(c.top, t), b = belt(t); let isGlass = false;
    if (cab(t) && cy > b + 0.05 && !(c.bed && t < c.bed[1] + 0.01)) {
      const side = Math.abs(nx) > 0.5 && ny < 0.75;
      if (side) isGlass = cy < top - 0.07 && t > tA + 0.03 && t < tC - 0.035 && Math.abs(t - tB) > 0.012;
      else isGlass = ny < 0.8 && cy < top - 0.04 && Math.abs(cx) < W * 0.62;
    }
    (isGlass ? glass : paint).push(f); }
  const mk = (list) => { const p = [], u = [], cl = []; for (const f of list) for (let k = 0; k < 9; k++) p.push(Pp[f * 9 + k]); return F.from(Object.assign(new THREE.BufferGeometry(), {}).setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3))); };
  const sh = F.join(mk(paint).mat('carPaint', { color: o.color }), mk(glass).mat('tintGlass', { color: o.glass ?? '#18222c' }));
  sh.smoothAngle = 35;
  return { shape: sh, belt, y0, tA, tC };
}
/** carro completo: style 'sedan'|'hatch'|'suv'|'sport'|'van'|'pickup', color, glass, rims 'spokes'|'sport'|'steel', rimColor, lights:true */
export function car(o = {}) {
  const c = { ...CAR[o.style || 'sedan'] }; if (o.length) c.L = o.length; if (o.width) c.W = o.width; if (o.wheelRadius) c.R = o.wheelRadius;
  const color = o.color ?? '#9a1c1c', L = c.L, W = c.W, R = c.R;
  const { shape: body, belt, y0 } = carBody(c, { color, glass: o.glass });
  const zf = L / 2 - c.fo, zr = -L / 2 + c.ro, wx = W / 2 - 0.13;
  // caixas de roda (bolsões só nas laterais)
  const wells = []; for (const z of [zf, zr]) for (const s of [-1, 1]) wells.push(F.cyl(R * 1.16, R * 1.16, 0.5, { seg: 36 }).rot(0, 0, 90).move(s * (W / 2 - 0.12), R + 0.02, z).mat('blackPlastic'));
  body.sub(...wells);
  // caçamba da picape
  if (c.bed) { const z0 = -L / 2 + c.bed[0] * L + 0.05, z1 = -L / 2 + c.bed[1] * L - 0.03; body.sub(F.cube(W - 0.2, 0.6, z1 - z0).move(0, knots(c.top, 0.2) - 0.25, (z0 + z1) / 2).mat('blackPlastic')); }
  const parts = [body];
  for (const z of [zf, zr]) for (const s of [-1, 1]) parts.push(wheel({ radius: R, width: 0.235, rims: o.rims, rimColor: o.rimColor }).move(s * wx, R, z).name(s > 0 ? 'roda_d' : 'roda_e'));
  // faróis, lanternas, grade, para-choques, retrovisores, placas, maçanetas, escapamento
  const yH = lerp(y0(0.98), belt(0.98), 0.62), yT = lerp(y0(0.02), belt(0.02), 0.7);
  for (const s of [-1, 1]) {
    parts.push(F.sphere(1, { seg: 20 }).scale(W * 0.13, 0.065, 0.09).move(s * W * 0.33, yH, L / 2 - 0.1).mat('chromeTrim'));
    parts.push(F.sphere(1, { seg: 16 }).scale(W * 0.1, 0.045, 0.05).move(s * W * 0.33, yH, L / 2 - 0.05).glow(o.lights === false ? '#666' : '#fff6e0', o.lights === false ? 0.3 : 4).name('farol'));
    parts.push(F.cube(W * 0.2, 0.08, 0.06, { bevel: 0.02 }).move(s * W * 0.34, yT, -L / 2 + 0.06).glow('#ff2010', 2.2).name('lanterna'));
    parts.push(F.cube(0.14, 0.09, 0.05, { bevel: 0.02 }).move(s * (W / 2 + 0.06), belt(0.7) + 0.08, L / 2 - c.fo - 0.55).mat('carPaint', { color }));
    parts.push(F.cube(0.04, 0.02, 0.12, { bevel: 0.008 }).move(s * (W / 2 - 0.005), belt(0.55) - 0.07, lerp(-L / 2, L / 2, 0.55)).mat('chromeTrim'));
  }
  parts.push(F.cube(W * 0.5, 0.16, 0.06, { bevel: 0.02 }).move(0, lerp(y0(1), belt(1), 0.3) + 0.04, L / 2 - 0.04).mat('blackPlastic').name('grade'));
  parts.push(F.cube(W * 0.5, 0.012, 0.07).array(4, [0, 0.035, 0]).move(0, lerp(y0(1), belt(1), 0.3) - 0.01, L / 2 - 0.02).mat('chromeTrim'));
  for (const zs of [1, -1]) parts.push(F.cube(0.52, 0.12, 0.02).move(0, zs > 0 ? y0(1) + 0.1 : yT - 0.18, zs * (L / 2 - 0.0)).mat('paper', { color: '#f2f2ee' }).name('placa'));
  parts.push(F.cube(W * 0.92, 0.12, 0.12, { bevel: 0.04 }).move(0, y0(1) + 0.03, L / 2 - 0.08).mat('blackPlastic'));
  parts.push(F.cube(W * 0.92, 0.12, 0.12, { bevel: 0.04 }).move(0, y0(0) + 0.03, -L / 2 + 0.08).mat('blackPlastic'));
  parts.push(F.cyl(0.035, 0.035, 0.18).rot(90, 0, 0).move(W * 0.3, c.clear + 0.05, -L / 2 + 0.02).mat('chromeTrim'));
  parts.push(F.cube(W * 0.86, 0.05, L * 0.62).move(0, c.clear + 0.02, 0).mat('blackPlastic'));
  const sh = F.join(...parts).name('carro');
  sh.socket('motorista', [-W * 0.22, belt(0.5) - 0.25, lerp(-L / 2, L / 2, 0.52)], [0, 0, 1]);
  sh.meta = { kind: 'car', L, W, R, wheelBase: zf - zr, axles: [zf, zr], wx };
  return sh;
}

/** ônibus: color, stripe, length, windows */
export function bus(o = {}) {
  const L = o.length ?? 11, W = 2.5, H = 3.1, R = 0.5, color = o.color ?? '#e8b820', stripe = o.stripe ?? '#1a1a1a';
  const body = F.cube(W, H - 0.45, L, { bevel: 0.18, seg: 4 }).move(0, 0.45 + (H - 0.45) / 2, 0).mat('carPaint', { color });
  const wells = []; for (const z of [L / 2 - 2.3, -L / 2 + 2.9]) for (const s of [-1, 1]) wells.push(F.cyl(R * 1.15, R * 1.15, 0.5).rot(0, 0, 90).move(s * (W / 2 - 0.1), R, z).mat('blackPlastic'));
  body.sub(...wells);
  const parts = [body], n = Math.floor((L - 3.2) / 1.25);
  for (const s of [-1, 1]) { parts.push(F.cube(0.03, 0.95, 1.12).array(n, [0, 0, 1.25]).move(s * (W / 2 + 0.005), 2.2, -L / 2 + 1.1).mat('tintGlass'));
    parts.push(F.cube(0.02, 0.18, L - 0.6).move(s * (W / 2 + 0.008), 1.45, 0).mat('carPaint', { color: stripe })); }
  parts.push(F.cube(W - 0.25, 1.35, 0.03).move(0, 2.05, L / 2 + 0.005).mat('tintGlass'));
  parts.push(F.cube(W - 0.3, 0.9, 0.03).move(0, 2.3, -L / 2 - 0.005).mat('tintGlass'));
  parts.push(F.cube(1.6, 0.22, 0.04).move(0, 2.92, L / 2 + 0.01).glow('#ffb020', 2.5).name('letreiro'));
  parts.push(F.cube(0.03, 2.1, 1.0).move(W / 2 + 0.006, 1.6, L / 2 - 1.0).mat('tintGlass').name('porta'));
  for (const s of [-1, 1]) { parts.push(F.sphere(1).scale(0.18, 0.1, 0.05).move(s * 0.85, 0.85, L / 2 + 0.02).glow('#fff6e0', 4)); parts.push(F.cube(0.2, 0.3, 0.04).move(s * 1.05, 1.0, -L / 2 - 0.01).glow('#ff2010', 2)); }
  parts.push(F.cube(W + 0.04, 0.35, 0.15, { bevel: 0.05 }).move(0, 0.5, L / 2 + 0.02).mat('blackPlastic'), F.cube(W + 0.04, 0.35, 0.15, { bevel: 0.05 }).move(0, 0.5, -L / 2 - 0.02).mat('blackPlastic'));
  for (const z of [L / 2 - 2.3, -L / 2 + 2.9]) for (const s of [-1, 1]) parts.push(wheel({ radius: R, width: 0.3, rims: 'steel', rimRatio: 0.55 }).move(s * (W / 2 - 0.16), R, z));
  const sh = F.join(...parts).name('onibus'); sh.meta = { kind: 'car', L, W, R }; return sh;
}
/** caminhão: color (cabine), cargo (baú) */
export function truck(o = {}) {
  const color = o.color ?? '#2a5aa8', W = 2.45, R = 0.52;
  const cab = F.cube(W, 2.3, 2.2, { bevel: 0.15 }).move(0, 1.75, 3.2).mat('carPaint', { color });
  cab.sub(F.cyl(R * 1.15, R * 1.15, 0.5).rot(0, 0, 90).move(W / 2 - 0.1, R, 3.1).mat('blackPlastic'), F.cyl(R * 1.15, R * 1.15, 0.5).rot(0, 0, 90).move(-W / 2 + 0.1, R, 3.1).mat('blackPlastic'));
  const parts = [cab, F.cube(W - 0.3, 1.0, 0.03).move(0, 2.3, 4.31).mat('tintGlass'), F.cube(W + 0.04, 0.3, 0.2, { bevel: 0.05 }).move(0, 0.6, 4.35).mat('blackPlastic'), F.cube(1.3, 0.5, 0.05).move(0, 1.2, 4.31).mat('chromeTrim')];
  for (const s of [-1, 1]) { parts.push(F.cube(0.03, 0.8, 1.0).move(s * (W / 2 + 0.005), 2.25, 3.3).mat('tintGlass')); parts.push(F.sphere(1).scale(0.16, 0.1, 0.05).move(s * 0.9, 0.95, 4.32).glow('#fff6e0', 4)); }
  parts.push(F.cube(W, 2.9, 7.2, { bevel: 0.05 }).move(0, 2.45, -1.6).mat('metal', { color: o.cargo ?? '#d8d8d4' }).name('bau'));
  parts.push(F.cube(W - 0.4, 0.25, 9.2).move(0, 0.85, 0.2).mat('blackPlastic'));
  for (const z of [3.1, -2.5, -3.7]) for (const s of [-1, 1]) parts.push(wheel({ radius: R, width: 0.32, rims: 'steel', rimRatio: 0.55 }).move(s * (W / 2 - 0.18), R, z));
  const sh = F.join(...parts).name('caminhao'); sh.meta = { kind: 'car', L: 9.6, W, R }; return sh;
}

// =============================================================================================
//  nave espacial
// =============================================================================================
/** style 'fighter'|'shuttle'|'cruiser', color, accent, glow (cor dos motores), seed */
export function spaceship(o = {}) {
  const style = o.style || 'fighter', r = rng(o.seed ?? 7), color = o.color ?? '#c8ccd2', accent = o.accent ?? '#c23a2a', glow = o.glow ?? '#59b8ff';
  const cfg = { fighter: { L: 9, R: 0.85, flat: 0.55, nose: 0.36, wing: 4.2, sweep: 2.2 }, shuttle: { L: 12, R: 1.7, flat: 0.7, nose: 0.2, wing: 4.0, sweep: 3.0 }, cruiser: { L: 26, R: 2.4, flat: 0.6, nose: 0.15, wing: 5, sweep: 4 } }[style];
  const L = cfg.L, R0 = cfg.R, N = 44, K = 28, rings = [];
  for (let i = 0; i <= N; i++) { const t = i / N, z = -L / 2 + t * L, rr = R0 * (t > 1 - cfg.nose ? Math.pow(Math.max(0, (1 - t) / cfg.nose), 0.65) : t < 0.08 ? lerp(0.82, 1, t / 0.08) : 1) + 0.02, ring = [];
    for (let k = 0; k < K; k++) { const a = k / K * TAU, c = Math.cos(a), s = Math.sin(a), e = style === 'shuttle' ? 4 : 2.6; ring.push([Math.sign(c) * Math.pow(Math.abs(c), 2 / e) * rr * 1.1, Math.sign(s) * Math.pow(Math.abs(s), 2 / e) * rr * cfg.flat + (s > 0 ? 0 : 0), z]); }
    rings.push(ring); }
  const hull = F.loft(rings, { smooth: 40 }).mat('hull', { color }).paint((x, y, z, u, v, w) => (Math.abs(z - L * 0.18) < L * 0.025 || (Math.abs(x) < R0 * 0.12 && y > 0)) ? toColor(accent) : null);
  const parts = [hull];
  // cabine de vidro
  parts.push(F.sphere(1, { seg: 32 }).scale(R0 * 0.5, R0 * 0.38, L * 0.14).move(0, R0 * cfg.flat * 0.75, L * 0.22).mat('tintGlass', { color: '#1a3048' }).name('cabine'));
  // asas (perfil varrido, espessura afunilada, diedro)
  const span = cfg.wing, sw = cfg.sweep, chord = L * 0.36;
  const wingProfile = [[0, chord / 2], [span, chord / 2 - sw], [span, chord / 2 - sw - chord * 0.25], [0, -chord / 2]];
  for (const s of [-1, 1]) { const w = F.extrude(wingProfile, 0.12, { bevel: 0.03 }).rot(90, 0, 0).taper(0.35, 'x').mat('hull', { color }).paint((x) => Math.abs(x) > span * 0.8 ? toColor(accent) : null);
    if (s < 0) w.mirror('x'); w.rot(0, 0, s * (style === 'fighter' ? -8 : -3)).move(s * R0 * 0.8, -R0 * 0.1, -L * 0.12); parts.push(w.name('asa'));
    if (style === 'fighter') parts.push(F.cyl(0.07, 0.05, 2.2).rot(90, 0, 0).move(s * (R0 * 0.8 + span), -R0 * 0.1, -L * 0.05).mat('gunMetal').name('canhao')); }
  // motores
  const eng = style === 'cruiser' ? 4 : 2;
  for (let i = 0; i < eng; i++) { const s = i % 2 ? 1 : -1, row = Math.floor(i / 2), ex = s * (R0 * (style === 'cruiser' ? 0.6 + row * 0.7 : 0.75)), ey = style === 'cruiser' ? (row ? R0 * 0.5 : -R0 * 0.3) : -R0 * 0.05;
    const nac = F.lathe([[0, 0], [R0 * 0.34, 0.05], [R0 * 0.38, L * 0.12], [R0 * 0.33, L * 0.28], [R0 * 0.2, L * 0.32], [0, L * 0.32]], { seg: 28 }).rot(90, 0, 0).move(ex, ey, -L / 2 + 0.05).mat('gunMetal');
    parts.push(nac, F.disc(R0 * 0.3).rot(-90, 0, 0).move(ex, ey, -L / 2 + 0.03).glow(glow, 6).name('motor'), F.cone(R0 * 0.27, R0 * 1.2, { seg: 20 }).rot(-90, 0, 0).move(ex, ey, -L / 2 - R0 * 0.55).glow(glow, 2.5).live(D.pulse({ amp: 0.04, speed: 22 })).name('chama')); }
  // estabilizadores e detalhes (greebles)
  parts.push(F.extrude([[0, 0], [L * 0.2, 0], [L * 0.05, R0 * 1.6], [-L * 0.02, R0 * 1.6]], 0.08, { bevel: 0.02 }).rot(0, 90, 0).move(0, R0 * cfg.flat * 0.8, -L * 0.42).mat('hull', { color }).paint((x, y) => y > R0 * 1.8 ? toColor(accent) : null).name('leme'));
  const greebles = F.join(); for (let i = 0; i < (style === 'cruiser' ? 60 : 18); i++) { const z = lerp(-L * 0.42, L * 0.25, r()), x = (r() - 0.5) * R0 * 1.3; greebles.add(F.cube(0.1 + r() * 0.35, 0.05 + r() * 0.12, 0.1 + r() * 0.5).move(x, R0 * cfg.flat * (0.85 + r() * 0.1), z)); }
  parts.push(greebles.mat('gunMetal'));
  if (style === 'cruiser') for (let i = 0; i < 3; i++) parts.push(F.cube(R0 * 0.8, R0 * 1.2, R0 * 1.4, { bevel: 0.1 }).move(0, R0 * 1.1, -L * 0.25 + i * R0 * 1.6).mat('hull', { color }), F.cube(R0 * 0.82, 0.1, 0.5).move(0, R0 * 1.5, -L * 0.25 + i * R0 * 1.6 + R0 * 0.7).glow('#9fd8ff', 3));
  for (const s of [-1, 1]) parts.push(F.sphere(0.07).move(s * (R0 * 0.8 + span), -R0 * 0.1, -L * 0.12 + chord / 2 - sw - chord * 0.12).glow(s > 0 ? '#20ff40' : '#ff2020', 6));
  const sh = F.join(...parts).name('nave'); sh.meta = { kind: 'ship', L }; return sh;
}

// =============================================================================================
//  armas (peça por peça)
// =============================================================================================
/** fuzil: color, furniture 'polymer'|'wood'|'tan', scope:true, stock 'solid'|'tube', barrel (m), mag 'curved'|'straight' */
export function rifle(o = {}) {
  const fur = o.furniture === 'wood' ? ['woodVarnish', '#7a4a28'] : o.furniture === 'tan' ? ['polymer', '#b29a72'] : ['polymer', '#1d1e20'];
  const metal = ['gunMetal', o.color ?? '#2b2d30'], bl = o.barrel ?? 0.42, parts = [];
  // receptor (perfil lateral extrudado na largura)
  const rec = F.extrude([[-0.12, 0], [0.2, 0], [0.22, 0.02], [0.22, 0.075], [-0.1, 0.075], [-0.14, 0.04]], 0.05, { bevel: 0.004 }).rot(0, -90, 0).mat(...metal);
  rec.sub(F.cube(0.06, 0.02, 0.09).move(0.03, 0.05, 0.02).mat('blackPlastic'));
  parts.push(rec.name('receptor'));
  parts.push(F.cube(0.045, 0.012, 0.36).move(0, 0.083, 0.06).mat(...metal), F.cube(0.05, 0.006, 0.008).array(22, [0, 0, 0.016]).move(0, 0.091, -0.11).mat(...metal).name('trilho'));
  // guarda-mão octogonal com furos
  const hg = F.prism(8, 0.032, 0.3).rot(0, 22.5, 0).rot(90, 0, 0).move(0, 0.045, 0.36).mat(...metal);
  hg.sub(F.cube(0.08, 0.012, 0.035, { bevel: 0.004 }).array(5, [0, 0, 0.05]).move(0, 0.045, 0.27).mat(...metal));
  parts.push(hg.name('guardamao'));
  // cano, quebra-chamas, alça de massa
  parts.push(F.cyl(0.0105, 0.0105, bl).rot(90, 0, 0).move(0, 0.045, 0.22 + bl / 2).mat(...metal).name('cano'));
  const brake = F.cyl(0.017, 0.017, 0.07).rot(90, 0, 0).move(0, 0.045, 0.22 + bl + 0.03).mat(...metal); brake.sub(F.cube(0.05, 0.006, 0.012).array(3, [0, 0, 0.018]).move(0, 0.045, 0.22 + bl + 0.012).radial(3, 'z')); parts.push(brake.name('freio'));
  parts.push(F.cube(0.012, 0.03, 0.02).move(0, 0.06, 0.22 + bl - 0.03).mat(...metal));
  // empunhadura, guarda-mato, gatilho
  parts.push(F.extrude([[0, 0], [0.04, 0], [0.012, -0.11], [-0.03, -0.11]], 0.032, { bevel: 0.006 }).rot(0, -90, 0).move(0, 0.0, -0.04).mat(...fur).noise(0.0015, 120).name('empunhadura'));
  parts.push(F.torus(0.032, 0.004, { arc: 180 }).rot(-90, 0, 0).move(0, -0.002, 0.02).mat(...metal), F.cube(0.006, 0.026, 0.008).rot(-12, 0, 0).move(0, -0.012, 0.018).mat(...metal).name('gatilho'));
  // carregador
  const mag = F.cube(0.026, 0.17, 0.065, { bevel: 0.004 }).mat(...metal); if (o.mag !== 'straight') mag.bend(-18, 'y', 'z'); mag.move(0, -0.08, 0.07); parts.push(mag.name('carregador'));
  // coronha
  if (o.stock === 'tube') parts.push(F.cyl(0.016, 0.016, 0.22).rot(90, 0, 0).move(0, 0.05, -0.23).mat(...metal), F.cube(0.032, 0.11, 0.03, { bevel: 0.008 }).move(0, 0.025, -0.34).mat(...fur));
  else parts.push(F.extrude([[0, 0.06], [-0.3, 0.07], [-0.32, -0.07], [-0.27, -0.08], [-0.08, 0.0], [0, 0.0]], 0.04, { bevel: 0.006 }).rot(0, -90, 0).move(0, 0.02, -0.12).mat(...fur).name('coronha'));
  // luneta
  if (o.scope !== false) { const sc = F.lathe([[0.022, 0], [0.024, 0.02], [0.016, 0.06], [0.016, 0.2], [0.02, 0.24], [0.026, 0.27], [0.026, 0.3], [0, 0.3]].map(([a, b]) => [a, b]), { seg: 28 }).rot(90, 0, 0).move(0, 0.13, -0.05).mat(...metal);
    parts.push(sc.name('luneta'), F.cyl(0.009, 0.009, 0.03).move(0, 0.155, 0.08).mat(...metal), F.cyl(0.009, 0.009, 0.03).rot(0, 0, 90).move(0.022, 0.135, 0.08).mat(...metal), F.disc(0.022).rot(90, 0, 0).move(0, 0.13, 0.252).mat('tintGlass', { color: '#2a4a6a' }), F.cube(0.02, 0.04, 0.02).array(2, [0, 0, 0.12]).move(0, 0.105, -0.0).mat(...metal)); }
  else parts.push(F.cube(0.012, 0.03, 0.03).move(0, 0.105, -0.08).mat(...metal));
  const sh = F.join(...parts).name('fuzil'); sh.socket('cano', [0, 0.045, 0.22 + bl + 0.07], [0, 0, 1]); sh.socket('mao', [0, -0.05, -0.04], [0, 0, 1]); sh.socket('apoio', [0, 0.02, 0.33], [0, 0, 1]); sh.meta = { kind: 'gun', muzzle: [0, 0.045, 0.22 + bl + 0.07] }; return sh;
}
/** pistola: color, frame */
export function pistol(o = {}) {
  const metal = ['gunMetal', o.color ?? '#2b2d30'], frame = ['polymer', o.frame ?? '#1d1e20'];
  const slide = F.cube(0.03, 0.032, 0.19, { bevel: 0.004 }).move(0, 0.03, 0.03).mat(...metal); slide.sub(F.cube(0.04, 0.024, 0.003).array(8, [0, 0, 0.007]).move(0, 0.03, -0.055), F.cube(0.04, 0.012, 0.04).move(0.02, 0.035, 0.05));
  const parts = [slide.name('ferrolho'), F.cube(0.028, 0.022, 0.17, { bevel: 0.004 }).move(0, 0.004, 0.04).mat(...frame),
    F.extrude([[0, 0], [0.036, 0], [0.018, -0.1], [-0.024, -0.1]], 0.03, { bevel: 0.005 }).rot(0, -90, 0).move(0, -0.005, -0.035).mat(...frame).noise(0.001, 160).name('cabo'),
    F.torus(0.022, 0.0035, { arc: 180 }).rot(-90, 0, 0).move(0, -0.006, 0.03).mat(...frame), F.cube(0.005, 0.018, 0.006).move(0, -0.012, 0.025).mat(...metal),
    F.cyl(0.006, 0.006, 0.02).rot(90, 0, 0).move(0, 0.03, 0.13).mat(...metal), F.cube(0.006, 0.006, 0.006).move(0, 0.05, 0.11).mat(...metal), F.cube(0.016, 0.006, 0.006).move(0, 0.05, -0.05).mat(...metal)];
  const sh = F.join(...parts).name('pistola'); sh.socket('cano', [0, 0.03, 0.14], [0, 0, 1]); sh.socket('mao', [0, -0.05, -0.04]); sh.meta = { kind: 'gun', muzzle: [0, 0.03, 0.14] }; return sh;
}

// =============================================================================================
//  objetos e plantas
// =============================================================================================
export const cup = (o = {}) => { const r = o.radius ?? 0.045, h = o.height ?? 0.085, c = o.color ?? '#f2efe8';
  const body = F.lathe([[0, 0], [r * 0.7, 0], [r * 0.75, 0.004], [r, h * 0.92], [r * 1.04, h], [r * 0.93, h], [r * 0.9, h * 0.1], [0, h * 0.1]], { seg: 40 }).mat('ceramic', { color: c });
  const handle = F.torus(h * 0.28, r * 0.13, { arc: 200 }).rot(90, 0, 0).rot(0, 0, -100).move(r * 0.98, h * 0.55, 0).mat('ceramic', { color: c });
  return F.join(body, handle).name('xicara'); };
export const mug = (o = {}) => cup({ radius: 0.05, height: 0.11, ...o }).name('caneca');
export const plate = (o = {}) => F.lathe([[0, 0], [0.07, 0], [0.08, 0.006], [0.12, 0.012], [0.13, 0.02], [0.125, 0.022], [0.075, 0.012], [0, 0.012]].map(([a, b]) => [a * (o.size ?? 1), b]), { seg: 48 }).mat('ceramic', { color: o.color ?? '#f4f2ee' }).name('prato');
export const glass = (o = {}) => F.lathe([[0, 0], [0.035, 0], [0.04, 0.12], [0.038, 0.12], [0.032, 0.01], [0, 0.01]], { seg: 32 }).mat('glass').name('copo');
export const bottle = (o = {}) => F.join(F.lathe([[0, 0], [0.036, 0], [0.038, 0.02], [0.038, 0.17], [0.03, 0.21], [0.014, 0.25], [0.014, 0.3], [0, 0.3]], { seg: 32 }).mat('glass', { color: o.color ?? '#3a7a4a', opacity: 0.55 }), F.cyl(0.016, 0.016, 0.02).move(0, 0.305, 0).mat('metal', { color: '#c9a63a' }), F.cyl(0.0385, 0.0385, 0.07, { open: true }).move(0, 0.1, 0).mat('paper', { color: o.label ?? '#e8dcc0' })).name('garrafa');
export const vase = (o = {}) => F.lathe([[0, 0], [0.08, 0], [0.12, 0.08], [0.13, 0.15], [0.08, 0.28], [0.06, 0.32], [0.07, 0.35], [0.06, 0.35], [0.05, 0.3], [0, 0.3]].map(([a, b]) => [a * (o.size ?? 1), b * (o.size ?? 1)]), { seg: 48 }).mat('ceramic', { color: o.color ?? '#3a6a8a' }).noise(0.002, 20).name('vaso');
export const flower = (o = {}) => { const r = rng(o.seed ?? 3), h = o.height ?? 0.45, pc = o.color ?? r.pick(['#e83a5a', '#f2c230', '#9a4ae0', '#f0f0f0', '#ff7a20']);
  const stem = F.tube([[0, 0, 0], [0.02, h * 0.4, 0.01], [-0.01, h * 0.75, 0], [0, h, 0]], 0.006).mat('leaves', { color: '#3a7a2a' });
  const petal = F.sphere(1, { seg: 12 }).scale(0.035, 0.006, 0.016).move(0.035, 0, 0).bend(25, 'x', 'y');
  const head = petal.radial(o.petals ?? 7, 'y').mat('fabric', { color: pc }).move(0, h, 0);
  const center = F.sphere(0.014).scale(1, 0.6, 1).move(0, h + 0.004, 0).mat('fabric', { color: '#5a3a10' });
  const leaf = F.sphere(1, { seg: 10 }).scale(0.05, 0.004, 0.015).move(0.05, 0, 0).bend(30, 'x', 'y');
  return F.join(stem, head, center, leaf.clone().rot(0, 40, 20).move(0, h * 0.35, 0).mat('leaves', { color: '#3f8a2e' }), leaf.clone().rot(0, 220, 20).move(0, h * 0.55, 0).mat('leaves', { color: '#3f8a2e' })).name('flor'); };
export const pottedPlant = (o = {}) => { const r = rng(o.seed ?? 5), pot = F.lathe([[0, 0], [0.12, 0], [0.16, 0.24], [0.17, 0.25], [0.15, 0.25], [0, 0.22]], { seg: 32 }).mat('ceramic', { color: o.pot ?? '#b0603a' }), soil = F.disc(0.15).move(0, 0.235, 0).mat('dirt');
  const leaves = F.join(); for (let i = 0; i < (o.leaves ?? 14); i++) { const L = 0.25 + r() * 0.25; leaves.add(F.sphere(1, { seg: 12 }).scale(L / 2, 0.006, 0.04 + r() * 0.03).move(L / 2, 0, 0).bend(40 + r() * 40, 'x', 'y').rot(0, r() * 360, 30 + r() * 25).move(0, 0.24, 0)); }
  return F.join(pot, soil, leaves.mat('leaves', { color: o.color ?? '#3f8a2e' }).live(D.sway({ amp: 0.03, height: 0.6 }))).name('planta'); };
export const mushroom = (o = {}) => { const s = o.size ?? 1; return F.join(F.lathe([[0, 0], [0.03, 0], [0.025, 0.1], [0.03, 0.12], [0, 0.12]].map(([a, b]) => [a * s, b * s])).mat('fabric', { color: '#efe6d2' }),
  F.sdf(S.ellipsoid([0, 0.13 * s, 0], [0.09 * s, 0.05 * s, 0.09 * s]), { res: 32 }).slice([0, -1, 0], -0.11 * s).mat('fabric', { color: o.color ?? '#c42a1a' }).paint((x, y, z) => noise3(x * 90 / s, y * 90 / s, z * 90 / s, 4) > 0.45 ? '#f4f0e6' : null)).name('cogumelo'); };
export const cactus = (o = {}) => { const h = o.height ?? 1.6, arm = (s, y, l) => F.sdf(S.smooth(0.05, S.capsule([0, y, 0], [s * 0.35, y + 0.05, 0], 0.11), S.capsule([s * 0.35, y + 0.05, 0], [s * 0.38, y + l, 0], 0.1)), { res: 32 });
  return F.join(F.sdf(S.capsule([0, 0, 0], [0, h, 0], 0.16), { res: 40 }), arm(1, h * 0.4, 0.45), arm(-1, h * 0.55, 0.35)).mat('leaves', { color: '#4a8a3a' }).displace((x, y, z) => Math.abs(Math.sin(Math.atan2(z, x) * 7)) * 0.015).name('cacto'); };
export const crystal = (o = {}) => { const r = rng(o.seed ?? 2), sh = F.join(); for (let i = 0; i < (o.count ?? 7); i++) { const h = 0.3 + r() * 0.6; sh.add(F.prism(6, 0.06 + r() * 0.05, h).taper(0.15).move(0, h / 2, 0).rot((r() - 0.5) * 50, r() * 360, (r() - 0.5) * 50)); }
  return sh.mat('glass', { color: o.color ?? '#9a6aff', emissive: o.color ?? '#9a6aff', emissiveIntensity: 0.6, opacity: 0.7 }).flat().name('cristal'); };
export const rock = (o = {}) => F.ico(o.size ?? 0.5, 3).scale(1, 0.7, 0.9).noise((o.size ?? 0.5) * 0.25, 1.6 / (o.size ?? 0.5), o.seed ?? 1).mat('rock', { color: o.color }).ground().name('pedra');

// =============================================================================================
//  Rig — objeto animado de várias peças (animais, pássaros)
// =============================================================================================
export class Rig {
  constructor(build, update, o = {}) { this.build = build; this.updateFn = update; this.o = o; this.place = { p: [0, 0, 0], r: [0, 0, 0], s: 1 }; this.label = o.name || 'rig'; }
  at(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; this.place.p = [x, y, z]; return this; }
  face(ry = 0) { this.place.r = [0, ry, 0]; return this; }
  name(n) { this.label = n; return this; }
  mesh() { const root = this.build(); const { p, r, s } = this.place; root.position.set(...p); root.rotation.set(0, r[1] * PI / 180, 0); root.scale.setScalar(s); root.userData.rig = this; root.name = this.label; return root; }
  /** spawn({ ai:'wander'|'follow'|false, speed, radius }) */
  spawn(o = {}) { const { GAME } = Rig; const game = o.game || GAME; const obj = this.mesh(); const e = game.wrap(obj, { name: o.name || this.label, collider: 'none', type: 'animal', tags: o.tags });
    e.rig = this; e.anim = { speed: 0, phase: 0, t: Math.random() * 10 }; const self = this;
    e.addScript('Rig', {}); void self;
    if (o.ai !== false) e.addScript('Wander', { speed: o.speed ?? this.o.speed ?? 1.2, radius: o.radius ?? 8, fly: !!this.o.fly });
    return e; }
}
Rig.GAME = null;

// espécies: L comprimento do tronco, H altura da cernelha, R raio do tronco, neck/neckUp pescoço (comprimento, quanto sobe 0..1),
// head (tamanho do crânio), snout (focinho), headDown (inclinação da cabeça), leg (espessura), hoof (casco) ou pata
const SPECIES = {
  dog: { L: 0.72, H: 0.56, R: 0.16, neck: 0.2, neckUp: 0.6, head: 0.12, snout: 0.13, headDown: 0.25, ear: 'flop', tail: 0.32, tailR: 0.028, tailUp: 0.5, leg: 0.04, col: '#a8743a', belly: '#e8d2a8', muzzle: '#d8b888', speed: 1.6 },
  cat: { L: 0.46, H: 0.3, R: 0.09, neck: 0.09, neckUp: 0.6, head: 0.08, snout: 0.035, headDown: 0.1, ear: 'point', tail: 0.4, tailR: 0.017, tailUp: 0.7, leg: 0.022, col: '#8a8a8a', belly: '#d8d8d8', pattern: 'stripes', speed: 1.0 },
  horse: { L: 1.8, H: 1.55, R: 0.38, neck: 0.72, neckUp: 0.68, head: 0.17, snout: 0.42, headDown: 0.95, ear: 'point', tail: 0.85, tailR: 0.07, leg: 0.06, col: '#6a3e22', belly: '#5e361d', muzzle: '#3a2418', mane: '#1a120c', speed: 2.4, hoof: true, socks: '#f0ece4' },
  cow: { L: 1.7, H: 1.35, R: 0.45, neck: 0.36, neckUp: 0.35, head: 0.19, snout: 0.27, headDown: 0.6, ear: 'side', horns: true, tail: 0.85, tailR: 0.028, tuft: true, leg: 0.075, col: '#f2f0ea', belly: '#f2f0ea', muzzle: '#e8b0a8', pattern: 'patches', patternColor: '#1a1a1a', speed: 0.8, hoof: true },
  pig: { L: 1.0, H: 0.62, R: 0.31, neck: 0.12, neckUp: 0.3, head: 0.17, snout: 0.13, headDown: 0.25, ear: 'flop', tail: 0.12, tailR: 0.02, leg: 0.05, col: '#f0b0a8', belly: '#e8a098', muzzle: '#e89a92', speed: 0.8, hoof: true, disc: true },
  sheep: { L: 0.95, H: 0.75, R: 0.33, neck: 0.18, neckUp: 0.55, head: 0.12, snout: 0.13, headDown: 0.5, ear: 'side', tail: 0.12, tailR: 0.04, leg: 0.035, col: '#f2ede0', belly: '#ece6d6', head_col: '#2a2420', legCol: '#2a2420', wool: true, speed: 0.8, hoof: true },
  deer: { L: 1.15, H: 1.15, R: 0.22, neck: 0.36, neckUp: 0.72, head: 0.12, snout: 0.2, headDown: 0.5, ear: 'point', antlers: true, tail: 0.14, tailR: 0.035, tailUp: 0.3, leg: 0.04, col: '#a0683a', belly: '#e8d8c0', muzzle: '#3a2a20', pattern: 'spots', patternColor: '#f0e2c8', speed: 2.2, hoof: true },
  bear: { L: 1.45, H: 1.05, R: 0.45, neck: 0.22, neckUp: 0.4, head: 0.2, snout: 0.15, headDown: 0.3, ear: 'round', tail: 0.08, tailR: 0.05, leg: 0.1, col: '#4a3020', belly: '#3a2416', muzzle: '#7a5a40', speed: 1.2 },
  fox: { L: 0.62, H: 0.42, R: 0.12, neck: 0.15, neckUp: 0.6, head: 0.1, snout: 0.13, headDown: 0.2, ear: 'point', tail: 0.45, tailR: 0.065, tailUp: 0.15, bushy: true, leg: 0.028, col: '#d8682a', belly: '#f4ece0', muzzle: '#f4ece0', legCol: '#2a1a12', speed: 1.8 },
  rabbit: { L: 0.32, H: 0.2, R: 0.11, neck: 0.05, neckUp: 0.7, head: 0.08, snout: 0.035, headDown: 0.2, ear: 'long', tail: 0.05, tailR: 0.045, tailUp: 0.8, leg: 0.028, col: '#9a8270', belly: '#e8e0d4', speed: 1.4 },
};
const v3 = (a) => new THREE.Vector3(...a), addv = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
/** animal quadrúpede animado: G.animal('horse', { color, belly, pattern, size, seed }) — tronco, pescoço e cabeça num campo suave;
 *  pernas com duas articulações (joelho/jarrete) que dobram ao andar; crina e cauda em mechas */
export function animal(kind = 'dog', o = {}) {
  const sp = { ...(SPECIES[kind] || SPECIES.dog), ...o }, k = o.size ?? 1, L = sp.L * k, H = sp.H * k, R = sp.R * k, col = o.color ?? sp.col, belly = o.belly ?? sp.belly ?? col;
  const C = toColor(col), Bc = toColor(belly), Mc = toColor(sp.muzzle ?? col), Hc = sp.head_col ? toColor(sp.head_col) : null;
  const bodyY = H - R * 0.55, shoulderZ = L * 0.34, hipZ = -L * 0.34, legTop = bodyY - R * 0.35;
  // pescoço e cabeça
  const up = sp.neckUp ?? 0.55, nl = sp.neck * k, hd = sp.head * k, sn = sp.snout * k, hdn = sp.headDown ?? 0.4;
  const neckBase = [0, bodyY + R * 0.35, L * 0.42], neckTop = [0, neckBase[1] + nl * up, neckBase[2] + nl * Math.sqrt(1 - up * up) + R * 0.1];
  const headC = [0, neckTop[1] + hd * 0.35, neckTop[2] + hd * 0.25], hdir = [0, -Math.sin(hdn), Math.cos(hdn)];
  const snoutTip = addv(headC, hdir, hd * 0.55 + sn), jawC = addv(addv(headC, hdir, hd * 0.25 + sn * 0.35), [0, -1, 0], hd * 0.35);
  const parts = [
    S.ellipsoid([0, bodyY + R * 0.05, L * 0.2], [R * 0.95, R * 1.0, L * 0.3]),             // tórax
    S.ellipsoid([0, bodyY - R * 0.12, -L * 0.02], [R * 0.93, R * 0.92, L * 0.34]),         // barriga
    S.ellipsoid([0, bodyY + R * 0.04, -L * 0.27], [R * 0.92, R * 0.98, L * 0.27]),         // garupa
    S.ellipsoid([0, bodyY + R * 0.62, L * 0.3], [R * 0.32, R * 0.38, L * 0.2]),            // cernelha
    S.capsule(neckBase, neckTop, R * (sp.mane ? 0.75 : 0.62), hd * (sp.mane ? 0.72 : 0.62)),                                      // pescoço
    S.ellipsoid(headC, [hd * 0.72, hd * 0.78, hd * 0.85]),                                  // crânio
    S.capsule(addv(headC, hdir, hd * 0.2), snoutTip, hd * 0.55, Math.max(hd * 0.3, sn * 0.2)), // focinho
    S.ellipsoid(jawC, [hd * 0.5, hd * 0.32, hd * 0.55 + sn * 0.3]),                       // mandíbula / bochechas
  ];
  for (const s of [-1, 1]) {
    parts.push(S.ellipsoid([s * R * 0.5, bodyY - R * 0.25, shoulderZ], [R * 0.42, R * 0.82, R * 0.5]));   // escápula/ombro
    parts.push(S.ellipsoid([s * R * 0.52, bodyY - R * 0.1, hipZ], [R * 0.46, R * 0.9, R * 0.62]));       // anca/coxa
    parts.push(S.ellipsoid(addv(addv(headC, hdir, hd * 0.15), [s * hd * 0.5, hd * 0.22, 0]), [hd * 0.2, hd * 0.12, hd * 0.24])); // arcada dos olhos
  }
  // orelhas
  const earY = headC[1] + hd * 0.62, earZ = headC[2] - hd * 0.3;
  for (const s of [-1, 1]) { const ex = s * hd * 0.5;
    if (sp.ear === 'point') parts.push(S.capsule([ex, earY - hd * 0.15, earZ], [ex * 1.2, earY + hd * 0.6, earZ - hd * 0.08], hd * 0.17, hd * 0.03));
    else if (sp.ear === 'long') parts.push(S.capsule([ex * 0.6, earY - hd * 0.1, earZ], [ex * 1.0, earY + hd * 1.9, earZ - hd * 0.4], hd * 0.2, hd * 0.12));
    else if (sp.ear === 'round') parts.push(S.ball([ex * 1.05, earY, earZ], hd * 0.25));
    else if (sp.ear === 'side') parts.push(S.capsule([ex, earY - hd * 0.3, earZ], [ex * 2.0, earY - hd * 0.4, earZ - hd * 0.1], hd * 0.14, hd * 0.11));
    else parts.push(S.capsule([ex, earY - hd * 0.1, earZ], [ex * 1.35, earY - hd * 0.85, earZ + hd * 0.15], hd * 0.2, hd * 0.13)); }
  // cauda (nascimento no tronco)
  const tailBase = [0, bodyY + R * 0.5, -L * 0.52], tu = sp.tailUp ?? -0.6, tl = sp.tail * k;
  if (kind === 'pig') parts.push(S.torus([0, bodyY + R * 0.45, -L * 0.6], 0.03 * k, 0.01 * k));
  else if (!sp.mane) { const mid = [0, tailBase[1] + tl * (tu * 0.5), tailBase[2] - tl * 0.55], end = [0, tailBase[1] + tl * tu, tailBase[2] - tl * 0.8]; parts.push(S.capsule(tailBase, mid, sp.tailR * k, sp.tailR * k * (sp.bushy ? 1.9 : 0.9)), S.capsule(mid, end, sp.tailR * k * (sp.bushy ? 1.9 : 0.9), sp.tailR * k * (sp.bushy ? 1.2 : 0.5))); }
  let field = S.smooth(R * 0.3, ...parts); if (sp.wool) field = field.rough(R * 0.07, 10 / k);
  let body = F.sdf(field, { res: o.res ?? 80 }).mat('fur');
  // pelagem: dorso mais escuro, barriga clara, focinho e cabeça com cor própria, padrões
  const pc = toColor(sp.patternColor ?? '#2a1a10'), hv = v3(headC), dir = v3(hdir), tmp = new THREE.Color();
  body.paint((x, y, z) => { const p = new THREE.Vector3(x, y, z), rel = p.clone().sub(hv), along = rel.dot(dir), inHead = rel.length() < hd * 1.3 + sn || along > 0 && rel.clone().addScaledVector(dir, -along).length() < hd * 0.7;
    const dors = clamp01((y - bodyY) / (R * 1.1)), low = clamp01((bodyY - R * 0.5 - y) / (R * 0.4));
    tmp.copy(C).multiplyScalar(1 - dors * 0.16).lerp(Bc, low * (z > hipZ && z < shoulderZ + R ? 1 : 0.5));
    if (inHead && Hc) tmp.copy(Hc); if (inHead && along > hd * 0.45) tmp.lerp(Mc, clamp01((along - hd * 0.45) / (sn * 0.6 + 1e-3)));
    return [tmp.r, tmp.g, tmp.b]; });
  if (sp.pattern === 'patches') body.paint((x, y, z) => noise3(x * 4 / k, y * 4 / k, z * 4 / k, o.seed ?? 3) > 0.15 ? [pc.r, pc.g, pc.b] : null);
  if (sp.pattern === 'spots') body.paint((x, y, z) => y > bodyY && z < shoulderZ && noise3(x * 30 / k, y * 30 / k, z * 30 / k, 7) > 0.5 ? [pc.r, pc.g, pc.b] : null);
  if (sp.pattern === 'stripes') body.paint((x, y, z) => Math.sin(z * 60 / k + noise3(x * 8, y * 8, z * 8) * 3) > 0.55 && y > bodyY - R * 0.3 ? [C.r * 0.45, C.g * 0.45, C.b * 0.45] : null);
  // olhos, narinas, chifres, galhada, crina e cauda em mechas
  const extra = [], side = new THREE.Vector3(1, 0, 0);
  for (const s of [-1, 1]) { const ep = addv(addv(headC, hdir, hd * 0.32), [s * hd * 0.6, hd * 0.06, 0]);
    extra.push(F.sphere(hd * 0.14, { seg: 18 }).move(...ep).mat('eye', { color: '#120c08' }), F.sphere(hd * 0.04, { seg: 8 }).move(ep[0] + s * hd * 0.06, ep[1] + hd * 0.06, ep[2] + hd * 0.08).glow('#ffffff', 1.2)); }
  const nose = addv(snoutTip, hdir, Math.max(hd * 0.25, sn * 0.18) * 0.7);
  if (sp.hoof || sp.disc) for (const s of [-1, 1]) extra.push(F.sphere(Math.max(hd * 0.07, sn * 0.05), { seg: 10 }).scale(0.8, 1.2, 0.6).move(nose[0] + s * Math.max(hd * 0.14, sn * 0.1), nose[1] + hd * 0.02, nose[2]).mat('rubber', { color: '#140e0c' }));
  else extra.push(F.sphere(Math.max(hd * 0.16, sn * 0.12), { seg: 14 }).scale(1.3, 0.85, 0.75).move(nose[0], nose[1] + hd * 0.08, nose[2] - hd * 0.03).mat('rubber', { color: '#1a1210' }));
  if (sp.horns) for (const s of [-1, 1]) extra.push(F.tube([[s * hd * 0.45, earY, earZ + hd * 0.15], [s * hd * 0.95, earY + hd * 0.15, earZ + hd * 0.15], [s * hd * 1.05, earY + hd * 0.55, earZ + hd * 0.35]], hd * 0.08).taper(0.3).mat('ceramic', { color: '#e8e0c8' }));
  if (sp.antlers) for (const s of [-1, 1]) { const a0 = [s * hd * 0.32, earY + hd * 0.1, earZ + hd * 0.1], am = [s * hd * 0.85, earY + hd * 0.9, earZ - hd * 0.2], a1 = [s * hd * 1.25, earY + hd * 1.7, earZ - hd * 0.45]; const am2 = '#8a6a4a';
    extra.push(F.tube([a0, am, a1], hd * 0.06).taper(0.5).mat('wood', { color: am2 }), F.tube([am, [s * hd * 0.7, earY + hd * 1.55, earZ + hd * 0.3]], hd * 0.04).taper(0.4).mat('wood', { color: am2 }), F.tube([[s * hd * 1.05, earY + hd * 1.3, earZ - hd * 0.35], [s * hd * 1.6, earY + hd * 1.9, earZ - hd * 0.2]], hd * 0.035).taper(0.4).mat('wood', { color: am2 })); }
  if (sp.mane) { const mc = sp.mane, strands = [];
    const nR0 = R * 0.75, nR1 = hd * 0.72, nd = v3(neckTop).sub(v3(neckBase)).normalize(), nup = new THREE.Vector3(0, 1, 0).addScaledVector(nd, -nd.y).normalize();
    for (let i = 0; i <= 22; i++) { const t = i / 22, p = v3(neckBase).lerp(v3(neckTop), t).addScaledVector(nup, lerp(nR0, nR1, t) * 0.92), s = i % 3 === 0 ? -0.6 : 1, ln = lerp(R * 0.75, R * 0.45, t);
      strands.push(F.tube([p.toArray(), p.clone().addScaledVector(nup, R * 0.06).add(new THREE.Vector3(s * R * 0.18, 0, -R * 0.04)).toArray(), p.clone().add(new THREE.Vector3(s * R * 0.42, -ln * 0.55, -R * 0.08)).toArray(), p.clone().add(new THREE.Vector3(s * R * 0.5, -ln, -R * 0.06)).toArray()], R * 0.1)); }
    strands.push(F.tube([addv(headC, [0, hd * 0.7, -hd * 0.1]), addv(headC, [0, hd * 0.5, hd * 0.6]), addv(headC, [0, hd * 0.05, hd * 0.95])], hd * 0.15).taper(0.3)); // topete
    for (let i = 0; i < 7; i++) { const a = (i / 6 - 0.5) * 0.9, base = v3(tailBase).add(new THREE.Vector3(0, 0, R * 0.05));
      strands.push(F.tube([base.toArray(), base.clone().add(new THREE.Vector3(Math.sin(a) * tl * 0.12, -tl * 0.25, -tl * 0.32)).toArray(), base.clone().add(new THREE.Vector3(Math.sin(a) * tl * 0.22, -tl * 0.8, -tl * 0.42)).toArray(), base.clone().add(new THREE.Vector3(Math.sin(a) * tl * 0.25, -tl * 1.15, -tl * 0.35)).toArray()], sp.tailR * k * 0.75)); }
    extra.push(F.join(...strands).mat('hair', { color: mc })); }
  if (sp.tuft) { const end = [0, tailBase[1] + tl * tu, tailBase[2] - tl * 0.8]; extra.push(F.sphere(sp.tailR * k * 2.4, { seg: 12 }).scale(0.8, 1.6, 0.8).move(end[0], end[1] - sp.tailR * k * 2, end[2]).mat('hair', { color: '#2a2018' })); }
  body = F.join(body, ...extra);
  // pernas: parte de cima (pivô no tronco) + parte de baixo (pivô no joelho/jarrete), para dobrar ao andar
  const legCol = sp.legCol ? toColor(sp.legCol) : null;
  const legParts = (front) => { const t = sp.leg * k * (front ? 1 : 1.1), h0 = legTop, kneeY = front ? h0 * 0.42 : h0 * 0.36, kneeZ = front ? 0.01 * k : -h0 * 0.12;
    const top = [0, 0, 0], stifle = front ? [0, -(h0 - kneeY) * 0.5, -t * 0.4] : [0, -(h0 - kneeY) * 0.45, t * 2.2], knee = [0, -(h0 - kneeY), kneeZ];
    const upper = S.smooth(t * 0.9, S.capsule(top, stifle, t * (front ? 2.1 : 2.8), t * (front ? 1.6 : 1.9)), S.capsule(stifle, knee, t * (front ? 1.6 : 1.9), t * 1.05));
    const fz = front ? 0.0 : 0.02 * k, fet = [0, -kneeY + t * 2.2, fz], hoofY = -kneeY + t * 0.65;
    const lowerP = [S.capsule([0, 0, 0], fet, t * 1.0, t * 0.85), S.ball(fet, t * 1.05), S.capsule(fet, [0, hoofY + t * 0.5, fz + t * 0.6], t * 0.85, t * 0.8)];
    if (sp.hoof) lowerP.push(S.cyl([0, hoofY, fz + t * 0.55], t * 1.05, t * 1.3)); else lowerP.push(S.ellipsoid([0, hoofY - t * 0.1, fz + t * 1.0], [t * 1.25, t * 0.65, t * 1.7]));
    const lower = S.smooth(t * 0.6, ...lowerP);
    const um = F.sdf(upper, { res: 30 }).mat('fur'), lm = F.sdf(lower, { res: 30 }).mat('fur');
    const paintLeg = (m, off) => m.paint((x, y) => { const Y = y + off; tmp.copy(legCol || C); if (!legCol) tmp.multiplyScalar(0.96); if (sp.socks && Y < kneeY * 0.75 && !front) tmp.set(sp.socks); if (sp.hoof && Y < t * 1.3) tmp.set(sp.disc ? '#c89090' : '#2a2018'); return [tmp.r, tmp.g, tmp.b]; });
    paintLeg(um, h0); paintLeg(lm, kneeY); return { upper: um, lower: lm, knee }; };
  const legs = [[1, shoulderZ, true], [-1, shoulderZ, true], [1, hipZ, false], [-1, hipZ, false]].map(([s, z, fr]) => ({ x: s * R * 0.5, z, fr, ...legParts(fr) }));
  const build = () => { const root = new THREE.Group(), bm = body.mesh(); bm.name = 'corpo'; root.add(bm); root.userData.legs = []; root.userData.body = bm;
    for (const lg of legs) { const pivot = new THREE.Group(); pivot.name = 'perna'; pivot.position.set(lg.x, legTop, lg.z); pivot.add(lg.upper.mesh());
      const kp = new THREE.Group(); kp.name = 'joelho'; kp.position.set(...lg.knee); kp.add(lg.lower.mesh()); pivot.add(kp); root.add(pivot); root.userData.legs.push({ pivot, knee: kp, front: lg.fr, side: Math.sign(lg.x) }); }
    return root; };
  const update = (root, a, dt) => { const sp2 = a.speed || 0, f = clamp01(sp2 / (sp.speed || 1)); a.phase = (a.phase + dt * (1.5 + sp2 * 4.5 / Math.max(0.3, H))) % TAU; const amp = 0.5 * f;
    for (const l of root.userData.legs) { const ph = a.phase + (l.front ? 0 : PI) + (l.side > 0 ? 0 : PI); l.pivot.rotation.x = Math.sin(ph) * amp; l.knee.rotation.x = Math.max(0, Math.cos(ph)) * amp * (l.front ? 1.6 : -1.1); }
    const b = root.userData.body; b.position.y = Math.abs(Math.sin(a.phase)) * 0.02 * k * f + Math.sin(a.t * 1.6) * 0.004 * k; b.rotation.x = Math.sin(a.phase * 2) * 0.02 * f; };
  return new Rig(build, update, { name: kind, speed: sp.speed * k });
}
/** pássaro com asas batendo (voa em círculos com ai) */
export function bird(o = {}) {
  const c = o.color ?? '#3a5a9a', s = o.size ?? 1;
  const body = F.sdf(S.smooth(0.03, S.ellipsoid([0, 0, 0], [0.06 * s, 0.06 * s, 0.11 * s]).color(c), S.ball([0, 0.05 * s, 0.09 * s], 0.045 * s).color(c), S.capsule([0, 0, -0.08 * s], [0, 0.01 * s, -0.17 * s], 0.03 * s, 0.01 * s).color(c)), { res: 32 }).mat('fur')
    .add(F.cone(0.015 * s, 0.05 * s).rot(90, 0, 0).move(0, 0.045 * s, 0.155 * s).mat('ceramic', { color: '#e8b020' }), F.sphere(0.009 * s).move(0.03 * s, 0.065 * s, 0.11 * s).mat('eye', { color: '#000' }), F.sphere(0.009 * s).move(-0.03 * s, 0.065 * s, 0.11 * s).mat('eye', { color: '#000' }));
  const wing = F.extrude([[0, 0.05], [0.2, 0.02], [0.26, -0.03], [0, -0.06]].map(([x, y]) => [x * s, y * s]), 0.006).rot(90, 0, 0).mat('fur', { color: c });
  const build = () => { const root = new THREE.Group(); root.add(body.mesh()); root.userData.wings = [];
    for (const side of [-1, 1]) { const p = new THREE.Group(); p.position.set(side * 0.04 * s, 0.03 * s, 0); const w = wing.clone(); if (side < 0) w.mirror('x'); p.add(w.mesh()); root.add(p); root.userData.wings.push({ p, side }); } return root; };
  const update = (root, a) => { for (const w of root.userData.wings) w.p.rotation.z = w.side * Math.sin(a.t * 14) * 0.7; };
  return new Rig(build, update, { name: 'passaro', speed: 4, fly: true });
}
/** peixe que nada ondulando (deformação na GPU) */
export function fish(o = {}) {
  const c = o.color ?? '#e8742a', s = o.size ?? 1;
  const sh = F.sdf(S.smooth(0.02, S.ellipsoid([0, 0, 0], [0.04 * s, 0.07 * s, 0.14 * s]).color(c), S.capsule([0, 0, -0.12 * s], [0, 0, -0.2 * s], 0.012 * s, 0.004 * s).color(c), S.ellipsoid([0, 0, -0.23 * s], [0.006 * s, 0.07 * s, 0.04 * s]).color(c), S.ellipsoid([0, 0.07 * s, -0.02 * s], [0.005 * s, 0.035 * s, 0.05 * s]).color(c)), { res: 40 }).mat('carPaint', { color: '#ffffff' })
    .paint((x, y, z) => Math.sin(z * 120 / s) > 0.6 && Math.abs(y) < 0.06 * s ? '#f4f4f0' : null)
    .add(F.sphere(0.01 * s).move(0.03 * s, 0.02 * s, 0.09 * s).mat('eye', { color: '#000' }), F.sphere(0.01 * s).move(-0.03 * s, 0.02 * s, 0.09 * s).mat('eye', { color: '#000' }))
    .live(D.custom((p, n, t) => [Math.sin(p[2] * 25 - t * 8) * 0.03 * s * clamp01(-p[2] / (0.2 * s) + 0.3), 0, 0], (P, N, T, X) => X.vec3(X.sin(P.z.mul(25 / s).sub(T.mul(8))).mul(0.03 * s).mul(X.clamp(P.z.mul(-1 / (0.2 * s)).add(0.3), 0, 1)), 0, 0)));
  return sh.name('peixe');
}
/** alienígena humanoide (personagem com proporções e cor livres) */
export function alien(o = {}) { return new SpecMaker({ type: 'character', name: 'alien', params: { species: 'alien', skinColor: o.color ?? '#7ac87a', headScale: o.headScale ?? 1.45, eyeScale: o.eyeScale ?? 1.6, height: o.height ?? 1.5, build: -0.7, sex: 'm', hair: { style: 'bald' }, outfit: { shirt: o.suit ?? '#3a3f4a', shirtStyle: 'long', pants: o.suit ?? '#3a3f4a', pantsStyle: 'long', shoes: '#202020' }, antennae: o.antennae ?? true, ...o.params } }); }
/** gera um objeto de cena (spec) com a mesma interface .at().face().spawn() */
export class SpecMaker { constructor(spec) { this.spec = spec; } at(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; this.spec.position = [x, y, z]; return this; } face(ry = 0) { this.spec.rotation = [0, ry, 0]; return this; } spawn(o = {}) { return (o.game || Rig.GAME).spawn({ ...this.spec, ...o }); } }

export const G = { tree, TREE_KINDS, car: carParts, carDesign, carSimple: car, airplane: plane, plane, part, bus, truck, spaceship, rifle, pistol, wheel, cup, mug, plate, glass, bottle, vase, flower, pottedPlant, mushroom, cactus, crystal, rock, animal, bird, fish, alien, SPECIES: Object.keys(SPECIES), CAR_STYLES };
