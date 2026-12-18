#[test]
fn conv_correct() {
    use onda::mix::convolve_into;
    use onda::rng::Rng;
    let mut r = Rng::new(3);
    let n = 50000usize; let hn = 20000usize;
    let x: Vec<f32> = (0..n).map(|_| r.bipolar()).collect();
    let h: Vec<f32> = (0..hn).map(|i| r.bipolar() * (-(i as f32)/5000.0).exp()).collect();
    let mut a = vec![0.0f32; n+hn];
    convolve_into(&x, &h, &mut a);
    // naive
    let mut b = vec![0.0f32; n+hn];
    for i in 0..n { for j in 0..hn { b[i+j] += x[i]*h[j]; } }
    let mut err = 0.0f32; let mut refmax = 0.0f32;
    for i in 0..n+hn { err = err.max((a[i]-b[i]).abs()); refmax = refmax.max(b[i].abs()); }
    eprintln!("naive={} fast={} maxerr={} rel={}", refmax, a.iter().fold(0f32,|m,v| m.max(v.abs())), err, err/refmax);
    assert!(err/refmax < 1e-3, "convolução divergiu: rel err {}", err/refmax);
}
