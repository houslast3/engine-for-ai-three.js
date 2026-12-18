/**
 * Iluminação: sol direcional com sombras suaves + hemisférica.
 */
import * as THREE from 'three';

export function sunDirectionFor(biome) {
  const el = (biome.sun.elevation * Math.PI) / 180;
  const az = (biome.sun.azimuth * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.cos(az),
    Math.sin(el),
    Math.cos(el) * Math.sin(az)
  ).normalize();
}

export function createLighting(biome) {
  const group = new THREE.Group();
  group.name = 'lighting';

  const sunDir = sunDirectionFor(biome);
  const sun = new THREE.DirectionalLight(biome.sun.color, biome.sun.intensity);
  sun.position.copy(sunDir).multiplyScalar(150);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.near = 30;
  sun.shadow.camera.far = 320;
  const S = 95;
  sun.shadow.camera.left = -S;
  sun.shadow.camera.right = S;
  sun.shadow.camera.top = S;
  sun.shadow.camera.bottom = -S;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.2;
  group.add(sun);
  group.add(sun.target);

  const hemi = new THREE.HemisphereLight(biome.hemi.sky, biome.hemi.ground, biome.hemi.intensity);
  group.add(hemi);

  const ambient = new THREE.AmbientLight(0xffffff, 0.1);
  group.add(ambient);

  function applyBiome(b) {
    sun.color.set(b.sun.color);
    sun.intensity = b.sun.intensity;
    const dir = sunDirectionFor(b);
    sun.position.copy(dir).multiplyScalar(150);
    hemi.color.set(b.hemi.sky);
    hemi.groundColor.set(b.hemi.ground);
    hemi.intensity = b.hemi.intensity;
    return dir;
  }

  return { group, sun, hemi, ambient, applyBiome, sunDir };
}
