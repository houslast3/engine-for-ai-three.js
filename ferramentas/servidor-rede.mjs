// Nexo · servidor de rede (sem dependências): arquivos do projeto + salas multijogador (WebSocket) + broker MQTT (WebSocket e TCP 1883)
// + chave-valor + SQL (SQLite embutido; MySQL/Postgres opcionais) + ponte FTP.
//   node ferramentas/servidor-rede.mjs [porta=8765]
// Variáveis opcionais: NEXO_TOKEN (exige ?token= ou cabeçalho x-nexo-token nas rotas de dados), NEXO_MQTT_PORT (1883),
//   NEXO_MYSQL=mysql://user:senha@host/db (precisa `npm i mysql2`), NEXO_PG=postgres://user:senha@host/db (precisa `npm i pg`),
//   NEXO_FTP=ftp://user:senha@host:21 (servidor FTP padrão da ponte)
import http from 'node:http'; import net from 'node:net'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), port = +process.argv[2] || 8765, dataDir = path.join(root, 'ferramentas', 'dados');
fs.mkdirSync(dataDir, { recursive: true });
const TOKEN = process.env.NEXO_TOKEN || '';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm', '.ico': 'image/x-icon' };
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// ------------------------------------------------------------------------------------------- KV
const kvFile = path.join(dataDir, 'kv.json'); let KV = {}; try { KV = JSON.parse(fs.readFileSync(kvFile, 'utf8')); } catch (e) { }
let kvT = null; const kvSave = () => { clearTimeout(kvT); kvT = setTimeout(() => fs.writeFileSync(kvFile, JSON.stringify(KV, null, 1)), 300); };

// ------------------------------------------------------------------------------------------- SQL
let sqlite = null; const dbs = new Map();
async function sql(body) {
  const { query, params = [], db = 'jogo' } = body; if (!query) throw new Error('faltou "query"');
  const isRead = /^\s*(select|pragma|with|show|explain)/i.test(query);
  if (db === 'mysql' || (process.env.NEXO_MYSQL && db === 'mysql')) { const m = await import('mysql2/promise').catch(() => { throw new Error('instale: npm i mysql2'); }); if (!dbs.has('mysql')) dbs.set('mysql', await m.createConnection(process.env.NEXO_MYSQL)); const [rows] = await dbs.get('mysql').execute(query, params); return rows; }
  if (db === 'postgres' || db === 'pg') { const m = await import('pg').catch(() => { throw new Error('instale: npm i pg'); }); if (!dbs.has('pg')) { const c = new m.default.Client({ connectionString: process.env.NEXO_PG }); await c.connect(); dbs.set('pg', c); } let i = 0; const r = await dbs.get('pg').query(query.replace(/\?/g, () => '$' + (++i)), params); return isRead ? r.rows : { changes: r.rowCount }; }
  if (!sqlite) sqlite = await import('node:sqlite');
  const name = db.replace(/[^a-z0-9_-]/gi, '') || 'jogo'; if (!dbs.has(name)) dbs.set(name, new sqlite.DatabaseSync(path.join(dataDir, name + '.db')));
  const st = dbs.get(name).prepare(query); if (isRead) return st.all(...params); const r = st.run(...params); return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

// ------------------------------------------------------------------------------------------- FTP (cliente mínimo, modo passivo)
async function ftp(body) {
  const u = new URL(body.url || process.env.NEXO_FTP || `ftp://${body.user || 'anonymous'}:${body.pass || 'nexo@'}@${body.host || '127.0.0.1'}:${body.port || 21}`);
  const s = net.connect(+u.port || 21, u.hostname); s.setEncoding('utf8'); let buf = '', waiters = [];
  s.on('data', d => { buf += d; let m; while ((m = buf.match(/^(\d{3}) .*\r?\n/m))) { const idx = buf.indexOf(m[0]) + m[0].length, line = buf.slice(0, idx); buf = buf.slice(idx); const w = waiters.shift(); if (w) w(line); } });
  const next = () => new Promise(r => waiters.push(r)), cmd = async c => { s.write(c + '\r\n'); return next(); };
  const pasv = async () => { const r = await cmd('PASV'), n = r.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/); if (!n) throw new Error('FTP: ' + r); return net.connect(+n[5] * 256 + +n[6], n.slice(1, 5).join('.')); };
  const collect = d => new Promise(r => { const ch = []; d.on('data', c => ch.push(c)); d.on('end', () => r(Buffer.concat(ch))); });
  try { await next(); await cmd('USER ' + decodeURIComponent(u.username || 'anonymous')); await cmd('PASS ' + decodeURIComponent(u.password || 'nexo@')); await cmd('TYPE I');
    if (body.op === 'list') { const d = await pasv(), p = collect(d); await cmd('LIST ' + (body.path || '/')); const out = (await p).toString('utf8'); await next(); return out.split(/\r?\n/).filter(Boolean); }
    if (body.op === 'get') { const d = await pasv(), p = collect(d); await cmd('RETR ' + body.path); const out = await p; await next(); return body.base64 ? out.toString('base64') : out.toString('utf8'); }
    if (body.op === 'put') { const d = await pasv(); const r = cmd('STOR ' + body.path); d.end(body.base64 ? Buffer.from(body.data, 'base64') : String(body.data ?? '')); await r; await next(); return { ok: true }; }
    throw new Error('op deve ser list|get|put');
  } finally { s.end('QUIT\r\n'); }
}

// ------------------------------------------------------------------------------------------- WebSocket (RFC 6455, mínimo)
function wsAccept(req, sock, onMsg, onClose, proto) {
  const key = req.headers['sec-websocket-key']; const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n${proto ? 'Sec-WebSocket-Protocol: ' + proto + '\r\n' : ''}\r\n`);
  let buf = Buffer.alloc(0), frag = []; const c = { alive: true,
    send(data, bin = false) { if (!c.alive) return; const p = Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)); const op = bin || Buffer.isBuffer(data) ? 2 : 1; let h; if (p.length < 126) h = Buffer.from([0x80 | op, p.length]); else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(p.length, 2); } else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); } sock.write(Buffer.concat([h, p])); },
    close() { if (!c.alive) return; c.alive = false; try { sock.end(Buffer.from([0x88, 0])); } catch (e) { } onClose && onClose(); } };
  sock.on('data', d => { buf = Buffer.concat([buf, d]);
    for (;;) { if (buf.length < 2) break; const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80; let len = buf[1] & 127, o = 2; if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); o = 10; }
      const mk = masked ? buf.slice(o, o + 4) : null; o += masked ? 4 : 0; if (buf.length < o + len) break; let p = buf.slice(o, o + len); if (mk) { p = Buffer.from(p); for (let i = 0; i < p.length; i++) p[i] ^= mk[i & 3]; } buf = buf.slice(o + len);
      if (op === 8) { c.close(); return; } if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, p.length]), p])); continue; } if (op === 10) continue;
      frag.push(p); if (!fin) continue; const all = Buffer.concat(frag); frag = []; onMsg(all, op === 1 || (op === 0 && false)); } });
  sock.on('close', () => { if (c.alive) { c.alive = false; onClose && onClose(); } }); sock.on('error', () => c.close());
  return c;
}

// ------------------------------------------------------------------------------------------- salas
const rooms = new Map(); let nextId = 1;
function roomJoin(req, sock, q) {
  const name = q.get('room') || 'geral', id = 'p' + (nextId++), player = { id, name: q.get('name') || 'jogador' };
  try { const m = q.get('meta'); if (m) player.meta = JSON.parse(m); } catch (e) { } // metadados (jogo, máx. de jogadores) → /__net/rooms
  if (!rooms.has(name)) rooms.set(name, new Map()); const room = rooms.get(name);
  const c = wsAccept(req, sock, (buf) => { let m; try { m = JSON.parse(buf.toString('utf8')); } catch (e) { return; } if (m.type === 'msg') { const out = JSON.stringify({ type: 'msg', event: m.event, data: m.data, from: id }); for (const [pid, o] of room) if (pid !== id && (!m.to || m.to === pid)) o.c.send(out); } },
    () => { room.delete(id); for (const o of room.values()) o.c.send({ type: 'leave', id }); if (!room.size) rooms.delete(name); log(`sala "${name}": ${player.name} saiu (${room.size})`); });
  c.send({ type: 'welcome', id, players: [...room.values()].map(o => o.player) }); for (const o of room.values()) o.c.send({ type: 'enter', player }); room.set(id, { c, player }); log(`sala "${name}": ${player.name} entrou (${room.size})`);
}

// ------------------------------------------------------------------------------------------- broker MQTT (3.1.1, QoS 0/1, retain, curingas)
const mqttClients = new Set(), retained = new Map();
const match = (f, t) => { const a = f.split('/'), b = t.split('/'); for (let i = 0; i < a.length; i++) { if (a[i] === '#') return true; if (a[i] !== '+' && a[i] !== b[i]) return false; } return a.length === b.length; };
const rl = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return o; };
const pkt = (h, body) => Buffer.from([h, ...rl(body.length), ...body]);
function mqttSession(send, label) {
  const cl = { subs: [], id: '?', send }; mqttClients.add(cl); let buf = Buffer.alloc(0);
  const publish = (topic, payload, retain) => { if (retain) { if (payload.length) retained.set(topic, payload); else retained.delete(topic); } const t = Buffer.from(topic); const body = Buffer.concat([Buffer.from([t.length >> 8, t.length & 255]), t, payload]); for (const o of mqttClients) if (o.subs.some(f => match(f, topic))) o.send(pkt(0x30, body)); };
  const onData = d => { buf = Buffer.concat([buf, d]);
    for (;;) { if (buf.length < 2) break; let mul = 1, len = 0, i = 1, b; do { b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128 && i < buf.length); if (buf.length < i + len) break; const h = buf[0], p = buf.slice(i, i + len); buf = buf.slice(i + len); const t = h >> 4;
      if (t === 1) { const pl = p.readUInt16BE(0), o = 2 + pl + 4, il = p.readUInt16BE(o); cl.id = p.slice(o + 2, o + 2 + il).toString(); send(pkt(0x20, [0, 0])); log(`MQTT ${label}: ${cl.id} conectou`); }
      else if (t === 3) { const tl = p.readUInt16BE(0), topic = p.slice(2, 2 + tl).toString(), qos = (h >> 1) & 3; let o = 2 + tl; if (qos) { send(pkt(0x40, [p[o], p[o + 1]])); o += 2; } publish(topic, p.slice(o), h & 1); }
      else if (t === 8) { const id = [p[0], p[1]], codes = []; let o = 2; while (o < p.length) { const l = p.readUInt16BE(o), f = p.slice(o + 2, o + 2 + l).toString(); o += 2 + l; const q = p[o++]; cl.subs.push(f); codes.push(Math.min(q, 1)); for (const [tp, pl] of retained) if (match(f, tp)) { const tb = Buffer.from(tp); send(pkt(0x31, Buffer.concat([Buffer.from([tb.length >> 8, tb.length & 255]), tb, pl]))); } } send(pkt(0x90, [...id, ...codes])); }
      else if (t === 10) { let o = 2; while (o < p.length) { const l = p.readUInt16BE(o), f = p.slice(o + 2, o + 2 + l).toString(); o += 2 + l; cl.subs = cl.subs.filter(x => x !== f); } send(pkt(0xb0, [p[0], p[1]])); }
      else if (t === 12) send(pkt(0xd0, []));
      else if (t === 14) { mqttClients.delete(cl); } } };
  return { onData, close: () => mqttClients.delete(cl) };
}

// ------------------------------------------------------------------------------------------- HTTP
const readBody = req => new Promise((res, rej) => { const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => { const t = Buffer.concat(ch).toString('utf8'); try { res(t ? JSON.parse(t) : null); } catch (e) { res(t); } }); req.on('error', rej); });
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
const okToken = (req, u) => !TOKEN || req.headers['x-nexo-token'] === TOKEN || u.searchParams.get('token') === TOKEN;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let p = decodeURIComponent(u.pathname);
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE' }); return res.end(); }
  if (p.startsWith('/__net/')) {
    if (!okToken(req, u)) return json(res, 401, { error: 'token inválido' });
    try {
      if (p === '/__net/kv') return json(res, 200, KV);
      if (p.startsWith('/__net/kv/')) { const k = p.slice(10); if (req.method === 'GET') return json(res, 200, KV[k] ?? null); if (req.method === 'DELETE') { delete KV[k]; kvSave(); return json(res, 200, { ok: true }); } KV[k] = await readBody(req); kvSave(); return json(res, 200, { ok: true }); }
      if (p === '/__net/sql') return json(res, 200, await sql(await readBody(req)));
      if (p === '/__net/ftp') return json(res, 200, await ftp(await readBody(req)));
      if (p === '/__net/rooms' || p === '/__net/info') { const list = [...rooms].map(([n, r]) => { const ps = [...r.values()].map(o => o.player); return { room: n, players: ps, meta: (ps[0] && ps[0].meta) || null }; });
        return json(res, 200, { server: 'nexo-rede', ips: lanIPs(), port, lan: lanIPs().map(ip => `http://${ip}:${port}/`), mqtt: { ws: `/mqtt`, tcp: mqttPort }, rooms: list }); }
      return json(res, 404, { error: 'rota desconhecida' });
    } catch (e) { return json(res, 500, { error: e.message }); }
  }
  if (p.endsWith('/')) p += 'index.html';
  let f = path.join(root, p);
  // projetos usam ./nexo/nexo.js: se a pasta do projeto não tiver a engine, serve a da raiz (igual ao Nexo Studio)
  if (!fs.existsSync(f) && p.includes('/nexo/')) f = path.join(root, 'nexo', p.slice(p.indexOf('/nexo/') + 6));
  if (!f.startsWith(root) || f.includes(path.join('ferramentas', 'dados'))) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('não encontrado'); } res.writeHead(200, { 'Content-Type': types[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); });
});
server.on('upgrade', (req, sock) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__net/room') { if (!okToken(req, u)) return sock.destroy(); return roomJoin(req, sock, u.searchParams); }
  if (u.pathname === '/mqtt') { let s; const c = wsAccept(req, sock, buf => s.onData(buf), () => s && s.close(), 'mqtt'); s = mqttSession(b => c.send(b, true), 'ws'); return; }
  sock.destroy();
});
const lanIPs = () => Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
const mqttPort = +(process.env.NEXO_MQTT_PORT || 1883);
server.listen(port, '0.0.0.0', () => {
  log(`Nexo rede: http://127.0.0.1:${port}/`); for (const ip of lanIPs()) log(`  mesma rede Wi-Fi: http://${ip}:${port}/`);
  log(`  salas: ws://<ip>:${port}/__net/room · MQTT WebSocket: ws://<ip>:${port}/mqtt · KV/SQL/FTP: /__net/*${TOKEN ? ' (com token)' : ''}`);
});
const tcp = net.createServer(sock => { const s = mqttSession(b => sock.write(b), 'tcp'); sock.on('data', d => s.onData(d)); sock.on('close', () => s.close()); sock.on('error', () => s.close()); });
tcp.on('error', e => log(`MQTT TCP ${mqttPort} indisponível (${e.code}) — use o MQTT por WebSocket`)); tcp.listen(mqttPort, '0.0.0.0', () => log(`  MQTT TCP (ESP32/Arduino/PubSubClient): <ip>:${mqttPort}`));
