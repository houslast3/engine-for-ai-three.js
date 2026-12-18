// Música: arranjo em compassos + instrumentos sintetizados → buffer estéreo 48k.
use crate::dsp::*;
use crate::instruments::*;
use crate::mix::*;
use crate::rng::Rng;
use crate::synth::*;

pub struct SongInfo {
    pub id: &'static str,
    pub title: &'static str,
    pub bpm: f32,
    pub bars: usize,
    pub seconds: f32,
}

pub fn songs() -> Vec<SongInfo> {
    vec![
        SongInfo { id: "aurora", title: "Aurora", bpm: 96.0, bars: 32, seconds: 0.0 },
        SongInfo { id: "chrome-dawn", title: "Chrome Dawn", bpm: 112.0, bars: 56, seconds: 0.0 },
    ]
}

struct Seq {
    bus: Bus,
    bpm: f32,
    sr: f32,
    rng: Rng,
    gain: f32, // ganho da seção corrente
}

impl Seq {
    fn new(bpm: f32, bars: usize, sr: f32, seed: u32, rev: (f32, f32, f32), comp: (f32, f32)) -> Self {
        let beat = 60.0 / bpm;
        let dur = bars as f32 * 4.0 * beat + 6.0;
        let mut ctx = Ctx::new(sr, dur);
        ctx.reverb_amount = rev.0;
        ctx.reverb_seconds = rev.1;
        ctx.reverb_decay = rev.2;
        ctx.comp_threshold = comp.0;
        ctx.comp_ratio = comp.1;
        ctx.tail_fade = 3.5;
        ctx.seed = seed;
        ctx.rms_ceiling = Some(-16.0);
        ctx.eq_low = -7.0;
        ctx.eq_high = 6.0;
        ctx.eq_air = 3.0;
        ctx.eq_presence = -1.0;
        ctx.hp_hz = 38.0;
        Seq { bus: Bus::new(&ctx), bpm, sr, rng: Rng::new(seed), gain: 1.0 }
    }
    #[inline]
    fn t(&self, bar: f32, beat: f32) -> f32 {
        (bar * 4.0 + beat) * 60.0 / self.bpm
    }
    fn add(&mut self, buf: &[f32], time: f32, gain: f32, pan: f32, rev: f32) {
        self.bus.add_mono(time, buf, gain * self.gain, pan, rev);
    }
}

fn hz(n: &str) -> f32 {
    note_freq(n)
}

/// Transpõe um nome de nota em `semis` semitons.
fn tr(n: &str, semis: f32) -> f32 {
    note_freq(n) * 2f32.powf(semis / 12.0)
}

// ══════════════════════════════ AURORA ══════════════════════════════
pub fn render_aurora(sr: f32, seed: u32) -> Stereo {
    let mut q = Seq::new(96.0, 32, sr, seed, (0.26, 3.2, 2.6), (-15.0, 2.6));
    let chords: [(&str, &[&str]); 4] = [
        ("D", &["D3", "A3", "D4", "F#4", "A4"]),
        ("Bm", &["B2", "F#3", "B3", "D4", "F#4"]),
        ("G", &["G2", "D3", "G3", "B3", "D4"]),
        ("A", &["A2", "E3", "A3", "C#4", "E4"]),
    ];
    let arp_order = [0usize, 2, 1, 3, 4, 3, 2, 1];

    for bar in 0..32usize {
        let sec = bar / 8; // 4 seções de 8 compassos
        let ch = &chords[bar / 2 % 4];
        let ch_next = &chords[(bar / 2 + 1) % 4];
        q.gain = match sec {
            0 => 0.82,
            1 => 0.95,
            2 => 1.05,
            _ => 1.0,
        };
        let barf = bar as f32;

        // PAD — acorde sustentado por 2 compassos (entra nos compassos pares)
        if bar % 2 == 0 {
            for (i, n) in ch.1.iter().enumerate() {
                let f = hz(n);
                let b = pad(sr, &mut q.rng, f, 4.6, 0.9, if sec == 0 { 0.35 } else { 0.6 });
                q.add(&b, q.t(barf, 0.0), 0.24 - i as f32 * 0.012, -0.35 + i as f32 * 0.17, 0.55);
            }
        }
        // STRINGS (seções 1-3) — nota longa na fundamental + quinta
        if sec >= 1 {
            let f = hz(ch.1[1]);
            let b = strings(sr, &mut q.rng, f, 3.8, 0.85);
            q.add(&b, q.t(barf, 0.0), 0.20, -0.45, 0.6);
            if bar % 2 == 1 {
                let b2 = strings(sr, &mut q.rng, hz(ch_next.1[2]), 1.9, 0.8);
                q.add(&b2, q.t(barf, 2.0), 0.16, 0.45, 0.6);
            }
        }
        // PIANO — arpejo em colcheias
        for k in 0..8 {
            let tight = (k % 2 == 0) as i32;
            let idx = arp_order[k];
            let note = ch.1[(idx + 1).min(ch.1.len() - 1)];
            let f = hz(note) * if idx == 4 { 2.0 } else { 1.0 };
            let vel = if tight == 1 { 0.72 } else { 0.5 } + 0.1 * (k == 0) as u8 as f32;
            let b = piano(sr, &mut q.rng, f, 0.9, vel + if sec == 0 { 0.1 } else { 0.0 });
            q.add(&b, q.t(barf, k as f32 * 0.5), if sec == 0 { 0.42 } else { 0.34 }, -0.2 + 0.4 * ((k as f32) / 7.0), 0.4);
        }
        // BAIXO (seções 1-3)
        if sec >= 1 {
            let root = hz(ch.1[0]) * 0.5;
            let b = bass(sr, &mut q.rng, root, 1.45, 0.8, 0.2);
            q.add(&b, q.t(barf, 0.0), 0.36, 0.0, 0.05);
            if bar % 2 == 1 {
                let b2 = bass(sr, &mut q.rng, root * 1.5, 0.6, 0.65, 0.1);
                q.add(&b2, q.t(barf, 3.0), 0.28, 0.05, 0.05);
            }
        }
        // BATERIA LEVE (seções 1-3)
        if sec >= 1 {
            let k = kick(sr, &mut q.rng, 0.85);
            q.add(&k, q.t(barf, 0.0), 0.44, 0.0, 0.06);
            if bar % 2 == 1 {
                let k2 = kick(sr, &mut q.rng, 0.7);
                q.add(&k2, q.t(barf, 2.5), 0.34, 0.0, 0.06);
            }
            for k in 0..8 {
                let open = k == 7 && bar % 4 == 3;
                let h = hat(sr, &mut q.rng, if k % 2 == 0 { 0.5 } else { 0.32 }, open);
                q.add(&h, q.t(barf, k as f32 * 0.5), 0.22, 0.25 - (k % 2) as f32 * 0.2, 0.15);
            }
            if bar % 4 == 3 {
                let r = rim(sr, &mut q.rng, 0.7);
                q.add(&r, q.t(barf, 3.5), 0.25, 0.15, 0.3);
            }
        }
        // MELODIA (seções 2-3): fm-bell + lead em notas longas
        if sec == 2 || sec == 3 {
            let melody: [(&str, f32, f32); 4] = [("A5", 0.0, 1.5), ("F#5", 1.5, 1.0), ("E5", 2.5, 1.0), ("D5", 3.5, 0.5)];
            for (i, (n, b, len)) in melody.iter().enumerate() {
                let f = hz(n) * if i == 0 { 1.0 } else { 1.0 };
                let bl = fm_bell(sr, &mut q.rng, f, len * 0.6, 0.85);
                q.add(&bl, q.t(barf, *b), 0.20, 0.3 - i as f32 * 0.15, 0.6);
                if sec == 3 && i % 2 == 0 {
                    let ld = lead(sr, &mut q.rng, f * 0.5, len * 0.9, 0.55);
                    q.add(&ld, q.t(barf, *b), 0.10, -0.25, 0.5);
                }
            }
        }
        // CRASH na virada de seção
        if bar % 8 == 0 && bar > 0 {
            let c = crash(sr, &mut q.rng, 0.7);
            q.add(&c, q.t(barf, 0.0), 0.26, 0.0, 0.5);
        }
        // RISER antes da virada
        if bar % 8 == 7 {
            let r = riser(sr, &mut q.rng, 4.0 * 60.0 / q.bpm, 0.8);
            q.add(&r, q.t(barf, 0.0), 0.16, 0.0, 0.4);
        }
    }
    q.bus.finish()
}

// ══════════════════════════════ CHROME DAWN ══════════════════════════════
pub fn render_chrome_dawn(sr: f32, seed: u32) -> Stereo {
    let mut q = Seq::new(112.0, 56, sr, seed, (0.22, 2.6, 3.0), (-13.0, 2.8));
    // progressão de 4 compassos: Am | F | C | G
    let chords: [(&str, &[&str]); 4] = [
        ("Am", &["A2", "E3", "A3", "C4", "E4"]),
        ("F", &["F2", "C3", "F3", "A3", "C4"]),
        ("C", &["C3", "G3", "C4", "E4", "G4"]),
        ("G", &["G2", "D3", "G3", "B3", "D4"]),
    ];
    for bar in 0..56usize {
        let sec = match bar {
            0..=7 => 0,    // intro
            8..=15 => 1,   // build
            16..=31 => 2,  // drop 1
            32..=39 => 3,  // break
            _ => 4,        // drop 2 / final
        };
        let ch = &chords[bar % 4];
        let barf = bar as f32;
        let beat = 60.0 / q.bpm;
        q.gain = match sec {
            0 => 0.9,
            1 => 0.95,
            2 => 1.05,
            3 => 0.9,
            _ => 1.08,
        };

        // ── PAD em todas as seções (mais forte no break)
        if bar % 2 == 0 {
            let g = if sec == 3 { 0.30 } else { 0.16 };
            for (i, n) in ch.1.iter().enumerate().take(4) {
                let b = pad(sr, &mut q.rng, hz(n), 2.0 * 4.0 * beat, 0.85, if sec == 3 { 0.75 } else { 0.5 });
                q.add(&b, q.t(barf, 0.0), g - i as f32 * 0.015, -0.4 + i as f32 * 0.26, 0.55);
            }
        }
        // ── ARPEJO (pluck) em intro/build/break/drop2
        if sec == 0 || sec == 1 || sec == 3 || sec == 4 {
            for k in 0..16 {
                let idx = [1usize, 3, 2, 4, 1, 3, 2, 4][k % 8].min(ch.1.len() - 1);
                let f = hz(ch.1[idx]) * if k % 4 == 3 { 2.0 } else { 1.0 };
                let vel = 0.45 + 0.25 * ((k % 4 == 0) as u8 as f32) + if sec == 3 { 0.15 } else { 0.0 };
                let b = pluck_synth(sr, &mut q.rng, f, 0.12, vel);
                q.add(&b, q.t(barf, k as f32 * 0.25), if sec == 3 { 0.26 } else { 0.20 }, -0.35 + 0.7 * (k as f32 / 15.0), 0.45);
            }
        }
        // ── BATERIA nas seções 1,2,4
        if sec == 1 || sec == 2 || sec == 4 {
            // kick 4-on-floor
            for k in 0..4 {
                let vel = if sec == 1 { 0.78 } else { 0.95 };
                let b = kick(sr, &mut q.rng, vel);
                q.add(&b, q.t(barf, k as f32), 0.52, 0.0, 0.05);
            }
            // clap/snare nos tempos 2 e 4 (drop), snare no 4 (build)
            if sec == 2 || sec == 4 {
                for k in [1.0f32, 3.0] {
                    let c = clap(sr, &mut q.rng, 0.8);
                    q.add(&c, q.t(barf, k), 0.34, 0.0, 0.3);
                    let s = snare(sr, &mut q.rng, 0.55);
                    q.add(&s, q.t(barf, k), 0.22, 0.05, 0.25);
                }
            } else if sec == 1 && bar % 2 == 1 {
                let s = snare(sr, &mut q.rng, 0.7);
                q.add(&s, q.t(barf, 3.0), 0.26, 0.0, 0.25);
            }
            // hats em semicolcheias
            for k in 0..16 {
                let open = k % 8 == 6;
                let vel = if k % 4 == 0 { 0.62 } else if k % 2 == 0 { 0.42 } else { 0.28 };
                let h = hat(sr, &mut q.rng, vel, open);
                q.add(&h, q.t(barf, k as f32 * 0.25), 0.20, 0.3 - ((k % 4) as f32) * 0.15, 0.12);
            }
            // rim / tom de passagem
            if bar % 4 == 3 {
                for (j, b) in [3.0f32, 3.25, 3.5, 3.75].iter().enumerate() {
                    let tm = tom(sr, &mut q.rng, 0.6 + j as f32 * 0.1, 95.0 * (1.0 + j as f32 * 0.14));
                    q.add(&tm, q.t(barf, *b), 0.24, -0.3 + j as f32 * 0.2, 0.3);
                }
            }
        }
        // ── BAIXO nas seções 1,2,4
        if sec == 1 || sec == 2 || sec == 4 {
            let root = hz(ch.1[0]);
            for k in 0..8 {
                let f = if k % 4 == 3 { root * 2.0 } else if k % 2 == 1 { root * 1.5 } else { root };
                let len = 0.26 * beat * 4.0 / 2.0;
                let b = bass(sr, &mut q.rng, f, len, if k % 2 == 0 { 0.95 } else { 0.72 }, 0.25);
                q.add(&b, q.t(barf, k as f32 * 0.5), 0.42, 0.0, 0.04);
            }
        } else if sec == 3 {
            let root = hz(ch.1[0]);
            let b = bass(sr, &mut q.rng, root, 4.0 * beat * 0.9, 0.6, 0.35);
            q.add(&b, q.t(barf, 0.0), 0.34, 0.0, 0.08);
        }
        // ── BREAK: piano + sinos
        if sec == 3 {
            for k in 0..4 {
                let n = ch.1[k + 1];
                let b = piano(sr, &mut q.rng, hz(n), 1.6, 0.7);
                q.add(&b, q.t(barf, k as f32), 0.40, -0.25 + k as f32 * 0.17, 0.5);
            }
            let bl = fm_bell(sr, &mut q.rng, hz(ch.1[3]) * 2.0, 1.2, 0.7);
            q.add(&bl, q.t(barf, 2.0), 0.24, 0.3, 0.6);
        }
        // ── DROPS: lead + brass stabs + piano
        if sec == 2 || sec == 4 {
            // melodia do lead (4 tempos)
            let mel: [(&str, f32, f32); 4] = [("E5", 0.0, 0.7), ("A5", 0.75, 0.5), ("G5", 1.25, 0.5), ("E5", 2.0, 0.9)];
            for (n, b, len) in mel.iter() {
                let ld = lead(sr, &mut q.rng, hz(n), len * beat * 2.0, 0.85);
                q.add(&ld, q.t(barf, *b), 0.30, 0.1, 0.45);
            }
            // brass stabs contra-tempo
            let bn = ch.1[2];
            for b in [1.5f32, 3.5] {
                let br = brass(sr, &mut q.rng, hz(bn), 0.22, 0.8);
                q.add(&br, q.t(barf, b), 0.24, -0.3, 0.45);
                let br2 = brass(sr, &mut q.rng, hz(bn) * 1.5, 0.22, 0.65);
                q.add(&br2, q.t(barf, b), 0.16, 0.3, 0.45);
            }
            // piano em acordes sincopados
            for (b, notes) in [(0.0f32, &ch.1[2..5]), (2.25f32, &ch.1[1..4])] {
                for (i, n) in notes.iter().enumerate() {
                    let p = epiano(sr, &mut q.rng, hz(n), 0.55, 0.62);
                    q.add(&p, q.t(barf, b) + i as f32 * 0.004, 0.20, -0.2 + i as f32 * 0.2, 0.4);
                }
            }
        }
        // ── transições
        if bar == 15 || bar == 31 || bar == 47 {
            let r = riser(sr, &mut q.rng, 4.0 * beat, 0.9);
            q.add(&r, q.t(barf, 0.0), 0.22, 0.0, 0.4);
        }
        if bar == 8 || bar == 16 || bar == 32 || bar == 40 || bar == 48 {
            let c = crash(sr, &mut q.rng, 0.8);
            q.add(&c, q.t(barf, 0.0), 0.28, 0.0, 0.5);
        }
        if bar == 16 || bar == 40 || bar == 48 {
            let im = impact_hit(sr, &mut q.rng, 0.95);
            q.add(&im, q.t(barf, 0.0), 0.42, 0.0, 0.3);
        }
        if bar % 4 == 3 && (sec == 2 || sec == 4) {
            let w = whoosh(sr, &mut q.rng, 4.0 * beat * 0.5, 0.7);
            q.add(&w, q.t(barf, 2.0), 0.16, 0.0, 0.35);
        }
        // ── marimba de resposta (drop 2)
        if sec == 4 && bar % 4 == 2 {
            for (j, n) in ["A4", "C5", "E5", "A5"].iter().enumerate() {
                let m = marimba(sr, &mut q.rng, hz(n), 0.75);
                q.add(&m, q.t(barf, 2.0 + j as f32 * 0.5), 0.22, -0.4 + j as f32 * 0.27, 0.45);
            }
        }
        // ── acorde de piano no início de cada seção
        if bar % 8 == 0 {
            for (i, n) in ch.1.iter().enumerate() {
                let p = piano(sr, &mut q.rng, hz(n), 1.4, 0.8);
                q.add(&p, q.t(barf, 0.0) + i as f32 * 0.006, 0.30, -0.25 + i as f32 * 0.14, 0.45);
            }
        }
        let _ = tr("C4", 0.0);
    }
    q.bus.finish()
}

pub fn render_song(id: &str, sr: f32, seed: u32) -> Option<Stereo> {
    match id {
        "aurora" => Some(render_aurora(sr, seed)),
        "chrome-dawn" => Some(render_chrome_dawn(sr, seed)),
        _ => None,
    }
}

#[cfg(test)]
mod prof {
    use super::*;
    #[test]
    fn prof_music() {
        let t0 = std::time::Instant::now();
        let s = render_chrome_dawn(48000.0, 7);
        eprintln!("chrome-dawn total: {:?} ({} frames)", t0.elapsed(), s.frames());
    }
}
