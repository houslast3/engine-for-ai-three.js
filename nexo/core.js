/*! Nexo · núcleo: RNG com semente, ruído, matemática, eventos, avisos. */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
export { THREE, TSL };

export const VERSION = '1.0.0';
export const PI = Math.PI, TAU = Math.PI * 2, DEG = Math.PI / 180;
export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (v - a) / (b - a);
export const remap = (v, a, b, c, d) => c + (d - c) * ((v - a) / (b - a));
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const deg = d => (d || 0) * DEG;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const wrapAngle = a => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };
export const dampAngle = (a, b, lambda, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));

// ---------- RNG determinístico ----------
export function mulberry32(a) {
  return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** Gerador com semente. rng.range(a,b), rng.int(a,b), rng.pick(arr), rng.chance(p), rng.sign(), rng.gauss() */
export function rng(seed = 1) {
  const f = mulberry32(typeof seed === 'string' ? hashStr(seed) : seed | 0);
  const r = () => f();
  r.range = (a = 0, b = 1) => a + (b - a) * f();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * f());
  r.pick = arr => arr[Math.floor(f() * arr.length)];
  r.chance = p => f() < p;
  r.sign = () => f() < 0.5 ? -1 : 1;
  r.gauss = () => { let u = 0, v = 0; while (!u) u = f(); while (!v) v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  r.shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(f() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  r.color = (hex, amt = 0.08, hue = 0.01) => varyColor(hex, amt, hue, r);
  return r;
}
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export let R = rng(20241);
export function reseed(s) { R = rng(s); return R; }

// ---------- ruído ----------
export function hash2i(x, y, s = 0) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function hash3i(x, y, z, s = 0) { return hash2i(x + Math.imul(z, 1013904223), y ^ Math.imul(z, 1664525), s); }
/** Ruído de valor 2D periódico (px, py = período em células) → [0,1] */
export function vnoise(x, y, px = 65536, py = 65536, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = hash2i(x0, y0, s), b = hash2i(x1, y0, s), c = hash2i(x0, y1, s), d = hash2i(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// Perlin (gradiente) 2D periódico → aprox. [-1,1]
const GR = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
export function pnoise(x, y, px = 65536, py = 65536, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const g = (ix, iy, dx, dy) => { const q = GR[(hash2i(ix, iy, s) * 8) | 0]; return q[0] * dx + q[1] * dy; };
  const n00 = g(x0, y0, xf, yf), n10 = g(x1, y0, xf - 1, yf), n01 = g(x0, y1, xf, yf - 1), n11 = g(x1, y1, xf - 1, yf - 1);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.414;
}
/** fBm periódico de ruído de valor → [0,1] */
export function fbm(x, y, px = 65536, py = 65536, oct = 4, s = 0, lac = 2, gain = 0.5) {
  let a = 0.5, f = 1, sum = 0, n = 0;
  for (let i = 0; i < oct; i++) { sum += a * vnoise(x * f, y * f, px * f, py * f, s + i * 17); n += a; a *= gain; f *= lac; }
  return sum / n;
}
/** ruído "cristas" (montanhas, rachaduras) → [0,1] */
export function ridged(x, y, px = 65536, py = 65536, oct = 4, s = 0) {
  let a = 0.5, f = 1, sum = 0, n = 0, w = 1;
  for (let i = 0; i < oct; i++) { let v = 1 - Math.abs(pnoise(x * f, y * f, px * f, py * f, s + i * 31)); v *= v * w; w = clamp01(v * 2); sum += a * v; n += a; a *= 0.5; f *= 2; }
  return sum / n;
}
/** Worley/células: { d1, d2, id } com período */
export function worley(x, y, px = 65536, py = 65536, s = 0, jitter = 1) {
  const xi = Math.floor(x), yi = Math.floor(y); let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, wx = ((cx % px) + px) % px, wy = ((cy % py) + py) % py;
    const fx = cx + 0.5 + (hash2i(wx, wy, s) - 0.5) * jitter, fy = cy + 0.5 + (hash2i(wx, wy, s + 7) - 0.5) * jitter;
    const d = Math.hypot(x - fx, y - fy);
    if (d < d1) { d2 = d1; d1 = d; id = hash2i(wx, wy, s + 13); } else if (d < d2) d2 = d;
  }
  return { d1, d2, id };
}
export const wnoise = (x, y, s = 0) => vnoise(x + 4096, y + 4096, 65536, 65536, s);
export const wfbm = (x, y, oct = 4, s = 0) => fbm(x + 4096, y + 4096, 65536, 65536, oct, s);

// ---------- cor ----------
const _colCache = new Map();
export function color(c) {
  if (c && c.isColor) return c;
  if (Array.isArray(c)) return new THREE.Color(c[0], c[1], c[2]);
  let k = _colCache.get(c); if (!k) { k = new THREE.Color(c === undefined || c === null ? 0xffffff : c); _colCache.set(c, k); } return k;
}
export function varyColor(c, amt = 0.08, hue = 0.01, r = Math.random) {
  const k = new THREE.Color(color(c)), h = {}; k.getHSL(h);
  k.setHSL((h.h + (r() * 2 - 1) * hue + 1) % 1, clamp01(h.s * (1 + (r() * 2 - 1) * amt)), clamp01(h.l * (1 + (r() * 2 - 1) * amt))); return k;
}
export const hexToRgb = hex => { const c = color(hex); return [c.r, c.g, c.b]; };

// ---------- eventos ----------
export class Emitter {
  constructor() { this._h = {}; }
  on(evt, fn) { (this._h[evt] = this._h[evt] || []).push(fn); return this; }
  once(evt, fn) { const w = d => { this.off(evt, w); fn.call(this, d); }; return this.on(evt, w); }
  off(evt, fn) { if (!fn) delete this._h[evt]; else this._h[evt] = (this._h[evt] || []).filter(f => f !== fn); return this; }
  emit(evt, data) { const l = this._h[evt]; if (!l) return; for (const fn of l.slice()) { try { fn.call(this, data); } catch (e) { console.error(`[Nexo] erro no evento "${evt}":`, e); } } }
}

// ---------- avisos (uma vez cada) ----------
const _warned = new Set();
export const WARNINGS = [];
export function warn(msg) { if (_warned.has(msg)) return; _warned.add(msg); WARNINGS.push(msg); console.warn('[Nexo] ' + msg); }
export function fail(msg, hint) { const e = new Error('[Nexo] ' + msg + (hint ? '\n→ ' + hint : '')); throw e; }

// ---------- easing ----------
export const ease = {
  linear: t => t,
  inQuad: t => t * t, outQuad: t => t * (2 - t), inOutQuad: t => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
  inCubic: t => t * t * t, outCubic: t => (--t) * t * t + 1, inOutCubic: t => t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  outBack: t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outElastic: t => t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (TAU / 3)) + 1,
  outBounce: t => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; },
  sine: t => 0.5 - 0.5 * Math.cos(t * PI),
};

// ---------- vetores utilitários ----------
export const v3 = (x = 0, y = 0, z = 0) => Array.isArray(x) ? new THREE.Vector3(x[0] || 0, x[1] || 0, x[2] || 0) : (x && x.isVector3 ? x.clone() : new THREE.Vector3(x, y, z));
export const toArr = v => v && v.isVector3 ? [v.x, v.y, v.z] : v;
/** Euler em graus [x,y,z] → THREE.Euler (ordem YXZ: guinada, arfagem, rolagem) */
export const eulerDeg = r => new THREE.Euler(deg(r[0] || 0), deg(r[1] || 0), deg(r[2] || 0), 'YXZ');
export const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
export function deepMerge(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b || {})) out[k] = isObj(a && a[k]) && isObj(b[k]) ? deepMerge(a[k], b[k]) : b[k];
  return out;
}
let _uid = 0;
export const uid = (p = 'o') => p + (++_uid).toString(36) + Math.floor(Math.random() * 1296).toString(36);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));

/** Detalhe de geometria procedural (1 = completo). Em celular fraco (qualidade 0) o motor usa 0.5: círculos com metade dos lados —
 *  de 3 a 4x menos triângulos, quase invisível na tela pequena. `segs(n)` nunca desce abaixo de 6 (nem de n, se n já for menor). */
export const DETAIL = { geo: 1 };
export const segs = (n, min = 6) => n <= min ? n : Math.max(min, Math.round(n * DETAIL.geo));
