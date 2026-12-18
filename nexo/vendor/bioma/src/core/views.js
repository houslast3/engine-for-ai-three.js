/**
 * Vista padrão da cena — constantes puras, sem dependência de renderização.
 * Mantidas separadas de scene.js para que a geração (e a biblioteca BIOMA)
 * não precise importar o viewport/WebGL.
 */
import * as THREE from 'three';

export const DEFAULT_VIEW = {
  position: new THREE.Vector3(44, 22, 52),
  target: new THREE.Vector3(0, 5, 0),
};
