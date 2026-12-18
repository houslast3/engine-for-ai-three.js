/*! Nexo · cena serializável. Um formato JSON único (o mesmo do editor) vira entidades.
 *  objeto = { id, name, type, position:[x,y,z], rotation:[x,y,z] (graus), scale:n|[x,y,z], params:{...}, material:{ preset, color, ... },
 *             collider:'auto'|'box'|'none'|'trigger', physics:{ dynamic, mass, shape }, scripts:[{ name, params }], tags:[], children:[], visible, castShadow, cull } */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { THREE, PI, deg, color, warn, rng, isObj, wfbm, fbm, ridged, clamp01, smoothstep as ss, lerp, TSL, segs } from './core.js';
import { Kit, boxGeo, cylinderGeo, sphereGeo, coneGeo, capsuleGeo, torusGeo, planeGeo, heightfieldGeo } from './geometry.js';
import { material, glowMaterial } from './materials.js';
import { texture } from './textures.js';
import * as B from './builder.js';
import * as CX from './complex.js';
import { PREFABS } from './props.js';
import { Character, randomCharacter } from './character.js';
import { Entity, SCRIPTS, registerScript } from './game.js';
import { G, Rig, SpecMaker } from './generators.js';
import { F, D, P as PR, S as SD, Shape } from './forge.js';
import { raioOrganico, formaAgua, profundidadeAgua, cavarTerreno, espumaNoMaterial } from './agua.js';

export const TYPES = ['empty', 'group', 'box', 'sphere', 'cylinder', 'cone', 'capsule', 'plane', 'torus', 'wall', 'walls', 'room', 'building', 'roof', 'stairs', 'slab', 'prefab', 'character', 'light', 'effect', 'terrain', 'water', 'sign', 'note', 'trigger', 'spawn', 'model', 'kit', 'facility', 'road', 'fenceRect', 'scatter', 'shape', 'grass', 'cloth', 'car', 'airplane', 'bus', 'truck', 'spaceship', 'rifle', 'pistol', 'animal', 'bird', 'fish', 'cup', 'mug', 'plate', 'glass', 'bottle', 'vase', 'flower', 'pottedPlant', 'mushroom', 'cactus', 'crystal', 'rock'];
const GEN = { airplane: 1, car: 1, bus: 1, truck: 1, spaceship: 1, rifle: 1, pistol: 1, animal: 1, bird: 1, fish: 1, cup: 1, mug: 1, plate: 1, glass: 1, bottle: 1, vase: 1, flower: 1, pottedPlant: 1, mushroom: 1, cactus: 1, crystal: 1, rock: 1 };
/** avalia o código de uma forma: params.code = "F.cube(1).twist(90)" (variáveis: F, D, P, S, G, p = params) */
export function evalShape(code, p = {}) { const fn = new Function('F', 'D', 'P', 'S', 'G', 'p', 'return (' + code + ');'); return fn(F, D, PR, SD, G, p); }
const PRIM = { box: 1, sphere: 1, cylinder: 1, cone: 1, capsule: 1, plane: 1, torus: 1 };

function primGeo(type, p) {
  switch (type) {
    case 'box': { const s = p.size || [1, 1, 1]; return boxGeo(s[0], s[1], s[2], p.bevel || 0); }
    case 'sphere': return sphereGeo(p.radius ?? 0.5, p.segments ?? 32, Math.max(8, Math.round((p.segments ?? 32) * 0.66)));
    case 'cylinder': return cylinderGeo(p.radiusTop ?? p.radius ?? 0.5, p.radiusBottom ?? p.radius ?? 0.5, p.height ?? 1, p.segments ?? 28);
    case 'cone': return coneGeo(p.radius ?? 0.5, p.height ?? 1, p.segments ?? 28);
    case 'capsule': return capsuleGeo(p.radius ?? 0.3, p.length ?? 1, p.segments ?? 16);
    case 'plane': { const s = p.size || [4, 4]; return planeGeo(s[0], s[1]); }
    case 'torus': return torusGeo(p.radius ?? 0.5, p.tube ?? 0.15, 16, 48);
  }
}
const matFrom = (m, fallback = 'default') => { if (!m) return material(fallback, { vc: false }); if (typeof m === 'string') return material(m, { vc: false }); const { preset, ...rest } = m; return material(preset || fallback, { ...rest, vc: false }); };

/** aplica posição/rotação/escala do spec */
export function applyTransform(o, s) {
  if (s.position) o.position.set(s.position[0] || 0, s.position[1] || 0, s.position[2] || 0);
  if (s.rotation) o.rotation.set(deg(s.rotation[0]), deg(s.rotation[1]), deg(s.rotation[2]), 'YXZ');
  if (s.scale !== undefined) { const k = s.scale; if (typeof k === 'number') o.scale.setScalar(k); else o.scale.set(k[0] ?? 1, k[1] ?? 1, k[2] ?? 1); }
}

/** constrói o objeto 3D de um spec; devolve { object, kit, character, info } */
/** tipos de objeto de cena extras (scan, módulos, plugins): registerObjectType('meuTipo', (game, spec) => ({ object })) */
export const OBJECT_TYPES = {};
export function registerObjectType(name, build) { OBJECT_TYPES[name] = build; if (!TYPES.includes(name)) TYPES.push(name); }
function buildObject(game, s) {
  const p = s.params || {}, type = s.type || 'box';
  if (OBJECT_TYPES[type]) return OBJECT_TYPES[type](game, s);
  if (PRIM[type]) { const m = new THREE.Mesh(primGeo(type, p), matFrom(s.material, type === 'plane' ? 'concrete' : 'default')); m.castShadow = s.castShadow !== false && !m.material.transparent; m.receiveShadow = s.receiveShadow !== false; return { object: m }; }
  const kitType = { wall: B.wall, walls: B.walls, room: B.room, building: B.building, roof: B.roof, stairs: B.stairs, slab: B.slab, facility: CX.facility, road: CX.road, fenceRect: CX.fenceRect, scatter: (k, o) => CX.scatter(k, { ...o, ground: game.physics.ground && !o.flat ? (x, z) => { const v = new THREE.Vector3(x, 0, z); if (s.position) v.add(new THREE.Vector3(...s.position)); const h = game.physics.ground(v.x, v.z); return h === null ? 0 : h - (s.position ? s.position[1] || 0 : 0); } : null }) };
  if (kitType[type]) { const k = new Kit(); const info = kitType[type](k, { ...p, x: 0, z: 0, y: 0 }); return { object: k.build(s.name || type), kit: k, info }; }
  if (type === 'prefab' || type === 'sign' || type === 'note') {
    const name = type === 'prefab' ? (p.prefab || p.name) : type, P = PREFABS[name];
    if (!P) { warn(`prefab desconhecido "${name}". Disponíveis: ${Object.keys(PREFABS).join(', ')}`); return { object: new THREE.Group() }; }
    const k = new Kit(), prm = { ...P.params, ...p }; P.build(k, prm, rng(prm.seed ?? hashId(s.id || name))); return { object: k.build(name), kit: k };
  }
  if (type === 'kit' && typeof s.build === 'function') { const k = new Kit(); s.build(k, p); return { object: k.build(s.name || 'kit'), kit: k }; }
  if (type === 'character') { const c = p.random !== undefined ? randomCharacter(p.random, p) : new Character({ name: s.name, ...p }); return { object: c.root, character: c }; }
  if (type === 'light') { const g = new THREE.Group(); if (p.bulb !== false && p.kind !== 'directional') { const b = new THREE.Mesh(sphereGeo(0.06, 12, 8), glowMaterial(p.color ?? 0xfff2d8, 3)); b.userData.noCollide = true; b.castShadow = false; g.add(b); } return { object: g }; }
  if (type === 'terrain') return { object: terrain(game, p) };
  if (GEN[type] || type === 'shape') {
    let r; try { r = type === 'shape' ? evalShape(p.code || 'F.cube(1)', p) : type === 'animal' ? G.animal(p.kind || 'dog', p) : G[type](p); } catch (err) { warn(`forma "${s.name || type}" com erro: ${err.message}`); r = F.cube(0.5).mat('default', { color: '#f0f' }); }
    if (r instanceof SpecMaker) { warn('use type:"character" com params.species para aliens'); return { object: new THREE.Group() }; }
    const object = r.mesh(); object.position.set(0, 0, 0); object.rotation.set(0, 0, 0); object.scale.setScalar(1);
    return { object, rig: r instanceof Rig ? r : null, shape: r instanceof Shape ? r : null };
  }
  if (type === 'grass' || type === 'cloth') return { object: new THREE.Group(), deferred: type };
  if (type === 'water') { const s2 = p.size || [40, 40], org = p.forma === 'organico' || p.forma === 'organic' || p.organico || p.organic || p.shape === 'organico';
    const geo = org ? organicWaterGeo(s2[0], s2[1], p.seed ?? 1, p.irregular ?? 0.16, Math.round(p.seg || 64)) : planeGeo(s2[0], s2[1], 1, 1);
    const m = new THREE.Mesh(geo, material('water', p)); m.receiveShadow = true; m.userData.noCollide = true; if (org) { m.userData.organico = true; m.userData.forma = 'organico'; } return { object: m }; }
  if (type === 'trigger') { const sz = p.size || [2, 2, 2], m = new THREE.Mesh(boxGeo(sz[0], sz[1], sz[2]), new THREE.MeshBasicNodeMaterial({ color: 0x40ff80, transparent: true, opacity: 0.15, wireframe: true })); m.visible = !!p.visible; return { object: m }; }
  if (type === 'spawn') { const g = new THREE.Group(); return { object: g }; }
  return { object: new THREE.Group() };
}
/** água com contorno orgânico (lago/poça): disco radial com margem irregular, sem cantos retos */
function organicWaterGeo(w, d, seed = 1, irr = 0.16, seg = 64, rings = 10) {
  const pos = [0, 0, 0], uv = [0.5, 0.5], idx = [], bd = [0];
  const raio = a => raioOrganico(a, seed, irr); // mesmo contorno que agua.js usa para escavar a bacia
  for (let j = 1; j <= rings; j++) { const fr = j / rings;
    for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, r = raio(a) * fr, x = Math.cos(a) * w * 0.5 * r, z = Math.sin(a) * d * 0.5 * r; pos.push(x, 0, z); uv.push(x / w + 0.5, z / d + 0.5); bd.push(fr); } }
  for (let i = 0; i < seg; i++) idx.push(0, 1 + (i + 1) % seg, 1 + i);
  for (let j = 1; j < rings; j++) { const a0 = 1 + (j - 1) * seg, b0 = 1 + j * seg;
    for (let i = 0; i < seg; i++) { const i2 = (i + 1) % seg; idx.push(a0 + i, a0 + i2, b0 + i, a0 + i2, b0 + i2, b0 + i); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('borda', new THREE.Float32BufferAttribute(bd, 1)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const hashId = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };

/** cria uma entidade a partir de um spec e coloca na cena (ou sob o pai) */
/** junta as malhas estáticas de um objeto numa malha por material (1 draw call por material em vez de 1 por peça).
 *  Pula portas, personagens, malhas instanciadas/esqueléticas e o que tiver userData.keep. Devolve quantas peças sumiram. */
/** Remove grupos que ficaram vazios depois de mergeStatic (sem malha, luz nem userData) — menos nós para updateMatrixWorld percorrer. */
function pruneEmpty(root) { const rm = []; const walk = o => { let keep = o === root || o.isMesh || o.isLight || o.isCamera || o.isPoints || o.isLine || o.isSprite || Object.keys(o.userData).length > 0; for (const c of [...o.children]) if (walk(c)) keep = true; if (!keep) rm.push(o); return keep; }; walk(root); for (const o of rm) o.removeFromParent(); }
export function mergeStatic(root) {
  root.updateMatrixWorld(true); const inv = root.matrixWorld.clone().invert(), groups = new Map(); let skip = false;
  root.traverse(o => { if (o.userData && (o.userData.door || o.userData.keep)) { o.traverse(c => { c.userData.__nomerge = true; }); } });
  root.traverse(o => { if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.userData.__nomerge || Array.isArray(o.material) || o.morphTargetInfluences || !o.visible) return;
    const g = o.geometry, attrs = ['position', 'normal', 'uv'].filter(a => g.attributes[a]).concat(o.material.vertexColors && g.attributes.color ? ['color'] : []);
    if (!g.attributes.position || !g.attributes.normal) return;
    const key = o.material.uuid + '|' + attrs.join(',') + '|' + o.castShadow + o.receiveShadow + '|' + (o.renderOrder || 0);
    (groups.get(key) || groups.set(key, []).get(key)).push({ o, attrs }); });
  let removed = 0;
  for (const list of groups.values()) { if (list.length < 2) continue;
    const geos = list.map(({ o, attrs }) => { let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); for (const a of Object.keys(g.attributes)) if (!attrs.includes(a)) g.deleteAttribute(a); g.morphAttributes = {}; g.clearGroups();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)); return g; });
    let merged = null; try { merged = mergeGeometries(geos, false); } catch (e) { merged = null; } if (!merged) continue;
    const f = list[0].o, m = new THREE.Mesh(merged, f.material); m.castShadow = f.castShadow; m.receiveShadow = f.receiveShadow; m.renderOrder = f.renderOrder; m.name = 'junto'; root.add(m);
    for (const { o } of list) { o.removeFromParent(); removed++; } }
  return removed;
}
const MERGE_TYPES = new Set(['prefab', 'car', 'bus', 'truck', 'shape', 'rifle', 'pistol', 'spaceship', 'airplane']);

export function spawn(game, s, parent = null) {
  if (!s || !s.type) { warn('objeto sem "type" ignorado: ' + JSON.stringify(s).slice(0, 80)); return null; }
  if (!TYPES.includes(s.type)) warn(`tipo "${s.type}" desconhecido. Tipos: ${TYPES.join(', ')}`);
  if (s.type === 'model') return spawnModel(game, s, parent);
  const built = buildObject(game, s), { object, kit, character, info } = built, p = s.params || {};
  const e = new Entity(game, object, { id: s.id, name: s.name || (s.params && (s.params.prefab || s.params.name)) || s.type, type: s.type, tags: s.tags, spec: s });
  applyTransform(object, s); if (s.visible === false) object.visible = false;
  if (s.castShadow === false) object.traverse(m => { if (m.isMesh) m.castShadow = false; });
  (parent || game.scene).add(object); object.updateMatrixWorld(true);
  e.info = info; e.cull = s.cull || 0;

  // personagem: controlador com colisão
  if (character) { e.character = character; e.ctrl = { position: object.position.clone(), velocity: new THREE.Vector3(), radius: 0.28, height: character.height, stepHeight: 0.4, grounded: true, owner: e }; game.characters.push(e);
    if (p.ai) e.addScript('Agent', typeof p.ai === 'string' ? { mode: p.ai } : p.ai);
    if (p.lines || p.dialogue) e.addScript('NPC', { name: s.name || 'Personagem', lines: p.lines || p.dialogue });
    if (p.chatter) e.addScript('Chatter', { lines: p.chatter, ...(p.chatterOpts || {}) });
    if (s.som3d && game.sons3d) { const L = [].concat(s.som3d); for (const x of L) { const o = typeof x === 'string' ? { id: x, loop: true } : x; e.data.sons3d = (e.data.sons3d || []).concat(game.sons3d.attach(e, o.id, { loop: true, ...o })); } }
    if (p.action) character.play(p.action, 0); }
  // luz
  if (s.type === 'light') { if (p.kind === 'directional') { const d = new THREE.DirectionalLight(color(p.color ?? 0xffffff), p.intensity ?? 2); d.position.set(0, 0, 0); d.target.position.set(...(p.target || [0, -1, 0])); object.add(d, d.target); }
    else e.lights.push(game.lights.add({ type: p.kind || 'point', object, offset: [0, 0, 0], color: p.color, intensity: p.intensity ?? 8, distance: p.distance ?? 10, angle: p.angle ?? 45, penumbra: p.penumbra, target: p.target, shadow: !!p.shadow, flicker: p.flicker, owner: e, priority: p.priority })); }
  // efeito
  if (s.type === 'effect') e.effects.push(game.fx.emit(p.effect || p.kind || 'fire', { object, scale: p.scale ?? 1, owner: e, color: p.color, rate: p.rate }));
  // conteúdo do Kit: luzes, efeitos, interações, portas
  if (kit) {
    for (const L of object.userData.lightDefs || []) e.lights.push(game.lights.add({ type: L.type, object, offset: L.position, ...L.o, target: L.o.target ? new THREE.Vector3(...L.o.target).applyMatrix4(object.matrixWorld).toArray() : undefined, owner: e }));
    for (const F of object.userData.fx || []) e.effects.push(game.fx.emit(F.type, { object, offset: F.position, scale: F.scale ?? 1, owner: e }));
    const it = (object.userData.interact || [])[0]; if (it) e.data.interact = it;
    for (const d of object.userData.doors || []) { const de = new Entity(game, d, { name: d.userData.door.name || 'porta', type: 'door' }); de.colliders = game.physics.addObject(d, de, { auto: true }); de.addScript('Door', { locked: !!d.userData.door.locked, key: d.userData.door.key || '' }); game._addEntity(de); e.data.doors = (e.data.doors || []).concat(de); }
  }
  if (s.type === 'note') e.addScript('Note', { title: p.title || 'Bilhete', text: p.text || '' });
  if (s.type === 'water' && p.reflect !== false && game.reflectWater && (game.settings.quality ?? 1) >= 1) { try { game.reflectWater(object, p); } catch (err) { console.warn('[Nexo] reflexo da água desativado:', err); } }
  if (s.type === 'water') { const sz = p.size || [40, 40], wp = object.getWorldPosition(new THREE.Vector3()), ry = object.rotation.y, hr = Math.hypot(sz[0], sz[1]) / 2, ax = Math.abs(ry) > 1e-3;
    const w = { x0: wp.x - (ax ? hr : sz[0] / 2), x1: wp.x + (ax ? hr : sz[0] / 2), z0: wp.z - (ax ? hr : sz[1] / 2), z1: wp.z + (ax ? hr : sz[1] / 2), level: wp.y, rho: formaAgua(p, wp.x, wp.z, ry), prof: profundidadeAgua(p), entity: e };
    if (p.espuma !== false) try { espumaNoMaterial(object); } catch (err) { console.warn('[Nexo] espuma da água:', err); } game.physics.waters.push(w); e.on('destroy', () => { game.physics.waters = game.physics.waters.filter(x => x !== w); }); }
  if (s.type === 'spawn') { game.spawnPoint = { position: object.position.toArray(), yaw: s.rotation ? s.rotation[1] : 0 }; }
  // física
  const col = built.collider ?? s.collider ?? (s.type === 'trigger' ? 'trigger' : s.type === 'character' || s.type === 'light' || s.type === 'effect' || s.type === 'spawn' || s.type === 'empty' || s.type === 'group' || s.type === 'water' || s.type === 'terrain' || s.type === 'grass' || s.type === 'cloth' || built.rig ? 'none' : 'auto');
  const ph = s.physics || null;
  if (built.shape) e.shape = built.shape;
  if (built.rig) { e.rig = built.rig; e.anim = { speed: 0, phase: 0, t: Math.random() * 10 }; e.addScript('Rig', {}); if (p.ai !== false) e.addScript('Wander', { speed: p.speed ?? built.rig.o.speed ?? 1.2, radius: p.radius ?? 8, fly: !!built.rig.o.fly }); }
  if (built.deferred) { const go = () => { const pos = object.getWorldPosition(new THREE.Vector3()); if (built.deferred === 'grass') e.data.grass = game.grass({ center: [pos.x, pos.z], ...p }); else { e.data.cloth = game.cloth({ position: pos.toArray(), rotation: s.rotation, ...p }); } e.on('destroy', () => (e.data.grass || e.data.cloth).destroy()); }; game._pending.push(Promise.resolve().then(go)); }
  if (ph && (ph.dynamic || ph.mass)) { game._pending.push(Promise.resolve().then(() => e.physics({ ...ph, bounce: ph.bounce ?? ph.restitution }))); } else if (col === 'trigger') {
    e.colliders = game.physics.addObject(object, e, { trigger: true, auto: true, onEnter: a => { for (const sc of e.scripts) sc.onTrigger && sc.onTrigger(a, true); e.emit('enter', a); game.emit('trigger', { entity: e, other: a, entered: true }); }, onExit: a => { for (const sc of e.scripts) sc.onTrigger && sc.onTrigger(a, false); e.emit('exit', a); } });
  } else if (col !== 'none') e.colliders = game.physics.addObject(object, e, { auto: true });
  // desempenho: peças estáticas viram 1 malha por material (carro: ~70 → ~8 draws). "merge": false no objeto desliga.
  if (s.merge !== false && MERGE_TYPES.has(s.type) && !(ph && (ph.dynamic || ph.mass)) && !(s.scripts || []).some(x => /Vehicle|Door|Rig|Airplane|Drive/.test(typeof x === 'string' ? x : x.name))) { try { mergeStatic(object); object.updateMatrixWorld(true); pruneEmpty(object); object.traverse(o => { if (o !== object && !o.userData.__nomerge) o.matrixAutoUpdate = false; }); } catch (err) { console.warn('[Nexo] mergeStatic:', err); } }
  if (built.onSpawn) built.onSpawn(e); // tipos registrados que precisam da entidade já colocada (ex.: "tower")
  // scripts
  for (const sc of s.scripts || []) { const nm = typeof sc === 'string' ? sc : sc.name; e.addScript(nm, typeof sc === 'string' ? {} : (sc.params || {})); }
  // som preso ao objeto: { src, start, end, loop, volume, distance, autoplay }
  if (s.sound) game._pending.push(Promise.resolve().then(() => e.sound(s.sound)));
  // interação declarada no spec
  if (s.interact) e.data.interact = s.interact;
  game._addEntity(e);
  if (info && info.furniture && s.id) (game._derived = game._derived || []).push({ id: s.id, children: info.furniture });
  for (const ch of [...(s.children || []), ...((info && info.children) || [])]) { const c = spawn(game, ch, object); if (c) { c.parent = e; (e.children = e.children || []).push(c); } }
  return e;
}

async function loadGLTF() { const m = await import('three/addons/loaders/GLTFLoader.js'); return new m.GLTFLoader(); }
function spawnModel(game, s, parent) {
  const g = new THREE.Group(), e = new Entity(game, g, { id: s.id, name: s.name || 'modelo', type: 'model', tags: s.tags, spec: s }); applyTransform(g, s); (parent || game.scene).add(g); game._addEntity(e);
  const url = (s.params || {}).url; if (!url) { warn('modelo sem params.url'); return e; }
  game._pending.push(loadGLTF().then(L => L.loadAsync(url)).then(gl => { const root = gl.scene; root.traverse(m => { if (m.isMesh) { m.castShadow = s.castShadow !== false; m.receiveShadow = true; } }); g.add(root); g.updateMatrixWorld(true);
    if (gl.animations && gl.animations.length) { e.mixer = new THREE.AnimationMixer(root); e.clips = gl.animations; const first = (s.params || {}).animation ? gl.animations.find(a => a.name === s.params.animation) : gl.animations[0]; if (first) e.mixer.clipAction(first).play(); game.mixers.push(e); }
    if (s.collider !== 'none') e.colliders = game.physics.addObject(g, e, { auto: true }); }).catch(err => warn(`falha ao carregar modelo ${url}: ${err.message}`)));
  return e;
}

// ---------------------------------------------------------------------------------------------
//  TERRENO
// ---------------------------------------------------------------------------------------------
/** params: { size:200, segments:200, height:8, scale:0.015, seed:1, flat:[[x,z,raio],...], mountains:0..1, water:null|nível,
 *            materials:{ low:'grass', mid:'dirt', high:'rock' } } — define o chão da física */
function terrain(game, p) {
  const size = p.size ?? 200, seg = segs(p.segments ?? Math.min(256, Math.round(size)), 32), H = p.height ?? 8, sc = p.scale ?? 0.015, seed = p.seed ?? 1, flats = p.flat || [[0, 0, 18]], mt = p.mountains ?? 0.3;
  const raw = (x, z) => (fbm(x * sc + 100, z * sc + 100, 65536, 65536, 5, seed) - 0.45) * H * 2 + ridged(x * sc * 0.5 + 50, z * sc * 0.5 + 50, 65536, 65536, 4, seed + 9) * H * 2.5 * mt;
  // flatHeight:'auto' → cada área plana fica na altura natural do próprio lugar (com altura fixa, uma clareira no alto
  // de um morro vira um buraco cercado de paredão); número → todas na mesma altura (padrão 0, como antes)
  const flatY = flats.map(([fx, fz]) => p.flatHeight === 'auto' ? raw(fx, fz) : (p.flatHeight ?? 0));
  const hf0 = (x, z) => { let h = raw(x, z);
    flats.forEach(([fx, fz, r], i) => { const d = Math.hypot(x - fx, z - fz), k = ss(r, r * 2.2, d); h = lerp(flatY[i], h, k); }); return h; };
  // água funda da cena escava a bacia aqui (agua.js) e deixa a margem molhada (canal azul da cor por vértice)
  const { hf, molhado } = p.bacias === false ? { hf: hf0, molhado: null } : cavarTerreno(game, hf0);
  const geo = heightfieldGeo(size, size, seg, seg, hf), pos = geo.attributes.position, nrm = geo.attributes.normal, cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i), n = fbm(x * 0.05 + 7, z * 0.05 + 3, 65536, 65536, 3, seed + 3); cols[i * 3] = ss(0.52, 0.66, n) * (p.dirt ?? 1); cols[i * 3 + 1] = fbm(x * 0.02 + 31, z * 0.02 + 17, 65536, 65536, 3, seed + 5); cols[i * 3 + 2] = molhado ? molhado(x, z) : 0; }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const M = p.materials || {}, tl = texture(M.low || 'grass'), tm = texture(M.mid || 'dirt'), th = texture(M.high || 'rock');
  const { texture: tx, positionWorld, normalWorld, vertexColor, mix, vec3, smoothstep, float, normalMap, uniform } = TSL;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1 }); const uvw = positionWorld.xz;
  // anti-repetição: a mesma textura em duas escalas (uma girada) + variação de tom em baixa frequência
  const rot = v => TSL.vec2(v.x.mul(0.8).sub(v.y.mul(0.6)), v.x.mul(0.6).add(v.y.mul(0.8)));
  const a = mix(tx(tl.map, uvw.div(tl.meters)), tx(tl.map, rot(uvw).div(tl.meters * 3.7)), 0.5), b = mix(tx(tm.map, uvw.div(tm.meters)), tx(tm.map, rot(uvw).div(tm.meters * 2.9)), 0.5), c = tx(th.map, uvw.div(th.meters * 1.5));
  const slope = smoothstep(float(0.72), float(0.55), normalWorld.y), dirtK = vertexColor().r, macro = mix(float(0.78), float(1.18), vertexColor().g);
  const wet = vertexColor().b; // chão molhado na margem: mais escuro e brilhante (reflete o céu e as luzes)
  m.colorNode = mix(mix(a, b, dirtK), c, slope).mul(macro).mul(mix(float(1), float(0.42), wet));
  m.roughnessNode = mix(mix(mix(tx(tl.roughnessMap, uvw.div(tl.meters)).g, tx(tm.roughnessMap, uvw.div(tm.meters)).g, dirtK), float(0.85), slope), float(0.2), wet.mul(0.85));
  m.normalNode = normalMap(tx(tl.normalMap, uvw.div(tl.meters)), uniform(new THREE.Vector2(0.8, 0.8)));
  const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; mesh.castShadow = false; mesh.name = 'terreno'; mesh.userData.noCollide = true; mesh.userData.previewTex = tl.map;
  // física: altura exata do triângulo da grade (bilinear)
  const half = size / 2, cell = size / seg;
  game.physics.ground = (x, z) => { if (Math.abs(x) > half || Math.abs(z) > half) return null; const gx = (x + half) / cell, gz = (z + half) / cell, i = Math.min(seg - 1, Math.floor(gx)), j = Math.min(seg - 1, Math.floor(gz)), fx = gx - i, fz = gz - j, Y = (ii, jj) => pos.getY(jj * (seg + 1) + ii);
    return lerp(lerp(Y(i, j), Y(i + 1, j), fx), lerp(Y(i, j + 1), Y(i + 1, j + 1), fx), fz); };
  game.fx.ground = game.physics.ground; mesh.userData.height = hf;
  return mesh;
}

// ---------------------------------------------------------------------------------------------
//  VALIDAÇÃO (para a IA corrigir o spec): erros com caminho
// ---------------------------------------------------------------------------------------------
export function validateScene(spec) {
  const errors = [], warnings = [], ids = new Set();
  if (!isObj(spec)) return { ok: false, errors: ['a cena deve ser um objeto JSON'], warnings };
  const vec = (v, n, path) => { if (v === undefined) return; if (!Array.isArray(v) || v.length !== n || v.some(x => typeof x !== 'number' || !isFinite(x))) errors.push(`${path}: esperado [${n} números], recebido ${JSON.stringify(v)}`); };
  const walk = (list, base) => (list || []).forEach((o, i) => { const path = `${base}[${i}]`;
    if (!isObj(o)) { errors.push(`${path}: deve ser objeto`); return; } if (!o.type) errors.push(`${path}.type ausente`); else if (!TYPES.includes(o.type)) errors.push(`${path}.type "${o.type}" inválido (use: ${TYPES.join(', ')})`);
    if (o.id) { if (ids.has(o.id)) warnings.push(`${path}.id "${o.id}" repetido`); ids.add(o.id); }
    vec(o.position, 3, path + '.position'); vec(o.rotation, 3, path + '.rotation'); if (Array.isArray(o.scale)) vec(o.scale, 3, path + '.scale');
    if (o.type === 'prefab' && o.params && !PREFABS[o.params.prefab || o.params.name]) errors.push(`${path}.params.prefab "${o.params.prefab || o.params.name}" não é prefab (use: ${Object.keys(PREFABS).join(', ')})`);
    for (const [j, sc] of (o.scripts || []).entries()) { const n = typeof sc === 'string' ? sc : sc && sc.name; if (!n) errors.push(`${path}.scripts[${j}] sem nome`); }
    if (o.type === 'box' && o.params && o.params.size) vec(o.params.size, 3, path + '.params.size');
    walk(o.children, path + '.children'); });
  walk(spec.objects, 'objects');
  return { ok: errors.length === 0, errors, warnings };
}

/** pré-carrega scripts não registrados: arquivos em base/Nome.js ou "source" embutido */
const LOADED = new Set(); // scripts que vieram de arquivo/fonte (podem ser recarregados pelo editor)
export async function preloadScripts(spec, base = './scripts/', reload = false) {
  const want = n => n && (!SCRIPTS[n] || (reload && LOADED.has(n)));
  const need = new Map(); const walk = list => (list || []).forEach(o => { for (const sc of o.scripts || []) { const n = typeof sc === 'string' ? sc : sc.name; if (want(n)) need.set(n, typeof sc === 'object' ? sc.source : null); } walk(o.children); }); walk(spec.objects);
  for (const [n, src] of Object.entries(spec.scriptSources || {})) if (want(n)) need.set(n, src);
  await Promise.all([...need].map(async ([n, src]) => {
    try { const url = src ? URL.createObjectURL(new Blob([src], { type: 'text/javascript' })) : new URL(base + n + '.js', location.href).href + '?v=' + Date.now(); const mod = await import(url); registerScript(n, mod.default || mod[n]); LOADED.add(n); }
    catch (e) { warn(`script "${n}" não encontrado/inválido (${e.message}). Crie ${base}${n}.js com "export default { update(dt) { ... } }"`); }
  }));
}
