/*! Nexo · som 3D binaural com a ONDA (sons sintetizados em Rust, HRTF própria).
 *
 *  Uma linha para a IA:
 *    porta.som3d('door-creak')                          // toca uma vez, preso ao objeto (segue ele)
 *    fogueira.som3d('fire', { loop: true, radius: 12 }) // ambiente em loop preso ao objeto
 *    game.som3d('explosion', [10, 0, 4])                // toca num ponto do mundo
 *    { "type": "effect", "params": { "effect": "fire" }, "som3d": { "id": "fire", "loop": true, "radius": 12 } }   // no scene.json
 *
 *  De onde vem o som (nessa ordem):
 *    1) sons/<id>.wav|mp3 da pasta do jogo (o Nexo Studio “assa” os sons usados ali — funciona offline e no APK)
 *    2) o Nexo Studio aberto (/onda/render?id=…) — sintetiza na hora, com variações por seed
 *    3) sem nenhum dos dois: cai para o som procedural da Nexo (game.audio.play) com nome parecido
 *
 *  Catálogo (ids): door-creak door-slam door-knock explosion punch glass-shatter bell metal-chain splash drip waterfall
 *  rain beach fire night robot laser footstep ui-click wave-break foam-hiss wind-gust bird-call gull-cry droplet bubbles
 *  hinge-creak wood-thud metal-click bushes bush-pass leaves-walk crowd-chatter cave-drips cave-ambience bats
 */
import { THREE, warn } from './core.js';
import { Entity } from './game.js';
/** entidade.som3d('fire', { loop:true }) → som preso a ela */
Entity.prototype.som3d = function (id, o = {}) { return this.game.sons3d.attach(this, id, o); };
import './vendor/onda/onda-binaural.js';
import './vendor/onda/onda-3d.js';

export const ONDA_SOUNDS = ['door-creak', 'door-slam', 'door-knock', 'explosion', 'punch', 'glass-shatter', 'bell', 'metal-chain', 'splash', 'drip', 'waterfall', 'rain', 'beach', 'fire', 'night', 'robot', 'laser', 'footstep', 'ui-click',
  'wave-break', 'foam-hiss', 'wind-gust', 'bird-call', 'gull-cry', 'droplet', 'bubbles', 'hinge-creak', 'wood-thud', 'metal-click', 'bushes', 'bush-pass', 'leaves-walk', 'crowd-chatter', 'cave-drips', 'cave-ambience', 'bats'];
// som procedural parecido da Nexo (sem Studio e sem arquivo)
const FALLBACK = { 'door-creak': 'door', 'door-slam': 'door', 'door-knock': 'wood', explosion: 'explosion', punch: 'hit', 'glass-shatter': 'glass', bell: 'ding', 'metal-chain': 'metal', splash: 'splash', laser: 'laser', footstep: 'step', 'ui-click': 'click', 'wood-thud': 'thud', 'metal-click': 'click', robot: 'beep' };
const AMB = { rain: 'rain', fire: 'fire', night: 'wind', beach: 'ocean', waterfall: 'ocean', bushes: 'wind', 'wind-gust': 'wind', 'cave-ambience': 'hum', 'cave-drips': 'hum', 'crowd-chatter': 'city' };

export function installSom3d(game) {
  let sp = null, ready = null, local = null; const pending = [];
  game.audio.onda.getStudio = () => game.studioURL; // game.audio.play/ambience também usam a ONDA
  const S = game.sons3d = {
    /** pasta dos sons assados (relativa à página do jogo) e servidor da ONDA (Nexo Studio). null desliga. */
    folder: 'sons/', server: undefined, // undefined = automático (Studio se aberto; nunca dentro do APK) format: 'wav', mode: 'binaural', reverb: 0.16, volume: 1,
    get engine() { return sp; },
    /** lista de ids disponíveis */
    list: () => ONDA_SOUNDS.slice(),
    async init() {
      if (ready) return ready;
      ready = (async () => { const A = game.audio; if (!A.ctx) A.init(); const ctx = A.ctx; if (!ctx || !globalThis.ONDA3D) return null;
        if (S.server === undefined) S.server = game.studioURL ? game.studioURL + '/onda' : (globalThis.NexoNative ? null : '/onda');
        sp = new globalThis.ONDA3D({ audioContext: ctx, server: S.server || 'http://127.0.0.1:0', format: S.format, mode: S.mode, reverb: Number.isFinite(S.reverb) ? S.reverb : 0.25, masterGain: 0.9 * (Number.isFinite(S.volume) ? S.volume : 1), autoUpdate: false });
        await sp.init(); if (sp.master && A.bus && A.bus.sfx) { try { sp.master.disconnect(); sp.master.connect(A.bus.sfx); } catch (e) { } }
        sp.setListener(game.camera);
        // carregamento: arquivo assado → servidor → erro
        const load0 = sp.loadBuffer.bind(sp);
        sp.loadBuffer = async (id, params) => { const key = params ? `${id}|${JSON.stringify(params)}` : id; if (sp.buffers.has(key)) return sp.buffers.get(key);
          if (/^(https?:|data:|blob:|\/|\.)/.test(id)) return load0(id, params);
          if (local === null) local = await fetch((S.folder || 'sons/') + 'sons.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
          const f = local[id] || (local.files && local.files[id]); if (S.folder && f && !params) { const b = await load0(S.folder + f); sp.buffers.set(key, b); return b; }
          if (!S.server) throw new Error('sem servidor ONDA e sem sons/' + id); return load0(id, params); };
        game.updaters.push(dt => sp.update(dt));
        return sp; })();
      return ready;
    },
    /** prende um som a um objeto/entidade/ponto. Devolve um controle { play, stop, setVolume, setPitch, dispose } */
    attach(target, id, o = {}) {
      const obj = target && target.object ? target.object : Array.isArray(target) ? { position: new THREE.Vector3(...target) } : target && target.isVector3 ? { position: target.clone() } : target || game.camera;
      const h = { id, sound: null, dead: false, _o: o,
        play() { if (h.sound) h.sound.play(); else h._play = true; return h; }, stop() { h._play = false; if (h.sound) h.sound.stop(); return h; },
        setVolume(v) { o.volume = v; if (h.sound) h.sound.setVolume(v); return h; }, setPitch(p) { o.pitch = p; if (h.sound) h.sound.setPitch(p); return h; },
        dispose() { h.dead = true; if (h.sound) h.sound.dispose(); } };
      h._play = o.autoplay !== false;
      S.init().then(e => { if (!e || h.dead) return fallback();
        const params = o.seed !== undefined || o.duration !== undefined ? { seed: o.seed, duration: o.duration } : null;
        e.loadBuffer(id, params).then(() => { if (h.dead) return; h.sound = e.attach(obj, id, { loop: !!o.loop, gain: o.gain ?? o.volume ?? 1, refDistance: o.refDistance ?? (o.radius ? o.radius / 6 : 1.5), maxDistance: o.maxDistance ?? o.radius ?? 60, rolloff: o.rolloff, reverb: o.reverb, pitch: o.pitch ?? 1, offset: o.offset, params, onEnd: () => { if (!o.loop && o.disposeOnEnd !== false) h.dispose(); } });
          if (h._play) h.sound.play(); }).catch(err => { warn('som3d "' + id + '": ' + err.message + ' — usando som procedural'); fallback(); }); });
      const fallback = () => { if (h.dead || !h._play) return; const p = obj.position ? (obj.getWorldPosition ? obj.getWorldPosition(new THREE.Vector3()) : obj.position) : null;
        if (o.loop && AMB[id]) game.audio.ambience && game.audio.ambience(AMB[id], o.volume ?? 0.6); else game.audio.play(FALLBACK[id] || 'click', { position: p ? p.toArray() : undefined, volume: o.volume ?? 1 }); };
      game.emit('som3d', { id, target: obj, loop: !!o.loop });
      return h;
    },
    /** pré-carrega ids (evita atraso na 1ª vez) */
    preload(ids) { return S.init().then(e => e && Promise.all(ids.map(id => e.loadBuffer(id).catch(() => null)))); },
  };
  game.som3d = (id, where, o = {}) => S.attach(where ?? game.camera, id, Array.isArray(where) || (where && where.isVector3) ? { loop: false, ...o } : o);
  // destrava o áudio no primeiro gesto (navegadores exigem)
  const unlock = () => { S.init().then(e => e && e.resume && e.resume()); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, unlock, { once: true, capture: true });
  return S;
}
