/*! Nexo · renderização: WebGPU (WebGL2 como alternativa), céu HDR procedural usado como IBL, hora do dia contínua,
 *  sol/lua com sombra que segue a câmera, conjunto fixo de luzes (sem recompilar shaders), pós (AO, SSR, bloom, FXAA, vinheta). */
import { THREE, TSL, PI, TAU, clamp01, lerp, smoothstep as ss, color, wfbm, mulberry32, warn } from './core.js';

// ---------------------------------------------------------------------------------------------
//  Renderer
// ---------------------------------------------------------------------------------------------
export async function createRenderer(canvas, o = {}) {
  // WebView do Android (APK): o WebGPU de lá ainda é instável (imagem invertida/tela preta) → WebGL2 por padrão.
  // Para forçar: Nexo.create({ renderer: { webgpu: true } }) ou ?gpu=webgpu na URL; ?gpu=webgl força WebGL2 em qualquer lugar.
  const q = (globalThis.location && new URLSearchParams(location.search).get('gpu')) || '', ua = (globalThis.navigator && navigator.userAgent) || '';
  const webview = !!globalThis.NexoNative || /; wv\)|Version\/[\d.]+ Chrome\/[\d.]+ Mobile/.test(ua) && /Android/.test(ua);
  let wantGPU = !o.webgl && q !== 'webgl' && !!navigator.gpu && (!webview || o.webgpu === true || q === 'webgpu');
  let limits = {};
  if (wantGPU) { try { const ad = await navigator.gpu.requestAdapter(); if (!ad) wantGPU = false; else { const L = ad.limits; limits = { maxSampledTexturesPerShaderStage: Math.min(48, L.maxSampledTexturesPerShaderStage), maxSamplersPerShaderStage: Math.min(32, L.maxSamplersPerShaderStage) }; } } catch (e) { wantGPU = false; } }
  let renderer;
  // MSAA (antialias) também no WebView: sem ele as bordas ficam serrilhadas quando o canvas renderiza perto de 1x CSS
  try { renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: !wantGPU, powerPreference: 'high-performance', requiredLimits: limits }); await renderer.init(); renderer.gpuLimits = limits; }
  catch (err) { warn('WebGPU falhou, usando WebGL2: ' + err.message); const c2 = canvas.cloneNode(false); canvas.replaceWith(c2); canvas = c2; renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: true }); await renderer.init(); }
  // celular: a checagem síncrona de cada shader (getProgramParameter) trava a thread por segundos/minutos em GPUs Mali/Adreno
  if (webview || /Android|iPhone|iPad/.test(ua)) renderer.debug.checkShaderErrors = q === 'debug';
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = o.toneMapping === 'agx' ? THREE.AgXToneMapping : o.toneMapping === 'neutral' ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.isGPU = renderer.backend.isWebGPUBackend === true;
  return renderer;
}

// ---------------------------------------------------------------------------------------------
//  Ambiente: céu + sol + lua + neblina + hemisférica, em função da hora do dia
// ---------------------------------------------------------------------------------------------
// tabela por elevação do sol (graus): céu zenital, horizonte, cor/intensidade da luz principal, hemisférica, neblina, exposição, IBL
const KEYS = [
  { e: -20, zen: [0.004, 0.006, 0.016], hor: [0.012, 0.016, 0.03], sun: 0x8fa8ff, si: 0.4, hs: 0x2a3a66, hg: 0x0e0c0a, hi: 0.35, fog: [0.012, 0.015, 0.028], exp: 1.5, env: 0.5 },
  { e: -8, zen: [0.02, 0.03, 0.08], hor: [0.1, 0.09, 0.15], sun: 0x9ab0ff, si: 0.35, hs: 0x3a4a7a, hg: 0x141210, hi: 0.5, fog: [0.06, 0.06, 0.09], exp: 1.3, env: 0.6 },
  { e: -2, zen: [0.06, 0.08, 0.2], hor: [0.55, 0.3, 0.25], sun: 0xff7a40, si: 0.35, hs: 0x6a6aa0, hg: 0x2a2020, hi: 0.75, fog: [0.3, 0.2, 0.2], exp: 1.12, env: 0.8 },
  { e: 3, zen: [0.12, 0.18, 0.4], hor: [1.0, 0.55, 0.28], sun: 0xff9a5a, si: 1.8, hs: 0x7a86c0, hg: 0x3a2a22, hi: 0.9, fog: [0.55, 0.38, 0.3], exp: 1.0, env: 0.9 },
  { e: 10, zen: [0.14, 0.28, 0.6], hor: [0.95, 0.75, 0.55], sun: 0xffc890, si: 2.8, hs: 0x9ab0e0, hg: 0x4a4030, hi: 1.1, fog: [0.62, 0.6, 0.6], exp: 0.92, env: 1 },
  { e: 25, zen: [0.1, 0.28, 0.68], hor: [0.62, 0.75, 0.92], sun: 0xffeedd, si: 3.5, hs: 0xa8c4ff, hg: 0x5a5040, hi: 1.25, fog: [0.6, 0.7, 0.85], exp: 0.84, env: 1 },
  { e: 60, zen: [0.08, 0.25, 0.68], hor: [0.55, 0.7, 0.92], sun: 0xfff6ea, si: 3.9, hs: 0xb0ccff, hg: 0x5a5040, hi: 1.35, fog: [0.62, 0.72, 0.88], exp: 0.8, env: 1 },
  { e: 90, zen: [0.08, 0.25, 0.68], hor: [0.55, 0.7, 0.92], sun: 0xfff6ea, si: 4.0, hs: 0xb0ccff, hg: 0x5a5040, hi: 1.35, fog: [0.62, 0.72, 0.88], exp: 0.8, env: 1 },
];
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
// float32 → float16 (IEEE 754, arredonda; valores do céu são ≥ 0 e < 65504)
const _f32 = new Float32Array(1), _u32 = new Uint32Array(_f32.buffer);
function toHalf(src, dst) {
  for (let i = 0, n = src.length; i < n; i++) {
    _f32[0] = src[i]; const x = _u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    if (e <= 0) dst[i] = e < -10 ? s : s | ((m | 0x800000) >>> (14 - e)); // subnormal / zero
    else if (e >= 31) dst[i] = s | 0x7bff; // satura no maior finito
    else { const h = s | (e << 10) | (m >>> 13); dst[i] = (m & 0x1000) ? h + 1 : h; }
  }
  return dst;
}
function sample(elev) {
  let i = 1; while (i < KEYS.length - 1 && KEYS[i].e < elev) i++; const A = KEYS[i - 1], B = KEYS[i], t = clamp01((elev - A.e) / (B.e - A.e));
  const ca = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), t);
  return { zen: lerp3(A.zen, B.zen, t), hor: lerp3(A.hor, B.hor, t), sun: ca(A.sun, B.sun), si: lerp(A.si, B.si, t), hs: ca(A.hs, B.hs), hg: ca(A.hg, B.hg), hi: lerp(A.hi, B.hi, t), fog: lerp3(A.fog, B.fog, t), exp: lerp(A.exp, B.exp, t), env: lerp(A.env, B.env, t) };
}
export const TIME_PRESETS = { dawn: 6.1, sunrise: 6.4, morning: 9, noon: 12.5, day: 13, afternoon: 15.5, golden: 17.4, sunset: 18.1, dusk: 18.5, evening: 19.3, night: 22.5, midnight: 0.5 };

export class Environment {
  /** o = { time: 0..24 | preset, clouds: 0..1, fog: densidade (ou null=auto), latitude: 30, north: 0 (graus), dayLength: segundos por dia (0 = parado), stars:true, exposure, sunIntensity } */
  constructor(scene, renderer, o = {}) {
    this.scene = scene; this.renderer = renderer; this.o = { clouds: 0.45, latitude: 25, north: 0, dayLength: 0, stars: true, ...o };
    this.time = typeof o.time === 'string' ? (TIME_PRESETS[o.time] ?? 13) : (o.time ?? 13);
    const hq = (o.quality ?? 1) >= 2; this.W = hq ? 2048 : 1024; this.H = this.W / 2;
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.name = 'sol'; this.sun.castShadow = true; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    this.setShadowQuality(o.quality ?? 1);
    this.hemi = new THREE.HemisphereLight(0xa8c4ff, 0x5a5040, 1.2); this.hemi.name = 'ceu';
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.FogExp2(0x9ab0d0, 0.004);
    this.sunDir = new THREE.Vector3(); this.lightDir = new THREE.Vector3(); this.focus = new THREE.Vector3(); this.last = -99; this.lastClouds = -1;
    this._prepSky(); this.update(0, true);
  }
  setShadowQuality(q) { const s = this.sun.shadow; const size = q >= 2 ? 4096 : q >= 1 ? 2048 : 1024; s.mapSize.set(size, size); this.shadowExtent = q >= 2 ? 45 : q >= 1 ? 35 : 25; const c = s.camera; c.near = 1; c.far = 400; c.left = -this.shadowExtent; c.right = this.shadowExtent; c.top = this.shadowExtent; c.bottom = -this.shadowExtent; c.updateProjectionMatrix(); if (s.map) { s.map.dispose(); s.map = null; } }
  /** soft=true: só muda a hora; o céu acompanha em fatias no update() (para animações que mudam a hora a cada quadro) */
  setTime(h, soft = false) { this.time = ((typeof h === 'string' ? TIME_PRESETS[h] ?? 13 : h) % 24 + 24) % 24; if (!soft) this.update(0, true); return this; }
  setClouds(c) { this.o.clouds = clamp01(c); this.update(0, true); return this; }
  setFog(d) { this.o.fog = d; this.update(0, true); return this; }
  /** direção do sol a partir da hora (nasce a leste +x, se põe a oeste −x, culmina ao sul/norte conforme a latitude) */
  sunDirection(h = this.time, out = new THREE.Vector3()) {
    const ha = (h - 12) / 12 * PI, lat = this.o.latitude * PI / 180, dec = 0.25;
    const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
    const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(ha)) + this.o.north * PI / 180;
    return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  }
  _prepSky() {
    const W = this.W, H = this.H; this.dirs = new Float32Array(W * H * 3);
    // convenção equirretangular do three: u = atan2(z, x)/2π + 0.5, v = asin(y)/π + 0.5; linha 0 = v 0 (embaixo)
    for (let y = 0; y < H; y++) { const el = ((y + 0.5) / H - 0.5) * PI, ce = Math.cos(el), se = Math.sin(el);
      for (let x = 0; x < W; x++) { const az = ((x + 0.5) / W - 0.5) * TAU, i = (y * W + x) * 3; this.dirs[i] = ce * Math.cos(az); this.dirs[i + 1] = se; this.dirs[i + 2] = ce * Math.sin(az); } }
    // pinta em float32, mas envia como half-float: textura float32 com filtro linear exige OES_texture_float_linear, que
    // muitas GPUs de celular (Mali/Adreno/PowerVR no WebView) não têm → o céu e o IBL saíam PRETOS no APK. Half-float filtra em toda GPU WebGL2/WebGPU.
    this.data = new Float32Array(W * H * 4); this.half = new Uint16Array(W * H * 4);
    this.tex = new THREE.DataTexture(this.half, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.tex.mapping = THREE.EquirectangularReflectionMapping; this.tex.colorSpace = THREE.LinearSRGBColorSpace; this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter; this.tex.generateMipmaps = false; this.tex.wrapS = THREE.RepeatWrapping;
    const sr = mulberry32(77); this.stars = []; for (let i = 0; i < 2200; i++) { const yy = sr() * 0.97 + 0.03, a = sr() * TAU, s = Math.sqrt(1 - yy * yy); this.stars.push([s * Math.cos(a), yy, s * Math.sin(a), Math.pow(sr(), 5) * 1.6 + 0.08]); } // brilho: a maioria fraca, poucas fortes (um texel do céu cobre vários pixels)
  }
  _clouds() {
    const W = this.W, H = this.H, cov = this.o.clouds; this.cloud = new Float32Array(W * H);
    for (let i = 0, n = W * H; i < n; i++) { const dx = this.dirs[i * 3], dy = this.dirs[i * 3 + 1], dz = this.dirs[i * 3 + 2]; if (dy <= 0.005) continue; const k = 1 / (dy + 0.12), cx = dx * k * 1.6, cz = dz * k * 1.6;
      const n1 = wfbm(cx + 9, cz + 3, 5, 151), thr = lerp(0.72, 0.28, cov); this.cloud[i] = ss(thr, thr + 0.22, n1) * ss(0.005, 0.12, dy); }
    this.lastClouds = cov;
  }
  _paintSky(P, sd, md, night, y0 = 0, y1 = this.H) {
    const W = this.W, H = this.H, d = this.data, cov = this.o.clouds, sc = P.sun, ov = ss(0.6, 1, cov);
    const zen = P.zen.map((v, i) => lerp(v, (P.zen[0] + P.zen[1] + P.zen[2]) / 3 * 1.1, ov)), hor = P.hor.map((v, i) => lerp(v, (P.hor[0] + P.hor[1] + P.hor[2]) / 3, ov * 0.85));
    const sunH = Math.hypot(sd.x, sd.z) || 1, shx = sd.x / sunH, shz = sd.z / sunH, low = 1 - ss(0, 0.35, sd.y), sunVis = ss(-0.05, 0.02, sd.y), moonVis = ss(0.02, -0.08, sd.y);
    const cl = this.cloud, cb = [lerp(hor[0], zen[0], 0.3) * 0.9 + 0.02, lerp(hor[1], zen[1], 0.3) * 0.9 + 0.02, lerp(hor[2], zen[2], 0.3) * 0.9 + 0.025];
    for (let i = y0 * W, n = y1 * W; i < n; i++) {
      const dx = this.dirs[i * 3], dy = this.dirs[i * 3 + 1], dz = this.dirs[i * 3 + 2], j = i * 4; let r, g, b;
      const up = Math.max(dy, 0), h = Math.pow(1 - up, 4);
      r = lerp(zen[0], hor[0], h); g = lerp(zen[1], hor[1], h); b = lerp(zen[2], hor[2], h);
      // horizonte mais quente do lado do sol (pôr/nascer)
      const hl = Math.hypot(dx, dz) || 1, toward = Math.max(0, (dx / hl) * shx + (dz / hl) * shz), warm = Math.pow(toward, 3) * low * Math.pow(1 - up, 6) * (1 - ov);
      r += warm * 0.9 * sc.r; g += warm * 0.45 * sc.g; b += warm * 0.15 * sc.b;
      const mu = dx * sd.x + dy * sd.y + dz * sd.z, mie = mu > 0 ? (Math.pow(mu, 12) * 0.5 + Math.pow(mu, 200) * 2.5) * sunVis * (1 - ov * 0.8) : 0;
      r += mie * sc.r; g += mie * sc.g; b += mie * sc.b;
      if (mu > 0.99965 && sunVis > 0) { const k = 60 * sunVis * (1 - ov); r += k * sc.r; g += k * sc.g; b += k * sc.b; }
      const mm = dx * md.x + dy * md.y + dz * md.z; if (moonVis > 0) { if (mm > 0.99975) { r += 3 * moonVis; g += 3 * moonVis; b += 3.2 * moonVis; } else if (mm > 0.98) { const k = Math.pow((mm - 0.98) / 0.02, 6) * 0.12 * moonVis; r += k; g += k; b += k * 1.2; } }
      // nuvens: lado do sol iluminado, base mais escura
      const c = cl[i] * (0.35 + cov * 0.75); if (c > 0) { const lit = (Math.pow(Math.max(0, mu), 4) * 1.2 + 0.35) * (0.25 + 0.75 * sunVis), sh = 1 - c * 0.45;
        const cr = (cb[0] + sc.r * lit * P.si * 0.18) * sh, cg = (cb[1] + sc.g * lit * P.si * 0.18) * sh, cbb = (cb[2] + sc.b * lit * P.si * 0.18) * sh; r = lerp(r, cr, clamp01(c)); g = lerp(g, cg, clamp01(c)); b = lerp(b, cbb, clamp01(c)); }
      // abaixo do horizonte: chão difuso
      if (dy < 0) { const f = ss(0, -0.08, dy), gr = P.hg; r = lerp(r, gr.r * 0.25 + hor[0] * 0.15, f); g = lerp(g, gr.g * 0.25 + hor[1] * 0.15, f); b = lerp(b, gr.b * 0.25 + hor[2] * 0.15, f); }
      d[j] = r; d[j + 1] = g; d[j + 2] = b; d[j + 3] = 1;
    }
    // converte para half-float só as linhas pintadas agora (converter a textura inteira de uma vez custava ~100 ms)
    toHalf(d.subarray(y0 * W * 4, y1 * W * 4), this.half.subarray(y0 * W * 4, y1 * W * 4));
    if (y1 < H) return; // pintura em fatias: o resto vem nos próximos quadros
    if (night > 0.02 && this.o.stars) for (const s of this.stars) { const x = Math.min(W - 1, Math.floor((Math.atan2(s[2], s[0]) / TAU + 0.5) * W)), y = Math.min(H - 1, Math.floor((Math.asin(s[1]) / PI + 0.5) * H)), i = y * W + x; if (i < 0 || i >= W * H) continue; const c = 1 - clamp01(cl[i] * 3); if (c <= 0) continue; const v = s[3] * night * c * 0.32, j = i * 4; d[j] += v; d[j + 1] += v; d[j + 2] += v * 1.15; toHalf(d.subarray(j, j + 3), this.half.subarray(j, j + 3)); }
    // mesma textura (trocar de textura faria o WebGPU recompilar todos os materiais = travadas): só pede novo upload e novo PMREM
    this.tex.needsUpdate = true; this.tex.needsPMREMUpdate = true; this._painted = true;
  }
  /** chamado a cada quadro (dt) — refaz o céu quando a hora mudou o bastante */
  update(dt, force = false) {
    // repintura do céu em fatias com orçamento de ~3 ms por quadro (antes: 1/8 do céu por quadro = ~230 ms em 2048×1024 → ~2 s de travada)
    if (this._job) { const J = this._job, t0 = performance.now(), step = Math.max(2, this.H >> 7);
      while (J.y < this.H && performance.now() - t0 < 3) { const y1 = Math.min(this.H, J.y + step); this._paintSky(J.P, J.sd, J.md, J.night, J.y, y1); J.y = y1; }
      if (J.y >= this.H) this._job = null; }
    if (this.o.dayLength > 0) this.time = (this.time + dt * 24 / this.o.dayLength) % 24;
    this._acc = (this._acc || 0) + dt; if (!force && (this._job || Math.abs(this.time - this.last) < 0.04 || this._acc < 0.3)) return; this._acc = 0; // céu repintado no máx. ~3x/s; nunca reinicia uma pintura em andamento
    this.last = this.time; if (this.lastClouds !== this.o.clouds || !this.cloud) this._clouds();
    const sd = this.sunDirection(this.time, this.sunDir), elev = Math.asin(sd.y) * 180 / PI, P = sample(elev), md = sd.clone().negate(); md.y = Math.max(0.35, md.y); md.normalize();
    const night = 1 - ss(-12, -2, elev); this.isNight = night > 0.5; this.night = night; this.elevation = elev;
    if (force || !this._painted) { this._job = null; this._paintSky(P, sd, md, night); } else this._job = { P, sd, md, night, y: 0 }; // em tempo de jogo: pinta em fatias
    const ov = ss(0.6, 1, this.o.clouds), useMoon = elev < -3; this.lightDir.copy(useMoon ? md : sd);
    this.sun.color.copy(P.sun); this.sun.intensity = P.si * (1 - ov * 0.65) * (this.o.sunIntensity ?? 1) * (useMoon ? 1 : ss(-3, 2, elev));
    this.hemi.color.copy(P.hs); this.hemi.groundColor.copy(P.hg); this.hemi.intensity = P.hi * (1 + ov * 0.4) * (this.o.ambient ?? 1);
    const fogDen = this.o.fog ?? (0.0035 + ov * 0.008 + night * 0.006); const fc = this.o.fogColor ? color(this.o.fogColor) : new THREE.Color(...P.fog).lerp(new THREE.Color(0.6, 0.62, 0.65).multiplyScalar(1 - night * 0.9), ov * 0.6);
    if (!this.scene.userData.submerso) { this.scene.fog.color.copy(fc); this.scene.fog.density = fogDen; } // debaixo d'água quem manda na neblina é agua.js
    this.renderer.toneMappingExposure = (this.o.exposure ?? 1) * P.exp;
    this.scene.environmentIntensity = P.env * (this.o.envIntensity ?? 1); this.scene.backgroundIntensity = 1;
    this.scene.background = this.tex; this.scene.environment = this._ibl === false ? null : this.tex; // bake leve: IBL global desligado (reflexo seletivo nos materiais)
    this.params = P;
  }
  /** a sombra do sol cobre a região ao redor do foco (normalmente o jogador/câmera), alinhada à grade de texels */
  follow(target) {
    this.focus.copy(target); const ext = this.shadowExtent, texel = ext * 2 / this.sun.shadow.mapSize.x;
    const L = this.lightDir, f = this.focus, q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), L), qi = q.clone().invert();
    const local = f.clone().applyQuaternion(qi); local.x = Math.round(local.x / texel) * texel; local.y = Math.round(local.y / texel) * texel; const snapped = local.applyQuaternion(q);
    this.sun.position.copy(snapped).addScaledVector(L, 150); this.sun.target.position.copy(snapped); this.sun.target.updateMatrixWorld();
  }
}

// ---------------------------------------------------------------------------------------------
//  Conjunto fixo de luzes: muitas luzes "virtuais", poucas reais (as mais próximas da câmera)
// ---------------------------------------------------------------------------------------------
export class LightPool {
  constructor(scene, o = {}) {
    this.scene = scene; this.virtual = []; this.points = []; this.spots = []; this.t = 0; this.timer = 0;
    const np = o.points ?? 8, ns = o.spots ?? 4, shadowP = o.pointShadows ?? 1, shadowS = o.spotShadows ?? 2;
    for (let i = 0; i < np; i++) { const l = new THREE.PointLight(0xffffff, 0, 10, 2); l.castShadow = i < shadowP; if (l.castShadow) { l.shadow.mapSize.set(512, 512); l.shadow.bias = -0.004; l.shadow.normalBias = 0.04; l.shadow.camera.near = 0.15; } scene.add(l); this.points.push(l); }
    for (let i = 0; i < ns; i++) { const l = new THREE.SpotLight(0xffffff, 0, 20, 0.6, 0.5, 2); l.castShadow = i < shadowS; if (l.castShadow) { l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0006; l.shadow.normalBias = 0.03; l.shadow.camera.near = 0.2; } scene.add(l, l.target); this.spots.push(l); }
  }
  /** add({ type:'point'|'spot', position, color, intensity, distance, decay, angle(graus), penumbra, target, shadow, flicker:'candle'|'fire'|'broken'|'pulse'|false, object (segue um Object3D), enabled }) */
  add(o) { const hasObj = !!o.object;
    const v = { type: o.type || 'point', position: new THREE.Vector3(...(o.position || [0, 2, 0])), color: color(o.color ?? 0xffffff).clone(), intensity: o.intensity ?? 8, distance: o.distance ?? 10, decay: o.decay ?? 2, angle: (o.angle ?? 45) * PI / 180, penumbra: o.penumbra ?? 0.5, target: new THREE.Vector3(...(o.target || [o.position ? o.position[0] : 0, 0, o.position ? o.position[2] : 0])),
      // alvo relativo ao objeto que a luz segue (ex.: lanterna presa à câmera): recalculado a cada quadro com a matriz do objeto, senão fica apontando para o ponto do mundo onde foi criada e nunca acompanha a rotação
      targetOffset: hasObj && o.target ? new THREE.Vector3(...o.target) : null,
      shadow: !!o.shadow, flicker: o.flicker || false, object: o.object || null, offset: hasObj ? new THREE.Vector3(...(o.offset || [0, 0, 0])) : null, enabled: o.enabled !== false, seed: Math.random() * 100, owner: o.owner, priority: o.priority ?? 0, id: o.id };
    this.virtual.push(v); this.timer = 0; return v; }
  remove(v) { this.virtual = this.virtual.filter(x => x !== v && x.owner !== v); this.timer = 0; }
  removeOwner(owner) { this.virtual = this.virtual.filter(x => x.owner !== owner); this.timer = 0; }
  update(dt, camPos) {
    this.t += dt; this.timer -= dt;
    for (const v of this.virtual) if (v.object) { v.object.updateWorldMatrix(true, false); v.position.copy(v.offset).applyMatrix4(v.object.matrixWorld); if (v.targetOffset) v.target.copy(v.targetOffset).applyMatrix4(v.object.matrixWorld); }
    if (this.timer <= 0) { this.timer = 0.2; this.assign(camPos); }
    for (const [pool] of [[this.points], [this.spots]]) for (const l of pool) {
      const v = l.userData.v; if (!v) { l.intensity = 0; continue; }
      l.position.copy(v.position); l.color.copy(v.color); l.distance = v.distance; l.decay = v.decay; if (l.isSpotLight) { l.angle = v.angle; l.penumbra = v.penumbra; l.target.position.copy(v.target); l.target.updateMatrixWorld(); }
      l.intensity = v.enabled ? v.intensity * flicker(v, this.t) * (l.userData.fade ?? 1) : 0;
      l.userData.fade = Math.min(1, (l.userData.fade ?? 0) + dt * 4);
    }
    this.frame = (this.frame || 0) + 1;
    // CACHE DE SOMBRAS: mapa de sombra só é redesenhado quando a luz mudou de lugar/dono (na hora) ou em rodízio
    // (1 luz por quadro). Luz apagada não desenha sombra. Mapa e matriz ficam consistentes → sombra estática sempre certa;
    // só a sombra de quem se move atualiza a fps/N. Corta ~70-85% das passadas de sombra.
    const sh = []; for (const pool of [this.points, this.spots]) for (const l of pool) if (l.castShadow) { l.shadow.autoUpdate = false; const v = l.userData.v, u = l.userData;
      if (!v || l.intensity <= 0) continue; const moved = !u.shPos || u.shPos.distanceToSquared(l.position) > 1e-4 || u.shV !== v || (l.isSpotLight && (!u.shT || u.shT.distanceToSquared(l.target.position) > 1e-4));
      if (moved) { l.shadow.needsUpdate = true; (u.shPos ||= new THREE.Vector3()).copy(l.position); (u.shT ||= new THREE.Vector3()).copy(l.target ? l.target.position : l.position); u.shV = v; } else sh.push(l); }
    if (sh.length) sh[this.frame % sh.length].shadow.needsUpdate = true;
  }
  assign(camPos) {
    for (const [type, pool] of [['point', this.points], ['spot', this.spots]]) {
      const cands = this.virtual.filter(v => v.type === type && v.enabled).map(v => ({ v, s: v.position.distanceTo(camPos) / Math.sqrt(Math.max(0.1, v.intensity)) / (1 + v.priority) - (v.shadow ? 0.5 : 0) })).sort((a, b) => a.s - b.s);
      const chosen = cands.slice(0, pool.length).map(c => c.v);
      // as que pedem sombra vão para os slots com sombra
      chosen.sort((a, b) => (b.shadow ? 1 : 0) - (a.shadow ? 1 : 0));
      pool.forEach(l => { if (!chosen.includes(l.userData.v) || (l.castShadow && !l.userData.v?.shadow)) l.userData.v = null; });
      const placed = new Set(pool.map(l => l.userData.v).filter(Boolean));
      // quem pede sombra ocupa slots com sombra; os demais só slots sem sombra (sombra de cubo custa 6 passadas)
      for (const v of chosen) { if (placed.has(v)) continue; const free = v.shadow ? (pool.find(l => !l.userData.v && l.castShadow) || pool.find(l => !l.userData.v)) : pool.find(l => !l.userData.v && !l.castShadow); if (free) { free.userData.v = v; free.userData.fade = 0; placed.add(v); } }
    }
  }
  get count() { return this.virtual.length; }
}
function flicker(v, t) {
  const f = v.flicker, s = v.seed; if (!f) return 1;
  if (f === 'fire') return 0.75 + 0.18 * Math.sin(t * 13 + s) + 0.1 * Math.sin(t * 27.3 + s * 2) + 0.06 * Math.sin(t * 51 + s);
  if (f === 'candle') return 0.85 + 0.1 * Math.sin(t * 9 + s) + 0.05 * Math.sin(t * 23 + s);
  if (f === 'pulse') return 0.55 + 0.45 * Math.sin(t * 2.5 + s);
  if (f === 'broken') { const k = Math.sin(t * 1.3 + s) + Math.sin(t * 7.1 + s * 3) * 0.6; return k > 1.1 ? 0.05 : k > 0.9 ? 0.5 + 0.5 * Math.sin(t * 60) : 1; }
  if (f === 'alarm') return Math.sin(t * 6 + s) > 0 ? 1 : 0.05;
  return 1;
}

// ---------------------------------------------------------------------------------------------
//  Pós-processamento
// ---------------------------------------------------------------------------------------------
export class Post {
  constructor(renderer, scene, camera) { this.renderer = renderer; this.scene = scene; this.camera = camera; this.ok = false; this.on = false; this.opts = { ao: true, ssr: false, bloom: true, vignette: 0.25, aoIntensity: 1, bloomStrength: 0.35, bloomThreshold: 0.92, contrast: 1.04, saturation: 1.05, exposure: 1, temperature: 0, tint: 0, lift: 0, gamma: 1, gain: 1, grain: 0, chromatic: 0, lut: 0 }; this.special = []; this.seen = new WeakSet(); }
  async init(opts = {}) {
    Object.assign(this.opts, opts);
    const { pass, mrt, output, normalView, directionToColor, colorToDirection, metalness, roughness, vec2, vec3, vec4, float, sample, renderOutput, mix, screenUV, uniform, texture, floor, min, max, pow, fract, sin, dot, time } = TSL;
    const [ssrM, bloomM, fxaaM, aoM] = await Promise.all([import('three/addons/tsl/display/SSRNode.js'), import('three/addons/tsl/display/BloomNode.js'), import('three/addons/tsl/display/FXAANode.js'), import('three/addons/tsl/display/GTAONode.js')]);
    const sp = this.scenePass = pass(this.scene, this.camera);
    sp.setMRT(mrt({ output, normal: directionToColor(normalView), metalrough: vec2(metalness.mul(roughness.oneMinus()).mul(0.7), roughness) }));
    const colorT = sp.getTextureNode('output'), normalT = sp.getTextureNode('normal'), depthT = sp.getTextureNode('depth'), mrT = sp.getTextureNode('metalrough');
    sp.getTexture('normal').type = THREE.UnsignedByteType; sp.getTexture('metalrough').type = THREE.UnsignedByteType;
    const sN = sample(uv => colorToDirection(normalT.sample(uv))), sM = sample(uv => mrT.sample(uv).r), sR = sample(uv => mrT.sample(uv).g.mul(0.6).add(0.22));
    try { this.aoNode = aoM.ao(depthT, sN, this.camera); this.aoNode.resolutionScale = 0.5; } catch (e) { warn('AO indisponível: ' + e.message); this.aoNode = null; }
    try { const s = this.ssrNode = ssrM.ssr(colorT, depthT, sN, sM, sR); s.maxDistance.value = 20; s.thickness.value = 0.2; s.quality.value = 0.7; s.blurQuality.value = 2; s.resolutionScale = 0.5; } catch (e) { warn('SSR indisponível: ' + e.message); this.ssrNode = null; }
    this.U = { vig: uniform(this.opts.vignette), aoK: uniform(this.opts.aoIntensity), con: uniform(this.opts.contrast), sat: uniform(this.opts.saturation),
      exp: uniform(1), temp: uniform(0), tint: uniform(0), lift: uniform(0), gam: uniform(1), gain: uniform(1), grain: uniform(0), ca: uniform(0), lutK: uniform(0) };
    // LUT 2D (faixa 256×16, 16 fatias de azul): textura trocável em tempo real sem recompilar
    this.lutTex = Post.lutFrom(null); this.lutNode = texture(this.lutTex);
    this.pp = new THREE.PostProcessing(this.renderer); this.pp.outputColorTransform = false;
    this.build = () => {
      const o = this.opts, U = this.U; let col = colorT;
      // máscara do G-buffer: materiais básicos/emissivos/transparentes gravam normal (0,0,0,0) → alfa 0 = sem AO/SSR
      // (sem isso o GTAO lia a normal zerada como geometria e deixava chamas, essências e lâmpadas PRETAS)
      const gb = normalT.a.greaterThan(0.5).select(float(1), float(0));
      if (o.ao && this.aoNode) col = vec4(col.rgb.mul(mix(float(1), this.aoNode.r, U.aoK.mul(gb))), 1.0);
      if (o.ssr && this.ssrNode) col = vec4(mix(col.rgb, this.ssrNode.rgb, this.ssrNode.a.clamp(0, 1).mul(gb)), 1.0);
      if (o.chromatic > 0) { const off = screenUV.sub(0.5).mul(U.ca.mul(0.02)); col = vec4(colorT.sample(screenUV.add(off)).r, col.g, colorT.sample(screenUV.sub(off)).b, 1.0); }
      if (o.bloom) col = col.add(bloomM.bloom(col, o.bloomStrength, 0.5, o.bloomThreshold));
      col = vec4(col.rgb.mul(U.exp).mul(vec3(U.temp.mul(0.12).add(1), U.tint.mul(0.1).add(1), U.temp.mul(-0.12).add(1))), 1.0);
      let out = renderOutput(col);
      // lift/gamma/gain
      out = vec4(pow(max(out.rgb.mul(U.gain).add(vec3(1).sub(out.rgb).mul(U.lift)), vec3(0)), vec3(1).div(U.gam)), 1);
      // LUT
      { const c = out.rgb.clamp(0, 1), b = c.b.mul(15), s0 = floor(b), s1 = min(s0.add(1), 15), f = b.sub(s0), v = c.g.mul(15).add(0.5).div(16);
        const u0 = s0.mul(16).add(c.r.mul(15)).add(0.5).div(256), u1 = s1.mul(16).add(c.r.mul(15)).add(0.5).div(256);
        const L = mix(this.lutNode.sample(vec2(u0, v)).rgb, this.lutNode.sample(vec2(u1, v)).rgb, f); out = vec4(mix(out.rgb, L, U.lutK), 1); }
      // gradação: contraste + saturação + vinheta
      const lum = out.rgb.dot(vec3(0.2126, 0.7152, 0.0722)), g = mix(vec3(lum), out.rgb, U.sat).sub(0.5).mul(U.con).add(0.5);
      const v = screenUV.sub(0.5).length().mul(U.vig.mul(2.2)); out = vec4(g.mul(float(1).sub(v.mul(v))), 1);
      if (o.grain > 0) { const n = fract(sin(dot(screenUV.mul(vec2(1280, 720)).add(time.mul(61.7)), vec2(12.9898, 78.233))).mul(43758.5453)); out = vec4(out.rgb.add(n.sub(0.5).mul(U.grain.mul(0.18))), 1); }
      this.pp.outputNode = fxaaM.fxaa(out); this.pp.needsUpdate = true;
    };
    this.build(); this.ok = true; this.NOG = mrt({ normal: vec4(0, 0, 0, 0), metalrough: vec4(0, 0, 0, 0) });
  }
  set(opts) { const structural = ['ao', 'ssr', 'bloom', 'bloomStrength', 'bloomThreshold'].some(k => k in opts && opts[k] !== this.opts[k]) || ('chromatic' in opts && (opts.chromatic > 0) !== (this.opts.chromatic > 0)) || ('grain' in opts && (opts.grain > 0) !== (this.opts.grain > 0));
    Object.assign(this.opts, opts); const o = this.opts, U = this.U;
    if (U) { U.vig.value = o.vignette; U.aoK.value = o.aoIntensity; U.con.value = o.contrast; U.sat.value = o.saturation; U.exp.value = o.exposure; U.temp.value = o.temperature; U.tint.value = o.tint; U.lift.value = o.lift; U.gam.value = o.gamma; U.gain.value = o.gain; U.grain.value = o.grain; U.ca.value = o.chromatic; U.lutK.value = o.lut; }
    if (this.ok && structural) this.build(); }
  /** troca a LUT: função (r,g,b)→[r,g,b] (0..1), canvas/imagem 256×16 ou textura */
  setLut(src, amount = 1) { if (!this.lutNode) return; this.lutTex = src && src.isTexture ? src : Post.lutFrom(src); this.lutNode.value = this.lutTex; this.set({ lut: amount }); }
  static lutFrom(src) { const c = document.createElement('canvas'); c.width = 256; c.height = 16; const g = c.getContext('2d');
    if (src && (src instanceof HTMLImageElement || src instanceof HTMLCanvasElement)) g.drawImage(src, 0, 0, 256, 16);
    else { const im = g.createImageData(256, 16), d = im.data, fn = typeof src === 'function' ? src : (r, gg, b) => [r, gg, b];
      for (let y = 0; y < 16; y++) for (let x = 0; x < 256; x++) { const b = Math.floor(x / 16) / 15, r = (x % 16) / 15, gg = y / 15, o = fn(r, gg, b), i = (y * 256 + x) * 4; d[i] = Math.max(0, Math.min(255, o[0] * 255)); d[i + 1] = Math.max(0, Math.min(255, o[1] * 255)); d[i + 2] = Math.max(0, Math.min(255, o[2] * 255)); d[i + 3] = 255; }
      g.putImageData(im, 0, 0); }
    const t = new THREE.CanvasTexture(c); t.flipY = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.colorSpace = THREE.NoColorSpace; return t; }
  /** materiais transparentes/emissivos não escrevem no G-buffer (senão viram "paredes" para AO/SSR) */
  scan() {
    this.scene.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) { if (this.seen.has(m)) continue; this.seen.add(m); if (m.userData.gBuffer) continue; if (m.transparent || m.isMeshBasicNodeMaterial || m.isPointsNodeMaterial || m.isSpriteNodeMaterial || m.userData.noGBuffer) { this.special.push(m); m.mrtNode = this.on ? this.NOG : null; m.needsUpdate = true; } } });
  }
  setActive(on) { if (on === this.on) return; this.on = on; for (const m of this.special) { m.mrtNode = on ? this.NOG : null; m.needsUpdate = true; } }
  render() { this.pp.render(); }
}
