# ONDA nativo — núcleo em Rust (síntese fora do navegador)

Motor de síntese procedural em **Rust puro, sem dependências de crates**: renderiza SFX, ambientes
e música em **48 kHz estéreo**, com o mesmo vocabulário de "partes" (camadas) da versão web — mas
em código nativo, ~10× mais rápido e sem Web Audio.

```
rust/
├── Cargo.toml            crate `onda` (lib rlib + cdylib + staticlib) e bin `onda`
├── src/
│   ├── dsp.rs            osciladores, envelopes, biquads/Shelves, ruído, síntese modal, reverb IR
│   ├── rng.rs            PRNG determinístico (mesma semente → mesmo som)
│   ├── mix.rs            buffer estéreo, pan, delay, compressor, limitador, convolução FFT
│   ├── synth.rs          Ctx/Bus (master: reverb→delay→EQ→compressor→limitador→normaliza) + Tone/NoiseLayer
│   ├── instruments.rs    kick, snare, clap, hat, tom, rim, crash, bass, piano, epiano, marimba, pad, strings, lead, brass…
│   ├── sfx.rs            36 presets orquestrados (porta, praia, explosão, chuva, laser, robô, mato, caverna…)
│   ├── scene.rs          cena composta: ouvinte em movimento + fontes fixas espacializadas
│   ├── music.rs          arranjos completos: "aurora" (86 s) e "chrome-dawn" (126 s)
│   ├── lib.rs            API pública (render_preset/render_any, WAV, MP3, catálogo JSON, ABI C)
│   ├── main.rs           CLI + servidor HTTP
│   └── cabi              (dentro de lib.rs) ABI em C: onda_render / onda_free_audio / onda_render_wav…
├── build.rs              link estático opcional da libmp3lame (vendor/lame)
├── scripts/get-lame.sh   baixa e compila libmp3lame com -fPIC em vendor/lame
├── vendor/lame/          libmp3lame.a já compilada (Linux x86_64)
├── tests/conv.rs         teste que compara a convolução FFT com a versão ingênua
└── vst3-onda/            plugin VST3 (fonte + CMake + pré-compilado Linux)
```

## Compilar

```bash
cd rust
cargo build --release
# binário:  target/release/onda        (Windows: onda.exe)
# libs:     target/release/libonda.so / libonda.a        (Windows: onda.dll / onda.lib)
```

Requisitos: Rust ≥ 1.70. **Nada de crates externos.** Em Windows o MP3 nativo fica desligado por
padrão (veja abaixo); o resto compila sem nenhuma dependência.

## CLI

```bash
onda list                              # lista 36 presets + 2 músicas + a cena
onda scene --out cena.wav --mp3        # renderiza a cena de 96 s (praia → mato → caverna)
onda scene --meta                      # JSON do percurso, fontes, zonas e passos
onda list --json                       # catálogo em JSON
onda render beach --out praia.wav --mp3            # WAV 48 kHz/16-bit + MP3 256 kbps
onda render door-creak --out porta.wav --pitch 0.9 --reverb 0.4
onda render chrome-dawn --out chrome.wav --mp3 --bitrate 320
onda render laser --out l.wav --bits 32            # WAV 32-bit float
onda serve --port 8765                             # servidor HTTP (para o JS / outras engines)
```

Opções principais: `--out`, `--mp3`, `--bitrate`, `--sr`, `--dur`, `--seed`, `--pitch`, `--gain`,
`--pan`, `--reverb`, `--rev-seconds`, `--rev-decay`, `--rev-bright`, `--rev-width`,
`--delay t,fb,tone,amt`, `--no-compress`, `--no-limit`, `--no-normalize`, `--peak`, `--bits`,
`--fast` (24 kHz, reverb curto), `--json` (métricas), `--ffmpeg "ffmpeg -y -i {wav} -b:a {bitrate} {mp3}"`.

### Tempos medidos (2 vCPU, release)

| som | duração | render |
|-----|---------|--------|
| `laser` | 0,55 s | 31 ms |
| `fire` (texturizado) | 12 s | 0,34 s |
| `beach` (texturizado) | 18 s | 1,56 s |
| `night` (texturizado) | 14 s | 1,63 s |
| `rain` (texturizado) | 14 s | 0,90 s |
| `waterfall` | 14 s | 0,53 s |
| `aurora` (música) | 86 s | 7,1 s |
| `chrome-dawn` (música) | 126 s | 8,4 s |
| `beach-night-cave` (cena binaural, 7 fontes) | 96 s | 5,8 s |

> A cena é renderizada **só uma vez por execução** mas passa por 7 `Voice` binaural + master — 96 s de
> áudio em 5,8 s (≈16× tempo real).

## Textura (`src/texture.rs`) — por que deixou de soar a sintetizador

Um som "de sintetizador" é um oscilador filtrado com envelope ADSR: sem *matéria*. Aqui cada camada é
construída a partir de grãos e ruídos modelados:

| função | o que faz |
|--------|-----------|
| `GrainCfg` + `grain_cloud` | nuvem de micro-grãos (0,8–70 ms) com pitch aleatório por grão, pan, jitter, cauda e "quique"; densidade variável no tempo |
| `surface_grains` | a mesma nuvem, mas guiada por um envelope de densidade (areia que range, brita que escorre, cacos que assentam) |
| `flap_env` / `snap_mono` | envelopes assimétricos (ataque instantâneo, decaimento com "quique" e cauda) — nada de rampa de ADSR |
| `st_noise` | ruído estéreo filtrado com **correlação L/R escolhida** (`corr` entre 0 e 1) por diferença de fase **sem inversão** — largura real e nunca cancela em mono |
| `widen` | alarga um mono sem inverter fase (`a = 1 − corr`, `L = c·√(1−a) + s₁·√a`) |
| `Wander` | deriva lenta e orgânica de parâmetros (frequência, densidade) — o que faz o ruído "respirar" |
| `breathe` / `breathe_st` | respiração lenta de nível (LFO irregular) |

Regra que a v2.2 impôs a si mesma: **nunca somar/subtrair o mesmo sinal nos dois canais** (dava correlação
negativa e cancelamento em mono). Onde a v2.0 tinha `l += d; r -= d;`, agora há `st_noise(…, corr, …)` ou
`widen(…, corr, …)` com correlação > 0.

## Espacialização binaural (`src/spatial.rs`)

```rust
pub struct Listener { pos, yaw, pitch }          // pose do ouvinte no mundo
pub struct Source   { pos, gain, ref_dist, rolloff, air, ground, ground_y, occlude }
pub fn  hrtf_of(&Source, &Listener, sr) -> Hrtf  // ITD/ILD/sombra/pinna desta direção
pub struct Voice    { … }                        // process(&mut mono, &Listener, sr, &mut out_l, &mut out_r) -> nível
```

O que um `PannerNode` (ou um pan de amplitude) **não** faz e isto faz:

| efeito | como é gerado |
|--------|---------------|
| **ITD** | cabeça esférica de Woodworth, `a = 0,0875 m`: `ITD = (a/c)(θ + sen θ)` com θ no plano interaural (`asin|sen az|`, então atrás o ITD volta a zero como na vida real); atraso por linha de atraso com **interpolação fracionária** |
| **ILD / sombra** | lei do seno com piso de difração (0,20) + passa-baixa de 1 polo por orelha que fecha até ~1,5 kHz do lado oposto |
| **pinna (frente/trás, cima/baixo)** | notch de 1 polo em `5200 + 2200·sen(el) + 700·cos(az)` Hz, `Q` sobe com a elevação, profundidade por orelha — é o que diferencia frente de trás e acima de abaixo |
| **distância** | atenuação inversa `gain·ref/(ref+rolloff·(d−ref))` |
| **ar** | passa-baixa de 1 polo: `(900 + 17500·e^(−d·air/24))·(1 − 0,74·occlude)` |
| **solo** | imagem espelhada no chão: atraso real `(d_img − d)/c` em linha de atraso fracionária, ganho `ground·0,34/(1+0,085 d)`, escurecimento por volta |
| **oclusão** | o mesmo `occlude` (0..1) fecha ar e solo: barreira entre fonte e ouvido |
| **suavização** | ganhos/ITD/reflexão interpolados por bloco (`k = 0,30`) e flush de denormais — sem zipper, sem custo no laço |

`scene.rs` usa um `Voice` por fonte; `Voice::process` devolve o nível do bloco para o envio de reverb.
`bed_stereo` é o "ar do lugar" (ruído decorrelacionado em banda estreita com respiração lenta) e existe
mesmo sem nenhuma fonte.

### Cena espacial (`src/scene.rs`) — v2.2 binaural

`onda scene` renderiza 96 s de uma caminhada: 7 fontes fixas (ondas, grilos, fogueira, vozes, matos,
caverna, morcegos) entram como **stems secos** (`Ctx.dry_only = true` → o preset é renderizado **sem** o
seu reverb), nivelados por `flatten_level` e em loop com crossfade de emenda. Cada `SrcMeta` agora tem
**`y` (altura)**, `ground` (reflexão do solo), `air` e `interior`.

A mixagem é feita em blocos de 50 ms. O ouvinte anda pelo percurso (spline de Hermite) a 1,6 m de altura e
**gira** (`yaw = atan2(dx, dz)`), então o azimute de cada fonte muda a cada bloco e o campo gira junto.
Por bloco: `hrtf_of` → `Voice::process` no mono de cada fonte (distância, ITD/ILD, sombra, pinna, ar,
solo, oclusão); filtros de tom por fonte recriados por bloco (shelves/peaks — cada fonte ocupa a sua
faixa, para grilos e folhas não dominarem 2,5–7 kHz); **um único** reverb (IR 2,1 s, decay 2,5, bright
0,26, width 0,7, early 0,75, pré-atraso 26 ms) somado a partir de um envio
`wet = nível · (0,04 + 1,5·open²) · (1,5 interior | 0,45)` — `open = smoothstep(62, 90, t)`: ~0,04 na
praia/mato, ~1,5 no fundo da caverna. `ONDA_WET=0` renderiza sem reverb para comparação A/B.

Os passos (23 s a 74 s, a cada 0,56 s) são **vozes binaural próprias**: fonte nos pés (y = 0), alternando
±0,16 m do eixo do corpo, ganho 0,42 com jitter — sem passar por pan.

Medições (48 kHz, 96 s): pico 0,890 · RMS −23,1 dB · correlação L/R 0,39 · ITD medido por cross-correlação
de −0,65 ms (mar à esquerda) a ±0,06 ms (dentro da caverna) · L−R de +5,1 dB (praia) a −0,6 dB (mato).

A correção da IR continua valendo: `make_ir` normaliza por energia **unitária**
(`sqrt(Σ(l²+r²)) = 1`), o wet é escalado pelo RMS do dry, o teto de RMS do preset é aplicado apenas no dry
e `cave_drip` manda a cauda modal para o envio (2–4 s de eco por gota).

## Presets texturizados (`src/amb.rs`)

`sfx::render_named` começa com um bloco `textured` (desligável com `ONDA_TEXTURE=0`): se o id está em
`amb`, o som sai de `amb::render_*` com teto de RMS; senão cai no preset antigo de `sfx.rs`. Assim os dois
convivem e dá para ouvir A/B.

| id | camadas (soma explícita) |
|----|--------------------------|
| `beach` | leito estéreo coerente + 3 ondas (subida/descarga/espuma em 2 densidades de grão/vazante 5–11 kHz) + 3 bandas de vento + gaivotas distantes |
| `rain` | leito rosa+branco + ~200 gotas/s em 4 superfícies (poça, telhado, folha, chão) + gotas grandes isoladas |
| `fire` | corpo grave (ruído castanho irregular) + clusters de 2–9 estalos + crepitação fina + sopro de lenha |
| `wind-gust` | 3 bandas com envelope de rajada + assobio (banda estreita, Q alto) + grãos de poeira/folha |
| `waterfall` | corpo de água (banda larga) + cascata de grãos 400–3600 Hz + espuma fina + respingos isolados |
| `night` | leito de insetos (trilhos estreitos em 4–7 kHz com trêmulo) + grilos individuais + rãs (pulsos em 2 bandas) |
| `bushes` | grãos de folha (densidade por rajada) + leito de folhagem + vento grave + galho estalando |
| `leaves-walk` | passos em folhas (envelope de pegada) + grãos + arrasto de folha |
| `bush-pass` | passada atravessando o mato: grãos com pan do centro para o lado + farfalhar |
| `footstep` | peso (sub) + corpo do calçado + roll-off + grãos de brita + ponta do pé |
| `punch` | sub com queda de afinação + estalo de luva + corpo modal + grãos |
| `door-knock` | 3 batidas: corpo do batente + estalo do madeirame + modos da folha + grãos + câmara |
| `glass-shatter` | rajada de fragmentos (2–8,6 kHz, modal curto, pan/pitch sorteados) + estalo + cacos caindo + tilintar no chão |

## MP3 nativo (opcional)

O MP3 é feito com a **libmp3lame** (C) ligada estaticamente. Se ela não estiver presente, o binário
compila e exporta só WAV; o MP3 pode ser gerado com `--ffmpeg`.

```bash
bash scripts/get-lame.sh     # compila vendor/lame (Linux/macOS). Windows: use vcpkg ou compile o lame com MSVC
# no Windows também é possível usar --ffmpeg apontando para um ffmpeg.exe: --ffmpeg "ffmpeg.exe -y -i {wav} -b:a {bitrate} {mp3}"
```

## Servidor HTTP (`onda serve`)

Serve os sons para o JS (ou qualquer engine) sem precisar de arquivos no disco.

| rota | descrição |
|------|-----------|
| `GET /health` | `{ok, version, sampleRate, presets}` |
| `GET /presets` | catálogo JSON (presets + músicas) |
| `GET /render?id=beach&format=wav\|mp3&...` | renderiza e devolve áudio (CORS liberado) |
| `POST /render` | idem, com corpo JSON `{"id":"punch","format":"mp3","bitrate":192}` ou `form-urlencoded` |

Parâmetros aceitos: `id` (ou `preset`), `format`, `bitrate`, `sr`, `duration`/`dur`, `seed`, `pitch`,
`gain`, `pan`, `reverb`, `reverbSeconds`, `reverbDecay`, `reverbBright`, `reverbWidth`, `peak`,
`compress`, `limit`, `normalize`, `bits`, `fast`. Cabeçalhos de resposta: `X-Onda-Ms`, `X-Onda-Peak`, `X-Onda-Id`.

O servidor renderiza **cada requisição na hora** (nada de arquivos temporários). Ex.:
`http://localhost:8765/render?id=door-creak&pitch=0.9&reverb=0.4&format=mp3`.

## ABI em C (DLL / plugin / outras linguagens)

Em `lib.rs`, módulo `cabi` — símbolos exportados (também no `libonda.so` e no `onda.dll`):

```c
typedef struct { float sr, duration; unsigned seed; float pitch, gain, pan, reverb, reverb_seconds; int normalize, fast; } OndaOpts;
typedef struct { float* data; int frames; float sr; } OndaAudio;   // intercalado L,R,L,R…

const char* onda_version();
const char* onda_presets_json();
OndaAudio*  onda_render(const char* id, const OndaOpts* opts);
void        onda_free_audio(OndaAudio* a);
uint8_t*    onda_render_wav(const char* id, const OndaOpts* opts, int* out_len);
void        onda_free_buffer(uint8_t* p, int len);
int         onda_stats(const char* id, const OndaOpts* opts, float out[4]); // peak, rms, corr, nan
```

Compile um plugin/host C/C++/C#/Python (ctypes) contra essa DLL sem precisar do Rust.

## Plugin VST3

Veja **`vst3-onda/README.md`** (fonte em `vst3-onda/source/onda_vst3.cpp`, CMake pronto,
pré-compilado para Linux em `vst3-onda/prebuilt/linux-x86_64/ONDAAmbient.vst3`, e
47/47 testes no validator oficial da Steinberg).

## Testes

```bash
cargo test --release           # inclui tests/conv.rs (convolução FFT vs ingênua)
```

## Robustez (regras que vêm da versão web)

- FM só em portadora senoidal com índice moderado (sem blow-up).
- Tempo nunca negativo (sem `NaN` em envelopes).
- Todo render termina com: teto de RMS → EQ → compressor → limitador (garante pico ≤ 0,985) → normalização → fade.
- `test/rawpeak` equivalente: `onda render <id> --no-normalize --json` mostra `peak` cru e `nan`.
