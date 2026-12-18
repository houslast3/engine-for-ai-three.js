// Link estático opcional com libmp3lame (para exportar MP3 sem dependências externas).
// Procura, em ordem: vendor/lame (compilado por scripts/get-lame.sh), /usr/lib, /usr/local/lib.
// Se não encontrar, compila normalmente sem MP3 (usa --ffmpeg como alternativa).
use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let roots = [
        "vendor/lame",
        "/usr",
        "/usr/local",
        "/opt/homebrew",
    ];
    // no Windows/MSVC uma libmp3lame.a (Linux/macOS) não liga: só usa se houver mp3lame.lib
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").map(|v| v == "msvc").unwrap_or(false);
    if msvc && !Path::new("vendor/lame/lib/mp3lame.lib").exists() {
        eprintln!("[onda build] Windows/MSVC sem mp3lame.lib — MP3 desabilitado (WAV funciona)");
        return;
    }
    let mut found = None;
    for r in roots.iter() {
        let p = Path::new(r).join("lib").join("libmp3lame.a");
        let p2 = Path::new(r).join("lib").join("libmp3lame.so");
        let p3 = Path::new(r).join("lib").join("libmp3lame.dylib");
        if p.exists() || p2.exists() || p3.exists() {
            found = Some(r.to_string());
            break;
        }
    }
    if let Some(r) = found {
        println!("cargo:rustc-cfg=lame");
        println!("cargo:rustc-link-search=native={}/lib", r);
        println!("cargo:rustc-link-lib=static=mp3lame");
        println!("cargo:rustc-link-lib=m");
        eprintln!("[onda build] libmp3lame encontrada em {}/lib — MP3 habilitado", r);
    } else {
        eprintln!("[onda build] libmp3lame NÃO encontrada — MP3 desabilitado (use --ffmpeg ou rode scripts/get-lame.sh)");
    }
}
