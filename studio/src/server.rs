//! Servidor do Nexo Studio: serve o editor web, a engine, exemplos e projetos, e oferece as APIs:
//!   /api/info · /api/projetos · /api/modelos · /api/arquivos · /api/arquivo · /api/events (SSE: arquivos mudaram)
//!   /onda/presets · /onda/render (áudio ONDA em Rust) · /api/sons/assar
//!   /api/scan (fotos → scene_ir pelo scanner PRISMA) · /api/scanner
//!   /__net/room (WebSocket: salas multijogador) · /__net/info · /__net/kv
//!   /api/apk · /api/apk/log · /api/ia/contexto

use crate::net::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

type Peer = Arc<Mutex<TcpStream>>;

pub struct State {
    pub root: PathBuf,
    pub port: u16,
    subs: Mutex<Vec<(String, Sender<String>)>>,
    snaps: Mutex<HashMap<String, HashMap<String, (u64, u64)>>>,
    rooms: Mutex<HashMap<String, Vec<(String, Value, Peer)>>>,
    next_id: Mutex<u64>,
    kv: Mutex<serde_json::Map<String, Value>>,
    onda_cache: Mutex<HashMap<String, Arc<Vec<u8>>>>,
    apk: Arc<Mutex<(bool, Vec<String>, Option<String>)>>,
    scanner_ok: Mutex<Option<bool>>,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn run(root: PathBuf, port: u16, open: bool) -> std::io::Result<()> {
    let mut chosen = None;
    for p in port..port + 30 {
        if let Ok(l) = TcpListener::bind(("0.0.0.0", p)) {
            chosen = Some((l, p));
            break;
        }
    }
    let (listener, port) = chosen.ok_or_else(|| std::io::Error::new(std::io::ErrorKind::AddrInUse, "nenhuma porta livre"))?;
    let kv_file = root.join("ferramentas").join("dados").join("kv.json");
    let kv = std::fs::read_to_string(&kv_file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    let st = Arc::new(State { root: root.clone(), port, subs: Mutex::new(vec![]), snaps: Mutex::new(HashMap::new()), rooms: Mutex::new(HashMap::new()), next_id: Mutex::new(1), kv: Mutex::new(kv), onda_cache: Mutex::new(HashMap::new()), apk: Arc::new(Mutex::new((false, vec![], None))), scanner_ok: Mutex::new(None) });
    let url = format!("http://127.0.0.1:{port}/");
    println!("\n  NEXO STUDIO  ·  {url}");
    for ip in lan_ips() {
        println!("  mesma rede Wi-Fi (celular / multijogador): http://{ip}:{port}/");
    }
    println!("  pasta: {}\n  Deixe esta janela aberta. Feche para desligar.\n", root.display());
    // observador de arquivos (eventos ao vivo para o editor e para o jogo)
    {
        let st = st.clone();
        std::thread::spawn(move || watcher(st));
    }
    // mantém todo projeto de projetos/ pronto para rodar sozinho (nexo/ + jogar.bat), inclusive os criados por IA/fora do editor
    {
        let st = st.clone();
        std::thread::spawn(move || preparer(st));
    }
    if open {
        open_browser(&url);
    }
    for s in listener.incoming().flatten() {
        let st = st.clone();
        std::thread::spawn(move || {
            let mut s = s;
            let _ = s.set_nodelay(true);
            if let Some(req) = read_request(&mut s) {
                handle(&st, s, req);
            }
        });
    }
    Ok(())
}

pub fn open_browser(url: &str) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

pub fn lan_ips() -> Vec<String> {
    // truque sem dependências: um socket UDP "conectado" revela o IP local da rota padrão
    let mut v = vec![];
    if let Ok(u) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if u.connect("8.8.8.8:80").is_ok() {
            if let Ok(a) = u.local_addr() {
                let ip = a.ip().to_string();
                if ip != "0.0.0.0" {
                    v.push(ip);
                }
            }
        }
    }
    v
}

/// caminho de URL → arquivo dentro da raiz (sem "..")
fn safe_path(st: &State, url: &str) -> Option<PathBuf> {
    let rel = url.trim_start_matches('/');
    if rel.split(['/', '\\']).any(|c| c == "..") || rel.contains(':') {
        return None;
    }
    Some(st.root.join(rel))
}
fn writable(url: &str) -> bool {
    let u = url.trim_start_matches('/');
    (u.starts_with("projetos/") || u.starts_with("exemplos/")) && !u.contains("/build/")
}

fn handle(st: &Arc<State>, mut s: TcpStream, req: Request) {
    if req.method == "OPTIONS" {
        return respond(&mut s, 204, "text/plain", b"");
    }
    let p = req.path.clone();
    let r = match p.as_str() {
        "/" | "/studio" | "/studio/" => return serve_file(&mut s, &st.root.join("studio").join("web").join("index.html")),
        "/api/info" => info(st),
        "/api/projetos" => projetos(st, &req),
        "/api/modelos" => Ok(json!(crate::templates::all().iter().enumerate().map(|(i, t)| json!({"id": i, "nome": t.0, "descricao": t.2})).collect::<Vec<_>>())),
        "/api/arquivos" => arquivos(st, &req),
        "/api/arquivo" => return arquivo(st, &mut s, &req),
        "/api/events" => return events(st, s, &req),
        "/onda/presets" => return respond(&mut s, 200, "application/json; charset=utf-8", onda::presets_json().as_bytes()),
        "/onda/render" => return onda_render(st, &mut s, &req),
        "/api/sons/assar" => assar(st, &req),
        "/api/scan" => scan(st, &req),
        "/api/scanner" => Ok(json!({"ok": scanner_ok(st), "pasta": st.root.join("modulos").join("scanner").display().to_string()})),
        "/api/apk" => apk_start(st, &req),
        "/api/export" => exportar(st, &req),
        "/api/apk/log" => {
            let a = st.apk.lock().unwrap();
            Ok(json!({"ocupado": a.0, "log": a.1, "apk": a.2}))
        }
        "/api/ia/contexto" => return respond(&mut s, 200, "text/plain; charset=utf-8", ia_contexto(st).as_bytes()),
        "/__net/room" => return room(st, s, &req),
        "/__net/info" | "/__net/rooms" => {
            let rooms = st.rooms.lock().unwrap();
            Ok(json!({"ips": lan_ips(), "port": st.port, "lan": lan_ips().iter().map(|ip| format!("http://{ip}:{}/", st.port)).collect::<Vec<_>>(),
                "rooms": rooms.iter().map(|(k, v)| json!({"room": k, "players": v.iter().map(|x| x.1.clone()).collect::<Vec<_>>(), "meta": v.first().map(|x| x.1["meta"].clone()).unwrap_or(Value::Null)})).collect::<Vec<_>>()}))
        }
        _ if p.starts_with("/__net/kv") => kv(st, &req),
        _ if p.starts_with("/__net/") => Err((501, "esta rota (SQL/FTP/MQTT) fica no servidor Node: node ferramentas/servidor-rede.mjs".to_string())),
        _ if p.starts_with("/studio/") => return serve_file(&mut s, &st.root.join("studio").join("web").join(p.trim_start_matches("/studio/"))),
        _ => match safe_path(st, &p) {
            Some(f) => {
                // projetos importam ./nexo/… : sem cópia local, usa a engine da raiz
                if !f.exists() {
                    if let Some(i) = p.find("/nexo/") {
                        if i > 0 {
                            return serve_file(&mut s, &st.root.join("nexo").join(&p[i + 6..]));
                        }
                    }
                }
                return serve_file(&mut s, &f);
            }
            None => Err((403, "caminho proibido".into())),
        },
    };
    match r {
        Ok(v) => json(&mut s, 200, &v),
        Err((c, m)) => json(&mut s, c, &json!({"erro": m})),
    }
}

type R = Result<Value, (u16, String)>;
fn bad(m: impl Into<String>) -> (u16, String) {
    (400, m.into())
}

fn serve_file(s: &mut TcpStream, f: &Path) {
    let f = if f.is_dir() { f.join("index.html") } else { f.to_path_buf() };
    match std::fs::read(&f) {
        Ok(d) => respond(s, 200, mime(&f.to_string_lossy()), &d),
        Err(_) => respond(s, 404, "text/plain; charset=utf-8", format!("não encontrado: {}", f.display()).as_bytes()),
    }
}

fn info(st: &State) -> R {
    Ok(json!({"nome": "Nexo Studio", "versao": env!("CARGO_PKG_VERSION"), "raiz": st.root.display().to_string(), "porta": st.port, "ips": lan_ips(),
        "lan": lan_ips().iter().map(|ip| format!("http://{ip}:{}/", st.port)).collect::<Vec<_>>(), "onda": onda::presets().len()}))
}

fn mtime(p: &Path) -> u64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn projetos(st: &State, req: &Request) -> R {
    let base = st.root.join("projetos");
    if req.method == "POST" {
        let b = req.json();
        let nome = b["nome"].as_str().unwrap_or("novo-jogo").trim().to_string();
        let pasta: String = nome.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>().trim_matches('-').to_string();
        if pasta.is_empty() {
            return Err(bad("nome inválido"));
        }
        let dir = base.join(&pasta);
        if dir.join("scene.json").exists() {
            return Err((409, format!("já existe: projetos/{pasta}")));
        }
        let t = crate::templates::all();
        let idx = (b["modelo"].as_u64().unwrap_or(1) as usize).min(t.len() - 1);
        let mut scene = (t[idx].1)();
        ensure_ids(&mut scene);
        crate::project::create_project(&dir, &nome, &scene, &st.root.join("nexo")).map_err(|e| (500, e))?;
        return Ok(json!({"caminho": format!("/projetos/{pasta}/")}));
    }
    let mut list = vec![];
    if let Ok(rd) = std::fs::read_dir(&base) {
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_dir() || !p.join("index.html").exists() {
                continue;
            }
            let n = e.file_name().to_string_lossy().to_string();
            if n == "build" {
                continue;
            }
            let titulo = std::fs::read_to_string(p.join("scene.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["title"].as_str().map(String::from)).unwrap_or(n.clone());
            list.push(json!({"nome": n, "titulo": titulo, "caminho": format!("/projetos/{n}/"), "tipo": "projeto", "mtime": mtime(&p.join("scene.json"))}));
        }
    }
    if base.join("index.html").exists() && base.join("scene.json").exists() {
        list.push(json!({"nome": "(raiz de projetos)", "titulo": "projetos/", "caminho": "/projetos/", "tipo": "projeto", "mtime": mtime(&base.join("scene.json"))}));
    }
    list.sort_by(|a, b| b["mtime"].as_u64().cmp(&a["mtime"].as_u64()));
    if let Ok(rd) = std::fs::read_dir(st.root.join("exemplos")) {
        let mut ex: Vec<_> = rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".html") && n != "index.html").collect();
        ex.sort();
        for n in ex {
            list.push(json!({"nome": n, "titulo": n.trim_end_matches(".html"), "caminho": format!("/exemplos/{n}"), "tipo": "exemplo"}));
        }
    }
    Ok(json!(list))
}

/// todo objeto da cena precisa de id (o editor e a recarga ao vivo usam o id)
pub fn ensure_ids(scene: &mut Value) {
    let mut n = 0;
    fn walk(list: &mut Value, n: &mut usize) {
        if let Some(a) = list.as_array_mut() {
            for o in a {
                if o.get("id").and_then(|v| v.as_str()).map(|s| s.is_empty()).unwrap_or(true) {
                    *n += 1;
                    let t = o["type"].as_str().unwrap_or("obj").to_string();
                    o["id"] = json!(format!("{t}_{n}"));
                }
                if o.get("children").is_some() {
                    walk(&mut o["children"], n);
                }
            }
        }
    }
    walk(&mut scene["objects"], &mut n);
}

fn list_dir(dir: &Path, base: &Path, depth: usize, out: &mut Vec<Value>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    v.sort_by_key(|p| (!p.is_dir(), p.file_name().map(|s| s.to_string_lossy().to_lowercase())));
    let eh_projeto = dir.join("scene.json").is_file() && dir.join("index.html").is_file();
    for p in v {
        let n = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        if n.starts_with('.') || n == "node_modules" || n == "target" || n == "build" || n == "app-ios" || n == "export" {
            continue;
        }
        // a cópia local da engine (projeto/nexo) é gerida pelo Studio: não aparece na árvore de arquivos
        if eh_projeto && n == "nexo" {
            continue;
        }
        let rel = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        let md = std::fs::metadata(&p).ok();
        out.push(json!({"path": rel, "dir": p.is_dir(), "size": md.as_ref().map(|m| m.len()).unwrap_or(0), "mtime": mtime(&p)}));
        if p.is_dir() && depth < 5 {
            list_dir(&p, base, depth + 1, out);
        }
    }
}

fn arquivos(st: &State, req: &Request) -> R {
    let dir = req.q("dir").unwrap_or("/projetos/");
    let d = safe_path(st, dir).ok_or(bad("dir inválido"))?;
    let mut out = vec![];
    list_dir(&d, &d, 0, &mut out);
    Ok(json!(out))
}

fn arquivo(st: &State, s: &mut TcpStream, req: &Request) {
    let Some(path) = req.q("path") else { return json(s, 400, &json!({"erro": "faltou path"})) };
    let Some(f) = safe_path(st, path) else { return json(s, 403, &json!({"erro": "caminho proibido"})) };
    match req.method.as_str() {
        "GET" => serve_file(s, &f),
        "POST" | "PUT" => {
            if !writable(path) {
                return json(s, 403, &json!({"erro": "só dá para gravar em projetos/ e exemplos/"}));
            }
            let mut body = req.body.clone();
            // scene.json: garante ids e JSON válido
            if f.file_name().map(|n| n == "scene.json").unwrap_or(false) {
                match serde_json::from_slice::<Value>(&body) {
                    Ok(mut v) => {
                        ensure_ids(&mut v);
                        body = serde_json::to_vec_pretty(&v).unwrap();
                    }
                    Err(e) => return json(s, 400, &json!({"erro": format!("scene.json inválido: {e}")})),
                }
            }
            if let Some(par) = f.parent() {
                let _ = std::fs::create_dir_all(par);
            }
            match std::fs::write(&f, &body) {
                Ok(_) => json(s, 200, &json!({"ok": true, "bytes": body.len()})),
                Err(e) => json(s, 500, &json!({"erro": e.to_string()})),
            }
        }
        "DELETE" => {
            if !writable(path) {
                return json(s, 403, &json!({"erro": "só dá para apagar em projetos/ e exemplos/"}));
            }
            let r = if f.is_dir() { std::fs::remove_dir_all(&f) } else { std::fs::remove_file(&f) };
            match r {
                Ok(_) => json(s, 200, &json!({"ok": true})),
                Err(e) => json(s, 500, &json!({"erro": e.to_string()})),
            }
        }
        _ => json(s, 405, &json!({"erro": "método"})),
    }
}

// ------------------------------------------------------------------ eventos ao vivo (SSE)
fn events(st: &Arc<State>, mut s: TcpStream, req: &Request) {
    let mut dir = req.q("dir").unwrap_or("/projetos/").to_string();
    if !dir.ends_with('/') {
        dir = dir.rsplit_once('/').map(|x| x.0.to_string() + "/").unwrap_or("/".into());
    }
    let (tx, rx): (Sender<String>, Receiver<String>) = channel();
    st.subs.lock().unwrap().push((dir.clone(), tx));
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *\r\nConnection: keep-alive\r\n\r\nretry: 1000\n\n";
    if s.write_all(head.as_bytes()).is_err() {
        return;
    }
    loop {
        let msg = match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(m) => m,
            Err(RecvTimeoutError::Timeout) => ": ping\n\n".into(),
            Err(_) => break,
        };
        if s.write_all(msg.as_bytes()).and_then(|_| s.flush()).is_err() {
            break;
        }
    }
}

fn snapshot(dir: &Path) -> HashMap<String, (u64, u64)> {
    let mut out = HashMap::new();
    fn rec(d: &Path, base: &Path, depth: usize, out: &mut HashMap<String, (u64, u64)>) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with('.') || n == "build" || n == "node_modules" || n == "target" || n == "app-ios" || n == "export" {
                continue;
            }
            if p.is_dir() {
                if depth < 6 {
                    rec(&p, base, depth + 1, out);
                }
            } else if let Ok(m) = e.metadata() {
                let t = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
                out.insert(p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/"), (t, m.len()));
            }
        }
    }
    rec(dir, dir, 0, &mut out);
    out
}

fn watcher(st: Arc<State>) {
    loop {
        std::thread::sleep(Duration::from_millis(250));
        let dirs: Vec<String> = {
            let mut subs = st.subs.lock().unwrap();
            // tira assinantes mortos (canal fechado)
            subs.retain(|(_, tx)| tx.send(String::new()).is_ok());
            let mut d: Vec<String> = subs.iter().map(|x| x.0.clone()).collect();
            d.sort();
            d.dedup();
            d
        };
        for dir in dirs {
            let Some(p) = safe_path(&st, &dir) else { continue };
            let now = snapshot(&p);
            let mut snaps = st.snaps.lock().unwrap();
            let changed: Vec<String> = match snaps.get(&dir) {
                Some(old) => {
                    let mut c: Vec<String> = now.iter().filter(|(k, v)| old.get(*k) != Some(v)).map(|(k, _)| k.clone()).collect();
                    c.extend(old.keys().filter(|k| !now.contains_key(*k)).cloned());
                    c
                }
                None => vec![],
            };
            snaps.insert(dir.clone(), now);
            drop(snaps);
            if changed.is_empty() {
                continue;
            }
            let subs = st.subs.lock().unwrap();
            for f in changed {
                let full = format!("{dir}{f}");
                let ev = format!("event: file\ndata: {}\n\n", json!({"path": full, "t": now_ms()}));
                for (d, tx) in subs.iter() {
                    if full.starts_with(d.as_str()) {
                        let _ = tx.send(ev.clone());
                    }
                }
            }
        }
    }
}

/// varre projetos/ de tempos em tempos e garante engine local (nexo/) + jogar.bat + servidor.mjs em cada projeto
fn preparer(st: Arc<State>) {
    let engine = st.root.join("nexo");
    loop {
        if let Ok(rd) = std::fs::read_dir(st.root.join("projetos")) {
            for e in rd.flatten() {
                let p = e.path();
                let n = e.file_name().to_string_lossy().to_string();
                if !p.is_dir() || n.starts_with('.') || n == "build" || n == "export" {
                    continue;
                }
                if !p.join("index.html").is_file() || !p.join("scene.json").is_file() {
                    continue;
                }
                let _ = crate::project::prepare(&p, &engine);
            }
        }
        std::thread::sleep(Duration::from_millis(2000));
    }
}

// ------------------------------------------------------------------ ONDA (áudio)
fn render_opts(req: &Request) -> onda::RenderOpts {
    let mut o = onda::RenderOpts::default();
    let f = |k: &str| req.q(k).and_then(|v| v.parse::<f32>().ok());
    if let Some(v) = req.q("seed").and_then(|v| v.parse::<u32>().ok()) {
        o.seed = v;
    }
    if let Some(v) = f("duration").or(f("dur")) {
        o.duration = Some(v.clamp(0.05, 600.0));
    }
    if let Some(v) = f("pitch") {
        o.pitch = v.clamp(0.25, 4.0);
    }
    if let Some(v) = f("gain") {
        o.gain = v.clamp(0.0, 4.0);
    }
    if let Some(v) = f("pan") {
        o.pan = v.clamp(-1.0, 1.0);
    }
    if let Some(v) = f("reverb") {
        o.reverb = Some(v.clamp(0.0, 1.0));
    }
    if let Some(v) = f("sr") {
        o.sr = v.clamp(8000.0, 96000.0);
    }
    o
}

fn render_wav(st: &State, id: &str, req: &Request) -> Option<Arc<Vec<u8>>> {
    let key = format!("{id}|{:?}", {
        let mut q: Vec<_> = req.query.iter().filter(|(k, _)| k.as_str() != "id" && k.as_str() != "format").collect();
        q.sort();
        q
    });
    if let Some(b) = st.onda_cache.lock().unwrap().get(&key) {
        return Some(b.clone());
    }
    let s = onda::render_any(id, &render_opts(req))?;
    let wav = Arc::new(onda::encode_wav(&s, 16));
    st.onda_cache.lock().unwrap().insert(key, wav.clone());
    Some(wav)
}

fn onda_render(st: &State, s: &mut TcpStream, req: &Request) {
    let id = req.q("id").or(req.q("preset")).unwrap_or("").to_string();
    if id.is_empty() {
        return json(s, 400, &json!({"erro": "faltou id"}));
    }
    let t = std::time::Instant::now();
    match render_wav(st, &id, req) {
        Some(w) => respond_h(s, 200, "audio/wav", &w, &format!("X-Onda-Ms: {}\r\nX-Onda-Id: {id}\r\n", t.elapsed().as_millis())),
        None => json(s, 404, &json!({"erro": format!("som desconhecido: {id}")})),
    }
}

/// grava os sons usados num projeto em <dir>/sons/<id>.wav + sons.json (para jogar offline / APK)
fn assar(st: &State, req: &Request) -> R {
    let b = req.json();
    let dir = b["dir"].as_str().ok_or(bad("faltou dir"))?;
    if !writable(dir) {
        return Err((403, "dir fora de projetos/ e exemplos/".into()));
    }
    let proj = safe_path(st, dir).ok_or(bad("dir inválido"))?;
    // ids pedidos pelo editor + tudo que a cena/scripts/engine usam (passos, cliques, portas…)
    let mut ids: Vec<String> = b["ids"].as_array().cloned().unwrap_or_default().iter().filter_map(|v| v.as_str().map(String::from)).collect();
    ids.extend(crate::project::used_sounds(&proj));
    ids.sort();
    ids.dedup();
    crate::project::bake_sounds(&proj.join("sons"), &ids, 48000.0, &|_s| {}).map_err(|e| (500, e))?;
    let _ = st;
    Ok(json!({"ok": true, "sons": ids}))
}

// ------------------------------------------------------------------ scanner (PRISMA 3D, Python)
fn python() -> String {
    std::env::var("NEXO_PYTHON").unwrap_or_else(|_| "python".into())
}
fn hide(c: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    let _ = c;
}
fn scanner_ok(st: &State) -> bool {
    if let Some(v) = *st.scanner_ok.lock().unwrap() {
        return v;
    }
    let mut c = std::process::Command::new(python());
    c.args(["-c", "import onnxruntime, cv2, numpy, scipy"]);
    hide(&mut c);
    let ok = c.output().map(|o| o.status.success()).unwrap_or(false) && st.root.join("modulos").join("scanner").join("backend").join("cli.py").exists();
    *st.scanner_ok.lock().unwrap() = Some(ok);
    ok
}

fn scan(st: &State, req: &Request) -> R {
    if req.method != "POST" {
        return Err((405, "use POST multipart com files".into()));
    }
    if !scanner_ok(st) {
        return Err((501, "scanner indisponível: instale Python 3.10+ e rode  pip install -r modulos/scanner/backend/requirements.txt".into()));
    }
    let parts = multipart(req);
    let tmp = std::env::temp_dir().join(format!("nexo-scan-{}", now_ms()));
    std::fs::create_dir_all(&tmp).map_err(|e| (500, e.to_string()))?;
    let (mut fotos, mut mode, mut name, mut dir) = (vec![], "fast".to_string(), "Ambiente escaneado".to_string(), None::<String>);
    for (i, (k, file, data)) in parts.into_iter().enumerate() {
        match (k.as_str(), file) {
            (_, Some(fname)) => {
                let ext = fname.rsplit('.').next().unwrap_or("jpg").to_lowercase();
                let p = tmp.join(format!("foto{i}.{}", if ["jpg", "jpeg", "png", "webp"].contains(&ext.as_str()) { ext } else { "jpg".into() }));
                std::fs::write(&p, data).map_err(|e| (500, e.to_string()))?;
                fotos.push(p);
            }
            ("mode", None) => mode = String::from_utf8_lossy(&data).to_string(),
            ("name", None) => name = String::from_utf8_lossy(&data).to_string(),
            ("dir", None) => dir = Some(String::from_utf8_lossy(&data).to_string()),
            _ => {}
        }
    }
    if fotos.is_empty() {
        return Err(bad("nenhuma foto recebida (campo files)"));
    }
    let out = tmp.join("saida");
    let run = |mode: &str| {
        let mut c = std::process::Command::new(python());
        c.current_dir(st.root.join("modulos").join("scanner")).args(["-m", "backend.cli"]).args(&fotos).args(["--mode", mode, "--name", &name, "--out"]).arg(&out);
        hide(&mut c);
        c.output()
    };
    let mut o = run(&mode).map_err(|e| (500, e.to_string()))?;
    if !out.join("scene_ir.json").exists() && mode != "fast" {
        o = run("fast").map_err(|e| (500, e.to_string()))?; // o modo pesado pode falhar em máquinas sem memória: cai para o rápido
    }
    let ir = std::fs::read_to_string(out.join("scene_ir.json")).map_err(|_| (500, format!("scanner falhou: {}", String::from_utf8_lossy(&o.stdout).lines().chain(String::from_utf8_lossy(&o.stderr).lines()).rev().take(8).collect::<Vec<_>>().join(" | "))))?;
    if let Some(d) = dir.filter(|d| writable(d)) {
        if let Some(p) = safe_path(st, &d) {
            let sd = p.join("scans");
            let _ = std::fs::create_dir_all(&sd);
            let slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
            let _ = std::fs::write(sd.join(format!("{}.json", slug.trim_matches('-'))), &ir);
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    serde_json::from_str(&ir).map_err(|e| (500, e.to_string()))
}

// ------------------------------------------------------------------ multijogador (salas WebSocket, mesmo protocolo do servidor Node)
fn room(st: &Arc<State>, mut s: TcpStream, req: &Request) {
    if !ws_accept(&mut s, req, None) {
        return respond(&mut s, 400, "text/plain", b"esperado WebSocket");
    }
    let name = req.q("room").unwrap_or("geral").to_string();
    let id = {
        let mut n = st.next_id.lock().unwrap();
        *n += 1;
        format!("p{}", *n)
    };
    let mut player = json!({"id": id, "name": req.q("name").unwrap_or("jogador")});
    // metadados da sala/jogador (jogo, máximo de jogadores…): aparecem em /__net/rooms para a tela de salas
    if let Some(m) = req.q("meta").and_then(|m| serde_json::from_str::<Value>(m).ok()) { player["meta"] = m; }
    let me: Peer = Arc::new(Mutex::new(s.try_clone().unwrap()));
    let send = |p: &Peer, v: &str| {
        let _ = p.lock().unwrap().write_all(&ws_frame(1, v.as_bytes()));
    };
    {
        let mut rooms = st.rooms.lock().unwrap();
        let r = rooms.entry(name.clone()).or_default();
        send(&me, &json!({"type": "welcome", "id": id, "players": r.iter().map(|x| x.1.clone()).collect::<Vec<_>>()}).to_string());
        let enter = json!({"type": "enter", "player": player}).to_string();
        for (_, _, p) in r.iter() {
            send(p, &enter);
        }
        r.push((id.clone(), player.clone(), me.clone()));
        println!("sala \"{name}\": {} entrou ({})", player["name"].as_str().unwrap_or(""), r.len());
    }
    while let Some((_op, data)) = ws_read(&mut s) {
        let Ok(m) = serde_json::from_slice::<Value>(&data) else { continue };
        if m["type"] != "msg" {
            continue;
        }
        let out = json!({"type": "msg", "event": m["event"], "data": m["data"], "from": id}).to_string();
        let to = m["to"].as_str().map(String::from);
        let peers: Vec<Peer> = st.rooms.lock().unwrap().get(&name).map(|r| r.iter().filter(|x| x.0 != id && to.as_ref().map(|t| *t == x.0).unwrap_or(true)).map(|x| x.2.clone()).collect()).unwrap_or_default();
        for p in peers {
            send(&p, &out);
        }
    }
    let mut rooms = st.rooms.lock().unwrap();
    if let Some(r) = rooms.get_mut(&name) {
        r.retain(|x| x.0 != id);
        let leave = json!({"type": "leave", "id": id}).to_string();
        for (_, _, p) in r.iter() {
            send(p, &leave);
        }
        println!("sala \"{name}\": {} saiu ({})", player["name"].as_str().unwrap_or(""), r.len());
        if r.is_empty() {
            rooms.remove(&name);
        }
    }
}

fn kv(st: &State, req: &Request) -> R {
    let key = req.path.trim_start_matches("/__net/kv").trim_start_matches('/').to_string();
    let mut kv = st.kv.lock().unwrap();
    if key.is_empty() {
        return Ok(Value::Object(kv.clone()));
    }
    match req.method.as_str() {
        "GET" => return Ok(kv.get(&key).cloned().unwrap_or(Value::Null)),
        "DELETE" => {
            kv.remove(&key);
        }
        _ => {
            kv.insert(key, serde_json::from_slice(&req.body).unwrap_or_else(|_| json!(String::from_utf8_lossy(&req.body))));
        }
    }
    let f = st.root.join("ferramentas").join("dados");
    let _ = std::fs::create_dir_all(&f);
    let _ = std::fs::write(f.join("kv.json"), serde_json::to_string_pretty(&Value::Object(kv.clone())).unwrap());
    Ok(json!({"ok": true}))
}

// ------------------------------------------------------------------ exportar para web
/// gera <projeto>/export/ pronto para publicar (projeto + engine + sons ONDA + jogar.bat) e devolve a URL local
fn exportar(st: &State, req: &Request) -> R {
    if req.method != "POST" {
        return Err((405, "use POST { dir: '/projetos/<nome>/' }".into()));
    }
    let b = req.json();
    let dir = b["dir"].as_str().ok_or(bad("faltou dir (ex.: /projetos/meu-jogo/)"))?;
    let limpo = dir.trim_matches('/');
    if !limpo.starts_with("projetos/") || limpo.split('/').count() != 2 {
        return Err(bad("exporte a partir de um projeto em projetos/<nome>/"));
    }
    let proj = safe_path(st, &format!("/{limpo}/")).ok_or(bad("dir inválido"))?;
    if !proj.join("index.html").is_file() || !proj.join("scene.json").is_file() {
        return Err(bad(format!("{limpo}/ não é um projeto Nexo (precisa de index.html e scene.json)")));
    }
    let engine = st.root.join("nexo");
    crate::project::prepare(&proj, &engine).map_err(|e| (500, e))?;
    let out = proj.join("export");
    let n = crate::project::export(&proj, &engine, &out).map_err(|e| (500, e))?;
    let ids = crate::project::used_sounds(&proj);
    let (k, bytes) = crate::project::bake_sounds(&out.join("sons"), &ids, 44100.0, &|_s| {}).map_err(|e| (500, e))?;
    Ok(json!({
        "ok": true,
        "pasta": format!("{limpo}/export"),
        "url": format!("/{limpo}/export/"),
        "raiz_url": format!("/{limpo}/"),
        "bat": format!("{limpo}/export/jogar.bat"),
        "arquivos": n,
        "sons": k,
        "bytes_sons": bytes,
    }))
}

// ------------------------------------------------------------------ APK
fn apk_start(st: &State, req: &Request) -> R {
    let b = req.json();
    let dir = b["dir"].as_str().ok_or(bad("faltou dir (ex.: /projetos/meu-jogo/)"))?;
    let proj = safe_path(st, dir).ok_or(bad("dir inválido"))?;
    if !proj.join("index.html").exists() {
        return Err(bad("o APK é gerado de uma pasta de projeto (projetos/<nome>/)"));
    }
    {
        let mut a = st.apk.lock().unwrap();
        if a.0 {
            return Err((409, "já está gerando um APK".into()));
        }
        *a = (true, vec!["procurando Android SDK e JDK…".into()], None);
    }
    let engine = st.root.join("nexo");
    let apk = st.apk.clone();
    let (nome, pacote, retrato) = (b["nome"].as_str().unwrap_or("Jogo").to_string(), b["pacote"].as_str().unwrap_or("").to_string(), b["retrato"].as_bool().unwrap_or(false));
    std::thread::spawn(move || {
        let mut ui = crate::apk::ApkUi::default();
        ui.detect();
        ui.app_name = nome;
        if !pacote.is_empty() {
            ui.package = pacote;
        }
        ui.install = false;
        if retrato {
            ui.orientation = 1;
        }
        let log = apk.clone();
        let r = ui.build_web(&proj, &engine, &move |s: String| log.lock().unwrap().1.push(s));
        let mut a = apk.lock().unwrap();
        a.0 = false;
        match r {
            Ok(p) => {
                a.1.push(format!("✔ APK pronto: {}", p.display()));
                a.2 = Some(p.display().to_string());
            }
            Err(e) => a.1.push(format!("✘ {e}")),
        }
    });
    Ok(json!({"ok": true}))
}

// ------------------------------------------------------------------ contexto para a IA
fn ia_contexto(st: &State) -> String {
    let mut out = String::new();
    for f in ["AGENTS.md"] {
        if let Ok(t) = std::fs::read_to_string(st.root.join(f)) {
            out += &t;
            out += "\n\n";
        }
    }
    if let Ok(rd) = std::fs::read_dir(st.root.join("skills")) {
        let mut v: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        v.sort();
        for d in v {
            if let Ok(t) = std::fs::read_to_string(d.join("SKILL.md")) {
                out += &format!("\n\n===== skills/{}/SKILL.md =====\n", d.file_name().unwrap().to_string_lossy());
                out += &t;
            }
        }
    }
    out
}
