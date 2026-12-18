/*! Nexo · construções complexas prontas: prédios com corredor e salas mobiliadas por tipo (escola, hospital,
 *  escritório, casa), ruas com calçada e faixas, cercas com portão, espalhamento de vegetação/objetos num só lote.
 *  Tudo escreve num Kit — um prédio inteiro vira poucas malhas (um lote por material). */
import { THREE, PI, deg, warn, color, rng } from './core.js';
import { walls, slab, stairs, roof } from './builder.js';
import { PREFABS } from './props.js';

const C = (c, k) => new THREE.Color(color(c)).multiplyScalar(k);
/** coloca um prefab dentro do kit (x, z no referencial atual; ry em radianos) */
export function put(k, name, x, z, ry = 0, params = {}, r = rng(1), y = 0) {
  const P = PREFABS[name]; if (!P) { warn(`prefab "${name}" não existe`); return; }
  k.push(x, y, z, ry);
  if (k.recordFurniture) { const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(); k.top.decompose(pos, q, sc); const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); const clean = {}; for (const [a, b] of Object.entries(params)) if (typeof b !== 'function') clean[a] = b;
    k.recordFurniture.push({ type: 'prefab', name: name, params: { prefab: name, ...clean }, position: [pos.x, pos.y, pos.z].map(v => +v.toFixed(3)), rotation: [0, +(e.y * 180 / Math.PI).toFixed(1), 0] }); }
  else P.build(k, { ...P.params, ...params }, r);
  k.pop();
}

// ---------------------------------------------------------------------------------------------
//  MOBÍLIA POR TIPO DE SALA
//  referencial da sala: x ∈ [0,w], z ∈ [0,d]; a porta fica no lado z = d; y = 0 é o piso.
// ---------------------------------------------------------------------------------------------
const board = (k, x, z, w, ry, col = 0x2f4a3a) => { k.push(x, 0, z, ry); k.box('paint', w + 0.1, 1.3, 0.04, 0, 1.55, 0.02, { color: 0x8a6a4c }); k.box('matte', w, 1.2, 0.02, 0, 1.55, 0.045, { color: col, r: 0.9 }); k.box('paint', w, 0.05, 0.08, 0, 0.93, 0.08, { color: 0x8a6a4c }); k.pop(); };
const stall = (k, x0, z0, w, d) => { k.box('paint', 0.04, 1.9, d, x0, 1.05, z0 + d / 2, { color: 0x6a8aa0 }); k.box('paint', w, 1.9, 0.04, x0 + w / 2, 1.05, z0 + d, { color: 0x6a8aa0 }); k.box('ceramic', 0.38, 0.4, 0.55, x0 + w / 2, 0.2, z0 + 0.35, { color: 0xf4f4f0 }); k.box('ceramic', 0.4, 0.45, 0.18, x0 + w / 2, 0.55, z0 + 0.1, { color: 0xf4f4f0 }); };

export const FURNISH = {
  empty() { },
  classroom(k, w, d, r) {
    board(k, 0.15, d / 2, Math.min(3.2, d - 1.6), PI / 2);
    put(k, 'desk', 1.3, d / 2 - 0.9, -PI / 2, { w: 1.2, d: 0.6 }, r); put(k, 'officeChair', 0.75, d / 2 - 0.9, PI / 2, {}, r);
    const cols = Math.max(1, Math.floor((w - 3) / 1.25)), rows = Math.max(1, Math.floor((d - 1.4) / 1.15));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const x = 2.8 + i * 1.25, z = 0.9 + j * 1.15; if (x > w - 0.6) continue;
      const mess = r.range(-0.08, 0.08); put(k, 'desk', x, z, -PI / 2 + mess, { w: 0.7, d: 0.5, h: 0.72, drawers: false, color: 0xc8a57c }, r); put(k, 'chair', x + 0.48, z + r.range(-0.05, 0.05), -PI / 2 + r.range(-0.3, 0.3), { color: r.pick([0x2f5d8a, 0x3a7a4a, 0x8a3a2a]) }, r); }
    put(k, 'bookshelf', w - 0.25, 0.7, -PI / 2, {}, r); put(k, 'trashCan', 0.4, d - 0.5, 0, {}, r);
  },
  office(k, w, d, r) {
    const n = Math.max(1, Math.floor(w / 2.4));
    for (let i = 0; i < n; i++) { const x = (i + 0.5) * w / n; put(k, 'desk', x, 1.0, PI, {}, r); put(k, 'computer', x, 1.0, PI, {}, r, 0.75); put(k, 'officeChair', x + r.range(-0.1, 0.1), 1.6, PI + r.range(-0.4, 0.4), {}, r); }
    put(k, 'cabinet', 0.3, d - 1.3, PI / 2, {}, r); put(k, 'bookshelf', w - 0.2, d / 2, -PI / 2, {}, r); put(k, 'plant', w - 0.5, d - 0.6, 0, {}, r); put(k, 'trashCan', 0.5, 2.0, 0, {}, r);
  },
  library(k, w, d, r) {
    for (let x = 0.7; x < w - 0.5; x += 1.05) put(k, 'bookshelf', x, 0.2, 0, { w: 1.0, h: 2.2 }, r);
    for (let x = 1.4; x < w - 1.2; x += 2.6) for (let z = 2.2; z < d - 1.6; z += 2.4) { put(k, 'bookshelf', x, z, 0, { w: 1.0, h: 1.6, d: 0.32 }, r); put(k, 'bookshelf', x, z + 0.34, PI, { w: 1.0, h: 1.6, d: 0.32 }, r); }
    put(k, 'table', w - 1.4, d - 1.5, 0, { w: 1.6, d: 0.9 }, r); for (const dx of [-0.5, 0.5]) { put(k, 'chair', w - 1.4 + dx, d - 2.05, 0, {}, r); put(k, 'chair', w - 1.4 + dx, d - 0.95, PI, {}, r); }
    put(k, 'rug', w / 2, d - 1.4, 0, { w: 2.4, d: 1.6, color: 0x6a2a2a }, r, 0.005); put(k, 'tableLamp', w - 1.9, d - 1.5, 0, {}, r, 0.76);
  },
  bathroom(k, w, d, r) {
    const n = Math.max(1, Math.floor((w - 0.3) / 1.1)); for (let i = 0; i < n; i++) stall(k, 0.15 + i * 1.1, 0.1, 1.05, 1.5);
    k.box('marble', w - 0.6, 0.06, 0.55, w / 2, 0.85, d - 1.2, { color: 0xe8e8e4 }); k.solid(w - 0.6, 0.9, 0.55, w / 2, 0.45, d - 1.2);
    for (let x = 0.8; x < w - 0.5; x += 0.9) { k.box('ceramic', 0.45, 0.12, 0.38, x, 0.9, d - 1.2, { color: 0xffffff }); k.box('mirror', 0.6, 0.8, 0.02, x, 1.55, d - 1.48 + 0.0, {}); }
    k.box('tiles', w - 0.02, 1.4, 0.02, w / 2, 0.7, 0.02, { color: 0xdfe8ec });
  },
  storage(k, w, d, r) {
    for (let x = 0.6; x < w - 0.4; x += 1.1) { put(k, 'cabinet', x, 0.3, 0, { color: 0x7a8088, material: 'metal' }, r); }
    for (let i = 0; i < 8; i++) { const x = r.range(0.8, w - 0.8), z = r.range(1.4, d - 1.2); if (r.chance(0.5)) put(k, 'crate', x, z, r.range(0, PI), { size: r.range(0.45, 0.8) }, r); else put(k, 'barrel', x, z, 0, { color: r.pick([0x3a6a4a, 0x7a3a2a, 0x3a4a6a]) }, r); }
  },
  lobby(k, w, d, r) {
    put(k, 'counter', w / 2, 1.3, PI, { w: Math.min(3, w - 1.5), sink: false, color: 0x8a6a4c, top: 'marble' }, r); put(k, 'computer', w / 2 - 0.5, 1.25, PI, {}, r, 0.9); put(k, 'officeChair', w / 2, 0.6, 0, {}, r);
    put(k, 'sofa', 0.6, d - 1.6, PI / 2, {}, r); put(k, 'sofa', w - 0.6, d - 1.6, -PI / 2, {}, r); put(k, 'plant', 0.5, 0.5, 0, {}, r); put(k, 'plant', w - 0.5, 0.5, 0, {}, r); put(k, 'rug', w / 2, d - 1.8, 0, { w: 2.6, d: 1.8 }, r, 0.005);
  },
  cafeteria(k, w, d, r) {
    put(k, 'counter', w / 2, 0.4, 0, { w: Math.min(4, w - 1), sink: true }, r); put(k, 'fridge', w - 0.5, 0.45, 0, {}, r);
    for (let x = 1.4; x < w - 0.8; x += 2.2) for (let z = 2.2; z < d - 0.9; z += 1.9) { put(k, 'table', x, z, 0, { w: 1.4, d: 0.8 }, r); for (const dx of [-0.35, 0.35]) { put(k, 'chair', x + dx, z - 0.6, 0, {}, r); put(k, 'chair', x + dx, z + 0.6, PI, {}, r); } }
  },
  ward(k, w, d, r) {
    const n = Math.max(1, Math.floor(w / 2.3));
    for (let i = 0; i < n; i++) { const x = (i + 0.5) * w / n; put(k, 'bed', x, 1.15, 0, { w: 1.0, l: 2.0, blanket: 0x8aa8c0, frame: 0xd8dce0 }, r); put(k, 'cabinet', x + 0.8, 0.3, 0, { w: 0.45, h: 0.8, d: 0.4, color: 0xe8e8e8 }, r); k.box('fabric', 0.02, 1.9, 2.0, x + 1.1, 1.1, 1.2, { color: 0x9ab8c8 }); }
  },
  lab(k, w, d, r) {
    put(k, 'counter', w / 2, 0.35, 0, { w: w - 1, sink: true, color: 0xe8e8e8, top: 'marble', topColor: 0x2a2a2a }, r);
    for (let x = 1.6; x < w - 1; x += 2.6) { put(k, 'counter', x, d / 2, 0, { w: 2, sink: false, color: 0xe8e8e8, top: 'marble', topColor: 0x2a2a2a }, r); put(k, 'stool', x - 0.5, d / 2 + 0.6, 0, {}, r); put(k, 'stool', x + 0.5, d / 2 + 0.6, 0, {}, r); put(k, 'computer', x, d / 2, 0, {}, r, 0.9); }
    put(k, 'cabinet', w - 0.3, d - 1.4, -PI / 2, { color: 0xe0e0e0 }, r);
  },
  bedroom(k, w, d, r) { put(k, 'bed', w / 2, 1.2, 0, {}, r); put(k, 'wardrobe', 0.4, d - 1.6, PI / 2, {}, r); put(k, 'desk', w - 0.4, d / 2 + 0.3, -PI / 2, {}, r); put(k, 'chair', w - 0.95, d / 2 + 0.3, PI / 2, {}, r); put(k, 'rug', w / 2, 2.8, 0, {}, r, 0.005); put(k, 'tableLamp', w / 2 + 1.1, 0.4, 0, {}, r, 0.5); put(k, 'cabinet', w / 2 + 1.1, 0.4, 0, { w: 0.45, h: 0.5, d: 0.4 }, r); },
  kitchen(k, w, d, r) { put(k, 'counter', w / 2, 0.35, 0, { w: Math.min(3, w - 1.4) }, r); put(k, 'fridge', w - 0.45, 0.45, 0, {}, r); put(k, 'stove', 0.5, 0.4, 0, {}, r); put(k, 'table', w / 2, d / 2 + 0.4, 0, {}, r); for (const s of [-1, 1]) put(k, 'chair', w / 2 + s * 0.4, d / 2 + 0.4 - s * 0.6, s < 0 ? 0 : PI, {}, r); },
  living(k, w, d, r) { put(k, 'sofa', w / 2, 0.7, 0, {}, r); put(k, 'rug', w / 2, d / 2, 0, {}, r, 0.005); put(k, 'tv', w / 2, d - 0.35, PI, {}, r); put(k, 'armchair', 0.8, d / 2, PI / 2, {}, r); put(k, 'floorLamp', 0.5, 0.5, 0, {}, r); put(k, 'plant', w - 0.5, 0.5, 0, {}, r); put(k, 'bookshelf', w - 0.2, d / 2, -PI / 2, {}, r); },
  meeting(k, w, d, r) { put(k, 'table', w / 2, d / 2, 0, { w: Math.min(3.6, w - 2), d: 1.2 }, r); const n = Math.floor(Math.min(3.6, w - 2) / 0.8); for (let i = 0; i < n; i++) { const x = w / 2 - (n - 1) * 0.4 + i * 0.8; put(k, 'officeChair', x, d / 2 - 0.85, 0, {}, r); put(k, 'officeChair', x, d / 2 + 0.85, PI, {}, r); } board(k, w / 2, 0.15, 2.4, 0, 0xf4f4f0); put(k, 'plant', w - 0.5, d - 0.6, 0, {}, r); },
  stairs() { },
};
export const ROOM_TYPES = Object.keys(FURNISH);

// cores/pisos padrão por tipo de sala
const ROOM_STYLE = {
  classroom: { floor: 'tiles', floorColor: 0xd8d2c4 }, office: { floor: 'carpet', floorColor: 0x5a6a7a }, library: { floor: 'parquet' }, bathroom: { floor: 'tiles', floorColor: 0xe8ecee, wall: 0xdfe8ec },
  storage: { floor: 'concrete' }, lobby: { floor: 'marble' }, cafeteria: { floor: 'tiles', floorColor: 0xe6dccb }, ward: { floor: 'tiles', floorColor: 0xe6ecea, wall: 0xe6efec }, lab: { floor: 'tiles', floorColor: 0xf0f0f0, wall: 0xf2f4f4 },
  bedroom: { floor: 'parquet' }, kitchen: { floor: 'tiles' }, living: { floor: 'parquet' }, meeting: { floor: 'carpet', floorColor: 0x6a5a4a }, empty: { floor: 'concrete' }, stairs: { floor: 'concrete' },
};

// ---------------------------------------------------------------------------------------------
//  PRÉDIO COM CORREDOR (escola, hospital, escritório, hotel...)
// ---------------------------------------------------------------------------------------------
/**
 * facility(k, { rooms:[...frente], back:[...fundos], bay:7, roomDepth:6.5, corridor:2.8, floors:1, floorHeight:3.4,
 *               floorsRooms: [ { rooms, back } por andar ] (opcional), material:'brick', color, inside:'plaster', insideColor,
 *               corridorColor, corridorFloor:'terrazzo', corridorLights:'on'|'off'|'flicker', entrance:'south'|'ends'|'both',
 *               windows:{ width, height, sill }, roof:'flat'|'gable'|'hip', roofColor, seed })
 * Cada sala: 'classroom' ou { type, span:2, name, light:'on'|'off'|'flicker', items:[{ type:'note', at:[x,z], ... }] }
 * Referencial: x ∈ [0, L] ao longo do corredor; fundos z ∈ [0, D]; corredor z ∈ [D, D+C]; frente z ∈ [D+C, 2D+C] (sul).
 */
export function facility(k, o) {
  const bay = o.bay ?? 7, D = o.roomDepth ?? 6.5, Cw = o.corridor ?? 2.8, N = Math.max(1, o.floors ?? 1), FH = o.floorHeight ?? 3.4, t = o.thickness ?? 0.25, ti = 0.14;
  const r = rng(o.seed ?? 7), norm = x => typeof x === 'string' ? { type: x } : { ...x };
  const floorsSpec = []; for (let f = 0; f < N; f++) { const fs = (o.floorsRooms || [])[f] || {}; floorsSpec.push({ front: (fs.rooms || o.rooms || ['office', 'office', 'office']).map(norm), back: (fs.back || o.back || ['office', 'office', 'office']).map(norm) }); }
  const rowLen = row => row.reduce((a, b) => a + (b.width ?? bay * (b.span || 1)), 0);
  const L = Math.max(...floorsSpec.map(f => Math.max(rowLen(f.front), rowLen(f.back))), bay), DD = 2 * D + Cw;
  const win = { width: 1.6, height: 1.5, sill: 0.9, ...(o.windows || {}) };
  const entrance = o.entrance || 'south', inside = o.inside || 'plaster', inCol = o.insideColor ?? 0xe8e2d6, corCol = o.corridorColor ?? 0xd8d2c2;
  const info = { w: L, d: DD, floors: N, floorHeight: FH, rooms: [], children: [] };
  // escada: se houver mais de um andar, a última sala dos fundos vira caixa de escada
  const stairX = L - Math.min(bay, 3.2) + 1.0, stairW = 1.3, stairRun = Math.min(D - 0.8, FH / 0.175 * 0.27);
  for (let f = 0; f < N; f++) {
    const y = f * FH, { front, back } = floorsSpec[f];
    // layout das salas
    const place = (row, z0, isFront) => { let x = 0; return row.map((rm, i) => { let w = rm.width ?? bay * (rm.span || 1); if (i === row.length - 1) w = L - x; const R = { ...rm, x0: x, x1: x + w, z0, z1: z0 + D, front: isFront, floor: f }; x += w; return R; }); };
    const B = place(back, 0, false), F = place(front, D + Cw, true);
    if (N > 1) { const last = B[B.length - 1]; last.type = 'stairs'; }
    const hasLobby = F.some(R => R.type === 'lobby');
    // ---- paredes externas (caminho fechado: norte, leste, sul, oeste)
    const ops = [[], [], [], []];
    for (const R of B) if (R.type !== 'stairs' || true) { const cx = (R.x0 + R.x1) / 2, n = R.x1 - R.x0 > 9 ? 2 : 1; for (let i = 0; i < n; i++) ops[0].push({ type: 'window', at: R.x0 + (R.x1 - R.x0) * (i + 0.5) / n, ...win }); void cx; }
    for (const R of F) { const n = R.x1 - R.x0 > 9 ? 2 : 1; for (let i = 0; i < n; i++) { const at = L - (R.x0 + (R.x1 - R.x0) * (i + 0.5) / n); if (f === 0 && R.type === 'lobby') { ops[2].push({ type: 'door', at: L - (R.x0 + R.x1) / 2, width: 1.8, height: 2.4, inward: true, color: 0x5a3a24 }); break; } ops[2].push({ type: 'window', at, ...win }); } }
    if (f === 0 && (entrance === 'ends' || entrance === 'both' || !hasLobby)) { ops[1].push({ type: 'door', at: D + Cw / 2, width: 1.6, height: 2.3, color: 0x5a3a24 }); ops[3].push({ type: 'door', at: D + Cw / 2, width: 1.6, height: 2.3, color: 0x5a3a24 }); }
    else { ops[1].push({ type: 'window', at: D + Cw / 2, width: 1.2, height: 1.4, sill: 1.0 }); ops[3].push({ type: 'window', at: D + Cw / 2, width: 1.2, height: 1.4, sill: 1.0 }); }
    walls(k, { path: [[0, 0], [L, 0], [L, DD], [0, DD]], closed: true, y, height: FH, thickness: t, material: inside, color: inCol, outside: { material: o.material || 'brick', color: o.color }, openings: ops, skirting: true });
    // ---- paredes do corredor com portas das salas
    const doorAt = R => R.door?.at !== undefined ? R.x0 + (R.door.at <= 1 ? R.door.at * (R.x1 - R.x0) : R.door.at) : R.x0 + Math.min(1.2, (R.x1 - R.x0) / 2);
    const cOpsN = B.map(R => R.type === 'stairs' ? { type: 'hole', at: (R.x0 + R.x1) / 2 + 0.6, width: Math.min(2.4, R.x1 - R.x0 - 1.2), height: 2.4 } : { type: 'door', at: doorAt(R), width: 0.95, inward: false, locked: !!R.locked, key: R.key, color: R.doorColor ?? 0x7a5a3c });
    walls(k, { path: [[0, D], [L, D]], y, height: FH, thickness: ti, material: inside, color: corCol, outside: { material: inside, color: R0col(B) }, openings: [cOpsN], skirting: true, ext0: -t / 2, ext1: -t / 2 });
    const cOpsS = F.map(R => (f === 0 && R.type === 'lobby') ? { type: 'hole', at: L - (R.x0 + R.x1) / 2, width: Math.min(3, R.x1 - R.x0 - 1), height: 2.5 } : { type: 'door', at: L - (R.x1 - (doorAt(R) - R.x0)), width: 0.95, inward: false, locked: !!R.locked, key: R.key, color: R.doorColor ?? 0x7a5a3c });
    walls(k, { path: [[L, D + Cw], [0, D + Cw]], y, height: FH, thickness: ti, material: inside, color: corCol, outside: { material: inside, color: R0col(F) }, openings: [cOpsS], skirting: true, ext0: -t / 2, ext1: -t / 2 });
    // ---- divisórias entre salas
    for (const row of [B, F]) for (let i = 1; i < row.length; i++) { const x = row[i].x0, z0 = row[i].z0, z1 = row[i].z1; walls(k, { path: [[x, z0 + t / 2], [x, z1 - ti / 2]], y, height: FH, thickness: ti, material: inside, color: inCol, skirting: true }); }
    // ---- piso estrutural + revestimentos + forros
    const holes = f > 0 ? [[stairX - stairW / 2 - 0.05, 0.3, stairX + stairW / 2 + 0.05, 0.3 + stairRun + 0.1]] : [];
    slab(k, { rect: [-t / 2 + 0.015, -t / 2 + 0.015, L + t / 2 - 0.015, DD + t / 2 - 0.015], y: y + (f === 0 ? 0 : 0), thickness: f === 0 ? 0.15 : 0.25, material: 'concrete', holes, bottom: f > 0 ? { material: 'ceiling' } : null });
    k.beginUV(); k.box(o.corridorFloor || 'terrazzo', L - t, 0.02, Cw - ti, L / 2, y + 0.01, D + Cw / 2, { color: o.corridorFloorColor }); k.endUV();
    for (const R of [...B, ...F]) {
      const st = ROOM_STYLE[R.type] || ROOM_STYLE.empty, w = R.x1 - R.x0;
      if (!(f > 0 && R.type === 'stairs')) { k.beginUV(); k.box(R.floorMaterial || st.floor, w - ti, 0.02, D - ti, (R.x0 + R.x1) / 2, y + 0.01, (R.z0 + R.z1) / 2, { color: R.floorColor ?? st.floorColor }); k.endUV(); }
      if (f === N - 1 || R.type !== 'stairs') { k.beginUV(); k.box('ceiling', w - ti, 0.03, D - ti, (R.x0 + R.x1) / 2, y + FH - 0.03, (R.z0 + R.z1) / 2, {}); k.endUV(); }
      // luz da sala
      const lm = R.light ?? 'on', lx = (R.x0 + R.x1) / 2, lz = (R.z0 + R.z1) / 2;
      if (R.type !== 'stairs') { k.box('paint', 1.2, 0.05, 0.3, lx, y + FH - 0.07, lz, { color: 0x9a9da0 }); if (lm !== 'off') { k.glow(1.14, 0.012, 0.24, lx, y + FH - 0.1, lz, 0xfff3df, lm === 'flicker' ? 1.4 : 2.4); k.light('point', lx, y + FH - 0.4, lz, { color: 0xffecd2, intensity: 9, distance: Math.max(w, D) * 1.4, flicker: lm === 'flicker' ? 'broken' : undefined }); } }
      // mobília (no referencial da sala com a porta em z = d)
      const fn = o.furnish === false ? () => { } : FURNISH[R.type] || FURNISH.empty; if (o.furnish === 'objects' && !k.recordFurniture) k.recordFurniture = [];
      if (R.front) k.push(R.x1, y + 0.02, R.z1, PI); else k.push(R.x0, y + 0.02, R.z0, 0);
      try { fn(k, w, D, r); } catch (e) { warn(`mobília de "${R.type}": ${e.message}`); }
      // itens declarados (bilhetes, objetos, luzes) → filhos da entidade
      for (const it of R.items || []) { const at = it.at || [w / 2, D / 2]; const p = new THREE.Vector3(at[0], it.y ?? (it.type === 'note' ? 0.0 : 0), at[1]).applyMatrix4(k.top); const { at: _, ...rest } = it; info.children.push({ ...rest, type: it.type || 'prefab', position: [p.x, p.y, p.z], rotation: [0, (R.front ? 180 : 0) + (it.rot || 0), 0] }); }
      k.pop();
      info.rooms.push({ name: R.name || R.type, type: R.type, floor: f, rect: [R.x0, R.z0, R.x1, R.z1] });
    }
    // ---- luzes do corredor
    const cm = o.corridorLights ?? 'on', nl = Math.max(1, Math.round(L / 6));
    for (let i = 0; i < nl; i++) { const lx = L * (i + 0.5) / nl, lz = D + Cw / 2, broken = cm === 'flicker' && (i % 2 === 1 || r.chance(0.3)), off = cm === 'off' || (cm === 'flicker' && r.chance(0.2));
      k.box('paint', 1.2, 0.05, 0.25, lx, y + FH - 0.025, lz, { color: 0x9a9da0 }); if (!off) { k.glow(1.14, 0.012, 0.2, lx, y + FH - 0.056, lz, 0xf4f8ff, broken ? 1.2 : 2.2); k.light('point', lx, y + FH - 0.35, lz, { color: 0xeef2ff, intensity: 8, distance: 7, flicker: broken ? 'broken' : undefined }); } }
    k.beginUV(); k.box('ceiling', L - t, 0.03, Cw - ti, L / 2, y + FH - 0.03, D + Cw / 2, {}); k.endUV();
    // ---- escada
    if (f < N - 1) stairs(k, { x: stairX, y, z: 0.3 + stairRun, rot: 180, width: stairW, rise: FH, run: stairRun, material: 'concrete', tread: { material: 'woodVarnish', color: 0x8a6a4c }, rails: 'left' });
  }
  // fachada: embasamento de pedra, faixa entre andares, cornija e marquise na entrada
  const band = (y0, h, out, mat, col) => { const e = t / 2 + out / 2; k.box(mat, L + t + out * 2, h, out, L / 2, y0 + h / 2, -e, { color: col }); k.box(mat, L + t + out * 2, h, out, L / 2, y0 + h / 2, DD + e, { color: col }); k.box(mat, out, h, DD + t, -e, y0 + h / 2, DD / 2, { color: col }); k.box(mat, out, h, DD + t, L + e, y0 + h / 2, DD / 2, { color: col }); };
  band(0, 0.55, 0.06, 'stone', o.baseColor ?? 0x8a867e);
  for (let f = 1; f < N; f++) band(f * FH - 0.08, 0.16, 0.05, 'concrete', o.trimColor ?? 0xd8d2c4);
  band(N * FH - 0.05, 0.3, 0.12, 'concrete', o.trimColor ?? 0xd8d2c4);
  { const ex = F0Center(floorsSpec[0].front, bay, L), hasL = floorsSpec[0].front.some(v => (typeof v === 'string' ? v : v.type) === 'lobby');
    const cano = (x, z, ry) => { k.push(x, 0, z, ry); k.box('concrete', 3.4, 0.16, 1.8, 0, 2.75, 0.9, { color: o.trimColor ?? 0xd8d2c4 }); for (const s of [-1, 1]) k.cyl('steel', 0.06, 0.06, 2.7, s * 1.5, 1.35, 1.65, { color: 0x3a3c40, seg: 12 }); k.solid(0.2, 2.7, 0.2, -1.5, 1.35, 1.65); k.solid(0.2, 2.7, 0.2, 1.5, 1.35, 1.65); k.box('concrete', 3.0, 0.12, 1.6, 0, 0.06, 0.9, { color: 0xb8b4aa }); k.pop(); };
    if (hasL) cano(L - ex, DD + t / 2, 0); else { cano(-t / 2, D + Cw / 2, -PI / 2); cano(L + t / 2, D + Cw / 2, PI / 2); } }
  // cobertura
  slab(k, { rect: [-t / 2 + 0.015, -t / 2 + 0.015, L + t / 2 - 0.015, DD + t / 2 - 0.015], y: N * FH + 0.02, thickness: 0.22, material: 'concrete', bottom: { material: 'ceiling' } });
  const rt = o.roof || 'flat';
  roof(k, { x: -t / 2, z: -t / 2, w: L + t, d: DD + t, y: N * FH + 0.02, type: rt, parapet: rt === 'flat' ? 0.7 : undefined, parapetColor: o.color, material: o.roofMaterial, color: o.roofColor, pitch: o.pitch ?? 22, gableMaterial: o.material || 'brick', gableColor: o.color, axis: 'x' });
  // placa sobre a entrada
  if (o.sign) { const sx = F0Center(floorsSpec[0].front, bay, L); k.push(sx, 2.75, DD + t / 2 + 0.03, 0); PREFABS.sign.build(k, { ...PREFABS.sign.params, text: o.sign, post: false, w: Math.min(3, L / 3), h: 0.55 }, r); k.pop(); }
  k.socket('entrance', L / 2, 0, DD + 1, [0, 0, 1]);
  if (k.recordFurniture) { info.furniture = k.recordFurniture; info.children.push(...k.recordFurniture); k.recordFurniture = null; }
  return info;
}
const R0col = () => undefined;
const F0Center = (front, bay, L) => { let x = 0; for (const R of front.map(v => typeof v === 'string' ? { type: v } : v)) { const w = R.width ?? bay * (R.span || 1); if (R.type === 'lobby') return L - (x + w / 2); x += w; } return L / 2; };

// ---------------------------------------------------------------------------------------------
//  RUA, CALÇADA, CERCA, ESPALHAMENTO
// ---------------------------------------------------------------------------------------------
/** road(k, { from:[x,z], to:[x,z], width:7, sidewalk:2.2, lines:true, curb:0.15, crosswalk:[t...] }) */
export function road(k, o) {
  const xz = v => v && v.length === 3 ? [v[0], v[2]] : v; // aceita [x,z] ou [x,y,z]
  const [ax, az] = xz(o.from) || [0, 0], [bx, bz] = xz(o.to) || [0, 40], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), w = o.width ?? 7, sw = o.sidewalk ?? 2.2, cb = o.curb ?? 0.15;
  k.push(ax, 0, az, Math.atan2(dx, dz)); // eixo +z local ao longo da rua
  k.beginUV(); k.box(o.material || 'asphalt', w, 0.04, L, 0, 0.02, L / 2, { color: o.color }); k.endUV();
  if (o.lines !== false) { for (let z = 1; z < L - 1; z += 4.5) k.box('paint', 0.14, 0.005, 2.4, 0, 0.043, z + 1.2, { color: 0xf2e6b0, r: 0.6 }); for (const s of [-1, 1]) k.box('paint', 0.12, 0.005, L - 0.2, s * (w / 2 - 0.35), 0.043, L / 2, { color: 0xf0f0ea, r: 0.6 }); }
  for (const t of o.crosswalk || []) for (let x = -w / 2 + 0.6; x < w / 2 - 0.4; x += 0.9) k.box('paint', 0.5, 0.005, 3, x + 0.25, 0.044, t * L, { color: 0xf4f4ee, r: 0.6 });
  if (sw > 0) for (const s of [-1, 1]) { k.box('concrete', 0.2, cb + 0.04, L, s * (w / 2 + 0.1), (cb + 0.04) / 2, L / 2, { color: 0xb8b4aa }); k.beginUV(); k.box(o.sidewalkMaterial || 'cobblestone', sw, cb, L, s * (w / 2 + 0.2 + sw / 2), cb / 2, L / 2, { color: o.sidewalkColor }); k.endUV(); }
  k.pop();
  return { length: L, width: w + 2 * (sw + 0.2) };
}

/** fenceRect(k, { rect:[x0,z0,x1,z1], height:1.2, style:'picket'|'metal'|'wall'|'hedge', color, gate:{ side:'south', at:0.5, width:3 } }) */
export function fenceRect(k, o) {
  const [x0, z0, x1, z1] = o.rect || [-10, -10, 10, 10], h = o.height ?? 1.2, st = o.style || 'metal', col = o.color ?? (st === 'picket' ? 0xeeeae0 : st === 'hedge' ? 0x3a6a2a : 0x2a2c30);
  const sides = { north: [[x0, z0], [x1, z0]], east: [[x1, z0], [x1, z1]], south: [[x1, z1], [x0, z1]], west: [[x0, z1], [x0, z0]] }, g = o.gate || null, r = rng(o.seed ?? 3);
  for (const [name, [[ax, az], [bx, bz]]] of Object.entries(sides)) {
    const L = Math.hypot(bx - ax, bz - az); let gaps = [];
    if (g && (g.side || 'south') === name) { const at = (g.at ?? 0.5) <= 1 ? (g.at ?? 0.5) * L : g.at, gw = g.width ?? 3; gaps = [[at - gw / 2, at + gw / 2]]; }
    k.push(ax, 0, az, Math.atan2(bx - ax, bz - az));
    const runs = []; let c = 0; for (const [a, b] of gaps) { runs.push([c, a]); c = b; } runs.push([c, L]);
    for (const [s0, s1] of runs) { const len = s1 - s0; if (len < 0.1) continue;
      if (st === 'wall') { k.beginUV(); k.box(o.material || 'brick', 0.25, h, len, 0, h / 2, (s0 + s1) / 2, { color: o.color }); k.box('concrete', 0.32, 0.06, len, 0, h + 0.03, (s0 + s1) / 2, { color: 0xc8c4ba }); k.endUV(); }
      else if (st === 'hedge') { for (let z = s0 + 0.4; z < s1; z += 0.7) k.sphere('foliage', 0.55, 0, h * 0.55, z, { color: new THREE.Color(col).multiplyScalar(r.range(0.8, 1.15)), sy: h / 1.1 }); }
      else { for (let z = s0; z <= s1 + 1e-3; z += st === 'picket' ? 2 : 2.5) k.box('paint', 0.08, h + 0.1, 0.08, 0, (h + 0.1) / 2, Math.min(z, s1), { color: col }); for (const yy of [h * 0.25, h * 0.85]) k.box('paint', 0.05, 0.06, len, 0, yy, (s0 + s1) / 2, { color: col });
        if (st === 'picket') for (let z = s0 + 0.12; z < s1; z += 0.16) k.box('paint', 0.02, h, 0.09, 0.05, h / 2, z, { color: col }); else for (let z = s0 + 0.12; z < s1; z += 0.14) k.cyl('steel', 0.01, 0.01, h, 0, h / 2, z, { color: col, seg: 6 }); }
      k.solid(0.2, h, len, 0, h / 2, (s0 + s1) / 2); }
    for (const [a, b] of gaps) for (const z of [a, b]) { k.box('concrete', 0.35, h + 0.4, 0.35, 0, (h + 0.4) / 2, z, { color: 0xc8c4ba }); k.solid(0.35, h + 0.4, 0.35, 0, (h + 0.4) / 2, z); }
    k.pop();
  }
}

/** scatter(k, { prefab:'tree' | ['tree','bush'], count:20, area:[x0,z0,x1,z1] | radius, avoid:[[x0,z0,x1,z1]], scale:[0.8,1.2], seed, params, ground(x,z) }) */
export function scatter(k, o) {
  const r = rng(o.seed ?? 5), list = [].concat(o.prefab || ['tree']), n = o.count ?? 20, [smin, smax] = o.scale || [0.8, 1.2], avoid = o.avoid || [], out = [];
  const inside = (x, z) => avoid.some(([a, b, c, d]) => x > a && x < c && z > b && z < d);
  for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
    let x, z; if (o.area) { x = r.range(o.area[0], o.area[2]); z = r.range(o.area[1], o.area[3]); } else { const a = r() * PI * 2, d = Math.sqrt(r()) * (o.radius ?? 20); x = Math.cos(a) * d; z = Math.sin(a) * d; }
    if (inside(x, z) || out.some(p => Math.hypot(p[0] - x, p[1] - z) < (o.spacing ?? 1.2))) continue;
    const name = r.pick(list), P = PREFABS[name]; if (!P) { warn(`scatter: prefab "${name}" não existe`); return out; }
    const s = r.range(smin, smax), y = o.ground ? (o.ground(x, z) ?? 0) : 0, prm = { ...P.params, ...(o.params || {}), seed: r.int(1, 9999) };
    if ('height' in P.params) prm.height = P.params.height * s; else if ('size' in P.params) prm.size = P.params.size * s;
    k.push(x, y, z, r() * PI * 2); P.build(k, prm, r); k.pop(); out.push([x, z]); i++;
  }
  return out;
}
