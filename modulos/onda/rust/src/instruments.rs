// Instrumentos musicais sintetizados (bateria, baixo, piano, pads, leads) — todos por camadas.
use crate::dsp::*;
use crate::rng::Rng;
use crate::synth::*;

const TAU_: f32 = std::f32::consts::TAU;

// ── Bateria ────────────────────────────────────────────────────────────────
pub fn kick(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let mut out = thump_mono(sr, 165.0, 46.0, 0.045, 0.36, 0.8, 2.6, 0.22, rng);
    // corpo + clique de batida
    let mut m = vec![Mode::new(58.0, 0.55, 0.16), Mode::new(112.0, 0.3, 0.07)];
    let mm = modal_mono(sr, 0.7, &m, 1.0, rng);
    for i in 0..out.len().min(mm.len()) {
        out[i] += mm[i] * 0.5;
    }
    let ck = click_mono(sr, 2400.0, 0.8, 0.006, rng);
    for i in 0..ck.len().min(out.len()) {
        out[i] += ck[i] * 0.35;
    }
    for v in out.iter_mut() { *v *= vel; }
    m.clear();
    out
}

pub fn snare(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let mut out = vec![0.0f32; (0.5 * sr) as usize];
    // corpo
    let modes = vec![Mode::new(185.0, 1.0, 0.075), Mode::new(330.0, 0.6, 0.05), Mode::new(510.0, 0.35, 0.035)];
    let md = modal_mono(sr, 0.45, &modes, 1.0, rng);
    for i in 0..md.len().min(out.len()) { out[i] += md[i] * 0.55; }
    // ruído das molas
    let mut nl = NoiseLayer::new(NoiseColor::White, 0.4, 1.0);
    nl.perc(0.002, 0.085, 0.6);
    nl.sweep(FilterKind::Bandpass, 2200.0, 3600.0, 0.8, 0.2).filter(FilterKind::Highpass, 1100.0, 0.7);
    let n = nl.render(sr, rng);
    for i in 0..n.len().min(out.len()) { out[i] += n[i] * 0.9; }
    let ck = click_mono(sr, 3400.0, 1.1, 0.01, rng);
    for i in 0..ck.len().min(out.len()) { out[i] += ck[i] * 0.3; }
    for v in out.iter_mut() { *v *= vel; }
    out
}

pub fn clap(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let mut out = vec![0.0f32; (0.45 * sr) as usize];
    for k in 0..4 {
        let off = ((0.002 + k as f32 * 0.011 + rng.range(0.0, 0.003)) * sr) as usize;
        let mut nl = NoiseLayer::new(NoiseColor::White, 0.2, 1.0);
        nl.perc(0.001, if k == 3 { 0.07 } else { 0.02 }, if k == 3 { 0.62 } else { 0.42 });
        nl.filter(FilterKind::Bandpass, 1350.0, 1.3).filter(FilterKind::Highpass, 700.0, 0.7);
        let n = nl.render(sr, rng);
        let g = if k == 3 { 1.0 } else { 0.55 };
        for i in 0..n.len().min(out.len() - off) { out[off + i] += n[i] * g; }
    }
    for v in out.iter_mut() { *v *= vel * 1.15; }
    out
}

pub fn hat(sr: f32, rng: &mut Rng, vel: f32, open: bool) -> Vec<f32> {
    let dur = if open { 0.3 } else { 0.08 };
    let tau = if open { 0.09 } else { 0.022 };
    // 808: 6 osciladores quadrados inarmônicos + ruído HP
    let mut out = vec![0.0f32; (dur * sr) as usize];
    let freqs = [263.0f32, 400.0, 421.0, 474.0, 587.0, 845.0];
    let n = out.len();
    let mut ph = [0.0f32; 6];
    let mut nl = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    nl.perc(0.0006, tau, 0.55);
    nl.filter(FilterKind::Highpass, 7000.0, 0.9).filter(FilterKind::Bandpass, 9800.0, 0.8);
    let nz = nl.render(sr, rng);
    for i in 0..n {
        let t = i as f32 / sr;
        let mut s = 0.0f32;
        for (k, f) in freqs.iter().enumerate() {
            ph[k] += f * 2.3 / sr;
            if ph[k] >= 1.0 { ph[k] -= 1.0; }
            s += if ph[k] < 0.5 { 1.0 } else { -1.0 } * (0.9 + 0.1 * (k as f32));
        }
        let e = (-t / tau).exp() * if t < 0.0005 { t / 0.0005 } else { 1.0 };
        out[i] = (s * 0.05 + nz.get(i).copied().unwrap_or(0.0)) * e;
    }
    for v in out.iter_mut() { *v *= vel; }
    out
}

pub fn rim(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let modes = vec![Mode::new(1740.0, 1.0, 0.018), Mode::new(2600.0, 0.6, 0.012), Mode::new(4200.0, 0.35, 0.008)];
    let mut out = modal_mono(sr, 0.1, &modes, 1.0, rng);
    let ck = click_mono(sr, 2800.0, 1.4, 0.008, rng);
    for i in 0..ck.len().min(out.len()) { out[i] += ck[i] * 0.5; }
    for v in out.iter_mut() { *v *= vel * 0.7; }
    out
}

pub fn tom(sr: f32, rng: &mut Rng, vel: f32, freq: f32) -> Vec<f32> {
    let mut out = membrane_mono(sr, freq, 0.7, 0.26, rng);
    let ck = click_mono(sr, 1900.0, 1.0, 0.01, rng);
    for i in 0..ck.len().min(out.len()) { out[i] += ck[i] * 0.25; }
    for v in out.iter_mut() { *v *= vel * 0.75; }
    out
}

pub fn crash(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let dur = 2.6f32;
    let n = (dur * sr) as usize;
    let mut out = vec![0.0f32; n];
    // 12 parciais inarmônicos + ruído brilhante
    let mut modes = Vec::new();
    for _ in 0..14 {
        modes.push(Mode::new(rng.range(1800.0, 12000.0), rng.range(0.25, 1.0), rng.range(0.25, 1.1)));
    }
    let md = modal_mono(sr, dur, &modes, 1.0, rng);
    for i in 0..n.min(md.len()) { out[i] += md[i] * 0.32; }
    let mut nl = NoiseLayer::new(NoiseColor::White, dur, 1.0);
    nl.perc(0.002, 0.55, 0.5);
    nl.filter(FilterKind::Highpass, 3600.0, 0.8).filter(FilterKind::Lowpass, 12000.0, 0.6);
    let nz = nl.render(sr, rng);
    for i in 0..n.min(nz.len()) { out[i] += nz[i] * 0.6; }
    for v in out.iter_mut() { *v *= vel * 0.7; }
    out
}

// ── Baixo ─────────────────────────────────────────────────────────────────
pub fn bass(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32, sub: f32) -> Vec<f32> {
    let mut out = vec![0.0f32; ((dur + 0.25) * sr) as usize];
    let n = out.len();
    let mut o1 = Osc::new(Wave::Saw, freq);
    let mut o2 = Osc::new(Wave::Square, freq * 0.5);
    let mut o3 = Osc::new(Wave::Sine, freq);
    let mut f = Biquad::new(FilterKind::Lowpass, 420.0, 3.2, sr);
    let env = Env::adsr(0.006, 0.11, 0.55, 0.16, 1.0);
    for i in 0..n {
        let t = i as f32 / sr;
        if i % 16 == 0 {
            let k = (-t / 0.18).exp();
            let c = 260.0 + 2400.0 * k * (1.0 - 0.3 * vel);
            f.set(c.min(sr * 0.4), 3.2, sr);
        }
        let mut v = o1.tick(sr) * 0.6 + o2.tick(sr) * 0.18 + o3.tick(sr) * (0.55 + sub);
        v = f.tick(v);
        let e = if t < dur { env.at(t) } else { env.at(dur) * (1.0 - (t - dur) / 0.2).max(0.0) };
        out[i] = soft_clip(v * e * 0.9, 1.5);
    }
    for x in out.iter_mut() { *x *= vel * 0.62; }
    out
}

// ── Piano ──────────────────────────────────────────────────────────────────
/// Piano por síntese aditiva inarmônica (6 parciais com decaimento dependente da afinação) + martelo + corpo.
pub fn piano(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let rel = 0.22f32;
    let n = ((dur + rel + 0.1) * sr) as usize;
    let mut out = vec![0.0f32; n];
    let base_tau = clamp(2.4 * (261.0 / freq).powf(0.55), 0.35, 4.5);
    // parciais: ratio, amp, tau_escala, chirp
    let parts: [(f32, f32, f32, f32); 7] = [
        (1.0, 1.0, 1.0, 0.0),
        (2.003, 0.42, 0.62, 0.0),
        (3.01, 0.22, 0.42, 0.0),
        (4.02, 0.13, 0.3, 0.0),
        (5.04, 0.07, 0.22, 0.0),
        (6.07, 0.04, 0.16, 0.0),
        (0.5, 0.18, 1.2, 0.0),
    ];
    let mut phases = [0.0f32; 7];
    // filtro de brilho (cai com o tempo)
    let mut lp1 = Biquad::new(FilterKind::Lowpass, 600.0, 0.6, sr);
    let mut lp2 = Biquad::new(FilterKind::Lowpass, 600.0, 0.6, sr);
    let bright = 300.0 + 5200.0 * vel * vel;
    for i in 0..n {
        let t = i as f32 / sr;
        if i % 24 == 0 {
            let c = 200.0 + bright * (-t / 0.55).exp() + 120.0;
            lp1.set(c.min(sr * 0.42), 0.6, sr);
            lp2.set(c.min(sr * 0.42), 0.6, sr);
        }
        let mut v = 0.0f32;
        for (k, (ra, amp, ts, _)) in parts.iter().enumerate() {
            let f = freq * ra;
            if f > sr * 0.45 { continue; }
            phases[k] += TAU_ * f / sr;
            // corda dupla desafinada (beating sutil)
            let det = 1.0 + 0.0006 * (k as f32 + 1.0);
            let tau = (base_tau * ts).max(0.03);
            let e = (-t / tau).exp() * (1.0 - (-t / 0.0025).exp());
            v += fsin(phases[k]) * amp * e * (1.0 + 0.9 * fsin(phases[k] * det * 0.5) * 0.12);
        }
        v = lp2.tick(lp1.tick(v));
        // martelo
        let h = if t < 0.02 { (rng.bipolar()) * 0.9 * (-t / 0.004).exp() } else { 0.0 };
        let hv = lp1.tick(h) * 0.5;
        let mut e = if t < dur { 1.0 } else { (1.0 - (t - dur) / rel).max(0.0) };
        e *= if t < 0.003 { t / 0.003 } else { 1.0 };
        out[i] = (v * 0.62 + hv) * e;
    }
    for x in out.iter_mut() { *x *= vel * 0.42; }
    out
}

pub fn epiano(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    // Rhodes: portadora senoidal + FM 2:1 com índice que decai + tine metálico + trêmulo
    let n = ((dur + 0.4) * sr) as usize;
    let mut out = vec![0.0f32; n];
    let mut ph = 0.0f32;
    let mut ph2 = 0.0f32;
    let mut tine_ph = 0.0f32;
    let tau = clamp(1.9 * (261.0 / freq).powf(0.4), 0.4, 3.5);
    for i in 0..n {
        let t = i as f32 / sr;
        ph += TAU_ * freq / sr;
        ph2 += TAU_ * freq * 2.0 / sr;
        tine_ph += TAU_ * freq * 8.0 / sr;
        let idx = (2.1 * vel * (-t / 0.09).exp()) + 0.25;
        let body = fsin(ph + idx * fsin(ph2));
        let harm = fsin(ph2 * 0.5 + 0.012 * fsin(ph * 3.0)) * 0.25 * (-t / 0.8).exp();
        let tine = fsin(tine_ph + 0.9 * fsin(ph)) * 0.18 * vel * (-t / 0.035).exp();
        let e = if t < dur { 1.0 } else { (1.0 - (t - dur) / 0.38).max(0.0) };
        let env = e * (-t / tau).exp() * if t < 0.004 { t / 0.004 } else { 1.0 };
        let trem = 1.0 + 0.12 * fsin(TAU_ * 5.2 * t);
        out[i] = (body * 0.72 + harm + tine) * env * trem;
    }
    for x in out.iter_mut() { *x *= vel * 0.4; }
    out
}

pub fn marimba(sr: f32, rng: &mut Rng, freq: f32, vel: f32) -> Vec<f32> {
    let modes = vec![
        Mode::new(freq, 1.0, 0.22),
        Mode::new(freq * 3.93, 0.32, 0.07),
        Mode::new(freq * 9.2, 0.12, 0.03),
    ];
    let mut out = modal_mono(sr, 0.7, &modes, 1.0, rng);
    let ck = click_mono(sr, 1500.0, 0.9, 0.008, rng);
    for i in 0..ck.len().min(out.len()) { out[i] += ck[i] * 0.2; }
    for x in out.iter_mut() { *x *= vel * 0.55; }
    out
}

// ── Pads / cordas / leads ──────────────────────────────────────────────────
pub fn pad(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32, bright: f32) -> Vec<f32> {
    let n = ((dur + 1.6) * sr) as usize;
    let mut out = vec![0.0f32; n];
    let mut t = Tone::new(Wave::Saw, freq, dur, 1.0, Env::adsr(0.55, 0.6, 0.85, 1.3, 1.0));
    t.detune(9.0);
    t.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 400.0 + 1500.0 * bright, q: 1.1, to: Some(700.0 + 2200.0 * bright), sweep_time: dur * 0.7 });
    t.trem(0.13, 0.16);
    let s = t.render(sr, rng);
    for i in 0..n.min(s.len()) { out[i] += s[i]; }
    // oitava acima suave
    let mut t2 = Tone::new(Wave::Tri, freq * 2.0, dur * 0.9, 1.0, Env::adsr(0.7, 0.6, 0.8, 1.2, 1.0));
    t2.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 900.0 + 1800.0 * bright, q: 0.9, to: None, sweep_time: 1.0 });
    let s2 = t2.render(sr, rng);
    for i in 0..n.min(s2.len()) { out[i] += s2[i] * 0.22; }
    for x in out.iter_mut() { *x *= vel * 0.3; }
    out
}

pub fn strings(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let n = ((dur + 0.9) * sr) as usize;
    let mut out = vec![0.0f32; n];
    for (k, det) in [(-7.0f32), (0.0), (7.0)].iter().enumerate() {
        let mut t = Tone::new(Wave::Saw, freq * 2f32.powf(det / 1200.0), dur, 1.0, Env::adsr(0.22 + k as f32 * 0.04, 0.25, 0.82, 0.55, 1.0));
        t.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 1600.0, q: 1.4, to: Some(2800.0), sweep_time: dur * 0.5 });
        t.vib(rng.range(5.0, 6.4), 6.0);
        let s = t.render(sr, rng);
        for i in 0..n.min(s.len()) { out[i] += s[i] * 0.42; }
    }
    for x in out.iter_mut() { *x *= vel * 0.34; }
    out
}

pub fn lead(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let mut t = Tone::new(Wave::Saw, freq, dur, 1.0, Env::adsr(0.03, 0.12, 0.72, 0.2, 1.0));
    t.detune(6.0).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 2600.0, q: 2.2, to: Some(1800.0), sweep_time: dur });
    t.vib(5.8, 16.0);
    t.trem(6.0, 0.1);
    let mut out = t.render(sr, rng);
    let sq = Tone::new(Wave::Square, freq * 0.5, dur, 1.0, Env::adsr(0.04, 0.12, 0.7, 0.2, 1.0)).with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 900.0, q: 1.2, to: None, sweep_time: dur }).render(sr, rng);
    for i in 0..out.len().min(sq.len()) { out[i] += sq[i] * 0.25; }
    for x in out.iter_mut() { *x *= vel * 0.36; }
    out
}

pub fn brass(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let n = ((dur + 0.5) * sr) as usize;
    let mut out = vec![0.0f32; n];
    for (k, det) in [(-4.0f32), (4.0)].iter().enumerate() {
        let mut t = Tone::new(Wave::Saw, freq * 2f32.powf(det / 1200.0), dur, 1.0, Env::adsr(0.06, 0.16, 0.82, 0.28, 1.0));
        t.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 700.0, q: 1.6, to: Some(3000.0 * (0.6 + vel * 0.6)), sweep_time: 0.12 });
        let s = t.render(sr, rng);
        for i in 0..n.min(s.len()) { out[i] += s[i] * 0.5; }
        let _ = k;
    }
    let mut t2 = Tone::new(Wave::Square, freq, dur, 1.0, Env::adsr(0.05, 0.2, 0.8, 0.25, 1.0));
    t2.with_filter(FilterCfg { kind: FilterKind::Lowpass, freq: 1200.0, q: 1.0, to: None, sweep_time: dur });
    t2.vib(5.4, 8.0);
    let s2 = t2.render(sr, rng);
    for i in 0..n.min(s2.len()) { out[i] += s2[i] * 0.3; }
    for x in out.iter_mut() { *x *= vel * 0.3; }
    out
}

pub fn pluck_synth(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let s = ks_mono(sr, freq, dur + 0.4, 0.996, 0.62, 0.22, rng);
    let mut t = Tone::new(Wave::Tri, freq, dur * 0.6, 1.0, Env::perc(0.004, 0.16, 1.0)).render(sr, rng);
    let mut out = s;
    for i in 0..out.len().min(t.len()) { out[i] += t[i] * 0.35; }
    for x in out.iter_mut() { *x *= vel * 0.42; }
    t.clear();
    out
}

pub fn fm_bell(sr: f32, rng: &mut Rng, freq: f32, dur: f32, vel: f32) -> Vec<f32> {
    let n = ((dur + 1.4) * sr) as usize;
    let mut out = vec![0.0f32; n];
    let mut p1 = 0.0f32;
    let mut p2 = 0.0f32;
    let mut p3 = 0.0f32;
    for i in 0..n {
        let t = i as f32 / sr;
        p1 += TAU_ * freq / sr;
        p2 += TAU_ * freq * 3.5 / sr;
        p3 += TAU_ * freq * 1.41 / sr;
        let idx = 2.6 * vel * (-t / 0.35).exp() + 0.15;
        let idx2 = 0.8 * (-t / 0.12).exp();
        let v = fsin(p1 + idx * fsin(p2) + idx2 * fsin(p3));
        let e = (-t / 1.2).exp() * if t < 0.002 { t / 0.002 } else { 1.0 };
        out[i] = v * e;
    }
    for x in out.iter_mut() { *x *= vel * 0.32; }
    out
}

pub fn riser(sr: f32, rng: &mut Rng, dur: f32, vel: f32) -> Vec<f32> {
    let n = (dur * sr) as usize;
    let mut out = vec![0.0f32; n];
    let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl.swell(dur * 0.9, 0.25, 0.5);
    nl.sweep(FilterKind::Bandpass, 240.0, 4800.0, 2.4, dur * 0.97);
    let nz = nl.render(sr, rng);
    let mut ph = 0.0f32;
    for i in 0..n {
        let t = i as f32 / sr;
        let f = 110.0 * 2f32.powf(t / dur * 4.0);
        ph += TAU_ * f / sr;
        let e = (t / dur).powf(2.2);
        out[i] = nz.get(i).copied().unwrap_or(0.0) * 0.7 + (ph.sin() * 0.35 + (ph * 2.0).sin() * 0.12) * e * 0.6;
    }
    for x in out.iter_mut() { *x *= vel * 0.42; }
    out
}

pub fn impact_hit(sr: f32, rng: &mut Rng, vel: f32) -> Vec<f32> {
    let mut out = thump_mono(sr, 110.0, 32.0, 0.14, 0.6, 1.8, 2.2, 0.18, rng);
    let md = modal_mono(sr, 1.6, &[Mode::new(62.0, 0.9, 0.5), Mode::new(94.0, 0.6, 0.34), Mode::new(148.0, 0.35, 0.22)], 1.0, rng);
    for i in 0..out.len().min(md.len()) { out[i] += md[i] * 0.45; }
    let mut nl = NoiseLayer::new(NoiseColor::Brown, 1.4, 1.0);
    nl.perc(0.003, 0.32, 0.6);
    nl.sweep(FilterKind::Lowpass, 2200.0, 220.0, 1.1, 0.9);
    let nz = nl.render(sr, rng);
    for i in 0..out.len().min(nz.len()) { out[i] += nz[i] * 0.5; }
    for x in out.iter_mut() { *x *= vel * 0.62; }
    out
}

pub fn whoosh(sr: f32, rng: &mut Rng, dur: f32, vel: f32) -> Vec<f32> {
    let n = (dur * sr) as usize;
    let mut out = vec![0.0f32; n];
    let mut nl = NoiseLayer::new(NoiseColor::Pink, dur, 1.0);
    nl.swell(dur * 0.55, dur * 0.4, 0.5);
    nl.sweep(FilterKind::Bandpass, 380.0, 2600.0, 1.2, dur * 0.6).sweep(FilterKind::Bandpass, 2600.0, 900.0, 1.6, 0.001);
    let nz = nl.render(sr, rng);
    for i in 0..n { out[i] = nz.get(i).copied().unwrap_or(0.0); }
    for x in out.iter_mut() { *x *= vel * 0.42; }
    out
}

// ── util: soma mono em buffer ────────────────────────────────────────────────
pub fn add_into(dst: &mut Vec<f32>, src: &[f32], off_sec: f32, sr: f32, gain: f32) {
    let off = (off_sec.max(0.0) * sr) as usize;
    if off >= dst.len() { return; }
    for i in 0..src.len().min(dst.len() - off) {
        dst[off + i] += src[i] * gain;
    }
}

#[cfg(test)]
mod bench {
    use super::*;
    #[test]
    fn bench() {
        let sr = 48000.0;
        let mut r = Rng::new(1);
        let t0 = std::time::Instant::now();
        for _ in 0..100 { piano(sr, &mut r, 440.0, 0.9, 0.7); }
        eprintln!("piano x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..100 { bass(sr, &mut r, 110.0, 0.3, 0.8, 0.2); }
        eprintln!("bass x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..100 { kick(sr, &mut r, 0.8); }
        eprintln!("kick x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..100 { hat(sr, &mut r, 0.5, false); }
        eprintln!("hat x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..50 { pad(sr, &mut r, 220.0, 2.4, 0.8, 0.5); }
        eprintln!("pad x50: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..50 { strings(sr, &mut r, 220.0, 2.0, 0.8); }
        eprintln!("strings x50: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..50 { lead(sr, &mut r, 220.0, 0.5, 0.8); }
        eprintln!("lead x50: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..50 { brass(sr, &mut r, 220.0, 0.4, 0.8); }
        eprintln!("brass x50: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..100 { clap(sr, &mut r, 0.8); }
        eprintln!("clap x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..100 { pluck_synth(sr, &mut r, 330.0, 0.12, 0.5); }
        eprintln!("pluck x100: {:?}", t0.elapsed());
        let t0 = std::time::Instant::now();
        for _ in 0..50 { fm_bell(sr, &mut r, 660.0, 0.9, 0.8); }
        eprintln!("fm_bell x50: {:?}", t0.elapsed());
    }
}
