/*! Nexo · scanner de ambientes por foto (PRISMA 3D) → cena Nexo editável.
 *
 *  O scanner (modulos/scanner, rodado pelo Nexo Studio) transforma 1+ fotos num `scene_ir.json` métrico:
 *  cômodo (piso, teto, paredes com janelas/portas), objetos com tamanho, cor, material e sub-peças.
 *  Este módulo converte isso em objetos de cena comuns — cada móvel vira um objeto que você move, gira,
 *  apaga ou troca no editor (ou por código).
 *
 *    const ir = await game.scan.photo(arquivo)            // foto → scene_ir (precisa do Nexo Studio aberto)
 *    game.scan.load(ir, { at: [0, 0, 0] })                // cria tudo na cena
 *    const objetos = game.scan.toScene(ir)                // ou: só a lista de objetos para o scene.json
 *    { "type": "scan", "params": { "src": "scans/sala.json" } }   // no scene.json: carrega um scan inteiro
 *
 *  Para a IA: o scene_ir traz medidas reais (metros). Use-as como verdade e só ajuste o que a foto não mostra.
 */
import { THREE, PI, warn } from './core.js';
const D2R = PI / 180;
import { F, Model } from './forge.js';
import { registerObjectType } from './scene.js';

// material do scanner → preset Nexo
const MAT = {
  wood_planks: 'floorWood', wood_oak: 'wood', wood_walnut: 'woodDark', wood_dark: 'woodDark', wood_light: 'wood', parquet: 'parquet',
  plaster_matte: 'plaster', paint: 'paint', concrete: 'concrete', brick: 'brick', tile: 'tiles', ceramic: 'ceramic', marble: 'marble', terracotta: 'ceramic',
  fabric_linen: 'fabric', fabric_velvet: 'velvet', fabric_boucle: 'fabric', rug_woven: 'carpet', carpet: 'carpet', leather: 'leather', rattan: 'wood',
  metal_brushed: 'brushedSteel', metal_dark: 'iron', metal: 'metal', chrome: 'chrome', glass: 'glass', screen_glass: 'screen', foliage: 'foliage',
  chalkboard: 'matte', speckled: 'terrazzo', plastic: 'plastic', stone: 'stone',
};
export const scanMaterial = (id, fallback = 'default') => MAT[id] || (id && MAT[id.split('_')[0]]) || fallback;

const N = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);

/** uma sub-peça do scanner → Shape (coordenadas locais do objeto, y=0 na base) */
function part(sp) {
  const t = sp.type || 'box'; let s, h = 0;
  if (t === 'box' || t === 'roundedBox' || t === 'cushion') { const [w, hh, d] = sp.size || [0.5, 0.5, 0.5]; h = hh;
    const bev = t === 'cushion' ? Math.min(w, hh, d) * Math.min(0.45, 0.2 + N(sp.puff, 0.25)) : t === 'roundedBox' ? Math.min(N(sp.radius, 0.02), Math.min(w, hh, d) * 0.45) : 0;
    s = F.cube(Math.max(0.005, w), Math.max(0.005, hh), Math.max(0.005, d), bev > 0.002 ? { bevel: bev, seg: 3 } : {}); }
  else if (t === 'cylinder') { h = N(sp.height, 0.5); const rt = N(sp.radiusTop, N(sp.radius, 0.1)), rb = N(sp.radiusBottom, N(sp.radius, 0.1)); s = F.cyl(rt, rb, h, { seg: 24 }); }
  else if (t === 'cone') { h = N(sp.height, 0.5); s = F.cone(N(sp.radius, 0.2), h, { seg: 24 }); }
  else if (t === 'sphere') { const r = N(sp.radius, 0.2); s = F.sphere(r, { seg: 20 }); if (sp.scale) s.scale(...sp.scale); h = r * 2 * (sp.scale ? sp.scale[1] : 1); }
  else if (t === 'capsule') { const r = N(sp.radius, 0.1), L = N(sp.length, 0.4); s = F.capsule(r, L); h = L + r * 2; }
  else if (t === 'torus') { s = F.torus(N(sp.radius, 0.3), N(sp.tube, 0.05)); h = N(sp.tube, 0.05) * 2; }
  else if (t === 'plane') { const [w, d] = sp.size || [1, 1]; s = F.cube(w, 0.01, d); h = 0.01; }
  else if (t === 'lathe') { const prof = (sp.profile || [[0, 0], [0.1, 0], [0.1, 0.3], [0, 0.3]]).map(([r, y]) => [Math.max(0.001, r), y]); s = F.lathe(prof, { seg: 28 }); const ys = prof.map(p => p[1]); h = Math.max(...ys) - Math.min(...ys); s.move(0, -Math.min(...ys) - h / 2, 0); }
  else if (t === 'wedge') { const [w, hh, d] = sp.size || [0.5, 0.5, 0.5]; h = hh; s = F.extrude([[-d / 2, -hh / 2], [d / 2, -hh / 2], [-d / 2, hh / 2]], w).rot(0, 90, 0); }
  else { const [w, hh, d] = sp.size || [0.3, 0.3, 0.3]; h = hh; s = F.cube(w, hh, d); }
  const preset = scanMaterial(sp.material, t === 'cushion' ? 'fabric' : 'default'), mo = { color: sp.color || '#bbbbbb' };
  if (sp.opacity !== undefined && sp.opacity < 1) { mo.opacity = sp.opacity; mo.transparent = true; }
  if (sp.emissive) { mo.emissive = sp.emissive; mo.emissiveIntensity = N(sp.emissiveIntensity, 0.5); }
  if (preset === 'screen') s.mat('matte', { color: '#0b0d10', roughness: 0.25 }); else s.mat(preset, mo);
  if (sp.rotation) s.rot(sp.rotation[0] / D2R, sp.rotation[1] / D2R, sp.rotation[2] / D2R);
  const p = sp.position || [0, 0, 0]; s.move(p[0], p[1] + (sp.anchor === 'bottom' ? h / 2 : 0), p[2]);
  return s;
}

/** objeto do scanner → Model (origem = centro da base, sem rotação: a rotação fica no objeto de cena) */
export function scanObjectModel(o) {
  const m = new Model(o.label_pt || o.label || 'objeto').optimize(true), parts = o.parts || o.sub_primitives || [];
  if (parts.length) parts.forEach((sp, i) => { try { m.add(sp.part ? sp.part + '_' + i : 'p' + i, part(sp)); } catch (e) { warn('scan: peça ignorada ' + e.message); } });
  else { const [w, h, d] = o.size || (o.transform && o.transform.size_whd) || [0.5, 0.5, 0.5]; const c = (o.colors && o.colors.primary_hex) || o.color || '#aaaaaa';
    m.add('corpo', F.cube(w, h, d, { bevel: Math.min(0.02, Math.min(w, h, d) * 0.2) }).mat(scanMaterial(o.material || (o.texture && o.texture.material_id)), { color: c }).move(0, h / 2, 0)); }
  return m;
}

/** parede com aberturas (janelas/portas) em pedaços de caixa + vidro */
function wallModel(w, room) {
  const W = N(w.width, 4), H = N(w.height, room.h), T = N(w.thickness, 0.14), col = (w.colors && w.colors.primary_hex) || '#cfc8bb';
  const mat = scanMaterial(w.texture && w.texture.material_id, 'plaster'), m = new Model(w.name || w.id || 'parede');
  const ops = (w.openings || []).map(o => ({ x0: N(o.offsetX) - N(o.width, 1) / 2, x1: N(o.offsetX) + N(o.width, 1) / 2, y0: o.type === 'door' ? 0 : N(o.offsetY, 1.2) - N(o.height, 1) / 2, y1: o.type === 'door' ? N(o.height, 2.1) : N(o.offsetY, 1.2) + N(o.height, 1) / 2, o }))
    .map(o => ({ ...o, x0: Math.max(-W / 2 + 0.05, o.x0), x1: Math.min(W / 2 - 0.05, o.x1), y1: Math.min(H - 0.03, o.y1) })).sort((a, b) => a.x0 - b.x0);
  m.colliders = [];
  const box = (name, x0, x1, y0, y1) => { if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return; m.add(name, F.cube(x1 - x0, y1 - y0, T).mat(mat, { color: col }).move((x0 + x1) / 2, (y0 + y1) / 2, 0)); m.colliders.push({ c: [(x0 + x1) / 2, (y0 + y1) / 2, 0], s: [x1 - x0, y1 - y0, T] }); };
  let x = -W / 2, i = 0;
  for (const o of ops) { box('seg' + i++, x, o.x0, 0, H); box('baixo' + i, o.x0, o.x1, 0, o.y0); box('cima' + i, o.x0, o.x1, o.y1, H);
    const fc = o.o.frame_color || '#e8e4dc', fw = 0.05;
    for (const [nx, a, b, c, d] of [['l', o.x0, o.x0 + fw, o.y0, o.y1], ['r', o.x1 - fw, o.x1, o.y0, o.y1], ['t', o.x0, o.x1, o.y1 - fw, o.y1], ...(o.o.type === 'door' ? [] : [['b', o.x0, o.x1, o.y0, o.y0 + fw]])])
      m.add('moldura' + nx + i, F.cube(b - a, d - c, T + 0.02).mat('woodVarnish', { color: fc }).move((a + b) / 2, (c + d) / 2, 0));
    if (o.o.type !== 'door') m.colliders.push({ c: [(o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, 0], s: [o.x1 - o.x0, o.y1 - o.y0, T] });
    if (o.o.type !== 'door') m.add('vidro' + i, F.cube(o.x1 - o.x0 - fw * 2, o.y1 - o.y0 - fw * 2, 0.01).mat('glass', {}).move((o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, 0));
    x = o.x1; }
  box('seg' + i, x, W / 2, 0, H);
  return m;
}

/** cômodo (piso, teto opcional, paredes) → Model na origem do scan */
export function scanRoomModel(arch, o = {}) {
  const m = new Model('comodo').optimize(true), fl = arch.floor || {}, ce = arch.ceiling, h = N(ce && ce.y, 2.6);
  const cols = m.colliders = [], box = (c, sz, mat4 = null) => { const M = new THREE.Matrix4().makeTranslation(c[0], c[1], c[2]); if (mat4) M.premultiply(mat4); cols.push({ matrix: M, size: sz }); };
  const [fw, fd] = fl.size_wd || [4, 4], fp = fl.position || [0, 0, 0];
  box([fp[0], -N(fl.thickness, 0.12) / 2, fp[2]], [fw, N(fl.thickness, 0.12), fd]);
  m.add('piso', F.cube(fw, N(fl.thickness, 0.12), fd).mat(scanMaterial(fl.texture && fl.texture.material_id, 'floorWood'), { color: (fl.colors && fl.colors.primary_hex) || '#b08a64' }).move(fp[0], -N(fl.thickness, 0.12) / 2, fp[2]));
  if (ce && o.ceiling !== false) { const [cw, cd] = ce.size_wd || [fw, fd], cp = ce.position || [0, h, 0];
    box([cp[0], h + N(ce.thickness, 0.12) / 2, cp[2]], [cw, N(ce.thickness, 0.12), cd]);
    m.add('teto', F.cube(cw, N(ce.thickness, 0.12), cd).mat('ceiling', { color: (ce.colors && ce.colors.primary_hex) || '#eeeeee' }).move(cp[0], h + N(ce.thickness, 0.12) / 2, cp[2])); }
  for (const w of arch.walls || []) { const wm = wallModel(w, { h }), p = w.position || [0, 0, 0], r = w.rotation || [0, 0, 0];
    const W4 = new THREE.Matrix4().compose(new THREE.Vector3(p[0], p[1], p[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ')), new THREE.Vector3(1, 1, 1)); for (const c of wm.colliders) box(c.c, c.s, W4);
    wm.rot(r[0] / D2R, r[1] / D2R, r[2] / D2R).move(p[0], p[1], p[2]); for (const it of wm.items) m.add((w.id || 'parede') + '_' + it.name, it.item); }
  return m;
}

/** scene_ir → lista de objetos de cena (para o scene.json / editor). o.at desloca tudo; o.ceiling:false tira o teto. */
export function scanToScene(ir, o = {}) {
  if (!ir || !ir.architecture) throw new Error('scan: scene_ir inválido (falta "architecture")');
  const at = o.at || [0, 0, 0], add = (p) => [N(p[0]) + at[0], N(p[1]) + at[1], N(p[2]) + at[2]], out = [];
  const tag = o.tag || 'scan';
  out.push({ type: 'scanRoom', name: o.name || (ir.meta && ir.meta.name) || 'Cômodo escaneado', position: add([0, 0, 0]), tags: [tag], params: { architecture: ir.architecture, ceiling: o.ceiling ?? !o.open, light: ir.lighting_estimate || null } });
  const count = {};
  for (const ob of ir.objects || []) { if (ob.visible === false) continue; const t = ob.transform || {}, pb = t.position_bottom || t.position_center || [0, 0, 0];
    const base = ob.label_pt || ob.label || 'Objeto'; count[base] = (count[base] || 0) + 1; const name = count[base] > 1 ? `${base} ${count[base]}` : base;
    const rot = t.rotation_euler_rad || [0, 0, 0], inferred = ob.source === 'inferred' || !!ob.inferred_reason;
    out.push({ type: 'scanObject', name, position: add(pb), rotation: [rot[0] / D2R, rot[1] / D2R, rot[2] / D2R], tags: [tag, ob.category || 'objeto', ...(inferred ? ['suposto'] : [])],
      params: { label: ob.label, category: ob.category, size: t.size_whd, color: ob.colors && ob.colors.primary_hex, material: ob.texture && ob.texture.material_id, parts: ob.sub_primitives || [], confidence: ob.confidence, placement: ob.placement },
      collider: ob.placement === 'wall' || ob.placement === 'ceiling' || /curtain|cortina|ceiling|teto|pillow|almofada|cup|x[ií]cara|picture|quadro/i.test(ob.label + ' ' + (ob.label_pt || '')) || ob.category === 'textile' && (t.size_whd || [0, 1])[1] < 0.05 ? 'none' : 'box' });
  }
  const L = ir.lighting_estimate; if (L && L.key_position && o.lights !== false) out.push({ type: 'light', name: 'Luz da janela', position: add(L.key_position.map((v, i) => i === 1 ? Math.min(v, 2.3) : v * 0.8)), tags: [tag], params: { kind: 'point', color: L.key_hex || '#fff4e0', intensity: 6 * N(L.key_intensity, 1), distance: 9, bulb: false } });
  return out;
}

registerObjectType('scanObject', (game, s) => ({ object: scanObjectModel({ ...s.params, label_pt: s.name }).mesh() }));
registerObjectType('scanRoom', (game, s) => { const m = scanRoomModel(s.params.architecture || {}, s.params), o = m.mesh(); o.userData.colliders = m.colliders; return { object: o }; });
// { type:'scan', params:{ src:'scans/sala.json' | ir:{...} } } → carrega um scan inteiro como filhos deste objeto
registerObjectType('scan', (game, s) => { const g = new THREE.Group(); g.name = s.name || 'scan';
  const go = async () => { try { const ir = s.params.ir || await (await fetch(s.params.src)).json(); for (const ob of scanToScene(ir, s.params)) { const sp = { ...ob }; const e = game.spawn(sp); if (e && e.object) { g.attach(e.object); } } } catch (e) { warn('scan: ' + e.message); } };
  setTimeout(go, 0); return { object: g }; });

export function installScan(game) {
  const api = game.scan = {
    toScene: scanToScene, objectModel: scanObjectModel, roomModel: scanRoomModel, material: scanMaterial,
    /** cria o ambiente escaneado: ir (objeto) ou URL de um scene_ir.json; devolve as entidades */
    async load(ir, o = {}) { if (typeof ir === 'string') ir = await (await fetch(ir)).json(); return scanToScene(ir, o).map(s => game.spawn(s)); },
    /** foto(s) → scene_ir pelo Nexo Studio (servidor local). files: File | Blob | URL | [..]. o.mode: 'fast' | 'balanced' | 'ultra' */
    async photo(files, o = {}) {
      const base = o.server || game.studioURL || '', fd = new FormData(), list = Array.isArray(files) ? files : [files];
      for (const [i, f] of list.entries()) { const b = typeof f === 'string' ? await (await fetch(f)).blob() : f; fd.append('files', b, b.name || `foto${i}.jpg`); }
      fd.append('mode', o.mode || 'fast'); if (o.name) fd.append('name', o.name);
      const r = await fetch(base + '/api/scan', { method: 'POST', body: fd }); if (!r.ok) throw new Error('scan: ' + (await r.text()));
      return r.json();
    },
  };
  return api;
}
