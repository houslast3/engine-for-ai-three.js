/*! Nexo 1.0 — engine 3D para jogos no navegador, pensada para ser escrita por IA.
 *  import { Nexo } from './nexo/nexo.js';  const game = await Nexo.create({ title: 'Meu jogo', scene: 'cena.json' });
 *  Guia completo: NEXO.md (cole no prompt da IA). Three.js r180 · WebGPU com alternativa WebGL2. */
import { THREE, TSL, VERSION, PI, TAU, deg, clamp, clamp01, lerp, Emitter, warn, WARNINGS, rng, reseed, deepMerge, isObj, uid, damp, DETAIL } from './core.js';
import * as Core from './core.js';
import { texture, registerTexture, textureNames, setTextureQuality, textTexture } from './textures.js';
import { material, registerMaterial, materialNames, glowMaterial, PRESETS as MATERIALS, updateAnimated, animatedTexture, registerAnimatedTexture, animatedNames } from './materials.js';
import * as Geo from './geometry.js';
import * as Builder from './builder.js';
import { PREFABS, registerPrefab, prefabNames } from './props.js';
import * as Complex from './complex.js';
import { ROOM_TYPES, FURNISH } from './complex.js';
import { Character, randomCharacter, jointPoints, SKIN_TONES, HAIR_COLORS } from './character.js';
import { Physics } from './physics.js';
import { Input, Script, SCRIPTS, registerScript, Entity, StateMachine, Timeline, Inventory, Quests, Save, NavGrid } from './game.js';
import { Player } from './controllers.js';
import { createRenderer, Environment, LightPool, Post, TIME_PRESETS } from './render.js';
import { FX, EMITTERS } from './fx.js';
import { Audio } from './audio.js';
import { UI, kbd } from './ui.js';
import { spawn, validateScene, preloadScripts, TYPES, applyTransform } from './scene.js';
import { F, D, P, S, Shape, setForgeGame, noise3, fbm3 } from './forge.js';
import { G, Rig } from './generators.js';
import { installDynamics, Group } from './dynamics.js';
import { installHands, installWorld } from './drive.js';
import { Agua } from './agua.js';
import { installCameraFx, CONFIG_DEFAULTS, LOOK_NAMES } from './camfx.js';
import { Design, design, V } from './variants.js';
import { installDeform } from './deform.js';
import { installSom3d, ONDA_SOUNDS } from './som3d.js';
import { installLegendas } from './legendas.js';
import { installScan, scanToScene } from './scan.js';
import { installRobo, runRobo } from './robo.js';
import { installBake } from './bake.js'; // bake: luz assada experimental
import { installLive } from './live.js';
import { registerObjectType } from './scene.js';
import { Model, registerModifier, MODIFIERS } from './forge.js';
import { Cloth } from './cloth.js';
import { Grass } from './nature.js';
import { SPRITES } from './fx.js';
import { Device, autoQuality } from './device.js';
import { Net } from './net.js';
import { installLobby } from './lobby.js';
import { installCombat } from './combat.js';
import { installDestruct } from './destruct.js';
import { installAnima } from './anima.js';
// tipo de cena "biome": o módulo (e a BIOMA vendorizada) só é baixado se a cena usar, e um erro nele nunca derruba a engine
registerObjectType('biome', (game, s) => { const group = new THREE.Group(); group.name = s.name || 'bioma';
  game._pending.push(import('./biome.js').then(m => m.fillBiome(game, s, group)).catch(e => warn('bioma "' + (s.name || s.id) + '" não carregou: ' + e.message)));
  return { object: group, collider: 'none' }; });

const SPEC_KEYS = new Set(['id', 'name', 'type', 'position', 'rotation', 'scale', 'material', 'collider', 'physics', 'scripts', 'tags', 'children', 'visible', 'castShadow', 'receiveShadow', 'cull', 'interact', 'build']);
/** separa chaves de objeto das de parâmetros: add.box({ size, position, material }) → { type, position, material, params:{ size } } */
function toSpec(type, o = {}) {
  const s = { type, params: { ...(o.params || {}) } };
  for (const [k, v] of Object.entries(o)) { if (k === 'params') continue; if (SPEC_KEYS.has(k)) s[k] = v; else s.params[k] = v; }
  if (!s.position && (s.params.x !== undefined || s.params.z !== undefined)) { s.position = [s.params.x || 0, s.params.y || 0, s.params.z || 0]; delete s.params.x; delete s.params.z; delete s.params.y; }
  if (s.params.rot !== undefined && !s.rotation) { s.rotation = [0, s.params.rot, 0]; delete s.params.rot; }
  return s;
}
const DEFAULTS = {
  title: 'Nexo', subtitle: '', seed: 1, quality: null,
  environment: { time: 15.5, clouds: 0.4 }, post: {},
  player: { mode: 'fps', position: [0, 0, 8], yaw: 0 },
  ui: { menu: true, hud: { crosshair: true, health: false, stamina: false, minimap: false, fps: false } },
  audio: {}, objects: [],
};
const SETTINGS_KEY = 'nexo:settings';

export class Game extends Emitter {
  constructor(opts = {}) {
    super(); this.opts = opts; this.entities = []; this.byId = new Map(); this.characters = []; this.mixers = []; this._pending = []; this.state = 'loading'; this.score = 0; this.vars = {}; this.time = 0; this.frame = 0;
    this.stateData = { collected: new Set() }; this.state_ = this.stateData;
    const self = this;
    // ---- API de criação: game.add.box({...}), game.add.prefab('tree', {...}), game.build.room({...})
    const mk = type => (o = {}) => self.spawn(toSpec(type, o));
    this.add = { box: mk('box'), sphere: mk('sphere'), cylinder: mk('cylinder'), cone: mk('cone'), capsule: mk('capsule'), plane: mk('plane'), torus: mk('torus'),
      prefab: (name, o = {}) => self.spawn(toSpec('prefab', { ...o, params: { ...(o.params || {}), prefab: name } })), character: mk('character'), light: mk('light'), effect: (kind, o = {}) => self.spawn(toSpec('effect', { ...o, effect: kind })),
      terrain: mk('terrain'), water: mk('water'), sign: mk('sign'), note: mk('note'), trigger: mk('trigger'), model: (url, o = {}) => self.spawn(toSpec('model', { ...o, url })), empty: mk('empty'),
      /** malha pronta (geometria + material) como entidade */
      mesh: (geometry, mat, o = {}) => { const m = new THREE.Mesh(geometry, typeof mat === 'string' || !mat ? material(mat || 'default', { vc: false }) : mat); m.castShadow = m.receiveShadow = true; return self.wrap(m, o); },
      /** grupo de instâncias (milhares de cópias baratas): add.instances('rock', [{position, rotation, scale, color}], { material }) */
      instances: (geoOrPrefab, items, o = {}) => { let geo = geoOrPrefab, mat = o.material || 'default'; if (typeof geoOrPrefab === 'string') { const k = new Geo.Kit(), P = PREFABS[geoOrPrefab]; P.build(k, { ...P.params, ...(o.params || {}) }, rng(1)); const grp = k.build(); const ms = []; grp.traverse(x => x.isMesh && ms.push(x)); const g2 = new THREE.Group(); for (const m of ms) g2.add(Geo.instanced(m.geometry, m.material, items)); return self.wrap(g2, { name: geoOrPrefab + ' ×' + items.length, collider: 'none', ...o }); } return self.wrap(Geo.instanced(geo, mat, items), { collider: 'none', ...o }); },
    };
    const bk = type => (o = {}) => self.spawn(toSpec(type, o));
    this.build = { wall: bk('wall'), walls: bk('walls'), room: bk('room'), building: bk('building'), house: (o = {}) => bk('building')({ floors: 1, roof: 'gable', ...o }), roof: bk('roof'), stairs: bk('stairs'), slab: bk('slab'),
      /** objeto composto livre: build.kit(k => { k.box('wood', 1, 1, 1, 0, 0.5, 0); }, { position }) */
      kit: (fn, o = {}) => self.spawn({ ...toSpec('kit', o), build: fn }), snap: Builder.snap, layout: Builder.layout,
      facility: bk('facility'), road: bk('road'), fence: bk('fenceRect'), scatter: bk('scatter') };
  }
  // ===================================================================================== inicialização
  async init() {
    const o = this.opts; let sceneSpec = {};
    if (typeof o.scene === 'string') { const r = await fetch(o.scene, { cache: 'no-store' }); if (!r.ok) throw new Error(`[Nexo] não consegui ler a cena "${o.scene}" (${r.status})`); sceneSpec = await r.json(); this.sceneUrl = o.scene; }
    else if (isObj(o.scene)) sceneSpec = o.scene;
    const top = { ...o }; delete top.scene; delete top.build; delete top.container;
    const spec = this.spec = deepMerge(deepMerge(DEFAULTS, sceneSpec), top);
    if (typeof spec.environment.time === 'string') spec.environment.time = TIME_PRESETS[spec.environment.time] ?? 15;
    if (o.time !== undefined) spec.environment.time = typeof o.time === 'string' ? TIME_PRESETS[o.time] ?? 15 : o.time;
    const v = validateScene(spec); if (!v.ok) { const e = new Error('[Nexo] cena inválida:\n- ' + v.errors.join('\n- ')); e.errors = v.errors; throw e; } v.warnings.forEach(warn);
    reseed(spec.seed ?? 1); this.rng = rng(spec.seed ?? 1);
    this.settings = { quality: typeof spec.quality === 'number' ? spec.quality : autoQuality().level, master: 0.8, music: 0.5, sfx: 1, sensitivity: 1, fov: 72, invertY: false, showFps: !!(spec.ui.hud && spec.ui.hud.fps), bloom: spec.post.bloom !== false, ao: spec.post.ao !== false };
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) { }
    if (spec.quality !== null && spec.quality !== undefined && o.quality !== undefined) this.settings.quality = o.quality;
    setTextureQuality(this.settings.quality); DETAIL.geo = this.settings.quality <= 0 ? 0.5 : 1; this.quality = this.quality || { grass: [0.4, 0.75, 1][Math.max(0, Math.min(2, this.settings.quality))] }; // densidade da grama por qualidade
    // ---- UI + renderer
    const ui = this.ui = new UI(o.container || document.body, { theme: spec.ui.theme });
    ui.loading(0.03, 'Preparando o renderizador', spec.title);
    const renderer = this.renderer = await createRenderer(ui.canvas, { webgl: o.webgl ?? new URLSearchParams(location.search).has('webgl'), webgpu: o.webgpu, toneMapping: spec.post.toneMapping });
    if (this.settings.quality > 1 && (!renderer.isGPU || ((renderer.gpuLimits || {}).maxSampledTexturesPerShaderStage || 16) < 24)) this.settings.quality = 1; // WebGL/aparelhos com poucas texturas por shader
    if (renderer.domElement !== ui.canvas) ui.canvas = renderer.domElement;
    this.backend = renderer.isGPU ? 'WebGPU' : 'WebGL2';
    const scene = this.scene = new THREE.Scene(); const cam = this.camera = new THREE.PerspectiveCamera(this.settings.fov, 1, 0.05, 1500); cam.rotation.order = 'YXZ'; scene.add(cam);
    ui.loading(0.1, 'Céu, sol e atmosfera');
    await Core.nextFrame();
    this.env = new Environment(scene, renderer, { ...spec.environment, quality: this.settings.quality });
    this.lights = new LightPool(scene, { points: [3, 8, 12][this.settings.quality], spots: [2, 4, 5][this.settings.quality], pointShadows: Math.min(1, this.settings.quality), spotShadows: [0, 2, 2][this.settings.quality] /* limite de 16 samplers por shader no WebGPU */ });
    this.physics = new Physics(spec.physics || {}); this.fx = new FX(scene, this.lights); this.audio = new Audio(); this.input = new Input(ui.canvas, { bindings: spec.bindings });
    this.timeline = new Timeline(); setForgeGame(this); this.device = new Device(this); this.net = new Net(this); this.cloths = []; this.grasses = []; this.updaters = []; this.cameraFx = []; installDynamics(this); installDeform(this); installCameraFx(this); this.agua = new Agua(this); installWorld(this); installHands(this); installSom3d(this); installLegendas(this); installScan(this); installRobo(this); installBake(this); installLive(this); this.inventory = new Inventory(); this.quests = new Quests(); this.nav = new NavGrid(this.physics); installLobby(this); installCombat(this); installDestruct(this); installAnima(this);
    if (spec.environment.rain) this.fx.setRain(spec.environment.rain); if (spec.environment.snow) this.fx.setSnow(spec.environment.snow); if (spec.environment.wind) this.fx.wind.set(spec.environment.wind[0], 0, spec.environment.wind[1] ?? 0);
    this.input.sensitivity = this.settings.sensitivity; this.input.invertY = this.settings.invertY;
    this.player = new Player(this, spec.player);
    // ---- mundo
    ui.loading(0.22, 'Texturas e scripts');
    this.scriptBase = o.scripts || (this.sceneUrl ? new URL('scripts/', new URL(this.sceneUrl, location.href)).href : './scripts/');
    await preloadScripts(spec, this.scriptBase);
    await Core.nextFrame();
    ui.loading(0.35, 'Construindo o mundo');
    const objs = spec.objects || []; for (let i = 0; i < objs.length; i++) { this.spawn(objs[i]); if (i % 12 === 11) { ui.loading(0.35 + 0.35 * i / objs.length, 'Construindo o mundo'); await Core.nextFrame(); } }
    if (o.build) { ui.loading(0.72, 'Montando a cena'); await o.build(this); }
    await Promise.all(this._pending); this._pending = [];
    for (const q of spec.quests || []) this.quests.add(q);
    if (this.spawnPoint && !(spec.player && spec.player.position && sceneSpec.player && sceneSpec.player.position)) this.player.teleport(this.spawnPoint.position, this.spawnPoint.yaw);
    if (spec.nav) this.nav.build(spec.nav === true ? {} : spec.nav);
    // ---- luz assada (bake, experimental): se existir scripts/bake-luz.json, aplica e (modo leve) desliga custos em tempo real
    ui.loading(0.78, 'Luz assada');
    try { if (this.bake && await this.bake.carregar() && this.bake.leve) { const op = this.bake.opcoes || {}; if (op.ao === false) this.settings.ao = false; if (op.sombras === false) { renderer.shadowMap.enabled = false; if (this.env && this.env.sun) this.env.sun.castShadow = false; for (const l of [...this.lights.points, ...this.lights.spots]) l.castShadow = false; } } } catch (e) { warn('luz assada: ' + (e.message || e)); }
    try { this.agua.montarPocas(); } catch (e) { console.warn('[Nexo] poças:', e); }
    // ---- pós-processamento
    ui.loading(0.8, 'Compilando shaders');
    this.post = new Post(renderer, scene, cam);
    if (this.settings.quality >= 1 && spec.post.enabled !== false) { try { await this.post.init({ ...spec.post, bloom: this.settings.bloom, ao: this.settings.ao, ssr: (this.bake && this.bake.ativo && this.bake.leve && this.bake.opcoes && this.bake.opcoes.ssr === false) ? false : (spec.post.ssr ?? (this.settings.quality >= 2 && renderer.isGPU)) }); } catch (e) { warn('pós-processamento indisponível: ' + e.message); this.post.ok = false; } }
    this._resize = () => this.resize(); this.ro = new ResizeObserver(this._resize); this.ro.observe(ui.root); this.pixelScale = 1; this.resize();
    this.player.update(0, false); this.env.follow(this.player.position); this.lights.update(0, cam.position);
    this.ready = true; for (const e of this.entities) for (const s of e.scripts) e._start(s);
    this._bindUI(); this._liveLink();
    if (!/[?&]nowarm/.test(location.search)) { ui.loading(0.9, 'Preparando shaders'); await Core.nextFrame(); await this._warmup(); }
    ui.loading(1, 'Pronto');
    this.last = performance.now(); renderer.setAnimationLoop(() => this._tick());
    if (spec.ui.menu === false) { ui.hideScreens(); this.play(); } else this.mainMenu();
    // "multiplayer": true | "sala" | { room, name, avatar } na cena → entra na sala sozinho (o robô usa a própria sala)
    const mp = this.spec && this.spec.multiplayer; if (mp && !mp.lobby && !/[?&]robo-cliente/.test(location.search)) { try { this.multiplayer(mp === true ? {} : mp); } catch (e) { warn('multiplayer: ' + e.message); } }
    this.emit('ready', this); if (o.onReady) o.onReady(this);
    return this;
  }
  // ===================================================================================== entidades
  spawn(spec) { const e = spawn(this, spec); if (e && this.ready) { for (const s of e.scripts) e._start(s); this._postDirty = true; } return e; }
  /** embrulha um Object3D qualquer como entidade (com colisor automático) */
  wrap(object, o = {}) { const e = new Entity(this, object, { name: o.name || object.name, type: o.type || 'mesh', tags: o.tags }); applyTransform(object, o); (o.parent || this.scene).add(object); object.updateMatrixWorld(true); if (o.collider !== 'none') e.colliders = this.physics.addObject(object, e, { auto: true }); for (const s of o.scripts || []) e.addScript(typeof s === 'string' ? s : s.name, s.params); this._addEntity(e); if (this.ready) for (const s of e.scripts) e._start(s); return e; }
  _addEntity(e) { this.entities.push(e); this.byId.set(e.id, e); this._postDirty = true; }
  _removeEntity(e) { this.entities = this.entities.filter(x => x !== e); this.byId.delete(e.id); this.characters = this.characters.filter(x => x !== e); this.mixers = this.mixers.filter(x => x !== e); }
  /** find('id') · find('Nome') · find('#tag') */
  find(q) { if (q instanceof Entity) return q; if (this.byId.has(q)) return this.byId.get(q); if (typeof q === 'string' && q.startsWith('#')) return this.entities.find(e => e.tags.has(q.slice(1))) || null; return this.entities.find(e => e.name === q) || null; }
  findAll(q) { if (typeof q === 'string' && q.startsWith('#')) return this.entities.filter(e => e.tags.has(q.slice(1))); if (typeof q === 'function') return this.entities.filter(q); return this.entities.filter(e => e.name === q || e.type === q); }
  destroy(q) { const e = this.find(q); if (e) e.destroy(); }
  /** encaixa b em a pelos soquetes (ver Kit.socket) */
  join(a, sa, b, sb, opts) { a = this.find(a); b = this.find(b); const ok = Builder.joinSockets(a.object, sa, b.object, sb, opts); if (ok) b.syncColliders(); return ok; }
  /** apoia uma entidade sobre o que estiver abaixo dela (raio para baixo) */
  placeOnGround(q, offset = 0) { const e = this.find(q); if (!e) return; const p = e.object.position, hit = this.physics.raycast(new THREE.Vector3(p.x, p.y + 50, p.z), new THREE.Vector3(0, -1, 0), 200, c => c.owner !== e); if (hit) { p.y = hit.point.y + offset; e.syncColliders(); } return e; }
  // ===================================================================================== estados
  mainMenu() {
    const s = this.spec, ui = this.ui, m = s.ui.menu === true ? {} : (s.ui.menu || {}); this.state = 'menu'; this.input.unlock(); ui.showHUD(false);
    // tela de salas: "multiplayer": { "lobby": true, "game": "zumbi", "max": 4 } — salas da rede + criar sala + jogar sozinho
    const mp = s.multiplayer; if (mp && mp.lobby && !/[?&]robo-cliente/.test(location.search)) { if (this.room) return this.play();
      return this.lobby({ ...mp, keys: m.keys }).then(r => { this.play(); if (r.mode === 'multi') { this.room = this.multiplayer({ room: r.room, server: r.server, name: r.name, meta: r.meta, avatar: mp.avatar }); this.emit('room', this.room); } else this.emit('solo', {}); }); }
    const items = m.items ? m.items.map(it => ({ label: it.label, action: () => this.emit(it.event || 'menu', it) })) : [
      { label: 'Jogar', action: () => this.play() },
      ...(Save.has('auto') && s.ui.save !== false ? [{ label: 'Continuar', action: () => { this.play(); this.load('auto'); } }] : []),
      { label: 'Opções', action: () => this.options(() => this.mainMenu()) },
      ...(s.ui.credits ? [{ label: 'Créditos', action: () => { ui.menu('credits', { title: 'Créditos', subtitle: s.ui.credits, items: [{ label: 'Voltar', action: () => this.mainMenu() }] }); ui.show('credits'); } }] : []),
    ];
    const keys = m.keys || (this.player.mode === 'orbit' ? [['Arrastar', 'girar'], ['Botão dir.', 'mover'], ['Roda', 'zoom']] : [['W A S D', 'andar'], ['Mouse', 'olhar'], ['Shift', 'correr'], ['Espaço', 'pular'], ['E', 'usar'], ['Esc', 'pausa']]);
    ui.menu('main', { title: s.title, subtitle: s.subtitle, items, keys, foot: m.foot ?? `${this.backend} · Nexo ${VERSION}` }); ui.show('main');
  }
  options(back) { this.ui.options(this.settings, (k, v) => this.applySetting(k, v), back); }
  applySetting(k, v) {
    this.settings[k] = v; localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    if (k === 'sensitivity') this.input.sensitivity = v; if (k === 'invertY') this.input.invertY = v; if (k === 'fov') { this.camera.fov = v; this.camera.updateProjectionMatrix(); }
    if (['master', 'music', 'sfx'].includes(k)) this.audio.setVolume(k, v);
    if (k === 'bloom' || k === 'ao') { if (this.post.ok) this.post.set({ [k]: v }); }
    // qualidade muda luzes, sombras e pós = todos os shaders. Recompilar com o jogo rodando trava tudo por vários segundos:
    // salva (já salvo acima) e reinicia, para o carregamento pré-compilar tudo de novo atrás da tela de "Preparando shaders"
    if (k === 'quality') { this.ui.toast('Reiniciando para aplicar a qualidade…'); try { this.save('auto'); } catch (e) { } setTimeout(() => location.reload(), 400); }
  }
  play() {
    const s = this.spec, ui = this.ui; ui.hideScreens(); ui.showHUD(true); this.audio.init(); this.audio.resumePending(); this.audio.setVolume('master', this.settings.master); this.audio.setVolume('music', this.settings.music); this.audio.setVolume('sfx', this.settings.sfx);
    if (!this.started) { this.started = true; if (s.audio.music) this.audio.music(s.audio.music); for (const a of [].concat(s.audio.ambience || [])) this.audio.ambience(a, 0.5); if (this.fx.rain > 0) this.audio.ambience('rain', 0.35 + 0.3 * this.fx.rain); if (s.ui.intro) setTimeout(() => ui.toast(s.ui.intro, 6), 600); this.emit('start', {}); }
    this.state = 'playing'; if (this.player.mode !== 'orbit') this.input.lock(); ui.canvas.focus(); ui.touchControls(this.input.touch && this.player.mode !== 'orbit', this.input); this.emit('resume', {});
  }
  pause() {
    if (this.state !== 'playing') return; this.state = 'paused'; this.input.unlock(); this.emit('pause', {});
    this.ui.menu('pause', { title: 'Pausa', items: [{ label: 'Continuar', action: () => this.play() }, { label: 'Opções', action: () => this.options(() => { this.ui.show('pause'); }) }, ...(this.spec.ui.save !== false ? [{ label: 'Salvar', action: () => { this.save('auto'); this.ui.toast('Jogo salvo.'); } }] : []), { label: 'Menu principal', action: () => this.mainMenu() }] }); this.ui.show('pause');
  }
  win(o = {}) { this._end(true, o); } lose(o = {}) { this._end(false, o); }
  _end(win, o) { if (this.state === 'ended') return; this.state = 'ended'; this.input.unlock(); this.audio.play(win ? 'success' : 'error'); this.emit(win ? 'win' : 'lose', o); this.ui.end({ win, title: o.title, text: o.text, items: o.items || [{ label: 'Jogar de novo', action: () => location.reload() }, { label: 'Menu principal', action: () => location.reload() }] }); }
  read(o) { this.input.unlock(); this.audio.play('click'); this.ui.read(o, () => { this.emit('read', o); if (this.state === 'playing') this.input.lock(); }); }
  async say(lines) { this.input.unlock(); const r = await this.ui.conversation(Array.isArray(lines) ? lines : [lines]); if (this.state === 'playing') this.input.lock(); return r; }
  toast(t, s) { this.ui.toast(t, s); return this; }
  objective(text) { this.ui.objective(text); return this; }
  // ===================================================================================== tempo
  /** tecido com física: bandeira, cortina, toalha caindo sobre a mesa (ver cloth.js) */
  cloth(o = {}) { const c = new Cloth(this, o); this.cloths.push(c); return c; }
  /** grama densa com vento (ver nature.js) */
  grass(o = {}) { const g = new Grass(this, o); this.grasses.push(g); return g; }
  /** gera objetos periodicamente: spawner({ every:1, max:20, make: (i) => G.cup().at(0,4,0).spawn({ physics:{ breakable:true } }) }) */
  spawner(o = {}) { const list = []; let i = 0; const h = this.every(o.every ?? 1, () => { if (o.until && o.until()) return; const e = o.make(i++); if (!e) return; list.push(e); while (list.length > (o.max ?? 30)) { const x = list.shift(); if (x.alive) x.destroy(); } }); return { list, stop: () => h.cancel() }; }
  after(s, fn) { return this.timeline.after(s, fn); } every(s, fn) { return this.timeline.every(s, fn); } tween(obj, props, secs, easing) { return this.timeline.tween(obj, props, secs, easing); }
  setTime(h) { this.env.setTime(h); return this; } setClouds(c) { this.env.setClouds(c); return this; }
  setWeather(o = {}) { if (o.rain !== undefined) { this.fx.setRain(o.rain); if (this.audio.ctx) o.rain > 0 ? this.audio.ambience('rain', 0.35 + 0.3 * o.rain) : this.audio.stopAmbience('rain'); } if (o.snow !== undefined) this.fx.setSnow(o.snow); if (o.clouds !== undefined) this.env.setClouds(o.clouds); if (o.fog !== undefined) this.env.setFog(o.fog); if (o.wind) this.fx.wind.set(o.wind[0], 0, o.wind[1] ?? 0); return this; }
  teleport(p, yaw) { this.player.teleport(p, yaw); return this; }
  // ===================================================================================== salvar
  save(slot = 'auto') { const P = this.player; return Save.write(slot, { player: { position: P.position.toArray(), yaw: P.yaw, health: P.health }, inventory: this.inventory.toJSON(), quests: this.quests.toJSON(), vars: this.vars, score: this.score, collected: [...this.stateData.collected], time: this.env.time }); }
  load(slot = 'auto') { const d = Save.read(slot); if (!d) return false; this.player.teleport(d.player.position); this.player.yaw = d.player.yaw; this.player.health = d.player.health; this.inventory.fromJSON(d.inventory); this.quests.fromJSON(d.quests); this.vars = d.vars || {}; this.score = d.score || 0; for (const id of d.collected || []) { this.stateData.collected.add(id); const e = this.byId.get(id); if (e) e.destroy(); } if (d.time !== undefined) this.env.setTime(d.time); this.emit('load', d); return true; }
  // ===================================================================================== laço
  resize() { const r = this.renderer, w = this.ui.root.clientWidth || innerWidth, h = this.ui.root.clientHeight || innerHeight, dpr = Math.min(devicePixelRatio || 1, 2), q = this.settings.quality; const leveBake = !!(this.bake && this.bake.ativo && this.bake.leve); r.setPixelRatio(Math.max(leveBake ? 0.75 : 0.7, Math.min(dpr, [1, 1.15, 1.5][q]) * this.pixelScale)); r.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  _tick() {
    const now = performance.now(), rdt = this._fixedDt || Math.min(0.05, (now - this.last) / 1000), dt = rdt * (this.timeScale ?? 1); this.last = now; this.frame++; this.realDt = rdt;
    updateAnimated(this._fixedDt ? this.time : now / 1000);
    const playing = this.state === 'playing' && !this.ui.blocking && !this.cinema, sim = this.state === 'playing' || this.state === 'menu', I = this.input;
    if (this.state === 'playing' && I.pressed('pause') && !this.ui.blocking) this.pause();
    if (sim) {
      this.time += dt; this.timeline.update(dt);
      for (const e of this.entities) { if (!e.alive) continue; for (const s of e.scripts) if (s.enabled && s.update && s._started) { try { s.update(dt); } catch (err) { s.enabled = false; console.error(`[Nexo] script ${s.name} em "${e.name}" desativado após erro:`, err); } } }
      this.physics.step(dt);
      for (const f of this.updaters) f(dt); for (const c of this.cloths) c.update(dt); for (const gr of this.grasses) gr.update(dt);
      for (const e of this.characters) { if (!e.alive) continue; if (!e.selfMove && !e.getScript('Agent') && e.ctrl) e.move(null, dt); const far = e.object.position.distanceToSquared(this.camera.position) > 3600; const hid = !e.object.visible, every = hid ? 8 : far ? 4 : 1; if (this.frame % every === 0) e.character.update(dt * every); if (this.frame % 15 === 0 && e.character.lod) { const L = this.lodDistance ?? (this.settings.quality <= 0 ? 12 : 18); e.character.lod(e.object.position.distanceToSquared(this.camera.position) > L * L ? 1 : 0); } }
      for (const e of this.mixers) e.mixer.update(dt);
      for (const e of this.entities) for (const s of e.scripts) if (s.enabled && s.lateUpdate) s.lateUpdate(dt);
      if (this.state === 'menu' && this.player.mode !== 'orbit') this._menuCamera(dt); else this.player.update(dt, playing);
      this.physics.updateTriggers([{ id: 'player', position: this.player.position, height: this.player.ctrl.height, entity: this.player }, ...this.characters.map(c => ({ id: c.id, position: c.object.position, height: 1.7, entity: c }))]);
      if (playing) this._interaction(I);
      if (playing && I.pressed('flashlight') && this.spec.player.flashlight !== false) { this.player.flashlight(!this.player.flashOn); this.audio.play('click'); }
      if (playing && I.pressed('camera') && this.spec.player.switchCamera) { this.player.setMode(this.player.mode === 'fps' ? 'third' : 'fps'); }
      this.emit('update', { dt, time: this.time });
    }
    this.env.update(dt); this.env.follow(this.player.mode === 'orbit' ? this.player.orbitTarget : this.player.position);
    if (this.bake && this.bake.ativo) this.bake.update(rdt); // bake: aplica luz/reflexos assados
    this.lights.update(dt, this.camera.position); this.fx.update(dt, this.camera);
    // sombra do sol em cache: redesenha a cada 2 quadros (3 na qualidade baixa) ou quando o recorte de sombra andou
    { const sun = this.env.sun; if (sun && sun.castShadow) { const s = sun.shadow; s.autoUpdate = false; const p = sun.target.position, k = this.settings.quality <= 0 ? 3 : 2;
      if (!this._sunP || this._sunP.distanceToSquared(p) > 0.25 || this.frame % k === 0 || this.recording) { s.needsUpdate = true; (this._sunP ||= new THREE.Vector3()).copy(p); } } }
    if (this.audio.ctx) this.audio.setListener(this.camera.position, new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion));
    if (this.frame % 30 === 0) this._cull();
    for (const f of this.cameraFx) f(rdt, true);
    this._render();
    for (const f of this.cameraFx) f(rdt, false);
    this._hud(dt);
    I.endFrame();
  }
  /** Quadro de aquecimento no carregamento: a engine só cria o shader (e o de sombra) de um objeto na 1ª vez que ele é
   *  desenhado, e no Windows (D3D11) cada um leva 0,5–1,5 s → objetos escondidos por distância/andar travavam o jogo ao
   *  aparecer. Aqui tudo é desenhado uma vez, visível, sem recorte e com todas as luzes de sombra ligadas, pelo MESMO
   *  caminho do jogo (pós-processamento + sombras), para que os shaders saiam compatíveis. Depois o estado é restaurado. */
  async _warmup() {
    const t0 = performance.now(), saved = [], lights = [];
    this.scene.traverse(o => { saved.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    for (const l of [...this.lights.points, ...this.lights.spots]) { lights.push([l, l.intensity]); l.intensity = Math.max(l.intensity, 1e-3); if (l.castShadow) l.shadow.needsUpdate = true; }
    const sun = this.env.sun; if (sun && sun.castShadow) sun.shadow.needsUpdate = true;
    try { this._render(); const dev = this.renderer.backend && this.renderer.backend.device; if (dev) await Promise.race([dev.queue.onSubmittedWorkDone(), new Promise(r => setTimeout(r, 60000))]); }
    catch (e) { warn('aquecimento de shaders falhou: ' + e.message); }
    finally { for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; } for (const [l, i] of lights) l.intensity = i; }
    this.warmupMs = Math.round(performance.now() - t0);
  }
  _menuCamera(dt) { const c = this.camera, m = this.spec.ui.menuCamera, t = this.time * 0.05; if (m && m.position) { c.position.set(m.position[0] + Math.sin(t) * 1.2, m.position[1], m.position[2] + Math.cos(t * 0.7) * 0.8); c.lookAt(...(m.target || [0, 1, 0])); return; } const p = this.player.position, r = 11; c.position.set(p.x + Math.sin(t) * r, p.y + 4.2, p.z + Math.cos(t) * r); c.lookAt(p.x, p.y + 1.2, p.z); }
  _render() {
    // objetos de topo invisíveis (zumbis/andares escondidos pelo culling) não recalculam matrizes de mundo: cada zumbi tem ~44 ossos/peças
    for (const c of this.scene.children) c.matrixWorldAutoUpdate = c.visible;
    const usePost = this.post && this.post.ok && this.settings.quality >= 1;
    if (usePost && this._postDirty) { this.post.scan(); this._postDirty = false; }
    if (this.post) this.post.setActive(usePost);
    // matrizes de mundo uma vez por quadro: sem isso cada passe (sombra do sol, spots, pós) percorre a cena inteira de novo
    this.scene.updateMatrixWorld(); this.scene.matrixWorldAutoUpdate = false;
    try { if (usePost) this.post.render(); else this.renderer.render(this.scene, this.camera); }
    catch (err) { if (usePost) { console.warn('[Nexo] pós-processamento falhou, renderizando direto:', err); this.post.ok = false; this.post.setActive(false); } else throw err; }
    finally { this.scene.matrixWorldAutoUpdate = true; }
  }
  _interaction(I) {
    const cam = this.camera, cp = cam.position, fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion), P = this.player.mode === 'fps' ? cp : this.player.position.clone().setY(this.player.position.y + 1.2);
    let best = null, bs = -1;
    for (const e of this.entities) { if (!e.alive || !e.object.visible) continue; const label = e.interactLabel; if (!label) continue; const wp = e.object.getWorldPosition(new THREE.Vector3()); if (e.data.interact && e.data.interact.position) wp.copy(new THREE.Vector3(...e.data.interact.position).applyMatrix4(e.object.matrixWorld));
      if (e.type === 'door') { wp.add(new THREE.Vector3(0, 1, 0)); const d0 = e.object.userData.door; if (d0) wp.add(new THREE.Vector3(d0.dir * d0.width / 2, 0, 0).applyQuaternion(e.object.getWorldQuaternion(new THREE.Quaternion()))); }
      const d = wp.distanceTo(P), r = e.data.interactRange ?? 2.4; if (d > r) continue; const dir = wp.clone().sub(cp).normalize(), dot = this.player.mode === 'fps' ? dir.dot(fwd) : 1; if (dot < 0.55) continue; const sc = dot * 2 - d / r; if (sc > bs) { bs = sc; best = { e, label }; } }
    this.focus = best ? best.e : null; this.ui.prompt(best ? `${kbd('E')} ${best.label}` : ''); this.ui.crosshair(this.spec.ui.hud.crosshair !== false && this.player.mode === 'fps', !!best);
    if (best && I.pressed('use')) best.e.interact(this.player);
  }
  _cull() { const cp = this.camera.position; for (const e of this.entities) if (e.cull) e.object.visible = e.object.position.distanceTo(cp) < e.cull; }
  _hud(dt) {
    this._fa = (this._fa || 0) + dt; this._fn = (this._fn || 0) + 1; this._ht = (this._ht || 0) + dt; if (this._ht < 0.25) return;
    const fps = Math.round(this._fn / this._fa); this.fps = fps; this._fa = this._fn = this._ht = 0; const ui = this.ui, h = this.spec.ui.hud || {}, info = this.renderer.info;
    ui.setStats(this.settings.showFps ? `<b>${fps}</b> fps · ${this.backend} · ${Math.round((info.render.triangles || 0) / 1000)}k tri · ${info.render.drawCalls ?? info.render.calls ?? 0} draws${WARNINGS.length ? ` · ${WARNINGS.length} avisos` : ''}` : '');
    if (this.state === 'playing') {
      ui.meters({ health: h.health ? this.player.health / this.player.maxHealth : null, stamina: h.stamina ? this.player.stamina : null });
      const q = this.quests.current(); ui.objective(this._objText ?? (q ? q.text : ''), q && q.quest.title ? q.quest.title : 'Objetivo'); if (h.score) ui.setScore(this.score);
      const inv = this.inventory.list(); if (h.inventory !== false && inv.length) ui.inventory(inv); else ui.inventory([]);
      if (h.minimap) this._minimap();
      // resolução adaptativa (bake leve: piso 0,85 e teto 1,25 para não ficar pixelado; só desce a 0,75 em aparelho bem fraco, < 22 fps)
      const leveBake = !!(this.bake && this.bake.ativo && this.bake.leve), piso = leveBake ? (fps < 22 ? 0.75 : 0.85) : 0.72, teto = leveBake ? 1.25 : 1;
      if (fps < 27 && this.pixelScale > piso) { this._slow = (this._slow || 0) + 1; if (this._slow > 8) { this.pixelScale = Math.max(piso, this.pixelScale * 0.9); this.resize(); this._slow = 0; } } else if (fps > 40 && this.pixelScale < teto) { this._fast = (this._fast || 0) + 1; if (this._fast > 20) { this.pixelScale = Math.min(teto, this.pixelScale * 1.08); this.resize(); this._fast = 0; } } else { this._slow = 0; this._fast = 0; }
    }
  }
  _minimap() { const P = this.player.position, R = this.spec.ui.hud.minimapRange ?? 40; this.ui.minimap((g, S) => { g.fillStyle = 'rgba(10,14,20,.6)'; g.fillRect(0, 0, S, S); const k = S / (R * 2), cx = S / 2, cz = S / 2, yaw = this.player.yaw;
    const tr = (x, z) => { const dx = (x - P.x), dz = (z - P.z), c = Math.cos(yaw), s = Math.sin(yaw); return [cx + (dx * c - dz * s) * k, cz + (dx * s + dz * c) * k]; };
    g.fillStyle = 'rgba(236,231,218,.35)'; for (const c of this.physics.statics) { if (!c.obb) continue; const b = c.obb.aabb; if (b.max.y < P.y + 0.3 || b.min.y > P.y + 2) continue; if (Math.abs(b.min.x - P.x) > R * 1.5 && Math.abs(b.max.x - P.x) > R * 1.5) continue; const [x, z] = tr(c.obb.center.x, c.obb.center.z); g.fillRect(x - 1, z - 1, Math.max(2, c.obb.half.x * 2 * k), Math.max(2, c.obb.half.z * 2 * k)); }
    for (const e of this.entities) { if (!e.alive) continue; const col = e.getScript('Pickup') ? '#ffd35a' : e.character ? '#7ab8ff' : e.getScript('Goal') ? '#6aff8a' : null; if (!col) continue; const [x, z] = tr(e.object.position.x, e.object.position.z); g.fillStyle = col; g.beginPath(); g.arc(x, z, 3, 0, TAU); g.fill(); }
    g.fillStyle = '#ffb057'; g.beginPath(); g.moveTo(cx, cz - 6); g.lineTo(cx - 4, cz + 4); g.lineTo(cx + 4, cz + 4); g.fill(); }); }
  _bindUI() {
    const ui = this.ui; ui.on('click', () => this.audio.play('click')); ui.on('hover', () => this.audio.play('hover'));
    ui.on('modal', on => { if (on) this.input.unlock(); });
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && this.state === 'playing' && !this.cinema && !this.recording && !this.cinemaMode && !ui.blocking && !this.input.touch && this.player.mode !== 'orbit') this.pause(); });
    ui.canvas.addEventListener('click', () => { if (this.state === 'playing' && !this.input.locked && !ui.blocking && this.player.mode !== 'orbit') this.input.lock(); });
    this.inventory.on('change', () => { });
  }
  // ===================================================================================== editor ao vivo
  _liveLink() {
    const live = this.opts.live ?? new URLSearchParams(location.search).has('live'); if (!live) return; const base = typeof live === 'string' ? live : '';
    this._liveBase = base;
    let rev = null; const poll = async () => { try { const r = await fetch(base + '/__nexo/rev', { cache: 'no-store' }); const n = +(await r.text()); if (rev !== null && n !== rev) { await this.reloadScene(base + '/__nexo/scene.json'); this._sendMeshes(); } if (this._derived && this._derived.length) { const d = this._derived.splice(0); fetch(base + '/__nexo/derived', { method: 'POST', body: JSON.stringify(d) }).catch(() => { }); } rev = n; const c = await (await fetch(base + '/__nexo/cmd', { cache: 'no-store' })).json(); for (const m of c) this._editorCmd(m); } catch (e) { } this._live = setTimeout(poll, 400); }; poll();
    fetch(base + '/__nexo/catalog', { method: 'POST', body: JSON.stringify(catalog()) }).catch(() => { });
    setTimeout(() => this._sendMeshes(), 300);
    const send = (level, args) => { try { fetch(base + '/__nexo/log', { method: 'POST', body: JSON.stringify({ level, text: args.map(a => a instanceof Error ? a.stack || a.message : typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ') }) }); } catch (e) { } };
    for (const lv of ['log', 'warn', 'error']) { const orig = console[lv].bind(console); console[lv] = (...a) => { orig(...a); send(lv, a); }; }
    addEventListener('error', e => send('error', [e.message + ' @ ' + e.filename + ':' + e.lineno]));
  }
  /** envia ao editor as malhas (espaço local de cada entidade com id) que mudaram desde o último envio */
  /** comandos vindos do editor (prévia de som, corte de seção, câmera) */
  _editorCmd(m) { try {
    if (m.op === 'sound') { if (this._preview) this._preview.stop(); this.audio.init(); this._preview = this.audio.source({ ...m, position: m.position || this.camera.position.toArray().map(v => v), autoplay: true }); }
    else if (m.op === 'stopSound') { if (this._preview) this._preview.stop(); for (const s of this.audio.sources || []) s.stop(); }
    else if (m.op === 'section') this.cutAbove(m.y);
    else if (m.op === 'teleport') this.player.teleport(m.position);
  } catch (e) { console.warn('[Nexo] comando do editor: ' + e.message); } }
  /** esconde tudo acima de y (ver dentro de cômodos); cutAbove(null) mostra de novo */
  cutAbove(y = null) { this.scene.traverse(o => { if (!o.isMesh || o.userData.helper) return; if (o.userData._cutVis === undefined) o.userData._cutVis = o.visible; if (y === null) { o.visible = o.userData._cutVis; return; } if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); o.visible = o.userData._cutVis && b.min.y < y; }); return this; }
  _sendMeshes() { if (this._liveBase === undefined) return; try { const buf = this.exportMeshes(true); if (buf) fetch(this._liveBase + '/__nexo/meshes', { method: 'POST', body: buf }).catch(() => { }); } catch (e) { console.warn('[Nexo] exportMeshes: ' + e.message); } }
  /** malhas simplificadas para o editor: ArrayBuffer [u32 tamanho do JSON][JSON][pad][f32 posições][u8 cores] */
  exportMeshes(onlyChanged = false) {
    const hashes = this._meshHash || (this._meshHash = new Map()), list = [], posArr = [], colArr = [], inv = new THREE.Matrix4(), m = new THREE.Matrix4(), v = new THREE.Vector3(), c = new THREE.Color(), vc = new THREE.Color();
    const avg = this._texAvg || (this._texAvg = new WeakMap()), texColor = t => { if (!t || !t.image) return null; if (avg.has(t)) return avg.get(t); let out = null; const d = t.image.data; if (d && d.length >= 4) { let r = 0, g = 0, b = 0, n = 0; const step = Math.max(4, (d.length / 4 / 2048 | 0) * 4); for (let i = 0; i < d.length; i += step) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; } const k = d instanceof Uint8Array || d instanceof Uint8ClampedArray ? 255 : 1; out = new THREE.Color().setRGB(r / n / k, g / n / k, b / n / k, THREE.SRGBColorSpace); } avg.set(t, out); return out; };
    const sig = e => JSON.stringify({ ...e.spec, position: 0, rotation: 0, scale: 0, children: 0 });
    let total = 0;
    for (const e of this.entities) {
      if (!e.spec || !e.spec.id || !e.alive) continue; const h = sig(e); if (onlyChanged && hashes.get(e.spec.id) === h) continue; hashes.set(e.spec.id, h);
      const o = e.object; o.updateMatrixWorld(true); inv.copy(o.matrixWorld).invert(); const start = total;
      o.traverse(ch => {
        if (!ch.isMesh || ch.userData.helper) return; for (let p = ch; p && p !== o.parent; p = p.parent) { if (!p.visible) return; if (p !== o && p.userData.entity && p.userData.entity.spec && p.userData.entity !== e) return; }
        const g = ch.geometry, P = g && g.attributes.position; if (!P) return; const C = g.attributes.color, idx = g.index, mats = Array.isArray(ch.material) ? ch.material : [ch.material];
        m.multiplyMatrices(inv, ch.matrixWorld); const nTri = (idx ? idx.count : P.count) / 3 | 0, stride = Math.max(1, Math.ceil(nTri / 150000));
        const groups = g.groups && g.groups.length ? g.groups : [{ start: 0, count: idx ? idx.count : P.count, materialIndex: 0 }];
        for (const gr of groups) { const mat = mats[gr.materialIndex || 0] || mats[0]; if (!mat || mat.visible === false) continue; const base = (mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1)); const tc = texColor(mat.map || ch.userData.previewTex); if (tc) base.multiply(tc); const useVC = mat.vertexColors && C; if (mat.emissive && mat.emissiveIntensity > 0.5 && mat.emissive.getHex()) base.lerp(mat.emissive, 0.5);
          for (let t = gr.start / 3 | 0, end = (gr.start + gr.count) / 3 | 0; t < end; t += stride) for (let k = 0; k < 3; k++) { const i = idx ? idx.getX(t * 3 + k) : t * 3 + k; v.fromBufferAttribute(P, i).applyMatrix4(m); posArr.push(v.x, v.y, v.z); c.copy(base); if (useVC) c.multiply(vc.fromBufferAttribute(C, i)); c.convertLinearToSRGB(); colArr.push(Math.min(255, c.r * 255) | 0, Math.min(255, c.g * 255) | 0, Math.min(255, c.b * 255) | 0); total++; } }
      });
      list.push({ id: e.spec.id, start, count: total - start });
    }
    if (!list.length) return null;
    const json = new TextEncoder().encode(JSON.stringify({ entities: list, full: !onlyChanged })), pad = (4 - (json.length + 4) % 4) % 4, buf = new ArrayBuffer(4 + json.length + pad + total * 12 + total * 3), dv = new DataView(buf);
    dv.setUint32(0, json.length, true); new Uint8Array(buf, 4, json.length).set(json); new Float32Array(buf, 4 + json.length + pad, total * 3).set(posArr); new Uint8Array(buf, 4 + json.length + pad + total * 12, total * 3).set(colArr); return buf;
  }
  /** recarrega objetos e ambiente a partir de um spec novo (mantém o jogador onde está).
   *  Incremental: objetos com o mesmo id cujo spec só mudou na posição/rotação/escala são apenas movidos. */
  async reloadScene(src) {
    const spec = typeof src === 'string' ? await (await fetch(src, { cache: 'no-store' })).json() : JSON.parse(JSON.stringify(src));
    const v = validateScene(spec); if (!v.ok) { console.error('[Nexo] cena inválida:\n- ' + v.errors.join('\n- ')); return; }
    const key = s => JSON.stringify({ ...s, position: 0, rotation: 0, scale: 0 }), old = new Map(), keep = new Map();
    for (const e of this.entities) if (e.spec && !e.parent && e.spec.id && e.alive) old.set(e.spec.id, e);
    const scriptsChanged = JSON.stringify(spec.scriptSources || {}) !== JSON.stringify(this.spec.scriptSources || {}) || spec._scriptsRev !== this.spec._scriptsRev;
    if (!scriptsChanged) for (const o of spec.objects || []) { const e = o.id && old.get(o.id); if (e && o.type !== 'spawn' && key(e.spec) === key(o)) keep.set(e, o); }
    for (const e of this.entities.slice()) if (e.alive && e.spec && !e.parent && !keep.has(e)) e.destroy();
    for (const e of this.entities.slice()) if (e.alive && e.type === 'door' && !this.entities.some(k => keep.has(k) && (k.data.doors || []).includes(e))) e.destroy();
    for (const [e, o] of keep) { applyTransform(e.object, o); e.spec = o; e.object.updateMatrixWorld(true); if (e.ctrl) e.ctrl.position.copy(e.object.position); if (e.body) e.body.pos.copy(e.object.position); e.syncColliders(); for (const d of e.data.doors || []) d.syncColliders(); const walk = l => (l || []).forEach(c => { c.syncColliders(); walk(c.children); }); walk(e.children); }
    if (![...keep.keys()].some(e => e.type === 'terrain')) { this.physics.ground = null; this.fx.ground = null; } this.spawnPoint = null;
    if (spec.environment) { const E = spec.environment; Object.assign(this.env.o, E); if (E.time !== undefined) this.env.time = typeof E.time === 'string' ? TIME_PRESETS[E.time] : E.time; this.env.update(0, true); this.setWeather({ rain: E.rain ?? 0, snow: E.snow ?? 0 }); }
    if (spec.post && this.post.ok) this.post.set(spec.post);
    this.spec.objects = spec.objects || []; this.spec.environment = { ...this.spec.environment, ...(spec.environment || {}) };
    this.spec.scriptSources = spec.scriptSources; this.spec._scriptsRev = spec._scriptsRev;
    await preloadScripts(spec, this.scriptBase || './scripts/', scriptsChanged);
    const kept = new Set([...keep.values()]); for (const o of spec.objects || []) if (!kept.has(o)) this.spawn(o); await Promise.all(this._pending); this._pending = [];
    if (this.ready) for (const e of this.entities) for (const s of e.scripts) e._start(s);
    if (spec.nav) this.nav.build(spec.nav === true ? {} : spec.nav);
    this._postDirty = true; this.emit('reload', spec); this.ui.toast('Cena atualizada pelo editor', 1.2);
  }
  // ===================================================================================== inspeção (para IA/editor)
  /** spec atual da cena (posições atualizadas) */
  toJSON() {
    const out = JSON.parse(JSON.stringify({ ...this.spec, objects: [] }, (k, v) => typeof v === 'function' ? undefined : v));
    const ser = e => { if (!e.spec) return null; const s = JSON.parse(JSON.stringify(e.spec, (k, v) => typeof v === 'function' ? undefined : v)); const o = e.object; s.position = o.position.toArray().map(r4); s.rotation = [o.rotation.x, o.rotation.y, o.rotation.z].map(a => r4(a * 180 / PI)); if (o.scale.x !== 1 || o.scale.y !== 1 || o.scale.z !== 1) s.scale = o.scale.toArray().map(r4); if (e.children) s.children = e.children.map(ser).filter(Boolean); return s; };
    out.objects = this.entities.filter(e => e.spec && !e.parent).map(ser).filter(Boolean); return out;
  }
  /** resumo legível da cena: útil para a IA verificar o que criou */
  describe() {
    const types = {}; for (const e of this.entities) types[e.type] = (types[e.type] || 0) + 1; const st = this.stats();
    const lines = [`Nexo ${VERSION} · ${this.backend} · estado: ${this.state} · hora ${this.env.time.toFixed(1)}h · ${st.fps} fps · ${st.triangles} triângulos · ${st.drawCalls} draws`,
      `jogador: modo ${this.player.mode}, posição [${this.player.position.toArray().map(v => v.toFixed(2))}], vida ${this.player.health}`,
      `entidades (${this.entities.length}): ${Object.entries(types).map(([k, v]) => `${k}×${v}`).join(', ')}`,
      `física: ${st.physics.statics} colisores, ${st.physics.bodies} corpos, ${st.physics.triggers} gatilhos · luzes virtuais: ${this.lights.count}`];
    for (const e of this.entities.slice(0, 60)) lines.push(`  - ${e.name} [${e.type}] em (${e.object.position.toArray().map(v => v.toFixed(1))})${e.scripts.length ? ' scripts: ' + e.scripts.map(s => s.name).join(',') : ''}`);
    if (WARNINGS.length) lines.push('avisos:', ...WARNINGS.map(w => '  ! ' + w));
    return lines.join('\n');
  }
  stats() { const i = this.renderer.info.render; return { fps: this.fps || 0, triangles: i.triangles || 0, drawCalls: i.drawCalls ?? i.calls ?? 0, entities: this.entities.length, lights: this.lights.count, physics: this.physics.stats(), backend: this.backend, quality: this.settings.quality }; }
  /** entidade sob a mira (ou sob o ponto de tela nx, ny em -1..1) */
  pick(nx = 0, ny = 0) { const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(nx, ny), this.camera); const hits = rc.intersectObjects(this.scene.children, true).filter(h => !h.object.userData.helper && h.object.visible); for (const h of hits) { let o = h.object; while (o && !o.userData.entity) o = o.parent; if (o) return { entity: o.userData.entity, point: h.point, distance: h.distance, normal: h.face ? h.face.normal : null }; } return null; }
  raycast(origin, dir, max, filter) { return this.physics.raycast(Array.isArray(origin) ? new THREE.Vector3(...origin) : origin, Array.isArray(dir) ? new THREE.Vector3(...dir) : dir, max, filter); }
  /** desenha os colisores (depuração) */
  debugColliders(on = true) { if (this._dbg) { this.scene.remove(this._dbg); this._dbg = null; } if (!on) return; const g = new THREE.Group(); g.userData.helper = true; const mat = new THREE.LineBasicNodeMaterial({ color: 0x40ff80 }), edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    for (const c of [...this.physics.statics, ...this.physics.triggers]) { if (!c.obb) continue; const l = new THREE.LineSegments(edges, mat); l.position.copy(c.obb.center); l.quaternion.copy(c.obb.quat); l.scale.copy(c.obb.half).multiplyScalar(2); l.userData.helper = true; g.add(l); } this.scene.add(g); this._dbg = g; }
  /** funde malhas estáticas simples que usam o mesmo material (menos draw calls) */
  optimize() { const groups = new Map(); for (const e of this.entities) { if (e.scripts.length || e.body || e.ctrl || !e.object.isMesh || e.object.material.transparent || e.object.children.length) continue; const m = e.object.material; let b = groups.get(m); if (!b) { b = new Geo.Batch(m); b.list = []; groups.set(m, b); } e.object.updateMatrixWorld(); b.add(e.object.geometry, e.object.matrixWorld, 0xffffff); b.list.push(e); }
    let merged = 0; for (const [m, b] of groups) { if (b.list.length < 2) continue; const mesh = new THREE.Mesh(b.build(), m); mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'otimizado:' + m.name; mesh.userData.helper = true; this.scene.add(mesh); for (const e of b.list) e.object.visible = false; merged += b.list.length; } this._postDirty = true; return merged; }
  dispose() { clearTimeout(this._live); this.renderer.setAnimationLoop(null); this.ro && this.ro.disconnect(); this.input.dispose(); this.audio.dispose(); this.ui.dispose(); this.renderer.dispose(); }
}
const r4 = v => Math.round(v * 1e4) / 1e4;

/** catálogo de tudo que existe (para montar prompts e validar) */
function catalog() {
  return { types: TYPES, prefabs: Object.fromEntries(Object.entries(PREFABS).map(([k, v]) => [k, v.params])), materials: materialNames(), textures: textureNames(), scripts: Object.fromEntries(Object.entries(SCRIPTS).map(([k, v]) => [k, v.params || {}])), effects: Object.keys(EMITTERS), times: TIME_PRESETS, skins: Object.keys(SKIN_TONES), hairColors: Object.keys(HAIR_COLORS), sounds: ['step', 'jump', 'land', 'click', 'hover', 'pickup', 'coin', 'powerup', 'success', 'error', 'hit', 'hurt', 'explosion', 'shoot', 'laser', 'door', 'doorClose', 'splash', 'whoosh', 'beep', 'ding', 'thunder', 'glass', 'break', 'thud', 'metal', 'wood', 'engine', 'pop'], ambiences: ['wind', 'rain', 'night', 'hum', 'ocean', 'fire', 'city'], music: ['calm', 'tense', 'adventure', 'dark', 'happy'], cameras: ['fps', 'third', 'top', 'orbit', 'fly', 'none'], roomTypes: ROOM_TYPES, videos: animatedNames(), animate: { scroll: [0.1, 0], wave: 0.02, flow: 0.5, pulse: 1, glow: 1 } };
}

export const Nexo = {
  version: VERSION,
  /** cria o jogo: Nexo.create({ title, scene (objeto ou URL .json), time, player, ui, build: async game => { ... } }) */
  async create(opts = {}) {
    const g = new Game(opts), N = globalThis.NexoNative;
    try { await g.init(); }
    catch (e) { console.error(e); if (g.ui) g.ui.loading(1, 'Erro: ' + e.message); try { N && N.status && N.status('Erro: ' + (e.stack || e.message || e), true); } catch (_) { } throw e; }
    try { N && N.ready && N.ready(); globalThis.__nexoReadySent = true; } catch (_) { } // APK: some a camada de status nativa
    return g;
  },
  validate: validateScene, catalog,
  Script, script: registerScript, prefab: registerPrefab, registerMaterial, registerTexture,
  material, glowMaterial, texture, textTexture, Kit: Geo.Kit, complex: Complex, FURNISH, ROOM_TYPES, animatedTexture, registerAnimatedTexture, geometry: Geo, builder: Builder, Character, randomCharacter, jointPoints,
  StateMachine, Timeline, NavGrid, Save, Entity, Game, Physics, rng, ease: Core.ease, math: { clamp, clamp01, lerp, damp, deg }, noise: { fbm: Core.fbm, vnoise: Core.vnoise, pnoise: Core.pnoise, ridged: Core.ridged, worley: Core.worley },
  THREE, TSL, TIME_PRESETS, EFFECTS: EMITTERS, MATERIALS, PREFABS, SCRIPTS,
  F, D, P, S, G, Shape, Model, Rig, Group, Cloth, Grass, SPRITES, noise3, fbm3, Device, Net, autoQuality,
};
export { THREE, TSL, Script, registerScript, Character, F, D, P, S, G, Shape, Rig, registerModifier, MODIFIERS, Model, CONFIG_DEFAULTS, LOOK_NAMES, Design, design, V, ONDA_SOUNDS, scanToScene, runRobo, registerObjectType };
export default Nexo;
