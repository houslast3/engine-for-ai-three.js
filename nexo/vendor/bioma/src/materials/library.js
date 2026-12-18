/**
 * Biblioteca de materiais compartilhados.
 * Regras: cores embutidas nos mapas (color = white para não escurecer),
 * materiais reutilizados entre todas as instâncias de uma geração.
 */
import * as THREE from 'three';
import { getBarkSet } from './barkTextures.js';
import { getGroundSet } from './groundTextures.js';
import {
  getBroadleafCard, getBirchCard, getWillowStrandCard, getNeedleSprayCard,
  getCypressSprayCard, getBaobabCard, getPalmFrondTexture, getBananaLeafTexture,
  getFernFrondTexture, getFlowerTexture, getShrubCard, getVineCard,
  getBambooLeafCard, getAlienRibbonCard, getCactusSkin, getSucculentSkin,
  getParticleTexture,
} from './foliageTextures.js';
import { applyWind } from '../animation/wind.js';

/** Casca por tipo de árvore */
export const BARK_KIND = {
  folhosa: 'oak',
  pinheiro: 'pine',
  cipreste: 'cypress',
  palmeira: 'palm',
  salgueiro: 'willow',
  baoba: 'baobab',
  betula: 'birch',
  bananeira: 'banana',
  bambu: 'bamboo',
};

let cache = null;

export function getParticleMap() { return getParticleTexture(); }

/**
 * Cria (e cacheia) todos os materiais de uma geração.
 * @param biome { groundTint: [r,g,b], leafTints: {folhosa:[h,s,l]...}, roughnessMul }
 */
export function getMaterials(biome) {
  if (cache && cache.biomeId === biome.id) return cache;

  const bark = {};
  const barkKinds = new Set(Object.values(BARK_KIND));
  for (const kind of barkKinds) {
    const set = getBarkSet(kind);
    const m = new THREE.MeshStandardMaterial({
      map: set.map,
      normalMap: set.normalMap,
      roughnessMap: set.roughnessMap,
      color: 0xffffff,          // albedo embutido — não escurecer
      roughness: 1.0,
      metalness: 0.0,
      normalScale: new THREE.Vector2(1.0, 1.0),
    });
    applyWind(m, { base: 0.35 });
    bark[kind] = m;
  }

  /** Cartões de folha (alphaTest) */
  function leafMat(map, { windBase = 1, alphaTest = 0.42, roughness = 0.72 } = {}) {
    const m = new THREE.MeshStandardMaterial({
      map,
      color: 0xffffff,
      alphaTest,
      transparent: false,
      side: THREE.DoubleSide,
      roughness,
      metalness: 0,
      // leve viés de luz de trás p/ folhas finas
      emissive: new THREE.Color(0x0e1c0a),
      emissiveIntensity: 0.5,
    });
    applyWind(m, { base: windBase });
    return m;
  }

  const leaf = {
    broadleaf: leafMat(getBroadleafCard()),
    birch: leafMat(getBirchCard()),
    willow: leafMat(getWillowStrandCard(), { windBase: 1.35 }),
    needle: leafMat(getNeedleSprayCard(), { windBase: 0.55, alphaTest: 0.38 }),
    cypress: leafMat(getCypressSprayCard(), { windBase: 0.5, alphaTest: 0.4 }),
    baobab: leafMat(getBaobabCard()),
    palmFrond: leafMat(getPalmFrondTexture(), { windBase: 1.1, alphaTest: 0.52 }),
    banana: leafMat(getBananaLeafTexture(), { windBase: 1.15, alphaTest: 0.45 }),
    fern: leafMat(getFernFrondTexture(), { windBase: 1.2, alphaTest: 0.4 }),
    flower0: leafMat(getFlowerTexture(8), { windBase: 1.1 }),
    flower1: leafMat(getFlowerTexture(48), { windBase: 1.1 }),
    flower2: leafMat(getFlowerTexture(285), { windBase: 1.1 }),
    shrub: leafMat(getShrubCard()),
    vine: leafMat(getVineCard(), { windBase: 1.25, alphaTest: 0.4 }),
    bamboo: leafMat(getBambooLeafCard(), { windBase: 1.15 }),
    alien: leafMat(getAlienRibbonCard(), { windBase: 1.25 }),
  };

  // vegetação não lenhosa (grama, caules): material simples com vento
  const stem = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  applyWind(stem, { base: 1.1 });

  const stemBrown = new THREE.MeshStandardMaterial({
    color: 0x6e5a41,
    roughness: 0.85,
    metalness: 0,
  });
  applyWind(stemBrown, { base: 0.8 });

  const stemGreen = new THREE.MeshStandardMaterial({
    color: 0x5d7a3e,
    roughness: 0.78,
    metalness: 0,
  });
  applyWind(stemGreen, { base: 1.0 });

  const grass = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.75,
    metalness: 0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  applyWind(grass, { base: 1.35 });

  const cactus = new THREE.MeshStandardMaterial({
    map: getCactusSkin(),
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
  });
  applyWind(cactus, { base: 0.06 });

  const succulent = new THREE.MeshStandardMaterial({
    map: getSucculentSkin(),
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0,
  });
  applyWind(succulent, { base: 0.1 });

  const groundSet = getGroundSet(biome.ground);
  const ground = new THREE.MeshStandardMaterial({
    map: groundSet.map,
    normalMap: groundSet.normalMap,
    roughnessMap: groundSet.roughnessMap,
    color: new THREE.Color(...(biome.groundTint || [1, 1, 1])),
    roughness: 1.0,
    metalness: 0,
  });

  cache = { biomeId: biome.id, bark, leaf, stem, stemBrown, stemGreen, grass, cactus, succulent, ground };
  return cache;
}

export function disposeMaterials() {
  if (!cache) return;
  const all = [
    ...Object.values(cache.bark),
    ...Object.values(cache.leaf),
    cache.stem, cache.stemBrown, cache.stemGreen,
    cache.grass, cache.cactus, cache.succulent, cache.ground,
  ];
  for (const m of all) m.dispose();
  cache = null;
}
