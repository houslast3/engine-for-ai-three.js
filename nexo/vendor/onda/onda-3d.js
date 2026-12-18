/*!
 * ONDA 3D — liga sons renderizados pelo motor nativo ONDA (Rust) a objetos 3D da sua engine.
 *
 *   - Cada som é um BufferSource → ganho → lowpass (ar/distância) → PannerNode (HRTF) → master
 *   - A posição do som é HERDADA do objeto: basta passar o objeto; o módulo lê a posição/rotação
 *     a cada frame (three.js, Babylon.js, ou qualquer objeto com {x,y,z} / position / matrixWorld).
 *   - O listener pode ser a câmera (qualquer objeto com posição + quaternion/matrix/forward).
 *   - Os buffers vêm do servidor nativo (onda serve) OU de um mapa de AudioBuffers/URLs que você já tenha.
 *
 * Funciona sem dependências. ESM + global (window.ONDA3D).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.ONDA3D = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULTS = {
    server: 'http://localhost:8765', // onde roda `onda serve`
    format: 'mp3',                   // 'wav' (sem perdas) | 'mp3' (leve)
    masterGain: 0.9,
    reverb: 0.16,                    // envio global de reverb (0 desliga)
    reverbSeconds: 2.8,
    refDistance: 1.0,
    maxDistance: 60,
    rolloff: 1.35,
    airAbsorption: true,             // lowpass conforme a distância
    mode: 'hrtf',                    // 'hrtf' = PannerNode do navegador | 'binaural' = HRTF do ONDABINAURAL
                                     // (HRIR própria, troca de buffer por convolver — independe do browser)
    autoUpdate: true,                // cria um loop rAF próprio
    preload: [],                     // ids para baixar já no init
  };

  // ── util ──────────────────────────────────────────────────────────────────
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  /** Extrai [x,y,z] de qualquer coisa parecida com um objeto 3D. */
  function readPosition(o) {
    if (!o) return null;
    if (Array.isArray(o)) return [o[0] || 0, o[1] || 0, o[2] || 0];
    if (typeof o.getWorldPosition === 'function') {         // three.js Object3D
      const v = o.getWorldPosition(o.__ondaTmp || (o.__ondaTmp = o.position.clone ? o.position.clone() : { x: 0, y: 0, z: 0 }));
      return [v.x, v.y, v.z];
    }
    if (typeof o.getAbsolutePosition === 'function') {      // Babylon.js Node
      const v = o.getAbsolutePosition();
      return [v.x, v.y, v.z];
    }
    if (o.position) return readPosition(o.position);
    if (typeof o.x === 'number' && typeof o.y === 'number') return [o.x, o.y, o.z || 0];
    return null;
  }

  /** Extrai {pos, forward, up} de um listener: câmera three/babylon, {position,yaw,pitch} ou array. */
  function readListener(o) {
    if (!o) return null;
    if (Array.isArray(o)) {
      // [x,y,z] ou [x,y,z,yaw]  (yaw em radianos, 0 = olhando para -Z)
      const yaw = o[3] || 0;
      return { pos: [o[0], o[1], o[2]], forward: [Math.sin(yaw), 0, -Math.cos(yaw)], up: [0, 1, 0] };
    }
    if (typeof o.yaw === 'number' || typeof o.pitch === 'number') {
      const yaw = o.yaw || 0, pitch = o.pitch || 0;
      const p = o.position || [0, 0, 0];
      const cp = Math.cos(pitch);
      return {
        pos: Array.isArray(p) ? p : [p.x || 0, p.y || 0, p.z || 0],
        forward: [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp],
        up: [0, 1, 0],
      };
    }
    // three.js Camera / Object3D: prefira a matriz mundial. getWorldDirection()
    // pertence ao vetor Three.js e não deve receber vetores de outras implementações.
    if (o.matrixWorld && o.matrixWorld.elements) {   // matriz 4x4 column-major (three/gl-matrix)
      const e = o.matrixWorld.elements;
      return { pos: [e[12], e[13], e[14]], forward: [-e[8], -e[9], -e[10]], up: [e[4], e[5], e[6]] };
    }
    if (o.quaternion && o.position) {                 // three.js sem getWorldDirection
      const q = o.quaternion, p = o.position;
      const fx = 0, fy = 0, fz = -1;
      const ix = q.w * fx + q.y * fz - q.z * fy, iy = q.w * fy + q.z * fx - q.x * fz;
      const iz = q.w * fz + q.x * fy - q.y * fx, iw = -q.x * fx - q.y * fy - q.z * fz;
      return {
        pos: [p.x, p.y, p.z],
        forward: [ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y, iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z, iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x],
        up: [0, 1, 0],
      };
    }
    if (o.rotation && o.rotation.y !== undefined && o.position) { // Euler yaw
      const yaw = o.rotation.y;
      const p = o.position;
      return { pos: [p.x, p.y, p.z], forward: [Math.sin(yaw), 0, -Math.cos(yaw)], up: [0, 1, 0] };
    }
    const p = readPosition(o);
    return p ? { pos: p, forward: [0, 0, -1], up: [0, 1, 0] } : null;
  }

  /** Rotaciona um offset local pelo quaternion/matriz do objeto (para sons presos a pontos do objeto). */
  function rotateOffset(obj, off) {
    if (!off || (off[0] === 0 && off[1] === 0 && off[2] === 0)) return [0, 0, 0];
    if (obj && obj.isObject3D && obj.getWorldDirection) {
      // usa a matriz do objeto se disponível
      const m = obj.matrixWorld;
      if (m && m.elements) {
        const e = m.elements;
        return [
          e[0] * off[0] + e[4] * off[1] + e[8] * off[2],
          e[1] * off[0] + e[5] * off[1] + e[9] * off[2],
          e[2] * off[0] + e[6] * off[1] + e[10] * off[2],
        ];
      }
    }
    if (obj && obj.quaternion) {
      const q = obj.quaternion, v = off;
      const ix = q.w * v[0] + q.y * v[2] - q.z * v[1];
      const iy = q.w * v[1] + q.z * v[0] - q.x * v[2];
      const iz = q.w * v[2] + q.x * v[1] - q.y * v[0];
      const iw = -q.x * v[0] - q.y * v[1] - q.z * v[2];
      return [
        ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
        iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
        iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
      ];
    }
    return off;
  }

  function dist3(a, b) {
    const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // ── Impulso de reverb sintético (gerado em JS para o send global) ──────────
  function makeImpulse(ctx, seconds, decay, seed) {
    const sr = ctx.sampleRate;
    const n = Math.max(1, Math.floor(seconds * sr));
    const buf = ctx.createBuffer(2, n, sr);
    let s = (seed || 1) >>> 0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const env = Math.exp(-t * decay * 2.2) * Math.min(1, t * 90);
        lp = lp * 0.55 + rnd() * 0.45;
        d[i] = lp * env * 0.5;
      }
      // early reflections
      for (let e = 0; e < 6; e++) {
        const idx = Math.floor((0.006 + Math.random() * 0.05 + e * 0.008) * sr);
        if (idx < n) d[idx] += (Math.random() * 2 - 1) * 0.5 * Math.exp(-e * 0.4);
      }
    }
    return buf;
  }

  // ══════════════════════════ classe principal ══════════════════════════
  class OndaSpatial {
    constructor(opts) {
      this.opt = Object.assign({}, DEFAULTS, opts || {});
      this.ctx = this.opt.audioContext || null;
      this.buffers = new Map();   // id → AudioBuffer
      this.meta = new Map();      // id → {duration, …}
      this.sounds = new Set();    // Sound3D ativos
      this.byObject = new Map();  // objeto → Set<Sound3D>
      this.listenerRef = null;
      this.listenerPose = { pos: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0] };
      this._running = false;
      this._raf = 0;
      this._lastT = 0;
      this._fetching = new Map();
      this.stats = { loaded: 0, failed: 0, played: 0 };
      if (this.opt.sounds) for (const k of Object.keys(this.opt.sounds)) this.buffers.set(k, this.opt.sounds[k]);
    }

    // ── inicialização ────────────────────────────────────────────────────────
    async init() {
      if (!this.ctx) {
        const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
        if (!AC) throw new Error('OndaSpatial: nenhum AudioContext disponível — passe { audioContext }');
        this.ctx = new AC({ latencyHint: 'interactive', sampleRate: 48000 });
      }
      if (!this.master) {
        this.master = this.ctx.createGain();
        this.master.gain.value = this.opt.masterGain;
        this.master.connect(this.ctx.destination);
        // bus de reverb (sempre criado: o slider de reverb pode subir depois)
        this.reverbBus = this.ctx.createGain();
        this.reverbBus.gain.value = 1;
        const conv = this.ctx.createConvolver();
        conv.buffer = makeImpulse(this.ctx, this.opt.reverbSeconds, 2.6, 7);
        const wet = this.ctx.createGain();
        wet.gain.value = this.opt.reverb;
        this.reverbBus.connect(conv);
        conv.connect(wet);
        wet.connect(this.master);
        this.reverbConv = conv;
        this.reverbWet = wet;
      }
      const pre = this.opt.preload || [];
      if (pre.length) await Promise.all(pre.map((id) => this.loadBuffer(id)));
      this._start();
      return this;
    }

    /** Retoma o AudioContext (precisa de gesto do usuário na primeira vez). */
    async resume() {
      if (this.ctx && this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch (e) {} }
      this._start();
      return this;
    }

    _start() {
      if (this._running || !this.opt.autoUpdate) return;
      this._running = true;
      this._lastT = now();
      const tick = () => {
        if (!this._running) return;
        const t = now();
        const dt = Math.min(0.1, (t - this._lastT) / 1000);
        this._lastT = t;
        this.update(dt);
        this._raf = requestAnimationFrame(tick);
      };
      if (typeof requestAnimationFrame === 'function') this._raf = requestAnimationFrame(tick);
    }

    /** Ajusta a quantidade global de reverb em tempo real (0..1). */
    setReverb(v) {
      this.opt.reverb = v;
      if (this.reverbWet && this.ctx) this.reverbWet.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
      return this;
    }

    stopAutoUpdate() {
      this._running = false;
      if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
      this._raf = 0;
    }

    // ── buffers (vindos do motor nativo Rust) ────────────────────────────────
    /** URL de render no servidor nativo. */
    urlFor(id, params) {
      const p = Object.assign({ id, format: this.opt.format }, params || {});
      const qs = Object.keys(p).filter((k) => p[k] !== undefined && p[k] !== null).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(p[k])}`).join('&');
      return `${String(this.opt.server).replace(/\/$/, '')}/render?${qs}`;
    }

    /**
     * Baixa (uma vez) e decodifica um som do motor Rust.
     * @param {string} id  ex.: 'door-creak', 'beach', 'laser'
     * @param {object} [params]  {seed, duration, pitch, reverb, format, sr, …} — variações geram chaves novas
     * @returns {Promise<AudioBuffer>}
     */
    async loadBuffer(id, params) {
      const key = params ? `${id}|${JSON.stringify(params)}` : id;
      if (this.buffers.has(key)) return this.buffers.get(key);
      if (this._fetching.has(key)) return this._fetching.get(key);
      const p = (async () => {
        const url = /^(https?:|data:|blob:|\/|\.)/.test(id) ? id : this.urlFor(id, params);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`ONDA: falha ao buscar ${url} (${res.status})`);
        const arr = await res.arrayBuffer();
        const buf = await this._decode(arr);
        this.buffers.set(key, buf);
        this.meta.set(key, { bytes: arr.byteLength, ms: Number(res.headers.get('X-Onda-Ms') || 0) });
        this.stats.loaded++;
        return buf;
      })();
      this._fetching.set(key, p);
      try { return await p; } finally { this._fetching.delete(key); }
    }

    /** Registra um buffer já decodificado (ou um ArrayBuffer) sem passar pelo servidor. */
    putBuffer(id, audioBufferOrArrayBuffer) {
      if (audioBufferOrArrayBuffer && audioBufferOrArrayBuffer.getChannelData) {
        this.buffers.set(id, audioBufferOrArrayBuffer);
        this.stats.loaded++;
        return Promise.resolve(audioBufferOrArrayBuffer);
      }
      return this._decode(audioBufferOrArrayBuffer).then((b) => { this.buffers.set(id, b); this.stats.loaded++; return b; });
    }

    _decode(arr) {
      return new Promise((resolve, reject) => {
        // Safari antigo usa callback; moderno usa Promise
        const p = this.ctx.decodeAudioData(arr, resolve, (e) => reject(e || new Error('decodeAudioData falhou')));
        if (p && p.then) p.then(resolve, reject);
      });
    }

    /** Consulta o catálogo do motor nativo. */
    async listPresets() {
      const res = await fetch(`${String(this.opt.server).replace(/\/$/, '')}/presets`);
      return res.json();
    }

    // ── listener ─────────────────────────────────────────────────────────────
    /** Define a câmera/objeto que representa o ouvinte (three.js Camera, {position,yaw,pitch}, [x,y,z,yaw]). */
    setListener(obj, opts) {
      this.listenerRef = obj;
      this.listenerOpts = opts || {};
      this._applyListener(true);
      return this;
    }

    /** Pose explícita do listener: {position:[x,y,z], yaw, pitch} ou {position, forward, up}. */
    setListenerPose(pose) {
      this.listenerRef = null;
      if (Array.isArray(pose)) {
        this.listenerPose = readListener(pose);
      } else if (pose.forward) {
        this.listenerPose = { pos: pose.position || [0, 0, 0], forward: pose.forward, up: pose.up || [0, 1, 0] };
      } else {
        this.listenerPose = readListener({ yaw: pose.yaw || 0, pitch: pose.pitch || 0, position: pose.position || [0, 0, 0] });
      }
      this._applyListener(true);
      return this;
    }

    _applyListener(force) {
      const L = this.ctx && this.ctx.listener;
      if (!L) return;
      const pose = this.listenerRef ? readListener(this.listenerRef) : this.listenerPose;
      if (!pose || !pose.pos) return;
      const [px, py, pz] = pose.pos;
      const [fx, fy, fz] = pose.forward;
      const [ux, uy, uz] = pose.up;
      const t = this.ctx.currentTime;
      const set = (param, v) => { if (param && param.setTargetAtTime) param.setTargetAtTime(v, t, 0.015); else if (param && param.value !== undefined) param.value = v; };
      if (L.positionX) {
        set(L.positionX, px); set(L.positionY, py); set(L.positionZ, pz);
        set(L.forwardX, fx); set(L.forwardY, fy); set(L.forwardZ, fz);
        set(L.upX, ux); set(L.upY, uy); set(L.upZ, uz);
      } else if (L.setPosition) {
        L.setPosition(px, py, pz);
        L.setOrientation(fx, fy, fz, ux, uy, uz);
      }
      this._lastPose = pose;
    }

    // ── sons presos a objetos ────────────────────────────────────────────────
    /**
     * Prende um som a um objeto 3D: onde o objeto estiver (e girar), o som vai junto.
     * @param {object} obj     objeto da engine (three.Mesh, babylon TransformNode, {position:{x,y,z}}, …)
     * @param {string|AudioBuffer} sound  id do preset no motor Rust (ou AudioBuffer/URL)
     * @param {object} [o]     {loop, gain, offset:[x,y,z], refDistance, maxDistance, rolloff, radius,
     *                          reverb, volumeVariation, pitchVariation, params, startAt, onEnd, group}
     * @returns {Sound3D}
     */
    attach(obj, sound, o) {
      const s = new Sound3D(this, obj, sound, o || {});
      this.sounds.add(s);
      if (!this.byObject.has(obj)) this.byObject.set(obj, new Set());
      this.byObject.get(obj).add(s);
      return s;
    }

    /** Toca um som uma vez na posição do objeto (sem precisar de handle). */
    async playOnce(obj, sound, o) {
      const s = this.attach(obj, sound, Object.assign({ loop: false }, o || {}));
      await s.play();
      return s;
    }

    /** Remove e libera tudo ligado a um objeto (ex.: quando o objeto é destruído). */
    detachAll(obj) {
      const set = this.byObject.get(obj);
      if (!set) return;
      for (const s of Array.from(set)) s.dispose();
      this.byObject.delete(obj);
    }

    /** Chamado a cada frame (ou automaticamente via rAF). */
    update(dt) {
      this._applyListener(false);
      for (const s of this.sounds) s.update(dt);
      // limpa sons terminados
      for (const s of Array.from(this.sounds)) if (s._dead) this.sounds.delete(s);
    }

    dispose() {
      this.stopAutoUpdate();
      for (const s of Array.from(this.sounds)) s.dispose();
      this.sounds.clear();
      if (this.master) { try { this.master.disconnect(); } catch (e) {} }
      if (this.ctx && this.opt.audioContext === undefined) { try { this.ctx.close(); } catch (e) {} }
    }
  }

  // ══════════════════════════ som individual ══════════════════════════
  class Sound3D {
    constructor(sp, obj, sound, o) {
      this.sp = sp;
      this.obj = obj;
      this.ctx = sp.ctx;
      this.o = Object.assign({
        loop: true, gain: 1, offset: [0, 0, 0],
        reverb: 1, maxDistance: sp.opt.maxDistance, refDistance: sp.opt.refDistance, rolloff: sp.opt.rolloff,
        volume: 1, autoplay: false, pitch: 1, params: null,
        startDelay: 0, randomness: 0, followListener: false,
      }, o || {});
      this.id = typeof sound === 'string' ? sound : 'custom';
      this.sound = sound;
      this._dead = false;
      this._playing = false;
      this._src = null;
      this._pos = [0, 0, 0];
      this._dist = 0;
      this._buildNodes();
      if (this.o.autoplay) this.play();
    }

    _buildNodes() {
      const c = this.ctx;
      this.gain = c.createGain();
      this.gain.gain.value = this.o.gain * this.o.volume;
      this.lp = c.createBiquadFilter();
      this.lp.type = 'lowpass';
      this.lp.frequency.value = 20000;
      this.lp.Q.value = 0.5;
      const BIN = this.sp.opt.mode === 'binaural' && typeof ONDABINAURAL !== 'undefined';
      this._bin = BIN;
      if (BIN) {
        // HRTF própria: src → ganho → lowpass(ar) → convolver(HRIR) → master
        this.conv = c.createConvolver();
        this.conv.normalize = false;
        this.conv.buffer = null;
        this.gain.connect(this.lp);
        this.lp.connect(this.conv);
        this.conv.connect(this.sp.master);
        this._hrDir = [999, 999];
        this._hrT = 0;
        if (this.sp.reverbBus && this.o.reverb > 0) {
          this.send = c.createGain();
          this.send.gain.value = this.o.reverb;
          this.conv.connect(this.send);
          this.send.connect(this.sp.reverbBus);
        }
      } else {
      this.panner = c.createPanner();
      this.panner.panningModel = 'HRTF';
      this.panner.distanceModel = 'inverse';
      this.panner.refDistance = this.o.refDistance;
      this.panner.maxDistance = this.o.maxDistance;
      this.panner.rolloffFactor = this.o.rolloff;
      this.panner.coneInnerAngle = 360;
      this.panner.coneOuterAngle = 360;
      // cadeia: src → ganho → lowpass → panner → master (+ send de reverb)
      this.gain.connect(this.lp);
      this.lp.connect(this.panner);
      this.panner.connect(this.sp.master);
      if (this.sp.reverbBus && this.o.reverb > 0) {
        this.send = c.createGain();
        this.send.gain.value = this.o.reverb;
        this.panner.connect(this.send);
        this.send.connect(this.sp.reverbBus);
      }
      }
    }

    /** Baixa o buffer (se preciso) e começa a tocar. */
    async play() {
      if (this._playing || this._dead) return this;
      let buf;
      if (this.sound && this.sound.getChannelData) buf = this.sound;
      else if (this.sound instanceof ArrayBuffer) buf = await this.sp.putBuffer(this.id, this.sound);
      else if (this.sp.buffers.has(this.sound)) buf = this.sp.buffers.get(this.sound);   // já registrado (arquivo local, embutido ou putBuffer)
      else buf = await this.sp.loadBuffer(this.sound, this.o.params);
      if (this._dead) return this;
      this.buffer = buf;
      this._startSource(buf);
      return this;
    }

    _startSource(buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = !!this.o.loop;
      src.loopStart = this.o.loopStart || 0;
      src.loopEnd = this.o.loopEnd || 0;
      let rate = this.o.pitch;
      if (this.o.randomness) rate *= 1 + (Math.random() * 2 - 1) * this.o.randomness;
      src.playbackRate.value = rate;
      src.connect(this.gain);
      src.onended = () => { this._playing = false; src.disconnect(); if (this.o.onEnd) this.o.onEnd(this); };
      const t0 = this.ctx.currentTime + (this.o.startDelay || 0);
      src.start(t0, this.o.startAt || 0);
      this._src = src;
      this._playing = true;
      this.sp.stats.played++;
      this.update(0);
    }

    /** Atualiza posição/atenuação a partir do objeto (chamado automaticamente). */
    update(dt) {
      if (this._dead) return;
      const obj = this.obj;
      let pos = obj ? readPosition(obj) : this.fixedPos;
      if (obj && this.o.fixedPos) pos = this.o.fixedPos;
      if (this.o.followListener || !obj) return;
      if (!pos) return;
      const off = rotateOffset(obj, this.o.offset);
      const x = pos[0] + off[0], y = pos[1] + off[1], z = pos[2] + off[2];
      this._pos[0] = x; this._pos[1] = y; this._pos[2] = z;
      const t = this.ctx.currentTime;
      const lpse = this.sp._lastPose || this.sp.listenerPose;
      if (this._bin) {
        const L = { pos: lpse.pos, yaw: Math.atan2(lpse.forward[0], lpse.forward[2]), pitch: Math.asin(Math.max(-1, Math.min(1, lpse.forward[1]))) };
        const rel = ONDABINAURAL.relativeDir(this._pos, L);
        const ds = ONDABINAURAL.distanceState(this._pos, L, {
          gain: this.o.gain * this.o.volume, refDistance: this.o.refDistance,
          rolloff: this.o.rolloff, air: 1, ground: 0.25, occlude: this.o.occlude || 0,
        });
        this._dist = ds.d;
        // ganho de distância (lei inversa), aplicado suavemente
        this.gain.gain.setTargetAtTime(Math.max(0, ds.att), t, 0.03);
        if (this.sp.opt.airAbsorption) this.lp.frequency.setTargetAtTime(ds.fc, t, 0.05);
        // HRIR: só reconstrói quando a direção muda (≈8°) e no máximo a 12 Hz
        const d = 8 * Math.PI / 180;
        if (Math.abs(rel.az - this._hrDir[0]) > d || Math.abs(rel.el - this._hrDir[1]) > d) {
          if (Math.abs(t - this._hrT) > 0.08 || this._hrDir[0] === 999) {
            const h = ONDABINAURAL.makeHRIR(this.ctx, rel.az, rel.el);
            this.conv.buffer = h.buf;
            this._hrDir = [rel.az, rel.el];
            this._hrT = t;
          }
        }
        this._prevPos = [x, y, z];
        return;
      }
      const p = this.panner;
      if (p.positionX && p.positionX.setTargetAtTime) {
        p.positionX.setTargetAtTime(x, t, 0.01);
        p.positionY.setTargetAtTime(y, t, 0.01);
        p.positionZ.setTargetAtTime(z, t, 0.01);
      } else if (p.setPosition) p.setPosition(x, y, z);
      // absorção do ar: lowpass proporcional à distância
      const lp = lpse;
      const d = dist3(this._pos, lp.pos);
      this._dist = d;
      if (this.sp.opt.airAbsorption) {
        const k = Math.min(1, d / Math.max(1e-3, this.o.maxDistance));
        const f = 18000 * Math.pow(0.06, k) + 500;   // 18 kHz perto → ~1.6 kHz longe
        this.lp.frequency.setTargetAtTime(Math.min(20000, f), t, 0.05);
      }
      // ocultar/acentuar por proximidade (opcional)
      if (this.o.radius) {
        const k = Math.max(0, Math.min(1, 1 - d / this.o.radius));
        this.gain.gain.setTargetAtTime(this.o.gain * this.o.volume * (0.35 + 0.65 * k), t, 0.08);
      }
      // Doppler leve: varia o playbackRate conforme a velocidade radial
      if (this.o.doppler && this._src) {
        const prev = this._prevPos || this._pos;
        const rv = ((this._pos[0] - prev[0]) * (this._pos[0] - lp.pos[0]) + (this._pos[2] - prev[2]) * (this._pos[2] - lp.pos[2])) / (d * Math.max(1e-3, dt) + 1e-6);
        const k = Math.max(0.85, Math.min(1.15, 1 + (rv / 343) * (this.o.doppler === true ? 1 : this.o.doppler)));
        this._src.playbackRate.setTargetAtTime(this.o.pitch * k, t, 0.05);
      }
      this._prevPos = [x, y, z];
    }

    setGain(v) { this.o.gain = v; this.gain.gain.setTargetAtTime(this.o.volume * v, this.ctx.currentTime, 0.03); return this; }
    setVolume(v) { this.o.volume = v; this.gain.gain.setTargetAtTime(this.o.gain * v, this.ctx.currentTime, 0.03); return this; }
    setPitch(r) { this.o.pitch = r; if (this._src) this._src.playbackRate.setTargetAtTime(r, this.ctx.currentTime, 0.03); return this; }
    setOffset(off) { this.o.offset = off; return this; }
    pause() { if (this._src) { try { this._src.stop(); } catch (e) {} } this._playing = false; return this; }
    stop() { this.pause(); return this; }
    /** remove da cena */
    dispose() {
      if (this._dead) return;
      this._dead = true;
      this.pause();
      try { this.gain.disconnect(); this.lp.disconnect(); if (this.panner) this.panner.disconnect(); if (this.conv) this.conv.disconnect(); if (this.send) this.send.disconnect(); } catch (e) {}
      this.sp.sounds.delete(this);
      const set = this.sp.byObject.get(this.obj);
      if (set) { set.delete(this); if (!set.size) this.sp.byObject.delete(this.obj); }
    }
  }

  OndaSpatial.Sound3D = Sound3D;
  OndaSpatial.readPosition = readPosition;
  OndaSpatial.readListener = readListener;
  OndaSpatial.makeImpulse = makeImpulse;
  OndaSpatial.VERSION = '2.1.0';
  return OndaSpatial;
});
