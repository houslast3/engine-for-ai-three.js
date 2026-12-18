# ONDA — sound design procedural (nativo em Rust + JS para objetos 3D)

**v2.2 — textura + binaural de verdade.** Os ambientes e SFX deixaram de ser "oscilador filtrado":
agora são somas de micro-grãos, envelopes assimétricos e ruídos estéreo com correlação controlada
(`rust/src/texture.rs`), e a espacialização usa HRTF construída em código — ITD, ILD, sombra da cabeça,
pinna (frente/trás, cima/baixo), reflexão do solo, absorção do ar e oclusão — tanto no render nativo
(`rust/src/spatial.rs`, a cena de 96 s sai binaural) quanto no JS (`js/onda-binaural.js`).

Sons **sintetizados em código** (zero samples), orquestrados como soma de partes: um rangido de porta é
"agudo do gonzo + médio trêmulo + vaivém + arrasto da base + brilho modal"; uma praia é "mar de fundo +
ondas + espuma + grãos + vento + gaivotas + passarinhos". A síntese roda **fora do navegador**, em
**Rust puro** (sem crates externos), e há um **plugin VST3** e um **JS** que recebe os sons e os prende
a objetos 3D de qualquer engine.

```
onda/
├── rust/              ⭐ núcleo nativo (Rust): 36 SFX/ambientes + 2 músicas + cena espacial, WAV/MP3, CLI, servidor, ABI C
│   ├── README.md          como compilar, CLI, servidor HTTP, ABI em C, tempos medidos
│   ├── src/               dsp, rng, texture (micro-grãos/estéreo coerente), spatial (HRTF binaural), synth, sfx, amb (presets texturizados), instruments, music, scene (cena binaural), mix, lib, main
│   ├── vst3-onda/         plugin VST3 (fonte, CMake, README, pré-compilado Linux)
│   ├── vendor/lame/       libmp3lame.a estática (-fPIC) para MP3 nativo
│   └── scripts/get-lame.sh
├── js/                ⭐ ONDA3D — JS que recebe os buffers e prende sons a objetos 3D (HRTF)
│   ├── onda-binaural.js   HRTF própria (mesma matemática do Rust): ITD, ILD, sombra, pinna, solo, ar
│   ├── onda-3d.js         (módulo ESM / CommonJS / global; zero dependências)
│   └── README.md          API completa + receitas (three.js, Babylon, engine própria)
├── web/               demo da integração (radar 3D + objetos + som preso)
│   ├── index.html         usa onda-3d.js + sons locais (sounds/*.mp3) + servidor Rust
│   ├── onda-3d-demo-standalone.html   arquivo único (JS + sons embutidos, roda offline)
│   ├── cena-praia-noite.html          mapa da cena: traçado do caminho + fontes sonoras + player
│   ├── cena-praia-noite-standalone.html  a mesma cena em arquivo único (áudio embutido, offline)
│   └── sounds/            laser, door-creak, beach, fire em MP3 (gerados pelo Rust)
├── out/rust/          39 áudios do motor nativo (36 presets + 2 músicas + cena de 96 s), WAV 48 kHz + MP3 256/320 kbps
├── src/, src/music/, demo/, cli/, examples.mjs, build/   versão web anterior (Web Audio + esbuild)
└── README-web.md      documentação da forma como o projeto começou (Web Audio, para referência)
```

## O que usar, em 4 linhas

```bash
# 1) núcleo nativo (precisa só de Rust; MP3 opcional via scripts/get-lame.sh)
cd rust && cargo build --release
./target/release/onda render beach --out praia.wav --mp3 --bitrate 320     # WAV + MP3 em ~0,8 s
./target/release/onda render chrome-dawn --out chrome.wav --mp3 --bitrate 320  # música 126 s em 8 s

# 2) servidor para o JS / outra engine pedir os sons
./target/release/onda serve --port 8765

# 3) na sua engine: som preso a um objeto (ver js/README.md)
#    sp.attach(mesh, 'laser', { loop: true, gain: 0.8, radius: 12 });
```

## Motor de síntese (Rust)

- **Camadas** (tudo por código): osciladores PolyBLEP (serra/quadrada), seno com tabela, ruído branco/rosa/marrom,
  biquads (LP/HP/BP/notch/shelves/peak), envelopes ADSR/perc, FM, glide, vibrato, trêmulo, stick-slip, síntese
  modal/por modos, Karplus-Strong, membranas, grãos.
- **Textura (v2.2)** — `rust/src/texture.rs`: o que separa "sintetizador" de "matéria".
  `grain_cloud`/`surface_grains` (milhares de micro-grãos com pitch, pan, jitter e cauda próprios —
  areia, brita, folhas, gotas); `flap_env`/`snap_mono` (envelopes assimétricos com quique, sem reta de ADSR);
  `st_noise` (ruído estéreo por envelope com correlação L/R **controlada** — sempre > 0, sem inversão de fase)
  e `widen` (alarga sem cancelar em mono). Cada som é a soma de camadas com textura própria, cada uma dessas
  camadas é um grão ou um ruído modelado — nunca um único oscilador filtrado.
- **Espaço (v2.2 — binaural de verdade)** — `rust/src/spatial.rs`: HRTF construída em código (cabeça esférica
  de Woodworth, `a = 0,0875 m`): **ITD** por linha de atraso com interpolação fracionária, **ILD** pela lei do
  seno com piso de difração, **sombra da cabeça** (passa-baixa por orelha), **notch de pinna** 3,5–8 kHz que
  sobe com a elevação e muda entre frente e trás (é o que dá "em cima/embaixo" e "frente/trás"), **reflexão
  do solo** por imagem espelhada (atraso real em ms), **absorção do ar** (o agudo fecha com a distância),
  **oclusão** (barreira abafa) e leito ambiente decorrelacionado. Um `Voice` por fonte; parâmetros suavizados
  por bloco (sem zipper) e sem alocação no laço de amostras.
- **Master**: teto de RMS → EQ de "ar" → compressor → limitador → fade → normalização (pico ≤ 0,89).
- **Reverb**: convolução FFT particionada (IR sintética por parâmetros), normalizada para energia unitária,
  com envio por fonte — em cena aberta o envio é ~0; só a caverna tem cauda (2,1 s, escura).
- **Determinístico**: mesma `seed` → mesmo som. `--seed` permite variações infinitas de um mesmo preset.
  PRNG de 128 bits (sfc32) com scramble por fluxo — cada camada tem a sua própria semente derivada.
- **Sem Web Audio**: render em 48 kHz estéreo em C/Rust; `chrome-dawn` 126 s em ~8 s (2 vCPU), `beach` 18 s em ~1,5 s,
  cena binaural de 96 s em ~5,8 s.

Presets (36): `beach night rain waterfall fire wind-gust wave-break foam-hiss bird-call gull-cry drip
droplet bubbles splash door-creak door-slam door-knock hinge-creak wood-thud metal-click robot laser
explosion punch glass-shatter bell metal-chain footstep ui-click` + os de cena:
`bushes` (matos ao vento), `bush-pass` (passada no mato), `leaves-walk` (caminhar em folhas),
`crowd-chatter` (vozes murmurando), `cave-drips` (goteiras ecoando), `cave-ambience` (ar de caverna),
`bats` (morcegos).
Músicas: `aurora` (86 s), `chrome-dawn` (126 s) — bateria, baixo, piano, pads, cordas, leads, sinos.
Cena composta: `beach-night-cave` (96 s) — praia à noite → mato → caverna, mixada **binaural** (HRTF por fonte,
ouvinte andando e girando, passos no chão, reverb único que abre na caverna).

### Presets que passaram a ser "orquestrados" em v2.2

`beach fire night bushes leaves-walk bush-pass rain waterfall wind-gust footstep punch door-knock
glass-shatter` saem de `rust/src/amb.rs`, cada um como soma explícita de camadas. Exemplos:

- **praia** = leito de mar rosa/grave (estéreo coerente) + 3 ondas independentes (envelope de `flap_env`
  em subida/descarga + espuma em duas densidades de grão + "vazante" de hiss 5–11 kHz) + 3 bandas de vento
  com varredura e respiração + gaivotas distantes (passa-baixa + reverb, posições diferentes).
- **chuva** = leito (rosa + branco filtrado) + ~200 grãos/s de gotas distribuídas em 4 superfícies
  (poça, telhado, folha, chão), cada uma com sua faixa de pitch, comprimento e pan + gotas grandes isoladas.
- **fogueira** = corpo grave (ruído castanho com envelope irregular) + estalos (ráfagas de 2 a 9 `click_mono`
  em cluster, com pitch e espaçamento aleatórios) + crepitação fina contínua + sopro de lenha.
- **vento** = 3 bandas com envelope de rajada (sobe, assenta, sobe) + assobio nas quinas (banda estreita
  com Q alto) + grãos de poeira/folha seca carregados pela rajada.
- **porta (batida)** = corpo grave do batente + estalo do madeirame + ressonâncias modais da folha +
  grãos de tinta/tábua + reverberação curta do vão.
- **vidro** = rajada de fragmentos (grãos 2–8,6 kHz com corpo modal curto, pan e pitch sorteados) +
  estalo inicial + chocalho de cacos caindo (segunda nuvem com envelope de decaimento) + "tilintar" no chão.

Cada um tem a sua alternativa antiga preservada: `ONDA_TEXTURE=0` antes de chamar `onda render` faz o
mesmo id cair no preset de 2.0 (útil para A/B).

```bash
./target/release/onda scene --out cena.wav --mp3 --bitrate 256   # 96 s binaural em ~5,8 s
./target/release/onda scene --meta --meta-out cena.scene.json    # percurso, fontes (x,y,z), zonas, passos
```

## Integração com a sua engine (JS)

`js/onda-3d.js` recebe os buffers do Rust (por HTTP, arquivo local, `AudioBuffer` ou URL) e, com
`js/onda-binaural.js` ao lado no `<script>`, monta a HRTF por conta própria (mesma do Rust):

- posiciona cada som com **HRTF** (360°, profundidade, binaural), atenuação por distância, absorção do ar;
- **dois modos de espacialização** (opção `mode`):
  - `'binaural'` (novo, padrão na demo) — usa `js/onda-binaural.js`, que constrói a **mesma HRTF do Rust**
    (ITD fracionário, ILD, sombra, notch de pinna, solo, ar, oclusão) numa HRIR de ~4 ms e a aplica por
    `ConvolverNode`; troca a HRIR quando a direção muda ≈8° (no máximo 12×/s). Não depende do
    `PannerNode`/`panningModel` de nenhum navegador — soa igual em Chrome, Firefox, Safari e mobile;
  - `'hrtf'` — o `PannerNode` nativo do navegador (comportamento antigo, mantido por compatibilidade).
- **herda posição e rotação do objeto** a cada frame (`attach(mesh, 'laser', ...)`), inclusive offset local
  que gira junto (motor no capô, alarme na caixa…);
- aceita câmera do three.js / Babylon / `{position, yaw, pitch}` como ouvinte;
- expõe `ONDA3D.readPosition()` e `ONDA3D.readListener()` para a matemática 3D funcionar também com mixers nativos;
- `autoUpdate: false` + `sp.update(dt)` para usar o loop da sua engine (não cria rAF duplicado).

Veja `js/README.md` (tabela completa de opções) e `web/index.html` (demo com radar, 3+ objetos, 60 fps).

## Plugin VST3 (Windows / Linux / macOS)

`rust/vst3-onda/` — "ONDA Ambient": gerador de camas sonoras (0 entradas, 2 saídas) com 12 parâmetros
automatizáveis (Som, Semente, Duração, Afinação, Ganho, Pan, Reverb, Brilho, Grave, Crossfade, Mix,
Bypass). A nova cama é renderizada numa thread à parte e entra com crossfade de igual potência — não
trava o áudio. Fonte + `CMakeLists.txt` prontos; instruções de build para Windows em `rust/vst3-onda/README.md`.
Validado no **vstvalidator oficial da Steinberg: 47/47 testes**. Binário Linux já compilado em
`rust/vst3-onda/prebuilt/linux-x86_64/ONDAAmbient.vst3`.

## Saídas renderizadas

- `out/rust/*.wav` + `*.mp3` — 36 presets + 2 músicas + a cena `beach-night-cave` (48 kHz, WAV 16-bit; MP3 256/320 kbps).
  Re-renderizados em v2.2 (textura + binaural). `web/sounds/*.mp3` são cópias dos presets usados na demo.
- `out/rust/beach-night-cave.scene.json` — metadados da cena (percurso, fontes com `x,y,z`, `ground`,
  `earHeight`, zonas, passos, `caveOpen`).

## Cena: praia à noite → mato → caverna

`web/cena-praia-noite.html` (ou a versão de arquivo único, que roda offline) mostra:

- **o traçado do caminho percorrido** — o rastro acende conforme o tempo passa (mais forte onde o
  ouvinte está), com pegadas nos passos, percurso futuro pontilhado, marcos e zonas (Praia à noite /
  Matos — trilha / Caverna);
- **as fontes de som** — 7 fontes fixas (ondas, grilos, fogueira, vozes, matos, caverna, morcegos) com
  halo de audição, distância em metros, lado (esq/dir/centro) e nível em dB atualizados em tempo real,
  mais um medidor por fonte na barra lateral;
- **o ouvinte** — seta com cone de escuta; clique no mapa move o ouvinte (as distâncias/pans recalculam
  na hora), roda do mouse dá zoom, espaço toca/pausa, setas navegam ±2 s, botões levam direto a cada trecho;
- **o player** da trilha renderizada pelo Rust (`out/rust/beach-night-cave.mp3`). A matemática do mapa é a
  mesma do mixer em `rust/src/scene.rs` (mesma interpolação do percurso, mesmo modelo de distância/pan).

### Como a trilha é mixada (v2.2 — binaural, sem reverb exagerado)

As 7 fontes entram como **stems secos**: cada preset é renderizado com `dry_only` (sem o reverb embutido),
nivelado por `flatten_level` e em loop com crossfade de emenda. A mixagem roda em blocos de 50 ms e, por
bloco, cada fonte passa por um `spatial::Voice` — ou seja, pelo mesmo modelo de cabeça/orelhas descrito
acima: distância (lei inversa com `refDistance`/`rolloff` próprios), ITD/ILD, sombra, pinna, absorção do ar,
reflexão do solo (com a `ground` de cada fonte) e oclusão (as fontes da caverna vazam filtradas e fracas
ao ar livre). O ouvinte anda pelo percurso a 1,6 m de altura e **gira** olhando para onde caminha
(`yaw = atan2(dx, dz)`): o azimute de cada fonte muda a cada bloco, então o campo sonoro gira de verdade.
Os passos (23–74 s, a cada 0,56 s) são vozes binaural próprias, nos pés, alternando ±0,16 m do eixo, com
jitter de ganho/pitch. Um **único** reverb, de 2,1 s e escuro, entra por um envio que cresce apenas ao
entrar na caverna (`open = smoothstep(62, 90, t)`): ~0,04 na praia/mato, ~1,5 no fundo da caverna.
`ONDA_WET=0` renderiza a cena sem reverb, para comparação A/B.

Medições da cena (48 kHz, 96 s): pico 0,890 · RMS −23,1 dB · correlação L/R 0,39 (o campo é decorrelacionado
onde deve ser) · por trecho, ITD medido por cross-correlação de −0,65 ms (mar à esquerda) a ±0,06 ms (dentro
da caverna) e L−R de +5,1 dB (praia) a −0,6 dB (mato). Render: 5,8 s.

**Bug corrigido:** a IR de `make_ir` era normalizada por energia *média* (RMS 0,16), o que dava ganho de
convolução de ~34× — o wet dominava o dry em todos os presets. Agora a IR é normalizada para energia
*unitária* (`sqrt(Σ(l²+r²)) = 1`): o ganho em regime é 0 dB e `reverb_amount` é a razão wet/dry de
verdade. O wet também passou a ser escalado pelo RMS do dry (o envio de cada preset não decide mais a
quantidade ouvida), o teto de RMS do preset é aplicado só no dry (a cauda longa da caverna sobrevive) e
`cave_drip` manda a cauda modal para o envio — 2–4 s de eco por gota.
- `out/` e `out/examples/` — renders da versão web anterior, mantidos para comparação.
- Comandos: `onda render <id> --out x.wav --mp3 [--bitrate 320]` e `onda serve` (HTTP) para o JS.

## Versão web anterior (Web Audio)

O projeto começou 100 % no navegador (Web Audio API + esbuild). Esse código continua aqui
(`src/`, `src/music/`, `demo/onda-standalone.html`, `demo/index.html`, `cli/*.mjs`, `examples.mjs`) e a
documentação está em `README-web.md`. O núcleo nativo substitui a renderização; a API de presets e a
organização em "partes" foram preservadas.

## Testes e verificação

```bash
cd rust && cargo test --release          # convolução FFT vs ingênua + benchmarks
./target/release/onda render <id> --no-normalize --json   # pico cru / NaN (robustez)
ONDA_TEXTURE=0 ./target/release/onda render beach --out old.wav    # A/B: preset 2.0 (sem textura)
ONDA_WET=0     ./target/release/onda scene --out dry.wav           # A/B: cena sem reverb
vstvalidator rust/vst3-onda/prebuilt/linux-x86_64/ONDAAmbient.vst3   # 47/47
# cena: abra web/cena-praia-noite.html (com servidor local) ou web/cena-praia-noite-standalone.html (offline)
# demo 3D: abra web/onda-3d-demo-standalone.html (offline) ou web/index.html com `onda serve` rodando
```

### Medições da v2.2 (o que mudou de facto)

Métricas por preset (RMS em dB, "textura" = desvio-padrão do envelope rápido 2 ms, correlação L/R):

| preset | RMS antes → depois | textura antes → depois | corr L/R antes → depois |
|--------|--------------------|------------------------|--------------------------|
| `beach` | −18,1 → −21,2 | 2,16 → 2,49 | 0,65 → 0,69 |
| `fire` | −23,5 → −18,8 | 3,57 → 2,98 | 0,65 → 0,82 |
| `night` | −16,6 → −23,4 | 2,82 → 3,07 | 0,68 → 0,74 |
| `bushes` | −19,4 → −21,5 | 2,40 → 2,77 | 0,66 → 0,67 |
| `rain` | −17,5 → −16,7 | 2,05 → 1,93 | 0,60 → 0,81 |
| `waterfall` | −16,0 → −17,5 | 1,63 → 2,83 | 0,59 → 0,80 |
| `wind-gust` | −15,7 → −24,8 | 2,63 → 3,41 | 0,79 → 0,63 |
| `leaves-walk` | — | 16,2 (passos em folhas) | 0,83 |
| `glass-shatter` | −15,7 → −22,5 | 5,77 → 8,12 (mais grão) | 0,73 → 0,64 |

Correlação L/R subiu para 0,60–0,85 na maioria (antes havia inversão de fase: `wind-gust` tinha **−0,46**
e `bushes` 0,10; agora 0,63 e 0,67) — ou seja, o estéreo é largo mas **nunca cancela em mono**.

HRTF do JS (medida no Node, 48 kHz): az 90° → ITD 0,646 ms e L−R 6,5 dB; 45° → 0,375 ms / 5,7 dB;
0° → 0 / 0 dB; 180° → 0 ms (ITD volta a zero atrás, como na vida real) com o notch de pinna mais agudo.

