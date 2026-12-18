/**
 * Esqueleto procedural de árvores.
 * Perfis distintos por grupo: silhueta, ramificação, copa, raízes.
 * O tronco é contínuo; os ramos nascem embutidos no tronco (sem emendas)
 * e afunilam até pontas arredondadas (sem extremidades planas).
 */
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Integra um percurso (galho/tronco) com curvatura, gravidade e
 * fototropismo; afunila o raio e suaviza a ponta.
 */
function integrate(rng, {
  start, dir, length, radius0, taperPow = 0.85, steps = 12,
  curve = 0.1, droop = 0, up = 0, tipStart = 0.78, minRadius = 0.012,
}) {
  const pts = [start.clone()];
  const radii = [radius0];
  let d = dir.clone().normalize();
  let p = start.clone();
  const stepLen = length / steps;
  const bendAxis = V(rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1)).normalize();
  const bendAmt = curve * rng.range(0.45, 1.25) * (rng.chance(0.5) ? 1 : -1);

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    d.applyAxisAngle(bendAxis, bendAmt * stepLen * 1.05);
    d.x += rng.gauss(0, 0.045) * (0.4 + curve);
    d.z += rng.gauss(0, 0.045) * (0.4 + curve);
    if (up) d.y += up * stepLen * (0.25 + t * 0.8) * 0.6;
    if (droop) d.y -= droop * stepLen * (0.15 + t * 1.35) * 0.6;
    d.normalize();
    p.addScaledVector(d, stepLen);
    let r = radius0 * Math.pow(1 - t, taperPow);
    if (t > tipStart) r *= smoothstep(1, tipStart, t) * 0.9 + 0.1;
    pts.push(p.clone());
    radii.push(Math.max(minRadius * 0.6, r));
  }
  // ponta: última redução para look arredondado (sem topo plano)
  radii[radii.length - 1] = Math.max(minRadius * 0.4, radii[radii.length - 1] * 0.4);

  const tangents = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    tangents.push(b.clone().sub(a).normalize());
  }
  return { pts, radii, tangents, length };
}

function samplePath(path, u) {
  const n = path.pts.length - 1;
  const f = Math.max(0, Math.min(n - 1e-4, u * n));
  const i = Math.floor(f);
  const t = f - i;
  const pos = path.pts[i].clone().lerp(path.pts[i + 1], t);
  const radius = path.radii[i] + (path.radii[i + 1] - path.radii[i]) * t;
  const tan = path.tangents[i].clone().lerp(path.tangents[Math.min(i + 1, n)], t).normalize();
  return { pos, radius, tan };
}

function childDirection(tan, azimuth, angleFromAxis) {
  const up = Math.abs(tan.y) > 0.95 ? V(1, 0, 0) : V(0, 1, 0);
  const r1 = new THREE.Vector3().crossVectors(tan, up).normalize();
  const r2 = new THREE.Vector3().crossVectors(tan, r1).normalize();
  const radial = r1.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(r2, Math.sin(azimuth));
  return radial.multiplyScalar(Math.sin(angleFromAxis))
    .addScaledVector(tan, Math.cos(angleFromAxis))
    .normalize();
}

/**
 * Perfis de espécies. Cada grupo tem silhueta própria.
 * along = intervalo (ao longo do ramo) onde nascem âncoras de folhagem.
 */
export const SPECIES = {
  folhosa: {
    bark: 'oak', leaf: 'broadleaf', label: 'folhosa',
    height: [9, 13.5], radius: [0.34, 0.46],
    trunkCurve: 0.08, trunkTaper: 0.95, flare: 0.55,
    forkAt: [0.46, 0.6], forkCount: [2, 3], forkAngle: [0.42, 0.78],
    trunkAlong: [0.72, 0.97],
    depthParams: [
      { count: [2, 3], start: [0.34, 0.72], angle: [0.5, 0.9], lenRatio: [0.55, 0.78], radiusRatio: [0.58, 0.7], droop: 0.1, up: 0.34, curve: 0.24, taper: 0.8 },
      { count: [2, 4], start: [0.3, 0.85], angle: [0.45, 0.95], lenRatio: [0.5, 0.72], radiusRatio: [0.55, 0.68], droop: 0.2, up: 0.3, curve: 0.34, taper: 0.75 },
    ],
    anchors: { along: [0.5, 0.97], perTip: [4, 6], tipSpread: 0.6, alongBranches: true },
    roots: { count: [7, 10], len: [1.1, 2.0], radiusRatio: [0.34, 0.48], droop: 1.4 },
    maxDepth: 3,
  },

  pinheiro: {
    bark: 'pine', leaf: 'needle', label: 'pinheiro',
    height: [12, 17], radius: [0.26, 0.36],
    trunkCurve: 0.04, trunkTaper: 1.05, flare: 0.4,
    trunkAlong: [0.8, 0.99],
    mode: 'whorl',
    whorl: { from: 0.3, to: 0.965, step: 0.075, count: [4, 6], angle: [1.15, 1.5], lenBase: [3.6, 4.6], droop: 0.5, up: 0.42, curve: 0.16 },
    depthParams: [
      { count: [1, 3], start: [0.35, 0.95], angle: [0.5, 1.0], lenRatio: [0.3, 0.5], radiusRatio: [0.5, 0.62], droop: 0.2, up: 0.5, curve: 0.3, taper: 0.75 },
    ],
    anchors: { along: [0.3, 0.95], perTip: [2, 4], tipSpread: 0.4, alongBranches: true },
    roots: { count: [6, 9], len: [1.0, 1.7], radiusRatio: [0.36, 0.5], droop: 1.5 },
    maxDepth: 2,
  },

  cipreste: {
    bark: 'cypress', leaf: 'cypress', label: 'cipreste',
    height: [10, 15], radius: [0.17, 0.24],
    trunkCurve: 0.05, trunkTaper: 0.9, flare: 0.35,
    trunkAlong: [0.18, 0.92],
    mode: 'column',
    column: { from: 0.1, to: 0.96, step: 0.05, count: [2, 4], angle: [0.95, 1.35], lenBase: [1.7, 2.4], droop: 0.15, up: 0.55, curve: 0.3 },
    depthParams: [
      { count: [1, 2], start: [0.4, 0.95], angle: [0.5, 1.0], lenRatio: [0.3, 0.5], radiusRatio: [0.5, 0.6], droop: 0.1, up: 0.6, curve: 0.4, taper: 0.7 },
    ],
    anchors: { along: [0.35, 0.95], perTip: [3, 5], tipSpread: 0.3, alongBranches: true },
    roots: { count: [5, 7], len: [0.8, 1.3], radiusRatio: [0.4, 0.55], droop: 1.6 },
    maxDepth: 2,
  },

  palmeira: {
    bark: 'palm', leaf: 'palmFrond', label: 'palmeira',
    height: [7, 12], radius: [0.19, 0.26],
    trunkCurve: 0.03, trunkTaper: 0.4, flare: 0.5,
    mode: 'palm',
    palm: { fronds: [11, 16], len: [2.6, 3.8], width: [0.62, 0.85], arch: [0.5, 0.85] },
    roots: { count: [8, 12], len: [0.7, 1.2], radiusRatio: [0.3, 0.42], droop: 1.8 },
    maxDepth: 1,
  },

  salgueiro: {
    bark: 'willow', leaf: 'willow', label: 'salgueiro',
    height: [7, 10.5], radius: [0.3, 0.42],
    trunkCurve: 0.10, trunkTaper: 0.8, flare: 0.6,
    forkAt: [0.3, 0.48], forkCount: [3, 4], forkAngle: [0.3, 0.6],
    trunkAlong: [0.6, 0.95],
    depthParams: [
      { count: [3, 4], start: [0.4, 0.92], angle: [0.35, 0.7], lenRatio: [0.55, 0.8], radiusRatio: [0.55, 0.68], droop: 0.15, up: 0.65, curve: 0.3, taper: 0.75 },
      { count: [2, 4], start: [0.3, 0.9], angle: [0.5, 1.1], lenRatio: [0.6, 0.95], radiusRatio: [0.45, 0.6], droop: 1.35, up: -0.1, curve: 0.34, taper: 0.7 },
    ],
    anchors: { along: [0.4, 0.97], perTip: [5, 8], tipSpread: 0.55, hang: true, alongBranches: true },
    roots: { count: [7, 10], len: [1.0, 1.8], radiusRatio: [0.36, 0.5], droop: 1.5 },
    maxDepth: 3,
  },

  baoba: {
    bark: 'baobab', leaf: 'baobab', label: 'baobá',
    height: [7.5, 11], radius: [0.95, 1.35],
    trunkCurve: 0.05, trunkTaper: 1.35, flare: 1.35, trunkSteps: 14,
    forkAt: [0.6, 0.82], forkCount: [4, 6], forkAngle: [0.95, 1.4],
    trunkAlong: [0.7, 0.95],
    depthParams: [
      { count: [1, 3], start: [0.4, 0.95], angle: [0.6, 1.25], lenRatio: [0.4, 0.65], radiusRatio: [0.5, 0.64], droop: 0.05, up: 0.5, curve: 0.4, taper: 0.85 },
    ],
    anchors: { along: [0.45, 0.95], perTip: [3, 5], tipSpread: 0.7, sparse: true, alongBranches: true },
    roots: { count: [6, 8], len: [1.6, 2.6], radiusRatio: [0.5, 0.68], droop: 1.1 },
    maxDepth: 2,
  },

  betula: {
    bark: 'birch', leaf: 'birch', label: 'bétula',
    height: [10, 15], radius: [0.17, 0.25],
    trunkCurve: 0.07, trunkTaper: 0.95, flare: 0.35,
    trunkAlong: [0.6, 0.96],
    mode: 'spiralSide',
    side: { from: 0.34, to: 0.96, step: 0.06, count: [2, 4], angle: [0.55, 0.95], lenBase: [2.4, 3.4], lenTop: 0.55, droop: 0.55, up: 0.5, curve: 0.22 },
    depthParams: [
      { count: [2, 4], start: [0.3, 0.9], angle: [0.45, 1.0], lenRatio: [0.4, 0.65], radiusRatio: [0.5, 0.62], droop: 0.55, up: 0.35, curve: 0.4, taper: 0.72 },
      { count: [2, 3], start: [0.3, 0.9], angle: [0.4, 0.95], lenRatio: [0.4, 0.6], radiusRatio: [0.5, 0.62], droop: 0.7, up: 0.2, curve: 0.5, taper: 0.7 },
    ],
    anchors: { along: [0.4, 0.96], perTip: [3, 5], tipSpread: 0.5, alongBranches: true },
    roots: { count: [5, 8], len: [0.9, 1.5], radiusRatio: [0.38, 0.52], droop: 1.6 },
    maxDepth: 3,
  },

  bananeira: {
    bark: 'banana', leaf: 'banana', label: 'bananeira',
    height: [2.4, 4.2], radius: [0.24, 0.34],
    trunkCurve: 0.1, trunkTaper: 0.5, flare: 0.6,
    mode: 'banana',
    banana: { leaves: [6, 9], len: [1.7, 2.6], width: [0.6, 0.9] },
    roots: { count: [7, 10], len: [0.5, 0.9], radiusRatio: [0.3, 0.42], droop: 2.0 },
    maxDepth: 1,
  },
};

export const SPECIES_IDS = Object.keys(SPECIES);

/**
 * Gera o esqueleto completo de uma árvore.
 * @returns {{branches, roots, anchors, crown, height, trunkRadius, flare, species, bark, leaf}}
 */
export function growTree(rng, speciesId) {
  const S = SPECIES[speciesId];
  const branches = [];
  const anchors = [];
  const height = rng.range(S.height[0], S.height[1]);
  const baseRadius = rng.range(S.radius[0], S.radius[1]);
  let crown = null;

  function pushAnchor(path, spec, u) {
    const s = samplePath(path, u);
    const spread = spec.tipSpread ?? 0.5;
    const jitter = V(rng.gauss(0, spread), rng.gauss(0, spread * 0.65), rng.gauss(0, spread));
    anchors.push({
      pos: s.pos.clone().add(jitter),
      dir: s.tan.clone().addScaledVector(jitter, 0.7).normalize(),
      scale: rng.range(0.8, 1.3),
    });
  }

  function addTipAnchor(path, spec) {
    const tip = path.pts[path.pts.length - 1];
    const tipTan = path.tangents[path.tangents.length - 1];
    anchors.push({
      pos: tip.clone().addScaledVector(tipTan, 0.1),
      dir: tipTan.clone(),
      scale: rng.range(0.9, 1.35),
    });
  }

  function addTerminalAnchors(path, spec, { alongOverride } = {}) {
    const along = alongOverride || spec.along || [0.5, 0.97];
    const perTip = spec.perTip || [3, 5];
    if (!spec.sparse || rng.chance(0.7)) {
      const n = rng.int(perTip[0], perTip[1]);
      for (let i = 0; i < n; i++) {
        pushAnchor(path, spec, along[0] + (along[1] - along[0]) * rng.next());
      }
    }
    addTipAnchor(path, spec);
  }

  function addAlongExtras(path, spec) {
    const extra = rng.int(2, 4);
    for (let i = 0; i < extra; i++) {
      pushAnchor(path, spec, rng.range(0.3, 0.92));
    }
  }

  /** ramificação recursiva a partir de um ramo já criado */
  function growChildren(path, depth) {
    if (depth >= S.maxDepth) {
      addTerminalAnchors(path, S.anchors);
      return;
    }
    const params = S.depthParams[Math.min(depth - 1, S.depthParams.length - 1)];
    const n = rng.int(params.count[0], params.count[1]);
    const azimuth0 = rng.range(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      const u = rng.range(params.start[0], params.start[1]);
      const s = samplePath(path, u);
      const azimuth = azimuth0 + i * GOLDEN + rng.gauss(0, 0.7);
      const angle = rng.range(params.angle[0], params.angle[1]);
      const dir = childDirection(s.tan, azimuth, angle);
      const childR = Math.max(0.03, s.radius * rng.range(params.radiusRatio[0], params.radiusRatio[1]));
      const childLen = Math.max(0.4, path.length * rng.range(params.lenRatio[0], params.lenRatio[1]));
      const childPath = integrate(rng, {
        start: s.pos.clone().addScaledVector(dir, -childR * 1.6),
        dir,
        length: childLen,
        radius0: childR,
        taperPow: params.taper,
        steps: depth === 0 ? 10 : 8,
        curve: params.curve,
        droop: params.droop,
        up: params.up,
        minRadius: 0.02,
      });
      branches.push({ pts: childPath.pts, radii: childPath.radii, depth: depth + 1, kind: 'branch' });
      if (S.anchors.alongBranches && depth + 1 < S.maxDepth) addAlongExtras(childPath, S.anchors);
      growChildren(childPath, depth + 1);
    }
  }

  if (S.mode === 'palm' || S.mode === 'banana') {
    const lean = V(rng.gauss(0, 0.18), 1, rng.gauss(0, 0.18)).normalize();
    const trunk = integrate(rng, {
      start: V(0, -0.4, 0),
      dir: lean,
      length: height,
      radius0: baseRadius,
      taperPow: S.trunkTaper,
      steps: S.trunkSteps || 16,
      curve: S.trunkCurve,
      up: 0.1,
      minRadius: baseRadius * 0.45,
      tipStart: 0.99,
    });
    branches.push({ pts: trunk.pts, radii: trunk.radii, depth: 0, kind: 'trunk' });
    const top = trunk.pts[trunk.pts.length - 1];
    const topTan = trunk.tangents[trunk.tangents.length - 1];
    if (S.mode === 'palm') {
      crown = {
        type: 'palm',
        pos: top.clone(), dir: topTan.clone(),
        count: rng.int(S.palm.fronds[0], S.palm.fronds[1]),
        len: rng.range(S.palm.len[0], S.palm.len[1]),
        width: rng.range(S.palm.width[0], S.palm.width[1]),
        arch: rng.range(S.palm.arch[0], S.palm.arch[1]),
      };
    } else {
      crown = {
        type: 'banana',
        pos: top.clone(), dir: topTan.clone(),
        count: rng.int(S.banana.leaves[0], S.banana.leaves[1]),
        len: rng.range(S.banana.len[0], S.banana.len[1]),
        width: rng.range(S.banana.width[0], S.banana.width[1]),
      };
    }
  } else if (S.mode) {
    // tronco reto contínuo + ramos laterais em espiral/whorl/coluna
    const trunk = integrate(rng, {
      start: V(0, -0.4, 0),
      dir: V(rng.gauss(0, 0.05), 1, rng.gauss(0, 0.05)).normalize(),
      length: height,
      radius0: baseRadius,
      taperPow: S.trunkTaper,
      steps: 18,
      curve: S.trunkCurve,
      up: 0.14,
      minRadius: baseRadius * 0.16,
      tipStart: 0.9,
    });
    branches.push({ pts: trunk.pts, radii: trunk.radii, depth: 0, kind: 'trunk' });

    const cfg = S.whorl || S.column || S.side;
    const azimuth0 = rng.range(0, Math.PI * 2);
    let level = 0;
    for (let u = cfg.from; u <= cfg.to; u += cfg.step, level++) {
      const n = rng.int(cfg.count[0], cfg.count[1]);
      const crownT = (u - cfg.from) / Math.max(0.001, cfg.to - cfg.from);
      let lenScale;
      if (S.mode === 'whorl') lenScale = (1 - crownT) * 0.85 + 0.18;
      else if (S.mode === 'column') lenScale = Math.sin(Math.min(1, crownT * 0.9 + 0.1) * Math.PI * 0.92) ** 0.5;
      else lenScale = (cfg.lenTop ?? 0.6) + (1 - crownT) * (1 - (cfg.lenTop ?? 0.6));
      const maxLen = ((cfg.lenBase[0] + cfg.lenBase[1]) / 2) * lenScale * rng.range(0.85, 1.15);

      for (let i = 0; i < n; i++) {
        const s = samplePath(trunk, Math.min(0.985, u + rng.gauss(0, cfg.step * 0.14)));
        const azimuth = azimuth0 + level * GOLDEN + (i / n) * Math.PI * 2 + rng.gauss(0, 0.35);
        const angle = rng.range(cfg.angle[0], cfg.angle[1]);
        const dir = childDirection(s.tan, azimuth, angle);
        const childR = Math.max(0.028, s.radius * rng.range(0.42, 0.6));
        const childLen = Math.max(0.5, maxLen * rng.range(0.8, 1.15));
        const childPath = integrate(rng, {
          start: s.pos.clone().addScaledVector(dir, -childR * 1.6),
          dir,
          length: childLen,
          radius0: childR,
          taperPow: 0.78,
          steps: 8,
          curve: cfg.curve,
          droop: cfg.droop,
          up: cfg.up,
          minRadius: 0.02,
        });
        branches.push({ pts: childPath.pts, radii: childPath.radii, depth: 1, kind: 'branch' });
        if (S.anchors.alongBranches && S.maxDepth >= 2) addAlongExtras(childPath, S.anchors);
        if (S.maxDepth >= 2) growChildren(childPath, 1);
        else addTerminalAnchors(childPath, S.anchors);
      }
    }
    addTerminalAnchors(trunk, S.anchors, { alongOverride: S.trunkAlong || [0.7, 0.97] });
  } else {
    // folhosa / salgueiro / baobá: tronco até a bifurcação, depois forquilha
    const forkU = rng.range(S.forkAt[0], S.forkAt[1]);
    const trunkLen = height * forkU;
    const trunk = integrate(rng, {
      start: V(0, -0.4, 0),
      dir: V(rng.gauss(0, 0.07), 1, rng.gauss(0, 0.07)).normalize(),
      length: trunkLen,
      radius0: baseRadius,
      taperPow: S.trunkTaper,
      steps: S.trunkSteps || 14,
      curve: S.trunkCurve,
      up: 0.12,
      minRadius: baseRadius * 0.3,
      tipStart: 0.96,
    });
    branches.push({ pts: trunk.pts, radii: trunk.radii, depth: 0, kind: 'trunk' });

    const forkCount = rng.int(S.forkCount[0], S.forkCount[1]);
    const azimuth0 = rng.range(0, Math.PI * 2);
    const forkFrom = samplePath(trunk, forkU * 0.92);
    for (let i = 0; i < forkCount; i++) {
      const azimuth = azimuth0 + (i / forkCount) * Math.PI * 2 + rng.gauss(0, 0.4);
      const angle = rng.range(S.forkAngle[0], S.forkAngle[1]);
      const dir = childDirection(forkFrom.tan, azimuth, angle);
      const childR = Math.max(0.05, forkFrom.radius * rng.range(0.6, 0.76));
      const childLen = (height - trunkLen) * rng.range(1.05, 1.45);
      const limb = integrate(rng, {
        start: forkFrom.pos.clone().addScaledVector(dir, -childR * 1.4),
        dir,
        length: childLen,
        radius0: childR,
        taperPow: 0.8,
        steps: 10,
        curve: 0.16,
        droop: speciesId === 'baoba' ? 0.05 : 0.12,
        up: speciesId === 'baoba' ? 0.55 : 0.42,
        minRadius: 0.025,
      });
      branches.push({ pts: limb.pts, radii: limb.radii, depth: 1, kind: 'branch' });
      if (S.anchors.alongBranches && S.maxDepth >= 2) addAlongExtras(limb, S.anchors);
      if (S.maxDepth >= 2) growChildren(limb, 1);
      else addTerminalAnchors(limb, S.anchors);
    }
    addTerminalAnchors(trunk, S.anchors, { alongOverride: S.trunkAlong || [0.7, 0.97] });
  }

  // raízes: saindo da base, embutidas no terreno
  const roots = [];
  const rootParams = S.roots;
  if (rootParams) {
    const n = rng.int(rootParams.count[0], rootParams.count[1]);
    const az0 = rng.range(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      const az = az0 + (i / n) * Math.PI * 2 + rng.gauss(0, 0.35);
      const r0 = baseRadius * rng.range(rootParams.radiusRatio[0], rootParams.radiusRatio[1]);
      const dir = V(Math.cos(az), -rng.range(0.15, 0.45), Math.sin(az)).normalize();
      const rootPath = integrate(rng, {
        start: V(Math.cos(az) * baseRadius * 0.5, rng.range(0.1, 0.4), Math.sin(az) * baseRadius * 0.5),
        dir,
        length: rng.range(rootParams.len[0], rootParams.len[1]) * (1 + S.flare * 0.4),
        radius0: r0,
        taperPow: 0.75,
        steps: 6,
        curve: 0.3,
        droop: rootParams.droop,
        minRadius: 0.02,
      });
      roots.push(rootPath);
    }
  }

  return {
    branches,
    roots,
    anchors,
    crown,
    height,
    trunkRadius: baseRadius,
    flare: S.flare,
    species: speciesId,
    bark: S.bark,
    leaf: S.leaf,
  };
}
