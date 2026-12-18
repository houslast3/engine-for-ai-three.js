# AGENTS.md — como uma IA cria jogos com a engine Nexo

Leia este arquivo inteiro antes de criar ou editar um jogo. Depois, leia a skill da tarefa em `skills/<nome>/SKILL.md`.
O manual completo (todos os tipos, parâmetros e APIs) está em `README.md`. Os fontes ficam em `nexo/*.js`.

## O que é

Nexo é uma engine 3D em JavaScript (Three.js r180, WebGPU com recuo para WebGL2). Um jogo é uma **cena declarativa**
(`scene.json`) com poucos scripts. A engine monta a arquitetura, os personagens, a física, os sons, a interface e os efeitos.
Com poucas linhas de JSON o jogo já sai bonito: céu físico, sombras, AO, bloom, materiais PBR e personagens animados.

Você não precisa escrever shaders, modelar em 3D nem baixar arquivos. Use os tipos e os prefabs prontos.

## Pastas

```
nexo/          a engine (não edite para fazer um jogo)
projetos/<nome>/   um jogo: index.html + scene.json + scripts/*.js + sons/ + vozes/ + scans/
exemplos/      jogos de exemplo (01-casa … 06-mundo) — leia para copiar padrões
skills/        guias curtos por assunto (comece por nexo-jogo)
modulos/onda   motor de áudio 3D em Rust (sons sintetizados)
modulos/scanner  scanner de ambientes por foto (Python)
studio/        Nexo Studio: o executável Rust + o editor web
```

## Mapa dos fontes (para mexer na engine sem ler tudo)

Leia só o arquivo do assunto. Todos começam com um comentário que resume a API.

| quero mexer em… | arquivo |
|---|---|
| inicialização do jogo, `Nexo.create`, carregamento, laço | `nexo/nexo.js` |
| renderer WebGPU/WebGL2, céu/IBL, sol, sombras, pós | `nexo/render.js` |
| entidades, scripts prontos, missões, inventário | `nexo/game.js` · formato da cena: `nexo/scene.js` |
| jogador e câmeras (fps/third/top/orbit/fly) | `nexo/controllers.js` |
| **pessoas** (esqueleto, corpo, rosto, cabelo, barba, roupas, animação) | `nexo/character.js` |
| **som**: efeitos/ambientes/música (`game.audio`) → ONDA | `nexo/audio.js` · som 3D preso a objetos: `nexo/som3d.js` |
| **luz/reflexos assados** (experimental): o robô calcula sombras, ambiente, luzes, lanterna e reflexo por célula e grava `scripts/bake-luz.json`; o jogo aplica barato e liga modo leve (celular: **sombreamento móvel** — materiais viram shader leve com luz assada por vértice/mapa, especular molhado, céu refletido, água com estrias das velas, lanterna no shader, lote estático e halos em 1 draw call; ver `README-BAKE-CELULAR.md` §0) | `nexo/bake.js` |
| **água**: bacia funda no terreno, nado, visão/som debaixo d'água, espuma da margem, ondinhas, poças que refletem o mundo | `nexo/agua.js` (+ refletor compartilhado em `camfx.js`) |
| materiais e texturas procedurais | `nexo/materials.js`, `nexo/textures.js` |
| prédios/salas/paredes · prédios prontos · prefabs · geradores (carro, arma, bicho) | `builder.js` · `complex.js` · `props.js` · `generators.js` |
| modelagem por código (Forja) · geometria base | `forge.js` · `geometry.js` |
| veículos com peças · dirigir/voar/pegar objetos | `vehicles.js` · `drive.js` |
| física · dinâmica em uma linha · fratura · amassar | `physics.js` · `dynamics.js` · `volume.js` · `deform.js` |
| partículas/clima · tremor/flash/câmera lenta · tecido · grama · árvores | `fx.js` · `camfx.js` · `cloth.js` · `nature.js` · `trees.js` |
| **biomas** (vegetação procedural otimizada: floresta/outono/alien/árido, tipo `biome` na cena) | `biome.js` · dados vendorizados em `vendor/bioma/` (biblioteca BIOMA, só a parte de geração — não editar) |
| interface (menu, HUD, carregamento) · falas/legendas | `ui.js` · `legendas.js` |
| sensores/celular · rede/multijogador · robô de testes · scanner · Studio ao vivo | `device.js` · `net.js` · `robo.js` · `scan.js` · `live.js` |
| **APK Android / iOS** (Java do WebView, manifesto, ícone, sons gravados) | `studio/src/apk.rs` |
| export, descobrir e gravar sons ONDA do projeto (`used_sounds`, `bake_sounds`) | `studio/src/project.rs` |
| servidor do Studio e APIs (`/onda/render`, `/api/sons/assar`…) | `studio/src/server.rs` · CLI: `studio/src/main.rs` |
| editor web · painel de IA | `studio/web/app.js` · `studio/web/ia.js` |
| presets de som ONDA (síntese em Rust) | `modulos/onda/rust/src/sfx.rs` (lista em `lib.rs` → `presets()`) |

Compilar o Studio: `cd studio && cargo build --release`. APK pela linha de comando: `studio\target\release\nexo-studio.exe apk projetos/<nome>`.

## Skills

| skill | quando usar |
|---|---|
| `skills/nexo-jogo` | **sempre**: estrutura da cena, tipos, scripts, missões, receita de jogo completo |
| `skills/nexo-studio` | você está dentro do Nexo Studio (ferramentas `editar_cena`, `ver_tela`, `rodar_robo`…) |
| `skills/nexo-som3d` | sons 3D binaurais (ONDA): ambiente, portas, passos, explosões |
| `skills/nexo-som-qualidade` | qualidade, mixagem e estéreo 3D do som: geração suave, passos baixos por material, ambiência interna abafada, explosões realistas |
| `skills/nexo-legendas` | falas de personagens, conversas, legendas e voz |
| `skills/nexo-scanner` | recriar um lugar real a partir de fotos |
| `skills/nexo-robo` | testar se o jogo pode ser zerado, achar brechas e testar a interface e o multijogador |

## Regras de ouro

1. **Cena primeiro.** Tudo que der para declarar vai no `scene.json`. Use código (`scripts/Nome.js`) só para lógica própria.
2. **Todo objeto tem `id` único** (o editor e a recarga ao vivo dependem disso). Unidades em metros, Y para cima, rotação em graus.
3. **Use o que existe.** Para construções use `building`, `facility`, `room` e `walls`. Para móveis e natureza use `prefab`, `scatter` e `grass`.
   Para pessoas use `character`, para bichos `animal` e para veículos `car`. Para formas novas use `shape` com a Forja (`F.*`).
4. **Chão sob construções:** o `terrain` precisa de `flat: [[x, z, raio]]` onde houver casas, senão elas ficam no morro.
5. **Jogo de verdade** tem:
   - começo: `ui.menu` e `ui.intro`;
   - objetivo: `quests` e `game.objective`;
   - progresso: `Pickup`, `Door` com chave, `NPC` e notas;
   - perigo: `Hazard`, inimigos ou um chefe com `Health`;
   - fim: um `trigger` com `Goal` com `params.requer` (itens, notas, conversas): as etapas são obrigatórias e em sequência — a próxima só desbloqueia depois da anterior, e o jogador nunca vence indo direto ao final.
   Declare também `meta.tempo` com a duração estimada em minutos.
6. **Som em tudo que vive:**
   - sons 3D com o campo `som3d` (fogo, água, máquinas, multidão);
   - ambiente com `audio.ambience`;
   - eventos com `game.som3d(id, posição)`.
7. **Falas com legenda:** use `chatter` nos NPCs, ou `game.fala` / `game.conversa` em cenas roteirizadas.
8. **Desempenho:** mire em até 800 draw calls. Prefira `scatter`, `grass` e `instances`. Use poucas luzes com sombra.
9. **Confira sempre:**
   - `game.describe()` e o console (avisos listam os nomes válidos);
   - por fim, **rode o robô** (`game.robo()` ou `?robo` na URL) e corrija o que ele apontar.
10. **Não invente APIs.** Na dúvida, abra o `README.md` ou o fonte em `nexo/`.

## Cena mínima (scene.json)

```json
{
  "title": "Meu Jogo", "subtitle": "Encontre a chave e fuja da casa.",
  "meta": { "tempo": 6 },
  "environment": { "time": 18.5, "clouds": 0.4 },
  "post": { "bloom": true, "ao": true },
  "player": { "mode": "third", "position": [0, 0, 8] },
  "ui": { "menu": true, "intro": "A porta está trancada…", "hud": { "crosshair": true, "minimap": true } },
  "audio": { "ambience": ["wind"] },
  "quests": [{ "id": "fuga", "title": "Fuja da casa", "steps": ["Ache a chave", "Abra a porta"] }],
  "objects": [
    { "id": "chao", "type": "terrain", "params": { "size": 160, "height": 3, "flat": [[0, 0, 25]] } },
    { "id": "casa", "type": "building", "position": [0, 0, -6], "params": { "w": 9, "d": 7, "roof": "gable", "door": true } },
    { "id": "chave", "type": "prefab", "position": [2, 0.9, -6], "params": { "prefab": "chest" },
      "scripts": [{ "name": "Pickup", "params": { "item": "chave", "sound": "pickup" } }] },
    { "id": "ana", "type": "character", "name": "Ana", "position": [3, 0, 4],
      "params": { "sex": "f", "hair": { "style": "long" }, "lines": ["A chave está no baú."],
                  "chatter": [["Ana", "Ouviu esse barulho?"]] } },
    { "id": "fogueira", "type": "effect", "position": [-4, 0, 4], "params": { "effect": "fire" },
      "som3d": { "id": "fire", "loop": true, "radius": 12 } },
    { "id": "saida", "type": "trigger", "position": [0, 1, 20], "params": { "size": [6, 3, 2] },
      "scripts": [{ "name": "Goal", "params": { "message": "Você fugiu!" } }] }
  ]
}
```

## Abrir e testar

- **Nexo Studio** (recomendado): dois cliques em `Nexo Studio.bat`. Ele abre o editor no navegador: projeto, jogo ao vivo, inspetor, IA, robô, scanner e sons.
- Sem compilar nada: `abrir-exemplos.bat` (servidor Node/Python simples, só para jogar os exemplos).
- URL do jogo:
  - `?studio` liga o vínculo com o editor;
  - `?robo` roda o robô;
  - `?gpu=webgl` força WebGL2.
