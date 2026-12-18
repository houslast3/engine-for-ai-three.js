/*! Nexo · água de verdade (lagos, poças e o que há debaixo d'água)
 *
 *  { type:'water', params:{ size:[w,d], forma:'organico', profundidade: 3 } }
 *    profundidade (ou depth): metros de bacia escavada no terreno sob a água. Padrão: água orgânica → 6% do menor lado
 *    (0,6..3,5 m); retangular → 0 (espelho raso, como antes). A bacia tem rampa rasa na margem, borda que sobe 3 cm acima
 *    da superfície (a linha d'água nasce da interseção com o chão — nada de borda reta) e chão molhado em volta (margem: m).
 *    espuma:false desliga a espuma da margem.
 *  O jogador nada quando a água passa do peito (espaço sobe, agachar desce; em 1ª pessoa olhar para baixo andando mergulha).
 *  Câmera submersa → neblina turva verde-azulada, desfoque, som abafado (passa-baixa no master) e bolhas.
 *  Passos, braçadas e mergulhos fazem ondinhas na superfície. Poças (malhas finas e lisas no chão) refletem o mundo pelo
 *  mesmo refletor planar do lago (qualidade ≥ 1); no modo leve do celular o bake desenha o reflexo delas.
 *
 *  game.agua.em(x, z)       → a água naquele ponto { level, rho, fundo(x,z) } ou null
 *  game.agua.submerso       → câmera debaixo d'água?
 *  game.agua.ondinha(x, z, tamanho) → anel na superfície
 */
import { THREE, TSL, smoothstep as ss, lerp, clamp01 } from './core.js';

export const ehOrganica = p => !!(p.forma === 'organico' || p.forma === 'organic' || p.organico || p.organic || p.shape === 'organico');
// o mesmo contorno que organicWaterGeo (scene.js) usa: raio relativo por ângulo
export const raioOrganico = (a, seed = 1, irr = 0.16) => { const k = 0.9 + irr * (0.55 * Math.sin(3 * a + seed) + 0.3 * Math.sin(5 * a + seed * 1.7 + 2.1) + 0.15 * Math.sin(8 * a + 0.7)); return Math.max(0.55, Math.min(1, k)); };
export const profundidadeAgua = p => { const v = p.profundidade ?? p.depth; if (v != null) return Math.max(0, +v || 0); if (!ehOrganica(p)) return 0; const s = p.size || [40, 40]; return Math.max(0.6, Math.min(3.5, Math.min(s[0], s[1]) * 0.06)); };

/** forma da água em coordenadas do mundo → rho(x,z): 0 no centro, 1 na margem, >1 fora */
export function formaAgua(p, cx, cz, rotY = 0) {
  const s = p.size || [40, 40], hw = s[0] / 2, hd = s[1] / 2, c = Math.cos(-rotY), si = Math.sin(-rotY), org = ehOrganica(p), seed = p.seed ?? 1, irr = p.irregular ?? 0.16;
  return (x, z) => { const dx = x - cx, dz = z - cz, lx = dx * c - dz * si, lz = dx * si + dz * c, u = lx / hw, v = lz / hd;
    return org ? Math.hypot(u, v) / raioOrganico(Math.atan2(v, u), seed, irr) : Math.max(Math.abs(u), Math.abs(v)); };
}

/** águas fundas declaradas na cena (antes de o terreno nascer, para escavar a bacia) */
function aguasDaCena(spec) {
  const out = []; const walk = (objs) => { for (const o of objs || []) { if (o && o.type === 'water') { const p = o.params || {}, D = profundidadeAgua(p), pos = o.position || [0, 0, 0];
    if (D > 0) out.push({ level: pos[1] || 0, D, rho: formaAgua(p, pos[0] || 0, pos[2] || 0, ((o.rotation && o.rotation[1]) || 0) * Math.PI / 180), margem: p.margem ?? 1.6, menor: Math.min(...(p.size || [40, 40])) / 2 }); } } };
  walk(spec && spec.objects); return out;
}

/** perfil do fundo: rampa rasa na margem, fundo liso no meio */
const fundoDe = (a, r) => a.level - 0.06 - (a.D - 0.06) * (1 - ss(0.4, 0.96, r));

/** envolve a função de altura do terreno: escava as bacias e devolve também o quanto cada ponto está molhado (0..1) */
export function cavarTerreno(game, hf) {
  const L = aguasDaCena(game && game.spec); if (!L.length) return { hf, molhado: null };
  const h2 = (x, z) => { let h = hf(x, z);
    for (const a of L) { const r = a.rho(x, z); if (r > 1.3) continue; const lip = a.level + 0.03;
      h = r < 1 ? lerp(Math.min(h, fundoDe(a, r)), lip, ss(0.955, 1.0, r)) : lerp(lip, h, ss(1.0, 1.28, r)); }
    return h; };
  const molhado = (x, z) => { let w = 0; for (const a of L) { const r = a.rho(x, z), m = a.margem / Math.max(1, a.menor); if (r < 1 + m) w = Math.max(w, r < 1 ? 1 : 1 - ss(1.0, 1 + m, r)); } return w; };
  return { hf: h2, molhado, aguas: L };
}

/** nó TSL de espuma (0..1) para a malha de água com o atributo 'borda' (0 centro → 1 margem) */
export function espumaNo(T = TSL) {
  const b = T.attribute('borda', 'float'), pw = T.positionWorld, t = T.time;
  const lento = T.sin(pw.x.mul(1.3).add(t.mul(0.55))).mul(T.sin(pw.z.mul(1.1).sub(t.mul(0.45)))).mul(0.5).add(0.5);
  // a faixa "respira" como marola batendo na margem
  // (a terra corta a água por volta de 0,98: a espuma vive na faixa logo antes, ~1 m de largura)
  const bb = b.add(lento.mul(0.018)).add(T.sin(t.mul(0.9).add(pw.x.mul(0.35)).add(pw.z.mul(0.27))).mul(0.007));
  const faixa = T.smoothstep(0.925, 0.972, bb);
  // manchas de espuma rendada (duas grades de senos em ângulos diferentes)
  // coordenadas torcidas (domain warp) para a renda não parecer grade
  const qx = pw.x.add(T.sin(pw.z.mul(0.9).add(t.mul(0.3))).mul(0.9)).add(T.sin(pw.z.mul(2.7).sub(pw.x.mul(1.3))).mul(0.35)),
    qz = pw.z.add(T.sin(pw.x.mul(0.8).sub(t.mul(0.25))).mul(0.9)).add(T.sin(pw.x.mul(2.3).add(pw.z.mul(1.6))).mul(0.35));
  const r1 = T.sin(qx.mul(5.3).add(qz.mul(1.7)).add(t.mul(0.5))).mul(T.sin(qz.mul(4.6).sub(qx.mul(2.2)).sub(t.mul(0.4)))),
    r2 = T.sin(qx.mul(11.0).sub(qz.mul(7.4)).add(t.mul(1.1))).mul(T.sin(qz.mul(9.3).add(qx.mul(3.1)))).mul(0.5);
  const renda = T.smoothstep(0.05, 0.75, r1.add(r2.mul(0.6)));
  const linha = T.smoothstep(0.962, 0.978, bb); // fio contínuo colado na terra
  return T.clamp(faixa.mul(renda.mul(0.85).add(0.1)).add(linha.mul(0.55)), 0, 1);
}

/** aplica espuma ao material da água (PBR do PC) */
export function espumaNoMaterial(mesh) {
  const geo = mesh.geometry; if (!geo || !geo.getAttribute('borda')) return;
  let m = mesh.material; if (!m || m.userData._espuma) return; if (!m.userData._unico) { m = m.clone(); m.userData = { ...(mesh.material.userData || {}), _unico: true }; mesh.material = m; }
  const T = TSL, f = espumaNo(T), cor = T.vec3(0.62, 0.68, 0.7);
  // vista de baixo (mergulho): teto verde-azulado ondulando, sem o reflexo do mundo de cima nem luz de lanterna
  const pw = T.positionWorld, ond = T.sin(pw.x.mul(1.7).add(T.time.mul(1.1))).mul(T.sin(pw.z.mul(1.3).sub(T.time.mul(0.9)))).mul(0.5).add(0.5), baixo = T.vec3(0.08, 0.22, 0.2).mul(ond.mul(0.6).add(0.5));
  m.colorNode = T.frontFacing.select(T.mix(m.colorNode || T.materialColor, cor, f), T.vec3(0));
  // a espuma continua pegando um pouco do reflexo (céu/velas) — à noite não vira mancha preta
  const em = m.emissiveNode ? m.emissiveNode.mul(T.float(1).sub(f.mul(0.45))).add(f.mul(0.035)) : f.mul(0.035);
  m.emissiveNode = T.frontFacing.select(em, baixo); if (!m.emissive || m.emissive.getHex() === 0) m.emissive = new THREE.Color(1, 1, 1);
  m.roughnessNode = T.mix(m.roughnessNode || T.materialRoughness, T.float(0.9), f);
  if (m.transparent) m.opacityNode = T.mix(m.opacityNode || T.materialOpacity, T.float(1), f); // espuma é opaca
  m.side = THREE.DoubleSide; m.userData._espuma = true; m.needsUpdate = true;
}

export class Agua {
  constructor(game) { this.game = game; if (game.fx) game.fx.waters = game.physics.waters; this.submerso = false; this._ondas = []; this._fogSalvo = null; this.ativa = true; this.pocas = 0;
    game.cameraFx.push((dt, before) => { if (before) this._camera(); });
    game.updaters.push(dt => this._update(dt)); }
  /** água no ponto (só a área de dentro do contorno) */
  em(x, z) { for (const w of this.game.physics.waters || []) { if (x < w.x0 || x > w.x1 || z < w.z0 || z > w.z1) continue; if (!w.rho || w.rho(x, z) < 1) return w; } return null; }
  /** anel na superfície (reaproveita um conjunto de 12 malhas) */
  ondinha(x, z, tam = 1) { const w = this.em(x, z); if (!w) return; const g = this.game;
    if (!this._geo) { this._geo = new THREE.RingGeometry(0.82, 1, 40, 1); this._geo.rotateX(-Math.PI / 2);
      for (let i = 0; i < 12; i++) { const m = new THREE.MeshBasicNodeMaterial({ color: 0x6f8088, transparent: true, opacity: 0, depthWrite: false }); m.userData.noGBuffer = true;
        const o = new THREE.Mesh(this._geo, m); o.name = 'agua-ondinha'; o.visible = false; o.renderOrder = 2; o.userData.noCollide = true; o.userData.semBake = true; o.frustumCulled = false; g.scene.add(o); this._ondas.push({ o, t: 1, vida: 1, tam: 1 }); } }
    let best = this._ondas[0]; for (const q of this._ondas) if (q.t >= q.vida) { best = q; break; } else if (q.t / q.vida > best.t / best.vida) best = q;
    best.t = 0; best.vida = 1.1 + tam * 0.5; best.tam = tam; best.o.position.set(x, w.level + 0.015, z); best.o.visible = true; }
  _update(dt) {
    for (const q of this._ondas) { if (!q.o.visible) continue; q.t += dt; const k = q.t / q.vida; if (k >= 1) { q.o.visible = false; continue; }
      const s = (0.12 + Math.sqrt(k) * 0.9) * q.tam, cd = q.o.position.distanceTo(this.game.camera.position); // colado no olho o anel vira uma faixa: some
      q.o.scale.set(s, 1, s); q.o.material.opacity = 0.3 * (1 - k) * (1 - k) * clamp01((cd - s * 0.9 - 0.4) / 1.2); }
  }
  /** câmera debaixo d'água: neblina turva, véu verde-azulado com desfoque, som abafado e bolhas */
  _camera() {
    const g = this.game, c = g.camera.position, w = this.ativa ? this.em(c.x, c.z) : null, sub = !!w && c.y < w.level - 0.02;
    if (sub !== this.submerso) this._trocar(sub, w);
    if (sub && g.scene.fog) { const noite = g.env ? (g.env.night ?? 0) : 0, k = 1 - noite * 0.5, prof = clamp01((w.level - c.y) / 4);
      g.scene.fog.color.setRGB(0.020 * k + 0.004, 0.075 * k + 0.012, 0.072 * k + 0.014).multiplyScalar(1 - prof * 0.45);
      g.scene.fog.density = 0.17 + prof * 0.12; }
  }
  _trocar(sub, w) {
    const g = this.game; this.submerso = sub; g.scene.userData.submerso = sub; if (g.fx) { g.fx.submerso = sub; g.fx.waters = g.physics.waters; }
    if (sub) { if (g.scene.fog) this._fogSalvo = { c: g.scene.fog.color.clone(), d: g.scene.fog.density }; }
    else if (this._fogSalvo && g.scene.fog) { g.scene.fog.color.copy(this._fogSalvo.c); g.scene.fog.density = this._fogSalvo.d; this._fogSalvo = null; if (g.env && g.env.update) try { g.env.update(0, true); } catch (e) { } }
    // véu: desfoque só onde a GPU aguenta (no celular fica só a cor, mais densa)
    if (!this._veu) { const d = this._veu = document.createElement('div'), q = (g.settings && g.settings.quality) ?? 1;
      // logo depois do canvas e sem z-index: fica por cima do jogo e por baixo do HUD (que vem depois no DOM)
      d.style.cssText = 'position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .25s;' + (q >= 1 ? 'background:radial-gradient(ellipse at 50% 35%,rgba(30,90,85,.10),rgba(2,22,24,.55));' : 'background:radial-gradient(ellipse at 50% 35%,rgba(30,90,85,.22),rgba(2,22,24,.7));');
      this._blur = q >= 1; const cv = g.renderer && g.renderer.domElement; if (cv && cv.parentNode) cv.parentNode.insertBefore(d, cv.nextSibling); else document.body.appendChild(d); }
    this._veu.style.opacity = sub ? '1' : '0';
    // desfoque no próprio canvas (o HUD fica nítido); no celular só a cor, que é de graça
    const cv = g.renderer && g.renderer.domElement; if (cv && this._blur) cv.style.filter = sub ? 'blur(2.2px) saturate(0.8)' : '';
    const a = g.audio; if (a) { if (a.submerso) a.submerso(sub); if (a.ctx) { a.play('splash', { volume: sub ? 0.5 : 0.4, rate: sub ? 0.7 : 1.05 }); if (sub) a.ambience('bubbles', 0.32); else a.stopAmbience('bubbles'); } }
    const cp = g.camera.position; if (w) this.ondinha(cp.x, cp.z, 1.2);
  }
  /** poças: malhas finas, lisas e rentes ao chão viram água refletindo o mundo (qualidade ≥ 1; reaproveita o refletor do lago) */
  montarPocas() {
    const g = this.game; if (((g.settings && g.settings.quality) ?? 1) < 1 || !g.reflectPuddles || (g.bake && g.bake.leve)) return 0;
    const lista = [], bb = new THREE.Box3();
    g.scene.traverse(o => { if (!o.isMesh || o.isInstancedMesh || !o.visible || o.userData.reflector || o.userData.poca) return; const m = o.material; if (!m || Array.isArray(m) || m.isMeshBasicNodeMaterial || m.transparent || m.name === 'water' || m.userData.water) return;
      if (!(m.roughness <= 0.1)) return; bb.setFromObject(o); const sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
      if (sy < 0.08 && sx > 0.3 && sz > 0.3 && bb.max.y < 0.6 && lista.length < 60) lista.push(o); });
    this.pocas = g.reflectPuddles(lista); return this.pocas;
  }
}
