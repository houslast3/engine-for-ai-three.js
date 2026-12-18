# ONDA Ambient — plugin VST3

Gera **camas sonoras em tempo real** (praia, noite, chuva, fogueira, vento, caverna…) a partir do
núcleo nativo ONDA em Rust, com crossfade suave entre elas. O plugin é um gerador: **0 entradas,
2 saídas** (use como *Instrument* ou *FX generator*; desligue o bypass e ponha no canal).

## Parâmetros (todos automatizáveis)
| # | Parâmetro | Faixa | O que faz |
|---|-----------|-------|-----------|
| 0 | **Som** | lista de 29 presets | qual cama sonora gerar (Praia, Noite, Chuva, Fogueira, Vento, Laser, Porta, Sino…) |
| 1 | **Semente** | 1–1000 | variação aleatória determinística do mesmo som |
| 2 | **Duração** | 6–60 s | comprimento de cada cama antes do loop (maior = menos repetição) |
| 3 | **Afinação** | 0.5–2.0× | sobe/desce o som (tamanho, velocidade) |
| 4 | **Ganho** | 0–100 % | volume de saída |
| 5 | **Panorama** | L–R | (reservado) |
| 6 | **Reverb** | 0–1 | quantidade de reverb（cauda sintética de 3 s） |
| 7 | **Brilho** | 0–1 | shelving de agudos (0.5 = neutro) |
| 8 | **Grave** | 0–1 | (reservado, 0.5 = neutro) |
| 9 | **Crossfade** | 0–1 | tempo de transição entre camas (0.15–4 s) |
| 10 | **Mix** | 0–1 | mixagem seca (use para fade de entrada/saída) |
| 11 | **Bypass** | 0/1 | silencia a saída |

Trocar **Som**, **Semente**, **Afinação** ou **Reverb** dispara a renderização de uma nova cama numa
thread separada (não bloqueia o áudio); quando fica pronta, entra com crossfade de igual potência.

## Como compilar (Windows, Linux ou macOS)

Pré-requisitos: **Rust** (rustup) + **CMake ≥ 3.20** + compilador C++17 (MSVC no Windows, gcc/clang
no Linux/macOS) + **Git**.

```bash
# 1) núcleo Rust (uma vez)
cd rust
cargo build --release            # gera target/release/onda.lib (Windows) / libonda.a (Linux/macOS)

# 2) SDK da Steinberg (uma vez) — clone os 5 repositórios dentro de rust/vst3-onda/vst3sdk
cd vst3-onda
mkdir -p vst3sdk && cd vst3sdk
git clone --depth 1 https://github.com/steinbergmedia/vst3_pluginterfaces.git tmp_pi && mv tmp_pi/pluginterfaces .
git clone --depth 1 https://github.com/steinbergmedia/vst3_base.git tmp_base && mv tmp_base/source base_src
git clone --depth 1 https://github.com/steinbergmedia/vst3_public_sdk.git tmp_ps && mkdir -p public.sdk && mv tmp_ps/source public.sdk/source
rm -rf tmp_* && mkdir base && mv base_src base/source
cd ..

# 3) compilar o plugin
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
# resultado: build/ONDAAmbient.vst3  (no Windows: build/ONDAAmbient.vst3\Contents\x86_64-win\ONDAAmbient.vst3)
```

No Windows, copie a pasta `ONDAAmbient.vst3` para `C:\Program Files\Common Files\VST3\` e reabra o DAW.
No Linux, copie para `~/.vst3/`. No macOS, para `~/Library/Audio/Plug-Ins/VST3/`.

O SDK está sob a licença da Steinberg (uso permitido para criar plugins VST3, inclusive comerciais).

## Observações
- Sem interface gráfica própria: os parâmetros aparecem no painel do host/DAW (lista de sons incluída).
- O núcleo é estático no binário (não precisa distribuir DLL/so junto).
- O MP3 **não** é usado aqui: o plugin precisa só de PCM float, então não é preciso libmp3lame.
- Rode `vstvalidator ONDAAmbient.vst3` (Steinberg) — este projeto passou **47/47** testes.
