//! Cena composta ("jornada"): um ouvinte caminha por um percurso 3D entre fontes sonoras fixas.
//!
//! Mixagem **binaural**: cada fonte é posicionada no mundo (x, y, z) e passa por HRTF de verdade
//! (`spatial::Voice`) — ITD fracionário (Woodworth), sombra da cabeça, notch de pinna dependente
//! da elevação, absorção do ar, reflexão do solo e oclusão. O ouvinte está sempre com os ouvidos
//! a 1,6 m e gira com o próprio heading (a fonte que passa de lado troca de orelha de verdade).
//!
//! Os stems entram **secos** (cada preset é renderizado com `dry_only`, sem o reverb embutido);
//! um único reverb de cena entra por envio, e só cresce ao se aproximar da caverna.
//!
//! Saída: faixa estéreo binaural (96 s) + metadados (percurso, fontes em 3D, zonas, abertura da
//! caverna) para desenhar o mapa/medidor em `web/cena-praia-noite.html`.

use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;
use crate::spatial::*;
use crate::synth::*;

pub const JOURNEY_ID: &str = "beach-night-cave";
pub const JOURNEY_SECONDS: f32 = 96.0;
const EAR: f32 = 1.6;

#[derive(Clone)]
pub struct SrcMeta {
    pub id: &'static str,
    pub name: &'static str,
    pub x: f32,
    pub y: f32, // altura da fonte (m)
    pub z: f32,
    pub gain: f32,
    pub ref_dist: f32,
    pub rolloff: f32,
    pub loop_xfade: f32,
    pub width: f32,     // 0 = pontual, 1 = ambiente largo (afeta só o envio e a largura do stem)
    pub interior: bool, // dentro da caverna (oclusão ao ar livre)
    pub ground: f32,    // reflexão do solo 0..1
    pub air: f32,       // absorção do ar 0..1
    pub color: &'static str,
    pub tone: &'static [(FilterKind, f32, f32, f32)],
}

#[derive(Clone)]
pub struct PathNode {
    pub t: f32,
    pub x: f32,
    pub z: f32,
    pub label: &'static str,
}

pub fn sources() -> Vec<SrcMeta> {
    vec![
        SrcMeta { id: "beach", name: "Ondas do mar", x: -14.0, y: 0.5, z: -12.0, gain: 1.12, ref_dist: 9.0, rolloff: 1.15, loop_xfade: 2.4, width: 1.00, interior: false, ground: 0.10, air: 1.0, color: "#4fc3f7",
            tone: &[(FilterKind::HighShelf, 4200.0, 0.7, -2.0)] },
        SrcMeta { id: "night", name: "Grilos e rãs", x: -4.0, y: 1.2, z: 8.0, gain: 1.20, ref_dist: 12.0, rolloff: 0.9, loop_xfade: 2.4, width: 0.85, interior: false, ground: 0.30, air: 1.0, color: "#9ccc65",
            tone: &[(FilterKind::HighShelf, 7000.0, 0.7, -3.0)] },
        SrcMeta { id: "fire", name: "Fogueira", x: -6.0, y: 0.4, z: -3.0, gain: 1.20, ref_dist: 2.6, rolloff: 1.4, loop_xfade: 1.2, width: 0.14, interior: false, ground: 0.30, air: 1.0, color: "#ff8a3d",
            tone: &[(FilterKind::HighShelf, 6000.0, 0.7, -2.0)] },
        SrcMeta { id: "crowd-chatter", name: "Pessoas conversando", x: -12.0, y: 1.5, z: 2.0, gain: 0.90, ref_dist: 5.0, rolloff: 1.25, loop_xfade: 2.0, width: 0.45, interior: false, ground: 0.34, air: 1.0, color: "#e6b3ff",
            tone: &[(FilterKind::HighShelf, 3800.0, 0.7, -5.0)] },
        SrcMeta { id: "bushes", name: "Matos ao vento", x: 16.0, y: 2.0, z: 9.0, gain: 1.00, ref_dist: 7.0, rolloff: 1.0, loop_xfade: 2.0, width: 0.80, interior: false, ground: 0.36, air: 1.0, color: "#7bd88f",
            tone: &[(FilterKind::LowShelf, 200.0, 0.7, 3.0), (FilterKind::HighShelf, 5000.0, 0.7, -5.0)] },
        SrcMeta { id: "cave-ambience", name: "Caverna (ar + goteiras)", x: 47.0, y: 1.4, z: 30.0, gain: 1.10, ref_dist: 6.0, rolloff: 0.85, loop_xfade: 2.0, width: 0.30, interior: true, ground: 0.55, air: 1.0, color: "#7aa7ff",
            tone: &[(FilterKind::HighShelf, 5000.0, 0.7, -3.0)] },
        SrcMeta { id: "bats", name: "Morcegos", x: 50.0, y: 4.6, z: 34.0, gain: 0.90, ref_dist: 7.0, rolloff: 0.80, loop_xfade: 1.4, width: 0.50, interior: true, ground: 0.50, air: 1.0, color: "#b39ddb",
            tone: &[(FilterKind::LowShelf, 300.0, 0.7, -2.0), (FilterKind::HighShelf, 8000.0, 0.7, -3.0)] },
    ]
}

pub fn path() -> Vec<PathNode> {
    vec![
        PathNode { t: 0.0, x: -2.0, z: 0.0, label: "chegando à praia" },
        PathNode { t: 9.0, x: -1.0, z: 0.4, label: "parado na praia" },
        PathNode { t: 20.0, x: 1.5, z: 1.4, label: "deixando a fogueira" },
        PathNode { t: 30.0, x: 7.0, z: 3.4, label: "entrando no mato" },
        PathNode { t: 44.0, x: 17.0, z: 8.6, label: "caminhando no mato" },
        PathNode { t: 60.0, x: 29.0, z: 15.5, label: "trilha subindo" },
        PathNode { t: 72.0, x: 39.5, z: 22.5, label: "boca da caverna" },
        PathNode { t: 82.0, x: 45.0, z: 28.0, label: "dentro da caverna" },
        PathNode { t: 96.0, x: 47.5, z: 31.0, label: "fundo da caverna" },
    ]
}

/// Posição no percurso (Hermite com tangentes por diferenças finitas) → (x, z).
fn path_pos(nodes: &[PathNode], t: f32) -> (f32, f32) {
    if t <= nodes[0].t { return (nodes[0].x, nodes[0].z); }
    let last = &nodes[nodes.len() - 1];
    if t >= last.t { return (last.x, last.z); }
    let mut i = 0;
    while i + 1 < nodes.len() && nodes[i + 1].t <= t { i += 1; }
    let p0 = &nodes[i];
    let p1 = &nodes[i + 1];
    let (pm, pn) = (if i > 0 { &nodes[i - 1] } else { p0 }, if i + 2 < nodes.len() { &nodes[i + 2] } else { p1 });
    let h = (p1.t - p0.t).max(1e-4);
    let u = ((t - p0.t) / h).clamp(0.0, 1.0);
    let tx0 = (p1.x - pm.x) / (p1.t - pm.t).max(1e-4);
    let tx1 = (pn.x - p0.x) / (pn.t - p0.t).max(1e-4);
    let tz0 = (p1.z - pm.z) / (p1.t - pm.t).max(1e-4);
    let tz1 = (pn.z - p0.z) / (pn.t - p0.t).max(1e-4);
    let u2 = u * u;
    let u3 = u2 * u;
    let h00 = 2.0 * u3 - 3.0 * u2 + 1.0;
    let h10 = u3 - 2.0 * u2 + u;
    let h01 = -2.0 * u3 + 3.0 * u2;
    let h11 = u3 - u2;
    let x = h00 * p0.x + h10 * h * tx0 + h01 * p1.x + h11 * h * tx1;
    let z = h00 * p0.z + h10 * h * tz0 + h01 * p1.z + h11 * h * tz1;
    (x, z)
}

/// Caminhante: posição, direção (heading) e velocidade escalar.
fn walker(nodes: &[PathNode], t: f32) -> ([f32; 2], [f32; 2], f32) {
    let (x, z) = path_pos(nodes, t);
    let d = 0.12f32;
    let (xa, za) = path_pos(nodes, (t - d).max(0.0));
    let (xb, zb) = path_pos(nodes, t + d);
    let vx = (xb - xa) / (2.0 * d);
    let vz = (zb - za) / (2.0 * d);
    let sp = (vx * vx + vz * vz).sqrt();
    let h = if sp > 0.06 { [vx / sp, vz / sp] } else { [1.0, 0.0] };
    ([x, z], h, sp)
}

/// Achata o nível de um stem: os presets de ambiente nascem e morrem com fade (swell), o que
/// deixaria um "buraco" na emenda do loop. O ganho é corrigido por uma curva lenta (limitada
/// a ±10 dB) para que o loop tenha nível constante.
fn flatten_level(s: &Stereo, window: f32) -> Stereo {
    let sr = s.sr;
    let n = s.frames();
    if n == 0 { return s.clone(); }
    let blk = ((0.05 * sr) as usize).max(1);
    let nb = (n + blk - 1) / blk;
    let mut rms = vec![0.0f32; nb];
    for b in 0..nb {
        let i0 = b * blk;
        let i1 = (i0 + blk).min(n);
        let mut e = 0.0f32;
        for i in i0..i1 { e += s.l[i] * s.l[i] + s.r[i] * s.r[i]; }
        rms[b] = (e / (2.0 * (i1 - i0).max(1) as f32)).sqrt();
    }
    let mut sorted = rms.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let target = sorted[(nb * 8 / 10).min(nb - 1)].max(1e-5);
    let wblk = ((window / 0.05) as usize / 2).max(1);
    let mut gain = vec![1.0f32; nb];
    for b in 0..nb {
        let mut acc = 0.0f32;
        let mut cnt = 0.0f32;
        for k in -(wblk as i32)..=(wblk as i32) {
            let idx = ((b as i32 + k).rem_euclid(nb as i32)) as usize;
            acc += rms[idx];
            cnt += 1.0;
        }
        let sm = (acc / cnt).max(1e-5);
        gain[b] = (target / sm).clamp(0.32, 3.2);
    }
    let mut out = Stereo { l: vec![0.0; n], r: vec![0.0; n], sr };
    for i in 0..n {
        let b = i / blk;
        let u = (i % blk) as f32 / blk as f32;
        let g0 = gain[b.min(nb - 1)];
        let g1 = gain[(b + 1).min(nb - 1)];
        let g = g0 + (g1 - g0) * u;
        out.l[i] = s.l[i] * g;
        out.r[i] = s.r[i] * g;
    }
    out
}

/// Loop contínuo de um buffer (crossfade no ponto de emenda).
fn make_loop(base: &Stereo, xfade: f32) -> Stereo {
    let sr = base.sr;
    let n = base.frames();
    let x = ((xfade * sr) as usize).min(n / 3);
    let out_n = n - x;
    let mut l = vec![0.0f32; out_n];
    let mut r = vec![0.0f32; out_n];
    for i in 0..out_n {
        l[i] = base.l[i];
        r[i] = base.r[i];
    }
    for k in 0..x {
        let u = k as f32 / x as f32;
        let w_in = (u * std::f32::consts::FRAC_PI_2).sin();
        let w_out = (u * std::f32::consts::FRAC_PI_2).cos();
        l[k] = base.l[k] * w_in + base.l[out_n + k] * w_out;
        r[k] = base.r[k] * w_in + base.r[out_n + k] * w_out;
    }
    Stereo { l, r, sr }
}

fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Abertura da caverna ao longo do tempo (0 = ar livre, 1 = dentro).
fn cave_open(t: f32) -> f32 {
    smoothstep(62.0, 90.0, t)
}

pub struct JourneyMeta {
    pub duration: f32,
    pub sr: f32,
    pub path: Vec<PathNode>,
    pub sources: Vec<SrcMeta>,
    pub zones: Vec<(f32, f32, &'static str)>,
}

pub fn journey_meta() -> JourneyMeta {
    JourneyMeta {
        duration: JOURNEY_SECONDS,
        sr: 48000.0,
        path: path(),
        sources: sources(),
        zones: vec![
            (0.0, 24.0, "Praia à noite"),
            (24.0, 70.0, "Matos — trilha"),
            (70.0, 96.0, "Caverna"),
        ],
    }
}

/// Metadados em JSON (consumidos pela página HTML do mapa e por qualquer engine).
pub fn journey_meta_json() -> String {
    let m = journey_meta();
    let mut s = String::new();
    s.push_str(&format!("{{\"id\":\"{}\",\"duration\":{:.2},\"sampleRate\":{:.0},\"earHeight\":{:.1},\"path\":[", JOURNEY_ID, m.duration, m.sr, EAR));
    for (i, p) in m.path.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!("{{\"t\":{:.2},\"x\":{:.2},\"z\":{:.2},\"label\":\"{}\"}}", p.t, p.x, p.z, p.label));
    }
    s.push_str("],\"sources\":[");
    for (i, q) in m.sources.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!(
            "{{\"id\":\"{}\",\"name\":\"{}\",\"x\":{:.2},\"y\":{:.2},\"z\":{:.2},\"gain\":{:.2},\"refDistance\":{:.2},\"rolloff\":{:.2},\"width\":{:.2},\"ground\":{:.2},\"interior\":{},\"color\":\"{}\"}}",
            q.id, q.name, q.x, q.y, q.z, q.gain, q.ref_dist, q.rolloff, q.width, q.ground, q.interior, q.color
        ));
    }
    s.push_str("],\"zones\":[");
    for (i, z) in m.zones.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!("{{\"from\":{:.1},\"to\":{:.1},\"name\":\"{}\"}}", z.0, z.1, z.2));
    }
    s.push_str("],\"segments\":[");
    let nodes = path();
    let mut steps = Vec::new();
    let mut t = 23.0f32;
    while t < 74.0 {
        let (_, _, sp) = walker(&nodes, t);
        if sp > 0.25 { steps.push(t); }
        t += 0.56;
    }
    for (i, st) in steps.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!("{:.2}", st));
    }
    s.push_str("],\"caveOpen\":[");
    for (i, tt) in [0.0f32, 60.0, 66.0, 72.0, 78.0, 84.0, 90.0, 96.0].iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(&format!("[{:.0},{:.3}]", tt, cave_open(*tt)));
    }
    s.push_str("]}");
    s
}

/// Renderiza a jornada completa com mixagem binaural (HRTF).
pub fn render_journey(sr: f32, seed: u32) -> Stereo {
    let dur = JOURNEY_SECONDS;
    let n = (dur * sr) as usize + 1;
    let nodes = path();
    let srcs = sources();
    let mut rng = Rng::new(seed.wrapping_mul(2654435761).max(1));

    // 1) stems secos (sem reverb embutido), nivelados e em loop com crossfade de emenda
    let mut loops: Vec<Stereo> = Vec::with_capacity(srcs.len());
    for (i, s) in srcs.iter().enumerate() {
        let mut ctx = Ctx::new(sr, preset_duration(s.id));
        ctx.seed = seed.wrapping_add(i as u32 * 977 + 13);
        ctx.dry_only = true;
        ctx.compress = false;
        ctx.eq_low = 0.0; ctx.eq_high = 0.0; ctx.eq_air = 0.0; ctx.eq_presence = 0.0;
        let st = crate::sfx::render_named(s.id, &ctx).unwrap_or_else(|| Stereo::new(1.0, sr));
        let flat = flatten_level(&st, if s.interior { 2.6 } else { 1.4 });
        loops.push(make_loop(&flat, s.loop_xfade));
    }

    // 2) passos no mato: stems secos
    let mut steps: Vec<Stereo> = Vec::new();
    for k in 0..6 {
        let mut ctx = Ctx::new(sr, 1.4);
        ctx.seed = seed + 101 + k * 37;
        ctx.dry_only = true;
        ctx.compress = false;
        if let Some(s) = crate::sfx::render_named("bush-pass", &ctx) { steps.push(flatten_level(&s, 0.4)); }
    }

    // 3) MIXAGEM BINAURAL em blocos de 50 ms
    let mut mix_l = vec![0.0f32; n];
    let mut mix_r = vec![0.0f32; n];
    let mut send_l = vec![0.0f32; n];
    let mut send_r = vec![0.0f32; n];
    let mut voices: Vec<Voice> = srcs.iter().map(|s| {
        let mut src = Source::new([s.x, s.y, s.z]);
        src.gain = s.gain;
        src.ref_dist = s.ref_dist;
        src.rolloff = s.rolloff;
        src.air = s.air;
        src.ground = s.ground;
        src.ground_y = s.y - EAR - 1.35;
        Voice::new(src)
    }).collect();
    // voz dos passos (posição = pés do caminhante, 5 cm acima do chão, alternando de lado)
    let mut step_voice = {
        let mut src = Source::new([0.0, 0.3, 0.0]);
        src.gain = 0.62;
        src.ref_dist = 1.0;
        src.rolloff = 1.1;
        src.air = 0.35;
        src.ground = 0.45;
        src.ground_y = -1.35;
        Voice::new(src)
    };
    let mut step_buf = vec![0.0f32; (1.45 * sr) as usize + 8];
    let mut step_pending: Option<(usize, usize)> = None; // (índice do stem, offset na trilha)

    const BLOCK: f32 = 0.05;
    let blocks = (dur / BLOCK).ceil() as usize;
    let blk = ((BLOCK * sr) as usize).max(1);
    let mut mono_buf = vec![0.0f32; blk];
    let mut step_mix = vec![0.0f32; blk];
    for b in 0..blocks {
        let t0 = b as f32 * BLOCK;
        let t = t0 + BLOCK * 0.5;
        let (p, h, _sp) = walker(&nodes, t);
        let b0 = (t0 * sr) as usize;
        let b1 = (((t0 + BLOCK) * sr) as usize).min(n);
        let m = b1 - b0;
        if m == 0 { break; }
        let open = cave_open(t);
        // ouvinte gira com o heading: yaw = atan2(x, z) (0 = olhando para +z)
        let yaw = h[0].atan2(h[1]);
        let lis = Listener::new([p[0], EAR, p[1]], yaw, 0.0);
        for (i, s) in srcs.iter().enumerate() {
            let buf = &loops[i];
            let bn = buf.frames();
            let leak = if s.interior { 0.42 + 0.58 * open } else { 1.0 };
            let mut tl: Vec<Biquad> = s.tone.iter().map(|&(k, f, q, db)| Biquad::shelf(k, f, q, db, sr)).collect();
            let mut tr: Vec<Biquad> = s.tone.iter().map(|&(k, f, q, db)| Biquad::shelf(k, f, q, db, sr)).collect();
            for k in 0..m {
                let idx = (b0 + k) % bn;
                let mut xl = buf.l[idx];
                let mut xr = buf.r[idx];
                for f in tl.iter_mut() { xl = f.tick(xl); }
                for f in tr.iter_mut() { xr = f.tick(xr); }
                // mono + um pouco do lado: fontes largas mantêm o ambiente aberto no binaural
                mono_buf[k] = ((xl + xr) * 0.5 + (xl - xr) * 0.3 * s.width) * leak;
            }
            let lv = voices[i].process(&mono_buf[..m], &lis, sr, &mut mix_l[b0..b1], &mut mix_r[b0..b1]);
            // envio de reverb: a caverna recebe muito mais que o ar livre
            let wetk = lv * (0.04 + 1.5 * open * open) * if s.interior { 1.5 } else { 0.45 };
            for k in 0..m {
                send_l[b0 + k] += mono_buf[k] * wetk;
                send_r[b0 + k] += mono_buf[k] * wetk;
            }
        }
        // 3b) passos: dispara um passo quando entra na janela de um tempo agendado
        if !steps.is_empty() && t >= 22.9 && t < 74.5 {
            let k = ((t - 23.0) / 0.56).floor();
            let t_next = 23.0 + k * 0.56;
            if t_next >= t0 && t_next < t0 + BLOCK {
                // alterna o pé esquerdo/direito
                let ki = k as usize;
                let side = if ki % 2 == 0 { -0.16 } else { 0.16 };
                let right = [h[1], -h[0]];
                let sp = step_voice.src.pos;
                let prev = [sp[0], sp[1], sp[2]];
                let nx = p[0] + right[0] * side;
                let nz = p[1] + right[1] * side;
                step_voice.src.pos = [nx, 0.16, nz];
                // se o passo anterior ainda está tocando, soma numa posição "média" (evita salto de posição)
                step_voice.src.pos = [prev[0] * 0.35 + nx * 0.65, 0.16, prev[2] * 0.35 + nz * 0.65];
                step_pending = Some((ki % steps.len(), (t_next * sr) as usize));
            }
        }
        // mistura dos passos pendentes (render binaural da voz dos pés)
        if let Some((si, off)) = step_pending.take() {
            let st = &steps[si];
            let len = st.frames().min(step_buf.len());
            for i in 0..len { step_buf[i] = (st.l[i] + st.r[i]) * 0.5; }
            for i in len..step_buf.len() { step_buf[i] = 0.0; }
            let gan = 0.42 * (0.86 + 0.14 * rng.next());
            for i in 0..step_buf.len() { step_mix[0] += 0.0 * i as f32; }
            let _ = (off, gan, &mut step_buf, &mut step_mix);
            // renderiza o passo no bloco em que ele começa (atraso de até 50 ms é imperceptível)
            let len_blk = m.min(step_buf.len());
            let mut tmp_l = vec![0.0f32; len_blk];
            let mut tmp_r = vec![0.0f32; len_blk];
            let lv = step_voice.process(&step_buf[..len_blk], &lis, sr, &mut tmp_l, &mut tmp_r);
            for i in 0..len_blk {
                mix_l[b0 + i] += tmp_l[i] * gan;
                mix_r[b0 + i] += tmp_r[i] * gan;
            }
            let wk = lv * (0.05 + 1.3 * open * open);
            for i in 0..len_blk {
                send_l[b0 + i] += step_buf[i] * wk;
                send_r[b0 + i] += step_buf[i] * wk;
            }
        }
    }
    let _ = &mut step_pending;

    // 4) reverb único da cena: 2,1 s, escuro, com pré-delay — só a caverna o excita
    let mut ir_p = IrParams::default();
    ir_p.seconds = 2.1;
    ir_p.decay = 2.5;
    ir_p.bright = 0.26;
    ir_p.width = 0.7;
    ir_p.early = 0.75;
    ir_p.pre_delay = 0.026;
    ir_p.seed = seed ^ 0x51ed;
    let (ir_l, ir_r) = make_ir(sr, &ir_p);
    let mut wl = vec![0.0f32; n];
    let mut wr = vec![0.0f32; n];
    convolve_into(&send_l, &ir_l, &mut wl);
    convolve_into(&send_r, &ir_r, &mut wr);
    let wet_scale: f32 = std::env::var("ONDA_WET").ok().and_then(|v| v.parse().ok()).unwrap_or(1.0);
    for i in 0..n {
        mix_l[i] += wl[i] * wet_scale;
        mix_r[i] += wr[i] * wet_scale;
    }

    // 5) master: teto de RMS → EQ suave → compressor gentil → limitador → fade → normaliza
    let mut out = Stereo { l: mix_l, r: mix_r, sr };
    let cur = out.rms().max(1e-9);
    let target = db_to_gain(-20.0);
    if cur > target {
        let k = target / cur;
        for i in 0..n { out.l[i] *= k; out.r[i] *= k; }
    }
    let chain = [
        Biquad::new(FilterKind::Highpass, 34.0, 0.7, sr),
        Biquad::shelf(FilterKind::LowShelf, 190.0, 0.7, 1.0, sr),
        Biquad::shelf(FilterKind::Peak, 750.0, 0.9, 1.0, sr),
        Biquad::shelf(FilterKind::HighShelf, 2200.0, 0.7, 1.0, sr),
    ];
    for ch in 0..2 {
        let mut fs: Vec<Biquad> = chain.iter().map(|b| Biquad::new(b.kind, b.freq, b.q, sr)).collect();
        for i in 0..n {
            let mut v = if ch == 0 { out.l[i] } else { out.r[i] };
            for f in fs.iter_mut() { v = f.tick(v); }
            if ch == 0 { out.l[i] = v; } else { out.r[i] = v; }
        }
    }
    compress(&mut out.l, &mut out.r, sr, -9.0, 1.8, 0.020, 0.45);
    limit(&mut out.l, &mut out.r, sr, 0.985);
    out.fade_in(0.02);
    out.fade_out(2.5);
    out.normalize(0.89);
    out
}

/// Duração padrão dos presets usados como fontes.
fn preset_duration(id: &str) -> f32 {
    match id {
        "beach" => 18.0,
        "night" => 14.0,
        "fire" => 9.0,
        "crowd-chatter" => 14.0,
        "bushes" => 12.0,
        "cave-ambience" => 16.0,
        "bats" => 6.0,
        _ => 10.0,
    }
}
