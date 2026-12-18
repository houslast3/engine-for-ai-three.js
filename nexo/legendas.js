/*! Nexo · legendas e falas (pronto para voz).
 *
 *  Para a IA, o essencial:
 *    game.fala(ana, 'Bom dia! Viu o carro azul?')                    // legenda embaixo + animação de fala + voz (se houver)
 *    await game.conversa([[ana, 'Oi, Beto!'], [beto, 'E aí, Ana?']])   // sequência, uma depois da outra (não trava o jogo)
 *    { "type": "character", "params": { "lines": ["Olá!"], "chatter": [["Ana", "Que calor..."], ["Beto", "Nem fala."]] } }
 *
 *  Voz (ainda sem gerador — tudo pronto para ligar um):
 *    1) por fala:          game.fala(ana, 'Olá', { voice: 'vozes/ana_ola.mp3' })
 *    2) por arquivo:       vozes/vozes.json = { "Ana|Olá": "ana_ola.mp3", ... } (o Nexo Studio gera vozes/falas.json com todas as falas para dublar)
 *    3) por gerador:       game.vozes.provider = async (texto, { speaker, lang, entity }) => 'url.mp3' | AudioBuffer | { url, duration }
 *    4) voz do navegador:  game.vozes.tts = true  (speechSynthesis; bom para protótipo)
 *  A legenda dura o tempo da voz; sem voz, calcula pelo tamanho do texto. game.legendas.on = false esconde as legendas.
 */
import { THREE } from './core.js';
import { registerScript, Entity } from './game.js';
/** ana.fala('Oi!') → legenda + voz + animação de fala */
Entity.prototype.fala = function (text, o = {}) { return this.game.fala(this, text, o); };

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLORS = ['#ffd56a', '#8fd3ff', '#ff9db0', '#a6f0a0', '#d0b3ff', '#ffb380', '#7fe3d6'];

export function installLegendas(game) {
  // tempo do JOGO (não do relógio): legendas ficam certas na câmera lenta, na pausa e na gravação de vídeo quadro a quadro
  const wait = secs => new Promise(r => game.after(secs, r));
  const box = document.createElement('div'); box.className = 'nexo-legendas';
  box.style.cssText = 'position:fixed;left:50%;bottom:9%;transform:translateX(-50%);max-width:min(860px,88vw);display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none;z-index:40;font:600 clamp(15px,2.1vw,22px)/1.35 system-ui,sans-serif;text-align:center';
  document.body.appendChild(box);
  const colorOf = new Map(); const colorFor = n => { if (!colorOf.has(n)) colorOf.set(n, COLORS[colorOf.size % COLORS.length]); return colorOf.get(n); };
  const nameOf = w => typeof w === 'string' ? w : w && (w.data && w.data.speakerName || w.name) || '';
  const entOf = w => typeof w === 'string' ? game.find && game.find(w) : w;

  const L = game.legendas = {
    on: true, max: 3, speed: 15 /* caracteres por segundo */, minTime: 1.6, history: [],
    /** mostra uma legenda; devolve o elemento */
    show(speaker, text, dur = null) { if (!L.on) return null; const d = document.createElement('div');
      d.style.cssText = 'background:rgba(8,10,14,.72);color:#fff;padding:6px 14px;border-radius:8px;text-shadow:0 1px 2px #000;opacity:0;transition:opacity .2s';
      d.innerHTML = (speaker ? `<b style="color:${colorFor(speaker)}">${esc(speaker)}:</b> ` : '') + esc(text);
      box.appendChild(d); d.style.opacity = '1'; d.dataset.speaker = speaker || ''; d.dataset.text = text; d.dataset.color = speaker ? colorFor(speaker) : ''; while (box.children.length > L.max) box.firstChild.remove();
      if (dur) game.after(dur, () => L.hide(d)); L.history.push({ speaker, text, t: game.time }); if (L.history.length > 200) L.history.shift(); return d; },
    hide(d) { if (!d || !d.parentNode) return; d.style.opacity = '0'; setTimeout(() => d.remove(), 220); },
    clear() { box.innerHTML = ''; },
    get element() { return box; },
  };

  const V = game.vozes = { provider: null, tts: false, lang: 'pt-BR', folder: 'vozes/', volume: 1, map: null, rate: 1,
    /** lista de todas as falas da cena (para dublar): [{ speaker, text, key }] */
    script() { const out = [], seen = new Set(); const add = (speaker, text) => { const key = speaker + '|' + text; if (!seen.has(key)) { seen.add(key); out.push({ speaker, text, key }); } };
      for (const e of game.entities) { for (const s of e.scripts || []) { const P = s.params || {}; if (P.lines) for (const l of P.lines) add(typeof l === 'string' ? P.name : l.speaker || P.name, typeof l === 'string' ? l : l.text); if (P.chatter) for (const [w, t] of P.chatter) add(w, t); } }
      return out; } };

  /** toca a voz de uma fala; devolve { duration, stop } ou null */
  async function voice(speaker, text, o = {}) {
    const A = game.audio; let src = o.voice || null;
    if (!src && V.map === null) V.map = await fetch(V.folder + 'vozes.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
    if (!src && V.map) { const f = V.map[speaker + '|' + text] || V.map[text]; if (f) src = V.folder + f; }
    if (!src && V.provider) { try { src = await V.provider(text, { speaker, lang: o.lang || V.lang, entity: o.entity || null, emotion: o.emotion }); } catch (e) { console.warn('[Nexo] voz:', e); } }
    if (src) { if (!A.ctx) A.init(); if (!A.ctx) return null; let buf = src && src.getChannelData ? src : null, url = typeof src === 'string' ? src : src && src.url;
      if (!buf && url) { try { buf = await A.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); } catch (e) { console.warn('[Nexo] voz não carregou:', url); return null; } }
      if (!buf) return null; const s = A.ctx.createBufferSource(), g = A.ctx.createGain(); s.buffer = buf; g.gain.value = V.volume * (o.volume ?? 1); s.connect(g);
      // voz posicional quando há personagem: panner simples (a fala vem da boca)
      const ent = o.entity; if (ent && ent.object && A.ctx.createPanner) { const p = A.ctx.createPanner(); p.panningModel = 'HRTF'; p.refDistance = 2; const w = ent.object.getWorldPosition(new THREE.Vector3()); p.positionX.value = w.x; p.positionY.value = w.y + 1.6; p.positionZ.value = w.z; g.connect(p); p.connect(A.bus ? A.bus.sfx : A.master); } else g.connect(A.bus ? A.bus.sfx : A.master);
      s.start(); return { duration: buf.duration, stop: () => { try { s.stop(); } catch (e) { } } }; }
    if (V.tts && globalThis.speechSynthesis) { const u = new SpeechSynthesisUtterance(text); u.lang = o.lang || V.lang; u.rate = V.rate; u.volume = V.volume; speechSynthesis.speak(u);
      return { duration: null, utter: u, stop: () => speechSynthesis.cancel() }; }
    return null;
  }
  L.voice = voice;

  let chain = Promise.resolve();
  /** uma fala: legenda + voz + animação de fala do personagem. Promise resolve quando termina. */
  game.fala = (who, text, o = {}) => { const ent = entOf(who), speaker = o.speaker || nameOf(who);
    const run = async () => { const c = ent && ent.character; if (c) { c.play && c.play('talk', 99); if (o.look !== false && c.lookAt) c.lookAt(game.camera.position); }
      game.emit('fala', { speaker, text, entity: ent || null });
      const v = await voice(speaker, text, { ...o, entity: ent }); const base = Math.max(L.minTime, String(text).length / L.speed);
      const dur = o.duration ?? (v && v.duration ? v.duration + 0.25 : base); const d = L.show(speaker, text);
      await new Promise(r => { if (v && v.utter) { v.utter.onend = () => r(); wait(Math.max(dur, base * 1.6)).then(r); } else wait(dur).then(r); });
      L.hide(d); if (c) { c.play && c.play('idle'); if (o.look !== false && c.lookAt) c.lookAt(null); } };
    if (o.queue === false) return run(); chain = chain.then(run, run); return chain; };
  /** várias falas em sequência: [[quem, texto, opções?], ...] ou [{ speaker|who, text }] */
  game.conversa = async (lines, o = {}) => { for (const l of lines) { const [w, t, lo] = Array.isArray(l) ? l : [l.who || l.speaker, l.text, l]; await game.fala(w, t, { ...o, ...(lo || {}), queue: false }); if (o.gap) await wait(o.gap); } };

  // o diálogo modal (NPC com E) também ganha voz: a voz toca enquanto a caixa de diálogo está aberta
  const ui = game.ui, say0 = ui.say.bind(ui);
  ui.say = (l) => { let v = null; const ent = l.entity || (l.speaker && game.find && game.find(l.speaker)) || null; game.emit('fala', { speaker: l.speaker, text: l.text, entity: ent, modal: true });
    voice(l.speaker || '', l.text, { ...l, entity: ent }).then(x => { v = x; }); return say0(l).then(r => { if (v) v.stop(); return r; }); };
  return L;
}

/** personagens conversando entre si quando o jogador chega perto (só legenda/voz, não trava o jogo).
 *  params.lines = [['Ana', 'Que calor...'], ['Beto', 'Nem fala.']] — nomes de entidades da cena (ou o próprio objeto) */
registerScript('Chatter', { params: { lines: [], radius: 9, every: [10, 18], loop: true },
  start() { this.t = 1 + Math.random() * 2; this.busy = false; this.done = false; },
  update(dt) { if (this.busy || this.done || !this.params.lines.length) return; this.t -= dt; if (this.t > 0) return;
    if (this.distanceToPlayer() > this.params.radius) { this.t = 0.8; return; }
    this.busy = true; const g = this.game, lines = this.params.lines.map(([w, t]) => [g.find(w) || (w === this.entity.name ? this.entity : w), t]);
    g.conversa(lines, { look: false }).then(() => { this.busy = false; const [a, b] = this.params.every; this.t = a + Math.random() * (b - a); if (!this.params.loop) this.done = true; }); } });
