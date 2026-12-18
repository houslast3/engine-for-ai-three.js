/**
 * Texturas de solo por bioma: albedo, normal e roughness.
 * O solo é sutil — recebe o foco para a vegetação.
 */
import {
  cached, makeCanvas, toTexture, fbmField, heightToNormal,
  fieldToCanvas, hexToRgb, mixRgb, smoothstep, createRandom,
} from './textureUtils.js';

const S = 1024;

export function getGroundSet(biomeId) {
  return cached(`ground:${biomeId}`, () => buildGround(biomeId));
}

const PALETTES = {
  humid: {
    soil: ['#4c3c2a', '#5d4b34', '#6d5a40'],
    patch: '#46602c',       // musgo
    litter: ['#7a5f33', '#8c6a3a', '#5f4c2a', '#93793e', '#6b7a3c'],
    pebble: '#6f685c',
    wet: 0.5,
    pebbles: 80,
  },
  autumn: {
    soil: ['#54422e', '#65513a', '#756047'],
    patch: '#6b5c34',
    litter: ['#b06a28', '#c98a35', '#8f4f24', '#d9a84e', '#7d5b2a'],
    pebble: '#7d7466',
    wet: 0.3,
    pebbles: 140,
  },
  alien: {
    soil: ['#47405a', '#564d6b', '#655a7a'],
    patch: '#3d6b63',
    litter: ['#7f5fa8', '#5f8fa8', '#9a6ac0', '#4f9a8a'],
    pebble: '#6f6884',
    wet: 0.35,
    pebbles: 110,
  },
  arid: {
    soil: ['#8a7550', '#9b855c', '#ab9468'],
    patch: '#7d7a4a',
    litter: ['#a08a58', '#8f7a4c', '#b3a06e'],
    pebble: '#9a9080',
    wet: 0.1,
    pebbles: 260,
  },
};

function buildGround(biomeId) {
  const pal = PALETTES[biomeId] || PALETTES.humid;
  const seed = 7000 + biomeId.charCodeAt(0) * 13;

  const macro = fbmField(S, { seed, scale: 5, octaves: 5 });
  const mid = fbmField(S, { seed: seed + 3, scale: 17, octaves: 4 });
  const fine = fbmField(S, { seed: seed + 7, scale: 64, octaves: 3 });
  const patchF = fbmField(S, { seed: seed + 11, scale: 6, octaves: 4 });

  // altura para normal: relevo sutil + seixos
  const height = new Float32Array(S * S);
  const rng = createRandom(seed + 21);
  const pebbles = [];
  const pebbleCount = pal.pebbles ?? 140;
  for (let i = 0; i < pebbleCount; i++) {
    pebbles.push({ x: rng.next() * S, y: rng.next() * S, r: rng.range(3, 11) });
  }
  for (let i = 0; i < height.length; i++) {
    height[i] = 0.35 + macro[i] * 0.3 + mid[i] * 0.22 + fine[i] * 0.13;
  }
  for (const p of pebbles) {
    const r = Math.ceil(p.r);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(dx, dy) / p.r;
        if (d > 1) continue;
        const x = (Math.round(p.x + dx) + S) % S;
        const y = (Math.round(p.y + dy) + S) % S;
        height[y * S + x] += (1 - d * d) * 0.34;
      }
    }
  }

  const [s0, s1, s2] = pal.soil.map(hexToRgb);
  const patchC = hexToRgb(pal.patch);
  const litterCs = pal.litter.map(hexToRgb);
  const pebbleC = hexToRgb(pal.pebble);

  const albedo = fieldToCanvas(height, S, (h, x, y) => {
    const i = y * S + x;
    const t = macro[i] * 0.55 + mid[i] * 0.45;
    let c = t < 0.5 ? mixRgb(s0, s1, t * 2) : mixRgb(s1, s2, (t - 0.5) * 2);
    // manchas (musgo/grama seca)
    const patch = smoothstep(biomeId === 'humid' ? 0.48 : 0.58, biomeId === 'humid' ? 0.68 : 0.76, patchF[i]);
    c = mixRgb(c, patchC, patch * (biomeId === 'arid' ? 0.35 : biomeId === 'humid' ? 0.72 : 0.55));
    // varição fina
    const v = (fine[i] - 0.5) * 20;
    c = [c[0] + v, c[1] + v, c[2] + v];
    return c;
  });

  // folhas caídas / detritos sobre o albedo
  const ctx = albedo.getContext('2d');
  const litterCount = biomeId === 'humid' ? 1700 : biomeId === 'autumn' ? 1900 : biomeId === 'arid' ? 380 : 900;
  for (let i = 0; i < litterCount; i++) {
    const c = litterCs[Math.floor(rng.next() * litterCs.length)];
    ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${rng.range(0.35, 0.8)})`;
    ctx.save();
    ctx.translate(rng.range(0, S), rng.range(0, S));
    ctx.rotate(rng.range(0, Math.PI * 2));
    const w = rng.range(3, 9);
    ctx.beginPath();
    ctx.ellipse(0, 0, w, w * rng.range(0.3, 0.55), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // seixos
  for (const p of pebbles) {
    const g = ctx.createRadialGradient(p.x - p.r * 0.3, p.y - p.r * 0.3, 0, p.x, p.y, p.r);
    g.addColorStop(0, `rgba(${pebbleC[0] + 26},${pebbleC[1] + 26},${pebbleC[2] + 26},0.95)`);
    g.addColorStop(1, `rgba(${pebbleC[0] - 14},${pebbleC[1] - 14},${pebbleC[2] - 14},0.95)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.r, p.r * rng.range(0.7, 1), rng.range(0, 3), 0, Math.PI * 2);
    ctx.fill();
  }

  const normalMap = toTexture(heightToNormal(height, S, 1.6));

  const roughCanvas = makeCanvas(S);
  {
    const rctx = roughCanvas.getContext('2d');
    const img = rctx.createImageData(S, S);
    const d = img.data;
    for (let i = 0; i < height.length; i++) {
      const v = Math.round((0.82 + (0.5 - height[i]) * 0.3 + (fine[i] - 0.5) * 0.12) * 255);
      const b = Math.max(0, Math.min(255, v));
      d[i * 4] = b; d[i * 4 + 1] = b; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    }
    rctx.putImageData(img, 0, 0);
  }

  const map = toTexture(albedo, { srgb: true, aniso: 8 });
  map.repeat.set(14, 14);
  normalMap.repeat.set(14, 14);
  const roughnessMap = toTexture(roughCanvas);
  roughnessMap.repeat.set(14, 14);

  return { map, normalMap, roughnessMap };
}
