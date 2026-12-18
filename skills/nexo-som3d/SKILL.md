---
name: nexo-som3d
description: Sons 3D binaurais realistas nos jogos Nexo com o motor de áudio ONDA (Rust) — sons presos a objetos, ambientes em loop, efeitos em pontos do mundo, música. Use para dar som a qualquer coisa no jogo.
---

# Som 3D (ONDA)

A ONDA sintetiza os sons com física (nada de arquivos baixados). O Nexo os posiciona em 3D com HRTF binaural:
de fone, você ouve a direção, a distância e a altura.

> **Qualidade, mixagem e estéreo 3D:** siga também `skills/nexo-som-qualidade/SKILL.md`.
> Resumo: geração suave (sem estalos, crossfade, variação de seed/pitch); passos **baixos** e com som diferente por material
> (`footstep`, `leaves-walk`, `bush-pass`, `splash`, `wood-thud`…); ambiência de vento/ruído **bem baixa**; em ambiente interno
> o som de fundo é **abafado e grave** e o som externo some conforme se afasta da porta/janela (prenda `som3d` no vão com `radius`
> curto); explosões realistas com `explosion`/`collapse`, volume controlado e sem estourar; use `som3d` posicionado no mundo e
> reverb por ambiente.

## Uma linha

```jsonc
// scene.json: som preso ao objeto (segue ele), em loop
{ "id": "fogueira", "type": "effect", "params": { "effect": "fire" }, "som3d": { "id": "fire", "loop": true, "radius": 12 } }
{ "id": "cascata", "type": "water", "som3d": "waterfall" }              // string = loop com padrões
{ "id": "bar", "type": "building", "som3d": ["crowd-chatter", { "id": "bell", "loop": false }] }
```

```js
porta.som3d('door-creak');                         // uma vez, no objeto
game.som3d('explosion', [10, 0, 4]);               // num ponto do mundo
game.som3d('glass-shatter', entidade.object.position, { volume: 0.8, pitch: 1.1 });
const h = motor.som3d('robot', { loop: true });    // h.stop(), h.setVolume(v), h.setPitch(p), h.dispose()
game.on('door', ev => game.som3d(ev.open ? 'hinge-creak' : 'door-slam', ev.entity.object.position));
```

Opções:

| opção | o que faz |
|---|---|
| `loop` | toca em loop |
| `volume` | volume |
| `pitch` | altura do som |
| `radius` | alcance em metros (padrão 60); `refDistance` = radius/6 |
| `reverb` | 0–1 |
| `seed` | variação: o mesmo som com outra “tomada” |
| `duration` | duração em segundos |

## Catálogo (ids)

| grupo | ids |
|---|---|
| portas e madeira | `door-creak` `door-slam` `door-knock` `hinge-creak` `wood-thud` |
| impacto | `explosion` `punch` `glass-shatter` `metal-chain` `metal-click` `bell` |
| água | `splash` `drip` `droplet` `bubbles` `waterfall` `rain` `beach` `wave-break` `foam-hiss` |
| natureza | `fire` `night` `wind-gust` `bird-call` `gull-cry` `bushes` `bush-pass` `leaves-walk` `cave-drips` `cave-ambience` `bats` |
| gente e máquinas | `footstep` `crowd-chatter` `robot` `laser` `ui-click` |

Use `/onda/presets` no Studio para a lista com nomes e durações.

## Um motor de som só: tudo passa pela ONDA

Os sons "da engine" também são ONDA. `game.audio.play(nome)` e `game.audio.ambience(nome)` tocam o som físico do ONDA; o
sintetizador WebAudio simples só entra se não houver ONDA nenhuma (último recurso):

| nome da engine (`game.audio.play`) | som ONDA |
|---|---|
| `step` `jump` `land` | `footstep` (4 tomadas sorteadas + variação de pitch) |
| `click` `hover` | `ui-click` |
| `hit` `hurt` | `punch` |
| `door` / `doorClose` / `knock` | `door-creak` / `door-slam` / `door-knock` |
| `thud` `wood` `break` | `wood-thud` |
| `metal` · `glass` · `splash` · `ding` · `laser` · `explosion` | `metal-click` · `glass-shatter` · `splash` · `bell` · `laser` · `explosion` |
| ambientes `wind` `rain` `night` `ocean` `fire` `city` `cave` `forest` `waterfall` | `wind-gust` `rain` `night` `beach` `fire` `crowd-chatter` `cave-ambience` `bushes` `waterfall` (laço com crossfade) |

Também vale o id ONDA direto: `game.audio.play('door-knock')`, `game.audio.ambience('waterfall')`, `"audio": { "ambience": ["night"] }`.
Sons de interface tipo moeda/power-up (`coin` `pickup` `powerup` `success` `error` `beep` `pop`) continuam sintetizados de propósito.
Passe `{ synth: true }` para forçar o sintetizador e `{ exact: true }` para tocar sem variação de pitch.

## De onde vem o som

1. `sons/<id>.wav` (e as tomadas `sons/<id>~2.wav`…) listados em `sons/sons.json`.
   **O Studio grava sozinho** ao gerar o APK, o projeto iOS e o `export`: ele varre `scene.json` + `scripts/` atrás de ids ONDA
   e de nomes da engine (`'rain'`, `'step'`…) e soma os sons que toda partida usa (passos, cliques, portas, golpes). No APK
   não existe Studio, então **só tocam os sons gravados**. Se o script monta o nome em tempo de execução (`'pas'+'sos'`),
   escreva o id por extenso em algum lugar do código ou grave pelo botão **Gravar sons no projeto** (aba Sons 3D).
2. O Nexo Studio aberto sintetiza na hora (`/onda/render?id=fire&seed=3&duration=4`).
3. Sem os dois, o som procedural parecido da engine (`game.audio`, sintetizador simples) e um aviso no console.

Para conferir: `game.audio.onda.buf` (o que carregou) e o log do APK (`adb logcat -s NexoJogo`).

## Dicas

- Mixagem: passos 0.22–0.38 (correndo até 0.55), ambiência externa 0.15–0.30, interna 0.10–0.22, explosões 0.85–0.95. Detalhes em `skills/nexo-som-qualidade/SKILL.md`.
- Todo ambiente precisa de 1–3 camadas. Exemplos:
  - floresta: `night` + `bird-call` em pontos + `leaves-walk`;
  - caverna: `cave-ambience` + `cave-drips` + `bats`;
  - praia: `beach` + `gull-cry`.
- Use loops presos a objetos (fogo, rio, máquina) em vez de ambiente global: o jogador ouve se aproximar.
- Para eventos curtos (porta, tiro, quebra), use `game.som3d(id, posição)` no evento.
- Para variar sons repetidos (passos, golpes), use `{ seed: Math.random()*1000|0 }`.
