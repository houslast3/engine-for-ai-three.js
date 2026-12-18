// DSP puro: envelopes, filtros, osciladores, ruído, síntese modal, saturação.
use crate::rng::Rng;
use std::f32::consts::PI;

// ── Seno rápido (tabela + interpolação linear) ───────────────────────────────
const SIN_N: usize = 8192;
static SIN_TAB: std::sync::OnceLock<Vec<f32>> = std::sync::OnceLock::new();

#[inline]
pub fn fsin(x: f32) -> f32 {
    let t = SIN_TAB.get_or_init(|| {
        (0..SIN_N).map(|i| (std::f32::consts::TAU * i as f32 / SIN_N as f32).sin()).collect()
    });
    let u = x * (SIN_N as f32 / std::f32::consts::TAU);
    let i = u.floor();
    let f = u - i;
    let idx = (i as i32) & (SIN_N as i32 - 1);
    let a = t[idx as usize];
    let b = t[((idx as usize) + 1) & (SIN_N - 1)];
    a + (b - a) * f
}

#[inline]
pub fn clamp(x: f32, a: f32, b: f32) -> f32 {
    if x < a { a } else if x > b { b } else { x }
}
#[inline]
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
#[inline]
pub fn db_to_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}
#[inline]
pub fn mtof(m: f32) -> f32 {
    440.0 * 2f32.powf((m - 69.0) / 12.0)
}

/// Nota ("C4", "F#3", "Bb5") → MIDI
pub fn note_to_midi(n: &str) -> f32 {
    if let Ok(v) = n.trim().parse::<f32>() {
        return v;
    }
    let b: Vec<char> = n.trim().chars().collect();
    if b.is_empty() {
        return 60.0;
    }
    let base = match b[0].to_ascii_uppercase() {
        'C' => 0.0,
        'D' => 2.0,
        'E' => 4.0,
        'F' => 5.0,
        'G' => 7.0,
        'A' => 9.0,
        'B' => 11.0,
        _ => 0.0,
    };
    let mut i = 1;
    let mut acc = 0.0;
    if i < b.len() && (b[i] == '#' || b[i] == 'b') {
        acc = if b[i] == '#' { 1.0 } else { -1.0 };
        i += 1;
    }
    let oct: f32 = b[i..].iter().collect::<String>().parse().unwrap_or(4.0);
    base + acc + (oct + 1.0) * 12.0
}
pub fn note_freq(n: &str) -> f32 {
    mtof(note_to_midi(n))
}

// ── Envelopes ───────────────────────────────────────────────────────────────
#[derive(Clone, Copy)]
pub struct Env {
    pub a: f32,     // ataque (s)
    pub peak: f32,
    pub tau: f32,   // decaimento exponencial (perc)
    pub hold: f32,  // sustain (s)
    pub release: f32,
}

impl Env {
    pub fn perc(attack: f32, tau: f32, peak: f32) -> Self {
        Env { a: attack, peak, tau, hold: 0.0, release: 0.0 }
    }
    pub fn adsr(a: f32, d: f32, s: f32, r: f32, peak: f32) -> Self {
        Env { a, peak, tau: d, hold: s, release: r }
    }
    /// valor do envelope no tempo t (relativo ao início)
    #[inline]
    pub fn at(&self, t: f32) -> f32 {
        if t < 0.0 {
            return 0.0;
        }
        if t < self.a {
            return self.peak * (t / self.a.max(1e-5));
        }
        let td = t - self.a;
        // decai de peak para sustain (hold) ou 0
        let sustain = self.hold;
        let k = (-td / self.tau.max(1e-4)).exp();
        let mut v = sustain + (self.peak - sustain) * k;
        if self.release > 0.0 && td > self.tau * 3.0 {
            // fase de release após o sustain
            let tr = td - self.tau * 3.0;
            if tr > 0.0 {
                v *= (1.0 - tr / self.release).max(0.0);
            }
        }
        v.max(0.0)
    }
}

// ── Osciladores ─────────────────────────────────────────────────────────────
#[derive(Clone, Copy, PartialEq)]
pub enum Wave {
    Sine,
    Saw,
    Square,
    Tri,
    Noise,
}

impl Wave {
    pub fn parse(s: &str) -> Wave {
        match s.to_ascii_lowercase().as_str() {
            "sine" | "sin" => Wave::Sine,
            "saw" | "sawtooth" => Wave::Saw,
            "square" | "sq" => Wave::Square,
            "tri" | "triangle" => Wave::Tri,
            _ => Wave::Sine,
        }
    }
}

/// Oscilador com fase e frequência controladas por amostra (band-limited para saw/square via PolyBLEP).
#[derive(Clone)]
pub struct Osc {
    pub phase: f32,
    pub wave: Wave,
    pub freq: f32,
}

impl Osc {
    pub fn new(wave: Wave, freq: f32) -> Self {
        Osc { phase: 0.0, wave, freq }
    }
    #[inline]
    pub fn tick(&mut self, sr: f32) -> f32 {
        let dt = self.freq / sr;
        self.phase += dt;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        let p = self.phase;
        match self.wave {
            Wave::Sine => fsin(TAU * p),
            Wave::Tri => 4.0 * (p - 0.5).abs() - 1.0,
            Wave::Saw => {
                let mut v = 2.0 * p - 1.0;
                v -= poly_blep(p, dt);
                v
            }
            Wave::Square => {
                let mut v = if p < 0.5 { 1.0 } else { -1.0 };
                v += poly_blep(p, dt);
                v -= poly_blep((p + 0.5) % 1.0, dt);
                v
            }
            Wave::Noise => 0.0,
        }
    }
}

const TAU: f32 = std::f32::consts::TAU;

#[inline]
fn poly_blep(t: f32, dt: f32) -> f32 {
    if t < dt {
        let t = t / dt;
        t + t - t * t - 1.0
    } else if t > 1.0 - dt {
        let t = (t - 1.0) / dt;
        t * t + t + t + 1.0
    } else {
        0.0
    }
}

// ── Ruído ───────────────────────────────────────────────────────────────────
#[derive(Clone, Copy, PartialEq)]
pub enum NoiseColor {
    White,
    Pink,
    Brown,
}

impl NoiseColor {
    pub fn parse(s: &str) -> NoiseColor {
        match s.to_ascii_lowercase().as_str() {
            "pink" => NoiseColor::Pink,
            "brown" => NoiseColor::Brown,
            _ => NoiseColor::White,
        }
    }
}

#[derive(Clone)]
pub struct Noise {
    pub color: NoiseColor,
    b0: f32, b1: f32, b2: f32, b3: f32, b4: f32, b5: f32, b6: f32,
    brown: f32,
}

impl Noise {
    pub fn new(color: NoiseColor) -> Self {
        Noise { color, b0: 0.0, b1: 0.0, b2: 0.0, b3: 0.0, b4: 0.0, b5: 0.0, b6: 0.0, brown: 0.0 }
    }
    #[inline]
    pub fn tick(&mut self, rng: &mut Rng) -> f32 {
        let w = rng.bipolar();
        match self.color {
            NoiseColor::White => w,
            NoiseColor::Pink => {
                self.b0 = 0.99886 * self.b0 + w * 0.0555179;
                self.b1 = 0.99332 * self.b1 + w * 0.0750759;
                self.b2 = 0.96900 * self.b2 + w * 0.1538520;
                self.b3 = 0.86650 * self.b3 + w * 0.3104856;
                self.b4 = 0.55000 * self.b4 + w * 0.5329522;
                self.b5 = -0.7616 * self.b5 - w * 0.0168980;
                let out = (self.b0 + self.b1 + self.b2 + self.b3 + self.b4 + self.b5 + self.b6 + w * 0.5362) * 0.11;
                self.b6 = w * 0.115926;
                (out * 3.2).clamp(-1.5, 1.5)
            }
            NoiseColor::Brown => {
                self.brown = (self.brown + 0.02 * w) / 1.02;
                (self.brown * 6.0).clamp(-1.5, 1.5)
            }
        }
    }
}

// ── Filtros ─────────────────────────────────────────────────────────────────
#[derive(Clone, Copy, PartialEq)]
pub enum FilterKind {
    Lowpass,
    Highpass,
    Bandpass,
    Notch,
    LowShelf,
    HighShelf,
    Peak,
}

impl FilterKind {
    pub fn parse(s: &str) -> FilterKind {
        match s.to_ascii_lowercase().as_str() {
            "highpass" | "hp" | "high" => FilterKind::Highpass,
            "bandpass" | "bp" | "band" => FilterKind::Bandpass,
            "notch" => FilterKind::Notch,
            "lowshelf" => FilterKind::LowShelf,
            "highshelf" => FilterKind::HighShelf,
            "peak" => FilterKind::Peak,
            _ => FilterKind::Lowpass,
        }
    }
}

/// Biquad (RBJ cookbook) com coeficientes recalculáveis.
#[derive(Clone)]
pub struct Biquad {
    b0: f32, b1: f32, b2: f32, a1: f32, a2: f32,
    x1: f32, x2: f32, y1: f32, y2: f32,
    pub kind: FilterKind,
    pub freq: f32,
    pub q: f32,
    pub gain_db: f32,
}

impl Biquad {
    pub fn new(kind: FilterKind, freq: f32, q: f32, sr: f32) -> Self {
        let mut b = Biquad { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0, kind, freq, q, gain_db: 0.0 };
        b.set(freq, q, sr);
        b
    }
    /// Biquad de shelf/peak com ganho em dB.
    pub fn shelf(kind: FilterKind, freq: f32, q: f32, gain_db: f32, sr: f32) -> Self {
        let mut b = Biquad::new(kind, freq, q, sr);
        b.gain_db = gain_db;
        b.set(freq, q, sr);
        b
    }
    pub fn set(&mut self, freq: f32, q: f32, sr: f32) {
        self.freq = freq.clamp(10.0, sr * 0.45);
        self.q = q.max(0.05);
        let w0 = TAU * self.freq / sr;
        let cos = w0.cos();
        let alpha = w0.sin() / (2.0 * self.q);
        let a_db = self.gain_db;
        let big_a = 10f32.powf(a_db / 40.0);
        let sq = 2.0 * big_a.sqrt() * alpha;
        let (b0, b1, b2, a0, a1, a2) = match self.kind {
            FilterKind::Lowpass => ((1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterKind::Highpass => ((1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterKind::Bandpass => (alpha, 0.0, -alpha, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterKind::Notch => (1.0, -2.0 * cos, 1.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterKind::LowShelf => (
                big_a * ((big_a + 1.0) - (big_a - 1.0) * cos + sq),
                2.0 * big_a * ((big_a - 1.0) - (big_a + 1.0) * cos),
                big_a * ((big_a + 1.0) - (big_a - 1.0) * cos - sq),
                (big_a + 1.0) + (big_a - 1.0) * cos + sq,
                -2.0 * ((big_a - 1.0) + (big_a + 1.0) * cos),
                (big_a + 1.0) + (big_a - 1.0) * cos - sq,
            ),
            FilterKind::HighShelf => (
                big_a * ((big_a + 1.0) + (big_a - 1.0) * cos + sq),
                -2.0 * big_a * ((big_a - 1.0) + (big_a + 1.0) * cos),
                big_a * ((big_a + 1.0) + (big_a - 1.0) * cos - sq),
                (big_a + 1.0) - (big_a - 1.0) * cos + sq,
                2.0 * ((big_a - 1.0) - (big_a + 1.0) * cos),
                (big_a + 1.0) - (big_a - 1.0) * cos - sq,
            ),
            FilterKind::Peak => (
                1.0 + alpha * big_a, -2.0 * cos, 1.0 - alpha * big_a,
                1.0 + alpha / big_a, -2.0 * cos, 1.0 - alpha / big_a,
            ),
        };
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b2 / a0;
        self.a1 = a1 / a0;
        self.a2 = a2 / a0;
    }
    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
    pub fn reset(&mut self) {
        self.x1 = 0.0; self.x2 = 0.0; self.y1 = 0.0; self.y2 = 0.0;
    }
}

/// Filtro one-pole suave (para modulações / rampas baratas)
#[derive(Clone)]
pub struct OnePole {
    pub y: f32,
    pub coef: f32,
}
impl OnePole {
    pub fn new(cutoff: f32, sr: f32) -> Self {
        OnePole { y: 0.0, coef: (-TAU * cutoff / sr).exp() }
    }
    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        self.y = self.y * self.coef + x * (1.0 - self.coef);
        self.y
    }
}

// ── Saturação ───────────────────────────────────────────────────────────────
#[inline]
pub fn soft_clip(x: f32, drive: f32) -> f32 {
    let k = drive.tanh();
    if k.abs() < 1e-6 { x } else { (x * drive).tanh() / k }
}

// ── Síntese modal ───────────────────────────────────────────────────────────
/// Parcial amortecido: f(Hz), amp, tau(s); chirp = deslocamento relativo inicial (ex.: -0.3 = cai 30%)
#[derive(Clone, Copy)]
pub struct Mode {
    pub f: f32,
    pub amp: f32,
    pub tau: f32,
    pub chirp: f32,
    pub phase: f32,
}
impl Mode {
    pub fn new(f: f32, amp: f32, tau: f32) -> Self {
        Mode { f, amp, tau, chirp: 0.0, phase: 0.0 }
    }
}

/// Soma de modos amortecidos, renderizada em `out` a partir de `start` (adiciona).
pub fn render_modes(out_l: &mut [f32], mut out_r: Option<&mut [f32]>, start: usize, sr: f32, modes: &[Mode], gain: f32, rng: &mut Rng) {
    let n = out_l.len();
    let max_len = modes
        .iter()
        .map(|m| (m.tau * 6.5 * sr) as usize)
        .max()
        .unwrap_or(0)
        .min(n.saturating_sub(start));
    if max_len == 0 {
        return;
    }
    let mut acc = vec![0.0f32; max_len];
    for m in modes {
        let f = m.f;
        if f <= 0.0 || f >= sr * 0.48 {
            continue;
        }
        let w = TAU * f / sr;
        let k = (-1.0 / (m.tau.max(1e-4) * sr)).exp();
        let kc = (-1.0 / ((m.tau * 0.12).max(1e-4) * sr)).exp();
        let mut e = 1.0f32;
        let mut ec = 1.0f32;
        let mut ph = m.phase;
        let len = ((m.tau * 6.5 * sr) as usize).min(max_len);
        for v in acc.iter_mut().take(len) {
            ph += w * (1.0 + m.chirp * 0.25 * ec);
            *v += fsin(ph) * e * m.amp;
            e *= k;
            ec *= kc;
        }
    }
    // micro-ataque para evitar cliques + escrita
    let atk = ((0.0006 * sr) as usize).max(1).min(max_len);
    for i in 0..max_len {
        let a = if i < atk { i as f32 / atk as f32 } else { 1.0 };
        let v = acc[i] * gain * a;
        out_l[start + i] += v;
        if let Some(r) = out_r.as_deref_mut() {
            r[start + i] += v;
        }
    }
    let _ = rng;
}

/// Curva de resposta ao impulso (reverb) sintética — ruído filtrado com decaimento + early reflections.
pub struct IrParams {
    pub seconds: f32,
    pub decay: f32,
    pub pre_delay: f32,
    pub bright: f32,
    pub width: f32,
    pub early: f32,
    pub seed: u32,
}

impl Default for IrParams {
    fn default() -> Self {
        IrParams { seconds: 2.6, decay: 2.4, pre_delay: 0.014, bright: 0.55, width: 1.0, early: 0.55, seed: 7 }
    }
}

/// Gera IR estereofônica (L, R) de `seconds` segundos, energia normalizada.
pub fn make_ir(sr: f32, p: &IrParams) -> (Vec<f32>, Vec<f32>) {
    let n = (p.seconds * sr) as usize;
    let pre = (p.pre_delay * sr) as usize;
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let mut rng = Rng::new(p.seed.max(1));
    let lp_coef = clamp(0.92 - 0.8 * (1.0 - p.bright), 0.02, 0.98);
    let mut lp_l0 = 0.0f32; let mut lp_l1 = 0.0f32;
    let mut lp_r0 = 0.0f32; let mut lp_r1 = 0.0f32;
    let w = p.width.clamp(0.0, 1.0);
    for i in pre..n {
        let t = (i - pre) as f32 / sr;
        let env = (-t * p.decay * 2.2).exp() * (1.0 - (-t * 90.0).exp());
        // mono + lado (correlação controlada por width)
        let m = rng.bipolar();
        let s = rng.bipolar();
        lp_l0 = lp_l0 * lp_coef + m * (1.0 - lp_coef);
        lp_l1 = lp_l1 * lp_coef + lp_l0 * (1.0 - lp_coef);
        lp_r0 = lp_r0 * lp_coef + s * (1.0 - lp_coef);
        lp_r1 = lp_r1 * lp_coef + lp_r0 * (1.0 - lp_coef);
        l[i] = (lp_l1 * (1.0 - w * 0.5) + lp_r1 * w * 0.7) * env * 0.6;
        r[i] = (lp_l1 * (1.0 - w * 0.5) - lp_r1 * w * 0.7) * env * 0.6;
    }
    // early reflections
    for e in 0..7 {
        let d = ((0.006 + rng.range(0.004, 0.055) + e as f32 * 0.008) * sr) as usize;
        let g = p.early * (-e as f32 * 0.42).exp() * rng.range(0.6, 1.0) * rng.sign();
        if d < n {
            l[d] += g * 0.8;
            r[(d + (rng.range(0.0, 0.002) * sr) as usize).min(n - 1)] += g * 0.8;
        }
    }
    // Normaliza para ENERGIA UNITÁRIA: sqrt(sum(l² + r²)) = 1.
    // Assim o ganho de convolução em regime é 1 (0 dB) e o parâmetro de mixagem do reverb
    // significa de fato "amplitude do wet / amplitude do dry" — antes a normalização por
    // energia MÉDIA dava ganho ~34× e o reverb dominava o sinal seco.
    let mut e = 0.0f32;
    for i in 0..n {
        e += l[i] * l[i] + r[i] * r[i];
    }
    let k = if e > 0.0 { 1.0 / e.sqrt() } else { 0.0 };
    for i in 0..n {
        l[i] *= k;
        r[i] *= k;
    }
    (l, r)
}

/// Envelope de "swell" (sobe, sustenta, desce) para ruídos longos
#[inline]
pub fn swell(t: f32, dur: f32, attack: f32, release: f32) -> f32 {
    if t < 0.0 {
        return 0.0;
    }
    if t < attack {
        return t / attack.max(1e-4);
    }
    if t < dur {
        return 1.0;
    }
    let tr = t - dur;
    if tr < release {
        1.0 - tr / release.max(1e-4)
    } else {
        0.0
    }
}

/// Constantes úteis
pub const PI_F: f32 = PI;
