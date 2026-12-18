//! Nexo Studio: um executável Rust que serve o editor web da engine Nexo.
//!
//!   nexo-studio                      abre o editor no navegador (porta 8790)
//!   nexo-studio --porta 9000         outra porta
//!   nexo-studio --sem-navegador      só o servidor
//!   nexo-studio apk <pasta>          gera o APK Android de um projeto
//!   nexo-studio ios <pasta>          gera o projeto iOS (Xcode)
//!   nexo-studio preparar <pasta>           deixa o projeto jogável sozinho (copia nexo/ + jogar.bat + servidor.mjs)
//!   nexo-studio export <pasta> [saída]     gera pasta pronta para publicar (padrão: <pasta>/export) com jogar.bat

mod apk;
mod net;
mod project;
mod server;
mod templates;

use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(engine) = project::find_engine_dir() else {
        eprintln!("Não achei a pasta nexo/ (nexo.js). Rode o Nexo Studio de dentro da pasta do projeto.");
        std::process::exit(1);
    };
    let root = engine.parent().map(|p| p.to_path_buf()).unwrap_or(PathBuf::from("."));
    let root = std::fs::canonicalize(&root).map(|p| PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\"))).unwrap_or(root);
    let engine = root.join("nexo");
    let arg = |i: usize| args.get(i).cloned().unwrap_or_default();
    match arg(0).as_str() {
        "apk" | "ios" => {
            let dir = PathBuf::from(arg(1));
            let mut ui = apk::ApkUi::default();
            ui.detect();
            ui.app_name = dir.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or("Jogo".into());
            let code = if arg(0) == "apk" { ui.build_cli(&dir, &engine) } else { ui.ios_cli(&dir, &engine) };
            std::process::exit(code);
        }
        "preparar" => match project::prepare(&PathBuf::from(arg(1)), &engine) {
            Ok(_) => println!("projeto pronto para jogar sozinho e publicar: {} (engine em nexo/, jogar.bat, servidor.mjs)", PathBuf::from(arg(1)).display()),
            Err(e) => {
                eprintln!("ERRO: {e}");
                std::process::exit(1)
            }
        },
        "export" => {
            let proj = PathBuf::from(arg(1));
            let out = if arg(2).is_empty() { proj.join("export") } else { PathBuf::from(arg(2)) };
            let r = project::export(&proj, &engine, &out)
                .and_then(|n| project::bake_sounds(&out.join("sons"), &project::used_sounds(&proj), 44100.0, &|s| println!("{s}")).map(|(k, _)| (n, k)));
            match r {
                Ok((n, k)) => {
                    println!("{n} arquivos exportados, {k} sons ONDA gravados");
                    println!("pasta pronta para publicar: {}", std::path::absolute(&out).unwrap_or(out.clone()).display());
                    println!("para jogar local: dois cliques em {}", out.join("jogar.bat").display());
                }
                Err(e) => {
                    eprintln!("ERRO: {e}");
                    std::process::exit(1)
                }
            }
        }
        // grava na pasta do projeto (sons/) todos os sons ONDA que ele usa — funcionam em qualquer servidor e no APK
        "sons" => match project::bake_sounds(&PathBuf::from(arg(1)).join("sons"), &project::used_sounds(&PathBuf::from(arg(1))), 44100.0, &|s| println!("{s}")) {
            Ok((k, _)) => println!("{k} sons ONDA gravados em {}", PathBuf::from(arg(1)).join("sons").display()),
            Err(e) => {
                eprintln!("ERRO: {e}");
                std::process::exit(1)
            }
        },
        "-h" | "--help" | "ajuda" => {
            println!("Nexo Studio {}\n  nexo-studio [--porta N] [--sem-navegador]\n  nexo-studio preparar <pasta-do-projeto>        deixa o projeto jogável sozinho (nexo/ + jogar.bat)\n  nexo-studio export <pasta> [saida]             gera pasta pronta para publicar (padrão: <pasta>/export)\n  nexo-studio sons <pasta-do-projeto>\n  nexo-studio apk <pasta-do-projeto>\n  nexo-studio ios <pasta-do-projeto>", env!("CARGO_PKG_VERSION"));
        }
        _ => {
            let port = args.iter().position(|a| a == "--porta" || a == "--port").and_then(|i| args.get(i + 1)).and_then(|p| p.parse().ok()).unwrap_or(8790);
            let open = !args.iter().any(|a| a == "--sem-navegador" || a == "--no-browser");
            if let Err(e) = server::run(root, port, open) {
                eprintln!("ERRO: {e}");
                std::process::exit(1);
            }
        }
    }
}
