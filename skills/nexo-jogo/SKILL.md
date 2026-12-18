---
name: nexo-jogo
description: Criar um jogo 3D completo com a engine Nexo — cena declarativa (scene.json), tipos de objeto, scripts prontos, missões, inimigos, chefes, vitória. Use sempre que for criar ou mudar um jogo Nexo.
---

# Criar um jogo Nexo

Um projeto fica em `projetos/<nome>/`:

- `index.html`: já vem pronto, não precisa mexer;
- `scene.json`: a cena;
- `scripts/*.js`: lógica própria, se precisar;
- `sons/`, `vozes/` e `scans/`: opcionais.

## Ordem de montagem (o jogador vê surgir aos poucos)

1. **Mundo:**
   - `terrain` com `flat` nas áreas construídas;
   - `environment`: hora, nuvens, neblina;
   - `post`: bloom, AO, vinheta;
   - `audio.ambience`.
2. **Estrutura:**
   - `building`, `facility`, `room`, `walls`, `road`, `fenceRect`, `water`;
   - ou `scan` de fotos (skill nexo-scanner).
3. **Detalhes:**
   - `prefab` (móveis e natureza);
   - `scatter` (florestas, pedras);
   - `grass`, `light`, `effect` (fogo, fumaça, poeira).
4. **Vida:**
   - `character` com `npc`/`ai` e `chatter`;
   - `animal`, `car` com `Vehicle`;
   - sons com `som3d`.
5. **Jogo:**
   - `quests`;
   - `Pickup` (recursos), `Door` com `key`, `NPC` com `lines`, `note`;
   - `Hazard`, inimigos, chefe;
   - `trigger` com `Goal`.
6. **Interface:**
   - `ui.menu`, `ui.intro`;
   - `ui.hud`: crosshair, health, score, minimap;
   - `meta.tempo`: minutos estimados.
7. **Teste:** `game.describe()`, o console e o robô (skill nexo-robo).

## Regra obrigatória: objetivos em sequência (desbloqueio)

Todo jogo tem etapas que o jogador deve cumprir **em ordem**: a próxima só desbloqueia quando a anterior for feita. O jogador nunca pode vencer indo direto ao objetivo final (ex.: correr até o farol/porta final).

- Use `Goal` com `params.requer` para exigir o que vem antes: itens (`Pickup`), bilhetes lidos (`note`) e conversas (`NPC`). Enquanto faltar algo, o `Goal` **não vence**: mostra o que falta (`params.bloqueado` + lista) e toca som de erro.
- Coloque também `quests` com `steps` na ordem e textos/portas que deixem claro o próximo passo.
- O robô avisa (`objetivo ... sem params.requer`) quando há recursos/bilhetes/personagens e o `Goal` não tem cadeia.

```jsonc
{ "id": "farol", "type": "trigger", "params": { "size": [3, 2, 3], "visible": false },
  "scripts": [{ "name": "Goal", "params": {
    "title": "O Lago das Velas", "message": "O farol acendeu.",
    "bloqueado": "O farol está apagado.",
    "requer": {
      "itens": ["Essência da Chuva", "Essência do Jardim", "Essência do Cais"],
      "notas": 3,
      "conversas": ["Guardião das Velas"]
    } } }] }
```

`itens` aceita lista (1 de cada) ou objeto `{ "nome": quantidade }`; `notas` é o número de bilhetes lidos; `conversas` são os nomes dos NPCs que o jogador precisa ouvir. Para etapas intermediárias, use `Door{key}`/`Pickup`/`Trigger` com condições ou scripts próprios que só liberem a próxima etapa depois da anterior.

## Objeto

```jsonc
{ "id": "porta_cozinha", "name": "Porta", "type": "box",
  "position": [x, y, z], "rotation": [0, 90, 0], "scale": 1,
  "params": { },                       // dependem do tipo (tabela no README §3)
  "material": "brick" | { "preset": "wood", "color": "#8a5a3a" },
  "collider": "auto" | "box" | "none" | "trigger",
  "physics": { "mass": 1, "breakable": true },
  "scripts": ["Rotate", { "name": "Door", "params": { "key": "chave" } }],
  "tags": ["inimigo"], "som3d": "fire", "children": [] }
```

`y` é a base do objeto (os tipos já assentam no chão). Rotação em graus.

## Tipos mais usados

| quero | tipo | params |
|---|---|---|
| chão/montanhas | `terrain` | `size`, `height`, `flat:[[x,z,r]]`, `mountains`, `water` |
| casa | `building` | `w`, `d`, `floors`, `roof:'gable'\|'hip'\|'flat'`, `material`, `color`, `door`, `windows`, `rooms` |
| prédio com salas mobiliadas | `facility` | `rooms:['classroom','office',…]`, `floors`, `corridor`, `furnish:'objects'` |
| cômodo | `room` | `w`, `d`, `height`, `doors:[{side,at,width,locked,key}]`, `windows` |
| móvel/árvore | `prefab` | `prefab:'sofa'\|'bed'\|'tree'\|'pine'\|'chest'\|'streetLamp'…` |
| floresta | `scatter` | `prefab:['tree','pine','bush']`, `count`, `area:[x0,z0,x1,z1]`, `avoid` |
| bioma inteiro (ecossistema) | `biome` | `preset:'humid'\|'autumn'\|'alien'\|'arid'`, `seed`, `trees`, `understory`, `density`, `distance` |
| pessoa | `character` | `sex`, `hair`, `outfit`, `random`, `ai:'wander'`, `lines`, `chatter` |
| bicho | `animal` | `kind:'dog'\|'horse'\|'cow'…` |
| carro | `car` | `style`, `color` + `scripts:['Vehicle']` |
| luz | `light` | `kind:'point'\|'spot'`, `color`, `intensity`, `distance`, `flicker` |
| fogo/fumaça | `effect` | `effect:'fire'\|'smoke'\|'sparks'\|'torch'\|'magic'…` |
| água | `water` | `size:[w,d]`, `forma:'organico'` (lago com contorno irregular; sem isso fica um retângulo) |
| bilhete | `note` | `title`, `text` |
| área invisível | `trigger` | `size` + `Goal`/`Hazard`/`Trigger`/`Teleport` |
| forma nova | `shape` | `code: "F.cylinder(0.3,2).taper(0.5).mat('stone')"` |
| lugar real por foto | `scan` | `src:'scans/sala.json'` |

## Scripts prontos

- **Movimento:** `Rotate{speed}`, `Bob`, `Oscillate`, `MovingPlatform{to,speed,wait}`, `PathFollow{points,speed,loop}`, `Follow`, `Orbit`, `Wander`, `Agent{mode}`.
- **Interação:**
  - `Door{angle,locked,key,auto}`;
  - `Pickup{item,score,sound,effect,heal}`;
  - `Interactable{label,message,event}`;
  - `Note{title,text}`;
  - `NPC{name,lines,choices}`;
  - `Chatter{lines,radius,every}`.
- **Regras:**
  - `Trigger{event,message,once}`;
  - `Goal{message,title,requer,bloqueado}`: vitória, **só o jogador** dispara; com `requer` só vence depois de cumprir a cadeia (itens/notas/conversas) — obrigatório em todo jogo com etapas;
  - `Hazard{damage,interval}`;
  - `Teleport{to}`;
  - `Health{max,destroyOnDeath}`;
  - `Spawner{prefab,interval,max}`.
- **Veículos:** `Vehicle{maxSpeed,accel,turn}`, `Airplane`.

**Chefe:** use `Health` com `max` ≥ 300 ou a tag `chefe`. **Inimigo:** use `Health` com a tag `inimigo`. O robô reconhece os dois assim.

## Script próprio (`scripts/Torre.js`)

```js
export default {
  params: { alcance: 15 },
  start() { this.t = 0; },
  update(dt) { this.t += dt; const p = this.game.player.position;
    if (this.t > 1 && p.distanceTo(this.object.position) < this.params.alcance) { this.t = 0;
      this.game.shoot({ from: this.object.position.clone().setY(2), to: p.clone().setY(1.2), speed: 40, gravity: 0, owner: this.entity }); } },
  onInteract(player) { this.game.toast('Torre ativada'); },
  onTrigger(other, entered) {}, onDamage(n, src) {}, onDestroy() { this.game.som3d('explosion', this.object.position); },
};
```

No `scene.json`, anexe com `"scripts": ["Torre"]` ou `[{ "name": "Torre", "params": { "alcance": 20 } }]`.

## API útil em scripts

- **Mensagens:** `game.toast(t)`, `game.objective(t)`, `game.win({title,text})`, `game.lose({...})`.
- **Missões e inventário:** `game.quests.complete('id')`, `game.inventory.has('chave')`.
- **Objetos:** `game.find('id'|'#tag')`, `game.spawn(spec)`, `e.destroy()`.
- **Movimento e tempo:** `e.motion({ y: t => Math.sin(t) })`, `e.every(2, fn)`, `game.after(3, fn)`.
- **Combate:** `game.shoot({...})`, `game.explode(pos, {radius, force, damage})`.
- **Falas e sons:** `game.fala(npc, 'texto')`, `game.conversa([...])`, `game.som3d('door-slam', pos)`.
- **Eventos com `game.on(nome, fn)`:** `pickup`, `read`, `talk`, `door`, `trigger`, `damage`, `death`, `win`, `update`.
- **Som de qualidade:** siga `skills/nexo-som-qualidade/SKILL.md` (passos baixos e por material, ambiência externa baixa, interior abafado que some longe da porta/janela, explosões realistas, estéreo 3D).
- **Luz assada (experimental):** rode o robô com `bake: true` (no Studio, “assar luz (bake)”): ele grava `scripts/bake-luz.json` com sol/sobra, céu, luzes, lanterna e reflexos por célula; o jogo carrega sozinho e, no modo leve, desliga sombras/AO em tempo real. Para remover, apague o arquivo e o módulo `nexo/bake.js`.

## Qualidade visual (para ficar bonito sem esforço)

- **Hora e luz:**
  - hora dourada (`time` 17–18.5) ou noite com luzes `flicker`;
  - `clouds` 0.3–0.6 e `fog` baixo (0.003–0.01).
- **Pós-processamento:** `post` com `{ "bloom": true, "ao": true, "vignette": 0.25 }`.
- **Variedade:** use `random` em personagens e `seed` em geradores, e evite tudo igual.
- **Paisagem:**
  - preencha o horizonte com `scatter` de árvores e `grass` perto do jogador;
  - interiores ficam melhores com `facility`/`room` + `furnish`.
- **Carros e objetos montados:** `G.car({style, color})` e as variações em `README §19`.

## Erros comuns

- Construção sem `flat` no terreno: a casa fica enterrada ou flutuando.
- `id` repetido: o editor e a recarga ao vivo confundem os objetos.
- `Goal` dentro de uma parede: o robô aponta como inalcançável.
- Muitas luzes com sombra: o FPS cai. Use poucas, ou `shadow:false`.
- Prefab inexistente: o console lista os nomes válidos. Leia o console.
