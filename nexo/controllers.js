/*! Nexo · jogador e câmeras: 'fps' (primeira pessoa), 'third' (terceira pessoa com personagem), 'top' (vista de cima),
 *  'orbit' (órbita livre para ver cenas), 'fly' (voo livre sem colisão), 'none' (câmera controlada por script). */
import { THREE, PI, clamp, clamp01, lerp, damp, dampAngle, deg, wrapAngle } from './core.js';
import { Character } from './character.js';

export class Player {
  /** o = { mode, position, yaw (graus), pitch, speed:3.4, runSpeed:6.2, jump:4.8, height:1.75, eye:1.62, health:100, stamina:true, character:{...}, flashlight:false, fov:72, distance:3.6, headBob:true } */
  constructor(game, o = {}) {
    this.game = game; this.o = { speed: 3.4, runSpeed: 6.2, jump: 4.8, height: 1.75, eye: 1.62, health: 100, distance: 3.6, headBob: true, stamina: true, ...o };
    this.mode = o.mode || 'fps'; this.ctrl = { position: new THREE.Vector3(...(o.position || [0, 0, 6])), velocity: new THREE.Vector3(), radius: 0.3, height: this.o.height, stepHeight: 0.42, grounded: false, owner: this };
    this.yaw = deg(o.yaw ?? 0); this.pitch = deg(o.pitch ?? 0); this.health = this.o.health; this.maxHealth = this.o.health; this.stamina = 1; this.crouch = 0; this.bob = 0; this.stepAcc = 0; this.dist = this.o.distance; this.camYaw = this.yaw; this.camPitch = -0.25; this.alive = true; this.fly = false;
    this.orbitTarget = new THREE.Vector3(...(o.target || [0, 1, 0])); this.orbitDist = o.orbitDistance ?? 14; this.invuln = 0;
    if (this.mode === 'third' || this.mode === 'top' || o.character) this.setCharacter(o.character || {});
    if (o.flashlight) this.flashlight(true);
  }
  get position() { return this.ctrl.position; }
  get forward() { return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  setCharacter(o) { if (this.character) this.character.root.removeFromParent(); this.character = new Character({ name: 'jogador', ...o }); this.game.scene.add(this.character.root); this.character.root.visible = this.mode !== 'fps'; this.ctrl.height = this.character.height; return this.character; }
  setMode(m) { this.mode = m; if ((m === 'third' || m === 'top') && !this.character) this.setCharacter(this.o.character || {}); if (this.character) this.character.root.visible = m !== 'fps' && m !== 'orbit' && m !== 'fly' && m !== 'none'; if (m === 'third') { this.camYaw = this.yaw; } return this; }
  teleport(p, yaw) { this.ctrl.position.set(...(p.isVector3 ? p.toArray() : p)); this.ctrl.velocity.set(0, 0, 0); if (yaw !== undefined && yaw !== null) { this.yaw = deg(yaw); this.camYaw = this.yaw; } }
  damage(n, src) { if (!this.alive || this.invuln > 0) return; this.health = Math.max(0, this.health - n); this.invuln = 0.35; this.game.audio.play('hurt'); this.game.ui.fadeEl.style.transition = 'opacity .08s'; this.game.ui.fadeEl.style.background = '#600'; this.game.ui.fadeEl.style.opacity = 0.35; setTimeout(() => { this.game.ui.fadeEl.style.transition = 'opacity .5s'; this.game.ui.fadeEl.style.opacity = 0; setTimeout(() => this.game.ui.fadeEl.style.background = '#000', 500); }, 90);
    this.game.emit('damage', { amount: n, source: src, health: this.health }); if (this.health <= 0) { this.alive = false; this.game.emit('death', { player: this }); if (this.game.spec.player.dieLoses !== false) this.game.lose({ title: 'Você caiu', text: 'Tente de novo.' }); } }
  heal(n) { this.health = Math.min(this.maxHealth, this.health + n); }
  /** lanterna: força/alcance/ângulo/decay/cor opcionais em player.o (defaults 14, 40, 32, 2, 0xfff0d2) — em cenas noturnas aumente a intensidade */
  flashlight(on) { const g = this.game, o = this.o; if (on && !this.flash) this.flash = g.lights.add({ type: 'spot', object: g.camera, offset: [0.2, -0.2, 0], target: [0, 0, -10], color: o.flashlightColor ?? 0xfff0d2, intensity: o.flashlightIntensity ?? 14, distance: o.flashlightDistance ?? 40, angle: o.flashlightAngle ?? 32, decay: o.flashlightDecay ?? 2, penumbra: 0.6, shadow: true, priority: 100, owner: this }); if (this.flash) this.flash.enabled = on; this.flashOn = on; return on; }
  update(dt, active) {
    const g = this.game, I = g.input, cam = g.camera, c = this.ctrl; this.invuln -= dt;
    if (this.mode === 'orbit') return this._orbit(dt, I, active);
    const look = active ? I.look() : { x: 0, y: 0 };
    if (this.mode === 'fps' || this.mode === 'fly') { this.yaw -= look.x; this.pitch = clamp(this.pitch - look.y, -1.45, 1.45); }
    else if (this.mode === 'third') { this.camYaw -= look.x; this.camPitch = clamp(this.camPitch - look.y, -1.2, 0.85); if (active && I.mouse.wheel) this.dist = clamp(this.dist + I.mouse.wheel * 0.4, 1.4, 9); }
    // movimento desejado
    const mv = active && this.alive ? I.move() : new THREE.Vector2(), run = active && I.held('run') && (this.stamina > 0.05 || !this.o.stamina), crouching = active && I.held('crouch');
    this.crouch = damp(this.crouch, crouching ? 1 : 0, 10, dt);
    const sp = (run ? this.o.runSpeed : this.o.speed) * (1 - this.crouch * 0.5) * (g.spec.player.speedScale ?? 1);
    const refYaw = this.mode === 'third' ? this.camYaw : this.mode === 'top' ? deg(g.spec.player.topYaw ?? 0) : this.yaw;
    const fwd = new THREE.Vector3(-Math.sin(refYaw), 0, -Math.cos(refYaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const want = fwd.multiplyScalar(mv.y).addScaledVector(right, mv.x).multiplyScalar(sp);
    if (this.mode === 'fly') { const up = (I.held('jump') ? 1 : 0) - (I.held('crouch') ? 1 : 0), f3 = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')); const r3 = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, this.yaw, 0)); c.position.addScaledVector(f3, mv.y * sp * 2 * dt).addScaledVector(r3, mv.x * sp * 2 * dt); c.position.y += up * sp * dt; this._camFPS(cam, dt, 0); return; }
    // NADO: água acima do peito → flutua com a cabeça fora; espaço sobe, agachar mergulha (1ª pessoa: olhar para baixo andando também)
    const ag = g.agua && this.alive ? g.agua.em(c.position.x, c.position.z) : null, imerso = ag ? ag.level - c.position.y : 0, nada = !!ag && imerso > this.o.height * 0.6;
    if (nada !== !!this.nadando) { this.nadando = nada; if (nada) { this._gs = c.gravityScale; c.gravityScale = 0; if (c.velocity.y < -3) g.fx && g.fx.burst && g.fx.burst('splash', new THREE.Vector3(c.position.x, ag.level, c.position.z)); } else { c.gravityScale = this._gs; } }
    if (nada) { want.multiplyScalar(0.55);
      let sobe = active ? (I.held('jump') ? 1 : 0) - (I.held('crouch') ? 1 : 0) : 0; if (this.mode === 'fps' && Math.abs(this.pitch) > 0.3) sobe += Math.sin(this.pitch) * mv.y * 1.6;
      const flutua = ag.level - this.o.height * 0.84; let vyA = sobe ? sobe * 1.9 : clamp((flutua - c.position.y) * 2.2, -1.2, 1.6); if (c.position.y > flutua - 0.02 && vyA > 0) vyA = Math.min(vyA, (flutua - c.position.y) * 4 + 0.05);
      c.velocity.y = damp(c.velocity.y, vyA, 3.2, dt); c.velocity.x = damp(c.velocity.x, want.x, 3.5, dt); c.velocity.z = damp(c.velocity.z, want.z, 3.5, dt); c.jumping = false;
      // perto da superfície cada braçada respinga e faz anel
      const hs0 = Math.hypot(c.velocity.x, c.velocity.z); this._braco = (this._braco || 0) + dt * (0.5 + hs0 * 0.9);
      if (this._braco > 1.25) { this._braco = 0; if (c.position.y > flutua - 0.35) { g.agua.ondinha(c.position.x, c.position.z, hs0 > 0.6 ? 1.1 : 0.7); if (hs0 > 0.4) g.audio.play('splash', { volume: 0.22 + hs0 * 0.06, rate: 0.9 + Math.random() * 0.25 }); } else if (Math.random() < 0.5) g.audio.play('bubbles', { volume: 0.25, rate: 0.9 + Math.random() * 0.3 }); }
    } else { const accel = c.grounded ? 12 : 2.5; c.velocity.x = damp(c.velocity.x, want.x, accel, dt); c.velocity.z = damp(c.velocity.z, want.z, accel, dt); }
    const naAgua0 = c.grounded && this._naAgua(c);
    if (active && this.alive && !nada && I.pressed('jump') && c.grounded) { c.velocity.y = this.o.jump; c.grounded = false; c.jumping = true; if (naAgua0) g.audio.play('splash', { volume: 0.5, rate: 1.05 }); else g.audio.play('jump'); if (this.character) this.character.grounded = false; }
    const wasG = c.grounded, vy = c.velocity.y;
    c.height = this.o.height * (1 - this.crouch * 0.35); g.physics.moveCharacter(c, dt);
    const naAgua = c.grounded && this._naAgua(c);
    if (!wasG && c.grounded && vy < -2) {
      if (naAgua) g.audio.play('splash', { volume: Math.min(0.85, 0.45 + -vy / 20), rate: 0.92 });
      else if (vy < -4) g.audio.play('land', { volume: Math.min(1, -vy / 10) });
      if (vy < -13) this.damage(Math.round((-vy - 13) * 8), 'queda');
    }
    if (naAgua && !this._agua) { g.audio.play('splash', { volume: 0.5, rate: 1.1 }); if (g.agua) g.agua.ondinha(c.position.x, c.position.z, 0.9); } // entrou na água
    this._agua = naAgua;
    if (c.position.y < (g.spec.player.killY ?? -40)) { this.damage(1e9, 'abismo'); }
    // energia
    const hs = Math.hypot(c.velocity.x, c.velocity.z); if (this.o.stamina) this.stamina = clamp01(this.stamina + (run && hs > 1 ? -dt * 0.18 : dt * 0.12));
    // passos (material conforme o chão: na água é respingo abafado, mais baixo que o passo em terra)
    if (c.grounded && hs > 0.5) { this.stepAcc += hs * dt; this.bob += hs * dt * 2.2; const stride = naAgua ? (run ? 1.1 : 0.78) : (run ? 1.25 : 0.85); if (this.stepAcc > stride) { this.stepAcc = 0;
      if (naAgua) { g.audio.play('splash', { volume: run ? 0.42 : 0.28, rate: 1.12 + Math.random() * 0.28 }); if (g.agua) g.agua.ondinha(c.position.x, c.position.z, run ? 0.75 : 0.55); }
      else g.audio.play('step', { volume: run ? 0.85 : 0.5 }); } } else this.bob = damp(this.bob, Math.round(this.bob / PI) * PI, 6, dt);
    // personagem (terceira pessoa / vista de cima)
    const ch = this.character; if (ch) { ch.root.position.copy(c.position); ch.speed = damp(ch.speed, hs, 10, dt); ch.grounded = c.grounded || !!this.nadando; ch.vy = this.nadando ? 0 : c.velocity.y; if (this.mode === 'fps') { ch.root.rotation.y = this.yaw + PI; ch.root.position.addScaledVector(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), 0.12); } else { if (hs > 0.3) this.yaw = dampAngle(this.yaw, Math.atan2(c.velocity.x, c.velocity.z) + PI, 10, dt); ch.root.rotation.y = this.yaw + PI; } ch.update(dt); }
    if (this.mode === 'fps') this._camFPS(cam, dt, hs); else if (this.mode === 'third') this._camThird(cam, dt); else if (this.mode === 'top') this._camTop(cam, dt);
  }
  /** altura suavizada para a câmera (degraus, rampas e relevo não sacodem a visão; teletransporte pula a suavização) */
  /** devolve a água em que o jogador está pisando (dentro da área e na altura da superfície; o cais fica de fora) */
  _naAgua(c) { const ys = this.game.physics.waters || []; for (const w of ys) if (c.position.x >= w.x0 && c.position.x <= w.x1 && c.position.z >= w.z0 && c.position.z <= w.z1 && (!w.rho || w.rho(c.position.x, c.position.z) < 1) && c.position.y <= w.level + 0.05 && c.position.y >= w.level - 1.6) return w; return null; }
  _smoothY(dt) { const y = this.ctrl.position.y; if (this._cy === undefined || Math.abs(y - this._cy) > 1.2) this._cy = y; else this._cy = damp(this._cy, y, this.o.camSmoothY ?? 16, dt); return this._cy; }
  _camFPS(cam, dt, hs) {
    const c = this.ctrl, sy = this._smoothY(dt), eye = this.o.eye * (1 - this.crouch * 0.38), bobK = this.o.headBob && c.grounded ? clamp01(hs / 4) : 0;
    cam.position.set(c.position.x + Math.cos(this.yaw) * Math.sin(this.bob) * 0.03 * bobK, sy + eye + Math.abs(Math.sin(this.bob)) * 0.045 * bobK, c.position.z - Math.sin(this.yaw) * Math.sin(this.bob) * 0.03 * bobK);
    cam.rotation.set(this.pitch, this.yaw, Math.sin(this.bob) * 0.006 * bobK, 'YXZ');
  }
  _camThird(cam, dt) {
    const g = this.game, c = this.ctrl, H = this.ctrl.height, target = new THREE.Vector3(c.position.x, this._smoothY(dt) + H * 0.88, c.position.z);
    const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
    const side = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).multiplyScalar(this.o.shoulder ?? 0.45); const pivot = target.clone().add(side);
    const hit = g.physics.raycast(pivot, dir, this.dist, col => col.owner !== this && !(col.owner && col.owner.ctrl)); const d = hit ? Math.max(0.6, hit.distance - 0.25) : this.dist;
    this._cd = this._cd === undefined ? d : (d < this._cd ? d : damp(this._cd, d, 4, dt));
    cam.position.copy(pivot).addScaledVector(dir, this._cd); cam.lookAt(pivot.clone().addScaledVector(dir, -2));
  }
  _camTop(cam, dt) { const c = this.ctrl, yaw = deg(this.game.spec.player.topYaw ?? 0), h = this.game.spec.player.topHeight ?? 13, back = h * 0.75; const want = new THREE.Vector3(c.position.x + Math.sin(yaw) * back, c.position.y + h, c.position.z + Math.cos(yaw) * back); cam.position.x = damp(cam.position.x, want.x, 6, dt); cam.position.y = damp(cam.position.y, want.y, 6, dt); cam.position.z = damp(cam.position.z, want.z, 6, dt); cam.lookAt(c.position.x, c.position.y + 0.8, c.position.z); }
  _orbit(dt, I, active) {
    if (this.game.live && this.game.live.dragging) active = false; // arrastando o gizmo do editor
    const cam = this.game.camera; if (active && (I.held('Mouse0') || I.locked)) { this.camYaw -= I.mouse.dx * 0.005; this.camPitch = clamp(this.camPitch - I.mouse.dy * 0.005, -1.45, 1.2); }
    if (active && I.held('Mouse2')) { const r = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)), f = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)); this.orbitTarget.addScaledVector(r, -I.mouse.dx * 0.01 * this.orbitDist * 0.1).addScaledVector(f, I.mouse.dy * 0.01 * this.orbitDist * 0.1); }
    if (active && I.mouse.wheel) this.orbitDist = clamp(this.orbitDist * (1 + I.mouse.wheel * 0.1), 1.5, 300);
    const mv = active ? I.move() : new THREE.Vector2(); if (mv.lengthSq()) { const f = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)), r = new THREE.Vector3(-f.z, 0, f.x); this.orbitTarget.addScaledVector(f, mv.y * dt * this.orbitDist * 0.6).addScaledVector(r, mv.x * dt * this.orbitDist * 0.6); }
    if (!active && this.game.state === 'menu') this.camYaw += dt * 0.05;
    const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
    cam.position.copy(this.orbitTarget).addScaledVector(dir, this.orbitDist); cam.lookAt(this.orbitTarget);
  }
}
