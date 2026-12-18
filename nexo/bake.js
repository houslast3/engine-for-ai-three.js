/*! Nexo · LUZ ASSADA (experimental, módulo isolado — pode ser removido sem afetar o resto da engine).
 *
 *  Ideia: o robô já sabe andar por todo o mapa. O bake usa a mesma grade navegável dele para calcular, ANTES do jogo,
 *  por célula do chão: sol/sobra, céu (ambiente), luzes estáticas (intensidade + cor), retorno da lanterna, reflexo
 *  (céu aberto + água) e brilho (energia de bloom das luzes/emissivos). Também guarda a lista de fontes de brilho
 *  (velas, braseiros, lanternas, essências) para o jogo desenhar halos aditivos já prontos.
 *
 *  O resultado vira um arquivo no projeto — "scripts/bake-luz.json" — e o jogo, ao abrir, carrega esse arquivo e aplica
 *  os valores de forma barata, SEM calcular luz em tempo real: no modo "leve" (padrão) as luzes point/spot PBR e o IBL
 *  global são desligados e entra o SOMBREAMENTO MÓVEL (montarLuzMateriais): cada material PBR vira um shader leve com
 *  ambiente + luar + luz assada das velas (por vértice ou mapa de mundo) + especular molhado + céu refletido + lanterna;
 *  água com ondas/fresnel e estrias de reflexo das velas; lote estático (juntarEstaticos) e halos em 1 draw call.
 *  Sombras e AO em tempo real desligam. Ambiente/névoa/exposição seguem o local com transição gradual (update).
 *
 *  Uso:
 *    const bt = await game.bakeLuz();                 // só calcula e devolve { dados, arquivo, celulas... } (use o robô/Studio para gravar)
 *    game.robo({ bake: true })                        // o robô assa a luz e devolve em r.bake (o Studio grava scripts/bake-luz.json)
 *    // no Studio: aba Robô → “assar luz (bake)” → ao rodar o robô o arquivo é gravado no projeto.
 *    // cena: "bake": false desliga; "bake": { "arquivo": "scripts/bake-luz.json" } escolhe o arquivo (padrão já é procurado sozinho).
 *
 *  Formato de cada amostra (compacto): [x, y, z, sol, ceu, luz, lanterna, reflexo, luzR, luzG, luzB, brilho] — 0..1
 *  (luzR/G/B = cor da luz local; brilho = energia de bloom local). brilhos: [[x,y,z, r,g,b, forca, pisca]].
 *  Para remover a experiência: apague este arquivo e as linhas marcadas com "bake" em nexo.js/robo.js/studio/web/app.js/ia.js.
 */
import { THREE, TSL, clamp01, smoothstep, warn } from './core.js';
import { Grid } from './robo.js';
import { espumaNo } from './agua.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ARQ_PADRAO = 'scripts/bake-luz.json';
const V3 = THREE.Vector3;
const r2 = v => Math.round(v * 100) / 100;
const r3 = v => Math.round(v * 1000) / 1000;
const pausa = () => new Promise(r => setTimeout(r, 0));

/** colisor que bloqueia luz (ignora gatilhos, corpos dinâmicos, personagens e colisores gigantes) */
function filtroLuz(game, ignorar) {
  return col => {
    if (!col || col.trigger || col.body || col.enabled === false) return false;
    if (ignorar && col.owner === ignorar) return false;
    if (col.owner && (col.owner.character || col.owner.ctrl)) return false;
    const b = col.obb ? col.obb.aabb : col.aabb; if (!b) return false;
    if ((b.max.x - b.min.x) > 140 && (b.max.z - b.min.z) > 140) return false;
    return true;
  };
}

/** lista de fontes de brilho da cena (luzes estáticas + materiais emissivos) para os halos de bloom assado */
function fontesBrilho(game) {
  const out = [], seen = new Set();
  const add = (x, y, z, r, g, b, forca, pisca) => {
    const k = Math.round(x * 2) + ',' + Math.round(y * 2) + ',' + Math.round(z * 2);
    if (seen.has(k)) return; seen.add(k);
    out.push([r2(x), r2(y), r2(z), r2(clamp01(r)), r2(clamp01(g)), r2(clamp01(b)), r2(forca), pisca | 0]);
  };
  for (const v of (game.lights && game.lights.virtual ? game.lights.virtual : [])) {
    if (!v || v.enabled === false || v.type === 'directional') continue;
    if (v.owner === game.player || (v.object && v.object === game.camera)) continue;
    const c = v.color || { r: 1, g: 1, b: 1 }, inten = v.intensity ?? 8;
    const forca = Math.max(0.26, Math.min(1.4, 0.26 + 0.55 * Math.sqrt(inten / 6)));
    add(v.position.x, v.position.y + 0.04, v.position.z, c.r, c.g, c.b, forca, v.flicker === 'fire' ? 2 : v.flicker === 'candle' ? 1 : 0);
  }
  // materiais emissivos (essências, lampião, velas acesas…) também geram brilho
  try {
    game.scene.traverse(o => {
      if (!o.isMesh || !o.material) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (!m.emissive || !(m.emissiveIntensity > 0.7)) continue;
        const c = m.emissive; if ((c.r + c.g + c.b) < 0.2) continue;
        if (m.name === 'lava' || m.name === 'neon' || m.name === 'screen') continue;
        const p = new V3(); o.getWorldPosition(p);
        add(p.x, p.y, p.z, c.r, c.g, c.b, Math.min(1.15, 0.3 + m.emissiveIntensity * 0.11), 0);
        break;
      }
    });
  } catch (e) { }
  if (out.length > 600) out.length = 600;
  return out;
}

/**
 * Calcula a luz assada do jogo (experimental). Usa a grade navegável do robô (ou constrói uma).
 * opções: { grid, D, area, raio, celula, maxAmostras, leve (padrão true), sombras, ao, ssr, progresso }
 */
export async function computeBake(game, o = {}) {
  const t0 = performance.now();
  if (!game || !game.physics) throw new Error('jogo não está pronto para assar a luz');
  atualizarLuzes(game);
  const prog = o.progresso || null;
  prog && prog({ etapa: 'assando luz: mapa', pct: 0 });
  let grid = o.grid, D = o.D, cs;
  if (grid) cs = grid.cs;
  else {
    const cel = o.celula ?? 1.5;
    grid = new Grid(game, { celula: cel, raio: o.raio ?? 70, area: o.area });
    await grid.build(p => prog && prog({ etapa: 'assando luz: mapa', pct: Math.round((p.pct || 0) * 0.3) }));
    cs = grid.cs;
  }
  if (!D) { const s = grid.nodeAt(game.player.position, 3, 3); D = s >= 0 ? grid.dijkstra(s) : null; }
  const nos = [];
  if (D) for (let n = 0; n < grid.y.length; n++) if (!isNaN(grid.y[n]) && grid.free[n] && isFinite(D.dist[n])) nos.push(n);
  if (!nos.length) throw new Error('nenhum lugar alcançável para assar a luz');

  // amostragem uniforme até o limite (mantém o arquivo e o tempo de cálculo sob controle)
  const max = Math.max(1, o.maxAmostras ?? 6000);
  const passo = nos.length > max ? nos.length / max : 1;
  const escolhidos = []; for (let i = 0; i < nos.length; i += passo) escolhidos.push(nos[Math.floor(i)]);

  const ph = game.physics, env = game.env;
  const solDir = (env && env.lightDir ? env.lightDir.clone() : new V3(0.3, 0.8, 0.2)).normalize();
  const filtro = filtroLuz(game);
  const dirsCeu = [[0, 1, 0], [0.62, 0.62, 0.48], [-0.62, 0.62, 0.48], [0.48, 0.62, -0.62], [-0.48, 0.62, 0.62]].map(a => new V3(...a).normalize());
  const dirsHor = []; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; dirsHor.push(new V3(Math.cos(a) * 0.92, 0.38, Math.sin(a) * 0.92).normalize()); }
  const dirsLan = []; for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; dirsLan.push(new V3(Math.cos(a) * 0.85, -0.35, Math.sin(a) * 0.85).normalize()); }
  const luzes = (game.lights && game.lights.virtual ? game.lights.virtual.slice() : [])
    .filter(v => v && v.type !== 'directional' && (v.distance ?? 0) > 0 && v.owner !== game.player && v.object !== game.camera);
  const aguas = (ph.waters || []).slice();
  const brilhos = fontesBrilho(game);

  const livre = (ori, dir, dist, ign) => { try { return !ph.raycast(ori, dir, dist, filtro); } catch (e) { return true; } };
  const dirTemp = new V3();
  const amostras = [];
  let med = { sol: 0, ceu: 0, luz: 0, lanterna: 0, reflexo: 0, brilho: 0 };
  let tProg = performance.now();
  for (let idx = 0; idx < escolhidos.length; idx++) {
    const p = grid.pos(escolhidos[idx]);
    const base = new V3(p.x, p.y + 0.35, p.z), peito = new V3(p.x, p.y + 0.95, p.z);
    // sol/sobra: 2 raios na direção da luz principal
    let sCnt = 0; if (livre(peito, solDir, 60)) sCnt++; if (livre(base, solDir, 60)) sCnt++;
    const sol = sCnt / 2;
    // céu (ambiente): 5 raios para cima/45°
    let cCnt = 0; for (const d of dirsCeu) if (livre(peito, d, 22)) cCnt++;
    const ceu = cCnt / dirsCeu.length;
    // horizonte aberto (para o reflexo do ambiente)
    let hCnt = 0; for (const d of dirsHor) if (livre(peito, d, 26)) hCnt++;
    const hor = hCnt / dirsHor.length;
    // luzes estáticas próximas (com oclusão aproximada) + cor da luz + brilho (bloom visível)
    let soma = 0, sr = 0, sg = 0, sb = 0, brl = 0;
    for (const l of luzes) {
      const d = l.position.distanceTo(peito);
      let vis = 1;
      if (d > 0.35) { dirTemp.subVectors(l.position, peito).normalize(); try { if (ph.raycast(peito, dirTemp, d - 0.25, filtro)) vis = 0.15; } catch (e) { } }
      if (d < l.distance) {
        const k = Math.pow(1 - d / l.distance, 2) * Math.min(1, (l.intensity ?? 8) / 8) * vis;
        if (k > 0.04) { soma += k; sr += k * l.color.r; sg += k * l.color.g; sb += k * l.color.b; }
      }
      if (d < 34) brl += Math.pow(1 - d / 34, 2) * Math.min(1.5, (l.intensity ?? 8) / 6) * vis;
    }
    const luz = clamp01(soma);
    let lr = 1, lg = 0.82, lb = 0.55; if (soma > 0.001) { lr = clamp01(sr / soma); lg = clamp01(sg / soma); lb = clamp01(sb / soma); }
    const brilho = clamp01(brl);
    // retorno da lanterna: 6 raios para baixo/volta (quanto de luz a lanterna reflete nesse ponto)
    let lf = 0; for (const d of dirsLan) { try { const hit = ph.raycast(peito, d, 7, filtro); if (hit) lf += Math.max(0, 1 - hit.distance / 7); } catch (e) { } }
    lf /= dirsLan.length;
    // água por perto (reflexo mais forte)
    let agua = false; for (const w of aguas) { if (peito.x > w.x0 - 6 && peito.x < w.x1 + 6 && peito.z > w.z0 - 6 && peito.z < w.z1 + 6) { agua = true; break; } }
    const reflexo = clamp01(0.45 * ceu + 0.40 * hor + (agua ? 0.30 : 0));
    const a = [r2(p.x), r2(p.y), r2(p.z), r2(sol), r2(ceu), r2(luz), r2(lf), r2(reflexo), r2(lr), r2(lg), r2(lb), r2(brilho)];
    amostras.push(a); med.sol += sol; med.ceu += ceu; med.luz += luz; med.lanterna += lf; med.reflexo += reflexo; med.brilho += brilho;
    if (idx % 48 === 0 && performance.now() - tProg > 24) { prog && prog({ etapa: 'assando luz', pct: 30 + Math.round(idx / escolhidos.length * 68) }); await pausa(); tProg = performance.now(); }
  }
  const n = amostras.length; for (const k of Object.keys(med)) med[k] = r2(med[k] / n);
  const leve = o.leve !== false;
  const opcoes = { leve, sombras: o.sombras ?? !leve, ao: o.ao ?? !leve, ssr: o.ssr ?? false, modo: leve ? 'assada' : 'tempo-real' };
  const hora = (game.spec && game.spec.environment && typeof game.spec.environment.time === 'number') ? game.spec.environment.time : null;
  const dados = { versao: 2, gerado: new Date().toISOString(), cena: (game.spec && game.spec.title) || '', hora, celula: +cs.toFixed(3), opcoes, medias: med, brilhos, amostras };
  const bytes = JSON.stringify(dados).length;
  prog && prog({ etapa: 'assando luz', pct: 100 });
  return { ok: true, arquivo: o.arquivo || ARQ_PADRAO, celulas: n, brilhos: brilhos.length, bytes, leve, opcoes, tempo_s: +((performance.now() - t0) / 1000).toFixed(2), medias: med, dados };
}

/** textura radial suave para os halos de bloom assado */
function texturaHalo(S = 64) {
  const d = new Uint8Array(S * S * 4), h = (S - 1) / 2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x - h, y - h) / h, a = r >= 1 ? 0 : Math.exp(-r * r * 4.2) * (1 - r), i = (y * S + x) * 4;
    d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t;
}

// ======================================================================================================================
//  LUZ ASSADA NOS MATERIAIS (modo leve)
//  As luzes point/spot PBR ficam desligadas; a luz delas é calculada UMA vez ao abrir o jogo e entra no shader como
//  emissive = albedo × luz (a mesma conta Lambert do three: irradiância × cor ÷ π), então a textura e a cor do
//  material continuam aparecendo (não vira tinta chapada).
//   A) malhas estáticas: luz por vértice (atributo "bakeLuz", com N·L e oclusão por raio) → volume e sombra de verdade;
//   B) grama, instâncias e personagens: mapa de luz em coordenadas de mundo (textura XZ, sem atributo).
//  A lanterna do jogador vira um termo barato no mesmo nó (cone + distância + N·L, sem sombra/especular).
// ======================================================================================================================

/** luzes fixas da cena (velas, braseiros, lampiões): tudo menos a lanterna do jogador e luzes presas à câmera */
function luzesFixas(game) {
  const fl = game.player && game.player.flash;
  return (game.lights && game.lights.virtual ? game.lights.virtual : []).filter(v => v && v !== fl && v.enabled !== false && v.type !== 'directional'
    && (v.distance ?? 0) > 0 && v.owner !== game.player && v.object !== game.camera);
}

/** irradiância difusa já dividida por π (Lambert do three) de uma luz virtual no ponto P com normal N (sem normal: média) */
function irradiancia(v, px, py, pz, nx, ny, nz, temN) {
  const dx = v.position.x - px, dy = v.position.y - py, dz = v.position.z - pz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz); if (d >= v.distance) return 0;
  const q = d / v.distance, jan = Math.max(0, 1 - q * q * q * q);
  let att = (v.intensity ?? 8) / Math.max(Math.pow(Math.max(d, 0.35), v.decay ?? 2), 0.01) * jan * jan;
  if (v.type === 'spot' && v.target) {
    const tx = v.target.x - v.position.x, ty = v.target.y - v.position.y, tz = v.target.z - v.position.z, tl = Math.hypot(tx, ty, tz) || 1;
    const cosA = -(dx * tx + dy * ty + dz * tz) / (Math.max(d, 1e-4) * tl), co = Math.cos(v.angle), ci = Math.cos(v.angle * (1 - (v.penumbra ?? 0)));
    att *= smoothstep(co, Math.max(ci, co + 1e-4), cosA);
  }
  const ndl = temN ? (nx * dx + ny * dy + nz * dz) / Math.max(d, 1e-4) : 0.55;
  // 10% de luz rebatida (GI barata): o lado de trás não fica preto
  return att * (Math.max(0, ndl) * 0.9 + 0.1) / Math.PI;
}

/** posição em dia das luzes presas a objetos (no carregamento o LightPool ainda não rodou) */
function atualizarLuzes(game) {
  for (const v of (game.lights && game.lights.virtual) || []) if (v.object && v.offset) { v.object.updateWorldMatrix(true, false); v.position.copy(v.offset).applyMatrix4(v.object.matrixWorld); }
}
/** pontos de luz "pura" (entidade light: ponto no ar, sem chama visível) — não ganham halo nem estria */
function pontosSoLuz(game) { return luzesFixas(game).filter(v => v.owner && v.owner.type === 'light').map(v => v.position); }

function donoEntidade(o) { while (o) { if (o.userData && o.userData.entity) return o.userData.entity; o = o.parent; } return null; }

/** material que recebe a luz assada: PBR/Lambert opaco, sem emissive próprio (chamas, essências e telas ficam como estão) */
function materialLuz(m) {
  if (!m || !(m.isMeshStandardNodeMaterial || m.isMeshPhysicalNodeMaterial || m.isMeshLambertNodeMaterial || m.isMeshPhongNodeMaterial)) return false;
  if (m.transparent || m.emissiveNode || (m.userData && m.userData.water) || m.name === 'water') return false;
  if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.05 && (m.emissiveIntensity ?? 1) > 0) return false;
  return true;
}

const TIPOS_SEM_LUZ = new Set(['effect', 'light', 'trigger', 'water']);

/** monta o SOMBREAMENTO MÓVEL: troca os materiais PBR por um shader leve (MeshBasicNodeMaterial com a iluminação feita à mão):
 *  ambiente hemisférico + luar + luz assada das velas (por vértice ou mapa de mundo) + lanterna + especular molhado
 *  (direção da luz dominante assada por vértice) + fresnel do céu + brilho das luzes em superfícies lisas.
 *  A água ganha ondas de chuva, fresnel e as estrias de reflexo das velas. Devolve o registro para desfazer. */
function montarLuzMateriais(g, B) {
  atualizarLuzes(g);
  const t0 = performance.now(), T = TSL, ph = g.physics, INV_PI = 1 / Math.PI, reais = luzesFixas(g);
  // chamas sem luz própria (velas do caminho, lampiões, essências) também iluminam em volta — assado, custo zero no jogo
  const chamas = [];
  for (const b of B.brilhos) {
    const p = new V3(b[0], b[1], b[2]);
    if (reais.some(v => v.position.distanceTo(p) < 1.2) || chamas.some(c => c.position.distanceTo(p) < 0.6)) continue;
    chamas.push({ type: 'point', position: p, color: new THREE.Color(b[3], b[4], b[5]), intensity: 0.5 + 1.1 * (b[6] ?? 0.5), distance: 4.5, decay: 2, semRaio: true });
  }
  const luzes = reais.concat(chamas.slice(0, 200));
  const R = { chamas: Math.min(200, chamas.length), trocas: [], novos: [], geos: [], atributos: [], uni: null, mapa: null, estrias: null, vertices: 0, raios: 0, malhasA: 0, malhasB: 0, materiais: 0, ms: 0 };
  const U = R.uni = {
    pisca: T.uniform(1), fI: T.uniform(0), fDist: T.uniform(30), fDecay: T.uniform(2),
    fPos: T.uniform(new V3(0, -999, 0)), fDir: T.uniform(new V3(0, 0, -1)), fCor: T.uniform(new THREE.Color(1, 1, 1)), fCos: T.uniform(new THREE.Vector2(0.8, 0.9)),
    ceu: T.uniform(new THREE.Color(0.1, 0.12, 0.2)), chao: T.uniform(new THREE.Color(0.04, 0.04, 0.05)),
    luaDir: T.uniform(new V3(0.3, 0.8, 0.2)), luaCor: T.uniform(new THREE.Color(0.3, 0.35, 0.5)), ceuRefl: T.uniform(new THREE.Color(0.05, 0.08, 0.12)),
    especK: T.uniform(1), reflK: T.uniform(1), ganho: T.uniform(1.15), ceuK: T.uniform(1),
  };

  // ---- mapa de luz em coordenadas de mundo (XZ), meia-precisão (filtrável no WebGL2), medido 0,4 m acima do chão
  let luzMapa = T.vec3(0, 0, 0), dirMapa = T.vec3(0, 1, 0);
  if (luzes.length) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const v of luzes) { x0 = Math.min(x0, v.position.x - v.distance); x1 = Math.max(x1, v.position.x + v.distance); z0 = Math.min(z0, v.position.z - v.distance); z1 = Math.max(z1, v.position.z + v.distance); }
    const W = x1 - x0, H = z1 - z0, S = Math.min(256, Math.max(32, Math.ceil(Math.max(W, H) / 0.45)));
    const data = new Uint16Array(S * S * 4), toH = THREE.DataUtils.toHalfFloat, one = toH(1), ddat = new Uint8Array(S * S * 4);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = x0 + (i + 0.5) / S * W, z = z0 + (j + 0.5) / S * H; let r = 0, gg = 0, b = 0, y = null, dx = 0, dy = 0, dz = 0;
      for (const v of luzes) {
        if (Math.abs(v.position.x - x) > v.distance || Math.abs(v.position.z - z) > v.distance) continue;
        if (y === null) { try { y = ph.groundAt(x, z); } catch (e) { } y = (typeof y === 'number' && isFinite(y) ? y : 0) + 0.1; }
        // chão (normal para cima): é o que mais aparece; objetos de pé usam o mesmo valor (aproximação)
        const e = irradiancia(v, x, y, z, 0, 1, 0, true); if (e <= 0) continue;
        r += e * v.color.r; gg += e * v.color.g; b += e * v.color.b;
        const lx = v.position.x - x, ly = v.position.y - y, lz = v.position.z - z, ll = Math.hypot(lx, ly, lz) || 1; dx += lx / ll * e; dy += ly / ll * e; dz += lz / ll * e;
      }
      const k = (j * S + i) * 4; data[k] = toH(r); data[k + 1] = toH(gg); data[k + 2] = toH(b); data[k + 3] = one;
      const dl = Math.hypot(dx, dy, dz); if (dl > 1e-6) { dx /= dl; dy /= dl; dz /= dl; } else { dx = 0; dy = 1; dz = 0; }
      ddat[k] = Math.round((dx * 0.5 + 0.5) * 255); ddat[k + 1] = Math.round((dy * 0.5 + 0.5) * 255); ddat[k + 2] = Math.round((dz * 0.5 + 0.5) * 255); ddat[k + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.generateMipmaps = false; tex.needsUpdate = true;
    const texD = new THREE.DataTexture(ddat, S, S, THREE.RGBAFormat);
    texD.magFilter = texD.minFilter = THREE.LinearFilter; texD.wrapS = texD.wrapT = THREE.ClampToEdgeWrapping; texD.generateMipmaps = false; texD.needsUpdate = true;
    R.mapa = { tex, texD, x0, z0, W, H, S };
    const P = T.positionWorld, uvM = T.vec2(P.x.sub(x0).div(W), P.z.sub(z0).div(H));
    luzMapa = T.texture(tex, uvM).rgb;
    dirMapa = T.normalize(T.texture(texD, uvM).rgb.mul(2).sub(1));
  }

  // ---- termos de luz compartilhados (nós TSL)
  const P = T.positionWorld, V = T.normalize(T.cameraPosition.sub(P));
  const normalDe = m => T.normalize(T.normalWorld).mul(m.side === THREE.DoubleSide ? T.faceDirection : 1);
  // lanterna: cone + distância (Lambert e especular, sem sombra)
  const fVec = U.fPos.sub(P), fD = T.max(T.length(fVec), 0.3), fL = fVec.div(fD);
  const fCone = T.smoothstep(U.fCos.x, U.fCos.y, T.dot(fL.negate(), U.fDir));
  const fQ = fD.div(U.fDist), fJan = T.saturate(T.float(1).sub(fQ.mul(fQ).mul(fQ).mul(fQ)));
  const fRad = T.vec3(U.fCor).mul(U.fI.div(T.pow(fD, U.fDecay)).mul(fJan.mul(fJan)).mul(fCone).mul(INV_PI));
  const blinn = (N, L, shin) => T.pow(T.max(T.dot(N, T.normalize(L.add(V))), 0), shin);
  // céu refletido: a própria textura equirretangular do céu (estrelas, lua, nuvens) na direção do reflexo — 1 leitura
  const texCeu = g.env && g.env.tex;
  const ceuNaDir = N => texCeu ? T.texture(texCeu, T.equirectUV(T.reflect(V.negate(), N))).rgb.mul(U.ceuK) : T.vec3(U.ceuRefl);

  const construir = (m, tipo) => {
    const b = new THREE.MeshBasicNodeMaterial();
    b.name = m.name; if (m.color) b.color.copy(m.color); b.map = m.map || null; b.alphaMap = m.alphaMap || null; b.side = m.side; b.alphaTest = m.alphaTest || 0;
    b.vertexColors = false; b.fog = m.fog !== false; b.transparent = false; b.opacity = 1; // cor por vértice entra só no albedo (não no reflexo)
    if (m.opacityNode) b.opacityNode = m.opacityNode; if (m.positionNode) b.positionNode = m.positionNode;
    b.userData = { ...(m.userData || {}), sombreamentoMovel: tipo };
    const N = normalDe(m), alb = T.vec4(m.colorNode ? m.colorNode : T.materialColor);
    const metal = Math.max(0, Math.min(1, m.metalness ?? 0));
    let rough = Math.max(0.02, Math.min(1, m.roughness ?? 0.8)); if ((m.clearcoat ?? 0) > 0) rough = Math.min(rough, (m.clearcoatRoughness ?? 0.1) + 0.12);
    const lisura = (1 - rough) * (1 - rough);
    // vegetação: as velas estão no chão — a copa recebe pouco da luz delas (senão as árvores ficam laranjas)
    const veg = ['leaves', 'foliage', 'leafCard', 'needleCard', 'fernCard', 'bark'].includes(m.name) ? 0.28 : 1;
    const assada = (tipo === 'A' ? T.attribute('bakeLuz', 'vec3') : luzMapa).mul(veg);
    const amb = T.mix(U.chao, U.ceu, N.y.mul(0.5).add(0.5));
    const lua = T.vec3(U.luaCor).mul(T.max(T.dot(N, U.luaDir), 0));
    const fDif = fRad.mul(T.max(T.dot(N, fL), 0).mul(0.9).add(0.1));
    const difusa = amb.add(lua).mul(INV_PI).add(assada.mul(U.pisca).mul(U.ganho)).add(fDif);
    const albRGB = m.vertexColors ? alb.rgb.mul(T.vertexColor().rgb) : alb.rgb;
    let rgb = albRGB.mul(difusa).mul(1 - metal * 0.75);
    if (lisura > 0.06) {
      // especular molhado (Blinn-Phong normalizado): luar, luz dominante das velas (assada por vértice) e lanterna
      const shin = 6 + 420 * lisura * lisura, norm = (shin + 8) / (8 * Math.PI);
      const ks = (0.04 + 0.6 * metal) * Math.min(1, lisura * 1.6) * norm;
      let spec = blinn(N, U.luaDir, shin).mul(T.vec3(U.luaCor).mul(INV_PI));
      const dirAssada = tipo === 'A' ? T.normalize(T.attribute('bakeDir', 'vec3')) : dirMapa;
      if (luzes.length) spec = spec.add(blinn(N, dirAssada, shin).mul(assada.mul(U.pisca).mul(U.ganho)));
      spec = spec.add(blinn(N, fL, shin).mul(fRad));
      const tinta = metal > 0.3 ? albRGB.mul(metal).add(1 - metal) : T.vec3(1, 1, 1);
      rgb = rgb.add(spec.mul(tinta).mul(ks).mul(U.especK));
      // reflexo: céu no ângulo rasante (fresnel) + brilho das luzes próximas espelhado nas superfícies lisas
      const fres = T.pow(T.float(1).sub(T.max(T.dot(N, V), 0)), 5);
      if (lisura > 0.2) rgb = rgb.add(ceuNaDir(N).mul(fres.mul(0.85).add(0.15 * lisura)).mul(lisura * (lisura > 0.8 ? 1.6 : 1)).mul(U.reflK));
      else rgb = rgb.add(T.vec3(U.ceuRefl).mul(fres).mul(lisura).mul(U.reflK));
      if (luzes.length && lisura > 0.25) rgb = rgb.add(luzMapa.mul(U.pisca).mul(0.1 * lisura * lisura).mul(U.reflK));
    }
    b.colorNode = T.vec4(rgb, alb.a);
    R.novos.push(b); R.materiais++;
    return b;
  };

  const construirPoca = (o) => {
    const gq = o.geometry.clone(); gq.computeBoundingBox(); const gb = gq.boundingBox, cx = (gb.min.x + gb.max.x) / 2, cz = (gb.min.z + gb.max.z) / 2, hx = Math.max(1e-3, (gb.max.x - gb.min.x) / 2), hz = Math.max(1e-3, (gb.max.z - gb.min.z) / 2), pa = gq.attributes.position, bd = new Float32Array(pa.count);
    for (let i = 0; i < pa.count; i++) bd[i] = Math.min(1, Math.hypot((pa.getX(i) - cx) / hx, (pa.getZ(i) - cz) / hz)); gq.setAttribute('borda', new THREE.BufferAttribute(bd, 1)); o.geometry = gq;
    const b = new THREE.MeshBasicNodeMaterial(); b.name = 'poca'; b.fog = true; b.transparent = true; b.depthWrite = false; b.userData = { sombreamentoMovel: 'poca', poca: true }; o.renderOrder = 1;
    const cel = P.xz.mul(2.2), id = T.floor(cel), f = T.fract(cel).sub(0.5), h = T.fract(T.sin(T.dot(id, T.vec2(12.9898, 78.233))).mul(43758.5453)), fase = T.fract(T.time.mul(0.85).add(h)), d = T.length(f);
    const anel = T.sin(d.sub(fase.mul(0.45)).mul(70)).mul(T.float(1).sub(fase)).mul(T.smoothstep(0.45, 0.0, d));
    const N = T.normalize(T.vec3(f.x.mul(anel).mul(0.35), 1, f.y.mul(anel).mul(0.35)));
    const fres = T.float(0.3).add(T.pow(T.float(1).sub(T.max(T.dot(N, V), 0)), 4).mul(0.7));
    let rgb = T.mix(U.chao, U.ceu, 0.8).mul(INV_PI).mul(0.02).add(luzMapa.mul(U.ganho).mul(0.015));
    rgb = rgb.add(ceuNaDir(N).mul(fres).mul(1.4));
    rgb = rgb.add(blinn(N, U.luaDir, 300).mul(T.vec3(U.luaCor)).mul(0.5));
    rgb = rgb.add(blinn(N, fL, 200).mul(fRad).mul(0.8));
    b.colorNode = T.vec4(rgb, T.smoothstep(1.0, 0.55, T.attribute('borda', 'float')).mul(0.95));
    R.novos.push(b); R.materiais++;
    return b;
  };

  const construirAgua = (m, temBorda) => {
    const b = new THREE.MeshBasicNodeMaterial(); b.name = 'water'; if (m.color) b.color.copy(m.color); b.fog = true; b.transparent = false; b.side = THREE.DoubleSide; // vista também de baixo (mergulho)
    b.userData = { ...(m.userData || {}), sombreamentoMovel: 'agua', water: true };
    const t = T.time, x = P.x, z = P.z;
    // ondas largas + garoa (anéis finos) → normal perturbada
    const nx = T.cos(x.mul(0.9).add(t.mul(0.8))).mul(0.045).add(T.cos(x.add(z).mul(2.3).add(t.mul(1.9))).mul(0.025)).add(T.sin(x.mul(9.1).sub(z.mul(3.3)).add(t.mul(7.0))).mul(0.012)).add(T.sin(x.mul(17.0).add(z.mul(11.0)).sub(t.mul(11.0))).mul(0.008));
    const nz = T.cos(z.mul(1.1).sub(t.mul(0.7))).mul(0.045).add(T.cos(x.sub(z).mul(2.7).sub(t.mul(2.2))).mul(0.025)).add(T.sin(z.mul(8.3).add(x.mul(2.9)).sub(t.mul(6.3))).mul(0.012)).add(T.sin(z.mul(15.0).sub(x.mul(13.0)).add(t.mul(10.0))).mul(0.008));
    const N = T.normalize(T.vec3(nx, 1, nz));
    const fres = T.float(0.03).add(T.pow(T.float(1).sub(T.max(T.dot(N, V), 0)), 5).mul(0.97));
    const amb = T.mix(U.chao, U.ceu, 0.8).mul(INV_PI);
    const fundo = T.materialColor.mul(amb.mul(0.9).add(luzMapa.mul(U.ganho).mul(0.5)));
    let rgb = T.mix(fundo, ceuNaDir(N), fres);
    const shin = 380, ks = (shin + 8) / (8 * Math.PI) * 0.05;
    rgb = rgb.add(blinn(N, U.luaDir, shin).mul(T.vec3(U.luaCor).mul(INV_PI)).mul(ks * 3));
    rgb = rgb.add(blinn(N, fL, 180).mul(fRad).mul(0.6));
    rgb = rgb.add(luzMapa.mul(U.pisca).mul(fres.mul(0.6).add(0.12)));
    // espuma da margem (malha orgânica tem o atributo 'borda'): clara pela lua/céu e pela luz assada das velas
    if (temBorda) { const f = espumaNo(T); rgb = T.mix(rgb, T.vec3(0.62, 0.68, 0.7).mul(amb.mul(2.2).add(luzMapa.mul(U.ganho).mul(0.8))), f); }
    // vista de baixo (mergulho): teto verde-azulado ondulando
    const ond = T.sin(x.mul(1.7).add(t.mul(1.1))).mul(T.sin(z.mul(1.3).sub(t.mul(0.9)))).mul(0.5).add(0.5);
    rgb = T.frontFacing.select(rgb, T.vec3(0.05, 0.16, 0.15).mul(ond.mul(0.6).add(0.5)));
    b.colorNode = T.vec4(rgb, 1);
    R.novos.push(b); R.materiais++;
    return b;
  };

  // ---- classifica as malhas: A (estática → luz por vértice) ou B (mapa de mundo); água à parte
  const A = [], Bm = [], aguas = [], pocas = [];
  g.scene.traverse(o => {
    if (!o.isMesh || !o.material || (o.name && o.name.startsWith('bake-')) || o.userData.sombreamentoMovel) return;
    const e = donoEntidade(o);
    if (e && e.type === 'water' && !Array.isArray(o.material)) { aguas.push(o); return; }
    if (o.userData && o.userData.water) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    if (!ms.some(materialLuz)) return;
    if (e && TIPOS_SEM_LUZ.has(e.type)) return;
    const gq = o.geometry, estatico = e && !e.character && !e.ctrl && !e.body && !o.isInstancedMesh && !o.isSkinnedMesh && o.name !== 'grama'
      && gq && gq.attributes.position && gq.attributes.normal && gq.attributes.position.count <= 150000;
    // malha grande com poucos vértices (piso, lajes, terreno): luz por pixel (mapa de mundo) em vez de por vértice
    let esparsa = false;
    if (estatico) { if (!gq.boundingSphere) gq.computeBoundingSphere(); o.updateWorldMatrix(true, false); const sc = o.matrixWorld.getMaxScaleOnAxis(), rr = gq.boundingSphere.radius * sc; esparsa = rr > 1.2 && (rr * rr) / gq.attributes.position.count > 0.05; }
    (estatico && !esparsa ? A : Bm).push({ o, e });
    // poça/espelho plano: material bem liso e malha quase plana
    const m0 = ms[0];
    if (estatico && m0 && (m0.roughness ?? 1) <= 0.1) { if (!gq.boundingBox) gq.computeBoundingBox(); const bx = gq.boundingBox.clone().applyMatrix4(o.matrixWorld); if (bx.max.y - bx.min.y < 0.08 && Math.min(bx.max.x - bx.min.x, bx.max.z - bx.min.z) > 0.3) pocas.push(o); }
  });

  const matsA = new Map(), matsB = new Map();
  const trocar = (o, mapa, tipo) => {
    const f = m => { if (!materialLuz(m)) return m; let c = mapa.get(m); if (!c) { c = construir(m, tipo); mapa.set(m, c); } return c; };
    const antes = o.material; o.material = Array.isArray(antes) ? antes.map(f) : f(antes); R.trocas.push({ o, antes });
  };
  for (const { o } of Bm) { trocar(o, matsB, 'B'); R.malhasB++; }
  for (const o of aguas) { const antes = o.material; o.material = construirAgua(antes, !!(o.geometry && o.geometry.getAttribute('borda'))); R.trocas.push({ o, antes }); }

  // A: luz por vértice (irradiância + direção da luz dominante, com oclusão por raio); geometria compartilhada é clonada
  const geoVista = new Set(), nm = new THREE.Matrix3(); let orcamento = 60000;
  for (const { o, e } of A) {
    o.updateWorldMatrix(true, false);
    let geo = o.geometry;
    if (geoVista.has(geo)) { const c = geo.clone(); R.geos.push({ o, antes: geo, clone: c }); o.geometry = geo = c; }
    else { geoVista.add(geo); R.atributos.push(geo); }
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const bs = geo.boundingSphere.clone().applyMatrix4(o.matrixWorld);
    const perto = luzes.filter(v => v.position.distanceTo(bs.center) < v.distance + bs.radius);
    const pos = geo.attributes.position, nor = geo.attributes.normal, n = pos.count, arr = new Float32Array(n * 3), dirs = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) dirs[i * 3 + 1] = 1;
    if (perto.length) {
      const el = o.matrixWorld.elements; nm.getNormalMatrix(o.matrixWorld); const ne = nm.elements;
      const comRaio = n <= 4000 && !(e && e.type === 'terrain'), filtro = comRaio ? filtroLuz(g, e) : null;
      const ori = new V3(), dir = new V3();
      for (let i = 0; i < n; i++) {
        const lx = pos.getX(i), ly = pos.getY(i), lz = pos.getZ(i);
        const px = el[0] * lx + el[4] * ly + el[8] * lz + el[12], py = el[1] * lx + el[5] * ly + el[9] * lz + el[13], pz = el[2] * lx + el[6] * ly + el[10] * lz + el[14];
        const ax = nor.getX(i), ay = nor.getY(i), az = nor.getZ(i);
        let nx = ne[0] * ax + ne[3] * ay + ne[6] * az, ny = ne[1] * ax + ne[4] * ay + ne[7] * az, nz = ne[2] * ax + ne[5] * ay + ne[8] * az;
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        let r = 0, gg = 0, b = 0, ddx = 0, ddy = 0, ddz = 0;
        for (const v of perto) {
          let ir = irradiancia(v, px, py, pz, nx, ny, nz, true); if (ir <= 0.002) continue;
          if (comRaio && orcamento > 0 && !v.semRaio) {
            orcamento--; R.raios++;
            ori.set(px + nx * 0.06, py + ny * 0.06, pz + nz * 0.06); dir.subVectors(v.position, ori); const dl = dir.length();
            if (dl > 0.5) { dir.divideScalar(dl); try { if (ph.raycast(ori, dir, dl - 0.35, filtro)) ir *= 0.12; } catch (er) { } }
          }
          r += ir * v.color.r; gg += ir * v.color.g; b += ir * v.color.b;
          const lx2 = v.position.x - px, ly2 = v.position.y - py, lz2 = v.position.z - pz, ll = Math.hypot(lx2, ly2, lz2) || 1;
          ddx += lx2 / ll * ir; ddy += ly2 / ll * ir; ddz += lz2 / ll * ir;
        }
        arr[i * 3] = r; arr[i * 3 + 1] = gg; arr[i * 3 + 2] = b;
        if (ddx || ddy || ddz) { dirs[i * 3] = ddx; dirs[i * 3 + 1] = ddy; dirs[i * 3 + 2] = ddz; }
      }
    }
    geo.setAttribute('bakeLuz', new THREE.BufferAttribute(arr, 3)); geo.setAttribute('bakeDir', new THREE.BufferAttribute(dirs, 3));
    R.vertices += n; R.malhasA++;
    trocar(o, matsA, 'A');
  }

  // ---- lote estático: junta o que não se mexe (por bloco de 32 m e material) — no celular o custo é de CPU por objeto
  // poças: espelho do céu (fresnel forte), anéis da garoa e borda que some no chão; o brilho das velas vem das estrias
  for (const o of pocas) { try { o.material = construirPoca(o); o.userData.keep = true; R.pocas = (R.pocas || 0) + 1; } catch (e) { warn('luz assada: poça: ' + (e.message || e)); } }
  try { R.juntos = juntarEstaticos(g); } catch (e) { warn('luz assada: juntar estáticos falhou: ' + (e.message || e)); }
  // ---- estrias de reflexo das velas na água (1 draw call): faixas que tremem sobre o lago, apontando para a câmera
  try { R.estrias = montarEstrias(g, B, aguas, pocas); } catch (e) { warn('luz assada: estrias de reflexo falharam: ' + (e.message || e)); }
  R.ms = Math.round(performance.now() - t0);
  return R;
}

/** textura da estria: gaussiana na largura, some nas pontas, com faixas (ondulação) ao longo do comprimento */
function texturaEstria(W = 32, H = 128) {
  const d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W - 0.5, v = (y + 0.5) / H, larg = Math.exp(-u * u * 38), ponta = Math.sin(Math.PI * v) ** 1.4;
    const ond = 0.55 + 0.45 * Math.sin(v * 46 + Math.sin(v * 13) * 2) ** 2, a = larg * ponta * ond, i = (y * W + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(Math.min(1, a) * 255);
  }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t;
}

function montarEstrias(g, B, aguas, pocas) {
  if ((!aguas.length && !pocas.length) || !B.brilhos.length) return null;
  const T = TSL, espelhos = [];
  // lago: máscara (raios para baixo na malha da água), para a estria só aparecer sobre a água
  for (const agua of aguas.slice(0, 2)) {
    agua.updateWorldMatrix(true, false);
    if (!agua.geometry.boundingBox) agua.geometry.computeBoundingBox();
    const bb = agua.geometry.boundingBox.clone().applyMatrix4(agua.matrixWorld), wy = bb.max.y, M = 72;
    const mask = new Uint8Array(M * M), rc = new THREE.Raycaster(), dn = new V3(0, -1, 0), o = new V3();
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      o.set(bb.min.x + (i + 0.5) / M * (bb.max.x - bb.min.x), wy + 5, bb.min.z + (j + 0.5) / M * (bb.max.z - bb.min.z)); rc.set(o, dn); rc.far = 10;
      if (rc.intersectObject(agua, false).length) mask[j * M + i] = 1;
    }
    espelhos.push({ y: wy, bb, lago: true, max: 9, dentro: (x, z) => { const i = Math.floor((x - bb.min.x) / (bb.max.x - bb.min.x) * M), j = Math.floor((z - bb.min.z) / (bb.max.z - bb.min.z) * M); return i >= 0 && j >= 0 && i < M && j < M && mask[j * M + i] === 1; } });
  }
  // poças: elipse da caixa da malha (forma orgânica, quase plana)
  for (const pc of pocas.slice(0, 48)) {
    pc.updateWorldMatrix(true, false); if (!pc.geometry.boundingBox) pc.geometry.computeBoundingBox();
    const bb = pc.geometry.boundingBox.clone().applyMatrix4(pc.matrixWorld), cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2, rx = (bb.max.x - bb.min.x) / 2 * 0.85, rz = (bb.max.z - bb.min.z) / 2 * 0.85;
    espelhos.push({ y: bb.max.y, bb, lago: false, max: Math.max(rx, rz) * 1.4, dentro: (x, z) => ((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2 < 1 });
  }
  // fontes: só chamas/emissivos (luz sem chama não tem o que refletir), juntando as que estão a menos de 0,5 m
  const ptsLuz = pontosSoLuz(g), fontes = [];
  for (const b of B.brilhos) {
    if (ptsLuz.some(p => Math.abs(p.x - b[0]) < 0.06 && Math.abs(p.z - b[2]) < 0.06 && Math.abs(p.y + 0.04 - b[1]) < 0.06)) continue;
    const f = fontes.find(o => Math.hypot(o[0] - b[0], o[1] - b[1], o[2] - b[2]) < 0.5); if (f) { if (b[6] > f[6]) f.splice(0, 8, ...b); continue; }
    fontes.push(b.slice());
  }
  // pares (fonte de brilho × espelho) perto o bastante para refletir
  const pares = [];
  for (const e of espelhos) {
    const m = e.lago ? 8 : 6, cx = (e.bb.min.x + e.bb.max.x) / 2, cz = (e.bb.min.z + e.bb.max.z) / 2;
    let lista = fontes.filter(b => b[1] > e.y + 0.05 && b[0] > e.bb.min.x - m && b[0] < e.bb.max.x + m && b[2] > e.bb.min.z - m && b[2] < e.bb.max.z + m);
    // poça pequena: só as 3 chamas mais próximas (muitas estrias somadas viravam um disco claro)
    if (!e.lago) lista = lista.sort((p, q) => Math.hypot(p[0] - cx, p[2] - cz) - Math.hypot(q[0] - cx, q[2] - cz)).slice(0, 3);
    for (const b of lista) pares.push({ b, e });
  }
  if (!pares.length) return null;
  pares.length = Math.min(pares.length, 160);
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  mat.fog = false;
  const tex = texturaEstria(), uvA = T.uv().add(T.vec2(0, T.time.mul(0.07).add(T.instanceIndex.toFloat().mul(0.37))));
  const brilhoAnim = T.float(0.75).add(T.sin(T.time.mul(5.3).add(T.instanceIndex.toFloat().mul(1.7))).mul(0.25));
  mat.colorNode = T.vec4(T.vec3(1, 1, 1).mul(brilhoAnim), T.texture(tex, T.uv()).a.mul(T.texture(tex, uvA).a.mul(0.5).add(0.5)));
  const mesh = new THREE.InstancedMesh(geo, mat, pares.length); mesh.name = 'bake-estrias'; mesh.frustumCulled = false; mesh.renderOrder = 3;
  const cor = new THREE.Color();
  for (let i = 0; i < pares.length; i++) { const b = pares[i].b; cor.setRGB(b[3], b[4], b[5]).multiplyScalar(Math.min(1, 0.3 + b[6] * 0.5) * (pares[i].e.lago ? 0.8 : 0.45)); mesh.setColorAt(i, cor); }
  g.scene.add(mesh);
  const C = new V3(), mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3(), eixo = new V3(0, 1, 0), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    mesh, fontes: pares,
    update(cam) {
      C.setFromMatrixPosition(cam.matrixWorld);
      for (let i = 0; i < pares.length; i++) {
        const { b, e } = pares[i], wy = e.y;
        if (C.y <= wy + 0.05) { mesh.setMatrixAt(i, zero); continue; }
        const my = 2 * wy - b[1], tt = (C.y - wy) / (C.y - my);
        const hx = C.x + (b[0] - C.x) * tt, hz = C.z + (b[2] - C.z) * tt, dx = hx - C.x, dz = hz - C.z, dist = Math.hypot(dx, dz) || 1;
        if (dist > 70 || !e.dentro(hx, hz)) { mesh.setMatrixAt(i, zero); continue; }
        const len = Math.min(e.max, 0.8 + dist * 0.14 + (b[1] - wy) * 0.5), larg = Math.min(e.lago ? 0.45 : 0.25, 0.05 + 0.06 * b[6] + dist * 0.002);
        const k = e.lago ? 0.32 : 0.1;
        p.set(hx - dx / dist * len * k, wy + 0.012, hz - dz / dist * len * k);
        q.setFromAxisAngle(eixo, Math.atan2(dx, dz)); s.set(larg, 1, len);
        mtx.compose(p, q, s); mesh.setMatrixAt(i, mtx);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() { g.scene.remove(mesh); geo.dispose(); mat.dispose(); tex.dispose(); },
  };
}

const TIPOS_JUNTAR = new Set(['shape', 'box', 'cylinder', 'sphere', 'cone', 'capsule', 'plane', 'torus', 'prefab', 'wall', 'walls', 'room', 'building', 'roof', 'stairs', 'slab', 'terrain']);
/** junta malhas estáticas de entidades sem script em poucas malhas grandes (bloco 32 m × material × atributos).
 *  As originais ficam invisíveis (o desfazer volta). Pula portas, personagens, corpos e instâncias; o "cull" por distância
 *  vira o descarte por bloco (campo de visão) + névoa. */
function juntarEstaticos(g, BLOCO = 32) {
  const grupos = new Map(), J = { malhas: [], originais: [], antes: 0, depois: 0 };
  for (const e of g.entities) {
    if (!e || !e.alive || !e.object || (!e.object.visible && !e.cull) || !TIPOS_JUNTAR.has(e.type) || (e.scripts && e.scripts.length) || e.body || e.ctrl || e.character) continue;
    let pula = false; e.object.traverse(o => { if (o.userData && (o.userData.door || o.userData.keep)) pula = true; }); if (pula) continue;
    e.object.updateWorldMatrix(true, true);
    e.object.traverse(o => {
      if (!o.isMesh || !o.visible || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || o.morphTargetInfluences || !o.geometry || !o.geometry.attributes.position) return;
      const m = o.material; if (m.transparent && m.blending === THREE.AdditiveBlending) return;
      const gq = o.geometry; if (!gq.boundingSphere) gq.computeBoundingSphere();
      const c = gq.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
      const sig = Object.keys(gq.attributes).sort().map(k => k + gq.attributes[k].itemSize).join(',');
      const chave = m.uuid + '|' + sig + '|' + (o.renderOrder || 0) + '|' + Math.floor(c.x / BLOCO) + ',' + Math.floor(c.z / BLOCO);
      (grupos.get(chave) || grupos.set(chave, []).get(chave)).push(o);
    });
  }
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    const indexado = lista.every(o => !!o.geometry.index);
    const geos = lista.map(o => { const gg = indexado ? o.geometry.clone() : (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()); gg.morphAttributes = {}; gg.clearGroups(); gg.applyMatrix4(o.matrixWorld); return gg; });
    let junto = null; try { junto = mergeGeometries(geos, false); } catch (er) { junto = null; }
    for (const gg of geos) gg.dispose();
    if (!junto) continue;
    junto.computeBoundingSphere(); junto.computeBoundingBox();
    const f = lista[0], mesh = new THREE.Mesh(junto, f.material); mesh.name = 'bake-junto'; mesh.renderOrder = f.renderOrder; mesh.userData.noCollide = true;
    g.scene.add(mesh); J.malhas.push(mesh); J.antes += lista.length; J.depois++;
    for (const o of lista) { o.visible = false; J.originais.push(o); }
  }
  return J;
}

/** halos de bloom assado em UMA malha: quads virados para a câmera no shader (no lugar de um sprite por halo) */
function montarHalos(g, B) {
  atualizarLuzes(g); const T = TSL, ptsLuz = pontosSoLuz(g), itens = [];
  for (const b of B.brilhos) {
    // luz sem chama visível (ponto no ar) não ganha halo: virava uma "bola" flutuando
    if (ptsLuz.some(p => Math.abs(p.x - b[0]) < 0.06 && Math.abs(p.z - b[2]) < 0.06 && Math.abs(p.y + 0.04 - b[1]) < 0.06)) continue;
    itens.push(b);
  }
  if (!itens.length) return null;
  const n = itens.length, pos = new Float32Array(n * 12), canto = new Float32Array(n * 8), cor = new Float32Array(n * 12), tam = new Float32Array(n * 4), fase = new Float32Array(n * 4), idx = [];
  const C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < n; i++) {
    const b = itens[i], f = b[6] ?? 0.5, s = 0.25 + f * 0.5, k = f * 0.7;
    for (let v = 0; v < 4; v++) {
      const j = i * 4 + v; pos.set([b[0], b[1], b[2]], j * 3); canto.set(C[v], j * 2); cor.set([b[3] * k, b[4] * k, b[5] * k], j * 3); tam[j] = s; fase[j] = i * 1.37 + (b[7] === 2 ? 100 : 0);
    }
    const a = i * 4; idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('canto', new THREE.BufferAttribute(canto, 2));
  geo.setAttribute('corH', new THREE.BufferAttribute(cor, 3)); geo.setAttribute('tam', new THREE.BufferAttribute(tam, 1)); geo.setAttribute('fase', new THREE.BufferAttribute(fase, 1));
  geo.setIndex(idx); geo.computeBoundingSphere();
  const U = { dir: T.uniform(new V3(1, 0, 0)), cima: T.uniform(new V3(0, 1, 0)), forca: T.uniform(1) };
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); mat.fog = false;
  const cn = T.attribute('canto', 'vec2'), tm = T.attribute('tam', 'float'), fs = T.attribute('fase', 'float');
  mat.positionNode = T.positionGeometry.add(U.dir.mul(cn.x.mul(tm))).add(U.cima.mul(cn.y.mul(tm)));
  const r = T.length(cn), a = T.exp(r.mul(r).mul(-4.2)).mul(T.saturate(T.float(1).sub(r)));
  const pisca = T.float(0.88).add(T.sin(T.time.mul(6.3).add(fs)).mul(0.08)).add(T.sin(T.time.mul(17.1).add(fs.mul(2.3))).mul(0.04));
  mat.colorNode = T.vec4(T.attribute('corH', 'vec3').mul(pisca).mul(U.forca), a);
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'bake-halos'; mesh.renderOrder = 4; mesh.frustumCulled = false;
  g.scene.add(mesh);
  const m4 = new THREE.Matrix4();
  return { mesh, n, U, update(cam) { const e = cam.matrixWorld.elements; U.dir.value.set(e[0], e[1], e[2]).normalize(); U.cima.value.set(e[4], e[5], e[6]).normalize(); },
    dispose() { g.scene.remove(mesh); geo.dispose(); mat.dispose(); } };
}

/** desfaz o sombreamento móvel (volta materiais e geometrias originais) */
function desfazerLuzMateriais(R) {
  for (const { o, antes } of R.trocas) o.material = antes;
  for (const c of R.novos) c.dispose();
  for (const { o, antes, clone } of R.geos) { o.geometry = antes; clone.dispose(); }
  for (const geo of R.atributos) { if (geo.attributes.bakeLuz) geo.deleteAttribute('bakeLuz'); if (geo.attributes.bakeDir) geo.deleteAttribute('bakeDir'); }
  if (R.mapa) { R.mapa.tex.dispose(); R.mapa.texD.dispose(); }
  if (R.estrias) R.estrias.dispose();
  if (R.juntos) { for (const m of R.juntos.malhas) { m.removeFromParent(); m.geometry.dispose(); } for (const o of R.juntos.originais) o.visible = true; }
}

/** instala o carregador/aplicador barato da luz assada em game.bake (e game.bakeLuz para calcular) */
export function installBake(game) {
  const B = game.bake = { ativo: false, leve: false, dados: null, arquivo: null, amostras: null, mapa: null, celula: 0, estado: null, opcoes: {}, horaOk: true, brilhos: [], refletivos: null, _semLuzes: false,
    /** procura e carrega o arquivo (padrão scripts/bake-luz.json; "bake": false na cena desliga) */
    async carregar(url) {
      const cfg = game.spec && game.spec.bake;
      if (cfg === false) return false;
      const alvo = url || (typeof cfg === 'string' ? cfg : (cfg && cfg.arquivo) || ARQ_PADRAO);
      if (B.ativo && B.arquivo === alvo) return true;
      try {
        const r = await fetch(alvo, { cache: 'no-store' });
        if (!r.ok) { if (cfg) warn('luz assada: arquivo "' + alvo + '" não encontrado (' + r.status + ')'); return false; }
        const d = await r.json(); return B.aplicar(d, alvo);
      } catch (e) { if (cfg) warn('luz assada: falhou ao carregar "' + alvo + '": ' + (e.message || e)); return false; }
    },
    /** aplica dados já em memória (objeto { celula, opcoes, amostras:[[x,y,z,sol,ceu,luz,lanterna,reflexo,lr,lg,lb,brilho],...], brilhos }) */
    aplicar(dados, arquivo) {
      if (!dados || !Array.isArray(dados.amostras) || !dados.amostras.length || !(dados.celula > 0)) return false;
      B.dados = dados; B.amostras = dados.amostras; B.celula = dados.celula; B.arquivo = arquivo || ARQ_PADRAO;
      B.opcoes = dados.opcoes || { leve: false };
      // modo leve (sombreamento móvel) só em aparelho fraco (qualidade 0, escolhida sozinha pelo autoQuality ou nas Opções).
      // PC/celular forte mantém a luz em tempo real, sombras, AO e pós. A cena pode forçar: "bake": { "leve": true | false | "auto" }.
      const cfgLeve = game.spec && game.spec.bake && typeof game.spec.bake === 'object' ? game.spec.bake.leve : undefined;
      const q = (game.settings && game.settings.quality) ?? 1;
      B.leve = !!B.opcoes.leve && (cfgLeve === true || (cfgLeve !== false && q <= 0));
      B.brilhos = Array.isArray(dados.brilhos) ? dados.brilhos : [];
      B.mapa = new Map();
      for (let i = 0; i < dados.amostras.length; i++) { const a = dados.amostras[i]; const k = Math.floor(a[0] / B.celula) + ',' + Math.floor(a[2] / B.celula); let l = B.mapa.get(k); if (!l) B.mapa.set(k, l = []); l.push(i); }
      // a hora do dia precisa bater com a do bake (o sol muda de direção); se mudar muito, não usa o fator do sol
      const env = game.env, hora = dados.hora;
      B.horaOk = !(typeof hora === 'number' && env && Math.abs(env.time - hora) > 1.5);
      B.estado = null; B._flashBase = undefined; B.ativo = true;
      try { B._montar(); } catch (e) { warn('luz assada: montagem visual falhou: ' + (e.message || e)); }
      return true;
    },
    /** cria o lightmap do chão, os halos de bloom e (modo leve) desliga as luzes PBR em tempo real */
    _montar() {
      const g = game, am = B.amostras;
      // limpa montagem anterior
      if (B.lightmap) { g.scene.remove(B.lightmap); B.lightmap.geometry.dispose(); B.lightmap.material.dispose(); B.lightmap = null; }
      if (B._halosObj) { B._halosObj.dispose(); B._halosObj = null; B.halos = null; }
      if (B.refletivos) { for (const m of B.refletivos) { m.envMap = null; m.envMapIntensity = 1; m.needsUpdate = true; } B.refletivos = null; }
      if (B.luzMateriais) { desfazerLuzMateriais(B.luzMateriais); B.luzMateriais = null; }

      // ---- halos de bloom assado: uma malha só, quads virados para a câmera no shader
      try { const H = montarHalos(g, B); if (H) { B.halos = H.mesh; B._halosObj = H; } } catch (e) { warn('luz assada: halos falharam: ' + (e.message || e)); }

      // ---- modo leve: luz assada substitui a luz em tempo real (sem point/spot PBR e sem IBL global)
      if (B.leve) {
        B._semLuzes = true;
        try { for (const l of [...g.lights.points, ...g.lights.spots]) l.visible = false; } catch (e) { }
        // IBL global desligado; só os materiais que refletem recebem o envMap (reflexo seletivo)
        try {
          const env = g.env; if (env) env._ibl = false;
          const envTex = g.scene.environment; if (envTex) {
            B._envTex = envTex; B._envInt = 1; g.scene.environment = null;
            const seen = new Set(), refl = [];
            g.scene.traverse(o => {
              if (!o.material) return;
              for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
                if (seen.has(m)) continue; seen.add(m);
                if ((m.isMeshStandardNodeMaterial || m.isMeshPhysicalNodeMaterial) && !['leaves', 'foliage', 'bark', 'grass', 'dirt', 'sand', 'snow'].includes(m.name) && (m.name === 'water' || m.name === 'stone' || m.name === 'marble' || (m.metalness ?? 0) >= 0.6)) { m.envMap = envTex; m.envMapIntensity = 1; m.needsUpdate = true; refl.push(m); }
              }
            });
            B.refletivos = refl;
          }
        } catch (e) { warn('luz assada: reflexo seletivo falhou: ' + (e.message || e)); }
        // luz das velas/braseiros assada nos materiais (por vértice + mapa de mundo) e lanterna barata no shader
        try { B.luzMateriais = montarLuzMateriais(g, B); } catch (e) { warn('luz assada: luz nos materiais falhou: ' + (e.message || e)); }
      } else { B._semLuzes = false; try { for (const l of [...g.lights.points, ...g.lights.spots]) l.visible = true; } catch (e) { } }
    },
    /** amostra interpolada (pondera as células vizinhas) — luz/cor/reflexo/sombra do local, em 3D (x,y,z) */
    amostrar(pos) {
      if (!B.ativo) return null;
      const cs = B.celula, ci = Math.floor(pos.x / cs), cj = Math.floor(pos.z / cs);
      let best = -1, bd = Infinity; const perto = [];
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const l = B.mapa.get((ci + di) + ',' + (cj + dj)); if (!l) continue;
        for (const i of l) {
          const a = B.amostras[i]; const dx = a[0] - pos.x, dz = a[2] - pos.z, dy = a[1] - pos.y; const d2 = dx * dx + dz * dz + dy * dy * 0.35;
          if (d2 < bd) { bd = d2; best = i; }
          if (d2 < cs * cs * 2.4) perto.push(a, d2);
        }
      }
      if (best < 0) return null;
      const acc = { sol: 0, ceu: 0, luz: 0, lanterna: 0, reflexo: 0, r: 0, g: 0, b: 0, brilho: 0 }; let wSum = 0;
      for (let i = 0; i < perto.length; i += 2) {
        const a = perto[i], w = 1 / (perto[i + 1] + cs * cs * 0.25); wSum += w;
        acc.sol += a[3] * w; acc.ceu += a[4] * w; acc.luz += a[5] * w; acc.lanterna += a[6] * w; acc.reflexo += a[7] * w;
        acc.r += (a[8] ?? 1) * w; acc.g += (a[9] ?? 0.82) * w; acc.b += (a[10] ?? 0.55) * w; acc.brilho += (a[11] ?? 0) * w;
      }
      for (const k in acc) acc[k] /= wSum;
      const b = B.amostras[best];
      return { ...acc, dist: Math.sqrt(bd), pos: [b[0], b[1], b[2]] };
    },
    /** aplica os fatores assados sobre ambiente/sol/reflexo/lanterna (chamado depois de env.update, ~12x/s) */
    update(rdt = 0.016) {
      if (!B.ativo) return;
      const g = game, pl = g.player, env = g.env; if (!pl || !env || !env.params) return;
      // ---- todo quadro: lanterna barata (uniforms do shader) e cintilar das velas na luz assada
      const LM = B.luzMateriais;
      if (LM && LM.uni) {
        const U = LM.uni, f = pl.flash, t = performance.now() / 1000;
        U.pisca.value = 1 + 0.035 * Math.sin(t * 7.1) + 0.025 * Math.sin(t * 12.7 + 1.3) + 0.015 * Math.sin(t * 23.3 + 0.4);
        if (f && f.enabled && f.intensity > 0) {
          U.fPos.value.copy(f.position); U.fDir.value.subVectors(f.target, f.position).normalize(); U.fCor.value.copy(f.color);
          U.fI.value = f.intensity; U.fDist.value = f.distance; U.fDecay.value = f.decay;
          U.fCos.value.set(Math.cos(f.angle), Math.max(Math.cos(f.angle * (1 - (f.penumbra ?? 0))), Math.cos(f.angle) + 1e-3));
        } else U.fI.value = 0;
        if (LM.estrias) LM.estrias.update(g.camera);
      }
      if (B._halosObj) B._halosObj.update(g.camera);
      B._acc = (B._acc || 0) + rdt; if (B._acc < 0.08) return; B._acc = 0;
      const p = pl.mode === 'orbit' ? pl.orbitTarget : pl.position;
      const a = B.amostrar(p); if (!a) { B.estado = null; return; }
      const E = B.estado || (B.estado = { sol: a.sol, ceu: a.ceu, luz: a.luz, lanterna: a.lanterna, reflexo: a.reflexo, r: a.r, g: a.g, b: a.b, brilho: a.brilho });
      // transição gradual: suaviza cada grandeza ao mudar de local (luz, cor, reflexo, sombra/sobra, brilho)
      const k = 0.15; for (const f of ['sol', 'ceu', 'luz', 'lanterna', 'reflexo', 'r', 'g', 'b', 'brilho']) E[f] += (a[f] - E[f]) * k;
      const P = env.params, ov = smoothstep(0.6, 1, env.o.clouds ?? 0.4), amb = (g.spec && g.spec.environment && g.spec.environment.ambient) ?? 1;
      const fl = pl.flash, lant = pl.flashOn || (fl && fl.enabled);
      // com a lanterna no shader (luzMateriais) não precisa compensar no ambiente
      const boost = (B._semLuzes && lant && !(LM && LM.uni)) ? 1.22 : 1;
      const cor = (B._tmpCor || (B._tmpCor = new THREE.Color())).setRGB(E.r, E.g, E.b);
      const kLuz = Math.min(1, E.luz * 1.3 + E.brilho * 0.25);
      if (B._semLuzes) {
        // ---- mapa de iluminação/cor por posição (3D): hemisférica (ambiente), luar (sol/sobra), exposição e névoa
        const baseHemi = P.hi * (1 + ov * 0.4) * amb;
        const hk = Math.max(0.60, Math.min(1.45, 0.66 + 0.42 * E.ceu + 0.55 * E.luz));
        env.hemi.intensity = baseHemi * hk * boost;
        if (!B._corAmb) B._corAmb = new THREE.Color(0.24, 0.30, 0.50);
        env.hemi.color.copy(P.hs).lerp(B._corAmb, 0.28).lerp(cor, Math.min(0.16, 0.14 * kLuz));
        env.hemi.groundColor.copy(P.hg).lerp(B._corAmb, 0.18).lerp(cor, Math.min(0.08, 0.07 * kLuz));
        const useMoon = env.elevation < -3;
        const baseSun = P.si * (1 - ov * 0.65) * ((g.spec && g.spec.environment && g.spec.environment.sunIntensity) ?? 1) * (useMoon ? 1 : smoothstep(-3, 2, env.elevation));
        // sombra assada: sol/sobra (E.sol) e céu aberto (E.ceu) escurecem ou clareiam o luar suavemente
        const kSol = B.horaOk ? Math.max(0.45, Math.min(1.25, 0.55 + 0.45 * E.sol + 0.20 * E.ceu)) : 1;
        if (env.sun) {
          env.sun.intensity = baseSun * kSol * boost * 1.15;
          env.sun.color.copy(P.sun).lerp(cor, Math.min(0.12, 0.10 * kLuz));
        }
        // exposição acompanha o local: mais claro/quente perto das velas, mais escuro/azul longe
        const exp0 = ((g.spec && g.spec.environment && g.spec.environment.exposure) ?? 1) * P.exp;
        g.renderer.toneMappingExposure = exp0 * Math.max(0.90, Math.min(1.04, 0.94 + 0.08 * E.luz + 0.02 * E.brilho));
        if (g.scene.fog && !g.scene.userData.submerso) {
          const fc = B._fogBase || (B._fogBase = g.scene.fog.color.clone());
          g.scene.fog.color.copy(fc).lerp(cor, Math.min(0.18, 0.15 * kLuz));
          g.scene.fog.density = (env.o.fog ?? g.scene.fog.density) * (1 + 0.25 * (1 - E.ceu));
        }
      } else {
        const baseHemi = P.hi * (1 + ov * 0.4) * amb;
        const hk = Math.max(0.38, Math.min(1.35, 0.42 + 0.62 * E.ceu + 0.50 * E.luz));
        env.hemi.intensity = baseHemi * hk * boost;
        env.hemi.color.copy(P.hs).lerp(cor, Math.min(0.35, 0.26 * E.luz + 0.05 * E.brilho));
        const useMoon = env.elevation < -3;
        const baseSun = P.si * (1 - ov * 0.65) * ((g.spec && g.spec.environment && g.spec.environment.sunIntensity) ?? 1) * (useMoon ? 1 : smoothstep(-3, 2, env.elevation));
        const kSol = B.horaOk ? Math.max(0.55, Math.min(1.15, 0.72 + 0.42 * E.sol)) : 1;
        if (env.sun) env.sun.intensity = baseSun * kSol * boost;
        const envI = env.o.envIntensity ?? 1;
        g.scene.environmentIntensity = P.env * envI * Math.max(0.60, Math.min(1.45, 0.62 + 0.28 * E.ceu + 0.45 * E.reflexo));
      }
      // ---- sombreamento móvel: ambiente, luar e céu refletido acompanham o ambiente (e a transição gradual do local)
      if (LM && LM.uni) {
        const U = LM.uni, h = env.hemi, hi = h.intensity;
        U.ceu.value.copy(h.color).multiplyScalar(hi); U.chao.value.copy(h.groundColor).multiplyScalar(hi);
        if (env.sun) { U.luaCor.value.copy(env.sun.color).multiplyScalar(env.sun.intensity); U.luaDir.value.copy(env.lightDir).normalize(); }
        const fogC = g.scene.fog ? g.scene.fog.color : h.color;
        U.ceuRefl.value.copy(h.color).multiplyScalar(hi * 0.55).add(B._tmpCor2 = (B._tmpCor2 || new THREE.Color()).copy(fogC).multiplyScalar(2.2));
        U.reflK.value = 0.55 + 0.6 * E.reflexo;
      }
      // ---- reflexo assado: modula o envMap dos materiais que refletem conforme o local (transição gradual via E.reflexo)
      if (B.refletivos && B.refletivos.length) {
        const ei = (B._envInt ?? 1) * Math.max(0.40, Math.min(1.55, 0.40 + 0.85 * E.reflexo));
        for (const m of B.refletivos) m.envMapIntensity = ei;
      }
      // ---- halos de bloom cintilam
      if (B._halosMats) { const t = performance.now() / 1000, op = 0.60 + 0.08 * Math.sin(t * 6.3) + 0.03 * Math.sin(t * 17.1); for (const m of B._halosMats) m.opacity = op; }
      // a lanterna devolve mais luz em lugares fechados/refletivos
      if (fl && fl.enabled) { if (B._flashBase === undefined) B._flashBase = fl.intensity; fl.intensity = B._flashBase * Math.max(0.80, Math.min(1.35, 0.82 + 0.50 * E.lanterna)); }
    },
    /** resumo curto para relatório/IA */
    resumo() { return B.ativo ? { arquivo: B.arquivo, celulas: B.amostras.length, celula_m: B.celula, leve: B.leve, opcoes: B.opcoes, medias: B.dados && B.dados.medias, brilhos: B.brilhos.length, luzTempoReal: !B._semLuzes, reflexivos: B.refletivos ? B.refletivos.length : 0, luzMateriais: B.luzMateriais ? { malhasVertice: B.luzMateriais.malhasA, materiaisMapa: B.luzMateriais.malhasB, materiais: B.luzMateriais.materiais, estrias: B.luzMateriais.estrias ? B.luzMateriais.estrias.fontes.length : 0, juntos: B.luzMateriais.juntos ? B.luzMateriais.juntos.antes + '→' + B.luzMateriais.juntos.depois : null, halos: B._halosObj ? B._halosObj.n : 0, chamas: B.luzMateriais.chamas, vertices: B.luzMateriais.vertices, raios: B.luzMateriais.raios, mapa: B.luzMateriais.mapa ? B.luzMateriais.mapa.S : 0, ms: B.luzMateriais.ms } : null } : null; },
  };
  game.bakeLuz = (o = {}) => computeBake(game, o);
  return B;
}
