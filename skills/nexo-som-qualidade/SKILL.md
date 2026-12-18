---
name: nexo-som-qualidade
description: Qualidade, mixagem e estéreo 3D do som nos jogos Nexo (ONDA) — geração suave, volumes equilibrados, passos baixos e realistas por material, ambiência externa baixa e interna abafada que some longe da porta/janela, explosões realistas e uso correto do som 3D binaural. Use sempre que criar ou ajustar som de um jogo.
---

# Som de qualidade, mixagem e estéreo 3D

Esta skill define o padrão de som dos jogos Nexo. Para os ids, opções e APIs do ONDA, leia também `skills/nexo-som3d/SKILL.md`.
Regra principal: **o som deve ser suave, baixo e natural**. Nada de estalo, nada de volume alto competindo entre si, nada de loop repetitivo óbvio.

## 1. Geração suave (sem estalos)

- Todo som começa e termina em silêncio (ataque e cauda suaves). Nada de corte seco.
- Loops: sempre com **crossfade** nas emendas (o ONDA já faz isso em `game.audio.ambience`). Em `som3d` em loop, use o mesmo id com `seed` diferente para variar.
- Repetição: alterne `seed` e varie `pitch` em ±3–8 % (`{ seed: Math.random()*1000|0 }`). O mesmo passo/tiro nunca deve soar idêntico duas vezes seguidas.
- Não sobreponha muitos sons da mesma fonte no mesmo instante (limite a 1–2 explosões/impactos simultâneos; reduza o volume quando repetir).
- Prefira sons do ONDA (`game.audio.play`, `game.som3d`, `som3d` no objeto): são sintetizados com física e têm decaimento natural. O sintetizador simples só é emergência.

## 2. Mixagem: cada camada no seu lugar

Hierarquia (do mais audível para o mais discreto): **falas/objetivo > eventos (porta, impacto, explosão) > passos > objetos próximos > ambiência/música**.

Volumes de referência (use `game.audio.setVolume('master'|'sfx'|'music'|'ambience', v)` e `{ volume }` em cada som):

| camada | volume típico | observação |
|---|---|---|
| passos | **0.22–0.38** andando, **0.40–0.55** correndo | sempre baixos; nunca acima de 0.6 |
| ambiência externa (vento, ruído) | **0.15–0.30** | bem abaixo dos passos; quase imperceptível sozinha |
| ambiência interna (ar, sala, zumbido) | **0.10–0.22** | mais baixa e abafada que a externa |
| objetos em loop (fogo, rio, máquina) | 0.35–0.65 (com `radius` curto) | some com a distância |
| portas, impactos, objetos | 0.5–0.8 | curtos, com pequeno `pitch` variável |
| explosões | 0.8–0.95 (máx. 1.0) | não estourar; sem clipping |
| interface | 0.15–0.35 | curta e discreta |
| fala/voz | 0.8–1.0 | nunca abafada por ambiência |
| música | 0.30–0.50 | fundo, não cobre efeitos |

- Master em ~0.75–0.85. Se o jogo tem muitos sons ao mesmo tempo, baixe a ambiência e os passos antes de baixar o master.
- Deixe o `sfx` em 1 e ajuste cada som pelo `volume` individual.
- Sons 2D (interface, avisos) não competem com sons 3D do mundo.

## 3. Ambiência externa

- Vento e ruído de fundo **baixos e suaves**: `wind-gust`, `night`, `bushes`, `rain` em volume 0.15–0.30. Comece a ambiência com fade (o ONDA já faz crossfade), nunca de repente.
- 1–3 camadas no máximo (`audio.ambience`), por exemplo floresta = `night` + `bird-call` em pontos + `bushes` baixo.
- Ambiências contínuas presas a regiões/objetos (rio, cachoeira, fogueira) usam `som3d` em loop com `radius` realista (fogo 8–14 m, rio 15–30 m) em vez de volume global.

## 4. Ambientes internos: abafado, grave e sumindo longe da porta/janela

Dentro de casa, corredor, porão ou sala:

- O som de fundo fica **abafado e grave** (sem agudos de vento/pássaro), em volume baixo (0.10–0.22) e com **mais reverb** (sala fechada): `cave-ambience`, `night` bem baixo ou zumbido grave.
- O som externo (vento, chuva, rua) **só vaza pela porta ou janela**: prenda um `som3d` em loop de `wind-gust`/`rain`/`bushes` no vão da porta/janela com `radius` curto (5–10 m) e volume baixo. Assim ele **diminui e some conforme o jogador se afasta da abertura**.
- Quanto mais fundo o cômodo (longe de aberturas), mais abafado e silencioso deve ficar.
- Em ambientes internos use `reverb` maior nos eventos (0.25–0.45) e nos externos bem menor (0.10–0.20).
- Meta de engine (quando existir suporte automático): filtro passa-baixa (abafado) automático em área interna e atenuação pela distância até a porta/janela. Enquanto isso, monte com camadas e `som3d` nos vãos, como acima.

## 5. Passos: cada material tem o seu som (e todos são baixos)

O passo é o som mais repetitivo do jogo: tem que ser **curto, seco, variado e baixo**. Nunca use um volume único alto para tudo. Troque o id/afinação/volume conforme o piso:

| piso | id ONDA | volume | pitch | observação |
|---|---|---|---|---|
| terra / grama | `footstep` | 0.22–0.32 | 0.95–1.05 | passo macio |
| madeira / piso | `footstep` | 0.20–0.28 | 1.08–1.18 | ou `wood-thud` bem baixo (0.10–0.15) como reforço |
| pedra / concreto / asfalto | `footstep` | 0.22–0.30 | 0.90–1.00 | mais seco |
| areia / neve | `footstep` | 0.12–0.20 | 0.78–0.88 | abafado |
| folhas secas | `leaves-walk` | 0.16–0.24 | 0.95–1.05 | só em áreas de folhas |
| mato / arbusto | `bush-pass` | 0.18–0.26 | 0.95–1.05 | ao atravessar vegetação |
| água rasa / poça | `splash` | 0.20–0.30 | 1.05–1.15 | curto, sem exagero |
| metal / grade | `metal-click` | 0.10–0.16 | 0.80–0.90 | bem curto e discreto |
| escada / degrau | `footstep` | 0.24–0.32 | 0.95–1.05 | + `wood-thud` baixo em escada de madeira |

- Andando: volume base × 0.6; correndo: volume base (nunca o dobro).
- Adicione pequena variação aleatória de `pitch` e `seed` para não parecer metrônomo.
- Para pisos especiais, marque o objeto/área com uma tag (ex.: `tags: ["piso:folhas"]`, `tags: ["piso:agua"]`) e dispare o id certo por script (`game.audio.play(id, { volume })`) ou configure o material do chão. Evite tocar dois sons de passo ao mesmo tempo em volume alto: se o passo padrão da engine já tocar, complemente com volume baixo.

## 6. Explosões realistas

- Use o `explosion` do ONDA (tem grave, estalo e cauda) em volume 0.85–0.95; para desabamentos use `collapse` (0.8–0.95).
- Reverb médio (0.20–0.35 ao ar livre, 0.35–0.50 em ambiente fechado/túnel). Varie `seed` a cada explosão.
- Explosão realista não é só um "puff": tem ataque rápido (estalo), corpo grave e cauda longa com detritos. Combine `explosion` + `glass-shatter` (janelas) ou `wood-thud`/`metal-chain` (entulho) em volume menor, espaçados.
- Não deixe o som clipar: nunca empilhe 3+ explosões no mesmo ponto/quadro; reduza o volume das repetições próximas. A distância e o ar (lowpass do ONDA) já abafam naturalmente.
- Explosão perto do jogador: som cheio + shake; longe: só o grave distante (o 3D do ONDA cuida disso com `radius` maior, ex. 60–120 m).

## 7. Estéreo e som 3D (binaural)

- Use `som3d` preso a objetos e pontos do mundo para tudo que tem posição. O ouvinte é a câmera e a direção sai em estéreo real (HRTF binaural) de fone.
- `radius` realista define o alcance: passo/objeto pequeno 8–20 m, porta/voz 15–30 m, máquina/fogueira 10–20 m, explosão 60–120 m, ambiência de região 30–80 m. Fora do `radius`, silêncio.
- `reverb` por fonte: externo 0.10–0.20; sala 0.25–0.40; corredor/porão 0.35–0.50; caverna 0.50–0.70.
- Ambiência global e música ficam no centro/estéreo discreto; eventos e objetos ficam posicionados no mundo. Não jogue tudo no centro nem duplique som igual nos dois canais.
- Em loops presos a objetos móveis (carro, elevador, inseto), deixe o som preso ao objeto para o estéreo acompanhar o movimento.
- Sons de interface e avisos não são posicionais; mantenha-os baixos e curtos.

## 8. Quantidade e desempenho

- No máximo 2–3 camadas de ambiência global e poucos loops simultâneos (≤ 12 perto do jogador).
- Reutilize ids e tomadas; evite `som3d` em cada objeto decorativo.
- Dispare sons curtos só quando o evento acontecer (porta, impacto, coleta), não a cada quadro.

## 9. Checklist rápido de escuta

- [ ] Passos baixos, variados e diferentes em cada material?
- [ ] Ambiência externa quase imperceptível, sem vento agressivo?
- [ ] Interior abafado/grave, e o som externo some ao se afastar da porta/janela?
- [ ] Explosão com peso, cauda e sem estourar?
- [ ] Nada de estalo ou emenda audível em loop?
- [ ] Dá para dizer de que lado vem cada som no fone (estéreo 3D correto)?
- [ ] Diálogo e eventos importantes ficam acima da ambiência e dos passos?
