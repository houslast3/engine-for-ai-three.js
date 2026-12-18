/*! Nexo · câmera e "sensação": tremor, vibração (celular e controle), flash, fade, faixas de cinema, zoom, recuo, inclinação,
 *  câmera lenta, gradação de cor/LUT, neblina, reflexos reais (espelho e água) e ajuste de TODOS os parâmetros de jogabilidade por script.
 *
 *  game.shake(0.6, { duration: 0.5, freq: 18, roll: 2, vibrate: true })      game.vibrate(200) · game.vibrate([100, 50, 100], { strong: 1, weak: 0.3 })
 *  game.cam.flash('#fff', 0.3) · await game.cam.fade('black', 1) · game.cam.fade(null, 1) · game.cam.letterbox(true)
 *  game.cam.zoom(40, 0.4) · game.cam.zoom(null) · game.cam.kick(3) · game.cam.tilt(8, 0.5) · game.cam.slowmo(0.3, 2)
 *  game.look('cinema') · game.look((r,g,b) => [g,r,b]) · game.look({ lut: 'minha-lut.png' }, 0.8) · game.look(null)
 *  game.grade({ exposure: 1.1, contrast: 1.1, saturation: 0.9, temperature: 0.3, tint: 0, vignette: 0.4, grain: 0.3, chromatic: 0.5, bloom: true })
 *  game.fog({ density: 0.03, color: '#9aa4b0' }) · game.fog(null)
 *  game.mirror({ position: [0, 1.5, -3], size: [2, 2.5], rotation: [0, 0, 0] })      water: { type:'water', params:{ reflect:true } }
 *  game.tune('vehicle', { maxSpeed: 14, camDistance: 6 }) · game.tune('player', { speed: 4, jump: 6, fov: 80 }) · game.config (todos os valores) */
import { THREE, TSL, clamp, clamp01, lerp, color } from './core.js';
import { Player } from './controllers.js';
import { material, uniqueMaterial } from './materials.js';
import { Post } from './render.js';

// ---------------------------------------------------------------- parâmetros de jogabilidade (padrões editáveis)
export const CONFIG_DEFAULTS = {
  player: { speed: 3.4, runSpeed: 6.2, jump: 4.8, distance: 3.6, fov: 72, sensitivity: 1, headBob: true, fpsBody: true, flySpeed: 7, flyRunSpeed: 16 },
  vehicle: { maxSpeed: 19, accel: 6, brake: 16, turn: 1.6, reverse: 0.35, grip: 1, camDistance: 6.2, camHeight: 2.2, camStiffness: 6, camLookAhead: 0.6, camFovBoost: 10, shakeOnHit: 0.5, vibrateOnHit: true, view: 'chase' },
  airplane: { thrust: 14, maxSpeed: 75, takeoff: 24, stall: 17, roll: 1.8, pitch: 1.0, yaw: 0.5, camDistance: 11, camHeight: 3.5, camStiffness: 4, camFovBoost: 12, view: 'chase' },
  camera: { shakeScale: 1, vibrate: true, fovBase: null },
  grab: { maxMass: 60, distance: 1.7, throwForce: 12 },
};
const LOOKS = {
  neutro: null,
  cinema: (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b, sc = v => v + (v - 0.5) * 0.12 * (1 - Math.abs(v - 0.5) * 2), sh = 1 - l, hi = l; return [sc(r - 0.035 * sh + 0.05 * hi), sc(g + 0.01 * sh + 0.01 * hi), sc(b + 0.05 * sh - 0.05 * hi)]; }, // sombras azul-esverdeadas, luzes alaranjadas
  quente: (r, g, b) => [r * 1.08 + 0.02, g * 1.02, b * 0.86],
  frio: (r, g, b) => [r * 0.88, g * 0.98, b * 1.1 + 0.02],
  noir: (r, g, b) => { const l = Math.pow(0.3 * r + 0.59 * g + 0.11 * b, 1.25) * 1.08; return [l, l, l]; },
  sepia: (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [l * 1.07 + 0.06, l * 0.92 + 0.03, l * 0.72]; },
  vintage: (r, g, b) => [0.08 + r * 0.86, 0.06 + g * 0.84, 0.1 + b * 0.72],
  neon: (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [l + (r - l) * 1.7, l + (g - l) * 1.5, l + (b - l) * 1.8 + 0.03]; },
  noite: (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [l * 0.55, l * 0.75, l * 1.1 + 0.02]; },
  terror: (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [lerp(r, l, 0.7) * 0.85, lerp(g, l, 0.5) * 0.98, lerp(b, l, 0.7) * 0.8]; },
  sonho: (r, g, b) => [0.12 + r * 0.9, 0.1 + g * 0.88, 0.16 + b * 0.9],
  deserto: (r, g, b) => [r * 1.1 + 0.03, g * 0.98 + 0.02, b * 0.78],
};
export const LOOK_NAMES = Object.keys(LOOKS);

export function installCameraFx(game) {
  const cfg = game.config = JSON.parse(JSON.stringify(CONFIG_DEFAULTS));
  const spec = game.spec || {}; for (const k of Object.keys(cfg)) if (spec.config && spec.config[k]) Object.assign(cfg[k], spec.config[k]);
  // ------------------------------------------------ vibração (celular, controle e app nativo)
  game.vibrate = (p = 80, o = {}) => {
    if (!cfg.camera.vibrate && !o.force) return false; let ok = false; const dur = Array.isArray(p) ? p.reduce((a, b) => a + b, 0) : p;
    try { if (game.device && game.device.vibrate) ok = !!game.device.vibrate(p); else if (navigator.vibrate) ok = navigator.vibrate(p); } catch (e) { }
    try { for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) { const a = gp && gp.vibrationActuator; if (a && a.playEffect) { a.playEffect(a.type || 'dual-rumble', { duration: dur, strongMagnitude: o.strong ?? 0.8, weakMagnitude: o.weak ?? 0.5 }).catch(() => { }); ok = true; } } } catch (e) { }
    return ok;
  };
  // ------------------------------------------------ estado dos efeitos
  const S = { trauma: 0, decay: 1.6, freq: 18, roll: 1.5, t: 0, kick: 0, tilt: 0, tiltT: 0, zoom: null, zoomK: 0, zoomSpeed: 4, saved: null, slowT: 0 };
  game.shake = (k = 0.5, o = {}) => { k *= cfg.camera.shakeScale; S.trauma = clamp(Math.max(S.trauma, k), 0, 1.5); if (o.duration) S.decay = 1 / o.duration; else S.decay = 1.6; if (o.freq) S.freq = o.freq; if (o.roll !== undefined) S.roll = o.roll;
    if (o.vibrate !== false && k > 0.15) game.vibrate(Math.round(80 + k * 220), { strong: clamp01(k), weak: clamp01(k * 0.6) }); return game; };
  // camada DOM (funciona mesmo sem pós-processamento): flash, fade, faixas
  const layer = document.createElement('div'); layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4'; const mk = css => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;' + css; layer.appendChild(d); return d; };
  const flashD = mk('inset:0;opacity:0;transition:none'), fadeD = mk('inset:0;opacity:0;background:#000'), barT = mk('left:0;right:0;top:0;height:0;background:#000;transition:height .5s'), barB = mk('left:0;right:0;bottom:0;height:0;background:#000;transition:height .5s');
  (document.body || document.documentElement).appendChild(layer);
  const tween = (secs, fn) => new Promise(res => { let t = 0; const step = (dt) => { t += dt; const k = clamp01(t / Math.max(1e-3, secs)); fn(k); if (k >= 1) { res(); return true; } return false; }; S.tweens = S.tweens || []; S.tweens.push(step); });
  game.cam = {
    layers: { flash: flashD, fade: fadeD, top: barT, bottom: barB }, // o gravador de vídeo compõe estas camadas no quadro
    shake: (k, o) => game.shake(k, o),
    flash: (c = '#ffffff', secs = 0.25, k = 0.85) => { flashD.style.background = c; return tween(secs, u => { flashD.style.opacity = String(k * (1 - u)); }); },
    fade: (c = 'black', secs = 1) => { const from = +fadeD.style.opacity || 0, to = c ? 1 : 0; if (c) fadeD.style.background = c === 'black' ? '#000' : c === 'white' ? '#fff' : c; return tween(secs, u => { fadeD.style.opacity = String(lerp(from, to, u)); }); },
    letterbox: (on = true, size = 0.11) => { barT.style.height = barB.style.height = on ? (size * 100) + 'vh' : '0'; },
    zoom: (fov = null, secs = 0.35) => { S.zoom = fov; S.zoomSpeed = 1 / Math.max(0.05, secs); },
    kick: (deg = 2.5) => { S.kick += deg * Math.PI / 180; },
    tilt: (deg = 0, secs = 0.5) => { S.tilt = deg * Math.PI / 180; S.tiltSpeed = 1 / Math.max(0.05, secs); },
    slowmo: (scale = 0.3, secs = 1.5) => { game.timeScale = scale; S.slowT = secs; },
    get trauma() { return S.trauma; },
  };
  // ------------------------------------------------ aplica antes de desenhar e desfaz depois (nada se acumula)
  let tilted = 0;
  game.cameraFx.push((dt, before) => {
    const c = game.camera;
    if (!before) { if (S.saved) { c.position.copy(S.saved.p); c.quaternion.copy(S.saved.q); if (S.saved.fov !== c.fov) { c.fov = S.saved.fov; c.updateProjectionMatrix(); } S.saved = null; } return; }
    if (S.tweens && S.tweens.length) S.tweens = S.tweens.filter(f => !f(dt));
    if (S.slowT > 0) { S.slowT -= dt; if (S.slowT <= 0) game.timeScale = 1; }
    S.t += dt; S.trauma = Math.max(0, S.trauma - S.decay * dt); S.kick *= Math.exp(-dt * 10); tilted = lerp(tilted, S.tilt, clamp01(dt * (S.tiltSpeed || 2) * 3));
    S.zoomK = lerp(S.zoomK, S.zoom != null ? 1 : 0, clamp01(dt * S.zoomSpeed * 3)); if (S.zoom != null) S.zoomFov = S.zoom;
    const sh = S.trauma * S.trauma, fx = sh > 1e-4 || Math.abs(S.kick) > 1e-4 || Math.abs(tilted) > 1e-4 || S.zoomK > 1e-3 || (game._fovBoost || 0) > 0.01;
    if (!fx) return; S.saved = { p: c.position.clone(), q: c.quaternion.clone(), fov: c.fov };
    if (sh > 1e-4) { const n = (a) => Math.sin(S.t * S.freq + a) * 0.6 + Math.sin(S.t * S.freq * 1.73 + a * 2.1) * 0.4; c.position.add(new THREE.Vector3(n(1) * 0.12, n(2) * 0.1, n(3) * 0.06).multiplyScalar(sh).applyQuaternion(c.quaternion));
      c.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(n(4) * 0.03 * sh, n(5) * 0.03 * sh, n(6) * 0.02 * sh * S.roll))); }
    if (Math.abs(S.kick) > 1e-4 || Math.abs(tilted) > 1e-4) c.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(S.kick, 0, tilted)));
    const fov = lerp(c.fov, S.zoomFov ?? c.fov, S.zoomK) + (game._fovBoost || 0); game._fovBoost = 0; if (Math.abs(fov - c.fov) > 1e-3) { c.fov = fov; c.updateProjectionMatrix(); }
  });
  // ------------------------------------------------ gradação de cor e LUT
  game.grade = (o = {}) => { const P = game.post; if (P && P.ok) P.set(o); else game._gradePending = { ...(game._gradePending || {}), ...o }; return game; };
  game.look = (name = 'cinema', amount = 1) => { const P = game.post; if (!P || !P.ok) { game._lookPending = [name, amount]; return game; }
    if (name === null || name === 'neutro') { P.set({ lut: 0 }); return game; }
    if (typeof name === 'object' && name.lut) { const img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => P.setLut(img, amount); img.src = name.lut; return game; }
    const fn = typeof name === 'function' ? name : LOOKS[name]; if (!fn) { console.warn('[Nexo] look desconhecido: ' + name + '. Use: ' + LOOK_NAMES.join(', ')); return game; } P.setLut(fn, amount); return game; };
  game.on('ready', () => { if (game._gradePending && game.post && game.post.ok) { game.post.set(game._gradePending); game._gradePending = null; } if (game._lookPending && game.post && game.post.ok) { game.look(...game._lookPending); game._lookPending = null; } });
  game.fog = (o) => { if (o === null || o === false) { game.env.o.fogColor = null; game.env.setFog(null); return game; } if (typeof o === 'number') o = { density: o }; if (o.color) game.env.o.fogColor = o.color; game.env.setFog(o.density ?? 0.02); return game; };
  game.multiplayer = (o = {}) => game.net.play(typeof o === 'string' ? { room: o } : o);
  // ------------------------------------------------ ajuste de jogabilidade em tempo real
  game.tune = (section, values = {}) => { const c = cfg[section]; if (!c) { console.warn('[Nexo] tune: seção desconhecida ' + section + ' (use ' + Object.keys(cfg).join(', ') + ')'); return game; } Object.assign(c, values);
    if (section === 'player') { const P = game.player; Object.assign(P.o, values); if (values.distance) P.dist = values.distance; if (values.fov) { game.camera.fov = values.fov; game.camera.updateProjectionMatrix(); } if (values.sensitivity) game.input.sensitivity = values.sensitivity; if (values.fpsBody !== undefined) P.setMode(P.mode); }
    if (section === 'grab' && game.grab) Object.assign(game.grab, values);
    const scriptName = section === 'vehicle' ? 'Vehicle' : section === 'airplane' ? 'Airplane' : null;
    if (scriptName) for (const e of game.entities) { const s = e.getScript && e.getScript(scriptName); if (s) Object.assign(s.params, values); }
    return game; };
  // ------------------------------------------------ corpo visível em primeira pessoa (aparece em espelhos, água e sombras, não na câmera)
  const setMode0 = Player.prototype.setMode;
  if (!Player.prototype._fpsPatched) { Player.prototype._fpsPatched = true;
    Player.prototype.setMode = function (m) { setMode0.call(this, m); const ch = this.character, g = this.game; if (!ch) return;
      const body = m === 'fps' && (g.config ? g.config.player.fpsBody : true); if (body && !this.inVehicle) { ch.root.visible = true; ch.root.traverse(o => o.layers.set(1)); } else ch.root.traverse(o => o.layers.set(0)); };
    const setChar0 = Player.prototype.setCharacter; Player.prototype.setCharacter = function (o) { setChar0.call(this, o); this.setMode(this.mode); }; }
  let lightScan = 0; game.updaters.push(() => { if (++lightScan % 600 !== 1) return; game.scene.traverse(o => { if (o.isLight && o.shadow && o.shadow.camera) o.shadow.camera.layers.enable(1); }); });
  // ------------------------------------------------ reflexos reais
  // Refletor próprio: renderiza a cena por uma câmera espelhada ANTES do quadro (fora do pós-processamento), vendo todas as camadas
  // (o corpo do jogador em 1ª pessoa fica na camada 1: invisível para a câmera, visível no reflexo).
  const reflectors = game.reflectors = [];
  const _bs = new THREE.Sphere(), _pm = new THREE.Matrix4(), _fr = new THREE.Frustum(), _shadows = [];
  const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _wp = new THREE.Vector3(), _cp = new THREE.Vector3(), _la = new THREE.Vector3(), _tg = new THREE.Vector3(), _rm = new THREE.Matrix4(), _pl = new THREE.Plane(), _cl = new THREE.Vector4(), _q4 = new THREE.Vector4(), _sz = new THREE.Vector2();
  const reflectorNode = (o = {}) => { const rt = new THREE.RenderTarget(16, 16, { type: THREE.HalfFloatType }); const target = new THREE.Object3D(), vcam = new THREE.PerspectiveCamera(); vcam.layers.enableAll();
    const R = { target, rt, vcam, res: o.resolution ?? 0.5, hide: [], enabled: true, every: o.every ?? 1, maxDistance: o.maxDistance ?? 150, uv: TSL.screenUV.flipX() };
    R.sample = (uv) => TSL.texture(rt.texture, uv || R.uv); R.rgb = R.sample().rgb; reflectors.push(R); return R; };
  const renderReflector = (R, cam) => { const r = game.renderer; target = R.target; if (!R.enabled || !target.parent) return; let vis = true; for (let p = target; p; p = p.parent) if (!p.visible) { vis = false; break; } if (!vis) return;
    r.getDrawingBufferSize(_sz); const w = Math.max(16, Math.round(_sz.x * R.res)), h = Math.max(16, Math.round(_sz.y * R.res)); if (R.rt.width !== w || R.rt.height !== h) R.rt.setSize(w, h);
    _wp.setFromMatrixPosition(target.matrixWorld); _cp.setFromMatrixPosition(cam.matrixWorld); _rm.extractRotation(target.matrixWorld); _n.set(0, 0, 1).applyMatrix4(_rm);
    _v.subVectors(_wp, _cp); if (_v.dot(_n) > 0) return;
    // fora do campo de visão (ou longe demais): nada a refletir neste quadro
    // refletor compartilhado (lago + poças no mesmo plano): renderiza se QUALQUER superfície dele estiver à vista
    const hosts = R.hosts || [target.parent]; let alvo = false; _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm, cam.coordinateSystem);
    for (const host of hosts) { if (!host || !host.geometry) { alvo = true; break; } if (!host.visible || !host.parent) continue; if (!host.geometry.boundingSphere) host.geometry.computeBoundingSphere(); _bs.copy(host.geometry.boundingSphere).applyMatrix4(host.matrixWorld);
      if (!_fr.intersectsSphere(_bs)) continue; if (R.maxDistance && _bs.distanceToPoint(_cp) > R.maxDistance) continue; alvo = true; break; }
    if (!alvo) return; _v.reflect(_n).negate().add(_wp);
    _rm.extractRotation(cam.matrixWorld); _la.set(0, 0, -1).applyMatrix4(_rm).add(_cp); _tg.subVectors(_wp, _la).reflect(_n).negate().add(_wp);
    const vc = R.vcam; vc.coordinateSystem = cam.coordinateSystem; vc.position.copy(_v); vc.up.set(0, 1, 0).applyMatrix4(_rm).reflect(_n); vc.lookAt(_tg); vc.near = cam.near; vc.far = cam.far; vc.updateMatrixWorld(); vc.projectionMatrix.copy(cam.projectionMatrix);
    _pl.setFromNormalAndCoplanarPoint(_n, _wp).applyMatrix4(vc.matrixWorldInverse); _cl.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant); const pm = vc.projectionMatrix.elements;
    _q4.set((Math.sign(_cl.x) + pm[8]) / pm[0], (Math.sign(_cl.y) + pm[9]) / pm[5], -1, (1 + pm[10]) / pm[14]); _cl.multiplyScalar(1 / _cl.dot(_q4));
    pm[2] = _cl.x; pm[6] = _cl.y; pm[10] = r.coordinateSystem === THREE.WebGPUCoordinateSystem ? _cl.z : _cl.z + 1; pm[14] = _cl.w; vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
    const hidden = R.hide.filter(m => m.visible); for (const m of hidden) m.visible = false;
    const prt = r.getRenderTarget(), pmrt = r.getMRT ? r.getMRT() : null, pac = r.autoClear; if (r.setMRT) r.setMRT(null); const sp = game.post && game.post.on ? [...game.post.special] : []; for (const m of sp) m.mrtNode = null; r.setRenderTarget(R.rt); r.autoClear = true;
    // as sombras já foram calculadas para a câmera principal: o reflexo reaproveita (sem isso cada refletor refaz todos os mapas de sombra)
    _shadows.length = 0; game.scene.traverseVisible(l => { if (l.isLight && l.castShadow && l.shadow && l.shadow.autoUpdate) { _shadows.push(l.shadow); l.shadow.autoUpdate = false; } });
    try { r.render(game.scene, vc); } finally { for (const sh of _shadows) sh.autoUpdate = true; if (r.setMRT) r.setMRT(pmrt); r.setRenderTarget(prt); r.autoClear = pac; for (const m of hidden) m.visible = true; for (const m of sp) m.mrtNode = game.post.NOG; } };
  let target, outMRT = null, rframe = 0;
  game.cameraFx.push((dt, before) => { if (!before || !reflectors.length) return; rframe++; game.camera.updateMatrixWorld(); for (const R of reflectors) if (rframe % R.every === 0) renderReflector(R, game.camera); });
  /** espelho plano: game.mirror({ position, rotation (graus), size:[w,h], frame:true, color, resolution }) → entidade */
  game.mirror = (o = {}) => { const [w, h] = o.size || [1.2, 1.8], R = reflectorNode(o), m = new THREE.MeshStandardNodeMaterial({ color: 0x000000, roughness: 1, metalness: 1 }); const tint = color(o.color ?? '#f4f6f8'); m.emissiveNode = R.rgb.mul(TSL.vec3(tint.r, tint.g, tint.b));
    const g = new THREE.Group(), glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); glass.userData.noCollide = true; glass.add(R.target); g.add(glass); R.hide.push(glass);
    if (o.frame !== false) { const fm = material(o.frameMaterial || 'woodVarnish', { color: o.frameColor ?? '#3a2a1e' }), t = o.frameWidth ?? 0.05; for (const [sx, sy, px, py] of [[w + 2 * t, t, 0, h / 2 + t / 2], [w + 2 * t, t, 0, -h / 2 - t / 2], [t, h, w / 2 + t / 2, 0], [t, h, -w / 2 - t / 2, 0]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, 0.04), fm); b.position.set(px, py, -0.015); b.castShadow = true; g.add(b); } }
    if (o.position) g.position.set(...o.position); if (o.rotation) g.rotation.set(...o.rotation.map(v => v * Math.PI / 180), 'YXZ');
    const e = game.wrap(g, { name: o.name || 'espelho', collider: o.collider ?? 'box', type: 'mirror' }); e.reflector = R; return e; };
  /** água com reflexo do mundo (inclusive do jogador) e ondas: usada por { type:'water', params:{ reflect:true } } */
  game.reflectWater = (mesh, p = {}) => { const { vec2, vec3, sin, positionWorld, time, screenUV, normalView, positionView, dot, pow, float, max, mix } = TSL; const R = reflectorNode({ resolution: p.resolution ?? 0.5, every: p.every ?? 1 }); R.hide.push(mesh);
    const k = p.waveDistort ?? 0.012; R.rgb = R.sample(screenUV.flipX().add(vec2(sin(positionWorld.x.mul(1.7).add(time.mul(1.6))), sin(positionWorld.z.mul(2.1).add(time.mul(1.25)))).mul(k))).rgb;
    const m = uniqueMaterial('water', p); const fres = pow(float(1).sub(max(dot(normalView, positionView.normalize().negate()), 0)), 3).mul(0.85).add(0.15).mul(p.reflectivity ?? 0.9);
    m.emissive = new THREE.Color(1, 1, 1); m.emissiveNode = R.rgb.mul(fres); m.colorNode = TSL.materialColor.mul(float(1).sub(fres.mul(0.6)));
    const t = R.target; t.rotation.x = -Math.PI / 2; mesh.add(t); mesh.material = m; mesh.userData.reflector = R; R.horizontal = true; R.y = mesh.getWorldPosition(_wp).y; R.hosts = [mesh]; return mesh; };
  /** poças: reaproveitam o refletor horizontal de mesma altura (o do lago) ou ganham um só para todas, em meia resolução.
   *  Material: reflexo do mundo (velas, árvores, céu) com fresnel, anéis da garoa distorcendo e borda que some no chão. */
  game.reflectPuddles = (meshes) => { const T = TSL; let n = 0; const bb = new THREE.Box3();
    for (const mesh of meshes) { bb.setFromObject(mesh); const y = bb.max.y; let R = reflectors.find(r => r.horizontal && Math.abs(r.y - y) < 0.1);
      if (!R) { R = reflectorNode({ resolution: 0.4, every: 2, maxDistance: 70 }); const t = R.target; t.rotation.x = -Math.PI / 2; t.position.set(0, y, 0); game.scene.add(t); t.updateMatrixWorld(); R.horizontal = true; R.y = y; R.hosts = []; }
      (R.hosts || (R.hosts = [])).push(mesh); R.hide.push(mesh);
      // borda elíptica (0 no centro → 1 no contorno) gravada na geometria: independe de escala/rotação
      const g0 = mesh.geometry.clone(); g0.computeBoundingBox(); const gb = g0.boundingBox, cx = (gb.min.x + gb.max.x) / 2, cz = (gb.min.z + gb.max.z) / 2, hx = Math.max(1e-3, (gb.max.x - gb.min.x) / 2), hz = Math.max(1e-3, (gb.max.z - gb.min.z) / 2), pa = g0.attributes.position, bd = new Float32Array(pa.count);
      for (let i = 0; i < pa.count; i++) bd[i] = Math.min(1, Math.hypot((pa.getX(i) - cx) / hx, (pa.getZ(i) - cz) / hz)); g0.setAttribute('borda', new THREE.BufferAttribute(bd, 1)); mesh.geometry = g0;
      const pw = T.positionWorld, cel = pw.xz.mul(2.2), id = T.floor(cel), f = T.fract(cel).sub(0.5), h = T.fract(T.sin(T.dot(id, T.vec2(12.9898, 78.233))).mul(43758.5453)), fase = T.fract(T.time.mul(0.85).add(h)), d = T.length(f);
      const anel = T.sin(d.sub(fase.mul(0.45)).mul(70)).mul(T.float(1).sub(fase)).mul(T.smoothstep(0.45, 0.0, d)), dist = f.mul(anel.mul(0.02));
      const refl = R.sample(T.screenUV.flipX().add(dist)).rgb, fres = T.pow(T.float(1).sub(T.max(T.dot(T.normalView, T.positionView.normalize().negate()), 0)), 4).mul(0.6).add(0.4);
      const borda = T.attribute('borda', 'float'), k = T.smoothstep(1.0, 0.55, borda);
      const m = new THREE.MeshStandardNodeMaterial({ color: 0x0b1216, roughness: 0.06, metalness: 0 }); m.name = 'poca'; m.userData.poca = true; m.transparent = true; m.depthWrite = false;
      m.emissive = new THREE.Color(1, 1, 1); m.emissiveNode = refl.mul(fres).mul(0.92); m.opacityNode = k.mul(0.96); m.roughnessNode = T.float(0.04).add(anel.abs().mul(0.2));
      mesh.material = m; mesh.userData.poca = true; mesh.renderOrder = 1; mesh.castShadow = false; n++; }
    return n; };
}
