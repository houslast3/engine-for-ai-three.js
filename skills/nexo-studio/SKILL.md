---
name: nexo-studio
description: Trabalhar dentro do Nexo Studio (editor web servido pelo executável Rust) — ferramentas da IA, edição ao vivo da cena, captura de tela, console, robô, scanner e sons. Use quando estiver conversando pelo painel IA do Studio.
---

# Nexo Studio

O usuário vê três coisas ao mesmo tempo:

- o jogo rodando (centro);
- a lista de objetos (esquerda);
- o inspetor (direita).

Cada arquivo que você grava aparece **na hora** no jogo:

- `scene.json` atualiza só o que mudou, sem recarregar;
- `.js` e `.html` recarregam a página mantendo a câmera.

## Ferramentas

| ferramenta | uso |
|---|---|
| `editar_cena` | **principal**: adicionar, alterar e remover objetos e mudar a configuração da cena. Use várias chamadas pequenas para o usuário ver o jogo nascer. |
| `escrever_arquivo` | scripts (`scripts/Nome.js`), `index.html`, ou o `scene.json` inteiro de uma vez |
| `ler_arquivo` | arquivos do projeto, ou docs e fontes da engine com caminho absoluto (`/README.md`, `/skills/...`, `/nexo/scene.js`, `/exemplos/06-mundo.html`) |
| `listar_arquivos` | o que existe no projeto |
| `ver_tela` | imagem do jogo + `game.describe()`. Confira o visual depois de mudanças grandes. |
| `ler_console` | erros e avisos (a engine sugere nomes válidos) |
| `executar_js` | inspecionar ou testar no jogo rodando: `return game.find('porta').object.position` |
| `rodar_robo` | teste completo de jogabilidade (skill nexo-robo) |
| `escanear_fotos` | fotos anexadas → ambiente 3D (skill nexo-scanner) |

## editar_cena

```json
{ "operacoes": [
  { "op": "cena", "campos": { "environment": { "time": 18 }, "meta": { "tempo": 8 } } },
  { "op": "adicionar", "objeto": { "id": "casa", "type": "building", "position": [0, 0, -8], "params": { "w": 10, "d": 8 } } },
  { "op": "adicionar", "dentro": "casa", "objeto": { "id": "lampada", "type": "light", "position": [0, 2.5, 0] } },
  { "op": "alterar", "id": "casa", "campos": { "params": { "roof": "hip" } } },
  { "op": "remover", "id": "cubo_teste" }
] }
```

Regras de `editar_cena`:

- `alterar` mescla os campos e também mescla `params`. Para apagar um campo, mande `null`.
- `dentro` põe o objeto como filho de outro (a posição fica relativa ao pai).
- Cada chamada devolve os erros do console. Se houver, corrija antes de seguir.

## Fluxo recomendado

1. `ler_arquivo scene.json` (e `/skills/nexo-jogo/SKILL.md` se ainda não leu).
2. Planeje em 1–3 frases para o usuário.
3. Monte em etapas com `editar_cena`: mundo → estrutura → detalhes → vida → jogo → interface.
4. `ver_tela`, olhe a imagem e ajuste: escala, posições, luz, espaços vazios.
5. `rodar_robo` e corrija cada problema apontado (inalcançável, brecha, botão coberto, erro de console).
6. Resuma o que fez e como jogar.

## Limites

- Só dá para gravar dentro da pasta do projeto aberto. Os exemplos (`/exemplos/*.html`) são só leitura.
- Projeto novo: o usuário clica em **Novo**.
- Posições mexidas pelo usuário com o gizmo vão direto para o `scene.json`. Releia antes de sobrescrever o arquivo inteiro.
