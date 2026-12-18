# Nexo — lista de recursos

Recursos inspirados em Blender (modelagem/modificadores), AutoCAD (operações geométricas precisas), Unity (componentes,
física, lógica) e nos recursos do navegador e do celular. A coluna **API** mostra como cada um é usado na Nexo, quase
sempre em uma linha. Legenda: ✅ pronto e testado · 🟡 parcial (veja a nota) · ⛔ impossível no navegador (veja a nota).

## 1. Modelagem — primitivas (Blender "Add Mesh", AutoCAD "Solids")

| recurso | API | |
|---|---|---|
| Cubo / caixa com cantos arredondados | `F.cube(w,h,d,{bevel})` | ✅ |
| Esfera UV / icosfera | `F.sphere(r)` · `F.ico(r,detalhe)` | ✅ |
| Cilindro / tronco de cone | `F.cyl(rTopo,rBase,h)` | ✅ |
| Cone, pirâmide, prisma n lados | `F.cone(r,h)` · `F.pyramid(w,h)` · `F.prism(n,r,h)` | ✅ |
| Toro, anel, disco, plano subdividido | `F.torus(R,r)` · `F.ring(r1,r2)` · `F.disc(r)` · `F.plane(w,d,{seg})` | ✅ |
| Cápsula | `F.capsule(r,comprimento)` | ✅ |
| Sólidos platônicos | `F.tetra(r)` · `F.octa(r)` · `F.dodeca(r)` | ✅ |
| Revolução (lathe / AutoCAD REVOLVE) | `F.lathe([[raio,y],...])` | ✅ |
| Extrusão de perfil 2D com furos e chanfro (EXTRUDE) | `F.extrude(pontos2D, profundidade, {furos, bevel})` | ✅ |
| Varredura de perfil ao longo de caminho (SWEEP) | `F.sweep(perfil2D, caminho3D)` | ✅ |
| Tubo ao longo de curva | `F.tube(caminho3D, raio)` | ✅ |
| Loft entre seções (LOFT) | `F.loft(seções)` | ✅ |
| Superfície por função / mapa de altura | `F.surface(w,d,(x,z)=>y)` | ✅ |
| Escultura por campo de distância (metaballs, formas orgânicas) | `F.sdf(S.smooth(S.ball(..), S.capsule(..)), {res})` | ✅ |
| Formas 2D (retângulo, círculo, polígono, estrela, arredondado) | `P.rect` `P.circle` `P.ngon` `P.star` `P.round` | ✅ |
| Texto 3D | `F.text('NEXO', {size, depth})` (fonte de traços) | ✅ |

## 2. Transformação e organização (Blender "Object", AutoCAD MOVE/ROTATE/SCALE/MIRROR/ALIGN)

| recurso | API | |
|---|---|---|
| Mover, girar (graus), escalar | `.at(x,y,z)` `.move(dx,dy,dz)` `.rot(x,y,z)` `.scale(s)` | ✅ |
| Espelhar / simetrizar | `.mirror('x')` · `.symmetry('x')` | ✅ |
| Centralizar, apoiar no chão, alinhar | `.center()` · `.ground()` · `.align('x', 'min')` | ✅ |
| Cisalhar | `.shear(xy, xz, yz)` | ✅ |
| Matriz linear / grade / radial / ao longo de caminho (ARRAY, ARRAYPOLAR, ARRAYPATH) | `.array(n,[dx,dy,dz])` `.grid(nx,nz,dx,dz)` `.radial(n,eixo)` `.along(caminho,n)` | ✅ |
| Juntar peças (JOIN) | `F.join(a,b,c)` · `a.add(b)` | ✅ |
| Grupos e peças nomeadas | `.name('roda')` · `F.group({...})` | ✅ |
| Clonar | `.clone()` | ✅ |

## 3. Booleanas e cortes (Blender Boolean/Bisect, AutoCAD UNION/SUBTRACT/INTERSECT/SLICE)

| recurso | API | |
|---|---|---|
| União | `a.union(b)` | ✅ |
| Subtração (furar, recortar) | `a.sub(b)` | ✅ |
| Interseção | `a.intersect(b)` | ✅ |
| Cortar por plano mantendo um lado (BISECT/SLICE) | `.slice([nx,ny,nz], d)` | ✅ |
| Dividir em duas peças | `.split([nx,ny,nz], d)` → `[a,b]` | ✅ |
| Fraturar em pedaços (Cell Fracture) | `.fracture(n)` → lista de peças | ✅ |

## 4. Modificadores de malha (Blender Modifiers)

| recurso | API | |
|---|---|---|
| Subdivisão + suavização (Subdivision Surface) | `.subdivide(n)` · `.smooth(iter)` | ✅ |
| Torcer / dobrar / afunilar / estirar (Simple Deform) | `.twist(graus,eixo)` `.bend(graus,eixo)` `.taper(k,eixo)` `.stretch(k,eixo)` | ✅ |
| Onda (Wave) | `.wave(amp, freq, eixo, direção)` | ✅ |
| Ruído / deslocamento por função (Displace) | `.noise(amp, freq)` · `.displace((x,y,z)=>d)` | ✅ |
| Esferizar (Cast) | `.spherify(k)` | ✅ |
| Inflar / encolher pela normal | `.inflate(d)` | ✅ |
| Casca com espessura (Solidify) | `.solidify(espessura)` | ✅ |
| Reduzir polígonos (Decimate) | `.decimate(célula)` | ✅ |
| Soldar vértices (Weld / Merge by distance) | `.weld(eps)` | ✅ |
| Deformação livre (Lattice / Mesh Deform) | `.warp((x,y,z)=>[x,y,z])` · `.lattice((u,v,w)=>[dx,dy,dz])` | ✅ |
| Sombreamento liso / facetado (Shade Smooth/Flat) | `.smoothShade()` · `.flat()` | ✅ |
| Mapeamento UV (caixa, esfera, cilindro) | `.uv('box', escala)` | ✅ |
| Pintar vértices por função (gradiente, manchas) | `.paint((x,y,z)=>cor)` · `.gradient(c1,c2,eixo)` | ✅ |
| Combinação matemática de modificadores | `M.wave(..).add(M.noise(..)).mul(M.height(0,1))` → `.apply(m)` | ✅ |
| Aramado sólido (Wireframe) | `.wireframe(raio, ângulo)` | ✅ |
| Inverter faces (Flip Normals) | `.flip()` | ✅ |
| Por vértice com normal e UV / three.js direto | `.vertices(v => [x,y,z])` · `.geometry(g => ...)` | ✅ |
| Pilha de modificadores como dados / por nome / por função | `.stack([['twist',60],['noise',0.02]])` · `.mod('taper',0.4)` · `.mod(s => ...)` | ✅ |
| Modificadores próprios (registrar e usar como método) | `registerModifier('ondular', (shape, ...args) => shape)` → `.ondular(0.1)` | ✅ |
| Bevel verdadeiro em arestas arbitrárias | 🟡 só em caixas (`bevel`) e por `subdivide+smooth` | 🟡 |

## 5. Deformação animada na GPU (malha viva)

| recurso | API | |
|---|---|---|
| Ondular, ondulação radial, respirar, torcer, balançar ao vento, bandeira, tremer, derreter | `.live(D.wave({amp,freq,speed}))` · `D.ripple` `D.pulse` `D.twist` `D.sway` `D.flag` `D.jiggle` `D.melt` | ✅ |
| Álgebra de deformadores: soma, multiplicação, máscara, mistura, condição | `D.wave().add(D.noise()).mul(2).mask(D.height(0,1))` · `D.when(cond, a, b)` | ✅ |
| Movimento por fórmula no tempo | `e.motion({ y: t => Math.sin(t), ry: t => t*90 })` | ✅ |

## 6. Materiais e texturas (Blender Shader, Unity Material)

| recurso | API | |
|---|---|---|
| 60+ predefinições PBR (madeira, metal, vidro, pele, tecido...) | `.mat('glass')` | ✅ |
| 34 texturas procedurais com normal e aspereza | `.mat('brick', { texture: { name: 'brick', rows: 20 } })` | ✅ |
| Texturas animadas (vídeo procedural) e registráveis | `{ video: 'plasma' }` · `Nexo.registerAnimatedTexture()` | ✅ |
| Animação de material: rolar, pulsar, fluxo/lava, onda | `{ animate: { scroll:[.2,0], pulse:2 } }` | ✅ |
| Modificadores de textura: matiz, saturação, contraste, rotação, distorção, escala | `{ tex: { hue:.1, sat:1.2, contrast:1.1, rotate:45, warp:.2 } }` | ✅ |
| Cor por vértice + material | `.paint(...)` | ✅ |
| Vidro, água, emissivo, neon, espelho | presets | ✅ |

## 7. Geradores prontos (uma linha, muitos parâmetros)

| recurso | API | |
|---|---|---|
| Carro (sedan, hatch, SUV, picape, esportivo, van) | `G.car({ style:'suv', color:'#c22', rims:'sport' })` | ✅ |
| Ônibus / caminhão | `G.bus({...})` · `G.truck({...})` | ✅ |
| Nave espacial (caça, cargueiro, cruzador) | `G.spaceship({ style:'fighter', color })` | ✅ |
| Fuzil / pistola peça por peça | `G.rifle({ scope:true, stock:'solid' })` · `G.pistol()` | ✅ |
| Animais quadrúpedes (cachorro, gato, cavalo, vaca, porco, ovelha, cervo, urso, raposa, coelho) com caminhada | `G.animal('horse', {...})` | ✅ |
| Pássaro e peixe animados | `G.bird()` · `G.fish()` | ✅ |
| Alienígena / humanoide variado | `G.alien({...})` ou personagem `species:'alien'` | ✅ |
| Objetos: xícara, caneca, garrafa, vaso, copo, prato, lâmpada | `G.cup()` `G.mug()` `G.bottle()` `G.vase()` `G.glass()` `G.plate()` | ✅ |
| Plantas: flor, vaso com planta, cogumelo, cacto, cristal, pedra orgânica | `G.flower()` `G.pottedPlant()` `G.mushroom()` `G.cactus()` `G.crystal()` `G.rock()` | ✅ |
| Arquitetura completa (paredes, salas, casas, prédios com salas, ruas, cercas) | tipos de cena `walls`, `room`, `building`, `facility`, `road`, `fenceRect` | ✅ |

## 8. Personagens (pessoas, roupas, cabelo, ossos)

| recurso | API | |
|---|---|---|
| Pessoa a partir de pontos de junta com pele contínua | `game.add.character({ sex, height, build, skin, ... })` | ✅ |
| Cabelo (curto, longo, coque, rabo, cacheado, raspado) e barba | `hair:{style,color}`, `beard` | ✅ |
| Roupas (camisa, manga longa, shorts, saia, sapatos) | `outfit:{...}` | ✅ |
| Chapéus/bonés, óculos, mochila | `outfit:{ hat:'cap', glasses:'sun', backpack:true }` | ✅ |
| Vestir qualquer objeto modelado num osso | `ch.wear(F.cube(...), 'head', [x,y,z])` | ✅ |
| Animações procedurais (andar, correr, acenar, sentar, pular, falar, apontar) | `ch.play('wave')` | ✅ |
| Animação por quadros-chave nos ossos | `ch.clip('danca', { upperArm_L: [[0,[0,0,0]],[.5,[0,0,-80]]] }, { loop:true })` | ✅ |
| Alienígenas e variações (cabeça grande, olhos grandes, cor de pele livre) | `species:'alien'`, `skinColor`, `headScale`, `eyeScale` | ✅ |
| Personagem aleatório | `{ random: semente }` | ✅ |

## 9. Física (Unity Rigidbody/Collider/Joint/Effector)

| recurso | API | |
|---|---|---|
| Corpo dinâmico caixa/esfera com rotação, massa, quique, atrito | `e.physics({ mass, bounce, friction })` | ✅ |
| Gravidade global e por objeto, arrasto, câmera lenta | `game.physics.gravity` · `{ gravityScale, drag }` · `game.timeScale` | ✅ |
| Som automático ao bater no chão | `{ sound: 'hit' }` | ✅ |
| Quebra em pedaços ao bater forte | `{ breakable: true, pieces: 10, strength: 4 }` | ✅ |
| Explosão com onda de choque, empurrão, dano e quebra | `game.explode([x,y,z], { radius, force, damage })` | ✅ |
| Projétil com trajetória balística (gravidade, arrasto, ricochete) | `game.shoot({ from, dir, speed, gravity, onHit })` · `game.trajectory(...)` | ✅ |
| Raio (hitscan) | `game.raycast(origem, dir, dist)` | ✅ |
| Campos de força: vento, vórtice, atrator, repulsor, gravidade local | `game.field({ type:'vortex', position, radius, strength })` | ✅ |
| Mola / corda / junta entre objetos | `game.spring(a, b, { length, k })` | ✅ |
| Flutuação na água | automático em `water` (`{ buoyancy }`) | ✅ |
| Impulso, força, velocidade, torque | `e.push([x,y,z])` · `e.body.vel` · `e.spin([x,y,z])` | ✅ |
| Gatilhos (entrar/sair) | tipo `trigger` + scripts | ✅ |
| Controlador de personagem (degraus, rampas, pulo) | jogador e NPCs | ✅ |
| Veículo dirigível | `car.drive()` / script `Vehicle` | ✅ |
| Tecido (pano, bandeira, toalha caindo sobre mesa, capa) | `game.cloth({ w, h, pins, position, color })` | ✅ |
| Malha de colisão exata (triângulos) | 🟡 usa caixas orientadas (OBB) por peça | 🟡 |

## 10. Lógica e tempo (Unity Update/Coroutines/Timeline/Animator)

| recurso | API | |
|---|---|---|
| Repetir a cada N segundos / depois de N segundos | `game.every(1, fn)` · `game.after(2, fn)` | ✅ |
| Gerar objetos continuamente (fábrica) | `game.every(1, () => G.cup().at(0,5,0).spawn().physics({breakable:true}))` | ✅ |
| Atualização por quadro em qualquer objeto ou grupo | `e.update((dt,t) => ...)` · `game.group('#moedas').update(...)` | ✅ |
| Eventos (bater, quebrar, entrar, interagir, morrer) | `e.on('hit', fn)` · `game.on(...)` | ✅ |
| Interpolação (tween) com curvas | `game.tween(obj, { 'position.y': 3 }, 1, 'outBounce')` | ✅ |
| Caminho / patrulha / seguir / órbita | `e.path(pontos, vel, loop)` · `e.follow(alvo)` · `e.orbit(centro, r, vel)` | ✅ |
| Máquina de estados | `new Nexo.StateMachine({...})` | ✅ |
| Missões, inventário, diálogos com escolhas, salvar/carregar | `game.quests` `game.inventory` `game.ui.dialogue` `game.save()` | ✅ |
| Navegação A* para NPCs | `nav: true` + script `Agent` | ✅ |
| Lógica em grupo de objetos | `game.group('#tag').each(e => ...)` | ✅ |

## 11. Efeitos visuais e natureza

| recurso | API | |
|---|---|---|
| Fogo, tocha, vela, fumaça, vapor, faíscas, poeira, magia, fonte, folhas, explosão | `game.add.effect('fire', {...})` | ✅ |
| Partículas personalizadas: formas (círculo, estrela, faísca, anel, quadrado, fumaça, brilho), emissor (ponto, esfera, caixa, cone, anel), gradiente de cor, curva de tamanho, forças (gravidade, vento, vórtice, atrator, turbulência), colisão com chão, subemissores | `game.fx.custom({ sprite:'star', shape:'sphere', colors:[...], ... })` | ✅ |
| Grama animada com vento no mapa inteiro | `game.grass({ size:[w,d], density })` | ✅ |
| Chuva, neve, névoa, ciclo dia/noite, céu com nuvens e estrelas | `game.setWeather({ rain })` · `environment` | ✅ |
| Água | tipo `water` | ✅ |

## 12. Entrada e dispositivo (teclado, mouse, controles, celular)

| recurso | API | |
|---|---|---|
| Teclado e mouse com mapeamento de ações | `game.input.held('jump')` · `bindings` | ✅ |
| Controle (gamepad) USB/Bluetooth | automático · `game.input.gamepad` | ✅ |
| Joystick e botões na tela do celular | automático em tela de toque | ✅ |
| Celular como controle via Wi-Fi | abrir `nexo/controle.html` no celular | ✅ |
| Tamanho de tela, orientação, densidade, contagem de toques | `game.device.screen` · `game.device.touches` | ✅ |
| Acelerômetro, giroscópio, bússola, orientação | `device.motion` · `device.orientation` · `device.tilt` · `game.on('motion')` | ✅ |
| Luz ambiente, proximidade, pressão, temperatura, umidade | `device.sensor('light', v => ...)` — no APK pela ponte nativa; no navegador só se o aparelho expuser (Generic Sensor API) | 🟡 |
| Bateria, rede, memória, núcleos, GPU, vibração, tela sempre ligada, tela cheia, travar orientação | `device.battery()` `device.vibrate(200)` `device.keepAwake()` `device.fullscreen()` | ✅ |
| Geolocalização, câmera, microfone, fala, compartilhar, área de transferência, notificações, arquivos | `device.location()` `device.camera()` `device.mic()` `device.say('olá')` `device.listen(fn)` ... | ✅ |
| Qualidade automática pelo aparelho (resolução dinâmica, sombras, pós) | `quality: 'auto'` (padrão) | ✅ |
| Bluetooth (BLE, UART de ESP32/Arduino) | `device.ble({ onLine })` → `send(txt)` (Chrome/Edge/Android Chrome) | ✅ |
| Porta serial (Arduino/ESP) | `device.serial({ baud:115200, onLine })` (Chrome/Edge) | ✅ |
| MIDI | `device.midi()` | ✅ |

## 13. Rede e dados

| recurso | API | |
|---|---|---|
| HTTP GET/POST/PUT/DELETE com JSON | `game.net.get(url)` · `game.net.post(url, dados)` · `game.net.ws(url)` | ✅ |
| Multijogador por WebSocket com salas e sincronização automática de objetos | `const sala = game.net.join('sala1')` · `sala.send/on/set` (jogadores sincronizados sozinhos) | ✅ |
| Mesma rede Wi-Fi (servidor local) | `node ferramentas/servidor-rede.mjs` | ✅ |
| Ponto a ponto WebRTC (baixa latência) | `game.net.p2p(sala, idDoOutro)` | ✅ |
| Nuvem | o mesmo `servidor-rede.mjs` publicado em qualquer hospedagem Node (Render, Fly, VPS) + `game.net.use(url)` · `NEXO_TOKEN` | ✅ |
| MQTT (sobre WebSocket) | `game.net.mqtt(url?).subscribe('casa/+/t', fn)` · `.publish('t', 'msg')` (broker embutido no servidor: WS `/mqtt` e TCP 1883) | ✅ |
| Guardar dados na nuvem (chave/valor, placar) | `game.net.kv.set('placar', 10)` · `kv.get` | ✅ |
| SQLite (no servidor do jogo, persistente) | `await game.net.sql('select * from t where id=?', [1])` | ✅ |
| MySQL, PostgreSQL | `game.net.sql(sql, params, { db:'mysql'|'postgres' })` via servidor | 🟡 precisa `npm i mysql2` / `pg` e `NEXO_MYSQL` / `NEXO_PG` |
| MongoDB, Redis | ⛔ ainda não (use HTTP: `game.net.post` para uma API sua) | ⛔ |
| FTP (listar, baixar, enviar) | `game.net.ftp.list('/', {host,user,pass})` · `ftp.get` · `ftp.put` via servidor | ✅ |
| Bluetooth multijogador | ⛔ navegadores não permitem um aparelho virar servidor Bluetooth | ⛔ |

## 14. Som

| recurso | API | |
|---|---|---|
| 29 efeitos sintetizados, 7 ambiências, música generativa | `game.audio.play('coin')` | ✅ |
| Arquivos de som da pasta do projeto | `game.audio.play('sons/porta.mp3')` | ✅ |
| Som em objeto: início, fim, laço, volume, distância, tocar/parar | `{ sound: { src, start, end, loop, volume, distance, autoplay } }` · `e.sound({...})` · `game.audio.source({...}).play()/stop()` | ✅ |
| Editor: lista de todos os sons, trocar, ajustar, ouvir | janela **Sons** | ✅ |

## 15. Editor

| recurso | |
|---|---|
| Criar do zero (projeto vazio), desenhar paredes com linhas, salas, casas, prédios com salas, caminhos | ✅ |
| Câmera: botão do meio orbita, Shift+meio arrasta, botão direito + WASD voa, roda aproxima, F foca | ✅ |
| Mover, girar, escalar com gizmo; Local/Global; encaixe | ✅ |
| Corte de altura para ver dentro dos prédios (tirar o teto) | ✅ |
| Tornar móveis de um prédio editáveis um a um | ✅ |
| Clicar num objeto e editar o script dele (duplo clique abre o código) | ✅ |
| Biblioteca com geradores (carro, nave, animal, xícara...) | ✅ |
| Janela de sons | ✅ |
| Jogar com edição ao vivo | ✅ |
| Gerar APK Android (direto com o SDK, sem Gradle) e instalar no celular | ✅ |
| Gerar projeto iOS (Xcode) | 🟡 compilar exige um Mac com Xcode |
| Baixar SDK/JDK pela interface | ✅ |

## 16. Jogabilidade, câmera e mundo

| recurso | API | |
|---|---|---|
| Carros por peças (portas, rodas, calotas, retrovisores, vidros, bancos, volante) | `G.car({ style, color, rims, caliper, interior })` · `.part(nome)` · `.add(nome, forma, {at, pivot})` | ✅ |
| Entrar/dirigir/sair com animação (abrir porta, sentar, fechar) | `scripts: ['Vehicle']` · tecla E · V troca câmera (fora/dentro) | ✅ |
| Avião (hélice, ailerons, profundor, leme, decolagem, estol, pouso) | `G.airplane()` · `scripts: ['Airplane']` | ✅ |
| Animar peças (portas, capô, braços) | `e.animatePart(nome, { rx, ry, rz, x, y, z }, s)` · `e.openPart()` · `e.closePart()` | ✅ |
| Voar, pegar/soltar/arremessar objetos | `game.player.toggleFly()` · E pega/solta · clique arremessa · `game.grab` | ✅ |
| Hora do dia e clima por teclas | `game.timeOfDay()` · `game.weather()` · `game.worldKeys()` | ✅ |
| Todos os parâmetros de jogabilidade editáveis ao vivo | `game.config` · `game.tune('vehicle'|'airplane'|'player'|'camera'|'grab', {...})` · `"config"` na cena | ✅ |
| Câmera de veículo sem atraso (rigidez, distância, altura, olhar à frente, FOV pela velocidade) | `camStiffness` `camDistance` `camHeight` `camLookAhead` `camFovBoost` | ✅ |
| Tremor de câmera, flash, fade, faixas de cinema, zoom, recuo, inclinação, câmera lenta | `game.shake()` · `game.cam.flash/fade/letterbox/zoom/kick/tilt/slowmo` | ✅ |
| Vibração do celular, app nativo e controle (rumble) | `game.vibrate(ms | padrão, { strong, weak })` | ✅ |
| LUT (12 prontas, função JS ou imagem 256×16) | `game.look('cinema')` · `game.look(fn)` · `game.look({ lut: 'x.png' })` | ✅ |
| Gradação: exposição, contraste, saturação, temperatura, tinta, lift/gamma/gain, vinheta, granulação, aberração cromática | `game.grade({...})` | ✅ |
| Neblina ajustável | `game.fog({ density, color })` | ✅ |
| Espelhos reais | `game.mirror({ position, rotation, size })` | ✅ |
| Água com reflexo do mundo e ondas | `{ type:'water', params:{ reflect:true } }` | ✅ |
| Corpo do jogador em 1ª pessoa visível em espelhos, água e sombras | automático (`fpsBody`) | ✅ |
| Multiplayer na mesma Wi-Fi em 1 linha (posição, ações, voo, veículos, chat) | `game.multiplayer({ room, name, avatar })` + `node ferramentas/servidor-rede.mjs` | ✅ |
