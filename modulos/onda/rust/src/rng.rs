// PRNG determinístico de alta qualidade (sfc32) + utilitários.
// O mulberry32 anterior tinha correlação de bits curta demais para nuvens de micro-grãos
// (milhares de eventos por segundo): aqui a saída passa por um "scramble" final de 32 bits
// (xorshift + multiplicação) e o estado é de 128 bits (sfc32), com período ~2^128.
#[derive(Clone)]
pub struct Rng {
    a: u32,
    b: u32,
    c: u32,
    d: u32,
}

pub fn hash_str(s: &str) -> u32 {
    let mut h: u32 = 2166136261;
    for b in s.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(16777619);
    }
    h
}

impl Rng {
    pub fn new(seed: u32) -> Self {
        // expande a seed com splitmix32 para preencher os 4 estados
        let mut z = (seed as u32).wrapping_add(0x9e3779b9);
        let mut next = || {
            z = z.wrapping_add(0x9e3779b9);
            let mut x = z;
            x = (x ^ (x >> 16)).wrapping_mul(0x21f0aaad);
            x = (x ^ (x >> 15)).wrapping_mul(0x735a2d97);
            x ^ (x >> 15)
        };
        let mut r = Rng { a: next(), b: next(), c: next(), d: next() };
        if r.a | r.b | r.c | r.d == 0 { r.a = 1; }
        // aquece o gerador
        for _ in 0..12 { r.u32(); }
        r
    }
    pub fn from_str(s: &str) -> Rng {
        Rng::new(hash_str(s))
    }
    #[inline]
    pub fn u32(&mut self) -> u32 {
        // sfc32
        let t = self.a.wrapping_add(self.b).wrapping_add(self.d);
        self.d = self.d.wrapping_add(1);
        self.a = self.b ^ (self.b >> 9);
        self.b = self.c.wrapping_add(self.c << 3);
        self.c = self.c.rotate_left(21).wrapping_add(t);
        // scramble (melhora os bits baixos)
        let mut x = t;
        x ^= x >> 16;
        x = x.wrapping_mul(0x7feb352d);
        x ^= x >> 15;
        x = x.wrapping_mul(0x846ca68b);
        x ^ (x >> 16)
    }
    #[inline]
    pub fn next(&mut self) -> f32 {
        // 24 bits de precisão, como um float32 de [0,1)
        ((self.u32() >> 8) as f32) * (1.0 / 16777216.0)
    }
    #[inline]
    pub fn range(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.next()
    }
    pub fn int(&mut self, a: i32, b: i32) -> i32 {
        (self.range(a as f32, b as f32 + 0.0) + 0.5).floor() as i32
    }
    #[inline]
    pub fn bipolar(&mut self) -> f32 {
        self.next() * 2.0 - 1.0
    }
    pub fn chance(&mut self, p: f32) -> bool {
        self.next() < p
    }
    pub fn sign(&mut self) -> f32 {
        if self.next() < 0.5 { -1.0 } else { 1.0 }
    }
    pub fn jitter(&mut self, amt: f32) -> f32 {
        1.0 + (self.next() * 2.0 - 1.0) * amt
    }
    pub fn fork(&mut self, tag: &str) -> Rng {
        let h = hash_str(tag) ^ self.u32();
        let mut r = Rng::new(h);
        r.next();
        r
    }
    /// Amostra log-normal (para amplitudes assimétricas de grãos): mediana 1.
    pub fn lognormal(&mut self, sigma: f32) -> f32 {
        (-sigma * sigma * 0.5 + sigma * self.gauss()).exp()
    }
    pub fn gauss(&mut self) -> f32 {
        let mut u = 0.0;
        while u <= 1e-9 {
            u = self.next();
        }
        let v = self.next();
        (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * v).cos()
    }
}
