/*! Nexo · veículos montados por peças (Model): carro com portas que abrem, vidros recortados, interior completo,
 *  rodas com calota/disco/pinça, avião com hélice, ailerons, profundor e leme, e uma biblioteca de peças (G.part.*).
 *
 *  const carro = G.car({ style:'sport', color:'#c21' })          // Model com peças nomeadas
 *  carro.part('porta_fe').color('#111')                            // edita uma peça
 *  carro.add('aerofolio', F.cube(1.4,0.04,0.25).mat('carPaint'), { at:[0,1.05,-2] })
 *  const e = carro.at(0,0,0).spawn({ scripts:['Vehicle'] }); e.animatePart('porta_fe', { ry:-65 })
 *
 *  Convenção: frente do veículo = +z, esquerda = +x (motorista à esquerda), y para cima. */
import { THREE, PI, TAU, clamp, clamp01, lerp, smoothstep as ss, rng } from './core.js';
import { registerMaterial } from './materials.js';
import { F, P, Shape, Model } from './forge.js';
import { design, V } from './variants.js';

registerMaterial('carGlass', { c: 0x22303a, r: 0.02, m: 0.1, transparent: true, opacity: 0.42, depthWrite: false, side: 2, phys: { clearcoat: 1, clearcoatRoughness: 0.02 } });
registerMaterial('lens', { c: 0xffffff, r: 0.02, m: 0, transparent: true, opacity: 0.22, depthWrite: false, phys: { clearcoat: 1, clearcoatRoughness: 0.01 } });
registerMaterial('carInterior', { c: 0x2a2a2e, r: 0.95, side: 2 });
registerMaterial('seatFabric', { tex: 'fabric', c: 0x2a2a2e, r: 0.9 });
registerMaterial('softPlastic', { c: 0x202124, r: 0.75, m: 0 });
registerMaterial('brakeDisc', { c: 0x8a8c90, r: 0.45, m: 0.9 });
registerMaterial('caliper', { c: 0xc21a1a, r: 0.35, m: 0.2, phys: { clearcoat: 0.6 } });
registerMaterial('mirrorGlass', { c: 0xdde4ea, r: 0.02, m: 1 });

const knots = (k, t) => { if (t <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const a = k[i - 1], b = k[i], u = (t - a[0]) / (b[0] - a[0] || 1), s = u * u * (3 - 2 * u); return lerp(a[1], b[1], s); } return k[k.length - 1][1]; };
const uniq = a => [...new Set(a.map(v => Math.round(v * 1e5) / 1e5))].sort((x, y) => x - y);
const range = (n, a = 0, b = 1) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));

// =============================================================================================
//  Superfície paramétrica espelhada: fn(t, u) → [x,y,z] do lado direito (x ≥ 0).
//  Recortes (vidros, portas, faróis) seguem linhas exatas da grade: bordas limpas, sem serrilhado.
// =============================================================================================
export class Surf {
  constructor(fn, T, U) { this.T = T; this.U = U; this.P = T.map(t => U.map(u => fn(t, u))); this._norm(); }
  _norm() { const { P } = this, nT = P.length, nU = P[0].length;
    this.N = P.map((row, i) => row.map((p, j) => { const a = P[Math.min(nT - 1, i + 1)][j], b = P[Math.max(0, i - 1)][j], c = P[i][Math.min(nU - 1, j + 1)], d = P[i][Math.max(0, j - 1)];
      const dt = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], du = [c[0] - d[0], c[1] - d[1], c[2] - d[2]]; const n = [du[1] * dt[2] - du[2] * dt[1], du[2] * dt[0] - du[0] * dt[2], du[0] * dt[1] - du[1] * dt[0]], l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l, n[2] / l]; })); }
  /** células que passam em pred(tMeio, uMeio, i, j) → Shape. o = { offset (m, ao longo da normal), flip (lado de dentro), sides:[1,-1] } */
  build(pred, o = {}) {
    const { P, N, T, U } = this, off = o.offset || 0, sides = o.sides || [1, -1], pos = [];
    const vx = (i, j, s) => { const p = P[i][j], n = N[i][j]; return [(p[0] + n[0] * off) * s, p[1] + n[1] * off, p[2] + n[2] * off]; };
    for (let i = 0; i < T.length - 1; i++) for (let j = 0; j < U.length - 1; j++) { if (!pred((T[i] + T[i + 1]) / 2, (U[j] + U[j + 1]) / 2, i, j)) continue;
      for (const s of sides) { const a = vx(i, j, s), b = vx(i + 1, j, s), c = vx(i + 1, j + 1, s), d = vx(i, j + 1, s), rev = (s < 0) !== !!o.flip;
        const tris = rev ? [a, b, c, a, c, d] : [a, c, b, a, d, c]; for (let k = 0; k < 6; k += 3) { const A = tris[k], B = tris[k + 1], C = tris[k + 2], ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
          if ((uy * wz - uz * wy) ** 2 + (uz * wx - ux * wz) ** 2 + (ux * wy - uy * wx) ** 2 < 1e-14) continue; pos.push(...A, ...B, ...C); } } }
    if (!pos.length) return new Shape([]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); const sh = F.from(g); sh.smoothAngle = o.smooth ?? 32; return sh;
  }
  /** tampa plana na ponta (i = 0 ou último anel) */
  cap(i, flipOut) { const ring = [...this.P[i].map(p => [p[0], p[1], p[2]]), ...this.P[i].slice().reverse().map(p => [-p[0], p[1], p[2]])], c = [0, 0, 0]; for (const p of ring) for (let k = 0; k < 3; k++) c[k] += p[k] / ring.length;
    const pos = []; for (let k = 0; k < ring.length; k++) { const a = ring[k], b = ring[(k + 1) % ring.length], t = flipOut ? [c, b, a] : [c, a, b]; for (const q of t) pos.push(...q); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); const sh = F.from(g); sh.smoothAngle = 20; return sh; }
  /** ponto da superfície por parâmetro (interpolado) */
  at(t, u, side = 1) { const { T, U, P } = this; let i = T.findIndex(v => v >= t); if (i <= 0) i = 1; let j = U.findIndex(v => v >= u); if (j <= 0) j = 1;
    const ft = (t - T[i - 1]) / ((T[i] - T[i - 1]) || 1), fu = (u - U[j - 1]) / ((U[j] - U[j - 1]) || 1), L = (a, b, k) => a.map((v, q) => lerp(v, b[q], k));
    const p = L(L(P[i - 1][j - 1], P[i][j - 1], ft), L(P[i - 1][j], P[i][j], ft), fu); return [p[0] * side, p[1], p[2]]; }
}

// =============================================================================================
//  Peças (G.part.*)
// =============================================================================================
/** roda completa: pneu com banda, aro com lábio, raios ('spokes'|'sport'|'mesh'|'steel'+calota|'classic'), porca, disco e pinça.
 *  Eixo em x, face externa em +x (use mirror('x') para o lado esquerdo... G.car já faz). */
export function wheel(o = {}) {
  const R = o.radius ?? 0.33, w = o.width ?? 0.235, rimR = R * (o.rimRatio ?? 0.64), style = o.rims ?? 'spokes', n = o.spokes ?? 5, rc = o.rimColor ?? (style === 'steel' ? '#2a2c30' : '#c9cbce');
  const tire = F.lathe([[rimR * 0.97, -w * 0.46], [R * 0.86, -w * 0.5], [R * 0.97, -w * 0.43], [R, -w * 0.3], [R, w * 0.3], [R * 0.97, w * 0.43], [R * 0.86, w * 0.5], [rimR * 0.97, w * 0.46]], { seg: 64 }).mat('tire');
  tire.displace((x, y, z) => { const r = Math.hypot(x, z); if (r < R * 0.985) return 0; const a = Math.atan2(z, x); return -(Math.abs(y) < w * 0.06 || Math.abs(Math.abs(y) - w * 0.2) < w * 0.03 ? 0.007 : Math.max(0, Math.sin(a * 40 + Math.sign(y) * 0.6)) > 0.85 ? 0.005 : 0); });
  const barrel = F.lathe([[rimR * 0.9, -w * 0.42], [rimR, -w * 0.44], [rimR * 1.02, -w * 0.38], [rimR * 0.95, -w * 0.32], [rimR * 0.95, w * 0.3], [rimR * 1.03, w * 0.38], [rimR * 1.03, w * 0.44], [rimR * 0.93, w * 0.42]], { seg: 48 }).mat('chromeTrim', { color: rc });
  const face = w * 0.3, parts = [tire, barrel];
  if (style === 'steel' || style === 'hubcap') {
    parts.push(F.lathe([[0, face + 0.02], [rimR * 0.5, face + 0.018], [rimR * 0.85, face + 0.008], [rimR * 0.97, face - 0.01], [rimR * 0.97, face - 0.02]], { seg: 40 }).mat('chromeTrim', { color: o.capColor ?? '#d6d8db' }).name('calota'));
    parts.push(F.cyl(0.03, 0.03, 0.012, { seg: 12 }).radial(8, 'y', rimR * 0.68).move(0, face + 0.012, 0).mat('blackPlastic'));
  } else {
    const disk = F.cyl(rimR * 0.95, rimR * 0.95, 0.012, { seg: 40 }).move(0, face - 0.03, 0).mat('chromeTrim', { color: '#3a3c40' }); parts.push(disk);
    let sp;
    if (style === 'sport') sp = F.cube(rimR * 0.9, 0.028, 0.035, { bevel: 0.006 }).move(rimR * 0.47, 0, 0).radial(n * 2, 'y');
    else if (style === 'mesh') sp = F.cube(rimR * 1.85, 0.02, 0.014).radial(16, 'y').add(F.torus(rimR * 0.6, 0.012, { ts: 40 }));
    else if (style === 'classic') sp = F.cube(rimR * 0.92, 0.024, 0.016).move(rimR * 0.46, 0, 0).radial(n * 4, 'y');
    else sp = F.join(F.cube(rimR * 0.92, 0.035, 0.03, { bevel: 0.008 }).move(rimR * 0.46, 0, 0.022).rot(0, -4, 0), F.cube(rimR * 0.92, 0.035, 0.03, { bevel: 0.008 }).move(rimR * 0.46, 0, -0.022).rot(0, 4, 0)).taper(0.75, 'x').radial(n, 'y');
    parts.push(sp.move(0, face, 0).mat('chromeTrim', { color: rc }));
    parts.push(F.cyl(rimR * 0.24, rimR * 0.26, 0.04, { seg: 24 }).move(0, face + 0.01, 0).mat('chromeTrim', { color: rc }), F.cyl(rimR * 0.13, rimR * 0.13, 0.01, { seg: 20 }).move(0, face + 0.032, 0).mat('chromeTrim', { color: o.logo ?? '#202226' }).name('emblema'));
    parts.push(F.cyl(0.011, 0.011, 0.03, { seg: 6 }).radial(5, 'y', rimR * 0.17).move(0, face + 0.02, 0).mat('chromeTrim'));
    // disco de freio ventilado e pinça (aparecem pelos raios)
    parts.push(F.lathe([[rimR * 0.3, -0.014], [rimR * 0.82, -0.014], [rimR * 0.82, 0.014], [rimR * 0.3, 0.014], [rimR * 0.3, -0.014]], { seg: 40, smooth: 20 }).move(0, -0.01, 0).mat('brakeDisc'));
    parts.push(F.cube(rimR * 0.42, 0.06, 0.12, { bevel: 0.015 }).bend(30, 'z', 'x').move(rimR * 0.64, 0.01, 0).rot(0, 60, 0).mat('caliper', { color: o.caliper ?? '#c21a1a' }));
  }
  return F.join(...parts).rot(0, 0, -90).name('roda');
}
/** altura total do banco (topo do encosto/apoio de cabeça) acima da base: usada para caber sob o teto */
export const seatHeight = (o = {}) => { const h = o.height ?? 0.3, bh = o.back ?? 0.56, rb = (o.recline ?? -14) * PI / 180; return h + 0.05 + bh * Math.cos(rb) + ((o.headrest ?? true) ? (o.sport ? 0.16 : 0.2) : 0.02); };
/** banco de carro: { color, w:0.52, sport:false, height:0.3, back:0.56, recline:-14, headrest:true } — assento em y=0, frente +z */
export function seat(o = {}) {
  const w = o.w ?? 0.52, c = o.color ?? '#2a2a2e', m = o.material ?? 'seatFabric', sport = !!o.sport, h = o.height ?? 0.3, rb = o.recline ?? -14, bh = o.back ?? 0.56, hr = o.headrest ?? true;
  const cushion = F.cube(w, 0.13, 0.52, { bevel: 0.05 }).move(0, h, 0.04), bolL = F.cube(0.08, 0.09, 0.5, { bevel: 0.035 }).move(w / 2 - 0.04, h + 0.07, 0.04), bolR = bolL.clone().mirror('x');
  const back = F.cube(w, bh, 0.13, { bevel: 0.05 }).move(0, bh / 2, 0).rot(rb, 0, 0).move(0, h + 0.05, -0.2), bb = F.cube(0.08, bh * 0.75, 0.12, { bevel: 0.035 }).move(w / 2 - 0.04, bh * 0.46, 0.05).rot(rb, 0, 0).move(0, h + 0.05, -0.2);
  const ra = rb * PI / 180, by = h + 0.05 + bh * Math.cos(ra), bz = -0.2 + bh * Math.sin(ra); // topo do encosto (o apoio de cabeça acompanha altura e inclinação)
  const head = !hr ? null : sport ? F.cube(0.3, 0.18, 0.1, { bevel: 0.04 }).rot(rb, 0, 0).move(0, by + 0.07, bz - 0.01) : F.cube(0.26, 0.16, 0.09, { bevel: 0.035 }).rot(rb, 0, 0).move(0, by + 0.12, bz - 0.02);
  const posts = sport || !hr ? null : F.cyl(0.008, 0.008, 0.1).move(-0.07, by + 0.03, bz - 0.01).add(F.cyl(0.008, 0.008, 0.1).move(0.07, by + 0.03, bz - 0.01)).mat('chromeTrim');
  const rails = F.cube(0.04, 0.05, 0.5).move(w * 0.3, h - 0.09, 0.02).add(F.cube(0.04, 0.05, 0.5).move(-w * 0.3, h - 0.09, 0.02)).add(F.cube(w * 0.7, 0.1, 0.3).move(0, h - 0.12, 0)).mat('softPlastic');
  return F.join(F.join(...[cushion, bolL, bolR, back, bb, bb.clone().mirror('x'), head].filter(Boolean)).mat(m, { color: c }), posts, rails).name('banco');
}
/** volante: { r:0.185, color } — em volta da origem, de frente para +z (o motorista fica em −z) */
export function steeringWheel(o = {}) {
  const r = o.r ?? 0.185, c = o.color ?? '#1b1b1d';
  const rim = F.torus(r, 0.021, { ts: 48, rs: 12 }).rot(90, 0, 0).mat('leather', { color: c });
  const spokes = F.join(F.cube(r * 1.0, 0.035, 0.02, { bevel: 0.008 }).move(r * 0.5, 0, 0), F.cube(r * 1.0, 0.035, 0.02, { bevel: 0.008 }).move(-r * 0.5, 0, 0), F.cube(0.035, r * 0.9, 0.02, { bevel: 0.008 }).move(0, -r * 0.48, 0)).mat('softPlastic');
  const hub = F.cyl(r * 0.36, r * 0.4, 0.06, { seg: 28 }).rot(90, 0, 0).move(0, -0.01, 0.01).mat('softPlastic'), logo = F.cyl(0.028, 0.028, 0.01, { seg: 20 }).rot(90, 0, 0).move(0, -0.005, 0.045).mat('chromeTrim');
  return F.join(rim, spokes, hub, logo).name('volante');
}
/** retrovisor externo: lado +1 (esquerda, x>0) ou −1 */
export function sideMirror(side = 1, o = {}) {
  const c = o.color ?? '#9a1c1c', housing = F.from(new THREE.SphereGeometry(1, 20, 12, 0, PI)).scale(0.1, 0.06, 0.055).add(F.cube(0.2, 0.12, 0.012, { bevel: 0.004 }).move(0, 0, -0.006)).mat('carPaint', { color: c });
  const glass = F.cube(0.18, 0.1, 0.004).move(0, 0, -0.012).mat('mirrorGlass'), stalk = F.cube(0.08, 0.03, 0.05, { bevel: 0.01 }).move(-0.1, -0.02, 0.01).mat('blackPlastic');
  const m = F.join(housing, glass, stalk).move(0.1, 0, 0); if (side < 0) m.mirror('x'); return m.name('retrovisor');
}
/** painel: { w, color, screen:true } — centrado em x=0, borda do motorista em +x */
export function dashboard(o = {}) {
  const w = o.w ?? 1.5, c = o.color ?? '#1c1d20', xd = o.driverX ?? w * 0.27;
  const top = F.cube(w, 0.2, 0.5, { bevel: 0.06 }).mat('softPlastic', { color: c }), lower = F.cube(w * 0.96, 0.22, 0.3, { bevel: 0.05 }).move(0, -0.2, -0.08).mat('softPlastic', { color: c });
  const hood = F.cube(0.42, 0.08, 0.2, { bevel: 0.03 }).move(xd, 0.12, -0.12).mat('softPlastic', { color: c });
  const gauges = F.join(F.cyl(0.065, 0.065, 0.01, { seg: 28 }).rot(80, 0, 0).move(xd - 0.09, 0.09, -0.2), F.cyl(0.065, 0.065, 0.01, { seg: 28 }).rot(80, 0, 0).move(xd + 0.09, 0.09, -0.2)).glow('#9ad0ff', 1.6);
  const needle = F.cube(0.004, 0.05, 0.004).rot(0, 0, 40).move(xd - 0.09, 0.1, -0.207).add(F.cube(0.004, 0.05, 0.004).rot(0, 0, -30).move(xd + 0.09, 0.1, -0.207)).glow('#ff5a2a', 3);
  const screen = o.screen === false ? null : F.cube(0.26, 0.15, 0.02, { bevel: 0.006 }).move(0, 0.05, -0.25).rot(-12, 0, 0).glow('#2a6aa8', 1.2).name('tela');
  const vents = F.cube(0.12, 0.05, 0.02, { bevel: 0.008 }).move(0.2, -0.02, -0.26).add(F.cube(0.12, 0.05, 0.02, { bevel: 0.008 }).move(-0.2, -0.02, -0.26), F.cube(0.1, 0.05, 0.02, { bevel: 0.008 }).move(w * 0.42, -0.02, -0.24), F.cube(0.1, 0.05, 0.02, { bevel: 0.008 }).move(-w * 0.42, -0.02, -0.24)).mat('chromeTrim', { color: '#5a5c60' });
  const glove = F.cube(0.36, 0.14, 0.01).move(-xd, -0.2, -0.235).mat('softPlastic', { color: '#2a2b2e' });
  return F.join(top, lower, hood, gauges, needle, screen, vents, glove).name('painel');
}
/** console central com câmbio e freio de mão */
export function consoleUnit(o = {}) {
  const L = o.length ?? 0.8, c = o.color ?? '#1c1d20';
  return F.join(F.cube(0.2, 0.22, L, { bevel: 0.04 }).mat('softPlastic', { color: c }), F.cube(0.18, 0.06, 0.3, { bevel: 0.03 }).move(0, 0.13, -L * 0.3).mat('leather', { color: '#2a2a2e' }),
    F.cyl(0.008, 0.01, 0.14).move(0, 0.18, L * 0.2).mat('chromeTrim'), F.sphere(0.03, { seg: 16 }).scale(1, 1.2, 1).move(0, 0.26, L * 0.2).mat('leather', { color: '#111' }),
    F.cube(0.035, 0.03, 0.2, { bevel: 0.012 }).rot(-15, 0, 0).move(0.05, 0.14, -0.02).mat('softPlastic', { color: '#2a2a2e' })).name('console');
}
/** hélice: n pás em volta do eixo z, com cone (spinner) */
export function propeller(o = {}) {
  const r = o.radius ?? 0.95, n = o.blades ?? 2, c = o.color ?? '#1c1c1e';
  const blade = F.cube(0.12, r, 0.025, { seg: 8 }).taper(0.45, 'y').twist(28, 'y').move(0, r / 2 + 0.05, 0).mat('gunMetal', { color: c }).paint((x, y) => y > r * 0.92 ? '#e8c020' : null);
  const spinner = F.lathe([[0, 0], [0.16, 0], [0.15, 0.08], [0.1, 0.2], [0.03, 0.28], [0, 0.3]], { seg: 32 }).rot(90, 0, 0).mat('carPaint', { color: o.spinner ?? '#d8d8d8' });
  return F.join(blade.radial(n, 'z'), spinner).name('helice');
}
/** perfil de asa (NACA 4 dígitos simétrico/arqueado) como lista 2D [x, y], corda 1 em x de 0 (bordo de ataque) a 1 */
export function airfoil(n = 24, thick = 0.12, camber = 0.03) {
  const up = [], lo = []; for (let i = 0; i <= n; i++) { const x = (1 - Math.cos(i / n * PI)) / 2, yt = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4), yc = camber * (x < 0.4 ? (2 * 0.4 * x - x * x) / 0.16 : ((1 - 0.8) + 2 * 0.4 * x - x * x) / 0.36);
    up.push([x, yc + yt]); lo.push([x, yc - yt]); }
  return [...up, ...lo.reverse().slice(1, -1)];
}
/** asa: loft do perfil da raiz à ponta. { span, root, tip, sweep (m), dihedral (graus), thick } → ao longo de +x, bordo de ataque em +z */
export function wing(o = {}) {
  const span = o.span ?? 4, root = o.root ?? 1.5, tip = o.tip ?? 1.0, sweep = o.sweep ?? 0.15, dih = (o.dihedral ?? 4) * PI / 180, af = airfoil(o.points ?? 20, o.thick ?? 0.13, o.camber ?? 0.025), N = o.sections ?? 6, secs = [];
  for (let i = 0; i <= N; i++) { const k = i / N, ch = lerp(root, tip, k), x = (o.x0 ?? 0) + span * k, dz = sweep * k, yy = Math.tan(dih) * span * k;
    secs.push(af.map(([u, v]) => [x, yy + v * ch, -(u * ch) + ch * 0.25 - dz + (o.z0 ?? 0)])); }
  return F.loft(secs, { smooth: 40 }).name('asa');
}

// =============================================================================================
//  Carro
// =============================================================================================
const CAR = {
  sedan: { L: 4.7, W: 1.84, top: [[0, 0.92], [0.04, 1.0], [0.15, 1.04], [0.23, 1.09], [0.34, 1.41], [0.41, 1.46], [0.6, 1.46], [0.665, 1.4], [0.78, 1.04], [0.9, 0.94], [0.97, 0.86], [1, 0.74]], belt: 1.0, fo: 0.95, ro: 1.05, R: 0.34, clear: 0.16, doors: 4 },
  hatch: { L: 4.1, W: 1.78, top: [[0, 0.95], [0.02, 1.1], [0.08, 1.42], [0.22, 1.5], [0.56, 1.5], [0.72, 1.07], [0.9, 0.95], [0.97, 0.87], [1, 0.75]], belt: 1.0, fo: 0.85, ro: 0.72, R: 0.32, clear: 0.15, doors: 4 },
  suv: { L: 4.75, W: 1.94, top: [[0, 1.08], [0.02, 1.35], [0.07, 1.72], [0.2, 1.8], [0.58, 1.8], [0.72, 1.27], [0.9, 1.15], [0.97, 1.07], [1, 0.94]], belt: 1.18, fo: 0.95, ro: 0.95, R: 0.38, clear: 0.24, doors: 4 },
  sport: { L: 4.5, W: 1.94, top: [[0, 0.84], [0.06, 0.95], [0.3, 1.12], [0.44, 1.22], [0.6, 1.2], [0.72, 0.95], [0.9, 0.81], [0.97, 0.72], [1, 0.6]], belt: 0.88, fo: 1.05, ro: 0.95, R: 0.35, clear: 0.12, doors: 2 },
  van: { L: 4.95, W: 1.96, top: [[0, 1.0], [0.02, 1.95], [0.06, 2.02], [0.78, 2.02], [0.86, 1.36], [0.94, 1.16], [0.98, 1.06], [1, 0.92]], belt: 1.12, fo: 0.85, ro: 0.9, R: 0.35, clear: 0.2, doors: 4 },
  pickup: { L: 5.25, W: 1.92, top: [[0, 1.08], [0.36, 1.1], [0.37, 1.7], [0.39, 1.8], [0.62, 1.82], [0.74, 1.28], [0.92, 1.16], [0.98, 1.08], [1, 0.95]], belt: 1.15, fo: 0.95, ro: 1.0, R: 0.39, clear: 0.26, bed: 0.36, doors: 4 },
};
export const CAR_STYLES = Object.keys(CAR);
/**
 * carro por peças: G.car({ style:'sedan'|'hatch'|'suv'|'sport'|'van'|'pickup', color, glass, rims:'spokes'|'sport'|'mesh'|'classic'|'steel',
 *   rimColor, caliper, interior:'#2a2a2e', seats:'#2a2a2e', roof (cor do teto), stripe (faixa), lights:true, length, width, wheelRadius })
 * Peças: corpo, interior, volante, porta_fe/fd/te/td, roda_fe/fd/te/td, retrovisor_e/d, farol, lanterna. Soquetes: motorista, passageiro, entrada_e, entrada_d, olhos.
 */
export function car(o = {}) {
  const style = CAR[o.style] ? o.style : 'sedan', c = { ...CAR[style], top: CAR[style].top.map(k => k.slice()) }; if (o.length) c.L = o.length; if (o.width) c.W = o.width; if (o.wheelRadius) c.R = o.wheelRadius;
  const color = o.color ?? '#9a1c1c', L = c.L, W = c.W, R = c.R, Ra = R * 1.17, zf = L / 2 - c.fo, zr = -L / 2 + c.ro, inter = o.interior ?? '#2c2c30';
  const top = t => knots(c.top, t), belt = t => Math.min(top(t) - 0.03, c.belt + (0.5 - t) * 0.05), y0 = t => c.clear + 0.13 * ss(0.9, 1, t) + 0.15 * ss(0.12, 0, t), zOf = t => -L / 2 + t * L, tOf = z => (z + L / 2) / L;
  const plan = t => Math.max(0.64, Math.pow(1 - Math.pow(Math.abs(2 * t - 1), 8), 0.3));
  // ---- cabine: limites dos vidros, portas, bancos (função: é recalculada quando o teto é ajustado)
  const four = (o.doors ?? c.doors) >= 4, pw = 0.016, openTop = (o.top ?? o.roofType) === 'open';
  const layout = () => {
    let tA = 1, tC = 0, maxTop = 0; for (let i = 0; i <= 400; i++) { const t = i / 400; if (c.bed && t < c.bed + 0.012) continue; if (top(t) - belt(t) > 0.16) { tA = Math.min(tA, t); tC = Math.max(tC, t); } maxTop = Math.max(maxTop, top(t)); }
    let tR0 = 1, tR1 = 0; for (let i = 0; i <= 400; i++) { const t = i / 400; if (t > tA && t < tC && top(t) >= maxTop - 0.035) { tR0 = Math.min(tR0, t); tR1 = Math.max(tR1, t); } }
    const tSw0 = tA + 0.035, tSw1 = tC - 0.045, tB = lerp(tSw0, tSw1, style === 'van' ? 0.6 : style === 'pickup' ? 0.5 : 0.52), tQ = lerp(tSw0, tSw1, 0.3);
    const tWs0 = tR1 + 0.006, tWs1 = tC - 0.012, tRw0 = c.bed ? 0 : tA + 0.01, tRw1 = c.bed ? 0 : tR0 - 0.006;
    const dashZ = zOf(tWs1) - 0.22, dashY = belt(tWs1) - 0.06, swZ = dashZ - 0.36, zSF = Math.min(zOf(tB) + (four ? 0.28 : 0.1), swZ - 0.52), zRear = Math.min(zOf(tB) - 0.5, zSF - 0.62), cab0 = zOf(tA) + (c.bed ? 0.05 : 0.12), hasRear = four && zRear - 0.36 > cab0, hasShelf = !hasRear && zSF - 0.95 > cab0;
    return { hasRear, hasShelf, tA, tC, maxTop, tR0, tR1, tSw0, tSw1, tB, tQ, tWs0, tWs1, tRw0, tRw1, dashZ, dashY, swZ, zSF, zRear };
  };
  // ---- bancos x teto: o conjunto se ajusta sozinho (banco alto → teto sobe; sem altura pedida → o banco desce antes)
  const sp = { height: o.seatHeight ?? (style === 'sport' ? 0.24 : 0.3), back: o.seatBack ?? (style === 'sport' ? 0.52 : 0.56), recline: o.recline ?? (style === 'sport' ? -18 : -14), headrest: o.headrest ?? true, sport: style === 'sport' };
  const floorY = c.clear + 0.16, headroom = o.headroom ?? (style === 'sport' ? 0.74 : 0.8), fit = { seatLowered: 0, roofRaised: 0 };
  let Y = layout();
  if (!openTop) for (let it = 0; it < 4; it++) {
    const seatTop = floorY + sp.height + 0.07, need = Math.max(seatTop + headroom, floorY + seatHeight(sp) + 0.05) + 0.035;
    let d = need - top(tOf(Y.zSF - 0.2));
    if (Y.hasRear) d = Math.max(d, floorY + 0.33 + headroom - 0.06 + 0.035 - top(tOf(Y.zRear - 0.25)));
    if (d <= 0.004) break;
    if (it === 0 && o.seatHeight === undefined && o.fit !== 'roof') { const dh = Math.min(d, Math.max(0, sp.height - 0.17)); sp.height -= dh; fit.seatLowered += dh; d -= dh; if (d <= 0.004) continue; }
    for (const k of c.top) { const wgt = clamp01((k[1] - c.belt - 0.04) / 0.22); k[1] += d * wgt; } fit.roofRaised += d; Y = layout();
  }
  const { tA, tC, tR0, tR1, tSw0, tSw1, tB, tQ, tWs0, tWs1, tRw0, tRw1 } = Y;
  const archF = tOf(zf - Ra * 1.06), archR = tOf(zr + Ra * 1.06), tFD1 = Math.min(tSw1 + 0.03, archF - 0.008), tFD0 = four ? tB + pw / 2 : tQ + pw / 2, tRD0 = Math.max(tSw0 - 0.01, archR + 0.006), tRD1 = tB - pw / 2;
  const uS0 = 0.53, uS1 = 0.78, uWs = 0.84, uD0 = 0.25, uD1 = 0.815, g = 0.0025;
  // ---- grade
  const T = uniq([...range(84), tA, tC, tSw0, tSw1, tB - pw / 2, tB + pw / 2, tQ - pw / 2, tQ + pw / 2, tWs0, tWs1, tRw0, tRw1, tR0, tR1, tFD0, tFD0 + g, tFD1 - g, tFD1, tRD0, tRD0 + g, tRD1 - g, tRD1, archF, archR,
    0.004, 0.05, 0.93, 0.945, 0.988, 0.995, ...(c.bed ? [c.bed, c.bed + 0.02] : [])].filter(v => v >= 0 && v <= 1));
  const U = uniq([...range(12, 0, 0.5), ...range(18, 0.5, 1), uS0, uS1, uS1 + 0.012, uWs, uD0, uD0 + 0.006, uD1 - 0.006, uD1, 0.12, 0.2, 0.34, 0.36, 0.37, 0.45, 0.47, 0.475, 0.18, 0.24]);
  const arch = (x, y, z) => { for (const za of [zf, zr]) { const dz = z - za; if (Math.abs(dz) < Ra && x > W / 2 * 0.58) { const ay = R + Math.sqrt(Ra * Ra - dz * dz) * 0.98; if (y < ay) y = lerp(y, ay, clamp01((x - W / 2 * 0.58) / (W / 2 * 0.12))); } } return y; };
  const sec = (t, u) => { const z = zOf(t), tp = top(t), b = belt(t), bot = y0(t), Wl = W / 2 * plan(t), Wb = Wl * 0.965, Wc = Wl * 0.74;
    if (u <= 0.5) { const th = u / 0.5 * PI / 2, x = Math.pow(Math.sin(th), 0.4) * Wl, y = b - Math.pow(Math.cos(th), 0.4) * (b - bot); return [x, arch(x, y, z), z]; }
    const th = (u - 0.5) / 0.5 * PI / 2, hu = Math.max(0.025, tp - b), sy = Math.pow(Math.sin(th), 2 / 3), cx = Math.pow(Math.cos(th), 2 / 3); return [cx * lerp(Wb, Wc, Math.pow(sy, 0.8)), b + sy * hu, z]; };
  const S = new Surf(sec, T, U);
  // ---- classificação das células
  const inBed = (t, u) => c.bed && t < c.bed && u > 0.5;
  const sideWin = t => t > tSw0 && t < tSw1 && Math.abs(t - (four ? tB : tQ)) > pw / 2;
  const cut = (t, u) => openTop && u > 0.505 && t > tA - 0.03 && t < tWs0 - 0.004; // conversível: sem teto, colunas e vidros laterais/traseiro
  const isGlass = (t, u) => !cut(t, u) && ((u > uS0 && u < uS1 && sideWin(t)) || (u > uWs && t > tWs0 && t < tWs1) || (!c.bed && tRw1 - tRw0 > 0.02 && u > uWs && t > tRw0 && t < tRw1) || (c.bed && t > c.bed && t < c.bed + 0.02 && u > 0.6 && u < 0.95));
  const doorOf = (t, u) => u > uD0 && u < uD1 ? (t > tFD0 && t < tFD1 ? 'f' : four && t > tRD0 && t < tRD1 ? 't' : null) : null;
  const doorEdge = (t, u) => u < uD0 + 0.006 || u > uD1 - 0.006 || (t < tFD0 + g || t > tFD1 - g) && doorOf(t, u) === 'f' || (t < tRD0 + g || t > tRD1 - g) && doorOf(t, u) === 't';
  const paint = (t, u) => !inBed(t, u) && !isGlass(t, u) && !cut(t, u);
  const cabinZone = t => t > tSw0 - 0.06 && t < tC + 0.08;
  // ---- corpo
  const body = S.build((t, u) => paint(t, u) && !doorOf(t, u)).mat('carPaint', { color });
  body.add(S.cap(0, true).mat('carPaint', { color }), S.cap(T.length - 1, false).mat('carPaint', { color }));
  const glassMat = ['carGlass', { color: o.glass ?? '#22303a' }];
  const parts = { corpo: [body, S.build((t, u) => isGlass(t, u) && !doorOf(t, u), { offset: 0.002 }).mat(...glassMat)] };
  // forro interno (teto, colunas, laterais da cabine)
  parts.corpo.push(S.build((t, u) => paint(t, u) && !doorOf(t, u) && cabinZone(t) && u > 0.3, { offset: -0.03, flip: true }).mat('carInterior', { color: o.headliner ?? '#bdb6a8' }));
  // frisos: moldura dos vidros, colunas pretas, soleiras, para-choques
  const trim = [];
  trim.push(S.build((t, u) => !cut(t, u) && sideWin(t) && ((u > uS1 && u < uS1 + 0.012) || (u > 0.5 && u < uS0)) && !doorOf(t, u), { offset: 0.002 }));
  trim.push(S.build((t, u) => !cut(t, u) && Math.abs(t - (four ? tB : tQ)) < pw / 2 && u > uS0 && u < uS1, { offset: 0.0025 }));
  trim.push(S.build((t, u) => t > archR + 0.02 && t < archF - 0.02 && u > 0.18 && u < 0.24, { offset: 0.003 }));
  trim.push(S.build((t, u) => (t > 0.96 || t < 0.04) && u < 0.2 && u > 0.12, { offset: 0.004 }));
  parts.corpo.push(F.join(...trim.filter(Boolean)).mat('blackPlastic'));
  // faróis (refletor cromado + lâmpada + lente) e lanternas
  const headP = (t, u) => t > 0.93 && t < 0.995 && u > 0.34 && u < 0.475, lampP = (t, u) => t > 0.945 && t < 0.988 && u > 0.37 && u < 0.45, tailP = (t, u) => t > 0.004 && t < 0.05 && u > 0.36 && u < 0.47;
  parts.farol = [S.build(headP, { offset: 0.004 }).mat('chromeTrim', { color: '#8a8e94' }), S.build(lampP, { offset: 0.008 }).glow(o.lights === false ? '#555' : '#fff4dc', o.lights === false ? 0.2 : 4), S.build(headP, { offset: 0.013 }).mat('lens')];
  parts.lanterna = [S.build(tailP, { offset: 0.005 }).glow('#ff1a0a', 1.6), S.build(tailP, { offset: 0.01 }).mat('lens')];
  // grade, placas, escapamento, para-brisa (limpadores), antena, fundo, caixas de roda
  const fy = (y0(1) + belt(1)) / 2, misc = [];
  misc.push(F.cube(W * 0.42, Math.max(0.1, (belt(1) - y0(1)) * 0.42), 0.04, { bevel: 0.012 }).move(0, fy, L / 2 + 0.012).mat('blackPlastic').name('grade'));
  misc.push(F.cube(W * 0.4, 0.008, 0.02).array(5, [0, 0.022, 0]).move(0, fy - 0.045, L / 2 + 0.03).mat('chromeTrim'));
  misc.push(F.cube(W * 0.44, 0.012, 0.012).move(0, fy + Math.max(0.05, (belt(1) - y0(1)) * 0.21), L / 2 + 0.03).mat('chromeTrim'));
  for (const zs of [1, -1]) misc.push(F.cube(0.52, 0.12, 0.012).move(0, zs > 0 ? y0(1) + 0.06 : y0(0) + 0.12, zs * (L / 2 + 0.008)).mat('paper', { color: '#f2f2ee' }).paint((x, y) => Math.abs(y - (zs > 0 ? y0(1) + 0.09 : y0(0) + 0.15)) < 0.012 ? '#1a4aa0' : null).name('placa'));
  misc.push(F.cyl(0.035, 0.035, 0.16, { seg: 16 }).rot(90, 0, 0).move(W * 0.24, y0(0) + 0.03, -L / 2 + 0.1).mat('chromeTrim').name('escapamento'));
  if (tWs1 > tWs0) { const pz = zOf(tWs1 + 0.004), py = S.at(tWs1 + 0.004, 0.9)[1] + 0.015; for (const sx of [0.22, -0.22]) misc.push(F.cube(0.5, 0.012, 0.02).rot(0, sx > 0 ? 8 : -8, 0).move(sx * W, py, pz - 0.02).mat('blackPlastic').name('limpador')); }
  if (!openTop) misc.push(F.cyl(0.004, 0.004, 0.35).rot(-30, 0, 0).move(0, top(tR0) + 0.15, zOf(tR0) - 0.05).mat('blackPlastic'));
  misc.push(F.cube(W * 0.86, 0.04, L * 0.8).move(0, c.clear + 0.04, 0).mat('blackPlastic'));
  for (const za of [zf, zr]) for (const s of [1, -1]) misc.push(F.from(new THREE.CylinderGeometry(Ra - 0.015, Ra - 0.015, 0.32, 28, 1, true, 0, PI)).rot(0, 0, 90).move(s * (W / 2 - 0.17), R, za).mat('blackPlastic', { side: 'double' }));
  // tampa de combustível
  misc.push(F.cyl(0.07, 0.07, 0.01, { seg: 24 }).rot(0, 0, 90).move(-(S.at(tOf(zr + 0.55), 0.44)[0] + 0.004), S.at(tOf(zr + 0.55), 0.44)[1], zr + 0.55).mat('carPaint', { color }));
  // faixas: center (capô-teto-porta-malas), double (duas paralelas), hood (só capô), side (lateral), low (rente à soleira)
  const sStyle = o.stripeStyle ?? 'center', sideBand = (u0, u1) => (t, u) => u > u0 && u < u1 && t > archR + 0.015 && t < archF - 0.015;
  const stripeP = !o.stripe ? null : (t, u) => !inBed(t, u) && !isGlass(t, u) && !cut(t, u) && (sStyle === 'double' ? u > 0.915 && u < 0.95 : sStyle === 'hood' ? u > 0.93 && t > tWs1 : sStyle === 'side' ? sideBand(0.29, 0.33)(t, u) : sStyle === 'low' ? sideBand(0.13, 0.17)(t, u) : u > 0.93);
  if (stripeP) parts.corpo.push(S.build((t, u) => stripeP(t, u) && !doorOf(t, u), { offset: 0.0015 }).mat('carPaint', { color: o.stripe }));
  if (o.roof && !openTop) parts.corpo.push(S.build((t, u) => t > tR0 && t < tR1 && u > uWs, { offset: 0.0015 }).mat('carPaint', { color: o.roof }));
  // acessórios (cada um é opcional: true ou cor)
  const acc = (v, def) => v === true ? def : v;
  if (o.spoiler) { const z = zOf(0.055), y = top(0.07), sc = acc(o.spoiler, color); misc.push(F.cube(W * 0.78, 0.03, 0.24, { bevel: 0.012 }).rot(-6, 0, 0).move(0, y + 0.17, z).mat('carPaint', { color: sc }).name('aerofolio'));
    for (const sx of [1, -1]) misc.push(F.cube(0.04, 0.17, 0.08, { bevel: 0.01 }).move(sx * W * 0.3, y + 0.085, z + 0.02).mat('carPaint', { color: sc }), F.cube(0.012, 0.12, 0.28).move(sx * W * 0.39, y + 0.2, z).mat('carPaint', { color: sc })); }
  if (o.roofRack && !openTop) { const z0 = zOf(tR0) + 0.08, z1 = zOf(tR1) - 0.05, y = Y.maxTop + 0.05, rc = acc(o.roofRack, '#1c1c1e');
    for (const sx of [1, -1]) misc.push(F.cube(0.04, 0.04, z1 - z0, { bevel: 0.012 }).move(sx * W * 0.33, y, (z0 + z1) / 2).mat('blackPlastic', { color: rc }), F.cube(0.05, 0.06, 0.05).move(sx * W * 0.33, y - 0.04, z0 + 0.05).mat('blackPlastic'), F.cube(0.05, 0.06, 0.05).move(sx * W * 0.33, y - 0.04, z1 - 0.05).mat('blackPlastic'));
    for (let i = 0; i < 3; i++) misc.push(F.cube(W * 0.7, 0.025, 0.04).move(0, y + 0.03, lerp(z0 + 0.1, z1 - 0.1, i / 2)).mat('brushedSteel')); }
  if (o.bullbar) { const z = L / 2 + 0.14, yb = y0(1), bc = acc(o.bullbar, '#2a2a2c');
    for (const sx of [1, -1]) misc.push(F.cyl(0.03, 0.03, 0.55).move(sx * W * 0.26, yb + 0.3, z).mat('brushedSteel', { color: bc }), F.cyl(0.025, 0.025, 0.2).rot(90, 0, 0).move(sx * W * 0.26, yb + 0.12, z - 0.1).mat('brushedSteel', { color: bc }));
    misc.push(F.cyl(0.03, 0.03, W * 0.6).rot(0, 0, 90).move(0, yb + 0.56, z).mat('brushedSteel', { color: bc }), F.cyl(0.025, 0.025, W * 0.6).rot(0, 0, 90).move(0, yb + 0.3, z + 0.01).mat('brushedSteel', { color: bc })); }
  if (o.skirts) { const zm = (zf + zr) / 2, len = zf - zr - Ra * 2.3, sc = acc(o.skirts, '#151517'); for (const sx of [1, -1]) misc.push(F.cube(0.05, 0.09, len, { bevel: 0.02 }).move(sx * (W / 2 * 0.95), c.clear + 0.07, zm).mat('blackPlastic', { color: sc })); }
  if (o.fogLights) for (const sx of [1, -1]) misc.push(F.cyl(0.045, 0.045, 0.03, { seg: 20 }).rot(90, 0, 0).move(sx * W * 0.34, y0(1) + 0.07, L / 2 + 0.01).glow(acc(o.fogLights, '#fff1c8'), 2.5));
  if (o.hoodScoop) { const t = (tWs1 + 0.92) / 2; misc.push(F.cube(W * 0.24, 0.07, 0.42, { bevel: 0.03 }).move(0, top(t) + 0.025, zOf(t)).mat('carPaint', { color: acc(o.hoodScoop, color) }), F.cube(W * 0.2, 0.04, 0.02).move(0, top(t) + 0.03, zOf(t) + 0.21).mat('blackPlastic')); }
  if (openTop) misc.push(F.cube(W * 0.78, 0.16, 0.42, { bevel: 0.07 }).move(0, belt(tA) + 0.02, zOf(tA) + 0.16).mat('leather', { color: o.softTop ?? '#1a1a1c' }).name('capota'));
  // caçamba da picape
  if (c.bed) { const z0 = -L / 2 + 0.05, z1 = zOf(c.bed) - 0.02, by = belt(0.2), fl = c.clear + 0.5, wi = W / 2 * 0.86;
    misc.push(F.cube(wi * 2, 0.04, z1 - z0).move(0, fl, (z0 + z1) / 2).mat('diamondPlate'), F.cube(0.03, by - fl, z1 - z0).move(wi, (by + fl) / 2, (z0 + z1) / 2).mat('carInterior', { color: '#1c1c1e' }), F.cube(0.03, by - fl, z1 - z0).move(-wi, (by + fl) / 2, (z0 + z1) / 2).mat('carInterior', { color: '#1c1c1e' }), F.cube(wi * 2, by - fl, 0.03).move(0, (by + fl) / 2, z1).mat('carInterior', { color: '#1c1c1e' }), F.cube(wi * 2, by - fl, 0.03).move(0, (by + fl) / 2, z0 + 0.01).mat('carInterior', { color: '#1c1c1e' })); }
  parts.corpo.push(F.join(...misc));
  // ---- interior
  const xD = W * 0.205, { dashZ, dashY, swZ, zSF, zRear } = Y, seatC = o.seats ?? '#2a2a2e', iparts = [];
  const cabZ0 = zOf(tSw0) - 0.1, cabZ1 = zOf(tWs1) + 0.05;
  iparts.push(F.cube(W * 0.84, 0.03, cabZ1 - cabZ0).move(0, floorY, (cabZ0 + cabZ1) / 2).mat('carpet', { color: '#26262a' }));
  for (const s of [1, -1]) iparts.push(seat({ w: 0.48, color: seatC, ...sp }).move(s * xD, floorY, zSF));
  if (Y.hasRear) iparts.push(seat({ w: W * 0.62, color: seatC, height: 0.26, back: 0.48, recline: -22, headrest: false }).move(0, floorY, zRear));
  else if (Y.hasShelf) iparts.push(F.cube(W * 0.6, 0.3, 0.4, { bevel: 0.04 }).move(0, floorY + 0.15, zSF - 0.75).mat('carInterior', { color: inter }));
  iparts.push(dashboard({ w: W * 0.88, driverX: xD, color: inter }).move(0, dashY, dashZ));
  iparts.push(consoleUnit({ length: Math.max(0.5, dashZ - zSF + 0.1), color: inter }).move(0, floorY + 0.11, (dashZ + zSF) / 2 - 0.1));
  iparts.push(F.cube(0.2, 0.05, 0.012, { bevel: 0.005 }).move(0, S.at((tWs0 + tR1) / 2, 0.99)[1] - 0.09, zOf(tWs0) - 0.03).mat('mirrorGlass').add(F.cube(0.21, 0.06, 0.02, { bevel: 0.008 }).move(0, S.at((tWs0 + tR1) / 2, 0.99)[1] - 0.09, zOf(tWs0) - 0.02).mat('softPlastic')).name('retrovisor_interno'));
  for (const px of [-0.08, 0.02]) iparts.push(F.cube(0.06, 0.1, 0.015).move(xD + px, floorY + 0.12, dashZ - 0.12).rot(-30, 0, 0).mat('rubber'));
  iparts.push(F.cyl(0.03, 0.035, 0.34).rot(70, 0, 0).move(xD, dashY - 0.06, swZ + 0.16).mat('softPlastic'));
  // ---- montagem
  const m = new Model('carro').optimize(o.optimize ?? true);
  m.add('corpo', F.join(...parts.corpo)); m.add('interior', F.join(...iparts)); m.add('farol', F.join(...parts.farol)); m.add('lanterna', F.join(...parts.lanterna));
  // volante (peça local, inclinada)
  const swC = [xD, dashY - 0.02, swZ]; m.add('volante', steeringWheel(), { at: swC, orient: [-24, 0, 0] });
  // portas
  const doorDefs = [['f', tFD0, tFD1], ...(four ? [['t', tRD0, tRD1]] : [])];
  for (const [k, d0, d1] of doorDefs) for (const s of [1, -1]) {
    const sd = s > 0 ? 'e' : 'd', name = 'porta_' + k + sd, inD = (t, u) => doorOf(t, u) === k;
    const pieces = [S.build((t, u) => inD(t, u) && !isGlass(t, u) && !cut(t, u) && !doorEdge(t, u), { sides: [s] }).mat('carPaint', { color }), S.build((t, u) => inD(t, u) && !isGlass(t, u) && !cut(t, u) && doorEdge(t, u), { sides: [s] }).mat('blackPlastic'),
      S.build((t, u) => inD(t, u) && isGlass(t, u), { sides: [s], offset: 0.002 }).mat(...glassMat), S.build((t, u) => inD(t, u) && !cut(t, u) && sideWin(t) && ((u > uS1 && u < uS1 + 0.012) || (u > 0.5 && u < uS0)), { sides: [s], offset: 0.002 }).mat('blackPlastic'),
      S.build((t, u) => inD(t, u) && !isGlass(t, u) && !cut(t, u), { sides: [s], offset: -0.04, flip: true }).mat('carInterior', { color: inter }),
      stripeP && S.build((t, u) => inD(t, u) && stripeP(t, u), { sides: [s], offset: 0.0015 }).mat('carPaint', { color: o.stripe })];
    // maçaneta, apoio de braço interno
    const hz = zOf(d0) + 0.12, hp = S.at(tOf(hz), 0.43, s); pieces.push(F.cube(0.025, 0.028, 0.15, { bevel: 0.008 }).move(hp[0] + s * 0.012, hp[1], hz).mat('chromeTrim').name('macaneta'));
    const ap = S.at((d0 + d1) / 2, 0.36, s); pieces.push(F.cube(0.07, 0.05, (d1 - d0) * L * 0.55, { bevel: 0.02 }).move(ap[0] - s * 0.09, ap[1] + 0.06, zOf((d0 + d1) / 2)).mat('leather', { color: '#2a2a2e' }));
    if (k === 'f') { const mz = zOf(d1) - 0.14, mp = S.at(tOf(mz), 0.5, s); pieces.push(sideMirror(s, { color }).move(mp[0] + s * 0.02, mp[1] + 0.07, mz)); }
    const hinge = S.at(d1, 0.42, s); m.add(name, F.join(...pieces.filter(Boolean)), { pivot: [hinge[0], hinge[1], zOf(d1)], data: { open: s > 0 ? -68 : 68, axis: 'y' } });
  }
  // rodas
  for (const [k, za] of [['f', zf], ['t', zr]]) for (const s of [1, -1]) { let wh = wheel({ radius: R, width: 0.235, rims: o.rims, rimColor: o.rimColor, caliper: o.caliper }); if (s < 0) wh.mirror('x');
    m.add('roda_' + k + (s > 0 ? 'e' : 'd'), wh.move(s * (W / 2 - 0.135), R, za), { pivot: [s * (W / 2 - 0.135), R, za], data: { wheel: true, steer: k === 'f', radius: R } }); }
  // soquetes e dados
  const seatTop = floorY + sp.height + 0.07, zDoor = zOf((tFD0 + tFD1) / 2);
  m.socket('motorista', [xD, seatTop, zSF + 0.02], [0, 0, 1]).socket('passageiro', [-xD, seatTop, zSF + 0.02], [0, 0, 1]);
  m.socket('entrada_e', [W / 2 + 0.6, 0, zDoor - 0.1], [-1, 0, 0]).socket('entrada_d', [-W / 2 - 0.6, 0, zDoor - 0.1], [1, 0, 0]).socket('olhos', [xD, seatTop + 0.62, zSF - 0.1], [0, 0, 1]);
  m.meta = { kind: 'car', style, fit: { ...fit, seatHeight: +sp.height.toFixed(3), roofTop: +Math.max(...c.top.map(k => k[1])).toFixed(3) }, top: openTop ? 'open' : 'closed', L, W, R, axles: [zf, zr], wheelBase: zf - zr, driverDoor: 'porta_fe', passengerDoor: 'porta_fd', steering: 'volante', seatY: seatTop, cabin: { seat: zSF, wheel: swZ, dash: dashZ, pillarB: zOf(tB), roofRear: zOf(tR0), roofFront: zOf(tR1), rearWin: [zOf(tRw0), zOf(tRw1)], winTop: [top(tR0), top(tRw0)], rearDeckY: belt(tRw0) } };
  return m;
}

/** projeto de carro com variações coerentes: G.carDesign.make(seed) · .many(30, seed) · .with({ style: 'sport' }).make(3)
 *  Cada variação sorteia estilo, tamanho, cores, teto aberto/fechado, faixas, rodas, banco, acessórios; as regras deixam o conjunto
 *  coerente (teto aberto não leva bagageiro, picape não tem aerofólio…) e o próprio G.car encaixa banco e teto (banco alto → teto sobe). */
export const carDesign = design('carro', {
  params: {
    style: V.weighted({ sedan: 3, hatch: 2, suv: 2, sport: 2, van: 1, pickup: 1.5 }),
    size: V.range(0.94, 1.07),
    color: V.weighted([[V.pick(['#b31b1b', '#1b4fa0', '#e8e4da', '#1c1c1e', '#d4a017', '#2e7d32', '#9aa0a6', '#f2f2f2', '#5d4037', '#0d47a1']), 3], [V.color({ hue: [0, 360], sat: [0.55, 0.9], light: [0.28, 0.5] }), 1]]),
    top: V.chance(0.2, 'open', 'closed'),
    roof: V.chance(0.18, V.pick(['#111111', '#f2f2f2', '#2a2a2a'])),
    stripe: V.chance(0.35, V.pick(['#f4f4f4', '#111111', '#c41010', '#ffcc00', '#1565c0'])),
    stripeStyle: V.weighted({ center: 3, double: 2, side: 2, low: 1, hood: 1 }),
    rims: V.pick(['spokes', 'sport', 'mesh', 'classic', 'steel']),
    rimColor: V.chance(0.3, V.pick(['#1c1c1e', '#c9a227', '#d8d8d8']), undefined),
    caliper: V.chance(0.3, V.pick(['#d01010', '#f2c200', '#1565c0']), undefined),
    glass: V.pick(['#22303a', '#16191c', '#24302a', '#2c3440']),
    seats: V.pick(['#2a2a2e', '#5a3a28', '#c8bba5', '#7a1c1c', '#1f2a3a']),
    interior: V.pick(['#2c2c30', '#3a3632', '#1e1e22']),
    seatHeight: V.range(0.22, 0.44),
    spoiler: V.chance(0.22), roofRack: V.chance(0.22), bullbar: V.chance(0.15), skirts: V.chance(0.25), fogLights: V.chance(0.3), hoodScoop: V.chance(0.14),
  },
  rules: [
    p => { if (p.style === 'van' || p.style === 'pickup' || p.style === 'suv') p.top = 'closed'; },                 // só carros baixos viram conversíveis
    p => { if (p.top === 'open') { p.roofRack = false; p.roof = undefined; if (p.stripeStyle === 'center' || p.stripeStyle === 'double') p.stripeStyle = 'hood'; } },
    p => { if (p.style === 'sport') { p.bullbar = false; p.roofRack = false; p.seatHeight = Math.min(p.seatHeight, 0.3); } },
    p => { if (p.style === 'pickup' || p.style === 'van') { p.spoiler = false; p.skirts = false; } if (p.style === 'suv') p.skirts = false; if (p.style === 'hatch' || p.style === 'sedan') p.bullbar = false; },
    p => { if (p.stripe && p.stripe.toLowerCase() === String(p.color).toLowerCase()) p.stripe = p.color === '#111111' ? '#f4f4f4' : '#111111'; },
    p => { const b = CAR[p.style]; p.length = +(b.L * p.size).toFixed(3); p.width = +(b.W * (1 + (p.size - 1) * 0.5)).toFixed(3); p.wheelRadius = +(b.R * (1 + (p.size - 1) * 0.8)).toFixed(3); },
  ],
  build: p => car(p),
});

// =============================================================================================
//  Avião (monomotor de asa baixa com cabine em bolha que abre)
// =============================================================================================
/** G.plane({ color, stripe, length:7.6, span:10.4, canopy:'#2a3a4a' }) → Model com helice, cabine, aileron_e/d, profundor, leme, rodas */
export function plane(o = {}) {
  const color = o.color ?? '#f2f2ee', stripe = o.stripe ?? '#c21a1a', Lf = o.length ?? 7.6, span = o.span ?? 10.4, m = new Model('aviao').optimize(o.optimize ?? true);
  const zN = Lf * 0.42, zT = -Lf * 0.58, gearH = 1.05;
  // fuselagem: t 0 (cauda) → 1 (nariz); seção superelíptica; abre o cockpit no topo
  const prof = t => ({ w: t > 0.93 ? lerp(0.5, 0.2, ss(0.93, 1, t)) : t > 0.55 ? lerp(0.56, 0.5, ss(0.55, 0.93, t)) : lerp(0.1, 0.56, ss(0.0, 0.55, t)), h: t > 0.93 ? lerp(0.55, 0.22, ss(0.93, 1, t)) : t > 0.5 ? 0.62 - 0.07 * ss(0.5, 0.93, t) : lerp(0.2, 0.62, ss(0, 0.5, t)), cy: t > 0.5 ? gearH + 0.55 : lerp(gearH + 1.0, gearH + 0.55, ss(0, 0.5, t)) });
  const fsec = (t, u) => { const z = lerp(zT, zN, t), { w, h, cy } = prof(t), th = -PI / 2 + u * PI, x = Math.pow(Math.abs(Math.cos(th)), 0.8) * w, y = cy + Math.sign(Math.sin(th)) * Math.pow(Math.abs(Math.sin(th)), 0.8) * h * (Math.sin(th) < 0 ? 0.9 : 1); return [x, y, z]; };
  const tc0 = 0.5, tc1 = 0.74, uc = 0.8;
  const T = uniq([...range(70), tc0, tc1, 0.3, 0.33, 0.6, 0.62]), U = uniq([...range(28), uc, 0.45, 0.5]);
  const S = new Surf(fsec, T, U);
  const hole = (t, u) => t > tc0 && t < tc1 && u > uc;
  const fus = S.build((t, u) => !hole(t, u)).mat('carPaint', { color }).add(S.cap(0, true).mat('carPaint', { color }), S.cap(T.length - 1, false).mat('carPaint', { color }));
  fus.add(S.build((t, u) => u > 0.45 && u < 0.5, { offset: 0.003 }).mat('carPaint', { color: stripe }), S.build((t, u) => t > 0.3 && t < 0.33 && u < 0.8, { offset: 0.003 }).mat('carPaint', { color: stripe }));
  fus.add(S.build((t, u) => t > tc0 - 0.04 && t < tc1 + 0.04 && u > 0.35, { offset: -0.025, flip: true }).mat('carInterior', { color: '#3a3a3e' }));
  m.add('fuselagem', fus);
  // asas, estabilizador, deriva
  const wy = gearH + 0.12, wz = lerp(zT, zN, 0.6);
  const wR = wing({ span: span / 2 - 0.5, root: 1.7, tip: 1.05, sweep: 0.2, dihedral: 5, x0: 0.45, z0: wz + 0.85 }).move(0, wy, 0).mat('carPaint', { color });
  const wingTip = (s) => F.sphere(1, { seg: 16 }).scale(0.08, 0.06, 0.5).move(s * (span / 2 - 0.02), wy + Math.tan(5 * PI / 180) * (span / 2 - 0.5), wz + 0.55).glow(s > 0 ? '#ff2020' : '#20ff40', 3);
  m.add('asas', F.join(wR, wR.clone().mirror('x'), wingTip(1), wingTip(-1)));
  const ailer = s => { const a = wing({ span: (span / 2 - 0.5) * 0.4, root: 0.38, tip: 0.3, sweep: 0.03, dihedral: 0, thick: 0.08, camber: 0, x0: 0 }).mat('carPaint', { color: stripe }); return s > 0 ? a : a.mirror('x'); };
  for (const s of [1, -1]) { const sp2 = span / 2 - 0.5, x0 = s * (0.45 + sp2 * 0.55), yy = wy + Math.tan(5 * PI / 180) * sp2 * 0.58, chm = lerp(1.7, 1.05, 0.75), zz = wz + 0.85 + chm * 0.25 - chm - 0.2 * 0.75 - 0.095 * 0.5; m.add('aileron_' + (s > 0 ? 'e' : 'd'), ailer(s), { at: [x0, yy, zz], orient: [0, 0, s * 5], data: { surface: 'aileron', side: s } }); }
  const hs = wing({ span: 1.7, root: 0.95, tip: 0.6, sweep: 0.2, dihedral: 0, thick: 0.1, camber: 0, x0: 0.05, z0: zT + 1.15 }).move(0, gearH + 0.92, 0).mat('carPaint', { color });
  const vs = wing({ span: 1.35, root: 1.2, tip: 0.65, sweep: 0.6, dihedral: 0, thick: 0.1, camber: 0, x0: 0, z0: zT + 1.3 }).rot(0, 0, 90).move(0, gearH + 0.98, 0).mat('carPaint', { color: stripe });
  m.add('cauda', F.join(hs, hs.clone().mirror('x'), vs));
  m.add('profundor', F.join(F.cube(3.3, 0.04, 0.35, { bevel: 0.015 }).move(0, 0, -0.175)).mat('carPaint', { color }), { at: [0, gearH + 0.92, zT + 1.15 - 0.95 * 0.75], orient: [0, 0, 0], data: { surface: 'elevator' } });
  m.add('leme', F.cube(0.04, 1.2, 0.4, { bevel: 0.015 }).move(0, 0.6, -0.2).taper(0.7, 'y').mat('carPaint', { color: stripe }), { at: [0, gearH + 0.98, zT + 1.3 - 1.2 * 0.75 + 0.02], orient: [0, 0, 0], data: { surface: 'rudder' } });
  // hélice e capô
  m.add('helice', propeller({ radius: 0.95, blades: o.blades ?? 2, spinner: o.spinner ?? stripe }), { at: [0, gearH + 0.55, zN + 0.02], orient: [0, 0, 0], data: { spin: 'z' } });
  // cabine em bolha (abre para trás em volta de uma dobradiça traseira)
  const cz0 = lerp(zT, zN, tc0), cz1 = lerp(zT, zN, tc1), cl = cz1 - cz0, cyB = gearH + 0.55 + 0.62 * 0.72;
  const bubble = F.sphere(1, { seg: 40 }).scale(0.5, 0.58, cl * 0.58).slice([0, -1, 0], 0).move(0, cyB - 0.05, (cz0 + cz1) / 2 + 0.05).mat('carGlass', { color: o.canopy ?? '#2a3a4a' });
  m.add('cabine', F.join(bubble, F.torus(1, 0.025, { ts: 48 }).scale(0.5, 1, cl * 0.58).move(0, cyB - 0.04, (cz0 + cz1) / 2 + 0.05).mat('blackPlastic')), { pivot: [0, cyB, cz0], data: { open: -55, axis: 'x' } });
  // interior: 2 bancos, painel, manche
  const fl = gearH + 0.2, ip = [F.cube(0.95, 0.03, cl).move(0, fl, (cz0 + cz1) / 2).mat('carpet', { color: '#2a2a2e' })];
  for (const s of [1, -1]) ip.push(seat({ w: 0.42, color: o.seats ?? '#6a3a22', material: 'leather' }).move(s * 0.24, fl, cz0 + cl * 0.35));
  const pz = cz1 - 0.05; ip.push(F.cube(0.95, 0.32, 0.12, { bevel: 0.03 }).move(0, fl + 0.7, pz).mat('softPlastic'));
  for (let i = 0; i < 6; i++) ip.push(F.cyl(0.04, 0.04, 0.01, { seg: 20 }).rot(80, 0, 0).move(-0.35 + i * 0.14, fl + 0.72 + (i % 2) * 0.09, pz - 0.065).glow(i === 2 ? '#ffb030' : '#9ad0ff', 1.4));
  m.add('interior', F.join(...ip));
  m.add('manche', F.join(F.cyl(0.015, 0.015, 0.45).move(0, 0.22, 0), F.cube(0.18, 0.03, 0.03, { bevel: 0.01 }).move(0, 0.45, 0)).mat('softPlastic'), { at: [0.24, fl, cz0 + cl * 0.65], orient: [0, 0, 0], data: { stick: true } });
  // trem de pouso fixo com carenagens
  const gear = [];
  for (const s of [1, -1]) { const gx = s * 1.5, gz = wz + 0.35; gear.push(F.cube(0.06, gearH - 0.3, 0.12, { bevel: 0.02 }).rot(0, 0, -s * 12).move(gx - s * 0.06, gearH * 0.55, gz).mat('carPaint', { color: stripe }), F.sphere(1, { seg: 20 }).scale(0.17, 0.27, 0.55).move(gx, 0.3, gz).mat('carPaint', { color }));
    m.add('roda_' + (s > 0 ? 'e' : 'd'), wheel({ radius: 0.27, width: 0.13, rims: 'steel', rimRatio: 0.5 }).move(gx, 0.27, gz), { pivot: [gx, 0.27, gz], data: { wheel: true, radius: 0.27 } }); }
  gear.push(F.cyl(0.03, 0.03, gearH - 0.25).move(0, gearH * 0.5, zN - 0.6).mat('chromeTrim'));
  m.add('roda_n', wheel({ radius: 0.2, width: 0.1, rims: 'steel', rimRatio: 0.5 }).move(0, 0.2, zN - 0.6), { pivot: [0, 0.2, zN - 0.6], data: { wheel: true, steer: true, radius: 0.2 } });
  m.add('trem', F.join(...gear));
  m.socket('piloto', [0.24, fl + 0.37, cz0 + cl * 0.35 + 0.02], [0, 0, 1]).socket('olhos', [0.24, fl + 1.12, cz0 + cl * 0.3], [0, 0, 1]).socket('entrada_e', [1.6, wy + 0.18, cz0 + cl * 0.4], [-1, 0, 0]);
  m.meta = { kind: 'plane', length: Lf, span, gearH, canopy: 'cabine' };
  return m;
}

export const part = { wheel, seat, steeringWheel, sideMirror, dashboard, console: consoleUnit, propeller, airfoil, wing, Surf };
