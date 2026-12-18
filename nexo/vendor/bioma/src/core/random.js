/**
 * PRNG determinístico (mulberry32) + utilitários.
 * Toda geração procedural deriva de uma semente inteira.
 */
export function createRandom(seed) {
  let a = seed >>> 0;
  if (a === 0) a = 0x9e3779b9;

  function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  const rng = {
    next,
    /** [min, max) */
    range(min, max) { return min + next() * (max - min); },
    /** [min, max] inteiro */
    int(min, max) { return Math.floor(min + next() * (max - min + 1)); },
    /** escolha ponderada: entries = [[valor, peso], ...] */
    weighted(entries) {
      let total = 0;
      for (const e of entries) total += e[1];
      let r = next() * total;
      for (const e of entries) {
        r -= e[1];
        if (r <= 0) return e[0];
      }
      return entries[entries.length - 1][0];
    },
    pick(arr) { return arr[Math.floor(next() * arr.length)]; },
    /** normal aproximada */
    gauss(mean = 0, std = 1) {
      const u = Math.max(1e-9, next());
      const v = next();
      return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    /** Booleano com probabilidade p */
    chance(p) { return next() < p; },
    /** novo gerador derivado (para ramos independentes) */
    fork(salt = 1) {
      return createRandom((Math.floor(next() * 0xffffffff) ^ Math.imul(seed, 2654435761) ^ salt) >>> 0);
    },
  };

  return rng;
}

/** hash simples de string/number para semente */
export function hashSeed(n) {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
