/*! Nexo · variações: um "projeto" = espaço de parâmetros + regras de ajuste + construção → infinitas variações coerentes.
 *
 *  const Banco = F.design('banco', {
 *    params: {
 *      largura: V.range(0.8, 1.6),                       // número contínuo
 *      pernas:  V.pick([3, 4]),                          // um dos valores
 *      estilo:  V.weighted({ reto: 3, curvo: 1 }),       // com pesos
 *      cor:     V.color({ hue: [20, 40], sat: [0.3, 0.6], light: [0.25, 0.45] }),
 *      encosto: V.chance(0.6),                           // aparece ou não (true/false)
 *      enfeites: V.some(['friso', 'rebite', 'almofada'], 0, 2),   // subconjunto de elementos
 *      altura:  p => p.largura * 0.5,                    // derivado (calculado depois dos anteriores)
 *    },
 *    rules: [                                            // ajustes automáticos (mudam outros parâmetros para a variação funcionar)
 *      p => { if (p.pernas === 3) p.largura = Math.min(p.largura, 1.1); },
 *      p => p.encosto || !p.enfeites.includes('almofada'),   // devolver false = rejeita e sorteia de novo
 *    ],
 *    build: (p, r) => F.cube(p.largura, 0.05, 0.4).mat('wood', { color: p.cor }),   // Shape | Model | qualquer coisa
 *  });
 *  Banco.make(7)  ·  Banco.make(7, { pernas: 4 })  ·  Banco.many(20, 1)  ·  Banco.sample(7) (só os parâmetros)
 *  Banco.with({ estilo: 'curvo' })  ·  Banco.extend({ params: { ... }, rules: [ ... ] })
 */
import { rng, hashStr, clamp } from './core.js';

const MARK = Symbol('nexo.variant');
const mk = (f) => { f[MARK] = true; return f; };
/** construtores de "valores possíveis" */
export const V = {
  /** um dos valores (cada valor pode ser outro V.*) */
  pick: (list) => mk((r, p) => resolve(list[Math.floor(r() * list.length) % list.length], r, p)),
  /** valor com pesos: V.weighted({ sedan: 3, sport: 1 }) ou V.weighted([[valor, peso], ...]) */
  weighted: (w) => { const e = Array.isArray(w) ? w : Object.entries(w).map(([k, v]) => [k, v]); const tot = e.reduce((a, b) => a + b[1], 0);
    return mk((r, p) => { let x = r() * tot; for (const [v, k] of e) { x -= k; if (x <= 0) return resolve(v, r, p); } return resolve(e[e.length - 1][0], r, p); }); },
  /** número entre a e b (step opcional) */
  range: (a, b, step = 0) => mk((r) => { let v = a + r() * (b - a); if (step) v = Math.round(v / step) * step; return +v.toFixed(5); }),
  /** inteiro entre a e b (inclusive) */
  int: (a, b) => mk((r) => a + Math.floor(r() * (b - a + 1))),
  /** distribuição normal (média, desvio), limitada a [min, max] */
  normal: (mean, sd, min = -Infinity, max = Infinity) => mk((r) => { const u = 1 - r(), v = r(); return clamp(mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185 * v), min, max); }),
  /** com probabilidade p devolve valor (padrão true), senão outro (padrão false) */
  chance: (p, value = true, other = false) => mk((r, q) => r() < p ? resolve(value, r, q) : resolve(other, r, q)),
  /** subconjunto de elementos (entre min e max itens, sem repetir) */
  some: (list, min = 0, max = list.length) => mk((r) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, min + Math.floor(r() * (Math.min(max, a.length) - min + 1))); }),
  /** cor HSL sorteada: hue em graus, sat/light 0..1 (cada um número ou [min,max]) */
  color: (o = {}) => mk((r) => { const g = (v, d) => Array.isArray(v) ? v[0] + r() * (v[1] - v[0]) : v ?? d; const h = ((g(o.hue, [0, 360]) % 360) + 360) % 360, s = clamp(g(o.sat, [0.4, 0.8]), 0, 1), l = clamp(g(o.light, [0.3, 0.6]), 0, 1);
    const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); }),
  /** sempre o mesmo valor (útil em .with) */
  fixed: (v) => mk(() => v),
  /** derivado: V.from(p => p.largura * 2) (o mesmo que uma função simples) */
  from: (fn) => fn,
};
/** resolve um valor possível: V.*, função derivada (p, r) ou objeto com valores aninhados */
export function resolve(v, r, p) {
  if (typeof v === 'function') return v[MARK] ? v(r, p) : v(p, r);
  if (Array.isArray(v)) return v.map(x => resolve(x, r, p));
  if (v && typeof v === 'object' && v.constructor === Object) { const o = {}; for (const k of Object.keys(v)) o[k] = resolve(v[k], r, p); return o; }
  return v;
}
const seedOf = (s) => typeof s === 'string' ? hashStr(s) : s == null ? Math.floor(Math.random() * 2 ** 31) : s >>> 0;

export class Design {
  constructor(name, spec = {}) { this.name = name; this.spec = { params: {}, rules: [], tries: 40, ...spec }; }
  /** só os parâmetros de uma variação (seed = número ou texto; over = valores fixos) */
  sample(seed, over = {}) {
    const s0 = seedOf(seed), P = this.spec.params;
    for (let attempt = 0; attempt < this.spec.tries; attempt++) {
      const r = rng(s0 + attempt * 104729), p = {};
      // 1º valores sorteados, 2º derivados (funções simples), na ordem em que foram escritos
      for (const k of Object.keys(P)) if (k in over) p[k] = over[k]; else if (!(typeof P[k] === 'function' && !P[k][MARK])) p[k] = resolve(P[k], r, p);
      for (const k of Object.keys(P)) if (!(k in over) && typeof P[k] === 'function' && !P[k][MARK]) p[k] = P[k](p, r);
      let ok = true; for (const rule of this.spec.rules) { if (rule(p, r) === false) { ok = false; break; } }
      for (const k of Object.keys(over)) p[k] = over[k]; // valores pedidos explicitamente sempre vencem
      if (ok) { Object.defineProperty(p, 'seed', { value: s0, enumerable: false }); return p; }
    }
    throw new Error(`[Nexo] design "${this.name}": nenhuma variação passou nas regras em ${this.spec.tries} tentativas`);
  }
  /** banco de variações pré-geradas aos poucos (1 por fatia de tempo ociosa), sem travar o jogo:
   *  const banco = carDesign.pool(16, 'chuva', { optimize:'all' });  banco.ready (quantas já existem)  banco.pick() → Model com malha pronta
   *  use com spawn({ reuse:true }) para só clonar a malha. o.every = ms entre gerações (padrão 250). */
  pool(n = 8, seed = 1, over = {}, o = {}) {
    const items = [], s0 = seedOf(seed); let i = 0, rr = 0;
    const P = { items, get ready() { return items.length; }, get done() { return items.length >= n; },
      pick(k) { if (!items.length) { P.step(); } return items[k ?? (rr++ % items.length)]; },
      step: () => { if (i >= n) return null; const m = this.make(s0 + i++ * 7919, over); if (m && m.mesh) m._meshCache = m.mesh(); items.push(m); return m; } };
    const tick = () => { if (P.step() && i < n) setTimeout(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(tick, { timeout: 500 }) : tick()), o.every ?? 250); };
    if (o.idle !== false) setTimeout(tick, o.delay ?? 0);
    return P;
  }
  /** constrói uma variação: devolve o que build devolve (Shape/Model...), com .params e .seed */
  make(seed, over = {}) {
    const p = this.sample(seed, over), out = this.spec.build(p, rng(p.seed + 7));
    if (out && typeof out === 'object') { out.params = p; out.seed = p.seed; if (out.meta) out.meta.params = p; }
    return out;
  }
  /** n variações diferentes (seed inicial opcional) */
  many(n, seed = 1, over = {}) { const s0 = seedOf(seed), out = []; for (let i = 0; i < n; i++) out.push(this.make(s0 + i * 7919, over)); return out; }
  /** mesmo projeto com alguns parâmetros fixos ou trocados: .with({ style: 'sport', color: V.pick([...]) }) */
  with(params = {}) { return new Design(this.name, { ...this.spec, params: { ...this.spec.params, ...params } }); }
  /** acrescenta parâmetros, regras ou troca a construção */
  extend(o = {}) { return new Design(o.name || this.name, { ...this.spec, ...o, params: { ...this.spec.params, ...(o.params || {}) }, rules: [...this.spec.rules, ...(o.rules || [])], build: o.build || this.spec.build }); }
}
/** F.design(nome, { params, rules, build }) */
export const design = (name, spec) => new Design(name, spec);
