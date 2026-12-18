/* ══════════════════════════════════════════════════════════════════════════════
   ONDA — espacialização binaural de verdade (HRTF sintetizada), em JS puro.
   Não depende do PannerNode do navegador: monta a HRTF na hora, com ITD fracionário,
   sombra da cabeça por orelha, notch de pinna que muda com a elevação (dá frente/trás e
   cima/baixo), reflexão do solo, absorção do ar, oclusão e envio de reverb por fonte.

   A mesma matemática de `rust/src/spatial.rs` — os dois lados (render offline e jogo em
   tempo real) soam iguais. Usável com qualquer áudio: os buffers do motor Rust, um
   <audio>, um MediaStream, outra engine (FMOD/WMA/WebAudio), etc.
   ══════════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';
  const SPEED = 343;

  /** Constrói uma HRIR binaural para (azimute relativo, elevação relativa) em radianos.
   *  az = 0 frente, + = direita; el = 0 plano horizontal, + = acima.
   *  Retorna {L:Float32Array, R:Float32Array, gainL, gainR} com a HRIR normalizada.
   *  No navegador, os AudioBuffers são criados com `ctx.createBuffer` (2 canais). */
  function makeHRIR(ctx, az, el, opts) {
    const o = opts || {};
    const sr = ctx.sampleRate;
    const tail = 192;                                  // cauda dos filtros de 1 polo (~4 ms)
    // Woodworth: a orelha do lado da fonte chega antes → atraso na orelha oposta
    const lat = Math.sin(az);
    const th = Math.asin(Math.min(1, Math.abs(lat)));      // ângulo no plano interaural (0 frente, π/2 lateral)
    const itd = (a_head() / SPEED) * (th + Math.abs(lat));
    const dL = az > 0 ? itd * sr : 0;
    const dR = az < 0 ? itd * sr : 0;
    const sinA = lat;
    // lei do seno com piso: a orelha oposta atenua mas nunca fica muda (difração)
    const gL = 0.20 + 0.80 * (0.5 + 0.5 * (-sinA)), gR = 0.20 + 0.80 * (0.5 + 0.5 * sinA);
    const shL = Math.max(0, -sinA), shR = Math.max(0, sinA); // sombra da cabeça
    const fcShL = 700 + 14000 * (1 - 0.88 * shL) + 600 * (1 - shL);
    const fcShR = 700 + 14000 * (1 - 0.88 * shR) + 600 * (1 - shR);
    // notch da pinna: ~5,2 kHz no plano horizontal, subindo com a elevação (frente/trás, cima/baixo)
    const base = 5200 + 2200 * Math.sin(el) + 700 * Math.cos(az);  // atrás fica mais agudo
    const fcNL = base * (1 - 0.07 * sinA), fcNR = base * (1 + 0.07 * sinA);
    const depL = 0.6 * (az < 0 ? 1 : 0.5), depR = 0.6 * (az > 0 ? 1 : 0.5);
    const n = Math.ceil(Math.max(dL, dR)) + tail + 4;
    const L = new Float32Array(n), R = new Float32Array(n);
    const ear = (buf, delay, gain, fcSh, fcN, depth) => {
      const kS = Math.exp(-2 * Math.PI * fcSh / sr);
      const kN = Math.exp(-2 * Math.PI * fcN / sr);
      const i0 = Math.floor(delay), fr = delay - i0;
      let lp = 0, hp = 0;
      for (let i = 0; i < tail; i++) {
        const x = i === 0 ? 1 : 0;
        lp = lp * kS + x * (1 - kS);        // sombra da cabeça
        hp = hp * kN + lp * (1 - kN);       // passa-baixas do notch
        const y = (lp - depth * hp * 0.9) * gain;
        buf[i0 + i] += y * (1 - fr);
        buf[i0 + i + 1] += y * fr;
      }
    };
    ear(L, dL, gL, fcShL, fcNL, depL);
    ear(R, dR, gR, fcShR, fcNR, depR);
    let b = null;
    if (ctx.createBuffer) {
      b = ctx.createBuffer(2, n, sr);
      b.getChannelData(0).set(L); b.getChannelData(1).set(R);
    }
    return { L, R, buf: b, itd, gainL: gL, gainR: gR };
  }

  function a_head() { return 0.0875; }

  /** Convolve dois canais mono com uma HRIR (JS puro) — para render offline em Node. */
  function convolveHRIR(mono, hrir) {
    const n = hrir.L.length, out = { L: new Float32Array(mono.length + n), R: new Float32Array(mono.length + n) };
    for (let i = 0; i < n; i++) {
      const gl = hrir.L[i], gr = hrir.R[i];
      if (gl === 0 && gr === 0) continue;
      for (let j = 0; j < mono.length; j++) {
        const v = mono[j];
        out.L[i + j] += v * gl;
        out.R[i + j] += v * gr;
      }
    }
    return out;
  }

  /** Distância: atenuação inversa + passa-baixa do ar + reflexão do solo (atraso e ganho). */
  function distanceState(pos, listener, o) {
    const dx = pos[0] - listener.pos[0], dy = pos[1] - listener.pos[1], dz = pos[2] - listener.pos[2];
    const d = Math.hypot(dx, dy, dz) || 1e-3;
    const ref = o.refDistance || 2, roll = o.rolloff || 1;
    const att = (o.gain === undefined ? 1 : o.gain) * ref / (ref + roll * (Math.max(d, ref) - ref));
    const fc = (900 + 17500 * Math.exp(-d * (o.air === undefined ? 1 : o.air) / 24)) * (1 - 0.74 * (o.occlude || 0));
    const gy = o.groundY === undefined ? -1.35 : o.groundY;
    const dImg = Math.sqrt(d * d + 4 * gy * gy);
    const reflMs = (dImg - d) / SPEED * 1000;
    const reflGain = (o.ground === undefined ? 0.25 : o.ground) * (0.34 / (1 + d * 0.085)) * (1 - 0.65 * (o.occlude || 0));
    return { d, att, fc: Math.max(280, fc), reflMs: Math.min(reflMs, 85), reflGain };
  }

  /** Direção relativa: azimute e elevação no referencial do ouvinte. */
  function relativeDir(pos, listener) {
    const dx = pos[0] - listener.pos[0], dy = pos[1] - listener.pos[1], dz = pos[2] - listener.pos[2];
    const yaw = listener.yaw || 0, pitch = listener.pitch || 0;
    const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const fx = sy * cp, fy = sp, fz = cy * cp;           // frente
    const rx = cy, ry = 0, rz = -sy;                     // direita
    const ux = -sy * sp, uy = cp, uz = -cy * sp;         // cima
    const f = dx * fx + dy * fy + dz * fz;
    const r = dx * rx + dy * ry + dz * rz;
    const u = dx * ux + dy * uy + dz * uz;
    return { az: Math.atan2(r, f), el: Math.atan2(u, Math.hypot(f, r)), dist: Math.hypot(dx, dy, dz) };
  }

  const API = { makeHRIR, convolveHRIR, distanceState, relativeDir, SPEED };
  root.ONDABINAURAL = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
