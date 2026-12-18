// Contexto de render + blocos de síntese (camadas) + pós-processamento.
use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;

/// Parâmetros globais de um render.
#[derive(Clone)]
pub struct Ctx {
    pub sr: f32,
    pub dur: f32,          // duração total do buffer (s)
    pub gain: f32,         // ganho global
    pub seed: u32,
    pub pitch: f32,        // multiplicador de afinação
    pub pan: f32,          // pan global
    pub reverb_amount: f32,
    pub reverb_seconds: f32,
    pub reverb_decay: f32,
    pub reverb_bright: f32,
    pub reverb_width: f32,
    pub reverb_seed: u32,
    pub delay: Option<DelayCfg>,
    pub compress: bool,
    pub comp_threshold: f32,
    pub comp_ratio: f32,
    pub limit: bool,
    pub peak: f32,
    pub tail_fade: f32,
    pub eq_low: f32,       // dB @ 110 Hz
    pub eq_high: f32,      // dB @ 2.8 kHz
    pub eq_air: f32,       // dB @ 9 kHz
    pub eq_presence: f32,  // dB @ 900 Hz
    pub rms_ceiling: Option<f32>, // dB: se o RMS passar disso, reduz o ganho antes do master
    pub hp_hz: f32,               // highpass do master (remove lixo abaixo)
    pub dry_only: bool,           // true = NÃO aplica reverb/delay (stems secos para mixagem externa)
}

impl Ctx {
    pub fn new(sr: f32, dur: f32) -> Self {
        Ctx {
            sr, dur, gain: 1.0, seed: 7, pitch: 1.0, pan: 0.0,
            reverb_amount: 0.26, reverb_seconds: 2.4, reverb_decay: 2.8, reverb_bright: 0.5, reverb_width: 1.0, reverb_seed: 11,
            delay: None, compress: true, comp_threshold: -14.0, comp_ratio: 3.0, limit: true, peak: 0.89, tail_fade: 0.45,
            eq_low: -6.0, eq_high: 8.0, eq_air: 5.5, eq_presence: 3.0, rms_ceiling: Some(-15.0), hp_hz: 32.0, dry_only: false,
        }
    }
    pub fn frames(&self) -> usize {
        (self.dur * self.sr).ceil() as usize + 1
    }
}

/// Buffer de trabalho + pós-processamento do Space (dry, send de reverb, delay, master).
pub struct Bus {
    pub dry: Stereo,
    pub send_rev: Stereo,
    pub ctx: Ctx,
}

impl Bus {
    pub fn new(ctx: &Ctx) -> Self {
        let n = ctx.frames();
        let mk = |sr: f32| Stereo { l: vec![0.0; n], r: vec![0.0; n], sr };
        Bus { dry: mk(ctx.sr), send_rev: mk(ctx.sr), ctx: ctx.clone() }
    }
    /// Adiciona um sinal mono ao bus, com ganho, pan e envio de reverb.
    pub fn add_mono(&mut self, start_sec: f32, src: &[f32], gain: f32, pan: f32, rev: f32) {
        if start_sec < 0.0 || start_sec > self.ctx.dur + 1.0 {
            return;
        }
        let st = (start_sec * self.ctx.sr) as usize;
        let g = gain * self.ctx.gain;
        let p = clamp(pan + self.ctx.pan, -1.0, 1.0);
        self.dry.add_mono(st, src, g, p);
        if rev > 0.0 {
            self.send_rev.add_mono(st, src, g * rev, p * 0.7);
        }
    }
    /// Adiciona um sinal estereofônico (L/R) ao bus.
    pub fn add_stereo(&mut self, start_sec: f32, sl: &[f32], sr_: &[f32], gain: f32, pan: f32, rev: f32) {
        if start_sec < 0.0 || start_sec > self.ctx.dur + 1.0 {
            return;
        }
        let st = (start_sec * self.ctx.sr) as usize;
        let g = gain * self.ctx.gain;
        let p = clamp(pan + self.ctx.pan, -1.0, 1.0);
        self.dry.add_stereo(st, sl, sr_, g, p, 1.0);
        if rev > 0.0 {
            self.send_rev.add_stereo(st, sl, sr_, g * rev, p * 0.7, 1.0);
        }
    }
    /// Finaliza: reverb por convolução + delay no send + soma ao dry + master + normalização.
    pub fn finish(mut self) -> Stereo {
        let c = self.ctx.clone();
        let sr = c.sr;
        // Reverb: a IR é normalizada para energia unitária, então o ganho de convolução em regime
        // é 1 (0 dB) e `reverb_amount` é a razão wet/dry de verdade. O wet é escalado pelo RMS do
        // dry para que a quantidade percebida não dependa de quanto sinal cada preset manda ao send
        // (antes, presets com send fraco — "bats", caverna — pareciam não ter reverb nenhum).
        if c.reverb_amount > 0.0 && !c.dry_only {
            let p = IrParams { seconds: c.reverb_seconds, decay: c.reverb_decay, pre_delay: 0.014, bright: c.reverb_bright, width: c.reverb_width, early: 0.55, seed: c.reverb_seed };
            let (ir_l, ir_r) = make_ir(sr, &p);
            let mut wl = vec![0.0f32; self.send_rev.frames()];
            let mut wr = vec![0.0f32; self.send_rev.frames()];
            convolve_into(&self.send_rev.l, &ir_l, &mut wl);
            convolve_into(&self.send_rev.r, &ir_r, &mut wr);
            let dry_rms = self.dry.rms().max(1e-6);
            let send_rms = self.send_rev.rms().max(1e-6);
            let a = c.reverb_amount * (dry_rms / send_rms).min(12.0);
            for i in 0..self.dry.frames() {
                self.dry.l[i] += wl[i] * a;
                self.dry.r[i] += wr[i] * a;
            }
            // (o envio pode ser bem maior que o dry: o teto de RMS e o limitador cuidam do nível)
        }
        // delay no send (opcional)
        if let Some(d) = c.delay.as_ref().filter(|_| !c.dry_only) {
            let mut dl = self.send_rev.l.clone();
            let mut dr = self.send_rev.r.clone();
            apply_delay(&mut dl, &mut dr, sr, d);
            for i in 0..self.dry.frames() {
                self.dry.l[i] += dl[i];
                self.dry.r[i] += dr[i];
            }
        }
        // (o teto de RMS do preset é aplicado em `sfx::render_named`, só no dry, antes de somar o
        //  reverb da cena — assim o envio de cauda não é reduzido junto)
        // EQ mestre: highpass + curva de "ar"
        {
            let n = self.dry.frames();
            let mut chain: Vec<Biquad> = Vec::new();
            if c.hp_hz > 15.0 { chain.push(Biquad::new(FilterKind::Highpass, c.hp_hz, 0.7, sr)); }
            if c.eq_low != 0.0 { chain.push(Biquad::shelf(FilterKind::LowShelf, 150.0, 0.7, c.eq_low, sr)); }
            if c.eq_presence != 0.0 { chain.push(Biquad::shelf(FilterKind::Peak, 700.0, 0.9, c.eq_presence, sr)); }
            if c.eq_high != 0.0 { chain.push(Biquad::shelf(FilterKind::HighShelf, 1900.0, 0.7, c.eq_high, sr)); }
            if c.eq_air != 0.0 { chain.push(Biquad::shelf(FilterKind::HighShelf, 8000.0, 0.7, c.eq_air, sr)); }
            for ch in 0..2 {
                let mut fs: Vec<Biquad> = chain.iter().map(|b| if b.kind == FilterKind::Highpass { Biquad::new(FilterKind::Highpass, b.freq, b.q, sr) } else { Biquad::shelf(b.kind, b.freq, b.q, b.gain_db, sr) }).collect();
                for i in 0..n {
                    let mut v = if ch == 0 { self.dry.l[i] } else { self.dry.r[i] };
                    for f in fs.iter_mut() { v = f.tick(v); }
                    if ch == 0 { self.dry.l[i] = v; } else { self.dry.r[i] = v; }
                }
            }
        }
        // master
        if c.compress {
            compress(&mut self.dry.l, &mut self.dry.r, sr, c.comp_threshold, c.comp_ratio, 0.008, 0.22);
        }
        if c.limit {
            limit(&mut self.dry.l, &mut self.dry.r, sr, 0.985);
        }
        self.dry.fade_out(c.tail_fade);
        self.dry.fade_in(0.002);
        if c.peak > 0.0 {
            self.dry.normalize(c.peak);
        }
        self.dry
    }
}

// ── Camadas (blocos) ─────────────────────────────────────────────────────────

/// Camada de oscilador(es): tipo, freq (Hz, já com pitch), duração, envelope, filtro, FM, glide, vibrato.
pub struct Tone {
    pub wave: Wave,
    pub freq: f32,
    pub dur: f32,
    pub gain: f32,
    pub env: Env,
    pub detune: f32,          // cents (par de oscs)
    pub glide_to: Option<f32>,
    pub glide_time: f32,
    pub fm_ratio: f32,
    pub fm_index: f32,
    pub fm_decay: f32,
    pub filter: Option<FilterCfg>,
    pub vibrato_rate: f32,
    pub vibrato_cents: f32,
    pub tremolo_rate: f32,
    pub tremolo_depth: f32,
    pub pan: f32,
    pub rev: f32,
}

#[derive(Clone, Copy)]
pub struct FilterCfg {
    pub kind: FilterKind,
    pub freq: f32,
    pub q: f32,
    pub to: Option<f32>,      // sweep destino
    pub sweep_time: f32,
}

impl Tone {
    pub fn new(wave: Wave, freq: f32, dur: f32, gain: f32, env: Env) -> Self {
        Tone {
            wave, freq, dur, gain, env, detune: 0.0, glide_to: None, glide_time: 0.1,
            fm_ratio: 2.0, fm_index: 0.0, fm_decay: 0.15, filter: None,
            vibrato_rate: 0.0, vibrato_cents: 0.0, tremolo_rate: 0.0, tremolo_depth: 0.0, pan: 0.02, rev: 0.0,
        }
    }
    pub fn with_filter(&mut self, f: FilterCfg) -> &mut Self {
        self.filter = Some(f);
        self
    }
    pub fn glide(&mut self, to: f32, time: f32) -> &mut Self {
        self.glide_to = Some(to);
        self.glide_time = time;
        self
    }
    pub fn fm(&mut self, ratio: f32, index: f32, decay: f32) -> &mut Self {
        self.fm_ratio = ratio;
        self.fm_index = index;
        self.fm_decay = decay;
        self
    }
    pub fn vib(&mut self, rate: f32, cents: f32) -> &mut Self {
        self.vibrato_rate = rate;
        self.vibrato_cents = cents;
        self
    }
    pub fn trem(&mut self, rate: f32, depth: f32) -> &mut Self {
        self.tremolo_rate = rate;
        self.tremolo_depth = depth;
        self
    }
    pub fn pan(&mut self, p: f32) -> &mut Self {
        self.pan = p;
        self
    }
    pub fn rev(&mut self, r: f32) -> &mut Self {
        self.rev = r;
        self
    }
    pub fn detune(&mut self, cents: f32) -> &mut Self {
        self.detune = cents;
        self
    }

    /// Renderiza e retorna mono.
    pub fn render(&self, sr: f32, rng: &mut Rng) -> Vec<f32> {
        let dur = self.dur + self.env.release.max(self.env.tau * 3.0) + 0.05;
        let n = ((dur * sr) as usize).max(1);
        let mut out = vec![0.0f32; n];
        let det = if self.detune != 0.0 { self.detune } else { 0.0 };
        let cents_list: Vec<f32> = if det != 0.0 { vec![-det, det] } else { vec![0.0] };
        let mut oscs: Vec<Osc> = cents_list.iter().map(|c| {
            let f = self.freq * 2f32.powf(c / 1200.0);
            Osc::new(self.wave, f)
        }).collect();
        let mut filt = self.filter.map(|f| Biquad::new(f.kind, f.freq, f.q, sr));
        let mut idx = 0usize;
        let mut fm_phase = 0.0f32;
        let fm_inc = TAU_ * self.freq * self.fm_ratio / sr;
        let mut vib_phase = rng.next() * TAU_;
        for i in 0..n {
            let t = i as f32 / sr;
            // glide
            let (mut f_now, glide_k) = if let Some(to) = self.glide_to {
                let k = (t / self.glide_time.max(1e-3)).clamp(0.0, 1.0);
                (self.freq * (to / self.freq).powf(k), k)
            } else {
                (self.freq, 0.0)
            };
            let _ = glide_k;
            // vibrato (cents)
            if self.vibrato_cents != 0.0 {
                vib_phase += TAU_ * self.vibrato_rate / sr;
                f_now *= 2f32.powf(self.vibrato_cents * fsin(vib_phase) / 1200.0);
            }
            // FM
            let fm_mod = if self.fm_index > 0.0 {
                fm_phase += fm_inc;
                let decay = (-t / self.fm_decay.max(1e-3)).exp();
                let dev = self.freq * self.fm_index * decay;
                f_now += dev * (fm_phase).sin() * 0.5;
                0.0
            } else { 0.0 };
            let _ = fm_mod;
            let mut v = 0.0f32;
            for o in oscs.iter_mut() {
                o.freq = f_now;
                v += o.tick(sr);
            }
            v /= oscs.len() as f32;
            if let Some(f) = filt.as_mut() {
                if let Some(fc) = self.filter.unwrap().to {
                    if i % 32 == 0 {
                        let k = (t / self.filter.unwrap().sweep_time.max(1e-3)).clamp(0.0, 1.0);
                        let freq_now = self.filter.unwrap().freq * (fc / self.filter.unwrap().freq).powf(k);
                        f.set(freq_now, self.filter.unwrap().q, sr);
                    }
                }
                v = f.tick(v);
            }
            let mut e = self.env.at(t);
            if self.tremolo_depth > 0.0 {
                e *= 1.0 - self.tremolo_depth * 0.5 + self.tremolo_depth * 0.5 * fsin(TAU_ * self.tremolo_rate * t);
            }
            out[i] = v * e;
            idx += 1;
        }
        let _ = idx;
        out
    }
}

const TAU_: f32 = std::f32::consts::TAU;

/// Camada de ruído filtrado com envelope, varredura de filtro, trêmulo e pan.
pub struct NoiseLayer {
    pub color: NoiseColor,
    pub dur: f32,
    pub gain: f32,
    pub attack: f32,
    pub release: f32,
    pub env_tau: f32,           // se >0, decaimento percussivo
    pub peak: f32,              // pico do envelope (0..1)
    pub filters: Vec<FilterCfg>,
    pub tremolo_rate: f32,
    pub tremolo_depth: f32,
    pub pan: f32,
    pub rev: f32,
    pub stereo: bool,
}

impl NoiseLayer {
    pub fn new(color: NoiseColor, dur: f32, gain: f32) -> Self {
        NoiseLayer {
            color, dur, gain, attack: dur.min(0.3).min(1.0) * 0.3, release: dur.min(0.4) * 0.35, env_tau: 0.0, peak: 1.0,
            filters: vec![], tremolo_rate: 0.0, tremolo_depth: 0.0, pan: 0.0, rev: 0.0, stereo: false,
        }
    }
    pub fn perc(&mut self, attack: f32, tau: f32, peak: f32) -> &mut Self {
        self.attack = attack; self.env_tau = tau; self.peak = peak;
        self
    }
    pub fn swell(&mut self, attack: f32, release: f32, peak: f32) -> &mut Self {
        self.attack = attack; self.release = release; self.peak = peak;
        self
    }
    pub fn filter(&mut self, kind: FilterKind, freq: f32, q: f32) -> &mut Self {
        self.filters.push(FilterCfg { kind, freq, q, to: None, sweep_time: self.dur });
        self
    }
    pub fn sweep(&mut self, kind: FilterKind, from: f32, to: f32, q: f32, time: f32) -> &mut Self {
        self.filters.push(FilterCfg { kind, freq: from, q, to: Some(to), sweep_time: time });
        self
    }
    pub fn trem(&mut self, rate: f32, depth: f32) -> &mut Self {
        self.tremolo_rate = rate; self.tremolo_depth = depth;
        self
    }
    pub fn pan(&mut self, p: f32) -> &mut Self {
        self.pan = p;
        self
    }
    pub fn rev(&mut self, r: f32) -> &mut Self {
        self.rev = r;
        self
    }
    pub fn stereo(&mut self) -> &mut Self {
        self.stereo = true;
        self
    }

    pub fn render(&self, sr: f32, rng: &mut Rng) -> Vec<f32> {
        let dur = self.dur + self.release + 0.05;
        let n = ((dur * sr) as usize).max(1);
        let mut out = vec![0.0f32; n];
        let mut noise = Noise::new(self.color);
        let mut fs: Vec<Biquad> = self.filters.iter().map(|f| Biquad::new(f.kind, f.freq, f.q, sr)).collect();
        for i in 0..n {
            let t = i as f32 / sr;
            let mut v = noise.tick(rng);
            for (k, f) in self.filters.iter().enumerate() {
                if let Some(to) = f.to {
                    if i % 24 == 0 {
                        let kk = (t / f.sweep_time.max(1e-3)).clamp(0.0, 1.0);
                        let fr = f.freq * (to / f.freq).powf(kk);
                        fs[k].set(fr, f.q, sr);
                    }
                }
                v = fs[k].tick(v);
            }
            let e = if self.env_tau > 0.0 {
                if t < self.attack {
                    self.peak * (t / self.attack.max(1e-4))
                } else {
                    self.peak * (-(t - self.attack) / self.env_tau.max(1e-4)).exp()
                }
            } else {
                self.peak * swell(t, self.dur, self.attack, self.release)
            };
            let mut g = e;
            if self.tremolo_depth > 0.0 {
                g *= 1.0 - self.tremolo_depth * 0.5 + self.tremolo_depth * 0.5 * fsin(TAU_ * self.tremolo_rate * t);
            }
            out[i] = v * g;
        }
        out
    }
}

/// Impacto modal (soma de parciais amortecidos) renderizado em buffer mono.
pub fn modal_mono(sr: f32, dur: f32, modes: &[Mode], gain: f32, rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let mut out = vec![0.0f32; n];
    render_modes(&mut out, None, 0, sr, modes, gain, rng);
    out
}

/// Transiente curto (clique) por ruído filtrado.
pub fn click_mono(sr: f32, freq: f32, q: f32, dur: f32, rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let mut out = vec![0.0f32; n];
    let mut f = Biquad::new(FilterKind::Bandpass, freq, q, sr);
    let mut noise = Noise::new(NoiseColor::White);
    let k = (-1.0 / (dur * 0.25 * sr)).exp();
    let mut e = 1.0f32;
    for i in 0..n {
        let v = f.tick(noise.tick(rng));
        let a = if i < 8 { i as f32 / 8.0 } else { 1.0 };
        out[i] = v * e * a * 2.4;
        e *= k;
    }
    out
}

/// Sub-thump (seno com queda de afinação + saturação + clique).
pub fn thump_mono(sr: f32, freq: f32, drop_to: f32, drop_time: f32, tau: f32, dur: f32, drive: f32, click_amt: f32, rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let mut out = vec![0.0f32; n];
    let mut phase = 0.0f32;
    for i in 0..n {
        let t = i as f32 / sr;
        let k = (t / drop_time.max(1e-4)).clamp(0.0, 1.0);
        let f = freq * (drop_to / freq).powf(k);
        phase += TAU_ * f / sr;
        let e = if t < 0.004 { t / 0.004 } else { (-(t - 0.004) / (tau * 0.45).max(1e-4)).exp() };
        out[i] = fsin(phase) * e;
    }
    if click_amt > 0.0 {
        let c = click_mono(sr, 1800.0, 0.9, 0.02, rng);
        for i in 0..c.len().min(n) {
            out[i] += c[i] * click_amt;
        }
    }
    if drive > 1.0 {
        for v in out.iter_mut() {
            *v = soft_clip(*v, drive);
        }
    }
    for v in out.iter_mut() {
        *v *= 0.85;
    }
    let _ = rng;
    out
}

/// Buffer de corda pinçada (Karplus-Strong) — pluck/arpa/violão.
pub fn ks_mono(sr: f32, freq: f32, dur: f32, damping: f32, brightness: f32, pick: f32, rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let period_f = (sr / freq.max(20.0)).max(2.0);
    let period = period_f.floor() as usize;
    let frac = period_f - period as f32;
    let mut out = vec![0.0f32; n];
    // excitação
    let mut exc = vec![0.0f32; period];
    let mut lp = 0.0f32;
    for e in exc.iter_mut() {
        let w = rng.bipolar();
        lp += brightness * (w - lp);
        *e = lp;
    }
    let pick_n = ((period as f32 * pick.clamp(0.05, 0.5)) as usize).max(1);
    let mut exc2 = vec![0.0f32; period];
    for i in 0..period {
        exc2[i] = exc[i] - if i >= pick_n { exc[i - pick_n] * 0.7 } else { 0.0 };
    }
    for i in 0..n {
        if i < period {
            out[i] = exc2[i];
            continue;
        }
        let a0 = out[i - period];
        let a1 = if i >= period + 1 { out[i - period - 1] } else { 0.0 };
        let cur = a0 * (1.0 - frac) + a1 * frac;
        let prev = if i >= period + 1 { out[i - period - 1] } else { cur };
        out[i] = 0.5 * (cur + prev) * damping;
    }
    let mut pk = 0.0f32;
    for v in &out { pk = pk.max(v.abs()); }
    let k = if pk > 1e-6 { 0.95 / pk } else { 1.0 };
    for v in out.iter_mut() { *v *= k; }
    let fade = ((0.02 * sr) as usize).min(n);
    for i in 0..fade { out[n - 1 - i] *= i as f32 / fade as f32; }
    out
}

/// Tambor por síntese modal circular (membrana) com queda de afinação.
pub fn membrane_mono(sr: f32, freq: f32, dur: f32, tau: f32, rng: &mut Rng) -> Vec<f32> {
    let f = freq;
    let modes = vec![
        Mode { f, amp: 1.0, tau, chirp: 0.6, phase: 0.0 },
        Mode::new(f * 1.59, 0.55, tau * 0.55),
        Mode::new(f * 2.14, 0.38, tau * 0.42),
        Mode::new(f * 2.30, 0.28, tau * 0.33),
        Mode::new(f * 2.65, 0.20, tau * 0.27),
        Mode::new(f * 3.16, 0.14, tau * 0.20),
    ];
    modal_mono(sr, dur, &modes, 1.0, rng)
}
