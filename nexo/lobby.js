/*! Nexo · tela de salas (multijogador na mesma rede).
 *  Aparece no lugar do menu inicial quando a cena tem "multiplayer": { "lobby": true, "game": "zumbi", "max": 4 }.
 *  Mostra o nome do jogador, as salas abertas nos servidores Nexo da rede (Studio ou ferramentas/servidor-rede.mjs),
 *  "Criar sala", "Jogar sozinho" e "Opções". Por código: const escolha = await game.lobby({ game:'zumbi', max:4 })
 *  → { mode:'solo' } | { mode:'multi', room, server, name }. */
const CSS = `
.nx-screen[data-name=lobby]{overflow-y:auto;align-items:flex-start}
.nx-lobby{width:min(620px,100%);margin:auto 0}
.nx-lobby .nx-title{font-size:clamp(34px,4.8vw,60px)}.nx-lobby .nx-sub{margin-bottom:22px}
.nx-lrow{display:flex;gap:10px;align-items:center;margin:0 0 14px;flex-wrap:wrap}
.nx-lrow label{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--nx-dim);min-width:92px}
.nx-in{all:unset;flex:1;min-width:160px;padding:8px 12px;border:1px solid var(--nx-line);background:rgba(6,8,12,.55);font-size:15px;color:var(--nx-ink);border-radius:3px}
.nx-in:focus{border-color:var(--nx-accent)}
.nx-act{all:unset;cursor:pointer;padding:8px 16px;border:1px solid var(--nx-accent);color:var(--nx-accent);font-size:14px;border-radius:3px;white-space:nowrap}
.nx-act:hover,.nx-act:focus-visible{background:var(--nx-accent);color:var(--nx-bg)}
.nx-act[disabled]{opacity:.35;pointer-events:none}
.nx-lhead{display:flex;justify-content:space-between;align-items:baseline;margin:22px 0 8px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--nx-dim)}
.nx-lhead span:last-child{letter-spacing:0;text-transform:none}
.nx-rooms{display:flex;flex-direction:column;gap:4px;max-height:34vh;overflow:auto;margin-bottom:16px}
.nx-room{all:unset;cursor:pointer;display:grid;grid-template-columns:1fr auto auto;gap:14px;align-items:center;padding:10px 12px;border:1px solid var(--nx-line);background:rgba(6,8,12,.45);border-radius:3px}
.nx-room:hover,.nx-room:focus-visible{border-color:var(--nx-accent)}
.nx-room b{font-weight:500;font-size:16px}.nx-room small{display:block;color:var(--nx-dim);font-size:12px;margin-top:2px}
.nx-room .n{font:13px var(--nx-mono);color:var(--nx-dim)}.nx-room .go{color:var(--nx-accent);font-size:14px}
.nx-room[disabled]{opacity:.4;pointer-events:none}
.nx-empty{padding:12px;border:1px dashed var(--nx-line);color:var(--nx-dim);font-size:14px;line-height:1.5;border-radius:3px}
`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function installLobby(game) {
  game.lobby = (o = {}) => new Promise(resolve => {
    if (!document.getElementById('nx-lobby-css')) { const st = document.createElement('style'); st.id = 'nx-lobby-css'; st.textContent = CSS; document.head.appendChild(st); }
    const ui = game.ui, net = game.net, ls = globalThis.localStorage, spec = game.spec || {}, max = o.max ?? 4, gameId = o.game || spec.title || 'nexo';
    let name = (ls && ls.nexoName) || 'Jogador ' + (100 + Math.floor(Math.random() * 900)), servers = [], scanning = true, timer = null, done = false;
    const s = ui.screen('lobby', 'nx-scrim'); s.innerHTML = '';
    s.insertAdjacentHTML('beforeend', `<div class="nx-card nx-lobby">
      <h1 class="nx-title">${o.title ?? spec.title ?? ''}</h1>${(o.subtitle ?? spec.subtitle) ? `<p class="nx-sub">${esc(o.subtitle ?? spec.subtitle)}</p>` : ''}
      <div class="nx-lrow"><label for="nx-lname">Seu nome</label><input id="nx-lname" class="nx-in" maxlength="20"></div>
      <div class="nx-lhead"><span>Salas na sua rede</span><span class="nx-lstat">procurando…</span></div>
      <div class="nx-rooms"></div>
      <div class="nx-lrow"><label for="nx-lroom">Nova sala</label><input id="nx-lroom" class="nx-in" maxlength="28"><button class="nx-act nx-lcreate">Criar sala</button></div>
      <div class="nx-lrow nx-lsrv" style="display:none"><label for="nx-lsrv">Servidor</label><input id="nx-lsrv" class="nx-in" placeholder="192.168.0.7:8765"><button class="nx-act nx-lconn">Conectar</button></div>
      <div class="nx-menu"><button class="nx-btn nx-lsolo">Jogar sozinho</button><button class="nx-btn nx-lopt">Opções</button></div>
      ${o.keys ? `<div class="nx-keys">${o.keys.map(([k, d]) => `<div><b>${esc(k)}</b>${esc(d)}</div>`).join('')}</div>` : ''}
    </div>`);
    const $ = q => s.querySelector(q), list = $('.nx-rooms'), stat = $('.nx-lstat'), inName = $('#nx-lname'), inRoom = $('#nx-lroom'), btnCreate = $('.nx-lcreate');
    inName.value = name; inRoom.value = 'Sala de ' + name;
    inName.addEventListener('input', () => { const old = 'Sala de ' + name; name = inName.value.trim() || name; try { if (ls) ls.nexoName = name; } catch (e) { } if (inRoom.value === old) inRoom.value = 'Sala de ' + name; });
    const finish = r => { if (done) return; done = true; clearInterval(timer); ui.hideScreens(); resolve(r); };
    const join = (room, server) => { game.audio.play('click'); finish({ mode: 'multi', room, server, name, meta: { game: gameId, max, host: name } }); };
    $('.nx-lsolo').onclick = () => { game.audio.play('click'); finish({ mode: 'solo', name }); };
    $('.nx-lopt').onclick = () => game.options(() => ui.show('lobby'));
    btnCreate.onclick = () => { const r = inRoom.value.trim(); if (!r || !servers.length) return; join(r + ' #' + Math.random().toString(36).slice(2, 5), servers[0]); };
    inRoom.addEventListener('keydown', e => { if (e.key === 'Enter') btnCreate.click(); });
    $('.nx-lconn').onclick = async () => { let u = $('#nx-lsrv').value.trim(); if (!u) return; if (!/^https?:/.test(u)) u = 'http://' + u; if (!/:\d+$/.test(u.replace(/\/$/, ''))) u = u.replace(/\/$/, '') + ':8765';
      stat.textContent = 'conectando…'; const r = await net.rooms({ server: u }); if (r) { servers = [u.replace(/\/$/, '')]; try { ls.nexoServers = JSON.stringify(servers); } catch (e) { } refresh(); } else stat.textContent = 'não respondeu: ' + u; };
    const render = rooms => {
      list.innerHTML = ''; btnCreate.toggleAttribute('disabled', !servers.length); $('.nx-lsrv').style.display = servers.length || scanning ? 'none' : '';
      if (!rooms.length) { list.insertAdjacentHTML('beforeend', `<div class="nx-empty">${scanning ? 'Procurando servidores Nexo na rede…' : servers.length ? 'Nenhuma sala aberta ainda. Crie uma: quem estiver na mesma Wi-Fi vê a sala aqui.' : 'Nenhum servidor na rede. No PC, abra o Nexo Studio (ou <code>node ferramentas/servidor-rede.mjs</code>) e abra o jogo pelo endereço que ele mostrar, ou digite o endereço abaixo.'}</div>`); return; }
      for (const r of rooms) { const n = (r.players || []).length, full = n >= ((r.meta && r.meta.max) || max), host = (r.meta && r.meta.host) || (r.players[0] && r.players[0].name) || '', label = r.room.replace(/ #\w+$/, '');
        const b = document.createElement('button'); b.className = 'nx-room'; if (full) b.setAttribute('disabled', '');
        b.innerHTML = `<div><b>${esc(label)}</b><small>criada por ${esc(host)} · ${esc(r.server.replace(/^https?:\/\//, ''))}</small></div><span class="n">${n}/${(r.meta && r.meta.max) || max}</span><span class="go">${full ? 'cheia' : 'Entrar'}</span>`;
        b.onclick = () => join(r.room, r.server); list.appendChild(b); } };
    let tick = 0; const rediscover = () => { if (scanning) return; scanning = true; net.discover({ scan: (tick % 6) === 0, onFound: u => { if (!servers.includes(u)) { servers.push(u); refresh(); } } }).then(() => { scanning = false; }); };
    const refresh = async () => { if (done) return; if (!servers.length && ++tick % 3 === 0) rediscover(); const all = []; for (const sv of servers) { const r = await net.rooms({ server: sv, game: gameId }); if (r) all.push(...r); }
      stat.textContent = scanning ? 'procurando…' : servers.length ? `${all.length} sala${all.length === 1 ? '' : 's'} · ${servers.map(x => x.replace(/^https?:\/\//, '')).join(', ')}` : 'sem servidor'; render(all); };
    render([]); ui.show('lobby'); game.state = 'menu'; game.input.unlock(); ui.showHUD(false);
    net.discover({ onFound: u => { if (!servers.includes(u)) { servers.push(u); refresh(); } } }).then(l => { scanning = false; for (const u of l) if (!servers.includes(u)) servers.push(u); refresh(); });
    timer = setInterval(refresh, 2000);
  });
}
