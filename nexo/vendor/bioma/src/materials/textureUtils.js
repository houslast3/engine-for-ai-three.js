/**
 * Utilitários de textura procedural em canvas.
 * Todos os mapas são gerados localmente (albedo, normal, roughness).
 */
import * as THREE from 'three';
import { createNoise } from '../core/noise.js';
import { createRandom } from '../core/random.js';
import { createSoftwareCanvas } from '../core/canvas2d.js';

const textureCache = new Map();

export function cached(key, factory) {
  if (!textureCache.has(key)) textureCache.set(key, factory());
  return textureCache.get(key);
}

export function makeCanvas(w, h = w) {
  // no navegador usa o canvas real; fora dele (Node, testes, a biblioteca
  // BIOMA embutida) cai no rasterizador por software puro
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    // leituras frequentes (dilateAlpha/extração) — evita custo de readback
    c.getContext('2d', { willReadFrequently: true });
    return c;
  }
  return createSoftwareCanvas(w, h);
}

export function toTexture(canvas, { srgb = false, repeat = true, aniso = 4 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = aniso;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Ruído fbm preenchendo um ImageData em escala cinza [0,1] */
export function fbmField(size, { seed = 1, scale = 6, octaves = 5, gain = 0.5, lac = 2.1, stretchY = 1 } = {}) {
  const noise = createNoise(seed);
  const data = new Float32Array(size * size);
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * scale;
      const ny = (y / size) * scale * stretchY;
      const v = noise.fbm2(nx, ny, octaves, lac, gain);
      data[y * size + x] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const inv = max > min ? 1 / (max - min) : 1;
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) * inv;
  return data;
}

/** Campo periódico horizontalmente (u cilíndrico) — para casca sem costura em volta do tronco */
export function fbmFieldCyl(size, { seed = 1, scaleU = 4, scaleV = 4, octaves = 5, stretchV = 1 } = {}) {
  const noise = createNoise(seed);
  const data = new Float32Array(size * size);
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * scaleV * stretchV;
    for (let x = 0; x < size; x++) {
      const theta = (x / size) * Math.PI * 2;
      // amostra em círculo no espaço do ruído => periódico em u
      const r = scaleU;
      const val = noise.fbm2(Math.cos(theta) * r + 11.3, Math.sin(theta) * r + 4.7 + v, octaves, 2.1, 0.5) * 0.5
        + noise.fbm2(Math.cos(theta) * r * 2.3 + 31.7, Math.sin(theta) * r * 2.3 + v * 1.7, 3, 2.2, 0.5) * 0.5;
      data[y * size + x] = val;
      if (val < min) min = val;
      if (val > max) max = val;
    }
  }
  const inv = max > min ? 1 / (max - min) : 1;
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) * inv;
  return data;
}

/** Mapa normal a partir de um campo de altura (Sobel) */
export function heightToNormal(height, size, strength = 2.2) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Campo de altura -> canvas cinza (para visual/debug ou roughness) */
export function heightToGray(height, size) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < height.length; i++) {
    const v = Math.max(0, Math.min(255, height[i] * 255));
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Pinta um ImageData a partir de campo + rampa de cor */
export function fieldToCanvas(field, size, ramp) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < field.length; i++) {
    const [r, g, b] = ramp(field[i], i % size, Math.floor(i / size));
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

export function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
export function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export { createRandom };


/**
 * Dilha RGB nas bordas transparentes — evita halos escuros causados
 * pela filtragem de pixels (0,0,0,0) durante o mipmap/alphaTest.
 */
export function dilateAlpha(canvas, passes = 5) {
  const ctx = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const src = new Uint8ClampedArray(d);
  const at = (x, y, o) => {
    const xx = (x + W) % W, yy = (y + H) % H;
    return (yy * W + xx) * 4 + o;
  };
  for (let p = 0; p < passes; p++) {
    const cur = new Uint8ClampedArray(src);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (cur[i + 3] > 8) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
          const j = at(x + ox, y + oy, 0);
          if (cur[j + 3] > 8) { r += cur[j]; g += cur[j + 1]; b += cur[j + 2]; n++; }
        }
        if (n) { src[i] = r / n; src[i + 1] = g / n; src[i + 2] = b / n; }
      }
    }
    d.set(src);
    void img;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
