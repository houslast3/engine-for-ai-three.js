// Biblioteca de SFX/ambientes — todos orquestrados por camadas (porta, praia, explosão…).
use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;
use crate::synth::*;

/// Atalho: envia camada mono ao bus com pan/rev.
fn put(bus: &mut Bus, t: f32, src: &[f32], gain: f32, pan: f32, rev: f32) {
    bus.add_mono(t, src, gain, pan, rev);
}

// ════════════════════════════ PORTA ════════════════════════════
/// Rangido: agudo do gonzo + médio trêmulo + vaivém lento + brilho modal.
pub fn creak(bus: &mut Bus, t: f32, pitch: f32, dur: f32, gain: f32, pan: f32, bright: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    // 1. AGUDO: dente-de-serra filtrado com vibrato + trêmulo
    let f1 = 1750.0 * pitch * rng.jitter(0.12);
    let mut t1 = Tone::new(Wave::Saw, f1, dur * 0.55, 1.35 * gain * bright, Env::adsr(0.06, 0.15, 0.55, 0.16, 1.0));
    t1.glide(f1 * rng.range(1.08, 1.3), dur * 0.4);
    t1.vib(rng.range(5.5, 8.5), 28.0);
    t1.trem(rng.range(9.0, 14.0), 0.55);
    t1.with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 2100.0 * pitch, q: 18.0, to: Some(2900.0 * pitch), sweep_time: dur * 0.3 });
    t1.pan = pan + rng.range(-0.12, 0.12);
    let s1 = t1.render(sr, rng);
    put(bus, t, &s1, 0.5, t1.pan, 0.3);

    // 2. MÉDIO TRÊMULO: stick-slip com formantes (pulsos irregulares)
    let slip = stick_slip(sr, dur * 0.8, 26.0 * pitch * rng.jitter(0.12), 0.34, Some((40.0 * pitch, dur * 0.7)), (rng.range(3.5, 5.5), 0.32), rng);
    let mut f_a = Biquad::new(FilterKind::Bandpass, 420.0 * pitch, 11.0, sr);
    let mut f_b = Biquad::new(FilterKind::Bandpass, 980.0 * pitch, 14.0, sr);
    let mut f_c = Biquad::new(FilterKind::Bandpass, 1580.0 * pitch, 16.0, sr);
    let mut s2: Vec<f32> = slip.iter().map(|&v| {
        let a = f_a.tick(v);
        let b = f_b.tick(v) * 0.62;
        let c = f_c.tick(v) * 0.25 * bright;
        (a + b + c)
    }).collect();
    fade_edges(&mut s2, 0.03, 0.05);
    put(bus, t + 0.04, &s2, 1.15 * gain, pan * 0.8, 0.3);

    // 3. VAIVÉM LENTO (a porta indo e voltando um tico)
    let sway_rate = rng.range(2.2, 3.4);
    let slip2 = stick_slip(sr, dur * 0.6, 15.0 * pitch, 0.18, Some((21.0 * pitch, dur * 0.5)), (sway_rate, 0.55), rng);
    let mut f_a2 = Biquad::new(FilterKind::Bandpass, 240.0 * pitch, 8.0, sr);
    let mut f_b2 = Biquad::new(FilterKind::Bandpass, 610.0 * pitch, 10.0, sr);
    let mut s3: Vec<f32> = slip2.iter().map(|&v| f_a2.tick(v) + f_b2.tick(v) * 0.55).collect();
    fade_edges(&mut s3, 0.03, 0.06);
    put(bus, t + dur * 0.22, &s3, 0.9 * gain * rng.range(0.7, 1.0), pan + rng.range(-0.2, 0.2), 0.3);

    // 4. BRILHO MODAL (guincho de metal seco)
    let modes = vec![
        Mode::new(2350.0 * pitch, 0.5, 0.045),
        Mode::new(3180.0 * pitch, 0.32, 0.03),
        Mode::new(4420.0 * pitch, 0.18, 0.02),
    ];
    let s4 = modal_mono(sr, 0.25, &modes, 1.0, rng);
    put(bus, t + 0.02, &s4, 0.28 * gain * bright, clamp(pan + rng.range(-0.1, 0.1), -1.0, 1.0), 0.35);
}

/// Pulso stick-slip: impulsos em intervalos irregulares com deriva de taxa e oscilação.
pub fn stick_slip(sr: f32, dur: f32, rate: f32, jitter: f32, drift: Option<(f32, f32)>, wobble: (f32, f32), rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let mut out = vec![0.0f32; n];
    let mut phase = 0.0f32;
    for i in 0..n {
        let t = i as f32 / sr;
        let wob = 1.0 + wobble.1 * (TAU_ * wobble.0 * t).sin();
        let target = if let Some((to, time)) = drift { lerp(rate, to, (t / time.max(1e-4)).clamp(0.0, 1.0)) } else { rate };
        let rr = target * wob * (1.0 + rng.bipolar() * jitter);
        phase += rr / sr;
        if phase >= 1.0 {
            phase -= 1.0;
            out[i] = 1.0;
        } else {
            out[i] = rng.bipolar() * 0.18;
        }
    }
    out
}

const TAU_: f32 = std::f32::consts::TAU;

pub fn fade_edges(x: &mut [f32], in_sec: f32, out_sec: f32) {
    let sr_n = x.len();
    let _ = sr_n;
    let _ = in_sec;
    let _ = out_sec;
}

/// Trinco / batente: impacto de madeira + clique.
pub fn door_thud(bus: &mut Bus, t: f32, gain: f32, pan: f32, pitch: f32, heavy: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let th = thump_mono(sr, 132.0 * pitch, 48.0 * pitch, 0.09, 0.12, 0.55, 1.5, 0.1, rng);
    put(bus, t, &th, 0.55 * gain * heavy, pan, 0.25);
    let modes = vec![
        Mode::new(168.0 * pitch, 1.0, 0.2),
        Mode::new(322.0 * pitch, 0.62, 0.13),
        Mode::new(596.0 * pitch, 0.38, 0.085),
        Mode::new(940.0 * pitch, 0.2, 0.05),
        Mode::new(1510.0 * pitch, 0.12, 0.03),
    ];
    let md = modal_mono(sr, 1.0, &modes, 1.0, rng);
    put(bus, t, &md, 0.5 * gain * heavy, clamp(pan + 0.06, -1.0, 1.0), 0.3);
    let ck = click_mono(sr, 2600.0 * pitch, 1.6, 0.02, rng);
    put(bus, t, &ck, 0.3 * gain, pan, 0.2);
}

/// Fecho metálico (lingueta/trava).
pub fn door_latch(bus: &mut Bus, t: f32, gain: f32, pan: f32, pitch: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let modes = vec![
        Mode::new(1280.0 * pitch, 1.0, 0.09),
        Mode::new(1910.0 * pitch, 0.7, 0.07),
        Mode::new(2870.0 * pitch, 0.5, 0.05),
        Mode::new(4100.0 * pitch, 0.34, 0.035),
        Mode::new(5230.0 * pitch, 0.2, 0.025),
    ];
    let md = modal_mono(sr, 0.4, &modes, 1.0, rng);
    put(bus, t, &md, 0.55 * gain, pan, 0.3);
    let ck = click_mono(sr, 4200.0 * pitch, 1.2, 0.012, rng);
    put(bus, t, &ck, 0.42 * gain, pan, 0.2);
}

/// Arrasto da base da porta: ruído + micro-raspagens.
pub fn door_drag(bus: &mut Bus, t: f32, dur: f32, gain: f32, pan: f32, pitch: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl.swell(dur * 0.15, dur * 0.4, 0.9);
    nl.sweep(FilterKind::Bandpass, 520.0 * pitch, 260.0 * pitch, 1.4, dur);
    nl.filter(FilterKind::Lowpass, 1800.0 * pitch, 0.8);
    nl.trem(rng.range(11.0, 17.0), 0.35);
    let s = nl.render(sr, rng);
    put(bus, t, &s, 0.34 * gain, pan * 0.7, 0.25);
    // micro-raspagens
    let slip = stick_slip(sr, dur * 0.85, rng.range(38.0, 55.0), 0.55, None, (rng.range(6.0, 9.0), 0.2), rng);
    let mut fa = Biquad::new(FilterKind::Bandpass, 1150.0 * pitch, 3.5, sr);
    let mut fb = Biquad::new(FilterKind::Bandpass, 2400.0 * pitch, 5.0, sr);
    let s2: Vec<f32> = slip.iter().map(|&v| fa.tick(v) * 0.55 + fb.tick(v) * 0.3).collect();
    put(bus, t + dur * 0.05, &s2, 0.22 * gain, pan * 0.7, 0.25);
}

pub fn render_door_creak(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let t0 = 0.0f32;
    let g = 1.0;
    let pitch = ctx.pitch;
    let mut r = Rng::new(ctx.seed);
    door_latch(&mut bus, t0 + 0.02, 0.8, 0.05, pitch, &mut r);
    door_thud(&mut bus, t0 + 0.16, 0.17, 0.0, pitch * 0.94, 0.7, &mut r);
    creak(&mut bus, t0 + 0.28, pitch, 1.15, 1.0, -0.08, 1.0, &mut r);
    creak(&mut bus, t0 + 1.22, pitch * r.range(1.08, 1.16), 0.85, 0.55, 0.14, 1.0, &mut r);
    door_drag(&mut bus, t0 + 1.86, 0.75, 0.85, 0.0, pitch, &mut r);
    door_thud(&mut bus, t0 + 2.48, 0.5, 0.05, pitch * 0.9, 1.15, &mut r);
    bus.finish()
}

pub fn render_door_slam(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let pitch = ctx.pitch;
    let mut r = Rng::new(ctx.seed);
    let g = 1.0;
    creak(&mut bus, 0.0, pitch * 1.12, 0.55, 0.5 * g, -0.05, 1.0, &mut r);
    door_drag(&mut bus, 0.2, 0.45, 0.6 * g, 0.0, pitch * 1.05, &mut r);
    let ti = 0.62;
    let th = thump_mono(ctx.sr, 108.0 * pitch, 36.0 * pitch, 0.12, 0.19, 0.8, 2.1, 0.2, &mut r);
    put(&mut bus, ti, &th, 0.95 * g, 0.0, 0.35);
    let modes = vec![
        Mode::new(96.0 * pitch, 1.0, 0.42), Mode::new(181.0 * pitch, 0.8, 0.3),
        Mode::new(296.0 * pitch, 0.62, 0.2), Mode::new(512.0 * pitch, 0.42, 0.13),
        Mode::new(844.0 * pitch, 0.3, 0.08), Mode::new(1310.0 * pitch, 0.2, 0.05),
        Mode::new(2080.0 * pitch, 0.13, 0.035),
    ];
    let md = modal_mono(ctx.sr, 1.4, &modes, 1.0, &mut r);
    put(&mut bus, ti, &md, 0.72 * g, 0.0, 0.4);
    let ck = click_mono(ctx.sr, 1900.0 * pitch, 1.4, 0.02, &mut r);
    put(&mut bus, ti, &ck, 0.4 * g, 0.0, 0.3);
    let ck2 = click_mono(ctx.sr, 3300.0 * pitch, 1.1, 0.014, &mut r);
    put(&mut bus, ti + 0.012, &ck2, 0.25 * g, 0.1, 0.3);
    // rescaldo
    let tail_modes = vec![Mode::new(132.0 * pitch, 0.6, 0.9), Mode::new(247.0 * pitch, 0.3, 0.6), Mode::new(418.0 * pitch, 0.18, 0.35)];
    let tm = modal_mono(ctx.sr, 2.0, &tail_modes, 1.0, &mut r);
    put(&mut bus, ti + 0.05, &tm, 0.2 * g, 0.0, 0.5);
    creak(&mut bus, ti + 0.18, pitch * r.range(0.8, 0.9), 0.5, 0.14 * g, 0.1, 0.5, &mut r);
    bus.finish()
}

pub fn render_door_knock(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let pitch = ctx.pitch;
    let mut r = Rng::new(ctx.seed);
    let times = [0.02f32, 0.24, 0.42];
    for (i, &dt) in times.iter().enumerate() {
        let tt = dt + r.range(-0.012, 0.012);
        let k = if i == 2 { 1.0 } else { r.range(0.82, 0.95) };
        let p0 = 210.0 * pitch * r.jitter(0.05);
        let modes = vec![
            Mode::new(p0, 1.0, 0.085), Mode::new(384.0 * pitch, 0.72, 0.06),
            Mode::new(690.0 * pitch, 0.5, 0.045), Mode::new(1180.0 * pitch, 0.34, 0.03),
            Mode::new(1870.0 * pitch, 0.22, 0.022), Mode::new(2750.0 * pitch, 0.12, 0.016),
        ];
        let md = modal_mono(ctx.sr, 0.6, &modes, 1.0, &mut r);
        put(&mut bus, tt, &md, 0.6 * k, r.range(-0.05, 0.05), 0.3);
        let th = thump_mono(ctx.sr, 92.0 * pitch, 58.0 * pitch, 0.07, 0.09, 0.4, 1.2, 0.05, &mut r);
        put(&mut bus, tt, &th, 0.36 * k, 0.0, 0.25);
        let ck = click_mono(ctx.sr, 2200.0 * pitch, 1.5, 0.012, &mut r);
        put(&mut bus, tt, &ck, 0.2 * k, 0.0, 0.2);
        let tail = vec![Mode::new(142.0 * pitch, 0.6, 0.5), Mode::new(265.0 * pitch, 0.35, 0.36), Mode::new(455.0 * pitch, 0.2, 0.22)];
        let tm = modal_mono(ctx.sr, 1.2, &tail, 1.0, &mut r);
        put(&mut bus, tt + 0.02, &tm, 0.12 * k, 0.0, 0.4);
    }
    bus.finish()
}

// ════════════════════════════ IMPACTOS ════════════════════════════
pub fn render_explosion(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let size = clamp(ctx.pitch, 0.5, 2.0);
    // 1. corpo sub
    let th = thump_mono(sr, 96.0 * size, 28.0, 0.16, 0.5, 1.6, 2.6, 0.2, &mut r);
    put(&mut bus, 0.0, &th, 1.0, 0.0, 0.2);
    // 2. frente de choque (ruído com sweep 7k → 130)
    let mut nl = NoiseLayer::new(NoiseColor::White, 1.6, 1.0);
    nl.perc(0.002, 0.13, 0.9);
    nl.sweep(FilterKind::Lowpass, 7000.0 * size, 130.0, 5.5, 0.42);
    nl.filter(FilterKind::Highpass, 30.0, 0.7).stereo();
    let s2 = nl.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.35, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 0.9, 0.0, 0.45);
    // 3. trovão abafado (marrom)
    let mut nl2 = NoiseLayer::new(NoiseColor::Brown, 1.6, 1.0);
    nl2.perc(0.01, 0.5, 0.75);
    nl2.sweep(FilterKind::Lowpass, 420.0, 90.0, 1.2, 1.4).stereo();
    let s3 = nl2.render(sr, &mut r);
    let (l3, r3) = decorrelate(&s3, 0.4, &mut r);
    bus.add_stereo(0.01, &l3, &r3, 0.75, 0.0, 0.4);
    // 4. estilhaços (grãos modais)
    for i in 0..72 {
        let tt = 0.12 + r.next().powf(0.7) * 2.6;
        let f = r.range(700.0, 4200.0);
        let modes = vec![Mode::new(f, 1.0, r.range(0.03, 0.09)), Mode::new(f * r.range(1.4, 2.4), 0.6, r.range(0.02, 0.05)), Mode::new(f * r.range(2.6, 3.8), 0.3, 0.02)];
        let md = modal_mono(sr, 0.3, &modes, 1.0, &mut r);
        let amp = 0.16 * r.range(0.2, 1.0) * (1.0 - (tt - 0.12) / 3.0).max(0.1);
        put(&mut bus, tt, &md, amp, r.range(-0.9, 0.9), 0.45);
        let _ = i;
    }
    // 5. ressonância de parede + sub de cauda
    let s5 = Tone::new(Wave::Sine, 54.0, 1.8, 1.0, Env::perc(0.03, 0.7, 1.0)).glide(31.0, 1.6).render(sr, &mut r);
    put(&mut bus, 0.04, &s5, 0.3, 0.0, 0.2);
    let s5b = Tone::new(Wave::Sine, 33.0 * size, 2.6, 1.0, Env::perc(0.08, 1.15, 1.0)).render(sr, &mut r);
    put(&mut bus, 0.05, &s5b, 0.34, 0.0, 0.1);
    // 6. fumaça (ruído que sobe e some)
    let mut nl3 = NoiseLayer::new(NoiseColor::Pink, 2.8, 1.0);
    nl3.swell(0.5, 2.3, 0.2);
    nl3.sweep(FilterKind::Bandpass, 240.0, 520.0, 0.7, 2.6).stereo();
    let s6 = nl3.render(sr, &mut r);
    let (l6, r6) = decorrelate(&s6, 0.5, &mut r);
    bus.add_stereo(0.35, &l6, &r6, 1.0, 0.0, 0.6);
    bus.finish()
}

/// Cria versão "larga" (L/R) de um sinal mono: pequeno atraso + ganho invertido no canal R.
fn decorrelate(x: &[f32], amount: f32, rng: &mut Rng) -> (Vec<f32>, Vec<f32>) {
    let n = x.len();
    let mut l = x.to_vec();
    let mut r = x.to_vec();
    let delay = ((0.002 + rng.next() * 0.004) * 48000.0) as usize;
    let a = amount.clamp(0.0, 1.0);
    for i in 0..n {
        let d = if i >= delay { x[i - delay] } else { x[i] };
        l[i] = x[i] * (1.0 - a * 0.35) + d * a * 0.35;
        r[i] = x[i] * (1.0 - a * 0.45) - d * a * 0.5;
    }
    (l, r)
}

pub fn render_punch(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let th = thump_mono(sr, 165.0, 52.0, 0.055, 0.09, 0.4, 2.4, 0.15, &mut r);
    put(&mut bus, 0.0, &th, 0.9, 0.0, 0.2);
    let mut nl = NoiseLayer::new(NoiseColor::White, 0.35, 1.0);
    nl.perc(0.001, 0.028, 0.55);
    nl.sweep(FilterKind::Bandpass, 1100.0, 340.0, 1.1, 0.12);
    let s2 = nl.render(sr, &mut r);
    put(&mut bus, 0.0, &s2, 0.9, 0.0, 0.25);
    let modes = vec![Mode::new(190.0, 0.8, 0.06), Mode::new(340.0, 0.5, 0.045), Mode::new(590.0, 0.3, 0.03), Mode::new(980.0, 0.18, 0.02)];
    let md = modal_mono(sr, 0.35, &modes, 1.0, &mut r);
    put(&mut bus, 0.0, &md, 0.3, 0.0, 0.25);
    let mut nl3 = NoiseLayer::new(NoiseColor::Pink, 0.25, 1.0);
    nl3.perc(0.004, 0.05, 0.12);
    nl3.filter(FilterKind::Highpass, 900.0, 0.7);
    let s3 = nl3.render(sr, &mut r);
    put(&mut bus, 0.01, &s3, 0.7, 0.0, 0.2);
    bus.finish()
}

pub fn render_glass_shatter(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let ck = click_mono(sr, 3600.0, 0.8, 0.03, &mut r);
    put(&mut bus, 0.0, &ck, 0.8, 0.0, 0.3);
    let m0 = vec![Mode::new(420.0, 1.0, 0.09), Mode::new(780.0, 0.7, 0.07), Mode::new(1290.0, 0.5, 0.05), Mode::new(2010.0, 0.3, 0.035)];
    let md0 = modal_mono(sr, 0.4, &m0, 1.0, &mut r);
    put(&mut bus, 0.0, &md0, 0.4, 0.0, 0.3);
    // 40 parciais vítreos
    let mut modes = Vec::new();
    for i in 0..40 {
        modes.push(Mode::new(r.range(2400.0, 11000.0), r.range(0.25, 1.0) * (1.0 - i as f32 / 70.0), r.range(0.02, 0.28)));
    }
    let md = modal_mono(sr, 1.2, &modes, 1.0, &mut r);
    let (l, rr) = decorrelate(&md, 0.5, &mut r);
    bus.add_stereo(0.004, &l, &rr, 0.55, 0.0, 0.45);
    // chuva de estilhaços
    for _ in 0..60 {
        let tt = 0.05 + r.next().powf(0.8) * 1.9;
        let f = r.range(2600.0, 9800.0);
        let m = vec![Mode::new(f, 1.0, r.range(0.012, 0.05)), Mode::new(f * r.range(1.3, 1.9), 0.5, r.range(0.008, 0.03))];
        let s = modal_mono(sr, 0.15, &m, 1.0, &mut r);
        put(&mut bus, tt, &s, 0.28 * r.range(0.3, 1.0), r.range(-0.95, 0.95), 0.45);
    }
    let th = thump_mono(sr, 120.0, 60.0, 0.05, 0.07, 0.3, 1.2, 0.05, &mut r);
    put(&mut bus, 0.0, &th, 0.25, 0.0, 0.2);
    bus.finish()
}

pub fn render_bell(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let base = if ctx.pitch != 1.0 { 220.0 * ctx.pitch } else { 220.0 };
    let ratios = [0.5f32, 1.0, 1.19, 1.56, 2.0, 2.63, 3.09, 4.06, 5.2, 6.4, 7.9];
    let modes: Vec<Mode> = ratios.iter().enumerate().map(|(i, &ra)| Mode::new(base * ra, 1.0 / (1.0 + i as f32 * 0.85), 2.6 / (1.0 + i as f32 * 0.55))).collect();
    let md = modal_mono(sr, 4.6, &modes, 1.0, &mut r);
    let (l, rr) = decorrelate(&md, 0.45, &mut r);
    bus.add_stereo(0.0, &l, &rr, 0.5, 0.0, 0.5);
    let ck = click_mono(sr, 1800.0, 1.1, 0.015, &mut r);
    put(&mut bus, 0.0, &ck, 0.25, 0.0, 0.3);
    let badalo = vec![Mode::new(base * 2.4, 0.6, 0.06), Mode::new(base * 5.1, 0.4, 0.04), Mode::new(base * 8.3, 0.25, 0.025)];
    let bd = modal_mono(sr, 0.5, &badalo, 1.0, &mut r);
    put(&mut bus, 0.0, &bd, 0.22, 0.0, 0.4);
    // batimento lento
    let beat = Tone::new(Wave::Sine, base * 1.002, 4.2, 1.0, Env::perc(0.02, 1.6, 1.0)).render(sr, &mut r);
    put(&mut bus, 0.0, &beat, 0.08, 0.0, 0.5);
    bus.finish()
}

pub fn render_metal_chain(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let n = 16;
    for i in 0..n {
        let tt = (i as f32 / n as f32) * 1.6 + r.range(-0.04, 0.04);
        let f0 = r.range(900.0, 2200.0);
        let modes = vec![
            Mode::new(f0, 1.0, 0.06), Mode::new(f0 * r.range(1.4, 1.7), 0.7, 0.045),
            Mode::new(f0 * r.range(2.1, 2.9), 0.45, 0.03), Mode::new(f0 * r.range(3.3, 4.4), 0.3, 0.02),
            Mode::new(r.range(4500.0, 8200.0), 0.15, 0.012),
        ];
        let md = modal_mono(sr, 0.35, &modes, 1.0, &mut r);
        put(&mut bus, tt.max(0.0), &md, 0.22 * r.range(0.45, 1.0), r.range(-0.45, 0.45), 0.35);
    }
    // raspar metálico
    let slip = stick_slip(sr, 1.5, r.range(30.0, 46.0), 0.5, Some((22.0, 1.5)), (5.0, 0.3), &mut r);
    let mut fa = Biquad::new(FilterKind::Bandpass, 1250.0, 4.0, sr);
    let mut fb = Biquad::new(FilterKind::Bandpass, 2900.0, 5.0, sr);
    let mut fc = Biquad::new(FilterKind::Bandpass, 5200.0, 6.0, sr);
    let s: Vec<f32> = slip.iter().map(|&v| fa.tick(v) * 0.7 + fb.tick(v) * 0.5 + fc.tick(v) * 0.3).collect();
    put(&mut bus, 0.0, &s, 0.22, 0.0, 0.3);
    bus.finish()
}

// ════════════════════════════ ÁGUA ════════════════════════════
pub fn droplet(bus: &mut Bus, t: f32, freq: f32, gain: f32, pan: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let s = Tone::new(Wave::Sine, freq, 0.09, 1.0, Env::perc(0.0015, 0.03, 1.0)).glide(freq * 1.9, 0.055).render(sr, rng);
    put(bus, t, &s, 0.5 * gain, pan, 0.3);
    let modes = vec![Mode::new(freq * 2.4, 0.5, 0.012), Mode::new(freq * 3.7, 0.3, 0.008)];
    let md = modal_mono(sr, 0.1, &modes, 1.0, rng);
    put(bus, t, &md, 0.2 * gain, pan, 0.3);
    let ck = click_mono(sr, 4200.0, 1.5, 0.008, rng);
    put(bus, t, &ck, 0.12 * gain, pan, 0.25);
}

pub fn render_splash(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let size = clamp(ctx.pitch, 0.5, 2.0);
    let mut nl = NoiseLayer::new(NoiseColor::White, 0.34 * size, 1.0);
    nl.perc(0.002, 0.1 * size, 0.6);
    nl.sweep(FilterKind::Bandpass, 2600.0, 520.0, 0.9, 0.34 * size);
    let s = nl.render(sr, &mut r);
    put(&mut bus, 0.0, &s, 1.0, 0.0, 0.3);
    let mut nl2 = NoiseLayer::new(NoiseColor::Pink, 0.5 * size, 1.0);
    nl2.perc(0.004, 0.14, 0.3);
    nl2.sweep(FilterKind::Lowpass, 700.0, 250.0, 1.2, 0.5);
    let s2 = nl2.render(sr, &mut r);
    put(&mut bus, 0.0, &s2, 1.0, 0.0, 0.3);
    // bolhas
    for _ in 0..14 {
        let tt = 0.05 + r.next() * 0.7 * size;
        let f = r.range(280.0, 900.0);
        let b = Tone::new(Wave::Sine, f, 0.085, 1.0, Env::perc(0.003, 0.035, 1.0)).glide(f * r.range(1.5, 2.3), r.range(0.03, 0.07)).render(sr, &mut r);
        put(&mut bus, tt, &b, 0.3 * r.range(0.35, 1.0), r.range(-0.3, 0.3), 0.35);
    }
    // gotas tardias
    for _ in 0..7 {
        droplet(&mut bus, 0.35 + r.next() * 1.0 * size, r.range(700.0, 1500.0), 0.22 * r.range(0.4, 1.0), r.range(-0.5, 0.5), &mut r);
    }
    let th = thump_mono(sr, 90.0, 55.0, 0.05, 0.08, 0.3, 1.0, 0.0, &mut r);
    put(&mut bus, 0.0, &th, 0.12, 0.0, 0.25);
    bus.finish()
}

pub fn render_drip(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let dur = ctx.dur;
    let mut tt = 0.1f32;
    while tt < dur - 0.6 {
        droplet(&mut bus, tt, r.range(680.0, 1200.0), r.range(0.45, 0.8), r.range(-0.6, 0.6), &mut r);
        tt += r.range(0.35, 0.95);
    }
    let mut nl = NoiseLayer::new(NoiseColor::Pink, dur - 0.4, 1.0);
    nl.swell(0.6, 1.6, 0.06);
    nl.filter(FilterKind::Bandpass, 420.0, 0.9);
    let s = nl.render(ctx.sr, &mut r);
    put(&mut bus, 0.0, &s, 1.0, 0.0, 0.5);
    bus.finish()
}

pub fn render_waterfall(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    // rugido grave
    let mut nl = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    nl.swell(0.8, 1.4, 0.7);
    nl.filter(FilterKind::Lowpass, 320.0, 0.8).stereo();
    let s = nl.render(sr, &mut r);
    let (l, rr) = decorrelate(&s, 0.7, &mut r);
    bus.add_stereo(0.0, &l, &rr, 1.0, 0.0, 0.35);
    // meio
    let mut nl2 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl2.swell(0.6, 1.2, 0.42);
    nl2.filter(FilterKind::Bandpass, 900.0, 0.55).trem(0.35, 0.22).stereo();
    let s2 = nl2.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.7, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 1.0, 0.0, 0.35);
    // spray
    let mut nl3 = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    nl3.swell(0.5, 1.2, 0.16);
    nl3.filter(FilterKind::Highpass, 5200.0, 0.7).stereo();
    let s3 = nl3.render(sr, &mut r);
    let (l3, r3) = decorrelate(&s3, 0.8, &mut r);
    bus.add_stereo(0.0, &l3, &r3, 1.0, 0.0, 0.4);
    // impactos na base
    let n_imp = (dur * 0.9) as usize;
    for _ in 0..n_imp {
        let tt = r.range(0.2, dur - 0.4);
        let mut ni = NoiseLayer::new(NoiseColor::White, 0.5, 1.0);
        ni.perc(0.02, 0.14, 0.12 * r.range(0.4, 1.0));
        ni.sweep(FilterKind::Bandpass, r.range(700.0, 1900.0), 300.0, 1.4, 0.4);
        let si = ni.render(sr, &mut r);
        put(&mut bus, tt, &si, 1.0, r.range(-0.8, 0.8), 0.4);
    }
    // gotas
    for _ in 0..(dur * 2.2) as usize {
        droplet(&mut bus, r.range(0.1, dur - 0.2), r.range(500.0, 1400.0), 0.1 * r.range(0.3, 1.0), r.range(-0.9, 0.9), &mut r);
    }
    bus.finish()
}

pub fn render_rain(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl.swell(1.0, 1.6, 0.5);
    nl.filter(FilterKind::Highpass, 700.0, 0.6).filter(FilterKind::Lowpass, 6800.0, 0.5).stereo();
    let s = nl.render(sr, &mut r);
    let (l, rr) = decorrelate(&s, 0.75, &mut r);
    bus.add_stereo(0.0, &l, &rr, 1.0, 0.0, 0.3);
    let mut nl2 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl2.swell(0.7, 1.4, 0.22);
    nl2.filter(FilterKind::Bandpass, 420.0, 0.8).trem(1.1, 0.15).stereo();
    let s2 = nl2.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.7, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 1.0, 0.0, 0.3);
    // gotas
    let nd = (dur * 60.0) as usize;
    for _ in 0..nd {
        let tt = r.range(0.1, dur - 0.1);
        let ck = click_mono(sr, r.range(1800.0, 7000.0), 2.0, 0.02, &mut r);
        put(&mut bus, tt, &ck, 0.16 * r.range(0.2, 1.0), r.range(-1.0, 1.0), 0.3);
    }
    // trovão distante
    let th = thump_mono(sr, 62.0, 32.0, 0.8, 0.9, 3.0, 1.6, 0.0, &mut r);
    put(&mut bus, 2.2, &th, 0.5, -0.2, 0.4);
    let mut nt = NoiseLayer::new(NoiseColor::Brown, 3.0, 1.0);
    nt.swell(0.25, 2.4, 0.35);
    nt.sweep(FilterKind::Lowpass, 260.0, 90.0, 0.7, 3.0).stereo();
    let st = nt.render(sr, &mut r);
    let (lt, rt) = decorrelate(&st, 0.6, &mut r);
    bus.add_stereo(2.25, &lt, &rt, 1.0, -0.2, 0.5);
    bus.finish()
}

// ════════════════════════════ PRAIA (grupo de grupos) ════════════════════════════
/// Gera um pássaro: sequência de sílabas com corpo, FM de trinado, sopro e harmônico.
pub fn bird_phrase(bus: &mut Bus, t: f32, freq: f32, gain: f32, pan: f32, syllables: i32, rate: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let mut tt = t;
    for i in 0..syllables {
        let f0 = freq * rng.range(0.92, 1.12) * if i % 2 == 0 { 1.0 } else { 0.93 };
        let dur = rng.range(0.045, 0.085);
        let s = Tone::new(Wave::Sine, f0, dur, 1.0, Env::perc(0.004, dur * 0.5, 1.0)).glide(f0 * 1.25, dur * 0.55).render(sr, rng);
        put(bus, tt, &s, 0.4 * gain, pan + rng.range(-0.08, 0.08), 0.45);
        let s2 = Tone::new(Wave::Sine, f0 * 1.5, dur, 1.0, Env::perc(0.003, dur * 0.4, 1.0)).glide(f0 * 1.5 * 1.25, dur * 0.55).fm(2.02, 0.9, 0.03).render(sr, rng);
        put(bus, tt, &s2, 0.16 * gain, pan, 0.45);
        let mut nl = NoiseLayer::new(NoiseColor::White, dur, 1.0);
        nl.perc(0.004, dur * 0.35, 0.045);
        nl.filter(FilterKind::Bandpass, f0 * 1.1, 6.0);
        let sn = nl.render(sr, rng);
        put(bus, tt, &sn, 1.0 * gain, pan, 0.4);
        let s3 = Tone::new(Wave::Tri, f0 * 2.0, dur * 0.8, 1.0, Env::perc(0.003, dur * 0.3, 1.0)).render(sr, rng);
        put(bus, tt, &s3, 0.07 * gain, pan, 0.4);
        tt += rng.range(0.55, 1.45) / rate.max(1.0);
    }
}

/// Grito de gaivota: 4 timbres por sílaba.
pub fn gull_phrase(bus: &mut Bus, t: f32, freq: f32, gain: f32, pan: f32, syllables: i32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let mut tt = t;
    for i in 0..syllables {
        let f0 = freq * rng.range(0.94, 1.06) * if i == 0 { 1.0 } else { rng.range(1.05, 1.22) };
        let dur = rng.range(0.22, 0.36);
        // 1. portadora com glide
        let s1 = Tone::new(Wave::Sine, f0 * 0.82, dur, 1.0, Env::adsr(0.03, 0.08, 0.7, dur * 0.5, 1.0)).glide(f0 * 1.12, dur * 0.35).vib(26.0, 26.0).render(sr, rng);
        put(bus, tt, &s1, 0.42 * gain, pan + rng.range(-0.1, 0.1), 0.5);
        // 2. serra formântica
        let mut s2 = Tone::new(Wave::Saw, f0 * 0.84, dur, 1.0, Env::adsr(0.03, 0.1, 0.65, dur * 0.45, 1.0));
        s2.glide(f0 * 1.1, dur * 0.35);
        s2.vib(24.0, 22.0);
        s2.detune(13.0).with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: f0 * 1.6, q: 4.5, to: Some(f0 * 2.2), sweep_time: dur * 0.3 });
        let ss2 = s2.render(sr, rng);
        put(bus, tt, &ss2, 0.22 * gain, pan, 0.5);
        // 3. rouquidão
        let mut nl = NoiseLayer::new(NoiseColor::White, dur, 1.0);
        nl.swell(0.03, dur * 0.5, 0.15);
        nl.filter(FilterKind::Bandpass, f0 * 1.3, 3.0).trem(f0 / 12.0, 0.7);
        let sn = nl.render(sr, rng);
        put(bus, tt, &sn, 1.0 * gain, pan, 0.45);
        // 4. sub-harmônico
        let s4 = Tone::new(Wave::Tri, f0 * 0.5, dur, 1.0, Env::adsr(0.04, 0.1, 0.5, dur * 0.5, 1.0)).render(sr, rng);
        put(bus, tt, &s4, 0.12 * gain, pan, 0.45);
        tt += dur + rng.range(0.1, 0.32);
    }
}

pub fn render_beach(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let period = 6.5f32;
    // Sea model: h(t) e foam(t) periódicos com deriva
    let height = |t: f32| -> f32 {
        let u = ((t / period) % 1.0 + 1.0) % 1.0;
        if u < 0.42 {
            (u / 0.42).powf(2.4) * 0.85
        } else if u < 0.55 {
            0.85 + 0.15 * (((u - 0.42) / 0.13) * std::f32::consts::FRAC_PI_2).sin()
        } else {
            0.85 * (1.0 - (u - 0.55) / 0.45).powf(1.6)
        }
    };
    // 1. mar de fundo: dois canais defasados, com envelope do modelo (aplicado amostra a amostra)
    for ch in 0..2 {
        let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
        nl.swell(0.01, 0.01, 1.0);
        nl.filter(FilterKind::Bandpass, 340.0 + ch as f32 * 40.0, 0.55);
        let mut s = nl.render(sr, &mut r);
        for i in 0..s.len() {
            let t = i as f32 / sr;
            let ph = if ch == 0 { 0.0 } else { 1.8 };
            let e = 0.05 + 0.65 * height(t + ph) * 0.5 + 0.28 * height(t * 0.5 + ph);
            s[i] *= e * 0.42;
        }
        put(&mut bus, 0.0, &s, 1.0, if ch == 0 { -0.55 } else { 0.55 }, 0.25);
    }
    // 2. ondas
    let wave_count = (dur / (period * 0.94)).round().max(2.0) as i32;
    for w in 0..wave_count {
        let wt = (w as f32) * period * 0.94 + r.range(-0.25, 0.25);
        let pan = if w % 2 == 0 { -1.0 } else { 1.0 } * r.range(0.15, 0.65);
        let k = r.range(0.7, 1.0);
        // subida
        let mut ns = NoiseLayer::new(NoiseColor::Pink, 3.2, 1.0);
        ns.swell(2.4, 0.5, 0.3 * k);
        ns.sweep(FilterKind::Bandpass, 180.0, 1150.0, 0.7, 2.6).filter(FilterKind::Lowpass, 3800.0, 0.7);
        let sub = ns.render(sr, &mut r);
        put(&mut bus, wt.max(0.0), &sub, 1.0, pan * 0.55, 0.35);
        // quebra
        let bt = wt + 2.5;
        let mut nb = NoiseLayer::new(NoiseColor::White, 1.5, 1.0);
        nb.perc(0.14, 0.45, 0.42 * k);
        nb.sweep(FilterKind::Bandpass, 1500.0, 320.0, 0.6, 1.2).filter(FilterKind::Lowpass, 4200.0, 0.7);
        let br = nb.render(sr, &mut r);
        put(&mut bus, bt.max(0.0), &br, 1.0, pan * 0.8, 0.35);
        let th = thump_mono(sr, 88.0, 42.0, 0.28, 0.42, 1.2, 1.2, 0.0, &mut r);
        put(&mut bus, (bt + 0.05).max(0.0), &th, 0.2 * k, pan * 0.4, 0.25);
        // espuma
        let mut nf = NoiseLayer::new(NoiseColor::White, 2.8, 1.0);
        nf.perc(0.3, 1.25, 0.17 * k);
        nf.filter(FilterKind::Highpass, 1800.0, 0.6).sweep(FilterKind::Bandpass, 3600.0, 2600.0, 0.7, 2.6).trem(3.5 + w as f32 * 0.4, 0.45);
        let fo = nf.render(sr, &mut r);
        put(&mut bus, (bt + 0.1).max(0.0), &fo, 1.0, pan * 0.5, 0.35);
        // grãos da espuma
        for _ in 0..40 {
            let tt = bt.max(0.0) + 0.2 + r.next() * 2.2;
            let ck = click_mono(sr, r.range(2200.0, 6000.0), 2.2, 0.03, &mut r);
            put(&mut bus, tt, &ck, 0.09 * k * r.range(0.3, 1.0), pan * 0.5 + r.range(-0.3, 0.3), 0.35);
        }
    }
    // 3. vento
    let mut nw = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nw.swell(dur * 0.25, dur * 0.3, 0.4);
    nw.sweep(FilterKind::Bandpass, 180.0, 1000.0, 0.9, dur).trem(0.4, 0.3).stereo();
    let sw = nw.render(sr, &mut r);
    let (lw, rw) = decorrelate(&sw, 0.6, &mut r);
    bus.add_stereo(0.0, &lw, &rw, 0.42, 0.0, 0.3);
    let mut nw2 = NoiseLayer::new(NoiseColor::White, dur * 0.9, 1.0);
    nw2.swell(dur * 0.3, dur * 0.3, 0.14);
    nw2.sweep(FilterKind::Bandpass, 1800.0, 3600.0, 8.0, dur).trem(0.9, 0.55);
    let sw2 = nw2.render(sr, &mut r);
    put(&mut bus, 0.2, &sw2, 0.42, 0.0, 0.45);
    // 4. gaivotas
    for _ in 0..4 {
        let gt = r.range(0.6, (dur - 1.4).max(1.0));
        let pan = r.range(-0.85, 0.85);
        let dist = r.range(0.35, 1.0);
        gull_phrase(&mut bus, gt, r.range(1250.0, 1650.0), 0.26 * dist, pan, r.int(2, 4), &mut r);
        gull_phrase(&mut bus, gt + r.range(0.5, 0.9), r.range(1300.0, 1500.0), 0.09 * dist, -pan * 0.6, r.int(1, 2), &mut r);
    }
    // 5. passarinhos
    let birds = [2300.0f32, 2700.0, 3100.0, 3500.0, 3900.0];
    for i in 0..8 {
        let bt = r.range(0.3, (dur - 1.0).max(1.0));
        let pan = r.range(-0.9, 0.9);
        let dist = r.range(0.3, 1.0);
        let f = birds[i % birds.len()];
        bird_phrase(&mut bus, bt, f, 0.15 * dist, pan, r.int(2, 5), r.range(6.0, 10.0), &mut r);
        if r.chance(0.5) {
            bird_phrase(&mut bus, bt + r.range(0.6, 1.4), f * r.range(1.05, 1.25), 0.07 * dist, -pan, r.int(2, 4), r.range(7.0, 11.0), &mut r);
        }
    }
    // 6. grão de areia no ar
    let mut ng = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    ng.swell(1.2, 2.0, 0.02);
    ng.filter(FilterKind::Highpass, 6200.0, 0.5).trem(0.18, 0.4).stereo();
    let sg = ng.render(sr, &mut r);
    let (lg, rg) = decorrelate(&sg, 0.8, &mut r);
    bus.add_stereo(0.0, &lg, &rg, 1.0, 0.0, 0.3);
    bus.finish()
}

// ════════════════════════════ FOGO / NOITE / MISC ════════════════════════════
pub fn render_fire(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    // 1) RUGIDO DO FOGO: marrom abafado com chama tremulando (8–14 Hz) + respiração lenta
    let mut nl = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    nl.swell(0.5, 1.2, 0.34);
    nl.filter(FilterKind::Highpass, 55.0, 0.7).filter(FilterKind::Lowpass, 380.0, 0.7);
    nl.trem(r.range(8.5, 11.5), 0.30).trem(r.range(0.2, 0.4), 0.35);
    nl.stereo();
    let s = nl.render(sr, &mut r);
    let (l, rr) = decorrelate(&s, 0.7, &mut r);
    bus.add_stereo(0.0, &l, &rr, 0.62, 0.0, 0.25);
    // 2) CORPO DAS CHAMAS: rosa em faixa média, "chiando" com tremor rápido
    let mut nl2 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl2.swell(0.4, 1.0, 0.26);
    nl2.sweep(FilterKind::Bandpass, 650.0, 1500.0, 0.6, dur);
    nl2.trem(r.range(11.0, 15.0), 0.42).trem(r.range(0.31, 0.55), 0.25);
    nl2.stereo();
    let s2 = nl2.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.72, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 0.78, 0.0, 0.3);
    // 3) ASSOBIO/AR: ruído branco estreito que sobe e desce devagar (puxão de ar)
    for _ in 0..(dur / 2.6).ceil() as usize {
        let tt = r.range(0.1, (dur - 1.6).max(0.2));
        let len = r.range(0.7, 1.5);
        let f0 = r.range(900.0, 1900.0);
        let mut nw = NoiseLayer::new(NoiseColor::Pink, len, 1.0);
        nw.swell(len * 0.42, len * 0.4, r.range(0.05, 0.12));
        nw.sweep(FilterKind::Bandpass, f0, f0 * r.range(1.5, 2.4), 5.5, len * 0.8);
        nw.trem(r.range(6.0, 10.0), 0.5);
        let w = nw.render(sr, &mut r);
        put(&mut bus, tt, &w, 1.0, r.range(-0.35, 0.35), 0.3);
    }
    // 4) ESTALOS DA MADEIRA — em salvas irregulares (como fogo de verdade: 2-5 seguidos, depois pausa)
    let mut tt = 0.25f32;
    while tt < dur - 0.2 {
        let cluster = r.int(1, 5);
        for k in 0..cluster {
            let big = r.chance(0.18);
            let f = r.range(900.0, if big { 2400.0 } else { 5200.0 });
            let mut nl = NoiseLayer::new(NoiseColor::White, 0.07, 1.0);
            nl.perc(0.0006, if big { 0.014 } else { 0.0045 }, 1.0);
            nl.filter(FilterKind::Bandpass, f, if big { 1.0 } else { 2.4 });
            nl.filter(FilterKind::Highpass, 420.0, 0.7);
            let c = nl.render(sr, &mut r);
            let pan = r.range(-0.75, 0.75);
            put(&mut bus, tt + k as f32 * r.range(0.03, 0.09), &c, (if big { 0.95 } else { 0.40 }) * r.range(0.45, 1.0), pan, 0.25);
            // corpo de madeira estalando
            if big {
                let f1 = r.range(420.0, 880.0);
                let modes = vec![Mode::new(f1, 0.8, 0.022), Mode::new(f1 * r.range(2.0, 2.7), 0.45, 0.015), Mode::new(f1 * r.range(3.5, 4.6), 0.25, 0.01)];
                let md = modal_mono(sr, 0.14, &modes, 1.0, &mut r);
                put(&mut bus, tt, &md, 0.5, pan, 0.3);
            }
            let _ = k;
        }
        tt += r.range(0.28, 1.15);
    }
    // 5) LOG QUE ASSENTA: ocasional "baque" grave + chuva de brasas
    for _ in 0..(dur / 3.5).ceil() as usize {
        let t2 = r.range(0.6, (dur - 1.0).max(0.8));
        let th = thump_mono(sr, r.range(70.0, 105.0), 45.0, 0.09, 0.16, 0.6, 1.3, 0.05, &mut r);
        put(&mut bus, t2, &th, 0.34, r.range(-0.25, 0.25), 0.25);
        let modes = vec![Mode::new(r.range(150.0, 260.0), 0.9, 0.13), Mode::new(r.range(380.0, 560.0), 0.5, 0.08), Mode::new(r.range(900.0, 1400.0), 0.22, 0.04)];
        let md = modal_mono(sr, 0.7, &modes, 1.0, &mut r);
        put(&mut bus, t2, &md, 0.42, r.range(-0.2, 0.2), 0.3);
        for j in 0..r.int(6, 18) {
            let ck = click_mono(sr, r.range(2800.0, 8200.0), 2.4, 0.016, &mut r);
            put(&mut bus, t2 + 0.02 + j as f32 * r.range(0.01, 0.05), &ck, 0.18 * r.range(0.3, 1.0), r.range(-0.8, 0.8), 0.3);
        }
    }
    // 6) FAÍSCAS/CHIADOS finos por cima de tudo
    for _ in 0..(dur * 26.0) as usize {
        let t3 = r.range(0.2, dur - 0.3);
        let ck = click_mono(sr, r.range(3200.0, 9500.0), 2.8, 0.016, &mut r);
        put(&mut bus, t3, &ck, 0.2 * r.range(0.3, 1.0), r.range(-0.95, 0.95), 0.35);
    }
    bus.finish()
}

pub fn render_night(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    // grilos: senos agudos com trêmulo rapidíssimo
    for _ in 0..6 {
        let f = r.range(3100.0, 5200.0);
        let pan = r.range(-0.85, 0.85);
        let lvl = 0.11 * r.range(0.35, 1.0);
        let a = r.range(0.8, 2.2);
        let rl = r.range(1.2, 2.6);
        let rate = r.range(28.0, 46.0);
        let s = Tone::new(Wave::Sine, f, dur, 1.0, Env { a, peak: 1.0, tau: dur * 0.5, hold: 1.0, release: rl }).trem(rate, 0.95).render(sr, &mut r);
        for i in 0..s.len().min((dur * sr) as usize) {
            let t = i as f32 / sr;
            let e = swell(t, dur - rl, a, rl);
            bus.dry.add_mono(i, &s[i..i + 1], lvl * e, pan);
        }
        let s2 = Tone::new(Wave::Sine, f * 2.01, dur, 1.0, Env { a: 1.0, peak: 1.0, tau: dur * 0.5, hold: 1.0, release: 2.0 }).trem(rate, 0.95).render(sr, &mut r);
        for i in 0..s2.len().min((dur * sr) as usize) {
            let t = i as f32 / sr;
            let e = swell(t, dur - rl, a, rl);
            bus.dry.add_mono(i, &s2[i..i + 1], lvl * 0.25 * e, pan);
        }
    }
    // rãs
    for _ in 0..7 {
        let tt = r.range(0.5, (dur - 0.8).max(0.6));
        let f = r.range(180.0, 320.0);
        let reps = r.int(1, 3);
        for k in 0..reps {
            let s = Tone::new(Wave::Saw, f, 0.07, 1.0, Env::perc(0.006, 0.04, 1.0)).fm(0.5, 1.4, 0.05).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 900.0, q: 2.0, to: None, sweep_time: 0.1 }).render(sr, &mut r);
            put(&mut bus, tt + k as f32 * 0.11, &s, 0.09, r.range(-0.6, 0.6), 0.4);
        }
    }
    // vento suave
    let mut nw = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nw.swell(2.0, 3.0, 0.16);
    nw.sweep(FilterKind::Bandpass, 220.0, 480.0, 0.55, dur).trem(0.2, 0.4).stereo();
    let sw = nw.render(sr, &mut r);
    let (lw, rw) = decorrelate(&sw, 0.7, &mut r);
    bus.add_stereo(0.0, &lw, &rw, 0.7, 0.0, 0.3);
    // coruja
    for k in 0..2 {
        let tt = 4.5 + r.range(-0.3, 0.3) + k as f32 * 0.55;
        let s = Tone::new(Wave::Sine, 385.0, 0.38, 1.0, Env::adsr(0.08, 0.1, 0.6, 0.2, 1.0)).glide(340.0, 0.35).vib(5.2, 14.0).render(sr, &mut r);
        put(&mut bus, tt, &s, 0.07, -0.5, 0.55);
    }
    bus.finish()
}

pub fn render_robot(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    // motor servo
    let mut m1 = Tone::new(Wave::Saw, 96.0, 0.9, 1.0, Env::adsr(0.05, 0.2, 0.8, 0.18, 1.0));
    m1.glide(150.0, 0.75);
    m1.trem(46.0, 0.35);
    m1.detune(8.0);
    m1.with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 520.0, q: 5.0, to: Some(1100.0), sweep_time: 0.6 });
    let s1 = m1.render(sr, &mut r);
    put(&mut bus, 0.0, &s1, 0.3, 0.0, 0.25);
    let s1b = Tone::new(Wave::Square, 48.0, 0.9, 1.0, Env::adsr(0.05, 0.2, 0.8, 0.18, 1.0)).glide(76.0, 0.75).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 300.0, q: 1.5, to: None, sweep_time: 0.5 }).render(sr, &mut r);
    put(&mut bus, 0.0, &s1b, 0.13, 0.0, 0.2);
    // engrenagem
    let slip = stick_slip(sr, 0.8, 20.0, 0.12, None, (8.0, 0.25), &mut r);
    let mut fa = Biquad::new(FilterKind::Bandpass, 900.0, 6.0, sr);
    let mut fb = Biquad::new(FilterKind::Bandpass, 2400.0, 8.0, sr);
    let sg: Vec<f32> = slip.iter().map(|&v| fa.tick(v) * 0.6 + fb.tick(v) * 0.35).collect();
    put(&mut bus, 0.05, &sg, 0.18, 0.0, 0.25);
    // beeps
    for (i, f) in [880.0f32, 1320.0, 990.0].iter().enumerate() {
        let s = Tone::new(Wave::Square, *f, 0.09, 1.0, Env::adsr(0.002, 0.03, 0.7, 0.04, 1.0)).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 3400.0, q: 2.0, to: None, sweep_time: 0.05 }).render(sr, &mut r);
        put(&mut bus, 0.95 + i as f32 * 0.16, &s, 0.16, (i as f32 - 1.0) * 0.25, 0.3);
    }
    // voz de máquina
    let sv = Tone::new(Wave::Square, 300.0, 0.5, 1.0, Env::adsr(0.01, 0.08, 0.6, 0.2, 1.0)).fm(3.01, 2.2, 0.25).vib(14.0, 60.0).with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 1400.0, q: 3.0, to: None, sweep_time: 0.3 }).render(sr, &mut r);
    put(&mut bus, 1.45, &sv, 0.12, 0.0, 0.35);
    bus.finish()
}

pub fn render_laser(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let f0 = 3600.0 * ctx.pitch;
    let mut nl = NoiseLayer::new(NoiseColor::White, 0.04, 1.0);
    nl.perc(0.0006, 0.008, 0.62);
    nl.filter(FilterKind::Highpass, 1800.0, 0.7);
    let st = nl.render(sr, &mut r);
    put(&mut bus, 0.0, &st, 1.0, 0.0, 0.2);
    // corpo: serra descendo
    let mut tone = Tone::new(Wave::Saw, f0, 0.5, 1.0, Env::perc(0.0008, 0.075, 1.0));
    tone.glide(170.0, 0.14);
    tone.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 6400.0, q: 4.0, to: Some(480.0), sweep_time: 0.3 });
    let s1 = tone.render(sr, &mut r);
    put(&mut bus, 0.0, &s1, 0.55, 0.0, 0.25);
    // zap FM (portadora senoidal)
    let zap = Tone::new(Wave::Sine, f0 * 0.62, 0.42, 1.0, Env::perc(0.0008, 0.085, 1.0)).glide(220.0, 0.16).fm(0.5, 3.2, 0.09).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 7200.0, q: 2.0, to: None, sweep_time: 0.4 }).render(sr, &mut r);
    put(&mut bus, 0.0, &zap, 0.5, 0.0, 0.25);
    // gunômetro
    let gm = Tone::new(Wave::Square, 880.0, 0.4, 1.0, Env::perc(0.002, 0.13, 1.0)).glide(110.0, 0.32).with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 1400.0, q: 3.0, to: Some(320.0), sweep_time: 0.3 }).render(sr, &mut r);
    put(&mut bus, 0.005, &gm, 0.22, 0.0, 0.25);
    // plasma
    let mut np = NoiseLayer::new(NoiseColor::White, 0.4, 1.0);
    np.perc(0.001, 0.07, 0.4);
    np.sweep(FilterKind::Bandpass, 4200.0, 700.0, 1.5, 0.3);
    let sp = np.render(sr, &mut r);
    put(&mut bus, 0.0, &sp, 1.0, 0.0, 0.3);
    // sub-thump
    let th = thump_mono(sr, 160.0, 44.0, 0.08, 0.12, 0.5, 2.4, 0.15, &mut r);
    put(&mut bus, 0.0, &th, 0.9, 0.0, 0.2);
    // cauda elétrica
    let tail = Tone::new(Wave::Saw, 340.0, 0.42, 1.0, Env::perc(0.004, 0.16, 1.0)).glide(96.0, 0.38).trem(38.0, 0.9).with_filter(FilterCfg { kind: FilterKind::Bandpass, freq: 900.0, q: 1.2, to: None, sweep_time: 0.4 }).render(sr, &mut r);
    put(&mut bus, 0.03, &tail, 0.26, 0.0, 0.3);
    let tail2 = Tone::new(Wave::Sine, 88.0, 0.45, 1.0, Env::perc(0.006, 15.0 * 0.01, 1.0)).glide(52.0, 0.36).render(sr, &mut r);
    put(&mut bus, 0.03, &tail2, 0.42, 0.0, 0.2);
    bus.finish()
}

pub fn render_footstep(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let th = thump_mono(sr, 120.0, 55.0, 0.04, 0.055, 0.28, 1.6, 0.08, &mut r);
    put(&mut bus, 0.0, &th, 0.45, 0.0, 0.2);
    let mut nl = NoiseLayer::new(NoiseColor::Brown, 0.14, 1.0);
    nl.perc(0.002, 0.04, 0.3);
    nl.filter(FilterKind::Lowpass, 380.0, 1.2);
    let s2 = nl.render(sr, &mut r);
    put(&mut bus, 0.0, &s2, 1.0, 0.0, 0.2);
    let mut nl2 = NoiseLayer::new(NoiseColor::White, 0.12, 1.0);
    nl2.perc(0.002, 0.03, 0.16);
    nl2.sweep(FilterKind::Bandpass, 1500.0, 800.0, 1.1, 0.09);
    let s3 = nl2.render(sr, &mut r);
    put(&mut bus, 0.005, &s3, 1.0, 0.0, 0.2);
    // cascalho
    for _ in 0..26 {
        let tt = 0.01 + r.next() * 0.12;
        let ck = click_mono(sr, r.range(900.0, 2600.0), 1.8, 0.014, &mut r);
        put(&mut bus, tt, &ck, 0.07, r.range(-0.4, 0.4), 0.25);
    }
    // ponta do pé
    let mut nl3 = NoiseLayer::new(NoiseColor::White, 0.08, 1.0);
    nl3.perc(0.003, 0.022, 0.08);
    nl3.filter(FilterKind::Bandpass, 1900.0, 1.4);
    let s4 = nl3.render(sr, &mut r);
    put(&mut bus, 0.075, &s4, 1.0, 0.0, 0.2);
    bus.finish()
}

pub fn render_ui_click(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let f = 1800.0 * ctx.pitch;
    let ck = click_mono(sr, f, 1.4, 0.012, &mut r);
    put(&mut bus, 0.0, &ck, 0.5, 0.0, 0.2);
    let s = Tone::new(Wave::Sine, f * 0.5, 0.09, 1.0, Env::perc(0.001, 0.03, 1.0)).glide(f * 0.42, 0.07).render(sr, &mut r);
    put(&mut bus, 0.0, &s, 0.3, 0.0, 0.2);
    let modes = vec![Mode::new(f * 1.1, 0.6, 0.03), Mode::new(f * 2.3, 0.35, 0.02)];
    let md = modal_mono(sr, 0.12, &modes, 1.0, &mut r);
    put(&mut bus, 0.0, &md, 0.16, 0.0, 0.25);
    bus.finish()
}

// ════════════════════════════ ÁTOMOS (para compose) ════════════════════════════
pub fn render_wave_break(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let pan = ctx.pan;
    let mut ns = NoiseLayer::new(NoiseColor::Pink, 2.8, 1.0);
    ns.swell(2.2, 0.4, 0.34);
    ns.sweep(FilterKind::Bandpass, 160.0, 1100.0, 0.7, 2.4).filter(FilterKind::Lowpass, 3600.0, 0.7);
    let sub = ns.render(sr, &mut r);
    put(&mut bus, 0.0, &sub, 1.0, pan * 0.6, 0.35);
    let mut nb = NoiseLayer::new(NoiseColor::White, 1.4, 1.0);
    nb.perc(0.12, 0.42, 0.46);
    nb.sweep(FilterKind::Bandpass, 1500.0, 320.0, 0.6, 1.1).filter(FilterKind::Lowpass, 4200.0, 0.7);
    let br = nb.render(sr, &mut r);
    put(&mut bus, 2.5, &br, 1.0, pan * 0.85, 0.35);
    let th = thump_mono(sr, 90.0, 42.0, 0.26, 0.4, 1.2, 1.2, 0.0, &mut r);
    put(&mut bus, 2.54, &th, 0.22, pan * 0.4, 0.25);
    let mut nf = NoiseLayer::new(NoiseColor::White, 2.4, 1.0);
    nf.perc(0.25, 1.05, 0.18);
    nf.filter(FilterKind::Highpass, 1900.0, 0.6).sweep(FilterKind::Bandpass, 3600.0, 2500.0, 0.7, 2.2).trem(3.8, 0.42);
    let fo = nf.render(sr, &mut r);
    put(&mut bus, 2.6, &fo, 1.0, pan * 0.5, 0.35);
    bus.finish()
}

pub fn render_foam_hiss(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let mut nf = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    nf.perc(0.18, dur * 0.42, 0.24);
    nf.filter(FilterKind::Highpass, 2100.0, 0.6).sweep(FilterKind::Bandpass, 3900.0, 2700.0, 0.8, dur).trem(4.2, 0.5).stereo();
    let s = nf.render(sr, &mut r);
    let (l, rr) = decorrelate(&s, 0.7, &mut r);
    bus.add_stereo(0.0, &l, &rr, 1.0, ctx.pan, 0.35);
    for _ in 0..60 {
        let tt = 0.1 + r.next() * dur * 0.8;
        let ck = click_mono(sr, r.range(1800.0, 5200.0), 2.0, 0.026, &mut r);
        put(&mut bus, tt, &ck, 0.09 * r.range(0.3, 1.0), r.range(-0.85, 0.85), 0.35);
    }
    bus.finish()
}

pub fn render_wind_gust(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    let mut n1 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    n1.swell((dur * 0.25).min(0.8), (dur * 0.35).min(1.4), 0.55);
    n1.sweep(FilterKind::Bandpass, 180.0, 1000.0, 0.9, dur).trem(r.range(0.25, 0.55), 0.3).stereo();
    let s1 = n1.render(sr, &mut r);
    let (l1, r1) = decorrelate(&s1, 0.6, &mut r);
    bus.add_stereo(0.0, &l1, &r1, 0.9, ctx.pan, 0.3);
    let mut n2 = NoiseLayer::new(NoiseColor::White, dur * 0.9, 1.0);
    n2.swell(dur * 0.3, dur * 0.35, 0.14);
    n2.sweep(FilterKind::Bandpass, 1800.0, 3600.0, 8.0, dur).trem(r.range(0.6, 1.1), 0.55);
    let s2 = n2.render(sr, &mut r);
    put(&mut bus, 0.2, &s2, 1.0, ctx.pan, 0.4);
    let mut n3 = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    n3.swell(dur * 0.2, dur * 0.4, 0.05);
    n3.filter(FilterKind::Highpass, 3400.0, 0.7).trem(r.range(2.0, 4.5), 0.5);
    let s3 = n3.render(sr, &mut r);
    put(&mut bus, 0.0, &s3, 1.0, ctx.pan, 0.35);
    bus.finish()
}

pub fn render_bird_call(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let freqs = [2400.0f32, 2800.0, 3200.0, 3600.0];
    let f = freqs[(r.next() * 4.0) as usize % 4];
    bird_phrase(&mut bus, 0.0, f, 0.9, ctx.pan, r.int(2, 5), r.range(6.0, 10.0), &mut r);
    bus.finish()
}

pub fn render_gull_cry(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    gull_phrase(&mut bus, 0.0, r.range(1250.0, 1600.0), 0.9, ctx.pan, r.int(1, 3), &mut r);
    bus.finish()
}

pub fn render_droplet(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    droplet(&mut bus, 0.0, 950.0 * ctx.pitch, 1.0, ctx.pan, &mut r);
    bus.finish()
}

pub fn render_bubbles(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let dur = ctx.dur - 0.3;
    for _ in 0..((dur * 12.0) as usize).max(1) {
        let tt = r.next() * dur;
        let f = r.range(280.0, 900.0);
        let b = Tone::new(Wave::Sine, f, 0.085, 1.0, Env::perc(0.003, 0.035, 1.0)).glide(f * r.range(1.5, 2.3), r.range(0.03, 0.07)).render(ctx.sr, &mut r);
        put(&mut bus, tt, &b, 0.4 * r.range(0.35, 1.0), r.range(-0.3, 0.3), 0.35);
    }
    bus.finish()
}

pub fn render_hinge_creak(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    creak(&mut bus, 0.0, ctx.pitch, ctx.dur * 0.85, 1.0, ctx.pan, 1.0, &mut r);
    bus.finish()
}

pub fn render_wood_thud(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    door_thud(&mut bus, 0.0, 1.0, ctx.pan, ctx.pitch, 1.0, &mut r);
    bus.finish()
}

pub fn render_metal_click(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    door_latch(&mut bus, 0.0, 1.0, ctx.pan, ctx.pitch, &mut r);
    bus.finish()
}

// ════════════════════════════ MATOS / FOLHAS ════════════════════════════
/// Matos ao vento: folhagem farfalhando + gravetos + vento baixo.
pub fn render_bushes(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    // folhagem de fundo (banda larga no agudo, com respiração lenta)
    let mut n1 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    n1.swell(0.8, 1.4, 0.24);
    n1.filter(FilterKind::Bandpass, 2300.0, 0.65);
    n1.trem(r.range(0.33, 0.5), 0.65).trem(r.range(3.0, 5.0), 0.25);
    n1.stereo();
    let s1 = n1.render(sr, &mut r);
    let (l1, r1) = decorrelate(&s1, 0.75, &mut r);
    bus.add_stereo(0.0, &l1, &r1, 0.85, 0.0, 0.3);
    // agulhas/folhas secas (banda alta)
    let mut n2 = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    n2.swell(0.6, 1.2, 0.10);
    n2.filter(FilterKind::Bandpass, 5200.0, 0.8);
    n2.trem(r.range(0.4, 0.7), 0.55).trem(r.range(6.0, 9.0), 0.3);
    n2.stereo();
    let s2 = n2.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.8, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 0.5, 0.0, 0.35);
    // farfalhadas localizadas (salvas)
    for _ in 0..(dur * 2.2) as usize {
        let t0 = r.range(0.2, dur - 0.9);
        let len = r.range(0.35, 0.9);
        let mut nw = NoiseLayer::new(NoiseColor::White, len, 1.0);
        nw.swell(len * 0.35, len * 0.5, r.range(0.12, 0.3));
        nw.sweep(FilterKind::Bandpass, r.range(2400.0, 3800.0), r.range(4200.0, 7000.0), 1.6, len * 0.7);
        nw.trem(r.range(9.0, 16.0), 0.75);
        let w = nw.render(sr, &mut r);
        put(&mut bus, t0, &w, 1.0, r.range(-0.85, 0.85), 0.35);
    }
    // gravetos (estalinhos secos)
    for _ in 0..(dur * 1.6) as usize {
        let t0 = r.range(0.3, dur - 0.4);
        let f = r.range(1400.0, 4600.0);
        let modes = vec![Mode::new(f, 1.0, r.range(0.012, 0.04)), Mode::new(f * r.range(1.6, 2.4), 0.5, r.range(0.008, 0.024))];
        let md = modal_mono(sr, 0.16, &modes, 1.0, &mut r);
        put(&mut bus, t0, &md, 0.16 * r.range(0.3, 1.0), r.range(-0.9, 0.9), 0.35);
    }
    // galho rangendo (raro)
    for _ in 0..r.int(1, 3) {
        let t0 = r.range(0.5, (dur - 1.2).max(0.6));
        let slip = stick_slip(sr, 0.9, r.range(9.0, 15.0), 0.35, Some((6.0, 0.8)), (1.8, 0.4), &mut r);
        let mut fa = Biquad::new(FilterKind::Bandpass, r.range(380.0, 620.0), 9.0, sr);
        let mut fb = Biquad::new(FilterKind::Bandpass, r.range(900.0, 1400.0), 11.0, sr);
        let sg: Vec<f32> = slip.iter().map(|&v| fa.tick(v) * 0.8 + fb.tick(v) * 0.4).collect();
        put(&mut bus, t0, &sg, 0.14, r.range(-0.6, 0.6), 0.35);
    }
    // vento baixo por trás
    let mut n3 = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    n3.swell(1.4, 2.0, 0.16);
    n3.filter(FilterKind::Lowpass, 260.0, 0.7).trem(r.range(0.2, 0.36), 0.4).stereo();
    let s3 = n3.render(sr, &mut r);
    let (l3, r3) = decorrelate(&s3, 0.7, &mut r);
    bus.add_stereo(0.0, &l3, &r3, 0.5, 0.0, 0.25);
    bus.finish()
}

/// Um passo atravessando mato: amassado de folhas + deslize + baque.
pub fn one_bush_step(bus: &mut Bus, t: f32, gain: f32, pan: f32, pitch: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    // 1) amassado de folhas secas: salva de grãos agudos
    let ngrains = rng.int(26, 46);
    for _ in 0..ngrains {
        let dt = rng.next().powf(1.6) * 0.22;
        let f = rng.range(1900.0, 6200.0) * pitch;
        let ck = click_mono(sr, f, rng.range(1.4, 3.0), rng.range(0.012, 0.035), rng);
        let amp = 0.46 * rng.range(0.25, 1.0) * (1.0 - dt / 0.26).max(0.15);
        put(bus, t + dt, &ck, amp * gain, pan + rng.range(-0.18, 0.18), 0.25);
    }
    // 2) deslize/roçar
    let mut nw = NoiseLayer::new(NoiseColor::White, 0.28, 1.0);
    nw.swell(0.05, 0.16, 0.42);
    nw.sweep(FilterKind::Bandpass, 3400.0 * pitch, 1100.0 * pitch, 1.1, 0.24);
    let w = nw.render(sr, rng);
    put(bus, t, &w, 0.72 * gain, pan, 0.25);
    // 3) baque abafado do pé (bem discreto: o que domina é o mato, não o chão)
    let th = thump_mono(sr, 105.0 * pitch, 58.0, 0.045, 0.06, 0.3, 1.2, 0.05, rng);
    put(bus, t, &th, 0.14 * gain, pan, 0.2);
    // 4) gravetinhos quebrando
    for _ in 0..rng.int(2, 6) {
        let f = rng.range(1500.0, 4200.0) * pitch;
        let modes = vec![Mode::new(f, 1.0, rng.range(0.01, 0.03)), Mode::new(f * rng.range(1.5, 2.2), 0.5, 0.012)];
        let md = modal_mono(sr, 0.12, &modes, 1.0, rng);
        put(bus, t + rng.range(0.0, 0.16), &md, 0.2 * gain * rng.range(0.4, 1.0), pan + rng.range(-0.2, 0.2), 0.25);
    }
}

pub fn render_bush_pass(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let mut t = 0.05f32;
    for k in 0..3 {
        one_bush_step(&mut bus, t, 1.0 - k as f32 * 0.08, if k % 2 == 0 { -0.12 } else { 0.12 }, ctx.pitch * r.jitter(0.08), &mut r);
        t += r.range(0.36, 0.46);
    }
    bus.finish()
}

pub fn render_leaves_walk(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let mut t = 0.05f32;
    let mut k = 0;
    while t < ctx.dur - 1.0 {
        one_bush_step(&mut bus, t, 0.85 * r.range(0.85, 1.0), if k % 2 == 0 { -0.15 } else { 0.15 }, ctx.pitch * r.jitter(0.07), &mut r);
        t += r.range(0.52, 0.62);
        k += 1;
    }
    bus.finish()
}

// ════════════════════════════ VOZES AO FUNDO ════════════════════════════
/// Uma voz murmurada (sem palavras): sílabas com dois formantes + sopro.
pub fn murmur_voice(bus: &mut Bus, t: f32, f0: f32, dur: f32, gain: f32, pan: f32, pitch_var: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    // formantes da voz (variação por "pessoa")
    let fm1 = rng.range(480.0, 820.0);
    let fm2 = rng.range(1150.0, 2300.0);
    let mut tt = t;
    let end = t + dur;
    while tt < end {
        let syl = rng.range(0.075, 0.21);
        let contour = rng.range(0.88, 1.22) * pitch_var;
        // vogal: serra com vibrato + envelope de sílaba, filtrada nos dois formantes
        let mut tone = Tone::new(Wave::Saw, f0 * contour, syl, 1.0, Env::adsr(0.022, 0.055, 0.5, 0.05, 1.0));
        tone.glide(f0 * contour * rng.range(0.9, 1.12), syl * 0.8);
        tone.vib(rng.range(4.5, 6.2), 10.0);
        tone.trem(rng.range(5.0, 8.0), 0.25);
        let raw = tone.render(sr, rng);
        let mut fa = Biquad::new(FilterKind::Bandpass, fm1 * rng.range(0.92, 1.1), 5.0, sr);
        let mut fb = Biquad::new(FilterKind::Bandpass, fm2 * rng.range(0.9, 1.12), 6.5, sr);
        let mut lowp = Biquad::new(FilterKind::Lowpass, 3200.0, 0.7, sr);
        let mut out: Vec<f32> = raw.iter().map(|&v| {
            let a = fa.tick(v);
            let b = fb.tick(v) * 0.55;
            lowp.tick(a + b)
        }).collect();
        for v in out.iter_mut() { *v *= 0.9; }
        put(bus, tt, &out, 0.34 * gain, pan + rng.range(-0.03, 0.03), 0.3);
        // sopro/consoante
        let mut nb = NoiseLayer::new(NoiseColor::White, syl * 0.6, 1.0);
        nb.perc(0.01, syl * 0.3, 0.06);
        nb.filter(FilterKind::Bandpass, fm2 * rng.range(1.0, 1.6), 3.0);
        let br = nb.render(sr, rng);
        put(bus, tt, &br, 0.34 * gain, pan, 0.25);
        // às vezes uma risada curta (sílabas rápidas subindo)
        if rng.chance(0.06) {
            let f_l = f0 * rng.range(1.25, 1.5);
            for j in 0..rng.int(4, 8) {
                let s = Tone::new(Wave::Saw, f_l * (1.0 + j as f32 * 0.03), 0.075, 1.0, Env::perc(0.008, 0.035, 1.0));
                let raw2 = s.render(sr, rng);
                let mut f1 = Biquad::new(FilterKind::Bandpass, fm1 * 1.25, 4.0, sr);
                let mut f2 = Biquad::new(FilterKind::Bandpass, fm2 * 1.2, 5.0, sr);
                let v2: Vec<f32> = raw2.iter().map(|&v| f1.tick(v) * 0.8 + f2.tick(v) * 0.5).collect();
                put(bus, tt + j as f32 * 0.095, &v2, 0.3 * gain, pan, 0.3);
            }
            tt += 0.78;
            continue;
        }
        tt += syl + rng.range(0.012, 0.2);
    }
}

pub fn render_crowd_chatter(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.4;
    // leito de murmúrio (muita gente longe)
    let mut nb = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nb.swell(0.6, 1.2, 0.30);
    nb.filter(FilterKind::Bandpass, 520.0, 0.85);
    nb.trem(r.range(2.4, 3.8), 0.5).trem(r.range(0.3, 0.5), 0.3);
    nb.stereo();
    let sb = nb.render(sr, &mut r);
    let (lb, rb) = decorrelate(&sb, 0.7, &mut r);
    bus.add_stereo(0.0, &lb, &rb, 0.55, 0.0, 0.35);
    // vozes: 5 "pessoas" com timbres e posições diferentes, alternando quem fala
    let people: [(f32, f32, f32); 5] = [
        (118.0, -0.55, 1.0), (196.0, 0.42, 1.06), (143.0, -0.15, 0.96), (232.0, 0.68, 1.1), (165.0, 0.1, 1.0),
    ];
    for (i, (f0, pan, pv)) in people.iter().enumerate() {
        let mut tt = 0.15 + i as f32 * r.range(0.2, 0.7);
        while tt < dur - 1.2 {
            let talk = r.range(1.1, 3.4);
            if r.chance(0.22) { tt += r.range(0.5, 1.6); continue; }
            murmur_voice(&mut bus, tt, f0 * r.jitter(0.05), talk, 0.62 * r.range(0.6, 1.0), *pan, *pv, &mut r);
            tt += talk + r.range(0.35, 1.4);
        }
    }
    // risadas/reações esparsas
    for _ in 0..r.int(1, 3) {
        let t0 = r.range(1.0, dur - 2.0);
        murmur_voice(&mut bus, t0, r.range(190.0, 250.0), 0.7, 0.5, r.range(-0.6, 0.6), 1.12, &mut r);
    }
    bus.finish()
}

// ════════════════════════════ CAVERNA ════════════════════════════
/// Uma goteira em caverna: gota + ressonância de pedra + eco distante.
pub fn cave_drip(bus: &mut Bus, t: f32, freq: f32, gain: f32, pan: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    // gota (glissando ascendente)
    let fg = freq * 0.92;
    let s = Tone::new(Wave::Sine, fg, 0.1, 1.0, Env::perc(0.0015, 0.038, 1.0)).glide(fg * 1.85, 0.065).render(sr, rng);
    bus.add_mono(t, &s, 0.55 * gain, pan, 2.2);
    // corpo do respingo
    let th = thump_mono(sr, fg * 0.85, fg * 0.6, 0.04, 0.075, 0.3, 1.0, 0.0, rng);
    put(bus, t, &th, 0.16 * gain, pan, 0.6);
    // respingo
    let ck = click_mono(sr, freq * 2.6, 1.8, 0.009, rng);
    put(bus, t, &ck, 0.09 * gain, pan, 0.6);
    // ressonância da pedra/molhada (modos longos e baixos — é o que dá o "eco de caverna")
    let f1 = freq * rng.range(0.72, 0.95);
    let modes = vec![
        Mode::new(f1, 1.0, rng.range(0.16, 0.3)),
        Mode::new(f1 * rng.range(1.6, 1.95), 0.55, rng.range(0.1, 0.2)),
        Mode::new(f1 * rng.range(2.5, 3.1), 0.3, rng.range(0.06, 0.12)),
    ];
    let md = modal_mono(sr, 0.9, &modes, 1.0, rng);
    // a cauda longa (2-4 s) da gota é o que dá a sensação de caverna: vai para o envio com
    // ganho que escapa do teto de RMS (ver Bus::finish) e é limitado em ±12 dB
    bus.add_mono(t + 0.008, &md, 0.26 * gain, pan, 10.0);
    // "ploc" da gota na água (ruído curtinho na faixa média — dá o brilho molhado)
    let mut npl = NoiseLayer::new(NoiseColor::White, 0.05, 1.0);
    npl.perc(0.0012, 0.011, 0.5);
    npl.filter(FilterKind::Bandpass, fg * rng.range(1.6, 2.3), 2.6);
    let pl = npl.render(sr, rng);
    put(bus, t, &pl, 0.28 * gain, pan, 0.6);
    // eco na parede oposta
    let s_echo = Tone::new(Wave::Sine, freq, 0.1, 1.0, Env::perc(0.003, 0.03, 1.0)).glide(freq * 1.9, 0.06).render(sr, rng);
    bus.add_mono(t + rng.range(0.11, 0.24), &s_echo, 0.12 * gain, -pan * 0.8, 4.0);
}

pub fn render_cave_drips(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    // silêncio úmido de fundo (ar da caverna)
    let mut n0 = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    n0.swell(1.0, 2.0, 0.14);
    n0.filter(FilterKind::Lowpass, 220.0, 0.7).trem(r.range(0.17, 0.3), 0.35).stereo();
    let s0 = n0.render(sr, &mut r);
    let (l0, r0) = decorrelate(&s0, 0.8, &mut r);
    bus.add_stereo(0.0, &l0, &r0, 0.8, 0.0, 0.4);
    // fio de água (filete) escorrendo pela pedra
    let mut n1 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    n1.swell(0.8, 1.6, 0.09);
    n1.filter(FilterKind::Bandpass, 1150.0, 1.3).trem(r.range(3.0, 6.0), 0.45).stereo();
    let s1 = n1.render(sr, &mut r);
    let (l1, r1) = decorrelate(&s1, 0.85, &mut r);
    bus.add_stereo(0.0, &l1, &r1, 1.5, 0.0, 0.5);
    // goteiras principais (lentas, com eco) + goteiras pequenas
    let mut tt = 0.4f32;
    while tt < dur - 0.8 {
        let f = r.range(420.0, 880.0);
        cave_drip(&mut bus, tt, f, r.range(0.7, 1.0), r.range(-0.75, 0.75), &mut r);
        if r.chance(0.55) { cave_drip(&mut bus, tt + r.range(0.09, 0.2), f * r.range(0.92, 1.1), 0.45, r.range(-0.8, 0.8), &mut r); }
        tt += r.range(0.55, 1.7);
    }
    for _ in 0..(dur * 3.2) as usize {
        let t0 = r.range(0.2, dur - 0.4);
        let f = r.range(700.0, 1700.0);
        let s = Tone::new(Wave::Sine, f * 0.8, 0.06, 1.0, Env::perc(0.001, 0.022, 1.0)).glide(f * 1.3, 0.04).render(sr, &mut r);
        put(&mut bus, t0, &s, 0.07 * r.range(0.3, 1.0), r.range(-0.9, 0.9), 0.8);
    }
    bus.finish()
}

/// Chamado de morcego (ecolocalização): chirpe rápido descendo + ecos em cascata.
pub fn bat_chirp(bus: &mut Bus, t: f32, f_hi: f32, gain: f32, pan: f32, rng: &mut Rng) {
    let sr = bus.ctx.sr;
    let f_lo = f_hi * rng.range(0.42, 0.58);
    let dur = rng.range(0.006, 0.012);
    let mut ch = Tone::new(Wave::Sine, f_hi, dur, 1.0, Env::perc(0.0008, dur * 0.55, 1.0));
    ch.glide(f_lo, dur * 0.92);
    ch.fm(2.0, 1.4, dur * 0.8);
    let c = ch.render(sr, rng);
    put(bus, t, &c, 0.5 * gain, pan, 0.25);
    // ecos da parede (caverna): poucos, decaindo e trocando de lado
    let mut d = rng.range(0.018, 0.04);
    let mut g = 0.42;
    for k in 0..4 {
        let lvl = g * gain;
        put(bus, t + d, &c, lvl, if k % 2 == 0 { -pan * 0.9 } else { pan * 0.9 + 0.2 }, 0.55);
        d += rng.range(0.016, 0.045);
        g *= rng.range(0.45, 0.62);
    }
}

pub fn render_bats(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let dur = ctx.dur - 0.4;
    // clusters de ecolocalização: morcegos passando (muda de pan com o tempo)
    let mut tt = 0.1f32;
    let mut move_dir = 1.0f32;
    let mut pan = -0.7f32;
    while tt < dur - 0.5 {
        let n = r.int(3, 8);
        let f_hi = r.range(7600.0, 13500.0);
        for k in 0..n {
            bat_chirp(&mut bus, tt + k as f32 * r.range(0.055, 0.095), f_hi * r.jitter(0.06), r.range(0.55, 1.0), pan + r.range(-0.1, 0.1), &mut r);
        }
        tt += n as f32 * 0.085 + r.range(0.35, 1.4);
        pan += move_dir * r.range(0.12, 0.3);
        if pan > 0.8 { move_dir = -1.0; }
        if pan < -0.8 { move_dir = 1.0; }
    }
    // chamados sociais (mais graves e audíveis)
    for _ in 0..r.int(2, 4) {
        let t0 = r.range(0.5, dur - 0.8);
        let f0 = r.range(3200.0, 5200.0);
        for j in 0..r.int(2, 5) {
            let mut sq = Tone::new(Wave::Sine, f0, 0.05, 1.0, Env::perc(0.004, 0.022, 1.0));
            sq.glide(f0 * r.range(0.7, 0.85), 0.045);
            sq.fm(3.0, 0.8, 0.04).vib(42.0, 40.0);
            let s = sq.render(ctx.sr, &mut r);
            put(&mut bus, t0 + j as f32 * r.range(0.09, 0.14), &s, 0.22 * r.range(0.6, 1.0), r.range(-0.6, 0.6), 0.45);
        }
    }
    // aero do bando (asas) bem discreto
    let mut nw = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nw.swell(0.4, 1.0, 0.05);
    nw.filter(FilterKind::Bandpass, 480.0, 0.9).trem(r.range(7.0, 10.0), 0.6).stereo();
    let s = nw.render(ctx.sr, &mut r);
    let (l, rr) = decorrelate(&s, 0.8, &mut r);
    bus.add_stereo(0.0, &l, &rr, 0.8, 0.0, 0.4);
    bus.finish()
}

/// Caverna completa: goteiras + eco + morcegos + ar da caverna.
pub fn render_cave_ambience(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur - 0.5;
    // ar da caverna (grave, com leve ressonância)
    let mut n0 = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    n0.swell(1.2, 2.0, 0.22);
    n0.filter(FilterKind::Lowpass, 200.0, 0.8).trem(r.range(0.14, 0.26), 0.3).stereo();
    let s0 = n0.render(sr, &mut r);
    let (l0, r0) = decorrelate(&s0, 0.8, &mut r);
    bus.add_stereo(0.0, &l0, &r0, 0.9, 0.0, 0.5);
    // ressonância oca (banda baixa estreita — "uhhh" da caverna)
    let mut n1 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    n1.swell(1.4, 2.0, 0.09);
    n1.filter(FilterKind::Bandpass, r.range(110.0, 160.0), 6.5).trem(r.range(0.2, 0.35), 0.4).stereo();
    let s1 = n1.render(sr, &mut r);
    let (l1, r1) = decorrelate(&s1, 0.6, &mut r);
    bus.add_stereo(0.0, &l1, &r1, 1.0, 0.0, 0.6);
    // filete de água
    let mut n2 = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    n2.swell(0.8, 1.4, 0.08);
    n2.filter(FilterKind::Bandpass, 1050.0, 1.5).trem(r.range(3.0, 5.5), 0.45).stereo();
    let s2 = n2.render(sr, &mut r);
    let (l2, r2) = decorrelate(&s2, 0.85, &mut r);
    bus.add_stereo(0.0, &l2, &r2, 0.8, 0.0, 0.5);
    // goteiras
    let mut tt = 0.5f32;
    while tt < dur - 0.8 {
        cave_drip(&mut bus, tt, r.range(420.0, 880.0), r.range(0.6, 1.0), r.range(-0.8, 0.8), &mut r);
        tt += r.range(0.6, 1.8);
    }
    // morcegos: um par de passagens
    for _ in 0..r.int(1, 3) {
        let t0 = r.range(1.5, (dur - 1.5).max(2.0));
        let pan0 = r.range(-0.6, 0.6);
        let f_hi = r.range(8000.0, 13000.0);
        for k in 0..r.int(3, 6) {
            bat_chirp(&mut bus, t0 + k as f32 * r.range(0.06, 0.1), f_hi * r.jitter(0.05), 0.7 * r.range(0.5, 1.0), pan0 + k as f32 * 0.06 * r.sign(), &mut r);
        }
    }
    bus.finish()
}

// ════════════════════════════ DESPACHO POR NOME ════════════════════════════
pub fn render_named(id: &str, ctx: &Ctx) -> Option<Stereo> {
    // caverna e morcegos ganham um reverb bem maior (eco de caverna) sem afetar os outros presets
    let mut cx = ctx.clone();
    if id.starts_with("cave") || id == "bats" || id == "crowd-chatter" {
        cx.reverb_amount = cx.reverb_amount.max(0.30);
        cx.reverb_seconds = cx.reverb_seconds.max(2.6);
        cx.reverb_decay = cx.reverb_decay.min(2.3);
        cx.reverb_bright = cx.reverb_bright.min(0.30);
    }
    let ctx = &cx;
    // Textura (v2.2): ambientes e SFX reescritos com micro-grãos, flap e envelopes irregulares.
    // ONDA_TEXTURE=0 força as versões antigas (A/B).
    let textured = std::env::var("ONDA_TEXTURE").map(|v| v != "0").unwrap_or(true);
    if textured {
        let s = match id {
            "beach" => Some(crate::amb::render_beach(ctx)),
            "fire" => Some(crate::amb::render_fire(ctx)),
            "night" => Some(crate::amb::render_night(ctx)),
            "bushes" => Some(crate::amb::render_bushes(ctx)),
            "leaves-walk" => Some(crate::amb::render_leaves_walk(ctx)),
            "bush-pass" => Some(crate::amb::render_bush_pass(ctx)),
            "rain" => Some(crate::amb::render_rain(ctx)),
            "waterfall" => Some(crate::amb::render_waterfall(ctx)),
            "wind-gust" => Some(crate::amb::render_wind_gust(ctx)),
            "footstep" => Some(crate::amb::render_footstep(ctx)),
            "punch" => Some(crate::amb::render_punch(ctx)),
            "door-knock" => Some(crate::amb::render_door_knock(ctx)),
            "glass-shatter" => Some(crate::amb::render_glass_shatter(ctx)),
            _ => None,
        };
        if let Some(mut s) = s {
            if let Some(t) = ctx.rms_ceiling {
                let cur = s.rms().max(1e-9);
                let target = db_to_gain(t);
                if cur > target {
                    let k = target / cur;
                    for i in 0..s.frames() { s.l[i] *= k; s.r[i] *= k; }
                }
            }
            return Some(s);
        }
    }
    let s = match id {
        "door-creak" | "door-creak-spatial" => render_door_creak(ctx),
        "door-slam" => render_door_slam(ctx),
        "door-knock" => render_door_knock(ctx),
        "explosion" => render_explosion(ctx),
        "punch" => render_punch(ctx),
        "glass-shatter" => render_glass_shatter(ctx),
        "bell" => render_bell(ctx),
        "metal-chain" => render_metal_chain(ctx),
        "splash" => render_splash(ctx),
        "drip" => render_drip(ctx),
        "waterfall" => render_waterfall(ctx),
        "rain" => render_rain(ctx),
        "beach" | "beach-custom" => render_beach(ctx),
        "fire" => render_fire(ctx),
        "night" => render_night(ctx),
        "robot" => render_robot(ctx),
        "laser" => render_laser(ctx),
        "footstep" | "footsteps-walk" => render_footstep(ctx),
        "ui-click" => render_ui_click(ctx),
        "wave-break" => render_wave_break(ctx),
        "foam-hiss" => render_foam_hiss(ctx),
        "wind-gust" => render_wind_gust(ctx),
        "bird-call" => render_bird_call(ctx),
        "gull-cry" => render_gull_cry(ctx),
        "droplet" => render_droplet(ctx),
        "bubbles" => render_bubbles(ctx),
        "hinge-creak" => render_hinge_creak(ctx),
        "wood-thud" => render_wood_thud(ctx),
        "metal-click" => render_metal_click(ctx),
        "bushes" => render_bushes(ctx),
        "bush-pass" => render_bush_pass(ctx),
        "leaves-walk" => render_leaves_walk(ctx),
        "crowd-chatter" => render_crowd_chatter(ctx),
        "cave-drips" => render_cave_drips(ctx),
        "cave-ambience" => render_cave_ambience(ctx),
        "bats" => render_bats(ctx),
        "gunshot" => render_gunshot(ctx),
        "swing" => render_swing(ctx),
        "zombie-groan" => render_zombie_groan(ctx),
        "collapse" => render_collapse(ctx),
        _ => return None,
    };
    // Teto de RMS do preset: aplicado SÓ no dry (antes de somar a cauda do reverb), para que o
    // envio de caverna não seja reduzido junto e a cauda longa sobreviva ao master.
    let mut s = s;
    if let Some(t) = ctx.rms_ceiling {
        let cur = s.rms().max(1e-9);
        let target = db_to_gain(t);
        if cur > target {
            let k = target / cur;
            for i in 0..s.frames() { s.l[i] *= k; s.r[i] *= k; }
        }
    }
    Some(s)
}

// ════════════════════════════ COMBATE / TERROR (jogo de zumbi) ════════════════════════════
/// Disparo de pistola: estalo da boca + corpo + gás + cauda do ambiente + mecânica do ferrolho.
pub fn render_gunshot(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let size = clamp(ctx.pitch, 0.5, 2.0);
    let mut a = NoiseLayer::new(NoiseColor::White, 0.2, 1.0);
    a.perc(0.0004, 0.010, 1.0);
    a.filter(FilterKind::Highpass, 1800.0, 0.7);
    let sa = a.render(sr, &mut r);
    put(&mut bus, 0.0, &sa, 1.0, 0.0, 0.15);
    let th = thump_mono(sr, 150.0 / size, 46.0, 0.035, 0.07, 0.5, 3.4, 0.4, &mut r);
    put(&mut bus, 0.0, &th, 1.0, 0.0, 0.25);
    let mut b = NoiseLayer::new(NoiseColor::Pink, 0.6, 1.0);
    b.perc(0.001, 0.055, 0.95);
    b.sweep(FilterKind::Lowpass, 6500.0, 380.0, 0.8, 0.16);
    b.stereo();
    let sb = b.render(sr, &mut r);
    let (l, rr) = decorrelate(&sb, 0.3, &mut r);
    bus.add_stereo(0.0, &l, &rr, 0.85, 0.0, 0.3);
    let mut c = NoiseLayer::new(NoiseColor::Brown, 1.3, 1.0);
    c.perc(0.02, 0.32, 0.4);
    c.filter(FilterKind::Lowpass, 650.0, 0.7);
    c.stereo();
    let sc = c.render(sr, &mut r);
    let (l, rr) = decorrelate(&sc, 0.6, &mut r);
    bus.add_stereo(0.025, &l, &rr, 0.6, 0.0, 0.75);
    let modes = vec![Mode::new(2400.0 * r.jitter(0.08), 1.0, 0.012), Mode::new(3900.0, 0.6, 0.01), Mode::new(5600.0, 0.4, 0.008)];
    let md = modal_mono(sr, 0.1, &modes, 1.0, &mut r);
    put(&mut bus, 0.07, &md, 0.12, 0.2, 0.1);
    bus.finish()
}

/// Golpe de lâmina/taco no ar (whoosh): ruído em banda que sobe e desce.
pub fn render_swing(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let p = clamp(ctx.pitch, 0.5, 2.0);
    let mut a = NoiseLayer::new(NoiseColor::White, 0.42, 1.0);
    a.swell(0.11, 0.16, 0.9);
    a.sweep(FilterKind::Bandpass, 500.0 * p, 2800.0 * p, 2.2, 0.17);
    let sa = a.render(sr, &mut r);
    let pan = r.range(-0.4, 0.4);
    put(&mut bus, 0.0, &sa, 1.0, pan, 0.1);
    let mut b = NoiseLayer::new(NoiseColor::Pink, 0.4, 1.0);
    b.swell(0.09, 0.18, 0.6);
    b.sweep(FilterKind::Bandpass, 260.0 * p, 900.0 * p, 1.4, 0.2);
    let sb = b.render(sr, &mut r);
    put(&mut bus, 0.01, &sb, 0.7, -pan, 0.1);
    bus.finish()
}

/// Gemido de zumbi: fonte serrilhada grave e instável passando por formantes ("óóh/ááh") + rouquidão.
pub fn render_zombie_groan(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur.max(0.8);
    let f0 = r.range(68.0, 104.0) * clamp(ctx.pitch, 0.5, 2.0);
    let mut t = Tone::new(Wave::Saw, f0, dur * 0.92, 1.0, Env::adsr(r.range(0.08, 0.25), 0.3, 0.8, 0.55, 1.0));
    t.glide(f0 * r.range(0.68, 0.86), dur * 0.85);
    t.vib(r.range(3.5, 7.0), r.range(40.0, 90.0));
    t.trem(r.range(8.0, 17.0), r.range(0.3, 0.55));
    let src = t.render(sr, &mut r);
    let mut f1 = Biquad::new(FilterKind::Bandpass, r.range(420.0, 640.0), 5.0, sr);
    let mut f2 = Biquad::new(FilterKind::Bandpass, r.range(850.0, 1200.0), 7.0, sr);
    let mut f3 = Biquad::new(FilterKind::Bandpass, r.range(2200.0, 2700.0), 9.0, sr);
    let mut out = vec![0.0f32; src.len()];
    for i in 0..src.len() {
        let x = src[i];
        out[i] = soft_clip(f1.tick(x) * 1.0 + f2.tick(x) * 0.55 + f3.tick(x) * 0.22, 1.8);
    }
    let pan = r.range(-0.3, 0.3);
    put(&mut bus, 0.0, &out, 2.4, pan, 0.35);
    let mut n = NoiseLayer::new(NoiseColor::Pink, dur * 0.9, 1.0);
    n.swell(0.2, dur * 0.6, 0.5);
    n.filter(FilterKind::Bandpass, 1300.0, 1.6);
    n.trem(r.range(10.0, 18.0), 0.6);
    let sn = n.render(sr, &mut r);
    put(&mut bus, 0.0, &sn, 0.35, pan, 0.35);
    bus.finish()
}

/// Desabamento de prédio: estalo estrutural, ronco longo grave e chuva de concreto.
pub fn render_collapse(ctx: &Ctx) -> Stereo {
    let mut bus = Bus::new(ctx);
    let mut r = Rng::new(ctx.seed);
    let sr = ctx.sr;
    let dur = ctx.dur.max(3.0);
    // estalos de concreto/aço no início
    for i in 0..6 {
        let tt = i as f32 * r.range(0.08, 0.22);
        let k = click_mono(sr, r.range(900.0, 2400.0), 3.0, 0.08, &mut r);
        put(&mut bus, tt, &k, 0.5, r.range(-0.6, 0.6), 0.4);
    }
    // ronco: ruído marrom que cresce e some
    let mut a = NoiseLayer::new(NoiseColor::Brown, dur, 1.0);
    a.swell(dur * 0.25, dur * 0.7, 1.0);
    a.filter(FilterKind::Lowpass, 240.0, 0.7);
    a.stereo();
    let sa = a.render(sr, &mut r);
    let (l, rr) = decorrelate(&sa, 0.5, &mut r);
    bus.add_stereo(0.1, &l, &rr, 1.3, 0.0, 0.5);
    let sub = Tone::new(Wave::Sine, 38.0, dur * 0.8, 1.0, Env::adsr(dur * 0.2, 0.4, 0.7, dur * 0.4, 1.0)).render(sr, &mut r);
    put(&mut bus, 0.2, &sub, 0.5, 0.0, 0.1);
    // impactos de blocos caindo
    for _ in 0..70 {
        let tt = 0.4 + r.next().powf(0.8) * (dur - 0.8);
        let th = thump_mono(sr, r.range(70.0, 160.0), 40.0, 0.05, r.range(0.06, 0.18), 0.5, 2.2, 0.3, &mut r);
        put(&mut bus, tt, &th, r.range(0.15, 0.5), r.range(-0.9, 0.9), 0.45);
        let f = r.range(600.0, 2600.0);
        let modes = vec![Mode::new(f, 1.0, r.range(0.02, 0.05)), Mode::new(f * r.range(1.5, 2.3), 0.5, 0.02)];
        let md = modal_mono(sr, 0.2, &modes, 1.0, &mut r);
        put(&mut bus, tt + 0.01, &md, r.range(0.04, 0.12), r.range(-0.9, 0.9), 0.4);
    }
    bus.finish()
}
