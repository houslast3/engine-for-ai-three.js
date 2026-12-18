/*! Nexo · áudio: os efeitos e ambientes vêm do motor ONDA (síntese física em Rust) e o WebAudio só mistura/posiciona.
 *
 *  game.audio.play('step')         → ONDA 'footstep' (sorteia entre as tomadas assadas + leve variação de pitch)
 *  game.audio.play('door-knock')   → qualquer id do catálogo ONDA também funciona direto
 *  game.audio.ambience('rain')     → laço do ONDA 'rain' (com crossfade); ids ONDA diretos: ambience('waterfall')
 *  game.audio.music('calm')        → música generativa (WebAudio)
 *
 *  De onde vem o som ONDA: 1) sons/<id>.wav listado em sons/sons.json (o Studio grava sozinho ao gerar APK/export);
 *  2) o Nexo Studio aberto (/onda/render); 3) se nada disso existir, o sintetizador WebAudio simples abaixo (recurso de emergência).
 *  Canais: master, sfx, music, ambience. */
import { THREE, clamp01 } from './core.js';

// nome da engine → id ONDA + ajuste de mixagem (o ONDA normaliza tudo no pico; aqui cada uso ganha seu volume/pitch)
export const ONDA_MAP = {
  step: ['footstep', 0.42, 1], jump: ['footstep', 0.3, 1.18], land: ['footstep', 0.55, 0.78], click: ['ui-click', 0.4, 1], hover: ['ui-click', 0.12, 1.35],
  hit: ['punch', 0.85, 1], hurt: ['punch', 0.7, 0.82], explosion: ['explosion', 1, 1], laser: ['laser', 0.5, 1], door: ['door-creak', 0.7, 1],
  doorClose: ['door-slam', 0.8, 1], splash: ['splash', 0.7, 1], glass: ['glass-shatter', 0.75, 1], thud: ['wood-thud', 0.7, 1], wood: ['wood-thud', 0.6, 1.1],
  break: ['wood-thud', 0.8, 0.85], metal: ['metal-click', 0.6, 1], ding: ['bell', 0.45, 1.6], knock: ['door-knock', 0.75, 1],
  shot: ['gunshot', 0.9, 1], gun: ['gunshot', 0.9, 1], rifle: ['gunshot', 0.95, 0.82], shotgun: ['gunshot', 1, 0.68], swing: ['swing', 0.6, 1], whoosh: ['swing', 0.5, 1.1],
  groan: ['zombie-groan', 0.7, 1], zombie: ['zombie-groan', 0.7, 1], collapse: ['collapse', 1, 1],
};
export const ONDA_AMB = { wind: 'wind-gust', rain: 'rain', night: 'night', ocean: 'beach', fire: 'fire', city: 'crowd-chatter', cave: 'cave-ambience', forest: 'bushes', waterfall: 'waterfall' };
// mixagem das ambiências: o ONDA normaliza tudo no pico, então cada ambiente ganha um nível próprio (grilos e chuva não podem disputar com os efeitos)
const AMB_MIX = { rain: 0.85, night: 0.12, wind: 0.55, ocean: 0.5, fire: 0.45, city: 0.38, forest: 0.5, waterfall: 0.5, cave: 0.5 };
// corte suave dos agudos mais ásperos (chuva/grilos) para não estridularem no celular
const AMB_LP = { rain: 3400, night: 4600, waterfall: 6000 };
export const ONDA_IDS = new Set(['door-creak', 'door-slam', 'door-knock', 'explosion', 'punch', 'glass-shatter', 'bell', 'metal-chain', 'splash', 'drip', 'waterfall', 'rain', 'beach', 'fire', 'night', 'robot', 'laser', 'footstep', 'ui-click',
  'wave-break', 'foam-hiss', 'wind-gust', 'bird-call', 'gull-cry', 'droplet', 'bubbles', 'hinge-creak', 'wood-thud', 'metal-click', 'bushes', 'bush-pass', 'leaves-walk', 'crowd-chatter', 'cave-drips', 'cave-ambience', 'bats', 'gunshot', 'swing', 'zombie-groan', 'collapse']);
const TAKES = { footstep: 4, punch: 2, 'wood-thud': 2, 'ui-click': 2, 'bush-pass': 2, gunshot: 2, swing: 2, 'zombie-groan': 4 }; // = studio/src/project.rs takes()

export class Audio {
  constructor() { this.ctx = null; this.vol = { master: 0.8, sfx: 1, music: 0.5, ambience: 0.7 }; this.loops = {}; this.buffers = new Map(); this.muted = false; this.listener = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1) };
    /** fonte ONDA: folder = sons assados (relativo à página); server = Studio (null = nenhum; undefined = automático) */
    this.onda = { folder: 'sons/', server: undefined, list: null, buf: new Map(), pend: new Map(), studio: null, synthOnly: false }; }
  // ------------------------------------------------------------------ ONDA
  _ondaServer() { const O = this.onda; if (O.server !== undefined) return O.server; const st = O.studio || (O.getStudio && O.getStudio()); if (st) return st + '/onda'; return globalThis.NexoNative ? null : '/onda'; }
  async _ondaList() { const O = this.onda; if (O.list) return O.list; if (!O._listP) O._listP = fetch(O.folder + 'sons.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => (O.list = j)); return O._listP; }
  /** carrega (e guarda) a tomada k de um id ONDA → AudioBuffer | null */
  _ondaLoad(id, k = 1) {
    const O = this.onda, key = k > 1 ? `${id}~${k}` : id; if (O.buf.has(key)) return Promise.resolve(O.buf.get(key)); if (O.pend.has(key)) return O.pend.get(key);
    const p = (async () => { if (!this.ctx) return null; const list = await this._ondaList(); let url = list[key] ? O.folder + list[key] : null;
      if (!url && list[id] && k > 1) return null; // assado sem essa tomada: usa as que existem
      const srv = this._ondaServer(); if (!url && srv) url = `${srv}/render?id=${encodeURIComponent(id)}&seed=${7 + (k - 1) * 101}&format=wav`;
      if (!url) return null;
      try { const r = await fetch(url); if (!r.ok) throw new Error(r.status); const b = await this.ctx.decodeAudioData(await r.arrayBuffer()); O.buf.set(key, b); return b; }
      catch (e) { if (k === 1 && !O._warned) { O._warned = true; console.warn(`[Nexo] ONDA: sem o som "${id}" (${url}) — usando o sintetizador simples. Gere o APK/export pelo Studio ou use "Gravar sons no projeto".`); } O.buf.set(key, null); return null; } })();
    O.pend.set(key, p); p.finally(() => O.pend.delete(key)); return p;
  }
  /** tomadas já carregadas de um id (dispara o carregamento das que faltam) */
  _ondaTakes(id) { const n = TAKES[id] || 1, out = []; for (let k = 1; k <= n; k++) { const key = k > 1 ? `${id}~${k}` : id; const b = this.onda.buf.get(key); if (b) out.push(b); else if (!this.onda.buf.has(key)) this._ondaLoad(id, k); } return out; }
  /** pré-carrega ids ONDA (a engine chama com os sons básicos ao destravar o áudio) */
  preload(ids) { if (!this.ctx) { (this.onda.want ||= new Set()); for (const id of ids) this.onda.want.add(id); return Promise.resolve([]); } // antes do 1º toque: carrega no init()
    return Promise.all(ids.flatMap(id => Array.from({ length: TAKES[id] || 1 }, (_, i) => this._ondaLoad(id, i + 1)))); }
  _playBuffer(b, o = {}) { const s = this.ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = o.rate ?? 1; s.connect(this._out(o)); const st = o.start ?? 0, dur = o.end ? Math.max(0.01, o.end - st) : undefined; s.start(this.ctx.currentTime + (o.delay || 0), st, dur); return s; }
  /** toca um id ONDA agora se já estiver carregado; devolve true se tocou */
  _ondaPlay(id, gain, pitch, o) {
    const takes = this._ondaTakes(id); if (!takes.length) return false;
    const b = takes[Math.floor(Math.random() * takes.length)], jitter = o.exact ? 1 : 1 + (Math.random() - 0.5) * 0.08;
    this._playBuffer(b, { ...o, volume: (o.volume ?? 1) * gain, rate: (o.pitch ?? o.rate ?? 1) * pitch * jitter }); return true;
  }
  /** precisa de um gesto do usuário (clique/tecla) — a engine chama no "Jogar" */
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return this; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return this; }
    const c = this.ctx; this.master = c.createGain();
    // limitador suave no master: impede que chuva + grilos + música + reverb passem de 0 dB e "estourem"
    this.limit = c.createDynamicsCompressor(); this.limit.threshold.value = -10; this.limit.knee.value = 18; this.limit.ratio.value = 12; this.limit.attack.value = 0.004; this.limit.release.value = 0.18;
    // passa-baixa no master (aberto em 22 kHz): debaixo d'água fecha e tudo fica grave e abafado
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 22000; this.lp.Q.value = 0.5;
    this.master.connect(this.lp); this.lp.connect(this.limit); this.limit.connect(c.destination); if (this._sub) this.submerso(true);
    this.bus = {}; for (const k of ['sfx', 'music', 'ambience']) { this.bus[k] = c.createGain(); this.bus[k].connect(this.master); }
    // reverb curto (sala) por convolução de ruído decaindo
    const len = c.sampleRate * 1.6, ir = c.createBuffer(2, len, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    this.reverb = c.createConvolver(); this.reverb.buffer = ir; this.wet = c.createGain(); this.wet.gain.value = 0.18; this.reverb.connect(this.wet); this.wet.connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const nd = this.noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    if (!this.onda.synthOnly) this.preload(['footstep', 'ui-click', 'punch', 'wood-thud', 'door-creak', 'door-slam', ...(this.onda.want || [])]); // sons que todo jogo usa + os pedidos antes do 1º toque
    return this;
  }
  applyVolumes() { if (!this.ctx) return; this.master.gain.value = this.muted ? 0 : this.vol.master; for (const k of ['sfx', 'music', 'ambience']) this.bus[k].gain.value = this.vol[k]; }
  setVolume(ch, v) { this.vol[ch] = clamp01(v); this.applyVolumes(); return this; }
  mute(m = !this.muted) { this.muted = m; this.applyVolumes(); return this.muted; }
  setListener(pos, fwd) { this.listener.pos.copy(pos); this.listener.fwd.copy(fwd); }
  // saída posicional simples (volume pela distância + pan estéreo)
  _out(o = {}) {
    const c = this.ctx, g = c.createGain(); g.gain.value = o.volume ?? 1; let node = g;
    if (o.position) { const p = new THREE.Vector3(...(o.position.isVector3 ? o.position.toArray() : o.position)), L = this.listener, d = p.distanceTo(L.pos), ref = o.range ?? 12; g.gain.value *= 1 / (1 + Math.pow(d / ref, 2) * 3);
      const right = new THREE.Vector3().crossVectors(L.fwd, new THREE.Vector3(0, 1, 0)).normalize(), pan = c.createStereoPanner(); pan.pan.value = Math.max(-1, Math.min(1, p.clone().sub(L.pos).normalize().dot(right))); g.connect(pan); node = pan; }
    node.connect(this.bus[o.bus || 'sfx']); if (o.reverb !== false) node.connect(this.reverb); return g;
  }
  _env(g, t, a, d, peak = 1) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  _osc(type, f0, f1, dur, o = {}) { const c = this.ctx, t = c.currentTime + (o.delay || 0), osc = c.createOscillator(), g = c.createGain(); osc.type = type; osc.frequency.setValueAtTime(f0, t); if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur); this._env(g, t, o.attack ?? 0.005, dur, o.peak ?? 0.4); osc.connect(g); g.connect(this._out(o)); osc.start(t); osc.stop(t + dur + 0.1); return osc; }
  _noise(dur, o = {}) { const c = this.ctx, t = c.currentTime + (o.delay || 0), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; s.loop = true; f.type = o.filter || 'lowpass'; f.frequency.setValueAtTime(o.freq ?? 1200, t); if (o.freq2) f.frequency.exponentialRampToValueAtTime(o.freq2, t + dur); f.Q.value = o.q ?? 0.7; this._env(g, t, o.attack ?? 0.004, dur, o.peak ?? 0.5); s.connect(f); f.connect(g); g.connect(this._out(o)); s.start(t, Math.random()); s.stop(t + dur + 0.1); return s; }
  /** efeitos prontos: step, jump, land, click, hover, pickup, coin, hit, hurt, explosion, door, doorClose, shoot, laser, powerup, error, success, splash, whoosh, beep, ding, thunder */
  play(name, o = {}) {
    if (!this.ctx || this.muted) return; if (typeof name === 'string' && /\.(mp3|ogg|wav|m4a)$/i.test(name)) return this.file(name, o);
    // 1) ONDA (som físico): nome da engine mapeado ou id do catálogo
    if (!this.onda.synthOnly && !o.synth) {
      const m = ONDA_MAP[name], id = m ? m[0] : ONDA_IDS.has(name) ? name : null;
      if (id) {
        if (this._ondaPlay(id, m ? m[1] : 0.8, m ? m[2] : 1, o)) return;
        if (!m) { this._ondaLoad(id).then(b => { if (b) this._ondaPlay(id, 0.8, 1, o); }); return; } // id só do ONDA: toca assim que chegar
        // ainda carregando: desta vez o sintetizador cobre (só na 1ª vez)
      }
    }
    // 2) sintetizador WebAudio simples (emergência / sons de interface tipo moeda e power-up)
    const n = this._noise.bind(this), s = this._osc.bind(this), r = Math.random;
    switch (name) {
      case 'step': n(0.07, { freq: 500 + r() * 400, peak: 0.25 * (o.volume ?? 1), ...o, volume: 1 }); n(0.04, { freq: 2600, filter: 'highpass', peak: 0.05, delay: 0.01, ...o, volume: 1 }); break;
      case 'jump': s('sine', 180, 360, 0.15, { peak: 0.12, ...o }); n(0.08, { freq: 900, peak: 0.1, ...o }); break;
      case 'land': n(0.14, { freq: 260, peak: 0.4, ...o }); s('sine', 90, 50, 0.12, { peak: 0.3, ...o }); break;
      case 'click': s('square', 1800, 1200, 0.03, { peak: 0.08, reverb: false, ...o }); break;
      case 'hover': s('sine', 900, 1100, 0.05, { peak: 0.04, reverb: false, ...o }); break;
      case 'pickup': case 'coin': s('square', 988, 988, 0.08, { peak: 0.1, ...o }); s('square', 1319, 1319, 0.25, { peak: 0.1, delay: 0.08, ...o }); break;
      case 'powerup': for (let i = 0; i < 6; i++) s('triangle', 330 * Math.pow(1.26, i), 330 * Math.pow(1.26, i), 0.1, { peak: 0.12, delay: i * 0.06, ...o }); break;
      case 'success': [523, 659, 784, 1047].forEach((f, i) => s('triangle', f, f, 0.3, { peak: 0.14, delay: i * 0.1, ...o })); break;
      case 'error': s('sawtooth', 200, 140, 0.25, { peak: 0.12, ...o }); break;
      case 'hit': n(0.12, { freq: 1600, freq2: 300, peak: 0.5, ...o }); s('sine', 140, 60, 0.12, { peak: 0.4, ...o }); break;
      case 'hurt': s('sawtooth', 300, 120, 0.25, { peak: 0.18, ...o }); n(0.15, { freq: 900, peak: 0.2, ...o }); break;
      case 'explosion': n(1.6, { freq: 1800, freq2: 60, peak: 1.0, attack: 0.01, ...o }); s('sine', 70, 30, 1.2, { peak: 0.7, ...o }); break;
      case 'shot': case 'gun': case 'rifle': case 'shotgun': n(0.22, { freq: 4000, freq2: 300, peak: 0.9, attack: 0.001, ...o }); s('square', 160, 40, 0.1, { peak: 0.35, ...o }); n(0.6, { freq: 500, peak: 0.25, delay: 0.03, ...o }); break;
      case 'swing': n(0.3, { freq: 500, freq2: 2600, filter: 'bandpass', q: 2, attack: 0.1, peak: 0.3, ...o }); break;
      case 'groan': case 'zombie': s('sawtooth', 95 + r() * 20, 70, 1.4, { peak: 0.1, attack: 0.2, ...o }); s('sawtooth', 190 + r() * 30, 140, 1.2, { peak: 0.04, attack: 0.3, ...o }); break;
      case 'collapse': n(5, { freq: 700, freq2: 40, peak: 1.0, attack: 0.4, ...o }); for (let i = 0; i < 10; i++) n(0.2, { freq: 300 + r() * 500, peak: 0.5, delay: 0.5 + r() * 4, ...o }); break;
      case 'knock': for (let i = 0; i < 3; i++) n(0.08, { freq: 260, peak: 0.5, delay: i * 0.22, ...o }); break;
      case 'shoot': n(0.18, { freq: 3000, freq2: 400, peak: 0.6, ...o }); s('square', 220, 60, 0.12, { peak: 0.25, ...o }); break;
      case 'laser': s('sawtooth', 1400, 200, 0.2, { peak: 0.15, ...o }); break;
      case 'door': n(0.5, { freq: 400, freq2: 900, filter: 'bandpass', q: 6, peak: 0.25, ...o }); s('sine', 120, 90, 0.35, { peak: 0.15, ...o }); break;
      case 'doorClose': n(0.15, { freq: 300, peak: 0.6, ...o }); s('sine', 100, 50, 0.2, { peak: 0.5, ...o }); break;
      case 'splash': n(0.6, { freq: 2500, freq2: 500, filter: 'bandpass', q: 1, peak: 0.4, ...o }); break;
      case 'whoosh': n(0.35, { freq: 300, freq2: 2400, filter: 'bandpass', q: 2, attack: 0.15, peak: 0.25, ...o }); break;
      case 'beep': s('sine', o.freq ?? 880, o.freq ?? 880, 0.12, { peak: 0.12, ...o }); break;
      case 'ding': s('sine', 1318, 1318, 1.4, { peak: 0.18, ...o }); s('sine', 1046, 1046, 1.6, { peak: 0.12, delay: 0.18, ...o }); break;
      case 'thunder': n(3.5, { freq: 900, freq2: 50, peak: 0.9, attack: 0.05, ...o }); n(2.5, { freq: 140, peak: 0.6, delay: 0.3, ...o }); break;
      case 'glass': for (let i = 0; i < 7; i++) s('sine', 2400 + r() * 3200, 1800 + r() * 2000, 0.25 + r() * 0.35, { peak: 0.06, delay: r() * 0.08, ...o }); n(0.3, { freq: 6000, filter: 'highpass', peak: 0.35, ...o }); break;
      case 'break': n(0.35, { freq: 1200, freq2: 200, peak: 0.6, ...o }); for (let i = 0; i < 4; i++) n(0.06, { freq: 800 + r() * 1500, peak: 0.3, delay: 0.05 + r() * 0.2, ...o }); break;
      case 'thud': n(0.12, { freq: 220, peak: 0.55, ...o }); s('sine', 110, 55, 0.14, { peak: 0.3, ...o }); break;
      case 'metal': s('triangle', 620 + r() * 80, 600, 0.6, { peak: 0.12, ...o }); s('sine', 1580 + r() * 100, 1500, 0.5, { peak: 0.06, ...o }); n(0.05, { freq: 3000, peak: 0.3, ...o }); break;
      case 'wood': n(0.1, { freq: 900, filter: 'bandpass', q: 3, peak: 0.5, ...o }); s('sine', 320, 180, 0.08, { peak: 0.2, ...o }); break;
      case 'engine': s('sawtooth', 60 * (o.rpm ?? 1), 62 * (o.rpm ?? 1), 0.4, { peak: 0.08, ...o }); break;
      case 'pop': s('sine', 600, 200, 0.08, { peak: 0.2, ...o }); break;
      default: console.warn('[Nexo] som desconhecido: ' + name);
    }
  }
  /** ambiências em laço: 'wind', 'rain', 'night' (grilos), 'hum' (zumbido elétrico), 'ocean', 'fire', 'city' */
  ambience(name, volume = 0.5) {
    if (!this.ctx) return; const eff = volume * (AMB_MIX[name] ?? 0.6);
    if (this.loops[name]) { this.loops[name].alvo = eff; this.loops[name].g.gain.setTargetAtTime(eff, this.ctx.currentTime, 0.5); return; }
    const c = this.ctx, g = c.createGain(); g.gain.value = 0; const nodes = [];
    let dest = this.bus.ambience;
    if (AMB_LP[name]) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = AMB_LP[name]; f.Q.value = 0.4; g.connect(f); f.connect(dest); nodes.push(f); }
    else g.connect(dest);
    this.loops[name] = { g, nodes, alvo: eff };
    const id = this.onda.synthOnly ? null : ONDA_AMB[name] || (ONDA_IDS.has(name) ? name : null);
    if (id) { // laço ONDA: duas cópias defasadas com crossfade nas emendas → sem "clique" nem repetição óbvia
      this._ondaLoad(id).then(b => {
        const L = this.loops[name]; if (!L || L.g !== g) return; // parado antes de carregar
        if (!b) return this._synthAmbience(name, L.alvo, g, nodes);
        g.gain.setTargetAtTime(L.alvo, c.currentTime, 1.2);
        const len = b.duration, xf = Math.min(1.5, len * 0.15), period = len - xf;
        const voice = (t0, off) => { const s = c.createBufferSource(), vg = c.createGain(), fin = off > 0 ? 0.05 : xf; s.buffer = b; s.connect(vg); vg.connect(g);
          vg.gain.setValueAtTime(0, t0); vg.gain.linearRampToValueAtTime(1, t0 + fin); vg.gain.setValueAtTime(1, t0 + len - off - xf); vg.gain.linearRampToValueAtTime(0, t0 + len - off);
          s.start(t0, off); s.stop(t0 + len - off + 0.05); nodes.push(s); if (nodes.length > 8) nodes.shift(); };
        let next = c.currentTime + 0.05; const sched = () => { if (!this.loops[name] || this.loops[name].g !== g) return; while (next < c.currentTime + 2) { voice(next, 0); next += period; } this.loops[name].timer = setTimeout(sched, 500); };
        const off = Math.random() * period * 0.8; voice(c.currentTime, off); next = c.currentTime + (len - off) - xf; sched(); // começa num ponto aleatório
      });
      return;
    }
    this._synthAmbience(name, eff, g, nodes);
  }
  _synthAmbience(name, volume, g, nodes) {
    const c = this.ctx; g.gain.setTargetAtTime(volume, c.currentTime, 1);
    const src = (freq, type = 'lowpass', q = 0.7) => { const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; s.connect(f); f.connect(g); s.start(0, Math.random()); nodes.push(s); return f; };
    const lfo = (param, rate, depth) => { const o = c.createOscillator(), og = c.createGain(); o.frequency.value = rate; og.gain.value = depth; o.connect(og); og.connect(param); o.start(); nodes.push(o); };
    if (name === 'wind') { const f = src(500, 'bandpass', 0.8); lfo(f.frequency, 0.08, 300); }
    else if (name === 'rain') { src(3500, 'highpass', 0.5); src(900, 'bandpass', 0.6); }
    else if (name === 'ocean') { const f = src(600); lfo(g.gain, 0.12, volume * 0.6); lfo(f.frequency, 0.1, 400); }
    else if (name === 'fire') { const f = src(1200, 'bandpass', 0.5); lfo(f.frequency, 3, 600); }
    else if (name === 'city') { src(300, 'lowpass', 0.4); src(1500, 'bandpass', 0.3); }
    else if (name === 'hum') { for (const fr of [50, 100, 150]) { const o = c.createOscillator(); o.frequency.value = fr; const og = c.createGain(); og.gain.value = 0.05 / (fr / 50); o.connect(og); og.connect(g); o.start(); nodes.push(o); } }
    else if (name === 'night') { const chirp = () => { if (!this.loops.night) return; for (let i = 0; i < 2; i++) this._osc('sine', 3900 + Math.random() * 300, 3900, 0.035, { peak: 0.012, delay: i * 0.07, bus: 'ambience', reverb: false }); this.loops.night.timer = setTimeout(chirp, 900 + Math.random() * 2200); }; setTimeout(chirp, 300); src(200, 'lowpass', 0.3); }
    if (!this.loops[name]) this.loops[name] = { g, nodes };
  }
  /** som submerso: abafa (passa-baixa ~520 Hz, ressonância leve que dá o "grave" de água) e reverb mais longe */
  submerso(on) { this._sub = !!on; if (!this.ctx || !this.lp) return; const t = this.ctx.currentTime; this.lp.frequency.cancelScheduledValues(t); this.lp.frequency.setTargetAtTime(on ? 520 : 22000, t, on ? 0.06 : 0.15); this.lp.Q.setTargetAtTime(on ? 3.2 : 0.5, t, 0.1); if (this.wet) this.wet.gain.setTargetAtTime(on ? 0.55 : 0.18, t, 0.2); }
  stopAmbience(name) { const l = this.loops[name]; if (!l) return; l.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4); clearTimeout(l.timer); setTimeout(() => { for (const n of l.nodes) try { n.stop(); } catch (e) { } }, 2000); delete this.loops[name]; }
  /** música generativa: mood 'calm' | 'tense' | 'adventure' | 'dark' | 'happy'; bpm */
  music(mood = 'calm', o = {}) {
    if (!this.ctx) return; this.stopMusic(); const c = this.ctx, bpm = o.bpm ?? ({ calm: 72, tense: 96, adventure: 112, dark: 64, happy: 120 }[mood] || 90), beat = 60 / bpm;
    const scales = { calm: [0, 2, 4, 7, 9], tense: [0, 1, 3, 6, 7, 10], adventure: [0, 2, 4, 5, 7, 9, 11], dark: [0, 1, 3, 5, 7, 8], happy: [0, 2, 4, 5, 7, 9] }, sc = scales[mood] || scales.calm, root = o.root ?? ({ dark: 45, tense: 50 }[mood] || 57);
    const prog = { calm: [0, 5, 3, 4], tense: [0, 0, 1, 0], adventure: [0, 5, 3, 4], dark: [0, 5, 0, 6], happy: [0, 3, 4, 0] }[mood] || [0, 3, 4, 0];
    const hz = m => 440 * Math.pow(2, (m - 69) / 12); let step = 0; const self = this;
    const note = (m, t, dur, type, peak, bus = 'music') => { const os = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter(); os.type = type; os.frequency.value = hz(m); f.type = 'lowpass'; f.frequency.value = 2200; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); os.connect(f); f.connect(g); g.connect(self.bus[bus]); g.connect(self.reverb); os.start(t); os.stop(t + dur + 0.05); };
    let next = c.currentTime + 0.1;
    const tick = () => { while (next < c.currentTime + 0.3) { const bar = Math.floor(step / 8) % prog.length, deg = prog[bar], chordRoot = root + sc[deg % sc.length];
        if (step % 8 === 0) { for (const iv of [0, 4, 7]) note(chordRoot + iv - 12, next, beat * 8, 'triangle', 0.05); note(chordRoot - 24, next, beat * 4, 'sine', 0.12); }
        if (mood !== 'dark' || step % 2 === 0) if (Math.random() < (mood === 'calm' ? 0.45 : 0.7)) note(root + 12 + sc[Math.floor(Math.random() * sc.length)] + (Math.random() < 0.3 ? 12 : 0), next, beat * (Math.random() < 0.5 ? 1 : 2), mood === 'tense' ? 'sawtooth' : 'sine', 0.05);
        if ((mood === 'adventure' || mood === 'happy' || mood === 'tense') && step % 2 === 0) { const t2 = next; const s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter(); s.buffer = self.noise; f.type = 'highpass'; f.frequency.value = step % 4 === 0 ? 200 : 6000; g.gain.setValueAtTime(step % 4 === 0 ? 0.25 : 0.04, t2); g.gain.exponentialRampToValueAtTime(0.0001, t2 + (step % 4 === 0 ? 0.15 : 0.04)); s.connect(f); f.connect(g); g.connect(self.bus.music); s.start(t2); s.stop(t2 + 0.2); }
        next += beat / 2; step++; }
      self._music = setTimeout(tick, 100); };
    tick(); this.mood = mood;
  }
  stopMusic() { clearTimeout(this._music); this._music = null; }
  /** toca um arquivo de áudio (cache) */
  async file(url, o = {}) { if (!this.ctx) return; let b = this.buffers.get(url); if (!b) { try { const r = await fetch(url); b = await this.ctx.decodeAudioData(await r.arrayBuffer()); this.buffers.set(url, b); } catch (e) { console.warn('[Nexo] não consegui tocar ' + url + ': ' + e.message); return null; } }
    const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = !!o.loop; s.playbackRate.value = o.rate ?? 1; const st = o.start ?? 0, en = o.end ?? b.duration; if (s.loop) { s.loopStart = st; s.loopEnd = en; } s.connect(this._out(o)); s.start(0, st, s.loop ? undefined : Math.max(0.01, en - st)); return s; }
  /** fonte sonora presa a um objeto: { src:'coin'|'arquivo.mp3', object, position, loop, start, end (s), volume, distance (m), rate, autoplay:true, interval (repetir sintetizado) } */
  source(o = {}) { const A = this, S = { ...o, playing: false, node: null, timer: null,
      play() { if (!A.ctx) { S._pending = true; return S; } S.stop(); S.playing = true; const pos = S.object ? S.object.getWorldPosition(new THREE.Vector3()) : S.position;
        if (/\.(mp3|ogg|wav|m4a)$/i.test(S.src || '')) A.file(S.src, { position: pos, volume: S.volume ?? 1, loop: !!S.loop, start: S.start, end: S.end, rate: S.rate, range: S.distance }).then(n => { S.node = n; if (n) n.onended = () => { if (!S.loop) S.playing = false; }; });
        else { const go = () => { if (!S.playing) return; A.play(S.src, { position: S.object ? S.object.getWorldPosition(new THREE.Vector3()) : S.position, volume: S.volume ?? 1, range: S.distance }); if (S.loop || S.interval) S.timer = setTimeout(go, (S.interval ?? 1) * 1000); }; go(); }
        return S; },
      stop() { S.playing = false; clearTimeout(S.timer); if (S.node) { try { S.node.stop(); } catch (e) { } S.node = null; } return S; } };
    if (o.autoplay !== false) { if (A.ctx) S.play(); else S._pending = true; } (A.sources = A.sources || []).push(S); return S; }
  /** chamado pela engine quando o áudio é liberado (primeiro clique) */
  resumePending() { for (const s of this.sources || []) if (s._pending) { s._pending = false; s.play(); } }
  dispose() { this.stopMusic(); for (const k of Object.keys(this.loops)) this.stopAmbience(k); if (this.ctx) this.ctx.close(); this.ctx = null; }
}
