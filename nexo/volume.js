/*! Nexo · volume: fratura de Voronoi que corta a malha e TAMPA os cortes → pedaços sólidos e irregulares (não cascas).
 *  Também detecta bordas abertas (malha "casca") para fechar antes de quebrar.
 *  Uso pela Forja: F.cube(1).volume().fracture(10) · shape.openEdges · shape.fracture(n, seed, { from:[x,y,z], inner:'wood', innerColor })
 */
import { THREE, rng } from './core.js';

const EPS = 1e-7;
const kq = (x, y, z) => Math.round(x * 2e4) + ',' + Math.round(y * 2e4) + ',' + Math.round(z * 2e4);

/** número de arestas usadas por só um triângulo (0 = malha fechada) */
export function openEdgeCount(parts) {
  const E = new Map();
  for (const pt of parts) { const P = pt.g.attributes.position; for (let t = 0; t < P.count; t += 3) { const v = [0, 1, 2].map(k => kq(P.getX(t + k), P.getY(t + k), P.getZ(t + k)));
    for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; if (a === b) continue; const e = a < b ? a + '|' + b : b + '|' + a; E.set(e, (E.get(e) || 0) + 1); } } }
  let n = 0; for (const c of E.values()) if (c === 1) n++; return n;
}

// vértice = [x,y,z, nx,ny,nz, u,v, r,g,b]
const lerpV = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function clipPoly(poly, n, d) { // mantém n·x <= d
  const out = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], sa = n.x * a[0] + n.y * a[1] + n.z * a[2] - d, sb = n.x * b[0] + n.y * b[1] + n.z * b[2] - d;
    if (sa <= 0) out.push(a); if ((sa < 0 && sb > 0) || (sa > 0 && sb < 0)) out.push(lerpV(a, b, sa / (sa - sb))); }
  return out;
}
const vtx = (g, i) => { const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, C = g.attributes.color; return [P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), U ? U.getX(i) : 0, U ? U.getY(i) : 0, C ? C.getX(i) : 1, C ? C.getY(i) : 1, C ? C.getZ(i) : 1]; };

/** seção transversal da malha num plano: laços fechados de pontos 3D */
function crossSection(parts, n, d) {
  const segs = [];
  for (const pt of parts) { const P = pt.g.attributes.position; for (let t = 0; t < P.count; t += 3) {
    const v = [0, 1, 2].map(k => [P.getX(t + k), P.getY(t + k), P.getZ(t + k)]), s = v.map(p => n.x * p[0] + n.y * p[1] + n.z * p[2] - d); const pts = [];
    for (let k = 0; k < 3; k++) { let a = v[k], b = v[(k + 1) % 3], sa = s[k], sb = s[(k + 1) % 3]; if ((sa < 0) === (sb < 0) || Math.abs(sa - sb) < EPS) continue;
      if (kq(...a) > kq(...b)) { [a, b] = [b, a]; [sa, sb] = [sb, sa]; } const u = sa / (sa - sb); pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]); }
    if (pts.length === 2) segs.push(pts); } }
  // encadeia
  const ends = new Map(), key = p => kq(...p), used = new Uint8Array(segs.length);
  segs.forEach((s, i) => { for (const e of [0, 1]) { const k = key(s[e]); if (!ends.has(k)) ends.set(k, []); ends.get(k).push([i, e]); } });
  const loops = [];
  for (let i = 0; i < segs.length; i++) { if (used[i]) continue; used[i] = 1; const loop = [segs[i][0], segs[i][1]]; let cur = segs[i][1];
    for (let guard = 0; guard < segs.length; guard++) { const list = ends.get(key(cur)) || []; let nx = null; for (const [j, e] of list) if (!used[j]) { nx = [j, e]; break; } if (!nx) break;
      used[nx[0]] = 1; cur = segs[nx[0]][1 - nx[1]]; if (key(cur) === key(loop[0])) break; loop.push(cur); }
    if (loop.length >= 3) loops.push(loop); }
  return loops;
}
const area2 = (L) => { let a = 0; for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; a += p.x * q.y - q.x * p.y; } return a / 2; };
const inside2 = (p, L) => { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i], b = L[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
function clip2(poly, a, b, c) { const out = []; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], sp = a * p.x + b * p.y - c, sq = a * q.x + b * q.y - c; if (sp <= 0) out.push(p); if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) { const t = sp / (sp - sq); out.push(new THREE.Vector2(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)); } } return out; }

/** fratura de Voronoi: devolve [{ parts:[{ g, mat }], center }] — cada pedaço fechado (cortes tampados) */
export function voronoiPieces(parts, box, n = 8, seed = 1, o = {}) {
  const r = rng(seed), sz = box.getSize(new THREE.Vector3()), c0 = box.getCenter(new THREE.Vector3()), seeds = [];
  const from = o.from ? new THREE.Vector3(...o.from) : null;
  for (let i = 0; i < n; i++) { const p = new THREE.Vector3(c0.x + (r() - 0.5) * sz.x * 0.8, c0.y + (r() - 0.5) * sz.y * 0.8, c0.z + (r() - 0.5) * sz.z * 0.8);
    if (from && r() < (o.focus ?? 0.5)) p.lerp(from, 0.3 + r() * 0.5); seeds.push(p); }
  const innerMat = o.inner ? { preset: o.inner, opts: { color: o.innerColor } } : parts[0].mat, ic = o.innerColor ? new THREE.Color(o.innerColor) : null, uvS = o.uvScale ?? 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const planes = []; for (let j = 0; j < n; j++) { if (j === i) continue; const nn = seeds[j].clone().sub(seeds[i]); const L = nn.length(); if (L < 1e-6) continue; nn.divideScalar(L); planes.push({ n: nn, d: nn.dot(seeds[i].clone().add(seeds[j]).multiplyScalar(0.5)) }); }
    const pieceParts = [];
    for (const pt of parts) { const g = pt.g, P = g.attributes.position, tris = [];
      for (let t = 0; t < P.count; t += 3) { let poly = [vtx(g, t), vtx(g, t + 1), vtx(g, t + 2)];
        for (const pl of planes) { poly = clipPoly(poly, pl.n, pl.d); if (poly.length < 3) break; }
        if (poly.length >= 3) for (let k = 1; k < poly.length - 1; k++) tris.push(poly[0], poly[k], poly[k + 1]); }
      if (tris.length) pieceParts.push({ tris, mat: pt.mat }); }
    if (!pieceParts.length) continue;
    // tampas: seção de cada plano da célula, recortada pelos outros planos
    const cap = [];
    for (const pl of planes) {
      const loops3 = crossSection(parts, pl.n, pl.d); if (!loops3.length) continue;
      const u = new THREE.Vector3(), v = new THREE.Vector3(); u.set(1, 0, 0); if (Math.abs(pl.n.x) > 0.9) u.set(0, 1, 0); u.sub(pl.n.clone().multiplyScalar(u.dot(pl.n))).normalize(); v.crossVectors(pl.n, u); // u×v = n
      const O = pl.n.clone().multiplyScalar(pl.d); let loops = loops3.map(L => L.map(p => { const q = new THREE.Vector3(...p).sub(O); return new THREE.Vector2(q.dot(u), q.dot(v)); }));
      for (const ot of planes) { if (ot === pl) continue; const a = ot.n.dot(u), b = ot.n.dot(v), c = ot.d - ot.n.dot(O); if (Math.abs(a) + Math.abs(b) < 1e-6) { if (c < 0) loops = []; continue; } loops = loops.map(L => clip2(L, a, b, c)).filter(L => L.length >= 3 && Math.abs(area2(L)) > 1e-9); }
      if (!loops.length) continue;
      // contornos e furos pela paridade de inclusão
      const info = loops.map((L, k) => ({ L, depth: loops.reduce((s, M, m) => s + (m !== k && inside2(L[0], M) ? 1 : 0), 0) }));
      for (const outer of info.filter(x => x.depth % 2 === 0)) {
        const holes = info.filter(h => h.depth === outer.depth + 1 && inside2(h.L[0], outer.L)).map(h => area2(h.L) > 0 ? h.L.slice().reverse() : h.L);
        const contour = area2(outer.L) < 0 ? outer.L.slice().reverse() : outer.L; let faces; try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { continue; }
        const all = contour.concat(...holes);
        for (const f of faces) { const p3 = f.map(ix => O.clone().addScaledVector(u, all[ix].x).addScaledVector(v, all[ix].y));
          let A = p3[0], B = p3[1], C = p3[2]; const nn = B.clone().sub(A).cross(C.clone().sub(A)); if (nn.dot(pl.n) < 0) { const t = B; B = C; C = t; }
          for (const P3 of [A, B, C]) { const q = P3.clone().sub(O); cap.push([P3.x, P3.y, P3.z, pl.n.x, pl.n.y, pl.n.z, q.dot(u) * uvS, q.dot(v) * uvS, ic ? ic.r : 1, ic ? ic.g : 1, ic ? ic.b : 1]); } }
      }
    }
    if (cap.length) pieceParts.push({ tris: cap, mat: innerMat, cap: true });
    const geoParts = pieceParts.map(pp => { const m = pp.tris.length, Pa = new Float32Array(m * 3), Na = new Float32Array(m * 3), Ua = new Float32Array(m * 2), Ca = new Float32Array(m * 3);
      pp.tris.forEach((x, k) => { Pa.set(x.slice(0, 3), k * 3); const nl = Math.hypot(x[3], x[4], x[5]) || 1; Na.set([x[3] / nl, x[4] / nl, x[5] / nl], k * 3); Ua.set(x.slice(6, 8), k * 2); Ca.set(x.slice(8, 11), k * 3); });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(Pa, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Na, 3)); g.setAttribute('uv', new THREE.BufferAttribute(Ua, 2)); g.setAttribute('color', new THREE.BufferAttribute(Ca, 3));
      return { g, mat: pp.mat }; });
    out.push({ parts: geoParts, seed: seeds[i] });
  }
  return out;
}
