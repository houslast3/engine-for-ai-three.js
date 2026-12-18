/*! Nexo · deformação por impacto (amassar) e detecção de colisão nas malhas reais (triângulos).
 *
 *  carro.deformable({ radius: 0.5, depth: 0.2, minSpeed: 3, strength: 1, crumple: 0.4, maxDepth: 0.35 })   // bate, cai, leva tiro → amassa
 *  game.dent(entidade, ponto, direção, { radius, depth })        // amassa à mão (direção = para dentro do objeto)
 *  game.raycastMesh(origem, direção, distância, { entity | objects }) → { point, normal, distance, object, entity, faceIndex }
 *  game.meshHit(entidade, pontoAproximado, direçãoParaDentro) → ponto exato na superfície (corrige pontos de colisão de caixas)
 *  Eventos: entidade.on('dent', { point, depth, speed }) e game.on('dent', ...)
 */
import { THREE } from './core.js';
import { Entity } from './game.js';

const V3 = (v) => v && v.isVector3 ? v.clone() : new THREE.Vector3(...(v || [0, 0, 0]));
const entityOf = (o) => { for (let p = o; p; p = p.parent) if (p.userData && p.userData.entity) return p.userData.entity; return null; };
const hash = (i) => { let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export function installDeform(game) {
  const ray = new THREE.Raycaster();
  game.raycastMesh = (from, dir, far = 100, o = {}) => {
    const d = V3(dir).normalize(); ray.set(V3(from), d); ray.far = far; ray.near = 0;
    const targets = o.objects || (o.entity ? [o.entity.object] : game.scene.children);
    const hits = ray.intersectObjects(targets, true);
    for (const h of hits) { const m = h.object; if (!m.isMesh || !m.visible || m.userData.noRaycast || m.isInstancedMesh && !o.instances) continue; if (!o.transparent && m.material && m.material.transparent && m.material.opacity < 0.5) continue;
      let vis = true; for (let p = m; p; p = p.parent) if (!p.visible) { vis = false; break; } if (!vis) continue;
      const n = h.face ? h.face.normal.clone().transformDirection(m.matrixWorld) : d.clone().negate(); if (n.dot(d) > 0 && !o.backfaces) n.negate();
      return { point: h.point.clone(), normal: n, distance: h.distance, object: m, entity: entityOf(m), faceIndex: h.faceIndex }; }
    return null;
  };
  game.meshHit = (e, point, into, reach = 1.2) => { const d = V3(into).normalize(), p = V3(point); return game.raycastMesh(p.clone().addScaledVector(d, -reach), d, reach * 2, { entity: e }); };

  game.dent = (e, point, into, o = {}) => {
    if (!e || !e.alive) return null; const D = { radius: 0.45, depth: 0.15, crumple: 0.4, maxDepth: 0.35, exclude: /^(roda|volante|wheel)/i, ...(e._deform || {}), ...o };
    let p = V3(point), dir = V3(into).normalize(); if (dir.lengthSq() < 1e-6) return null;
    const hit = o.exact ? null : game.meshHit(e, p, dir); if (hit) { p = hit.point; if (o.alongNormal) dir = hit.normal.clone().negate(); }
    const depth = Math.min(D.depth, D.maxDepth), r = D.radius; if (depth <= 1e-4) return null;
    const inv = new THREE.Matrix4(), lp = new THREE.Vector3(), ld = new THREE.Vector3(), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    let moved = 0;
    e.object.updateMatrixWorld(true);
    e.object.traverse(m => {
      if (!m.isMesh || m.isSkinnedMesh || m.isInstancedMesh || m.userData.noDent) return;
      for (let q = m; q && q !== e.object.parent; q = q.parent) if (q.name && D.exclude && D.exclude.test(q.name)) return;
      const g0 = m.geometry; if (!g0 || !g0.attributes.position) return;
      // teste rápido pela esfera envolvente
      if (!g0.boundingSphere) g0.computeBoundingSphere(); const ws = m.getWorldScale(a).x; const bc = g0.boundingSphere.center.clone().applyMatrix4(m.matrixWorld); if (bc.distanceTo(p) > g0.boundingSphere.radius * ws + r) return;
      if (!m.userData._dentOwn) { m.geometry = g0.clone(); m.userData._dentOwn = true; }
      const g = m.geometry, P = g.attributes.position, N = g.attributes.normal; inv.copy(m.matrixWorld).invert(); lp.copy(p).applyMatrix4(inv);
      ld.copy(dir).transformDirection(inv); const s = 1 / Math.max(1e-6, ws), rl = r * s, dl = depth * s;
      const touched = new Uint8Array(P.count); let any = false;
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); const dd = v.distanceTo(lp); if (dd >= rl) continue;
        const f = 0.5 + 0.5 * Math.cos(Math.PI * dd / rl), j = 1 + (hash(i + Math.round(lp.x * 997 + lp.z * 131)) - 0.5) * 2 * D.crumple;
        v.addScaledVector(ld, dl * f * j); P.setXYZ(i, v.x, v.y, v.z); touched[i] = 1; any = true; moved++; }
      if (!any) return;
      P.needsUpdate = true;
      if (N) { // normais refeitas só onde mexeu (facetas = metal amassado)
        if (g.index) { g.computeVertexNormals(); }
        else for (let t = 0; t < P.count; t += 3) { if (!(touched[t] | touched[t + 1] | touched[t + 2])) continue; a.fromBufferAttribute(P, t); b.fromBufferAttribute(P, t + 1); c.fromBufferAttribute(P, t + 2); n.subVectors(c, b).cross(a.clone().sub(b)).normalize(); for (let k = 0; k < 3; k++) N.setXYZ(t + k, n.x, n.y, n.z); }
        N.needsUpdate = true; }
      g.computeBoundingSphere(); g.computeBoundingBox();
    });
    if (!moved) return null;
    const info = { point: p, depth, radius: r, direction: dir, speed: o.speed }; e.emit('dent', info); game.emit('dent', { entity: e, ...info }); return info;
  };

  /** liga o amassado automático: batidas (física), quedas e tiros */
  Entity.prototype.deformable = function (o = {}) { this._deform = { radius: 0.5, depth: 0.2, minSpeed: 3, strength: 1, crumple: 0.4, maxDepth: 0.35, cooldown: 0.12, ...o }; this._dentT = -1; return this; };
}
/** chamado pela física (dynamics.js) a cada batida com ponto de contato */
export function dentFromHit(e, speed, into, point) {
  const D = e._deform, g = e.game; if (!D || !point || speed < D.minSpeed || g.time - (e._dentT ?? -1) < D.cooldown) return; e._dentT = g.time;
  const k = Math.min(1, (speed - D.minSpeed) / 18), depth = Math.min(D.maxDepth, D.depth * (0.25 + k * 1.6) * D.strength), radius = D.radius * (0.7 + k * 0.8);
  g._queue.push(() => g.dent(e, point, into, { depth, radius, speed }));
}
