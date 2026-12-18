/*! Nexo · ligação ao vivo com o Nexo Studio (editor web servido pelo executável Rust).
 *
 *  Ativa sozinho quando o jogo abre com ?studio na URL (o Studio faz isso no painel de cena).
 *  - Arquivos do projeto mudaram (você, a IA ou o editor salvou) → a cena se atualiza na hora:
 *      scene.json → recarga incremental (só o que mudou); scripts/HTML → recarrega a página mantendo a câmera.
 *  - Modo edição (o Studio manda {cmd:'mode', mode:'edit'}): jogo pausado, câmera livre, clique seleciona,
 *    gizmo move/gira/escala e o Studio grava no scene.json.
 *  Protocolo postMessage (Studio → jogo): {cmd:'mode'|'select'|'transform'|'tool'|'eval'|'robo'|'focus'|'reload', ...}
 *  (jogo → Studio): {type:'ready'|'entities'|'pick'|'moved'|'log'|'robo'|'state', ...}
 */
import { THREE, PI } from './core.js';

const R2D = 180 / PI, r4 = v => Math.round(v * 1e4) / 1e4;

export function installLive(game) {
  const q = new URLSearchParams(location.search); if (!q.has('studio') && !game.opts.studio) return null;
  const parentWin = window.parent !== window ? window.parent : null;
  const post = (m) => { try { parentWin && parentWin.postMessage({ nexo: 1, ...m }, '*'); } catch (e) { } };
  const L = game.live = { mode: 'play', selected: null, gizmo: null, post };
  game.studioURL = location.origin;
  const dir = location.pathname.replace(/[^/]*$/, '');

  // ---- console → Studio
  for (const lv of ['log', 'warn', 'error']) { const orig = console[lv].bind(console); console[lv] = (...a) => { orig(...a); post({ type: 'log', level: lv, text: a.map(x => x instanceof Error ? x.stack || x.message : typeof x === 'object' ? safe(x) : String(x)).join(' ') }); }; }
  addEventListener('error', e => post({ type: 'log', level: 'error', text: `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}` }));
  addEventListener('unhandledrejection', e => post({ type: 'log', level: 'error', text: 'promessa: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason) }));

  // ---- lista de entidades para a hierarquia
  const list = () => game.entities.filter(e => e.alive && e.spec && !e.parent).map(e => ({ id: e.spec.id || null, name: e.name, type: e.type, tags: [...(e.tags || [])], position: e.object.position.toArray().map(r4), scripts: e.scripts.map(s => s.name) }));
  L.sendEntities = () => post({ type: 'entities', list: list() });

  // ---- arquivos mudaram (SSE do Studio)
  const keepCam = () => sessionStorage.setItem('nexo-live-cam', JSON.stringify({ p: game.camera.position.toArray(), q: game.camera.quaternion.toArray(), mode: L.mode, pl: game.player.position.toArray() }));
  try { const cam = JSON.parse(sessionStorage.getItem('nexo-live-cam') || 'null'); if (cam) { sessionStorage.removeItem('nexo-live-cam'); game.on('ready', () => { if (cam.pl) game.player.teleport(cam.pl); if (cam.mode === 'edit') setMode('edit', cam); }); } } catch (e) { }
  let busy = false, again = false;
  const onFile = async (path) => {
    const rel = path.startsWith(dir) ? path.slice(dir.length) : path.replace(/^\/+/, '');
    if (/^scene\.json$/i.test(rel)) { if (busy) { again = true; return; } busy = true;
      try { await game.reloadScene(dir + 'scene.json?t=' + Date.now()); L.sendEntities(); if (L.selected && !L.selected.alive) select(null); } catch (e) { console.error('[Nexo] recarga: ' + e.message); }
      busy = false; if (again) { again = false; onFile(path); } return; }
    if (/\.(js|mjs|html|css)$/i.test(rel) || /^scripts\//.test(rel)) { keepCam(); location.reload(); }
  };
  try { const es = new EventSource('/api/events?dir=' + encodeURIComponent(dir)); es.addEventListener('file', ev => { try { onFile(JSON.parse(ev.data).path); } catch (e) { } }); L.events = es; } catch (e) { }

  // ---- modo edição: câmera livre + seleção + gizmo
  let TC = null; const ensureGizmo = async () => { if (L.gizmo) return L.gizmo; if (!TC) TC = (await import('three/addons/controls/TransformControls.js')).TransformControls;
    const g = new TC(game.camera, game.renderer.domElement); g.setSize(0.9); const h = g.getHelper ? g.getHelper() : g; h.userData.helper = true; h.traverse(o => { o.userData.helper = true; }); game.scene.add(h); L.gizmo = g; L.gizmoHelper = h;
    g.addEventListener('dragging-changed', ev => { L.dragging = ev.value; if (!ev.value && L.selected) { const e = L.selected, o = e.object; if (e.body) e.body.pos.copy(o.position); e.syncColliders && e.syncColliders();
      post({ type: 'moved', id: e.spec && e.spec.id, name: e.name, position: o.position.toArray().map(r4), rotation: [o.rotation.x, o.rotation.y, o.rotation.z].map(a => r4(a * R2D)), scale: o.scale.toArray().map(r4) }); } });
    return g; };
  const outline = new THREE.BoxHelper(undefined, 0x4fc3ff); outline.userData.helper = true; outline.visible = false; outline.material.depthTest = false; game.scene.add(outline);
  const select = async (e) => { L.selected = e && e.alive ? e : null; if (!L.selected) { outline.visible = false; if (L.gizmo) L.gizmo.detach(); post({ type: 'pick', id: null, name: null }); return; }
    outline.setFromObject(e.object); outline.visible = true; if (L.mode === 'edit') (await ensureGizmo()).attach(e.object);
    post({ type: 'pick', id: e.spec && e.spec.id, name: e.name, type: e.type }); };
  L.select = select;
  game.updaters.push(() => { if (outline.visible && L.selected) outline.setFromObject(L.selected.object); });

  const setMode = (m, cam) => { L.mode = m;
    if (m === 'edit') { L._ts = game.timeScale ?? 1; game.timeScale = 0; game.player.setMode('orbit'); if (cam && cam.p) game.camera.position.fromArray(cam.p);
      if (game.state !== 'playing') game.play(); game.input.unlock && game.input.unlock(); document.body.classList.add('nexo-edit'); }
    else { if (L.gizmo) L.gizmo.detach(); outline.visible = false; game.timeScale = L._ts ?? 1; game.player.setMode(game.spec.player.mode || 'third'); document.body.classList.remove('nexo-edit'); if (game.state !== 'playing') game.play(); else game.input.lock && game.input.lock(); }
    post({ type: 'state', mode: m }); };
  L.setMode = setMode;

  // clique no viewport (modo edição) → seleciona a entidade
  const cv = game.renderer.domElement; let down = null;
  cv.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; }, true);
  cv.addEventListener('pointerup', ev => { if (L.mode !== 'edit' || L.dragging || !down) return; if (Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
    const r = cv.getBoundingClientRect(), nx = (ev.clientX - r.left) / r.width * 2 - 1, ny = -(ev.clientY - r.top) / r.height * 2 + 1;
    const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(nx, ny), game.camera);
    const hits = rc.intersectObjects(game.scene.children, true).filter(h => h.object.visible && !isHelper(h.object));
    for (const h of hits) { let o = h.object, e = null; while (o) { if (o.userData.entity) { e = o.userData.entity; } o = o.parent; } if (e) { while (e.parent) e = e.parent; select(e); return; } }
    select(null); }, true);
  const isHelper = o => { for (let p = o; p; p = p.parent) if (p.userData && p.userData.helper) return true; return false; };

  // ---- comandos do Studio
  addEventListener('message', async ev => { const m = ev.data; if (!m || !m.cmd) return;
    try {
      if (m.cmd === 'mode') setMode(m.mode);
      else if (m.cmd === 'select') select(game.entities.find(e => (m.id && e.spec && e.spec.id === m.id) || (!m.id && e.name === m.name)) || null);
      else if (m.cmd === 'tool') { const g = await ensureGizmo(); g.setMode(m.tool || 'translate'); if (m.space) g.setSpace(m.space); if (m.snap !== undefined) { g.setTranslationSnap(m.snap || null); g.setRotationSnap(m.snap ? PI / 12 : null); } }
      else if (m.cmd === 'focus') { const e = L.selected; if (e) { const b = new THREE.Box3().setFromObject(e.object), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()).length() || 2; game.player.orbitTarget && game.player.orbitTarget.copy(c); game.camera.position.copy(c).add(new THREE.Vector3(s, s * 0.7, s)); game.camera.lookAt(c); } }
      else if (m.cmd === 'eval') { let r; try { r = await (new Function('game', 'THREE', `return (async()=>{ ${m.code} })()`))(game, THREE); } catch (e) { r = 'ERRO: ' + e.message; } post({ type: 'eval', id: m.id, result: safe(r) }); }
      else if (m.cmd === 'robo') { const { runRobo } = await import('./robo.js'); const rep = await runRobo(game, m.options || {}, p => post({ type: 'robo-progress', ...p })); post({ type: 'robo', report: rep }); }
      else if (m.cmd === 'reload') { keepCam(); location.reload(); }
      else if (m.cmd === 'entities') L.sendEntities();
      else if (m.cmd === 'describe') post({ type: 'describe', text: game.describe() });
      else if (m.cmd === 'types') { const sc = await import('./scene.js'); post({ type: 'types', list: [...sc.TYPES], sons: game.sons3d ? [...(await import('./som3d.js')).ONDA_SOUNDS] : [] }); }
      else if (m.cmd === 'shot') { // captura a tela no mesmo quadro em que a engine desenhou
        const w = m.width || 960; requestAnimationFrame(() => requestAnimationFrame(() => { try { const src = game.renderer.domElement, c = document.createElement('canvas'); c.width = w; c.height = Math.round(w * src.height / src.width); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); post({ type: 'shot', id: m.id, data: c.toDataURL('image/jpeg', 0.82) }); } catch (e) { post({ type: 'shot', id: m.id, error: e.message }); } })); }
    } catch (e) { console.error('[Nexo] comando do Studio: ' + e.message); } });

  game.on('ready', () => { post({ type: 'ready', title: game.spec.title, backend: game.backend }); L.sendEntities(); });
  game.on('reload', () => L.sendEntities());
  return L;
}
function safe(x) { try { return JSON.stringify(x, (k, v) => typeof v === 'function' ? undefined : v && v.isObject3D ? '[Object3D ' + v.name + ']' : v).slice(0, 4000); } catch (e) { return String(x); } }
