# ONDA 3D — JS de integração (sons presos a objetos 3D)

`onda-3d.js` **não sintetiza nada**: ele recebe os buffers renderizados pelo núcleo nativo ONDA
(Rust — via `onda serve` ou arquivos/`AudioBuffer` que você já tenha) e cuida de:

- tocar/loopar cada som e espacializá-lo em **binaural de verdade** — por padrão com a **HRTF própria**
  de `onda-binaural.js` (mesma matemática de `rust/src/spatial.rs`): ITD fracionário, ILD com piso de
  difração, sombra da cabeça por orelha, notch de pinna que muda com a elevação (frente/trás,
  cima/baixo), reflexão do solo, absorção do ar, oclusão. Não depende do `PannerNode`/`panningModel` de
  nenhum navegador — soa igual em Chrome, Firefox, Safari e mobile;
- **seguir o objeto**: a posição do som é herdada do objeto 3D a cada frame (three.js, Babylon.js ou
  qualquer `{position:{x,y,z}}`), inclusive um **offset local rotacionado** junto com o objeto;
- atenuação por distância (`refDistance`, `maxDistance`, `rolloffFactor`), **absorção do ar**
  (lowpass conforme a distância), reverb por envio (IR sintético), mixagem global;
- ouvinte = câmera: aceita `THREE.Camera`, nó Babylon, `{position, yaw, pitch}` ou `[x,y,z,yaw]`.

Inclua **os dois** scripts (o binaural é opcional, mas é o que dá o 3D real):

```html
<script src="onda-binaural.js"></script>
<script src="onda-3d.js"></script>
```

Zero dependências. Funciona como módulo ESM, `require` (CommonJS) ou global `ONDA3D` via `<script>`.

## 1. Subir o motor

```bash
cd rust && cargo build --release
./target/release/onda serve --port 8765        # Windows: onda.exe serve --port 8765
```

## 2. Iniciar

```js
const sp = new ONDA3D({
  server: 'http://localhost:8765',  // de onde vêm os sons (ou use buffers próprios)
  format: 'mp3',                    // 'wav' = sem perdas | 'mp3' = leve
  reverb: 0.18,                     // envio global de reverb
  masterGain: 0.9,
  airAbsorption: true,
  mode: 'binaural',                 // 'binaural' (HRIR própria) | 'hrtf' (PannerNode do navegador)
});
await sp.init();
await sp.resume();                  // precisa de um clique/tecla do usuário na 1ª vez
sp.setListener(camera);             // three.js Camera | Babylon câmera | {position, yaw, pitch}
```

## 3. Prender um som a um objeto

```js
// three.js: qualquer Object3D / Mesh / Group
sp.attach(mesh, 'laser', { loop: true, gain: 0.8, radius: 12, params: { seed: 4 } });

// objeto "de jogo" qualquer
const caixa = { position: { x: 3, y: 1, z: -5 }, rotation: { y: 0.6 } };
const som = sp.attach(caixa, 'door-creak', { loop: false, gain: 1.0, randomness: 0.05 });
await som.play();

// som mais alto preso a um ponto do objeto (ex.: motor no capô): o offset gira com o objeto
sp.attach(carro, 'robot', { loop: true, offset: [0, 0.9, 1.6], gain: 0.7 });

// ambiente grande preso a uma região (praia ao norte do mapa)
sp.attach(zonaDaPraia, 'beach', { loop: true, gain: 0.55, refDistance: 6, rolloff: 0.7, reverb: 0.6 });
```

O módulo cria sozinho um loop `requestAnimationFrame` que lê a posição/rotação do objeto e move o
`PannerNode` (com `setTargetAtTime`, sem estalos). Se sua engine já tem um loop, chame
`new ONDA3D({ autoUpdate: false })` e rode `sp.update(dt)` no seu loop — nada de rAF duplicado.

## 3b. Modo de espacialização (`mode`)

| `mode` | o que usa | quando |
|--------|-----------|--------|
| `'binaural'` (**padrão na demo**) | `ONDABINAURAL.makeHRIR()` → `ConvolverNode` (HRIR de ~4 ms, trocada quando a direção muda ≈8°, no máximo 12×/s) | 3D real, igual em todos os navegadores; recomendado |
| `'hrtf'` | `PannerNode` com `panningModel = 'HRTF'` do navegador | compatibilidade com o comportamento 2.0 |

Detalhes do modo `'binaural'`: o `ConvolverNode` tem `normalize = false` (a HRIR já vem com o ganho da
lei do seno embutido), o ganho de distância é a lei inversa aplicada no `GainNode` do som, o `lowpass`
recebe o corte do ar `(900 + 17500·e^(−d/24))·(1 − 0,74·occlude)` e a reflexão do solo continua no
reverb por envio. A HRIR é **idêntica** à do mixer de `rust/src/scene.rs`: o que você ouve no jogo é o
mesmo campo sonoro da trilha renderizada.

O módulo `onda-binaural.js` também serve sozinho (para outra engine, um `<audio>`, um mixer nativo):

```js
ONDABINAURAL.makeHRIR(audioCtx, azimuteRad, elevacaoRad)  // → {L, R, buf, itd, gainL, gainR}
ONDABINAURAL.relativeDir([x,y,z], {pos:[…], yaw, pitch})  // → {az, el, dist}
ONDABINAURAL.distanceState(pos, listener, {gain, refDistance, rolloff})  // → {d, att, fc, reflMs, reflGain}
ONDABINAURAL.convolveHRIR(monoFloat32, hrir)              // → {L, R} (render offline em Node)
// medido: az 90° → ITD 0,646 ms e L−R 6,5 dB; az 0° → 0 ms / 0 dB; az 45° → 0,375 ms / 5,7 dB
```

## 4. Opções de `attach(obj, som, opções)`

| opção | padrão | descrição |
|-------|--------|-----------|
| `loop` | `true` | repete o som (senão toca uma vez e chama `onEnd`) |
| `gain` / `volume` | `1` | ganhos multiplicativos (use `setGain()` para animar) |
| `offset` | `[0,0,0]` | deslocamento **local** — gira junto com o objeto |
| `refDistance` | `1` | distância de referência do `PannerNode` (onde o som está em 0 dB) |
| `maxDistance` | `60` | além disso, silêncio |
| `rolloff` | `1.35` | inclinação da queda com a distância |
| `radius` | — | se definido, o volume sobe suave quando o ouvinte entra nesse raio |
| `reverb` | `1` | quanto deste som vai para o reverb global |
| `randomness` | `0` | variação aleatória de afinação por disparo (evita repetição mecânica) |
| `pitch` | `1` | afinação/velocidade de reprodução |
| `doppler` | `false` | `true` ou intensidade — varia a afinação pela velocidade radial |
| `params` | — | parâmetros passados ao motor Rust: `{ seed, duration, pitch, reverb, format, sr… }` |
| `startAt` / `startDelay` | `0` | início dentro do buffer / atraso em segundos |
| `autoplay` | `false` | já começa a tocar ao prender |
| `onEnd` | — | callback quando um som não-loop termina |

Métodos do handle: `play()`, `pause()`, `stop()`, `setGain(v)`, `setVolume(v)`, `setPitch(r)`,
`setOffset([x,y,z])`, `dispose()`, e propriedades `_dist` (distância atual ao ouvinte) e `buffer`.

## 5. Lista de sons do motor nativo

`await sp.listPresets()` retorna o catálogo. Os 29 ids atuais:

**Ambientes** `beach` `night` `rain` `waterfall` `fire` `wind-gust` `wave-break` `foam-hiss`
**Animais** `bird-call` `gull-cry`
**Água** `drip` `droplet` `bubbles` `splash`
**Portas/mecânico** `door-creak` `door-slam` `door-knock` `hinge-creak` `wood-thud` `metal-click` `robot` `laser`
**Impactos** `explosion` `punch` `glass-shatter` `bell` `metal-chain`
**Movimento/UI** `footstep` `ui-click`
**Músicas** `aurora` `chrome-dawn`

Cada um aceita variações (`params`) que geram um buffer novo e determinístico:

```js
sp.attach(o1, 'door-creak', { params: { seed: 11, pitch: 0.92, reverb: 0.35 } });
sp.attach(o2, 'door-creak', { params: { seed: 77, pitch: 1.08, reverb: 0.2 } });
```

## 6. Buffers próprios (sem servidor)

```js
// a) AudioBuffer já decodificado
await sp.putBuffer('praia', meuAudioBuffer);
sp.attach(zona, 'praia', { loop: true });

// b) ArrayBuffer de um WAV/MP3 (fetch local, arquivo embutido…)
const arr = await (await fetch('sounds/laser.mp3')).arrayBuffer();
await sp.putBuffer('laser', arr);
sp.attach(torre, 'laser', { loop: true });

// c) URL direta
sp.attach(o, 'https://meu-cdn/porta.mp3', { loop: false });

// d) o próprio som como AudioBuffer
sp.attach(o, meuAudioBuffer, { loop: true });
```

## 7. Precisa de matemática 3D, mas renderiza por outra engine (sem Web Audio)?

```js
const r = ONDA3D.readPosition(mesh);        // → [x,y,z]  (three, Babylon, {x,y,z}, array)
const L = ONDA3D.readListener(camera);      // → {pos, forward, up}
const pose = ONDA3D.readListener({ position: {x:0,y:0,z:0}, yaw: 1.2, pitch: 0 });
```

Com isso você calcula azimute/elevação/distância e alimenta qualquer mixer nativo (fmod, Wwise,
OpenAL, SoLoud…). O teste do radar em `web/index.html` usa exatamente essas funções.

## 8. Rodar a demo

```bash
# A) com servidor (sons gerados na hora pelo Rust)
node -e "http=require('http'),fs=require('fs'),path=require('path');http.createServer((q,s)=>{let p=path.join(process.cwd()+'/web',q.url==='/'?'index.html':q.url.split('?')[0]);fs.readFile(p,(e,d)=>{if(e){s.writeHead(404);return s.end()}s.writeHead(200,{'Content-Type':p.endsWith('.html')?'text/html':p.endsWith('.js')?'text/javascript':'audio/mpeg'});s.end(d)})}).listen(8000)" &
# abra http://localhost:8000

# B) sem servidor nenhum (arquivo único, funciona offline/iframe)
# abra web/onda-3d-demo-standalone.html
```

A demo mostra: 3 objetos já presos (laser em órbita, porta fixa, praia no norte), botões para
adicionar mais, radar com campo de audição, volume/reverb/loop, mudo/pausa e log em tempo real.

## 9. Performance

- 60 fps com dezenas de objetos: o custo por som/frame é só 3 `setTargetAtTime` + 1 lowpass.
- Cada id+params é decodificado **uma vez** e cacheado (`sp.buffers`); sons iguais compartilham buffer.
- `dispose()` num som ou `sp.detachAll(objeto)` ao destruir o objeto — libera nós e buffer.
