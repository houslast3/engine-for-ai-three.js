/*! Nexo · rede: HTTP, WebSocket, salas multijogador (mesma rede Wi-Fi, internet ou nuvem), WebRTC P2P, MQTT (IoT/ESP), chave-valor, SQL e FTP.
 *  Servidor: `node ferramentas/servidor-rede.mjs` (estático + salas + MQTT (WS e TCP 1883) + KV + SQL + FTP). Qualquer jogo aberto pelo servidor usa-o sozinho.
 *  game.net.get(url) · game.net.post(url, dados) · game.net.join('sala', { name }) · game.net.mqtt('ws://ip:8765/mqtt') · game.net.sql('select 1')
 *  game.net.kv.set('recorde', 120) · game.net.ws('wss://...') · game.net.ftp.list('/') */

import { THREE } from './core.js';
const enc = new TextEncoder(), dec = new TextDecoder();

export class Net {
  constructor(game = null, o = {}) {
    this.game = game; this.server = o.server || (globalThis.location && /^https?:/.test(location.protocol) && !/appassets\.androidplatform\.net$/.test(location.hostname) ? location.origin : 'http://127.0.0.1:8765');
    const self = this;
    this.kv = { get: (k) => self.get(self.server + '/__net/kv/' + encodeURIComponent(k)).catch(() => null), set: (k, v) => self.post(self.server + '/__net/kv/' + encodeURIComponent(k), v), all: () => self.get(self.server + '/__net/kv') };
    this.ftp = { list: (path = '/', o = {}) => self.post(self.server + '/__net/ftp', { op: 'list', path, ...o }), get: (path, o = {}) => self.post(self.server + '/__net/ftp', { op: 'get', path, ...o }), put: (path, text, o = {}) => self.post(self.server + '/__net/ftp', { op: 'put', path, data: text, ...o }) };
  }
  /** multiplayer pronto em 1 linha: game.multiplayer({ room:'sala1', name:'Ana', avatar:{ gender:'f', hair:'#222' } })
   *  Rode `node ferramentas/servidor-rede.mjs` no PC; todos na mesma rede Wi-Fi abrem http://<ip-do-pc>:8765/<jogo>.html (o servidor mostra o IP).
   *  Sincroniza posição, direção, velocidade, ação (acenar, pegar, sentar...), voo e veículos dirigidos; chat com room.chat('oi') / tecla Enter. */
  play(o = {}) { const g = this.game, P = g.player, ls = globalThis.localStorage;
    const name = o.name || (ls && ls.nexoName) || ('Jogador ' + (100 + Math.floor(Math.random() * 900))); try { if (ls) ls.nexoName = name; } catch (e) { }
    const look = o.avatar || {}; const room = this.join(o.room || 'geral', { name, avatar: look, rate: o.rate ?? 15, server: o.server, meta: o.meta,
      extra: () => { const ch = P.character, v = P.inVehicle, x = {}; if (ch && ch.action) x.a = ch.action; if (P.flying) x.f = 1;
        if (v && v.entity) { const vo = v.object; x.v = { n: v.entity.name, p: vo.position.toArray().map(n => +n.toFixed(3)), q: vo.quaternion.toArray().map(n => +n.toFixed(4)), s: +(v.speed || 0).toFixed(2) }; } return x; } });
    const hello = to => room.send('__look', { avatar: look, name }, to); room.on('join', () => hello()); room.on('enter', p => hello(p.id));
    room.on('__look', (d, from) => { const r = room.players.get(from); if (!r || !g.spawn) return; const pos = r.entity ? r.entity.object.position.toArray() : [0, -100, 0]; if (r.entity) r.entity.destroy(); r.name = d.name || r.name;
      if (r._f && g.off) g.off('update', r._f); r._f = null; r.entity = g.spawn({ type: 'character', name: r.name, params: { ...d.avatar }, position: pos }); if (r.entity) r.entity.data.remote = from; if (r.pose) room._pose(from, r.pose); });
    room.on('pose', (d, from) => { const r = room.players.get(from), e = r && r.entity; if (!e) return; const ch = e.character;
      if (ch) { const a = d.a || null; if (a !== r._a) { r._a = a; ch.play(a || 'idle'); } ch.root.rotation.x = d.f ? -0.35 : 0; }
      if (d.v) { e.object.visible = false; const ve = g.entities.find(x => x.name === d.v.n); if (ve && !(P.inVehicle && P.inVehicle.entity === ve)) { ve._net = d.v;
          if (!ve._netF) { ve._netF = ev => { const t = ve._net; if (!t || !ve.alive || (P.inVehicle && P.inVehicle.entity === ve)) return; const k = Math.min(1, ev.dt * 10), ob = ve.object; ob.position.lerp(new THREE.Vector3(...t.p), k); ob.quaternion.slerp(new THREE.Quaternion(...t.q), k); }; g.on('update', ve._netF); } } }
      else e.object.visible = true; });
    room.chat = (text) => { room.send('__chat', { name, text }); g.ui.toast(name + ': ' + text); return room; };
    room.on('__chat', d => { g.ui.toast(d.name + ': ' + d.text); g.emit('chat', d); });
    if (o.chatKey !== false) addEventListener('keydown', ev => { if (ev.code !== (o.chatKey || 'Enter') || g.ui.blocking || ev.repeat || g.state !== 'playing') return; if (g.input.unlock) g.input.unlock(); const t = prompt('Mensagem:'); if (t) room.chat(t); if (g.input.lock) g.input.lock(); });
    if (o.server) this.use(o.server);
    this.get(this.server + '/__net/info').then(i => { if (i && i.ips && i.ips.length) { room.lan = i.ips.map(ip => `http://${ip}:${i.port}${location.pathname}`); console.log('[Nexo] na mesma rede Wi-Fi, abra: ' + room.lan.join('  ou  ')); if (o.showAddress !== false) g.ui.toast('Na mesma Wi-Fi: ' + room.lan[0], 6); } })
      .catch(() => { if (o.showAddress !== false) g.ui.toast('Multiplayer: rode "node ferramentas/servidor-rede.mjs" e abra o jogo pelo endereço que ele mostrar', 6); });
    this.room = room; return room; }
  /** salas abertas num servidor: rooms({ game:'zumbi' }) → [{ room, players:[{id,name}], meta:{ game, max, host }, server }] */
  async rooms(o = {}) { const srv = (o.server || this.server).replace(/\/$/, ''); let r;
    try { r = await this.get(srv + '/__net/rooms', { timeout: o.timeout ?? 2500 }); } catch (e) { return null; }
    const list = (Array.isArray(r) ? r : (r && r.rooms) || []).map(x => ({ ...x, server: srv, meta: x.meta || (x.players && x.players[0] && x.players[0].meta) || null }));
    return o.game ? list.filter(x => x.meta && x.meta.game === o.game) : list; }
  /** acha servidores Nexo na mesma rede (Studio ou ferramentas/servidor-rede.mjs).
   *  Ordem: o próprio endereço da página → últimos usados → varredura da sub-rede (APK: o IP vem de NexoNative.localIp()).
   *  discover({ ports:[8765, 8790], scan:true, onFound(url) }) → ['http://192.168.0.7:8765', ...] */
  async discover(o = {}) { const ports = o.ports || [8765, 8790], found = new Set(), ls = globalThis.localStorage, t = o.timeout ?? 900;
    const probe = async (url, ms = t) => { url = url.replace(/\/$/, ''); if (found.has(url)) return; try { const i = await this.get(url + '/__net/info', { timeout: ms }); if (i && (i.rooms !== undefined || i.ips)) { found.add(url); if (o.onFound) o.onFound(url, i); } } catch (e) { } };
    const here = globalThis.location && /^https?:$/.test(location.protocol) && !/appassets\.androidplatform\.net$/.test(location.hostname) ? location.origin : null;
    const saved = (() => { try { return JSON.parse(ls && ls.nexoServers || '[]'); } catch (e) { return []; } })();
    await Promise.all([here, this._custom, ...saved].filter(Boolean).map(u => probe(u, o.timeoutKnown ?? 4000)));
    let ip = null; try { const N = globalThis.NexoNative; if (N && N.localIp) ip = N.localIp(); } catch (e) { }
    if (o.scan !== false && ip && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) { const base = ip.split('.').slice(0, 3).join('.'), urls = [];
      for (let h = 1; h < 255; h++) for (const p of ports) urls.push(`http://${base}.${h}:${p}`);
      const N = o.parallel ?? 48; let k = 0; await Promise.all(Array.from({ length: N }, async () => { while (k < urls.length) await probe(urls[k++]); })); }
    const list = [...found]; try { if (ls && list.length) ls.nexoServers = JSON.stringify(list.slice(0, 6)); } catch (e) { } return list; }
  /** muda o servidor (ex.: 'http://192.168.0.10:8765' na mesma rede, ou 'https://meujogo.com') */
  use(url) { this.server = this._custom = url.replace(/\/$/, ''); return this; }
  // ---------------------------------------------------------------- HTTP
  async request(url, o = {}) { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), o.timeout ?? 15000);
    try { const r = await fetch(url, { method: o.method || 'GET', headers: { ...(o.body !== undefined && typeof o.body !== 'string' && !(o.body instanceof Blob) && !(o.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(o.headers || {}) }, body: o.body === undefined ? undefined : typeof o.body === 'string' || o.body instanceof Blob || o.body instanceof FormData ? o.body : JSON.stringify(o.body), signal: ctl.signal });
      const ct = r.headers.get('content-type') || '', data = o.raw ? await r.arrayBuffer() : ct.includes('json') ? await r.json() : await r.text(); if (!r.ok && !o.allowError) { const e = new Error('HTTP ' + r.status + ': ' + (typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200))); e.status = r.status; e.data = data; throw e; } return data; }
    finally { clearTimeout(t); } }
  get(url, o = {}) { return this.request(url, { ...o, method: 'GET' }); }
  post(url, body, o = {}) { return this.request(url, { ...o, method: 'POST', body }); }
  put(url, body, o = {}) { return this.request(url, { ...o, method: 'PUT', body }); }
  del(url, o = {}) { return this.request(url, { ...o, method: 'DELETE' }); }
  // ---------------------------------------------------------------- banco de dados (via servidor): SQLite embutido; MySQL/Postgres se configurados no servidor
  /** sql('select * from recordes where nome = ?', ['ana'], { db:'jogo' | 'mysql' | 'postgres' }) → linhas */
  sql(query, params = [], o = {}) { return this.post(this.server + '/__net/sql', { query, params, db: o.db || 'jogo' }); }
  // ---------------------------------------------------------------- WebSocket genérico (reconecta sozinho)
  ws(url, o = {}) { return new Socket(url, o); }
  // ---------------------------------------------------------------- multijogador por salas
  /** entra numa sala: join('sala1', { name:'Ana', sync:true (envia o jogador), avatars:true (mostra os outros), rate:15 }) */
  join(room = 'geral', o = {}) { return new Room(this, room, o); }
  // ---------------------------------------------------------------- MQTT (Home Assistant, ESP32, Arduino, Mosquitto, HiveMQ…)
  /** mqtt('ws://broker:8080/mqtt' | omitido = servidor Nexo, { clientId, username, password }) → { subscribe(topic, cb), publish(topic, msg), close() } */
  mqtt(url, o = {}) { return new MQTT(url || this.server.replace(/^http/, 'ws') + '/mqtt', o); }
  /** usa celulares como controle: abra nexo/controle.html?sala=X no celular (mesma rede). Joystick → movimento, botões → ações */
  controller(room = 'controle') { const r = this.join(room, { name: 'jogo', sync: false, avatars: false }), I = this.game && this.game.input, held = new Map();
    r.on('pad', d => { if (!I) return; if ('x' in d) I.stick.set(d.x || 0, d.y || 0); if (d.look) { I.mouse.dx += d.look[0] * 8; I.mouse.dy += d.look[1] * 8; } });
    r.on('btn', d => { if (!I) return; if (d.down) { I.virtualSet.add(d.action); held.set(d.action, true); } else { I.virtualSet.delete(d.action); held.delete(d.action); } this.game.emit('controller', d); });
    if (this.game) this.game.ui.toast(`Controle: abra ${this.server}/nexo/controle.html?sala=${room} no celular`, 8); return r; }
  /** WebRTC P2P (dados) entre dois jogadores de uma sala, com sinalização pela sala */
  p2p(room, peerId) { return new P2P(room, peerId); }
}

// =============================================================================================
export class Socket {
  constructor(url, o = {}) { this.url = url; this.o = o; this.handlers = {}; this.queue = []; this.open = false; this.closed = false; this._connect(); }
  _connect() { const w = this.w = new WebSocket(this.url); w.binaryType = 'arraybuffer';
    w.onopen = () => { this.open = true; for (const m of this.queue.splice(0)) w.send(m); this._emit('open'); };
    w.onmessage = e => { let d = e.data; if (typeof d === 'string' && this.o.json !== false) { try { d = JSON.parse(d); } catch (err) { } } this._emit('message', d); if (d && d.type) this._emit(d.type, d); };
    w.onclose = () => { this.open = false; this._emit('close'); if (!this.closed && this.o.reconnect !== false) setTimeout(() => this._connect(), this.o.retry ?? 1500); };
    w.onerror = () => this._emit('error'); }
  on(t, f) { (this.handlers[t] ||= []).push(f); return this; }
  _emit(t, d) { for (const f of this.handlers[t] || []) try { f(d); } catch (e) { console.error(e); } }
  send(d) { const m = typeof d === 'string' || d instanceof ArrayBuffer || ArrayBuffer.isView(d) ? d : JSON.stringify(d); if (this.open) this.w.send(m); else this.queue.push(m); return this; }
  close() { this.closed = true; this.w.close(); }
}

// =============================================================================================
export class Room {
  constructor(net, name, o = {}) {
    this.net = net; this.game = net.game; this.name = name; this.o = o; this.id = null; this.players = new Map(); this.handlers = {}; this.state = {};
    const url = (o.server || net.server).replace(/^http/, 'ws') + '/__net/room?room=' + encodeURIComponent(name) + '&name=' + encodeURIComponent(o.name || 'jogador') + (o.meta ? '&meta=' + encodeURIComponent(JSON.stringify(o.meta)) : '');
    this.sock = new Socket(url, { reconnect: o.reconnect ?? true }); this.order = [];
    // anfitrião = quem está há mais tempo na sala (todos concordam pela ordem de chegada); muda sozinho quando ele sai
    this.sock.on('welcome', m => { this.id = m.id; this.order = [...m.players.map(p => p.id), m.id]; for (const p of m.players) this._add(p); this._emit('join', { id: this.id, players: [...this.players.values()] }); this._hostCheck(); });
    this.sock.on('enter', m => { this.order.push(m.player.id); this._add(m.player); this._emit('enter', m.player); this.game && this.game.ui.toast(`${m.player.name} entrou`); });
    this.sock.on('leave', m => { this.order = this.order.filter(i => i !== m.id); const p = this.players.get(m.id); if (p) { if (p.entity) p.entity.destroy(); this.players.delete(m.id); this._emit('leave', p); this.game && this.game.ui.toast(`${p.name} saiu`); } this._hostCheck(); });
    this.sock.on('msg', m => { if (m.event === '__pose') return this._pose(m.from, m.data); if (m.event === '__state') { Object.assign(this.state, m.data); this._emit('state', this.state); return; } this._emit(m.event, m.data, m.from); });
    this.sock.on('close', () => this._emit('disconnect'));
    if (this.game && o.sync !== false) { this._t = 0; this._fn = (e) => { this._t += e.dt; if (this._t < 1 / (o.rate ?? 15) || !this.id) return; this._t = 0; const p = this.game.player; if (!p || !p.position) return; this.send('__pose', { p: p.position.toArray().map(v => +v.toFixed(3)), y: +(p.yaw ?? 0).toFixed(3), s: +(p.speed ?? (p.ctrl && Math.hypot(p.ctrl.velocity.x, p.ctrl.velocity.z)) ?? 0).toFixed(2), ...(o.extra ? o.extra() : {}) }); }; this.game.on('update', this._fn); }
  }
  /** id do anfitrião (quem simula inimigos/mundo); room.isHost diz se é você */
  get host() { return this.order[0] || this.id; }
  get isHost() { return !!this.id && this.host === this.id; }
  get connected() { return !!this.id && this.sock.open; }
  _hostCheck() { const h = this.host; if (h !== this._lastHost) { this._lastHost = h; this._emit('host', { id: h, me: h === this.id }); } }
  _add(p) { if (p.id === this.id || this.players.has(p.id)) return; const rec = { ...p, entity: null, target: null }; this.players.set(p.id, rec);
    if (this.game && this.o.avatars !== false) { rec.entity = this.game.spawn({ type: 'character', name: p.name, params: { random: hash(p.id), ...(this.o.avatar || {}) }, position: [0, -100, 0] }); if (rec.entity) rec.entity.data.remote = p.id; } }
  _pose(from, d) { const r = this.players.get(from); if (!r) return; r.pose = d; const e = r.entity; if (!e) return; const o = e.object; if (o.position.y < -50) o.position.set(...d.p); r.target = d; this._emit('pose', d, from);
    if (!r._f) { r._f = ev => { if (!r.target || !e.alive) return; const k = Math.min(1, ev.dt * 10); o.position.x += (r.target.p[0] - o.position.x) * k; o.position.y += (r.target.p[1] - o.position.y) * k; o.position.z += (r.target.p[2] - o.position.z) * k; o.rotation.y = r.target.y + Math.PI; if (e.character) e.character.speed = r.target.s; if (e.ctrl) { e.ctrl.position.copy(o.position); e.ctrl.velocity.set(0, 0, 0); e.ctrl.grounded = true; } }; this.game.on('update', r._f); } }
  on(t, f) { (this.handlers[t] ||= []).push(f); return this; }
  _emit(t, d, from) { for (const f of this.handlers[t] || []) try { f(d, from); } catch (e) { console.error(e); } }
  /** envia um evento para todos da sala (ou para um id) */
  send(event, data, to) { this.sock.send({ type: 'msg', event, data, to }); return this; }
  /** estado compartilhado da sala (mescla e espalha para todos) */
  set(data) { Object.assign(this.state, data); this.send('__state', data); return this; }
  leave() { this.sock.close(); if (this._fn) this.game.off && this.game.off('update', this._fn); for (const p of this.players.values()) if (p.entity) p.entity.destroy(); this.players.clear(); }
}
const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

// =============================================================================================
/** WebRTC data channel; sinalização pela sala */
export class P2P {
  constructor(room, peer) { this.room = room; this.peer = peer; this.handlers = {}; const pc = this.pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    pc.onicecandidate = e => e.candidate && room.send('__rtc', { ice: e.candidate }, peer);
    pc.ondatachannel = e => this._ch(e.channel);
    room.on('__rtc', async (d, from) => { if (from !== peer) return; if (d.sdp) { await pc.setRemoteDescription(d.sdp); if (d.sdp.type === 'offer') { const a = await pc.createAnswer(); await pc.setLocalDescription(a); room.send('__rtc', { sdp: pc.localDescription }, peer); } } else if (d.ice) try { await pc.addIceCandidate(d.ice); } catch (e) { } }); }
  async call() { this._ch(this.pc.createDataChannel('nexo')); const o = await this.pc.createOffer(); await this.pc.setLocalDescription(o); this.room.send('__rtc', { sdp: this.pc.localDescription }, this.peer); return this; }
  _ch(c) { this.ch = c; c.onopen = () => this._emit('open'); c.onmessage = e => { let d = e.data; try { d = JSON.parse(d); } catch (err) { } this._emit('message', d); }; }
  on(t, f) { (this.handlers[t] ||= []).push(f); return this; }
  _emit(t, d) { for (const f of this.handlers[t] || []) f(d); }
  send(d) { if (this.ch && this.ch.readyState === 'open') this.ch.send(typeof d === 'string' ? d : JSON.stringify(d)); }
  close() { this.pc.close(); }
}

// =============================================================================================
//  MQTT 3.1.1 sobre WebSocket (QoS 0/1 de publicação, assinatura com curingas + e #)
// =============================================================================================
const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
const remLen = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return o; };
export const mqttMatch = (filter, topic) => { const f = filter.split('/'), t = topic.split('/'); for (let i = 0; i < f.length; i++) { if (f[i] === '#') return true; if (f[i] !== '+' && f[i] !== t[i]) return false; } return f.length === t.length; };
export class MQTT {
  constructor(url, o = {}) { this.url = url; this.o = o; this.subs = []; this.pid = 1; this.connected = false; this.queue = []; this.handlers = {}; this._open(); }
  _open() { const w = this.w = new WebSocket(this.url, ['mqtt']); w.binaryType = 'arraybuffer'; let buf = new Uint8Array(0);
    w.onopen = () => { const id = this.o.clientId || 'nexo-' + Math.random().toString(36).slice(2, 10); let flags = 2; const pay = [...str(id)]; if (this.o.username) { flags |= 128; pay.push(...str(this.o.username)); } if (this.o.password) { flags |= 64; pay.push(...str(this.o.password)); }
      const vh = [...str('MQTT'), 4, flags, 0, this.o.keepalive ?? 30]; this._raw(0x10, [...vh, ...pay]); this._ka = setInterval(() => this._raw(0xc0, []), (this.o.keepalive ?? 30) * 900); };
    w.onmessage = e => { const d = new Uint8Array(e.data), n = new Uint8Array(buf.length + d.length); n.set(buf); n.set(d, buf.length); buf = n;
      for (;;) { if (buf.length < 2) break; let mul = 1, len = 0, i = 1, b; do { b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128 && i < buf.length); if (buf.length < i + len) break; this._packet(buf[0], buf.slice(i, i + len)); buf = buf.slice(i + len); } };
    w.onclose = () => { this.connected = false; clearInterval(this._ka); this._emit('close'); if (!this.closed) setTimeout(() => this._open(), 2000); }; }
  _raw(h, body) { const p = new Uint8Array([h, ...remLen(body.length), ...body]); if (this.w.readyState === 1) this.w.send(p); }
  _packet(h, b) { const t = h >> 4;
    if (t === 2) { this.connected = true; for (const s of this.subs) this._sub(s.filter, s.qos); for (const q of this.queue.splice(0)) this.publish(...q); this._emit('connect'); }
    else if (t === 3) { const tl = (b[0] << 8) | b[1], topic = dec.decode(b.slice(2, 2 + tl)), qos = (h >> 1) & 3; let o = 2 + tl; if (qos) { const id = (b[o] << 8) | b[o + 1]; o += 2; this._raw(0x40, [id >> 8, id & 255]); } const raw = b.slice(o), text = dec.decode(raw); let val = text; try { val = JSON.parse(text); } catch (e) { }
      for (const s of this.subs) if (mqttMatch(s.filter, topic)) s.cb(val, topic, raw); this._emit('message', { topic, message: val }); } }
  _sub(filter, qos) { const id = this.pid++ & 0xffff || 1; this._raw(0x82, [id >> 8, id & 255, ...str(filter), qos]); }
  /** assina um tópico (aceita + e #): subscribe('casa/+/temperatura', (msg, topico) => ...) */
  subscribe(filter, cb, qos = 0) { this.subs.push({ filter, cb, qos }); if (this.connected) this._sub(filter, qos); return this; }
  unsubscribe(filter) { this.subs = this.subs.filter(s => s.filter !== filter); const id = this.pid++ & 0xffff || 1; this._raw(0xa2, [id >> 8, id & 255, ...str(filter)]); return this; }
  /** publica: publish('casa/luz', 'on' | { valor: 1 }, { retain, qos }) */
  publish(topic, msg, o = {}) { if (!this.connected) { this.queue.push([topic, msg, o]); return this; } const payload = typeof msg === 'string' ? enc.encode(msg) : msg instanceof Uint8Array ? msg : enc.encode(JSON.stringify(msg)), qos = o.qos ? 1 : 0, body = [...str(topic)]; if (qos) { const id = this.pid++ & 0xffff || 1; body.push(id >> 8, id & 255); } body.push(...payload); this._raw(0x30 | (qos << 1) | (o.retain ? 1 : 0), body); return this; }
  on(t, f) { (this.handlers[t] ||= []).push(f); return this; }
  _emit(t, d) { for (const f of this.handlers[t] || []) f(d); }
  close() { this.closed = true; this._raw(0xe0, []); this.w.close(); }
}
