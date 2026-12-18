---
name: nexo-scanner
description: Recriar um ambiente real a partir de fotos com o scanner PRISMA (modulos/scanner) — piso, paredes, portas, janelas e móveis com medidas reais — e transformar em cena Nexo editável. Use quando o usuário enviar fotos de um lugar.
---

# Scanner de ambientes por foto

O scanner analisa 1 ou mais fotos do mesmo lugar e gera um `scene_ir.json` em metros. Ele traz:

- o piso, com tamanho e material;
- o teto;
- as paredes, com portas e janelas;
- cada objeto, com rótulo, posição, tamanho, rotação, cor, material e sub-peças;
- a luz principal estimada.

## Pelo Nexo Studio

- **Aba Scanner de fotos:** arraste as fotos, clique em **Escanear**, depois em **Adicionar à cena**.
- **IA:** o usuário anexa as fotos (📎) e você chama `escanear_fotos { nome: "sala" }`. O scan é gravado em `scans/sala.json`. Depois:

```json
{ "op": "adicionar", "objeto": { "id": "scan_sala", "type": "scan", "position": [0, 0, 0], "params": { "src": "scans/sala.json" } } }
```

Qualidade:

- `fast`: ~2 s, padrão;
- `balanced` e `ultra`: mais objetos e mais precisão, mas mais lentos. Se falharem, o servidor cai para `fast`.

## Em código

```js
const ir = await game.scan.photo(arquivos, { mode: 'fast' });   // precisa do Studio aberto
game.scan.load(ir, { at: [0, 0, 0] });                          // cria cômodo + móveis
const objetos = game.scan.toScene(ir, { at: [5, 0, 0] });       // só a lista para o scene.json
```

O cômodo vira `scanRoom` (piso, paredes e teto com colisão por peça). Cada móvel vira `scanObject`, que pode ser movido, girado, apagado ou trocado por um `prefab` melhor.

## Como a IA deve usar o resultado

1. **Medidas são verdade.** Não mude o tamanho do cômodo nem a posição das paredes sem motivo.
2. **Complete o que a foto não mostra:**
   - a parede atrás da câmera;
   - o lado oculto dos móveis;
   - a iluminação: `light` nas lâmpadas detectadas e `environment.time` coerente com a janela.
3. **Troque peças pobres por prefabs** quando o rótulo bater (`sofa`, `bed`, `tv`, `plant`). Copie `position`, `rotation` e a escala aproximada.
4. **Transforme em jogo:**
   - recursos escondidos nos móveis (`Pickup`);
   - uma porta detectada vira `Door` com chave;
   - `note` na mesa;
   - `trigger` com `Goal` na saída;
   - som 3D coerente: `night` na janela, `hinge-creak` nas portas.
5. Rode o robô: ele confirma se dá para andar pelo cômodo (móveis bloqueando a passagem viram aviso).
