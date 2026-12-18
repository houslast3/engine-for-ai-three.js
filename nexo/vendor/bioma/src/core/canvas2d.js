/**
 * Canvas2D por software — implementação pura, sem DOM, do subconjunto de
 * CanvasRenderingContext2D usado pelos geradores de textura procedural.
 *
 * Usada automaticamente quando não há `document` (Node, testes, workers),
 * permitindo que a biblioteca BIOMA gere as mesmas texturas em qualquer
 * ambiente. No navegador o canvas real continua sendo preferido.
 *
 * Suportado: paths (moveTo/lineTo/quadraticCurveTo/bezierCurveTo/arc/ellipse/
 * closePath), fill (nonzero), stroke com lineCap/lineJoin arredondados,
 * clip, fillRect, save/restore/translate/rotate/scale, globalAlpha,
 * globalCompositeOperation ('source-over' | 'destination-out'),
 * gradientes lineares/radiais, parse de cores hex/rgb(a)/hsl(a)/nomes,
 * getImageData/putImageData/createImageData.
 */

const NAMED = {
  black: [0, 0, 0, 1], white: [255, 255, 255, 1], red: [255, 0, 0, 1],
  green: [0, 128, 0, 1], lime: [0, 255, 0, 1], blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1], cyan: [0, 255, 255, 1], aqua: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1], fuchsia: [255, 0, 255, 1], gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1], silver: [192, 192, 192, 1], maroon: [128, 0, 0, 1],
  olive: [128, 128, 0, 1], navy: [0, 0, 128, 1], teal: [0, 128, 128, 1],
  purple: [128, 0, 128, 1], orange: [255, 165, 0, 1], transparent: [0, 0, 0, 0],
};

/** Converte string de cor CSS para [r,g,b,a] (a em 0..1). */
export function parseColor(str) {
  if (Array.isArray(str)) return str;
  if (typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  if (NAMED[s]) return NAMED[s].slice();
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) {
      h = h.split('').map((c) => c + c).join('');
    }
    if (h.length === 6 || h.length === 8) {
      const n = parseInt(h.slice(0, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
    }
    return null;
  }
  let m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(',').map((v) => parseFloat(v));
    if (p.length >= 3) return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    return null;
  }
  m = s.match(/^hsla?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(',').map((v) => parseFloat(v));
    if (p.length >= 3) {
      const a = p.length > 3 ? p[3] : 1;
      const [r, g, b] = hslToRgb(p[0], p[1], p[2]);
      return [r, g, b, a];
    }
    return null;
  }
  return null;
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  s = Math.max(0, Math.min(1, s / 100));
  l = Math.max(0, Math.min(1, l / 100));
  if (s === 0) { const v = l * 255; return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

class Gradient {
  constructor(type, coords, stops = []) {
    this.type = type;
    this.coords = coords;
    this.stops = stops; // [{o, c:[r,g,b,a]}]
  }
  addColorStop(o, color) {
    const c = parseColor(color);
    if (!c) throw new Error('cor de gradiente inválida: ' + color);
    this.stops.push({ o: Math.max(0, Math.min(1, o)), c });
    this.stops.sort((a, b) => a.o - b.o);
  }
  sample(t) {
    const st = this.stops;
    if (!st.length) return [0, 0, 0, 0];
    if (t <= st[0].o) return st[0].c;
    if (t >= st[st.length - 1].o) return st[st.length - 1].c;
    for (let i = 1; i < st.length; i++) {
      if (t <= st[i].o) {
        const a = st[i - 1], b = st[i];
        const f = (t - a.o) / Math.max(1e-9, b.o - a.o);
        return [
          a.c[0] + (b.c[0] - a.c[0]) * f,
          a.c[1] + (b.c[1] - a.c[1]) * f,
          a.c[2] + (b.c[2] - a.c[2]) * f,
          a.c[3] + (b.c[3] - a.c[3]) * f,
        ];
      }
    }
    return st[st.length - 1].c;
  }
}

function makeImageData(w, h) {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
}

/** Cria um canvas por software compatível com o subconjunto usado. */
export function createSoftwareCanvas(width, height = width) {
  const data = new Uint8ClampedArray(width * height * 4);
  const canvas = { width, height, __software: true };

  // ---- estado ----
  function newState() {
    return {
      a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
      gCO: 'source-over',
      clipMask: null,
    };
  }
  let state = newState();
  const stack = [];

  // path em espaço do usuário
  let path = { subs: [] }; // subs: [{pts:[x,y,...], closed:bool}]
  let current = null;

  function tx(x, y) {
    const { a, b, c, d, e, f } = state;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  function det() {
    const { a, b, c, d } = state;
    return Math.sqrt(Math.abs(a * d - b * c)) || 1;
  }

  // ---- estilo de preenchimento ----
  function styleColor(style, px, py) {
    if (typeof style === 'string') return parseColor(style);
    if (style && style.sample) {
      // gradiente: avaliar no espaço do usuário (inversa da CTM)
      const { a, b, c, d, e, f } = state;
      const det2 = a * d - b * c || 1;
      const ux = (d * (px - e) - c * (py - f)) / det2;
      const uy = (-b * (px - e) + a * (py - f)) / det2;
      let t;
      if (style.type === 'linear') {
        const [x0, y0, x1, y1] = style.coords;
        const dx = x1 - x0, dy = y1 - y0;
        t = ((ux - x0) * dx + (uy - y0) * dy) / (dx * dx + dy * dy || 1);
      } else {
        const [x0, y0, r0, x1, y1, r1] = style.coords;
        const dd = Math.hypot(ux - x0, uy - y0);
        t = (dd - r0) / ((r1 - r0) || 1);
      }
      return style.sample(t);
    }
    return [0, 0, 0, 1];
  }

  // ---- composição por pixel ----
  function composite(i, sr, sg, sb, sa) {
    if (sa <= 0) return;
    if (state.gCO === 'destination-out') {
      const da = data[i + 3] / 255;
      const na = da * (1 - sa);
      data[i + 3] = na * 255;
      // rgb permanece (pré-multiplicado: dst*(1-sa) / na → rgb igual)
      if (na <= 0) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; }
      return;
    }
    // source-over
    const da = data[i + 3] / 255;
    const na = sa + da * (1 - sa);
    if (na <= 0) {
      data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 0;
      return;
    }
    const dr = data[i], dg = data[i + 1], db = data[i + 2];
    data[i] = (sr * sa + dr * da * (1 - sa)) / na;
    data[i + 1] = (sg * sa + dg * da * (1 - sa)) / na;
    data[i + 2] = (sb * sa + db * da * (1 - sa)) / na;
    data[i + 3] = na * 255;
  }

  /** Pinta polígonos (lista de subpaths em espaço do device) com uma cor. */
  function fillPolys(polys, color, alphaMul = 1, mask = null) {
    if (!polys.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i += 2) {
        const x = poly[i], y = poly[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(height - 1, Math.ceil(maxY));
    const x0 = Math.max(0, Math.floor(minX));
    const x1 = Math.min(width - 1, Math.ceil(maxX));
    if (y1 < y0 || x1 < x0) return;
    const [cr, cg, cb, ca] = color;
    const baseA = ca * alphaMul * state.globalAlpha;
    if (baseA <= 0) return;

    const xs = [];
    const ws = [];
    for (let py = y0; py <= y1; py++) {
      const yy = py + 0.5;
      xs.length = 0; ws.length = 0;
      for (const poly of polys) {
        const n = poly.length / 2;
        if (n < 3) continue;
        const closed = true; // fill fecha subpaths
        const segs = closed ? n : n; // varre todas as arestas
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % n;
          if (!closed && i === n - 1) break;
          const x1s = poly[i * 2], y1s = poly[i * 2 + 1];
          const x2s = poly[j * 2], y2s = poly[j * 2 + 1];
          if ((y1s <= yy && y2s > yy) || (y2s <= yy && y1s > yy)) {
            const x = x1s + ((yy - y1s) / (y2s - y1s)) * (x2s - x1s);
            xs.push(x);
            ws.push(y2s > y1s ? 1 : -1);
          }
        }
      }
      if (!xs.length) continue;
      const order = xs.map((v, i) => i).sort((i, j) => xs[i] - xs[j]);
      let wind = 0;
      for (let k = 0; k < order.length - 1; k++) {
        wind += ws[order[k]];
        if (wind === 0) continue;
        const xa = xs[order[k]];
        const xb = xs[order[k + 1]];
        if (xb <= xa) continue;
        const ia = Math.max(x0, Math.ceil(xa - 0.5));
        const ib = Math.min(x1, Math.floor(xb - 0.5));
        for (let px = ia; px <= ib; px++) {
          const cov = Math.min(xb, px + 1) - Math.max(xa, px);
          if (cov <= 0) continue;
          const i = (py * width + px) * 4;
          if (mask && !mask[py * width + px]) continue;
          composite(i, cr, cg, cb, Math.min(1, cov) * baseA);
        }
      }
    }
  }

  function polysFromPath(p, closeAll = true) {
    const out = [];
    for (const sub of p.subs) {
      const pts = sub.pts;
      if (pts.length < 4) continue;
      const dev = [];
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = tx(pts[i], pts[i + 1]);
        dev.push(x, y);
      }
      if (closeAll || sub.closed) {
        // garante fechamento (fill fecha automaticamente)
        if (dev[0] !== dev[dev.length - 2] || dev[1] !== dev[dev.length - 1]) {
          dev.push(dev[0], dev[1]);
        }
      }
      out.push(dev);
    }
    return out;
  }

  // ---- rasterização de traço ----
  function strokePolys(p, style) {
    const w = state.lineWidth * det();
    const half = Math.max(0.4, w / 2);
    const color = typeof style === 'string' ? parseColor(style) : styleColor(style, 0, 0);
    if (!color) return;
    const polys = [];
    const discs = [];
    for (const sub of p.subs) {
      const pts = sub.pts;
      const n = pts.length / 2;
      if (n < 2) continue;
      const dev = [];
      for (let i = 0; i < n; i++) {
        const [x, y] = tx(pts[i * 2], pts[i * 2 + 1]);
        dev.push([x, y]);
      }
      const last = sub.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const [ax, ay] = dev[i];
        const [bx, by] = dev[(i + 1) % n];
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        const nx = -dy / len * half, ny = dx / len * half;
        polys.push([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]);
      }
      // juntas/caps arredondados (lineJoin default 'round')
      const capEnds = state.lineCap === 'round';
      const startI = sub.closed ? 0 : (capEnds ? 0 : 1);
      const endI = sub.closed ? n - 1 : (capEnds ? n - 1 : n - 2);
      for (let i = startI; i <= endI && i < n; i++) {
        discs.push([dev[i][0], dev[i][1], half]);
      }
    }
    // acúmulo de cobertura (evita dupla alfa nas sobreposições)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const consider = (x, y, r) => {
      if (x - r < minX) minX = x - r;
      if (x + r > maxX) maxX = x + r;
      if (y - r < minY) minY = y - r;
      if (y + r > maxY) maxY = y + r;
    };
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i += 2) consider(poly[i], poly[i + 1], 0);
    }
    for (const [x, y, r] of discs) consider(x, y, r);
    if (!isFinite(minX)) return;
    const gy0 = Math.max(0, Math.floor(minY));
    const gy1 = Math.min(height - 1, Math.ceil(maxY));
    const gx0 = Math.max(0, Math.floor(minX));
    const gx1 = Math.min(width - 1, Math.ceil(maxX));
    if (gy1 < gy0 || gx1 < gx0) return;
    const cov = new Float32Array((gx1 - gx0 + 1) * (gy1 - gy0 + 1));
    const add = (px, py, v) => {
      const idx = (py - gy0) * (gx1 - gx0 + 1) + (px - gx0);
      cov[idx] = Math.min(1, cov[idx] + v);
    };
    for (const poly of polys) {
      // varredura simples do quad (convexo)
      let qMinY = Infinity, qMaxY = -Infinity;
      for (let i = 1; i < poly.length; i += 2) {
        if (poly[i] < qMinY) qMinY = poly[i];
        if (poly[i] > qMaxY) qMaxY = poly[i];
      }
      const sy0 = Math.max(gy0, Math.floor(qMinY));
      const sy1 = Math.min(gy1, Math.ceil(qMaxY));
      const n = poly.length / 2;
      const xs = [];
      for (let py = sy0; py <= sy1; py++) {
        const yy = py + 0.5;
        xs.length = 0;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const y1s = poly[i * 2 + 1], y2s = poly[j * 2 + 1];
          if ((y1s <= yy && y2s > yy) || (y2s <= yy && y1s > yy)) {
            xs.push(poly[i * 2] + ((yy - y1s) / (y2s - y1s)) * (poly[j * 2] - poly[i * 2]));
          }
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const xa = xs[k], xb = xs[k + 1];
          const ia = Math.max(gx0, Math.ceil(xa - 0.5));
          const ib = Math.min(gx1, Math.floor(xb - 0.5));
          for (let px = ia; px <= ib; px++) {
            const c = Math.min(xb, px + 1) - Math.max(xa, px);
            if (c > 0) add(px, py, Math.min(1, c));
          }
        }
      }
    }
    for (const [cx, cy, r] of discs) {
      const sx0 = Math.max(gx0, Math.floor(cx - r));
      const sx1 = Math.min(gx1, Math.ceil(cx + r));
      const sy0 = Math.max(gy0, Math.floor(cy - r));
      const sy1 = Math.min(gy1, Math.ceil(cy + r));
      for (let py = sy0; py <= sy1; py++) {
        for (let px = sx0; px <= sx1; px++) {
          const dx = px + 0.5 - cx, dy = py + 0.5 - cy;
          const d = Math.hypot(dx, dy);
          if (d > r + 0.5) continue;
          const c = Math.min(1, Math.max(0, r - d + 0.5));
          if (c > 0) add(px, py, c);
        }
      }
    }
    const [cr, cg, cb, ca] = color;
    const baseA = ca * state.globalAlpha;
    const mask = state.clipMask;
    for (let py = gy0; py <= gy1; py++) {
      for (let px = gx0; px <= gx1; px++) {
        const c = cov[(py - gy0) * (gx1 - gx0 + 1) + (px - gx0)];
        if (c <= 0) continue;
        if (mask && !mask[py * width + px]) continue;
        composite((py * width + px) * 4, cr, cg, cb, Math.min(1, c) * baseA);
      }
    }
  }

  // ---- contexto público ----
  const ctx = {
    canvas,
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v) { state.lineWidth = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v) { state.lineCap = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    get globalCompositeOperation() { return state.gCO; },
    set globalCompositeOperation(v) { state.gCO = v; },

    save() { stack.push({ ...state, clipMask: state.clipMask }); },
    restore() { if (stack.length) state = stack.pop(); },
    translate(x, y) { const s = state; s.e += s.a * x + s.c * y; s.f += s.b * x + s.d * y; },
    rotate(t) {
      const s = state;
      const cos = Math.cos(t), sin = Math.sin(t);
      const { a, b } = s;
      s.a = a * cos + s.c * sin;
      s.b = b * cos + s.d * sin;
      s.c = a * -sin + s.c * cos;
      s.d = b * -sin + s.d * cos;
    },
    scale(x, y) {
      const s = state;
      s.a *= x; s.b *= x; s.c *= y; s.d *= y;
    },

    beginPath() { path = { subs: [] }; current = null; },
    closePath() { if (current) current.closed = true; },
    moveTo(x, y) {
      current = { pts: [x, y], closed: false };
      path.subs.push(current);
    },
    lineTo(x, y) {
      if (!current) { this.moveTo(x, y); return; }
      current.pts.push(x, y);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      if (!current) this.moveTo(cpx, cpy);
      const pts = current.pts;
      const x0 = pts[pts.length - 2], y0 = pts[pts.length - 1];
      const N = 10;
      for (let i = 1; i <= N; i++) {
        const t = i / N, it = 1 - t;
        pts.push(
          it * it * x0 + 2 * it * t * cpx + t * t * x,
          it * it * y0 + 2 * it * t * cpy + t * t * y
        );
      }
    },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
      if (!current) this.moveTo(c1x, c1y);
      const pts = current.pts;
      const x0 = pts[pts.length - 2], y0 = pts[pts.length - 1];
      const N = 14;
      for (let i = 1; i <= N; i++) {
        const t = i / N, it = 1 - t;
        pts.push(
          it * it * it * x0 + 3 * it * it * t * c1x + 3 * it * t * t * c2x + t * t * t * x,
          it * it * it * y0 + 3 * it * it * t * c1y + 3 * it * t * t * c2y + t * t * t * y
        );
      }
    },
    arc(x, y, r, start = 0, end = Math.PI * 2, ccw = false) {
      this.ellipse(x, y, r, r, 0, start, end, ccw);
    },
    ellipse(x, y, rx, ry, rot = 0, start = 0, end = Math.PI * 2, ccw = false) {
      const span = ccw ? start - end : end - start;
      const total = ccw ? ((start - end) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
        : ((end - start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const sweep = Math.abs(span) > Math.PI * 2 ? Math.PI * 2 : total * (ccw ? -1 : 1) || (end - start);
      const N = Math.max(8, Math.min(72, Math.ceil(Math.abs(sweep) * Math.max(rx, ry) / 2)));
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const mk = (t) => {
        const px = Math.cos(t) * rx, py = Math.sin(t) * ry;
        return [x + px * cos - py * sin, y + px * sin + py * cos];
      };
      const a0 = start;
      const a1 = ccw ? start - Math.abs(sweep || (start - end)) : start + Math.abs(sweep || (end - start));
      const first = mk(a0);
      if (!current || current.pts.length === 0) {
        if (!current) this.moveTo(first[0], first[1]);
        else { current.pts.push(first[0], first[1]); }
      } else if (current.pts[current.pts.length - 2] !== first[0] || current.pts[current.pts.length - 1] !== first[1]) {
        // ligação: linha até o início do arco
        current.pts.push(first[0], first[1]);
      }
      for (let i = 1; i <= N; i++) {
        const t = a0 + (a1 - a0) * (i / N);
        const [px, py] = mk(t);
        current.pts.push(px, py);
      }
    },
    rect(x, y, w, h) {
      this.moveTo(x, y);
      this.lineTo(x + w, y);
      this.lineTo(x + w, y + h);
      this.lineTo(x, y + h);
      this.closePath();
    },

    fill() {
      const polys = polysFromPath(path, true);
      const color = styleColor(state.fillStyle, 0, 0);
      if (color) fillPolys(polys, color, 1, state.clipMask);
    },
    stroke() {
      strokePolys(path, state.strokeStyle);
    },
    clip() {
      // máscara = caminho (nonzero) intersectado com a máscara atual
      const polys = polysFromPath(path, true);
      const mask = new Uint8Array(width * height);
      const tmp = { ...state, clipMask: null, globalAlpha: 1, gCO: 'source-over' };
      const prev = state;
      state = tmp;
      // rasteriza cobertura em buffer auxiliar via fillPolys com cor marcadora?
      // mais simples: varredura direta
      state = prev;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const poly of polys) {
        for (let i = 0; i < poly.length; i += 2) {
          if (poly[i] < minX) minX = poly[i];
          if (poly[i] > maxX) maxX = poly[i];
          if (poly[i + 1] < minY) minY = poly[i + 1];
          if (poly[i + 1] > maxY) maxY = poly[i + 1];
        }
      }
      const y0 = Math.max(0, Math.floor(minY));
      const y1 = Math.min(height - 1, Math.ceil(maxY));
      const x0 = Math.max(0, Math.floor(minX));
      const x1 = Math.min(width - 1, Math.ceil(maxX));
      const xs = [], ws = [];
      for (let py = y0; py <= y1; py++) {
        const yy = py + 0.5;
        xs.length = 0; ws.length = 0;
        for (const poly of polys) {
          const n = poly.length / 2;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const y1s = poly[i * 2 + 1], y2s = poly[j * 2 + 1];
            if ((y1s <= yy && y2s > yy) || (y2s <= yy && y1s > yy)) {
              xs.push(poly[i * 2] + ((yy - y1s) / (y2s - y1s)) * (poly[j * 2] - poly[i * 2]));
              ws.push(y2s > y1s ? 1 : -1);
            }
          }
        }
        if (!xs.length) continue;
        const order = xs.map((v, i) => i).sort((i, j) => xs[i] - xs[j]);
        let wind = 0;
        for (let k = 0; k < order.length - 1; k++) {
          wind += ws[order[k]];
          if (wind === 0) continue;
          const xa = xs[order[k]], xb = xs[order[k + 1]];
          const ia = Math.max(x0, Math.ceil(xa - 0.5));
          const ib = Math.min(x1, Math.floor(xb - 0.5));
          for (let px = ia; px <= ib; px++) mask[py * width + px] = 1;
        }
      }
      state.clipMask = state.clipMask
        ? mask.map((v, i) => (v & state.clipMask[i]))
        : mask;
    },

    fillRect(x, y, w, h) {
      const [x0, y0] = tx(x, y);
      const [x1, y1] = tx(x + w, y);
      const [x2, y2] = tx(x + w, y + h);
      const [x3, y3] = tx(x, y + h);
      const color = styleColor(state.fillStyle, x0, y0);
      if (color) fillPolys([[x0, y0, x1, y1, x2, y2, x3, y3]], color, 1, state.clipMask);
    },

    createLinearGradient(x0, y0, x1, y1) {
      return new Gradient('linear', [x0, y0, x1, y1]);
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      return new Gradient('radial', [x0, y0, r0, x1, y1, r1]);
    },
    createImageData(w, h) {
      if (typeof w === 'object') return makeImageData(w.width, w.height);
      return makeImageData(w, h ?? w);
    },
    getImageData(x, y, w, h) {
      const img = makeImageData(w, h);
      for (let row = 0; row < h; row++) {
        const sy = y + row;
        if (sy < 0 || sy >= height) continue;
        for (let col = 0; col < w; col++) {
          const sx = x + col;
          if (sx < 0 || sx >= width) continue;
          const si = (sy * width + sx) * 4;
          const di = (row * w + col) * 4;
          img.data[di] = data[si];
          img.data[di + 1] = data[si + 1];
          img.data[di + 2] = data[si + 2];
          img.data[di + 3] = data[si + 3];
        }
      }
      return img;
    },
    putImageData(img, dx = 0, dy = 0) {
      // ignora transformação/clip/composição (especificação)
      const { width: iw, height: ih, data: id } = img;
      for (let row = 0; row < ih; row++) {
        const ty = dy + row;
        if (ty < 0 || ty >= height) continue;
        for (let col = 0; col < iw; col++) {
          const tx0 = dx + col;
          if (tx0 < 0 || tx0 >= width) continue;
          const si = (row * iw + col) * 4;
          const di = (ty * width + tx0) * 4;
          data[di] = id[si];
          data[di + 1] = id[si + 1];
          data[di + 2] = id[si + 2];
          data[di + 3] = id[si + 3];
        }
      }
    },
  };

  canvas.getContext = (kind) => (kind === '2d' ? ctx : null);
  // leitura crua dos pixels (para extração da biblioteca)
  canvas.__rawData = data;
  return canvas;
}
