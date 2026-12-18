/**
 * BIOMA — biblioteca de geração procedural de biomas (single-file).
 *
 * Gera ecossistemas completos como DADOS PUROS (typed arrays + descritores),
 * sem depender de DOM, canvas ou engine: roda em Node, browsers, workers e
 * qualquer engine 3D (Three.js, Babylon, PlayCanvas, Godot via ponte, etc.).
 *
 * Uso básico (ESM):
 *   import { generateBiome } from './bioma.js';
 *   const biome = generateBiome({ preset: 'floresta-umida', seed: 42 });
 *   biome.trees[0].geometry.position  // Float32Array
 *   biome.terrain.heightAt(10, 20)    // número
 *
 * Adapter Three.js (bring-your-own-three):
 *   import * as THREE from 'three';
 *   import { generateBiome, buildWith } from './bioma.js';
 *   const data = generateBiome({ preset: 'arido' });
 *   const view = buildWith(THREE, data);   // group + luzes + céu + névoa
 *
 * Presets: humid | autumn | alien | arid  (ou aliases pt-BR:
 * 'floresta-umida', 'bosque-de-outono', 'jardim-alienigena', 'ambiente-arido')
 */

import * as THREE from 'three';
import { BIOMES, getBiome } from '../src/generation/biomes.js';
import { SPECIES, SPECIES_IDS } from '../src/generation/treeSkeleton.js';
import { createTerrain, createTerrainMesh, TERRAIN_SIZE } from '../src/generation/terrain.js';
import { createForest } from '../src/generation/trees.js';
import { createUnderstory, TYPE_PROPS } from '../src/generation/understory.js';
import { getMaterials, getParticleMap } from '../src/materials/library.js';
import { sunDirectionFor } from '../src/scene/lighting.js';
import { createRandom } from '../src/core/random.js';

export const VERSION = '1.0.0';

/** Presets oficiais (objetos completos: paleta, luz, pesos, etc.). */
export const PRESETS = BIOMES;

/** Perfis das 8 espécies de árvore. */
export { SPECIES, SPECIES_IDS };

/** Propriedades de posicionamento dos tipos de sub-bosque. */
export { TYPE_PROPS };

const ALIASES = {
  humid: 'humid', umida: 'humid', 'floresta-umida': 'humid', floresta: 'humid', tropical: 'humid',
  autumn: 'autumn', outono: 'autumn', 'bosque-de-outono': 'autumn', bosque: 'autumn',
  alien: 'alien', alienigena: 'alien', 'jardim-alienigena': 'alien', alienigena2: 'alien',
  arid: 'arid', arido: 'arid', 'ambiente-arido': 'arid', deserto: 'arid',
};

function slug(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function resolvePreset(id) {
  const s = slug(id ?? 'humid');
  return ALIASES[s] || (BIOMES.some((b) => b.id === s) ? s : 'humid');
}

export function getPreset(id) {
  return getBiome(resolvePreset(id));
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/* ---------------------------------------------------------------
 * Extração: objetos internos do Three.js → dados puros
 * ------------------------------------------------------------- */

function extractGeometry(g) {
  const a = g.attributes;
  const out = {
    position: a.position.array,
    normal: a.normal.array,
    uv: a.uv ? a.uv.array : null,
    index: g.index ? g.index.array : null,
    vertexCount: a.position.count,
  };
  if (a.aWind) out.aWind = a.aWind.array;
  if (a.color) out.color = a.color.array;
  return out;
}

function extractTexture(tex) {
  if (!tex || !tex.image) return null;
  const img = tex.image;
  const w = img.width, h = img.height;
  let data;
  if (img.__rawData) {
    data = img.__rawData;                       // canvas por software (Node)
  } else if (typeof img.getContext === 'function') {
    data = img.getContext('2d').getImageData(0, 0, w, h).data; // canvas real
  } else {
    return null;
  }
  // CanvasTexture usa flipY=true; DataTexture não aplicaria o flip —
  // invertemos as linhas na extração para preservar a orientação original.
  let out = new Uint8ClampedArray(data);
  if (tex.flipY !== false && h > 1) {
    const stride = w * 4;
    const flipped = new Uint8ClampedArray(out.length);
    for (let y = 0; y < h; y++) {
      flipped.set(out.subarray(y * stride, (y + 1) * stride), (h - 1 - y) * stride);
    }
    out = flipped;
  }
  return {
    width: w,
    height: h,
    data: out,
    colorSpace: tex.colorSpace || '',
    wrapS: tex.wrapS,
    wrapT: tex.wrapT,
    repeat: [tex.repeat.x, tex.repeat.y],
    anisotropy: tex.anisotropy || 1,
  };
}

function materialDescriptor(m) {
  return {
    color: '#' + m.color.getHexString(),
    roughness: m.roughness,
    metalness: m.metalness,
    side: m.side,                    // 0=back, 1=front, 2=double (enum do three)
    flatShading: !!m.flatShading,
    vertexColors: !!m.vertexColors,
    transparent: !!m.transparent,
    alphaTest: m.alphaTest || 0,
    emissive: '#' + (m.emissive ? m.emissive.getHexString() : '000000'),
    emissiveIntensity: m.emissiveIntensity ?? 1,
    windBase: m.userData && m.userData.biomaWind != null ? m.userData.biomaWind : null,
    normalScale: m.normalScale ? [m.normalScale.x, m.normalScale.y] : null,
    map: m.map ? extractTexture(m.map) : null,
    normalMap: m.normalMap ? extractTexture(m.normalMap) : null,
    roughnessMap: m.roughnessMap ? extractTexture(m.roughnessMap) : null,
  };
}

/* ---------------------------------------------------------------
 * generateBiome — API principal
 * ------------------------------------------------------------- */

/**
 * Gera um bioma completo como dados puros.
 *
 * @param {object} [options]
 * @param {string} [options.preset='humid']  id do preset (ou alias pt-BR)
 * @param {number} [options.seed]            semente (aleatória se omitida)
 * @param {number} [options.trees]           nº de árvores (0..400; default do preset)
 * @param {number} [options.understory]      nº de plantas do sub-bosque (0..8000)
 * @param {number} [options.density=1]       densidade vegetal (0.1..3)
 * @returns {object} biome — ver README/typedef abaixo
 */
export function generateBiome(options = {}) {
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const presetId = resolvePreset(options.preset ?? options.id ?? 'humid');
  const biome = getBiome(presetId);
  const seed = ((options.seed ?? Math.floor(Math.random() * 4294967296)) >>> 0);
  const density = clamp(options.density ?? 1, 0.1, 3);
  const treeCount = Math.round(clamp(options.trees ?? biome.defaults.trees, 0, 400));
  const underCount = Math.round(clamp(options.understory ?? biome.defaults.understory, 0, 8000));

  // --- materiais + terreno + floresta + sub-bosque (pipeline do app) ---
  const materials = getMaterials(biome);
  const terrainData = createTerrain(biome, seed);
  const terrainMesh = createTerrainMesh(terrainData, materials.ground);

  const forest = createForest({
    biome, seed, treeCount, terrain: terrainData, materials, density,
  });
  const understory = createUnderstory({
    biome, seed, count: underCount, density,
    terrain: terrainData, materials, footprints: forest.footprints,
  });

  // mapa material → chave ('bark.oak', 'leaf.fern', 'ground', ...)
  const matKey = new Map();
  for (const [k, m] of Object.entries(materials.bark)) matKey.set(m, `bark.${k}`);
  for (const [k, m] of Object.entries(materials.leaf)) matKey.set(m, `leaf.${k}`);
  for (const k of ['stem', 'stemBrown', 'stemGreen', 'grass', 'cactus', 'succulent', 'ground']) {
    matKey.set(materials[k], k);
  }

  // --- árvores: par bark/leaf por template (userData.treeKey) ---
  const treeRecs = new Map();
  for (const m of forest.group.children) {
    const key = m.userData.treeKey;
    if (!key) continue;
    let rec = treeRecs.get(key);
    if (!rec) {
      const [species, ti] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))];
      rec = {
        species,
        label: SPECIES[species] ? SPECIES[species].label : species,
        barkKey: SPECIES[species] ? SPECIES[species].bark : null,
        leafKey: SPECIES[species] ? SPECIES[species].leaf : null,
        templateIndex: ti,
        instances: { count: m.count, matrices: m.instanceMatrix.array },
      };
      treeRecs.set(key, rec);
    }
    const part = m.name.startsWith('tree-bark') ? 'bark' : 'leaf';
    rec[part] = { geometry: extractGeometry(m.geometry), material: matKey.get(m.material) || null };
    if (m.instanceColor) {
      rec.instances[part === 'bark' ? 'barkColors' : 'leafColors'] = m.instanceColor.array;
    }
  }

  // --- sub-bosque: partes por template (userData.underKey) ---
  const underRecs = new Map();
  for (const m of understory.group.children) {
    const key = m.userData.underKey;
    if (!key) continue;
    let rec = underRecs.get(key);
    if (!rec) {
      const type = key.slice(0, key.lastIndexOf(':'));
      rec = {
        type,
        templateIndex: Number(key.slice(key.lastIndexOf(':') + 1)),
        shadow: !!(TYPE_PROPS[type] && TYPE_PROPS[type].shadow),
        parts: [],
        instances: { count: m.count, matrices: m.instanceMatrix.array },
      };
      underRecs.set(key, rec);
    }
    rec.parts.push({ geometry: extractGeometry(m.geometry), material: matKey.get(m.material) || null });
    if (m.instanceColor && !rec.instances.colors) rec.instances.colors = m.instanceColor.array;
  }

  // --- terreno (mesmo schema das demais geometrias: position/normal/uv/...) ---
  const terrainGeo = extractGeometry(terrainMesh.geometry);
  const normalAtRaw = terrainData.normalAt;
  const terrain = {
    ...terrainGeo,               // position, normal, uv, color, index, vertexCount
    size: TERRAIN_SIZE,
    heightAt: (x, z) => terrainData.heightAt(x, z),
    normalAt: (x, z) => { const v = normalAtRaw(x, z); return [v.x, v.y, v.z]; },
    slopeAt: (x, z) => terrainData.slopeAt(x, z),
  };

  // --- materiais (descritores) ---
  const materialList = {};
  for (const [m, key] of matKey) {
    materialList[key] = materialDescriptor(m);
  }

  // --- cena: céu, névoa, luz, partículas, vento, câmera ---
  const sunDir = sunDirectionFor(biome);
  const scene = {
    sky: { ...biome.sky },
    fog: { ...biome.fog },
    sun: { ...biome.sun, dir: [sunDir.x, sunDir.y, sunDir.z] },
    hemi: { ...biome.hemi },
    particles: { ...biome.particles, texture: extractTexture(getParticleMap()) },
    wind: biome.wind,
    defaults: { ...biome.defaults },
    camera: { position: [44, 22, 52], target: [0, 5, 0], fov: 50, near: 0.1, far: 2400 },
  };

  // --- estatísticas ---
  let triangles = terrain.index ? terrain.index.length / 3 : 0;
  const countTris = (g, n) => {
    if (!g || !g.index) return;
    triangles += (g.index.length / 3) * n;
  };
  for (const rec of treeRecs.values()) {
    countTris(rec.bark && rec.bark.geometry, rec.instances.count);
    countTris(rec.leaf && rec.leaf.geometry, rec.instances.count);
  }
  for (const rec of underRecs.values()) {
    for (const p of rec.parts) countTris(p.geometry, rec.instances.count);
  }

  const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());

  return {
    version: VERSION,
    preset: { id: biome.id, name: biome.name, desc: biome.desc, swatch: biome.swatch },
    seed,
    params: { trees: treeCount, understory: underCount, density },
    stats: {
      trees: forest.count,
      understory: understory.count,
      objects: forest.count + understory.count,
      triangles: Math.round(triangles),
      templates: { trees: treeRecs.size, understory: underRecs.size },
      textures: countTextures(materialList, scene),
      ms: Math.round(t1 - t0),
    },
    // nota: terreno usa position/normal/uv/color (mesmo schema das geometrias)
    terrain,
    trees: [...treeRecs.values()].sort((a, b) =>
      a.species === b.species ? a.templateIndex - b.templateIndex : a.species.localeCompare(b.species)),
    understory: [...underRecs.values()].sort((a, b) =>
      a.type === b.type ? a.templateIndex - b.templateIndex : a.type.localeCompare(b.type)),
    footprints: forest.footprints,
    bySpecies: forest.bySpecies,
    materials: materialList,
    scene,
  };
}

function countTextures(materialList, scene) {
  let n = 0;
  for (const d of Object.values(materialList)) {
    if (d.map) n++;
    if (d.normalMap) n++;
    if (d.roughnessMap) n++;
  }
  if (scene.particles.texture) n++;
  return n;
}

/** Gera os 4 presets oficiais de uma vez. */
export function generateAllBiomes(options = {}) {
  const out = {};
  for (const p of BIOMES) out[p.id] = generateBiome({ ...options, preset: p.id });
  return out;
}

// nota (vendor Nexo): a exportação `buildWith` (adaptador Three.js original da BIOMA) foi removida de propósito —
// ela importa sua própria cópia de 'three' (^0.170) e monta a cena sozinha. A Nexo usa o THREE dela (r180, de
// ./core.js) para instanciar a vegetação (ver nexo/biome.js); generateBiome() continua 100% dados puros.

export default {
  VERSION,
  PRESETS,
  SPECIES,
  SPECIES_IDS,
  TYPE_PROPS,
  generateBiome,
  generateAllBiomes,
  getPreset,
  resolvePreset,
};
