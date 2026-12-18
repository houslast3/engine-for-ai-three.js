// Buffer estéreo + mixagem, panning, reverb (FDN), delay, compressor/limitador.
use crate::dsp::*;

#[derive(Clone)]
pub struct Stereo {
    pub l: Vec<f32>,
    pub r: Vec<f32>,
    pub sr: f32,
}

impl Stereo {
    pub fn new(seconds: f32, sr: f32) -> Self {
        let n = (seconds * sr).ceil() as usize + 1;
        Stereo { l: vec![0.0; n], r: vec![0.0; n], sr }
    }
    pub fn frames(&self) -> usize {
        self.l.len()
    }
    pub fn seconds(&self) -> f32 {
        self.l.len() as f32 / self.sr
    }
    /// Mixa um sinal mono com ganho e pan (-1..1) a partir de `start` (amostras).
    pub fn add_mono(&mut self, start: usize, src: &[f32], gain: f32, pan: f32) {
        let n = self.frames();
        if start >= n {
            return;
        }
        let p = clamp(pan, -1.0, 1.0);
        // pan com compensação (sqrt) para não sumir no centro
        let a = ((p + 1.0) * std::f32::consts::FRAC_PI_4).cos();
        let b = ((p + 1.0) * std::f32::consts::FRAC_PI_4).sin();
        let gl = a * gain * std::f32::consts::SQRT_2;
        let gr = b * gain * std::f32::consts::SQRT_2;
        let len = src.len().min(n - start);
        for i in 0..len {
            let v = src[i];
            self.l[start + i] += v * gl;
            self.r[start + i] += v * gr;
        }
    }
    /// Mixa um sinal estereofônico (par) com ganho e pan balance (-1..1).
    pub fn add_stereo(&mut self, start: usize, sl: &[f32], sr_: &[f32], gain: f32, pan: f32, width: f32) {
        let n = self.frames();
        if start >= n {
            return;
        }
        let p = clamp(pan, -1.0, 1.0);
        let gl = if p <= 0.0 { 1.0 } else { 1.0 - p };
        let gr = if p >= 0.0 { 1.0 } else { 1.0 + p };
        let w = clamp(width, 0.0, 2.0);
        let len = sl.len().min(sr_.len()).min(n - start);
        for i in 0..len {
            let mid = (sl[i] + sr_[i]) * 0.5;
            let side = (sl[i] - sr_[i]) * 0.5 * w;
            self.l[start + i] += (mid + side) * gain * gl;
            self.r[start + i] += (mid - side) * gain * gr;
        }
    }
    pub fn peak(&self) -> f32 {
        let mut p = 0.0f32;
        for i in 0..self.frames() {
            let a = self.l[i].abs().max(self.r[i].abs());
            if a > p {
                p = a;
            }
        }
        p
    }
    pub fn rms(&self) -> f32 {
        let mut s = 0.0f64;
        let n = self.frames();
        for i in 0..n {
            s += (self.l[i] as f64).powi(2) + (self.r[i] as f64).powi(2);
        }
        ((s / (2.0 * n as f64)).sqrt()) as f32
    }
    pub fn normalize(&mut self, peak: f32) {
        let p = self.peak();
        if p > 1e-9 {
            let k = peak / p;
            for i in 0..self.frames() {
                self.l[i] *= k;
                self.r[i] *= k;
            }
        }
    }
    /// Aplica fade-out nos últimos `fade` segundos
    pub fn fade_out(&mut self, fade: f32) {
        let n = self.frames();
        let f = ((fade * self.sr) as usize).min(n);
        for i in 0..f {
            let g = 1.0 - i as f32 / f as f32;
            self.l[n - 1 - i] *= g;
            self.r[n - 1 - i] *= g;
        }
    }
    pub fn fade_in(&mut self, fade: f32) {
        let n = self.frames();
        let f = ((fade * self.sr) as usize).min(n);
        for i in 0..f {
            let g = i as f32 / f as f32;
            self.l[i] *= g;
            self.r[i] *= g;
        }
    }
}

// ── Delay com feedback (mono in → estéreo out ping-pong) ─────────────────────
#[derive(Clone)]
pub struct DelayCfg {
    pub time: f32,
    pub fb: f32,
    pub tone: f32,
    pub amount: f32,
}

/// Adiciona delay ping-pong ao par L/R in-place. `amount` = nível do sinal de delay.
pub fn apply_delay(l: &mut [f32], r: &mut [f32], sr: f32, cfg: &DelayCfg) {
    let d = ((cfg.time.max(0.001) * sr) as usize).max(1);
    let n = l.len();
    let mut bl = vec![0.0f32; d];
    let mut br = vec![0.0f32; d];
    let mut idx = 0usize;
    let mut lp_l = Biquad::new(FilterKind::Lowpass, cfg.tone, 0.6, sr);
    let mut lp_r = Biquad::new(FilterKind::Lowpass, cfg.tone, 0.6, sr);
    let mut wl = vec![0.0f32; n];
    let mut wr = vec![0.0f32; n];
    for i in 0..n {
        let inl = l[i];
        let inr = r[i];
        let dl = bl[idx];
        let dr = br[idx];
        // ping-pong: entrada vai para o lado esquerdo; feedback cruza
        bl[idx] = lp_l.tick(inl + dr * cfg.fb);
        br[idx] = lp_r.tick(dr * 0.0 + dl * cfg.fb + inr * 0.35);
        wl[i] = dl;
        wr[i] = dr;
        idx += 1;
        if idx >= d {
            idx = 0;
        }
    }
    let a = cfg.amount;
    for i in 0..n {
        l[i] += wl[i] * a;
        r[i] += wr[i] * a;
    }
}

// ── Reverb por convolução (FFT) ──────────────────────────────────────────────
fn next_pow2(n: usize) -> usize {
    let mut p = 1;
    while p < n {
        p <<= 1;
    }
    p
}

/// FFT in-place (radix-2, Cooley-Tukey). `inv` = transformada inversa.
pub fn fft(re: &mut [f32], im: &mut [f32], inv: bool) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = (if inv { 2.0 } else { -2.0 }) * std::f32::consts::PI / len as f32;
        let (wr, wi) = (ang.cos(), ang.sin());
        let mut i = 0;
        while i < n {
            let mut cur_r = 1.0f32;
            let mut cur_i = 0.0f32;
            for k in 0..len / 2 {
                let ur = re[i + k];
                let ui = im[i + k];
                let vr = re[i + k + len / 2] * cur_r - im[i + k + len / 2] * cur_i;
                let vi = re[i + k + len / 2] * cur_i + im[i + k + len / 2] * cur_r;
                re[i + k] = ur + vr;
                im[i + k] = ui + vi;
                re[i + k + len / 2] = ur - vr;
                im[i + k + len / 2] = ui - vi;
                let nr = cur_r * wr - cur_i * wi;
                cur_i = cur_r * wi + cur_i * wr;
                cur_r = nr;
            }
            i += len;
        }
        len <<= 1;
    }
    if inv {
        let k = 1.0 / n as f32;
        for i in 0..n {
            re[i] *= k;
            im[i] *= k;
        }
    }
}

/// Convolução particionada em domínio da frequência (uniform partitioned, FDL).
/// out = x * h (limitado ao tamanho de `out`). Custo O(n log n).
pub fn convolve_into(x: &[f32], h: &[f32], out: &mut [f32]) {
    const BLOCK: usize = 8192;
    let nfft = BLOCK * 2;
    let nblocks_h = ((h.len() + BLOCK - 1) / BLOCK).max(1);
    // FFTs dos blocos do IR
    let mut hffts: Vec<(Vec<f32>, Vec<f32>)> = Vec::with_capacity(nblocks_h);
    for b in 0..nblocks_h {
        let mut re = vec![0.0f32; nfft];
        let mut im = vec![0.0f32; nfft];
        for i in 0..BLOCK {
            let hi = b * BLOCK + i;
            if hi < h.len() { re[i] = h[hi]; }
        }
        fft(&mut re, &mut im, false);
        hffts.push((re, im));
    }
    let n_out = out.len();
    let n_x = x.len().min(n_out);
    if n_x == 0 { return; }
    let nblocks_x = (n_x + BLOCK - 1) / BLOCK;
    let total_blocks = nblocks_x + nblocks_h;
    // FFTs dos blocos do sinal (com cache dos últimos nblocks_h)
    let ring = nblocks_h + 1;
    let mut xr: Vec<Vec<f32>> = vec![vec![0.0; nfft]; ring];
    let mut xi: Vec<Vec<f32>> = vec![vec![0.0; nfft]; ring];
    let mut xr_valid: Vec<bool> = vec![false; ring];
    let mut yre = vec![0.0f32; nfft];
    let mut yim = vec![0.0f32; nfft];
    for b in 0..total_blocks {
        let slot = b % ring;
        // FFT do bloco b
        {
            let re = &mut xr[slot];
            let im = &mut xi[slot];
            for i in 0..nfft { re[i] = 0.0; im[i] = 0.0; }
            let has_data = b < nblocks_x;
            if has_data {
                for i in 0..BLOCK {
                    let xidx = b * BLOCK + i;
                    if xidx < x.len() { re[i] = x[xidx]; }
                }
                fft(re, im, false);
            }
            xr_valid[slot] = has_data;
        }
        for v in yre.iter_mut() { *v = 0.0; }
        for v in yim.iter_mut() { *v = 0.0; }
        // Y_b = sum_k X_{b-k} * H_k  (blocos de X além do sinal são zero)
        for k in 0..nblocks_h {
            if k > b { break; }
            let src = (b - k) % ring;
            if !xr_valid[src] { continue; }
            let (hr, hi) = &hffts[k];
            let (xre, xim) = (&xr[src], &xi[src]);
            for i in 0..nfft {
                let ar = xre[i] * hr[i] - xim[i] * hi[i];
                let ai = xre[i] * hi[i] + xim[i] * hr[i];
                yre[i] += ar;
                yim[i] += ai;
            }
        }
        fft(&mut yre, &mut yim, true);
        let off = b * BLOCK;
        if off >= n_out { break; }
        let lim = BLOCK.min(n_out - off);
        for i in 0..lim {
            out[off + i] += yre[i];
        }
        // cauda do bloco (segunda metade) sobrepõe o próximo bloco: já está incluída no próximo passo?
        // Não: precisamos do overlap-add da segunda metade.
        let off2 = off + BLOCK;
        if off2 < n_out {
            let lim2 = BLOCK.min(n_out - off2);
            for i in 0..lim2 {
                out[off2 + i] += yre[BLOCK + i];
            }
        }
    }
}

/// Reverb por convolução: adiciona `wet` (IR estéreo) ao buffer L/R.
pub fn apply_reverb(l: &mut [f32], r: &mut [f32], ir_l: &[f32], ir_r: &[f32]) {
    let mut wl = vec![0.0f32; l.len()];
    let mut wr = vec![0.0f32; r.len()];
    convolve_into(l, ir_l, &mut wl);
    convolve_into(r, ir_r, &mut wr);
    for i in 0..l.len() {
        l[i] += wl[i];
        r[i] += wr[i];
    }
}

// ── Dinâmica ─────────────────────────────────────────────────────────────────
/// Compressor simples (feed-forward, peak detector) in-place.
pub fn compress(l: &mut [f32], r: &mut [f32], sr: f32, threshold_db: f32, ratio: f32, attack: f32, release: f32) {
    let thr = db_to_gain(threshold_db);
    let at = (-1.0 / (attack.max(1e-4) * sr)).exp();
    let rl = (-1.0 / (release.max(1e-4) * sr)).exp();
    let mut env = 0.0f32;
    let mut gain = 1.0f32;
    for i in 0..l.len() {
        let x = l[i].abs().max(r[i].abs());
        env = if x > env { at * env + (1.0 - at) * x } else { rl * env + (1.0 - rl) * x };
        let desired = if env > thr { (thr + (env - thr) / ratio) / env } else { 1.0 };
        gain = if desired < gain { at * gain + (1.0 - at) * desired } else { rl * gain + (1.0 - rl) * desired };
        l[i] *= gain;
        r[i] *= gain;
    }
}

/// Limitador com lookahead + soft clip (teto em `ceiling`).
pub fn limit(l: &mut [f32], r: &mut [f32], sr: f32, ceiling: f32) {
    let look = ((0.004 * sr) as usize).max(1);
    let head = ceiling * 0.82;
    // 1. soft-clip suave do que passa do "ombro"
    for buf in [&mut *l, &mut *r] {
        for v in buf.iter_mut() {
            let x = *v;
            let a = x.abs();
            if a > head {
                let y = a / head;
                let shaped = head * (y / (1.0 + y * y * 0.75).sqrt()) * 1.30;
                *v = shaped.copysign(x);
            }
        }
    }
    let n = l.len();
    // 2. redução de ganho com lookahead (mínimo da janela à frente)
    let mut target = vec![1.0f32; n];
    for i in 0..n {
        let p = l[i].abs().max(r[i].abs());
        if p > ceiling {
            target[i] = ceiling / p;
        }
    }
    let mut glide = vec![1.0f32; n];
    let mut g = 1.0f32;
    for i in (0..n).rev() {
        let t = target[i];
        g = if t < g { t } else { g };
        glide[i] = g;
    }
    // ataque dentro do lookahead + liberação lenta
    let mut cur = 1.0f32;
    for i in 0..n {
        let t = glide[i];
        let atk = 1.0 / look as f32 * 1.4;
        cur = if t < cur { cur + (t - cur) * atk.min(1.0) } else { cur + (t - cur) * 0.0015 };
        l[i] *= cur.min(1.0);
        r[i] *= cur.min(1.0);
    }
    // 3. garantia final: nada acima do teto
    let mut pk = 0.0f32;
    for i in 0..n { pk = pk.max(l[i].abs()).max(r[i].abs()); }
    if pk > ceiling {
        let k = ceiling / pk;
        for i in 0..n { l[i] *= k; r[i] *= k; }
    }
}
