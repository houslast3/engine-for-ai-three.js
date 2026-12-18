/**
 * Vento global: uniforms compartilhados e injeção no vertex shader.
 * Cada geometria de vegetação carrega o atributo `aWind` (0 na base
 * do tronco → 1 nas pontas/folhas), então o movimento cresce com a
 * altura e é mais forte nas extremidades.
 */
import * as THREE from 'three';

export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1.0 },
};

let elapsed = 0;

export function updateWind(dt, strength = 1) {
  elapsed += dt;
  windUniforms.uTime.value = elapsed;
  windUniforms.uWind.value = strength;
}

/** Aplica o vento a um material MeshStandard/MeshBasic via onBeforeCompile. */
export function applyWind(material, { base = 1 } = {}) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.uniforms.uWindBase = { value: base };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aWind;
         uniform float uTime;
         uniform float uWind;
         uniform float uWindBase;`
      )
      .replace(
        '#include <project_vertex>',
        `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        {
          float w = aWind * uWindBase;
          if (w > 0.0001) {
            float ph  = uTime * 1.35 + (mvPosition.x * 0.34 + mvPosition.z * 0.29);
            float ph2 = uTime * 2.6  + (mvPosition.x * 0.71 - mvPosition.z * 0.53);
            float gust = sin(uTime * 0.31 + mvPosition.x * 0.045 + mvPosition.z * 0.037) * 0.5 + 0.5;
            float sway = sin(ph) * 0.62 + sin(ph2 + 1.7) * 0.38;
            vec3 dir = normalize(vec3(1.0, 0.0, 0.52));
            float amp = uWind * w * (0.16 + gust * 0.30);
            mvPosition.xyz += dir * sway * amp;
            mvPosition.y   += sin(ph2 * 0.8 + 2.1) * amp * 0.22 * w;
          }
        }
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`
      );
  };
  material.customProgramCacheKey = () => 'bioma-wind-' + base;
  material.userData.biomaWind = base; // registrado p/ a biblioteca extrair
  material.needsUpdate = true;
  return material;
}

/** Preenche o atributo aWind de uma geometria a partir de uma função. */
export function bakeWind(geometry, fn) {
  const pos = geometry.attributes.position;
  const arr = new Float32Array(pos.count);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    arr[i] = fn(v, i);
  }
  geometry.setAttribute('aWind', new THREE.BufferAttribute(arr, 1));
  return geometry;
}
