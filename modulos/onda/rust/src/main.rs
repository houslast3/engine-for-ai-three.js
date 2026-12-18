// CLI + servidor HTTP opcional (para o JS pedir sons ao Rust).
use onda::mix::Stereo;
use onda::music::songs;
use onda::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Instant;

fn usage() {
    eprintln!(
        r#"ONDA {ver} — síntese procedural nativa (Rust)

USO
  onda list [--json]                          lista presets e músicas
  onda render <id> [opções]                   renderiza um preset/música
  onda presets.json                           exporta catálogo em JSON
  onda scene --out cena.wav [--mp3]           cena composta: praia à noite → mato → caverna
  onda scene --meta                           metadados da cena (percurso, fontes, zonas)
  onda serve [--port 8765] [--host 0.0.0.0]   servidor HTTP (WAV/MP3 pela rede)
  onda version

OPÇÕES DO RENDER
  --out <arquivo>        saída .wav (padrão) ou .mp3
  --mp3                  gera também um .mp3 ao lado do .wav
  --bitrate <kbps>       bitrate do MP3 (padrão 256)
  --sr <hz>              taxa de amostragem (padrão 48000)
  --dur <segundos>       duração (padrão do preset)
  --seed <n>             semente (determinístico, padrão 7)
  --pitch <fator>        afinação (1.0 = normal)
  --gain <fator>         ganho global
  --pan <-1..1>          panorama
  --reverb <0..1>        quantidade de reverb
  --rev-seconds <s>      duração do reverb (padrão 2.4)
  --rev-decay <n>        decaimento do reverb
  --rev-bright <0..1>    brilho do reverb
  --rev-width <0..1>     largura estéreo do reverb
  --delay t,fb,tone,amt  delay ping-pong (ex.: 0.32,0.35,2400,0.28)
  --no-compress          desliga o compressor mestre
  --no-limit             desliga o limitador
  --no-normalize         não normaliza o pico
  --peak <0..1>          pico alvo (padrão 0.89)
  --bits <16|32>         bits do WAV (32 = float)
  --fast                 qualidade rápida (24 kHz, reverb curto)
  --json                 imprime métricas em JSON
  --quiet                sem mensagens de log

EXEMPLOS
  onda render beach --out praia.wav --mp3
  onda render door-creak --out porta.wav --pitch 0.9 --reverb 0.35
  onda render chrome-dawn --out chrome.wav --mp3 --bitrate 320
  onda serve --port 8765
"#,
        ver = VERSION
    );
}

struct Args {
    v: Vec<String>,
}
impl Args {
    fn has(&self, f: &str) -> bool {
        self.v.iter().any(|x| x == f)
    }
    fn get(&self, f: &str) -> Option<String> {
        let i = self.v.iter().position(|x| x == f)?;
        self.v.get(i + 1).cloned()
    }
    fn f32(&self, f: &str) -> Option<f32> {
        self.get(f).and_then(|s| s.parse().ok())
    }
    fn u32(&self, f: &str) -> Option<u32> {
        self.get(f).and_then(|s| s.parse().ok())
    }
    fn pos(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut skip = false;
        for (i, x) in self.v.iter().enumerate() {
            if skip { skip = false; continue; }
            if x.starts_with("--") {
                // flags com valor?
                let flags_com_valor = ["--out", "--bitrate", "--sr", "--dur", "--seed", "--pitch", "--gain", "--pan", "--reverb",
                    "--rev-seconds", "--rev-decay", "--rev-bright", "--rev-width", "--delay", "--peak", "--bits", "--port", "--host", "--ffmpeg", "--token"];
                if flags_com_valor.contains(&x.as_str()) && i + 1 < self.v.len() {
                    skip = true;
                }
                continue;
            }
            out.push(x.clone());
        }
        out
    }
}

fn opts_from(a: &Args) -> RenderOpts {
    let mut o = RenderOpts::default();
    if a.has("--fast") {
        o.sr = 24000.0;
        o.reverb_seconds = Some(1.3);
    }
    if let Some(v) = a.f32("--sr") { o.sr = v; }
    if let Some(v) = a.f32("--dur") { o.duration = Some(v); }
    if let Some(v) = a.u32("--seed") { o.seed = v; }
    if let Some(v) = a.f32("--pitch") { o.pitch = v; }
    if let Some(v) = a.f32("--gain") { o.gain = v; }
    if let Some(v) = a.f32("--pan") { o.pan = v; }
    if let Some(v) = a.f32("--reverb") { o.reverb = Some(v); }
    if let Some(v) = a.f32("--rev-seconds") { o.reverb_seconds = Some(v); }
    if let Some(v) = a.f32("--rev-decay") { o.reverb_decay = Some(v); }
    if let Some(v) = a.f32("--rev-bright") { o.reverb_bright = Some(v); }
    if let Some(v) = a.f32("--rev-width") { o.reverb_width = Some(v); }
    if let Some(v) = a.f32("--peak") { o.peak = Some(v); }
    if let Some(s) = a.get("--delay") {
        let p: Vec<f32> = s.split(',').filter_map(|x| x.parse().ok()).collect();
        if p.len() == 4 { o.delay = Some((p[0], p[1], p[2], p[3])); }
    }
    if a.has("--no-compress") { o.compress = Some(false); }
    if a.has("--no-limit") { o.limit = Some(false); }
    if a.has("--no-normalize") { o.normalize = Some(false); }
    o
}

fn stat_line(id: &str, s: &Stereo, ms: u128) -> String {
    let (peak, rms, corr, nan) = stats(s);
    format!(
        "{{\"id\":\"{}\",\"ms\":{},\"frames\":{},\"seconds\":{:.2},\"peak\":{:.4},\"peakDb\":{:.2},\"rmsDb\":{:.2},\"corr\":{:.3},\"nan\":{}}}",
        id, ms, s.frames(), s.seconds(), peak, 20.0 * peak.max(1e-9).log10(), 20.0 * rms.max(1e-9).log10(), corr, nan
    )
}

fn render_and_write(id: &str, o: &RenderOpts, out: Option<&str>, mp3: bool, bitrate: u32, bits: u16, ffmpeg: Option<&str>, quiet: bool, json: bool) -> bool {
    let t0 = Instant::now();
    let s = match render_any(id, o) {
        Some(s) => s,
        None => {
            eprintln!("erro: preset/música desconhecido: {id}");
            return false;
        }
    };
    let ms = t0.elapsed().as_millis();
    if json {
        println!("{}", stat_line(id, &s, ms));
    } else if !quiet {
        let (peak, rms, corr, _) = stats(&s);
        eprintln!(
            "onda: {} → {:.2}s  peak {:.3} ({:.1} dB)  rms {:.1} dB  corrLR {:.2}  [{} ms]",
            id, s.seconds(), peak, 20.0 * peak.max(1e-9).log10(), 20.0 * rms.max(1e-9).log10(), corr, ms
        );
    }
    if let Some(path) = out {
        let is_mp3 = path.to_ascii_lowercase().ends_with(".mp3");
        if is_mp3 {
            if let Some(bytes) = encode_mp3(&s, bitrate) {
                std::fs::write(path, &bytes).ok();
                if !quiet && !json { eprintln!("  gravado {path} ({} KB, {} kbps)", bytes.len() / 1024, bitrate); }
            } else {
                eprintln!("  aviso: libmp3lame indisponível; não foi possível gerar {path}");
                return false;
            }
        } else {
            let wav = encode_wav(&s, bits);
            std::fs::write(path, &wav).ok();
            if !quiet && !json { eprintln!("  gravado {path} ({} KB, {} bits)", wav.len() / 1024, bits); }
            if mp3 {
                let mp3path = path.trim_end_matches(".wav").to_string() + ".mp3";
                if let Some(bytes) = encode_mp3(&s, bitrate) {
                    std::fs::write(&mp3path, &bytes).ok();
                    if !quiet && !json { eprintln!("  gravado {mp3path} ({} KB, {} kbps)", bytes.len() / 1024, bitrate); }
                } else if let Some(tpl) = ffmpeg {
                    let cmd = tpl.replace("{wav}", path).replace("{mp3}", &mp3path).replace("{bitrate}", &format!("{bitrate}k"));
                    match std::process::Command::new("sh").arg("-c").arg(&cmd).status() {
                        Ok(st) if st.success() => { if !quiet && !json { eprintln!("  gravado {mp3path} (via ffmpeg)"); } }
                        _ => eprintln!("  aviso: falha ao gerar MP3 (ffmpeg)"),
                    }
                } else {
                    eprintln!("  aviso: MP3 requer libmp3lame (instale 'libmp3lame-dev' e compile com '--features mp3' ou use --ffmpeg \"ffmpeg -y -i {{wav}} -b:a {{bitrate}} {{mp3}}\")");
                }
            }
        }
    }
    true
}

fn cmd_list(json: bool) {
    if json {
        println!("{}", presets_json());
        return;
    }
    println!("PRESETS ({}):", presets().len());
    for p in presets() {
        println!("  {:<14} {:<10} {:>5.1}s  {}  [{}]", p.id, p.category, p.duration, p.name, p.group);
    }
    println!("\nMÚSICAS:");
    for m in songs() {
        let secs = m.bars as f32 * 4.0 * 60.0 / m.bpm;
        println!("  {:<14} {:.0} BPM  {} compassos  {:.0}s  {}", m.id, m.bpm, m.bars, secs, m.title);
    }
}

// ── JSON mínimo (parser plano chave/valor) ───────────────────────────────────
fn parse_kv(body: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let t = body.trim();
    if t.starts_with('{') {
        // JSON plano: {"id":"beach","seed":3,"mp3":true}
        let inner = t.trim_start_matches('{').trim_end_matches('}');
        for part in inner.split(',') {
            let mut kv = part.splitn(2, ':');
            let k = kv.next().unwrap_or("").trim().trim_matches('"').to_string();
            let v = kv.next().unwrap_or("").trim().trim_matches('"').to_string();
            if !k.is_empty() { out.push((k, v)); }
        }
    } else {
        for part in t.split('&') {
            let mut kv = part.splitn(2, '=');
            let k = urldecode(kv.next().unwrap_or(""));
            let v = urldecode(kv.next().unwrap_or(""));
            if !k.is_empty() { out.push((k, v)); }
        }
    }
    out
}

fn urldecode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v as char);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { ' ' } else { b[i] as char });
        i += 1;
    }
    out
}

fn opts_from_kv(kv: &[(String, String)]) -> RenderOpts {
    let mut o = RenderOpts::default();
    let g = |k: &str| -> Option<String> { kv.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone()) };
    if let Some(v) = g("sr").and_then(|x| x.parse().ok()) { o.sr = v; }
    if let Some(v) = g("duration").or_else(|| g("dur")).and_then(|x| x.parse().ok()) { o.duration = Some(v); }
    if let Some(v) = g("seed").and_then(|x| x.parse().ok()) { o.seed = v; }
    if let Some(v) = g("pitch").and_then(|x| x.parse().ok()) { o.pitch = v; }
    if let Some(v) = g("gain").and_then(|x| x.parse().ok()) { o.gain = v; }
    if let Some(v) = g("pan").and_then(|x| x.parse().ok()) { o.pan = v; }
    if let Some(v) = g("reverb").and_then(|x| x.parse().ok()) { o.reverb = Some(v); }
    if let Some(v) = g("reverbSeconds").or_else(|| g("revSeconds")).and_then(|x| x.parse().ok()) { o.reverb_seconds = Some(v); }
    if let Some(v) = g("reverbDecay").or_else(|| g("revDecay")).and_then(|x| x.parse().ok()) { o.reverb_decay = Some(v); }
    if let Some(v) = g("reverbBright").or_else(|| g("revBright")).and_then(|x| x.parse().ok()) { o.reverb_bright = Some(v); }
    if let Some(v) = g("reverbWidth").or_else(|| g("revWidth")).and_then(|x| x.parse().ok()) { o.reverb_width = Some(v); }
    if let Some(v) = g("peak").and_then(|x| x.parse().ok()) { o.peak = Some(v); }
    if g("compress").map(|v| v == "false" || v == "0").unwrap_or(false) { o.compress = Some(false); }
    if g("limit").map(|v| v == "false" || v == "0").unwrap_or(false) { o.limit = Some(false); }
    if g("normalize").map(|v| v == "false" || v == "0").unwrap_or(false) { o.normalize = Some(false); }
    if g("fast").map(|v| v == "true" || v == "1").unwrap_or(false) {
        o.sr = 24000.0;
        o.reverb_seconds = Some(1.3);
    }
    o
}

fn http_response(stream: &mut std::net::TcpStream, status: &str, ctype: &str, body: &[u8], extra: &str) {
    let head = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n{}\r\n",
        status, ctype, body.len(), extra
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn cmd_serve(host: &str, port: u16) -> ! {
    let addr = format!("{host}:{port}");
    let listener = TcpListener::bind(&addr).unwrap_or_else(|e| {
        eprintln!("erro: não foi possível abrir {addr}: {e}");
        std::process::exit(1);
    });
    eprintln!("ONDA {VERSION} — servidor em http://{addr}");
    eprintln!("  GET  /health | /presets | /render?id=beach&format=wav|mp3    POST /render (JSON ou form)");
    for conn in listener.incoming() {
        let mut stream = match conn {
            Ok(s) => s,
            Err(_) => continue,
        };
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(30)));
        let mut buf = Vec::with_capacity(4096);
        let mut tmp = [0u8; 4096];
        let mut header_end = None;
        let mut content_len = 0usize;
        loop {
            match stream.read(&mut tmp) {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&tmp[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos + 4);
                            let h = String::from_utf8_lossy(&buf[..pos]).to_ascii_lowercase();
                            for line in h.lines() {
                                if let Some(v) = line.strip_prefix("content-length:") {
                                    content_len = v.trim().parse().unwrap_or(0);
                                }
                            }
                            if buf.len() >= header_end.unwrap() + content_len { break; }
                        }
                    } else if buf.len() >= header_end.unwrap() + content_len {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        if buf.is_empty() { continue; }
        let he = header_end.unwrap_or(buf.len());
        let head = String::from_utf8_lossy(&buf[..he]).to_string();
        let body = if he < buf.len() { String::from_utf8_lossy(&buf[he..]).to_string() } else { String::new() };
        let mut line = head.lines().next().unwrap_or("").split_whitespace();
        let method = line.next().unwrap_or("GET").to_string();
        let target = line.next().unwrap_or("/").to_string();
        let (path, query) = match target.split_once('?') {
            Some((p, q)) => (p.to_string(), q.to_string()),
            None => (target.clone(), String::new()),
        };
        if method == "OPTIONS" {
            http_response(&mut stream, "204 No Content", "text/plain", b"", "");
            continue;
        }
        let t0 = Instant::now();
        match path.as_str() {
            "/health" => {
                let body = format!("{{\"ok\":true,\"name\":\"onda\",\"version\":\"{}\",\"sampleRate\":48000,\"presets\":{}}}", VERSION, presets().len());
                http_response(&mut stream, "200 OK", "application/json", body.as_bytes(), "");
                eprintln!("GET /health → 200");
            }
            "/presets" => {
                let body = presets_json();
                http_response(&mut stream, "200 OK", "application/json", body.as_bytes(), "");
                eprintln!("GET /presets → 200");
            }
            "/render" => {
                let mut kv = if method == "POST" { parse_kv(&body) } else { parse_kv(&query) };
                for (k, v) in parse_kv(&query) {
                    if !kv.iter().any(|(a, _)| *a == k) { kv.push((k, v)); }
                }
                let id = kv.iter().find(|(k, _)| k == "id" || k == "preset").map(|(_, v)| v.clone()).unwrap_or_default();
                let fmt = kv.iter().find(|(k, _)| k == "format" || k == "fmt").map(|(_, v)| v.to_ascii_lowercase()).unwrap_or_else(|| "wav".into());
                let br: u32 = kv.iter().find(|(k, _)| k == "bitrate").and_then(|(_, v)| v.parse().ok()).unwrap_or(256);
                if id.is_empty() {
                    http_response(&mut stream, "400 Bad Request", "application/json", b"{\"error\":\"parametro id ausente\"}", "");
                    continue;
                }
                let o = opts_from_kv(&kv);
                let t_render = Instant::now();
                match render_any(&id, &o) {
                    Some(s) => {
                        let ms = t_render.elapsed().as_millis();
                        let (peak, _rms, _corr, _nan) = stats(&s);
                        if fmt == "mp3" {
                            match encode_mp3(&s, br) {
                                Some(bytes) => {
                                    let extra = format!("X-Onda-Ms: {}\r\nX-Onda-Peak: {:.4}\r\nX-Onda-Id: {}\r\n", ms, peak, id);
                                    http_response(&mut stream, "200 OK", "audio/mpeg", &bytes, &extra);
                                    eprintln!("GET/POST /render id={id} mp3 {}k → 200 em {} ms ({} KB)", br, ms, bytes.len() / 1024);
                                }
                                None => {
                                    http_response(&mut stream, "501 Not Implemented", "application/json", b"{\"error\":\"libmp3lame indisponivel: use format=wav\"}", "");
                                }
                            }
                        } else {
                            let bits: u16 = kv.iter().find(|(k, _)| k == "bits").and_then(|(_, v)| v.parse().ok()).unwrap_or(16);
                            let wav = encode_wav(&s, bits);
                            let extra = format!("X-Onda-Ms: {}\r\nX-Onda-Peak: {:.4}\r\nX-Onda-Id: {}\r\n", ms, peak, id);
                            http_response(&mut stream, "200 OK", "audio/wav", &wav, &extra);
                            eprintln!("GET/POST /render id={id} wav {} bits → 200 em {} ms ({} KB)", bits, ms, wav.len() / 1024);
                        }
                    }
                    None => {
                        http_response(&mut stream, "404 Not Found", "application/json", format!("{{\"error\":\"desconhecido: {id}\"}}").as_bytes(), "");
                        eprintln!("GET/POST /render id={id} → 404");
                    }
                }
            }
            _ => {
                http_response(&mut stream, "404 Not Found", "application/json", b"{\"error\":\"rota desconhecida\"}", "");
            }
        }
        let _ = t0;
    }
    std::process::exit(0);
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args[0] == "--help" || args[0] == "-h" || args[0] == "help" {
        usage();
        return;
    }
    let a = Args { v: args.clone() };
    match args[0].as_str() {
        "version" | "--version" => println!("onda {VERSION}"),
        "list" | "ls" => cmd_list(a.has("--json")),
        "presets.json" => println!("{}", presets_json()),
        "render" => {
            let pos = a.pos();
            let id = pos.get(1).cloned().unwrap_or_default();
            if id.is_empty() {
                eprintln!("erro: informe o id.  Ex.: onda render beach --out praia.wav --mp3");
                std::process::exit(2);
            }
            let o = opts_from(&a);
            let out = a.get("--out");
            let bits: u16 = a.get("--bits").and_then(|x| x.parse().ok()).unwrap_or(16);
            let br = a.u32("--bitrate").unwrap_or(256);
            let ok = render_and_write(&id, &o, out.as_deref(), a.has("--mp3"), br, bits, a.get("--ffmpeg").as_deref(), a.has("--quiet"), a.has("--json"));
            if !ok { std::process::exit(1); }
        }
        "scene" | "journey" => {
            // onda scene --meta            → JSON com percurso, fontes e zonas
            // onda scene --out cena.wav    → renderiza a jornada completa
            let meta_only = a.has("--meta") || a.has("--json-meta");
            let meta_json = onda::scene::journey_meta_json();
            if let Some(path) = a.get("--meta-out") {
                std::fs::write(&path, &meta_json).ok();
                if !a.has("--quiet") { eprintln!("  gravado {path} (metadados da cena)"); }
            }
            if meta_only {
                println!("{meta_json}");
                if !a.has("--out") { return; }
            }
            let o = opts_from(&a);
            let out = a.get("--out").or_else(|| Some("beach-night-cave.wav".into()));
            let bits: u16 = a.get("--bits").and_then(|x| x.parse().ok()).unwrap_or(16);
            let br = a.u32("--bitrate").unwrap_or(256);
            let ok = render_and_write(onda::scene::JOURNEY_ID, &o, out.as_deref(), a.has("--mp3"), br, bits, a.get("--ffmpeg").as_deref(), a.has("--quiet"), a.has("--json"));
            if !ok { std::process::exit(1); }
        }
        "serve" => {
            let host = a.get("--host").unwrap_or_else(|| "0.0.0.0".into());
            let port = a.u32("--port").unwrap_or(8765) as u16;
            cmd_serve(&host, port);
        }
        other => {
            eprintln!("comando desconhecido: {other}");
            usage();
            std::process::exit(2);
        }
    }
}
