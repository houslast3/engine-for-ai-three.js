/*! Nexo · dispositivo: tela, toques, sensores, bateria, rede, vibração, câmera, microfone, voz, arquivos, Bluetooth, Serial (Arduino/ESP), MIDI.
 *  Tudo em game.device (ou Nexo.device sem jogo). Funções que precisam de permissão devem ser chamadas após um clique/toque.
 *  No APK gerado pelo editor, window.NexoNative dá acesso a sensores que o navegador não expõe (temperatura, pressão, umidade, luz, proximidade). */
const has = (k, o = globalThis) => k in o;
const nat = () => globalThis.NexoNative || null;

/** detecta o nível de qualidade ideal (0 baixo, 1 médio, 2 alto) a partir do hardware */
export function autoQuality() {
  const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent), cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
  let gpu = ''; try { const c = document.createElement('canvas').getContext('webgl'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); gpu = e ? String(c.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ''; } catch (e) { }
  const strong = /RTX|GTX 1[0-9]{3}|RX [5-7][0-9]{3}|Radeon Pro|Apple M[1-9]|Arc A/i.test(gpu), weak = /Mali-[GT][0-9]{2}\b|Adreno \(TM\) [3-5][0-9]{2}|PowerVR|Intel\(R\) HD|SwiftShader|llvmpipe/i.test(gpu);
  const n = nat(); if (n && n.quality) { const q = +n.quality(); if (q >= 0) return { level: q, gpu, cores, mem, mobile }; }
  let level = mobile ? (mem >= 8 && cores >= 8 && !weak ? 1 : 0) : strong ? 2 : weak ? 0 : cores >= 8 ? 2 : 1;
  return { level, gpu, cores, mem, mobile };
}

export class Device {
  constructor(game = null) {
    this.game = game; this.touches = 0; this.motion = { x: 0, y: 0, z: 0, gx: 0, gy: 0, gz: 0 }; this.orientation = { alpha: 0, beta: 0, gamma: 0 }; this.sensors = {}; this._ls = [];
    const on = (t, n, f, o) => { t.addEventListener(n, f, o); this._ls.push(() => t.removeEventListener(n, f, o)); };
    const tc = e => { this.touches = e.touches ? e.touches.length : 0; }; on(window, 'touchstart', tc, { passive: true }); on(window, 'touchend', tc, { passive: true }); on(window, 'touchcancel', tc, { passive: true });
    on(window, 'devicemotion', e => { const a = e.accelerationIncludingGravity || {}, r = e.rotationRate || {}; Object.assign(this.motion, { x: a.x || 0, y: a.y || 0, z: a.z || 0, gx: r.alpha || 0, gy: r.beta || 0, gz: r.gamma || 0 }); if (this.game) this.game.emit('motion', this.motion); });
    on(window, 'deviceorientation', e => { Object.assign(this.orientation, { alpha: e.alpha || 0, beta: e.beta || 0, gamma: e.gamma || 0 }); });
    on(window, 'online', () => this.game && this.game.emit('online', { online: true })); on(window, 'offline', () => this.game && this.game.emit('online', { online: false }));
    this.quality = autoQuality();
  }
  // ---------------------------------------------------------------- informação
  get screen() { const o = (screen.orientation && screen.orientation.type) || (innerWidth > innerHeight ? 'landscape' : 'portrait'); return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1, physicalWidth: Math.round(innerWidth * (devicePixelRatio || 1)), physicalHeight: Math.round(innerHeight * (devicePixelRatio || 1)), orientation: o, landscape: innerWidth > innerHeight }; }
  get isMobile() { return this.quality.mobile; }
  get isApp() { return !!nat(); }
  get online() { return navigator.onLine; }
  get network() { const c = navigator.connection || {}; return { type: c.type || null, effectiveType: c.effectiveType || null, downlink: c.downlink ?? null, rtt: c.rtt ?? null, saveData: !!c.saveData }; }
  get info() { return { userAgent: navigator.userAgent, language: navigator.language, cores: navigator.hardwareConcurrency || null, memoryGB: navigator.deviceMemory || null, gpu: this.quality.gpu, quality: this.quality.level, platform: navigator.platform, touchPoints: navigator.maxTouchPoints || 0, app: this.isApp }; }
  /** inclinação normalizada -1..1 (para controlar com o celular): { x, y } */
  get tilt() { const b = this.orientation.beta || 0, g = this.orientation.gamma || 0, land = innerWidth > innerHeight; const x = land ? b / 45 : g / 45, y = land ? -g / 45 : (b - 45) / 45; return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) }; }
  now() { return performance.now() / 1000; }
  /** pede permissão de movimento (iOS precisa de clique) */
  async requestMotion() { try { if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) return (await DeviceMotionEvent.requestPermission()) === 'granted'; return true; } catch (e) { return false; } }
  async battery() { const n = nat(); if (n && n.battery) try { return JSON.parse(n.battery()); } catch (e) { } if (!navigator.getBattery) return null; const b = await navigator.getBattery(); return { level: b.level, charging: b.charging, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime }; }
  /** sensor: 'light'|'temperature'|'pressure'|'humidity'|'proximity'|'magnetometer'|'gyroscope'|'accelerometer'|'gravity'|'linear' → callback(valor) a cada leitura. Devolve { stop() } */
  sensor(kind, cb, o = {}) {
    const n = nat(); if (n && n.startSensor) { const id = 'nx' + Math.random().toString(36).slice(2); (globalThis.__nexoSensor ||= {})[id] = v => { this.sensors[kind] = v; cb && cb(v); }; n.startSensor(kind, id, o.frequency ?? 10); return { stop: () => { n.stopSensor && n.stopSensor(id); delete globalThis.__nexoSensor[id]; } }; }
    const C = { light: 'AmbientLightSensor', magnetometer: 'Magnetometer', gyroscope: 'Gyroscope', accelerometer: 'Accelerometer', gravity: 'GravitySensor', linear: 'LinearAccelerationSensor', orientation: 'AbsoluteOrientationSensor' }[kind];
    if (C && has(C)) { try { const s = new globalThis[C]({ frequency: o.frequency ?? 10 }); s.addEventListener('reading', () => { const v = kind === 'light' ? s.illuminance : s.quaternion ? [...s.quaternion] : { x: s.x, y: s.y, z: s.z }; this.sensors[kind] = v; cb && cb(v); }); s.addEventListener('error', e => console.warn('[Nexo] sensor ' + kind + ': ' + e.error.message)); s.start(); return { stop: () => s.stop() }; } catch (e) { console.warn('[Nexo] sensor ' + kind + ' indisponível: ' + e.message); } }
    if (kind === 'accelerometer' || kind === 'gyroscope') { const id = setInterval(() => cb && cb(kind === 'accelerometer' ? { x: this.motion.x, y: this.motion.y, z: this.motion.z } : { x: this.motion.gx, y: this.motion.gy, z: this.motion.gz }), 1000 / (o.frequency ?? 10)); return { stop: () => clearInterval(id) }; }
    console.warn(`[Nexo] sensor "${kind}" não existe neste navegador (no APK do editor há temperatura, pressão, umidade, luz e proximidade).`); return { stop() { } };
  }
  // ---------------------------------------------------------------- ações
  vibrate(p = 50) { const n = nat(); if (n && n.vibrate) return n.vibrate(Array.isArray(p) ? p.join(',') : String(p)); return navigator.vibrate ? navigator.vibrate(p) : false; }
  async keepAwake(on = true) { try { if (on) { this._wl = await navigator.wakeLock.request('screen'); } else if (this._wl) { await this._wl.release(); this._wl = null; } return true; } catch (e) { return false; } }
  async fullscreen(on = true) { try { if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); else if (!on && document.fullscreenElement) await document.exitFullscreen(); return true; } catch (e) { return false; } }
  async lockOrientation(kind = 'landscape') { try { await screen.orientation.lock(kind); return true; } catch (e) { return false; } }
  /** posição GPS: { lat, lon, accuracy, altitude, speed }; watch=true chama cb continuamente */
  location(cb, o = {}) { return new Promise((res, rej) => { if (!navigator.geolocation) return rej(new Error('sem GPS')); const f = p => { const v = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, speed: p.coords.speed, heading: p.coords.heading }; cb && cb(v); res(v); };
    if (o.watch) { const id = navigator.geolocation.watchPosition(f, rej, { enableHighAccuracy: true }); this._geo = id; } else navigator.geolocation.getCurrentPosition(f, rej, { enableHighAccuracy: !!o.precise, timeout: o.timeout ?? 15000 }); }); }
  /** câmera do aparelho como <video> (e textura THREE se o jogo existir): camera({ facing:'user'|'environment' }) */
  async camera(o = {}) { const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: o.facing || 'user', width: o.width || 1280 }, audio: false }); const v = document.createElement('video'); v.srcObject = st; v.muted = true; v.playsInline = true; await v.play(); let tex = null; if (this.game) { const { THREE } = await import('./core.js'); tex = new THREE.VideoTexture(v); tex.colorSpace = THREE.SRGBColorSpace; } return { video: v, texture: tex, stop: () => st.getTracks().forEach(t => t.stop()) }; }
  /** microfone: volume 0..1 em tempo real → mic(v => ...) */
  async mic(cb) { const st = await navigator.mediaDevices.getUserMedia({ audio: true }), ctx = new AudioContext(), src = ctx.createMediaStreamSource(st), an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an); const buf = new Uint8Array(an.fftSize); let run = true;
    const loop = () => { if (!run) return; an.getByteTimeDomainData(buf); let s = 0; for (const b of buf) { const x = (b - 128) / 128; s += x * x; } const v = Math.min(1, Math.sqrt(s / buf.length) * 3); this.sensors.mic = v; cb && cb(v); requestAnimationFrame(loop); }; loop();
    return { analyser: an, stop: () => { run = false; st.getTracks().forEach(t => t.stop()); ctx.close(); } }; }
  /** fala (texto → voz) */
  say(text, o = {}) { if (!globalThis.speechSynthesis) return false; const u = new SpeechSynthesisUtterance(text); u.lang = o.lang || 'pt-BR'; u.rate = o.rate ?? 1; u.pitch = o.pitch ?? 1; u.volume = o.volume ?? 1; speechSynthesis.speak(u); return true; }
  /** reconhecimento de voz: listen(texto => ..., { lang, continuous }) */
  listen(cb, o = {}) { const R = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition; if (!R) { console.warn('[Nexo] reconhecimento de voz indisponível'); return { stop() { } }; } const r = new R(); r.lang = o.lang || 'pt-BR'; r.continuous = o.continuous ?? true; r.interimResults = false; r.onresult = e => { const t = e.results[e.results.length - 1][0].transcript.trim(); cb(t); this.game && this.game.emit('speech', { text: t }); }; r.start(); return { stop: () => r.stop() }; }
  async share(o) { if (navigator.share) { try { await navigator.share(o); return true; } catch (e) { return false; } } return false; }
  async copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; } }
  async paste() { try { return await navigator.clipboard.readText(); } catch (e) { return null; } }
  async notify(title, body = '') { if (!globalThis.Notification) return false; if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return false; new Notification(title, { body }); return true; }
  /** abre arquivo(s) do usuário: openFile({ accept:'.json,image/*', text:true }) → [{ name, data }] */
  openFile(o = {}) { return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = o.accept || ''; i.multiple = !!o.multiple; i.onchange = async () => res(await Promise.all([...i.files].map(async f => ({ name: f.name, type: f.type, size: f.size, data: o.text ? await f.text() : o.url ? URL.createObjectURL(f) : await f.arrayBuffer() })))); i.click(); }); }
  /** salva/baixa um arquivo: saveFile('save.json', objeto|texto|Blob) */
  saveFile(name, data) { const b = data instanceof Blob ? data : new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type: 'application/octet-stream' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  /** captura de tela do jogo (PNG) */
  screenshot(name = 'captura.png') { const c = this.game && this.game.renderer.domElement; if (!c) return; c.toBlob(b => this.saveFile(name, b)); }
  // ---------------------------------------------------------------- Bluetooth (BLE UART: ESP32, HM-10, Nordic UART), Serial (Arduino/ESP via USB), MIDI
  /** Bluetooth LE estilo "serial": ble({ name:'ESP32', onLine: txt => ... }) → { send(txt), close() } */
  async ble(o = {}) {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth indisponível (use Chrome/Edge, ou o APK)');
    const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e', RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e', TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e', HM = 0xffe0, HMC = 0xffe1;
    const dev = await navigator.bluetooth.requestDevice(o.name ? { filters: [{ namePrefix: o.name }], optionalServices: [NUS, HM, ...(o.services || [])] } : { acceptAllDevices: true, optionalServices: [NUS, HM, ...(o.services || [])] });
    const srv = await dev.gatt.connect(); let svc, rx, tx; try { svc = await srv.getPrimaryService(NUS); rx = await svc.getCharacteristic(RX); tx = await svc.getCharacteristic(TX); } catch (e) { svc = await srv.getPrimaryService(HM); rx = tx = await svc.getCharacteristic(HMC); }
    let buf = ''; const dec = new TextDecoder(), enc = new TextEncoder(); await tx.startNotifications(); tx.addEventListener('characteristicvaluechanged', e => { buf += dec.decode(e.target.value); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); o.onLine && o.onLine(l); this.game && this.game.emit('ble', { line: l }); } o.onData && o.onData(e.target.value); });
    return { device: dev, send: async t => { const d = enc.encode(t); for (let i = 0; i < d.length; i += 20) await rx.writeValue(d.slice(i, i + 20)); }, close: () => dev.gatt.disconnect() };
  }
  /** Serial USB (Arduino/ESP): serial({ baud:115200, onLine: txt => ... }) → { send(txt), close() } */
  async serial(o = {}) {
    if (!navigator.serial) throw new Error('Web Serial indisponível (use Chrome/Edge no computador)');
    const port = await navigator.serial.requestPort(o.filters ? { filters: o.filters } : {}); await port.open({ baudRate: o.baud ?? 115200 }); const enc = new TextEncoder(), dec = new TextDecoderStream(); port.readable.pipeTo(dec.writable).catch(() => { }); const reader = dec.readable.getReader(); let buf = '', open = true;
    (async () => { while (open) { const { value, done } = await reader.read().catch(() => ({ done: true })); if (done) break; buf += value; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace('\r', ''); buf = buf.slice(i + 1); o.onLine && o.onLine(l); this.game && this.game.emit('serial', { line: l }); } } })();
    const writer = port.writable.getWriter(); return { port, send: t => writer.write(enc.encode(t)), close: async () => { open = false; try { reader.cancel(); writer.releaseLock(); await port.close(); } catch (e) { } } };
  }
  /** MIDI: midi(msg => ...) recebe [status, nota, velocidade]; devolve { send([..]) } */
  async midi(cb) { const a = await navigator.requestMIDIAccess(); for (const i of a.inputs.values()) i.onmidimessage = m => { cb && cb([...m.data]); this.game && this.game.emit('midi', { data: [...m.data] }); }; const out = [...a.outputs.values()][0]; return { send: d => out && out.send(d), access: a }; }
  dispose() { for (const f of this._ls) f(); }
}
