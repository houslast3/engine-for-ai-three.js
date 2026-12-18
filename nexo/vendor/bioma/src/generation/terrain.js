/**
 * Terreno procedural: relevo suave que recebe raízes e plantas.
 * A mesma função de altura é usada pela malha e pelo posicionamento,
 * garantindo que nada fique flutuando.
 */
import * as THREE from 'three';
import { createNoise } from '../core/noise.js';

export const TERRAIN_SIZE = 300;

export function createTerrain(biome, seed) {
  const noise = createNoise((seed ^ 0x51ed27ab) >>> 0);
  const cfg = biome.terrain;
  const amp = cfg.amp;
  const freq = cfg.freq;
  const rough = cfg.rough ?? 0.3;

  function heightAt(x, z) {
    let h = noise.fbm2(x * freq, z * freq, 5, 2.1, 0.5) * amp;
    h += noise.fbm2(x * freq * 3.1 + 40, z * freq * 3.1 - 17, 3) * amp * rough * 0.45;
    // depressões suaves onde a vegetação concentra
    h -= Math.max(0, noise.fbm2(x * freq * 1.7 - 60, z * freq * 1.7 + 25, 2)) * amp * rough * 0.5;
    return h;
  }

  function normalAt(x, z, out = new THREE.Vector3()) {
    const e = 0.6;
    const hL = heightAt(x - e, z), hR = heightAt(x + e, z);
    const hD = heightAt(x, z - e), hU = heightAt(x, z + e);
    out.set(hL - hR, 2 * e, hD - hU).normalize();
    return out;
  }

  /** declividade [0..1] (0 = plano) */
  function slopeAt(x, z) {
    const n = normalAt(x, z);
    return 1 - Math.max(0, n.y);
  }

  const segs = 190;
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const nrm = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    // cor de vértice: variação macro sutil (vales um pouco mais escuros)
    normalAt(x, z, nrm);
    const v = 0.9 + noise.fbm2(x * 0.03 + 9, z * 0.03 - 4, 3) * 0.12 - (1 - nrm.y) * 0.1;
    colors[i * 3] = v;
    colors[i * 3 + 1] = v + 0.015;
    colors[i * 3 + 2] = v - 0.01;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  return { heightAt, normalAt, slopeAt, size: TERRAIN_SIZE };
}

export function createTerrainMesh(terrainData, material) {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, 190, 190);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const nrm = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, terrainData.heightAt(x, z));
    terrainData.normalAt(x, z, nrm);
    const v = 0.92 + Math.sin(x * 0.05) * Math.cos(z * 0.043) * 0.05;
    colors[i * 3] = v;
    colors[i * 3 + 1] = v + 0.02;
    colors[i * 3 + 2] = v - 0.012;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  material.vertexColors = true;
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}
