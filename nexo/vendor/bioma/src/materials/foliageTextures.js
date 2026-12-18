/**
 * Texturas de folhagem desenhadas em canvas (RGBA com alfa).
 * Convenção dos cartões: ponto de fixação na base central (crescimento
 * para cima), exceto 'willowStrand' (pendente, fixação no topo) e as
 * frondes/ramos usados em geometria de faixa (UV ao longo do percurso).
 */
import { cached, makeCanvas, toTexture, createRandom, dilateAlpha } from './textureUtils.js';

const S = 512;

function tex(key, drawFn) {
  return cached(`leaf:${key}`, () => {
    const c = makeCanvas(S);
    const ctx = c.getContext('2d');
    drawFn(ctx, S);
    dilateAlpha(c, 6);
    return toTexture(c, { srgb: true, repeat: false, aniso: 8 });
  });
}

/* ---------------- utilitários de desenho ---------------- */

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r + amt)));
  g = Math.max(0, Math.min(255, Math.round(g + amt)));
  b = Math.max(0, Math.min(255, Math.round(b + amt)));
  return `rgb(${r},${g},${b})`;
}

function hsl(h, s, l) { return `hsl(${h},${s}%,${l}%)`; }

/**
 * Folha individual apontando para +Y na origem.
 * shapes: ovate | lanceolate | elliptic | serrated | orbicular | ribbon
 */
function leafPath(ctx, len, wid, shape = 'ovate') {
  ctx.beginPath();
  if (shape === 'ribbon') {
    ctx.moveTo(-wid / 2, 0);
    ctx.quadraticCurveTo(-wid / 2 - 2, len * 0.5, -wid * 0.28, len);
    ctx.quadraticCurveTo(0, len * 1.06, wid * 0.28, len);
    ctx.quadraticCurveTo(wid / 2 + 2, len * 0.5, wid / 2, 0);
    ctx.closePath();
    return;
  }
  const belly = shape === 'ovate' ? 0.38 : shape === 'orbicular' ? 0.5 : 0.5;
  const tipSoft = shape === 'orbicular' ? 0.9 : 0.78;
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(wid * 0.7, len * belly * 0.4, wid * 0.62, len * belly, 0, len * tipSoft);
  ctx.bezierCurveTo(-wid * 0.62, len * belly, -wid * 0.7, len * belly * 0.4, 0, 0);
  if (shape === 'serrated') {
    // refaz com serrilhado grosseiro
    ctx.closePath();
    ctx.beginPath();
    const teeth = 7;
    ctx.moveTo(0, 0);
    for (let i = 0; i <= teeth; i++) {
      const t = i / teeth;
      const y = t * len * tipSoft;
      const w = Math.sin(t * Math.PI) * wid * 0.55;
      const zig = i % 2 === 0 ? w : w * 0.72;
      ctx.lineTo(zig, y);
    }
    for (let i = teeth; i >= 0; i--) {
      const t = i / teeth;
      const y = t * len * tipSoft;
      const w = Math.sin(t * Math.PI) * wid * 0.55;
      const zig = i % 2 === 0 ? -w : -w * 0.72;
      ctx.lineTo(zig, y);
    }
    ctx.closePath();
  }
}

function drawLeaf(ctx, { x = 0, y = 0, len, wid, angle = 0, color, shape = 'ovate', vein = true, alpha = 1 }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;
  const grad = ctx.createLinearGradient(0, 0, 0, len);
  grad.addColorStop(0, shade(rgbToHex(color), -18));
  grad.addColorStop(0.45, color);
  grad.addColorStop(1, shade(rgbToHex(color), 14));
  ctx.fillStyle = grad;
  leafPath(ctx, len, wid, shape);
  ctx.fill();
  if (vein) {
    ctx.strokeStyle = shade(rgbToHex(color), -34);
    ctx.lineWidth = Math.max(1, len * 0.035);
    ctx.globalAlpha = alpha * 0.75;
    ctx.beginPath();
    ctx.moveTo(0, len * 0.06);
    ctx.quadraticCurveTo(len * 0.02, len * 0.5, 0, len * 0.9);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.7, len * 0.02);
    ctx.globalAlpha = alpha * 0.5;
    for (let i = 1; i <= 4; i++) {
      const t = i / 5.4;
      const yy = t * len * 0.85;
      const ww = Math.sin(t * Math.PI) * wid * 0.4;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.quadraticCurveTo(ww * 0.6, yy + len * 0.06, ww, yy + len * 0.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.quadraticCurveTo(-ww * 0.6, yy + len * 0.06, -ww, yy + len * 0.1);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function rgbToHex(c) {
  if (c.startsWith('#')) return c;
  const m = c.match(/\d+/g);
  return '#' + m.slice(0, 3).map((v) => (+v).toString(16).padStart(2, '0')).join('');
}

function drawTwig(ctx, x0, y0, x1, y1, w, color = '#6b543c') {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  const mx = (x0 + x1) / 2 + (y1 - y0) * 0.06;
  const my = (y0 + y1) / 2 - (x1 - x0) * 0.06;
  ctx.quadraticCurveTo(mx, my, x1, y1);
  ctx.stroke();
}

/* ---------------- cartões de copa ---------------- */

/** Folhosa: muitas folhas ovadas em poucos ramos — fixação base central */
export const getBroadleafCard = () => tex('broadleaf', (ctx, S) => {
  const rng = createRandom(4201);
  const hues = [96, 104, 88, 112];
  // ramos partindo da base
  const tips = [];
  for (let b = 0; b < 5; b++) {
    const bx = S * 0.5 + rng.gauss(0, 34);
    const by = S * 0.98;
    const tx = S * 0.5 + rng.gauss(0, 120);
    const ty = S * rng.range(0.18, 0.62);
    drawTwig(ctx, bx, by, tx, ty, 6, '#6d573f');
    tips.push([tx, ty]);
    // sub-ramos
    for (let s = 0; s < 3; s++) {
      const t = rng.range(0.3, 1);
      const px = bx + (tx - bx) * t + rng.gauss(0, 12);
      const py = by + (ty - by) * t;
      const sx = px + rng.gauss(0, 46);
      const sy = py - rng.range(14, 60);
      drawTwig(ctx, px, py, sx, sy, 3.5, '#6d573f');
      tips.push([sx, sy]);
    }
  }
  // folhas agrupadas nas pontas
  for (const [tx, ty] of tips) {
    const n = rng.int(9, 15);
    for (let i = 0; i < n; i++) {
      const hx = tx + rng.gauss(0, 30);
      const hy = ty + rng.gauss(0, 26);
      const hue = rng.pick(hues) + rng.gauss(0, 5);
      drawLeaf(ctx, {
        x: hx, y: hy,
        len: rng.range(34, 58), wid: rng.range(18, 30),
        angle: rng.range(-Math.PI, Math.PI),
        color: hsl(hue, rng.range(38, 55), rng.range(30, 46)),
        shape: rng.chance(0.25) ? 'serrated' : 'ovate',
      });
    }
  }
  // algumas folhas soltas preenchendo
  for (let i = 0; i < 40; i++) {
    const hx = S * 0.5 + rng.gauss(0, 118);
    const hy = S * 0.55 + rng.gauss(0, 92);
    if (hx < 8 || hx > S - 8 || hy < 8 || hy > S - 8) continue;
    drawLeaf(ctx, {
      x: hx, y: hy, len: rng.range(30, 52), wid: rng.range(16, 26),
      angle: rng.range(-Math.PI, Math.PI),
      color: hsl(rng.pick(hues) + rng.gauss(0, 6), rng.range(38, 55), rng.range(30, 48)),
      shape: 'ovate', alpha: 0.96,
    });
  }
});

/** Bétula: folhas pequenas, claras e serrilhadas, copa arejada */
export const getBirchCard = () => tex('birch', (ctx, S) => {
  const rng = createRandom(4202);
  const tips = [];
  for (let b = 0; b < 6; b++) {
    const bx = S * 0.5 + rng.gauss(0, 26);
    const tx = S * 0.5 + rng.gauss(0, 128);
    const ty = S * rng.range(0.16, 0.6);
    drawTwig(ctx, bx, S * 0.99, tx, ty, 4.5, '#8a8172');
    tips.push([tx, ty]);
    for (let s = 0; s < 3; s++) {
      const t = rng.range(0.35, 1);
      const px = bx + (tx - bx) * t;
      const py = S * 0.99 + (ty - S * 0.99) * t;
      const sx = px + rng.gauss(0, 52);
      const sy = py - rng.range(10, 54);
      drawTwig(ctx, px, py, sx, sy, 2.6, '#8a8172');
      tips.push([sx, sy]);
    }
  }
  for (const [tx, ty] of tips) {
    const n = rng.int(10, 16);
    for (let i = 0; i < n; i++) {
      drawLeaf(ctx, {
        x: tx + rng.gauss(0, 32), y: ty + rng.gauss(0, 28),
        len: rng.range(24, 40), wid: rng.range(14, 24),
        angle: rng.range(-Math.PI, Math.PI),
        color: hsl(rng.range(78, 104), rng.range(45, 62), rng.range(40, 55)),
        shape: 'serrated',
      });
    }
  }
  for (let i = 0; i < 34; i++) {
    drawLeaf(ctx, {
      x: S * 0.5 + rng.gauss(0, 122), y: S * 0.52 + rng.gauss(0, 96),
      len: rng.range(22, 38), wid: rng.range(12, 22),
      angle: rng.range(-Math.PI, Math.PI),
      color: hsl(rng.range(76, 102), rng.range(45, 62), rng.range(42, 56)),
      shape: 'serrated', alpha: 0.95,
    });
  }
});

/** Salgueiro: franja pendente com folhas lanceoladas — fixação no topo */
export const getWillowStrandCard = () => tex('willowStrand', (ctx, S) => {
  const rng = createRandom(4203);
  // fio principal pendendo do topo
  const strands = 4;
  for (let s = 0; s < strands; s++) {
    const x0 = S * 0.5 + rng.gauss(0, 46);
    const len = S * rng.range(0.72, 0.97);
    ctx.strokeStyle = '#6f6248';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    ctx.quadraticCurveTo(x0 + rng.gauss(0, 40), len * 0.5, x0 + rng.gauss(0, 55), len);
    ctx.stroke();
    const n = rng.int(26, 40);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const px = x0 + rng.gauss(0, 14) + t * rng.gauss(0, 40);
      const py = t * len + rng.gauss(0, 8);
      drawLeaf(ctx, {
        x: px, y: py,
        len: rng.range(26, 46), wid: rng.range(7, 12),
        angle: rng.range(-0.9, 0.9) + (rng.chance(0.5) ? Math.PI * 0.92 : -Math.PI * 0.08),
        color: hsl(rng.range(74, 96), rng.range(35, 50), rng.range(36, 50)),
        shape: 'lanceolate', vein: false,
      });
    }
  }
});

/** Pinheiro: leques de agulhas a partir de um eixo */
export const getNeedleSprayCard = () => tex('needle', (ctx, S) => {
  const rng = createRandom(4204);
  const axes = 4;
  for (let a = 0; a < axes; a++) {
    const bx = S * 0.5 + rng.gauss(0, 22);
    const tx = S * 0.5 + rng.gauss(0, 120);
    const ty = S * rng.range(0.2, 0.55);
    drawTwig(ctx, bx, S * 0.99, tx, ty, 5, '#6a5236');
    // agulhas ao longo do eixo
    const steps = 34;
    for (let i = 2; i < steps; i++) {
      const t = i / steps;
      const px = bx + (tx - bx) * t;
      const py = S * 0.99 + (ty - S * 0.99) * t;
      const spread = rng.range(0.5, 1.15) * (1 - t * 0.35);
      for (const dir of [-1, 1]) {
        const nl = rng.range(34, 62) * (1 - t * 0.3);
        const ang = dir * spread * rng.range(0.7, 1.4) - Math.PI / 2 * 0 + (rng.gauss(0, 0.25));
        // aponta para fora e levemente para cima
        const baseAng = -Math.PI / 2 + dir * rng.range(0.7, 1.35) + t * 0.3;
        ctx.strokeStyle = hsl(rng.range(126, 148), rng.range(32, 48), rng.range(24, 40));
        ctx.lineWidth = rng.range(2.4, 4);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px, py);
        const ex = px + Math.cos(baseAng + rng.gauss(0, 0.15)) * nl;
        const ey = py + Math.sin(baseAng + rng.gauss(0, 0.15)) * nl;
        ctx.quadraticCurveTo((px + ex) / 2 + rng.gauss(0, 5), (py + ey) / 2 + rng.gauss(0, 5), ex, ey);
        ctx.stroke();
      }
    }
  }
  // agulhas soltas para volume
  for (let i = 0; i < 90; i++) {
    const px = S * 0.5 + rng.gauss(0, 118);
    const py = S * 0.55 + rng.gauss(0, 95);
    const ang = rng.range(-Math.PI, Math.PI);
    const nl = rng.range(26, 54);
    ctx.strokeStyle = hsl(rng.range(126, 150), rng.range(32, 48), rng.range(24, 42));
    ctx.lineWidth = rng.range(2.2, 3.6);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(ang) * nl, py + Math.sin(ang) * nl);
    ctx.stroke();
  }
});

/** Cipreste: ramos densos com escamas — copa colunar */
export const getCypressSprayCard = () => tex('cypress', (ctx, S) => {
  const rng = createRandom(4205);
  for (let b = 0; b < 7; b++) {
    const bx = S * 0.5 + rng.gauss(0, 30);
    const tx = S * 0.5 + rng.gauss(0, 116);
    const ty = S * rng.range(0.1, 0.5);
    drawTwig(ctx, bx, S * 0.99, tx, ty, 5.5, '#5f5138');
    // escamas em pares ao longo do ramo
    const steps = 46;
    for (let i = 2; i < steps; i++) {
      const t = i / steps;
      const px = bx + (tx - bx) * t;
      const py = S * 0.99 + (ty - S * 0.99) * t;
      const scaleLen = rng.range(12, 22) * (1 - t * 0.3);
      for (const dir of [-1, 1]) {
        const ang = -Math.PI / 2 + dir * rng.range(0.85, 1.5);
        ctx.fillStyle = hsl(rng.range(96, 128), rng.range(32, 50), rng.range(26, 42));
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang + Math.PI / 2);
        ctx.beginPath();
        ctx.ellipse(0, scaleLen * 0.4, rng.range(4, 7), scaleLen * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // ramo terminal curto
      if (rng.chance(0.3)) {
        const ang = -Math.PI / 2 + rng.gauss(0, 0.7);
        ctx.strokeStyle = hsl(rng.range(96, 126), rng.range(34, 50), rng.range(28, 42));
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(ang) * rng.range(18, 40), py + Math.sin(ang) * rng.range(18, 40));
        ctx.stroke();
      }
    }
  }
  for (let i = 0; i < 70; i++) {
    const px = S * 0.5 + rng.gauss(0, 122);
    const py = S * 0.55 + rng.gauss(0, 96);
    ctx.fillStyle = hsl(rng.range(98, 130), rng.range(34, 52), rng.range(26, 44));
    ctx.beginPath();
    ctx.ellipse(px, py, rng.range(5, 9), rng.range(10, 18), rng.range(-1, 1), 0, Math.PI * 2);
    ctx.fill();
  }
});

/** Baobá: folhas palmadas (5 folíolos) */
export const getBaobabCard = () => tex('baobab', (ctx, S) => {
  const rng = createRandom(4206);
  const tips = [];
  for (let b = 0; b < 4; b++) {
    const bx = S * 0.5 + rng.gauss(0, 40);
    const tx = S * 0.5 + rng.gauss(0, 130);
    const ty = S * rng.range(0.2, 0.6);
    drawTwig(ctx, bx, S * 0.98, tx, ty, 9, '#7a6b52');
    tips.push([tx, ty]);
  }
  for (const [tx, ty] of tips) {
    const clusters = rng.int(5, 9);
    for (let c = 0; c < clusters; c++) {
      const cx = tx + rng.gauss(0, 42);
      const cy = ty + rng.gauss(0, 34);
      // palmada: 5 folíolos saindo de um ponto
      const baseAng = rng.range(-Math.PI, Math.PI);
      for (let f = 0; f < 5; f++) {
        const ang = baseAng + (f - 2) * 0.52 + rng.gauss(0, 0.1);
        drawLeaf(ctx, {
          x: cx, y: cy, len: rng.range(30, 46), wid: rng.range(13, 20),
          angle: ang, color: hsl(rng.range(84, 106), rng.range(38, 52), rng.range(32, 46)),
          shape: 'elliptic',
        });
      }
    }
  }
});

/* ---------------- frondes em faixa (UV ao longo do percurso) ---------------- */

/** Fronde de palmeira: raquis + folhetos com vão entre eles */
export const getPalmFrondTexture = () => tex('palmFrond', (ctx, S) => {
  const rng = createRandom(4207);
  // raquis vertical (base embaixo)
  const cx = S * 0.5;
  ctx.strokeStyle = '#77703f';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, S - 6);
  ctx.quadraticCurveTo(cx + 6, S * 0.5, cx, 8);
  ctx.stroke();
  const pairs = 22;
  for (let i = 0; i < pairs; i++) {
    const t = i / pairs;
    const y = S - 14 - t * (S - 30);
    const taper = Math.sin(Math.min(1, t * 1.12 + 0.08) * Math.PI * 0.92);
    const leafLen = (S * 0.46) * taper * rng.range(0.85, 1.06);
    const droop = 0.42 + t * 0.2;
    for (const dir of [-1, 1]) {
      const hx = cx + dir * leafLen;
      const hy = y + leafLen * droop * 0.75;
      ctx.strokeStyle = hsl(rng.range(96, 124), rng.range(40, 58), rng.range(30, 45));
      ctx.lineWidth = rng.range(9, 13) * (0.55 + taper * 0.6);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + dir * 4, y);
      ctx.quadraticCurveTo(cx + dir * leafLen * 0.55, y + leafLen * 0.1, hx, hy);
      ctx.stroke();
      // brilho central
      ctx.strokeStyle = hsl(rng.range(96, 124), rng.range(40, 55), rng.range(40, 52));
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + dir * 5, y);
      ctx.quadraticCurveTo(cx + dir * leafLen * 0.55, y + leafLen * 0.1, hx, hy);
      ctx.stroke();
    }
  }
});

/** Folha de bananeira inteira com rasgos — faixa ao longo do percurso */
export const getBananaLeafTexture = () => tex('bananaLeaf', (ctx, S) => {
  const rng = createRandom(4208);
  // lâmina com margens recortadas (não um retângulo)
  ctx.fillStyle = '#47803a';
  ctx.beginPath();
  const mid = S * 0.5;
  ctx.moveTo(mid - S * 0.1, S);          // base estreita (pecíolo)
  ctx.lineTo(mid + S * 0.1, S);
  for (let y = S; y >= 0; y -= 16) {
    const t = 1 - y / S;
    const w = S * (0.44 * Math.min(1, 0.25 + t * 1.6)) * (1 - Math.pow(Math.max(0, t - 0.78) / 0.22, 1.6) * 0.95);
    const wob = 1 + Math.sin(t * 21 + 1.3) * 0.05;
    ctx.lineTo(mid + w * wob, y);
  }
  for (let y = 0; y <= S; y += 16) {
    const t = 1 - y / S;
    const w = S * (0.44 * Math.min(1, 0.25 + t * 1.6)) * (1 - Math.pow(Math.max(0, t - 0.78) / 0.22, 1.6) * 0.95);
    const wob = 1 + Math.sin(t * 19 + 4.1) * 0.05;
    ctx.lineTo(mid - w * wob, y);
  }
  ctx.closePath();
  ctx.save();
  ctx.clip();
  // gradiente da lâmina
  const grad = ctx.createLinearGradient(0, 0, S, 0);
  grad.addColorStop(0, '#3a6f30');
  grad.addColorStop(0.5, '#579b45');
  grad.addColorStop(1, '#3a6f30');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  // nervuras laterais
  ctx.strokeStyle = 'rgba(38,74,32,0.5)';
  ctx.lineWidth = 2.6;
  for (let i = 0; i < 70; i++) {
    const y = (i / 70) * S;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.quadraticCurveTo(mid, y + 7, S, y);
    ctx.stroke();
  }
  ctx.restore();
  // nervura central
  ctx.fillStyle = '#93bc70';
  ctx.fillRect(mid - 5, S * 0.06, 10, S * 0.94);
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(mid - 1.5, S * 0.06, 3, S * 0.94);
  // rasgos profundos a partir das bordas
  ctx.globalCompositeOperation = 'destination-out';
  const tears = 34;
  for (let i = 0; i < tears; i++) {
    const fromLeft = rng.chance(0.5);
    const y0 = rng.range(S * 0.05, S * 0.98);
    const depth = rng.range(S * 0.14, S * 0.42);
    const thick = rng.range(5, 15);
    const x0 = fromLeft ? 0 : S;
    const dir = fromLeft ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - thick);
    ctx.lineTo(x0 + dir * depth, y0 - thick * 0.3 + rng.gauss(0, 7));
    ctx.lineTo(x0 + dir * depth, y0 + thick * 0.3 + rng.gauss(0, 7));
    ctx.lineTo(x0, y0 + thick);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
});

/** Samambaia: fronde pinnada — faixa ao longo do percurso */
export const getFernFrondTexture = () => tex('fernFrond', (ctx, S) => {
  const rng = createRandom(4209);
  const cx = S * 0.5;
  // raquis
  ctx.strokeStyle = '#5f7a3c';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, S);
  ctx.quadraticCurveTo(cx + 8, S * 0.5, cx, 4);
  ctx.stroke();
  const pairs = 26;
  for (let i = 0; i < pairs; i++) {
    const t = i / pairs;
    const y = S - 8 - t * (S - 18);
    const taper = Math.sin(Math.min(1, t * 1.15 + 0.06) * Math.PI * 0.95);
    const pinLen = (S * 0.42) * taper * rng.range(0.88, 1.05);
    for (const dir of [-1, 1]) {
      const hx = cx + dir * pinLen;
      const hy = y - pinLen * 0.34; // inclinado para cima
      ctx.strokeStyle = hsl(rng.range(92, 118), rng.range(40, 58), rng.range(30, 44));
      ctx.lineWidth = 6.5 * (0.5 + taper * 0.6);
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.quadraticCurveTo(cx + dir * pinLen * 0.5, y - pinLen * 0.22, hx, hy);
      ctx.stroke();
      // folhetos do longo da pina
      const sub = 7;
      for (let k = 1; k <= sub; k++) {
        const kt = k / sub;
        const px = cx + dir * pinLen * kt;
        const py = y - pinLen * 0.3 * kt * kt;
        const ll = (1 - kt * 0.55) * 16 * taper;
        ctx.fillStyle = hsl(rng.range(94, 120), rng.range(42, 58), rng.range(32, 47));
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(-Math.PI / 2 + dir * 0.85 + rng.gauss(0, 0.2));
        ctx.beginPath();
        ctx.ellipse(0, ll * 0.5, 4.6, ll * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }
});

/* ---------------- plantas do sub-bosque ---------------- */

/** Cabeça de flor (cartão quadrado, centro no meio) */
export const getFlowerTexture = (petalHue = 8) => tex(`flower:${petalHue}`, (ctx, S) => {
  const rng = createRandom(4300 + petalHue);
  const cx = S * 0.5, cy = S * 0.5;
  // caule e folhas (parte de baixo do cartão)
  ctx.strokeStyle = '#4c7a3a';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + rng.gauss(0, 6), S);
  ctx.quadraticCurveTo(cx + 12, S * 0.72, cx, cy + 18);
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    drawLeaf(ctx, {
      x: cx + rng.gauss(0, 8), y: S * rng.range(0.72, 0.94),
      len: 44, wid: 14, angle: rng.range(-2.6, -0.5) * (i % 2 ? 1 : -1) + (i % 2 ? Math.PI : 0),
      color: '#4f8040', shape: 'lanceolate', vein: false,
    });
  }
  // pétalas
  const petals = rng.int(6, 8);
  const R = S * 0.3;
  for (let i = 0; i < petals; i++) {
    const ang = (i / petals) * Math.PI * 2 + rng.gauss(0, 0.1);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const grad = ctx.createLinearGradient(0, 0, 0, -R);
    grad.addColorStop(0, hsl(petalHue, 62, 62));
    grad.addColorStop(1, hsl(petalHue + rng.range(-8, 8), 70, rng.range(58, 72)));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, -R * 0.55, R * 0.34, R * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // centro
  const cg = ctx.createRadialGradient(cx - 4, cy - 4, 2, cx, cy, R * 0.34);
  cg.addColorStop(0, '#f7d94c');
  cg.addColorStop(1, '#c99a1e');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(120,80,10,0.55)';
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    ctx.arc(cx + rng.gauss(0, R * 0.14), cy + rng.gauss(0, R * 0.14), 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
});

/** Arbusto: ramo denso com folhas pequenas */
export const getShrubCard = () => tex('shrub', (ctx, S) => {
  const rng = createRandom(4210);
  const tips = [];
  for (let b = 0; b < 7; b++) {
    const bx = S * 0.5 + rng.gauss(0, 44);
    const tx = S * 0.5 + rng.gauss(0, 126);
    const ty = S * rng.range(0.12, 0.62);
    drawTwig(ctx, bx, S * 0.99, tx, ty, 5, '#64513a');
    tips.push([tx, ty]);
    for (let s = 0; s < 3; s++) {
      const t = rng.range(0.3, 1);
      const px = bx + (tx - bx) * t;
      const py = S * 0.99 + (ty - S * 0.99) * t;
      const sx = px + rng.gauss(0, 52);
      const sy = py - rng.range(12, 58);
      drawTwig(ctx, px, py, sx, sy, 3, '#64513a');
      tips.push([sx, sy]);
    }
  }
  for (const [tx, ty] of tips) {
    for (let i = 0; i < 12; i++) {
      drawLeaf(ctx, {
        x: tx + rng.gauss(0, 30), y: ty + rng.gauss(0, 26),
        len: rng.range(24, 44), wid: rng.range(12, 22),
        angle: rng.range(-Math.PI, Math.PI),
        color: hsl(rng.range(88, 116), rng.range(36, 54), rng.range(28, 44)),
        shape: rng.chance(0.3) ? 'elliptic' : 'ovate',
      });
    }
  }
  for (let i = 0; i < 46; i++) {
    drawLeaf(ctx, {
      x: S * 0.5 + rng.gauss(0, 120), y: S * 0.55 + rng.gauss(0, 95),
      len: rng.range(22, 40), wid: rng.range(11, 20),
      angle: rng.range(-Math.PI, Math.PI),
      color: hsl(rng.range(88, 118), rng.range(36, 54), rng.range(28, 46)),
      shape: 'ovate', alpha: 0.96,
    });
  }
});

/** Cipó: folhas cordadas espalhadas (cartão rasteiro) */
export const getVineCard = () => tex('vine', (ctx, S) => {
  const rng = createRandom(4211);
  // talo serpenteando
  ctx.strokeStyle = '#5b6b3a';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(S * 0.06, S * 0.9);
  ctx.bezierCurveTo(S * 0.3, S * 0.6, S * 0.5, S * 0.75, S * 0.7, S * 0.4);
  ctx.bezierCurveTo(S * 0.8, S * 0.24, S * 0.9, S * 0.3, S * 0.96, S * 0.12);
  ctx.stroke();
  for (let i = 0; i < 22; i++) {
    const t = i / 22;
    const px = S * (0.06 + t * 0.9) + Math.sin(t * 9) * 30;
    const py = S * (0.9 - t * 0.76) + Math.cos(t * 7) * 26;
    drawLeaf(ctx, {
      x: px, y: py, len: rng.range(38, 62), wid: rng.range(30, 48),
      angle: rng.range(-Math.PI, Math.PI),
      color: hsl(rng.range(92, 122), rng.range(40, 58), rng.range(30, 46)),
      shape: 'orbicular', vein: true,
    });
  }
});

/** Bambu: folhas lanceoladas em leque */
export const getBambooLeafCard = () => tex('bambooLeaf', (ctx, S) => {
  const rng = createRandom(4212);
  for (let b = 0; b < 6; b++) {
    const bx = S * 0.5 + rng.gauss(0, 26);
    const tx = S * 0.5 + rng.gauss(0, 135);
    const ty = S * rng.range(0.12, 0.58);
    drawTwig(ctx, bx, S * 0.98, tx, ty, 4.2, '#7d8a4c');
    const n = rng.int(11, 17);
    for (let i = 0; i < n; i++) {
      const t = rng.range(0.2, 1);
      const px = bx + (tx - bx) * t;
      const py = S * 0.98 + (ty - S * 0.98) * t;
      drawLeaf(ctx, {
        x: px, y: py, len: rng.range(95, 175), wid: rng.range(15, 26),
        angle: -Math.PI / 2 + rng.gauss(0, 0.8),
        color: hsl(rng.range(74, 100), rng.range(44, 62), rng.range(34, 50)),
        shape: 'lanceolate', vein: false,
      });
    }
  }
});

/** Jardim alienígena: fitas com pontas bulbosas */
export const getAlienRibbonCard = () => tex('alienRibbon', (ctx, S) => {
  const rng = createRandom(4213);
  for (let b = 0; b < 9; b++) {
    const bx = S * 0.5 + rng.gauss(0, 40);
    const tx = S * 0.5 + rng.gauss(0, 118);
    const ty = S * rng.range(0.1, 0.58);
    ctx.strokeStyle = '#6a4f7e';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, S * 0.98);
    ctx.quadraticCurveTo((bx + tx) / 2 + rng.gauss(0, 26), S * 0.7, tx, ty);
    ctx.stroke();
    const n = rng.int(3, 5);
    for (let i = 0; i < n; i++) {
      const t = rng.range(0.3, 1);
      const px = bx + (tx - bx) * t + rng.gauss(0, 14);
      const py = S * 0.98 + (ty - S * 0.98) * t;
      const len = rng.range(56, 104);
      const ang = -Math.PI / 2 + rng.gauss(0, 0.55);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang);
      const hue = rng.range(282, 322);
      const grad = ctx.createLinearGradient(0, 0, 0, len);
      grad.addColorStop(0, hsl(hue, 52, 40));
      grad.addColorStop(1, hsl(hue + 20, 66, 62));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.quadraticCurveTo(-13, len * 0.6, -4, len * 0.86);
      ctx.quadraticCurveTo(0, len, 4, len * 0.86);
      ctx.quadraticCurveTo(13, len * 0.6, 7, 0);
      ctx.closePath();
      ctx.fill();
      // ponta bulbosa luminosa
      ctx.fillStyle = hsl(hue + 40, 75, 72);
      ctx.beginPath();
      ctx.ellipse(0, len * 0.9, 8, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
});

/* ---------------- peles (mapas de corpo) ---------------- */

/** Pele de cacto: costuras alinhadas à geometria + areolas/espinhos */
export const getCactusSkin = () => tex('cactusSkin', (ctx, S) => {
  const rng = createRandom(4214);
  const grad = ctx.createLinearGradient(0, 0, S, 0);
  const ribs = 8;
  for (let i = 0; i <= ribs; i++) {
    const t = i / ribs;
    // vales escuros entre costuras
    const v = i % 2 === 0 ? 0.5 : 0.5;
  }
  ctx.fillStyle = '#5c8a4a';
  ctx.fillRect(0, 0, S, S);
  // sombreamento por costura (alinhado: costura em u=0, 1/8, 2/8...)
  for (let i = 0; i < ribs; i++) {
    const x = (i / ribs) * S;
    const g = ctx.createLinearGradient(x, 0, x + S / ribs, 0);
    g.addColorStop(0, 'rgba(30,54,26,0.55)');
    g.addColorStop(0.4, 'rgba(92,138,74,0.0)');
    g.addColorStop(0.6, 'rgba(92,138,74,0.0)');
    g.addColorStop(1, 'rgba(30,54,26,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, S / ribs, S);
  }
  // manchas
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(${rng.int(60, 110)},${rng.int(96, 150)},${rng.int(50, 96)},${rng.range(0.1, 0.3)})`;
    ctx.beginPath();
    ctx.arc(rng.range(0, S), rng.range(0, S), rng.range(2, 9), 0, Math.PI * 2);
    ctx.fill();
  }
  // areolas com espinhos nas cristas (meio entre vales)
  for (let i = 0; i < ribs; i++) {
    const crest = ((i + 0.5) / ribs) * S;
    for (let y = 10; y < S; y += 34) {
      const x = crest + rng.gauss(0, 3);
      ctx.fillStyle = 'rgba(236,230,200,0.9)';
      ctx.beginPath();
      ctx.ellipse(x, y, 4, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(240,236,214,0.85)';
      ctx.lineWidth = 1.6;
      for (let s = 0; s < 5; s++) {
        const ang = rng.range(-2.4, -0.7) + (rng.chance(0.5) ? Math.PI : 0);
        const l = rng.range(7, 15);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * l, y + Math.sin(ang) * l);
        ctx.stroke();
      }
    }
  }
});

/** Pele de suculenta: verde acinzentado com pó leitoso */
export const getSucculentSkin = () => tex('succulentSkin', (ctx, S) => {
  const rng = createRandom(4215);
  ctx.fillStyle = '#7fa07a';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(${rng.int(140, 200)},${rng.int(170, 215)},${rng.int(150, 200)},${rng.range(0.05, 0.18)})`;
    ctx.beginPath();
    ctx.arc(rng.range(0, S), rng.range(0, S), rng.range(3, 16), 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(${rng.int(70, 110)},${rng.int(110, 150)},${rng.int(70, 110)},${rng.range(0.12, 0.3)})`;
    ctx.beginPath();
    ctx.arc(rng.range(0, S), rng.range(0, S), rng.range(2, 7), 0, Math.PI * 2);
    ctx.fill();
  }
});

/** Textura suave de ponto para partículas atmosféricas */
export const getParticleTexture = () => tex('particle', (ctx, S) => {
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
});
