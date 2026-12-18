/*! Nexo · ANIMAÇÃO para IA: keyframes de qualquer propriedade, camadas, drivers, restrições, CENAS cinemáticas
 *  (câmera + atores + eventos) e GRAVAÇÃO de vídeo MP4 renderizado pelo próprio motor, quadro a quadro.
 *
 *  1) CLIPE (keyframes / F-curves) — caminhos "id.propriedade"; rotação em GRAUS; cores em '#hex'
 *     game.anim.play({ duration: 4, loop: false,            // loop: true | 'pingpong'
 *       tracks: { 'porta.rotation.y': [[0, 0], [1.2, 95, 'outBack']],
 *                 'caixa.position':   [[0, [0,1,0]], [2, [3,1,0]], [4, [3,3,2]]],      // padrão 'spline' (curva suave por todos os pontos)
 *                 'lampada.light.intensity': [[0, 0], [0.1, 8, 'step'], [3, 2]],
 *                 'ana.pose.upperArm_R': [[0, [0,0,0]], [1, [0,0,-120]]],            // osso do personagem (graus)
 *                 'camera.fov': [[0, 70], [3, 40]], 'env.time': [[0, 18], [10, 20.5]] },
 *       events: [[2, { sound: 'door-creak', position: 'porta' }]] })   → { stop(), done: Promise, time }
 *     interpolação por chave: 'spline' (padrão) · 'linear' · 'smooth' · 'step' · 'bezier' (+ out/in) · qualquer easing (inOutCubic, outBack…)
 *     game.anim.define('abrir', clipe) · game.anim.play('abrir', { target: entidade })   (caminhos sem id usam o alvo: 'rotation.y')
 *     camadas: play(c, { weight: 0.5, blend: 'add' | 'replace', speed: 2, at: 1.5 })
 *  2) DRIVER:   game.anim.driver('helice.rotation.z', t => t * 720) · driver('luz.light.intensity', { from: 'alavanca.rotation.x', scale: 0.1 })
 *               driver('boia.position.y', { sine: { amp: 0.2, freq: 0.5, offset: 0.1 } })
 *  3) RESTRIÇÃO: game.anim.constrain('torreta', { lookAt: 'jogador' }) · constrain('drone', { follow: 'carro', offset: [0,3,-2], smooth: 4 })
 *               constrain('bola', { floor: 0 }) · constrain('porta', { limit: { 'rotation.y': [0, 100] } })   → { remove() }
 *  4) CENA (cutscene) — tudo com "at" em segundos; também em scene.json: "cenas": { "intro": {...} } → game.cena('intro')
 *     await game.cena({ duration: 14, letterbox: true, skippable: true,
 *       camera: [ { at: 0, position: [0,3,10], target: 'ana', fov: 50 },              // câmera passa SUAVE entre as chaves
 *                 { at: 4, position: { of: 'ana', offset: [1.2,1.6,2] }, target: { of: 'ana', offset: [0,1.6,0] } },
 *                 { at: 7, cut: true, orbit: { target: 'casa', radius: 12, height: 4, from: 0, to: 120 } }, // corte seco + órbita
 *                 { at: 11, follow: 'carro', offset: [0, 2.5, -7], handheld: 0.4 } ],     // câmera presa no carro, "na mão"
 *       actors: { ana: [ { at: 0, walk: [[2,0,0], [4,0,3]] }, { at: 3, play: 'wave' }, { at: 4, say: 'Oi, Beto!' },
 *                        { at: 5, lookAt: 'beto' }, { at: 6, run: [6,0,8] }, { at: 9, pose: { upperArm_R: [0,0,-90] } } ],
 *                 carro: [ { at: 10, move: [[0,0,0], [20,0,0], [40,0,10]], dur: 5 } ] },
 *       events: [ { at: 0, fade: 'in', dur: 1.5 }, { at: 1, title: 'Capítulo 1', sub: 'A fuga', dur: 3 },
 *                 { at: 6, sound: 'explosion', position: [10,0,0] }, { at: 6, explode: [10,0,0], radius: 6 }, { at: 6, shake: 0.8 },
 *                 { at: 8, time: 19.5 }, { at: 9, clip: 'abrir', target: 'porta' }, { at: 13, fade: 'out', dur: 1 } ] })
 *     eventos: sound fx explode fade flash shake title letterbox slowmo look grade time rain spawn destroy set emit call clip
 *  5) VÍDEO — renderiza no motor com tempo fixo (liso mesmo em PC lento) e gera MP4 H.264 (WebCodecs, sem servidor):
 *     const blob = await game.gravar({ cena: 'intro', fps: 30, width: 1920, height: 1080, file: 'intro.mp4' })
 *     game.gravar({ duration: 10 })  (grava o jogo como está) · URL ?gravar=intro baixa o vídeo · URL ?cena=intro só toca
 *     Linha de comando: node ferramentas/gravar-video.mjs projetos/meu-jogo intro saida.mp4 --fps 30 --size 1920x1080
 *     O vídeo inclui faixas de cinema, fade, flash, títulos e legendas (compostos no quadro). Sem áudio (por enquanto).
 */
import { THREE, clamp, clamp01, lerp, deg, ease, warn } from './core.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const isArr = Array.isArray;
const COLOR_KEYS = /(^|\.)(color|emissive|specular|sheenColor|attenuationColor|background|fogColor)$/i;

// ---------------------------------------------------------------------------------------------- curvas
/** normaliza chaves: [t, v, interp?, extra?] ou { t|at|time, v|value, ease|interp, out, in } → { t, v:number[], i, out, in } */
function normKeys(keys, toNums) {
  return (keys || []).map(k => isArr(k) ? { t: +k[0], raw: k[1], i: k[2] || null, out: k[3] && k[3].out, in: k[3] && k[3].in } : { t: +(k.t ?? k.at ?? k.time ?? 0), raw: k.v ?? k.value, i: k.ease || k.interp || null, out: k.out, in: k.in })
    .sort((a, b) => a.t - b.t).map(k => ({ ...k, v: toNums(k.raw) }));
}
function toNums(v) {
  if (typeof v === 'number') return [v]; if (typeof v === 'boolean') return [v ? 1 : 0];
  if (typeof v === 'string') { const c = new THREE.Color(v); return [c.r, c.g, c.b]; }
  if (isArr(v)) return v.map(Number); if (v && v.isVector3) return [v.x, v.y, v.z]; if (v && v.isColor) return [v.r, v.g, v.b];
  return [0];
}
const cr = (p0, p1, p2, p3, u) => { const u2 = u * u, u3 = u2 * u; return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3); };
/** avalia a curva no tempo t → number[] */
export function evalKeys(K, t, loop) {
  const n = K.length; if (!n) return [0]; if (n === 1) return K[0].v.slice();
  const t0 = K[0].t, t1 = K[n - 1].t, span = Math.max(1e-6, t1 - t0);
  if (loop === 'pingpong') { const c = ((t - t0) % (2 * span) + 2 * span) % (2 * span); t = t0 + (c <= span ? c : 2 * span - c); }
  else if (loop) t = t0 + (((t - t0) % span) + span) % span;
  if (t <= t0) return K[0].v.slice(); if (t >= t1) return K[n - 1].v.slice();
  let i = 0; while (i < n - 2 && t > K[i + 1].t) i++;
  const a = K[i], b = K[i + 1], u = clamp01((t - a.t) / Math.max(1e-6, b.t - a.t)), mode = a.i || 'spline', out = [];
  for (let j = 0; j < a.v.length; j++) {
    const p1 = a.v[j], p2 = b.v[j] ?? p1;
    if (mode === 'step' || mode === 'constant') out.push(p1);
    else if (mode === 'linear') out.push(p1 + (p2 - p1) * u);
    else if (mode === 'smooth') out.push(p1 + (p2 - p1) * u * u * (3 - 2 * u));
    else if (mode === 'bezier') { const h1 = p1 + (a.out ? toNums(a.out)[j] ?? 0 : (p2 - p1) / 3), h2 = p2 + (b.in ? toNums(b.in)[j] ?? 0 : (p1 - p2) / 3), w = 1 - u; out.push(w * w * w * p1 + 3 * w * w * u * h1 + 3 * w * u * u * h2 + u * u * u * p2); }
    else if (mode === 'spline') { const p0 = (K[i - 1] || a).v[j] ?? p1, p3 = (K[i + 2] || b).v[j] ?? p2; out.push(cr(p0, p1, p2, p3, u)); }
    else { const e = ease[mode] || ease.linear; out.push(p1 + (p2 - p1) * e(u)); }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- alvos ("id.caminho")
function entityOf(game, ref) { if (!ref) return null; if (typeof ref !== 'string') return ref.object ? ref : null; return game.find(ref) || null; }
function objectOf(game, ref) { if (!ref) return null; if (ref.isObject3D) return ref; if (ref === 'camera') return game.camera; const e = entityOf(game, ref); return e ? e.object : null; }
/** posição de mundo de: [x,y,z] | 'id' | entidade | { of, offset, local } (personagem: altura dos olhos opcional) */
export function pointOf(game, ref, eyes = false) {
  if (ref == null) return null; if (isArr(ref)) return V3(...ref); if (ref.isVector3) return ref.clone();
  if (typeof ref === 'object' && !ref.object && !ref.isObject3D && ref.of !== undefined) {
    const o = objectOf(game, ref.of); if (!o) return null; const p = o.getWorldPosition(V3()), off = V3(...(ref.offset || [0, 0, 0]));
    if (ref.local !== false && ref.offset) off.applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())); return p.add(off); }
  const o = objectOf(game, ref); if (!o) return null; const p = o.getWorldPosition(V3()); const e = entityOf(game, ref);
  if (eyes && e && e.character) p.y += (e.character.height || 1.7) * 0.93; return p;
}
/** resolve "id.prop.sub" → { get(): number[], set(number[]) }; target = entidade padrão (caminho sem id) */
export function bind(game, path, target = null) {
  const parts = String(path).split('.'); let ent = null, root = null;
  if (parts[0] === 'camera') { root = game.camera; parts.shift(); }
  else if (parts[0] === 'env') { parts.shift(); const prop = parts.join('.');
    if (prop === 'time') return { get: () => [game.env.time], set: v => game.env.setTime(v[0], !game.recording) }; // gravando vídeo: céu exato em cada quadro
    return generic(game.env, parts, false); }
  else if (parts[0] === 'game') { parts.shift(); return generic(game, parts, false); }
  else { const e = parts.length > 1 ? entityOf(game, parts[0]) : null; if (e) { ent = e; parts.shift(); } else if (target) ent = entityOf(game, target); if (!ent) { warn(`anim: alvo não encontrado em "${path}"`); return null; } root = ent.object; }
  const head = parts[0], rest = parts.slice(1);
  if (head === 'position' && !rest.length && ent) return { get: () => toNums(ent.object.position), set: v => ent.setPosition(v[0], v[1], v[2]) };
  if (head === 'rotation') { const R = root.rotation; if (!rest.length) return { get: () => [R.x / deg(1), R.y / deg(1), R.z / deg(1)], set: v => { R.set(deg(v[0]), deg(v[1]), deg(v[2])); ent && ent.syncColliders(); } };
    const ax = rest[0]; return { get: () => [R[ax] / deg(1)], set: v => { R[ax] = deg(v[0]); ent && ent.syncColliders(); } }; }
  if (head === 'scale' && !rest.length) return { get: () => toNums(root.scale), set: v => v.length === 1 ? root.scale.setScalar(v[0]) : root.scale.set(v[0], v[1], v[2]) };
  if (head === 'pose') { const c = ent && ent.character; if (!c) { warn(`anim: "${path}" precisa de um personagem`); return null; } const bone = rest[0];
    return { get: () => { const e = (c.extra || {})[bone]; return e ? [e.x / deg(1), e.y / deg(1), e.z / deg(1)] : [0, 0, 0]; }, set: v => { c.extra = c.extra || {}; c.extra[bone] = new THREE.Euler(deg(v[0]), deg(v[1] ?? 0), deg(v[2] ?? 0), 'XYZ'); } }; }
  if (head === 'visible') return { get: () => [root.visible ? 1 : 0], set: v => root.visible = v[0] >= 0.5 };
  if (head === 'material' || head === 'opacity') { const mats = []; root.traverse(o => { if (o.isMesh && o.material && !o.userData.animMatShared) { o.material = (isArr(o.material) ? o.material : [o.material]).map(m => m.clone())[0]; mats.push(o.material); } });
    if (!mats.length) return null; const p = head === 'opacity' ? ['opacity'] : rest; if (p[0] === 'opacity') mats.forEach(m => m.transparent = true);
    const b = mats.map(m => generic(m, p, true)); return { get: () => b[0].get(), set: v => b.forEach(x => x.set(v)) }; }
  if (head === 'light') { let L = null; root.traverse(o => { if (!L && o.isLight) L = o; }); if (!L && ent && ent.light) L = ent.light; if (!L) { warn(`anim: "${path}" não tem luz`); return null; } return generic(L, rest, true); }
  return generic(root, parts, true);
}
function generic(obj, parts, isObj) {
  let o = obj; for (let i = 0; i < parts.length - 1; i++) { o = o && o[parts[i]]; } const k = parts[parts.length - 1]; if (!o || !(k in o)) { warn(`anim: propriedade "${parts.join('.')}" não existe`); return null; }
  const after = () => { if (obj.isPerspectiveCamera) obj.updateProjectionMatrix(); };
  return { get: () => toNums(o[k]), set: v => { const cur = o[k]; if (cur && cur.isColor) cur.setRGB(v[0], v[1], v[2]); else if (cur && cur.isVector3) cur.set(v[0], v[1], v[2]); else if (cur && cur.isEuler) cur.set(deg(v[0]), deg(v[1]), deg(v[2])); else if (typeof cur === 'boolean') o[k] = v[0] >= 0.5; else o[k] = v[0]; after(); } };
}

// ---------------------------------------------------------------------------------------------- clipes, camadas, drivers, restrições
class Clip {
  constructor(spec = {}) {
    this.name = spec.name || ''; this.loop = spec.loop ?? false; this.tracks = [];
    for (const [path, keys] of Object.entries(spec.tracks || {})) this.tracks.push({ path, keys: normKeys(keys, toNums) });
    this.events = (spec.events || []).map(e => isArr(e) ? { at: e[0], ...e[1] } : e).sort((a, b) => a.at - b.at);
    this.duration = spec.duration ?? Math.max(0, ...this.tracks.map(t => t.keys.length ? t.keys[t.keys.length - 1].t : 0), ...this.events.map(e => e.at));
  }
}
class Anim {
  constructor(game) { this.game = game; this.clips = new Map(); this.playing = []; this.drivers = []; this.constraints = []; this.time = 0; }
  /** guarda um clipe com nome (para reusar em cenas: { clip: 'nome' }) */
  define(name, spec) { const c = spec instanceof Clip ? spec : new Clip({ name, ...spec }); this.clips.set(name, c); return c; }
  clip(spec) { return spec instanceof Clip ? spec : typeof spec === 'string' ? this.clips.get(spec) : new Clip(spec); }
  /** toca um clipe → { stop(), pause(on), time, done } */
  play(spec, o = {}) {
    const c = this.clip(spec); if (!c) { warn(`anim: clipe "${spec}" não existe. Definidos: ${[...this.clips.keys()].join(', ')}`); return null; }
    const binds = c.tracks.map(tr => { const b = bind(this.game, tr.path, o.target); return b && { ...tr, b, base: b.get() }; }).filter(Boolean);
    let res; const h = { clip: c, time: o.at ?? 0, speed: o.speed ?? 1, weight: o.weight ?? 1, blend: o.blend || 'replace', loop: o.loop ?? c.loop, paused: false, ev: 0, binds,
      done: new Promise(r => res = r), stop: () => { h.dead = true; res(h); }, pause: (on = true) => { h.paused = on; } };
    h._res = res; h.target = o.target; this.playing.push(h); this._apply(h); return h;
  }
  /** valor = função(tempo, game) | { from: 'caminho', scale, offset, min, max } | { sine: { amp, freq, phase, offset } } */
  driver(path, src, o = {}) { const b = bind(this.game, path, o.target); if (!b) return null; const d = { b, src, from: src && src.from ? bind(this.game, src.from, o.target) : null, t: 0, remove: () => { d.dead = true; } }; this.drivers.push(d); return d; }
  /** restrições: { lookAt, follow, offset, smooth, floor, limit: { 'rotation.y': [min,max] } } */
  constrain(ref, o) { const e = entityOf(this.game, ref), obj = e ? e.object : objectOf(this.game, ref); if (!obj) { warn(`anim: constrain sem alvo "${ref}"`); return null; }
    const c = { e, obj, o, remove: () => { c.dead = true; }, limits: Object.entries(o.limit || {}).map(([p, r]) => ({ b: bind(this.game, p, e || ref), r })) }; this.constraints.push(c); return c; }
  stopAll() { for (const h of this.playing) h.stop(); this.playing = []; }
  _apply(h) {
    const t = h.time, c = h.clip;
    for (const tr of h.binds) { const v = evalKeys(tr.keys, t, h.loop); let out = v;
      if (h.blend === 'add') out = v.map((x, i) => (tr.base[i] ?? 0) + x * h.weight);
      else if (h.weight < 1) { const cur = tr.b.get(); out = v.map((x, i) => lerp(cur[i] ?? x, x, h.weight)); }
      tr.b.set(out); }
    // eventos do clipe (uma vez cada; no loop reinicia)
    while (h.ev < c.events.length && c.events[h.ev].at <= t) runEvent(this.game, c.events[h.ev++], { target: h.target });
  }
  update(dt) {
    this.time += dt;
    for (const h of this.playing) { if (h.dead || h.paused) continue; h.time += dt * h.speed;
      if (h.loop && c_dur(h) > 0 && h.time >= c_dur(h)) { if (h.loop !== 'pingpong') { h.time %= c_dur(h); h.ev = 0; } }
      this._apply(h); if (!h.loop && h.time >= h.clip.duration) { h.dead = true; h._res(h); } }
    this.playing = this.playing.filter(h => !h.dead);
    for (const d of this.drivers) { if (d.dead) continue; d.t += dt; const s = d.src; let v;
      if (typeof s === 'function') v = s(this.time, this.game); else if (d.from) { const x = d.from.get()[0]; v = x * (s.scale ?? 1) + (s.offset ?? 0); if (s.min !== undefined) v = Math.max(s.min, v); if (s.max !== undefined) v = Math.min(s.max, v); }
      else if (s && s.sine) { const q = s.sine; v = Math.sin(this.time * (q.freq ?? 1) * Math.PI * 2 + (q.phase ?? 0)) * (q.amp ?? 1) + (q.offset ?? 0); }
      if (v !== undefined) d.b.set(toNums(v)); }
    this.drivers = this.drivers.filter(d => !d.dead);
    for (const c of this.constraints) { if (c.dead) continue; const o = c.o, obj = c.obj, k = o.smooth ? 1 - Math.exp(-o.smooth * dt) : 1;
      if (o.follow) { const p = pointOf(this.game, { of: o.follow, offset: o.offset || [0, 0, 0], local: o.local }); if (p) { obj.position.lerp(p, k); if (c.e && c.e.ctrl) c.e.ctrl.position.copy(obj.position); } }
      if (o.lookAt) { const p = pointOf(this.game, o.lookAt, true); if (p) { if (c.e && c.e.character && !o.full) { const yaw = Math.atan2(p.x - obj.position.x, p.z - obj.position.z); let d = yaw - obj.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); obj.rotation.y += d * k; c.e.character.lookAt(p); } else { const q0 = obj.quaternion.clone(); obj.lookAt(p); if (!obj.isCamera && o.forward !== '-z') obj.rotateY(0); obj.quaternion.slerp(q0, 1 - k); } } }
      if (o.floor !== undefined && obj.position.y < o.floor) obj.position.y = o.floor;
      for (const L of c.limits) if (L.b) L.b.set(L.b.get().map(x => clamp(x, L.r[0], L.r[1]))); }
    this.constraints = this.constraints.filter(c => !c.dead);
  }
}
const c_dur = h => h.clip.duration;

// ---------------------------------------------------------------------------------------------- eventos (clipes e cenas)
function runEvent(game, ev, ctx = {}) {
  try {
    const P = r => pointOf(game, r);
    if (ev.sound) game.audio.play(ev.sound, { volume: ev.volume ?? 1, position: ev.position ? P(ev.position) : undefined, pitch: ev.pitch });
    if (ev.music) game.audio.music(ev.music);
    if (ev.fx) game.fx.burst(ev.fx, (P(ev.position) || game.camera.position).toArray(), { scale: ev.scale ?? 1 });
    if (ev.explode) game.explode(P(ev.explode), { radius: ev.radius ?? 5, damage: ev.damage ?? 120, force: ev.force ?? 12 });
    if (ev.fade !== undefined) { const L = game.cam.layers; // 'in' = do preto para a cena · 'out' = escurece · '#cor' = fade para a cor · null = clareia
      if (ev.fade === 'in') { const c = ev.color || 'black'; L.fade.style.background = c === 'black' ? '#000' : c === 'white' ? '#fff' : c; L.fade.style.opacity = '1'; game.cam.fade(null, ev.dur ?? 1); }
      else game.cam.fade(ev.fade === 'out' || ev.fade === true ? (ev.color || 'black') : ev.fade || null, ev.dur ?? 1); }
    if (ev.flash) game.cam.flash(typeof ev.flash === 'string' ? ev.flash : '#fff', ev.dur ?? 0.3);
    if (ev.shake) game.shake(ev.shake, { duration: ev.dur, vibrate: false });
    if (ev.letterbox !== undefined) game.cam.letterbox(!!ev.letterbox);
    if (ev.slowmo) game.cam.slowmo(ev.slowmo, ev.dur ?? 1);
    if (ev.look !== undefined) game.look(ev.look);
    if (ev.grade) game.grade(ev.grade);
    if (ev.time !== undefined) { if (ev.dur) game.anim.play({ tracks: { 'env.time': [[0, game.env.time, 'smooth'], [ev.dur, ev.time]] } }); else game.setTime(ev.time); }
    if (ev.rain !== undefined) game.fx.setRain(ev.rain);
    if (ev.title !== undefined) game.anim.title(ev.title, ev.sub, ev.dur ?? 3);
    if (ev.say) game.fala(ev.who || null, ev.say, { queue: false, duration: ev.dur });
    if (ev.spawn) game.spawn(ev.spawn);
    if (ev.destroy) { const e = game.find(ev.destroy); if (e) e.destroy(); }
    if (ev.set) for (const [p, v] of Object.entries(ev.set)) { const b = bind(game, p); if (b) b.set(toNums(v)); }
    if (ev.clip) game.anim.play(ev.clip, { target: ev.target || ctx.target, speed: ev.speed, loop: ev.loop });
    if (ev.emit) game.emit(ev.emit, ev.data || {});
    if (typeof ev.call === 'function') ev.call(game);
  } catch (e) { console.error('[Nexo] evento de animação falhou:', ev, e); }
}

// ---------------------------------------------------------------------------------------------- cena (cutscene)
class Cena {
  constructor(game, spec) {
    this.game = game; this.spec = spec; this.t = 0; this.ev = 0; this.done = false;
    this.events = (spec.events || []).slice().sort((a, b) => a.at - b.at);
    this.shots = (spec.camera ? (isArr(spec.camera) ? spec.camera : [spec.camera]) : []).slice().sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    this.actors = Object.entries(spec.actors || {}).map(([id, tasks]) => ({ id, e: game.find(id), tasks: tasks.slice().sort((a, b) => (a.at ?? 0) - (b.at ?? 0)), i: 0, cur: null }));
    for (const a of this.actors) if (!a.e) warn(`cena: ator "${a.id}" não existe na cena`);
    this.duration = spec.duration ?? Math.max(1, ...this.events.map(e => (e.at ?? 0) + (e.dur ?? 0)), ...this.shots.map(s => s.at ?? 0), ...this.actors.flatMap(a => a.tasks.map(k => (k.at ?? 0) + (k.dur ?? 0))));
    this.promise = new Promise(r => this._res = r);
  }
  start() {
    const g = this.game, s = this.spec; g.cinema = this; this.prevFov = g.camera.fov;
    if (s.letterbox !== false) g.cam.letterbox(true); if (s.hud !== true) g.ui.showHUD && g.ui.showHUD(false);
    const pc = g.player.character; if (s.hidePlayer !== false && pc) { this.playerVis = pc.root.visible; pc.root.visible = false; }
    for (const a of this.actors) if (a.e) { a.prevSelf = a.e.selfMove; a.e.selfMove = true; }
    if (s.skippable !== false && !g.recording) { const b = this.skipBtn = document.createElement('button'); b.textContent = 'Pular ▸'; b.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:60;padding:8px 14px;border-radius:8px;border:1px solid #fff4;background:#000a;color:#fff;font:600 14px system-ui;cursor:pointer'; b.onclick = () => this.skip(); document.body.appendChild(b); }
    this.update(0); return this.promise;
  }
  skip() { if (this.done) return; for (; this.ev < this.events.length; this.ev++) { const e = this.events[this.ev]; if (e.essential) runEvent(this.game, e); } for (const a of this.actors) for (const k of a.tasks) if (a.e && (k.teleport || k.walk || k.run || k.move)) this._finishMove(a, k); this.end(true); }
  end(skipped = false) {
    if (this.done) return; this.done = true; const g = this.game, s = this.spec; if (g.cinema === this) g.cinema = null;
    if (s.letterbox !== false) g.cam.letterbox(false); g.ui.showHUD && g.state === 'playing' && g.ui.showHUD(true); g.camera.fov = this.prevFov; g.camera.updateProjectionMatrix();
    for (const a of this.actors) if (a.e) { a.e.selfMove = a.prevSelf; if (a.e.character) a.e.character.speed = 0; }
    const pc = g.player.character; if (pc && this.playerVis !== undefined) pc.root.visible = this.playerVis;
    if (this.skipBtn) this.skipBtn.remove(); if (skipped) g.cam.fade(null, 0.3);
    g.emit('cenaFim', { cena: this, skipped }); this._res({ skipped });
  }
  update(dt) {
    if (this.done) return; const g = this.game; this.t += dt; const t = this.t;
    if (this.skipBtn && g.input.pressed('pause')) return this.skip();
    while (this.ev < this.events.length && (this.events[this.ev].at ?? 0) <= t) runEvent(g, this.events[this.ev++]);
    for (const a of this.actors) this._actor(a, dt);
    this._camera(dt);
    if (t >= this.duration) this.end(false);
  }
  // ------------------------------------------------ atores
  _actor(a, dt) {
    const g = this.game, e = a.e; if (!e) return;
    while (a.i < a.tasks.length && (a.tasks[a.i].at ?? 0) <= this.t) { const k = a.tasks[a.i++]; this._startTask(a, k); }
    const m = a.cur; const c = e.character;
    if (m) {
      if (m.spline) { m.el += dt; const u = clamp01(m.el / m.dur), v = evalKeys(m.keys, u * m.dur, false), p = V3(v[0], v[1], v[2]); const d = p.clone().sub(e.object.position); e.setPosition(p.x, p.y, p.z); if (m.face !== false && d.lengthSq() > 1e-6) e.object.rotation.y = Math.atan2(d.x, d.z); if (u >= 1) a.cur = null; }
      else { const tgt = m.pts[m.k]; const d = V3(tgt[0] - e.object.position.x, 0, tgt[2] - e.object.position.z), dist = d.length();
        if (dist < 0.22) { m.k++; if (m.k >= m.pts.length) { a.cur = null; if (c) c.speed = 0; e.move(null, dt); } }
        else { d.normalize(); const yaw = Math.atan2(d.x, d.z); let dy = yaw - e.object.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.object.rotation.y += dy * (1 - Math.exp(-10 * dt));
          const sp = Math.min(m.speed, dist / Math.max(dt, 1e-3)); e.move(d.multiplyScalar(sp), dt); if (!e.ctrl) e.object.position.y = tgt[1] ?? e.object.position.y; if (c) c.speed = sp; } }
    } else if (c && c.speed > 0.01 && !m) { c.speed *= Math.exp(-8 * dt); e.move(null, dt); }
    if (a.turn) { let dy = a.turn - e.object.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.object.rotation.y += dy * (1 - Math.exp(-8 * dt)); if (Math.abs(dy) < 0.01) a.turn = null; }
  }
  _startTask(a, k) {
    const g = this.game, e = a.e, c = e.character;
    if (k.teleport) { e.setPosition(...k.teleport); if (k.yaw !== undefined) e.object.rotation.y = deg(k.yaw); }
    const path = k.walk || k.run; if (path) { const pts = isArr(path[0]) ? path : [path]; a.cur = { pts, k: 0, speed: k.speed ?? (k.run ? 4.2 : 1.45) }; }
    if (k.move) { const pts = isArr(k.move[0]) ? k.move : [e.object.position.toArray(), k.move]; const full = pts.length && k.from !== false && pts[0] && V3(...pts[0]).distanceTo(e.object.position) > 0.05 ? [e.object.position.toArray(), ...pts] : pts; const dur = k.dur ?? 2;
      a.cur = { spline: true, el: 0, dur, face: k.face, keys: normKeys(full.map((p, i) => [i / Math.max(1, full.length - 1) * dur, p, k.ease || 'spline']), toNums) }; }
    if (k.stop) { a.cur = null; if (c) c.speed = 0; }
    if (k.play && c) c.play(k.play, k.dur);
    if (k.say) g.fala(e, k.say, { queue: false, duration: k.dur, voice: k.voice });
    if (k.lookAt !== undefined && c) c.lookAt(k.lookAt ? pointOf(g, k.lookAt, true) : null);
    if (k.face !== undefined && !k.move) { const p = typeof k.face === 'number' ? null : pointOf(g, k.face); a.turn = p ? Math.atan2(p.x - e.object.position.x, p.z - e.object.position.z) : deg(k.face); }
    if (k.pose && c) c.pose(k.pose);
    if (k.clip) g.anim.play(k.clip, { target: e, speed: k.speed, loop: k.loop });
    if (k.hide) e.object.visible = false; if (k.show) e.object.visible = true;
    if (k.zombie !== undefined && c) c.style = k.zombie ? 'zombie' : null;
    runEvent(g, { ...k, play: undefined, say: undefined, clip: undefined, time: k.time, position: k.position ?? e });
  }
  _finishMove(a, k) { const e = a.e, p = k.teleport || (k.walk || k.run || (isArr(k.move && k.move[0]) ? k.move : k.move && [k.move])); if (!p) return; const last = isArr(p[0]) ? p[p.length - 1] : p; e.setPosition(...last); }
  // ------------------------------------------------ câmera
  _camera(dt) {
    const g = this.game, S = this.shots; if (!S.length) return; const t = this.t, cam = g.camera;
    let i = 0; while (i < S.length - 1 && (S[i + 1].at ?? 0) <= t) i++;
    const k = S[i], next = S[i + 1] && !S[i + 1].cut ? S[i + 1] : null, t0 = k.at ?? 0, t1 = next ? next.at : Infinity, u = next ? clamp01((t - t0) / Math.max(1e-6, t1 - t0)) : 0;
    // começo do trecho contínuo (para spline com vizinhos)
    const posOf = (s, uu = 0) => { if (s.orbit) { const o = s.orbit, c = pointOf(g, o.target) || V3(), a = deg(lerp(o.from ?? 0, o.to ?? 90, s === k ? (Number.isFinite(t1) ? u : clamp01((t - t0) / (o.dur || 8))) : uu)); return c.add(V3(Math.sin(a) * (o.radius ?? 8), o.height ?? 3, Math.cos(a) * (o.radius ?? 8))); }
      if (s.follow) return pointOf(g, { of: s.follow, offset: s.offset || [0, 2.5, -6] }); return pointOf(g, s.position) || cam.position.clone(); };
    const tgtOf = s => { if (s.target !== undefined) return pointOf(g, s.target, true); if (s.orbit) return pointOf(g, s.orbit.target, true); if (s.follow) return pointOf(g, s.lookAt ?? s.follow, true); return null; };
    let pos, tgt, fov = k.fov ?? cam.fov, roll = k.roll ?? 0;
    if (next && !k.orbit && !next.orbit) {
      const prev = i > 0 && !k.cut ? S[i - 1] : k, after = S[i + 2] && !S[i + 2].cut ? S[i + 2] : next, mode = k.ease || 'spline';
      const P = [posOf(prev), posOf(k), posOf(next), posOf(after)].map(v => v.toArray()), T = [tgtOf(prev), tgtOf(k), tgtOf(next), tgtOf(after)];
      const uu = mode === 'spline' ? u : (ease[mode] || ease.inOutQuad)(u), sp = mode === 'spline';
      pos = V3(...[0, 1, 2].map(j => sp ? cr(P[0][j], P[1][j], P[2][j], P[3][j], uu) : lerp(P[1][j], P[2][j], uu)));
      if (T[1] && T[2]) { const A = T.map((v, j) => (v || T[j === 0 ? 1 : 2]).toArray()); tgt = V3(...[0, 1, 2].map(j => sp ? cr(A[0][j], A[1][j], A[2][j], A[3][j], uu) : lerp(A[1][j], A[2][j], uu))); } else tgt = T[1] || T[2];
      fov = lerp(k.fov ?? cam.fov, next.fov ?? k.fov ?? cam.fov, sp ? uu * uu * (3 - 2 * uu) : uu); roll = lerp(k.roll ?? 0, next.roll ?? 0, uu);
    } else { pos = posOf(k); tgt = tgtOf(k); }
    if (k.handheld || this.spec.handheld) { const h = (k.handheld ?? this.spec.handheld) * 0.06, q = this.t; pos.x += (Math.sin(q * 1.3) + Math.sin(q * 2.9) * 0.5) * h; pos.y += (Math.sin(q * 1.7 + 1) + Math.sin(q * 3.7) * 0.4) * h * 0.7; }
    cam.position.copy(pos); if (tgt) cam.lookAt(tgt); if (roll) cam.rotateZ(deg(roll));
    if (Math.abs(cam.fov - fov) > 1e-3) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }
}

// ---------------------------------------------------------------------------------------------- títulos (DOM + composição no vídeo)
function installTitles(game, A) {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;z-index:45;color:#fff;text-align:center;text-shadow:0 2px 12px #000';
  document.body.appendChild(box); A.titles = [];
  A.title = (text, sub = '', dur = 3) => { const T = { text: String(text), sub: sub ? String(sub) : '', t: 0, dur, el: document.createElement('div') };
    T.el.innerHTML = `<div style="font:700 clamp(26px,5vw,64px)/1.1 Georgia,serif;letter-spacing:.04em"></div><div style="font:400 clamp(14px,2vw,22px)/1.4 system-ui;opacity:.85;margin-top:8px"></div>`;
    T.el.children[0].textContent = T.text; T.el.children[1].textContent = T.sub; box.appendChild(T.el); A.titles.push(T); return T; };
  game.on('update', ({ dt }) => { for (const T of A.titles) { T.t += dt; const a = Math.min(clamp01(T.t / 0.6), clamp01((T.dur - T.t) / 0.6)); T.a = a; T.el.style.opacity = String(a); if (T.t >= T.dur) T.el.remove(); } A.titles = A.titles.filter(T => T.t < T.dur); });
}

// ---------------------------------------------------------------------------------------------- MP4 (H.264) sem dependências
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], u16 = n => [(n >>> 8) & 255, n & 255], str = s => [...s].map(c => c.charCodeAt(0));
function box(type, ...parts) { let n = 8; for (const p of parts) n += p.length; const out = new Uint8Array(n); out.set(u32(n), 0); out.set(str(type), 4); let o = 8; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
const full = (v, f) => [v, (f >>> 16) & 255, (f >>> 8) & 255, f & 255];
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].flatMap(u32);
/** samples: [{ data: Uint8Array, key: bool }] · desc = avcC (decoderConfig.description) */
export function muxMP4(samples, { width, height, fps, desc }) {
  const ts = Math.round(fps * 1000), delta = 1000, n = samples.length, dur = n * delta;
  const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
  let mdatSize = 8; for (const s of samples) mdatSize += s.data.length;
  const offsets = []; let off = ftyp.length + 8; for (const s of samples) { offsets.push(off); off += s.data.length; }
  const avc1 = box('avc1', new Array(6).fill(0), u16(1), u16(0), u16(0), new Array(12).fill(0), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), new Array(32).fill(0), u16(0x18), u16(0xffff), box('avcC', new Uint8Array(desc)));
  const keys = samples.map((s, i) => s.key ? i + 1 : 0).filter(Boolean);
  const stbl = box('stbl', box('stsd', full(0, 0), u32(1), avc1), box('stts', full(0, 0), u32(1), u32(n), u32(delta)), box('stss', full(0, 0), u32(keys.length), keys.flatMap(u32)),
    box('stsc', full(0, 0), u32(1), u32(1), u32(1), u32(1)), box('stsz', full(0, 0), u32(0), u32(n), samples.flatMap(s => u32(s.data.length))), box('stco', full(0, 0), u32(n), offsets.flatMap(u32)));
  const minf = box('minf', box('vmhd', full(0, 1), u16(0), u16(0), u16(0), u16(0)), box('dinf', box('dref', full(0, 0), u32(1), box('url ', full(0, 1)))), stbl);
  const mdia = box('mdia', box('mdhd', full(0, 0), u32(0), u32(0), u32(ts), u32(dur), u16(0x55c4), u16(0)), box('hdlr', full(0, 0), u32(0), str('vide'), new Array(12).fill(0), str('NexoVideo'), [0]), minf);
  const trak = box('trak', box('tkhd', full(0, 3), u32(0), u32(0), u32(1), u32(0), u32(dur), new Array(8).fill(0), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)), mdia);
  const moov = box('moov', box('mvhd', full(0, 0), u32(0), u32(0), u32(ts), u32(dur), u32(0x00010000), u16(0x0100), new Array(10).fill(0), MATRIX, new Array(24).fill(0), u32(2)), trak);
  return new Blob([ftyp, new Uint8Array([...u32(mdatSize), ...str('mdat')]), ...samples.map(s => s.data), moov], { type: 'video/mp4' });
}

// ---------------------------------------------------------------------------------------------- gravação
async function pickCodec(w, h, bitrate, fps) {
  for (const codec of ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f']) {
    const cfg = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'realtime', hardwareAcceleration: 'no-preference' };
    try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return cfg; } catch (e) { }
  }
  return null;
}
function compose(game, ctx, src, w, h) {
  ctx.drawImage(src, 0, 0, w, h);
  const L = game.cam && game.cam.layers; const px = (el, axis) => { const v = el.style.height || '0'; return v.endsWith('vh') ? parseFloat(v) / 100 * h : parseFloat(v) || 0; };
  if (L) {
    const bt = px(L.top), bb = px(L.bottom); ctx.fillStyle = '#000'; if (bt) ctx.fillRect(0, 0, w, bt); if (bb) ctx.fillRect(0, h - bb, w, bb);
    for (const el of [L.fade, L.flash]) { const a = +el.style.opacity || 0; if (a > 0.001) { ctx.globalAlpha = Math.min(1, a); ctx.fillStyle = el.style.background || el.style.backgroundColor || '#000'; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; } }
  }
  const A = game.anim; for (const T of A.titles || []) { if (!(T.a > 0)) continue; ctx.globalAlpha = T.a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.shadowColor = '#000'; ctx.shadowBlur = h * 0.012; ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(h * 0.075)}px Georgia, serif`; ctx.fillText(T.text, w / 2, h * 0.47); if (T.sub) { ctx.font = `400 ${Math.round(h * 0.03)}px system-ui, sans-serif`; ctx.fillText(T.sub, w / 2, h * 0.47 + h * 0.07); } ctx.globalAlpha = 1; ctx.shadowBlur = 0; }
  const box = game.legendas && game.legendas.element; if (box && game.legendas.on) { const items = [...box.children].filter(d => d.dataset.text && d.style.opacity !== '0'); const fs = Math.round(h * 0.034); let y = h * 0.91;
    ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (const d of items.reverse()) { const sp = d.dataset.speaker ? d.dataset.speaker + ': ' : '', tx = d.dataset.text, wSp = ctx.measureText(sp).width, wT = ctx.measureText(tx).width, tw = wSp + wT, x = (w - tw) / 2, bh = fs * 1.6;
      ctx.fillStyle = 'rgba(8,10,14,.72)'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - fs * 0.6, y - bh / 2, tw + fs * 1.2, bh, fs * 0.3) : ctx.rect(x - fs * 0.6, y - bh / 2, tw + fs * 1.2, bh); ctx.fill();
      ctx.fillStyle = d.dataset.color || '#fff'; ctx.fillText(sp, x, y); ctx.fillStyle = '#fff'; ctx.fillText(tx, x + wSp, y); y -= bh + fs * 0.3; } }
}
/** grava → Promise<Blob>. o: { cena, duration, fps=30, width=1280, height=720, bitrate, file, download=true, onProgress(k, frame, total) } */
async function record(game, o = {}) {
  if (!globalThis.VideoEncoder) throw new Error('Este navegador não tem WebCodecs (VideoEncoder). Use Chrome ou Edge atualizados.');
  if (game.recording) throw new Error('já está gravando');
  const fps = o.fps ?? 30, W = (o.width ?? 1280) & ~1, H = (o.height ?? 720) & ~1, bitrate = o.bitrate ?? Math.round(W * H * fps * 0.12);
  const cfg = await pickCodec(W, H, bitrate, fps); if (!cfg) throw new Error(`H.264 ${W}x${H} não suportado por este navegador`);
  const r = game.renderer, cam = game.camera, oldPR = r.getPixelRatio(), oldScale = game.timeScale; const samples = []; let desc = null, err = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => { const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); samples.push({ data: d, key: chunk.type === 'key' }); const D = meta && meta.decoderConfig && meta.decoderConfig.description; if (D) desc = ArrayBuffer.isView(D) ? new Uint8Array(D.buffer, D.byteOffset, D.byteLength).slice() : new Uint8Array(D).slice(); }, error: e => { err = e; } });
  enc.configure(cfg);
  // trava o laço em tempo real e assume o relógio
  game.recording = { fps, frame: 0 }; r.setAnimationLoop(null); if (game.ro) game.ro.disconnect(); r.setPixelRatio(1); r.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix(); game._fixedDt = 1 / fps;
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H }); const ctx = cv.getContext('2d');
  let cena = null; if (o.cena) { cena = game.cena(o.cena, { record: true }); }
  const total = Math.max(1, Math.round((o.duration ?? (cena ? game.cinemaDuration : 5)) * fps) + (cena ? Math.round(fps * 0.2) : 0));
  try {
    if (game.state !== 'playing') game.play();
    for (let i = 0; i < total; i++) {
      game.recording.frame = i; game._tick();
      compose(game, ctx, r.domElement, W, H);
      const vf = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) }); enc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
      if (err) throw err; while (enc.encodeQueueSize > 4) await new Promise(res => setTimeout(res, 2));
      if (i % 5 === 0) { o.onProgress && o.onProgress(i / total, i, total); game.emit('gravando', { k: i / total, frame: i, total }); await new Promise(res => setTimeout(res, 0)); }
    }
    await enc.flush(); if (err) throw err; enc.close();
  } finally {
    game._fixedDt = null; game.recording = null; r.setPixelRatio(oldPR); game.timeScale = oldScale; if (game.ro) game.ro.observe(game.ui.root); game.resize(); game.last = performance.now(); r.setAnimationLoop(() => game._tick());
  }
  if (!desc) throw new Error('o codificador não devolveu a configuração H.264 (avcC)');
  const blob = muxMP4(samples, { width: W, height: H, fps, desc });
  if (o.download !== false) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.file || 'nexo-video.mp4'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000); }
  game.emit('gravado', { blob, frames: total, fps, width: W, height: H }); return blob;
}

// ---------------------------------------------------------------------------------------------- instalação
export function installAnima(game) {
  const A = game.anim = new Anim(game); installTitles(game, A);
  game.cinema = null; game.cinemaDuration = 0;
  game.on('update', ({ dt }) => { A.update(dt); if (game.cinema) game.cinema.update(dt); });
  /** toca uma cena: objeto ou nome em scene.json "cenas" → Promise<{ skipped }> */
  game.cena = (spec, o = {}) => {
    if (typeof spec === 'string') { const s = (game.spec.cenas || {})[spec]; if (!s) { warn(`cena "${spec}" não existe. Em scene.json: ${Object.keys(game.spec.cenas || {}).join(', ') || '(nenhuma)'}`); return Promise.resolve({ skipped: true }); } spec = s; }
    for (const [n, c] of Object.entries(spec.clips || {})) A.define(n, c);
    if (game.cinema) game.cinema.end(true); const c = new Cena(game, { ...spec, skippable: o.record ? false : spec.skippable }); game.cinemaDuration = c.duration;
    if (game.state !== 'playing' && !o.record) { game.ui.hideScreens(); game.play(); }
    return c.start();
  };
  game.gravar = o => record(game, o);
  for (const [n, c] of Object.entries((game.spec && game.spec.clips) || {})) A.define(n, c);
  // URL: ?cena=intro toca ao abrir · ?gravar=intro grava e baixa (&fps=30&w=1920&h=1080) · ?gravar=10 grava 10 s do jogo
  game.on('ready', () => { const q = new URLSearchParams(location.search), rec = q.get('gravar'), ce = q.get('cena') || (game.spec && game.spec.cenaInicial);
    if (rec || ce) game.cinemaMode = true; // projeto de animação: sem pausa por perder o mouse, sem menu
    if (rec) { game.ui.hideScreens(); game.play(); const n = Number(rec); game.after(0.05, () => record(game, { cena: Number.isFinite(n) ? null : rec, duration: Number.isFinite(n) ? n : undefined, fps: +(q.get('fps') || 30), width: +(q.get('w') || 1280), height: +(q.get('h') || 720), file: (Number.isFinite(n) ? 'jogo' : rec) + '.mp4', download: q.get('baixar') !== '0' })
      .then(b => { globalThis.__nexoVideo = b; }).catch(e => { console.error('[Nexo] gravação falhou:', e); globalThis.__nexoVideoErro = String(e && e.message || e); })); }
    else if (ce) game.cena(ce).then(() => { if (game.spec.cenaFim !== 'parar') game.cinemaMode = false; }); });
  return A;
}
export { Clip, Cena };
