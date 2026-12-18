//! Espacialização binaural de verdade — HRTF (Woodworth + pinna), distância com ar e solo,
//! oclusão e ambiente de cena.
//!
//! O que isto faz que um simples "pan" não faz:
//!  * **HRTF**: a cabeça é uma esfera (Woodworth) — a orelha do lado oposto à fonte recebe o som
//!    atrasado (**ITD**, por interpolação fracionária), com a sombra da cabeça (passa-baixa) e
//!    **notch de pinna** (3–11 kHz) que muda de frequência com a elevação: é o que dá a sensação
//!    de "frente/trás" e "em cima/embaixo", que um pan de amplitude não consegue;
//!  * **distância**: atenuação pelo modelo inverso, absorção do ar (passa-baixa que fecha com a
//!    distância), **reflexão do solo** por linha de atraso fracionária (imagem espelhada no chão —
//!    dá "chão" e tamanho do espaço, com o reflexo escurecendo em cada volta);
//!  * **oclusão/barreira**: densidade entre a fonte e o ouvido (fontes da caverna abafadas);
//!  * **denormal flush** e suavização de parâmetros por bloco (sem zipper, sem custo de CPU);
//!  * **leito ambiente de cena** e **envio de reverb por fonte** (intensidade própria de cada uma e
//!    do local onde o ouvinte está).
//!
//! Tudo em `f32`, sem alocação no laço de amostras.

use crate::dsp::*;
use crate::mix::*;
use crate::rng::Rng;

pub const SPEED_OF_SOUND: f32 = 343.0;

/// Pose do ouvinte no mundo (x leste, y cima, z norte — mesma convenção do JS).
#[derive(Clone, Copy)]
pub struct Listener {
    pub pos: [f32; 3],
    pub yaw: f32,    // radianos: 0 = olhando para +z, positivo = girando para a direita (+x)
    pub pitch: f32,  // radianos: positivo = olhando para cima
}

impl Listener {
    pub fn new(pos: [f32; 3], yaw: f32, pitch: f32) -> Self {
        Listener { pos, yaw, pitch }
    }
    pub fn forward(&self) -> [f32; 3] {
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        [sy * cp, sp, cy * cp]
    }
    pub fn right(&self) -> [f32; 3] {
        let (sy, cy) = self.yaw.sin_cos();
        [cy, 0.0, -sy]
    }
    pub fn up(&self) -> [f32; 3] {
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        [-sy * sp, cp, -cy * sp]
    }
}

/// Fonte pontual com os parâmetros acústicos do mundo.
#[derive(Clone)]
pub struct Source {
    pub pos: [f32; 3],
    pub gain: f32,
    pub ref_dist: f32,
    pub rolloff: f32,
    pub air: f32,      // 0..1: quanto o ar absorve (1 = padrão)
    pub ground: f32,   // 0..1: reflexão do solo
    pub ground_y: f32, // altura do chão relativa ao ouvido (negativo = abaixo)
    pub occlude: f32,  // 0..1: barreira entre fonte e ouvinte
}

impl Source {
    pub fn new(pos: [f32; 3]) -> Self {
        Source { pos, gain: 1.0, ref_dist: 2.0, rolloff: 1.0, air: 1.0, ground: 0.25, ground_y: -1.35, occlude: 0.0 }
    }
}

/// Coeficientes de HRTF para uma direção relativa ao ouvinte.
#[derive(Clone, Copy)]
pub struct Hrtf {
    pub itd_l: f32,     // atraso (amostras) da orelha esquerda
    pub itd_r: f32,
    pub gain_l: f32,
    pub gain_r: f32,
    pub notch_l: f32,
    pub notch_r: f32,
    pub notch_q: f32,
    pub notch_depth_l: f32,
    pub notch_depth_r: f32,
    pub shadow_l: f32,  // 0..1
    pub shadow_r: f32,
    pub dist: f32,
    pub az: f32,
    pub el: f32,
}

/// HRTF por cabeça esférica (Woodworth) + pinna (notch dependente da elevação).
pub fn hrtf_of(src: &Source, lis: &Listener, sr: f32) -> Hrtf {
    let d = [src.pos[0] - lis.pos[0], src.pos[1] - lis.pos[1], src.pos[2] - lis.pos[2]];
    let dist = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt().max(1e-3);
    let f = lis.forward();
    let r = lis.right();
    let u = lis.up();
    let fx = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    let rx = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
    let ux = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
    let az = rx.atan2(fx);
    let el = ux.atan2((fx * fx + rx * rx).sqrt()).clamp(-1.4, 1.4);
    // Woodworth: ITD = (a/c)(θ + sen θ); a = 0,0875 m. O lado da fonte chega antes.
    // θ no plano interaural (0 = frente, π/2 = lateral): atrás o ITD volta a zero
    let lat = az.sin();
    let th = lat.abs().min(1.0).asin();
    let itd_s = 0.0875 / SPEED_OF_SOUND * (th + lat.abs());
    let itd_samp = itd_s * sr;
    let (itd_l, itd_r) = if az >= 0.0 { (itd_samp, 0.0) } else { (0.0, itd_samp) };
    // lei do seno: a orelha oposta perde nível (e mais ainda no agudo — via sombra)
    // lei do seno com piso: a orelha oposta atenua mas nunca fica muda (difração)
    let gl = 0.20 + 0.80 * (0.5 + 0.5 * (-lat));
    let gr = 0.20 + 0.80 * (0.5 + 0.5 * lat);
    let shadow_r = clamp(az.sin(), 0.0, 1.0);
    let shadow_l = clamp(-az.sin(), 0.0, 1.0);
    // notch da pinna: ~5,2 kHz no plano horizontal, subindo com a elevação
    let base = 5200.0 + 2200.0 * el.sin() + 700.0 * az.cos(); // atrás: notch mais agudo
    let dir_l = if az < 0.0 { 1.0 } else { 0.5 };
    let dir_r = if az > 0.0 { 1.0 } else { 0.5 };
    Hrtf {
        itd_l, itd_r, gain_l: gl, gain_r: gr,
        notch_l: base * (1.0 - 0.07 * az.sin()), notch_r: base * (1.0 + 0.07 * az.sin()),
        notch_q: 4.0 + 2.4 * el.abs(),
        notch_depth_l: 0.6 * dir_l, notch_depth_r: 0.6 * dir_r,
        shadow_l, shadow_r, dist, az, el,
    }
}

/// Voz espacial: mantém estado (filtros, linhas de atraso) entre blocos. process() é barato.
#[derive(Clone)]
pub struct Voice {
    pub src: Source,
    pub h: Hrtf,
    lp: f32,
    sh_l: f32,
    sh_r: f32,
    // notches (implementados como x - depth*hp(x), onde hp é 1 polo em ~notch)
    hp_l: f32,
    hp_r: f32,
    // linhas de atraso (ITD das duas orelhas + reflexão do solo)
    itd_l: Vec<f32>,
    itd_r: Vec<f32>,
    itd_p: usize,
    echo: Vec<f32>,
    echo_p: usize,
    echo_lp: f32,
    g_l: f32,
    g_r: f32,
    itd_sm_l: f32,
    itd_sm_r: f32,
    refl_sm: f32,
    // saída do último bloco (para o envio de reverb espacial)
    last_n: usize,
}

impl Voice {
    pub fn new(src: Source) -> Self {
        let h = hrtf_of(&src, &Listener::new([0.0; 3], 0.0, 0.0), 48000.0);
        Voice {
            src, h,
            lp: 0.0, sh_l: 0.0, sh_r: 0.0, hp_l: 0.0, hp_r: 0.0,
            itd_l: vec![0.0; 512], itd_r: vec![0.0; 512], itd_p: 0,
            echo: vec![0.0; 4096], echo_p: 0, echo_lp: 0.0,
            g_l: 0.0, g_r: 0.0, itd_sm_l: 0.0, itd_sm_r: 0.0, refl_sm: 0.0, last_n: 0,
        }
    }

    /// Processa `mono` (o som seco da fonte) e soma em (out_l, out_r). Retorna o nível do bloco
    /// para o envio de reverb (o chamador aplica a intensidade que quiser).
    pub fn process(&mut self, mono: &[f32], lis: &Listener, sr: f32, out_l: &mut [f32], out_r: &mut [f32]) -> f32 {
        let h = hrtf_of(&self.src, lis, sr);
        let n = mono.len().min(out_l.len()).min(out_r.len());
        let s = &self.src;
        let d = h.dist;
        let att = s.gain * s.ref_dist / (s.ref_dist + s.rolloff * (d.max(s.ref_dist) - s.ref_dist));
        // ar: cutoff fecha com a distância e com a barreira
        let fc = (900.0 + 17500.0 * (-d * s.air / 24.0).exp()) * (1.0 - 0.74 * s.occlude);
        let coef = (-std::f32::consts::TAU * fc.max(280.0) / sr).exp();
        // sombra da cabeça (passa-baixa extra na orelha oposta)
        let sh_amt = h.shadow_l.max(h.shadow_r);
        let fc_sh = 700.0 + 14000.0 * (1.0 - 0.88 * sh_amt) + 600.0 * (1.0 - sh_amt);
        let coef_sh = (-std::f32::consts::TAU * fc_sh.max(300.0) / sr).exp();
        // pinna: um passa-altas de 1 polo subtraído (x - depth*hp) = notch raso e barato
        let k_nl = (-std::f32::consts::TAU * h.notch_l / sr).exp();
        let k_nr = (-std::f32::consts::TAU * h.notch_r / sr).exp();
        // reflexão do solo: imagem espelhada no chão → atraso fracionário
        let gy = s.ground_y;
        let d_img = (d * d + 4.0 * gy * gy).max(0.0).sqrt();
        let refl_samp = ((d_img - d) / SPEED_OF_SOUND * sr).clamp(0.0, (self.echo.len() - 8) as f32);
        let refl_gain = s.ground * (0.34 / (1.0 + d * 0.085)) * (1.0 - 0.65 * s.occlude);
        // suavização de ganhos e ITD por bloco
        let k_sm = 0.30f32;
        let tgt_l = att * h.gain_l;
        let tgt_r = att * h.gain_r;
        self.g_l += (tgt_l - self.g_l) * k_sm;
        self.g_r += (tgt_r - self.g_r) * k_sm;
        self.itd_sm_l += (h.itd_l - self.itd_sm_l) * k_sm;
        self.itd_sm_r += (h.itd_r - self.itd_sm_r) * k_sm;
        self.refl_sm += (refl_gain - self.refl_sm) * k_sm;
        let gl = self.g_l;
        let gr = self.g_r;
        let a_l = self.itd_sm_l.min((self.itd_l.len() - 4) as f32);
        let a_r = self.itd_sm_r.min((self.itd_r.len() - 4) as f32);
        let il = a_l.floor() as usize;
        let fl_ = a_l - il as f32;
        let ir = a_r.floor() as usize;
        let fr_ = a_r - ir as f32;
        let rlen = self.itd_l.len();
        let elen = self.echo.len();
        let ei = (refl_samp.floor() as usize).min(elen - 4);
        let ef = refl_samp - ei as f32;
        let mut level = 0.0f32;
        for i in 0..n {
            let x = mono[i];
            // 1) ar
            self.lp = self.lp * coef + x * (1.0 - coef);
            let xa = self.lp;
            // 2) pinna (notch raso: subtrai o passa-altas ponderado)
            self.hp_l = self.hp_l * k_nl + xa * (1.0 - k_nl);
            self.hp_r = self.hp_r * k_nr + xa * (1.0 - k_nr);
            let xl = xa - h.notch_depth_l * self.hp_l * 0.9;
            let xr = xa - h.notch_depth_r * self.hp_r * 0.9;
            // 3) sombra da cabeça na orelha oposta
            self.sh_l = self.sh_l * coef_sh + xl * (1.0 - coef_sh);
            self.sh_r = self.sh_r * coef_sh + xr * (1.0 - coef_sh);
            let (yl, yr) = if h.az >= 0.0 { (self.sh_l + (xl - self.sh_l) * 0.25, xr) } else { (xl, self.sh_r + (xr - self.sh_r) * 0.25) };
            // 4) ITD: escreve no anel e lê com atraso fracionário
            self.itd_l[self.itd_p % rlen] = yl;
            self.itd_r[self.itd_p % rlen] = yr;
            let rl_a = self.itd_l[(self.itd_p + rlen - il) % rlen];
            let rl_b = self.itd_l[(self.itd_p + rlen - il - 1) % rlen];
            let rr_a = self.itd_r[(self.itd_p + rlen - ir) % rlen];
            let rr_b = self.itd_r[(self.itd_p + rlen - ir - 1) % rlen];
            let dl = rl_a * (1.0 - fl_) + rl_b * fl_;
            let dr = rr_a * (1.0 - fr_) + rr_b * fr_;
            self.itd_p += 1;
            // 5) reflexão do solo (mono, atrasada e escurecida)
            let w = (yl + yr) * 0.5;
            self.echo[self.echo_p % elen] = w;
            let ea = self.echo[(self.echo_p + elen - ei) % elen];
            let eb = self.echo[(self.echo_p + elen - ei - 1) % elen];
            let ed = ea * (1.0 - ef) + eb * ef;
            self.echo_p += 1;
            self.echo_lp = self.echo_lp * 0.62 + ed * 0.38; // o chão come o agudo
            let rg = self.echo_lp * self.refl_sm;
            let ol = (dl + rg) * gl;
            let or = (dr + rg) * gr;
            out_l[i] += ol;
            out_r[i] += or;
            level += ol * ol + or * or;
        }
        // flush de denormais (custo zero, evita queda de performance em silêncio)
        if self.lp.abs() < 1e-18 { self.lp = 0.0; }
        if self.sh_l.abs() < 1e-18 { self.sh_l = 0.0; }
        if self.sh_r.abs() < 1e-18 { self.sh_r = 0.0; }
        if self.echo_lp.abs() < 1e-18 { self.echo_lp = 0.0; }
        self.h = h;
        self.last_n = n;
        (level / (2.0 * n.max(1) as f32)).sqrt()
    }
}

/// Leito ambiente de cena: ruído decorrelacionado em faixa estreita, com respiração lenta.
/// É o "ar" do lugar — existe mesmo sem nenhuma fonte (praia, mato, caverna).
pub fn bed_stereo(sr: f32, dur: f32, seed: u32, tone: f32, q: f32, level: f32) -> Stereo {
    let n = ((dur * sr) as usize).max(1);
    let mut rng = Rng::new(seed);
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let mut nz = Noise::new(NoiseColor::Pink);
    let mut fl = Biquad::new(FilterKind::Bandpass, tone, q, sr);
    let mut fr = Biquad::new(FilterKind::Bandpass, tone * 1.07, q, sr);
    let mut wl = 0.0f32;
    let mut wr = 0.0f32;
    for i in 0..n {
        let a = nz.tick(&mut rng);
        let b = nz.tick(&mut rng);
        wl = wl * 0.997 + a * 0.003;
        wr = wr * 0.997 + b * 0.003;
        l[i] = fl.tick(a) * level * (0.6 + 0.6 * wl.abs());
        r[i] = fr.tick(b) * level * (0.6 + 0.6 * wr.abs());
    }
    Stereo { l, r, sr }
}

/// Posição da fonte ao longo do tempo (para fontes em movimento: animais, veículos, pessoas).
pub fn lerp3(a: [f32; 3], b: [f32; 3], u: f32) -> [f32; 3] {
    [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}
