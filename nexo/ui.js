/*! Nexo · interface: carregamento, tela de início com menu, opções, pausa, HUD (vida, energia, objetivo, inventário,
 *  mira, minimapa, FPS), avisos, prompt de interação, leitor de bilhetes, diálogos com escolhas, vitória/derrota, fade. */

const CSS = `
.nx-root{position:absolute;inset:0;overflow:hidden;font-family:var(--nx-font);color:var(--nx-ink);user-select:none;-webkit-user-select:none}
.nx-root canvas.nx-view{position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none}
.nx-layer{position:absolute;inset:0;pointer-events:none}
.nx-screen{position:absolute;inset:0;display:flex;align-items:center;justify-content:flex-start;padding:clamp(24px,7vw,96px);pointer-events:auto;opacity:0;visibility:hidden;transition:opacity .35s,visibility .35s}
.nx-screen.on{opacity:1;visibility:visible}
.nx-scrim{background:linear-gradient(90deg,rgba(6,8,12,.86) 0%,rgba(6,8,12,.55) 45%,rgba(6,8,12,.08) 100%)}
.nx-solid{background:var(--nx-bg)}
.nx-card{width:min(560px,100%)}
.nx-title{font-family:var(--nx-display);font-weight:400;font-size:clamp(38px,6.4vw,76px);line-height:.98;margin:0 0 12px;letter-spacing:-.015em}
.nx-sub{color:var(--nx-dim);font-size:17px;line-height:1.5;max-width:46ch;margin:0 0 34px}
.nx-menu{display:flex;flex-direction:column;align-items:flex-start;gap:2px}
.nx-btn{all:unset;cursor:pointer;font-family:var(--nx-display);font-size:clamp(20px,2.3vw,26px);padding:7px 0;color:var(--nx-dim);position:relative;transition:color .15s,transform .15s}
.nx-btn::before{content:'';position:absolute;left:-22px;top:50%;width:10px;height:1px;background:var(--nx-accent);transform:scaleX(0);transform-origin:left;transition:transform .2s}
.nx-btn:hover,.nx-btn:focus-visible,.nx-btn.sel{color:var(--nx-ink);transform:translateX(6px)}
.nx-btn:hover::before,.nx-btn:focus-visible::before,.nx-btn.sel::before{transform:scaleX(1)}
.nx-btn[disabled]{opacity:.35;pointer-events:none}
.nx-foot{position:absolute;left:clamp(24px,7vw,96px);bottom:22px;font-size:12px;color:var(--nx-dim);letter-spacing:.04em}
.nx-keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:6px 22px;margin-top:30px;padding-top:16px;border-top:1px solid var(--nx-line);font-size:13px;color:var(--nx-dim)}
.nx-keys{}@media (pointer:coarse){.nx-keys{display:none}}.nx-keys b{color:var(--nx-ink);font-weight:500;display:inline-block;min-width:64px}
kbd.nx-k{font-family:var(--nx-mono);font-size:.82em;padding:1px 6px;border:1px solid var(--nx-line);border-bottom-width:2px;border-radius:4px;color:var(--nx-ink);background:rgba(255,255,255,.04)}
.nx-load{justify-content:center;flex-direction:column;align-items:flex-start}
.nx-bar{height:2px;width:min(420px,70vw);background:var(--nx-line);margin:18px 0 10px}
.nx-bar i{display:block;height:100%;width:0;background:var(--nx-accent);transition:width .25s}
.nx-stage{font-size:12px;color:var(--nx-dim);letter-spacing:.08em;text-transform:uppercase;min-height:16px}
.nx-opts{display:grid;grid-template-columns:minmax(120px,180px) 1fr;gap:14px 22px;align-items:center;margin:8px 0 28px;font-size:15px}
.nx-opts label{color:var(--nx-dim)}
.nx-seg{display:flex;gap:4px}.nx-seg button{all:unset;cursor:pointer;padding:5px 12px;border:1px solid var(--nx-line);border-radius:3px;font-size:13px;color:var(--nx-dim)}
.nx-seg button.on{color:var(--nx-bg);background:var(--nx-accent);border-color:var(--nx-accent)}
.nx-opts input[type=range]{width:min(260px,100%);accent-color:var(--nx-accent)}
.nx-opts input[type=checkbox]{accent-color:var(--nx-accent);width:18px;height:18px}
.nx-hud{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .4s}
.nx-hud.on{opacity:1}
.nx-cross{position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;background:var(--nx-ink);box-shadow:0 0 0 1px rgba(0,0,0,.5);transition:transform .12s}
.nx-cross.hot{transform:scale(2.2);background:var(--nx-accent)}
.nx-stats{position:absolute;left:14px;top:12px;font:11px/1.5 var(--nx-mono);color:var(--nx-dim);text-shadow:0 1px 2px #000}
.nx-obj{position:absolute;right:18px;top:16px;text-align:right;max-width:40ch;font-size:14px;text-shadow:0 1px 3px rgba(0,0,0,.8)}
.nx-obj small{display:block;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--nx-accent);margin-bottom:3px}
.nx-bars{position:absolute;left:18px;bottom:18px;display:flex;flex-direction:column;gap:6px}
.nx-meter{width:200px;height:6px;background:rgba(0,0,0,.45);border:1px solid var(--nx-line)}
.nx-meter i{display:block;height:100%;width:100%;transition:width .2s}
.nx-meter.hp i{background:#d8574a}.nx-meter.st i{background:#e8c25a}
.nx-score{position:absolute;left:50%;top:14px;transform:translateX(-50%);font-family:var(--nx-display);font-size:26px;text-shadow:0 2px 6px rgba(0,0,0,.6)}
.nx-inv{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;gap:6px}
.nx-slot{width:50px;height:50px;border:1px solid var(--nx-line);background:rgba(6,8,12,.55);display:grid;place-items:center;font-size:22px;position:relative}
.nx-slot.sel{border-color:var(--nx-accent)}.nx-slot span{position:absolute;right:3px;bottom:1px;font-size:11px;color:var(--nx-dim)}
.nx-toast{position:absolute;left:50%;bottom:92px;transform:translate(-50%,8px);padding:9px 16px;background:rgba(6,8,12,.78);border:1px solid var(--nx-line);font-size:15px;opacity:0;transition:opacity .25s,transform .25s;max-width:min(70ch,86vw);text-align:center}
.nx-toast.on{opacity:1;transform:translate(-50%,0)}
.nx-prompt{position:absolute;left:50%;top:calc(50% + 34px);transform:translateX(-50%);font-size:15px;opacity:0;transition:opacity .2s;text-shadow:0 1px 3px #000;white-space:nowrap}
.nx-prompt.on{opacity:1}
.nx-reader{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(480px,88vw);padding:34px 36px;background:#efe7d2;color:#2a241c;box-shadow:0 30px 80px rgba(0,0,0,.6);font-family:var(--nx-hand);pointer-events:auto;display:none;rotate:-1deg}
.nx-reader h3{margin:0 0 14px;font-size:22px;font-weight:600}.nx-reader p{margin:0;white-space:pre-wrap;font-size:18px;line-height:1.55}.nx-reader .nx-close{margin-top:22px;font:12px var(--nx-mono);color:#6a6050}
.nx-dlg{position:absolute;left:50%;bottom:28px;transform:translateX(-50%);width:min(760px,92vw);padding:18px 22px;background:rgba(6,8,12,.86);border:1px solid var(--nx-line);pointer-events:auto;display:none}
.nx-dlg .who{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--nx-accent);margin-bottom:6px}
.nx-dlg .txt{font-size:18px;line-height:1.5;min-height:1.5em}
.nx-dlg .ch{display:flex;flex-direction:column;gap:4px;margin-top:12px}
.nx-dlg .ch button{all:unset;cursor:pointer;color:var(--nx-dim);font-size:16px;padding:3px 0}.nx-dlg .ch button:hover,.nx-dlg .ch button.sel{color:var(--nx-ink)}
.nx-dlg .more{position:absolute;right:16px;bottom:10px;font:11px var(--nx-mono);color:var(--nx-dim)}
.nx-fade{position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;transition:opacity .6s}
.nx-mini{position:absolute;right:18px;bottom:18px;border:1px solid var(--nx-line);background:rgba(6,8,12,.5);border-radius:50%}
.nx-touch{position:absolute;inset:0;pointer-events:none;display:none}.nx-touch.on{display:block}
.nx-stick{position:absolute;left:calc(28px + env(safe-area-inset-left,0px));bottom:24px;width:140px;height:140px;background:rgba(6,8,12,.25);touch-action:none;border-radius:50%;border:1px solid var(--nx-line);pointer-events:auto}
.nx-stick i{position:absolute;left:46px;top:46px;width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,.18)}
.nx-tbtn{position:absolute;width:58px;height:58px;border-radius:50%;border:1px solid rgba(255,255,255,.28);display:grid;place-items:center;font:600 12px var(--nx-font);color:#fff;pointer-events:auto;background:rgba(6,8,12,.42);touch-action:none;user-select:none;-webkit-user-select:none}.nx-tbtn.down{background:rgba(255,255,255,.28)}.nx-tbtn.big{width:86px;height:86px;font-size:14px;border-color:rgba(255,200,140,.6)}.nx-tbtn.pill{width:auto;height:38px;padding:0 16px;border-radius:19px}.nx-s-attack{right:calc(24px + env(safe-area-inset-right,0px));bottom:30px}.nx-s-jump{right:calc(132px + env(safe-area-inset-right,0px));bottom:22px}.nx-s-use{right:calc(112px + env(safe-area-inset-right,0px));bottom:112px}.nx-s-reload{right:calc(38px + env(safe-area-inset-right,0px));bottom:140px}.nx-s-alt{right:calc(150px + env(safe-area-inset-right,0px));bottom:180px}.nx-s-bomb{left:calc(30px + env(safe-area-inset-left,0px));bottom:190px}.nx-s-menu1{right:calc(18px + env(safe-area-inset-right,0px));top:14px}.nx-s-menu2{right:calc(130px + env(safe-area-inset-right,0px));top:14px}.nx-s-menu3{right:calc(240px + env(safe-area-inset-right,0px));top:14px}
@media (prefers-reduced-motion:reduce){.nx-screen,.nx-btn,.nx-toast,.nx-fade{transition:none}}
`;
const THEME = { accent: '#ffb057', ink: '#ece7da', dim: '#9a958a', bg: '#07090d', line: 'rgba(236,231,218,.16)', font: '"Inter","Segoe UI",system-ui,sans-serif', display: '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif', mono: 'ui-monospace,Consolas,Menlo,monospace', hand: '"Segoe Print","Bradley Hand","Comic Sans MS",cursive' };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const kbd = k => `<kbd class="nx-k">${esc(k)}</kbd>`;
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };

export class UI {
  constructor(container, o = {}) {
    if (!document.getElementById('nx-css')) { const s = el('style'); s.id = 'nx-css'; s.textContent = CSS; document.head.appendChild(s); }
    const t = { ...THEME, ...(o.theme || {}) };
    this.root = el('div', 'nx-root'); for (const [k, v] of Object.entries(t)) this.root.style.setProperty('--nx-' + k, v);
    if (container === document.body) Object.assign(this.root.style, { position: 'fixed' });
    container.appendChild(this.root);
    this.canvas = el('canvas', 'nx-view'); this.canvas.tabIndex = 0; this.root.appendChild(this.canvas);
    this.hud = el('div', 'nx-hud'); this.root.appendChild(this.hud);
    this.cross = el('div', 'nx-cross'); this.stats = el('div', 'nx-stats'); this.obj = el('div', 'nx-obj'); this.score = el('div', 'nx-score'); this.bars = el('div', 'nx-bars'); this.inv = el('div', 'nx-inv'); this.minimapC = el('canvas', 'nx-mini');
    this.hud.append(this.cross, this.stats, this.obj, this.score, this.bars, this.inv);
    this.toastEl = el('div', 'nx-toast'); this.promptEl = el('div', 'nx-prompt'); this.reader = el('div', 'nx-reader'); this.dlg = el('div', 'nx-dlg'); this.fadeEl = el('div', 'nx-fade');
    this.layer = el('div', 'nx-layer'); this.layer.append(this.toastEl, this.promptEl); this.root.append(this.layer, this.reader, this.dlg);
    this.screens = {}; this.stack = []; this.state = {}; this.o = o; this.handlers = {};
    this.touch = el('div', 'nx-touch'); this.root.appendChild(this.touch); this.root.appendChild(this.fadeEl);
    this._keys = e => this._onKey(e); window.addEventListener('keydown', this._keys, true);
  }
  on(evt, fn) { (this.handlers[evt] = this.handlers[evt] || []).push(fn); return this; }
  emit(evt, d) { for (const fn of this.handlers[evt] || []) fn(d); }
  // ------------------------------------------------------------ telas
  screen(name, cls = 'nx-scrim') { let s = this.screens[name]; if (!s) { s = el('div', 'nx-screen ' + cls); s.dataset.name = name; this.root.insertBefore(s, this.fadeEl); this.screens[name] = s; } return s; }
  show(name) { for (const [k, s] of Object.entries(this.screens)) s.classList.toggle('on', k === name); this.current = name || null; if (name) { const b = this.screens[name].querySelector('.nx-btn:not([disabled]), button'); if (b) setTimeout(() => b.focus({ preventScroll: true }), 30); } this.emit('screen', name); return this; }
  hideScreens() { return this.show(null); }
  get blocking() { return !!this.current || this.reader.style.display === 'block' || this.dlg.style.display === 'block'; }
  loading(pct, text, title) {
    const s = this.screen('loading', 'nx-solid nx-load');
    if (!s.firstChild) s.innerHTML = `<div class="nx-card"><h1 class="nx-title"></h1><div class="nx-bar"><i></i></div><div class="nx-stage"></div></div>`;
    if (title !== undefined) s.querySelector('.nx-title').textContent = title;
    s.querySelector('i').style.width = Math.round(pct * 100) + '%'; s.querySelector('.nx-stage').textContent = text || ''; if (this.current !== 'loading') this.show('loading');
    globalThis.__nexoStage = `${text || 'Carregando'} ${Math.round(pct * 100)}%`;
    try { const N = globalThis.NexoNative; if (N && N.status && pct < 1) N.status(`${text || 'Carregando'}… ${Math.round(pct * 100)}%`, false); } catch (e) { } // APK: espelha na camada nativa
    return this;
  }
  /** menu genérico: { title, subtitle, items:[{ label, action, disabled }], keys:[[tecla, ação]], foot, solid } */
  menu(name, o) {
    const s = this.screen(name, o.solid ? 'nx-solid' : 'nx-scrim'); s.innerHTML = '';
    const card = el('div', 'nx-card'); if (o.title) { const h = el('h1', 'nx-title'); h.innerHTML = o.title; card.appendChild(h); } if (o.subtitle) card.appendChild(el('p', 'nx-sub', esc(o.subtitle)));
    const m = el('div', 'nx-menu'); for (const it of o.items || []) { const b = el('button', 'nx-btn', esc(it.label)); if (it.disabled) b.setAttribute('disabled', ''); b.onclick = () => { this.emit('click'); it.action && it.action(); }; b.onmouseenter = () => this.emit('hover'); m.appendChild(b); } card.appendChild(m);
    if (o.keys && o.keys.length) card.appendChild(el('div', 'nx-keys', o.keys.map(([k, d]) => `<div><b>${esc(k)}</b>${esc(d)}</div>`).join('')));
    if (o.html) card.appendChild(el('div', '', o.html));
    s.appendChild(card); if (o.foot) s.appendChild(el('div', 'nx-foot', esc(o.foot))); return s;
  }
  /** tela de opções ligada a um objeto de configurações; onChange(chave, valor) */
  options(settings, onChange, back) {
    const s = this.screen('options', 'nx-scrim'); s.innerHTML = ''; const card = el('div', 'nx-card'); card.appendChild(el('h1', 'nx-title', 'Opções')); const g = el('div', 'nx-opts');
    const seg = (key, label, opts) => { g.appendChild(el('label', '', label)); const w = el('div', 'nx-seg'); opts.forEach(([v, l]) => { const b = el('button', settings[key] === v ? 'on' : '', esc(l)); b.onclick = () => { settings[key] = v; [...w.children].forEach(c => c.classList.remove('on')); b.classList.add('on'); onChange(key, v); }; w.appendChild(b); }); g.appendChild(w); };
    const range = (key, label, min, max, step) => { g.appendChild(el('label', '', label)); const i = el('input'); Object.assign(i, { type: 'range', min, max, step, value: settings[key] }); i.oninput = () => { settings[key] = +i.value; onChange(key, +i.value); }; g.appendChild(i); };
    const check = (key, label) => { g.appendChild(el('label', '', label)); const i = el('input'); i.type = 'checkbox'; i.checked = !!settings[key]; i.onchange = () => { settings[key] = i.checked; onChange(key, i.checked); }; g.appendChild(i); };
    seg('quality', 'Qualidade', [[0, 'Baixa'], [1, 'Média'], [2, 'Alta']]); range('master', 'Volume geral', 0, 1, 0.05); range('music', 'Música', 0, 1, 0.05); range('sfx', 'Efeitos', 0, 1, 0.05);
    range('sensitivity', 'Sensibilidade', 0.2, 3, 0.05); range('fov', 'Campo de visão', 55, 100, 1); check('invertY', 'Inverter eixo Y'); check('showFps', 'Mostrar FPS'); check('bloom', 'Brilho (bloom)'); check('ao', 'Oclusão de ambiente');
    card.appendChild(g); const m = el('div', 'nx-menu'); const b = el('button', 'nx-btn', 'Voltar'); b.onclick = () => { this.emit('click'); back(); }; m.appendChild(b); card.appendChild(m); s.appendChild(card); this.show('options');
  }
  // ------------------------------------------------------------ HUD
  showHUD(on = true) { this.hud.classList.toggle('on', on); return this; }
  crosshair(on = true, hot = false) { this.cross.style.display = on ? '' : 'none'; this.cross.classList.toggle('hot', hot); return this; }
  setStats(html) { this.stats.innerHTML = html; this.stats.style.display = html ? '' : 'none'; }
  objective(text, label = 'Objetivo') { this.obj.innerHTML = text ? `<small>${esc(label)}</small>${esc(text)}` : ''; return this; }
  setScore(v) { this.score.textContent = v === null || v === undefined ? '' : v; return this; }
  /** barras: { health: 0..1, stamina: 0..1 } (null esconde) */
  meters(o) { for (const [k, cls] of [['health', 'hp'], ['stamina', 'st']]) { if (!(k in o)) continue; let m = this.bars.querySelector('.' + cls); if (o[k] === null) { if (m) m.remove(); continue; } if (!m) { m = el('div', 'nx-meter ' + cls, '<i></i>'); this.bars.appendChild(m); } m.firstChild.style.width = Math.max(0, Math.min(1, o[k])) * 100 + '%'; } return this; }
  /** inventário: [{ icon:'🔑', name, count }], sel = índice */
  inventory(items, sel = -1) { this.inv.innerHTML = ''; (items || []).forEach((it, i) => { const s = el('div', 'nx-slot' + (i === sel ? ' sel' : ''), `${esc(it.icon || '•')}${it.count > 1 ? `<span>${it.count}</span>` : ''}`); s.title = it.name || ''; this.inv.appendChild(s); }); return this; }
  minimap(draw, size = 150) { if (!draw) { this.minimapC.remove(); return; } this.minimapC.width = this.minimapC.height = size; if (!this.minimapC.parentNode) this.hud.appendChild(this.minimapC); const g = this.minimapC.getContext('2d'); g.save(); g.clearRect(0, 0, size, size); g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.clip(); draw(g, size); g.restore(); }
  toast(text, secs = 2.6) { this.toastEl.textContent = text; this.toastEl.classList.add('on'); clearTimeout(this._tt); this._tt = setTimeout(() => this.toastEl.classList.remove('on'), secs * 1000); return this; }
  prompt(html) { if (html === this._lastPrompt) return this; this._lastPrompt = html; this.promptEl.innerHTML = html || ''; this.promptEl.classList.toggle('on', !!html); return this; }
  // ------------------------------------------------------------ leitura e diálogo
  read(o, onClose) { this.reader.innerHTML = `<h3>${esc(o.title || '')}</h3><p>${esc(o.text || '')}</p><div class="nx-close">${kbd('E')} ou ${kbd('Esc')} fecha</div>`; this.reader.style.display = 'block'; this._readClose = () => { this.reader.style.display = 'none'; this._readClose = null; onClose && onClose(); }; this.emit('modal', true); return this; }
  /** diálogo: { speaker, text, choices:[{ text, value }] } → Promise(valor escolhido | true) ; texto aparece letra a letra */
  say(o) {
    return new Promise(res => {
      const d = this.dlg; d.innerHTML = `<div class="who">${esc(o.speaker || '')}</div><div class="txt"></div><div class="ch"></div><div class="more">${o.choices ? '1–' + o.choices.length : kbd('E') + ' continuar'}</div>`; d.style.display = 'block'; this.emit('modal', true);
      const txt = d.querySelector('.txt'), ch = d.querySelector('.ch'), full = String(o.text || ''); let i = 0, done = false;
      const finish = v => { d.style.display = 'none'; this._dlgKey = null; this.emit('modal', false); res(v); };
      const showChoices = () => { done = true; txt.textContent = full; if (o.choices) o.choices.forEach((c, k) => { const b = el('button', '', `${k + 1}. ${esc(c.text)}`); b.onclick = () => finish(c.value ?? k); ch.appendChild(b); }); };
      const tick = () => { if (done) return; i += 2; txt.textContent = full.slice(0, i); if (i >= full.length) showChoices(); else this._ty = setTimeout(tick, 18); }; tick();
      this._dlgKey = e => { if (!done) { clearTimeout(this._ty); showChoices(); return true; } if (o.choices) { const n = parseInt(e.key); if (n >= 1 && n <= o.choices.length) { finish(o.choices[n - 1].value ?? n - 1); return true; } return false; } if (e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Space') { finish(true); return true; } return false; };
      d.onclick = () => { if (!o.choices || !done) this._dlgKey({ code: 'KeyE', key: 'e' }); };
    });
  }
  /** sequência de falas: [{ speaker, text, choices? }] */
  async conversation(lines) { const out = []; for (const l of lines) out.push(await this.say(l)); return out; }
  dialogue(o) { return Array.isArray(o) ? this.conversation(o) : this.say(o); }
  // ------------------------------------------------------------ transições e fim
  fade(to = 1, secs = 0.6) { return new Promise(r => { this.fadeEl.style.transition = `opacity ${secs}s`; this.fadeEl.style.opacity = to; setTimeout(r, secs * 1000); }); }
  end(o) { const s = this.menu('end', { title: o.title || (o.win ? 'Vitória' : 'Fim de jogo'), subtitle: o.text || '', items: o.items || [], solid: false }); this.show('end'); return s; }
  // ------------------------------------------------------------ toque
  touchControls(on, input) {
    this._input = input;
    this.touch.classList.toggle('on', on); if (!on || this.touch.querySelector('.nx-stick')) return;
    const st = el('div', 'nx-stick', '<i></i>'), knob = st.firstChild; this.touch.append(st);
    this.touchButton('Pular', 'jump', 'jump'); this.touchButton('Usar', 'use', 'use');
    let id = null, cx = 0, cy = 0; st.addEventListener('pointerdown', e => { id = e.pointerId; const r = st.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; st.setPointerCapture(id); });
    st.addEventListener('pointermove', e => { if (e.pointerId !== id) return; let dx = (e.clientX - cx) / 55, dy = (e.clientY - cy) / 55; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; } knob.style.transform = `translate(${dx * 40}px,${dy * 40}px)`; input.stick.set(dx, -dy); });
    const up = () => { id = null; knob.style.transform = ''; input.stick.set(0, 0); }; st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  }
  /** botão de toque num lugar fixo da tela: slot = attack(grande) jump use reload alt bomb (círculos) · menu1 menu2 menu3 (pílulas no topo)
   *  segurar = ação pressionada (atirar automático); devolve o elemento */
  touchButton(label, action, slot = 'alt', o = {}) { const I = this._input; if (!I) return null; const old = this.touch.querySelector('.nx-s-' + slot); if (old) old.remove();
    const b = el('div', 'nx-tbtn nx-s-' + slot + (slot === 'attack' ? ' big' : /^menu/.test(slot) ? ' pill' : ''), label);
    const up = () => { b.classList.remove('down'); I.touchHeld && I.touchHeld.delete(action); };
    b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); b.classList.add('down'); b.setPointerCapture && b.setPointerCapture(e.pointerId); I.touchHeld && I.touchHeld.add(action); I.virtual(action); });
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); this.touch.appendChild(b); return b; }
  _onKey(e) {
    if (this._readClose && (e.code === 'KeyE' || e.code === 'Escape')) { e.preventDefault(); e.stopPropagation(); this._readClose(); this.emit('modal', false); return; }
    if (this._dlgKey && this._dlgKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (this.current && this.current !== 'loading') {
      const btns = [...this.screens[this.current].querySelectorAll('.nx-btn:not([disabled])')]; if (!btns.length) return; let i = btns.indexOf(document.activeElement);
      if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); this.emit('hover'); }
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); this.emit('hover'); }
    }
  }
  dispose() { window.removeEventListener('keydown', this._keys, true); this.root.remove(); }
}
