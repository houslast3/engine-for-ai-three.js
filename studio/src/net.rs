//! HTTP/1.1 mínimo (sem dependências), SHA-1 + base64 (aperto de mão do WebSocket) e quadros WebSocket.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: HashMap<String, String>,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

impl Request {
    pub fn q(&self, k: &str) -> Option<&str> {
        self.query.get(k).map(|s| s.as_str())
    }
    pub fn header(&self, k: &str) -> Option<&str> {
        self.headers.get(k).map(|s| s.as_str())
    }
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or(serde_json::Value::Null)
    }
}

pub fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 2;
                } else {
                    out.push(b'%');
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn read_request(s: &mut TcpStream) -> Option<Request> {
    let mut r = BufReader::new(s.try_clone().ok()?);
    let mut line = String::new();
    if r.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let mut it = line.split_whitespace();
    let method = it.next()?.to_string();
    let target = it.next()?.to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).ok()? == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut body = vec![0u8; len.min(200 * 1024 * 1024)];
    if len > 0 {
        r.read_exact(&mut body).ok()?;
    }
    let (p, qs) = target.split_once('?').unwrap_or((&target, ""));
    let mut query = HashMap::new();
    for kv in qs.split('&').filter(|x| !x.is_empty()) {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        query.insert(url_decode(k), url_decode(v));
    }
    Some(Request { method, path: url_decode(p), query, headers, body })
}

pub fn status_text(code: u16) -> &'static str {
    match code {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        502 => "Bad Gateway",
        _ => "OK",
    }
}

pub fn respond(s: &mut TcpStream, code: u16, ctype: &str, body: &[u8]) {
    respond_h(s, code, ctype, body, "");
}

pub fn respond_h(s: &mut TcpStream, code: u16, ctype: &str, body: &[u8], extra: &str) {
    let head = format!(
        "HTTP/1.1 {code} {}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\nCache-Control: no-cache\r\nConnection: close\r\n{extra}\r\n",
        status_text(code),
        body.len()
    );
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
    let _ = s.flush();
}

pub fn json(s: &mut TcpStream, code: u16, v: &serde_json::Value) {
    respond(s, code, "application/json; charset=utf-8", v.to_string().as_bytes());
}

pub fn mime(p: &str) -> &'static str {
    let ext = p.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "wasm" => "application/wasm",
        "txt" | "md" | "rs" | "py" | "toml" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// ------------------------------------------------------------------ SHA-1 / base64 (RFC 3174 / 4648)
pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let mut msg = data.to_vec();
    let bits = (data.len() as u64) * 8;
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bits.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for i in 0..5 {
        out[i * 4..i * 4 + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

// ------------------------------------------------------------------ WebSocket
pub fn ws_accept(s: &mut TcpStream, req: &Request, proto: Option<&str>) -> bool {
    let Some(key) = req.header("sec-websocket-key") else { return false };
    let acc = base64(&sha1(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes()));
    let p = proto.map(|p| format!("Sec-WebSocket-Protocol: {p}\r\n")).unwrap_or_default();
    s.write_all(format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acc}\r\n{p}\r\n").as_bytes()).is_ok()
}

pub fn ws_frame(op: u8, payload: &[u8]) -> Vec<u8> {
    let mut f = vec![0x80 | op];
    let n = payload.len();
    if n < 126 {
        f.push(n as u8);
    } else if n < 65536 {
        f.push(126);
        f.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        f.push(127);
        f.extend_from_slice(&(n as u64).to_be_bytes());
    }
    f.extend_from_slice(payload);
    f
}

/// lê uma mensagem completa (junta fragmentos). Some((op, dados)); None = fechou
pub fn ws_read(s: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
    let mut msg = Vec::new();
    let mut first_op = 0u8;
    loop {
        let mut h = [0u8; 2];
        s.read_exact(&mut h).ok()?;
        let fin = h[0] & 0x80 != 0;
        let op = h[0] & 15;
        let masked = h[1] & 0x80 != 0;
        let mut len = (h[1] & 127) as u64;
        if len == 126 {
            let mut b = [0u8; 2];
            s.read_exact(&mut b).ok()?;
            len = u16::from_be_bytes(b) as u64;
        } else if len == 127 {
            let mut b = [0u8; 8];
            s.read_exact(&mut b).ok()?;
            len = u64::from_be_bytes(b);
        }
        if len > 64 * 1024 * 1024 {
            return None;
        }
        let mut mk = [0u8; 4];
        if masked {
            s.read_exact(&mut mk).ok()?;
        }
        let mut p = vec![0u8; len as usize];
        s.read_exact(&mut p).ok()?;
        if masked {
            for (i, b) in p.iter_mut().enumerate() {
                *b ^= mk[i & 3];
            }
        }
        match op {
            8 => return None,
            9 => {
                let _ = s.write_all(&ws_frame(10, &p));
                continue;
            }
            10 => continue,
            _ => {}
        }
        if op != 0 {
            first_op = op;
        }
        msg.extend_from_slice(&p);
        if fin {
            return Some((first_op, msg));
        }
    }
}

/// multipart/form-data → [(nome, nome_do_arquivo, dados)]
pub fn multipart(req: &Request) -> Vec<(String, Option<String>, Vec<u8>)> {
    let ct = req.header("content-type").unwrap_or("");
    let Some(b) = ct.split("boundary=").nth(1) else { return vec![] };
    let boundary = format!("--{}", b.trim_matches('"'));
    let bb = boundary.as_bytes();
    let body = &req.body;
    let mut out = vec![];
    let find = |hay: &[u8], needle: &[u8], from: usize| -> Option<usize> { (from..hay.len().saturating_sub(needle.len() - 1)).find(|&i| &hay[i..i + needle.len()] == needle) };
    let mut pos = match find(body, bb, 0) {
        Some(p) => p + bb.len(),
        None => return out,
    };
    loop {
        if body.get(pos..pos + 2) == Some(b"--") {
            break;
        }
        pos += 2; // \r\n
        let Some(he) = find(body, b"\r\n\r\n", pos) else { break };
        let head = String::from_utf8_lossy(&body[pos..he]).to_string();
        let start = he + 4;
        let Some(end) = find(body, bb, start) else { break };
        let data = body[start..end.saturating_sub(2)].to_vec();
        let mut name = String::new();
        let mut file = None;
        let disp = head.lines().find(|l| l.to_ascii_lowercase().starts_with("content-disposition")).unwrap_or("").to_string();
        for part in disp.split(';') {
            let part = part.trim();
            if let Some(v) = part.strip_prefix("name=") {
                name = v.trim_matches('"').to_string();
            } else if let Some(v) = part.strip_prefix("filename=") {
                file = Some(v.trim_matches('"').to_string());
            }
        }
        out.push((name, file, data));
        pos = end + bb.len();
    }
    out
}
