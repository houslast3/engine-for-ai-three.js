// Nexo · grava um vídeo MP4 (H.264) de uma cena do jogo, renderizado pelo PRÓPRIO motor, quadro a quadro (tempo fixo).
//   node ferramentas/gravar-video.mjs <pasta-do-projeto> <cena|segundos> [saida.mp4] [--fps 30] [--size 1920x1080] [--cpu] [--visivel]
//   ex.: node ferramentas/gravar-video.mjs projetos/animacao encontro encontro.mp4 --size 1920x1080
//        node ferramentas/gravar-video.mjs projetos/zumbi 8 gameplay.mp4            (8 s do jogo como ele abre)
// Precisa de Google Chrome ou Microsoft Edge instalado. Usa a GPU; --cpu força renderização por software (lenta, mas sempre funciona).
// Por dentro: sobe o servidor do Nexo numa porta livre, abre <projeto>/index.html?gravar=<cena>&baixar=0 e salva o arquivo.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf('--' + n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; }, has = n => { const i = args.indexOf('--' + n); if (i < 0) return false; args.splice(i, 1); return true; };
const fps = +flag('fps', 30), [W, H] = flag('size', '1280x720').split('x').map(Number), cpu = has('cpu'), visible = has('visivel');
const [proj, what, outArg] = args;
if (!proj || !what) { console.log('uso: node ferramentas/gravar-video.mjs <pasta-do-projeto> <cena|segundos> [saida.mp4] [--fps 30] [--size 1280x720] [--cpu]'); process.exit(1); }
const projDir = path.resolve(proj); if (!fs.existsSync(path.join(projDir, 'index.html'))) { console.error('não achei index.html em ' + projDir); process.exit(1); }
const rel = path.relative(root, projDir).split(path.sep).join('/'); if (rel.startsWith('..')) { console.error('o projeto precisa estar dentro de ' + root); process.exit(1); }
const out = path.resolve(outArg || `${path.basename(projDir)}-${what}.mp4`);
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.error('instale o Google Chrome ou o Microsoft Edge'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

const port = await freePort(), mqtt = await freePort(), dbg = await freePort();
const server = spawn(process.execPath, [path.join(root, 'ferramentas', 'servidor-rede.mjs'), String(port)], { env: { ...process.env, NEXO_MQTT_PORT: String(mqtt) }, stdio: 'ignore' });
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-video-'));
const gpuFlags = cpu ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'];
const browser = spawn(chrome, [...(visible ? [] : ['--headless=new']), `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, ...gpuFlags, '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const quit = code => { try { browser.kill(); } catch { } try { server.kill(); } catch { } setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch { } process.exit(code); }, 400); };
process.on('SIGINT', () => quit(1));

let ws; for (let i = 0; i < 80 && !ws; i++) { try { const j = await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json(); const p = j.find(t => t.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { } if (!ws) await sleep(200); }
if (!ws) { console.error('o navegador não abriu'); quit(1); }
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result ? r.result.value : undefined; };
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result ?? m.error); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; console.error('[erro na página] ' + (d.exception?.description || d.text).slice(0, 400)); }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.error('[console] ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 400)); });
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
const url = `http://127.0.0.1:${port}/${rel}/index.html?gravar=${encodeURIComponent(what)}&baixar=0&fps=${fps}&w=${W}&h=${H}`;
console.log(`gravando ${what} de ${rel} · ${W}x${H} @ ${fps} fps · ${cpu ? 'CPU (software)' : 'GPU'}`);
await send('Page.navigate', { url });

const t0 = Date.now(); let last = '';
for (;;) {
  await sleep(1000);
  const st = await evalJS(`(() => { const g = window.game; if (window.__nexoVideoErro) return { err: window.__nexoVideoErro }; if (window.__nexoVideo) return { done: window.__nexoVideo.size };
    if (!g) return { stage: window.__nexoStage || 'carregando' }; const r = g.recording; return r ? { frame: r.frame, total: Math.round(g.cinemaDuration * r.fps) || 0, backend: g.backend } : { stage: 'preparando' }; })()`).catch(() => null);
  if (!st) continue;
  if (st.err) { console.error('\nfalhou: ' + st.err); quit(1); break; }
  if (st.done) { process.stdout.write('\n'); break; }
  const line = st.frame !== undefined ? `quadro ${st.frame}${st.total ? '/' + st.total : ''} (${st.backend})` : st.stage; if (line !== last) { process.stdout.write('\r' + line.padEnd(60)); last = line; }
  if (Date.now() - t0 > 3 * 3600e3) { console.error('\ntempo esgotado'); quit(1); break; }
}
// copia o arquivo em pedaços (base64) para fora da página
const size = await evalJS('window.__nexoVideo.size'); const parts = []; const CH = 4 * 1024 * 1024;
for (let o = 0; o < size; o += CH) { const b64 = await evalJS(`(async () => { const b = new Uint8Array(await window.__nexoVideo.slice(${o}, ${o + CH}).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); })()`); parts.push(Buffer.from(b64, 'base64')); }
fs.writeFileSync(out, Buffer.concat(parts));
console.log(`MP4 salvo: ${out} (${(size / 1048576).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
quit(0);
