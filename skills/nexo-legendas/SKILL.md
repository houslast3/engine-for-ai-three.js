---
name: nexo-legendas
description: Falas de personagens com legendas, conversas roteirizadas, conversa ambiente entre NPCs e voz (arquivos, gerador de voz ou voz do navegador). Use para diálogos, narração e NPCs que conversam.
---

# Legendas e falas

As falas aparecem como legenda embaixo da tela, com o nome colorido por personagem. O personagem faz a animação de fala
e olha para quem ouve. Se houver voz, ela sai em 3D da boca do personagem e a legenda dura o tempo da voz.

## Conversa ambiente (NPCs falando sozinhos quando o jogador passa perto)

```json
{ "id": "ana", "type": "character", "name": "Ana", "params": {
    "chatter": [["Ana", "Viu o carro azul ontem?"], ["Beto", "Vi! Passou voando."], ["Ana", "Alguém devia avisar o prefeito."]],
    "chatterOpts": { "radius": 9, "every": [10, 18], "loop": true } } }
```

## Cena roteirizada (em script ou `build`)

```js
const ana = game.find('ana'), beto = game.find('beto');
game.fala(ana, 'Bom dia!');                                   // fila: uma depois da outra
await game.conversa([[ana, 'Oi, Beto!'], [beto, 'E aí, Ana?'], ['Narrador', 'Naquela noite, a luz se apagou.']]);
ana.fala('Achei a chave!', { voice: 'vozes/ana_chave.mp3' });
const escolha = await game.ui.say({ speaker: 'Ana', text: 'Vem comigo?', choices: [{ text: 'Sim', value: 1 }, { text: 'Não', value: 0 }] });
```

- `game.conversa` não trava o jogo e devolve uma Promise que resolve no fim.
- `NPC{lines}` (tecla E) usa a mesma voz e legenda.

## Voz: pronta para ligar um gerador

Ordem de busca da voz de cada fala:

1. `o.voice` (arquivo da fala);
2. `vozes/vozes.json` no projeto: `{ "Ana|Bom dia!": "ana_bom_dia.mp3" }` (arquivos em `vozes/`);
3. `game.vozes.provider = async (texto, { speaker, lang, entity }) => 'url.mp3' | AudioBuffer | { url, duration }`, que é onde entra o gerador de voz;
4. `game.vozes.tts = true`: voz do navegador (speechSynthesis), boa para protótipo.

## Ajustes

| configuração | o que faz |
|---|---|
| `game.legendas.on = false` | esconde as legendas |
| `game.legendas.max = 3` | número de linhas visíveis |
| `game.legendas.speed = 14` | caracteres por segundo, quando não há voz |
| `game.legendas.history` | histórico de falas |
| `game.vozes.lang = 'pt-BR'` | idioma da voz |
| `game.vozes.volume = 1` | volume da voz |

Evento `game.on('fala', ({ speaker, text }) => …)`.

## Dicas

- Falas curtas (até ~90 caracteres) por legenda. Divida textos longos em várias falas.
- Dê nomes consistentes (`"Ana"`): o arquivo `vozes.json` e as cores usam o nome.
