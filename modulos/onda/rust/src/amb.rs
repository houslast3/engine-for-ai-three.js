//! Ambientes e SFX de *textura*: os sons são montados como dezenas/milhares de micro-eventos
//! (grãos) modulados por envelopes irregulares, em vez de "um ruído filtrado estável".
//!
//! Cada função devolve um `Stereo` já masterizado pelo `Bus` (como os presets originais).
//! As versões antigas continuam em `sfx.rs` para comparação (ONDA_TEXTURE=0 usa as antigas).

use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;
use crate::spatial::bed_stereo;
use crate::synth::*;
use crate::texture::*;

// ── utilidades locais ───────────────────────────────────────────────────────
fn put_grain_cloud(bus: &mut Bus, t: f32, cfg: &GrainCfg, gain: f32, rev: f32, rng: &mut Rng) {
    let (l, r) = grain_cloud(bus.ctx.sr, cfg, rng);
    bus.add_stereo(t, &l, &r, gain, 0.0, rev);
}

/// Envelope de onda irregular: cada evento sobe rápido, quebra e decai (com cauda longa).
fn wave_envelope(n: usize, sr: f32, rng: &mut Rng, min_gap: f32, max_gap: f32, amp: (f32, f32)) -> Vec<f32> {
    let dur = n as f32 / sr;
    let mut env = vec![0.0f32; n];
    let mut t = rng.range(0.0, 1.0);
    let mut waves: Vec<(f32, f32, f32, f32)> = Vec::new(); // (t, amp, rise, decay)
    while t < dur + 0.5 {
        let a = rng.range(amp.0, amp.1);
        let rise = rng.range(1.6, 3.0);
        let decay = rng.range(2.2, 4.2);
        waves.push((t, a, rise, decay));
        t += rng.range(min_gap, max_gap);
    }
    for (t0, a, rise, decay) in waves {
        let i0 = (t0 * sr) as usize;
        let len = ((rise + decay + 0.4) * sr) as usize;
        for k in 0..len {
            if i0 + k >= n { break; }
            let tt = k as f32 / sr;
            let e = if tt < rise {
                (tt / rise).powf(2.6)
            } else {
                (1.0 - (tt - rise) / decay).max(0.0).powf(1.7)
            };
            let v = a * e;
            if v > env[i0 + k] { env[i0 + k] = v; }
        }
    }
    env
}

fn smooth_vec(v: &[f32], sr: f32, ms: f32) -> Vec<f32> {
    let k = (-1.0 / (ms * 0.001 * sr)).exp();
    let mut out = vec![0.0f32; v.len()];
    let mut y = 0.0f32;
    for i in 0..v.len() {
        y = y * k + v[i] * (1.0 - k);
        out[i] = y;
    }
    out
}

/// Envelope seguido de "flap" irregular (chama, folha, água).
fn env_flap(env: &[f32], sr: f32, rng: &mut Rng, rate: f32, depth: f32) -> Vec<f32> {
    let f = flap_env(env.len(), sr, rng, rate, depth, 0.5);
    let mut out = vec![0.0f32; env.len()];
    for i in 0..env.len() {
        out[i] = env[i] * f[i];
    }
    out
}

/// Ruído colorido filtrado por envelope (mono), com cutoff que vaga por ruído lento.
fn noise_by_env(cfg: &NoiseColor, n: usize, sr: f32, env: &[f32], f_from: f32, f_to: f32, q: f32, rng: &mut Rng, wander_hz: f32, wander_amt: f32) -> Vec<f32> {
    let mut nz = Noise::new(*cfg);
    let mut f = Biquad::new(FilterKind::Bandpass, f_from, q, sr);
    let mut w = Wander::new(sr, wander_hz);
    let mut last = rng.next();
    let mut out = vec![0.0f32; n];
    for i in 0..n {
        let u = i as f32 / n.max(1) as f32;
        if i % 32 == 0 {
            let target = f_from * (f_to / f_from).powf(u);
            let wv = w.tick(rng);
            let fr = target * (1.0 + wander_amt * (wv - 0.5) * 2.0);
            f.set(fr.max(30.0), q, sr);
            last = wv;
        }
        let v = f.tick(nz.tick(rng));
        out[i] = v * env[i];
    }
    let _ = last;
    out
}

// ════════════════════════════ PRAIA ════════════════════════════
pub fn render_beach(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let n = ((dur * sr) as usize).max(1);

    // 1) envelopes de onda: irregulares (4,2–8,5 s entre quebras), com amplitudes variando 0,5–1,0
    let surf = wave_envelope(n, sr, &mut r, 4.2, 8.5, (0.5, 1.0));
    let surf_s = smooth_vec(&surf, sr, 160.0);
    // "subida" coincide com o começo de cada onda; a espuma vem logo depois (atraso ~0,7 s)
    let lag = (0.75 * sr) as usize;
    let mut foam = vec![0.0f32; n];
    for i in 0..n {
        foam[i] = if i >= lag { surf[i - lag] } else { 0.0 };
    }
    let foam_s = smooth_vec(&foam, sr, 420.0);
    // a espuma tem flap irregular rápido (a água "fervendo" na areia)
    let foam_f = env_flap(&foam_s, sr, &mut r, 11.0, 0.55);

    // 2) leito do mar: grave (banda 180–420 Hz) + médio (600–1100 Hz), com envelope + flap
    let env_sea: Vec<f32> = (0..n).map(|i| 0.10 + 0.90 * surf_s[i]).collect();
    let env_sea_f = env_flap(&env_sea, sr, &mut r, 7.5, 0.28);
    let sea_a = noise_by_env(&NoiseColor::Pink, n, sr, &env_sea_f, 170.0, 430.0, 0.62, &mut r, 0.35, 0.25);
    let sea_b = noise_by_env(&NoiseColor::Pink, n, sr, &env_sea, 620.0, 1150.0, 0.8, &mut r, 0.5, 0.3);
    // leito do mar: estéreo com correlação controlada (largo, mas sem cancelar o grave em mono)
    for (buf, g, pan) in [(sea_a.clone(), 0.95f32, 0.0f32), (sea_b.clone(), 0.55, 0.05)] {
        let mut v = buf;
        // o mar sobe e desce devagar: respiração lenta
        breathe(&mut v, sr, &mut r, 0.18, 0.18);
        bus.add_mono(0.0, &v, g, pan, 0.25);
    }
    {
        // asa estéreo decorrelacionada mas coerente (sem fase invertida)
        let env_side: Vec<f32> = (0..n).map(|i| 0.10 + 0.90 * surf_s[i]).collect();
        let (sl, sr2) = st_noise(n, sr, &env_side, NoiseColor::Pink, 380.0, 900.0, 0.7, 0.4, 0.3, 0.25, &mut r);
        bus.add_stereo(0.0, &sl, &sr2, 0.42, 0.0, 0.25);
    }

    // 3) sub-grave do mar (o "peso" que se sente no peito): senoide grave modulada pelo envelope
    {
        let mut ph = 0.0f32;
        let mut v = vec![0.0f32; n];
        for i in 0..n {
            ph += 46.0 / sr;
            if ph >= 1.0 { ph -= 1.0; }
            let w = fsin(std::f32::consts::TAU * ph) * 0.7 + fsin(std::f32::consts::TAU * ph * 1.5) * 0.3;
            v[i] = w * surf_s[i] * 0.55;
        }
        let (l, rr) = (v.clone(), v);
        bus.add_stereo(0.0, &l, &rr, 0.42, 0.0, 0.05);
    }

    // 4) QUEBRA: burst de ruído + espuma (grãos densos) + sopro de ar
    //    O burst é disparado no ponto de quebra de cada onda (onde o envelope decai mais rápido).
    {
        let mut starts: Vec<f32> = Vec::new();
        for i in 1..n {
            if surf[i] > 0.45 && surf[i] <= surf[i - 1] && surf[i - 1] > 0.45 {
                let t = i as f32 / sr;
                if starts.last().map(|&x: &f32| t - x > 2.0).unwrap_or(true) {
                    starts.push(t);
                }
            }
        }
        for (wi, &tb) in starts.iter().enumerate() {
            let pan = r.range(-0.55, 0.55);
            let k = r.range(0.65, 1.0);
            // burst: ruído branco com passa-banda descendente e ataque suave (não é um tiro)
            let bn = ((1.1 * sr) as usize).max(1);
            let mut envb = vec![0.0f32; bn];
            for i in 0..bn {
                let t = i as f32 / sr;
                let e = if t < 0.09 { (t / 0.09).powf(1.5) } else { (-(t - 0.09) / 0.34).exp() };
                envb[i] = e * k;
            }
            let burst = noise_by_env(&NoiseColor::White, bn, sr, &envb, 1800.0, 420.0, 0.55, &mut r, 9.0, 0.25);
            bus.add_mono((tb - 0.06).max(0.0), &burst, 0.52, pan * 0.8, 0.4);
            // sopro (ar entre a onda e a praia)
            let sn = ((0.9 * sr) as usize).max(1);
            let mut envs = vec![0.0f32; sn];
            for i in 0..sn {
                let t = i as f32 / sr;
                envs[i] = (t / 0.25).min(1.0) * (-t / 0.42).exp() * 0.6 * k;
            }
            let air = noise_by_env(&NoiseColor::Pink, sn, sr, &envs, 900.0, 2600.0, 0.7, &mut r, 3.0, 0.4);
            bus.add_mono((tb - 0.12).max(0.0), &air, 0.5, -pan * 0.5, 0.45);
            // grãos da espuma: nuvem densa no tempo da quebra e mais contida
            let cfg = GrainCfg {
                dur: r.range(1.2, 2.2), density: 420.0, len: (0.0016, 0.011), f: (2300.0, 7200.0),
                q: (1.0, 3.2), amp: 0.5, sigma: 1.05, pan: (pan - 0.5, pan + 0.5), tail: 0.22, bounce: 0.15,
                tone: (3200.0, 9000.0),
            };
            put_grain_cloud(&mut bus, (tb + 0.05).min((dur - 0.3).max(0.0)), &cfg, 0.34 * k, 0.4, &mut r);
            let _ = wi;
        }
    }

    // 5) AREIA MOLHADA: micro-grãos finos com densidade seguindo o envelope da espuma
    {
        let dens: Vec<f32> = (0..n).map(|i| (foam_f[i] * 1.15).min(1.0)).collect();
        let cfg = GrainCfg {
            dur, density: 900.0, len: (0.0009, 0.006), f: (3600.0, 9500.0), q: (1.4, 4.0),
            amp: 0.30, sigma: 1.15, pan: (-0.85, 0.85), tail: 0.0, bounce: 0.1, tone: (5000.0, 12000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.42, 0.0, 0.3);
    }
    // 6) ÁGUA RECUANDO (hiss fino que escorre): grãos na faixa 5–11 kHz, com flap
    {
        let dens: Vec<f32> = (0..n).map(|i| (foam_s[i] * 0.9).min(1.0)).collect();
        let cfg = GrainCfg {
            dur, density: 650.0, len: (0.002, 0.012), f: (5200.0, 11000.0), q: (1.8, 4.5),
            amp: 0.26, sigma: 1.0, pan: (-0.9, 0.9), tail: 0.0, bounce: 0.0, tone: (7000.0, 14000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.34, 0.0, 0.35);
    }

    // 7) VENTO: três bandas, cada uma com varredura lenta e respiração
    for (k, (f0, f1, q, gain, rate)) in [(140.0f32, 520.0f32, 0.8f32, 0.30f32, 0.13f32),
                                        (520.0, 1500.0, 1.1, 0.22, 0.21),
                                        (1600.0, 3600.0, 5.0, 0.16, 0.31)].iter().enumerate() {
        let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
        nl.swell(dur * 0.2, dur * 0.28, 0.55);
        nl.sweep(FilterKind::Bandpass, *f0, *f1, *q, dur);
        nl.stereo();
        let s = nl.render(sr, &mut r);
        let mut sl = s.clone();
        let mut sr_ = s;
        breathe_st(&mut sl, &mut sr_, sr, &mut r, *rate, 0.5);
        // largura estéreo sem inversão de fase
        let (wl, wr) = widen(&sl, sr, 0.45, 420.0 + k as f32 * 260.0, 0.6, &mut r);
        bus.add_stereo(0.0, &wl, &wr, *gain, 0.0, 0.3);
    }
    // 8) PÁSSAROS E GAIVOTAS: com distância → passa-baixa + reverb; posições diferentes
    for _ in 0..5 {
        let t = r.range(0.5, (dur - 1.6).max(1.0));
        let pan = r.range(-0.9, 0.9);
        let far = r.range(0.25, 1.0); // 1 = longe
        let mut buf = vec![0.0f32; (1.4 * sr) as usize];
        let mut b2 = Bus::new(&Ctx { dur: 1.4, ..ctx.clone() });
        // gaivota: 2-4 sílabas descendentes com formante nasal
        let syll = r.int(2, 4);
        let f0 = r.range(1150.0, 1650.0);
        for k in 0..syll {
            let d = r.range(0.16, 0.24);
            let mut g = Tone::new(Wave::Saw, f0 * r.jitter(0.05), d, 0.5, Env::adsr(0.02, 0.05, 0.8, 0.06, 1.0));
            g.glide(f0 * r.range(0.68, 0.82), d * 0.9);
            g.vib(r.range(18.0, 30.0), 60.0);
            g.fm(2.0, 1.2, d);
            g.with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 1500.0, q: 3.5, to: Some(900.0), sweep_time: d });
            let s = g.render(sr, &mut r);
            b2.add_mono(k as f32 * r.range(0.2, 0.3), &s, 0.5, r.range(-0.2, 0.2), 0.6);
        }
        let mut sv = b2.finish();
        // distância: atenua e escurece
        let g = 0.5 / (1.0 + far * 3.5);
        let mut lp = Biquad::new(FilterKind::Lowpass, 5200.0 / (1.0 + far * 4.0), 0.7, sr);
        for i in 0..sv.frames() {
            sv.l[i] = lp.tick(sv.l[i]) * g;
            sv.r[i] = lp.tick(sv.r[i]) * g;
        }
        bus.add_stereo(t, &sv.l, &sv.r, 1.0, pan, 0.35 + 0.4 * far);
        let _ = &mut buf;
    }
    for i in 0..10 {
        let f = [2100.0f32, 2500.0, 2900.0, 3300.0, 3800.0][i % 5];
        let t = r.range(0.3, (dur - 1.0).max(1.0));
        let far = r.range(0.1, 0.9);
        let mut b2 = Bus::new(&Ctx { dur: 1.0, ..ctx.clone() });
        crate::sfx::bird_phrase(&mut b2, 0.01, f, 0.5, r.range(-0.8, 0.8), r.int(2, 6), r.range(7.0, 13.0), &mut r);
        let mut sv = b2.finish();
        let g = 0.22 / (1.0 + far * 4.0);
        let mut lp = Biquad::new(FilterKind::Lowpass, 6500.0 / (1.0 + far * 5.0), 0.7, sr);
        for i in 0..sv.frames() {
            sv.l[i] = lp.tick(sv.l[i]) * g;
            sv.r[i] = lp.tick(sv.r[i]) * g;
        }
        bus.add_stereo(t, &sv.l, &sv.r, 1.0, r.range(-0.9, 0.9), 0.45);
    }

    // 9) AR DA PRAIA: leito decorrelacionado bem baixo (faz o silêncio "respirar")
    let bed = bed_stereo(sr, dur, ctx.seed ^ 0xbeac, 3200.0, 0.6, 0.05);
    bus.add_stereo(0.0, &bed.l, &bed.r, 0.35, 0.0, 0.2);

    bus.finish()
}

// ════════════════════════════ FOGO ════════════════════════════
pub fn render_fire(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let n = ((dur * sr) as usize).max(1);

    // 1) RUGIDO: envelope de chama (flap irregular em 7–13 Hz) sobre ruído marrom/rosa
    let ones = vec![1.0f32; n];
    let flame = env_flap(&ones, sr, &mut r, 9.5, 0.62);
    let mut flame_s = smooth_vec(&flame, sr, 22.0);
    breathe(&mut flame_s, sr, &mut r, 0.38, 0.3);
    let roar = noise_by_env(&NoiseColor::Brown, n, sr, &flame_s, 70.0, 230.0, 0.7, &mut r, 0.9, 0.35);
    bus.add_mono(0.0, &roar, 0.62, 0.0, 0.3);
    // 2) CORPO: rosa em 400–1100 Hz com flap mais rápido
    let body_env = env_flap(&ones, sr, &mut r, 13.0, 0.5);
    let body = noise_by_env(&NoiseColor::Pink, n, sr, &body_env, 380.0, 1100.0, 0.55, &mut r, 1.7, 0.4);
    bus.add_mono(0.0, &body, 0.42, -0.12, 0.3);
    // 3) CHIADO: grãos finos contínuos (o "ssss" do gás) 2,8–8,5 kHz com densidade pelo flap
    {
        let dens: Vec<f32> = (0..n).map(|i| clamp(0.22 + 0.78 * flame_s[i], 0.0, 1.0)).collect();
        let cfg = GrainCfg {
            dur, density: 1150.0, len: (0.0012, 0.008), f: (2800.0, 8500.0), q: (1.3, 3.6),
            amp: 0.26, sigma: 1.0, pan: (-0.55, 0.55), tail: 0.0, bounce: 0.1, tone: (4200.0, 11000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.5, 0.0, 0.3);
    }
    // 4) ASSOBIO: ruído estreito subindo/descendo (puxão de ar entre as chamas)
    for _ in 0..(dur / 2.2).ceil() as usize {
        let t = r.range(0.1, (dur - 1.4).max(0.3));
        let len = r.range(0.6, 1.4);
        let m = ((len * sr) as usize).max(1);
        let ones = vec![1.0f32; m];
        let e = env_flap(&ones, sr, &mut r, 8.0, 0.4);
        let w = noise_by_env(&NoiseColor::Pink, m, sr, &e, r.range(900.0, 1600.0), r.range(2100.0, 3200.0), 6.0, &mut r, 4.0, 0.5);
        bus.add_mono(t, &w, 0.35, r.range(-0.4, 0.4), 0.3);
    }
    // 5) ESTALOS: salvas irregulares, cada estalo = transiente com quique + corpo modal
    let mut t = 0.2f32;
    while t < dur - 0.2 {
        let cluster = r.int(1, 6);
        for k in 0..cluster {
            let big = r.chance(0.16);
            let f = r.range(1100.0, if big { 2600.0 } else { 5600.0 });
            // transiente: ruído filtrado com ataque de 0,4 ms e quique
            let sm = ((0.09 * sr) as usize).max(1);
            let env = snap_mono(sr, 0.09, if big { 0.017 } else { 0.0055 }, if big { 0.35 } else { 0.15 }, 0.008 + r.next() * 0.006, &mut r);
            let click = noise_by_env(&NoiseColor::White, sm, sr, &env, f, f * 0.6, if big { 1.1 } else { 2.6 }, &mut r, 20.0, 0.2);
            let pan = r.range(-0.8, 0.8);
            bus.add_mono(t + k as f32 * r.range(0.02, 0.085), &click, if big { 0.95 } else { 0.34 } * r.range(0.35, 1.0), pan, 0.25);
            if big {
                let f1 = r.range(380.0, 900.0);
                let modes = vec![
                    Mode::new(f1, 0.85, r.range(0.015, 0.03)),
                    Mode::new(f1 * r.range(2.1, 2.8), 0.5, r.range(0.010, 0.02)),
                    Mode::new(f1 * r.range(3.9, 5.2), 0.28, r.range(0.006, 0.012)),
                ];
                let md = modal_mono(sr, 0.16, &modes, 1.0, &mut r);
                bus.add_mono(t + k as f32 * 0.05, &md, 0.5, pan, 0.3);
            }
        }
        t += r.range(0.22, 1.25);
    }
    // 6) POP / LOG QUE ASSENTA
    for _ in 0..(dur / 3.2).ceil() as usize {
        let t2 = r.range(0.5, (dur - 1.0).max(0.8));
        let th = thump_mono(sr, r.range(74.0, 112.0), 42.0, 0.09, 0.15, 0.5, 1.25, 0.04, &mut r);
        bus.add_mono(t2, &th, 0.32, r.range(-0.25, 0.25), 0.25);
        let modes = vec![
            Mode::new(r.range(140.0, 260.0), 0.9, r.range(0.11, 0.16)),
            Mode::new(r.range(360.0, 560.0), 0.5, r.range(0.07, 0.1)),
            Mode::new(r.range(880.0, 1450.0), 0.22, 0.04),
        ];
        let md = modal_mono(sr, 0.7, &modes, 1.0, &mut r);
        bus.add_mono(t2, &md, 0.38, r.range(-0.2, 0.2), 0.3);
        // chuva de brasas: 8–22 ticks finos, espaçamento irregular decrescente
        let cnt = r.int(8, 22);
        for j in 0..cnt {
            let ck = click_mono(sr, r.range(2600.0, 8200.0), 2.2, 0.014, &mut r);
            let dt = 0.01 + j as f32 * r.range(0.008, 0.04) * (0.6 + 0.7 * r.next());
            bus.add_mono(t2 + 0.02 + dt, &ck, 0.14 * r.range(0.25, 1.0), r.range(-0.85, 0.85), 0.3);
        }
    }
    // 7) FAÍSCAS
    for _ in 0..(dur * 30.0) as usize {
        let t3 = r.range(0.15, dur - 0.3);
        let ck = click_mono(sr, r.range(3200.0, 9800.0), 2.6, 0.012, &mut r);
        bus.add_mono(t3, &ck, 0.16 * r.range(0.2, 1.0), r.range(-0.95, 0.95), 0.35);
    }
    // 8) crepitar contínuo bem fino (o "fritar" do fogo): grãos com densidade baixa e constante
    {
        let dens: Vec<f32> = (0..n).map(|i| 0.18 + 0.35 * flame_s[i]).collect();
        let cfg = GrainCfg {
            dur, density: 420.0, len: (0.0008, 0.004), f: (4200.0, 10500.0), q: (1.6, 4.2),
            amp: 0.16, sigma: 1.25, pan: (-0.7, 0.7), tail: 0.0, bounce: 0.2, tone: (6000.0, 13000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.45, 0.0, 0.3);
    }
    bus.finish()
}

// ════════════════════════════ NOITE (grilos, rãs, insetos) ════════════════════════════
pub fn render_night(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let n = ((dur * sr) as usize).max(1);

    // 1) CAMPO DE INSETOS:many fontes distantes de ruído estreito em 3–6 kHz com trêmulo irregular
    for i in 0..9 {
        let f = r.range(3000.0, 6200.0);
        let rate = r.range(22.0, 46.0);
        let pan = r.range(-0.9, 0.9);
        let far = r.range(0.2, 1.0);
        let m = n;
        let mut nz = Noise::new(NoiseColor::White);
        let mut bp = Biquad::new(FilterKind::Bandpass, f, r.range(6.0, 14.0), sr);
        // trêmulo com jitter: "pulsos" irregulares (inseto real não tem relógio)
        let mut pul = 0.0f32;
        let mut amp = 0.0f32;
        let mut amp_t = 0.0f32;
        let mut w_rate = Wander::new(sr, 0.35);
        let mut w_amp = Wander::new(sr, 0.22);
        let mut out = vec![0.0f32; m];
        let mut phase = r.next();
        for k in 0..m {
            let rr = rate * (0.85 + 0.3 * w_rate.tick(&mut r));
            phase += rr / sr;
            if phase >= 1.0 {
                phase -= 1.0;
                amp_t = 0.35 + 0.9 * r.next();
                pul = 1.0;
            }
            // envelope do pulso: ataque rápido, queda
            pul *= 0.9993;
            amp += (amp_t * w_amp.tick(&mut r) - amp) * 0.002;
            let env = (amp * 0.9 + amp_t * 0.1) * pul.min(1.0);
            let v = bp.tick(nz.tick(&mut r));
            out[k] = v * env;
        }
        // distância: atenua e escurece
        let g = 0.10 / (1.0 + far * 4.0);
        let mut lp = Biquad::new(FilterKind::Lowpass, 7000.0 / (1.0 + far * 3.0), 0.7, sr);
        for k in 0..m { out[k] = lp.tick(out[k]) * g; }
        bus.add_mono(0.0, &out, 1.0, pan, 0.45 + 0.3 * far);
        let _ = i;
    }

    // 2) GRILOS PRÓXIMOS: frases (chi-chi-chi) com número de sílabas e ritmo variáveis
    for _ in 0..7 {
        let t0 = r.range(0.2, (dur - 2.5).max(1.0));
        let f = r.range(3600.0, 4900.0);
        let pan = r.range(-0.85, 0.85);
        let far = r.range(0.05, 0.7);
        let syll = r.int(3, 9);
        let mut b2 = Bus::new(&Ctx { dur: 2.6, ..ctx.clone() });
        for k in 0..syll {
            let d = r.range(0.028, 0.05);
            let mut tone = Tone::new(Wave::Sine, f, d, 1.0, Env::perc(0.004, d * 0.55, 1.0));
            tone.vib(r.range(80.0, 140.0), 40.0);
            let mut s = tone.render(sr, &mut r);
            // som de asa: ruído estreito junto com o tom
            let mut bp = Biquad::new(FilterKind::Bandpass, f * 1.6, 8.0, sr);
            let mut nz = Noise::new(NoiseColor::White);
            for i in 0..s.len() {
                let e = (-(i as f32 / sr) / (d * 0.55)).exp();
                s[i] = s[i] * 0.16 + bp.tick(nz.tick(&mut r)) * e * 0.10;
            }
            let rr = r.range(0.05, 0.085);
            b2.add_mono(k as f32 * rr, &s, 0.5 * r.range(0.7, 1.0), r.range(-0.1, 0.1), 0.3);
        }
        let mut sv = b2.finish();
        let g = 0.5 / (1.0 + far * 3.5);
        let mut lp = Biquad::new(FilterKind::Lowpass, 8000.0 / (1.0 + far * 4.0), 0.7, sr);
        for i in 0..sv.frames() { sv.l[i] = lp.tick(sv.l[i]) * g; sv.r[i] = lp.tick(sv.r[i]) * g; }
        bus.add_stereo(t0, &sv.l, &sv.r, 1.0, pan, 0.35 + 0.35 * far);
    }

    // 3) RÃS: croac = série de pulsos graves com formante, ritmo irregular
    for _ in 0..5 {
        let t0 = r.range(0.5, (dur - 2.0).max(1.0));
        let f0 = r.range(120.0, 240.0);
        let pan = r.range(-0.7, 0.7);
        let far = r.range(0.15, 0.9);
        let pulses = r.int(6, 14);
        let mut b2 = Bus::new(&Ctx { dur: 2.4, ..ctx.clone() });
        let mut tt = 0.0f32;
        for k in 0..pulses {
            let d = r.range(0.012, 0.02);
            let mut g = Tone::new(Wave::Saw, f0 * r.jitter(0.04), d, 1.0, Env::perc(0.002, d * 0.5, 1.0));
            g.glide(f0 * r.range(1.02, 1.12), d);
            g.with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: r.range(380.0, 620.0), q: 4.0, to: None, sweep_time: d });
            let s = g.render(sr, &mut r);
            b2.add_mono(tt, &s, 0.55 * (0.75 + 0.25 * r.next()), 0.0, 0.35);
            tt += r.range(0.022, 0.045);
            let _ = k;
        }
        // saco vocal: ruído ressonante curto por baixo
        let mut nz = Noise::new(NoiseColor::Pink);
        let mut bp = Biquad::new(FilterKind::Bandpass, r.range(700.0, 1100.0), 3.0, sr);
        let m = ((tt + 0.05) * sr) as usize;
        let mut nv = vec![0.0f32; m];
        for i in 0..m {
            let t = i as f32 / sr;
            let e = if t < tt { 0.4 + 0.6 * ((t * 28.0).sin() * 0.5 + 0.5) } else { (-(t - tt) / 0.02).exp() };
            nv[i] = bp.tick(nz.tick(&mut r)) * e;
        }
        b2.add_mono(0.0, &nv, 0.22, 0.0, 0.35);
        let mut sv = b2.finish();
        let g = 0.55 / (1.0 + far * 4.0);
        let mut lp = Biquad::new(FilterKind::Lowpass, 3500.0 / (1.0 + far * 4.0), 0.7, sr);
        for i in 0..sv.frames() { sv.l[i] = lp.tick(sv.l[i]) * g; sv.r[i] = lp.tick(sv.r[i]) * g; }
        bus.add_stereo(t0, &sv.l, &sv.r, 1.0, pan, 0.4 + 0.3 * far);
    }

    // 4) PÁSSARO NOTURNO / coruja distante
    for _ in 0..2 {
        let t0 = r.range(1.0, (dur - 2.0).max(1.5));
        let mut b2 = Bus::new(&Ctx { dur: 1.8, ..ctx.clone() });
        let f0 = r.range(330.0, 420.0);
        for k in 0..2 {
            let d = 0.32;
            let mut g = Tone::new(Wave::Sine, f0, d, 1.0, Env::adsr(0.05, 0.12, 0.7, 0.14, 1.0));
            g.glide(f0 * 0.94, d);
            g.vib(5.0, 12.0);
            let s = g.render(sr, &mut r);
            b2.add_mono(k as f32 * 0.42, &s, 0.4, 0.0, 0.5);
        }
        let mut sv = b2.finish();
        let mut lp = Biquad::new(FilterKind::Lowpass, 900.0, 0.7, sr);
        for i in 0..sv.frames() { sv.l[i] = lp.tick(sv.l[i]) * 0.18; sv.r[i] = lp.tick(sv.r[i]) * 0.18; }
        bus.add_stereo(t0, &sv.l, &sv.r, 1.0, r.range(-0.8, 0.8), 0.6);
    }

    // 5) VENTO NOTURNO (folhas secas ao longe) + ar
    {
        let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
        nl.swell(dur * 0.25, dur * 0.3, 0.3);
        nl.sweep(FilterKind::Bandpass, 300.0, 1200.0, 0.9, dur).stereo();
        let s = nl.render(sr, &mut r);
        let mut sl = s.clone();
        let mut sr_ = s;
        breathe_st(&mut sl, &mut sr_, sr, &mut r, 0.16, 0.6);
        bus.add_stereo(0.0, &sl, &sr_, 0.34, 0.0, 0.3);
        let bed = bed_stereo(sr, dur, ctx.seed ^ 0x2121, 2600.0, 0.5, 0.05);
        bus.add_stereo(0.0, &bed.l, &bed.r, 0.3, 0.0, 0.2);
    }
    bus.finish()
}

// ════════════════════════════ MATO ════════════════════════════
pub fn render_bushes(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.6;
    let n = ((dur * sr) as usize).max(1);

    // 1) rajadas de vento (envelopes irregulares) + flock de folhas com densidade por rajada
    let gusts = wave_envelope(n, sr, &mut r, 1.6, 4.2, (0.35, 1.0));
    let gusts_s = smooth_vec(&gusts, sr, 260.0);
    let leaf_dens: Vec<f32> = (0..n).map(|i| clamp(0.12 + 1.0 * gusts_s[i], 0.0, 1.0)).collect();
    {
        let cfg = GrainCfg {
            dur, density: 1900.0, len: (0.0015, 0.014), f: (1800.0, 7600.0), q: (1.1, 3.6),
            amp: 0.34, sigma: 1.1, pan: (-0.95, 0.95), tail: 0.0, bounce: 0.25, tone: (3500.0, 10000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &leaf_dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.55, 0.0, 0.35);
    }
    // 2) leito de folhagem (banda larga alta) com respiração + varredura
    {
        let env: Vec<f32> = (0..n).map(|i| (0.35 + 0.65 * gusts_s[i]) * 0.75).collect();
        let leaf = noise_by_env(&NoiseColor::Pink, n, sr, &env, 1500.0, 4200.0, 0.65, &mut r, 0.8, 0.45);
        let mut l = leaf.clone();
        let mut rr = leaf;
        breathe_st(&mut l, &mut rr, sr, &mut r, 0.5, 0.3);
        let (l, rr) = widen(&l, sr, 0.42, 1100.0, 0.8, &mut r);
        bus.add_stereo(0.0, &l, &rr, 0.48, 0.0, 0.3);
    }
    // 3) vento médio/grave (o corpo do mato)
    {
        let env: Vec<f32> = (0..n).map(|i| 0.4 + 0.6 * gusts_s[i]).collect();
        let w = noise_by_env(&NoiseColor::Brown, n, sr, &env, 90.0, 340.0, 0.7, &mut r, 0.4, 0.4);
        bus.add_mono(0.0, &w, 0.46, 0.0, 0.25);
    }
    // 4) galhos e gravetos (eventos raros, com estalo seco e ressonância de madeira)
    for _ in 0..r.int(6, 12) {
        let t = r.range(0.3, (dur - 0.6).max(0.4));
        let f = r.range(900.0, 3600.0);
        let sm = ((0.05 * sr) as usize).max(1);
        let env = snap_mono(sr, 0.05, r.range(0.004, 0.012), 0.3, 0.007, &mut r);
        let click = noise_by_env(&NoiseColor::White, sm, sr, &env, f, f * 0.5, 2.2, &mut r, 30.0, 0.2);
        let pan = r.range(-0.9, 0.9);
        bus.add_mono(t, &click, 0.3 * r.range(0.4, 1.0), pan, 0.35);
        if r.chance(0.4) {
            let modes = vec![Mode::new(r.range(200.0, 420.0), 0.8, r.range(0.01, 0.03)), Mode::new(r.range(700.0, 1300.0), 0.4, 0.012)];
            let md = modal_mono(sr, 0.2, &modes, 1.0, &mut r);
            bus.add_mono(t + 0.004, &md, 0.2, pan, 0.35);
        }
    }
    // 5) folhas de palmeira/bambu raspando (stick-slip em buquês)
    for _ in 0..r.int(1, 4) {
        let t = r.range(0.5, (dur - 1.6).max(0.6));
        let d = r.range(0.7, 1.5);
        let slip = crate::sfx::stick_slip(sr, d, r.range(7.0, 14.0), 0.5, Some((5.0, 0.8)), (1.6, 0.5), &mut r);
        let mut fa = Biquad::new(FilterKind::Bandpass, r.range(900.0, 1600.0), 2.2, sr);
        let mut fb = Biquad::new(FilterKind::Bandpass, r.range(2400.0, 3800.0), 3.4, sr);
        let sg: Vec<f32> = slip.iter().map(|&v| fa.tick(v) * 0.7 + fb.tick(v) * 0.4).collect();
        bus.add_mono(t, &sg, 0.22, r.range(-0.7, 0.7), 0.4);
    }
    bus.finish()
}

/// Caminhada em folhas: passos como rajadas de grãos com envelope assimétrico ("crunch").
pub fn render_leaves_walk(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.3;
    let mut t = 0.15f32;
    let mut k = 0;
    while t < dur - 0.7 {
        let heavy = if k % 2 == 0 { 1.0 } else { 0.82 };
        let pan = if k % 2 == 0 { -0.12 } else { 0.12 } + r.range(-0.05, 0.05);
        // crunch: nuvem curta e densa (folhas secas quebrando) com ataque e cauda
        let cfg = GrainCfg {
            dur: r.range(0.30, 0.45), density: 1500.0 * heavy, len: (0.0009, 0.008),
            f: (1400.0, 6800.0), q: (1.2, 4.0), amp: 0.85, sigma: 1.15,
            pan: (pan - 0.45, pan + 0.45), tail: 0.05, bounce: 0.3, tone: (3000.0, 10000.0),
        };
        put_grain_cloud(&mut bus, t, &cfg, 0.6, 0.3, &mut r);
        // peso do pé (thump curto e grave) + farfalhar do corpo
        let th = thump_mono(sr, r.range(62.0, 80.0), 42.0, 0.05, 0.055, 0.25, 1.0, 0.02, &mut r);
        bus.add_mono(t + 0.01, &th, 0.30, pan * 0.5, 0.2);
        let sm = ((0.35 * sr) as usize).max(1);
        let env: Vec<f32> = (0..sm).map(|i| {
            let tt = i as f32 / sr;
            (tt / 0.02).min(1.0) * (-tt / 0.11).exp()
        }).collect();
        let silk = noise_by_env(&NoiseColor::Pink, sm, sr, &env, 700.0, 1900.0, 0.8, &mut r, 6.0, 0.3);
        bus.add_mono(t, &silk, 0.3 * heavy, pan, 0.3);
        t += r.range(0.46, 0.62);
        k += 1;
    }
    bus.finish()
}

/// Uma passada no mato (evento único).
pub fn render_bush_pass(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    // 1) nuvem principal de grãos (entrada no arbusto)
    let cfg = GrainCfg {
        dur: 0.55, density: 2100.0, len: (0.001, 0.010), f: (1300.0, 6800.0), q: (1.1, 3.8),
        amp: 0.9, sigma: 1.15, pan: (-0.75, 0.75), tail: 0.06, bounce: 0.3, tone: (3200.0, 9500.0),
    };
    put_grain_cloud(&mut bus, 0.02, &cfg, 0.62, 0.3, &mut r);
    // 2) corpo (peso) + farfalhar
    let th = thump_mono(sr, r.range(64.0, 84.0), 44.0, 0.05, 0.06, 0.26, 1.05, 0.03, &mut r);
    bus.add_mono(0.03, &th, 0.34, 0.0, 0.2);
    let m = ((0.6 * sr) as usize).max(1);
    let env: Vec<f32> = (0..m).map(|i| { let t = i as f32 / sr; (t / 0.03).min(1.0) * (-t / 0.2).exp() }).collect();
    let silk = noise_by_env(&NoiseColor::Pink, m, sr, &env, 600.0, 2200.0, 0.75, &mut r, 7.0, 0.35);
    bus.add_mono(0.02, &silk, 0.34, 0.0, 0.3);
    // 3) gravetos quebrando no meio da passada
    for _ in 0..r.int(2, 5) {
        let t = r.range(0.05, 0.4);
        let f = r.range(1100.0, 4200.0);
        let sm = ((0.05 * sr) as usize).max(1);
        let e = snap_mono(sr, 0.05, r.range(0.003, 0.009), 0.25, 0.006, &mut r);
        let c = noise_by_env(&NoiseColor::White, sm, sr, &e, f, f * 0.6, 2.4, &mut r, 25.0, 0.2);
        bus.add_mono(t, &c, 0.3 * r.range(0.4, 1.0), r.range(-0.6, 0.6), 0.3);
    }
    // 4) saída: folhas assentando
    let cfg2 = GrainCfg {
        dur: 0.45, density: 520.0, len: (0.002, 0.012), f: (2000.0, 7200.0), q: (1.4, 3.6),
        amp: 0.35, sigma: 1.1, pan: (-0.8, 0.8), tail: 0.08, bounce: 0.1, tone: (3500.0, 10000.0),
    };
    put_grain_cloud(&mut bus, 0.5, &cfg2, 0.4, 0.35, &mut r);
    bus.finish()
}

// ════════════════════════════ CHUVA ════════════════════════════
pub fn render_rain(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let n = ((dur * sr) as usize).max(1);
    // 1) leito da chuva (relativo ao corpo): rosa + branco filtrado com respiração
    let env: Vec<f32> = (0..n).map(|i| 0.5 + 0.5 * (0.5 + 0.5 * fsin(std::f32::consts::TAU * 0.07 * i as f32 / sr))).collect();
    let mut body = noise_by_env(&NoiseColor::Pink, n, sr, &env, 1200.0, 3600.0, 0.55, &mut r, 0.6, 0.35);
    let hiss = noise_by_env(&NoiseColor::White, n, sr, &env, 4500.0, 9500.0, 0.55, &mut r, 0.9, 0.45);
    for i in 0..n { body[i] += hiss[i] * 0.5; }
    let mut l = body.clone();
    let mut rr = body;
    breathe_st(&mut l, &mut rr, sr, &mut r, 0.4, 0.25);
    let (l, rr) = widen(&l, sr, 0.55, 1800.0, 0.8, &mut r);
    bus.add_stereo(0.0, &l, &rr, 0.55, 0.0, 0.3);
    // 2) GOTAS: milhares de impactos curtos com pitches diferentes (em telhado, poça, folha, chão)
    let surfaces = [
        (2.2 * sr as f32, 0.30, 0.5), // poça (agudo, curto)
    ];
    let _ = surfaces;
    for (kind, (flo, fhi, decay, gain)) in [
        ("liso", (2800.0f32, 6200.0f32, 0.0026f32, 0.24f32)),
        ("metal", (1400.0, 3200.0, 0.0075, 0.14)),
        ("folha", (900.0, 2200.0, 0.006, 0.16)),
        ("chao", (400.0, 1100.0, 0.011, 0.2)),
    ] {
        let count = (dur * if kind == "liso" { 620.0 } else { 230.0 }) as usize;
        for _ in 0..count {
            let t = r.range(0.0, dur - 0.05);
            let f = r.range(flo, fhi) * r.jitter(0.25);
            let e = snap_mono(sr, 0.05, decay * r.range(0.7, 1.4), if kind == "liso" { 0.4 } else { 0.1 }, decay * 1.6, &mut r);
            let sm = e.len();
            let c = noise_by_env(&NoiseColor::White, sm, sr, &e, f, f * 0.7, if kind == "liso" { 2.2 } else { 3.4 }, &mut r, 25.0, 0.2);
            bus.add_mono(t, &c, gain * r.range(0.2, 1.0), r.range(-0.95, 0.95), 0.3);
        }
    }
    // 3) respingos em poças: micro-grãos finos contínuos
    {
        let dens: Vec<f32> = (0..n).map(|_| 0.55).collect();
        let cfg = GrainCfg {
            dur, density: 1500.0, len: (0.0008, 0.005), f: (3000.0, 9000.0), q: (1.4, 4.0),
            amp: 0.15, sigma: 1.2, pan: (-0.95, 0.95), tail: 0.0, bounce: 0.2, tone: (5000.0, 13000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.42, 0.0, 0.3);
    }
    // 4) TROVÃO distante (dois, irregulares): ruído grave com sweep e cauda longa
    for _ in 0..2 {
        let t0 = r.range(1.5, (dur - 3.0).max(2.0));
        let m = ((3.0 * sr) as usize).max(1);
        let env: Vec<f32> = (0..m).map(|i| {
            let t = i as f32 / sr;
            let a = (t / 0.5).min(1.0) * (-t / 1.1).exp();
            a * (0.72 + 0.28 * fsin(std::f32::consts::TAU * (1.3 + 0.7 * fsin(std::f32::consts::TAU * 0.31 * t)) * t))
        }).collect();
        let th = noise_by_env(&NoiseColor::Brown, m, sr, &env, 90.0, 40.0, 0.7, &mut r, 2.0, 0.4);
        bus.add_mono(t0, &th, 0.34, r.range(-0.3, 0.3), 0.5);
    }
    bus.finish()
}

// ════════════════════════════ CACHOEIRA ════════════════════════════
pub fn render_waterfall(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    let n = ((dur * sr) as usize).max(1);
    // 1) corpo: rosa/grave com respiração lenta
    let ones = vec![1.0f32; n];
    let env = env_flap(&ones, sr, &mut r, 6.0, 0.35);
    let env_s = smooth_vec(&env, sr, 60.0);
    let low = noise_by_env(&NoiseColor::Brown, n, sr, &env_s, 120.0, 420.0, 0.6, &mut r, 0.6, 0.3);
    bus.add_mono(0.0, &low, 0.55, 0.0, 0.3);
    let mid = noise_by_env(&NoiseColor::Pink, n, sr, &env_s, 600.0, 2400.0, 0.6, &mut r, 1.1, 0.3);
    bus.add_mono(0.0, &mid, 0.42, 0.0, 0.35);
    // 2) grãos de água (salpicos): densidade alta na faixa 1,2–6 kHz com flap
    {
        let dens: Vec<f32> = (0..n).map(|i| clamp(0.35 + 0.65 * env_s[i], 0.0, 1.0)).collect();
        let cfg = GrainCfg {
            dur, density: 2600.0, len: (0.0009, 0.008), f: (1500.0, 6500.0), q: (1.2, 3.8),
            amp: 0.30, sigma: 1.2, pan: (-0.9, 0.9), tail: 0.0, bounce: 0.25, tone: (3200.0, 10000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.5, 0.0, 0.35);
    }
    // 3) assobio fino (névoa) e "sss" agudo
    let air = noise_by_env(&NoiseColor::White, n, sr, &env_s, 5200.0, 11000.0, 1.6, &mut r, 2.0, 0.35);
    bus.add_mono(0.0, &air, 0.2, 0.0, 0.4);
    // 4) impactos grandes (pedras/baciadas) irregulares
    for _ in 0..(dur / 2.4).ceil() as usize {
        let t = r.range(0.2, dur - 0.6);
        let e = snap_mono(sr, 0.7, 0.16, 0.25, 0.12, &mut r);
        let b = noise_by_env(&NoiseColor::Pink, e.len(), sr, &e, r.range(180.0, 320.0), 90.0, 0.6, &mut r, 4.0, 0.3);
        bus.add_mono(t, &b, 0.3, r.range(-0.5, 0.5), 0.4);
    }
    bus.finish()
}

// ════════════════════════════ VENTO ════════════════════════════
pub fn render_wind_gust(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let n = ((dur * sr) as usize).max(1);
    // rajadas: envelope irregular (sobe, assenta, sobe)
    let gusts = wave_envelope(n, sr, &mut r, 1.8, 4.5, (0.3, 1.0));
    let gs = smooth_vec(&gusts, sr, 220.0);
    // três bandas, cada uma com varredura própria e respiração independente
    for (k, (f0, f1, q, g, rate)) in [(60.0f32, 300.0f32, 0.7f32, 0.5f32, 0.12f32),
                                     (280.0, 1200.0, 1.0, 0.44, 0.2),
                                     (900.0, 3200.0, 4.5, 0.26, 0.33)].iter().enumerate() {
        let env: Vec<f32> = (0..n).map(|i| 0.08 + 0.92 * gs[i]).collect();
        let v = noise_by_env(&NoiseColor::Pink, n, sr, &env, *f0, *f1, *q, &mut r, 1.2, 0.4);
        let mut sl = v.clone();
        let mut sr_ = v;
        breathe_st(&mut sl, &mut sr_, sr, &mut r, *rate, 0.45);
        // largura estéreo por banda SEM inversão de fase (correlação > 0; some em mono nunca)
        let (wl, wr) = widen(&sl, sr, 0.45, 180.0 + k as f32 * 320.0, 0.7, &mut r);
        bus.add_stereo(0.0, &wl, &wr, *g, 0.0, 0.3);
    }
    // assobio nas quinas (quando a rajada é forte)
    for _ in 0..(dur / 3.0).ceil() as usize {
        let t = r.range(0.2, (dur - 1.6).max(0.4));
        let len = r.range(0.8, 1.6);
        let m = ((len * sr) as usize).max(1);
        let env: Vec<f32> = (0..m).map(|i| { let tt = i as f32 / sr; (tt / (len * 0.45)).min(1.0) * (1.0 - (tt / len).min(1.0)).powf(1.4) }).collect();
        let w = noise_by_env(&NoiseColor::Pink, m, sr, &env, r.range(500.0, 800.0), r.range(1500.0, 2600.0), 7.0, &mut r, 2.5, 0.5);
        let (wl, wr) = widen(&w, sr, 0.55, 900.0, 1.2, &mut r);
        bus.add_stereo(t, &wl, &wr, 0.3, r.range(-0.6, 0.6), 0.4);
    }
    // grãos: poeira/folhas secas carregadas pelo vento
    {
        let dens: Vec<f32> = (0..n).map(|i| clamp(gs[i] * 0.9, 0.0, 1.0)).collect();
        let cfg = GrainCfg {
            dur, density: 700.0, len: (0.001, 0.007), f: (2200.0, 8500.0), q: (1.5, 4.2),
            amp: 0.16, sigma: 1.2, pan: (-0.95, 0.95), tail: 0.0, bounce: 0.2, tone: (4000.0, 11000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.0, &gl, &gr, 0.42, 0.0, 0.3);
    }
    bus.finish()
}

// ════════════════════════════ SFX COM TEXTURA ════════════════════════════

/// Passo: impacto de calcanhar (peso + estalo do calçado) + roll-off do pé + grãos de brita
/// com densidade decrescente + ponta do pé. Envelopes assimétricos com quique.
pub fn render_footstep(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    // 1) peso (baque do corpo): sub curto com queda de afinação
    let th = thump_mono(sr, r.range(96.0, 120.0), r.range(48.0, 58.0), 0.035, 0.05, 0.26, 1.7, 0.06, &mut r);
    bus.add_mono(0.0, &th, 0.52, 0.0, 0.18);
    // 2) corpo do calçado: ruído com decaimento e "quique" (a sola assentando)
    let n1 = ((0.16 * sr) as usize).max(1);
    let e1 = snap_mono(sr, 0.16, 0.035, 0.35, 0.028, &mut r);
    let c1 = noise_by_env(&NoiseColor::Brown, n1, sr, &e1, 420.0, 150.0, 1.1, &mut r, 14.0, 0.3);
    bus.add_mono(0.0, &c1, 0.55, 0.0, 0.2);
    // 3) estalo do calcanhar: transiente agudo (2–5 kHz) muito curto + ressonância da borracha
    let n2 = ((0.06 * sr) as usize).max(1);
    let e2 = snap_mono(sr, 0.06, 0.006, 0.28, 0.009, &mut r);
    let c2 = noise_by_env(&NoiseColor::White, n2, sr, &e2, r.range(1500.0, 2400.0), 900.0, 1.6, &mut r, 20.0, 0.2);
    bus.add_mono(0.001, &c2, 0.4, 0.0, 0.2);
    // 4) GRITA/CASCALHO: grãos com densidade caindo (o pé "espalha" pedrinhas)
    {
        let n = ((0.35 * sr) as usize).max(1);
        let dens: Vec<f32> = (0..n).map(|i| { let t = i as f32 / sr; (0.95 * (-t / 0.09).exp()).max(0.0) }).collect();
        let cfg = GrainCfg {
            dur: 0.35, density: 520.0, len: (0.0008, 0.005), f: (1000.0, 4600.0), q: (1.4, 4.0),
            amp: 0.5, sigma: 1.15, pan: (-0.35, 0.35), tail: 0.05, bounce: 0.3, tone: (2500.0, 9000.0),
        };
        let (gl, gr) = surface_grains(sr, 0.35, &dens, &cfg, &mut r);
        bus.add_stereo(0.006, &gl, &gr, 0.42, 0.0, 0.22);
    }
    // 5) ponta do pé (roll-off): ruído médio curto, 70–95 ms depois
    let n3 = ((0.09 * sr) as usize).max(1);
    let e3 = snap_mono(sr, 0.09, 0.02, 0.2, 0.02, &mut r);
    let c3 = noise_by_env(&NoiseColor::Pink, n3, sr, &e3, 1900.0, 1100.0, 1.3, &mut r, 16.0, 0.25);
    bus.add_mono(r.range(0.07, 0.1), &c3, 0.22, 0.0, 0.22);
    bus.finish()
}

/// Soco: transiente de contato + corpo grave + pele/roupa (ruído) + ossos (modos altos).
pub fn render_punch(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let th = thump_mono(sr, r.range(150.0, 185.0), r.range(48.0, 60.0), 0.05, 0.085, 0.36, 2.2, 0.12, &mut r);
    bus.add_mono(0.0, &th, 0.9, 0.0, 0.2);
    // contato: ruído branco com ataque de 1 ms, descendo de 1,4 kHz a 320 Hz
    let n = ((0.3 * sr) as usize).max(1);
    let e = snap_mono(sr, 0.3, 0.03, 0.3, 0.022, &mut r);
    let c = noise_by_env(&NoiseColor::White, n, sr, &e, 1400.0, 320.0, 1.0, &mut r, 30.0, 0.25);
    bus.add_mono(0.0, &c, 0.8, 0.0, 0.22);
    // pele/roupa: ruído rosa com decaimento mais lento (o "tsss" do impacto)
    let n2 = ((0.22 * sr) as usize).max(1);
    let e2 = snap_mono(sr, 0.22, 0.045, 0.2, 0.03, &mut r);
    let c2 = noise_by_env(&NoiseColor::Pink, n2, sr, &e2, 2600.0, 900.0, 1.2, &mut r, 18.0, 0.3);
    bus.add_mono(0.004, &c2, 0.3, 0.0, 0.22);
    // ossos/corpo: modos curtos e inarmônicos (não é um sino: razões com jitter)
    let f1 = r.range(170.0, 215.0);
    let modes = vec![
        Mode::new(f1, 0.85, r.range(0.045, 0.075)),
        Mode::new(f1 * r.range(1.55, 1.95), 0.55, r.range(0.03, 0.05)),
        Mode::new(f1 * r.range(2.7, 3.5), 0.35, r.range(0.02, 0.032)),
        Mode::new(f1 * r.range(4.6, 6.2), 0.2, r.range(0.012, 0.02)),
    ];
    let md = modal_mono(sr, 0.3, &modes, 1.0, &mut r);
    bus.add_mono(0.0, &md, 0.34, 0.0, 0.22);
    bus.finish()
}

/// Batida na porta: transiente de nó + modo da madeira + ressonância do batente + ar.
pub fn render_door_knock(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let pitch = ctx.pitch;
    let times = [0.02f32, 0.24, 0.42];
    for (i, &dt) in times.iter().enumerate() {
        let tt = dt + r.range(-0.012, 0.012);
        let k = if i == 2 { 1.0 } else { r.range(0.80, 0.95) };
        let p0 = r.range(195.0, 225.0) * pitch;
        // 1) nó/contato: transiente muito curto e agudo
        let n = ((0.06 * sr) as usize).max(1);
        let e = snap_mono(sr, 0.06, 0.0045, 0.3, 0.007, &mut r);
        let c = noise_by_env(&NoiseColor::White, n, sr, &e, r.range(1900.0, 2800.0), 1200.0, 1.5, &mut r, 25.0, 0.2);
        bus.add_mono(tt, &c, 0.34 * k, r.range(-0.05, 0.05), 0.2);
        // 2) modo da madeira: razões inarmônicas (placa retangular/porta) com jitter
        let modes = vec![
            Mode::new(p0, 1.0, r.range(0.07, 0.10)),
            Mode::new(p0 * r.range(1.78, 1.92), 0.7, r.range(0.05, 0.07)),
            Mode::new(p0 * r.range(3.1, 3.5), 0.5, r.range(0.04, 0.055)),
            Mode::new(p0 * r.range(5.3, 6.0), 0.34, r.range(0.028, 0.04)),
            Mode::new(p0 * r.range(8.4, 9.6), 0.22, r.range(0.02, 0.028)),
            Mode::new(p0 * r.range(12.5, 14.5), 0.12, r.range(0.014, 0.02)),
        ];
        let md = modal_mono(sr, 0.6, &modes, 1.0, &mut r);
        bus.add_mono(tt, &md, 0.62 * k, r.range(-0.05, 0.05), 0.3);
        // 3) batente: baque grave curto
        let th = thump_mono(sr, 92.0 * pitch, 56.0 * pitch, 0.06, 0.08, 0.34, 1.2, 0.04, &mut r);
        bus.add_mono(tt, &th, 0.36 * k, 0.0, 0.25);
        // 4) madeira rangendo de leve depois do golpe (a folha vibra)
        let tail = vec![Mode::new(142.0 * pitch, 0.6, 0.45), Mode::new(265.0 * pitch, 0.35, 0.32), Mode::new(455.0 * pitch, 0.2, 0.2)];
        let tm = modal_mono(sr, 1.2, &tail, 1.0, &mut r);
        bus.add_mono(tt + 0.02, &tm, 0.12 * k, 0.0, 0.4);
    }
    bus.finish()
}

/// Vidro estilhaçando: muitos fragmentos (modos agudos inarmônicos) com densidade caindo,
/// mais o "tsss" dos cacos caindo no chão. Muito mais realista que 3-4 modos fixos.
pub fn render_glass_shatter(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur;
    // 1) impacto inicial (o que quebrou)
    let th = thump_mono(sr, 130.0, 60.0, 0.04, 0.06, 0.3, 1.8, 0.1, &mut r);
    bus.add_mono(0.0, &th, 0.5, 0.0, 0.25);
    let n0 = ((0.12 * sr) as usize).max(1);
    let e0 = snap_mono(sr, 0.12, 0.012, 0.4, 0.012, &mut r);
    let c0 = noise_by_env(&NoiseColor::White, n0, sr, &e0, 3200.0, 1200.0, 1.0, &mut r, 30.0, 0.3);
    bus.add_mono(0.0, &c0, 0.6, 0.0, 0.3);
    // 2) fragmentos: centenas de modos agudos (2–9 kHz), duração 5–80 ms, densidade caindo
    {
        let m = ((dur * sr) as usize).max(1);
        let dens: Vec<f32> = (0..m).map(|i| {
            let t = i as f32 / sr;
            (1.0 * (-t / 0.35).exp() + 0.12 * (-t / 1.4).exp()).max(0.0).min(1.0)
        }).collect();
        let cfg = GrainCfg {
            dur, density: 420.0, len: (0.004, 0.07), f: (2000.0, 8600.0), q: (5.0, 20.0),
            amp: 0.62, sigma: 0.9, pan: (-0.9, 0.9), tail: 0.04, bounce: 0.4, tone: (6000.0, 14000.0),
        };
        let (gl, gr) = surface_grains(sr, dur, &dens, &cfg, &mut r);
        bus.add_stereo(0.008, &gl, &gr, 0.9, 0.0, 0.3);
    }
    // 3) cacos caindo no chão: grãos finos e secos, 0,15–1,5 s, decaindo
    {
        let m = ((1.6 * sr) as usize).max(1);
        let dens: Vec<f32> = (0..m).map(|i| { let t = i as f32 / sr; (0.9 * (-t / 0.5).exp()).max(0.0) }).collect();
        let cfg = GrainCfg {
            dur: 1.6, density: 420.0, len: (0.0007, 0.004), f: (3000.0, 11000.0), q: (1.6, 5.0),
            amp: 0.5, sigma: 1.2, pan: (-0.9, 0.9), tail: 0.05, bounce: 0.35, tone: (5000.0, 15000.0),
        };
        let (gl, gr) = surface_grains(sr, 1.6, &dens, &cfg, &mut r);
        bus.add_stereo(0.1, &gl, &gr, 0.6, 0.0, 0.35);
    }
    bus.finish()
}
