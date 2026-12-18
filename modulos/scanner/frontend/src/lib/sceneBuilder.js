import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import * as P from './primitives.js';

export function b64ToFloat32(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export function b64ToUint8(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function b64ToUint16(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Uint16Array(bytes.buffer);
}

export function buildPointCloudMesh(pcPayload, pointSize = 0.032) {
  if (!pcPayload || !pcPayload.count) return null;
  const positions = b64ToFloat32(pcPayload.xyz_b64_f32);
  const rgbU8 = b64ToUint8(pcPayload.rgb_b64_u8);
  const colors = new Float32Array(rgbU8.length);
  for (let i = 0; i < rgbU8.length; i++) colors[i] = rgbU8[i] / 255;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeBoundingSphere();

  const mat = new THREE.PointsMaterial({
    size: pointSize,
    vertexColors: true,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: true,
  });
  const pts = new THREE.Points(geom, mat);
  pts.name = 'metric_point_cloud';
  return pts;
}

export function disposeObject3D(obj) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry && !child.geometry.userData?.sharedCached) child.geometry.dispose();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => {
        if (m.map && !m.map.userData?.sharedCached) m.map.dispose();
        if (m.bumpMap && !m.bumpMap.userData?.sharedCached) m.bumpMap.dispose();
        m.dispose();
      });
    }
  });
}

/**
 * Executa um script gerado automaticamente ou retornado por uma IA/agente.
 * Aceita código com `import * as P from './primitives.js'` e `export function buildRoom(THREE) { ... }`
 * ou `function buildRoom(THREE, P) { ... }` ou corpo direto retornando um THREE.Object3D.
 */
export function evaluateRoomScript(rawCode, sceneIR) {
  if (!rawCode || !rawCode.trim()) {
    throw new Error('O script está vazio.');
  }
  // Strip ES module import lines referencing primitives.js / three (we inject P and THREE directly)
  let cleaned = rawCode
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/\bexport\s+default\s+/g, '')
    .replace(/\bexport\s+(?=(function|const|let|var|class)\b)/g, '');

  // Block obvious network/DOM escapes in the lightweight sandbox
  const forbidden = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'document.cookie', 'eval(', 'import('];
  for (const tok of forbidden) {
    if (cleaned.includes(tok)) {
      throw new Error(`Chamada bloqueada no sandbox 3D: "${tok}". Use apenas P.* e THREE.*.`);
    }
  }

  // Spread all P helpers into scope too so AI scripts can write either `P.createBox(...)` or `createBox(...)`
  const helperNames = Object.keys(P).filter((k) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k));
  const helperVals = helperNames.map((k) => P[k]);

  const wrapped = `
    "use strict";
    ${cleaned}
    if (typeof buildRoom === 'function') return buildRoom(THREE, P, sceneIR);
    if (typeof createScene === 'function') return createScene(THREE, P, sceneIR);
    if (typeof buildScene === 'function') return buildScene(THREE, P, sceneIR);
    throw new Error('Defina uma função "export function buildRoom(THREE)" retornando um THREE.Group.');
  `;

  // Shadow globals window/document/globalThis inside the function scope
  const fn = new Function(
    'THREE',
    'P',
    'sceneIR',
    'window',
    'document',
    'globalThis',
    'fetch',
    ...helperNames,
    wrapped
  );
  const result = fn(THREE, P, sceneIR, undefined, undefined, undefined, undefined, ...helperVals);
  if (!result || !result.isObject3D) {
    throw new Error('buildRoom(THREE) precisa retornar um THREE.Object3D / THREE.Group válido.');
  }
  return result;
}

export async function exportSceneToGLB(object3D) {
  const exporter = new GLTFExporter();
  return new Promise((resolve, reject) => {
    exporter.parse(
      object3D,
      (binary) => {
        if (binary instanceof ArrayBuffer) {
          resolve(new Blob([binary], { type: 'model/gltf-binary' }));
        } else {
          resolve(new Blob([JSON.stringify(binary)], { type: 'model/gltf+json' }));
        }
      },
      (err) => reject(err),
      { binary: true, onlyVisible: true }
    );
  });
}

export function buildStandaloneHTML(scriptJs, primitivesJsSource, title = 'PRISMA 3D — Quarto') {
  const safeTitle = String(title).replace(/[<>]/g, '');
  // Convert primitives.js and script.js to inline module code using an importmap for three
  const primClean = primitivesJsSource.replace(/import \* as THREE from ['"]three['"];?/, '');
  const scriptClean = scriptJs
    .replace(/import \* as P from ['"]\.\/primitives\.js['"];?/, '')
    .replace(/import \* as THREE from ['"]three['"];?/, '')
    .replace(/\bexport\s+function\s+buildRoom/g, 'function buildRoom');

  const exportedNames = [
    'createBox', 'createRoundedBox', 'createCushion', 'createLathe', 'createContactShadow',
    'createPlane', 'createCylinder', 'createSphere',
    'createCone', 'createCapsule', 'createTorus', 'createWedge', 'createPrism',
    'createExtrudedPolygon', 'createArch', 'createTube', 'createFloor', 'createCeiling',
    'createWall', 'createWindow', 'createDoor', 'createBaseboard', 'createPillar',
    'createStairs', 'createGroup', 'createObjectFromParts', 'createPrimitive',
    'createLight', 'createCameraMarker', 'buildSceneObject', 'createRoomScene',
  ];

  const primNoExport = primClean.replace(/\bexport\s+(?=(function|const|let|var)\b)/g, '');

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#0c0e13;font-family:system-ui,sans-serif;color:#eef1f6}
  #hud{position:fixed;top:14px;left:14px;background:rgba(19,22,31,.82);border:1px solid #262c3b;padding:8px 14px;border-radius:10px;font-size:12px;backdrop-filter:blur(8px)}
  #hud b{color:#22d3ee}
</style>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
  }
}
</script>
</head>
<body>
<div id="hud"><b>PRISMA 3D</b> · ${safeTitle} · Arraste para orbitar, scroll para zoom</div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

${primNoExport}
const P = { ${exportedNames.join(', ')} };

${scriptClean}

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0c0e13');
scene.add(new THREE.GridHelper(12, 24, '#2a3347', '#191e2a'));

const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.05, 80);
camera.position.set(2.8, 2.9, 4.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.9, 0);

const room = buildRoom(THREE);
scene.add(room);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

(function loop() {
  requestAnimationFrame(loop);
  controls.update();
  renderer.render(scene, camera);
})();
</script>
</body>
</html>`;
}
