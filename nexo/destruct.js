/*! Nexo · estruturas destrutíveis: prédios feitos de blocos que explodem em pedaços, abrem buracos em paredes e lajes,
 *  e desabam quando a base perde sustentação.
 *
 *  Tipo de cena "tower" (prédio de apartamentos andável):
 *    { "type":"tower", "id":"predio", "position":[0,0,0], "params": {
 *        floors:5, floorHeight:3.2, aptW:9.5, aptD:5.6, corridor:2.5,     // tamanho (andares 0..floors-1 + terraço)
 *        facade:'brick', color:'#8a6a5a', seed:1, furnish:true, lights:true,
 *        rubble:[3],                        // lance de escada do andar 3 para o 2 bloqueado por entulho (bomba abre)
 *        gates:[{ floor:2, key:'Chave do zelador' }],     // portão trancado na escada que desce do andar 2
 *        locked:{ '3A':'Chave 3A' },        // apartamentos trancados (andar + letra A B C D)
 *        mainDoor:{ locked:true, key:'Chave do portão' }, // porta da rua no térreo
 *        collapse:false } }
 *  Casca (prédio vizinho, só fachada + lajes, desaba): params { shell:true, floors:9, w:16, d:12, lit:0.3, collapse:true }
 *
 *  Explosões (game.explode, bombas, barris) quebram os blocos sozinhas, em todos os jogadores da sala.
 *  game.structures → [Structure] · s.blast(pos, raio, dano) · s.hit(collider, dano) · s.collapse(dir) · s.spots (pontos livres
 *  por andar/apartamento para itens e inimigos: { floor, apt, area, pos }) · s.levelY(andar) · s.floorAt(y)
 *  Eventos: 'blockBreak' { structure, block }, 'collapse' { structure, dir }, 'collapsed' { structure } */
/*  Desabamento (params de "tower"): collapse:true liga a queda quando a base perde sustentação (estruturais dos andares 0/1);
 *   weak (fração 0..1, padrão 0.2) e minGone (padrão 5) controlam a sensibilidade; dir = lado mais danificado.
 *   collapseMode:'topple' (padrão) tomba a estrutura inteira girando sobre a borda (com entulho no chão);
 *   collapseMode:'blast' = parede por parede: NUNCA gira a raiz — o estouro abre o lado atingido, uma onda de quebra corre
 *   pelas paredes (andar por andar), lajes/escada/telhado desabam de cima para baixo, cada bloco vira lascas + poeira +
 *   pedaços com física (até 44) e sons curtos; no fim ficam entulho, poeira e o evento 'collapsed' (mesmo de sempre). */
import { THREE, clamp, deg, rng } from './core.js';
import { material } from './materials.js';
import { registerObjectType } from './scene.js';
import { Entity } from './game.js';

const UNIT = new THREE.BoxGeometry(1, 1, 1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _q = new THREE.Quaternion();
// resistência por tipo de bloco (dano de explosão necessário); struct = sustenta o prédio
const HP = { wall: 90, ext: 120, slab: 110, stair: 160, glass: 4, rubble: 60, rail: 40, bar: 70, roof: 110, column: 170, partition: 45 };

export class Structure {
  constructor(game, spec) {
    const p = this.p = { floors: 5, floorHeight: 3.2, aptW: 9.5, aptD: 5.6, corridor: 2.5, facade: 'brick', seed: 1, furnish: true, lights: true, ...(spec.params || {}) };
    this.game = game; this.id = spec.id || 'estrutura'; this.root = new THREE.Group(); this.root.name = spec.name || this.id;
    this.blocks = []; this.mats = {}; this.meshes = {}; this.doors = []; this.lamps = []; this.furniture = []; this.spots = []; this.removed = []; this.debris = [];
    this.r = rng(p.seed ?? 1); this.FH = p.floorHeight; this.ST = 0.25; this.N = p.floors;
    if (p.shell) this._shell(); else this._tower();
    this._mesh();
  }
  // ---------------------------------------------------------------------------------------------- blocos
  mat(key) { if (this.mats[key]) return key; const p = this.p, def = {
      facade: [p.facade, { world: 'box', scale: 1, ...(p.color ? { color: p.color } : {}) }], plaster: ['plaster', { world: 'box' }], concrete: ['concrete', { world: 'box' }],
      parquet: ['parquet', { world: 'box' }], tiles: ['tiles', { world: 'box' }], terrazzo: ['terrazzo', { world: 'box' }], glass: ['glass', {}], iron: ['iron', { world: 'box' }],
      rubble: ['concrete', { world: 'box', color: '#8a857c' }], lit: ['emissive', { color: '#ffcf8a', emissive: '#ffb860', emissiveIntensity: 1.4 }], dark: ['glass', { color: '#1a222a', opacity: 0.55 }],
      bulb: ['emissive', { color: '#fff2d8', emissive: '#fff0d0', emissiveIntensity: 3 }], paint: ['paint', { world: 'box', color: '#cfc6b4' }] }[key] || [key, { world: 'box' }];
    this.mats[key] = material(def[0], def[1]); return key; }
  /** bloco em coordenadas locais (mínimo e máximo); fin = acabamento fino por cima (piso) */
  box(x0, y0, z0, x1, y1, z1, mat, kind = 'wall', o = {}) {
    if (x1 - x0 < 0.01 || y1 - y0 < 0.01 || z1 - z0 < 0.01) return null;
    const b = { i: this.blocks.length, x0, y0, z0, x1, y1, z1, m: this.mat(mat), kind, hp: o.hp ?? HP[kind] ?? 80, struct: o.struct ?? (kind === 'ext' || kind === 'slab' || kind === 'column'), floor: o.floor ?? Math.floor((y0 + 0.3) / this.FH), alive: true, collide: o.collide !== false, fin: null };
    this.blocks.push(b); if (o.fin) { b.fin = this.box(x0, y1, z0, x1, y1 + 0.03, z1, o.fin, 'fin', { collide: false, hp: 1e9 }); b.fin.parent = b; } return b;
  }
  /** parede de a até b (só eixo x ou z), com aberturas { t0, t1, type:'door'|'window'|'open'|'bars' }; peças de até "seg" m */
  wall(ax, az, bx, bz, y0, h, th, mat, kind, openings = [], o = {}) {
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az), L = alongX ? bx - ax : bz - az, sgn = Math.sign(L) || 1, len = Math.abs(L), seg = o.seg ?? 2.2;
    const put = (t0, t1, yA, yB, m, k, thick = th) => { if (t1 - t0 < 0.02) return; const a = Math.min(t0, t1), c = Math.max(t0, t1);
      if (alongX) this.box(ax + sgn * (sgn > 0 ? a : c), y0 + yA, az - thick / 2, ax + sgn * (sgn > 0 ? c : a), y0 + yB, az + thick / 2, m, k, { floor: o.floor });
      else this.box(ax - thick / 2, y0 + yA, az + sgn * (sgn > 0 ? a : c), ax + thick / 2, y0 + yB, az + sgn * (sgn > 0 ? c : a), m, k, { floor: o.floor }); };
    const ops = openings.slice().sort((a, b) => a.t0 - b.t0); let t = 0;
    const solid = (a, c) => { const n = Math.max(1, Math.round((c - a) / seg)); for (let i = 0; i < n; i++) put(a + (c - a) * i / n, a + (c - a) * (i + 1) / n, 0, h, mat, kind); };
    for (const op of ops) { const t0 = clamp(op.t0, 0, len), t1 = clamp(op.t1, 0, len); if (t0 > t) solid(t, t0);
      if (op.type === 'door') put(t0, t1, op.h ?? 2.15, h, mat, kind);
      else if (op.type === 'window' || op.type === 'bars') { const s = op.sill ?? 0.9, top = op.top ?? 2.2; put(t0, t1, 0, s, mat, kind); put(t0, t1, top, h, mat, kind); put(t0, t1, s, top, op.glass || 'glass', 'glass', 0.03);
        if (op.type === 'bars') for (let k = 0.12; k < t1 - t0 - 0.05; k += 0.16) put(t0 + k, t0 + k + 0.03, s, top, 'iron', 'bar', 0.05); }
      t = Math.max(t, t1); }
    if (t < len) solid(t, len);
  }
  /** janelas automáticas centradas em cada vão [a,b] de uma fachada */
  windowsIn(spans, w = 1.4, type = 'window', glass) { const out = []; for (const [a, b] of spans) { const L = b - a, n = L > 6.4 ? 2 : L > 1.8 ? 1 : 0; for (let i = 0; i < n; i++) { const c = a + L * (i + 0.5) / n; out.push({ t0: c - w / 2, t1: c + w / 2, type, glass: typeof glass === 'function' ? glass() : glass }); } } return out; }
  // ---------------------------------------------------------------------------------------------- prédio de apartamentos
  _tower() {
    const p = this.p, FH = this.FH, ST = this.ST, N = this.N, te = 0.3, ti = 0.2, tp = 0.12, cor = p.corridor / 2, D = p.corridor + 2 * p.aptD;
    const near = 1.3, far = 1.2, run = 0.3, steps = Math.round(FH / 0.2), fl = Math.ceil(steps / 2) * run, coreL = te + near + fl + far + 0.1;
    const L = 2 * p.aptW + coreL, x0 = -L / 2, x1 = L / 2, xc0 = x0 + 2 * p.aptW, xs0 = xc0 + 0.1 + near, xs1 = xs0 + fl, zc = 2.9, xA1 = x0 + p.aptW;
    const lane = k => (k % 2 ? [-zc + 0.1, -0.1] : [0.1, zc - 0.1]), topWest = k => k % 2 === 1;
    Object.assign(this, { L, D, x0, x1, xc0, xs0, xs1, zc, xA1, cor });
    this.size = [L, (N + 1) * FH, D];
    const aptName = (f, side, i) => `${f}${side < 0 ? (i ? 'B' : 'A') : (i ? 'D' : 'C')}`;
    for (let lv = 0; lv <= N; lv++) {
      const y = lv * FH, roof = lv === N, ground = lv === 0;
      // ---- laje do nível (com furo do lance de escada que chega a este nível)
      const hole = lv >= 1 ? [-zc + 0.1, zc - 0.1] : null, tile = 2.2; // poço da escada (os dois meios-lances)
      const finOf = (x, z) => roof ? null : Math.abs(z) < cor && x < xc0 ? 'tiles' : x >= xc0 && Math.abs(z) < zc ? null : ground ? 'terrazzo' : 'parquet';
      // grade da laje alinhada às paredes (corredor, núcleo, apartamentos): cada placa tem um acabamento só
      const brk = (a0, a1, extra) => { const v = new Set(); for (let q = a0; q < a1 - 1e-3; q += tile) v.add(+q.toFixed(3)); for (const e of extra) if (e > a0 + 0.05 && e < a1 - 0.05) v.add(+e.toFixed(3)); v.add(a1); return [...v].sort((m, n) => m - n); };
      const XS = brk(x0, x1, [xc0, xA1]), ZS = brk(-D / 2, D / 2, [-cor, cor, -zc, zc]);
      for (let ix = 0; ix < XS.length - 1; ix++) for (let iz = 0; iz < ZS.length - 1; iz++) {
        const xa = XS[ix], xb = XS[ix + 1], za = ZS[iz], zb = ZS[iz + 1];
        // recorta o furo da escada em sub-blocos
        const hx1 = x1 - 0.3; // o poço vai até o fundo: o patamar do meio precisa de pé-direito
        if (hole && xb > xs0 && xa < hx1 && zb > hole[0] && za < hole[1]) {
          const cutsX = [xa, Math.max(xa, xs0), Math.min(xb, hx1), xb], cutsZ = [za, Math.max(za, hole[0]), Math.min(zb, hole[1]), zb];
          for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { if (i === 1 && j === 1) continue; const a = cutsX[i], b = cutsX[i + 1], c = cutsZ[j], d = cutsZ[j + 1]; if (b - a > 0.01 && d - c > 0.01) this.box(a, y - ST, c, b, y, d, 'concrete', 'slab', { fin: finOf((a + b) / 2, (c + d) / 2), floor: lv }); }
        } else this.box(xa, y - ST, za, xb, y, zb, 'concrete', roof ? 'roof' : 'slab', { fin: finOf((xa + xb) / 2, (za + zb) / 2), floor: lv });
      }
      if (roof) {
        // terraço: platibanda e casinha da escada
        const h = 1.1; this.wall(x0, -D / 2, x1, -D / 2, y, h, te, 'facade', 'ext', [], { floor: lv }); this.wall(x0, D / 2, x1, D / 2, y, h, te, 'facade', 'ext', [], { floor: lv });
        this.wall(x0, -D / 2, x0, D / 2, y, h, te, 'facade', 'ext', [], { floor: lv }); this.wall(x1, -D / 2, x1, D / 2, y, h, te, 'facade', 'ext', [], { floor: lv });
        if (p.roofHut !== false) { const H = FH - ST; this.wall(xc0, -zc, xc0, zc, y, H, ti, 'facade', 'ext', [{ t0: zc - cor, t1: zc + cor, type: 'door' }], { floor: lv });
          this.wall(xc0, -zc, x1, -zc, y, H, ti, 'facade', 'ext', [], { floor: lv }); this.wall(xc0, zc, x1, zc, y, H, ti, 'facade', 'ext', [], { floor: lv });
          for (let x = xc0 - 0.1; x < x1; x += 2.2) this.box(x, y + H, -zc - 0.1, Math.min(x + 2.2, x1), y + H + ST, zc + 0.1, 'concrete', 'roof', { floor: lv });
          this.lamp(xc0 + 0.6, y + H - 0.2, 0, { intensity: 3, flicker: 'broken' }); }
        this.spot(lv, 'roof', 'roof', [x0 + 3, y, 0]); this.spot(lv, 'roof', 'roof', [x0 + 6, y, -4]); this.spot(lv, 'roof', 'roof', [x0 + 9, y, 4]); this.spot(lv, 'roof', 'roof', [xc0 - 3, y, -5]); this.spot(lv, 'roof', 'roof', [xc0 - 2, y, 5]);
        this._stairs(lv, lane, topWest, steps, run, y); break;
      }
      const H = FH - ST;
      // ---- fachadas
      const winType = ground ? 'bars' : 'window';
      const spansNS = [[te, p.aptW], [p.aptW, 2 * p.aptW], [2 * p.aptW, L - te]];
      this.wall(x0, -D / 2, x1, -D / 2, y, H, te, 'facade', 'ext', this.windowsIn(spansNS, 1.4, winType), { floor: lv });
      this.wall(x0, D / 2, x1, D / 2, y, H, te, 'facade', 'ext', this.windowsIn(spansNS, 1.4, winType), { floor: lv });
      const westOps = this.windowsIn([[te, D / 2 - cor - 0.4], [D / 2 + cor + 0.4, D - te]], 1.2, winType);
      if (ground) westOps.push({ t0: D / 2 - 0.8, t1: D / 2 + 0.8, type: 'door', h: 2.3 }); else westOps.push({ t0: D / 2 - 0.6, t1: D / 2 + 0.6, type: 'window' });
      this.wall(x0, -D / 2, x0, D / 2, y, H, te, 'facade', 'ext', westOps, { floor: lv });
      this.wall(x1, -D / 2, x1, D / 2, y, H, te, 'facade', 'ext', [...this.windowsIn([[te, D / 2 - zc - 0.2], [D / 2 + zc + 0.2, D - te]], 1.2, winType), { t0: D / 2 + 0.4, t1: D / 2 + 1.4, type: 'window', sill: 1.2 }], { floor: lv });
      // ---- núcleo da escada
      const gate = (p.gates || []).find(g => g.floor === lv);
      this.wall(xc0, -zc, xc0, zc, y, H, ti, 'plaster', 'wall', [{ t0: zc - cor, t1: zc + cor, type: 'door' }], { floor: lv });
      this.wall(xc0, -zc, x1, -zc, y, H, ti, 'plaster', 'wall', [], { floor: lv }); this.wall(xc0, zc, x1, zc, y, H, ti, 'plaster', 'wall', [], { floor: lv });
      this.box(xs0, y, -0.1, xs1, y + H, 0.1, 'plaster', 'wall', { floor: lv });
      this._stairs(lv, lane, topWest, steps, run, y);
      if (gate) { const za = 0.1, zb = zc - 0.1, xg = xs0 - 0.05; this.door({ x: xg, y, z: za + 0.02, w: zb - za - 0.04, axis: 'z', mat: 'iron', h: 2.2, locked: true, key: gate.key, name: 'Portão da escada', id: `${this.id}-portao-${lv}`, bars: true }); }
      this.lamp(xc0 + 0.7, y + H - 0.15, -1.8, { intensity: 3.5, flicker: this.r() < 0.5 ? 'broken' : null });
      this.spot(lv, 'escada', 'stairs', [xc0 + 0.8, y, 1.6]);
      if (ground) { this._lobby(y, H); continue; }
      // ---- corredor e apartamentos
      const doorX = [x0 + p.aptW * 0.5, x0 + p.aptW * 1.5].map(v => v - x0);
      for (const side of [-1, 1]) {
        this.wall(x0 + te / 2, side * cor, xc0, side * cor, y, H, ti, 'plaster', 'wall', doorX.map(t => ({ t0: t - 0.5, t1: t + 0.5, type: 'door' })), { floor: lv });
        this.wall(xA1, side * cor, xA1, side * D / 2, y, H, ti, 'plaster', 'wall', [], { floor: lv });
        for (let i = 0; i < 2; i++) {
          const name = aptName(lv, side, i), dx = x0 + doorX[i], locked = p.locked && p.locked[name];
          this.door({ x: dx - 0.5, y, z: side * cor, w: 1.0, axis: 'x', mat: 'wood', locked: !!locked, key: locked || '', name: 'Apto ' + name, id: `${this.id}-apto-${name}`, swing: -side });
          const ax0 = x0 + i * p.aptW + (i ? ti / 2 : te), ax1 = x0 + (i + 1) * p.aptW - (i ? 0 : ti / 2), az0 = side < 0 ? -D / 2 + te : cor + ti / 2, az1 = side < 0 ? -cor - ti / 2 : D / 2 - te;
          // divisória do quarto com passagem
          const px = (ax0 + ax1) / 2 + (i ? 1.2 : -1.2), farZ = side < 0 ? az0 : az1, nearZ = side < 0 ? az1 : az0;
          this.wall(px, farZ, px, nearZ + side * 1.3, y, H, tp, 'plaster', 'partition', [{ t0: 1.0, t1: 2.0, type: 'door' }], { floor: lv });
          this.apartment(name, lv, { x0: ax0, x1: ax1, z0: az0, z1: az1, px, side, i, y, ext: i === 1 ? { x0: xc0, x1: x1 - te, z0: side < 0 ? -D / 2 + te : zc + 0.1, z1: side < 0 ? -zc - 0.1 : D / 2 - te } : null });
        }
      }
      this.lamp(x0 + p.aptW * 0.5, y + H - 0.15, 0, { intensity: 4, flicker: this.r() < 0.4 ? 'broken' : null }); this.lamp(x0 + p.aptW * 1.5, y + H - 0.15, 0, { intensity: 4, flicker: this.r() < 0.6 ? 'broken' : null });
      for (const fx of [x0 + 2, x0 + p.aptW, xc0 - 1.5]) this.spot(lv, 'corredor', 'corridor', [fx, y, 0]);
    }
    // entulho em lances de escada
    // entulho no meio-lance de cima (patamar intermediário → andar k): só passa explodindo
    for (const k of p.rubble || []) { const za = 0.1, zb = zc - 0.1, yb = (k - 1) * FH; for (let i = 0; i < 9; i++) { const xa = xs0 + 0.4 + this.r() * (fl - 0.8), w = 0.5 + this.r() * 0.7, h = 0.5 + this.r() * 0.8, top = yb + FH / 2 + FH / 2 * (xs1 - xa) / fl;
      this.box(xa - w / 2, top - 0.2, za + this.r() * 0.4, xa + w / 2, top + h, zb - this.r() * 0.4, 'rubble', 'rubble', { floor: k }); } }
  }
  /** escada em U do andar k-1 ao k: meio-lance 1 (z<0) sobe para leste, patamar no fundo, meio-lance 2 (z>0) sobe para oeste.
   *  Todo andar chega e sai pelo lado oeste, junto da porta do corredor. Degraus são pisos finos (não blocos maciços). */
  _stairs(lv, lane, topWest, steps, run, y) {
    const k = lv; if (k < 1) return; const FH = this.FH, zc = this.zc, yb = (k - 1) * FH, rise = FH / steps, half = Math.ceil(steps / 2), xs0 = this.xs0, xs1 = this.xs1, T = 0.3;
    for (let i = 0; i < half; i++) { const top = yb + (i + 1) * rise, xa = xs0 + i * run; this.box(xa, top - T, -zc + 0.1, xa + run, top, -0.1, 'concrete', 'stair', { floor: k - 1 }); }
    const ym = yb + half * rise; this.box(xs1, ym - 0.22, -zc + 0.1, this.x1 - 0.3, ym, zc - 0.1, 'concrete', 'stair', { floor: k - 1 });
    for (let i = 0; i < steps - half; i++) { const top = ym + (i + 1) * rise, xb = xs1 - i * run; this.box(xb - run, top - T, 0.1, xb, top, zc - 0.1, 'concrete', 'stair', { floor: k - 1 }); }
    if (k === this.N) this.box(xs0 - 0.05, y, -zc + 0.1, xs0 + 0.05, y + 1.0, -0.1, 'iron', 'rail', { floor: k }); // terraço: guarda-corpo no poço
  }
  _lobby(y, H) {
    const p = this.p, x0 = this.x0, D = this.D;
    // portaria (guarita) com porta e balcão; colunas
    const bx1 = x0 + 4.2, bz0 = this.cor + 1.4;
    this.wall(x0 + 0.3, bz0, bx1, bz0, y, H, 0.15, 'plaster', 'partition', [{ t0: 2.4, t1: 3.3, type: 'door' }], { floor: 0 });
    this.wall(bx1, bz0, bx1, D / 2 - 0.3, y, H, 0.15, 'plaster', 'partition', [{ t0: 0.6, t1: 2.2, type: 'window', sill: 1.0 }], { floor: 0 });
    this.door({ x: x0 + 2.7, y, z: bz0, w: 0.9, axis: 'x', mat: 'wood', name: 'Portaria', id: `${this.id}-portaria`, swing: 1, locked: !!(p.booth && p.booth.key), key: (p.booth && p.booth.key) || '' });
    for (const cx of [x0 + 8, x0 + 13, x0 + 18]) for (const cz of [-3.2, 3.2]) this.box(cx - 0.25, y, cz - 0.25, cx + 0.25, y + H, cz + 0.25, 'concrete', 'column', { floor: 0 });
    const md = p.mainDoor || {}; this.door({ x: x0, y, z: -0.8, w: 1.6, axis: 'z', mat: 'iron', h: 2.3, locked: md.locked !== false, key: md.key || 'Chave do portão', name: 'Porta da rua', id: `${this.id}-rua`, bars: true });
    this.lamp(x0 + 6, y + H - 0.15, 0, { intensity: 4, flicker: 'broken' }); this.lamp(x0 + 15, y + H - 0.15, 0, { intensity: 4 });
    this.spot(0, 'portaria', 'booth', [x0 + 2.2, y, bz0 + 1.8]); for (const sx of [x0 + 7, x0 + 11, x0 + 16, this.xc0 - 2]) for (const sz of [-4.5, 0, 4.5]) this.spot(0, 'térreo', 'lobby', [sx, y, sz]);
    if (this.p.furnish) { this.furnish('counter', [x0 + 2.2, y, bz0 + 0.8], 0); this.furnish('officeChair', [x0 + 2.2, y, bz0 + 2.2], 180); this.furnish('sofa', [x0 + 10, y, -5.6], 0); this.furnish('plant', [x0 + 6.5, y, -5.8], 0); this.furnish('bench', [x0 + 15, y, 5.6], 180); }
  }
  apartment(name, lv, a) {
    const r = this.r, y = a.y, cx = (a.x0 + a.x1) / 2, far = a.side < 0 ? a.z0 + 0.7 : a.z1 - 0.7, near = a.side < 0 ? a.z1 - 0.8 : a.z0 + 0.8, mz = (far + near) / 2, face = a.side < 0 ? 0 : 180;
    const bedSide = a.i ? a.px + 1.4 : a.px - 1.4, liv = a.i ? (a.x0 + a.px) / 2 : (a.px + a.x1) / 2;
    if (this.p.furnish) {
      const F = (n, x, z, rot) => this.furnish(n, [x, y, z], rot);
      F('bed', bedSide, far + (a.side < 0 ? 0.5 : -0.5), face); F('wardrobe', a.i ? a.x1 - 0.5 : a.x0 + 0.5, mz, a.i ? -90 : 90);
      F('sofa', liv, far, face); F('table', liv + (a.i ? -1.2 : 1.2), mz, 0); if (r() < 0.7) F('tv', liv, near - (a.side < 0 ? 0.3 : -0.3), face + 180);
      F(r() < 0.5 ? 'fridge' : 'stove', a.i ? a.x0 + 0.5 : a.x1 - 0.5, near, a.i ? 90 : -90); if (r() < 0.6) F(r() < 0.5 ? 'bookshelf' : 'cabinet', a.i ? a.px - 0.4 : a.px + 0.4, near + (a.side < 0 ? -1.4 : 1.4), a.i ? -90 : 90);
      if (r() < 0.5) F('rug', liv, mz, r() * 90);
    }
    this.lamp(liv, y + this.FH - this.ST - 0.15, mz, { intensity: 3, flicker: r() < 0.35 ? 'broken' : null, off: r() < 0.35 });
    this.spot(lv, name, 'apt', [liv, y, mz]); this.spot(lv, name, 'apt', [bedSide, y, mz]); this.spot(lv, name, 'apt', [liv + (a.i ? -1.6 : 1.6), y, (mz + near) / 2]);
    if (a.ext) this.spot(lv, name, 'apt', [(a.ext.x0 + a.ext.x1) / 2, y, (a.ext.z0 + a.ext.z1) / 2]);
  }
  // ---------------------------------------------------------------------------------------------- casca (prédio vizinho)
  _shell() {
    const p = this.p, FH = this.FH, ST = this.ST, N = this.N, W = p.w ?? 16, D = p.d ?? 12, te = 0.3, lit = p.lit ?? 0.3, H = FH - ST;
    this.size = [W, N * FH + 1.2, D]; this.L = W; this.D = D; const x0 = -W / 2, x1 = W / 2, glass = () => this.r() < lit ? 'lit' : 'dark';
    for (let lv = 0; lv <= N; lv++) { const y = lv * FH;
      for (let x = x0; x < x1 - 1e-3; x += 4) for (let z = -D / 2; z < D / 2 - 1e-3; z += 4) this.box(x, y - ST, z, Math.min(x + 4, x1), y, Math.min(z + 4, D / 2), 'concrete', lv === N ? 'roof' : 'slab', { floor: lv });
      if (lv === N) { for (const [a, b, c, d] of [[x0, -D / 2, x1, -D / 2], [x0, D / 2, x1, D / 2], [x0, -D / 2, x0, D / 2], [x1, -D / 2, x1, D / 2]]) this.wall(a, b, c, d, y, 1.0, te, 'facade', 'ext', [], { floor: lv, seg: 3 }); break; }
      const ops = len => { const out = []; for (let t = 1.6; t < len - 1.4; t += 3.2) out.push({ t0: t - 0.7, t1: t + 0.7, type: 'window', glass: glass() }); return out; };
      this.wall(x0, -D / 2, x1, -D / 2, y, H, te, 'facade', 'ext', ops(W), { floor: lv, seg: 3 }); this.wall(x0, D / 2, x1, D / 2, y, H, te, 'facade', 'ext', ops(W), { floor: lv, seg: 3 });
      this.wall(x0, -D / 2, x0, D / 2, y, H, te, 'facade', 'ext', ops(D), { floor: lv, seg: 3 }); this.wall(x1, -D / 2, x1, D / 2, y, H, te, 'facade', 'ext', ops(D), { floor: lv, seg: 3 });
      this.box(-1, y, -1, 1, y + H, 1, 'concrete', 'column', { floor: lv });
    }
  }
  // ---------------------------------------------------------------------------------------------- portas, luzes, móveis, pontos
  door(o) { this.doors.push(o); }
  lamp(x, y, z, o = {}) { this.lamps.push({ x, y, z, ...o }); this.box(x - 0.12, y + 0.08, z - 0.12, x + 0.12, y + 0.14, z + 0.12, o.off ? 'paint' : 'bulb', 'fin', { collide: false, hp: 1e9 }); }
  furnish(prefab, pos, rot) { this.furniture.push({ prefab, pos, rot }); }
  spot(floor, apt, area, pos) { this.spots.push({ floor, apt, area, local: pos }); }
  levelY(f) { return this.root.position.y + f * this.FH; }
  floorAt(y) { return clamp(Math.floor((y - this.root.position.y + 0.5) / this.FH), 0, this.N); }
  // ---------------------------------------------------------------------------------------------- malhas instanciadas
  _mesh() {
    const by = {}; for (const b of this.blocks) (by[b.m] ||= []).push(b);
    for (const [k, list] of Object.entries(by)) { const im = new THREE.InstancedMesh(UNIT, this.mats[k], list.length); im.name = 'blocos-' + k;
      const tr = this.mats[k].transparent; im.castShadow = !tr && k !== 'bulb' && k !== 'lit'; im.receiveShadow = !tr; im.userData.noCollide = true;
      list.forEach((b, i) => { b.mesh = im; b.slot = i; im.setMatrixAt(i, this._matrix(b)); }); im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.computeBoundingBox && im.computeBoundingBox(); this.meshes[k] = im; this.root.add(im); }
  }
  _matrix(b) { return _m.compose(_v.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), _q.identity(), new THREE.Vector3(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0)).clone(); }
  /** depois de colocado na cena: colisores, portas, luzes, móveis e pontos em coordenadas de mundo */
  _place(e) {
    const g = this.game, root = this.root; this.entity = e; e.structure = this; root.updateMatrixWorld(true); const M = root.matrixWorld;
    for (const b of this.blocks) if (b.collide && b.kind !== 'fin') { const c = g.physics.addBox(M.clone().multiply(new THREE.Matrix4().makeTranslation((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2)), [b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0], e); c.block = b; c.structure = this; b.c = c; e.colliders.push(c); }
    for (const d of this.doors) this._door(d);
    if (this.p.lights !== false) for (const L of this.lamps) if (!L.off) e.lights.push(g.lights.add({ type: 'point', object: root, offset: [L.x, L.y - 0.1, L.z], color: L.color ?? 0xffd9a8, intensity: L.intensity ?? 4, distance: L.distance ?? 8, flicker: L.flicker || undefined, owner: e }));
    for (const f of this.furniture) { const fe = g.spawn({ type: 'prefab', params: { prefab: f.prefab, seed: Math.floor(this.r() * 999) }, position: _v.set(...f.pos).applyMatrix4(M).toArray(), rotation: [0, f.rot + this.rotY, 0], tags: ['movel'] }); if (fe) { fe.structure = this; this.furnitureE = (this.furnitureE || []).concat(fe); } }
    for (const s of this.spots) s.pos = new THREE.Vector3(...s.local).applyMatrix4(M).toArray();
    g.structures.push(this);
  }
  get rotY() { return this.root.rotation.y * 180 / Math.PI; }
  _door(d) {
    const g = this.game, hinge = new THREE.Group(), h = d.h ?? 2.1, w = d.w, mat = material(d.mat === 'iron' ? 'iron' : 'wood', d.mat === 'iron' ? {} : { color: '#7a5a3e' });
    const plank = new THREE.Mesh(UNIT, mat); plank.scale.set(w, h - 0.02, d.bars ? 0.05 : 0.045); plank.position.set(w / 2, h / 2, 0); plank.castShadow = true; plank.receiveShadow = true; hinge.add(plank);
    if (d.bars) { plank.scale.y = 0.12; plank.position.y = h - 0.08; const low = plank.clone(); low.position.y = 0.1; hinge.add(low); for (let x = 0.08; x < w - 0.04; x += 0.14) { const bar = new THREE.Mesh(UNIT, mat); bar.scale.set(0.03, h - 0.1, 0.03); bar.position.set(x, h / 2, 0); hinge.add(bar); } }
    else { const knob = new THREE.Mesh(UNIT, material('brass')); knob.scale.set(0.06, 0.06, 0.12); knob.position.set(w - 0.1, 1.0, 0); hinge.add(knob); }
    hinge.position.set(d.x, d.y + 0.01, d.z); if (d.axis === 'z') hinge.rotation.y = -Math.PI / 2;
    hinge.userData.door = { name: d.name, openAngle: deg(95) * (d.swing ?? 1), locked: d.locked, key: d.key, dir: 1, width: w };
    this.root.add(hinge); hinge.updateMatrixWorld(true);
    const de = new Entity(g, hinge, { id: d.id, name: d.name, type: 'door' }); de.colliders = g.physics.addObject(hinge, de, { auto: true }); de.addScript('Door', { locked: !!d.locked, key: d.key || '', label: 'Abrir' }); de.structure = this; g._addEntity(de);
    if (g.ready) for (const s of de.scripts) de._start(s); this.doorE = (this.doorE || []).concat(de);
  }
  // ---------------------------------------------------------------------------------------------- destruição
  /** dano em área: explosões chamam sozinhas (pos em mundo) */
  blast(pos, R = 5, dmg = 120, o = {}) {
    if (this.collapsed) return 0; const from = Array.isArray(pos) ? new THREE.Vector3(...pos) : new THREE.Vector3().copy(pos), P = this.root.worldToLocal(from.clone()); let n = 0;
    for (const b of this.blocks) { if (!b.alive || b.kind === 'fin') continue; const dx = Math.max(b.x0 - P.x, 0, P.x - b.x1), dy = Math.max(b.y0 - P.y, 0, P.y - b.y1), dz = Math.max(b.z0 - P.z, 0, P.z - b.z1), d = Math.hypot(dx, dy, dz);
      if (d > R) continue; const k = 1 - d / R; b.hp -= dmg * k * (b.kind === 'glass' ? 10 : 1); if (b.hp <= 0) { this.destroyBlock(b, from); n++; } }
    // portas e móveis próximos
    for (const de of this.doorE || []) if (de.alive && de.object.getWorldPosition(_v).distanceTo(from) < R * 0.6) { this.game.fx.burst('debris', _v.toArray(), { scale: 0.6 }); de.destroy(); }
    for (const fe of this.furnitureE || []) if (fe.alive && fe.object.getWorldPosition(_v).distanceTo(from) < R * 0.55) { this.game.fx.burst('debris', _v.toArray(), { scale: 0.5 }); fe.destroy(); }
    if (n && !o.noCheck) this._checkCollapse();
    return n;
  }
  /** dano direto num bloco (tiro/faca): só vidro e grades/entulho fracos quebram */
  hit(collider, dmg = 10, from) { const b = collider && collider.block; if (!b || !b.alive) return false; if (b.kind !== 'glass' && b.kind !== 'rail') return false; b.hp -= dmg; if (b.hp <= 0) { this.destroyBlock(b, from); return true; } return false; }
  destroyBlock(b, from, quiet = false) {
    if (!b.alive) return; b.alive = false; this.removed.push(b.i); const g = this.game;
    b.mesh.setMatrixAt(b.slot, ZERO); b.mesh.instanceMatrix.needsUpdate = true; if (b.fin) { b.fin.alive = false; b.fin.mesh.setMatrixAt(b.fin.slot, ZERO); b.fin.mesh.instanceMatrix.needsUpdate = true; }
    if (b.c) { g.physics.removeCollider(b.c); this.entity.colliders = this.entity.colliders.filter(c => c !== b.c); b.c = null; }
    if (quiet) return; const c = this.root.localToWorld(new THREE.Vector3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2));
    if (b.kind === 'glass') { g.audio.play('glass', { position: c, volume: 0.6 }); g.fx.burst('hit', c.toArray(), { scale: 1.2 }); }
    else { g.fx.burst('debris', c.toArray(), { scale: 0.8 }); if (this.debris.length < 26 && this.r() < 0.55) this._chunk(b, c, from); }
    g.emit('blockBreak', { structure: this, block: b });
  }
  _chunk(b, c, from, drop = false) { const g = this.game, s = [Math.min(0.6, (b.x1 - b.x0) * 0.5), Math.min(0.5, (b.y1 - b.y0) * 0.4), Math.min(0.6, (b.z1 - b.z0) * 0.5)].map(v => Math.max(0.12, v));
    const mt = b.m === 'facade' ? { preset: this.p.facade, ...(this.p.color ? { color: this.p.color } : {}) } : b.m === 'plaster' || b.m === 'paint' ? { preset: 'plaster', color: '#c9c0ae' } : 'concrete';
    const e = g.spawn({ type: 'box', params: { size: s }, material: mt, position: c.toArray(), physics: { mass: 3 + s[0] * s[1] * s[2] * 40, bounce: 0.15 } });
    if (!e) return; e.debris = true; this.debris.push(e); if (from || drop) g.after(0.05, () => { if (e.body) { const d = c.clone().sub(from || this.root.position).setY(drop ? 0.1 : 0.6); if (d.lengthSq() < 0.02) d.set(Math.random() - 0.5, 0.4, Math.random() - 0.5); d.normalize().multiplyScalar(drop ? 1.2 + Math.random() * 2.2 : 4 + Math.random() * 4); e.body.vel.copy(d); } });
    g.after(7, () => { this.debris = this.debris.filter(x => x !== e); if (e.alive) e.destroy(); }); }
  /** sustentação: se a base (andares 0 e 1) perdeu peças estruturais demais, o prédio cai para o lado mais danificado */
  _checkCollapse() {
    if (!this.p.collapse || this.collapsed || this._collapsing) return; let tot = 0, gone = 0; const cen = new THREE.Vector3();
    for (const b of this.blocks) { if (!b.struct || b.floor > 1 || b.kind === 'slab') continue; tot++; if (!b.alive) { gone++; cen.x += (b.x0 + b.x1) / 2; cen.z += (b.z0 + b.z1) / 2; } }
    if (gone < (this.p.minGone ?? 5) || gone / tot < (this.p.weak ?? 0.2)) return;
    cen.divideScalar(gone).setY(0); const dir = cen.lengthSq() > 0.01 ? cen.normalize() : new THREE.Vector3(1, 0, 0); dir.applyQuaternion(this.root.quaternion);
    this._collapsing = true; const blast = this.p.collapseMode === 'blast';
    if (!blast) { this.game.audio.play('collapse', { position: this.root.position, volume: 1 }); this.game.shake && this.game.shake(0.35); }
    this.game.after(blast ? 0.08 : 0.9, () => this.collapse(dir));
  }
  /** derruba o prédio na direção dir (vetor horizontal, mundo) */
  collapse(dir = new THREE.Vector3(1, 0, 0)) {
    if (this.collapsed) return; this.collapsed = true; const g = this.game, e = this.entity, root = this.root; dir = dir.clone().setY(0).normalize();
    for (const c of e.colliders) g.physics.removeCollider(c); e.colliders = []; for (const b of this.blocks) b.c = null;
    for (const L of e.lights || []) g.lights.remove(L); if (e.lights) e.lights.length = 0;
    for (const de of this.doorE || []) if (de.alive) de.destroy(); for (const fe of this.furnitureE || []) if (fe.alive) fe.destroy();
    if (this.p.collapseMode === 'blast') return this._blastCollapse(dir);
    const half = Math.abs(dir.x) > Math.abs(dir.z) ? this.size[0] / 2 : this.size[2] / 2, P = root.position.clone().addScaledVector(dir, half), axis = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const M0 = root.matrix.clone(); root.matrixAutoUpdate = false; let th = 0.015, w = 0.05, t = 0; const H = this.size[1];
    g.emit('collapse', { structure: this, dir }); g.fx.burst('explosion', P.toArray(), { scale: 1.2 });
    const dust = setInterval(() => { if (!this.collapsed) return; g.fx.burst('mist', root.position.clone().addScaledVector(dir, Math.random() * half * 2).setY(1).toArray(), { scale: 3 }); }, 160);
    const step = ({ dt }) => { t += dt; w += (0.9 + 2.6 * Math.sin(th)) * dt; th = Math.min(Math.PI / 2 - 0.05, th + w * dt); const sink = Math.min(H * 0.35, t * t * 1.2);
      root.matrix.copy(new THREE.Matrix4().makeTranslation(P.x, -sink, P.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, th)).multiply(new THREE.Matrix4().makeTranslation(-P.x, 0, -P.z)).multiply(M0)); root.matrixWorldNeedsUpdate = true;
      if (th >= Math.PI / 2 - 0.06 || t > 6) { g.off('update', step); clearInterval(dust); this._impact(P, dir, H); } };
    g.on('update', step);
  }
  /** desabamento "parede por parede" (collapseMode:'blast'): a raiz NUNCA gira. Um estouro abre o lado atingido, uma onda
   *  de quebra corre pelas paredes (andar por andar), lajes/escada/telhado desabam de cima para baixo e cada bloco deixa
   *  lascas, poeira, faíscas e pedaços com física. No fim: entulho, poeira, estrondo e 'collapsed'. */
  _blastCollapse(dir) {
    const g = this.game, root = this.root, rnd = this.r;
    root.updateMatrixWorld(true);
    const v = new THREE.Vector3(), W = (x, y, z) => root.localToWorld(v.set(x, y, z)).clone();
    const sz = this.size || [8, 6, 8], H = sz[1], mid = W(0, Math.min(2.2, H * 0.4), 0), base = [root.position.x, root.position.y, root.position.z];
    this._blastFrom = new THREE.Vector3(base[0], base[1] + 0.4, base[2]);
    // direção do golpe em coordenadas locais: a onda parte do lado atingido e varre a casa até o lado oposto
    const dl = dir.clone().applyQuaternion(root.quaternion.clone().invert()), walls = [], floors = [];
    let p0 = Infinity, p1 = -Infinity; const proj = b => ((b.x0 + b.x1) / 2) * dl.x + ((b.z0 + b.z1) / 2) * dl.z;
    for (const b of this.blocks) { if (!b.alive || b.kind === 'fin') continue; if (b.kind === 'slab' || b.kind === 'roof' || b.kind === 'stair') floors.push(b); else { walls.push(b); const p = proj(b); if (p < p0) p0 = p; if (p > p1) p1 = p; } }
    const span = Math.max(0.5, p1 - p0);
    g.emit('collapse', { structure: this, dir: dir.clone() });
    // estouro inicial: clarão, onda de choque, tremor e estrondo
    g.shake && g.shake(0.85); g.audio.play('explosion', { position: mid, volume: 1, pitch: 0.85 });
    g.fx.burst('flare', mid.toArray(), { scale: 0.75 }); g.fx.burst('debris', mid.toArray(), { scale: 1.5 });
    g.fx.custom({ burst: 1, position: [mid.x, base[1] + 0.25, mid.z], life: [0.42, 0.42], size: [0.8, 9 * Math.min(1.4, Math.max(sz[0], sz[2]) / 8), 0], colors: [[1.0, 0.82, 0.58, 0.32], [0.6, 0.45, 0.3, 0]], sprite: 'ring', additive: true });
    g.fx.custom({ burst: 12, position: mid.toArray(), life: [0.2, 0.5], size: [0.3, 1.1, 0], vel: [0, 0.8, 0], spread: 3.4, drag: 3.5, gravity: 1.0, sprite: 'smoke', additive: true,
      colors: [[2.6, 1.55, 0.58, 0.95], [1.8, 0.65, 0.12, 0.85], [0.6, 0.11, 0.025, 0.42], [0.03, 0.025, 0.025, 0]] });
    // nuvem de poeira/fumaça subindo do corpo da casa durante o desabamento (pulso a cada 90 ms, termina sozinha)
    let pulses = 0; const cloud = setInterval(() => {
      if (!this.collapsed || pulses++ > 15) { clearInterval(cloud); return; }
      const a = rnd() * Math.PI * 2, rr = rnd() * Math.max(sz[0], sz[2]) * 0.42, px = mid.x + Math.cos(a) * rr, pz = mid.z + Math.sin(a) * rr, py = base[1] + 0.4 + rnd() * H * 0.55;
      g.fx.custom({ burst: 2, position: [px, py, pz], life: [1.4, 3.0], size: [0.4, 2.0, 0], vel: [0, 0.7, 0], spread: 1.3, jitter: 0.5, drag: 1.3, wind: 0.7, rotate: 0.6, sprite: 'smoke',
        colors: [[0.08, 0.05, 0.032, 0.5], [0.022, 0.02, 0.02, 0.48], [0.016, 0.016, 0.018, 0.26], [0.018, 0.018, 0.022, 0]] });
    }, 90);
    // 1) paredes/colunas/vidros: onda do lado atingido para o oposto, andar de baixo antes do de cima
    for (const b of walls) {
      const c = W((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), f = (proj(b) - p0) / span;
      g.after(0.06 + f * 0.5 + (b.floor ?? 0) * 0.055 + rnd() * 0.07, () => this._blastBreak(b, dir, c, f * 0.5 + (b.kind === 'ext' ? 0.3 : 0) + rnd() * 0.2));
    }
    // 2) lajes, escada e telhado: desabam de cima para baixo depois que as paredes abriram
    const fTop = Math.max(H, 1), fBot = floors.length ? Math.min(...floors.map(b => b.y0)) : 0, fSpan = Math.max(1, fTop - fBot);
    for (const b of floors) {
      const c = W((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), hgt = clamp((b.y0 - fBot) / fSpan, 0, 1);
      g.after(0.66 + (1 - hgt) * 0.46 + rnd() * 0.1, () => this._blastBreak(b, dir, c, 0.75 + rnd() * 0.25, true));
    }
    // 3) desfecho: poeira final, segundo estrondo, blocos de entulho no lugar da casa e evento 'collapsed'
    g.after(1.28, () => {
      if (!this.collapsed) return;
      g.audio.play('collapse', { position: base, volume: 1 }); g.audio.play('explosion', { position: base, volume: 0.7, pitch: 1.15 }); g.shake && g.shake(0.6);
      g.fx.custom({ burst: 14, position: [base[0], base[1] + 1.2, base[2]], life: [1.6, 3.4], size: [0.6, 2.3, 0], vel: [0, 1.0, 0], spread: 2.6, shape: 'box', size3: [sz[0] * 0.7, 1.6, sz[2] * 0.7], jitter: 0.5, drag: 1.2, wind: 0.8, rotate: 0.6, sprite: 'smoke',
        colors: [[0.08, 0.05, 0.032, 0.5], [0.024, 0.022, 0.021, 0.46], [0.016, 0.016, 0.018, 0.25], [0.018, 0.018, 0.022, 0]] });
      g.fx.burst('debris', [base[0], base[1] + 0.6, base[2]], { scale: 1.35 });
      const yaw = Math.atan2(dir.x, dir.z) * 180 / Math.PI, fac = { preset: this.p.facade, ...(this.p.color ? { color: this.p.color } : {}) };
      for (let i = 0; i < 9; i++) { const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * Math.min(sz[0], sz[2]) * 0.5, bx = base[0] + Math.cos(a) * rr, bz = base[2] + Math.sin(a) * rr, bs = [1.2 + rnd() * 2.2, 0.45 + rnd() * 0.9, 1.2 + rnd() * 2.0];
        g.spawn({ type: 'box', params: { size: bs }, material: rnd() < 0.45 ? fac : rnd() < 0.5 ? 'concrete' : { preset: 'concrete', color: '#9a958c' }, position: [bx, base[1] + bs[1] * 0.32, bz], rotation: [(rnd() - 0.5) * 26, yaw + rnd() * 180, (rnd() - 0.5) * 26], tags: ['entulho'] }); }
      root.visible = false; g.emit('collapsed', { structure: this });
    });
  }
  /** quebra um bloco no desabamento: some, solta lascas/poeira/faíscas, som curto e (quase sempre) um pedaço com física */
  _blastBreak(b, dir, c, power = 0.5, floorBlock = false) {
    if (!b.alive) return; const g = this.game, rnd = this.r, s = clamp(power, 0.2, 1.2);
    this.destroyBlock(b, null, true);
    g.fx.custom({ burst: 5 + Math.round(s * 5 + (floorBlock ? 4 : 0)), position: c.toArray(), life: [0.5, 1.15], size: [0.075, 0.03], vel: [0, 1.6, 0], spread: 2.8 * s + 0.8, gravity: -9.8, drag: 0.25, bounce: true, collide: 0.3, sprite: 'square', rotate: 7, additive: false,
      colors: b.kind === 'glass' ? [[0.55, 0.7, 0.78, 0.9], [0.4, 0.55, 0.65, 0.7], [0.3, 0.4, 0.5, 0]] : [[0.3, 0.24, 0.18, 1], [0.2, 0.17, 0.14, 1], [0.16, 0.14, 0.12, 0.8]] });
    if (rnd() < 0.45 + s * 0.3) g.fx.custom({ burst: 1 + (floorBlock ? 1 : 0), position: c.toArray(), life: [0.9, 2.0], size: [0.3 + s * 0.22, 1.2 + s * 0.42, 0], vel: [0, 0.45, 0], spread: 0.7, jitter: 0.45, drag: 1.4, wind: 0.6, rotate: 0.5, sprite: 'smoke', additive: false,
      colors: [[0.07, 0.047, 0.03, 0.38], [0.026, 0.023, 0.021, 0.3], [0.018, 0.018, 0.02, 0]] });
    if (s > 0.42 && rnd() < 0.4) g.fx.custom({ burst: 5 + Math.round(s * 5), position: c.toArray(), life: [0.2, 0.55], size: [0.028, 0.01], vel: [0, 1.5, 0], spread: 4.5, gravity: -9.5, streak: 0.05, bounce: true, collide: 0.3, additive: true,
      colors: [[2.2, 1.15, 0.3, 1], [1.5, 0.38, 0.05, 0.8], [0.32, 0.045, 0.015, 0]] });
    if (b.kind === 'glass') g.audio.play('glass', { position: c, volume: 0.5 });
    else if (rnd() < 0.42) g.audio.play(b.m === 'facade' && (this.p.facade === 'brick' || this.p.facade === 'stone') ? 'thud' : 'break', { position: c, volume: 0.35 + s * 0.3, pitch: 0.7 + rnd() * 0.5 });
    // entulho com física: até 44 pedaços por casa, arremessados para fora do centro (ou caindo, no caso de lajes/telhado)
    if (this.debris.length < 44 && (floorBlock || rnd() < 0.78)) this._chunk(b, c, floorBlock ? null : this._blastFrom, floorBlock);
    g.emit('blockBreak', { structure: this, block: b });
  }
  _impact(P, dir, H) {
    const g = this.game; g.shake && g.shake(1); g.audio.play('explosion', { position: P, volume: 1 });
    for (let s = 2; s < H; s += 3) { const q = P.clone().addScaledVector(dir, s).setY(1.5); g.fx.burst('mist', q.toArray(), { scale: 4 }); if (s % 6 < 3) g.fx.burst('debris', q.toArray(), { scale: 2 });
      for (const o of g.structures) if (o !== this) o.blast(q.clone().setY(o.root.position.y + 2), 4.5, 400, { noCheck: false }), o.blast(q.clone().setY(o.root.position.y + 6), 4.5, 400); }
    this.root.visible = false;
    // entulho: blocos grandes estáticos ao longo da queda
    const yaw = Math.atan2(dir.x, dir.z) * 180 / Math.PI;
    for (let s = 1; s < H * 0.9; s += 2.6) { const q = P.clone().addScaledVector(dir, s + (Math.random() - 0.5)), side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar((Math.random() - 0.5) * this.size[2] * 0.6); q.add(side);
      const sz = [2 + Math.random() * 3, 0.6 + Math.random() * 1.4, 2 + Math.random() * 3]; g.spawn({ type: 'box', params: { size: sz }, material: Math.random() < 0.5 ? 'concrete' : { preset: this.p.facade, ...(this.p.color ? { color: this.p.color } : {}) }, position: [q.x, sz[1] / 2 - 0.3, q.z], rotation: [Math.random() * 14 - 7, yaw + Math.random() * 50, Math.random() * 14 - 7], tags: ['entulho'] }); }
    for (let i = 0; i < 14; i++) { const q = P.clone().addScaledVector(dir, Math.random() * H * 0.8); g.spawn({ type: 'box', params: { size: [0.5, 0.4, 0.6] }, material: 'concrete', position: [q.x, 3 + Math.random() * 4, q.z], physics: { mass: 8 } }); }
    g.emit('collapsed', { structure: this });
  }
  /** estado para quem entra depois na sala */
  snapshot() { return { removed: this.removed.slice(), collapsed: !!this.collapsed }; }
  restore(s) { if (!s) return; for (const i of s.removed || []) { const b = this.blocks[i]; if (b && b.alive) this.destroyBlock(b, null, true); } if (s.collapsed && !this.collapsed) { this.collapsed = true; this.root.visible = false; for (const c of this.entity.colliders) this.game.physics.removeCollider(c); this.entity.colliders = []; } }
}

export function installDestruct(game) {
  game.structures = [];
  game.on('explode', ev => { if (!ev || !ev.position) return; const R = (ev.radius ?? 6) * 0.75, dmg = ev.damage ?? 120; for (const s of [...game.structures]) s.blast(ev.position, R, dmg * 1.4); });
}

registerObjectType('tower', (game, s) => { const st = new Structure(game, s); return { object: st.root, collider: 'none', onSpawn: e => st._place(e) }; });
