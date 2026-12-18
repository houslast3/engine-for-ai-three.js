/*! Nexo · prefabs paramétricos. Cada um escreve num Kit; origem no chão, no centro; frente voltada para +z.
 *  PREFABS[nome] = { params: { padrões }, build(k, p, r) }  (r = RNG com semente própria). */
import { THREE, PI, TAU, rng, color, varyColor, wfbm, clamp01, lerp } from './core.js';
import { boxProjectUV, latheGeo, sphereGeo, loftGeo } from './geometry.js';
import { textTexture } from './textures.js';
import { treeGeometry } from './trees.js';

const C = (c, k = 1) => new THREE.Color(color(c)).multiplyScalar(k);
const BOOKS = [0x7a2a2a, 0x2a4a7a, 0x2f6a3f, 0x8a6a2a, 0x4a2a6a, 0x2a2a2a, 0xa8a090, 0x9a4a1f, 0x1f5a5a, 0xc8b070, 0x6d1f3a];

// esfera deformada por ruído (copas, arbustos, pedras): cache de algumas variações
const BLOB = new Map();
function blobGeo(seed, rough = 0.28, det = 3, flat = 1) {
  const key = seed + ':' + rough + ':' + det + ':' + flat; let g = BLOB.get(key); if (g) return g;
  g = new THREE.IcosahedronGeometry(1, det); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = wfbm(x * 1.7 + seed * 13, z * 1.7 + y * 1.3, 4, seed), k = 1 + (n - 0.5) * 2 * rough; p.setXYZ(i, x * k, y * k * flat, z * k); }
  g = g.toNonIndexed ? g : g; g.computeVertexNormals(); boxProjectUV(g); BLOB.set(key, g); return g;
}

// árvore: geometria compartilhada entre instâncias com a mesma semente (até 6 variações por tipo)
function treePrefab(k, p) { const o = { kind: p.kind, height: Math.round((p.height ?? 8) * 2) / 2, seed: (p.seed ?? 1) % 6, autumn: p.autumn || 0, density: p.density ?? 1 }; if (p.leaves != null) o.leaves = p.leaves; if (p.bark != null) o.bark = p.bark;
  const g = treeGeometry(o), h = g.height; k.geo('bark', g.bark, {}, g.barkColor); if (g.leaves) k.geo(g.leafMat, g.leaves, {}, 0xffffff);
  const tr = o.kind === 'palm' ? 0.06 : o.kind === 'pine' ? 0.05 : 0.07; k.solid(h * tr, h * 0.45, h * tr, 0, h * 0.22, 0); }

export const PREFABS = {
  // ------------------------------------------------------------------ móveis
  table: { params: { w: 1.4, d: 0.8, h: 0.76, material: 'woodVarnish', color: 0xb48a62, legs: 'steel', legColor: 0x2a2a2a },
    build(k, p) { k.box(p.material, p.w, 0.04, p.d, 0, p.h - 0.02, 0, { color: p.color, bevel: 0.008 }); for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(p.legs, 0.045, p.h - 0.04, 0.045, sx * (p.w / 2 - 0.06), (p.h - 0.04) / 2, sz * (p.d / 2 - 0.06), { color: p.legColor, bevel: 0.006 }); k.box(p.legs, p.w - 0.16, 0.06, 0.02, 0, p.h - 0.08, -(p.d / 2 - 0.06), { color: p.legColor }); k.solid(p.w, p.h, p.d, 0, p.h / 2, 0); k.socket('top', 0, p.h, 0); } },
  desk: { params: { w: 1.2, d: 0.6, h: 0.75, color: 0xc8a57c, drawers: true },
    build(k, p) { k.box('woodVarnish', p.w, 0.035, p.d, 0, p.h - 0.018, 0, { color: p.color, bevel: 0.006 }); k.box('wood', 0.03, p.h - 0.035, p.d - 0.02, -p.w / 2 + 0.02, (p.h - 0.035) / 2, 0, { color: p.color });
      if (p.drawers) { k.box('wood', 0.4, p.h - 0.035, p.d - 0.02, p.w / 2 - 0.2, (p.h - 0.035) / 2, 0, { color: p.color }); for (let i = 0; i < 3; i++) { const y = 0.12 + i * 0.22; k.box('wood', 0.37, 0.19, 0.01, p.w / 2 - 0.2, y, p.d / 2 - 0.005, { color: C(p.color, 0.93) }); k.box('chrome', 0.1, 0.012, 0.015, p.w / 2 - 0.2, y + 0.04, p.d / 2 + 0.006); } }
      else k.box('wood', 0.03, p.h - 0.035, p.d - 0.02, p.w / 2 - 0.02, (p.h - 0.035) / 2, 0, { color: p.color });
      k.box('wood', p.w - 0.06, 0.3, 0.015, 0, p.h - 0.2, -p.d / 2 + 0.02, { color: p.color }); k.solid(p.w, p.h, p.d, 0, p.h / 2, 0); k.socket('top', 0, p.h, 0); } },
  chair: { params: { color: 0x2f5d8a, frame: 0x303236, seat: 0.45 },
    build(k, p) { const s = p.seat; k.box('plastic', 0.42, 0.03, 0.4, 0, s, 0, { color: p.color, bevel: 0.01 }); k.box('plastic', 0.42, 0.32, 0.025, 0, s + 0.3, -0.19, { color: p.color, bevel: 0.01, rx: -0.08 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.rod('steel', [sx * 0.18, 0, sz * 0.17], [sx * 0.19, s, sz * 0.17], 0.012, { color: p.frame }); for (const sx of [-1, 1]) k.rod('steel', [sx * 0.19, s, -0.17], [sx * 0.19, s + 0.45, -0.21], 0.011, { color: p.frame });
      k.solid(0.45, s + 0.1, 0.45, 0, (s + 0.1) / 2, 0); k.socket('seat', 0, s + 0.02, 0); } },
  officeChair: { params: { color: 0x26282c },
    build(k, p) { for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; k.box('plastic', 0.3, 0.03, 0.05, Math.cos(a) * 0.15, 0.08, Math.sin(a) * 0.15, { ry: -a, color: 0x1a1a1a }); k.sphere('rubber', 0.03, Math.cos(a) * 0.3, 0.03, Math.sin(a) * 0.3); }
      k.cyl('chrome', 0.025, 0.025, 0.36, 0, 0.27, 0); k.box('fabric', 0.5, 0.08, 0.48, 0, 0.48, 0, { color: p.color, bevel: 0.03 }); k.box('fabric', 0.46, 0.55, 0.07, 0, 0.85, -0.23, { color: p.color, bevel: 0.03, rx: -0.1 });
      for (const s of [-1, 1]) { k.box('plastic', 0.05, 0.03, 0.28, s * 0.27, 0.68, -0.02, { color: 0x1a1a1a }); k.box('plastic', 0.03, 0.18, 0.03, s * 0.27, 0.59, -0.06, { color: 0x1a1a1a }); }
      k.solid(0.55, 1.1, 0.55, 0, 0.55, 0); } },
  stool: { params: { color: 0x8a5a3a, h: 0.65 },
    build(k, p) { k.cyl('woodVarnish', 0.18, 0.18, 0.04, 0, p.h, 0, { color: p.color, seg: 20 }); for (let i = 0; i < 3; i++) { const a = i / 3 * TAU; k.rod('steel', [Math.cos(a) * 0.08, p.h, Math.sin(a) * 0.08], [Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2], 0.012, { color: 0x222222 }); } k.torus('steel', 0.14, 0.008, 0, p.h * 0.35, 0, { rx: PI / 2, color: 0x222222 }); k.solid(0.4, p.h, 0.4, 0, p.h / 2, 0); } },
  sofa: { params: { w: 2.0, color: 0x4a3a34, material: 'fabric', cushions: 3 },
    build(k, p) { const w = p.w, c = p.color; k.box(p.material, w, 0.22, 0.86, 0, 0.2, 0, { color: C(c, 0.9), bevel: 0.04 }); k.box(p.material, w, 0.55, 0.22, 0, 0.55, -0.32, { color: c, bevel: 0.06 });
      for (const s of [-1, 1]) k.box(p.material, 0.2, 0.42, 0.86, s * (w / 2 - 0.1), 0.42, 0, { color: c, bevel: 0.06 });
      const n = p.cushions, cw = (w - 0.4) / n; for (let i = 0; i < n; i++) { k.box(p.material, cw - 0.02, 0.16, 0.62, -w / 2 + 0.2 + cw * (i + 0.5), 0.39, 0.08, { color: c, bevel: 0.06 }); k.box(p.material, cw - 0.04, 0.4, 0.14, -w / 2 + 0.2 + cw * (i + 0.5), 0.64, -0.16, { color: C(c, 1.05), bevel: 0.06, rx: -0.12 }); }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl('woodDark', 0.025, 0.02, 0.09, sx * (w / 2 - 0.08), 0.045, sz * 0.36);
      k.solid(w, 0.8, 0.86, 0, 0.4, 0); k.socket('seat', 0, 0.47, 0.1); } },
  armchair: { params: { color: 0x7a4a2a, material: 'leather' }, build(k, p, r) { PREFABS.sofa.build(k, { ...PREFABS.sofa.params, w: 1.0, color: p.color, material: p.material, cushions: 1 }, r); } },
  bed: { params: { w: 1.6, l: 2.05, color: 0xe8e4dc, blanket: 0x3a5a8a, frame: 0x6a4a34 },
    build(k, p) { const w = p.w, L = p.l; k.box('woodVarnish', w + 0.08, 0.28, L + 0.05, 0, 0.18, 0, { color: p.frame, bevel: 0.015 }); k.box('woodVarnish', w + 0.08, 0.9, 0.06, 0, 0.5, -L / 2, { color: p.frame, bevel: 0.015 });
      k.box('fabric', w, 0.22, L - 0.05, 0, 0.42, 0.02, { color: p.color, bevel: 0.06 }); k.box('fabric', w + 0.04, 0.08, L * 0.65, 0, 0.53, L * 0.17, { color: p.blanket, bevel: 0.04 });
      const np = w > 1.2 ? 2 : 1; for (let i = 0; i < np; i++) k.box('fabric', w / np - 0.12, 0.13, 0.38, -w / 2 + (w / np) * (i + 0.5), 0.6, -L / 2 + 0.3, { color: 0xf4f2ee, bevel: 0.06 });
      k.solid(w, 0.6, L, 0, 0.3, 0); k.socket('top', 0, 0.55, 0); } },
  bookshelf: { params: { w: 1.0, h: 2.0, d: 0.32, shelves: 5, color: 0x8a6a4c, fill: 0.85 },
    build(k, p, r) { const { w, h, d } = p; k.box('wood', 0.025, h, d, -w / 2, h / 2, 0, { color: p.color }); k.box('wood', 0.025, h, d, w / 2, h / 2, 0, { color: p.color }); k.box('wood', w, 0.01, d, 0, h / 2, -d / 2 + 0.005, { color: C(p.color, 0.8) });
      for (let i = 0; i <= p.shelves; i++) { const y = 0.05 + i * (h - 0.08) / p.shelves; k.box('wood', w - 0.02, 0.025, d, 0, y, 0, { color: p.color });
        if (i < p.shelves) { let x = -w / 2 + 0.03; while (x < w / 2 - 0.05) { if (r() > p.fill) { x += r.range(0.04, 0.12); continue; } const bw = r.range(0.02, 0.05), bh = r.range(0.17, 0.27) * Math.min(1, (h - 0.08) / p.shelves / 0.32), bd = r.range(0.15, d - 0.06), lean = r.chance(0.08) ? r.range(-0.25, 0.25) : 0;
          if (x + bw > w / 2 - 0.03) break; k.box('matte', bw, bh, bd, x + bw / 2, y + 0.0125 + bh / 2, d / 2 - bd / 2 - 0.02, { color: varyColor(r.pick(BOOKS), 0.1, 0.01, r), rz: lean }); x += bw + 0.002; } } }
      k.solid(w, h, d, 0, h / 2, 0); } },
  cabinet: { params: { w: 0.9, h: 1.8, d: 0.45, color: 0x9aa0a6, material: 'paint' },
    build(k, p) { k.box(p.material, p.w, p.h, p.d, 0, p.h / 2, 0, { color: p.color, bevel: 0.01 }); k.box(p.material, 0.005, p.h - 0.06, 0.01, 0, p.h / 2, p.d / 2 + 0.003, { color: C(p.color, 0.6) }); for (const s of [-1, 1]) k.box('chrome', 0.015, 0.14, 0.02, s * 0.04, p.h * 0.55, p.d / 2 + 0.012); k.solid(p.w, p.h, p.d, 0, p.h / 2, 0); } },
  wardrobe: { params: { w: 1.4, h: 2.1, d: 0.6, color: 0xc8a57c }, build(k, p) { PREFABS.cabinet.build(k, { ...p, material: 'woodVarnish' }); } },
  counter: { params: { w: 2.4, d: 0.62, h: 0.9, color: 0xeeeae2, top: 'marble', topColor: 0x3a3a3c, sink: true },
    build(k, p) { k.box('paint', p.w, p.h - 0.04, p.d - 0.04, 0, (p.h - 0.04) / 2, -0.02, { color: p.color }); k.box(p.top, p.w + 0.02, 0.04, p.d, 0, p.h - 0.02, 0, { color: p.topColor, bevel: 0.006 });
      const n = Math.max(1, Math.round(p.w / 0.6)); for (let i = 0; i < n; i++) { const x = -p.w / 2 + p.w * (i + 0.5) / n; k.box('paint', p.w / n - 0.01, p.h - 0.16, 0.015, x, (p.h - 0.04) / 2, p.d / 2 - 0.035, { color: C(p.color, 0.97), bevel: 0.004 }); k.box('chrome', 0.12, 0.012, 0.02, x, p.h - 0.16, p.d / 2 - 0.02); }
      if (p.sink) { k.box('steel', 0.5, 0.012, 0.38, -p.w / 4, p.h + 0.001, 0, { color: 0xb8bcc0 }); k.rod('chrome', [-p.w / 4, p.h, -0.24], [-p.w / 4, p.h + 0.3, -0.24], 0.015); k.rod('chrome', [-p.w / 4, p.h + 0.3, -0.24], [-p.w / 4, p.h + 0.28, -0.08], 0.013); }
      k.solid(p.w, p.h, p.d, 0, p.h / 2, 0); k.socket('top', 0, p.h, 0); } },
  fridge: { params: { color: 0xe8e8e6 },
    build(k, p) { k.box('plastic', 0.7, 1.8, 0.68, 0, 0.9, 0, { color: p.color, bevel: 0.03 }); k.box('plastic', 0.68, 0.006, 0.02, 0, 1.2, 0.34, { color: 0x888888 }); for (const y of [0.85, 1.5]) k.box('chrome', 0.03, 0.3, 0.03, 0.28, y, 0.36, { bevel: 0.01 }); k.solid(0.7, 1.8, 0.7, 0, 0.9, 0); } },
  stove: { params: { color: 0xe8e8e6 },
    build(k, p) { k.box('plastic', 0.6, 0.88, 0.6, 0, 0.44, 0, { color: p.color, bevel: 0.01 }); k.box('rubber', 0.58, 0.01, 0.56, 0, 0.885, 0, { color: 0x111111 }); for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.torus('iron', 0.07, 0.008, sx * 0.14, 0.9, sz * 0.13, { rx: PI / 2 }); k.box('glass', 0.46, 0.3, 0.01, 0, 0.42, 0.301, { color: 0x111111 }); k.solid(0.6, 0.9, 0.6, 0, 0.45, 0); } },
  floorLamp: { params: { color: 0xf3e3c0, light: true, intensity: 4 },
    build(k, p) { k.cyl('steel', 0.16, 0.18, 0.03, 0, 0.015, 0, { color: 0x222222 }); k.cyl('steel', 0.012, 0.012, 1.5, 0, 0.77, 0, { color: 0x222222 }); k.lathe('fabric', [[0.12, 0], [0.22, 0], [0.16, 0.3], [0.1, 0.3]], 0, 1.4, 0, { color: p.color, seg: 24 });
      k.glow(0.06, 0.06, 0.06, 0, 1.5, 0, 0xffe2b0, 3); if (p.light) k.light('point', 0, 1.5, 0, { color: 0xffd9a0, intensity: p.intensity, distance: 6 }); k.solid(0.36, 1.7, 0.36, 0, 0.85, 0); } },
  tableLamp: { params: { color: 0xeadcc0, light: true },
    build(k, p) { k.lathe('ceramic', [[0, 0], [0.08, 0], [0.09, 0.08], [0.05, 0.22], [0.015, 0.26], [0, 0.26]], 0, 0, 0, { color: 0x3a5a6a }); k.lathe('fabric', [[0.1, 0], [0.16, 0], [0.12, 0.18], [0.08, 0.18]], 0, 0.24, 0, { color: p.color, seg: 20 });
      k.glow(0.04, 0.04, 0.04, 0, 0.32, 0, 0xffe2b0, 3); if (p.light) k.light('point', 0, 0.33, 0, { color: 0xffd9a0, intensity: 2.5, distance: 4 }); } },
  ceilingLamp: { params: { color: 0xffffff, intensity: 8, drop: 0.5 },
    build(k, p) { k.cyl('steel', 0.004, 0.004, p.drop, 0, -p.drop / 2, 0, { color: 0x222222 }); k.lathe('metal', [[0.01, 0], [0.05, 0], [0.2, -0.16], [0.19, -0.17], [0.04, -0.01]], 0, -p.drop, 0, { color: 0x2a2a2a, seg: 28 }); k.glow(0.07, 0.07, 0.07, 0, -p.drop - 0.08, 0, 0xffe8c8, 4);
      k.light('point', 0, -p.drop - 0.2, 0, { color: 0xffe2c0, intensity: p.intensity, distance: 9, shadow: true }); } },
  tv: { params: { size: 1.2, on: true },
    build(k, p) { const w = p.size, h = w * 0.58; k.box('plastic', w, h, 0.05, 0, 0.35 + h / 2, 0, { color: 0x111214, bevel: 0.01 }); if (p.on) k.glow(w - 0.04, h - 0.04, 0.005, 0, 0.35 + h / 2, 0.028, 0x6fa8ff, 1.2); else k.box('glass', w - 0.04, h - 0.04, 0.005, 0, 0.35 + h / 2, 0.028, { color: 0x050505 });
      k.box('plastic', 0.06, 0.3, 0.04, 0, 0.2, -0.02, { color: 0x111214 }); k.box('plastic', 0.4, 0.02, 0.22, 0, 0.05, 0, { color: 0x111214 }); if (p.on) k.light('point', 0, 0.35 + h / 2, 0.4, { color: 0x6fa8ff, intensity: 1.5, distance: 4 }); } },
  computer: { params: { on: true },
    build(k, p) { k.box('plastic', 0.55, 0.33, 0.03, 0, 0.3, 0, { color: 0x15171a, bevel: 0.008 }); if (p.on) k.glow(0.51, 0.29, 0.004, 0, 0.3, 0.017, 0x9ac4ff, 1.0); k.box('plastic', 0.05, 0.14, 0.05, 0, 0.08, -0.03, { color: 0x15171a }); k.box('plastic', 0.22, 0.012, 0.16, 0, 0.006, -0.02, { color: 0x15171a });
      k.box('plastic', 0.44, 0.02, 0.14, 0, 0.01, 0.24, { color: 0x202226, bevel: 0.004 }); k.box('plastic', 0.06, 0.02, 0.1, 0.32, 0.01, 0.24, { color: 0x202226, bevel: 0.008 }); } },
  rug: { params: { w: 2.4, d: 1.7, color: 0x8a3a2a, border: 0xd8c8a0 },
    build(k, p) { k.box('carpet', p.w, 0.012, p.d, 0, 0.006, 0, { color: p.color }); for (const s of [-1, 1]) { k.box('carpet', p.w, 0.013, 0.08, 0, 0.0065, s * (p.d / 2 - 0.12), { color: p.border }); k.box('carpet', 0.08, 0.013, p.d, s * (p.w / 2 - 0.12), 0.0065, 0, { color: p.border }); } } },
  pictureFrame: { params: { w: 0.6, h: 0.45, color: 0x3a2a1a, seed: 1 },
    build(k, p, r) { k.box('woodVarnish', p.w, p.h, 0.03, 0, 0, 0, { color: p.color }); const c1 = new THREE.Color().setHSL(r(), 0.4, 0.45), c2 = new THREE.Color().setHSL(r(), 0.5, 0.65);
      k.box('matte', p.w - 0.08, (p.h - 0.08) * 0.55, 0.005, 0, (p.h - 0.08) * 0.225, 0.016, { color: c2 }); k.box('matte', p.w - 0.08, (p.h - 0.08) * 0.45, 0.005, 0, -(p.h - 0.08) * 0.275, 0.016, { color: c1 }); k.sphere('matte', 0.05, p.w * 0.2, p.h * 0.18, 0.017, { color: 0xffe8a0, sz: 0.1 }); } },
  plant: { params: { size: 1, pot: 0xb0603a, leaves: 0x3f7a34 },
    build(k, p, r) { const s = p.size; k.lathe('ceramic', [[0, 0], [0.13 * s, 0], [0.17 * s, 0.32 * s], [0.18 * s, 0.34 * s], [0.16 * s, 0.34 * s], [0, 0.3 * s]], 0, 0, 0, { color: p.pot });
      k.cyl('dirt', 0.155 * s, 0.155 * s, 0.01, 0, 0.31 * s, 0, { color: 0x4a3a2a });
      for (let i = 0; i < 14; i++) { const a = r() * TAU, el = r.range(0.4, 1.3), L = r.range(0.35, 0.65) * s, x = Math.cos(a) * Math.cos(el) * L, y = Math.sin(el) * L, z = Math.sin(a) * Math.cos(el) * L;
        k.rod('foliage', [0, 0.3 * s, 0], [x * 0.7, 0.3 * s + y * 0.8, z * 0.7], 0.006 * s, { color: 0x4a6a2a }); k.geo('foliage', blobGeo(i % 4, 0.15, 1, 0.25), { x, y: 0.3 * s + y, z, sx: 0.09 * s, sy: 0.09 * s, sz: 0.2 * s, ry: -a, rx: -el * 0.5 }, varyColor(p.leaves, 0.15, 0.02, r)); }
      k.solid(0.36 * s, 0.9 * s, 0.36 * s, 0, 0.45 * s, 0); } },
  // ------------------------------------------------------------------ natureza
  // árvores realistas (nexo/trees.js): galhos ramificados + cartões de folhas recortados. kind: oak|birch|willow|dead|palm|pine
  tree: { params: { kind: 'oak', height: 8, leaves: null, bark: null, seed: 1, autumn: 0, density: 1 },
    build(k, p) { treePrefab(k, p); } },
  pine: { params: { height: 10, color: null, bark: null, seed: 1, density: 1 }, build(k, p) { treePrefab(k, { ...p, kind: 'pine', leaves: p.color }); } },
  palm: { params: { height: 9, leaves: null, seed: 1 }, build(k, p) { treePrefab(k, { ...p, kind: 'palm' }); } },
  birch: { params: { height: 10, leaves: null, seed: 1, autumn: 0 }, build(k, p) { treePrefab(k, { ...p, kind: 'birch' }); } },
  willow: { params: { height: 8, leaves: null, seed: 1 }, build(k, p) { treePrefab(k, { ...p, kind: 'willow' }); } },
  deadTree: { params: { height: 7, seed: 1 }, build(k, p) { treePrefab(k, { ...p, kind: 'dead' }); } },
  bush: { params: { size: 1, color: null, flowers: 0, flowerColor: 0xe05a8a, seed: 1 },
    build(k, p, r) { const s = p.size; k.push(0, 0, 0, 0, 0, 0, s); treePrefab(k, { kind: 'bush', height: 1.6, seed: p.seed, leaves: p.color }); k.pop();
      for (let i = 0; i < p.flowers; i++) { const a = r() * TAU, el = r.range(0.1, 1.2), d = 0.7 * s; k.sphere('plastic', 0.035 * s, Math.cos(a) * Math.cos(el) * d, 0.7 * s + Math.sin(el) * d * 0.6, Math.sin(a) * Math.cos(el) * d, { color: varyColor(p.flowerColor, 0.1, 0.03, r), seg: 8 }); } } },
  rock: { params: { size: 1, color: 0x8a8478, seed: 1, flat: 0.7 },
    build(k, p, r) { const s = p.size; k.geo('rock', blobGeo(p.seed % 7, 0.38, 2, p.flat), { y: s * 0.25 * p.flat, sx: s * r.range(0.8, 1.2), sy: s * 0.8, sz: s * r.range(0.8, 1.2), ry: r() * TAU }, p.color); k.solid(s * 1.6, s * p.flat * 1.1, s * 1.6, 0, s * p.flat * 0.5, 0); } },
  grassPatch: { params: { w: 4, d: 4, density: 60, color: 0x4a7a2a, seed: 1, height: 0.35 },
    build(k, p, r) { const n = Math.round(p.w * p.d * p.density); for (let i = 0; i < n; i++) { const x = r.range(-p.w / 2, p.w / 2), z = r.range(-p.d / 2, p.d / 2), h = p.height * r.range(0.5, 1.2), a = r() * TAU, lean = r.range(-0.4, 0.4);
      k.box('foliage', 0.012, h, 0.003, x, h / 2, z, { ry: a, rx: lean, color: varyColor(p.color, 0.25, 0.04, r) }); } } },
  // ------------------------------------------------------------------ objetos
  crate: { params: { size: 0.6, color: 0xa88a62 },
    build(k, p) { const s = p.size; k.box('planks', s, s, s, 0, s / 2, 0, { color: p.color, bevel: 0.006 }); for (const a of [-1, 1]) for (const b of [-1, 1]) { k.box('wood', 0.05, s + 0.004, 0.05, a * (s / 2 - 0.02), s / 2, b * (s / 2 - 0.02), { color: C(p.color, 0.8) }); k.box('wood', s + 0.004, 0.05, 0.05, 0, s / 2 + a * (s / 2 - 0.02), b * (s / 2 - 0.02), { color: C(p.color, 0.8) }); }
      k.solid(s, s, s, 0, s / 2, 0); k.socket('top', 0, s, 0); } },
  barrel: { params: { color: 0x3a5a7a, material: 'paint' },
    build(k, p) { k.lathe(p.material, [[0, 0], [0.27, 0], [0.3, 0.44], [0.27, 0.88], [0, 0.88]], 0, 0, 0, { color: p.color, seg: 24 }); for (const y of [0.04, 0.3, 0.58, 0.84]) k.torus('steel', y === 0.3 || y === 0.58 ? 0.296 : 0.275, 0.012, 0, y, 0, { rx: PI / 2, color: C(p.color, 0.6) }); k.solid(0.6, 0.88, 0.6, 0, 0.44, 0); k.socket('top', 0, 0.88, 0); } },
  chest: { params: { color: 0x7a4a2a },
    build(k, p) { k.box('planks', 0.9, 0.45, 0.55, 0, 0.225, 0, { color: p.color }); k.geo('planks', latheHalfCyl(), { x: 0, y: 0.45, z: 0, sx: 0.9, sy: 0.18, sz: 0.275 }, p.color); for (const x of [-0.35, 0, 0.35]) k.box('iron', 0.05, 0.46, 0.56, x, 0.23, 0, { color: 0x4a4440 });
      k.box('gold', 0.08, 0.1, 0.02, 0, 0.42, 0.285); k.solid(0.9, 0.65, 0.55, 0, 0.32, 0); } },
  trashCan: { params: { color: 0x3a4046 }, build(k, p) { k.cyl('plastic', 0.17, 0.14, 0.38, 0, 0.19, 0, { color: p.color, seg: 18 }); k.torus('plastic', 0.165, 0.012, 0, 0.38, 0, { rx: PI / 2, color: C(p.color, 0.8) }); k.solid(0.34, 0.38, 0.34, 0, 0.19, 0); } },
  bench: { params: { l: 1.8, color: 0x8a5a3a, frame: 0x222222 },
    build(k, p) { for (let i = 0; i < 4; i++) k.box('woodVarnish', p.l, 0.035, 0.09, 0, 0.44, -0.16 + i * 0.105, { color: p.color, bevel: 0.006 }); for (let i = 0; i < 3; i++) k.box('woodVarnish', p.l, 0.09, 0.03, 0, 0.6 + i * 0.12, -0.24, { color: p.color, rx: -0.15, bevel: 0.006 });
      for (const s of [-1, 1]) { k.box('iron', 0.05, 0.44, 0.5, s * (p.l / 2 - 0.15), 0.22, 0, { color: p.frame }); k.box('iron', 0.05, 0.5, 0.05, s * (p.l / 2 - 0.15), 0.7, -0.26, { color: p.frame, rx: -0.15 }); }
      k.solid(p.l, 0.5, 0.55, 0, 0.25, 0); k.socket('seat', 0, 0.46, 0); } },
  fence: { params: { l: 4, h: 1.1, color: 0xe8e4dc, material: 'paint', style: 'picket' },
    build(k, p) { const n = Math.max(2, Math.round(p.l / 0.14)); if (p.style === 'picket') for (let i = 0; i < n; i++) { const x = -p.l / 2 + (i + 0.5) * p.l / n; k.box(p.material, 0.08, p.h, 0.02, x, p.h / 2, 0, { color: p.color }); k.box(p.material, 0.056, 0.056, 0.02, x, p.h, 0, { rz: PI / 4, color: p.color }); }
      else for (let i = 0; i <= Math.round(p.l / 0.12); i++) k.rod('iron', [-p.l / 2 + i * 0.12, 0, 0], [-p.l / 2 + i * 0.12, p.h, 0], 0.008, { color: 0x222222 });
      for (const y of [0.25, p.h - 0.2]) k.box(p.material, p.l, 0.07, 0.025, 0, y, -0.025, { color: p.color }); for (const x of [-p.l / 2, p.l / 2]) k.box(p.material, 0.09, p.h + 0.1, 0.09, x, (p.h + 0.1) / 2, -0.02, { color: p.color });
      k.solid(p.l, p.h, 0.1, 0, p.h / 2, 0); k.socket('start', -p.l / 2, 0, 0, [-1, 0, 0]); k.socket('end', p.l / 2, 0, 0, [1, 0, 0]); } },
  streetLamp: { params: { h: 4.5, color: 0x2a2c2e, light: 0xffd9a0, intensity: 30, on: true },
    build(k, p) { k.cyl('iron', 0.12, 0.14, 0.4, 0, 0.2, 0, { color: p.color }); k.cyl('iron', 0.05, 0.07, p.h, 0, p.h / 2, 0, { color: p.color, seg: 12 }); k.tube('iron', [[0, p.h - 0.1, 0], [0, p.h + 0.2, 0.2], [0, p.h + 0.15, 0.7]], 0.035, { color: p.color });
      k.lathe('iron', [[0, 0.12], [0.08, 0.1], [0.22, -0.05], [0.2, -0.07], [0, -0.07]], 0, p.h + 0.1, 0.75, { color: p.color }); if (p.on) { k.glow(0.3, 0.02, 0.3, 0, p.h + 0.02, 0.75, p.light, 4); k.light('spot', 0, p.h - 0.05, 0.75, { color: p.light, intensity: p.intensity, distance: 18, angle: 55, shadow: true, target: [0, 0, 0.75] }); }
      k.solid(0.3, p.h, 0.3, 0, p.h / 2, 0); } },
  column: { params: { h: 3, r: 0.25, material: 'marble', color: 0xeeeae2 },
    build(k, p) { k.box(p.material, p.r * 2.6, 0.2, p.r * 2.6, 0, 0.1, 0, { color: p.color }); k.lathe(p.material, [[p.r * 1.1, 0.2], [p.r, 0.3], [p.r * 0.9, p.h - 0.3], [p.r * 1.05, p.h - 0.22]], 0, 0, 0, { color: p.color, seg: 28 }); k.box(p.material, p.r * 2.6, 0.22, p.r * 2.6, 0, p.h - 0.11, 0, { color: p.color }); k.solid(p.r * 2.2, p.h, p.r * 2.2, 0, p.h / 2, 0); k.socket('top', 0, p.h, 0); } },
  fireplace: { params: { color: 0xd8d0c4, fire: true },
    build(k, p) { k.box('brick', 1.6, 1.2, 0.5, 0, 0.6, 0, { color: 0xffffff }); k.box('stone', 1.8, 0.1, 0.6, 0, 1.25, 0.04, { color: p.color }); k.box('rubber', 0.8, 0.6, 0.3, 0, 0.42, 0.11, { color: 0x0a0806 }); k.box('stone', 1.2, 0.08, 0.4, 0, 0.04, 0.35, { color: p.color });
      for (let i = 0; i < 3; i++) k.cyl('bark', 0.05, 0.05, 0.5, (i - 1) * 0.12, 0.18, 0.15, { rz: PI / 2, ry: (i - 1) * 0.3, color: 0x5a3a24 });
      if (p.fire) { k.light('point', 0, 0.45, 0.45, { color: 0xff8a3a, intensity: 6, distance: 7, flicker: 'fire', shadow: true }); k.effect('fire', 0, 0.25, 0.15, { scale: 0.5 }); }
      k.box('brick', 1.0, 1.6, 0.4, 0, 2.05, -0.05); k.solid(1.8, 1.3, 0.6, 0, 0.65, 0); } },
  car: { params: { color: 0xa82a2a, seed: 1 },
    build(k, p) { const side = [[-2.1, 0.32], [2.1, 0.32], [2.15, 0.62], [2.05, 0.82], [0.9, 0.9], [0.35, 1.36], [-1.15, 1.38], [-1.85, 0.95], [-2.15, 0.88]];
      const sh = new THREE.Shape(side.map(q => new THREE.Vector2(q[0], q[1]))), body = new THREE.ExtrudeGeometry(sh, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 4, curveSegments: 8 }); body.translate(0, 0, -0.85); boxProjectUV(body); body.computeVertexNormals();
      k.geo({ preset: 'paint', roughness: 0.25, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05 }, body, { ry: 0 }, p.color);
      // vidros laterais e para-brisas
      const gl = [[0.82, 0.95], [0.35, 1.3], [-1.08, 1.32], [-1.72, 0.98]], gs = new THREE.Shape(gl.map(q => new THREE.Vector2(q[0], q[1]))), gg = new THREE.ExtrudeGeometry(gs, { depth: 1.86, bevelEnabled: false }); gg.translate(0, 0, -0.93);
      k.geo({ preset: 'glass', color: 0x1a2228, opacity: 0.75 }, gg, {}, 0xffffff);
      for (const [x, z] of [[1.35, 0.86], [-1.35, 0.86], [1.35, -0.86], [-1.35, -0.86]]) { k.cyl('rubber', 0.34, 0.34, 0.24, x, 0.34, z, { rx: PI / 2, seg: 24 }); k.cyl('chrome', 0.2, 0.2, 0.25, x, 0.34, z, { rx: PI / 2, seg: 18 }); }
      for (const z of [-0.6, 0.6]) { k.glow(0.04, 0.12, 0.3, 2.19, 0.7, z, 0xfff6e0, 3); k.glow(0.04, 0.1, 0.3, -2.18, 0.75, z, 0xff2010, 2); }
      k.box('rubber', 4.4, 0.18, 1.8, 0, 0.36, 0, { color: 0x151515 }); k.solid(4.4, 1.4, 1.9, 0, 0.7, 0); } },
  sign: { params: { text: 'NEXO', sub: '', bg: '#1c2f4a', fg: '#f1ede0', w: 1.2, h: 0.5, post: true },
    build(k, p) { const t = textTexture({ text: p.text, sub: p.sub, bg: p.bg, fg: p.fg, w: 512, h: Math.round(512 * p.h / p.w) }), m = new THREE.MeshStandardNodeMaterial({ map: t, roughness: 0.6 });
      const y = p.post ? 1.6 : 0; k.mesh(new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), m), { y, z: 0.026 }); k.box('paint', p.w + 0.04, p.h + 0.04, 0.05, 0, y, 0, { color: 0x2a2a2a });
      if (p.post) { for (const s of [-1, 1]) k.cyl('steel', 0.03, 0.03, y + p.h / 2, s * p.w * 0.4, (y + p.h / 2) / 2, -0.03, { color: 0x555555 }); k.solid(p.w, y + p.h / 2, 0.1, 0, (y + p.h / 2) / 2, 0); } } },
  note: { params: { title: 'Bilhete', text: 'Olá.', color: '#f2ecd8' },
    build(k, p) { const t = textTexture({ text: p.title, lines: String(p.text).split('\n').slice(0, 6), paper: true, w: 256, h: 340, align: 'left' }), m = new THREE.MeshStandardNodeMaterial({ map: t, roughness: 0.9, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.28), m); mesh.rotation.x = -PI / 2; mesh.position.y = 0.003; mesh.castShadow = false; mesh.receiveShadow = true; k.mesh(mesh, { y: 0.003, rx: -PI / 2, ry: 0.3 });
      k.interactive(0, 0.05, 0, { kind: 'read', title: p.title, text: p.text, label: 'Ler' }); } },
  well: { params: {}, build(k, p) { k.lathe('rockWall', [[0.8, 0], [0.8, 0.8], [0.62, 0.8], [0.62, 0.05], [0, 0.05]], 0, 0, 0, { seg: 28 }); for (const s of [-1, 1]) k.box('wood', 0.1, 1.6, 0.1, s * 0.72, 1.4, 0, { color: 0x6a4a30 }); k.cyl('wood', 0.06, 0.06, 1.5, 0, 2.0, 0, { rz: PI / 2, color: 0x6a4a30 }); k.geo('roofTiles', latheHalfCyl(), { y: 2.2, sx: 1.9, sy: 0.6, sz: 0.9 }); k.solid(1.6, 0.8, 1.6, 0, 0.4, 0); } },
};
function coneBlob(seed) {
  const key = 'cone' + seed; let g = BLOB.get(key); if (g) return g; g = new THREE.ConeGeometry(1, 1, 14, 4, false); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = wfbm(x * 3 + seed, z * 3 + y * 2, 3, seed); const k = 1 + (n - 0.5) * 0.5; p.setXYZ(i, x * k, y, z * k); }
  g.computeVertexNormals(); boxProjectUV(g); BLOB.set(key, g); return g;
}
let _halfCyl = null;
function latheHalfCyl() { if (_halfCyl) return _halfCyl; const g = new THREE.CylinderGeometry(1, 1, 1, 18, 1, false, 0, PI); g.rotateZ(PI / 2); boxProjectUV(g); _halfCyl = g; return g; }

export function registerPrefab(name, build, params = {}) { PREFABS[name] = { params, build }; }
export const prefabNames = () => Object.keys(PREFABS);
