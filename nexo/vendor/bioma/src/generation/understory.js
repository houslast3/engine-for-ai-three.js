/**
 * Plantas do sub-bosque: gramíneas, samambaias, flores, arbustos, cipós,
 * bambus, suculentas e cactos. Cada tipo tem geometria própria, espaçamento,
 * declividade máxima e zonas de ocorrência — evitando interpenetração.
 */
import * as THREE from 'three';
import {
  createArrays, finishGeometry, appendTube, appendCard, appendFrond,
} from './treeMeshes.js';
import { createRandom, hashSeed } from '../core/random.js';
import { createNoise } from '../core/noise.js';

const UP = new THREE.Vector3(0, 1, 0);
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function resolveMat(materials, key) {
  const [a, b] = key.split('.');
  return b ? materials[a][b] : materials[a];
}

/* ================= builders de template ================= */

function buildGrassTuft(rng) {
  const arr = createArrays();
  const blades = rng.int(9, 17);
  const H = rng.range(0.2, 0.55);
  for (let b = 0; b < blades; b++) {
    const az = rng.range(0, Math.PI * 2);
    const r0 = Math.sqrt(rng.next()) * 0.1;
    const bx = Math.cos(az) * r0, bz = Math.sin(az) * r0;
    const lean = rng.range(0.15, 0.75);
    const leanAz = az + rng.gauss(0, 0.9);
    const w = rng.range(0.022, 0.05);
    const h = H * rng.range(0.6, 1.35);
    const segs = 4;
    const hue = rng.range(0.85, 1.18);
    const base = [0.15 * hue, 0.33 * hue, 0.1 * hue];
    const tipC = [0.34 * hue, 0.58 * hue, 0.19 * hue];
    const sideX = Math.cos(leanAz + Math.PI / 2);
    const sideZ = Math.sin(leanAz + Math.PI / 2);
    const baseIdx = arr.pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const bendOut = Math.pow(t, 1.8) * lean * h;
      const cx = bx + Math.cos(leanAz) * bendOut;
      const cz = bz + Math.sin(leanAz) * bendOut;
      const cy = 0.01 + t * h * (1 - Math.pow(t, 2) * lean * 0.45);
      const halfW = w * (1 - t * 0.88) * 0.5;
      for (const sd of [-1, 1]) {
        arr.pos.push(cx + sideX * halfW * sd, cy, cz + sideZ * halfW * sd);
        arr.uv.push(sd * 0.5 + 0.5, t);
        arr.wind.push(Math.pow(t, 1.25));
        const ct = t * t;
        arr.col.push(
          base[0] + (tipC[0] - base[0]) * ct,
          base[1] + (tipC[1] - base[1]) * ct,
          base[2] + (tipC[2] - base[2]) * ct
        );
      }
      if (s > 0) {
        const i0 = baseIdx + (s - 1) * 2;
        const i1 = baseIdx + s * 2;
        arr.idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
      }
    }
  }
  return { geo: finishGeometry(arr), mat: 'grass' };
}

function buildFern(rng) {
  const arr = createArrays();
  const fronds = rng.int(5, 9);
  const az0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < fronds; i++) {
    const az = az0 + (i / fronds) * Math.PI * 2 + rng.gauss(0, 0.35);
    const tilt = rng.range(0.5, 1.05);
    const dir = UP.clone().applyAxisAngle(new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)), tilt)
      .add(new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).multiplyScalar(0.22))
      .normalize();
    appendFrond(arr, {
      start: new THREE.Vector3(Math.cos(az) * 0.04, 0.03, Math.sin(az) * 0.04),
      dir,
      length: rng.range(0.65, 1.3),
      width: rng.range(0.36, 0.6),
      arch: rng.range(1.1, 1.8),
      segments: 9,
      fold: 0.32,
      windBase: 0.55,
      roll: az,
      widthProfile: (t) => Math.sin(Math.min(1, t * 1.12 + 0.07) * Math.PI * 0.95) ** 0.8,
    });
  }
  return { geo: finishGeometry(arr), mat: 'leaf.fern' };
}

function buildFlower(rng, hueIdx) {
  const arr = createArrays();
  const heads = rng.int(1, 3);
  for (let i = 0; i < heads; i++) {
    const az = rng.range(0, Math.PI * 2);
    const off = i === 0 ? 0 : rng.range(0.04, 0.12);
    const h = rng.range(0.26, 0.48);
    appendCard(arr, {
      pos: new THREE.Vector3(Math.cos(az) * off, 0.01, Math.sin(az) * off),
      dir: new THREE.Vector3(rng.gauss(0, 0.16), 1, rng.gauss(0, 0.16)).normalize(),
      width: h * rng.range(0.7, 0.95),
      height: h,
      mode: 'grow',
      roll: rng.range(0, Math.PI * 2),
      wind: 0.95,
    });
  }
  return { geo: finishGeometry(arr), mat: `leaf.flower${hueIdx}` };
}

function buildShrub(rng) {
  const stems = createArrays();
  const leaves = createArrays();
  const n = rng.int(4, 7);
  const scale = rng.range(0.75, 1.35);
  for (let i = 0; i < n; i++) {
    const az = rng.range(0, Math.PI * 2);
    const tilt = rng.range(0.12, 0.6);
    const dir = UP.clone().applyAxisAngle(new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)), tilt).normalize();
    const len = rng.range(0.32, 0.8) * scale;
    const r0 = rng.range(0.016, 0.034) * scale;
    const start = new THREE.Vector3(Math.cos(az) * 0.05, 0.02, Math.sin(az) * 0.05);
    const path = miniPath(rng, { start, dir, length: len, radius0: r0, steps: 5, curve: 0.5, droop: 0.15, up: 0.5 });
    appendTube(stems, path, { radial: 5, uRepeat: 1, tileV: 0.8, windFn: (p) => Math.min(0.5, p.y / (len * 2)) });
    // folhas no terço superior e nas pontas
    const anchors = rng.int(2, 4);
    for (let a = 0; a < anchors; a++) {
      const t = rng.range(0.55, 1);
      const s = sampleMini(path, t);
      const nCards = rng.int(1, 2);
      for (let c = 0; c < nCards; c++) {
        appendCard(leaves, {
          pos: s.clone().add(new THREE.Vector3(rng.gauss(0, 0.08), rng.gauss(0, 0.06), rng.gauss(0, 0.08))),
          dir: s.clone().normalize().add(new THREE.Vector3(rng.gauss(0, 0.5), 0.4, rng.gauss(0, 0.5))).normalize(),
          width: 0.72 * scale * rng.range(0.8, 1.2),
          height: 0.62 * scale * rng.range(0.8, 1.2),
          mode: 'grow',
          roll: rng.range(0, Math.PI * 2),
          wind: 0.7,
        });
      }
    }
    const tip = path.pts[path.pts.length - 1];
    appendCard(leaves, {
      pos: tip,
      dir: path.tangents[path.tangents.length - 1],
      width: 0.75 * scale, height: 0.65 * scale,
      mode: 'grow', roll: rng.range(0, Math.PI * 2), wind: 0.78,
    });
  }
  return [
    { geo: finishGeometry(stems), mat: 'stemBrown' },
    { geo: finishGeometry(leaves), mat: 'leaf.shrub' },
  ];
}

function buildVine(rng) {
  const arr = createArrays();
  const segs = 9;
  const phase = rng.range(0, 6);
  const amp = rng.range(0.16, 0.34);
  const pts = [], radii = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push(new THREE.Vector3(-0.85 + 1.7 * t, 0.035 + Math.sin(t * 7 + phase) * 0.02, Math.sin(t * 4.4 + phase) * amp));
    radii.push(0.014 * (1 - t * 0.45) + 0.004);
  }
  const tangents = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    tangents.push(b.clone().sub(a).normalize());
  }
  appendTube(arr, { pts, radii, tangents }, { radial: 4, uRepeat: 1, tileV: 0.5, windFn: () => 0.28 });
  const leafN = rng.int(6, 11);
  for (let i = 0; i < leafN; i++) {
    const t = rng.range(0.05, 0.98);
    const f = t * segs;
    const i0 = Math.min(segs, Math.floor(f));
    const p = pts[i0].clone().lerp(pts[Math.min(segs, i0 + 1)], f - i0);
    appendCard(arr, {
      pos: p.clone().add(new THREE.Vector3(rng.gauss(0, 0.05), rng.range(0.02, 0.1), rng.gauss(0, 0.05))),
      dir: new THREE.Vector3(rng.gauss(0, 0.4), 1, rng.gauss(0, 0.4)).normalize(),
      width: rng.range(0.24, 0.4), height: rng.range(0.22, 0.36),
      mode: 'grow', roll: rng.range(0, Math.PI * 2), wind: 0.4,
    });
  }
  return { geo: finishGeometry(arr), mat: 'leaf.vine' };
}

function buildBamboo(rng) {
  const stalks = createArrays();
  const leaves = createArrays();
  const n = rng.int(3, 7);
  for (let i = 0; i < n; i++) {
    const az = rng.range(0, Math.PI * 2);
    const r0 = Math.sqrt(rng.next()) * 0.16;
    const lean = rng.range(0.02, 0.14);
    const leanAz = rng.range(0, Math.PI * 2);
    const H = rng.range(1.7, 3.5);
    const radius = rng.range(0.028, 0.055);
    const segs = 10;
    const pts = [], radii = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const bend = Math.pow(t, 1.7) * lean * H;
      pts.push(new THREE.Vector3(
        Math.cos(az) * r0 + Math.cos(leanAz) * bend,
        t * H,
        Math.sin(az) * r0 + Math.sin(leanAz) * bend
      ));
      // nós a cada ~0.5 m
      const nodePhase = ((t * H) / 0.5) % 1;
      const node = Math.exp(-Math.pow((nodePhase - 0.5) * 5.5, 2)) * 0.17;
      radii.push(radius * (1 - t * 0.22) * (1 + node) + 0.004);
    }
    const tangents = [];
    for (let s = 0; s < pts.length; s++) {
      const a = pts[Math.max(0, s - 1)], b = pts[Math.min(pts.length - 1, s + 1)];
      tangents.push(b.clone().sub(a).normalize());
    }
    appendTube(stalks, { pts, radii, tangents }, {
      radial: 7, uRepeat: 1, tileV: 1.2,
      windFn: (p) => Math.min(0.55, Math.pow(Math.max(0, p.y / H), 1.4) * 0.55),
    });
    // folhas no terço superior
    const leafN = rng.int(5, 8);
    for (let l = 0; l < leafN; l++) {
      const t = rng.range(0.5, 0.97);
      const i0 = Math.min(segs, Math.floor(t * segs));
      const p = pts[i0];
      const dirAz = rng.range(0, Math.PI * 2);
      appendCard(leaves, {
        pos: p.clone().add(new THREE.Vector3(Math.cos(dirAz) * 0.03, rng.gauss(0, 0.1), Math.sin(dirAz) * 0.03)),
        dir: new THREE.Vector3(Math.cos(dirAz) * 0.35, 1, Math.sin(dirAz) * 0.35).normalize(),
        width: rng.range(0.7, 1.1), height: rng.range(0.48, 0.72),
        mode: 'grow', roll: rng.range(0, Math.PI * 2), wind: 0.9,
      });
    }
  }
  return [
    { geo: finishGeometry(stalks), mat: 'bark.bamboo' },
    { geo: finishGeometry(leaves), mat: 'leaf.bamboo' },
  ];
}

function buildSucculent(rng) {
  const arr = createArrays();
  const leaves = rng.int(11, 17);
  const scale = rng.range(0.7, 1.4);
  const az0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < leaves; i++) {
    const az = az0 + i * GOLDEN + rng.gauss(0, 0.14);
    const tilt = 0.32 + (i / leaves) * 0.72 + rng.gauss(0, 0.08);
    const len = rng.range(0.14, 0.3) * scale * (1 - (i / leaves) * 0.25);
    const w0 = len * rng.range(0.5, 0.75);
    const fold = rng.range(0.3, 0.55);
    const segs = 5;
    const base = arr.pos.length / 3;
    // eixo local: +Y para cima, arqueia para fora
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const cy = len * t;
      const out = Math.pow(t, 1.7) * len * 0.55;
      const w = w0 * Math.pow(1 - t, 0.6) * Math.min(1, 0.25 + t * 5);
      for (const sd of [-1, 1]) {
        arr.pos.push(sd * w * 0.5, cy, -out - fold * w * 0.35);
        arr.uv.push(sd * 0.5 + 0.5, t);
        arr.wind.push(t * 0.25);
      }
      if (s > 0) {
        const i0 = base + (s - 1) * 2;
        const i1 = base + s * 2;
        arr.idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
      }
    }
    // inclina a folha para fora na direção az
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(Math.sin(az), 0, -Math.cos(az)), tilt
    );
    const v = new THREE.Vector3();
    for (let k = base; k < arr.pos.length / 3; k++) {
      v.set(arr.pos[k * 3], arr.pos[k * 3 + 1], arr.pos[k * 3 + 2]);
      v.applyQuaternion(q);
      arr.pos[k * 3] = v.x; arr.pos[k * 3 + 1] = v.y; arr.pos[k * 3 + 2] = v.z;
    }
  }
  return { geo: finishGeometry(arr), mat: 'succulent' };
}

function buildCactus(rng) {
  const arr = createArrays();
  const barrel = rng.chance(0.38);
  const ribs = barrel ? rng.int(9, 12) : rng.int(7, 9);
  const scale = rng.range(0.8, 1.35);

  if (barrel) {
    const H = rng.range(0.3, 0.58) * scale;
    const r0 = rng.range(0.2, 0.36) * scale;
    const segs = 9;
    const pts = [], radii = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      pts.push(new THREE.Vector3(0, t * H, 0));
      let r = r0 * (1 + 0.14 * Math.sin(t * Math.PI));
      if (t > 0.72) r *= Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.72) / 0.3, 2)));
      radii.push(Math.max(0.012, r));
    }
    pushPath(arr, pts, radii, { ribs, seed: rng.range(0, 6), amp: 0.2 });
  } else {
    const H = rng.range(0.75, 2.3) * scale;
    const r0 = rng.range(0.09, 0.19) * scale;
    const segs = 10;
    const lean = rng.range(0, 0.1);
    const leanAz = rng.range(0, Math.PI * 2);
    const pts = [], radii = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const bend = Math.pow(t, 2) * lean * H;
      pts.push(new THREE.Vector3(Math.cos(leanAz) * bend, t * H, Math.sin(leanAz) * bend));
      let r = r0 * (1 - t * 0.1);
      if (t > 0.8) r *= Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.8) / 0.2, 2)));
      radii.push(Math.max(0.01, r));
    }
    pushPath(arr, pts, radii, { ribs, seed: rng.range(0, 6), amp: 0.16 });

    // braços
    const arms = rng.chance(0.5) ? (rng.chance(0.25) ? 2 : 1) : 0;
    for (let a = 0; a < arms; a++) {
      const az = rng.range(0, Math.PI * 2);
      const at = rng.range(0.3, 0.58);
      const start = new THREE.Vector3(Math.cos(leanAz) * Math.pow(at, 2) * lean * H, at * H, Math.sin(leanAz) * Math.pow(at, 2) * lean * H);
      const armLen = rng.range(0.3, 0.75) * scale;
      const apts = [], aradii = [];
      const n = 7;
      const armR = r0 * rng.range(0.55, 0.8);
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        const radial = Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5) * armLen * 0.55;
        const vert = Math.pow(Math.max(0, t - 0.25) / 0.75, 1.4) * armLen * 0.85;
        apts.push(new THREE.Vector3(
          start.x + Math.cos(az) * radial,
          start.y + vert - Math.min(t, 0.25) * armLen * 0.4,
          start.z + Math.sin(az) * radial
        ));
        let r = armR * (1 - t * 0.12);
        if (t > 0.78) r *= Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.78) / 0.24, 2)));
        aradii.push(Math.max(0.01, r));
      }
      pushPath(arr, apts, aradii, { ribs: Math.max(6, ribs - 1), seed: rng.range(0, 6), amp: 0.15 });
    }
  }
  return { geo: finishGeometry(arr), mat: 'cactus' };

  function pushPath(target, p, r, { ribs: rb, seed: sd, amp }) {
    const tangents = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      tangents.push(b.clone().sub(a).normalize());
    }
    appendTube(target, { pts: p, radii: r, tangents }, {
      radial: 18, uRepeat: 1, tileV: 1,
      lobes: rb, lobeSeed: Math.PI + sd * 0.001, lobeExp: 0, lobeAmp: amp,
      windFn: () => 0,
    });
  }
}

function buildAlien(rng) {
  const stems = createArrays();
  const cards = createArrays();
  const n = rng.int(2, 5);
  for (let i = 0; i < n; i++) {
    const az = rng.range(0, Math.PI * 2);
    const tilt = rng.range(0.1, 0.55);
    const dir = UP.clone().applyAxisAngle(new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)), tilt).normalize();
    const len = rng.range(0.3, 0.95);
    const path = miniPath(rng, {
      start: new THREE.Vector3(Math.cos(az) * 0.04, 0.02, Math.sin(az) * 0.04),
      dir, length: len, radius0: rng.range(0.012, 0.024), steps: 5, curve: 0.55, droop: 0.1, up: 0.4,
    });
    appendTube(stems, path, { radial: 5, uRepeat: 1, tileV: 0.7, windFn: (p) => Math.min(0.5, p.y / (len * 1.8)) });
    const tip = path.pts[path.pts.length - 1];
    appendCard(cards, {
      pos: tip,
      dir: path.tangents[path.tangents.length - 1],
      width: rng.range(0.55, 0.85), height: rng.range(0.6, 1.0),
      mode: 'grow', roll: rng.range(0, Math.PI * 2), wind: 0.85,
    });
    if (rng.chance(0.6)) {
      const mid = path.pts[Math.floor(path.pts.length * 0.55)];
      appendCard(cards, {
        pos: mid,
        dir: path.tangents[Math.floor(path.tangents.length * 0.55)]
          .clone().add(new THREE.Vector3(rng.gauss(0, 0.5), 0.2, rng.gauss(0, 0.5))).normalize(),
        width: rng.range(0.4, 0.6), height: rng.range(0.45, 0.7),
        mode: 'grow', roll: rng.range(0, Math.PI * 2), wind: 0.8,
      });
    }
  }
  return [
    { geo: finishGeometry(stems), mat: 'stemGreen' },
    { geo: finishGeometry(cards), mat: 'leaf.alien' },
  ];
}

/* ---------- auxiliares de caminho mini (arbustos/alianas) ---------- */

function miniPath(rng, { start, dir, length, radius0, steps, curve, droop, up }) {
  const pts = [start.clone()];
  const radii = [radius0];
  let d = dir.clone().normalize();
  let p = start.clone();
  const step = length / steps;
  const axis = new THREE.Vector3(rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1)).normalize();
  const bend = curve * rng.range(0.5, 1.4) * (rng.chance(0.5) ? 1 : -1);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    d.applyAxisAngle(axis, bend * step * 2);
    if (up) d.y += up * step * 0.4;
    if (droop) d.y -= droop * step * t * 0.5;
    d.normalize();
    p = p.clone().addScaledVector(d, step);
    pts.push(p);
    radii.push(Math.max(0.006, radius0 * Math.pow(1 - t, 0.75) * (t > 0.8 ? Math.max(0.1, (1 - t) * 5) : 1)));
  }
  const tangents = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    tangents.push(b.clone().sub(a).normalize());
  }
  return { pts, radii, tangents, length };
}

function sampleMini(path, u) {
  const n = path.pts.length - 1;
  const f = Math.max(0, Math.min(n - 1e-4, u * n));
  const i = Math.floor(f);
  return path.pts[i].clone().lerp(path.pts[i + 1], f - i);
}

/* ================= tipos ================= */

const TYPE_BUILDERS = {
  grass: (rng) => [buildGrassTuft(rng)],
  fern: (rng) => [buildFern(rng)],
  flower: (rng) => [buildFlower(rng, rng.int(0, 2))],
  shrub: (rng) => buildShrub(rng),
  vine: (rng) => [buildVine(rng)],
  bamboo: (rng) => buildBamboo(rng),
  succulent: (rng) => [buildSucculent(rng)],
  cactus: (rng) => [buildCactus(rng)],
  alien: (rng) => buildAlien(rng),
};

export const TYPE_PROPS = {
  grass: { spacing: 0.5, footprint: 0.1, slopeMax: 0.65, shadow: false, sink: 0.01 },
  fern: { spacing: 1.1, footprint: 0.5, slopeMax: 0.55, shadow: true, sink: 0.02 },
  flower: { spacing: 0.7, footprint: 0.2, slopeMax: 0.6, shadow: false, sink: 0.01 },
  shrub: { spacing: 1.7, footprint: 0.75, slopeMax: 0.5, shadow: true, sink: 0.03, big: true },
  vine: { spacing: 1.4, footprint: 0.8, slopeMax: 0.4, shadow: false, sink: 0.0 },
  bamboo: { spacing: 2.4, footprint: 0.9, slopeMax: 0.45, shadow: true, sink: 0.05, big: true },
  succulent: { spacing: 1.2, footprint: 0.5, slopeMax: 0.45, shadow: true, sink: 0.04, big: true },
  cactus: { spacing: 2.0, footprint: 0.7, slopeMax: 0.4, shadow: true, sink: 0.06, big: true },
  alien: { spacing: 1.5, footprint: 0.6, slopeMax: 0.5, shadow: true, sink: 0.03, big: true },
};

/* ================= distribuição ================= */

/**
 * @param footprints troncos já posicionados (evita atravessar árvores)
 */
export function createUnderstory({ biome, seed, count, density, terrain, materials, footprints = [] }) {
  const group = new THREE.Group();
  group.name = 'understory';
  if (count <= 0) return { group, count: 0 };

  const rng = createRandom((seed ^ 0x5eed42) >>> 0);
  const zoneNoise = createNoise(hashSeed(seed + 4001));
  const typeEntries = Object.entries(biome.understory || {}).filter(([, w]) => w > 0);
  if (!typeEntries.length) return { group, count: 0 };

  // ---- templates ----
  const templates = new Map(); // type -> [{parts, props}]
  typeEntries.forEach(([type], ti) => {
    const list = [];
    const K = type === 'flower' ? 3 : 2;
    for (let k = 0; k < K; k++) {
      const trng = createRandom(hashSeed(seed + ti * 6151 + k * 313 + type.charCodeAt(0)));
      const parts = TYPE_BUILDERS[type](trng).filter((p) => p && p.geo);
      if (parts.length) list.push({ parts, props: TYPE_PROPS[type] });
    }
    if (list.length) templates.set(type, list);
  });

  // grade de troncos para evitar atravessar árvores
  const treeCell = 6;
  const treeGrid = new Map();
  for (const f of footprints) {
    const key = `${Math.floor(f.x / treeCell)},${Math.floor(f.z / treeCell)}`;
    if (!treeGrid.has(key)) treeGrid.set(key, []);
    treeGrid.get(key).push(f);
  }
  function treeFree(x, z, margin) {
    const cx = Math.floor(x / treeCell), cz = Math.floor(z / treeCell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = treeGrid.get(`${cx + ox},${cz + oz}`);
        if (!arr) continue;
        for (const f of arr) {
          const dx = f.x - x, dz = f.z - z;
          const d = f.r * 1.35 + margin;
          if (dx * dx + dz * dz < d * d) return false;
        }
      }
    }
    return true;
  }

  // ---- zonas/patches ----
  const nPatches = Math.max(6, Math.min(90, Math.round(count / 12)));
  const patches = [];
  for (let i = 0; i < nPatches; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * 58;
    const cx = Math.cos(ang) * r, cz = Math.sin(ang) * r;
    // escolha de tipo com zona
    let type = typeEntries[0][0];
    for (let a = 0; a < 5; a++) {
      const cand = rng.weighted(typeEntries);
      const si = typeEntries.findIndex(([t]) => t === cand);
      const zval = zoneNoise.fbm2(cx * 0.03 + si * 23.7, cz * 0.03 - si * 13.1, 3);
      const w = biome.understory[cand];
      if (zval > 0.35 - Math.min(0.6, w) * 0.25 || a === 4) { type = cand; break; }
    }
    patches.push({
      x: cx, z: cz,
      radius: rng.range(2.0, 6.0) / Math.sqrt(Math.max(0.35, density)),
      type,
    });
  }

  // ---- espaçamento por tipo ----
  const placedByType = new Map();
  const cellOf = (x, z) => `${Math.floor(x / 3)},${Math.floor(z / 3)}`;
  function typeFree(type, x, z, spacing) {
    const arr = placedByType.get(type);
    if (!arr) return true;
    const cx = Math.floor(x / 3), cz = Math.floor(z / 3);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = arr.get(`${cx + ox},${cz + oz}`);
        if (!list) continue;
        for (const p of list) {
          const dx = p.x - x, dz = p.z - z;
          if (dx * dx + dz * dz < spacing * spacing) return false;
        }
      }
    }
    return true;
  }
  function addPlaced(type, x, z) {
    if (!placedByType.has(type)) placedByType.set(type, new Map());
    const m = placedByType.get(type);
    const key = cellOf(x, z);
    if (!m.has(key)) m.set(key, []);
    m.get(key).push({ x, z });
  }

  // itens grandes não podem se sobrepor entre si (qualquer tipo)
  const bigPlaced = [];
  function bigFree(x, z, fp) {
    for (const b of bigPlaced) {
      const dx = b.x - x, dz = b.z - z;
      const d = b.fp + fp + 0.15;
      if (dx * dx + dz * dz < d * d) return false;
    }
    return true;
  }

  // ---- amostragem ----
  const buckets = new Map(); // `${type}:${ti}` -> { mats, colors }
  const tmpC = new THREE.Color();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const posV = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const mtx = new THREE.Matrix4();

  let placedCount = 0;
  let attempts = count * 14;
  const spacingScale = 1 / Math.sqrt(Math.max(0.35, density));

  while (placedCount < count && attempts-- > 0) {
    const patch = patches[rng.int(0, patches.length - 1)];
    const ang = rng.range(0, Math.PI * 2);
    const rr = Math.sqrt(rng.next()) * patch.radius;
    const x = patch.x + Math.cos(ang) * rr;
    const z = patch.z + Math.sin(ang) * rr;
    if (Math.hypot(x, z) > 88) continue;

    const type = patch.type;
    const list = templates.get(type);
    if (!list) continue;
    const props = TYPE_PROPS[type];
    if (terrain.slopeAt(x, z) > props.slopeMax) continue;
    if (!treeFree(x, z, props.footprint * 0.8 + 0.15)) continue;

    const spacing = props.spacing * spacingScale * rng.range(0.85, 1.15);
    if (!typeFree(type, x, z, spacing)) continue;
    if (props.big && !bigFree(x, z, props.footprint)) continue;

    const ti = rng.int(0, list.length - 1);
    const tpl = list[ti];
    const y = terrain.heightAt(x, z) - props.sink;
    const s = rng.range(0.85, 1.55) * (biome.plantScale || 1);
    eul.set(rng.gauss(0, 0.05), rng.range(0, Math.PI * 2), rng.gauss(0, 0.05));
    q.setFromEuler(eul);
    posV.set(x, y, z);
    scl.set(s, s * rng.range(0.9, 1.15), s);
    mtx.compose(posV, q, scl);

    const key = `${type}:${ti}`;
    if (!buckets.has(key)) buckets.set(key, { tpl, mats: [], colors: [] });
    const bucket = buckets.get(key);
    bucket.mats.push(mtx.clone());

    const tint = (biome.plantTints && biome.plantTints[type]) || [1, 1, 1];
    const j = rng.range(0.88, 1.14);
    const hj = rng.range(0.95, 1.06);
    tmpC.setRGB(
      Math.min(2, tint[0] * j * hj),
      Math.min(2, tint[1] * j),
      Math.min(2, tint[2] * j / hj)
    );
    bucket.colors.push(tmpC.clone());

    addPlaced(type, x, z);
    if (props.big) bigPlaced.push({ x, z, fp: props.footprint * s });
    placedCount++;
  }

  // ---- InstancedMesh ----
  for (const [key, bucket] of buckets) {
    const n = bucket.mats.length;
    if (!n) continue;
    const type = key.split(':')[0];
    const props = TYPE_PROPS[type];
    for (const part of bucket.tpl.parts) {
      const mesh = new THREE.InstancedMesh(part.geo, resolveMat(materials, part.mat), n);
      bucket.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      bucket.colors.forEach((c, i) => mesh.setColorAt(i, c));
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = !!props.shadow;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.name = `plant-${type}`;
      mesh.userData.underKey = key; // p/ extração da biblioteca
      group.add(mesh);
    }
  }

  return { group, count: placedCount };
}
