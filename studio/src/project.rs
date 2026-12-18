//! Projetos: pasta com index.html + scene.json + scripts/. Criar, preparar (engine + jogar.bat), exportar.
//!
//! Toda pasta de jogo Nexo (projeto ou export) é autossuficiente:
//!   - `nexo/`          cópia da engine (o index.html importa ./nexo/nexo.js)
//!   - `jogar.bat`      sobe um servidor local e abre o jogo no navegador (dois cliques)
//!   - `servidor.mjs`   servidor estático local sem dependências (usado pelo jogar.bat quando há Node)
//!   - `LEIA-ME.txt`    instruções de teste local e de publicação em servidor estático

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const SCENE_FILE: &str = "scene.json";
/// pastas/arquivos que nunca entram numa pasta de distribuição
const LIXO: &[&str] = &["nexo", "build", "app-ios", "export", "target", "node_modules"];

/// procura a pasta da engine (nexo/nexo.js) perto do executável ou do diretório atual
pub fn find_engine_dir() -> Option<PathBuf> {
    let mut starts = vec![];
    if let Ok(e) = std::env::current_exe() {
        starts.push(e);
    }
    if let Ok(c) = std::env::current_dir() {
        starts.push(c);
    }
    for s in starts {
        let mut p: Option<&Path> = Some(s.as_path());
        while let Some(d) = p {
            let cand = d.join("nexo");
            if cand.join("nexo.js").is_file() {
                return Some(cand);
            }
            p = d.parent();
        }
    }
    None
}

pub fn index_html(title: &str) -> String {
    let t = title.replace('<', "&lt;");
    format!(
        r#"<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>{t}</title>
<script type="importmap">
{{ "imports": {{
  "three": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.webgpu.min.js",
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.webgpu.min.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.tsl.min.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"
}} }}
</script>
</head>
<body style="margin:0;background:#07090d">
<script type="module">
  // Gerado pelo Nexo Editor. A cena fica em scene.json; scripts em scripts/Nome.js
  import {{ Nexo }} from './nexo/nexo.js';
  window.game = await Nexo.create({{ scene: 'scene.json' }});
  // ganchos de jogo extras podem ser escritos aqui, ex.: game.on('read', e => game.toast(e.title));
</script>
</body>
</html>
"#
    )
}

pub const SCRIPT_TEMPLATE: &str = r#"// Script do Nexo: anexe ao objeto no Inspetor (Scripts > +).
// this.entity = objeto, this.game = jogo, this.params = parâmetros do inspetor.
export default {
  params: { velocidade: 1 },
  start() {
    // chamado uma vez quando o jogo começa
  },
  update(dt) {
    // chamado todo quadro; dt em segundos
    this.entity.object.rotation.y += dt * this.params.velocidade;
  },
  onInteract(player) {
    // jogador apertou E olhando para o objeto
    this.game.toast('Você usou ' + this.entity.name);
  },
  onTrigger(other, entered) {
    // para objetos do tipo trigger
  },
};
"#;

pub fn create_project(dir: &Path, title: &str, scene: &Value, engine: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir.join("scripts")).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("index.html"), index_html(title)).map_err(|e| e.to_string())?;
    let mut s = scene.clone();
    s["title"] = json!(title);
    std::fs::write(dir.join(SCENE_FILE), serde_json::to_string_pretty(&s).unwrap()).map_err(|e| e.to_string())?;
    let ex = dir.join("scripts").join("Girar.js");
    if !ex.exists() {
        std::fs::write(ex, SCRIPT_TEMPLATE).map_err(|e| e.to_string())?;
    }
    prepare(dir, engine)?; // já nasce jogável e publicável: nexo/ + jogar.bat + servidor.mjs
    Ok(())
}

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<usize> {
    std::fs::create_dir_all(dst)?;
    let mut n = 0;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let p = e.path();
        let nome = e.file_name().to_string_lossy().to_string();
        if nome.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            n += copy_dir(&p, &dst.join(e.file_name()))?;
        } else {
            std::fs::copy(&p, dst.join(e.file_name()))?;
            n += 1;
        }
    }
    Ok(n)
}

/// copia só o que falta ou mudou (tamanho diferente ou origem mais nova que o destino)
fn copy_if_changed(src: &Path, dst: &Path) -> std::io::Result<()> {
    if let (Ok(a), Ok(b)) = (std::fs::metadata(src), std::fs::metadata(dst)) {
        if a.len() == b.len() {
            if let (Ok(ta), Ok(tb)) = (a.modified(), b.modified()) {
                if ta <= tb {
                    return Ok(());
                }
            }
        }
    }
    if let Some(p) = dst.parent() {
        std::fs::create_dir_all(p)?;
    }
    std::fs::copy(src, dst)?;
    Ok(())
}

fn sync_dir(src: &Path, dst: &Path, only_changed: bool) -> std::io::Result<usize> {
    std::fs::create_dir_all(dst)?;
    let mut n = 0;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let p = e.path();
        let to = dst.join(e.file_name());
        if p.is_dir() {
            n += sync_dir(&p, &to, only_changed)?;
        } else {
            if only_changed {
                copy_if_changed(&p, &to)?;
            } else {
                std::fs::copy(&p, &to)?;
            }
            n += 1;
        }
    }
    Ok(n)
}

fn write_changed(path: &Path, content: &str) -> Result<(), String> {
    if std::fs::read_to_string(path).ok().as_deref() == Some(content) {
        return Ok(());
    }
    std::fs::write(path, content).map_err(|e| format!("gravar {}: {e}", path.display()))
}

fn sanitize_nome(s: &str) -> String {
    let n: String = s
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.') { c } else { '-' })
        .collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() { "jogo".into() } else { n }
}

fn scene_title(dir: &Path, fallback: &str) -> String {
    std::fs::read_to_string(dir.join(SCENE_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["title"].as_str().map(String::from))
        .unwrap_or_else(|| fallback.to_string())
}

/// atalho de dois cliques: sobe o servidor local (Node com servidor.mjs ou Python) e abre o navegador
pub fn jogar_bat(nome: &str) -> String {
    let nome = sanitize_nome(nome);
    r#"@echo off
chcp 65001 >nul
title Nexo - __NOME__
cd /d "%~dp0"
set PORTA=%~1
if "%PORTA%"=="" set PORTA=8090
echo.
echo  __NOME__ - Nexo
echo.
where node >nul 2>nul
if not errorlevel 1 goto node
where python >nul 2>nul
if not errorlevel 1 goto python
where py >nul 2>nul
if not errorlevel 1 goto py
echo  ERRO: nao encontrei Node.js nem Python.
echo  Instale um deles (nodejs.org ou python.org) e execute jogar.bat de novo.
pause
exit /b 1
:node
node servidor.mjs %PORTA%
goto fim
:python
echo  Abrindo http://127.0.0.1:%PORTA%/ no navegador...
start "" "http://127.0.0.1:%PORTA%/"
python -m http.server %PORTA% --bind 127.0.0.1
goto fim
:py
echo  Abrindo http://127.0.0.1:%PORTA%/ no navegador...
start "" "http://127.0.0.1:%PORTA%/"
py -m http.server %PORTA% --bind 127.0.0.1
:fim
pause
"#
    .replace("__NOME__", &nome)
    .replace('\n', "\r\n")
}

/// servidor estático local do jogo (Node.js, sem dependências): serve a pasta onde ele está
pub const SERVIDOR_MJS: &str = r##"// Servidor local do jogo Nexo (sem dependencias). Uso: node servidor.mjs [porta] [--sem-navegador]
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const base = parseInt(args.find(a => /^\d+$/.test(a)) || process.env.PORTA || '8090', 10) || 8090;
const abrir = !args.includes('--sem-navegador');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml',
};

const servidor = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('405 Metodo nao permitido');
    }
    let rel = '/';
    try { rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch (e) { }
    const alvo = path.normalize(path.join(root, rel));
    if (alvo !== root && !alvo.startsWith(root + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('403');
    }
    let arq = alvo, st = await stat(arq).catch(() => null);
    if (st && st.isDirectory()) { arq = path.join(alvo, 'index.html'); st = await stat(arq).catch(() => null); }
    if (!st || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 - nao encontrado: ' + rel);
    }
    const ext = path.extname(arq).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' || ext === '.json' ? 'no-store' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(arq).on('error', () => res.destroy()).pipe(res);
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String((e && e.message) || e));
  }
});

function abrirNavegador(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => { });
}

let porta = base, tentativas = 0;
servidor.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && tentativas++ < 20) { porta++; servidor.listen(porta, '127.0.0.1'); }
  else { console.error('ERRO no servidor local: ' + e.message); process.exit(1); }
});
servidor.on('listening', () => {
  const url = `http://127.0.0.1:${porta}/`;
  console.log(`\n  Jogo disponivel em ${url}\n  Deixe esta janela aberta enquanto joga. Feche-a (ou Ctrl+C) para desligar.\n`);
  if (abrir) abrirNavegador(url);
});
servidor.listen(porta, '127.0.0.1');
"##;

pub fn leia_me(titulo: &str, nome: &str) -> String {
    format!(
        r#"{titulo} — jogo Nexo pronto para jogar e publicar
=====================================================

JOGAR NO SEU PC
  Dê dois cliques em jogar.bat: ele sobe um servidor local (Node.js ou Python) e abre o jogo no navegador.
  Não abra index.html direto (file://): o navegador bloqueia módulos e fetch.

PUBLICAR NA INTERNET (qualquer servidor estático)
  Envie TODO o conteúdo desta pasta para a raiz (ou uma subpasta) do servidor:
  index.html, scene.json, scripts/, sons/ (e vozes/, scans/ se existirem), nexo/ ...
  GitHub Pages, Netlify, Vercel, Cloudflare Pages ou qualquer Nginx/Apache servem sem configuração extra.
  jogar.bat, servidor.mjs, LEIA-ME.txt e .nexo-export são só para teste local; pode enviar junto ou ignorar.

IMPORTANTE
  Mantenha a pasta nexo/ ao lado do index.html: o jogo importa ./nexo/nexo.js.
  Esta pasta ({nome}) já contém tudo o que o jogo precisa para rodar.
"#
    )
}

/// deixa a pasta do projeto pronta para rodar sozinha e para publicar:
/// sincroniza nexo/ com a engine e gera jogar.bat + servidor.mjs + LEIA-ME.txt
pub fn prepare(project: &Path, engine: &Path) -> Result<usize, String> {
    if !project.join("index.html").is_file() || !project.join(SCENE_FILE).is_file() {
        return Err(format!("{} não é um projeto Nexo (precisa de index.html e scene.json)", project.display()));
    }
    if !engine.join("nexo.js").is_file() {
        return Err(format!("engine não encontrada em {}", engine.display()));
    }
    let nome = project.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "jogo".into());
    let titulo = scene_title(project, &nome);
    let n = sync_dir(engine, &project.join("nexo"), true).map_err(|e| format!("copiar engine para {}: {e}", project.join("nexo").display()))?;
    write_changed(&project.join("jogar.bat"), &jogar_bat(&nome))?;
    write_changed(&project.join("servidor.mjs"), SERVIDOR_MJS)?;
    write_changed(&project.join("LEIA-ME.txt"), &leia_me(&titulo, &nome))?;
    Ok(n)
}

/// exporta o jogo como pasta independente e pronta para publicar em qualquer servidor estático:
/// copia o projeto + engine (nexo/) + jogar.bat + servidor.mjs + LEIA-ME.txt.
/// Se `out` já existir, só é substituída quando foi criada antes pelo export (marcador .nexo-export) ou está vazia.
pub fn export(project: &Path, engine: &Path, out: &Path) -> Result<usize, String> {
    if !project.join("index.html").is_file() || !project.join(SCENE_FILE).is_file() {
        return Err(format!("{} não é um projeto Nexo (precisa de index.html e scene.json)", project.display()));
    }
    if !engine.join("nexo.js").is_file() {
        return Err(format!("engine não encontrada em {}", engine.display()));
    }
    let proj_abs = std::path::absolute(project).map_err(|e| e.to_string())?;
    let out_abs = std::path::absolute(out).map_err(|e| e.to_string())?;
    if out_abs == proj_abs || proj_abs.starts_with(&out_abs) || out_abs.starts_with(proj_abs.join("nexo")) {
        return Err("a pasta de saída não pode ser a pasta do projeto (nem ficar dentro de nexo/)".into());
    }
    if out_abs.exists() {
        let vazia = std::fs::read_dir(&out_abs).map(|mut r| r.next().is_none()).unwrap_or(false);
        if out_abs.join(".nexo-export").is_file() || vazia {
            std::fs::remove_dir_all(&out_abs).map_err(|e| e.to_string())?;
        } else {
            return Err(format!("a pasta de saída já existe e não foi criada pelo export: {} (use uma pasta nova ou vazia)", out_abs.display()));
        }
    }
    std::fs::create_dir_all(&out_abs).map_err(|e| e.to_string())?;
    let mut n = 0;
    for e in std::fs::read_dir(project).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || LIXO.contains(&name.as_str()) {
            continue;
        }
        let p = e.path();
        if std::path::absolute(&p).map(|x| x == out_abs).unwrap_or(false) {
            continue;
        }
        if p.is_dir() {
            n += copy_dir(&p, &out_abs.join(&name)).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(&p, out_abs.join(&name)).map_err(|e| e.to_string())?;
            n += 1;
        }
    }
    n += copy_dir(engine, &out_abs.join("nexo")).map_err(|e| e.to_string())?;
    let nome = proj_abs.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "jogo".into());
    let titulo = scene_title(&proj_abs, &nome);
    write_changed(&out_abs.join("jogar.bat"), &jogar_bat(&nome))?;
    write_changed(&out_abs.join("servidor.mjs"), SERVIDOR_MJS)?;
    write_changed(&out_abs.join("LEIA-ME.txt"), &leia_me(&titulo, &nome))?;
    write_changed(&out_abs.join(".nexo-export"), "Pasta gerada pelo export do Nexo Studio.\n")?;
    Ok(n + 4)
}

/// nomes dos sons da engine (game.audio) → id do ONDA. Mesma tabela de nexo/audio.js (ONDA_MAP / ONDA_AMB).
pub const NEXO_TO_ONDA: &[(&str, &str)] = &[
    ("step", "footstep"), ("jump", "footstep"), ("land", "footstep"), ("click", "ui-click"), ("hover", "ui-click"),
    ("hit", "punch"), ("hurt", "punch"), ("explosion", "explosion"), ("laser", "laser"), ("door", "door-creak"),
    ("doorClose", "door-slam"), ("splash", "splash"), ("glass", "glass-shatter"), ("thud", "wood-thud"), ("wood", "wood-thud"),
    ("break", "wood-thud"), ("metal", "metal-click"), ("ding", "bell"), ("knock", "door-knock"),
    ("shot", "gunshot"), ("gun", "gunshot"), ("rifle", "gunshot"), ("shotgun", "gunshot"), ("swing", "swing"), ("whoosh", "swing"),
    ("groan", "zombie-groan"), ("zombie", "zombie-groan"), ("collapse", "collapse"),
    // ambientes
    ("wind", "wind-gust"), ("rain", "rain"), ("night", "night"), ("ocean", "beach"), ("fire", "fire"), ("city", "crowd-chatter"),
    ("cave", "cave-ambience"), ("forest", "bushes"), ("waterfall", "waterfall"),
];
/// sons que a própria engine toca em qualquer jogo (passos, menu, portas, golpes)
const CORE_SOUNDS: &[&str] = &["footstep", "ui-click", "punch", "wood-thud", "door-creak", "door-slam", "metal-click"];
/// quantas "tomadas" (seeds) gravar para sons repetitivos — a engine sorteia entre elas
pub fn takes(id: &str) -> u32 {
    match id { "footstep" | "zombie-groan" => 4, "punch" | "wood-thud" | "ui-click" | "bush-pass" | "gunshot" | "swing" => 2, _ => 1 }
}

/// descobre os sons ONDA que um projeto usa: ids citados no scene.json/scripts (direto ou pelo nome da engine) + os da engine
pub fn used_sounds(project: &Path) -> Vec<String> {
    let all: Vec<&str> = onda::presets().iter().map(|p| p.id).collect();
    let mut text = std::fs::read_to_string(project.join("scene.json")).unwrap_or_default();
    let mut stack = vec![project.join("scripts"), project.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() && d.ends_with("scripts") { stack.push(p); continue; }
            if p.extension().map(|x| x == "js" || x == "html").unwrap_or(false) { text.push_str(&std::fs::read_to_string(&p).unwrap_or_default()); }
        }
    }
    let quoted = |s: &str| ["\"", "'", "`"].iter().any(|q| text.contains(&format!("{q}{s}{q}")));
    let mut ids: Vec<String> = CORE_SOUNDS.iter().map(|s| s.to_string()).collect();
    for id in &all { if quoted(id) { ids.push(id.to_string()); } }
    for (n, id) in NEXO_TO_ONDA { if quoted(n) { ids.push(id.to_string()); } }
    // água na cena: respingos, bolhas (mergulho) — nexo/agua.js
    if quoted("water") { for s in ["splash", "bubbles"] { ids.push(s.to_string()); } }
    ids.sort(); ids.dedup();
    ids.retain(|i| all.contains(&i.as_str()));
    ids
}

/// grava os sons em <sons>/<id>.wav (+ <id>~2.wav … tomadas) e atualiza <sons>/sons.json sem apagar o que já existe.
/// `sr` 44100 é um bom meio-termo de tamanho para o APK. Devolve (gravados, bytes).
pub fn bake_sounds(sons: &Path, ids: &[String], sr: f32, log: &dyn Fn(String)) -> Result<(usize, usize), String> {
    std::fs::create_dir_all(sons).map_err(|e| e.to_string())?;
    let mut map: serde_json::Map<String, serde_json::Value> = std::fs::read_to_string(sons.join("sons.json")).ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    let (mut n, mut bytes) = (0usize, 0usize);
    for id in ids {
        for k in 1..=takes(id) {
            let key = if k == 1 { id.clone() } else { format!("{id}~{k}") };
            if map.contains_key(&key) && sons.join(map[&key].as_str().unwrap_or("")).exists() { continue; } // já existe (feito à mão ou antes)
            let mut o = onda::RenderOpts::default();
            o.sr = sr; o.seed = 7 + (k - 1) * 101;
            let Some(s) = onda::render_any(id, &o) else { log(format!("    som desconhecido: {id}")); break };
            let wav = onda::encode_wav(&s, 16);
            let file = format!("{key}.wav");
            std::fs::write(sons.join(&file), &wav).map_err(|e| e.to_string())?;
            bytes += wav.len(); n += 1;
            map.insert(key, serde_json::Value::String(file));
        }
    }
    std::fs::write(sons.join("sons.json"), serde_json::to_string_pretty(&serde_json::Value::Object(map)).unwrap()).map_err(|e| e.to_string())?;
    Ok((n, bytes))
}

/// lista recursiva de arquivos (para o navegador de projeto)
pub fn list_files(dir: &Path) -> Vec<(PathBuf, usize)> {
    let mut out = vec![];
    fn rec(d: &Path, depth: usize, out: &mut Vec<(PathBuf, usize)>) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        v.sort_by_key(|p| (!p.is_dir(), p.file_name().map(|s| s.to_string_lossy().to_lowercase())));
        for p in v {
            let name = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            if name.starts_with('.') || name == "target" {
                continue;
            }
            out.push((p.clone(), depth));
            if p.is_dir() && depth < 4 {
                rec(&p, depth + 1, out);
            }
        }
    }
    rec(dir, 0, &mut out);
    out
}
