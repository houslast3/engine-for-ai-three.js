---
name: nexo-robo
description: Robô de testes do Nexo — joga o jogo sozinho para verificar se dá para zerar no tempo estimado, se todas as áreas, recursos e chefes são alcançáveis, brechas no mapa, erros, interface clicável e multijogador. Use antes de dizer que um jogo está pronto.
---

# Robô de testes

```js
const r = await game.robo();                    // completo
const r = await game.robo({ jogar: false });    // só o mapa (rápido)
console.log(r.texto); r.ok; r.nota; r.problemas; r.avisos;
```

Outras formas de rodar:

- **Studio:** aba **Robô de teste**, ou a ferramenta da IA `rodar_robo`;
- **URL:** `?robo` (ou `?robo=mp` com multijogador).

## O que ele faz

1. **Mapa:**
   - monta uma grade 2.5D com a física do jogo (andares, degraus, pulos e quedas);
   - calcula o que é alcançável a pé desde o início;
   - acha **brechas**: bordas de onde se cai para fora do mapa.
1.5. **Estrutura** (`rep.estrutura`, numa única varredura, sem travar o teste):
   - **escadas**: tenta subir cada desnível; se o degrau é alto demais para andar/pular, ou a escada não tem
     colisão própria (atravessa), reporta qual escada é a culpada (por nome/proximidade);
   - **portas**: tenta abrir (`onInteract`) cada porta de verdade; confere se abriu, se o colisor liberou a
     passagem e se não há objeto físico colado na abertura atrapalhando quem for entrar;
   - **paredes**: acha parede sólida entre duas áreas sem porta/abertura nas proximidades (área fica inacessível);
   - cada problema vem com **print da tela** (dataURL) tirado na hora, local, objeto e tipo — tudo numa chamada só,
     pronto para mandar para uma IA corrigir de uma vez;
   - se travar tentando chegar num alvo (escada quebrada, porta emperrada), o robô **não desiste**: anota o
     problema com print e se teletransporta para continuar escaneando o resto do mapa.
2. **Alvos:** lista e classifica as entidades.

   | classificação | o que conta |
   |---|---|
   | recurso | `Pickup` |
   | personagem | `NPC` |
   | chefe | `Health` com `max` ≥ 300, ou tag `chefe`/`boss` |
   | inimigo | `Health` + tag `inimigo` |
   | bilhete | `Note` |
   | interação | `Interactable` |
   | porta | `Door` |
   | veículo | `Vehicle` |
   | gatilho | `Trigger` com evento |
   | objetivo | `Goal` |
   | demolir | estrutura (`tower`) com `tags:["demolir"]` ou `params.demolir:true`: o robô pega as bombas antes, para a uma distância segura, mira e arremessa até desabar |

3. **Joga de verdade:**
   - anda com os controles do jogador (correndo, pulando) e abre portas;
   - coleta recursos, lê bilhetes, conversa e luta com os chefes;
   - por último, vai ao objetivo;
   - confere a **cadeia de objetivos**: se há recursos/bilhetes/personagens e o `Goal` não tem `params.requer`, avisa que dá para vencer indo direto ao fim (regra da skill nexo-jogo);
   - detecta travadas, quedas e mortes;
   - mede o tempo e compara com `meta.tempo` (minutos) da cena.
3.5. **Fotos e realismo (padrão ligado):** o robô tira fotos sozinho, em segundo plano, de objetos criados, **efeitos** (fogo, fumaça, partículas), **água/lago e poças**, além de erros, lugares e interface. Cada foto vem com lugar/posição e achados. Ele aponta automaticamente:
   - `AGUA_RETANGULAR`: água/lago com formato retangular plano (use `params.forma:"organico"`);
   - `POCA_QUADRADA`: poça/água reflexiva em forma de caixa/plano retangular (use `shape` orgânico com `F.disc` + `noise`);
   - `OBJ_SEM_GEOMETRIA`, `OBJ_OCULTO`, `OBJ_FLUTUANDO`, `OBJ_ENTERRADO`, `OBJ_DENTRO_PAREDE` etc.
   - **A IA que recebe o relatório deve olhar cada foto e julgar se o objeto/efeito/água/lago é condizente com o que foi proposto criar** (formato natural, bordas, escala, material, iluminação, sem placas quadradas) — não só os erros técnicos. O robô faz todo o trabalho e entrega relatório + fotos numa única resposta; a IA corrige tudo de uma vez.
4. **Interface:**
   - cada botão visível: coberto? sai da tela? recebe clique?
   - “Jogar” inicia o jogo? A pausa abre e fecha?
   - o HUD pedido (mira, minimapa) aparece?
5. **Erros:** exceções, erros de console, avisos da engine e FPS mínimo/médio.
6. **Multijogador** (quando a cena tem `"multiplayer"` ou você passa `multiplayer: true`):
   - abre um 2º jogador numa janela interna;
   - os dois entram na mesma sala;
   - confere se um vê o outro, a sincronização de posição e a latência. Precisa do servidor do Studio.

## Opções

| opção | o que faz |
|---|---|
| `jogar:false` | só o mapa |
| `interface:false` | pula o teste de interface |
| `multiplayer:true` | testa o multijogador |
| `velocidade:2.5` | escala de tempo do jogo durante o teste (padrão 2.5; mais rápido) |
| `rapido:true` | padrão: anda em resolução menor para ser rápido, mas renderiza as **fotos em resolução cheia** (nitidez ≥ 1,5×) e restaura no fim |
| `tempoMax:600` | segundos máximos jogando |
| `tempoLuta` | segundos máximos por chefe |
| `mostrar:false` | não mostra o relatório na tela |
| `bake:true` | luz assada (experimental): aproveita a grade navegável e calcula sol/sobra, céu, luzes, lanterna e reflexo por célula; devolve `r.bake` (`dados`, `arquivo: scripts/bake-luz.json`, `celulas`, `medias`, `leve`) para o Studio gravar no projeto (no Studio: aba Robô → “assar luz (bake)”). O jogo carrega o arquivo sozinho e, no modo leve, desliga sombras/AO em tempo real |
| `fotos:false` | desliga as fotos e a inspeção visual (padrão: **ligado** — o robô fotografa objetos, efeitos, água/poças, erros e lugares e entrega tudo para a IA revisar) |
| `larguraFoto:768` | largura das fotos em pixels (padrão 768; JPEG qualidade 0,9 — nítidas para a IA analisar) |

## Como corrigir o que ele aponta

| problema | correção |
|---|---|
| “X inalcançável” | abra caminho (porta, escada `stairs`, rampa) ou mova o objeto para uma área alcançável |
| “escada ‘X’: desnível … não deixa subir andando” | degraus altos demais para o jogador (ajuste `rise`/`steps` em `stairs()`) ou colisão da escada desalinhada com a geometria |
| “escada sem colisão própria” | a escada deixa atravessar — falta um colisor sólido nos degraus (confira `builder.js: stairs()` ou o colisor do prefab) |
| “porta não abriu…”/“colisor ainda bloqueia” | script `Door` quebrado, travada sem chave certa, ou o colisor não está sendo desativado ao abrir |
| “objeto físico na frente da porta” | mova o móvel/objeto que está colado na abertura |
| “parede sólida … sem porta/abertura” | adicione uma `Door` ali ou uma abertura (`openings`) entre as duas áreas |
| “brecha: dá para cair do mapa em (x,z)” | cerca (`fenceRect`), parede invisível (`box` com `visible:false`) ou estender o chão |
| “zerou … bem menos que o estimado” / “objetivo sem params.requer” | há atalho: o objetivo é alcançável sem passar pelas etapas. Use `Goal` com `params.requer` (itens, notas, conversas) e tranque passagens com `Door{key}` |
| `AGUA_RETANGULAR` / `POCA_QUADRADA` | lago: `water` com `params.forma:"organico"`; poça: `shape` orgânico (`F.disc(1).noise(...).mat('stone',{...})`) em vez de `box` fino |
| “não zerou” | veja onde travou (`jogo.travadas`) e se o `Goal` está acessível e funcionando |
| “botão coberto” / “não recebe clique” | ajuste o CSS / z-index do elemento citado |
| “chefe não foi derrotado” | o chefe precisa de `Health` e de levar dano de tiro (`game.shoot`) |

Meta: **nota ≥ 90**, `ok: true`, “ZEROU ✔”, sem erros de console.
