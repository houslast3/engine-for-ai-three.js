# Nexo — engine 3D para IA criar jogos completos com poucas linhas(baixe o ZIP pode estar faltando arquivos github esta dando erro)

https://drive.google.com/file/d/1GKMo_RjmtXGiXpqbTGAYSgSJPA-VsEck/view?usp=sharing

Nexo é uma engine 3D de navegador (Three.js r180, WebGPU com alternativa WebGL2) pensada para que **uma IA escreva um jogo
profissional inteiro** — mapa, arquitetura, personagens, roupas, veículos, animais, física, efeitos, sons, lógica e história —
em **JSON** e/ou **poucas linhas de JavaScript**. O **Nexo Editor** (Rust) abre o mesmo projeto para ajustes com o mouse e gera
**APK Android** e **projeto iOS**.

> **Para a IA:** leia este arquivo inteiro antes de escrever código. Tudo aqui foi testado. Prefira as funções prontas
> (uma linha cada) a escrever geometria ou física na mão. A lista completa de recursos está em `RECURSOS.md`.

---

## Índice
1. [Começo rápido](#1-começo-rápido)
2. [Formato da cena (JSON)](#2-formato-da-cena-json)
3. [Tipos de objeto](#3-tipos-de-objeto)
4. [Materiais e texturas](#4-materiais-e-texturas)
5. [Forja: modelagem por script (estilo Blender)](#5-forja-modelagem-por-script-estilo-blender)
6. [Geradores prontos (carros, naves, armas, animais…)](#6-geradores-prontos)
7. [Personagens, roupas e animação](#7-personagens-roupas-e-animação)
8. [Física em uma linha](#8-física-em-uma-linha)
9. [Lógica, tempo e controles](#9-lógica-tempo-e-controles)
10. [Efeitos: partículas, fogo, água, fumaça](#10-efeitos-partículas-fogo-água-fumaça)
11. [Natureza: grama e tecido](#11-natureza-grama-e-tecido)
12. [Som](#12-som)
13. [Dispositivo e sensores](#13-dispositivo-e-sensores)
14. [Rede, multijogador, IoT e bancos de dados](#14-rede-multijogador-iot-e-bancos-de-dados)
15. [API do jogo (`game`)](#15-api-do-jogo-game)
16. [Nexo Editor](#16-nexo-editor)
17. [APK Android e iOS](#17-apk-android-e-ios)
18. [Receita: um jogo completo](#18-receita-um-jogo-completo)
19. [Mundo jogável: veículos, voo, mãos, clima, câmera, reflexos e ajustes](#19-mundo-jogável-veículos-voo-mãos-clima-câmera-reflexos-e-ajustes)
20. [Regras para a IA](#20-regras-para-a-ia)

---

## 1. Começo rápido

Abrir os exemplos: dois cliques em **`abrir-exemplos.bat`** (sobe o servidor e abre `http://127.0.0.1:8765/exemplos/`).
Abrir o editor: **`abrir-editor.bat`**.

Arquivo mínimo de jogo (`index.html` ao lado da pasta `nexo/`):

```html
<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<script type="importmap">
{ "imports": {
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.webgpu.min.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.tsl.min.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"
} }
</script></head>
<body style="margin:0;background:#000">
<script type="module">
import { Nexo, F, D, S, P, G } from './nexo/nexo.js';
window.game = await Nexo.create({
  scene: { title: 'Meu Jogo', environment: { time: 17 }, player: { mode: 'third' },
           objects: [ { type: 'terrain', params: { size: 120, flat: [[0, 0, 30]] } } ] },
  build(game) {                                   // código extra, roda antes do jogo começar
    G.car({ style: 'sport', color: '#e33' }).at(4, 0, 0).spawn({ scripts: ['Vehicle'] });
    F.cube(1).twist(90).mat('gold').at(0, 1, -3).spawn().spin([0, 90, 0]);
  },
});
</script></body></html>
```

* **Sempre** sirva por HTTP (o `.bat` faz isso). `file://` não funciona (módulos JS).
* Unidades: **metros**, Y para cima, frente do jogador = −Z. Rotações em **graus**.
* `?webgl` na URL força WebGL2; `?live` liga o vínculo com o editor.
* `scene` pode ser um objeto ou o caminho de um `scene.json`. `build(game)` é opcional.

Exemplos prontos em `exemplos/`: `01-casa`, `02-escola` (suspense), `03-moedas` (plataforma), `04-vila` (mundo aberto),
**`05-forja`** (carros dirigíveis, nave, animais, tecido, grama, xícaras que caem e quebram, bomba com onda de choque, tiros).

---

## 2. Formato da cena (JSON)

```jsonc
{
  "title": "Escola à Noite", "subtitle": "texto do menu", "seed": 1,
  "quality": "auto",                 // "auto" (lê o aparelho) ou 0 baixo | 1 médio | 2 alto
  "environment": { "time": 21.5, "clouds": 0.4, "fog": 0.01, "dayLength": 0, "latitude": 25, "stars": true,
                   "exposure": 1, "sunIntensity": 1, "ambient": 1, "envIntensity": 1, "fogColor": "#..." },
  "post": { "ao": true, "ssr": false, "bloom": true, "bloomStrength": 0.35, "bloomThreshold": 0.92, "vignette": 0.25,
            "aoIntensity": 1, "contrast": 1.04, "saturation": 1.05, "toneMapping": "aces" },
  "player": { "mode": "fps", "position": [0,0,8], "yaw": 0, "speed": 3.4, "runSpeed": 6.2, "jump": 4.8,
              "health": 100, "stamina": true, "flashlight": false, "fov": 72, "switchCamera": true,
              "character": { /* opções de personagem, ver §7 */ } },
  "ui": { "menu": true, "intro": "texto inicial", "menuCamera": { "position": [..], "target": [..] },
          "hud": { "crosshair": true, "health": false, "stamina": false, "minimap": false, "fps": false, "score": false } },
  "audio": { "ambience": ["wind"], "music": "tense" },
  "quests": [ { "id": "bilhetes", "title": "Leia os bilhetes", "steps": ["Bilhete 1", "Bilhete 2"] } ],
  "bindings": { "flashlight": ["KeyF"] },
  "nav": true,
  "objects": [ /* objetos */ ]
}
```

* `time`: 0–24 ou `dawn sunrise morning noon day afternoon golden sunset dusk evening night midnight`.
* `dayLength`: segundos reais por dia (0 = parado; 900 = dia de 15 min).
* `player.mode`: `fps`, `third`, `top`, `orbit`, `fly`, `none` (câmera por script).

### Objeto

```jsonc
{ "id": "porta1", "name": "Porta", "type": "box",
  "position": [x,y,z], "rotation": [x,y,z], "scale": 1 | [x,y,z],
  "params": { },                                   // dependem do tipo (§3)
  "material": "brick" | { "preset": "brick", "color": "#aa5533", "hue": 20 },
  "collider": "auto" | "box" | "none" | "trigger",
  "physics": { "mass": 1, "bounce": 0.3, "shape": "box"|"sphere", "breakable": true, "sound": "wood" },   // §8
  "sound": { "src": "sons/motor.mp3" | "engine", "loop": true, "start": 0, "end": 0, "volume": 1, "distance": 20, "autoplay": true },
  "scripts": [ "Vehicle", { "name": "Rotate", "params": { "speed": [0,90,0] } } ],
  "tags": ["moeda"], "children": [ ], "visible": true, "castShadow": true, "cull": 80 }
```

---

## 3. Tipos de objeto

| tipo | params principais |
|---|---|
| `empty`, `group` | agrupador (use `children`) |
| `box` `sphere` `cylinder` `cone` `capsule` `plane` `torus` | `size`, `radius`, `height` … + `material` |
| `shape` | **modelo por código da Forja**: `code: "F.cube(1).twist(90).mat('gold')"` (variáveis `F D P S G p`) |
| `car` | `style:'sedan'|'hatch'|'suv'|'sport'|'van'|'pickup'`, `color`, `rims:'spokes'|'sport'|'steel'`, `rimColor`, `glass` — use `scripts:["Vehicle"]` para dirigir |
| `bus` `truck` | `color`, `stripe`, `length` / `cargo` |
| `spaceship` | `style:'fighter'|'shuttle'|'cruiser'`, `color`, `accent`, `glow`, `seed` |
| `rifle` `pistol` | `color`, `furniture:'polymer'|'wood'|'tan'`, `scope`, `stock`, `barrel`, `mag` |
| `animal` | `kind:'dog'|'cat'|'horse'|'cow'|'pig'|'sheep'|'deer'|'bear'|'fox'|'rabbit'`, `color`, `belly`, `pattern`, `size`, `ai:false`, `speed`, `radius` |
| `bird` `fish` | voa em círculos / nada ondulando |
| `cup` `mug` `plate` `glass` `bottle` `vase` `flower` `pottedPlant` `mushroom` `cactus` `crystal` `rock` | `color`, `size`, `seed`… |
| `grass` | grama com vento: `size:[w,d]`, `density`, `height:[min,max]`, `colors`, `flowers`, `wind` (§11) |
| `cloth` | tecido: `size`, `pin:'top'|'left'|'corners'|'none'`, `drop:true` (cai sobre objetos), `color`, `wind` (§11) |
| `wall` | `from:[x,z]`, `to:[x,z]`, `height`, `thickness`, `material`, `outside`, `openings:[{type:'door'|'window'|'hole', at|t, width, height, sill}]` |
| `walls` | `path:[[x,z],...]`, `closed`, `openings:{ "<segmento>": [...] }` |
| `room` | `w`, `d`, `height`, `doors:[{side,at,width,locked,key}]`, `windows:[...]`, `floor`, `ceiling`, `light`. Lados: north=z−, south=z+, west=x−, east=x+ |
| `building` | `w`, `d`, `floors`, `floorHeight`, `material`, `color`, `windows`, `door`, `roof:'gable'|'hip'|'flat'|'shed'`, `stairs`, `rooms` |
| `facility` | prédio com corredor e **salas mobiliadas**: `rooms:[...]`, `back:[...]`, `bay`, `roomDepth`, `corridor`, `floors`, `sign`, `furnish: true|false|'objects'` (`'objects'` = cada móvel vira objeto editável). Tipos de sala: empty classroom office library bathroom storage lobby cafeteria ward lab bedroom kitchen living meeting stairs |
| `roof` `stairs` `slab` | telhado / escada / laje |
| `road` | `from:[x,z]`, `to:[x,z]`, `width`, `sidewalk`, `lines`, `crosswalk` |
| `fenceRect` | `rect:[x0,z0,x1,z1]`, `style:'picket'|'metal'|'wall'|'hedge'`, `gate` |
| `scatter` | `prefab:'tree'|[...]`, `count`, `area`/`radius`, `avoid`, `scale` |
| `biome` | vegetação procedural de um ecossistema inteiro (árvores + sub-bosque, biblioteca BIOMA): `preset:'humid'|'autumn'|'alien'|'arid'` (aliases pt-BR), `seed`, `size`, `trees` (até 400 por bloco), `understory`, `density`, `spread:'even'` (mata contínua em vez de bosques), `avoid:[[x,z,raio]]` (clareiras/trilhas sem planta), `solid` (troncos com colisor, padrão true), `viewDistance`/`understoryDistance` (recorte por planta). Floresta grande = vários blocos lado a lado |
| `prefab` | `prefab:'<nome>'` (table desk chair officeChair stool sofa armchair bed bookshelf cabinet wardrobe counter fridge stove floorLamp tableLamp ceilingLamp tv computer rug pictureFrame plant tree pine bush rock grassPatch crate barrel chest trashCan bench fence streetLamp column fireplace car sign note well) |
| `character` | §7 |
| `light` | `kind:'point'|'spot'`, `color`, `intensity`, `distance`, `angle`, `shadow`, `flicker` |
| `effect` | `effect:'<preset>'` (§10), `scale`, `rate` |
| `terrain` | `size`, `height`, `scale`, `seed`, `flat:[[x,z,raio]]`, `flatHeight` (número, ou `'auto'` = cada área plana na altura natural do lugar, sem paredões), `mountains`, `water`, `materials` |
| `water` | `size:[w,d]`, `color`, `forma:'organico'`, `profundidade` (m de bacia escavada no terreno; padrão orgânica = 6% do menor lado, retangular = 0), `margem` (m de chão molhado), `espuma:false` — objetos com física **boiam**; água funda: o jogador **nada** (espaço sobe, agachar mergulha), câmera submersa fica turva com som abafado e bolhas; margem com espuma; passos e braçadas fazem ondinhas (`nexo/agua.js`) |
| `sign` `note` | `text`, `title` (note é lido com E) |
| `trigger` | `size`, `visible` + scripts `Trigger`, `Goal`, `Hazard` |
| `spawn` | ponto de nascimento |
| `model` | `url` (glTF/GLB, com animações) |

---

## 4. Materiais e texturas

```jsonc
{ "preset": "brick", "color": "#b05a40", "roughness": 0.8, "metalness": 0, "emissive": "#000", "emissiveIntensity": 1,
  "scale": 1, "world": false, "texture": "brick" | { "name": "brick", "rows": 20, "mortar": 0.03, "seed": 3 },
  "video": "plasma",
  "animate": { "scroll": [0.2,0], "wave": 0.15, "waveSpeed": 1.5, "flow": 0.5, "glow": 3, "pulse": 2, "pulseDepth": 0.6 },
  // modificadores da textura (combine à vontade):
  "hue": 120, "saturation": 0.2, "contrast": 1.5, "brightness": 1.2, "gamma": 1.1, "invert": false, "posterize": 4,
  "texRotate": 45, "texOffset": [0.5, 0], "warp": 0.06 | { "amount": 0.06, "freq": 4 } }
```

* **Presets:** default plaster paint brick brickWhite concrete wood woodDark woodVarnish planks floorWood parquet tiles terrazzo
  marble stone cobblestone rockWall metal steel brushedSteel chrome gold copper brass iron rust diamondPlate asphalt grass dirt
  sand snow rock bark leaves foliage fabric velvet carpet leather roofTiles roofMetal ceiling plastic rubber matte ceramic paper
  glass frostedGlass ice mirror water skin hair eye emissive neon lava screen **carPaint tintGlass chromeTrim blackPlastic tire
  gunMetal polymer hull fur**.
* Texturas procedurais (cor+normal+aspereza): as mesmas dos presets. Vídeos animados: static plasma caustics scanlines fireplace.
* Novos: `Nexo.registerTexture(nome, fn, metros)`, `Nexo.registerMaterial(nome, {...})`, `Nexo.registerAnimatedTexture(nome, (ctx,w,h,t)=>{})`.

---

## 5. Forja: modelagem por script (estilo Blender)

`F` cria formas; cada método devolve a própria forma (encadeável). No fim, `.spawn()` coloca no jogo (ou `.mesh()` devolve o
`Object3D`). Tudo é feito na hora, no navegador.

```js
import { F, D, P, S } from './nexo/nexo.js';
F.cube(1, 1, 1, { bevel: 0.08 }).sub(F.cyl(0.3, 0.3, 2)).mat('wood').at(0, 0.5, 0).spawn();     // cubo chanfrado com furo
F.cyl(0.25, 0.25, 2, { hseg: 20 }).bend(90, 'y', 'x').mat('paint', { color: '#c33' }).spawn(); // cano dobrado
F.ico(0.6, 3).noise(0.12, 2).mat('rock').ground().spawn();                                      // pedra
F.text('NEXO', { size: 0.6, depth: 0.15 }).mat('neon', { color: '#3af' }).at(0, 2, 0).spawn();  // letreiro 3D
F.sphere(0.5, { seg: 48 }).live(D.wave({ amp: 0.08, freq: 6, speed: 3 })).mat('plastic').spawn(); // ondula na GPU
F.cube(0.3).radial(8, 'y', 1.2).mat('gold').spawn();                                            // 8 cópias em círculo
```

**Primitivas** `F.`: `cube(w,h,d,{bevel,seg})` `sphere(r,{seg})` `ico(r,detail)` `cyl(rTopo,rBase,h,{seg,hseg,open})` `cone(r,h)`
`pyramid(w,h)` `prism(n,r,h)` `torus(R,r,{arc})` `capsule(r,len)` `plane(w,d,{seg})` `disc(r)` `ring(r1,r2)` `tetra(r)`
`lathe([[raio,y],...],{seg})` (vasos, xícaras) `extrude(perfil2D,prof,{holes,bevel})` `sweep(perfil,caminho)` `tube(caminho,r)`
`loft([seção3D,...])` `surface(w,d,(x,z)=>y)` `sdf(campo,{res})` `text(str,{size,depth})` `join(...formas)` `fromObject(obj3D)`.

**Perfis 2D** `P.`: `rect(w,h)` `circle(r,n)` `ngon(n,r)` `star(n,r1,r2)` `round(w,h,r)` `superellipse(w,h,e)` `arc(r,a0,a1)`.

**Transformar:** `move(x,y,z)` `rot(x,y,z)` (graus) `scale(x,y,z)` `shear` `mirror('x')` `symmetry('x')` (espelha e junta)
`center()` `ground()` (apoia em y=0) `align(eixo,'min'|'max'|'center',valor)` `fit(w,h,d)`.
Colocação (não altera a malha): `at(x,y,z)` `face(graus)` `worldScale(s)` `name('nome')`.

**Juntar / repetir:** `add(...)` `array(n,[dx,dy,dz],[rx,ry,rz])` `grid(nx,nz,dx,dz)` `radial(n,eixo,raio,graus)` `along(caminho,n)`.

**Booleanas e corte:** `union(...)` `sub(...)` (vários cortadores) `intersect(...)` `slice([nx,ny,nz],d)` (mantém o lado de dentro)
`split(n,d)` → [a,b] `fracture(n)` → pedaços fechados `shards(n)` → pedaços rápidos.

**Modificadores:** `twist(graus,eixo)` `bend(graus,eixo,para)` `taper(k,eixo)` `stretch(k,eixo)` `wave(amp,freq,eixo,ao_longo)`
`noise(amp,freq,seed)` `displace((x,y,z,nx,ny,nz)=>d)` `warp((x,y,z)=>[x,y,z])` `lattice(fn)` `inflate(d)` `spherify(k)`
`subdivide(n)` `smooth(iter)` `solidify(espessura)` `decimate(célula)` `weld()` `apply(def,t)` (deformador fixo).
**Matemática composta:** modificadores podem ser multiplicados/condicionados com `D` (abaixo) e repetidos em laço:
`let s = F.cube(1,1,1,{seg:6}); for (let i=0;i<4;i++) s = s.twist(20).taper(0.95);`

**Cor e material:** `mat(preset, opções|'#cor')` (cor exata) · `color('#hex')` (tinge) · `glow('#cor', intensidade)` (brilha) ·
`paint((x,y,z)=>'#cor'|null)` (pinta por posição) · `gradient(c1,c2,'y')` · `mottle(qtd)` (manchas) · `flat()` / `smoothShade()` ·
`uv('box'|'sphere'|'cyl', escala)` · `socket(nome,[x,y,z],[dx,dy,dz])` (ponto de encaixe).

**Deformadores ao vivo na GPU** — `.live(def)` anima os vértices todo quadro sem custo de CPU. `D.`:
`wave({amp,freq,speed,axis,along})` `ripple({amp,freq,speed,center})` `pulse({amp,speed})` `noise({amp,freq,speed})`
`twist({angle,speed,oscillate})` `sway({amp,speed,height})` (plantas) `flag({amp,freq,speed,length})` `jiggle({amp,speed})`
`melt({amount,speed})` `inflate(d)`; peças: `num(v)` `time(vel)` `x()` `y()` `z()` `height(a,b)` `radial(a,b)` `offset([x,y,z])`
`along(eixo, escalar)` `when(cond, a, b)` `custom(jsFn, tslFn)`; operações: `.add .sub .mul .div .mask .mix .sin .cos .abs .gt .lt .pow`.
Ex.: `F.plane(2,1,{seg:30}).live(D.flag({amp:0.1}).mul(D.height(0,1)))` — bandeira que só balança na ponta.

**Esculpir com campos (SDF)** `S.`: `ball(c,r)` `ellipsoid(c,[rx,ry,rz])` `box(c,[w,h,d],round)` `capsule(a,b,r1,r2)` `torus(c,R,r)`
`cyl(c,r,h)` `union(...)` `smooth(k,...)` (funde macio) `sub(a,...)` `smoothSub(k,a,b)` `intersect(...)` `fn((x,y,z)=>d,min,max)`;
métodos `.color('#hex') .move() .rot() .mirror('x') .rough(amp) .inflate(d)`.
```js
F.sdf(S.smooth(0.15, S.ball([0,0.5,0],0.45).color('#e0a080'), S.capsule([0,0.5,0],[0,1.3,0],0.15).color('#4060c0'),
               S.ball([0,1.4,0],0.3).color('#e0a080'))).ground().spawn();   // boneco orgânico colorido
```

---

**Modificadores sem limite:** qualquer método vira passo de pilha e você pode registrar os seus.
```js
registerModifier('ondular', (s, amp = 0.1) => s.warp((x, y, z) => [x, y + Math.sin(z * 5) * amp, z]));   // import { registerModifier }
F.cube(1, 2, 0.4).subdivide(2).stack([['twist', 60], ['ondular', 0.08], ['noise', 0.02]]).spawn();     // pilha como dados
F.cyl(0.5, 0.5, 1.5).mod('taper', 0.4).mod(s => s.bend(30)).spawn();                                   // nome ou função
F.sphere(0.8).wireframe(0.02).mat('gold').spawn();                                                     // aramado sólido
F.cube(1).vertices(v => [v.x * (1 + 0.2 * Math.sin(v.y * 8)), v.y, v.z]);                              // por vértice (x,y,z,nx,ny,nz,u,v)
F.cube(1).geometry(g => g.rotateX(0.2));  F.sphere(1).flip();                                          // three.js direto; inverter faces
```

## 6. Geradores prontos

Uma linha = um objeto de alta qualidade com muitas opções. Todos aceitam `.at(x,y,z).face(graus).spawn({...})`.

```js
G.car({ style: 'suv', color: '#2a4a6a', rims: 'sport' }).at(0, 0, 0).spawn({ scripts: ['Vehicle'] });  // E para entrar e dirigir
G.bus({ color: '#1f6fd0' }).at(10, 0, 0).face(90).spawn();
G.truck({ color: '#c33', cargo: '#eee' }).at(20, 0, 0).spawn();
G.spaceship({ style: 'fighter', color: '#d8dde6', glow: '#59b8ff' }).at(0, 6, 0).spawn().motion({ y: t => Math.sin(t) * 0.4 });
G.rifle({ furniture: 'tan', scope: true }).at(1, 1, 0).spawn();      // fuzil peça por peça (soquetes 'mao', 'apoio', 'cano')
G.pistol().at(2, 1, 0).spawn();
G.animal('horse', { color: '#6a3e22' }).at(-5, 0, 5).spawn();         // anda sozinho, desvia de obstáculos
G.animal('cow').at(-8, 0, 6).spawn({ ai: false });                    // parado
G.bird().at(0, 8, 0).spawn(); G.fish().at(3, -0.5, 3).spawn();
G.alien({ color: '#8ad0ff', headScale: 1.5 }).at(2, 0, 2).spawn();
G.cup().at(0, 1, 0).spawn({ physics: { breakable: true, sound: 'glass' } });
G.mug(); G.plate(); G.glass(); G.bottle({ color: '#2a6a3a' }); G.vase(); G.flower(); G.pottedPlant(); G.mushroom(); G.cactus();
G.crystal({ count: 9 }); G.rock({ size: 0.8 });
```
Os geradores devolvem formas da Forja: dá para continuar editando — `G.car().scale(1.2).paint(...)`, `G.rifle().sub(...)`.

---

## 7. Personagens, roupas e animação

```jsonc
{ "type": "character", "name": "Ana", "position": [0,0,0], "params": {
    "sex": "f", "height": 1.68, "build": 0, "muscle": 0, "age": 30, "skin": "medium" | "#hex",
    "hair": { "style": "short|long|bun|ponytail|curly|buzz|bald", "color": "brown|#hex" }, "beard": "full|goatee|stubble",
    "eyes": "#5a3a1e",
    "outfit": { "shirt": "#2f5d8a", "shirtStyle": "tshirt|long|tank|none", "pants": "#222", "pantsStyle": "long|shorts|skirt", "shoes": "#111", "dress": false },
    "hat": "cap|beanie|tophat|helmet|cowboy" | { "style": "cap", "color": "#c00" }, "glasses": "round|square|sun", "backpack": true | "#cor",
    "species": "alien", "skinColor": "#7ac87a", "headScale": 1.45, "eyeScale": 1.6, "antennae": 2,
    "random": 7,                                  // aparência aleatória reprodutível
    "ai": "wander|patrol|follow|flee", "lines": ["Olá!"] } }
```

Em JS (`e.character`): `play('wave'|'sit'|'jump'|'talk'|'point'|'idle')`, `lookAt(alvo)`, `say(seg)`, `pose({ upperArm_L:[x,y,z] })`,
**`wear(forma|obj3D, osso, [x,y,z], [rx,ry,rz], escala)`** (veste/segura qualquer coisa: `ch.wear(G.rifle(), 'hand_R', [0,-0.05,0.03], [0,0,90])`),
**`clip(nome, quadros, {loop})`** + `play(nome)` — animação por quadros-chave nos ossos:
```js
ch.clip('danca', [ { t: 0, upperArm_L: [0,0,-80], upperArm_R: [0,0,80] },
                   { t: 0.5, upperArm_L: [0,0,-20], upperArm_R: [0,0,20], hips_y: -0.05 },
                   { t: 1, upperArm_L: [0,0,-80], upperArm_R: [0,0,80] } ], { loop: true }).play('danca');
```
Ossos: hips spine chest neck head, clavicle/upperArm/forearm/hand `_L/_R`, thigh/shin/foot `_L/_R`.

O rosto é esculpido numa malha só (nariz, lábios, órbitas e queixo por deformação; lábios/bochechas/olheiras por cor de vértice) e
muda com a `seed` (tamanho do nariz, largura, lábios). `bust` (0–1) molda o tronco feminino. Cabelo e barba são cascas recortadas
exatamente na linha (borda lisa). Para ver de perto: `game.camera` a ~0,7 m do rosto, `fov` 30.

---

## 8. Física em uma linha

Qualquer entidade (`e = forma.spawn()`, `game.find('Nome')`):

```js
e.physics({ mass: 1, bounce: 0.3, friction: 0.6, shape: 'box'|'sphere', velocity: [0,5,0], spin: [0,90,0],
            gravityScale: 1, drag: 0.02, buoyancy: 1, sound: 'thud',
            breakable: true | { strength: 5, pieces: 8, sound: 'glass', life: 5 },
            explodeOnHit: { radius: 6, force: 16, damage: 60 } });
e.push([0, 6, -3]);            // impulso
e.spin([0, 180, 0]);           // gira (com física: velocidade angular; sem: rotação contínua)
e.break({ force: 3 });         // quebra agora em pedaços com física (somem sozinhos)
e.damage(30);                  // dano (scripts Health/onDamage; quebráveis quebram com dano alto)
```
No JSON: `"physics": { "mass": 2, "breakable": { "strength": 8 }, "sound": "wood" }`.

**Mundo:**
```js
game.explode([x,y,z], { radius: 6, force: 14, damage: 60 });   // bola de fogo + onda de choque + empurra + quebra + treme a câmera
game.shoot({ from: [x,y,z], dir: [0,0,-1] | to: [x,y,z], speed: 80, gravity: -9.8, damage: 25, force: 4, bounce: 0,
             explode: { radius: 4 }, model: F.sphere(0.05), onHit: h => {} });   // projétil com trajetória e rastro
game.trajectory(origem, [vx,vy,vz], -9.8, 40, 0.05)            // pontos da parábola (mira)
game.field({ type: 'wind'|'attract'|'repel'|'vortex'|'gravity'|'drag', position, radius, strength, dir }) // campos de força
game.spring(a, b, { length, k, damping, rope })                // mola/corda entre corpos
game.rope([x,y,z], e, { segments: 6 })                         // corda pendurando uma entidade
game.spawner({ every: 1, max: 20, make: i => G.cup().at(0, 4, 0).spawn({ physics: { breakable: true, sound: 'glass' } }) });
game.timeScale = 0.3;                                          // câmera lenta
```
Água (`type:'water'`) faz corpos boiarem. Eventos: `hit`, `break`, `explode`.

---

## 9. Lógica, tempo e controles

**Em uma linha por objeto:**
```js
e.update((dt, t, e) => { e.object.rotation.y += dt; });          // todo quadro
e.motion({ y: t => Math.sin(t*2)*0.5, ry: t => t*45, s: t => 1 + Math.sin(t)*0.1 }); // posição/rotação/escala em função do tempo
e.path([[0,0,0],[5,0,0],[5,0,5]], 2, { loop: true, pingpong: false });
e.follow('player', { distance: 2, speed: 3 });   e.orbit([0,0,0], 4, 30);
e.every(1, e => ...);  e.after(2, e => ...);  e.lifetime(5);      // some depois de 5 s
e.drive();                                                         // entra no veículo (script Vehicle)
game.group('#inimigos').follow('player').every(3, e => game.shoot({ from: e.object.position, to: game.player.position }));
game.key('KeyB', () => ...);  game.key('fire', () => ...);  game.key('jump', fn, { hold: true });
game.on('update', ({ dt, time }) => ...);  game.after(2, fn);  game.every(1, fn);  game.tween(obj, { 'position.y': 3 }, 1.2, 'outCubic');
```

**Scripts prontos** (`scripts: [...]` no JSON): `Rotate{speed}` `Bob{height,speed}` `Oscillate{axis,distance,speed}`
`MovingPlatform{to,speed,wait}` `Door{angle,locked,key,auto}` `Pickup{item,score,sound,effect,heal}` `Interactable{label,message,event}`
`Note{title,text}` `Trigger{event,message,once}` `Goal{message}` `Hazard{damage,interval}` `Teleport{to}` `LookAt{target}`
`Flicker{mode}` `Spawner{prefab,interval,max}` `Health{max,destroyOnDeath}` `NPC{name,lines,choices}`
`Agent{mode:'wander'|'patrol'|'follow'|'flee',speed,points}` **`Vehicle{maxSpeed,accel,turn}`** **`Wander{speed,radius,fly}`**
**`Follow{target,distance}`** **`Orbit{center,radius,speed}`** **`PathFollow{points,speed,loop}`** **`Motion`** **`Fn{fn}`** **`Rig`**.

**Script próprio** (`scripts/Nome.js` no projeto ou `Nexo.script()`):
```js
Nexo.script('Torre', {
  params: { alcance: 15 },
  start() { this.every = 0; },
  update(dt) { this.every += dt; const p = this.game.player.position;
    if (this.every > 1 && p.distanceTo(this.object.position) < this.params.alcance) { this.every = 0;
      this.game.shoot({ from: this.object.position.clone().setY(2), to: p.clone().setY(1.2), speed: 40, gravity: 0, owner: this.entity }); } },
  onInteract(player) {}, onTrigger(other, entered) {}, onDamage(n, src) {}, onDestroy() {},
});
```

**Controles:** teclado/mouse (WASD, Espaço, Shift, E, F, mouse), **controle de videogame** (Gamepad API, Bluetooth/USB),
**joystick na tela** automático no celular, **celular como controle** (`game.net.controller('sala')` + abrir
`/nexo/controle.html?sala=sala` no celular). Ações: forward back left right jump run crouch use fire aim pause inventory
flashlight reload camera map slot1..5 — `bindings` no JSON troca as teclas. `game.input.held('run')`, `pressed('jump')`, `move()`.

---

## 10. Efeitos: partículas, fogo, água, fumaça

```js
game.fx.emit('fire', { position: [0,0,0], scale: 1 });            // preset contínuo (devolve emissor com .stop())
game.fx.burst('stars', [0,1,0]);                                    // explosão única
game.fx.custom({ position: [0,1,0], rate: 40, life: [0.5,1], size: [0.1, 0.3, 0], sprite: 'star',
                 colors: ['#ffffff', [3,2,0.5,1], [1,0,0.5,0]],   // várias paradas de cor (valores >1 brilham com bloom)
                 shape: 'sphere'|'box'|'cone'|'ring'|'disc'|'line', radius: 0.5, angle: 25, radial: true, speed: 3,
                 vel: [0,1,0], gravity: -2, drag: 1, wind: 1, swirl: 2, vortex: 3, attract: 1, turbulence: 2,
                 collide: true, glow: 1.5, pickColor: false, sub: { type: 'stars', count: 10 } });
```
**Presets:** fire torch candle smoke steam sparks dust magic fountain leaves explosion hit blood pickup **stars shockwave flare
fireworks confetti fireflies portal splash waterfall mist heal electric debris**. **Sprites:** soft circle star spark ring
square smoke flare. Clima: `game.setWeather({ rain: 1, snow: 0 })`. Explosões completas: `game.explode()` (§8).

---

## 11. Natureza: grama e tecido

```js
game.grass({ size: [80, 80], center: [0, 0], density: 20, height: [0.25, 0.55], colors: ['#2c5418', '#93c04c'],
             dry: 0.2, flowers: 0.02, wind: 1, avoid: true, distance: 45 });   // milhares de lâminas, vento na GPU, o jogador amassa
const t = game.cloth({ position: [0, 1.6, 0], size: [1.9, 1.3], drop: true, color: '#c8463c' }); // toalha cai e cobre a mesa
game.cloth({ position: [x, 5, z], size: [1.8, 1.1], pin: 'left', color: '#1a8a4a', wind: 2 });   // bandeira no mastro
game.cloth({ ..., attach: entidade, pin: 'top' })   // capa/cortina presa a algo que se move
t.release(); t.setWind(3); t.addSphere(entidade, 0.4);
```
Árvores/arbustos/pedras em massa: `scatter`. Terreno com montanhas e água: `terrain`. Plantas balançando: `D.sway`.
Um bioma inteiro (floresta, outono, alienígena, árido) em 1 objeto: `{ type: 'biome', params: { preset: 'humid', seed: 7, size: 120 } }` — poucos draw calls (instanciado), reassenta no `terrain` de verdade.

---

## 12. Som

```js
game.audio.play('coin');                                         // sintetizado (não precisa de arquivo)
game.audio.play('sons/porta.mp3', { position: [x,y,z], volume: 0.8 });
e.sound({ src: 'sons/motor.mp3' | 'engine', loop: true, start: 1.2, end: 4.0, volume: 1, distance: 25, rate: 1 }); // preso ao objeto
const s = game.audio.source({ src: 'ding', interval: 2 }); s.play(); s.stop();
game.audio.ambience('rain'); game.audio.music('tense');
```
Os efeitos e ambientes vêm do motor **ONDA** (som físico, `modulos/onda`): `step`→`footstep` (4 tomadas sorteadas), `click`→`ui-click`,
`hit`/`hurt`→`punch`, `door`/`doorClose`→`door-creak`/`door-slam`, `glass`, `splash`, `ding`→`bell`, `explosion`, `laser`…; ambientes
`wind rain night ocean fire city cave forest waterfall` viram laços ONDA com crossfade. Qualquer id ONDA também funciona direto
(`game.audio.play('door-knock')`). Tabela completa: `skills/nexo-som3d/SKILL.md`. O Studio grava sozinho os sons usados em `sons/`
ao gerar APK/iOS/export (no celular não há Studio para sintetizar). Só `coin pickup powerup success error beep pop shoot whoosh thunder engine`
continuam sintetizados no WebAudio. Arquivos: coloque em `sons/` no projeto. No editor, a janela
**🔊 Sons** lista todos os sons da cena, troca o arquivo, ajusta início/fim/laço/volume e toca a prévia no jogo.

---

## 13. Dispositivo e sensores

`game.device`:
```js
device.screen            // { width, height, dpr, orientation, landscape }
device.touches           // dedos na tela agora
device.motion / device.orientation / device.tilt   // acelerômetro, giroscópio, inclinação -1..1 (controle por inclinação)
device.sensor('light'|'temperature'|'pressure'|'humidity'|'proximity'|'magnetometer'|'gyroscope'|'accelerometer', v => ...)
await device.battery()   // { level, charging, temperature (no APK) }
device.vibrate([50, 30, 50]); device.keepAwake(); device.fullscreen(); device.lockOrientation('landscape');
await device.location(cb, { watch: true });   await device.camera({ facing: 'environment' }) // → { video, texture }
await device.mic(v => volume);  device.say('Olá'); device.listen(texto => ...);
device.share({ title, url }); device.copy(txt); device.notify('Título', 'texto'); device.openFile(); device.saveFile('a.json', obj); device.screenshot();
await device.ble({ name: 'ESP32', onLine: l => ... })     // Bluetooth LE serial (ESP32, HM-10) → { send(txt) }
await device.serial({ baud: 115200, onLine: l => ... })    // USB serial (Arduino/ESP) → { send(txt) }
await device.midi(msg => ...)
device.info / device.network / device.online / device.quality   // { level 0|1|2, gpu, cores, mem, mobile }
```
Qualidade automática: `quality: "auto"` (padrão) escolhe pelo hardware e a resolução se ajusta sozinha se o FPS cair.
No APK, sensores extras (temperatura, pressão, umidade, luz, proximidade, temperatura da bateria) vêm pela ponte nativa.

---

## 14. Rede, multijogador, IoT e bancos de dados

Servidor (já usado pelo `abrir-exemplos.bat`): `node ferramentas/servidor-rede.mjs [porta]` — serve o jogo, salas multijogador,
broker **MQTT** (WebSocket `/mqtt` e TCP **1883** para ESP32/Arduino), chave-valor, **SQL** e ponte **FTP**. Mostra o endereço na
rede Wi-Fi para outros aparelhos entrarem.

```js
const sala = game.net.join('sala1', { name: 'Ana' });     // mesma rede, internet ou nuvem (o servidor onde o jogo está)
sala.on('enter', p => ...); sala.on('tiro', (dados, de) => ...); sala.send('tiro', { x: 1 }); sala.set({ placar: 3 });
// os outros jogadores aparecem e se movem sozinhos (avatars:true, sync:true)
game.net.use('http://192.168.0.10:8765');                // apontar para outro servidor (LAN ou nuvem)
const m = game.net.mqtt();                               // ou game.net.mqtt('wss://broker.hivemq.com:8884/mqtt')
m.subscribe('casa/+/temperatura', (v, topico) => ...); m.publish('casa/luz', 'on', { retain: true });
await game.net.get(url); await game.net.post(url, dados); game.net.ws('wss://...').on('message', ...).send({...});
await game.net.kv.set('recorde', 120); await game.net.kv.get('recorde');
await game.net.sql('create table if not exists pts(nome text, n int)');
await game.net.sql('insert into pts values(?,?)', ['ana', 5]); const linhas = await game.net.sql('select * from pts');
// MySQL/Postgres: defina NEXO_MYSQL / NEXO_PG no servidor e use { db:'mysql' } / { db:'postgres' }
await game.net.ftp.list('/', { host, user, pass }); await game.net.ftp.put('/save.json', texto, {...});
const p2p = game.net.p2p(sala, idDoOutro); await p2p.call(); p2p.send({...});   // WebRTC direto
game.net.controller('controle');                         // celulares viram controles (nexo/controle.html)
game.save(); game.load();                                // salvamento local
```
Segurança: defina `NEXO_TOKEN` no servidor para exigir senha nas rotas de dados quando publicar na internet.

---

## 15. API do jogo (`game`)

```js
game.add.box({...}); game.add.prefab('tree', {...}); game.add.character({...}); game.add.light({...}); game.add.effect('fire', {...});
game.add.instances('rock', [{ position, rotation, scale }, ...]);
game.build.room({...}); game.build.house({...}); game.build.facility({...}); game.build.road({...}); game.build.kit(k => {...});
game.spawn(specJSON); game.wrap(object3D, { name }); game.find('id'|'Nome'|'#tag'); game.findAll('#tag'); game.destroy(q);
game.group('#tag'); game.join(a, 'soquete', b, 'soquete'); game.placeOnGround(q);
game.setTime(18.5); game.setClouds(0.8); game.setWeather({ rain: 1 }); game.cutAbove(2.2) /* ver dentro */;
game.toast('texto'); game.objective('Vá até a porta'); game.read({ title, text }); game.ui.say({ speaker, text, choices:[{text,value}] }) → Promise (escolha); game.ui.conversation([...]);
game.quests.add({...}); game.quests.complete('id'); game.inventory.add({ name, icon }); game.inventory.has('chave');
game.win({ title, text }); game.lose({...}); game.pause(); game.play();
game.raycast(origem, direção, dist); game.pick(); game.debugColliders(true);
game.player.teleport([x,y,z]); game.player.setMode('third'); game.player.damage(10); game.player.position;
game.describe(); game.stats(); game.toJSON(); game.optimize();
```
Eventos (`game.on`): ready start pause resume update read interact pickup trigger door talk talked damage death hit break
explode use load reload screen motion speech ble serial midi controller online.

---

## 16. Nexo Editor

`abrir-editor.bat` (ou `editor\target\release\nexo-editor.exe [pasta-do-projeto]`).

* **Novo projeto** (Ctrl+N): Vazio (comece do zero), Casa, Escola, Moedas, Vila.
* **Câmera:** botão direito + WASD/QE voa · **botão do meio orbita** · Shift+meio arrasta · roda aproxima · `F` foca.
* **Construir com cliques:** 🧱 Paredes (clique em cada canto; desenha linhas), 🚪 Sala, 🏠 Casa, 🏫 Prédio com salas, 🛣 Caminho,
  🌲 Pincel (espalha árvores/objetos). **Biblioteca**: móveis, pessoas, **veículos, animais, alienígena, armas, objetos gerados,
  grama, bandeira, toalha, água, caixas quebráveis, fogos, portal**… clique no item e clique no mundo.
* **Editar:** selecionar `Q`, mover `W`, girar `E`, escalar `R` (gizmo), encaixe, duplicar `Ctrl+D`, apagar `Del`, ocultar `H`.
* **✂ Corte (T):** esconde tudo acima de uma altura — tira o teto para ver e editar dentro dos cômodos (também no jogo aberto).
* **Móveis editáveis:** no Inspetor de um prédio, **🪑 Separar móveis** transforma cada mesa/cadeira/estante em objeto filho.
* **Scripts:** duplo clique num objeto abre o script dele (ou cria um); editor de código com destaque de sintaxe.
* **🔊 Sons:** todos os sons da cena, trocar arquivo, início/fim, laço, volume, alcance, ▶ ouvir no jogo.
* **▶ Jogar (F5):** abre o jogo ligado ao editor — cada mudança aparece no jogo na hora; as malhas reais voltam para o editor.
* **📱 APK / iOS:** ver §17. **Arquivo → Exportar** gera pasta para publicar em qualquer servidor.

---

## 17. APK Android e iOS

No editor: **📱 APK / iOS** → o editor encontra sozinho o SDK Android e o Java (procura em `C:\Android`,
`%LOCALAPPDATA%\Android\Sdk`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, Android Studio, `JAVA_HOME`…). Se faltar algo, há botões para
baixar (SDK de linha de comando, JDK 17, Android Studio) e para **instalar plataforma + build-tools** pelo `sdkmanager`.
Escolha nome, pacote, versão, orientação, **qualidade (automática lê RAM/núcleos do celular)**, tela sempre acesa,
câmera/microfone, GPS → **📦 Gerar APK**. Com o celular ligado por USB (depuração USB ativa) ele instala e abre sozinho.

* O APK roda **offline**: engine + three.js vão dentro; tela cheia imersiva, cabe em qualquer tela (paisagem/retrato/livre).
* Linha de comando: `studio\\target\\release\\nexo-studio.exe apk projetos/meujogo` (nome = pasta; pacote `com.nexo.<nome>`; instala se houver celular no USB).
* Os sons ONDA usados pelo jogo são gravados em `www/sons/` dentro do APK (log: `sons ONDA: …`).
* **O app nunca fica em tela preta muda:** uma camada nativa mostra "Carregando… N%" até o jogo chamar `NexoNative.ready()`; se der erro
  (script, WebView antigo sem import maps, WebView que caiu por memória/GPU, nada em 30 s) ela mostra o motivo, os erros do console,
  o modelo do aparelho e a versão do WebView. Toque para tentar de novo. No PC: `adb logcat -s NexoJogo` e `chrome://inspect`.
* GPU de celular: o céu/IBL usa textura half-float (float32 filtrada não existe em muitas Mali/Adreno e deixava tudo preto) e o WebView usa WebGL2.
* Ícone: coloque `icone.png` na pasta do projeto. APK sai em `projeto/build/`.
* **iOS:** **🍏 Gerar projeto iOS** cria `app-ios/` (XcodeGen + Swift/WKWebView, jogo offline). Num Mac: `brew install xcodegen`,
  `cd app-ios && xcodegen`, abrir no Xcode, escolher a equipe de assinatura e rodar. (Compilar para iOS exige Mac.)

---

## 18. Receita: um jogo completo

```js
import { Nexo, F, D, G } from './nexo/nexo.js';
window.game = await Nexo.create({
  scene: {
    title: 'Fazenda Invadida', subtitle: 'Proteja a fazenda dos drones até o amanhecer.',
    environment: { time: 19, dayLength: 600, clouds: 0.5 }, player: { mode: 'third', health: 100 },
    ui: { hud: { health: true, score: true, minimap: true } }, audio: { ambience: ['wind'], music: 'tense' },
    quests: [{ id: 'drones', title: 'Derrube 10 drones', steps: ['10 drones'] }],
    objects: [
      { type: 'terrain', params: { size: 200, height: 6, flat: [[0, 0, 35]] } },
      { type: 'grass', params: { size: [50, 50], density: 14, flowers: 0.01 } },
      { type: 'building', position: [0, 0, -12], params: { w: 10, d: 8, roof: 'gable', material: 'planks', color: '#8a3a2a' } },
      { type: 'fenceRect', params: { rect: [-30, -30, 30, 30], style: 'picket' } },
      { type: 'animal', position: [8, 0, 6], params: { kind: 'cow' } },
      { type: 'animal', position: [-6, 0, 8], params: { kind: 'horse' } },
      { type: 'car', name: 'Picape', position: [12, 0, -4], params: { style: 'pickup', color: '#3a5a2a' }, scripts: ['Vehicle'] },
      { type: 'scatter', params: { prefab: ['tree', 'pine', 'bush'], count: 120, area: [-95, -95, 95, 95], avoid: [[-32, -32, 32, 32]] } },
    ],
  },
  build(game) {
    game.player.character.wear(G.rifle(), 'hand_R', [0, -0.05, 0.03], [0, 0, 90], 0.9);
    let abatidos = 0;
    const drone = () => F.join(F.sphere(0.35).mat('gunMetal'), F.torus(0.5, 0.04).rot(90, 0, 0).mat('blackPlastic'), F.sphere(0.08).glow('#f33', 6).move(0, 0, 0.32));
    game.spawner({ every: 4, max: 8, make: () => {
      const a = Math.random() * Math.PI * 2;
      return drone().at(Math.cos(a) * 40, 6, Math.sin(a) * 40).spawn({ tags: ['drone'] }).follow('player', { distance: 6, speed: 2.5 })
        .motion({ y: t => Math.sin(t * 2) * 0.6 }).every(3, d => game.shoot({ from: d.object.position, to: game.player.position.clone().setY(1.2), speed: 35, gravity: 0, damage: 8, owner: d }))
        .on('hit', function () { game.explode(this.object.position.clone(), { radius: 3, force: 8, damage: 0 }); this.destroy(); if (++abatidos >= 10) game.win({ title: 'Fazenda salva!' }); game.toast(`Drones: ${abatidos}/10`); });
    } });
    game.key('fire', () => game.shoot({ from: game.camera.position, speed: 120, gravity: -1, damage: 50 }));
    game.on('death', () => game.lose({ title: 'Os drones venceram' }));
  },
});
```

---

## 19. Mundo jogável: veículos, voo, mãos, clima, câmera, reflexos e ajustes

Exemplo completo: `exemplos/06-mundo.html` (pessoas, conversa, carros, avião, voo, dominós, clima, hora do dia).

### Modelos com peças, carros e avião
```js
const carro = G.car({ style: 'sport', color: '#c21', rims: 'sport', caliper: '#f2c200' });   // sedan|hatch|suv|sport|van|pickup
carro.part('porta_fe').color('#111');                                                       // edita uma peça
carro.add('aerofolio', F.cube(1.4, 0.04, 0.25).mat('carPaint'), { at: [0, 1.05, -2] });       // acrescenta peça
const e = carro.at(0, 0, 0).face(90).spawn({ name: 'Esportivo', scripts: ['Vehicle'] });     // E entra, dirige, E sai
e.animatePart('porta_fe', { ry: -65 }, 0.6);  e.openPart('porta_fe');  e.closePart('porta_fe');
G.airplane({ color: '#fff', stripe: '#c22' }).at(60, 0, -58).spawn({ scripts: ['Airplane'] }); // W/S motor, A/D inclina, ↑↓ sobe/desce
F.model('robo').add('corpo', F.cube(1, 1.4, 0.6)).add('braco_e', F.cyl(0.1, 0.1, 0.8), { at: [0.6, 1, 0], pivot: [0.6, 1.4, 0] });
```
**Importante:** `.rot()` gira a *geometria*; `.face(graus)` gira o *objeto*. Para veículos use sempre `.face()` (a frente do
veículo é +z). Dentro do carro: **V** alterna câmera de fora/de dentro (visão do motorista), roda do mouse aproxima.

### Jogador: voar, pegar, soltar e arremessar
`game.player.toggleFly()` (ligue numa tecla: `game.key('KeyX', () => game.player.toggleFly())`) — WASD, Espaço sobe, Ctrl desce.
**E** pega o objeto com física mais próximo (≤ `game.grab.maxMass`), **E** solta, **clique** arremessa. `game.grab.held`,
`game.grab.drop()`, `game.grab.throw(força)`. Peças de dominó: `e.push([0, 0, 1], 'top')` empurra pelo topo.

### Hora do dia e clima
`game.timeOfDay('manha'|'tarde'|'por-do-sol'|'noite'|horas)` · `game.weather('limpo'|'nublado'|'chuva'|'tempestade'|'neve'|'nevasca'|'neblina'|'poeira')`
· `game.worldKeys()` liga as teclas 1–0 (manhã, tarde, pôr do sol, noite, chuva, neve, neblina, poeira, limpo, tempestade).
`game.fog({ density: 0.03, color: '#9aa4b0' })` · `game.fog(null)`.

### Efeitos de câmera, LUT e vibração
```js
game.shake(0.6, { duration: 0.5, freq: 18, roll: 2 });   // tremor (também vibra o celular/controle; vibrate:false desliga)
game.vibrate(200);  game.vibrate([100, 50, 100], { strong: 1, weak: 0.3 }); // celular, app nativo e controle (dual-rumble)
game.cam.flash('#fff', 0.3);  await game.cam.fade('black', 1);  game.cam.fade(null, 1);   // flash e fade
game.cam.letterbox(true);  game.cam.zoom(40, 0.4);  game.cam.zoom(null);                  // faixas de cinema, zoom suave
game.cam.kick(3);  game.cam.tilt(8, 0.5);  game.cam.slowmo(0.3, 2);                       // recuo, inclinação, câmera lenta
game.look('cinema');   // LUT: cinema quente frio noir sepia vintage neon noite terror sonho deserto (LOOK_NAMES)
game.look((r, g, b) => [g, r, b], 0.8);  game.look({ lut: 'minha-lut.png' });  game.look(null); // função, imagem 256×16, desliga
game.grade({ exposure: 1.1, contrast: 1.1, saturation: 0.9, temperature: 0.3, tint: 0, vignette: 0.4,
             grain: 0.3, chromatic: 0.5, lift: 0.02, gamma: 1, gain: 1, bloom: true, bloomStrength: 0.5, ao: true });
```
Partículas: `game.fx.emit('fire'|'smoke'|'sparks'|..., { position })` ou `game.fx.custom({ rate, life, size, speed, color, gravity, ... })`.

### Reflexos reais: espelho e água (inclusive do jogador em 1ª pessoa)
```js
game.mirror({ position: [0, 1.5, -3], rotation: [0, 0, 0], size: [1.6, 2.2], color: '#f4f6f8', resolution: 0.5 });
{ "type": "water", "params": { "size": [40, 40], "reflect": true, "reflectivity": 0.9, "waveDistort": 0.012 } }
```
Em 1ª pessoa o corpo do jogador fica na camada 1: a câmera não o vê, mas espelhos, água e sombras sim
(`game.tune('player', { fpsBody: false })` desliga). A água reflete por padrão quando a qualidade ≥ 1 (`reflect: false` desliga).

### Todos os parâmetros de jogabilidade editáveis: `game.config` e `game.tune`
```js
game.tune('vehicle',  { maxSpeed: 14, accel: 5, turn: 1.6, brake: 16, grip: 1, camDistance: 6, camHeight: 2.2,
                        camStiffness: 6, camLookAhead: 0.6, camFovBoost: 10, shakeOnHit: 0.5, vibrateOnHit: true, view: 'chase' });
game.tune('airplane', { thrust: 14, maxSpeed: 75, takeoff: 24, stall: 17, roll: 1.8, pitch: 1, yaw: 0.5, camDistance: 11 });
game.tune('player',   { speed: 3.4, runSpeed: 6.2, jump: 4.8, distance: 3.6, fov: 72, sensitivity: 1, flySpeed: 7, flyRunSpeed: 16 });
game.tune('camera',   { shakeScale: 1, vibrate: true });
game.tune('grab',     { maxMass: 60, distance: 1.7, throwForce: 12 });
```
Ou na cena: `"config": { "vehicle": { "maxSpeed": 14 } }`. Um veículo específico: `scripts: [{ name: 'Vehicle', params: { maxSpeed: 30 } }]`
(os `params` da entidade têm prioridade sobre `game.config`). A câmera de perseguição não fica para trás: ela gira atrás do
veículo com `camStiffness`, abre o campo de visão com a velocidade (`camFovBoost`) e olha à frente (`camLookAhead`).
Eventos: `vehicleHit`, `vehicleExit`, `flight`, `throw`, `drop`.

### Multiplayer na mesma rede Wi-Fi (1 linha)
1. No PC: `node ferramentas/servidor-rede.mjs` (mostra o endereço, ex.: `http://192.168.0.7:8765/`).
2. No jogo: `const sala = game.multiplayer({ room: 'sala1', name: 'Ana', avatar: { gender: 'f', shirt: '#c33' } });`
3. Cada pessoa (PC ou celular na mesma Wi-Fi) abre `http://<ip-do-pc>:8765/<seu-jogo>.html`.

Sincroniza posição, direção, velocidade, ações (acenar, pegar, sentar…), voo e o veículo que cada um dirige. Chat: tecla
**Enter** ou `sala.chat('oi')` (evento `chat`). Mensagens próprias: `sala.send('evento', dados)` / `sala.on('evento', (dados, de) => …)`,
estado compartilhado: `sala.set({ placar: 3 })` / `sala.on('state', s => …)`. `sala.players` lista os outros; `sala.lan` os endereços.

---

## 20. Regras para a IA

1. **Comece pela cena JSON** (terreno com `flat` onde houver construções, ambiente, jogador, objetos). Use `build(game)` só para
   o que precisa de código (geradores com lógica, spawners, controles, eventos).
2. **Use o que já existe:** `facility`/`building`/`room`/`walls` para arquitetura; `G.*` para veículos, armas, animais e utensílios;
   `F.*` + modificadores para qualquer objeto novo; `S.*` para formas orgânicas; `D.*` + `.live()` para animação de vértices.
3. **Lógica em uma linha por objeto** (`update`, `motion`, `path`, `follow`, `every`, `physics`, `breakable`) e em grupo (`game.group('#tag')`).
4. Interatividade: `note` + `quests`, `Door` com `key`, `Pickup`, `Goal`/`Hazard`, `NPC` com `lines`, `game.ui.say`.
5. Sons sintetizados servem para tudo; arquivos em `sons/` quando quiser algo específico.
6. Desempenho: mire em ≤ 800 draw calls; prefira `scatter`, `grass`, `instances`; `game.stats()` mostra os números.
   Não crie centenas de luzes com sombra; o `LightPool` liga só as próximas.
7. Confira o resultado com `game.describe()` e o console (avisos listam nomes válidos quando algo está errado).
8. O projeto deve abrir no editor: mantenha a cena em `scene.json` e scripts em `scripts/Nome.js`.
