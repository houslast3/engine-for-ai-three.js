# Lago das Velas — Luz assada, sombras e desempenho no celular

Documento para outra IA continuar o trabalho. Data: 18/12/2026.
Aparelho de teste: Redmi 23021RAAEG (Adreno 610, 4 GB RAM, 8 núcleos, Android 15/API 35, WebView Chrome 159, WebGL2, tela 2400×1080, dpr 2,75, serial ADB `4126e057`).

---

## 0a. ATUALIZAÇÃO — sessão 3 (18/12/2026, noite): brilho preto, poças e água de verdade

**Peças que brilham ficavam PRETAS no PC** (base da chama, essência, esfera do farol). Causa: o AO (GTAO) do pós-processamento
(`render.js` → `Post.build`). Os materiais básicos/emissivos gravam normal (0,0,0,0) no G-buffer (`NOG`) e o GTAO lia isso como
geometria colada na câmera, escurecendo tudo até o preto. Correção: máscara `normalT.a > 0.5` → AO e SSR só onde há G-buffer de verdade.
Para testar, desligue o pós de vez (`game.post.ok = false`), não `post.on`.

**Água de verdade — `nexo/agua.js` (novo)**, ligado em `nexo.js` (`game.agua`), `scene.js` (terreno e água), `controllers.js` (nado),
`audio.js` (`submerso()`), `fx.js` (chuva) e `bake.js` (celular):
- `type:'water'` com `profundidade` (padrão: orgânica = 6% do menor lado). O terreno escava a bacia com o **mesmo contorno** da malha orgânica.
  Tem rampa rasa e uma borda 3 cm acima da superfície, então a linha d'água nasce da interseção com o chão, sem borda reta. O canal azul
  da cor por vértice do terreno marca o chão molhado (mais escuro e liso).
- Espuma: atributo `borda` na malha orgânica → `espumaNo()` (renda com coordenadas torcidas, faixa que "respira", fio colado na terra). Vale no PC e no celular.
- Nado: água acima de 60% da altura → sem gravidade, flutua com a cabeça fora. Espaço sobe, agachar desce; em 1ª pessoa, olhar para baixo andando mergulha.
  Braçadas fazem respingo e ondinha; debaixo d'água saem bolhas.
- Câmera submersa: neblina verde-azulada densa (`render.js` e `bake.js` respeitam `scene.userData.submerso`) e véu de cor.
  No PC há também desfoque CSS no canvas (o HUD fica nítido). Som: passa-baixa ~520 Hz com ressonância e reverb maior, mais laço `bubbles`.
  Não chove debaixo d'água, e as gotas morrem na superfície. A superfície vista de baixo é um teto ondulante (`frontFacing`), sem o reflexo de cima.
- Ondinhas: 12 anéis reaproveitados (passos na água rasa, entrar, braçadas). Somem perto da câmera.
- `project.rs`: cena com `water` grava `splash` e `bubbles` no APK.

**Poças**: antes eram disco de pedra metálica refletindo o céu noturno, por isso pretas no PC e marrons no celular. Agora:
- PC (qualidade ≥ 1): `agua.montarPocas()` detecta malhas finas e lisas no chão, e `game.reflectPuddles()` (camfx) reaproveita o
  **refletor planar do lago** quando a altura bate (ou cria um só para todas). Têm fresnel, anéis da garoa e borda que some (atributo `borda`).
  O refletor compartilhado renderiza se QUALQUER superfície dele estiver à vista (`R.hosts`).
- Celular (modo leve): `construirPoca` em `bake.js`: espelho do céu com fresnel forte, anéis, lua e lanterna, borda transparente.
  O brilho das velas vem das estrias.

**Cena lago-velas**: `profundidade: 3` no lago; postes do cais/deck alongados até o fundo novo.

**Resultados**:
- PC: essência e velas voltaram a brilhar; o robô zerou (nota 84).
- Celular: margem 50 fps, debaixo d'água 57 fps, caminho com poças 30–45 fps.

## 0. ATUALIZAÇÃO — sessão 2 (18/12/2026, tarde): sombreamento móvel

> As seções 2, 4.1 e 6–7 abaixo descrevem a sessão 1. O **lightmap aditivo no chão** e o **emissive local chapado** foram
> REMOVIDOS: deixavam o caminho bege-laranja e as poças como elipses claras ou pretas. Os números de linha da seção 4.1 não valem mais.

**Diagnóstico com medições no aparelho (via CDP):**
- Draw calls por quadro: use `game.stats().drawCalls`. O contador `renderer.info.render.calls` é acumulado e engana.
- Com o PBR, o gargalo era o shader (MeshStandard: ~21 fps). Trocando por um shader sem iluminação, subia para ~32 fps.
- Com o shader barato, o gargalo passou a ser a **CPU do `renderer.render()`**: 37 ms de 44 ms, com 424 draw calls. O three WebGPURenderer sobre WebGL2 custa caro por objeto.
- Depois do lote, o gargalo passou para as **folhas das árvores**: o recorte com `discard` sobre cartões sobrepostos custava ~15 fps.

**O que foi feito (tudo em `nexo/bake.js`, ativo só no modo leve):**
1. `montarLuzMateriais()` → **sombreamento móvel**. Cada material PBR opaco vira `MeshBasicNodeMaterial` com a luz feita à mão:
   ambiente hemisférico + luar + **luz assada das velas** + lanterna + **especular molhado** (Blinn-Phong) +
   **céu refletido** (a textura equirretangular `env.tex`, numa leitura na direção do reflexo) + brilho das luzes em superfícies lisas.
   - A) malhas estáticas densas: luz **por vértice** (`bakeLuz` = irradiância/π como o Lambert do three, `bakeDir` = direção da luz dominante, oclusão por raio).
   - B) grama, personagens, instâncias e malhas grandes com poucos vértices (piso, lajes, terreno): **mapa de mundo XZ** em half-float (luz) + mapa de direção (especular).
   - As **chamas sem luz própria** (velas do caminho, essências) viram luzes assadas (custo zero no jogo).
   - Vegetação recebe 28% da luz das velas (as copas não ficam laranjas).
   - Cor por vértice entra só no albedo (antes multiplicava o reflexo e deixava as poças pretas).
2. **Lanterna barata no shader** (cone + distância + N·L + especular, sem sombra). No modo leve o spot PBR fica desligado; antes a lanterna simplesmente não iluminava.
3. **Água própria**: ondas e garoa por normal procedural, fresnel e céu refletido. Mais **estrias de reflexo das velas** (`montarEstrias`, 1 draw call) no lago e nas poças (3 chamas mais próximas por poça).
4. **Lote estático** (`juntarEstaticos`): junta as entidades estáticas sem script por bloco de 32 m × material (455 malhas → 70). Draw calls: 424 → ~116–190.
5. **Halos em 1 malha** (`montarHalos`): quads virados para a câmera no shader. Luz "pura" (entidade `light`, ponto no ar) não ganha halo, porque virava uma bola flutuando.
6. `nexo/trees.js`: no celular (`DETAIL.geo < 1`), 35% dos cartões de folha, ~1,4× maiores. `nexo/nature.js` + `nexo.js`: `game.quality.grass` (0,4 no nível 0), lâminas mais largas, pedaços de 16 m e distância × 0,7.
7. `nexo.js`: a resolução adaptativa só desce a 0,75 se o fps cair abaixo de 22; senão o piso continua 0,85.
8. **Escolha automática por aparelho:** o modo leve só liga com qualidade 0 (`autoQuality` em `device.js` ou Opções do jogo).
   Qualidade 1–2 (PC, celular forte) mantém a luz PBR em tempo real, as sombras, o AO, o SSR e o pós; o bake só modula o ambiente por local.
   A cena pode forçar: `"bake": { "leve": true }` (sempre leve), `false` (nunca) ou `"auto"` (padrão). Grama e folhas reduzidas também seguem a qualidade.

**Resultado no Redmi (Adreno 610), APK, ~0,85–0,97 de pixelRatio:** praça 35–40 fps · lago/cais 50–57 · jardim 30–37 ·
caminho entre árvores 25–32 (a vista mais pesada). Capturas `f1..f5.jpg`, `q2.jpg` e `p5.jpg` em `C:/Users/housl/AppData/Local/Temp/nexo-celular/`.
`game.bake.resumo().luzMateriais` mostra: malhas por vértice, materiais, estrias, juntos (antes→depois), halos, chamas e ms de montagem (~3 s).

**Pendências da sessão 2:**
- A vista do caminho entre árvores ainda cai para ~25 fps com o aparelho quente; o custo é o `discard` das folhas.
  Já foram testados no aparelho, sem ganho: alpha-to-coverage e desenhar as folhas por último.
  A pré-passada de profundidade (folhas só com profundidade + cor com `depthFunc=Equal`) deu medição inconclusiva por causa do aquecimento; vale testar com o aparelho frio.
  Outra opção são impostores (billboards) para árvores a mais de 30 m.
- O carregamento ocupa a thread principal por ~3 s (montagem da luz + shaders): aparecem "audio glitch" no logcat. Dá para fatiar `montarLuzMateriais` com `await` entre malhas.
- O robô (`game.robo()`) não foi rodado nesta sessão. Rode-o antes de publicar.
- Ferramentas de teste: `deploy.sh` (compila, instala, abre e liga o CDP), `shot.sh nome "x,y,z" yaw` (teleporta, mede fps e captura), `cpu.js` (tempo de render × tick), `prof.py` (perfil de CPU), `cdpl.py` (CDP com timeout longo), todas em `C:/Users/housl/AppData/Local/Temp/nexo-celular/`.

## 1. O que foi pedido

1. O jogo precisa rodar rápido e bonito no celular (antes: 9 fps, pixelado, bordas serrilhadas).
2. O robô deve andar pelo mapa **antes do jogo** e calcular tudo por posição: sombras (sol/sobra), luz do céu, luzes estáticas (velas, braseiros), retorno da lanterna, reflexos e brilho (bloom). O resultado fica gravado em `scripts/bake-luz.json`.
3. O jogo carrega esse arquivo e, conforme a posição do personagem, aplica a luz/cor/reflexo/sombra/brilho calculados para aquele lugar. Ao mudar de posição, a mudança é **gradual** (transição suave), não um corte seco.
4. **Não apagar as luzes**: todas devem ser pré-processadas. O modo leve desliga as luzes PBR em tempo real porque a luz já está assada no arquivo (lightmap + halos + ambiente colorido + emissive local + envMap seletivo).
5. O robô também tira fotos (não a IA), em segundo plano, e entrega relatório + fotos numa única resposta. As fotos devem ser boas para análise por IA.
6. Todo jogo deve ter etapas obrigatórias em sequência (`Goal` com `params.requer`); não pode vencer sem cumprir tudo.
7. Água/lago/poças devem ter forma orgânica (poça quadrada ou lago retangular é erro).
8. Skill de som: sons suaves, mixagem, passos baixos por material, ambiente interno abafado que some ao afastar de porta/janela, explosões realistas, estéreo 3D.

---

## 2. Como funciona hoje (fluxo)

```
robô anda pelo mapa (grade navegável: class Grid em nexo/robo.js:168)
  └─ game.robo({ bake: true })  →  nexo/robo.js:658-664
       └─ computeBake(game)  →  nexo/bake.js:83
            ├─ sol/sobra: 2 raios na direção do sol
            ├─ céu: 5 raios para cima/45°
            ├─ horizonte aberto: 8 raios (reflexo do ambiente)
            ├─ luzes estáticas: distância + oclusão + cor + brilho
            ├─ lanterna: 6 raios para baixo/volta
            ├─ água por perto: reflexo mais forte
            └─ fontes de brilho (luzes + materiais emissivos) → halos
       └─ grava scripts/bake-luz.json (versão 2, 12 valores por amostra)
jogo abre (nexo/nexo.js:134-136)
  └─ game.bake.carregar()  →  nexo/bake.js:183
       └─ aplicar()  →  nexo/bake.js:195
            └─ _montar()  →  nexo/bake.js:210
                 ├─ lightmap aditivo no chão (192×192, nexo/bake.js:217)
                 ├─ halos de bloom em sprites (nexo/bake.js:257)
                 ├─ emissive local nos objetos perto de luz (nexo/bake.js:269)
                 └─ modo leve: desliga point/spot PBR, IBL global, sombras e AO;
                    envMap só em água/pedra/mármore/metal (nexo/bake.js:293)
cada quadro (nexo/nexo.js:245)
  └─ game.bake.update(rdt)  →  nexo/bake.js:340
       ├─ amostrar(posição) interpola células vizinhas em 3D (nexo/bake.js:315)
       ├─ transição gradual k=0,15 (nexo/bake.js:347)
       ├─ mapa de cor/iluminação por posição: hemi, sol/sobra, exposição, névoa (nexo/bake.js:355)
       ├─ reflexo: envMapIntensity dos materiais refletivos (nexo/bake.js:390)
       └─ lightmap e halos acompanham o local
```

Formato de cada amostra em `scripts/bake-luz.json`:
`[x, y, z, sol, ceu, luz, lanterna, reflexo, luzR, luzG, luzB, brilho]` (0..1).
`brilhos`: `[[x, y, z, r, g, b, forca, pisca]]` (pisca: 0 = fixo, 1 = vela, 2 = fogo).

Arquivo atual: `projetos/lago-velas/scripts/bake-luz.json` — 4360 células, 75 brilhos, 210 KB, gerado no aparelho em 13,9 s. Médias: sol 0,97 · céu 0,99 · luz 0,05 · lanterna 0,64 · reflexo 0,89 · brilho 0,41.

---

## 3. Diretórios

| pasta | o que é |
|---|---|
| `nexo/` (raiz) | **fonte da engine**. É aqui que se edita. `nexo/bake.js` é o módulo de luz assada. |
| `projetos/lago-velas/` | o jogo de teste: `scene.json`, `scripts/bake-luz.json`, `index.html`, `LEIA-ME.txt`. |
| `projetos/lago-velas/nexo/` | cópia da engine feita pelo export/`preparar`. **Está desatualizada** (11:16) em relação à raiz (13:55). O APK usa a raiz. |
| `projetos/lago-velas/build/` | APK gerado (`lago-velas-1.0.apk`, 13,4 MB, pacote `com.nexo.lagovelas`). |
| `studio/` | Nexo Studio em Rust: editor web, servidor, gerador de APK, robô. |
| `studio/src/apk.rs` | gera o APK Android (WebView em tela cheia, `hardwareAccelerated="true"`). |
| `studio/src/project.rs` | export do projeto, sincroniza `nexo/`, grava sons ONDA. |
| `studio/web/app.js` | painel do Studio: botão do robô, checkbox “assar luz (bake)”, grava `scripts/bake-luz.json`. |
| `studio/web/index.html` | checkbox `#roboBake` (linha 88). |
| `studio/web/ia.js` | ferramenta `rodar_robo` da IA (parâmetro `assar_luz`). |
| `skills/nexo-robo/SKILL.md` | guia do robô (bake, fotos, cadeia de objetivos). |
| `skills/nexo-som-qualidade/SKILL.md` | guia de qualidade de som. |
| `skills/nexo-jogo/SKILL.md` | estrutura da cena, missões, regras de ouro. |
| `modulos/onda/` | motor de áudio 3D em Rust (sons sintetizados). |
| `modulos/scanner/` | scanner de ambientes por foto (Python). |
| `C:/Users/housl/AppData/Local/Temp/nexo-celular/` | scripts de teste no celular (`cdp.py`, `bake_cdp.py`) e capturas de tela (fora do projeto). |

Ferramentas externas usadas no teste: `C:/Android/platform-tools/adb.exe`, SDK em `C:/Android`, JDK em `C:/Android/jdk-17.0.2`, Python 3.10 com PIL e websocket-client.

---

## 4. Código que trata de sombras/luz/reflexo para celular

### 4.1 `nexo/bake.js` (o principal)

| linhas | o que faz |
|---|---|
| 34 | `filtroLuz()` — o que bloqueia luz (paredes, árvores; ignora gatilhos, personagens, corpos dinâmicos). |
| 46 | `fontesBrilho()` — lista velas, braseiros, lanternas, materiais emissivos para os halos. |
| 83 | `computeBake()` — o robô usa a grade navegável e calcula por célula: sol, céu, luz, lanterna, reflexo, cor da luz, brilho. |
| 156 | grava cada amostra (12 valores). |
| 163 | monta `dados` versão 2 (hora, célula, opções, médias, brilhos, amostras). |
| 169 | `texturaHalo()` — textura radial suave dos halos. |
| 180 | `installBake()` — instala `game.bake` e `game.bakeLuz`. |
| 183 | `carregar()` — procura `scripts/bake-luz.json` (ou `bake` da cena; `bake:false` desliga). |
| 195 | `aplicar()` — indexa as amostras por célula; `horaOk` (linha 202) evita usar o sol se a hora do dia mudou > 1,5 h. |
| 210 | `_montar()` — monta o visual e o modo leve. |
| 217 | **lightmap**: pinta a luz local no chão (192×192, aditivo, 2 passadas de suavização, cor dessaturada, força 0,55, divisor 1,8, opacidade 0,5). |
| 257 | **halos de bloom**: sprites aditivos (sempre de frente para a câmera), 75 no lago-velas. |
| 269 | **emissive local nos objetos**: perto de luz o material ganha emissive quente (média por material compartilhado, fator 0,32; exclui vegetação; inclui personagens). |
| 293 | **modo leve**: desliga point/spot PBR, IBL global (`env._ibl = false`), sombras e AO; envMap seletivo só em `water`, `stone`, `marble` e `metalness >= 0,6`. |
| 315 | `amostrar(pos)` — interpola as células vizinhas por distância em 3D (x, y, z). |
| 340 | `update(rdt)` — roda ~12×/s (a cada 0,08 s). |
| 347 | **transição gradual**: `E[f] += (a[f] - E[f]) * 0.15` para sol, céu, luz, lanterna, reflexo, r, g, b, brilho. |
| 355 | **mapa de iluminação/cor por posição**: hemisférica (intensidade e cor), luar/sol (`kSol` com sol/sobra), exposição (`exp0 × 0,86..1,10`), névoa (cor e densidade). |
| 390 | **reflexo**: `envMapIntensity` dos materiais refletivos = `0,40 + 0,85 × E.reflexo`. |
| 402 | `resumo()` — resumo para relatório/IA. |
| 404 | `game.bakeLuz()` — atalho para calcular. |

### 4.2 `nexo/nexo.js`

| linhas | o que faz |
|---|---|
| 33 | importa `installBake`. |
| 118 | instala o bake (`installBake(this)`). |
| 134-136 | ao abrir o jogo, carrega o bake e desliga AO/sombras em tempo real se `opcoes.ao/sombras === false`. |
| 140 | pós-processamento só em quality ≥ 1 (no celular quality 0 = sem Post). |
| 223 | `resize()` — no modo leve o pixelRatio tem piso **0,85** (antes 0,72, ficava pixelado). |
| 245 | chama `bake.update(rdt)` a cada quadro. |
| 295-306 | `_hud()` — resolução adaptativa: no modo leve o piso é 0,85 e o teto 1,25; desce se fps < 27, sobe se fps > 40. |

### 4.3 `nexo/render.js`

| linhas | o que faz |
|---|---|
| 17-19 | `antialias: true` (MSAA) no WebGPU e no WebGL2/WebView — sem isso as bordas ficam serrilhadas. |
| 22 | `shadowMap` PCFSoft (desligado pelo bake leve). |
| 153-155 | `toneMappingExposure`, `environmentIntensity`; `scene.environment = this._ibl === false ? null : this.tex` (IBL global desligado no bake leve). |

### 4.4 `nexo/robo.js`

| linhas | o que faz |
|---|---|
| 84-125 | `class Fotos` — fotos em segundo plano, limites (erro 16, objeto 34, jogo 8, local 6, total 64), JPEG 0,9. |
| 106 | foto em `canvas.toDataURL('image/jpeg', 0.9)`. |
| 117-118 | foto com largura 768 px (padrão). |
| 147-154 | `class Pose` — câmera de foto (modo orbitar, mira o alvo, restaura). |
| 168 | `class Grid` — grade navegável usada pelo robô e pelo bake. |
| 466-476 | fotos de objetos/efeitos/água/poças (prioridade água/poças). |
| 503 | fotos de lugares (até 6). |
| 642-644 | aviso se o `Goal` não tem `params.requer`. |
| 658-664 | `bake`/`assarLuz`: chama `computeBake` e devolve `rep.bake` (o Studio grava o arquivo). |
| 743 | linha do relatório sobre a luz assada. |

### 4.5 `nexo/controllers.js`

| linhas | o que faz |
|---|---|
| 24-25 | lanterna do jogador (`flashlight`): spot preso à câmera, com sombra. O bake lê `player.flash` e modula a intensidade pelo retorno da lanterna (`E.lanterna`). |

### 4.6 `nexo/scene.js` e `nexo/materials.js`

| linhas | o que faz |
|---|---|
| `scene.js:69-71` | água com `forma: 'organico'` usa `organicWaterGeo` (não retangular). |
| `scene.js:77` | `organicWaterGeo()` — geometria orgânica do lago. |
| `materials.js:83` | `material()` — materiais PBR (pedra, mármore, metal, água…). |
| `materials.js:122` | emissive/emissiveIntensity dos materiais. |
| `materials.js:167` | emissiveMap (brilho de textura). |

### 4.7 Studio e APK

| arquivo:linhas | o que faz |
|---|---|
| `studio/src/apk.rs:359` | manifesto: `hardwareAccelerated="true"`, `largeHeap="true"`. |
| `studio/src/apk.rs:540-541` | WebView em tela cheia servindo `assets/www` por `https://appassets.androidplatform.net/`. |
| `studio/src/apk.rs:585-587` | `WebView.setWebContentsDebuggingEnabled(true)` (permite `chrome://inspect` e CDP). |
| `studio/src/apk.rs:620-625` | configurações do WebView (JavaScript, DOM storage, mídia sem gesto). |
| `studio/src/apk.rs:639-643` | se o WebView cair (GPU/memória), mostra o motivo em vez de tela preta. |
| `studio/src/apk.rs:318` | `build_apk()` — usa a engine da raiz `nexo/`. |
| `studio/src/project.rs:328` | `prepare()` — sincroniza `nexo/` da raiz para `projetos/<nome>/nexo/`. |
| `studio/src/project.rs:348` | `export()` — copia projeto + engine para `www/`. |
| `studio/web/app.js:278-293` | botão do robô com `bake`; `salvarBake()` grava `scripts/bake-luz.json`. |
| `studio/web/index.html:88` | checkbox “assar luz (bake)”. |
| `studio/web/ia.js:30, 137, 196-197` | ferramenta `rodar_robo` com `assar_luz`; grava o bake no projeto. |

### 4.8 Projeto `lago-velas`

| arquivo:linhas | o que faz |
|---|---|
| `scene.json:1-70` | noite 21.1, névoa, exposição 1.32, ambient 1.35, envIntensity 1.25, chuva 0.22, post bloom/ao (ssr false), player fps com lanterna (intensidade 20, distância 38, ângulo 38, cor `#ffe6b8`). |
| `scene.json` (demais) | 348 objetos: 13 luzes, 100 prefabs, 80 efeitos, 76 shapes, 38 cilindros, 28 caixas, lago orgânico, 13 poças orgânicas, 3 notas, 1 terreno, 1 personagem, 1 gatilho. |
| `scripts/bake-luz.json` | bake v2 salvo (4360 células, 75 brilhos, 210 KB). |
| `scene.json` não tem campo `bake` | o jogo procura `scripts/bake-luz.json` sozinho. |

### 4.9 Som (resumo do que foi feito)

| arquivo | o que faz |
|---|---|
| `skills/nexo-som-qualidade/SKILL.md` | guia de qualidade/mixagem/estéreo 3D. |
| `nexo/audio.js` | mixagem, limitador no master (linha 66), barramentos sfx/music/ambience, passos por material, ambiente interno abafado. |
| `nexo/som3d.js` | som 3D preso a objetos. |
| `modulos/onda/rust/src/sfx.rs` | presets de síntese dos sons. |
| `studio/src/project.rs:440` | `bake_sounds()` — grava os sons ONDA usados pelo projeto. |

---

## 5. O que deu certo

- **Bake v2 no aparelho**: 4360 células, 75 brilhos, 210 KB, 13,9 s de cálculo.
- **Desempenho no celular** (medido via CDP no WebView):
  - base com 3 point + 2 spot + IBL + quality 0: **9,2 fps**;
  - sem point/spot: 24,4 fps;
  - sem point/spot e sem IBL: 35,8 fps;
  - com envMap seletivo: ~21-22 fps;
  - 1 spot (lanterna) a pixelScale 1,0: 17,7 fps;
  - **com bake v2 (modo leve) + MSAA + pixelRatio 0,85: 35 fps** (último teste, t21-t23).
- **Transição gradual funcionando**: perto das velas o estado convergiu para luz 0,98, cor (1; 0,44; 0,12), reflexo 0,89, brilho 1, hemisférica 0,84 `#c28f75` (quente), sol 0,66, exposição 2,4. Longe fica mais escuro/azul.
- **Visual noturno correto** no menu e no jogo: árvores escuras (não mais laranjas), caminho iluminado, velas com halo, poças e lago orgânicos.
- **Fotos do robô**: 768 px, JPEG 0,9, pixelRatio cheio, pausa de FPS durante as fotos, prioridade água/poças, limites por grupo.
- **Cadeia de objetivos**: `Goal` com `params.requer` (3 essências, 3 notas, conversa com o Guardião das Velas) e aviso automático quando falta.
- **Verificações automáticas**: `AGUA_RETANGULAR`, `POCA_QUADRADA`, aviso de objetivo sem `params.requer`.
- **APK**: gerado e instalado (`com.nexo.lagovelas`), abre sozinho; DevTools remoto do WebView funciona via `adb forward` + CDP.

---

## 6. O que deu errado e como foi resolvido

| problema | causa | solução |
|---|---|---|
| Pós-processamento TSL (`Post`) travava no WebView | `GL_INVALID_OPERATION ... buffer format and fragment output variable type incompatible` no WebGL2 do WebView | manter `Post` desligado em quality 0; usar MSAA nativo (`antialias: true`) e SSAA (pixelRatio). |
| `AttributeNode: Vertex attribute "uv" not found` | `PointsMaterial.map` sem uv nos halos | halos trocados por sprites aditivos (`THREE.Sprite`). |
| Usuário reclamou “pare de remover as luzes” | a primeira versão só apagava luzes | bake v2 pré-processa todas as luzes (lightmap + halos + emissive + ambiente por posição). |
| Árvores laranjas à noite | emissive local aplicado em vegetação | excluir `leaves`, `foliage`, `bark`, `grass`, `dirt`, `sand`, `snow`, `leafCard`, `needleCard`, `fernCard` e `DoubleSide`. |
| Caminho/altar bege-laranja forte | lightmap e emissive fortes demais; exposição até 1,22 | **editado, ainda não testado**: lightmap 0,55/divisor 1,8/opacidade 0,35-0,65, cor dessaturada 25%, emissive 0,32, hemisférica 0,36, exposição teto 1,10. |
| NPC/personagem escuro | `character` estava excluído do emissive | **editado, ainda não testado**: `character` incluído no emissive (fator 0,32). |
| Poças quadradas / lago retangular | caixas e plano retangular | `forma: 'organico'` + `organicWaterGeo`; 13 poças convertidas para `shape` orgânico; verificações automáticas. |
| Objetivo vencível sem etapas | `Goal` sem `params.requer` | cadeia `requer` (itens/notas/conversas) + `bloqueado` + toast/som de erro + aviso do robô. |
| Fotos ruins para IA | resolução baixa / pixelRatio reduzido | 768 px, JPEG 0,9, PR cheio nas fotos, pausa de FPS. |
| Instalação do APK cancelada | `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user` (aparelho pediu confirmação/tela) | acordar a tela e rodar `adb install -r` (deu `Success`). |
| `cd` com espaço no caminho falhou no Git Bash | caminho com espaços | rodar sem `cd` (o terminal já está na pasta) ou usar `cwd`. |
| Mancha azul clara no céu (esquerda) | não identificada; persistiu mesmo com `scene.background = null` | **pendente** — investigar se voltar a aparecer. |

---

## 7. Estado atual e pendências

- **Fonte mais nova**: `nexo/bake.js` (13:55) tem as edições de calibração (item 6: lightmap mais suave, personagens no emissive, exposição limitada). **Essas edições ainda não foram compiladas, instaladas nem testadas.** O APK instalado no celular é de 13:49 (teste t21-t23).
- `projetos/lago-velas/nexo/` está desatualizado (11:16). Rode `./studio/target/release/nexo-studio.exe preparar projetos/lago-velas` para sincronizar (ou o `apk` já usa a raiz).
- Verificar depois do rebuild: árvores escuras, caminho não laranja demais, NPC iluminado, poças com aparência de água, fps ≥ 25.
- Testar a transição andando de verdade (joystick via `adb shell input motionevent`) entre perto e longe das velas, lendo `game.bake.estado` via CDP.
- Mancha azul no céu: investigar se reaparecer.
- Atualizar `skills/nexo-robo/SKILL.md`, `AGENTS.md` e `studio/web/ia.js` se o comportamento do bake mudar.
- Nada foi commitado no git.

---

## 8. Como testar no celular

```bash
# compilar, instalar e abrir (usa a engine da raiz nexo/)
./studio/target/release/nexo-studio.exe apk projetos/lago-velas

# se a instalação for cancelada pelo aparelho:
C:/Android/platform-tools/adb.exe -s 4126e057 shell input keyevent KEYCODE_WAKEUP
C:/Android/platform-tools/adb.exe -s 4126e057 install -r projetos/lago-velas/build/lago-velas-1.0.apk
C:/Android/platform-tools/adb.exe -s 4126e057 shell monkey -p com.nexo.lagovelas -c android.intent.category.LAUNCHER 1

# esperar ~27 s (carregamento), pegar o PID e ligar o DevTools remoto
PID=$(C:/Android/platform-tools/adb.exe -s 4126e057 shell pidof com.nexo.lagovelas | tr -d '\r')
C:/Android/platform-tools/adb.exe -s 4126e057 forward tcp:9222 localabstract:webview_devtools_remote_$PID

# avaliar JS no aparelho (script em C:/Users/housl/AppData/Local/Temp/nexo-celular/cdp.py)
timeout 20 python C:/Users/housl/AppData/Local/Temp/nexo-celular/cdp.py "(async()=>{const g=window.game; g.player.teleport([0,0.1,-1],0); await new Promise(r=>setTimeout(r,2500)); return {fps:g.fps, pr:g.renderer.getPixelRatio(), E:g.bake.estado, hemi:g.env.hemi.intensity, exp:g.renderer.toneMappingExposure}})()"

# capturar tela (2400×1080) e converter para JPG
C:/Android/platform-tools/adb.exe -s 4126e057 exec-out screencap -p > /tmp/nexo-celular/tela.png
```

- Entrar no jogo: tap em `(213, 696)` na imagem 900×405.
- Joystick: `(344, 853)` com `input motionevent DOWN/MOVE/UP`; olhar: `input swipe 1750 520 1150 560 500`.
- `g.bake.ativo = false` pausa o `update` para testes.
- `g.bake.estado` mostra os valores suavizados (luz, cor r/g/b, reflexo, brilho, sol, céu).
- Logcat: `adb -s 4126e057 logcat -d -s NexoJogo:*` (procure “Luz assada”, “jogo pronto”).
- Gerar novo bake no aparelho: `C:/Users/housl/AppData/Local/Temp/nexo-celular/bake_cdp.py` (chama `game.bakeLuz()` e copia o JSON para `projetos/lago-velas/scripts/bake-luz.json`).

---

## 9. Como regenerar o bake

- No Studio: aba Robô → marcar “assar luz (bake)” → rodar o robô. O Studio grava `scripts/bake-luz.json`.
- Pela IA: `rodar_robo` com `assar_luz: true`.
- No código: `const r = await game.robo({ bake: true })` → `r.bake.dados`; ou `await game.bakeLuz()`.
- Depois: rebuildar o APK (`nexo-studio.exe apk projetos/lago-velas`).

## 10. Como remover o bake (é modular)

Apague `nexo/bake.js` e as linhas marcadas com “bake” em:
`nexo/nexo.js` (33, 118, 134-136, 140, 223, 245, 305), `nexo/render.js` (155), `nexo/robo.js` (658-664, 743), `studio/web/app.js` (278-293), `studio/web/index.html` (88), `studio/web/ia.js` (30, 137, 196-197).
Na cena, `"bake": false` desliga sem apagar código.

## 11. Regras para a próxima IA

1. Edite a engine em `nexo/` (raiz), nunca em `projetos/lago-velas/nexo/` (cópia).
2. Não reative o `Post` TSL no WebView (quebra o WebGL2). Use MSAA + pixelRatio.
3. Não apague luzes sem pré-processar: o modo leve só desliga o cálculo em tempo real porque a luz está no `bake-luz.json`.
4. Não use `PointsMaterial.map` sem uv; use sprites para halos.
5. Não aplique emissive em vegetação.
6. Verifique no aparelho com CDP e capturas antes de dizer que ficou bom.
7. Rode `node --check nexo/bake.js` antes de buildar.
