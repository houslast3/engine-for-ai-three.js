/**
 * PRISMA 3D — Biblioteca de Primitivas Three.js (standalone ES module)
 * --------------------------------------------------------------------
 * Convenção de coordenadas:
 *   - Sistema mão direita, eixo +Y para cima, 1 unidade = 1 metro, piso em y = 0.
 *   - Todas as funções geométricas aceitam:
 *       { id, name, position: [x,y,z], rotation: [rx,ry,rz], scale: [sx,sy,sz],
 *         anchor: 'center' | 'bottom', color, roughness, metalness, opacity,
 *         emissive, emissiveIntensity, wireframe, doubleSided,
 *         castShadow, receiveShadow, userData }
 *   - Use `anchor: 'bottom'` para apoiar objetos diretamente em y = 0 ou no topo de móveis.
 */
import * as THREE from 'three';

// ============================================================================
// 0. MOTOR DE TEXTURAS PBR PROCEDURAIS + PATCHES REAIS (100% OFFLINE & CACHED)
// ============================================================================

const _TEX_CACHE = new Map();
const _PATCH_CACHE = new Map();
const _TEX_LISTENERS = new Set();

export function onTextureReady(cb) {
  _TEX_LISTENERS.add(cb);
  return () => _TEX_LISTENERS.delete(cb);
}

function _notifyTextureReady() {
  for (const cb of _TEX_LISTENERS) {
    try { cb(); } catch { /* ignore */ }
  }
}

export const MATERIAL_PRESETS = {
  wood_planks:     { roughness: 0.62, metalness: 0.02, bump: 0.014, repeat: [3.2, 3.2] },
  wood_oak:        { roughness: 0.58, metalness: 0.02, bump: 0.008, repeat: [2.0, 2.0] },
  wood_walnut:     { roughness: 0.52, metalness: 0.03, bump: 0.008, repeat: [2.0, 2.0] },
  wood_dark:       { roughness: 0.48, metalness: 0.04, bump: 0.007, repeat: [2.0, 2.0] },
  plaster_matte:   { roughness: 0.92, metalness: 0.00, bump: 0.004, repeat: [3.5, 3.5] },
  plaster_textured:{ roughness: 0.95, metalness: 0.00, bump: 0.012, repeat: [4.0, 4.0] },
  concrete:        { roughness: 0.88, metalness: 0.02, bump: 0.011, repeat: [2.5, 2.5] },
  brick:           { roughness: 0.90, metalness: 0.00, bump: 0.020, repeat: [3.0, 3.0] },
  tile_ceramic:    { roughness: 0.34, metalness: 0.04, bump: 0.010, repeat: [4.5, 4.5] },
  tile_subway:     { roughness: 0.30, metalness: 0.04, bump: 0.010, repeat: [4.5, 4.5] },
  marble:          { roughness: 0.24, metalness: 0.04, bump: 0.003, repeat: [2.0, 2.0] },
  fabric_linen:    { roughness: 0.90, metalness: 0.00, bump: 0.010, repeat: [4.5, 4.5] },
  fabric_velvet:   { roughness: 0.84, metalness: 0.04, bump: 0.006, repeat: [3.0, 3.0] },
  fabric_boucle:   { roughness: 0.95, metalness: 0.00, bump: 0.016, repeat: [5.5, 5.5] },
  rug_woven:       { roughness: 0.96, metalness: 0.00, bump: 0.018, repeat: [5.0, 5.0] },
  carpet_plush:    { roughness: 0.96, metalness: 0.00, bump: 0.014, repeat: [5.0, 5.0] },
  leather:         { roughness: 0.42, metalness: 0.05, bump: 0.007, repeat: [4.0, 4.0] },
  rattan:          { roughness: 0.78, metalness: 0.00, bump: 0.018, repeat: [5.0, 5.0] },
  metal_brushed:   { roughness: 0.28, metalness: 0.84, bump: 0.004, repeat: [2.5, 2.5] },
  metal_dark:      { roughness: 0.36, metalness: 0.76, bump: 0.003, repeat: [2.0, 2.0] },
  glass:           { roughness: 0.08, metalness: 0.12, bump: 0.000, repeat: [1.0, 1.0] },
  screen_glass:    { roughness: 0.14, metalness: 0.28, bump: 0.000, repeat: [1.0, 1.0] },
  ceramic:         { roughness: 0.26, metalness: 0.04, bump: 0.003, repeat: [2.0, 2.0] },
  terracotta:      { roughness: 0.84, metalness: 0.00, bump: 0.011, repeat: [3.0, 3.0] },
  foliage:         { roughness: 0.72, metalness: 0.00, bump: 0.014, repeat: [3.0, 3.0] },
  chalkboard:      { roughness: 0.88, metalness: 0.00, bump: 0.004, repeat: [2.0, 2.0] },
  plastic_matte:   { roughness: 0.52, metalness: 0.04, bump: 0.002, repeat: [2.0, 2.0] },
  speckled:        { roughness: 0.88, metalness: 0.00, bump: 0.014, repeat: [4.0, 4.0] },
};

function _hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function _getProceduralTextures(matId) {
  if (typeof document === 'undefined' || !matId || matId === 'glass' || matId === 'screen_glass') return null;
  if (_TEX_CACHE.has(matId)) return _TEX_CACHE.get(matId);
  const sz = 256;
  const cAlb = document.createElement('canvas');
  const cBmp = document.createElement('canvas');
  cAlb.width = cBmp.width = sz;
  cAlb.height = cBmp.height = sz;
  const aCtx = cAlb.getContext('2d');
  const bCtx = cBmp.getContext('2d');
  const aImg = aCtx.createImageData(sz, sz);
  const bImg = bCtx.createImageData(sz, sz);
  const ad = aImg.data;
  const bd = bImg.data;

  const isPlank = matId === 'wood_planks';
  const isWood = matId.startsWith('wood_');
  const isTile = matId === 'tile_ceramic' || matId === 'tile_subway';
  const isBrick = matId === 'brick';
  const isMarble = matId === 'marble';
  const isFabric = matId.startsWith('fabric_') || matId === 'rug_woven' || matId === 'carpet_plush';
  const isRattan = matId === 'rattan';
  const isMetal = matId.startsWith('metal_');
  const isFoliage = matId === 'foliage';

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      let v = 0.92; // neutral high albedo multiplier so material.color stays true!
      let h = 0.50; // bump height [0..1]
      const n = _hash2(x, y);
      if (isWood) {
        let rowShift = 0;
        let plankVar = 0;
        let seam = 0;
        if (isPlank) {
          const ph = 32;
          const row = Math.floor(y / ph);
          const ly = y % ph;
          rowShift = (row * 97) % sz;
          const lx = (x + rowShift) % 128;
          const pId = row * 13 + Math.floor(((x + rowShift) % sz) / 128);
          plankVar = (_hash2(pId, 3.1) - 0.5) * 0.14;
          if (ly === 0 || ly === ph - 1 || lx === 0) seam = 1;
        }
        const u = (x + rowShift) / sz;
        const wv = Math.sin((y * 0.32 + Math.sin(u * Math.PI * 4) * 3.5 + Math.sin(y * 0.08 + u * 6.28) * 1.8));
        const fine = Math.sin(y * 1.45 + n * 1.2) * 0.25;
        const g = (wv * 0.5 + 0.5) * 0.75 + (fine * 0.5 + 0.5) * 0.25;
        v = 0.87 + g * 0.11 + plankVar - seam * 0.22;
        h = 0.40 + g * 0.32 - seam * 0.36;
      } else if (isTile || isBrick) {
        const bw = isBrick ? 64 : (matId === 'tile_subway' ? 64 : 64);
        const bh = isBrick ? 32 : (matId === 'tile_subway' ? 32 : 64);
        const row = Math.floor(y / bh);
        const off = (isBrick || matId === 'tile_subway') && (row % 2 === 1) ? bw / 2 : 0;
        const lx = (x + off) % bw;
        const ly = y % bh;
        const grout = (lx < 2 || ly < 2) ? 1 : 0;
        const tv = (_hash2(Math.floor((x + off) / bw), row) - 0.5) * (isBrick ? 0.14 : 0.04);
        v = grout ? (isBrick ? 0.78 : 0.72) : (0.94 + tv + (n - 0.5) * (isBrick ? 0.09 : 0.02));
        h = grout ? 0.10 : (0.68 + (n - 0.5) * (isBrick ? 0.28 : 0.06));
      } else if (isMarble) {
        const t = x * 0.035 + y * 0.022 + Math.sin(x * 0.06 - y * 0.04) * 2.2 + Math.sin(y * 0.11 + x * 0.05) * 0.9;
        const vein = Math.pow(Math.max(0, 1.0 - Math.abs(Math.sin(t)) * 3.8), 2.0);
        v = 0.97 - vein * 0.18 + (n - 0.5) * 0.02;
        h = 0.55 - vein * 0.12;
      } else if (isRattan) {
        const cx = Math.floor(x / 8);
        const cy = Math.floor(y / 8);
        const lx = (x % 8) / 8;
        const ly = (y % 8) / 8;
        const over = (cx + cy) % 2 === 0;
        const wave = over ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
        const edge = Math.min(lx, 1 - lx, ly, 1 - ly) < 0.12 ? 0.76 : 1.0;
        v = (0.78 + wave * 0.20) * edge;
        h = 0.25 + wave * 0.65;
      } else if (isFabric) {
        const p = matId === 'rug_woven' ? 6 : (matId === 'fabric_boucle' ? 5 : 4);
        const wx = Math.sin((x / p) * Math.PI * 2);
        const wy = Math.sin((y / p) * Math.PI * 2);
        const weave = matId === 'rug_woven'
          ? (Math.sin((x + (Math.floor(y / 8) % 2) * 4) * 0.7) * 0.5 + wy * 0.5)
          : (wx * 0.5 + wy * 0.5);
        const amp = matId === 'fabric_velvet' ? 0.035 : (matId === 'fabric_boucle' ? 0.085 : 0.055);
        v = 0.92 + weave * amp + (n - 0.5) * (amp * 1.1);
        h = 0.50 + weave * 0.28 + (n - 0.5) * 0.22;
      } else if (isMetal) {
        const streak = _hash2(0, y) * 0.6 + _hash2(Math.floor(x / 16), y) * 0.4;
        v = 0.92 + (streak - 0.5) * 0.09;
        h = 0.45 + streak * 0.20;
      } else if (isFoliage) {
        const blob = Math.sin(x * 0.14) * Math.cos(y * 0.14) + Math.sin((x + y) * 0.22) * 0.5;
        v = 0.86 + (blob * 0.5 + 0.5) * 0.16 + (n - 0.5) * 0.08;
        h = 0.35 + (blob * 0.5 + 0.5) * 0.45 + (n - 0.5) * 0.20;
      } else {
        // plaster / concrete / terracotta / ceramic / chalkboard / speckled
        const coarse = Math.sin(x * 0.07 + Math.cos(y * 0.06) * 2.0) * 0.5 + 0.5;
        const amp = (matId === 'concrete' || matId === 'plaster_textured') ? 0.065 : (matId === 'speckled' || matId === 'terracotta' ? 0.075 : 0.028);
        v = 0.94 + (coarse - 0.5) * amp + (n - 0.5) * amp;
        h = 0.50 + (coarse - 0.5) * (amp * 4.5) + (n - 0.5) * (amp * 5.0);
      }
      const idx = (y * sz + x) * 4;
      const av = Math.max(0, Math.min(255, Math.round(v * 255)));
      const bv = Math.max(0, Math.min(255, Math.round(h * 255)));
      ad[idx] = ad[idx + 1] = ad[idx + 2] = av; ad[idx + 3] = 255;
      bd[idx] = bd[idx + 1] = bd[idx + 2] = bv; bd[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const preset = MATERIAL_PRESETS[matId] || { repeat: [2, 2] };
  const map = new THREE.CanvasTexture(cAlb);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(preset.repeat[0], preset.repeat[1]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.userData = { sharedCached: true };

  const bumpMap = new THREE.CanvasTexture(cBmp);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(preset.repeat[0], preset.repeat[1]);
  bumpMap.userData = { sharedCached: true };

  const pair = { map, bumpMap };
  _TEX_CACHE.set(matId, pair);
  return pair;
}

function _getPatchTexture(b64) {
  if (!b64 || typeof document === 'undefined') return null;
  if (_PATCH_CACHE.has(b64)) return _PATCH_CACHE.get(b64);
  const src = b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`;
  const tex = new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData = { sharedCached: true };
  const img = new Image();
  img.onload = () => {
    tex.image = img;
    tex.needsUpdate = true;
    _notifyTextureReady();
  };
  img.src = src;
  _PATCH_CACHE.set(b64, tex);
  return tex;
}

let _SHADOW_TEX = null;
function _getContactShadowTexture() {
  if (_SHADOW_TEX || typeof document === 'undefined') return _SHADOW_TEX;
  const sz = 128;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(sz / 2, sz / 2, sz * 0.08, sz / 2, sz / 2, sz * 0.49);
  g.addColorStop(0.0, 'rgba(10, 12, 16, 0.56)');
  g.addColorStop(0.55, 'rgba(10, 12, 16, 0.24)');
  g.addColorStop(1.0, 'rgba(10, 12, 16, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, sz, sz);
  _SHADOW_TEX = new THREE.CanvasTexture(c);
  _SHADOW_TEX.userData = { sharedCached: true };
  return _SHADOW_TEX;
}

function makeMaterial(opts = {}) {
  const opacity = opts.opacity ?? 1.0;
  const transparent = opts.transparent ?? opacity < 0.99;
  const matId = opts.useTextures === false ? null : (opts.material ?? null);
  const preset = matId ? MATERIAL_PRESETS[matId] : null;
  const patchTex = opts.useTextures === false ? null : _getPatchTexture(opts.patch_b64);
  const proc = (!patchTex && matId) ? _getProceduralTextures(matId) : null;
  const bumpScale = opts.bumpScale ?? preset?.bump ?? 0;

  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(patchTex ? (opts.color ?? '#ffffff') : (opts.color ?? '#c8cdd6')),
    roughness: opts.roughness ?? preset?.roughness ?? 0.72,
    metalness: opts.metalness ?? preset?.metalness ?? 0.05,
    map: patchTex ?? proc?.map ?? null,
    bumpMap: bumpScale > 0 && proc ? proc.bumpMap : null,
    bumpScale: bumpScale > 0 && proc ? bumpScale : 0,
    opacity,
    transparent,
    wireframe: Boolean(opts.wireframe),
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissive ? (opts.emissiveIntensity ?? 0.5) : 0,
    polygonOffset: Boolean(opts.polygonOffset),
    polygonOffsetFactor: opts.polygonOffset ? -1 : 0,
  });
}

function finalizeObject(obj, opts = {}, baseHeight = 0) {
  if (opts.anchor === 'bottom' && baseHeight > 0 && obj.geometry) {
    obj.geometry.translate(0, baseHeight * 0.5, 0);
  }
  const [px, py, pz] = opts.position ?? [0, 0, 0];
  obj.position.set(px ?? 0, py ?? 0, pz ?? 0);
  if (opts.rotation) {
    obj.rotation.set(opts.rotation[0] ?? 0, opts.rotation[1] ?? 0, opts.rotation[2] ?? 0, opts.rotationOrder ?? 'XYZ');
  }
  if (opts.scale) {
    if (typeof opts.scale === 'number') {
      obj.scale.setScalar(opts.scale);
    } else {
      obj.scale.set(opts.scale[0] ?? 1, opts.scale[1] ?? 1, opts.scale[2] ?? 1);
    }
  }
  if (obj.isMesh) {
    obj.castShadow = opts.castShadow ?? true;
    obj.receiveShadow = opts.receiveShadow ?? true;
  }
  if (opts.name) obj.name = opts.name;
  obj.userData = { ...(opts.userData || {}) };
  if (opts.id) obj.userData.prismaId = opts.id;
  if (opts.part) obj.userData.part = opts.part;
  return obj;
}

// ============================================================================
// 1. PRIMITIVAS GEOMÉTRICAS PURAS
// ============================================================================

export function createBox(opts = {}) {
  const [w, h, d] = opts.size ?? [opts.width ?? 1, opts.height ?? 1, opts.depth ?? 1];
  const geom = new THREE.BoxGeometry(Math.max(0.002, w), Math.max(0.002, h), Math.max(0.002, d));
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, h);
}

function _makeRoundedBoxGeom(w, h, d, radius, segs = 2) {
  const s = Math.max(1, Math.min(4, Math.round(segs)));
  const r = Math.min(radius, w * 0.48, h * 0.48, d * 0.48);
  if (r < 0.0025) return new THREE.BoxGeometry(w, h, d);
  const geom = new THREE.BoxGeometry(w, h, d, s * 2, s * 2, s * 2);
  const pos = geom.attributes.position;
  const hw = w * 0.5 - r;
  const hh = h * 0.5 - r;
  const hd = d * 0.5 - r;
  const v = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    c.set(
      Math.max(-hw, Math.min(hw, v.x)),
      Math.max(-hh, Math.min(hh, v.y)),
      Math.max(-hd, Math.min(hd, v.z))
    );
    v.sub(c);
    const len = v.length();
    if (len > 1e-6) {
      v.multiplyScalar(r / len).add(c);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

export function createRoundedBox(opts = {}) {
  const [w, h, d] = opts.size ?? [opts.width ?? 1, opts.height ?? 1, opts.depth ?? 1];
  const safeW = Math.max(0.01, w);
  const safeH = Math.max(0.01, h);
  const safeD = Math.max(0.01, d);
  const r = opts.radius ?? Math.min(safeW, safeH, safeD) * 0.12;
  const segs = opts.smoothness ?? 2;
  const geom = _makeRoundedBoxGeom(safeW, safeH, safeD, r, segs);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, safeH);
}

export function createCushion(opts = {}) {
  const [w, h, d] = opts.size ?? [0.45, 0.40, 0.16];
  const safeW = Math.max(0.04, w);
  const safeH = Math.max(0.04, h);
  const safeD = Math.max(0.04, d);
  const puff = opts.puff ?? 0.25;
  const geom = new THREE.BoxGeometry(safeW, safeH, safeD, 6, 6, 4);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i) / (safeW * 0.5);
    const ny = pos.getY(i) / (safeH * 0.5);
    const nz = pos.getZ(i) / (safeD * 0.5);
    const bulgeZ = Math.cos(nx * Math.PI * 0.48) * Math.cos(ny * Math.PI * 0.48);
    const bulgeXY = Math.cos(nz * Math.PI * 0.42);
    const pinch = 0.86 + 0.14 * bulgeXY;
    const x = pos.getX(i) * (pinch + puff * 0.18 * (1 - ny * ny) * (1 - nz * nz));
    const y = pos.getY(i) * (pinch + puff * 0.18 * (1 - nx * nx) * (1 - nz * nz));
    const z = pos.getZ(i) * (0.48 + (0.58 + puff * 0.95) * bulgeZ);
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geom.computeBoundingBox();
  geom.center();
  geom.computeVertexNormals();
  const actualH = geom.boundingBox ? (geom.boundingBox.max.y - geom.boundingBox.min.y) : safeH;
  return finalizeObject(new THREE.Mesh(geom, makeMaterial({ material: 'fabric_linen', ...opts })), opts, actualH);
}

export function createLathe(opts = {}) {
  const rawProfile = opts.profile ?? [[0, 0], [0.08, 0], [0.11, 0.12], [0.06, 0.24], [0.08, 0.28]];
  const pts = rawProfile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
  const geom = new THREE.LatheGeometry(pts, opts.segments ?? 24);
  geom.computeBoundingBox();
  const h = geom.boundingBox ? (geom.boundingBox.max.y - geom.boundingBox.min.y) : 0;
  geom.center();
  geom.computeVertexNormals();
  return finalizeObject(new THREE.Mesh(geom, makeMaterial({ material: 'ceramic', doubleSided: true, ...opts })), opts, h);
}

export function createContactShadow(opts = {}) {
  const [w, d] = opts.size ?? [1.0, 1.0];
  const tex = _getContactShadowTexture();
  const geom = new THREE.PlaneGeometry(Math.max(0.08, w), Math.max(0.08, d));
  geom.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: opts.opacity ?? 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData = { isContactShadow: true };
  return finalizeObject(mesh, opts, 0);
}

export function createPlane(opts = {}) {
  const [w, h] = opts.size ?? [opts.width ?? 1, opts.height ?? 1];
  const geom = new THREE.PlaneGeometry(Math.max(0.002, w), Math.max(0.002, h));
  const mesh = new THREE.Mesh(geom, makeMaterial({ doubleSided: true, ...opts }));
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  return finalizeObject(mesh, opts, 0);
}

export function createCylinder(opts = {}) {
  const r = opts.radius ?? 0.35;
  const rTop = opts.radiusTop ?? r;
  const rBot = opts.radiusBottom ?? r;
  const h = Math.max(0.002, opts.height ?? 1);
  const segs = opts.radialSegments ?? 24;
  const geom = new THREE.CylinderGeometry(Math.max(0.001, rTop), Math.max(0.001, rBot), h, segs, 1, Boolean(opts.openEnded));
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, h);
}

export function createSphere(opts = {}) {
  const r = Math.max(0.002, opts.radius ?? 0.5);
  const geom = new THREE.SphereGeometry(r, opts.widthSegments ?? 24, opts.heightSegments ?? 18);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, r * 2);
}

export function createCone(opts = {}) {
  const r = Math.max(0.002, opts.radius ?? 0.4);
  const h = Math.max(0.002, opts.height ?? 0.8);
  const geom = new THREE.ConeGeometry(r, h, opts.radialSegments ?? 24, 1, Boolean(opts.openEnded));
  return finalizeObject(new THREE.Mesh(geom, makeMaterial({ doubleSided: Boolean(opts.openEnded), ...opts })), opts, h);
}

export function createCapsule(opts = {}) {
  const r = Math.max(0.002, opts.radius ?? 0.25);
  const length = Math.max(0.002, opts.length ?? 0.5);
  const geom = new THREE.CapsuleGeometry(r, length, opts.capSegments ?? 8, opts.radialSegments ?? 20);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, length + 2 * r);
}

export function createTorus(opts = {}) {
  const r = Math.max(0.005, opts.radius ?? 0.4);
  const tube = Math.max(0.002, opts.tube ?? 0.06);
  const geom = new THREE.TorusGeometry(r, tube, opts.radialSegments ?? 16, opts.tubularSegments ?? 40);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, 0);
}

export function createWedge(opts = {}) {
  const [w, h, d] = opts.size ?? [opts.width ?? 1, opts.height ?? 1, opts.depth ?? 1];
  const shape = new THREE.Shape();
  shape.moveTo(-d / 2, -h / 2);
  shape.lineTo(d / 2, -h / 2);
  shape.lineTo(-d / 2, h / 2);
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  geom.translate(0, 0, -w / 2);
  geom.rotateY(-Math.PI / 2);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, h);
}

export function createPrism(opts = {}) {
  const sides = Math.max(3, Math.round(opts.sides ?? 6));
  const r = Math.max(0.002, opts.radius ?? 0.4);
  const h = Math.max(0.002, opts.height ?? 0.8);
  const geom = new THREE.CylinderGeometry(r, r, h, sides);
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, h);
}

export function createExtrudedPolygon(opts = {}) {
  const pts = opts.points ?? [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  const h = Math.max(0.002, opts.height ?? 0.2);
  const shape = new THREE.Shape();
  pts.forEach(([px, pz], idx) => {
    if (idx === 0) shape.moveTo(px, -pz);
    else shape.lineTo(px, -pz);
  });
  shape.closePath();
  const bevel = opts.bevel ?? 0;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geom.rotateX(-Math.PI / 2);
  if (opts.anchor !== 'bottom') {
    geom.translate(0, -h * 0.5, 0);
  }
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), { ...opts, anchor: 'center' }, 0);
}

export function createArch(opts = {}) {
  const width = opts.width ?? 1.4;
  const height = opts.height ?? 2.2;
  const depth = opts.depth ?? 0.2;
  const thickness = opts.thickness ?? 0.18;
  const outerR = width / 2;
  const innerR = Math.max(0.05, outerR - thickness);
  const straightH = Math.max(0.05, height - outerR);

  const shape = new THREE.Shape();
  shape.moveTo(-outerR, 0);
  shape.lineTo(-outerR, straightH);
  shape.absarc(0, straightH, outerR, Math.PI, 0, true);
  shape.lineTo(outerR, 0);
  shape.lineTo(innerR, 0);
  shape.lineTo(innerR, straightH);
  shape.absarc(0, straightH, innerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 });
  geom.translate(0, 0, -depth / 2);
  if (opts.anchor !== 'bottom') {
    geom.translate(0, -height / 2, 0);
  }
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), { ...opts, anchor: 'center' }, 0);
}

export function createTube(opts = {}) {
  const rawPts = opts.points ?? [[0, 0, 0], [0, 1, 0], [0.5, 1.4, 0]];
  const curve = new THREE.CatmullRomCurve3(rawPts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const geom = new THREE.TubeGeometry(curve, opts.tubularSegments ?? 28, opts.radius ?? 0.015, opts.radialSegments ?? 10, Boolean(opts.closed));
  return finalizeObject(new THREE.Mesh(geom, makeMaterial(opts)), opts, 0);
}

// ============================================================================
// 2. PRIMITIVAS ARQUITETÔNICAS (PISO, TETO, PAREDE, JANELA, PORTA, ESCADA)
// ============================================================================

export function createFloor(opts = {}) {
  const thickness = opts.thickness ?? 0.12;
  const pos = opts.position ?? [0, 0, 0];
  const yTop = pos.length === 3 ? (pos[1] ?? 0) : (opts.y ?? 0);
  const px = pos[0] ?? 0;
  const pz = pos.length === 3 ? (pos[2] ?? 0) : (pos[1] ?? 0);
  if (opts.points && opts.points.length >= 3) {
    return createExtrudedPolygon({
      ...opts,
      points: opts.points,
      height: thickness,
      position: [px, yTop - thickness, pz],
      anchor: 'bottom',
      castShadow: opts.castShadow ?? false,
      receiveShadow: opts.receiveShadow ?? true,
      roughness: opts.roughness ?? 0.74,
    });
  }
  const [w, d] = opts.size ?? [opts.width ?? 4, opts.depth ?? 4];
  return createBox({
    ...opts,
    size: [w, thickness, d],
    position: [px, yTop - thickness / 2, pz],
    anchor: 'center',
    castShadow: opts.castShadow ?? false,
    receiveShadow: opts.receiveShadow ?? true,
    roughness: opts.roughness ?? 0.74,
  });
}

export function createCeiling(opts = {}) {
  const thickness = opts.thickness ?? 0.12;
  const pos = opts.position ?? [0, 0];
  const px = pos[0] ?? 0;
  const pz = pos.length === 3 ? (pos[2] ?? 0) : (pos[1] ?? 0);
  const yBot = opts.y ?? (pos.length === 3 ? (pos[1] ?? 2.7) : 2.7);
  if (opts.points && opts.points.length >= 3) {
    return createExtrudedPolygon({
      ...opts,
      points: opts.points,
      height: thickness,
      position: [px, yBot, pz],
      anchor: 'bottom',
      castShadow: false,
      receiveShadow: true,
      roughness: opts.roughness ?? 0.92,
    });
  }
  const [w, d] = opts.size ?? [opts.width ?? 4, opts.depth ?? 4];
  return createBox({
    ...opts,
    size: [w, thickness, d],
    position: [px, yBot + thickness / 2, pz],
    anchor: 'center',
    castShadow: false,
    receiveShadow: true,
    roughness: opts.roughness ?? 0.92,
  });
}

export function createWall(opts = {}) {
  const width = Math.max(0.05, opts.width ?? 3);
  const height = Math.max(0.05, opts.height ?? 2.7);
  const thickness = Math.max(0.02, opts.thickness ?? 0.14);
  const openings = opts.openings ?? [];

  let geom;
  if (openings.length === 0) {
    geom = new THREE.BoxGeometry(width, height, thickness);
    geom.translate(0, height / 2, 0);
  } else {
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, 0);
    shape.lineTo(width / 2, 0);
    shape.lineTo(width / 2, height);
    shape.lineTo(-width / 2, height);
    shape.closePath();

    for (const op of openings) {
      const ow = Math.min(op.width ?? 1, width - 0.16);
      const oh = Math.min(op.height ?? 1.2, height - 0.16);
      if (ow < 0.08 || oh < 0.08) continue;
      const ox = THREE.MathUtils.clamp(op.offsetX ?? 0, -width / 2 + ow / 2 + 0.06, width / 2 - ow / 2 - 0.06);
      const oy = THREE.MathUtils.clamp(op.offsetY ?? height * 0.5, oh / 2 + 0.02, height - oh / 2 - 0.06);
      const hole = new THREE.Path();
      hole.moveTo(ox - ow / 2, oy - oh / 2);
      hole.lineTo(ox + ow / 2, oy - oh / 2);
      hole.lineTo(ox + ow / 2, oy + oh / 2);
      hole.lineTo(ox - ow / 2, oy + oh / 2);
      hole.closePath();
      shape.holes.push(hole);
    }

    geom = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
    geom.translate(0, 0, -thickness / 2);
  }

  const mat = makeMaterial({
    roughness: 0.88,
    metalness: 0.0,
    doubleSided: true,
    ...opts,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  return finalizeObject(mesh, { ...opts, anchor: 'center' }, 0);
}

export function createWindow(opts = {}) {
  const width = opts.width ?? 1.4;
  const height = opts.height ?? 1.4;
  const depth = opts.depth ?? 0.16;
  const frameT = opts.frameThickness ?? 0.055;
  const frameColor = opts.frameColor ?? '#262a30';
  const glassColor = opts.glassColor ?? '#cde8f6';
  const mullionsX = opts.mullionsX ?? 1;
  const mullionsY = opts.mullionsY ?? 1;

  const group = new THREE.Group();
  const fOpts = { color: frameColor, roughness: 0.42, metalness: 0.35 };
  // Outer perimeter
  group.add(createBox({ ...fOpts, size: [width, frameT, depth], position: [0, height / 2 - frameT / 2, 0] }));
  group.add(createBox({ ...fOpts, size: [width, frameT, depth], position: [0, -height / 2 + frameT / 2, 0] }));
  group.add(createBox({ ...fOpts, size: [frameT, height - frameT * 2, depth], position: [-width / 2 + frameT / 2, 0, 0] }));
  group.add(createBox({ ...fOpts, size: [frameT, height - frameT * 2, depth], position: [width / 2 - frameT / 2, 0, 0] }));
  // Mullions
  for (let i = 1; i <= mullionsX; i++) {
    const x = -width / 2 + (width * i) / (mullionsX + 1);
    group.add(createBox({ ...fOpts, size: [frameT * 0.55, height - frameT * 2, depth * 0.55], position: [x, 0, 0] }));
  }
  for (let j = 1; j <= mullionsY; j++) {
    const y = -height / 2 + (height * j) / (mullionsY + 1);
    group.add(createBox({ ...fOpts, size: [width - frameT * 2, frameT * 0.55, depth * 0.55], position: [0, y, 0] }));
  }
  // Translucent daylight glass
  group.add(createBox({
    color: glassColor,
    emissive: '#dff2ff',
    emissiveIntensity: 0.38,
    opacity: 0.38,
    transparent: true,
    roughness: 0.08,
    metalness: 0.1,
    castShadow: false,
    receiveShadow: false,
    size: [width - frameT * 1.8, height - frameT * 1.8, 0.012],
  }));
  return finalizeObject(group, opts, 0);
}

export function createDoor(opts = {}) {
  const width = opts.width ?? 0.86;
  const height = opts.height ?? 2.1;
  const depth = opts.depth ?? 0.16;
  const frameT = 0.05;
  const frameColor = opts.frameColor ?? '#eceae4';
  const panelColor = opts.panelColor ?? '#8f6948';
  const handleColor = opts.handleColor ?? '#c4a86b';

  const group = new THREE.Group();
  group.add(createBox({ color: frameColor, size: [width, frameT, depth], position: [0, height - frameT / 2, 0] }));
  group.add(createBox({ color: frameColor, size: [frameT, height, depth], position: [-width / 2 + frameT / 2, height / 2, 0] }));
  group.add(createBox({ color: frameColor, size: [frameT, height, depth], position: [width / 2 - frameT / 2, height / 2, 0] }));

  const pivot = new THREE.Group();
  pivot.position.set(-width / 2 + frameT, 0, 0);
  pivot.rotation.y = opts.openAngle ?? 0;
  const pw = width - frameT * 2;
  const ph = height - frameT;
  pivot.add(createBox({ color: panelColor, roughness: 0.58, size: [pw, ph, 0.042], position: [pw / 2, ph / 2, 0] }));
  pivot.add(createCylinder({ color: handleColor, metalness: 0.78, roughness: 0.25, radius: 0.012, height: 0.11, rotation: [0, 0, Math.PI / 2], position: [pw - 0.09, 1.0, 0.04] }));
  pivot.add(createCylinder({ color: handleColor, metalness: 0.78, roughness: 0.25, radius: 0.012, height: 0.11, rotation: [0, 0, Math.PI / 2], position: [pw - 0.09, 1.0, -0.04] }));
  group.add(pivot);
  return finalizeObject(group, opts, 0);
}

export function createBaseboard(opts = {}) {
  const width = opts.width ?? 3;
  const height = opts.height ?? 0.09;
  const depth = opts.depth ?? 0.02;
  return createBox({
    color: opts.color ?? '#f0eee8',
    roughness: 0.55,
    ...opts,
    size: [width, height, depth],
    anchor: 'bottom',
  });
}

export function createPillar(opts = {}) {
  const height = opts.height ?? 2.7;
  const color = opts.color ?? '#e4e0d8';
  const group = new THREE.Group();
  if ((opts.shape ?? 'cylinder') === 'box') {
    const w = opts.width ?? 0.35;
    const d = opts.depth ?? 0.35;
    group.add(createBox({ color, size: [w, height, d], anchor: 'bottom' }));
    group.add(createBox({ color, size: [w * 1.18, 0.10, d * 1.18], anchor: 'bottom' }));
    group.add(createBox({ color, size: [w * 1.18, 0.10, d * 1.18], position: [0, height - 0.10, 0], anchor: 'bottom' }));
  } else {
    const r = opts.radius ?? 0.18;
    group.add(createCylinder({ color, radius: r, height, anchor: 'bottom' }));
    group.add(createCylinder({ color, radius: r * 1.22, height: 0.10, anchor: 'bottom' }));
    group.add(createCylinder({ color, radius: r * 1.22, height: 0.10, position: [0, height - 0.10, 0], anchor: 'bottom' }));
  }
  return finalizeObject(group, opts, 0);
}

export function createStairs(opts = {}) {
  const width = opts.width ?? 1.0;
  const height = opts.height ?? 2.4;
  const depth = opts.depth ?? 3.2;
  const steps = Math.max(2, Math.round(opts.steps ?? 12));
  const stepH = height / steps;
  const stepD = depth / steps;
  const color = opts.color ?? '#b8946e';
  const group = new THREE.Group();
  for (let i = 0; i < steps; i++) {
    const sh = stepH * (i + 1);
    const sz = -depth / 2 + stepD * (i + 0.5);
    group.add(createBox({ color, roughness: 0.7, size: [width, sh, stepD], position: [0, 0, sz], anchor: 'bottom' }));
  }
  return finalizeObject(group, opts, 0);
}

// ============================================================================
// 3. HELPERS DE CENA E RECONSTRUÇÃO DECLARATIVA
// ============================================================================

export function createGroup(opts = {}) {
  const g = new THREE.Group();
  if (Array.isArray(opts.children)) {
    for (const c of opts.children) {
      if (c) g.add(c);
    }
  }
  return finalizeObject(g, opts, 0);
}

export function createObjectFromParts(opts = {}) {
  const g = createGroup(opts);
  for (const part of opts.parts ?? []) {
    g.add(createPrimitive(part));
  }
  return g;
}

const BUILDERS = {
  box: createBox,
  roundedBox: createRoundedBox,
  plane: createPlane,
  cylinder: createCylinder,
  sphere: createSphere,
  cone: createCone,
  capsule: createCapsule,
  torus: createTorus,
  wedge: createWedge,
  prism: createPrism,
  extrudedPolygon: createExtrudedPolygon,
  arch: createArch,
  tube: createTube,
  cushion: createCushion,
  lathe: createLathe,
  contactShadow: createContactShadow,
  floor: createFloor,
  ceiling: createCeiling,
  wall: createWall,
  window: createWindow,
  door: createDoor,
  baseboard: createBaseboard,
  pillar: createPillar,
  stairs: createStairs,
  group: createGroup,
};

export function createPrimitive(spec = {}) {
  const fn = BUILDERS[spec.type] ?? createBox;
  return fn(spec);
}

export function createLight(opts = {}) {
  const kind = opts.kind ?? 'point';
  const color = new THREE.Color(opts.color ?? '#ffffff');
  const intensity = opts.intensity ?? 1.0;
  let light;
  if (kind === 'ambient') {
    light = new THREE.AmbientLight(color, intensity);
  } else if (kind === 'hemisphere') {
    light = new THREE.HemisphereLight(color, new THREE.Color(opts.groundColor ?? '#6d6258'), intensity);
  } else if (kind === 'directional') {
    light = new THREE.DirectionalLight(color, intensity);
    if (opts.castShadow) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 0.5;
      light.shadow.camera.far = 22;
      const s = opts.shadowExtent ?? 5.5;
      light.shadow.camera.left = -s;
      light.shadow.camera.right = s;
      light.shadow.camera.top = s;
      light.shadow.camera.bottom = -s;
      light.shadow.bias = -0.0006;
    }
  } else if (kind === 'spot') {
    light = new THREE.SpotLight(color, intensity, opts.distance ?? 12, opts.angle ?? Math.PI / 4, opts.penumbra ?? 0.35);
    light.castShadow = Boolean(opts.castShadow);
  } else {
    light = new THREE.PointLight(color, intensity, opts.distance ?? 12);
    light.castShadow = Boolean(opts.castShadow);
  }
  if (opts.position && light.position) {
    light.position.set(opts.position[0] ?? 0, opts.position[1] ?? 3, opts.position[2] ?? 0);
  }
  return light;
}

export function createCameraMarker(camSpec) {
  const g = new THREE.Group();
  const isAnchor = camSpec.status === 'anchor';
  const color = isAnchor ? 0x22d3ee : (camSpec.status === 'registered' ? 0x10b981 : 0xf59e0b);
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.34, 4),
    new THREE.MeshBasicMaterial({ color, wireframe: true })
  );
  cone.rotation.x = Math.PI / 2;
  cone.rotation.z = Math.PI / 4;
  cone.position.z = 0.17;
  g.add(cone);

  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 12, 12),
    new THREE.MeshBasicMaterial({ color })
  );
  g.add(dot);

  const pos = new THREE.Vector3(...(camSpec.position ?? [0, 1.4, 3]));
  const fwd = new THREE.Vector3(...(camSpec.forward ?? [0, 0, -1])).normalize();
  g.position.copy(pos);
  g.lookAt(pos.clone().add(fwd));
  g.userData = { prismaCameraIndex: camSpec.photo_index, isCameraMarker: true };
  return g;
}

/**
 * Converte um objeto do scene_ir.json em THREE.Object3D (composto ou primitiva pura).
 */
export function buildSceneObject(objSpec, { useCompound = true, wireframe = false, useTextures = true, showContactShadows = true } = {}) {
  const tr = objSpec.transform;
  const rot = tr.rotation_euler_rad ?? tr.rotation_rad ?? [0, 0, 0];
  const col = objSpec.colors ?? {};
  const mh = col.material_hint ?? {};
  const tx = col.texture ?? {};
  const objMatId = tx.material_id ?? null;
  const objBump = tx.bump_scale;
  const wantCompound = useCompound && objSpec.use_compound !== false && Array.isArray(objSpec.sub_primitives) && objSpec.sub_primitives.length > 0;

  let node;
  if (wantCompound) {
    node = createGroup({
      id: objSpec.id,
      name: objSpec.label_pt || objSpec.label || objSpec.id,
      position: tr.position_bottom,
      rotation: rot,
    });
    for (const sp of objSpec.sub_primitives) {
      const part = createPrimitive({
        material: sp.material ?? objMatId,
        bumpScale: sp.bumpScale ?? objBump,
        ...sp,
        wireframe,
        useTextures,
      });
      part.userData.prismaId = objSpec.id;
      node.add(part);
    }
  } else {
    const bp = objSpec.best_primitive ?? {};
    const pType = bp.type ?? 'box';
    const [w, h, d] = tr.size_whd;
    const baseOpts = {
      id: objSpec.id,
      name: objSpec.label_pt || objSpec.label || objSpec.id,
      position: tr.position_bottom,
      rotation: rot,
      anchor: 'bottom',
      color: col.primary_hex ?? '#b8bec8',
      material: objMatId,
      bumpScale: objBump,
      patch_b64: tx.patch_b64,
      roughness: tx.roughness ?? mh.roughness ?? 0.72,
      metalness: tx.metalness ?? mh.metalness ?? 0.05,
      opacity: mh.opacity ?? 1.0,
      wireframe,
      useTextures,
    };
    if (pType === 'cylinder') {
      if (objSpec.placement === 'wall') {
        node = createCylinder({
          ...baseOpts,
          position: tr.position_center,
          anchor: 'center',
          radius: (w + h) * 0.25,
          height: d,
          rotation: [Math.PI / 2, rot[1] ?? 0, 0],
        });
      } else {
        node = createCylinder({ ...baseOpts, radius: (w + d) * 0.25, height: h });
      }
    } else if (pType === 'sphere') {
      node = createSphere({ ...baseOpts, radius: 0.5, scale: [w, h, d] });
    } else if (pType === 'cone') {
      node = createCone({ ...baseOpts, radius: (w + d) * 0.25, height: h });
    } else if (pType === 'capsule') {
      const r = Math.min(w, d) * 0.5;
      node = createCapsule({ ...baseOpts, radius: r, length: Math.max(0.01, h - 2 * r) });
    } else if (pType === 'torus') {
      node = createTorus({ ...baseOpts, position: tr.position_center, anchor: 'center', radius: Math.max(w, h) * 0.42, tube: Math.max(0.018, Math.min(w, h) * 0.08) });
    } else if (pType === 'plane') {
      if (h <= Math.min(w, d) * 0.25) {
        node = createBox({ ...baseOpts, size: [w, Math.max(0.012, h), d] });
      } else {
        node = createPlane({ ...baseOpts, position: tr.position_center, anchor: 'center', size: [w, h] });
      }
    } else if (pType === 'roundedBox') {
      node = createRoundedBox({ ...baseOpts, size: [w, h, d], radius: bp.bevel_m ?? tx.bevel_m ?? Math.min(w, h, d) * 0.10 });
    } else if (pType === 'cushion') {
      node = createCushion({ ...baseOpts, size: [w, h, d] });
    } else if (pType === 'wedge') {
      node = createWedge({ ...baseOpts, size: [w, h, d] });
    } else {
      node = createBox({ ...baseOpts, size: [w, h, d] });
    }
  }

  // Soft floor contact shadow for grounded floor furniture (skips carpets & tiny decor)
  const [sw, sh, sd] = tr.size_whd ?? [0, 0, 0];
  const isFloorFurniture = (tr.position_bottom?.[1] ?? 1) <= 0.04 && sh >= 0.16 && Math.max(sw, sd) >= 0.22 && objSpec.canonical_label !== 'Carpet' && objSpec.label !== 'Carpet' && objSpec.placement !== 'wall';
  if (showContactShadows && isFloorFurniture && !wireframe && node.isGroup) {
    const cs = createContactShadow({
      size: [sw * 1.18, sd * 1.18],
      position: [0, 0.005, 0],
      opacity: objSpec.source === 'inferred' ? 0.30 : 0.48,
    });
    node.add(cs);
  }

  // Subtle translucent edge cue for clearly-tagged inferred items
  if (objSpec.source === 'inferred' && !wireframe) {
    node.traverse((ch) => {
      if (ch.isMesh && ch.material && !ch.userData?.isContactShadow) {
        ch.material.transparent = true;
        ch.material.opacity = Math.min(ch.material.opacity ?? 1.0, 0.86);
      }
    });
  }

  node.visible = objSpec.visible !== false;
  node.userData.prismaId = objSpec.id;
  node.userData.prismaKind = 'object';
  node.userData.isInferred = objSpec.source === 'inferred';
  node.userData.placement = objSpec.placement ?? 'floor';
  return node;
}

/**
 * Reconstrói um scene_ir.json completo em uma única chamada.
 */
export function createRoomScene(sceneIR, options = {}) {
  const {
    useCompound = true,
    includeCeiling = true,
    includeLights = true,
    includeBaseboards = true,
    wireframe = false,
    useTextures = true,
    showContactShadows = sceneIR.render_hints?.contact_shadows ?? true,
  } = options;

  const root = createGroup({ name: 'prisma3d_room_root' });
  const byId = new Map();
  const wallMeshes = [];
  const archGroup = createGroup({ name: 'architecture' });
  const objGroup = createGroup({ name: 'objects' });

  const arch = sceneIR.architecture ?? {};
  const floor = arch.floor;
  if (floor) {
    const fc = floor.colors ?? {};
    const ftx = fc.texture ?? {};
    const mesh = createFloor({
      id: 'floor',
      name: 'Piso',
      position: floor.position,
      size: floor.size_wd,
      thickness: floor.thickness ?? 0.12,
      color: fc.primary_hex ?? '#b8946e',
      material: ftx.material_id ?? 'wood_planks',
      bumpScale: ftx.bump_scale,
      roughness: ftx.roughness ?? fc.material_hint?.roughness ?? 0.72,
      wireframe,
      useTextures,
    });
    mesh.visible = floor.visible !== false;
    mesh.userData.prismaKind = 'architecture';
    archGroup.add(mesh);
    byId.set('floor', mesh);
  }

  let ceilingMesh = null;
  if (includeCeiling && arch.ceiling) {
    const cc = arch.ceiling.colors ?? {};
    const ctx = cc.texture ?? {};
    ceilingMesh = createCeiling({
      id: 'ceiling',
      name: 'Teto',
      position: [arch.ceiling.position[0], arch.ceiling.position[2]],
      y: arch.ceiling.y,
      size: arch.ceiling.size_wd,
      thickness: arch.ceiling.thickness ?? 0.12,
      color: cc.primary_hex ?? '#f1f0ec',
      material: ctx.material_id ?? 'plaster_matte',
      bumpScale: ctx.bump_scale,
      roughness: 0.92,
      wireframe,
      useTextures,
    });
    ceilingMesh.visible = arch.ceiling.visible !== false;
    ceilingMesh.userData.prismaKind = 'architecture';
    archGroup.add(ceilingMesh);
    byId.set('ceiling', ceilingMesh);
  }

  for (const w of arch.walls ?? []) {
    const wc = w.colors ?? {};
    const wtx = wc.texture ?? {};
    const isInfWall = w.source === 'inferred';
    const wMesh = createWall({
      id: w.id,
      name: w.name || w.id,
      position: w.position,
      width: w.width,
      height: w.height,
      thickness: w.thickness ?? 0.14,
      rotation: w.rotation,
      color: wc.primary_hex ?? '#e2ddd4',
      material: wtx.material_id ?? 'plaster_matte',
      bumpScale: wtx.bump_scale,
      roughness: wtx.roughness ?? wc.material_hint?.roughness ?? 0.88,
      openings: w.openings ?? [],
      wireframe,
      useTextures,
    });
    wMesh.visible = w.visible !== false;
    wMesh.userData.prismaKind = 'wall';
    wMesh.userData.inwardNormal = w.normal ?? [0, 0, 1];
    wMesh.userData.isInferred = isInfWall;
    archGroup.add(wMesh);
    byId.set(w.id, wMesh);

    const attached = [];
    if (includeBaseboards) {
      const [nx, , nz] = w.normal ?? [0, 0, 1];
      const off = (w.thickness ?? 0.14) * 0.5 + 0.01;
      const bb = createBaseboard({
        width: w.width - (w.thickness ?? 0.14),
        height: 0.08,
        depth: 0.018,
        position: [w.position[0] + nx * off, 0, w.position[2] + nz * off],
        rotation: w.rotation,
        color: '#efede8',
        wireframe,
      });
      bb.visible = w.visible !== false;
      archGroup.add(bb);
      attached.push(bb);
    }

    for (let i = 0; i < (w.openings ?? []).length; i++) {
      const op = w.openings[i];
      if (op.type === 'window') {
        const win = createWindow({
          id: `${w.id}_win_${i + 1}`,
          name: 'Janela',
          position: op.world_position ?? w.position,
          width: op.width,
          height: op.height,
          depth: (w.thickness ?? 0.14) + 0.02,
          rotation: w.rotation,
          frameColor: op.frame_color ?? '#262a30',
          mullionsX: 1,
          mullionsY: 1,
        });
        win.visible = w.visible !== false;
        archGroup.add(win);
        attached.push(win);
      }
    }
    wallMeshes.push({ spec: w, mesh: wMesh, attached });
  }

  for (const obj of sceneIR.objects ?? []) {
    const node = buildSceneObject(obj, { useCompound, wireframe, useTextures, showContactShadows });
    objGroup.add(node);
    byId.set(obj.id, node);
  }

  root.add(archGroup);
  root.add(objGroup);

  if (includeLights) {
    const lt = sceneIR.lighting_estimate ?? {};
    const dims = sceneIR.room?.dimensions_whd_m ?? [4, 2.7, 4];
    const keyPos = Array.isArray(lt.key_position) && lt.key_position.length === 3
      ? lt.key_position
      : [dims[0] * 0.5, dims[1] * 1.6, dims[2] * 0.6];
    root.add(createLight({ kind: 'hemisphere', color: lt.ambient_hex ?? '#f4f2ee', groundColor: '#7a6c5d', intensity: (lt.ambient_intensity ?? 0.65) * 1.28 }));
    root.add(createLight({ kind: 'directional', color: lt.key_hex ?? '#fff8ee', intensity: (lt.key_intensity ?? 1.2) * 1.22, position: keyPos, castShadow: true }));
    root.add(createLight({ kind: 'directional', color: '#dceeff', intensity: 0.55, position: [-keyPos[0] * 0.8, dims[1] * 1.2, -keyPos[2] * 0.5], castShadow: false }));
    root.add(createLight({ kind: 'point', color: '#fff7eb', intensity: 1.85, distance: Math.max(dims[0], dims[2]) * 2.6, decay: 1.35, position: [0, dims[1] * 0.78, 0] }));
  }

  return { root, archGroup, objGroup, byId, wallMeshes, ceilingMesh };
}

export const PRIMITIVE_TYPES = [
  { id: 'box', label: 'Caixa (Box)', short: 'Caixa' },
  { id: 'roundedBox', label: 'Caixa Arredondada', short: 'Cx. Arred.' },
  { id: 'cushion', label: 'Almofada / Estofado', short: 'Almofada' },
  { id: 'cylinder', label: 'Cilindro', short: 'Cilindro' },
  { id: 'sphere', label: 'Esfera / Elipsoide', short: 'Esfera' },
  { id: 'cone', label: 'Cone', short: 'Cone' },
  { id: 'capsule', label: 'Cápsula', short: 'Cápsula' },
  { id: 'plane', label: 'Plano', short: 'Plano' },
  { id: 'torus', label: 'Toro (Anel)', short: 'Toro' },
  { id: 'wedge', label: 'Cunha (Prisma Tri.)', short: 'Cunha' },
];
