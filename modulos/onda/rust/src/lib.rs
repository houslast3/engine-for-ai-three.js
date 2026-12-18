//! ONDA — sound design procedural nativo (Rust puro, zero dependências).
//! Renderização fora do navegador: SFX, ambientes, música e utilidades para engines/plugins.
pub mod amb;
pub mod dsp;
pub mod instruments;
pub mod mix;
pub mod music;
pub mod rng;
pub mod spatial;
pub mod scene;
pub mod sfx;
pub mod synth;
pub mod texture;

use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;
use crate::synth::*;

pub const VERSION: &str = "2.2.0";

#[derive(Clone)]
pub struct PresetInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub duration: f32,
    pub group: &'static str,
}

pub fn presets() -> Vec<PresetInfo> {
    vec![
        PresetInfo { id: "door-creak", name: "Porta rangendo (orquestrada)", category: "sfx", duration: 3.3, group: "porta" },
        PresetInfo { id: "door-slam", name: "Porta batendo", category: "sfx", duration: 2.4, group: "porta" },
        PresetInfo { id: "door-knock", name: "Três batidas na porta", category: "sfx", duration: 1.5, group: "porta" },
        PresetInfo { id: "explosion", name: "Explosão", category: "sfx", duration: 3.6, group: "impacto" },
        PresetInfo { id: "punch", name: "Soco", category: "sfx", duration: 0.8, group: "impacto" },
        PresetInfo { id: "glass-shatter", name: "Vidro estilhaçando", category: "sfx", duration: 2.1, group: "impacto" },
        PresetInfo { id: "bell", name: "Sino de igreja", category: "sfx", duration: 4.8, group: "impacto" },
        PresetInfo { id: "metal-chain", name: "Corrente metálica", category: "sfx", duration: 2.2, group: "impacto" },
        PresetInfo { id: "splash", name: "Respingo na água", category: "sfx", duration: 1.8, group: "água" },
        PresetInfo { id: "drip", name: "Gotejando", category: "sfx", duration: 4.5, group: "água" },
        PresetInfo { id: "waterfall", name: "Cachoeira", category: "ambiente", duration: 12.0, group: "água" },
        PresetInfo { id: "rain", name: "Chuva com trovão distante", category: "ambiente", duration: 10.0, group: "clima" },
        PresetInfo { id: "beach", name: "Praia (mar + ondas + espuma + aves)", category: "ambiente", duration: 18.0, group: "litoral" },
        PresetInfo { id: "fire", name: "Fogueira", category: "ambiente", duration: 9.0, group: "clima" },
        PresetInfo { id: "night", name: "Noite (grilos, rãs, vento)", category: "ambiente", duration: 14.0, group: "clima" },
        PresetInfo { id: "robot", name: "Servo robótico", category: "sfx", duration: 2.2, group: "mecânico" },
        PresetInfo { id: "laser", name: "Laser (sci-fi)", category: "sfx", duration: 0.55, group: "mecânico" },
        PresetInfo { id: "footstep", name: "Passo em terra", category: "sfx", duration: 0.42, group: "movimento" },
        PresetInfo { id: "ui-click", name: "Clique de interface", category: "sfx", duration: 0.16, group: "interface" },
        // átomos (para compor grupos)
        PresetInfo { id: "wave-break", name: "Onda quebrando", category: "atomo", duration: 4.6, group: "litoral" },
        PresetInfo { id: "foam-hiss", name: "Espuma chiando", category: "atomo", duration: 3.2, group: "litoral" },
        PresetInfo { id: "wind-gust", name: "Rajada de vento", category: "atomo", duration: 5.0, group: "clima" },
        PresetInfo { id: "bird-call", name: "Pássaro (frase)", category: "atomo", duration: 1.4, group: "litoral" },
        PresetInfo { id: "gull-cry", name: "Gaivota", category: "atomo", duration: 1.2, group: "litoral" },
        PresetInfo { id: "droplet", name: "Gota", category: "atomo", duration: 0.5, group: "água" },
        PresetInfo { id: "bubbles", name: "Bolhas", category: "atomo", duration: 2.6, group: "água" },
        PresetInfo { id: "hinge-creak", name: "Dobradiça rangendo", category: "atomo", duration: 1.9, group: "porta" },
        PresetInfo { id: "wood-thud", name: "Baque de madeira", category: "atomo", duration: 0.9, group: "porta" },
        PresetInfo { id: "metal-click", name: "Trava metálica", category: "atomo", duration: 0.45, group: "porta" },
        // novos: matos, vozes, caverna
        PresetInfo { id: "bushes", name: "Matos ao vento", category: "ambiente", duration: 12.0, group: "mato" },
        PresetInfo { id: "bush-pass", name: "Passo atravessando mato", category: "sfx", duration: 1.5, group: "mato" },
        PresetInfo { id: "leaves-walk", name: "Caminhada em folhas secas", category: "sfx", duration: 5.2, group: "mato" },
        PresetInfo { id: "crowd-chatter", name: "Pessoas conversando ao fundo", category: "ambiente", duration: 14.0, group: "vozes" },
        PresetInfo { id: "cave-drips", name: "Goteiras na caverna", category: "ambiente", duration: 16.0, group: "caverna" },
        PresetInfo { id: "cave-ambience", name: "Caverna (ar + goteiras + morcegos)", category: "ambiente", duration: 16.0, group: "caverna" },
        PresetInfo { id: "bats", name: "Morcegos (ecolocalização)", category: "sfx", duration: 6.0, group: "caverna" },
        PresetInfo { id: "gunshot", name: "Tiro de pistola", category: "sfx", duration: 1.4, group: "combate" },
        PresetInfo { id: "swing", name: "Golpe no ar (faca/taco)", category: "sfx", duration: 0.5, group: "combate" },
        PresetInfo { id: "zombie-groan", name: "Gemido de zumbi", category: "sfx", duration: 2.0, group: "terror" },
        PresetInfo { id: "collapse", name: "Prédio desabando", category: "sfx", duration: 6.5, group: "impacto" },
    ]
}

/// Parâmetros de render (todos opcionais — padrões bons).
#[derive(Clone)]
pub struct RenderOpts {
    pub sr: f32,
    pub duration: Option<f32>,
    pub seed: u32,
    pub pitch: f32,
    pub gain: f32,
    pub pan: f32,
    pub reverb: Option<f32>,
    pub reverb_seconds: Option<f32>,
    pub reverb_decay: Option<f32>,
    pub reverb_bright: Option<f32>,
    pub reverb_width: Option<f32>,
    pub delay: Option<(f32, f32, f32, f32)>, // time, feedback, tone, amount
    pub compress: Option<bool>,
    pub limit: Option<bool>,
    pub normalize: Option<bool>,
    pub peak: Option<f32>,
}

impl Default for RenderOpts {
    fn default() -> Self {
        RenderOpts {
            sr: 48000.0,
            duration: None,
            seed: 7,
            pitch: 1.0,
            gain: 1.0,
            pan: 0.0,
            reverb: None,
            reverb_seconds: None,
            reverb_decay: None,
            reverb_bright: None,
            reverb_width: None,
            delay: None,
            compress: None,
            limit: None,
            normalize: None,
            peak: None,
        }
    }
}

fn apply_opts(ctx: &mut Ctx, o: &RenderOpts) {
    ctx.seed = o.seed;
    ctx.pitch = o.pitch;
    ctx.pan = o.pan;
    ctx.gain = o.gain;
    if let Some(v) = o.reverb { ctx.reverb_amount = v; }
    if let Some(v) = o.reverb_seconds { ctx.reverb_seconds = v; }
    if let Some(v) = o.reverb_decay { ctx.reverb_decay = v; }
    if let Some(v) = o.reverb_bright { ctx.reverb_bright = v; }
    if let Some(v) = o.reverb_width { ctx.reverb_width = v; }
    if let Some(v) = o.delay {
        ctx.delay = Some(DelayCfg { time: v.0, fb: v.1, tone: v.2, amount: v.3 });
    }
    if let Some(v) = o.compress { ctx.compress = v; }
    if let Some(v) = o.limit { ctx.limit = v; }
    if let Some(v) = o.peak { ctx.peak = v; }
    if let Some(v) = o.normalize {
        if !v { ctx.peak = 0.0; }
    }
}

fn base_ctx(p: &PresetInfo, o: &RenderOpts) -> Ctx {
    let dur = o.duration.unwrap_or(p.duration);
    let mut ctx = Ctx::new(o.sr, dur);
    apply_opts(&mut ctx, o);
    // curto demais para cauda longa: encurta fade e reverb
    if dur < 1.0 {
        ctx.tail_fade = (dur * 0.12).min(0.12);
        ctx.reverb_seconds = ctx.reverb_seconds.min(1.2);
    }
    ctx
}

/// Renderiza um preset por id → estéreo.
pub fn render_preset(id: &str, o: &RenderOpts) -> Option<Stereo> {
    let info = presets().into_iter().find(|p| p.id == id)?;
    let ctx = base_ctx(&info, o);
    sfx::render_named(id, &ctx)
}

/// Renderiza um som por id, aceitando também os ids de música.
pub fn render_any(id: &str, o: &RenderOpts) -> Option<Stereo> {
    if let Some(s) = render_preset(id, o) {
        return Some(s);
    }
    // cena composta (jornada espacializada)
    if id == scene::JOURNEY_ID || id == "beach-night-cave" || id == "journey" {
        let mut s = scene::render_journey(o.sr, o.seed);
        if o.gain != 1.0 { let g = o.gain; for i in 0..s.frames() { s.l[i] *= g; s.r[i] *= g; } }
        if let Some(pk) = o.peak { if pk > 0.0 { s.normalize(pk); } }
        return Some(s);
    }
    // músicas
    if id == "aurora" || id == "chrome-dawn" {
        let mut s = music::render_song(id, o.sr, o.seed)?;
        if o.gain != 1.0 { let g = o.gain; for i in 0..s.frames() { s.l[i] *= g; s.r[i] *= g; } }
        if let Some(pk) = o.peak { if pk > 0.0 { s.normalize(pk); } }
        return Some(s);
    }
    None
}

// ── WAV (PCM 16-bit e 32-bit float) ─────────────────────────────────────────
pub fn encode_wav(s: &Stereo, bits: u16) -> Vec<u8> {
    let ch = 2u16;
    let sr = s.sr as u32;
    let n = s.frames();
    let bytes_per_sample = (bits / 8) as usize;
    let data_len = n * ch as usize * bytes_per_sample;
    let mut out = Vec::with_capacity(44 + data_len);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((36 + data_len) as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&(if bits == 32 { 3u16 } else { 1u16 }).to_le_bytes()); // 3 = float
    out.extend_from_slice(&ch.to_le_bytes());
    out.extend_from_slice(&sr.to_le_bytes());
    out.extend_from_slice(&((sr * ch as u32 * bytes_per_sample as u32)).to_le_bytes());
    out.extend_from_slice(&(ch * bits / 8).to_le_bytes());
    out.extend_from_slice(&bits.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data_len as u32).to_le_bytes());
    for i in 0..n {
        for v in [s.l[i], s.r[i]] {
            if bits == 32 {
                out.extend_from_slice(&v.to_le_bytes());
            } else {
                let x = clamp(v, -1.0, 1.0);
                let q: f32 = if x < 0.0 { x * 32768.0 } else { x * 32767.0 };
                out.extend_from_slice(&(q as i16).to_le_bytes());
            }
        }
    }
    out
}

// ── MP3 (LAME via biblioteca do sistema, se disponível) ──────────────────────
#[cfg(all(unix, lame))]
mod mp3 {
    use std::os::raw::{c_int, c_uchar};
    #[repr(C)]
    pub struct Lame {
        _private: [u8; 0],
    }
    extern "C" {
        pub fn lame_init() -> *mut Lame;
        pub fn lame_set_in_samplerate(gfp: *mut Lame, s: c_int) -> c_int;
        pub fn lame_set_num_channels(gfp: *mut Lame, c: c_int) -> c_int;
        pub fn lame_set_brate(gfp: *mut Lame, b: c_int) -> c_int;
        pub fn lame_set_quality(gfp: *mut Lame, q: c_int) -> c_int;
        pub fn lame_set_mode(gfp: *mut Lame, m: c_int) -> c_int;
        pub fn lame_init_params(gfp: *mut Lame) -> c_int;
        pub fn lame_encode_buffer_interleaved_ieee_float(gfp: *mut Lame, pcm: *const f32, num_samples: c_int, mp3buf: *mut c_uchar, mp3buf_size: c_int) -> c_int;
        pub fn lame_encode_flush(gfp: *mut Lame, mp3buf: *mut c_uchar, size: c_int) -> c_int;
        pub fn lame_close(gfp: *mut Lame) -> c_int;
        pub fn get_lame_version() -> *const std::os::raw::c_char;
        pub fn lame_get_lametag_frame(gfp: *mut Lame, buffer: *mut c_uchar, size: usize) -> usize;
    }
}

/// Retorna Some(bytes mp3) se libmp3lame estiver disponível; None caso contrário.
pub fn encode_mp3(s: &Stereo, bitrate_kbps: u32) -> Option<Vec<u8>> {
    #[cfg(all(unix, lame))]
    {
        unsafe {
            let gfp = mp3::lame_init();
            if gfp.is_null() {
                return None;
            }
            mp3::lame_set_in_samplerate(gfp, s.sr as i32);
            mp3::lame_set_num_channels(gfp, 2);
            mp3::lame_set_brate(gfp, bitrate_kbps as i32);
            mp3::lame_set_quality(gfp, 2);
            mp3::lame_set_mode(gfp, 0); // stereo
            mp3::lame_init_params(gfp);
            let n = s.frames();
            let mut out: Vec<u8> = Vec::with_capacity(n / 4 + 16384);
            let mut buf = vec![0u8; 16384];
            // interleave em blocos
            let mut inter = Vec::with_capacity(n * 2);
            for i in 0..n {
                inter.push(s.l[i]);
                inter.push(s.r[i]);
            }
            let mut pos = 0usize;
            let block = 8192usize;
            while pos < n {
                let cnt = (n - pos).min(block);
                let r = mp3::lame_encode_buffer_interleaved_ieee_float(
                    gfp,
                    inter[pos * 2..].as_ptr(),
                    cnt as i32,
                    buf.as_mut_ptr(),
                    buf.len() as i32,
                );
                if r > 0 {
                    out.extend_from_slice(&buf[..r as usize]);
                }
                pos += cnt;
            }
            let r = mp3::lame_encode_flush(gfp, buf.as_mut_ptr(), buf.len() as i32);
            if r > 0 {
                out.extend_from_slice(&buf[..r as usize]);
            }
            mp3::lame_close(gfp);
            Some(out)
        }
    }
    #[cfg(not(all(unix, lame)))]
    {
        let _ = (s, bitrate_kbps);
        None
    }
}

// ── metadados / JSON ────────────────────────────────────────────────────────
pub fn presets_json() -> String {
    let mut s = String::from("{\"version\":\"");
    s.push_str(VERSION);
    s.push_str("\",\"sampleRate\":48000,\"presets\":[");
    for (i, p) in presets().iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!(
            "{{\"id\":\"{}\",\"name\":\"{}\",\"category\":\"{}\",\"duration\":{:.2},\"group\":\"{}\"}}",
            p.id, p.name, p.category, p.duration, p.group
        ));
    }
    s.push_str("],\"songs\":[");
    for (i, m) in music::songs().iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!(
            "{{\"id\":\"{}\",\"name\":\"{}\",\"bpm\":{:.0},\"bars\":{}}}",
            m.id, m.title, m.bpm, m.bars
        ));
    }
    s.push_str("]}");
    s
}

/// Estatísticas de um buffer (para diagnóstico).
pub fn stats(s: &Stereo) -> (f32, f32, f32, bool) {
    let peak = s.peak();
    let rms = s.rms();
    // correlação L/R
    let n = s.frames();
    let mut ll = 0.0f64; let mut rr = 0.0f64; let mut lr = 0.0f64;
    let mut nan = false;
    for i in 0..n {
        let a = s.l[i]; let b = s.r[i];
        if a.is_nan() || b.is_nan() || a.is_infinite() || b.is_infinite() { nan = true; }
        ll += (a as f64) * (a as f64);
        rr += (b as f64) * (b as f64);
        lr += (a as f64) * (b as f64);
    }
    let corr = if ll > 0.0 && rr > 0.0 { (lr / (ll * rr).sqrt()) as f32 } else { 0.0 };
    (peak, rms, corr, nan)
}

/// Inicializa um Rng determinístico para uso interno/testes.
pub fn rng_for(seed: u32) -> Rng {
    Rng::new(seed)
}


// ══════════════════════ ABI em C (DLL / plugin / outras linguagens) ══════════════════════
pub mod cabi {
    use super::*;
    use std::os::raw::{c_char, c_int};

    /// Opções passadas pelo host (todos os campos são simples; 0 / -1 = padrão).
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct OndaOpts {
        pub sr: f32,
        pub duration: f32,      // <= 0 → padrão do preset
        pub seed: u32,          // 0 → 7
        pub pitch: f32,         // 0 → 1
        pub gain: f32,          // 0 → 1
        pub pan: f32,
        pub reverb: f32,        // < 0 → padrão
        pub reverb_seconds: f32,// <= 0 → padrão
        pub normalize: c_int,   // 0/1 = normaliza (padrão), -1 = não normaliza
        pub fast: c_int,        // 1 = 24 kHz / reverb curto
    }

    /// Áudio devolvido: intercalado L,R,L,R… em f32.
    #[repr(C)]
    pub struct OndaAudio {
        pub data: *mut f32,
        pub frames: c_int,
        pub sr: f32,
    }

    #[no_mangle]
    pub extern "C" fn onda_version() -> *const c_char {
        static V: &[u8] = b"2.0.0\0";
        V.as_ptr() as *const c_char
    }

    #[no_mangle]
    pub extern "C" fn onda_presets_json() -> *const c_char {
        use std::sync::OnceLock;
        static J: OnceLock<String> = OnceLock::new();
        let s = J.get_or_init(presets_json);
        // garante NUL no fim
        static P: OnceLock<Vec<u8>> = OnceLock::new();
        let v = P.get_or_init(|| {
            let mut b = s.clone().into_bytes();
            b.push(0);
            b
        });
        v.as_ptr() as *const c_char
    }

    fn opts_from(o: Option<&OndaOpts>) -> RenderOpts {
        let mut r = RenderOpts::default();
        if let Some(o) = o {
            if o.sr > 0.0 { r.sr = o.sr; }
            if o.duration > 0.0 { r.duration = Some(o.duration); }
            if o.seed != 0 { r.seed = o.seed; }
            if o.pitch > 0.0 { r.pitch = o.pitch; }
            if o.gain > 0.0 { r.gain = o.gain; }
            r.pan = o.pan;
            if o.reverb >= 0.0 { r.reverb = Some(o.reverb); }
            if o.reverb_seconds > 0.0 { r.reverb_seconds = Some(o.reverb_seconds); }
            if o.normalize < 0 { r.normalize = Some(false); }
            if o.fast != 0 {
                r.sr = 24000.0;
                r.reverb_seconds = Some(1.3);
            }
        }
        r
    }

    /// Renderiza `id` (preset ou música) e devolve áudio intercalado. NULL se o id não existir.
    /// O chamador deve liberar com `onda_free_audio`.
    #[no_mangle]
    pub extern "C" fn onda_render(id: *const c_char, opts: *const OndaOpts) -> *mut OndaAudio {
        if id.is_null() { return std::ptr::null_mut(); }
        let name = unsafe { std::ffi::CStr::from_ptr(id) }.to_string_lossy().to_string();
        let o = unsafe { opts.as_ref() }.map(|o| *o);
        let ro = opts_from(o.as_ref());
        let s = match render_any(&name, &ro) { Some(s) => s, None => return std::ptr::null_mut() };
        let n = s.frames();
        let mut buf: Vec<f32> = Vec::with_capacity(n * 2);
        for i in 0..n { buf.push(s.l[i]); buf.push(s.r[i]); }
        let ptr = buf.as_mut_ptr();
        let out = Box::into_raw(Box::new(OndaAudio { data: ptr, frames: n as c_int, sr: s.sr }));
        std::mem::forget(buf);
        out
    }

    /// Libera o áudio devolvido por `onda_render`.
    #[no_mangle]
    pub extern "C" fn onda_free_audio(a: *mut OndaAudio) {
        if a.is_null() { return; }
        unsafe {
            let a = Box::from_raw(a);
            let n = a.frames as usize * 2;
            let v = Vec::from_raw_parts(a.data, n, n);
            drop(v);
        }
    }

    /// Renderiza direto para WAV em memória: devolve o ponteiro e o tamanho em `out_len`.
    /// Liberar com `onda_free_buffer`.
    #[no_mangle]
    pub extern "C" fn onda_render_wav(id: *const c_char, opts: *const OndaOpts, out_len: *mut c_int) -> *mut u8 {
        if id.is_null() { return std::ptr::null_mut(); }
        let name = unsafe { std::ffi::CStr::from_ptr(id) }.to_string_lossy().to_string();
        let o = unsafe { opts.as_ref() }.map(|o| *o);
        let ro = opts_from(o.as_ref());
        let s = match render_any(&name, &ro) { Some(s) => s, None => return std::ptr::null_mut() };
        let wav = encode_wav(&s, 16);
        if !out_len.is_null() { unsafe { *out_len = wav.len() as c_int; } }
        let mut v = wav;
        let p = v.as_mut_ptr();
        let len = v.len();
        std::mem::forget(v);
        let _ = len;
        p
    }

    #[no_mangle]
    pub extern "C" fn onda_free_buffer(p: *mut u8, len: c_int) {
        if p.is_null() || len <= 0 { return; }
        unsafe { let v = Vec::from_raw_parts(p, len as usize, len as usize); drop(v); }
    }

    /// Consulta de diagnóstico: preenche `out` com peak, rms, corr, nan (1 = sim).
    #[no_mangle]
    pub extern "C" fn onda_stats(id: *const c_char, opts: *const OndaOpts, out: *mut f32) -> c_int {
        if id.is_null() || out.is_null() { return -1; }
        let name = unsafe { std::ffi::CStr::from_ptr(id) }.to_string_lossy().to_string();
        let o = unsafe { opts.as_ref() }.map(|o| *o);
        let ro = opts_from(o.as_ref());
        match render_any(&name, &ro) {
            Some(s) => {
                let (peak, rms, corr, nan) = stats(&s);
                unsafe {
                    *out = peak;
                    *out.add(1) = rms;
                    *out.add(2) = corr;
                    *out.add(3) = if nan { 1.0 } else { 0.0 };
                }
                0
            }
            None => -1,
        }
    }
}
