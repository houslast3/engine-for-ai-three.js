/*! Nexo · construção inteligente: paredes com aberturas, cantos sem emenda, salas, lajes, escadas, telhados, prédios,
 *  encaixe por soquetes e distribuição de objetos. Tudo escreve num Kit (geometry.js). Unidades: metros; Y para cima. */
import { THREE, PI, TAU, deg, clamp, warn, color, R as RNG } from './core.js';
import { Kit, boxProjectUV } from './geometry.js';

// ---------------------------------------------------------------------------------------------
//  encaixe na grade
// ---------------------------------------------------------------------------------------------
export const snap = (v, g = 0.5) => Math.round(v / g) * g;
export const snapVec = (a, g = 0.5) => a.map(v => snap(v, g));
export const snapAngle = (d, step = 15) => Math.round(d / step) * step;

// peça de caixa por intervalos (x0..x1, y0..y1, z0..z1) no referencial atual, com colisor opcional
function block(k, mat, x0, x1, y0, y1, z0, z1, col, solid = true, o = {}) {
  const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0; if (sx <= 1e-4 || sy <= 1e-4 || sz <= 1e-4) return;
  k.box(mat, sx, sy, sz, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, { color: col, ...o });
  if (solid) k.solid(sx, sy, sz, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

// ---------------------------------------------------------------------------------------------
//  PAREDE
// ---------------------------------------------------------------------------------------------
/**
 * wall(k, { from:[x,z], to:[x,z], y:0, height:2.8, thickness:0.2,
 *           material:'plaster', color, outside:{ material, color },   // lado -z local (o +z é "dentro")
 *           openings:[{ type:'door'|'window'|'hole', at (m do início, centro) | t (0..1), width, height, sill, leaf:true }],
 *           skirting:true, ext0, ext1 (prolongamento nas pontas) })
 * Retorna { length, angle, openings } — portas ficam em k.doors (folha com dobradiça, animável).
 */
export function wall(k, o) {
  const [ax, az] = o.from, [bx, bz] = o.to, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
  if (L < 0.05) { warn('parede com comprimento ~0 ignorada'); return null; }
  const H = o.height ?? 2.8, t = o.thickness ?? 0.2, y = o.y ?? 0, ry = Math.atan2(-dz, dx), e0 = o.ext0 ?? 0, e1 = o.ext1 ?? 0;
  const matIn = o.material || 'plaster', colIn = o.color, out = o.outside || null, matOut = out ? (out.material || matIn) : matIn, colOut = out ? out.color : colIn;
  // aberturas → intervalos em x
  const ops = (o.openings || []).map(op => {
    const type = op.type || 'door', w = op.width ?? (type === 'door' ? 0.92 : 1.2), h = op.height ?? (type === 'door' ? 2.1 : 1.2);
    const sill = type === 'door' ? 0 : (op.sill ?? 0.95), c = op.at !== undefined ? op.at : (op.t ?? 0.5) * L;
    return { ...op, type, w, h, sill, x0: c - w / 2, x1: c + w / 2 };
  }).sort((a, b) => a.x0 - b.x0);
  for (const op of ops) {
    if (op.x0 < 0.02 || op.x1 > L - 0.02) warn(`abertura (${op.type}) sai da parede de ${L.toFixed(2)} m — ajuste "at"/"width"`);
    if (op.sill + op.h > H) warn(`abertura (${op.type}) mais alta que a parede (${(op.sill + op.h).toFixed(2)} > ${H})`);
    op.x0 = clamp(op.x0, 0.02, L - 0.1); op.x1 = clamp(op.x1, op.x0 + 0.1, L - 0.02); op.h = Math.min(op.h, H - op.sill - 0.02);
  }
  for (let i = 1; i < ops.length; i++) if (ops[i].x0 < ops[i - 1].x1 + 0.08) warn('aberturas sobrepostas na mesma parede');
  k.push(ax, y, az, ry); k.beginUV();
  const layers = out ? [[matOut, colOut, -t / 2, 0], [matIn, colIn, 0, t / 2]] : [[matIn, colIn, -t / 2, t / 2]];
  const segs = []; let cur = -e0;
  for (const op of ops) { segs.push([cur, op.x0, 0, H]); if (op.sill > 0) segs.push([op.x0, op.x1, 0, op.sill]); if (op.sill + op.h < H) segs.push([op.x0, op.x1, op.sill + op.h, H]); cur = op.x1; }
  segs.push([cur, L + e1, 0, H]);
  for (const [x0, x1, y0, y1] of segs) {
    for (const [m, c, z0, z1] of layers) block(k, m, x0, x1, y0, y1, z0, z1, c, false);
    if (x1 - x0 > 1e-3 && y1 - y0 > 1e-3) k.solid(x1 - x0, y1 - y0, t, (x0 + x1) / 2, (y0 + y1) / 2, 0);
  }
  k.endUV();
  // rodapé (lado de dentro), interrompido nas portas
  if (o.skirting) {
    let c0 = Math.max(0, -e0 + (o.skirtInset ?? 0)); const sk = o.skirtColor ?? 0x3a2d22;
    const stops = ops.filter(p => p.type === 'door').map(p => [p.x0, p.x1]); stops.push([L + e1 - (o.skirtInset ?? 0), 1e9]);
    for (const [s0, s1] of stops) { if (s0 - c0 > 0.05) k.box('woodVarnish', s0 - c0, 0.1, 0.015, (c0 + s0) / 2, 0.05, t / 2 + 0.0075, { color: sk }); c0 = s1; }
  }
  // batentes, folhas de porta e janelas
  for (const op of ops) {
    if (op.type === 'door') doorFrame(k, op, t, o);
    else if (op.type === 'window') windowFrame(k, op, t, o);
  }
  k.pop();
  return { length: L, angle: ry, openings: ops };
}

function doorFrame(k, op, t, o) {
  const fw = 0.07, fd = t + 0.03, fc = op.frameColor ?? o.frameColor ?? 0xe8e4da, fm = op.frameMaterial || 'paint';
  k.box(fm, fw, op.h + fw, fd, op.x0 - fw / 2 + 0.01, (op.h + fw) / 2, 0, { color: fc });
  k.box(fm, fw, op.h + fw, fd, op.x1 + fw / 2 - 0.01, (op.h + fw) / 2, 0, { color: fc });
  k.box(fm, op.x1 - op.x0 + fw * 2 - 0.02, fw, fd, (op.x0 + op.x1) / 2, op.h + fw / 2, 0, { color: fc });
  if (op.leaf === false) return;
  // folha: grupo com pivô na dobradiça (x0 ou x1), aberta para dentro (+z) por padrão
  const w = op.x1 - op.x0 - 0.01, hingeRight = op.hinge === 'right', lk = new Kit();
  const dir = hingeRight ? -1 : 1, lc = op.color ?? 0x8a6a4c, lm = op.material || 'woodVarnish';
  lk.box(lm, w, op.h - 0.01, 0.045, dir * w / 2, (op.h - 0.01) / 2, 0, { color: lc, bevel: 0.006 });
  // almofadas (relevo) e maçaneta
  for (const yy of [0.55, 1.45]) lk.box(lm, w * 0.7, 0.7, 0.012, dir * w / 2, yy, 0.026, { color: new THREE.Color(lc).multiplyScalar(0.92) });
  for (const zz of [0.05, -0.05]) { lk.cyl('chrome', 0.022, 0.022, 0.06, dir * (w - 0.07), 1.02, zz, { rx: PI / 2, seg: 12 }); lk.box('chrome', 0.12, 0.018, 0.018, dir * (w - 0.11), 1.02, zz * 1.6, { bevel: 0.006 }); }
  const leaf = lk.build('porta'); leaf.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  const pivot = new THREE.Group(); pivot.name = 'porta'; pivot.add(leaf);
  const hx = hingeRight ? op.x1 - 0.005 : op.x0 + 0.005; pivot.applyMatrix4(k.xf(hx, 0, 0, 1, 1, 1));
  pivot.userData.door = { width: w, height: op.h, thickness: 0.045, dir, openAngle: (op.openAngle ?? 95) * (op.inward === false ? -1 : 1) * DEG_SIGN(dir), locked: !!op.locked, key: op.key, open: !!op.open, id: op.id, name: op.name };
  (k.doors = k.doors || []).push(pivot);
}
const DEG_SIGN = dir => -dir * PI / 180;

function windowFrame(k, op, t, o) {
  const w = op.x1 - op.x0, h = op.h, cx = (op.x0 + op.x1) / 2, fc = op.frameColor ?? o.windowColor ?? 0xeeeeea, fm = op.frameMaterial || 'paint', b = 0.055, fd = 0.08;
  const y0 = op.sill, y1 = op.sill + h;
  k.box(fm, b, h, fd, op.x0 + b / 2, (y0 + y1) / 2, 0, { color: fc }); k.box(fm, b, h, fd, op.x1 - b / 2, (y0 + y1) / 2, 0, { color: fc });
  k.box(fm, w, b, fd, cx, y1 - b / 2, 0, { color: fc }); k.box(fm, w, b, fd, cx, y0 + b / 2, 0, { color: fc });
  const panes = op.panes ?? (w > 1.4 ? 3 : w > 0.8 ? 2 : 1);
  for (let i = 1; i < panes; i++) k.box(fm, b * 0.8, h - b, fd * 0.9, op.x0 + w * i / panes, (y0 + y1) / 2, 0, { color: fc });
  if (op.transom !== false && h > 1.3) k.box(fm, w - b, b * 0.8, fd * 0.9, cx, y0 + h * 0.72, 0, { color: fc });
  if (op.glass !== false) k.box('glass', w - b, h - b, 0.012, cx, (y0 + y1) / 2, 0);
  // peitoril (fora e dentro)
  k.box('stone', w + 0.12, 0.04, 0.08, cx, y0 - 0.02, -t / 2 - 0.03, { color: 0xd8d4cc });
  k.box(fm, w + 0.06, 0.03, 0.06, cx, y0 - 0.015, t / 2 + 0.02, { color: fc });
  k.solid(w, h, 0.1, cx, (y0 + y1) / 2, 0);
}

/**
 * walls(k, { path:[[x,z],...], closed, ...opções de parede, openings: { <índice do segmento>: [...] } })
 * Cantos retos ficam perfeitos (um lado prolonga, o outro recua); ângulos livres ganham um pilar.
 */
export function walls(k, o) {
  const P = o.path, n = P.length, closed = !!o.closed, segN = closed ? n : n - 1, t = o.thickness ?? 0.2, res = [];
  const dir = i => { const a = P[i % n], b = P[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  for (let i = 0; i < segN; i++) {
    let e0 = 0, e1 = 0;
    const hasPrev = closed || i > 0, hasNext = closed || i < segN - 1;
    if (hasPrev) { const d0 = dir((i - 1 + n) % n), d1 = dir(i), c = Math.abs(d0[0] * d1[0] + d0[1] * d1[1]); if (c < 0.05) e0 = -t / 2; }
    if (hasNext) { const d0 = dir(i), d1 = dir((i + 1) % n), c = Math.abs(d0[0] * d1[0] + d0[1] * d1[1]); if (c < 0.05) e1 = t / 2; else if (c < 0.995) pillar(k, P[(i + 1) % n], t, o); }
    if (!hasPrev && o.caps !== false) e0 = 0; if (!hasNext) e1 = 0;
    const ops = Array.isArray(o.openings) ? (o.openings[i] || []) : (o.openings ? o.openings[i] || [] : []);
    res.push(wall(k, { ...o, from: P[i], to: P[(i + 1) % n], openings: ops, ext0: e0, ext1: e1, skirtInset: t / 2 }));
  }
  return res;
}
function pillar(k, p, t, o) { k.cyl(o.material || 'plaster', t / 2, t / 2, o.height ?? 2.8, p[0], (o.y ?? 0) + (o.height ?? 2.8) / 2, p[1], { color: o.color, seg: 16 }); }

// ---------------------------------------------------------------------------------------------
//  LAJES (com furos retangulares) e PISOS
// ---------------------------------------------------------------------------------------------
/** recuo das lajes em relação à face externa das paredes: faces coplanares piscam (z-fighting) */
const ZF = 0.015;
/** slab(k, { rect:[x0,z0,x1,z1], y (topo), thickness, material, color, holes:[[x0,z0,x1,z1]], bottom:{material,color} }) */
export function slab(k, o) {
  const [x0, z0, x1, z1] = o.rect, th = o.thickness ?? 0.2, y = o.y ?? 0;
  let rects = [[x0, z0, x1, z1]];
  for (const h of o.holes || []) { const nr = []; for (const r of rects) nr.push(...subtractRect(r, h)); rects = nr; }
  k.beginUV();
  for (const [a, b, c, d] of rects) {
    if (o.bottom) { block(k, o.material || 'concrete', a, c, y - 0.03, y, b, d, o.color, false); block(k, o.bottom.material || 'ceiling', a, c, y - th, y - 0.03, b, d, o.bottom.color, false); }
    else block(k, o.material || 'concrete', a, c, y - th, y, b, d, o.color, false);
    k.solid(c - a, th, d - b, (a + c) / 2, y - th / 2, (b + d) / 2);
  }
  k.endUV();
  return rects;
}
function subtractRect(r, h) {
  const [a, b, c, d] = r, [ha, hb, hc, hd] = h;
  if (hc <= a || ha >= c || hd <= b || hb >= d) return [r];
  const out = [], ia = Math.max(a, ha), ic = Math.min(c, hc), ib = Math.max(b, hb), id = Math.min(d, hd);
  if (ib > b) out.push([a, b, c, ib]); if (id < d) out.push([a, id, c, d]);
  if (ia > a) out.push([a, ib, ia, id]); if (ic < c) out.push([ic, ib, c, id]);
  return out;
}

// ---------------------------------------------------------------------------------------------
//  SALA
// ---------------------------------------------------------------------------------------------
const SIDES = ['north', 'east', 'south', 'west'];
/**
 * room(k, { x, z, w, d, y:0, height:2.8, thickness:0.15,
 *           wall | material, color, outside:{material,color}, floor:'floorWood', floorColor, ceiling:'ceiling' | false,
 *           doors:[{ side:'south', at:0.5 (fração, ou metros se >1), width, height, hinge, locked, key }],
 *           windows:[{ side, at, width, height, sill }], openings:[{ side, type, ... }],
 *           light: true | { color, intensity, distance, flicker }, skirting:true })
 * Lados: north = z mínimo, south = z máximo, west = x mínimo, east = x máximo (no referencial da sala).
 */
export function room(k, o) {
  const w = o.w ?? 6, d = o.d ?? 5, H = o.height ?? 2.8, t = o.thickness ?? 0.15, y = o.y ?? 0, x = o.x ?? 0, z = o.z ?? 0;
  k.push(x, y, z, deg(o.rot || 0));
  const path = [[0, 0], [w, 0], [w, d], [0, d]], lens = [w, d, w, d];
  const opsBySide = [[], [], [], []];
  const addOp = (op, type) => {
    const s = SIDES.indexOf(op.side || 'south'); if (s < 0) { warn(`lado inválido "${op.side}" (use ${SIDES.join(', ')})`); return; }
    let at = op.at ?? 0.5; at = at <= 1 ? at * lens[s] : at; if (s >= 2) at = lens[s] - at;   // south/west correm ao contrário no caminho
    opsBySide[s].push({ ...op, type: op.type || type, at });
  };
  (o.doors || []).forEach(op => addOp(op, 'door')); (o.windows || []).forEach(op => addOp(op, 'window')); (o.openings || []).forEach(op => addOp(op, 'hole'));
  if (o.walls !== false) walls(k, { path, closed: true, height: H, thickness: t, material: o.wall || o.material || 'plaster', color: o.color, outside: o.outside, openings: opsBySide, skirting: o.skirting !== false, frameColor: o.frameColor });
  if (o.floor !== false) slab(k, { rect: [-t / 2 + ZF, -t / 2 + ZF, w + t / 2 - ZF, d + t / 2 - ZF], y: 0, thickness: 0.12, material: o.floor || 'floorWood', color: o.floorColor });
  if (o.ceiling !== false) { k.beginUV(); k.box(o.ceiling || 'ceiling', w, 0.04, d, w / 2, H + 0.02, d / 2, { color: o.ceilingColor }); k.endUV(); k.solid(w, 0.1, d, w / 2, H + 0.05, d / 2); }
  if (o.light) {
    const L = o.light === true ? {} : o.light, n = L.count ?? Math.max(1, Math.round(w * d / 22));
    const cols = Math.max(1, Math.round(Math.sqrt(n * w / d))), rows = Math.max(1, Math.ceil(n / cols));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const lx = w * (i + 0.5) / cols, lz = d * (j + 0.5) / rows;
      k.box('paint', 1.2, 0.05, 0.3, lx, H - 0.025, lz, { color: 0x9a9da0 }); k.glow(1.14, 0.012, 0.24, lx, H - 0.056, lz, L.color ?? 0xfff3df, 2.4);
      if (i === 0 && j === 0 || n <= 4) k.light('point', lx, H - 0.25, lz, { color: L.color ?? 0xffecd2, intensity: L.intensity ?? 9, distance: L.distance ?? Math.max(w, d) * 1.6, shadow: L.shadow ?? false, flicker: L.flicker });
    }
  }
  k.socket('center', w / 2, 0, d / 2); k.socket('ceiling', w / 2, H, d / 2, [0, -1, 0]);
  k.pop();
  return { x, z, w, d, height: H };
}

// ---------------------------------------------------------------------------------------------
//  ESCADA
// ---------------------------------------------------------------------------------------------
/** stairs(k, { x, y, z, rot (graus; sobe em +z local), width:1.1, rise:3, run, steps, material, rails:true, stringer:true }) */
export function stairs(k, o) {
  const rise = o.rise ?? 3, steps = o.steps ?? Math.max(3, Math.round(rise / 0.175)), sh = rise / steps, run = o.run ?? steps * 0.28, sd = run / steps, w = o.width ?? 1.1;
  const mat = o.material || 'concrete', col = o.color, nose = o.tread || null;
  k.push(o.x ?? 0, o.y ?? 0, o.z ?? 0, deg(o.rot || 0)); k.beginUV();
  for (let i = 0; i < steps; i++) {
    const y1 = (i + 1) * sh, z0 = i * sd;
    k.box(mat, w, sh, sd, 0, y1 - sh / 2, z0 + sd / 2, { color: col });
    if (nose) k.box(nose.material || 'woodVarnish', w, 0.025, sd + 0.02, 0, y1 + 0.012, z0 + sd / 2, { color: nose.color });
    k.solid(w, y1, sd, 0, y1 / 2, z0 + sd / 2);
  }
  // massa sob os degraus (laje inclinada)
  if (o.stringer !== false) { const L = Math.hypot(run, rise), a = Math.atan2(rise, run); k.box(mat, w, 0.16, L, 0, rise / 2 - 0.12, run / 2, { color: col, rx: -a }); }
  k.endUV();
  if (o.rails !== false) for (const s of (o.rails === 'left' ? [-1] : o.rails === 'right' ? [1] : [-1, 1])) {
    const x = s * (w / 2 - 0.04);
    for (let i = 0; i <= steps; i += Math.max(1, Math.round(steps / 5))) k.rod('steel', [x, i * sh, i * sd + sd / 2], [x, i * sh + 0.95, i * sd + sd / 2], 0.015);
    k.rod('steel', [x, sh + 0.95, sd / 2], [x, rise + 0.95, run - sd / 2], 0.025, { seg: 12 });
  }
  k.socket('bottom', 0, 0, 0, [0, 0, -1]); k.socket('top', 0, rise, run, [0, 0, 1]);
  k.pop();
  return { steps, stepHeight: sh, run, rise };
}

// ---------------------------------------------------------------------------------------------
//  TELHADOS
// ---------------------------------------------------------------------------------------------
/** faces poligonais com UV por face (u ao longo da 1ª aresta, v no plano) */
export function polyGeo(faces) {
  const pos = [], uv = [], A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), U = new THREE.Vector3(), V = new THREE.Vector3(), N = new THREE.Vector3();
  for (const f of faces) {
    const P = f.map(p => new THREE.Vector3(...p)); A.copy(P[0]); B.copy(P[1]); C.copy(P[2]);
    U.subVectors(B, A).normalize(); N.subVectors(C, A).cross(U).negate().normalize(); V.crossVectors(N, U);
    for (let i = 1; i < P.length - 1; i++) for (const q of [P[0], P[i], P[i + 1]]) { pos.push(q.x, q.y, q.z); const r = q.clone().sub(A); uv.push(r.dot(U), r.dot(V)); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); return g;
}
/**
 * roof(k, { x, z, w, d, y (altura do beiral), type:'gable'|'hip'|'flat'|'shed', pitch:30 (graus), overhang:0.4,
 *          material:'roofTiles', color, gableMaterial (empenas), gableColor, thickness:0.15, axis:'x'|'z' (cumeeira) })
 */
export function roof(k, o) {
  const type = o.type || 'gable', ov = o.overhang ?? 0.4, th = o.thickness ?? 0.15, pitch = deg(o.pitch ?? 30), mat = o.material || (type === 'flat' ? 'concrete' : 'roofTiles');
  let w = o.w ?? 8, d = o.d ?? 6; const swap = o.axis === 'z';
  k.push((o.x ?? 0) + (o.w ?? 8) / 2, o.y ?? 3, (o.z ?? 0) + (o.d ?? 6) / 2, swap ? PI / 2 : 0); if (swap) [w, d] = [d, w];
  const X0 = -w / 2 - ov, X1 = w / 2 + ov, Z0 = -d / 2 - ov, Z1 = d / 2 + ov;
  if (type === 'flat') {
    k.beginUV(); k.box(mat, w + 0.1, th, d + 0.1, 0, th / 2, 0, { color: o.color ?? 0x6f6b66 }); k.endUV();
    const ph = o.parapet ?? 0.6, pt = 0.15, pc = o.gableColor ?? o.parapetColor, pm = o.gableMaterial || 'concrete';
    if (ph > 0) { k.box(pm, w + pt * 2, ph, pt, 0, ph / 2, -d / 2 - pt / 2 + 0.05, { color: pc }); k.box(pm, w + pt * 2, ph, pt, 0, ph / 2, d / 2 + pt / 2 - 0.05, { color: pc }); k.box(pm, pt, ph, d, -w / 2 - pt / 2 + 0.05, ph / 2, 0, { color: pc }); k.box(pm, pt, ph, d, w / 2 + pt / 2 - 0.05, ph / 2, 0, { color: pc }); }
    k.solid(w, th, d, 0, th / 2, 0); k.pop(); return { height: th };
  }
  const run = d / 2 + ov, top = type === 'shed' ? Math.tan(pitch) * d : Math.tan(pitch) * d / 2;   // altura da cumeeira acima do topo da parede
  const eaveY = -Math.tan(pitch) * ov;
  let faces = [], under = [], gables = [];
  if (type === 'gable') {
    faces = [[[X1, eaveY, Z0], [X0, eaveY, Z0], [X0, top, 0], [X1, top, 0]], [[X0, eaveY, Z1], [X1, eaveY, Z1], [X1, top, 0], [X0, top, 0]]];
    gables = [[[-w / 2, 0, d / 2], [-w / 2, 0, -d / 2], [-w / 2, top - 0.02, 0]].map(p => p), [[w / 2, 0, -d / 2], [w / 2, 0, d / 2], [w / 2, top - 0.02, 0]]];
  } else if (type === 'hip') {
    const inset = Math.min(w / 2, d / 2) + ov, rx = Math.max(0.001, X1 - inset);
    faces = [[[X1, eaveY, Z0], [X0, eaveY, Z0], [-rx, top, 0], [rx, top, 0]], [[X0, eaveY, Z1], [X1, eaveY, Z1], [rx, top, 0], [-rx, top, 0]], [[X0, eaveY, Z0], [X0, eaveY, Z1], [-rx, top, 0]], [[X1, eaveY, Z1], [X1, eaveY, Z0], [rx, top, 0]]];
  } else if (type === 'shed') {
    const hi = Math.tan(pitch) * (d + ov), hw = Math.tan(pitch) * d;
    faces = [[[X1, eaveY, Z1], [X1, hi, Z0], [X0, hi, Z0], [X0, eaveY, Z1]]];
    gables = [[[-w / 2, 0, d / 2], [-w / 2, 0, -d / 2], [-w / 2, hw, -d / 2]], [[w / 2, 0, -d / 2], [w / 2, 0, d / 2], [w / 2, hw, -d / 2]], [[-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, hw, -d / 2], [-w / 2, hw, -d / 2]]];
  }
  under = faces.map(f => f.map(p => [p[0], p[1] - th, p[2]]).reverse());
  k.geo(mat, polyGeo(faces), {}, o.color);
  k.geo(o.underMaterial || 'woodDark', polyGeo(under), {}, o.underColor ?? 0xb39a7c);
  // bordas (testeira) ao longo dos beirais
  for (const f of faces) { const a = f[0], b = f[1]; if (Math.abs(a[1] - eaveY) < 1e-3 && Math.abs(b[1] - eaveY) < 1e-3) { const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, L = Math.hypot(b[0] - a[0], b[2] - a[2]), ang = Math.atan2(-(b[2] - a[2]), b[0] - a[0]); k.box('paint', L, th + 0.06, 0.03, mx, eaveY - th / 2, mz, { ry: ang, color: o.fasciaColor ?? 0xe8e4da }); } }
  if (gables.length) k.geo(o.gableMaterial || 'plaster', polyGeo(gables.map(g => g.map(p => [p[0] * 1.0, p[1], p[2]]))), {}, o.gableColor);
  if (gables.length) k.geo(o.gableMaterial || 'plaster', polyGeo(gables.map(g => g.slice().reverse())), {}, o.gableColor);
  // cumeeira
  if (type === 'gable' || type === 'hip') { const rx = type === 'hip' ? Math.max(0.001, X1 - (Math.min(w / 2, d / 2) + ov)) : X1; k.cyl(mat, 0.09, 0.09, rx * 2 + 0.1, 0, top + 0.02, 0, { rz: PI / 2, color: o.color, seg: 10 }); }
  k.solid(w, Math.max(0.2, top), d, 0, Math.max(0.2, top) / 2, 0);
  k.pop(); return { height: top };
}

// ---------------------------------------------------------------------------------------------
//  PRÉDIO / CASA
// ---------------------------------------------------------------------------------------------
/**
 * building(k, { x, z, rot, w:10, d:8, floors:2, floorHeight:3, thickness:0.25,
 *   material:'brick' (externo), color, inside:'plaster', insideColor, floor:'floorWood',
 *   windows:{ every:2.6, width:1.2, height:1.4, sill:0.9 } | false, door:{ side:'south', at:0.5, width:1.1 },
 *   roof:'gable'|'hip'|'flat'|'shed'|false, roofMaterial, roofColor, pitch,
 *   stairs:true, rooms:[{ floor:0, wall:{ from, to, doors:[{at}] } }] (paredes internas), lights:true })
 */
export function building(k, o) {
  const W = o.w ?? 10, D = o.d ?? 8, N = Math.max(1, o.floors ?? 1), FH = o.floorHeight ?? 3, t = o.thickness ?? 0.25;
  k.push(o.x ?? 0, o.y ?? 0, o.z ?? 0, deg(o.rot || 0));
  const win = o.windows === false ? null : { every: 2.6, width: 1.2, height: 1.4, sill: 0.9, ...(o.windows || {}) };
  const door = o.door === false ? null : { side: 'south', at: 0.5, width: 1.1, height: 2.2, ...(o.door || {}) };
  const sw = Math.min(1.2, W * 0.3), sRun = Math.min(D - 1.2, FH / 0.175 * 0.28 * 0.5), stairRect = [W - t / 2 - sw - 0.1, t / 2 + 0.2, W - t / 2 - 0.05, t / 2 + 0.2 + Math.min(D - 1, (FH / 0.175) * 0.27)];
  for (let f = 0; f < N; f++) {
    const y = f * FH, lens = [W, D, W, D], ops = [[], [], [], []];
    if (win) for (let s = 0; s < 4; s++) {
      const L = lens[s], n = Math.max(1, Math.floor(L / win.every));
      for (let i = 0; i < n; i++) { const at = L * (i + 0.5) / n; if (door && f === 0 && SIDES[s] === door.side && Math.abs(at - (s >= 2 ? L - (door.at <= 1 ? door.at * L : door.at) : (door.at <= 1 ? door.at * L : door.at))) < (door.width + win.width) / 2 + 0.3) continue;
        ops[s].push({ type: 'window', at, width: win.width, height: win.height, sill: win.sill }); }
    }
    if (door && f === 0) { const s = SIDES.indexOf(door.side), L = lens[s]; let at = door.at <= 1 ? door.at * L : door.at; if (s >= 2) at = L - at; ops[s].push({ ...door, type: 'door', at, inward: true }); }
    walls(k, { path: [[0, 0], [W, 0], [W, D], [0, D]], closed: true, y, height: FH, thickness: t, material: o.inside || 'plaster', color: o.insideColor, outside: { material: o.material || 'brick', color: o.color }, openings: ops, skirting: true });
    const holes = f > 0 && o.stairs !== false ? [stairRect] : [];
    slab(k, { rect: [-t / 2 + ZF, -t / 2 + ZF, W + t / 2 - ZF, D + t / 2 - ZF], y: y + (f === 0 ? 0.02 : 0), thickness: f === 0 ? 0.14 : 0.25, material: o.floor || 'floorWood', color: o.floorColor, holes, bottom: f > 0 ? { material: 'ceiling' } : null });
    if (o.lights !== false) { const lx = W * 0.35, lz = D / 2; k.box('paint', 1.2, 0.05, 0.3, lx, y + FH - 0.025, lz, { color: 0x9a9da0 }); k.glow(1.14, 0.012, 0.24, lx, y + FH - 0.056, lz, 0xfff3df, 2.2); k.light('point', lx, y + FH - 0.3, lz, { color: 0xffecd2, intensity: 10, distance: Math.max(W, D) * 1.3 }); }
    for (const r of (o.rooms || []).filter(r => (r.floor ?? 0) === f)) if (r.wall) walls(k, { path: [r.wall.from, r.wall.to], y, height: FH, thickness: 0.12, material: o.inside || 'plaster', color: o.insideColor, openings: [(r.wall.doors || []).map(dd => ({ type: 'door', ...dd }))], skirting: true });
    if (f < N - 1 && o.stairs !== false) stairs(k, { x: (stairRect[0] + stairRect[2]) / 2, y, z: stairRect[1], width: stairRect[2] - stairRect[0] - 0.05, rise: FH, run: stairRect[3] - stairRect[1] - 0.1, material: 'concrete', tread: { material: 'woodVarnish', color: 0x8a6a4c }, rails: 'left' });
  }
  // laje de cobertura / forro do último andar
  slab(k, { rect: [-t / 2 + ZF, -t / 2 + ZF, W + t / 2 - ZF, D + t / 2 - ZF], y: N * FH + 0.02, thickness: 0.2, material: 'concrete', bottom: { material: 'ceiling' } });
  if (o.roof !== false) roof(k, { x: -t / 2, z: -t / 2, w: W + t, d: D + t, y: N * FH + 0.02, type: o.roof || 'gable', material: o.roofMaterial, color: o.roofColor, pitch: o.pitch ?? 28, gableMaterial: o.material || 'brick', gableColor: o.color, axis: W >= D ? 'x' : 'z' });
  k.socket('door', door ? (door.side === 'south' ? W * (door.at <= 1 ? door.at : door.at / W) : W / 2) : W / 2, 0, D + 1, [0, 0, 1]);
  k.pop();
  return { w: W, d: D, floors: N, floorHeight: FH };
}

// ---------------------------------------------------------------------------------------------
//  JUNTAR PARTES (soquetes) e DISTRIBUIÇÃO
// ---------------------------------------------------------------------------------------------
/**
 * Alinha o objeto B para que o soquete sb de B encoste no soquete sa de A (direções opostas).
 * Soquetes: { position:[x,y,z], dir:[x,y,z] } no espaço local de cada Object3D (Kit.socket / object.userData.sockets).
 * opts.twist (graus) gira B em torno do eixo do soquete; opts.gap afasta.
 */
export function joinSockets(A, sa, B, sb, opts = {}) {
  A.updateMatrixWorld(true);
  const SA = (A.userData.sockets || {})[sa], SB = (B.userData.sockets || {})[sb];
  if (!SA) { warn(`soquete "${sa}" não existe em "${A.name}". Disponíveis: ${Object.keys(A.userData.sockets || {}).join(', ') || 'nenhum'}`); return false; }
  if (!SB) { warn(`soquete "${sb}" não existe em "${B.name}". Disponíveis: ${Object.keys(B.userData.sockets || {}).join(', ') || 'nenhum'}`); return false; }
  const pa = new THREE.Vector3(...SA.position).applyMatrix4(A.matrixWorld), da = new THREE.Vector3(...SA.dir).transformDirection(A.matrixWorld);
  const db = new THREE.Vector3(...SB.dir).normalize(), want = da.clone().negate();
  const q = new THREE.Quaternion().setFromUnitVectors(db, want);
  if (opts.twist) q.premultiply(new THREE.Quaternion().setFromAxisAngle(want, deg(opts.twist)));
  // se B tem pai, convertemos para o espaço do pai
  B.quaternion.copy(q); B.updateMatrix();
  const pbLocal = new THREE.Vector3(...SB.position).multiply(B.scale).applyQuaternion(q);
  const target = pa.clone().add(da.clone().multiplyScalar(opts.gap || 0)).sub(pbLocal);
  if (B.parent) { B.parent.updateMatrixWorld(true); B.parent.worldToLocal(target); }
  B.position.copy(target); B.updateMatrixWorld(true); return true;
}
/** distribuições: chamam fn(x, z, i) e devolvem a lista de resultados */
export const layout = {
  row(n, spacing, fn, start = [0, 0], dir = [1, 0]) { const r = []; for (let i = 0; i < n; i++) r.push(fn(start[0] + dir[0] * spacing * i, start[1] + dir[1] * spacing * i, i)); return r; },
  grid(nx, nz, sx, sz, fn, start = [0, 0]) { const r = []; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) r.push(fn(start[0] + i * sx, start[1] + j * sz, i * nz + j, i, j)); return r; },
  circle(n, radius, fn, center = [0, 0], startDeg = 0) { const r = []; for (let i = 0; i < n; i++) { const a = deg(startDeg) + i / n * TAU; r.push(fn(center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius, i, a)); } return r; },
  /** amostragem de Poisson (distância mínima) dentro de rect [x0,z0,x1,z1]; avoid(x,z) → true para pular */
  scatter(rect, count, minDist, fn, opts = {}) {
    const r = opts.rng || RNG, pts = [], out = []; let tries = 0;
    while (pts.length < count && tries < count * 40) { tries++; const x = r.range(rect[0], rect[2]), z = r.range(rect[1], rect[3]); if (opts.avoid && opts.avoid(x, z)) continue; if (pts.some(p => Math.hypot(p[0] - x, p[1] - z) < minDist)) continue; pts.push([x, z]); out.push(fn(x, z, pts.length - 1)); }
    return out;
  },
};
