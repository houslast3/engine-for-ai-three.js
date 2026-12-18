/**
 * Texturas de casca por espécie — albedo, normal e roughness.
 * Padrões: fissuras (folhosas/salgueiro), placas (pinheiro), marcas
 * horizontais (bétula), cicatrizes (palmeira), relevo robusto (baobá).
 *
 * A cor é embutida no albedo; os materiais usam color = white para
 * não escurecer o mapa acidentalmente.
 */
import {
  cached, makeCanvas, toTexture, fbmFieldCyl, heightToNormal,
  heightToGray, fieldToCanvas, hexToRgb, mixRgb, smoothstep, createRandom,
} from './textureUtils.js';

const SIZE = 512;

/** Rampa base auxiliar */
function rampMix(c1, c2, t) {
  const a = hexToRgb(c1), b = hexToRgb(c2);
  return mixRgb(a, b, Math.max(0, Math.min(1, t)));
}

/**
 * Gera o conjunto completo de casca.
 * @param kind 'oak'|'willow'|'pine'|'cypress'|'birch'|'palm'|'baobab'|'banana'|'bamboo'|'young'
 */
export function getBarkSet(kind) {
  return cached(`bark:${kind}`, () => buildBark(kind));
}

function buildBark(kind) {
  const seed = 1000 + kind.charCodeAt(0) * 31 + kind.length * 7;
  let height, albedoCanvas, roughBase, normalStrength;

  switch (kind) {
    case 'birch': {
      height = birchHeight(seed);
      albedoCanvas = birchAlbedo(height, seed);
      roughBase = 0.72; normalStrength = 1.4;
      break;
    }
    case 'palm': {
      height = palmHeight(seed);
      albedoCanvas = palmAlbedo(height, seed);
      roughBase = 0.85; normalStrength = 2.4;
      break;
    }
    case 'baobab': {
      height = baobabHeight(seed);
      albedoCanvas = baobabAlbedo(height, seed);
      roughBase = 0.88; normalStrength = 2.0;
      break;
    }
    case 'banana': {
      height = sheathHeight(seed);
      albedoCanvas = sheathAlbedo(height, seed);
      roughBase = 0.7; normalStrength = 1.5;
      break;
    }
    case 'bamboo': {
      height = bambooHeight(seed);
      albedoCanvas = bambooAlbedo(height, seed);
      roughBase = 0.55; normalStrength = 1.3;
      break;
    }
    case 'pine': {
      height = platedHeight(seed, 7.5, 5.0, 0.055);
      albedoCanvas = platedAlbedo(height, seed, ['#9b6a48', '#7f5537', '#b3825e', '#6f4a30']);
      roughBase = 0.86; normalStrength = 2.6;
      break;
    }
    case 'cypress': {
      height = fibrousHeight(seed, 60, 1.6);
      albedoCanvas = fibrousAlbedo(height, seed, ['#8d7b62', '#75634d', '#a69374']);
      roughBase = 0.9; normalStrength = 2.2;
      break;
    }
    case 'willow': {
      height = fissuredHeight(seed, 16, 1.1, 0.62);
      albedoCanvas = fissuredAlbedo(height, seed, ['#8a7a60', '#6d5f49', '#a29175']);
      roughBase = 0.9; normalStrength = 2.8;
      break;
    }
    case 'palmScar': {
      height = palmHeight(seed + 5);
      albedoCanvas = palmAlbedo(height, seed + 5);
      roughBase = 0.85; normalStrength = 2.4;
      break;
    }
    case 'bamboo': break;
    default: { // 'oak' e padrão — folhosa madura
      height = fissuredHeight(seed, 11, 1.35, 0.55);
      albedoCanvas = fissuredAlbedo(height, seed, ['#9a8465', '#7d6b52', '#b39f7e']);
      roughBase = 0.88; normalStrength = 2.6;
    }
  }

  const normalCanvas = heightToNormal(height, SIZE, normalStrength);

  // roughness: trincheiras mais ásperas
  const roughCanvas = makeCanvas(SIZE);
  {
    const ctx = roughCanvas.getContext('2d');
    const img = ctx.createImageData(SIZE, SIZE);
    const d = img.data;
    for (let i = 0; i < height.length; i++) {
      const v = Math.max(0, Math.min(1, roughBase + (0.5 - height[i]) * 0.35));
      const b = Math.round(v * 255);
      d[i * 4] = b; d[i * 4 + 1] = b; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  const map = toTexture(albedoCanvas, { srgb: true });
  const normalMap = toTexture(normalCanvas);
  const roughnessMap = toTexture(roughCanvas);
  return { map, normalMap, roughnessMap };
}

/* ---------------- campos de altura por espécie ---------------- */

/** Fissuras verticais profundas (folhosas maduras, salgueiro) */
function fissuredHeight(seed, warpFreq, stretchV, carve) {
  const ridge = fbmFieldCyl(SIZE, { seed, scaleU: warpFreq, scaleV: warpFreq * 0.35 * stretchV, octaves: 5, stretchV: 1 });
  const detail = fbmFieldCyl(SIZE, { seed: seed + 77, scaleU: warpFreq * 4, scaleV: warpFreq * 2, octaves: 4 });
  const micro = fbmFieldCyl(SIZE, { seed: seed + 991, scaleU: 40, scaleV: 30, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) {
    // canaliza o ruído em fissuras finas e profundas
    const r = Math.abs(ridge[i] - 0.5) * 2; // 0 nas linhas medias
    const groove = smoothstep(0.0, 0.34, r);
    out[i] = Math.min(1, Math.max(0,
      0.22 + groove * carve + detail[i] * 0.24 + micro[i] * 0.12
    ));
  }
  return out;
}

/** Placas irregulares (pinheiro) */
function platedHeight(seed, cu, cv, gap) {
  const warp = fbmFieldCyl(SIZE, { seed, scaleU: 5, scaleV: 3.5, octaves: 4 });
  const plate = fbmFieldCyl(SIZE, { seed: seed + 31, scaleU: cu, scaleV: cv, octaves: 3 });
  const micro = fbmFieldCyl(SIZE, { seed: seed + 64, scaleU: 34, scaleV: 26, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) {
    const p = plate[i] + (warp[i] - 0.5) * 0.35;
    // bordas escuras entre placas
    const edge = Math.abs(((p * 6) % 1) - 0.5) * 2;
    const crack = smoothstep(0.5, 0.5 - gap * 8, edge);
    out[i] = Math.min(1, Math.max(0, 0.45 + p * 0.35 + micro[i] * 0.14 - crack * 0.55));
  }
  return out;
}

/** Fibras verticais finas (cipreste) */
function fibrousHeight(seed, freq, stretchV) {
  const strip = fbmFieldCyl(SIZE, { seed, scaleU: freq, scaleV: freq * 0.12 * stretchV, octaves: 4 });
  const detail = fbmFieldCyl(SIZE, { seed: seed + 5, scaleU: freq * 3, scaleV: freq * 0.5, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.3 + strip[i] * 0.5 + detail[i] * 0.2;
  }
  return out;
}

/** Bétula: liso com lenticelas e descamação horizontal */
function birchHeight(seed) {
  const base = fbmFieldCyl(SIZE, { seed, scaleU: 4, scaleV: 4, octaves: 4 });
  const peel = fbmFieldCyl(SIZE, { seed: seed + 20, scaleU: 3, scaleV: 9, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  const rng = createRandom(seed + 3);
  // lenticelas: marcas horizontais curtas
  const marks = [];
  for (let i = 0; i < 130; i++) {
    marks.push({ x: rng.next() * SIZE, y: rng.next() * SIZE, w: rng.range(6, 26), h: rng.range(1.5, 3.5), d: rng.range(0.25, 0.6) });
  }
  for (let i = 0; i < out.length; i++) out[i] = 0.55 + base[i] * 0.2 + (peel[i] > 0.72 ? 0.18 : 0);
  for (const m of marks) {
    for (let dy = -m.h; dy <= m.h; dy++) {
      for (let dx = -m.w; dx <= m.w; dx++) {
        const x = Math.round(m.x + dx) % SIZE;
        const y = ((Math.round(m.y + dy) % SIZE) + SIZE) % SIZE;
        const fx = dx / m.w, fy = dy / m.h;
        if (fx * fx + fy * fy <= 1) out[y * SIZE + x] -= m.d * (1 - (fx * fx + fy * fy));
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, out[i]));
  return out;
}

/** Cicatrizes de frondes + anéis (palmeira) */
function palmHeight(seed) {
  const warp = fbmFieldCyl(SIZE, { seed, scaleU: 6, scaleV: 3, octaves: 4 });
  const micro = fbmFieldCyl(SIZE, { seed: seed + 9, scaleU: 30, scaleV: 30, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const band = Math.sin((y / SIZE) * Math.PI * 2 * 14 + (warp[i] - 0.5) * 5.5);
      // cada cicatriz: degrau com rebaixo embaixo
      const step = smoothstep(-0.2, 0.5, band);
      out[i] = Math.max(0, Math.min(1, 0.4 + step * 0.26 + micro[i] * 0.2 + (warp[i] - 0.5) * 0.14));
    }
  }
  return out;
}

/** Baobá: relevo robusto, suave ondulado com dobras */
function baobabHeight(seed) {
  const big = fbmFieldCyl(SIZE, { seed, scaleU: 3, scaleV: 2.2, octaves: 4 });
  const fold = fbmFieldCyl(SIZE, { seed: seed + 44, scaleU: 9, scaleV: 2.0, octaves: 4 });
  const micro = fbmFieldCyl(SIZE, { seed: seed + 120, scaleU: 26, scaleV: 20, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) {
    const crease = Math.abs(fold[i] - 0.5) * 2;
    out[i] = Math.max(0, Math.min(1,
      0.42 + big[i] * 0.3 + (1 - smoothstep(0, 0.25, crease)) * -0.22 + micro[i] * 0.14
    ));
  }
  return out;
}

/** Bainhas verticais (bananeira) */
function sheathHeight(seed) {
  const strip = fbmFieldCyl(SIZE, { seed, scaleU: 26, scaleV: 2.4, octaves: 4 });
  const micro = fbmFieldCyl(SIZE, { seed: seed + 6, scaleU: 44, scaleV: 8, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) out[i] = 0.4 + strip[i] * 0.4 + micro[i] * 0.16;
  return out;
}

/** Bambu: liso com nós */
function bambooHeight(seed) {
  const stri = fbmFieldCyl(SIZE, { seed, scaleU: 40, scaleV: 6, octaves: 3 });
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const node = Math.abs(((y / SIZE) * 4 % 1) - 0.5) * 2;
    const ring = smoothstep(0.86, 0.98, node);
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      out[i] = 0.55 + stri[i] * 0.18 + ring * 0.3;
    }
  }
  return out;
}

/* ---------------- albedos ---------------- */

function fissuredAlbedo(height, seed, palette) {
  const rng = createRandom(seed + 500);
  const speck = fbmFieldCyl(SIZE, { seed: seed + 313, scaleU: 46, scaleV: 40, octaves: 3 });
  const [dark, mid, light] = [hexToRgb(palette[0]), hexToRgb(palette[1]), hexToRgb(palette[2])];
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const t = h;
    let c = t < 0.5 ? mixRgb(dark, mid, t * 2) : mixRgb(mid, light, (t - 0.5) * 2);
    // musgo sutil na base (zona mais escura/úmida)
    const moss = Math.max(0, (speck[y * SIZE + x] - 0.72)) * 2.2 * (1 - t);
    c = mixRgb(c, [96, 116, 74], Math.min(0.5, moss));
    const s = (speck[y * SIZE + x] - 0.5) * 16;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function fibrousAlbedo(height, seed, palette) {
  const speck = fbmFieldCyl(SIZE, { seed: seed + 71, scaleU: 40, scaleV: 30, octaves: 3 });
  const [dark, mid, light] = [hexToRgb(palette[0]), hexToRgb(palette[1]), hexToRgb(palette[2])];
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    let c = h < 0.5 ? mixRgb(dark, mid, h * 2) : mixRgb(mid, light, (h - 0.5) * 2);
    const s = (speck[y * SIZE + x] - 0.5) * 14;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function platedAlbedo(height, seed, palette) {
  const rng = createRandom(seed + 88);
  const cols = palette.map(hexToRgb);
  const speck = fbmFieldCyl(SIZE, { seed: seed + 401, scaleU: 50, scaleV: 40, octaves: 3 });
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const idx = Math.min(cols.length - 1, Math.floor(h * cols.length));
    const nextI = Math.min(cols.length - 1, idx + 1);
    const localT = (h * cols.length) % 1;
    let c = mixRgb(cols[idx], cols[nextI], localT * 0.7);
    if (h < 0.3) c = mixRgb(c, [62, 45, 33], (0.3 - h) * 2.0); // trincas escuras
    const s = (speck[y * SIZE + x] - 0.5) * 18;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function birchAlbedo(height, seed) {
  const rng = createRandom(seed + 400);
  const mottle = fbmFieldCyl(SIZE, { seed: seed + 601, scaleU: 5, scaleV: 6, octaves: 4 });
  const paper = fbmFieldCyl(SIZE, { seed: seed + 602, scaleU: 3, scaleV: 10, octaves: 3 });
  const marks = [];
  for (let i = 0; i < 150; i++) {
    marks.push({ x: rng.next() * SIZE, y: rng.next() * SIZE, w: rng.range(5, 30), h: rng.range(1.2, 3.2), d: rng.range(0.35, 0.85) });
  }
  // manchas escuras de descamação
  const patches = [];
  for (let i = 0; i < 26; i++) {
    patches.push({ x: rng.next() * SIZE, y: rng.next() * SIZE, r: rng.range(10, 42), d: rng.range(0.2, 0.5) });
  }
  const field = height;
  const canvas = makeCanvas(SIZE);
  const ctx = canvas.getContext('2d');
  // base
  const img = ctx.createImageData(SIZE, SIZE);
  const d = img.data;
  for (let i = 0; i < field.length; i++) {
    const y = Math.floor(i / SIZE), x = i % SIZE;
    const m = mottle[i];
    let base = [232, 228, 216];
    if (m > 0.62) base = mixRgb(base, [206, 198, 182], (m - 0.62) * 2.2);
    if (paper[i] > 0.74) base = mixRgb(base, [214, 178, 150], 0.5); // papel rosado
    const shade = 0.92 + field[i] * 0.16;
    d[i * 4] = Math.min(255, base[0] * shade);
    d[i * 4 + 1] = Math.min(255, base[1] * shade);
    d[i * 4 + 2] = Math.min(255, base[2] * shade);
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // lenticelas escuras (marcas horizontais)
  for (const m of marks) {
    ctx.fillStyle = `rgba(40,34,30,${m.d})`;
    for (const ox of [-SIZE, 0, SIZE]) {
      ctx.beginPath();
      ctx.ellipse(m.x + ox, m.y, m.w, m.h, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const p of patches) {
    for (const ox of [-SIZE, 0, SIZE]) {
      const g = ctx.createRadialGradient(p.x + ox, p.y, 0, p.x + ox, p.y, p.r);
      g.addColorStop(0, `rgba(84,70,58,${p.d})`);
      g.addColorStop(1, 'rgba(84,70,58,0)');
      ctx.fillStyle = g;
      ctx.fillRect(p.x + ox - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }
  }
  return canvas;
}

function palmAlbedo(height, seed) {
  const mottle = fbmFieldCyl(SIZE, { seed: seed + 55, scaleU: 6, scaleV: 8, octaves: 4 });
  const lichen = fbmFieldCyl(SIZE, { seed: seed + 56, scaleU: 9, scaleV: 7, octaves: 4 });
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const i = y * SIZE + x;
    let c = h < 0.5 ? mixRgb(hexToRgb('#837867'), hexToRgb('#9b8f78'), h * 2)
      : mixRgb(hexToRgb('#9b8f78'), hexToRgb('#b7aa8d'), (h - 0.5) * 2);
    if (mottle[i] > 0.66) c = mixRgb(c, [92, 84, 64], (mottle[i] - 0.66) * 1.8);
    if (lichen[i] > 0.76) c = mixRgb(c, [150, 158, 128], (lichen[i] - 0.76) * 2.4);
    const s = (mottle[i] - 0.5) * 12;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function baobabAlbedo(height, seed) {
  const mottle = fbmFieldCyl(SIZE, { seed: seed + 66, scaleU: 4, v: 0, scaleV: 4, octaves: 4 });
  const lichen = fbmFieldCyl(SIZE, { seed: seed + 67, scaleU: 7, scaleV: 6, octaves: 4 });
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const i = y * SIZE + x;
    let c = h < 0.5 ? mixRgb(hexToRgb('#7e7461'), hexToRgb('#99907a'), h * 2)
      : mixRgb(hexToRgb('#99907a'), hexToRgb('#b3a88f'), (h - 0.5) * 2);
    if (mottle[i] > 0.7) c = mixRgb(c, [104, 96, 74], (mottle[i] - 0.7) * 2.0);
    if (lichen[i] > 0.74) c = mixRgb(c, [148, 156, 122], (lichen[i] - 0.74) * 2.2);
    const s = (mottle[i] - 0.5) * 10;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function sheathAlbedo(height, seed) {
  const mottle = fbmFieldCyl(SIZE, { seed: seed + 77, scaleU: 8, scaleV: 5, octaves: 4 });
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const i = y * SIZE + x;
    let c = h < 0.5 ? mixRgb(hexToRgb('#7d8a55'), hexToRgb('#9aa468'), h * 2)
      : mixRgb(hexToRgb('#9aa468'), hexToRgb('#b8bd82'), (h - 0.5) * 2);
    if (mottle[i] > 0.72) c = mixRgb(c, [148, 138, 96], (mottle[i] - 0.72) * 2); // resquício seco
    const s = (mottle[i] - 0.5) * 10;
    return [c[0] + s, c[1] + s, c[2] + s];
  });
}

function bambooAlbedo(height, seed) {
  const mottle = fbmFieldCyl(SIZE, { seed: seed + 88, scaleU: 6, scaleV: 6, octaves: 4 });
  return fieldToCanvas(height, SIZE, (h, x, y) => {
    const i = y * SIZE + x;
    let c = h < 0.55 ? mixRgb(hexToRgb('#52702f'), hexToRgb('#64843b'), h / 0.55)
      : mixRgb(hexToRgb('#64843b'), hexToRgb('#7b9a4d'), (h - 0.55) / 0.45);
    if (mottle[i] > 0.78) c = mixRgb(c, [122, 116, 64], (mottle[i] - 0.78) * 2);
    return c;
  });
}
