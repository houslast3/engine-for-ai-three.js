/*! Nexo · texturas procedurais: cor + normal (da altura) + rugosidade, em mosaico, sob demanda, com cache. */
import { THREE, clamp01, lerp, smoothstep as ss, TAU, vnoise, fbm, pnoise, ridged, worley, hash2i, color } from './core.js';

let ANISO = 8, BASE_SIZE = 512, QUALITY = 1;
export const textureQuality = () => QUALITY;
export function setTextureQuality(q) { QUALITY = q; BASE_SIZE = q <= 0 ? 256 : q >= 2 ? 1024 : 512; ANISO = q <= 0 ? 4 : 8; }

export function dataTex(arr, w, h, srgb) {
  const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = ANISO; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
export function canvasTex(c, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }

/**
 * Gera mapas a partir de fn(u, v, o, p): o = [r, g, b, altura, rugosidade, metal]
 * ns = força da normal. Retorna { map, normalMap, roughnessMap, metalnessMap? }.
 */
export function makeMaps(size, fn, p = {}, ns = 2) {
  const n = size * size, C = new Uint8Array(n * 4), H = new Float32Array(n), RG = new Uint8Array(n * 4), o = [0, 0, 0, 0, 0.5, 0];
  let hasMetal = false;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    o[4] = 0.5; o[5] = 0; fn(x / size, y / size, o, p); const i = y * size + x, j = i * 4;
    C[j] = clamp01(o[0]) * 255; C[j + 1] = clamp01(o[1]) * 255; C[j + 2] = clamp01(o[2]) * 255; C[j + 3] = 255; H[i] = o[3];
    // canal G = rugosidade, B = metalicidade (convenção glTF, usada por roughnessMap e metalnessMap)
    RG[j] = 255; RG[j + 1] = clamp01(o[4]) * 255; RG[j + 2] = clamp01(o[5]) * 255; RG[j + 3] = 255; if (o[5] > 0) hasMetal = true;
  }
  const N = new Uint8Array(n * 4), k = ns * size / 256 * (p.bump ?? 1);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = H[y * size + (x + size - 1) % size], xr = H[y * size + (x + 1) % size], yu = H[((y + size - 1) % size) * size + x], yd = H[((y + 1) % size) * size + x];
    const nx = -(xr - xl) * k, ny = (yd - yu) * k, l = Math.hypot(nx, ny, 1), j = (y * size + x) * 4;
    N[j] = (nx / l * 0.5 + 0.5) * 255; N[j + 1] = (ny / l * 0.5 + 0.5) * 255; N[j + 2] = (1 / l * 0.5 + 0.5) * 255; N[j + 3] = 255;
  }
  const rough = dataTex(RG, size, size, false);
  return { map: dataTex(C, size, size, true), normalMap: dataTex(N, size, size, false), roughnessMap: rough, metalnessMap: hasMetal ? rough : null, size };
}

const set = (o, r, g, b, h, ro) => { o[0] = r; o[1] = g; o[2] = b; o[3] = h; if (ro !== undefined) o[4] = ro; };
const grey = (o, v, h, ro) => set(o, v, v, v, h, ro);
const tile = (t, n) => { const f = t * n; return [Math.floor(f), f - Math.floor(f)]; };
const edge = (fx, fy) => Math.min(fx, 1 - fx, fy, 1 - fy);

/** Catálogo de geradores. Todos produzem mosaico perfeito em [0,1]². `size` real (m) = TEX_METERS[nome]. */
export const GENERATORS = {
  // reboco/pintura lisa: branco, tingido pela cor do material
  plaster(u, v, o, p) {
    const s = p.seed || 0, n = fbm(u * 6, v * 6, 6, 6, 5, 11 + s), st = fbm(u * 3, v * 3, 3, 3, 4, 23 + s), g = vnoise(u * 160, v * 160, 160, 160, 31 + s);
    const b = 0.9 + (n - 0.5) * 0.1 - Math.max(0, st - 0.64) * (p.dirt ?? 0.18) + (g - 0.5) * 0.04; grey(o, b, n * 0.7 + g * 0.3, 0.88 + (g - 0.5) * 0.1);
  },
  brick(u, v, o, p) {
    const rows = p.rows || 12, cols = p.cols || 5, row = Math.floor(v * rows), fu = u * cols + (row & 1) * 0.5, col = Math.floor(fu), bx = fu - col, by = v * rows - row;
    const m = ss(0.4, 1.6, Math.min(Math.min(bx, 1 - bx) * 20, Math.min(by, 1 - by) * 8.3));
    const id = hash2i(((col % cols) + cols) % cols, row, 7 + (p.seed || 0)), n = fbm(u * 24, v * 24, 24, 24, 3, 41), k = 0.72 + 0.42 * id + (n - 0.5) * 0.35, mo = 0.5 + n * 0.12;
    set(o, lerp(mo, 0.62 * k, m), lerp(mo * 0.98, 0.3 * k, m), lerp(mo * 0.95, 0.21 * k, m), m * (0.7 + n * 0.3) + (1 - m) * 0.05, lerp(0.95, 0.78 + n * 0.1, m));
  },
  // tijolo claro/neutro, tingível
  brickWhite(u, v, o, p) { GENERATORS.brick(u, v, o, p); const l = (o[0] + o[1] + o[2]) / 3 * 1.5; grey(o, clamp01(0.3 + l * 0.75), o[3], o[4]); },
  concrete(u, v, o, p) {
    const a = fbm(u * 5, v * 5, 5, 5, 5, 101), sp = vnoise(u * 180, v * 180, 180, 180, 103), st = fbm(u * 2, v * 9, 2, 9, 3, 105), pore = vnoise(u * 90, v * 90, 90, 90, 107) > 0.86 ? 0.82 : 1;
    const b = (0.66 + (a - 0.5) * 0.3 + (sp - 0.5) * 0.12 - Math.max(0, st - 0.6) * 0.5) * pore; set(o, b, b * 0.99, b * 0.965, a * 0.5 + sp * 0.5 - (1 - pore) * 0.5, 0.78 + (a - 0.5) * 0.2);
  },
  wood(u, v, o, p) {
    const w = fbm(u * 2, v * 4, 2, 4, 3, 51), g = fbm(u * 4, v * 64, 4, 64, 3, 53), r = 0.5 + 0.5 * Math.sin((v * 9 + w * 2.6) * TAU), t = clamp01(r * 0.45 + g * 0.6 - 0.05);
    set(o, lerp(0.86, 0.5, t), lerp(0.66, 0.35, t), lerp(0.44, 0.2, t), g * 0.8 + r * 0.2, p.varnish ? 0.25 + g * 0.1 : 0.62 + g * 0.15);
  },
  // tábuas corridas (piso/deque): 8 tábuas por mosaico de 1,6 m
  planks(u, v, o, p) {
    const n = p.boards || 8, [bi, by] = tile(v, n), off = hash2i(bi, 3, 5), [li, bx] = tile(u + off, 2), id = hash2i(bi, li, 9);
    const w = fbm(u * 3 + id * 7, v * n * 0.5, 3, n * 0.5, 3, 55), gr = fbm(u * 64, v * 4 * n / 8, 64, 4 * n / 8, 3, 57);
    const ring = 0.5 + 0.5 * Math.sin((u * 14 + w * 3 + id * 9) * TAU), t = clamp01(ring * 0.4 + gr * 0.6 - 0.1);
    const gap = ss(0.0, 0.035, Math.min(by, 1 - by)) * ss(0.0, 0.006, Math.min(bx, 1 - bx)), tone = 0.8 + id * 0.35;
    set(o, lerp(0.15, lerp(0.84, 0.5, t) * tone, gap), lerp(0.1, lerp(0.62, 0.34, t) * tone, gap), lerp(0.06, lerp(0.4, 0.19, t) * tone, gap), gap * (0.8 + gr * 0.2), lerp(0.9, (p.varnish ? 0.3 : 0.6) + gr * 0.12, gap));
  },
  // parquet espinha-de-peixe simplificado (quadriculado alternado)
  parquet(u, v, o, p) {
    const [cx, fx] = tile(u, 4), [cy, fy] = tile(v, 4), flip = (cx + cy) & 1, a = flip ? fx : fy, b = flip ? fy : fx, [si, sb] = tile(b, 4), id = hash2i(cx * 7 + si, cy, 61);
    const g = fbm((flip ? v : u) * 40, (flip ? u : v) * 4, 40, 4, 3, 63), t = clamp01(g * 0.8 + id * 0.3), gap = ss(0, 0.05, Math.min(sb, 1 - sb)) * ss(0, 0.012, Math.min(a, 1 - a));
    set(o, lerp(0.12, lerp(0.78, 0.48, t), gap), lerp(0.08, lerp(0.55, 0.32, t), gap), lerp(0.05, lerp(0.33, 0.18, t), gap), gap, lerp(0.9, 0.35 + g * 0.1, gap));
  },
  // azulejo/ladrilho: branco tingível, rejunte escuro
  tiles(u, v, o, p) {
    const n = p.count || 4, [ix, fx] = tile(u, n), [iy, fy] = tile(v, n), e = edge(fx, fy), gr = ss(0.01, 0.03, e), bevel = ss(0.01, 0.08, e);
    const tone = 0.93 + 0.07 * hash2i(ix, iy, 81 + (p.seed || 0)), nn = fbm(u * 12, v * 12, 12, 12, 3, 83), dirt = fbm(u * 3, v * 3, 3, 3, 3, 85);
    grey(o, lerp(0.42 - dirt * 0.1, tone * (0.95 + (nn - 0.5) * 0.06), gr), bevel * 0.9 + nn * 0.05, lerp(0.85, 0.12 + nn * 0.08, gr));
  },
  // granilite / terrazzo
  terrazzo(u, v, o, p) {
    const [ix, fx] = tile(u, 2), [iy, fy] = tile(v, 2), gr = ss(0.004, 0.012, edge(fx, fy)), n = fbm(u * 10, v * 10, 10, 10, 3, 83), c1 = vnoise(u * 90, v * 90, 90, 90, 85), c2 = vnoise(u * 140, v * 140, 140, 140, 87);
    let r = 0.8 + (n - 0.5) * 0.1, g = 0.78 + (n - 0.5) * 0.1, b = 0.72 + (n - 0.5) * 0.1;
    if (c1 > 0.72) { r -= 0.22; g -= 0.2; b -= 0.16; } else if (c1 < 0.2) { r -= 0.08; g -= 0.03; b += 0.02; } if (c2 > 0.8) { r += 0.1; g += 0.09; b += 0.06; }
    const tone = 0.92 + 0.1 * hash2i(ix, iy, 81); set(o, lerp(0.3, r * tone, gr), lerp(0.29, g * tone, gr), lerp(0.27, b * tone, gr), gr * 0.8, lerp(0.8, 0.22, gr));
  },
  marble(u, v, o, p) {
    const w = fbm(u * 4, v * 4, 4, 4, 6, 201 + (p.seed || 0)), vein = Math.abs(Math.sin((u * 3 + v * 2 + w * 4) * TAU * 0.5)), vv = Math.pow(1 - vein, 14), fine = Math.pow(1 - Math.abs(Math.sin((u * 7 - v * 5 + w * 7) * TAU)), 30);
    const b = 0.92 - vv * 0.45 - fine * 0.2 + (w - 0.5) * 0.06; set(o, b, b * 0.985, b * 0.97, (w - 0.5) * 0.05, 0.08 + vv * 0.1);
  },
  stone(u, v, o, p) {
    const a = fbm(u * 8, v * 8, 8, 8, 5, 71), sp = vnoise(u * 200, v * 200, 200, 200, 73), c = fbm(u * 4, v * 4, 4, 4, 4, 75);
    const crack = ss(0.0, 0.014, Math.abs(c - 0.5)), b = (0.62 + (a - 0.5) * 0.4 + (sp - 0.5) * 0.2) * (0.55 + 0.45 * crack);
    set(o, b, b * 0.98, b * 0.95, a * 0.55 + sp * 0.45 - (1 - crack) * 0.8, 0.6 + a * 0.3);
  },
  // calçamento de paralelepípedos (Worley)
  cobblestone(u, v, o, p) {
    const w = worley(u * 6, v * 6, 6, 6, 91, 0.8), e = w.d2 - w.d1, m = ss(0.04, 0.16, e), n = fbm(u * 30, v * 30, 30, 30, 3, 93), tone = 0.45 + w.id * 0.3;
    const dome = m * (0.6 + Math.sqrt(Math.max(0, 1 - w.d1 * 1.6)) * 0.4); set(o, lerp(0.17, tone * (0.9 + n * 0.2), m), lerp(0.16, tone * 0.97 * (0.9 + n * 0.2), m), lerp(0.14, tone * 0.92 * (0.9 + n * 0.2), m), dome + n * 0.05, lerp(0.95, 0.55 + n * 0.2, m));
  },
  // pedras de muro irregulares
  rockWall(u, v, o, p) {
    const w = worley(u * 4, v * 7, 4, 7, 95, 0.9), e = w.d2 - w.d1, m = ss(0.03, 0.12, e), n = fbm(u * 20, v * 20, 20, 20, 4, 97), tone = 0.4 + w.id * 0.35;
    set(o, lerp(0.35, tone * (0.85 + n * 0.3), m), lerp(0.33, tone * 0.95 * (0.85 + n * 0.3), m), lerp(0.3, tone * 0.88 * (0.85 + n * 0.3), m), m * (0.7 + Math.sqrt(Math.max(0, 1 - w.d1)) * 0.3) + n * 0.1, lerp(0.95, 0.7, m));
  },
  metal(u, v, o, p) {
    const s = fbm(u * 2, v * 128, 2, 128, 3, 61), n = fbm(u * 8, v * 8, 8, 8, 3, 63), b = 0.85 + (s - 0.5) * 0.18 + (n - 0.5) * 0.1;
    grey(o, b, s * 0.5, 0.28 + s * 0.2 + Math.max(0, n - 0.62) * 1.2); o[5] = 1;
  },
  // chapa xadrez antiderrapante
  diamondPlate(u, v, o, p) {
    const [ix, fx] = tile(u, 8), [iy, fy] = tile(v, 8), alt = (ix + iy) & 1, a = alt ? fx - 0.5 : fy - 0.5, b = alt ? fy - 0.5 : fx - 0.5;
    const bump = ss(0.12, 0.05, Math.abs(a + b) * 0.7) * ss(0.42, 0.3, Math.abs(a - b) * 0.7), n = fbm(u * 6, v * 6, 6, 6, 3, 65);
    grey(o, 0.72 + bump * 0.12 + (n - 0.5) * 0.1, bump, 0.35 + n * 0.25); o[5] = 1;
  },
  rust(u, v, o, p) {
    const a = fbm(u * 6, v * 6, 6, 6, 5, 141), b = fbm(u * 30, v * 30, 30, 30, 3, 143), t = ss(0.4, 0.6, a + (b - 0.5) * 0.4);
    set(o, lerp(0.55, 0.45 + b * 0.15, t), lerp(0.55, 0.22 + b * 0.08, t), lerp(0.57, 0.1, t), t * 0.6 + b * 0.4, lerp(0.35, 0.9, t)); o[5] = 1 - t;
  },
  asphalt(u, v, o, p) {
    const sp = vnoise(u * 128, v * 128, 128, 128, 111), a = fbm(u * 6, v * 6, 6, 6, 4, 113), st = vnoise(u * 300, v * 300, 300, 300, 115) > 0.9 ? 0.12 : 0;
    const b = 0.2 + (sp - 0.5) * 0.14 + (a - 0.5) * 0.1 + st; set(o, b, b, b * 1.04, sp, 0.6 + a * 0.35);
  },
  grass(u, v, o, p) {
    const a = fbm(u * 5, v * 5, 5, 5, 5, 121), g = fbm(u * 60, v * 60, 60, 60, 3, 123), bl = vnoise(u * 256, v * 256, 256, 256, 125), dry = ss(0.55, 0.75, fbm(u * 3, v * 3, 3, 3, 3, 127));
    const k = 0.78 + bl * 0.4 + (g - 0.5) * 0.2, d = dry * 0.35; set(o, lerp(0.2, 0.36, d) * k, lerp(0.36, 0.34, d) * k, lerp(0.1, 0.12, d) * k, g * 0.5 + bl * 0.5, 0.85 + bl * 0.1);
  },
  dirt(u, v, o, p) {
    const a = fbm(u * 5, v * 5, 5, 5, 5, 131), sp = vnoise(u * 200, v * 200, 200, 200, 133), pb = worley(u * 16, v * 16, 16, 16, 135, 1), peb = ss(0.25, 0.15, pb.d1);
    const b = (0.38 + (a - 0.5) * 0.25) * (0.85 + sp * 0.3); set(o, lerp(b, 0.5, peb * 0.6), lerp(b * 0.78, 0.48, peb * 0.6), lerp(b * 0.56, 0.44, peb * 0.6), a * 0.4 + sp * 0.2 + peb * 0.6, 0.9 - peb * 0.2);
  },
  sand(u, v, o, p) {
    const r = fbm(u * 3, v * 3, 3, 3, 3, 151), rip = 0.5 + 0.5 * Math.sin((v * 14 + r * 4) * TAU), sp = vnoise(u * 256, v * 256, 256, 256, 153);
    const b = 0.78 + (sp - 0.5) * 0.12 + rip * 0.04; set(o, b, b * 0.88, b * 0.66, rip * 0.4 + sp * 0.3, 0.92);
  },
  snow(u, v, o, p) { const a = fbm(u * 4, v * 4, 4, 4, 5, 161), sp = vnoise(u * 256, v * 256, 256, 256, 163); const b = 0.93 + (a - 0.5) * 0.06; set(o, b, b, b * 1.03 + 0.02, a * 0.7 + sp * 0.2, sp > 0.95 ? 0.2 : 0.7); },
  rock(u, v, o, p) {
    const r = ridged(u * 4, v * 4, 4, 4, 5, 171), a = fbm(u * 16, v * 16, 16, 16, 4, 173), l = ss(0.62, 0.7, fbm(u * 2, v * 6, 2, 6, 3, 175)) * 0.12;
    const b = 0.38 + r * 0.25 + (a - 0.5) * 0.15 - l; set(o, b, b * 0.97, b * 0.92, r * 0.8 + a * 0.2, 0.75 + a * 0.2);
  },
  bark(u, v, o, p) { const a = fbm(u * 12, v * 3, 12, 3, 4, 131), r = Math.abs(a - 0.5) * 2, b = 0.5 + r * 0.4; set(o, b, b * 0.86, b * 0.72, r, 0.9); },
  leaves(u, v, o, p) {
    const w = worley(u * 10, v * 10, 10, 10, 181, 1), leaf = ss(0.5, 0.3, w.d1), n = fbm(u * 20, v * 20, 20, 20, 3, 183), t = w.id;
    grey(o, lerp(0.42, 0.86 + t * 0.14, leaf) * (0.85 + n * 0.3), leaf * 0.8, 0.65);
  },
  // tecido (trama), branco tingível
  fabric(u, v, o, p) {
    const n = p.weave || 96, wx = Math.sin(u * n * TAU) * 0.5 + 0.5, wy = Math.sin(v * n * TAU) * 0.5 + 0.5, cell = ((Math.floor(u * n) + Math.floor(v * n)) & 1), h = cell ? wx : wy;
    const f = fbm(u * 8, v * 8, 8, 8, 3, 191); grey(o, 0.82 + h * 0.12 + (f - 0.5) * 0.08, h, 0.95);
  },
  carpet(u, v, o, p) { const a = vnoise(u * 300, v * 300, 300, 300, 193), b = fbm(u * 6, v * 6, 6, 6, 4, 195); grey(o, 0.74 + a * 0.2 + (b - 0.5) * 0.12, a, 1.0); },
  leather(u, v, o, p) { const w = worley(u * 40, v * 40, 40, 40, 197, 1), c = ss(0.0, 0.15, w.d2 - w.d1), b = fbm(u * 5, v * 5, 5, 5, 3, 199); grey(o, 0.78 + c * 0.14 + (b - 0.5) * 0.1, c * 0.5, 0.45 + (1 - c) * 0.25); },
  // telhas cerâmicas (fileiras com ondulação)
  roofTiles(u, v, o, p) {
    const rows = 8, [ri, fy] = tile(v, rows), off = (ri & 1) * 0.5, [ci, fx] = tile(u * 1 + off / 6, 6), arch = Math.sin(fx * Math.PI), lap = ss(0.0, 0.15, fy) * (1 - fy * 0.4);
    const id = hash2i(ci, ri, 211), n = fbm(u * 20, v * 20, 20, 20, 3, 213), k = (0.75 + id * 0.3) * (0.85 + n * 0.25) * (0.55 + lap * 0.45);
    set(o, 0.62 * k, 0.28 * k, 0.17 * k, arch * 0.5 + lap * 0.6, 0.7);
  },
  // telhado metálico ondulado
  roofMetal(u, v, o, p) { const r = 0.5 + 0.5 * Math.sin(u * 16 * TAU), n = fbm(u * 4, v * 4, 4, 4, 3, 215); grey(o, 0.75 + r * 0.1 - Math.max(0, n - 0.6) * 0.5, r, 0.4 + n * 0.3); o[5] = 0.8; },
  ceiling(u, v, o, p) {
    const [, fx] = tile(u, 2), [, fy] = tile(v, 2), gr = ss(0.01, 0.03, edge(fx, fy)), dot = vnoise(u * 100, v * 100, 100, 100, 91) > 0.78 ? 0.86 : 1, st = ss(0.64, 0.82, fbm(u * 2, v * 2, 2, 2, 4, 93));
    const b = 0.92 * dot * lerp(0.72, 1, gr); set(o, b * lerp(1, 0.9, st * 0.5), b * lerp(1, 0.85, st * 0.5), b * lerp(1, 0.75, st * 0.5), gr * dot * 0.6, 0.95);
  },
  // padrão de onda para normal da água (cor neutra)
  water(u, v, o, p) { const a = pnoise(u * 8, v * 8, 8, 8, 221) * 0.5 + pnoise(u * 16, v * 16, 16, 16, 223) * 0.3 + pnoise(u * 32, v * 32, 32, 32, 225) * 0.2; grey(o, 1, a * 0.5 + 0.5, 0.05); },
  // pele: poros finos + manchas sutis (tingida pelo tom de pele)
  skin(u, v, o, p) { const pore = vnoise(u * 400, v * 400, 400, 400, 231), m = fbm(u * 8, v * 8, 8, 8, 4, 233), r = fbm(u * 3, v * 3, 3, 3, 3, 235); set(o, 0.96 + (m - 0.5) * 0.06 + (r - 0.5) * 0.05, 0.94 + (m - 0.5) * 0.05, 0.93 + (m - 0.5) * 0.04, pore * 0.3 + m * 0.1, 0.5 + pore * 0.12); },
  // cabelo (fios ao longo de v)
  hair(u, v, o, p) { const s = fbm(u * 200, v * 3, 200, 3, 3, 241), c = vnoise(u * 60, v * 2, 60, 2, 243); grey(o, 0.7 + s * 0.3 + (c - 0.5) * 0.15, s, 0.45); },
  // papel envelhecido
  paper(u, v, o, p) { const a = fbm(u * 4, v * 4, 4, 4, 5, 251), f = vnoise(u * 300, v * 300, 300, 300, 253); set(o, 0.93 - a * 0.08, 0.9 - a * 0.1, 0.82 - a * 0.14, f * 0.2, 0.9); },
};
/** tamanho do mosaico em metros (para UV em metros / coordenadas de mundo) */
export const TEX_METERS = {
  plaster: 2.4, brick: 1.2, brickWhite: 1.2, concrete: 3, wood: 1, planks: 1.6, parquet: 1.2, tiles: 1.2, terrazzo: 1.2, marble: 2, stone: 2, cobblestone: 2,
  rockWall: 2.5, metal: 0.8, diamondPlate: 1, rust: 1.5, asphalt: 3, grass: 3, dirt: 3, sand: 3, snow: 4, rock: 4, bark: 1, leaves: 1, fabric: 0.5, carpet: 1,
  leather: 0.5, roofTiles: 1.6, roofMetal: 2, ceiling: 1.2, water: 6, skin: 0.3, hair: 0.3, paper: 0.5,
};
const NS = { brick: 3.2, brickWhite: 3.2, cobblestone: 4, rockWall: 4, stone: 2.6, rock: 3.5, bark: 3.5, roofTiles: 4, planks: 2, parquet: 1.6, tiles: 2.5, water: 2, grass: 1.6, dirt: 2.2, diamondPlate: 3, skin: 0.6, hair: 1, plaster: 0.7, concrete: 1.6, asphalt: 2.4, fabric: 1.2, leather: 1.5, ceiling: 1.5, terrazzo: 1.6, marble: 0.4, sand: 1.5, snow: 1, metal: 0.6, rust: 1.2, carpet: 1.4, leaves: 2, roofMetal: 2.5, wood: 1, paper: 0.5 };

const CACHE = new Map();
const WARNED = new Set();
/** Texturas procedurais com cache: texture('brick', { seed, size, rows, cols, count, ... }) */
export function texture(name, p = {}) {
  const gen = GENERATORS[name]; if (!gen) { if (!WARNED.has(name)) { WARNED.add(name); console.warn('[nexo] textura desconhecida: ' + name + ' (disponíveis: ' + Object.keys(GENERATORS).join(', ') + ')'); } return null; }
  const size = p.size || BASE_SIZE, key = name + ':' + size + ':' + JSON.stringify(p);
  let t = CACHE.get(key); if (t) return t;
  t = makeMaps(size, gen, p, NS[name] || 2); t.name = name; t.meters = TEX_METERS[name] || 1; CACHE.set(key, t); return t;
}
export function registerTexture(name, fn, meters = 1, normalStrength = 2) { GENERATORS[name] = fn; TEX_METERS[name] = meters; NS[name] = normalStrength; }
export const textureNames = () => Object.keys(GENERATORS);

// ---------- texturas de canvas: partícula, texto, placas ----------
let _soft = null;
export function softSprite() {
  if (_soft) return _soft; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  _soft = canvasTex(c, false); return _soft;
}
export const FONTS = { serif: 'Georgia, "Times New Roman", serif', sans: '"Helvetica Neue", Arial, sans-serif', hand: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive', mono: 'Consolas, Menlo, monospace' };
function fitFont(g, text, maxW, size, font, weight = '') { do { g.font = `${weight} ${size}px ${font}`; size -= 1; } while (g.measureText(text).width > maxW && size > 6); return size; }
/**
 * Textura com texto: placa, cartaz, bilhete. o = { text, sub, lines[], bg, fg, font, w, h, border, align, paper }
 */
export function textTexture(o = {}) {
  const W = o.w || 512, H = o.h || 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  if (o.paper) { const d = g.createImageData(W, H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = fbm(x / W * 4, y / H * 4, 4, 4, 4, 251), j = (y * W + x) * 4; d.data[j] = (0.94 - a * 0.08) * 255; d.data[j + 1] = (0.91 - a * 0.1) * 255; d.data[j + 2] = (0.83 - a * 0.14) * 255; d.data[j + 3] = 255; } g.putImageData(d, 0, 0); }
  else { g.fillStyle = o.bg || '#1c2f4a'; g.fillRect(0, 0, W, H); }
  if (o.border !== false && !o.paper) { g.strokeStyle = o.fg || '#f1ede0'; g.globalAlpha = 0.5; g.lineWidth = Math.max(2, H * 0.025); g.strokeRect(H * 0.05, H * 0.05, W - H * 0.1, H - H * 0.1); g.globalAlpha = 1; }
  g.fillStyle = o.fg || (o.paper ? '#2a2620' : '#f1ede0'); g.textAlign = o.align || 'center'; g.textBaseline = 'middle';
  const font = FONTS[o.font] || o.font || (o.paper ? FONTS.hand : FONTS.sans), x = g.textAlign === 'left' ? W * 0.08 : W / 2;
  if (o.lines && o.lines.length) {
    let y = H * 0.12; if (o.text) { fitFont(g, o.text, W * 0.86, Math.min(H * 0.16, 64), font, 'bold'); g.fillText(o.text, x, y + H * 0.06); y += H * 0.2; }
    const ls = Math.min(H * 0.09, (H * 0.8 - y + H * 0.1) / o.lines.length * 0.8); for (const l of o.lines) { fitFont(g, l, W * 0.86, ls, font); g.fillText(l, x, y + ls * 0.6); y += ls * 1.35; }
  } else {
    fitFont(g, o.text || '', W * 0.86, o.sub ? H * 0.42 : H * 0.55, font, o.weight || 'bold'); g.fillText(o.text || '', x, o.sub ? H * 0.4 : H * 0.52);
    if (o.sub) { g.globalAlpha = 0.8; fitFont(g, o.sub, W * 0.8, H * 0.18, font); g.fillText(o.sub, x, H * 0.72); g.globalAlpha = 1; }
  }
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}
/** gradiente vertical (céu de fundo de menus, degradês) */
export function gradientTexture(stops = [[0, '#000'], [1, '#fff']], w = 4, h = 256) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, h);
  for (const [o, col] of stops) gr.addColorStop(o, col); g.fillStyle = gr; g.fillRect(0, 0, w, h); return canvasTex(c);
}
/** textura de íris (olhos dos personagens) */
export function irisTexture(hex = '#5a3a1e') {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), col = color(hex);
  g.fillStyle = '#f2efe9'; g.fillRect(0, 0, 128, 128);
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 34); gr.addColorStop(0, '#000'); gr.addColorStop(0.32, '#000'); gr.addColorStop(0.36, `rgb(${col.r * 200 | 0},${col.g * 200 | 0},${col.b * 200 | 0})`); gr.addColorStop(0.85, `rgb(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0})`); gr.addColorStop(1, '#1a1410');
  g.fillStyle = gr; g.beginPath(); g.arc(64, 64, 34, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(0,0,0,.25)'; for (let i = 0; i < 40; i++) { const a = i / 40 * TAU; g.beginPath(); g.moveTo(64 + Math.cos(a) * 13, 64 + Math.sin(a) * 13); g.lineTo(64 + Math.cos(a) * 32, 64 + Math.sin(a) * 32); g.stroke(); }
  g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(54, 54, 5, 0, TAU); g.fill();
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}
