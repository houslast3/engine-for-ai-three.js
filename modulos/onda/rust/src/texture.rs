//! Textura e irregularidade: o que separa um som "de sintetizador" de um som crível.
//!
//! Um som natural nunca é um único ruído filtrado estável. Ele é feito de:
//!  * **micro-grãos** — dezenas a milhares de eventos curtos por segundo, cada um com
//!    frequência, duração, amplitude e pan próprios, com distribuição assimétrica de amplitudes
//!    (log-normal: muitos fracos, poucos fortes);
//!  * **flap / flutter** — amplitude que pulsa de forma *irregular* (não senoidal), do jeito que
//!    chamas, folhas, gotas e cordas vocais pulsam;
//!  * **modulação de filtro por ruído** (cutoff vagando em múltiplas escalas de tempo);
//!  * **impactos assimétricos** — subida instantânea, queda lenta com "quique" secundário.
//!
//! Tudo determinístico pela `seed` do `Rng`.

use crate::dsp::*;
use crate::rng::Rng;

/// Ruído de controle de banda larga em `rate_hz`, usado para modular parâmetros (0..1).
pub struct Wander {
    lp: f32,
    k: f32,
    sr: f32,
    rate: f32,
}

impl Wander {
    pub fn new(sr: f32, rate_hz: f32) -> Self {
        let k = (-std::f32::consts::TAU * rate_hz.max(0.05) / sr).exp();
        Wander { lp: 0.0, k, sr, rate: rate_hz }
    }
    /// Próximo valor, em 0..1 (ruído gaussiano filtrado, normalizado).
    #[inline]
    pub fn tick(&mut self, rng: &mut Rng) -> f32 {
        let w = rng.bipolar();
        self.lp = self.lp * self.k + w * (1.0 - self.k);
        // desvio do filtro de 1 polo: sigma = (1-k)/sqrt(1-k²) ≈ sqrt((1-k)/2)
        let s = ((1.0 - self.k) / 2.0).max(1e-6).sqrt() * 1.5;
        clamp(0.5 + self.lp / s * 0.5 * 0.55, 0.0, 1.0)
    }
    pub fn set_rate(&mut self, rate_hz: f32) {
        self.rate = rate_hz;
        self.k = (-std::f32::consts::TAU * rate_hz.max(0.05) / self.sr).exp();
    }
}

/// Flap (pulsação irregular) aplicado a um envelope: retorna o ganho em cada amostra.
/// `rate` em pulsos/s, `depth` 0..1 (mistura entre constante e pulsado).
pub fn flap_env(n: usize, sr: f32, rng: &mut Rng, rate: f32, depth: f32, sharp: f32) -> Vec<f32> {
    let mut out = vec![1.0f32; n];
    if depth <= 0.0 || n == 0 {
        return out;
    }
    // o ritmo em si "cambaleia" (jitter lento), como chama/folha/gota
    let mut w_rate = Wander::new(sr, 0.7);
    let mut w_dep = Wander::new(sr, 1.3);
    let mut phase = rng.next();
    let mut amp = 1.0f32;
    let mut target = 1.0f32;
    let mut amp_dt = 0.0f32;
    for i in 0..n {
        if amp_dt <= 0.0 {
            // novo pulso: amplitude aleatória e tempo até o próximo
            target = 0.55 + 0.85 * rng.next();
            amp_dt = (sr / (rate * (0.65 + 0.7 * w_rate.tick(rng))).max(0.05)).max(8.0);
        }
        amp_dt -= 1.0;
        // ataque rápido, queda lenta (assimétrico)
        let k_up = 1.0 - (-1.0 / (0.006 * sr)).exp();
        let k_dn = 1.0 - (-1.0 / (0.045 * sr * (0.4 + sharp))).exp();
        amp += if target > amp { (target - amp) * k_up } else { (target - amp) * k_dn };
        let d = depth * (0.55 + 0.6 * w_dep.tick(rng));
        // mistura: envelope * (1 - d) + envelope * d * amp
        let g = 1.0 - d + d * amp;
        out[i] = clamp(g, 0.0, 2.2);
        phase += 1.0;
        let _ = phase;
    }
    out
}

/// Impacto assimétrico: ataque quase instantâneo + queda exponencial com "quique" secundário.
/// Bom para estalos, gotas, batidas de asa, clicks de madeira.
pub fn snap_mono(sr: f32, dur: f32, tau: f32, bounce: f32, bounce_dt: f32, rng: &mut Rng) -> Vec<f32> {
    let n = ((dur * sr) as usize).max(1);
    let mut out = vec![0.0f32; n];
    let att = (0.0004 * sr).max(2.0);
    for i in 0..n {
        let t = i as f32 / sr;
        let a = (i as f32 / att).min(1.0);
        let mut e = (-t / tau.max(1e-4)).exp();
        if bounce > 0.0 && t >= bounce_dt {
            let t2 = t - bounce_dt;
            e += bounce * (-t2 / (tau * 0.7).max(1e-4)).exp() * (t2 / 0.0015).min(1.0);
        }
        out[i] = e * a;
    }
    let _ = rng;
    out
}

/// Parâmetros de uma nuvem de micro-grãos.
pub struct GrainCfg {
    pub dur: f32,          // duração total da nuvem (s)
    pub density: f32,      // grãos por segundo
    pub len: (f32, f32),   // duração de cada grão (s)
    pub f: (f32, f32),     // faixa de frequência central do bandpass (pode ser log)
    pub q: (f32, f32),     // faixa de Q
    pub amp: f32,          // amplitude máxima
    pub sigma: f32,        // dispersão log-normal das amplitudes (0.6 = natural, 1.2 = muito desigual)
    pub pan: (f32, f32),   // dispersão de pan
    pub tail: f32,         // quanto do envelope global é fade-in/fade-out (s)
    pub bounce: f32,       // 0..1 quique secundário
    pub tone: (f32, f32),  // filtro passa-baixa final (Hz) — teto de brilho
}

impl Default for GrainCfg {
    fn default() -> Self {
        GrainCfg {
            dur: 4.0, density: 60.0, len: (0.004, 0.03), f: (1500.0, 6000.0), q: (1.2, 3.5),
            amp: 0.5, sigma: 0.9, pan: (-0.8, 0.8), tail: 0.15, bounce: 0.0, tone: (16000.0, 16000.0),
        }
    }
}

/// Nuvem de micro-grãos estereofônica: milhares de eventos curtos filtrados e panados.
/// É o que dá "textura" a areia, espuma, chiado de fogo, folhas, chuva, água, vozes.
pub fn grain_cloud(sr: f32, cfg: &GrainCfg, rng: &mut Rng) -> (Vec<f32>, Vec<f32>) {
    let n = ((cfg.dur * sr) as usize).max(1);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let count = (cfg.dur * cfg.density).round().max(1.0) as usize;
    let mut noise = Noise::new(NoiseColor::White);
    for _ in 0..count {
        // posição temporal com distribuição mais densa no meio (como uma salva natural)
        let u = rng.next();
        let pos = (u * u * 0.25 + u * 0.75) * cfg.dur; // leve concentração à esquerda/meio
        let gl = rng.range(cfg.len.0, cfg.len.1);
        let gn = ((gl * sr) as usize).max(8);
        let f = rng.range(cfg.f.0, cfg.f.1);
        let q = rng.range(cfg.q.0, cfg.q.1);
        // amplitude log-normal: muitos fracos, poucos fortes
        let a = (-cfg.sigma * cfg.sigma * 0.5 + cfg.sigma * rng.gauss()).exp() * cfg.amp * 0.55;
        let a = a.min(cfg.amp * 1.8);
        if a < 1e-4 { continue; }
        let pan = rng.range(cfg.pan.0, cfg.pan.1);
        let angle = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
        let (pl, pr) = (angle.cos() * std::f32::consts::SQRT_2, angle.sin() * std::f32::consts::SQRT_2);
        let tau = gl * rng.range(0.22, 0.42);
        let bounce = if cfg.bounce > 0.0 { cfg.bounce * rng.range(0.3, 1.0) } else { 0.0 };
        let bdt = gl * rng.range(0.18, 0.45);
        let mut bp = Biquad::new(FilterKind::Bandpass, f, q, sr);
        let mut lp = if cfg.tone.1 < 15000.0 { Some(Biquad::new(FilterKind::Lowpass, rng.range(cfg.tone.0, cfg.tone.1), 0.7, sr)) } else { None };
        let i0 = (pos * sr) as usize;
        let att = (0.0006 * sr).max(2.0);
        for i in 0..gn.min(n.saturating_sub(i0)) {
            let tt = i as f32 / sr;
            let mut v = noise.tick(rng);
            v = bp.tick(v);
            if let Some(f2) = lp.as_mut() { v = f2.tick(v); }
            let mut e = (-tt / tau.max(1e-4)).exp() * (i as f32 / att).min(1.0);
            if bounce > 0.0 && tt >= bdt {
                let t2 = tt - bdt;
                e += bounce * (-t2 / (tau * 0.7).max(1e-4)).exp() * (t2 / 0.0012).min(1.0);
            }
            let s = v * e * a;
            l[i0 + i] += s * pl;
            r[i0 + i] += s * pr;
        }
    }
    // envelope global (fade de entrada/saída) para não estalar nas pontas
    let tail = cfg.tail.min(cfg.dur * 0.45);
    if tail > 0.0 {
        let nt = (tail * sr) as usize;
        for i in 0..nt.min(n) {
            let u = i as f32 / nt as f32;
            let g = (u * std::f32::consts::FRAC_PI_2).sin();
            l[i] *= g; r[i] *= g;
            let j = n - 1 - i;
            l[j] *= g; r[j] *= g;
        }
    }
    (l, r)
}

/// Envoltório (segue o nível) de um sinal — para ducking e automação reativa.
pub fn envelope(sig: &[f32], sr: f32, attack: f32, release: f32) -> Vec<f32> {
    let n = sig.len();
    let mut out = vec![0.0f32; n];
    let ka = 1.0 - (-1.0 / (attack.max(1e-5) * sr)).exp();
    let kr = 1.0 - (-1.0 / (release.max(1e-5) * sr)).exp();
    let mut e = 0.0f32;
    for i in 0..n {
        let x = sig[i].abs();
        let k = if x > e { ka } else { kr };
        e += (x - e) * k;
        out[i] = e;
    }
    out
}

/// Abafa um sinal pelo envelope de outro ("pumping"/ducking reativo), até `depth` (0..1).
pub fn duck(target: &mut [f32], by: &[f32], sr: f32, depth: f32, attack: f32, release: f32) {
    let env = envelope(by, sr, attack, release);
    for i in 0..target.len().min(env.len()) {
        let g = 1.0 - depth * clamp(env[i] * 4.0, 0.0, 1.0);
        target[i] *= g;
    }
}

/// Modula a amplitude de um sinal por ruído lento (0.7..1.3), dando "vida" ao estático.
pub fn breathe(sig: &mut [f32], sr: f32, rng: &mut Rng, rate_hz: f32, depth: f32) {
    let mut w = Wander::new(sr, rate_hz);
    for v in sig.iter_mut() {
        let m = w.tick(rng);
        *v *= (1.0 - depth) + 2.0 * depth * m;
    }
}

/// Modula a amplitude de um sinal por ruído lento, mantendo L/R independentes (para estéreo).
pub fn breathe_st(sl: &mut [f32], sr_: &mut [f32], sr: f32, rng: &mut Rng, rate_hz: f32, depth: f32) {
    let mut wl = Wander::new(sr, rate_hz);
    let mut wr = Wander::new(sr, rate_hz * 1.13 + 0.02);
    for i in 0..sl.len() {
        let ml = wl.tick(rng);
        let mr = wr.tick(rng);
        sl[i] *= (1.0 - depth) + 2.0 * depth * ml;
        sr_[i] *= (1.0 - depth) + 2.0 * depth * mr;
    }
}

/// Textura de superfície: grãos finos somados a um leito de ruído, com a densidade crescendo
/// e decrescendo conforme um envelope `dens` (0..1 por amostra). Usado em espuma, areia, riachos.
pub fn surface_grains(
    sr: f32, dur: f32, dens: &[f32], cfg: &GrainCfg, rng: &mut Rng,
) -> (Vec<f32>, Vec<f32>) {
    let n = ((dur * sr) as usize).max(1);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let max_d = cfg.density.max(1.0);
    // percorre o tempo em passos de grão (meia-vida ~ 1/(2*densidade))
    let mut t = 0.0f32;
    let mut noise = Noise::new(NoiseColor::White);
    while t < dur {
        let idx = ((t * sr) as usize).min(n - 1);
        let d = dens.get(idx).copied().unwrap_or(0.0).clamp(0.0, 1.0);
        // intervalo entre grãos: mais grãos onde a densidade é maior
        let dt = 1.0 / (max_d * (0.08 + 1.85 * d)).max(0.2);
        t += dt * rng.range(0.35, 1.65);
        if t >= dur || d < 0.02 { continue; }
        let gl = rng.range(cfg.len.0, cfg.len.1);
        let gn = ((gl * sr) as usize).max(8);
        let f = rng.range(cfg.f.0, cfg.f.1);
        let q = rng.range(cfg.q.0, cfg.q.1);
        let a = (-cfg.sigma * cfg.sigma * 0.5 + cfg.sigma * rng.gauss()).exp() * cfg.amp * (0.15 + 0.85 * d);
        let pan = rng.range(cfg.pan.0, cfg.pan.1);
        let angle = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
        let (pl, pr) = (angle.cos() * std::f32::consts::SQRT_2, angle.sin() * std::f32::consts::SQRT_2);
        let tau = gl * rng.range(0.22, 0.42);
        let mut bp = Biquad::new(FilterKind::Bandpass, f, q, sr);
        let i0 = (t * sr) as usize;
        for i in 0..gn.min(n.saturating_sub(i0)) {
            let tt = i as f32 / sr;
            let v = bp.tick(noise.tick(rng));
            let e = (-tt / tau.max(1e-4)).exp() * (i as f32 / 6.0).min(1.0);
            let s = v * e * a;
            l[i0 + i] += s * pl;
            r[i0 + i] += s * pr;
        }
    }
    (l, r)
}


/// Ruído estereofônico com **correlação controlada** e sem cancelamento em mono.
///
/// Gera três fluxos independentes (comum + dois laterais) e mistura:
/// `L = c·√(1−a) + s₁·√a`, `R = c·√(1−a) + s₂·√a`, com `a = 1 − corr`.
/// Assim a correlação L/R resultante é exatamente `corr` (0 = totalmente independente,
/// 1 = mono) e **nunca há inversão de fase** — o que o truque antigo de somar/subtrair lado
/// fazia e que cancelava o grave em mono.
pub fn st_noise(
    n: usize, sr: f32, env: &[f32], color: NoiseColor,
    f_from: f32, f_to: f32, q: f32, wander_hz: f32, wander_amt: f32,
    corr: f32, rng: &mut Rng,
) -> (Vec<f32>, Vec<f32>) {
    let a = (1.0 - corr).clamp(0.0, 1.0);
    let kc = (1.0 - a).sqrt();
    let ks = a.sqrt();
    let mut nz = [Noise::new(color), Noise::new(color), Noise::new(color)];
    let mut bc = Biquad::new(FilterKind::Bandpass, f_from, q, sr);
    let mut bl = Biquad::new(FilterKind::Bandpass, f_from, q, sr);
    let mut br = Biquad::new(FilterKind::Bandpass, f_from, q, sr);
    let mut w = Wander::new(sr, wander_hz);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    for i in 0..n {
        let u = i as f32 / n.max(1) as f32;
        if i % 32 == 0 {
            let target = f_from * (f_to / f_from.max(1e-3)).powf(u);
            let wv = w.tick(rng);
            let fr = (target * (1.0 + wander_amt * (wv - 0.5) * 2.0)).max(25.0);
            bc.set(fr, q, sr);
            bl.set(fr * 1.03, q, sr);
            br.set(fr * 0.97, q, sr);
        }
        let c = bc.tick(nz[0].tick(rng));
        let s1 = bl.tick(nz[1].tick(rng));
        let s2 = br.tick(nz[2].tick(rng));
        let e = env[i];
        l[i] = (c * kc + s1 * ks) * e;
        r[i] = (c * kc + s2 * ks) * e;
    }
    (l, r)
}

/// "Widener" para um sinal mono: devolve (L, R) com correlação `corr` sem inversão de fase.
/// O componente lateral é ruído filtrado na mesma faixa do sinal (não é o sinal invertido).
pub fn widen(mono: &[f32], sr: f32, corr: f32, tone: f32, q: f32, rng: &mut Rng) -> (Vec<f32>, Vec<f32>) {
    let n = mono.len();
    let a = (1.0 - corr).clamp(0.0, 1.0);
    let kc = (1.0 - a).sqrt();
    let ks = a.sqrt();
    // nível do sinal, para dimensionar o lado
    let rms = (mono.iter().map(|v| v * v).sum::<f32>() / n.max(1) as f32).sqrt().max(1e-6);
    let mut nz = [Noise::new(NoiseColor::Pink), Noise::new(NoiseColor::Pink)];
    let mut fl = Biquad::new(FilterKind::Bandpass, tone, q, sr);
    let mut fr = Biquad::new(FilterKind::Bandpass, tone * 1.04, q, sr);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let k = rms * 2.2;
    for i in 0..n {
        let s1 = fl.tick(nz[0].tick(rng)) * k;
        let s2 = fr.tick(nz[1].tick(rng)) * k;
        l[i] = mono[i] * kc + s1 * ks;
        r[i] = mono[i] * kc + s2 * ks;
    }
    (l, r)
}
