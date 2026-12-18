/**
 * Construção das malhas da árvore:
 * - casca: tubos contínuos com quadros de transporte paralelo, afunilamento,
 *   irregularidade radial, aflare de base e pontas arredondadas;
 * - copa: cartões de folhagem ancorados nas pontas dos ramos + frondes
 *   (palmeira/bananeira/samambaia) construídas como faixas curvadas.
 * Costuras do cilindro são suavizadas por média de normais.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

/* ---------------- acúmulo de arrays ---------------- */

export function createArrays() {
  return { pos: [], uv: [], idx: [], wind: [], normal: [], col: [] };
}

export function finishGeometry(arrays, { withNormals = true } = {}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arrays.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(arrays.uv, 2));
  g.setAttribute('aWind', new THREE.Float32BufferAttribute(arrays.wind, 1));
  if (arrays.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(arrays.col, 3));
  g.setIndex(arrays.idx);
  if (withNormals) {
    g.computeVertexNormals();
    weldNormals(g);
  }
  g.computeBoundingSphere();
  return g;
}

/** Média normais de vértices coincidentes (elimina costura do cilindro) */
function weldNormals(geometry) {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const map = new Map();
  const key = (i) =>
    `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    let arr = map.get(k);
    if (!arr) { arr = []; map.set(k, arr); }
    arr.push(i);
  }
  const n = new THREE.Vector3();
  for (const arr of map.values()) {
    if (arr.length < 2) continue;
    n.set(0, 0, 0);
    for (const i of arr) n.add(new THREE.Vector3(nor.getX(i), nor.getY(i), nor.getZ(i)));
    n.normalize();
    for (const i of arr) nor.setXYZ(i, n.x, n.y, n.z);
  }
  nor.needsUpdate = true;
}

/* ---------------- tubo (casca) ---------------- */

export function appendTube(arrays, path, opts) {
  const {
    radial = 8, uRepeat = 1, tileV = 1.5,
    flare = 0, lobes = 0, lobeSeed = 0, windFn,
    lobeAmp = 0.34, lobeExp = 4.2,
  } = opts;
  const { pts, radii } = path;
  const n = pts.length;
  const baseIndex = arrays.pos.length / 3;

  // quadros de transporte paralelo
  const tangents = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    tangents.push(b.clone().sub(a).normalize());
  }
  let nrm = Math.abs(tangents[0].y) > 0.95
    ? new THREE.Vector3(1, 0, 0)
    : new THREE.Vector3(0, 1, 0);
  nrm.sub(tangents[0].clone().multiplyScalar(nrm.dot(tangents[0]))).normalize();

  let arc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const q = new THREE.Quaternion().setFromUnitVectors(tangents[i - 1], tangents[i]);
      nrm.applyQuaternion(q).normalize();
    }
    if (i > 0) arc += pts[i].distanceTo(pts[i - 1]);
    const binormal = new THREE.Vector3().crossVectors(tangents[i], nrm).normalize();
    const t = i / (n - 1);
    let r = radii[i];
    // aflare de base (integra raízes ao terreno)
    if (flare > 0) r *= 1 + flare * Math.exp(-t * 5.5);
    const v = arc / tileV;
    for (let j = 0; j <= radial; j++) {
      const ang = (j / radial) * Math.PI * 2;
      // irregularidade radial sutil — tronco não é um tubo perfeito
      const wob = 1
        + 0.05 * Math.sin(ang * 3 + lobeSeed * 1.7 + i * 0.55)
        + 0.035 * Math.sin(ang * 5 - lobeSeed * 0.9 + i * 1.15)
        + 0.02 * Math.sin(ang * 8 + i * 2.3);
      let rr = r * wob;
      if (lobes > 0) {
        // nervuras: aflare no pé (baobá) ou costuras constantes (cacto)
        const lobe = Math.max(0, Math.cos(ang * lobes + lobeSeed));
        rr *= 1 + lobeAmp * lobe * lobe * Math.exp(-t * lobeExp);
      }
      const p = pts[i]
        .clone().addScaledVector(nrm, Math.cos(ang) * rr)
        .addScaledVector(binormal, Math.sin(ang) * rr);
      arrays.pos.push(p.x, p.y, p.z);
      arrays.uv.push((j / radial) * uRepeat, v);
      arrays.wind.push(windFn ? windFn(p, t) : 0);
    }
  }
  const ring = radial + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = baseIndex + i * ring + j;
      const b = a + 1;
      const c = a + ring;
      const d = c + 1;
      arrays.idx.push(a, c, b, b, c, d);
    }
  }
}

/* ---------------- cartão de folhagem ---------------- */

/**
 * mode 'grow': cresce de baixo (ancora na base); 'hang': pendente (ancora no topo).
 */
export function appendCard(arrays, { pos, dir, width, height, mode = 'grow', roll = 0, wind, upHint }) {
  const growth = mode === 'hang'
    ? (upHint || UP).clone().lerp(dir, 0.3).normalize()
    : dir.clone().normalize();
  // basis: +Y = growth
  let side = Math.abs(growth.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  side.sub(growth.clone().multiplyScalar(side.dot(growth))).normalize();
  const fwd = new THREE.Vector3().crossVectors(growth, side).normalize();
  // rotação em torno do eixo de crescimento
  const cosR = Math.cos(roll), sinR = Math.sin(roll);
  const sideR = side.clone().multiplyScalar(cosR).addScaledVector(fwd, sinR);
  const fwdR = fwd.clone().multiplyScalar(cosR).addScaledVector(side, -sinR);

  const base = arrays.pos.length / 3;
  const y0 = mode === 'hang' ? -height : 0;
  const y1 = mode === 'hang' ? 0 : height;
  const hw = width / 2;
  const corners = [
    [-hw, y0, 0, 0, 0],
    [hw, y0, 0, 1, 0],
    [-hw, y1, 0, 0, 1],
    [hw, y1, 0, 1, 1],
  ];
  for (const [x, y, z, u, v] of corners) {
    const p = pos.clone().addScaledVector(sideR, x).addScaledVector(growth, y).addScaledVector(fwdR, z);
    arrays.pos.push(p.x, p.y, p.z);
    arrays.uv.push(u, v);
    arrays.wind.push(wind);
  }
  arrays.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
}

/* ---------------- frondes (faixa curvada) ---------------- */

export function appendFrond(arrays, {
  start, dir, length, width, arch = 0.7, segments = 12,
  widthProfile, fold = 0.25, windBase = 0.75, roll = 0,
}) {
  const pts = [start.clone()];
  let d = dir.clone().normalize();
  const step = length / segments;
  const bendAxis = new THREE.Vector3(Math.cos(roll), 0, Math.sin(roll)).normalize();
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    // arqueio progressivo (gravidade)
    d.applyAxisAngle(bendAxis, arch * step * (0.25 + t * 1.1) * 0.55);
    d.y -= arch * step * t * 0.28;
    d.normalize();
    pts.push(pts[i - 1].clone().addScaledVector(d, step));
  }

  const base = arrays.pos.length / 3;
  let arc = 0;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    if (i > 0) arc += pts[i].distanceTo(pts[i - 1]);
    const tang = pts[Math.min(segments, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
    let side = Math.abs(tang.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    side.sub(tang.clone().multiplyScalar(side.dot(tang))).normalize();
    const normal = new THREE.Vector3().crossVectors(tang, side).normalize();
    const w = widthProfile(t) * width;
    const wind = windBase + 0.25 * t;
    for (const u of [0, 1]) {
      const uu = u * 2 - 1;
      const p = pts[i].clone()
        .addScaledVector(side, uu * w * 0.5)
        .addScaledVector(normal, -fold * Math.abs(uu) ** 1.4 * w * 0.5);
      arrays.pos.push(p.x, p.y, p.z);
      arrays.uv.push(u, t);
      arrays.wind.push(wind);
    }
    if (i > 0) {
      const a = base + (i - 1) * 2;
      const c = base + i * 2;
      // windward (frente e costas — DoubleSide)
      arrays.idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
}

/* ---------------- construção principal ---------------- */

const CARD_SIZES = {
  broadleaf: [1.25, 1.1],
  birch: [1.1, 1.0],
  needle: [1.2, 1.1],
  cypress: [0.7, 0.74],
  baobab: [1.2, 1.05],
  willow: [0.7, 2.1],
  shrub: [0.8, 0.72],
};

/**
 * @param skeleton esqueleto de growTree()
 * @param rng gerador derivado (mesma espécie/variante)
 * @returns {{bark: BufferGeometry|null, leaf: BufferGeometry|null, height}}
 */
export function buildTreeMeshes(skeleton, rng) {
  const H = Math.max(1, skeleton.height);
  const barkArr = createArrays();
  const leafArr = createArrays();

  const barkWind = (p, t) => {
    const yw = Math.max(0, p.y / H);
    const dw = Math.min(1, Math.hypot(p.x, p.z) / (H * 0.55));
    return Math.min(0.6, (Math.pow(yw, 1.5) * 0.34 + Math.pow(dw, 1.3) * 0.26));
  };

  const lobes = skeleton.species === 'baoba' ? 5 : 0;
  const lobeSeed = rng.range(0, 10);

  // tronco + ramos + raízes
  const allPaths = [
    ...skeleton.branches.map((b) => ({ ...b, isRoot: false })),
    ...skeleton.roots.map((r) => ({ ...r, isRoot: true, depth: 0 })),
  ];
  for (const br of allPaths) {
    const r0 = br.radii[0];
    const isTrunk = br.depth === 0 && !br.isRoot;
    const uRepeat = Math.max(1, Math.min(6, Math.round((Math.PI * 2 * r0) / 1.4)));
    appendTube(barkArr, br, {
      radial: br.isRoot ? 6 : br.depth === 0 ? 9 : br.depth === 1 ? 7 : 6,
      uRepeat: isTrunk ? uRepeat : Math.min(uRepeat, 2),
      tileV: 1.5,
      flare: isTrunk ? skeleton.flare || 0 : 0,
      lobes: isTrunk ? lobes : 0,
      lobeSeed,
      windFn: barkWind,
    });
  }
  const barkGeo = barkArr.pos.length ? finishGeometry(barkArr) : null;

  // copa em cartões
  const [cardW, cardH] = CARD_SIZES[skeleton.leaf] || CARD_SIZES.broadleaf;
  const hang = skeleton.leaf === 'willow';
  for (const a of skeleton.anchors) {
    const nCards = hang ? rng.int(3, 5) : rng.int(2, 4);
    for (let i = 0; i < nCards; i++) {
      const jitter = new THREE.Vector3(rng.gauss(0, 0.22), rng.gauss(0, 0.16), rng.gauss(0, 0.22));
      const pos = a.pos.clone().add(jitter);
      const scale = a.scale * rng.range(0.82, 1.25);
      appendCard(leafArr, {
        pos,
        dir: a.dir,
        width: cardW * scale,
        height: cardH * scale,
        mode: hang ? 'hang' : 'grow',
        roll: rng.range(0, Math.PI * 2),
        wind: 0.72 + Math.min(0.28, Math.max(0, pos.y / H) * 0.3),
        upHint: hang ? new THREE.Vector3(rng.gauss(0, 0.3), 1, rng.gauss(0, 0.3)).normalize() : null,
      });
    }
  }

  // frondes especiais (palmeira / bananeira)
  if (skeleton.crown) {
    const c = skeleton.crown;
    if (c.type === 'palm') {
      const az0 = rng.range(0, Math.PI * 2);
      for (let i = 0; i < c.count; i++) {
        const az = az0 + (i / c.count) * Math.PI * 2 + rng.gauss(0, 0.18);
        const tilt = rng.range(0.14, 0.5) + (i % 3) * 0.16;
        const dir = c.dir.clone()
          .applyAxisAngle(new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).normalize(), tilt)
          .add(new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).multiplyScalar(0.22))
          .normalize();
        appendFrond(leafArr, {
          start: c.pos.clone(),
          dir,
          length: c.len * rng.range(0.85, 1.15),
          width: c.width * rng.range(0.85, 1.1),
          arch: c.arch * rng.range(0.8, 1.25),
          segments: 11,
          fold: 0.5,
          windBase: 0.7,
          roll: az + Math.PI / 2 + rng.gauss(0, 0.3),
          widthProfile: (t) => Math.sin(Math.min(1, t * 1.06 + 0.07) * Math.PI * 0.94) ** 0.65,
        });
      }
    } else if (c.type === 'banana') {
      const az0 = rng.range(0, Math.PI * 2);
      for (let i = 0; i < c.count; i++) {
        const az = az0 + (i / c.count) * Math.PI * 2 + rng.gauss(0, 0.3);
        const tilt = rng.range(0.28, 0.85);
        const dir = c.dir.clone()
          .applyAxisAngle(new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).normalize(), tilt)
          .add(new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).multiplyScalar(0.24))
          .normalize();
        appendFrond(leafArr, {
          start: c.pos.clone(),
          dir,
          length: c.len * rng.range(0.85, 1.2),
          width: c.width * rng.range(0.85, 1.15),
          arch: rng.range(0.55, 0.95),
          segments: 10,
          fold: 0.22,
          windBase: 0.75,
          roll: az + Math.PI / 2 + rng.gauss(0, 0.35),
          widthProfile: (t) => Math.max(0.12, Math.sin(Math.min(1, t * 1.5 + 0.1) * Math.PI * 0.55)) * (1 - Math.pow(Math.max(0, t - 0.72) / 0.28, 2) * 0.85),
        });
      }
    }
  }

  const leafGeo = leafArr.pos.length ? finishGeometry(leafArr) : null;
  return { bark: barkGeo, leaf: leafGeo, height: H, trunkRadius: skeleton.trunkRadius };
}
