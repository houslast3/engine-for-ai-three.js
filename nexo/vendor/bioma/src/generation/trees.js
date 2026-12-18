/**
 * Florestamento: gera templates por espécie (variações), distribui árvores
 * em zonas (ruído) sobre o terreno com distância mínima e monta
 * InstancedMesh compartilhando geometria/materiais.
 */
import * as THREE from 'three';
import { growTree, SPECIES } from './treeSkeleton.js';
import { buildTreeMeshes } from './treeMeshes.js';
import { createRandom, hashSeed } from '../core/random.js';
import { createNoise } from '../core/noise.js';
import { DEFAULT_VIEW } from '../core/views.js';

const TEMPLATES_PER_SPECIES = 3;

function hashGrid(cell, size = 8) {
  const kx = Math.floor(cell.x / size);
  const kz = Math.floor(cell.z / size);
  return `${kx},${kz}`;
}

/**
 * @returns {{group: THREE.Group, count: number, footprints: Array, bySpecies: object}}
 */
export function createForest({ biome, seed, treeCount, terrain, materials, density = 1 }) {
  const group = new THREE.Group();
  group.name = 'forest';
  const rng = createRandom((seed ^ 0x1a2b3c) >>> 0);
  const zoneNoise = createNoise(hashSeed(seed + 91));

  const speciesEntries = Object.entries(biome.trees).filter(([, w]) => w > 0);

  // ---- templates ----
  const templates = new Map();
  speciesEntries.forEach(([id], si) => {
    const list = [];
    for (let k = 0; k < TEMPLATES_PER_SPECIES; k++) {
      const trng = createRandom(hashSeed(seed + si * 7919 + k * 131 + id.charCodeAt(0)));
      const skel = growTree(trng, id);
      const meshes = buildTreeMeshes(skel, trng);
      if (meshes.bark || meshes.leaf) list.push(meshes);
    }
    if (list.length) templates.set(id, list);
  });

  // ---- distribuição ----
  const placed = [];
  const grid = new Map();
  const cellSize = 8;
  const footprints = [];

  const innerR = 54;
  const outerR = 96;
  const nInner = Math.round(treeCount * 0.78);
  const nOuter = Math.max(0, treeCount - nInner);

  const spacingBase = Math.sqrt((Math.PI * innerR * innerR) * 0.72 / Math.max(6, nInner));
  const spacing = spacingBase / Math.sqrt(Math.max(0.35, density));

  function tryPlace(x, z, dmin) {
    const key = `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`;
    const near = grid.get(key) || [];
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = grid.get(`${Math.floor(x / cellSize) + ox},${Math.floor(z / cellSize) + oz}`);
        if (!arr) continue;
        for (const p of arr) {
          const dx = p.x - x, dz = p.z - z;
          if (dx * dx + dz * dz < dmin * dmin) return false;
        }
      }
    }
    void near;
    return true;
  }

  function addToGrid(p) {
    const key = `${Math.floor(p.x / cellSize)},${Math.floor(p.z / cellSize)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(p);
  }

  /** escolha de espécie respeitando zonas de ruído */
  function pickSpecies(x, z) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const id = rng.weighted(speciesEntries);
      const si = speciesEntries.findIndex(([s]) => s === id);
      const zval = zoneNoise.fbm2(x * 0.021 + si * 17.3, z * 0.021 - si * 9.1, 3);
      const weight = biome.trees[id];
      const threshold = 0.42 - Math.min(0.5, weight) * 0.2;
      if (zval > threshold || attempt === 5) return id;
    }
    return speciesEntries[0][0];
  }

  // mantém a vista inicial livre de troncos (a câmera não nasce dentro de uma árvore)
  const clearX = DEFAULT_VIEW.position.x;
  const clearZ = DEFAULT_VIEW.position.z;
  const clearR2 = 17 * 17;

  const candidates = [];
  const mkCandidate = (radius) => {
    const ang = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * radius;
    return { x: Math.cos(ang) * r, z: Math.sin(ang) * r };
  };

  let guard = 0;
  const target = nInner + nOuter;
  while (candidates.length < target && guard < target * 40) {
    guard++;
    const inInner = candidates.length < nInner;
    const c = mkCandidate(inInner ? innerR : outerR);
    const dcx = c.x - clearX, dcz = c.z - clearZ;
    if (dcx * dcx + dcz * dcz < clearR2) continue;
    const inOuterRing = Math.hypot(c.x, c.z) > innerR;
    const dmin = inOuterRing ? spacing * rng.range(1.4, 2.6) : spacing * rng.range(0.85, 1.2);
    if (!tryPlace(c.x, c.z, dmin)) continue;
    const slope = terrain.slopeAt(c.x, c.z);
    if (slope > 0.5) continue;
    const id = pickSpecies(c.x, c.z);
    const p = { ...c, id };
    candidates.push(p);
    addToGrid(p);
  }

  // ---- montagem das instâncias por template ----
  const perSpecies = new Map();
  for (const [id, list] of templates) perSpecies.set(id, list.map(() => ({ mats: [], leafColors: [], barkColors: [] })));

  const leafTint = new THREE.Color(1, 1, 1);
  const tmpColor = new THREE.Color();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const scaleV = new THREE.Vector3();
  const posV = new THREE.Vector3();
  const mtx = new THREE.Matrix4();

  for (const c of candidates) {
    const list = templates.get(c.id);
    if (!list) continue;
    const ti = rng.int(0, list.length - 1);
    const tpl = list[ti];
    const bucket = perSpecies.get(c.id)[ti];

    const y = terrain.heightAt(c.x, c.z) - 0.3;
    const s = rng.range(0.82, 1.3) * (biome.treeScale || 1);
    // inclinação leve — árvores não são perfeitamente retas
    eul.set(rng.gauss(0, 0.035), rng.range(0, Math.PI * 2), rng.gauss(0, 0.035));
    q.setFromEuler(eul);
    posV.set(c.x, y, c.z);
    scaleV.set(s, s * rng.range(0.94, 1.08), s);
    mtx.compose(posV, q, scaleV);
    bucket.mats.push(mtx.clone());

    // cor por instância: tinte do bioma + variação natural
    const tint = (biome.leafTints && biome.leafTints[c.id]) || [1, 1, 1];
    const j = rng.range(0.9, 1.12);
    const hj = rng.range(0.96, 1.05);
    tmpColor.setRGB(
      Math.min(2, tint[0] * j * hj),
      Math.min(2, tint[1] * j),
      Math.min(2, tint[2] * j / hj)
    );
    bucket.leafColors.push(tmpColor.clone());
    const bj = rng.range(0.93, 1.07);
    bucket.barkColors.push(new THREE.Color(bj, bj * rng.range(0.98, 1.03), bj * rng.range(0.97, 1.02)));

    footprints.push({ x: c.x, z: c.z, r: tpl.trunkRadius * s, species: c.id });
    placed.push(c);
  }

  // ---- InstancedMesh ----
  const barkMatOf = (sp) => materials.bark[SPECIES[sp].bark];
  const leafMatOf = (sp) => materials.leaf[SPECIES[sp].leaf];

  let objectTrees = 0;
  for (const [id, list] of templates) {
    const buckets = perSpecies.get(id);
    list.forEach((tpl, ti) => {
      const bucket = buckets[ti];
      const n = bucket.mats.length;
      if (!n) return;
      objectTrees += n;
      if (tpl.bark) {
        const mesh = new THREE.InstancedMesh(tpl.bark, barkMatOf(id), n);
        bucket.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
        bucket.barkColors.forEach((c, i) => mesh.setColorAt(i, c));
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.name = `tree-bark-${id}`;
        mesh.userData.treeKey = `${id}:${ti}`; // p/ extração da biblioteca
        group.add(mesh);
      }
      if (tpl.leaf) {
        const mesh = new THREE.InstancedMesh(tpl.leaf, leafMatOf(id), n);
        bucket.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
        bucket.leafColors.forEach((c, i) => mesh.setColorAt(i, c));
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false;
        mesh.name = `tree-leaf-${id}`;
        mesh.userData.treeKey = `${id}:${ti}`; // p/ extração da biblioteca
        group.add(mesh);
      }
    });
  }

  void leafTint;
  return { group, count: objectTrees, footprints, bySpecies: [...templates.keys()] };
}
