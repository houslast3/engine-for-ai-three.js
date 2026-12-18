//! Modelos de projeto: cenas iniciais completas (prontas para jogar e editar).

use serde_json::{json, Value};

pub type Template = (&'static str, fn() -> Value, &'static str);

pub fn all() -> Vec<Template> {
    vec![
        ("Vazio", empty, "Terreno, céu e um ponto de início. Comece do zero."),
        ("Casa no campo (exploração)", house, "Casa mobiliada ao entardecer, jardim, vizinhos que conversam, bilhete para ler."),
        ("Escola à noite (suspense)", school, "Prédio com corredor e salas mobiliadas, lanterna, luzes falhando, bilhetes e objetivo."),
        ("Coleta de moedas (plataforma)", coins, "Arena com plataformas móveis, moedas, perigos e linha de chegada em 3ª pessoa."),
        ("Vila (mundo aberto)", village, "Várias casas, estrada, árvores, postes, moradores passeando e ciclo dia/noite."),
    ]
}

fn empty() -> Value {
    json!({
        "title": "Novo jogo", "subtitle": "", "seed": 1,
        "environment": { "time": 15.5, "clouds": 0.35, "fog": 0.004 },
        "post": { "bloom": true, "ao": true },
        "player": { "mode": "fps", "position": [0, 0, 6], "yaw": 0 },
        "ui": { "menu": true, "hud": { "crosshair": true } },
        "objects": [
            { "id": "terreno", "name": "Terreno", "type": "terrain", "params": { "size": 200, "height": 3, "mountains": 0.15, "flat": [[0, 0, 25]] } }
        ]
    })
}

fn house() -> Value {
    json!({
        "title": "Casa no fim de tarde",
        "subtitle": "Uma casa mobiliada, um jardim e um vizinho.",
        "seed": 3,
        "environment": { "time": 17.3, "clouds": 0.35, "fog": 0.006 },
        "post": { "bloom": true, "ao": true, "vignette": 0.3 },
        "player": { "mode": "fps", "position": [3, 0, 14], "yaw": 0 },
        "ui": { "menu": true, "intro": "Entre pela porta da frente (E abre).", "hud": { "crosshair": true, "minimap": true } },
        "audio": { "ambience": ["wind", "night"], "music": "calm" },
        "objects": [
            { "id": "terreno", "name": "Terreno", "type": "terrain", "params": { "size": 160, "height": 3, "mountains": 0.15, "flat": [[4, 3, 16]] } },
            { "id": "casa", "name": "Casa", "type": "building", "position": [-0.5, 0, -0.5], "params": { "w": 9, "d": 7, "floors": 1, "floorHeight": 2.9, "material": "brick", "inside": "plaster", "insideColor": "#efe8da", "roof": "gable", "roofColor": "#9a4a32", "door": { "side": "south", "at": 0.35 }, "windows": { "every": 3, "width": 1.3, "height": 1.3, "sill": 0.9 } } },
            { "id": "sala", "name": "Sala de estar", "type": "group", "position": [0, 0, 0], "children": [
                { "id": "sofa", "type": "prefab", "position": [2.2, 0, 1.2], "params": { "prefab": "sofa", "color": "#5a6a7a" } },
                { "id": "tapete", "type": "prefab", "position": [2.2, 0.01, 2.6], "params": { "prefab": "rug", "w": 2.4, "d": 1.6, "color": "#8a3a2a" } },
                { "id": "tv", "type": "prefab", "position": [2.2, 0, 4.6], "rotation": [0, 180, 0], "params": { "prefab": "tv" } },
                { "id": "estante", "type": "prefab", "position": [0.3, 0, 3], "rotation": [0, 90, 0], "params": { "prefab": "bookshelf" } },
                { "id": "abajur", "type": "prefab", "position": [0.6, 0, 0.6], "params": { "prefab": "floorLamp" } },
                { "id": "planta", "type": "prefab", "position": [4.2, 0, 0.5], "params": { "prefab": "plant" } }
            ]},
            { "id": "cozinha", "name": "Cozinha", "type": "group", "position": [5.5, 0, 0], "children": [
                { "id": "balcao", "type": "prefab", "position": [1.5, 0, 0.45], "params": { "prefab": "counter", "w": 2.4 } },
                { "id": "geladeira", "type": "prefab", "position": [2.9, 0, 0.5], "params": { "prefab": "fridge" } },
                { "id": "mesa", "type": "prefab", "position": [1.5, 0, 3], "params": { "prefab": "table" } },
                { "id": "cadeira1", "type": "prefab", "position": [1.1, 0, 2.3], "params": { "prefab": "chair" } },
                { "id": "cadeira2", "type": "prefab", "position": [1.9, 0, 3.7], "rotation": [0, 180, 0], "params": { "prefab": "chair" } },
                { "id": "bilhete", "name": "Bilhete", "type": "note", "position": [1.5, 0.78, 3], "params": { "title": "Bilhete na mesa", "text": "Fui até a vila buscar pão.\nA chave do galpão está embaixo do vaso.\n\n— Ana" } }
            ]},
            { "id": "cerca1", "type": "prefab", "position": [-4, 0, 9], "params": { "prefab": "fence", "length": 8 } },
            { "id": "cerca2", "type": "prefab", "position": [9, 0, 9], "params": { "prefab": "fence", "length": 8 } },
            { "id": "arvore1", "type": "prefab", "position": [-8, 0, 4], "params": { "prefab": "tree", "height": 7.5 } },
            { "id": "arvore2", "type": "prefab", "position": [14, 0, -2], "params": { "prefab": "tree", "height": 6.5, "seed": 4 } },
            { "id": "pinheiro", "type": "prefab", "position": [-12, 0, -6], "params": { "prefab": "pine", "height": 10 } },
            { "id": "poste", "type": "prefab", "position": [11, 0, 11], "params": { "prefab": "streetLamp" } },
            { "id": "carro", "type": "prefab", "position": [13, 0, 4], "rotation": [0, 20, 0], "params": { "prefab": "car", "color": "#2a4a8a" } },
            { "id": "banco", "type": "prefab", "position": [-5, 0, 12], "params": { "prefab": "bench" } },
            { "id": "rafael", "name": "Rafael", "type": "character", "position": [6, 0, 12], "params": { "sex": "m", "height": 1.8, "ai": "wander", "lines": ["Boa tarde!", "A Ana saiu faz pouco tempo.", "Dizem que vai chover hoje."] } },
            { "id": "ana", "name": "Ana", "type": "character", "position": [-3, 0, 11], "rotation": [0, 160, 0], "params": { "sex": "f", "height": 1.66, "hair": { "style": "ponytail", "color": "auburn" }, "action": "idle", "lines": ["Oi! Achou meu bilhete?"] } }
        ]
    })
}

fn school() -> Value {
    json!({
        "title": "Escola à Noite",
        "subtitle": "O vigia sumiu. As luzes do corredor piscam. Alguém deixou bilhetes pelo caminho.",
        "seed": 11,
        "environment": { "time": 22.8, "clouds": 0.5, "fog": 0.02, "stars": 1.2 },
        "post": { "bloom": true, "ao": true, "vignette": 0.45, "contrast": 1.1, "saturation": 0.85 },
        "player": { "mode": "fps", "position": [17, 0, 20], "yaw": 0, "flashlight": true, "stamina": true },
        "ui": { "menu": true, "theme": "horror", "intro": "Encontre os 3 bilhetes. F liga a lanterna.", "hud": { "crosshair": true, "stamina": true } },
        "audio": { "ambience": ["night", "hum"], "music": "tense" },
        "quests": [ { "id": "bilhetes", "title": "Leia os bilhetes do vigia", "steps": ["Bilhete 1", "Bilhete 2", "Bilhete 3"] } ],
        "objects": [
            { "id": "terreno", "name": "Terreno", "type": "terrain", "params": { "size": 160, "height": 1.5, "mountains": 0.05, "flat": [[15, 5, 30]] } },
            { "id": "escola", "name": "Escola", "type": "facility", "position": [0, 0, 0], "params": {
                "rooms": ["classroom", "classroom", "bathroom", "office"], "back": ["classroom", "library", "storage", "classroom"],
                "bay": 7.5, "roomDepth": 7, "corridor": 3, "floorHeight": 3.4, "floors": 1,
                "material": "brick", "color": "#a85a44", "corridorLights": "flicker", "entrance": "south" } },
            { "id": "nota1", "name": "Bilhete 1", "type": "note", "position": [5, 0.79, 4], "params": { "title": "Bilhete 1", "text": "Se você está lendo isso, a ronda das 22h falhou.\nNão confie nas luzes do corredor." } },
            { "id": "nota2", "name": "Bilhete 2", "type": "note", "position": [20, 0.79, 15], "params": { "title": "Bilhete 2", "text": "A biblioteca fica trancada depois das 21h.\nMas hoje a porta estava aberta." } },
            { "id": "nota3", "name": "Bilhete 3", "type": "note", "position": [27, 0.79, 4], "params": { "title": "Bilhete 3", "text": "Saí pela porta dos fundos.\nNão volte sozinho." } },
            { "id": "poste1", "type": "prefab", "position": [8, 0, 24], "params": { "prefab": "streetLamp" } },
            { "id": "poste2", "type": "prefab", "position": [24, 0, 24], "params": { "prefab": "streetLamp" } },
            { "id": "banco1", "type": "prefab", "position": [12, 0, 22], "params": { "prefab": "bench" } },
            { "id": "arvores", "name": "Árvores", "type": "group", "children": [
                { "id": "a1", "type": "prefab", "position": [-6, 0, 20], "params": { "prefab": "tree", "height": 8 } },
                { "id": "a2", "type": "prefab", "position": [38, 0, 22], "params": { "prefab": "tree", "height": 7, "seed": 3 } },
                { "id": "a3", "type": "prefab", "position": [-8, 0, -4], "params": { "prefab": "pine", "height": 11 } },
                { "id": "a4", "type": "prefab", "position": [40, 0, -2], "params": { "prefab": "pine", "height": 9 } }
            ]},
            { "id": "chegada", "name": "Saída dos fundos", "type": "trigger", "position": [16, 1.5, -4], "params": { "size": [4, 3, 2] }, "scripts": [ { "name": "Goal", "params": { "message": "Você saiu da escola. Por enquanto." } } ] }
        ]
    })
}

fn coins() -> Value {
    let mut objs = vec![
        json!({ "id": "chao", "name": "Chão", "type": "box", "position": [0, -0.5, 0], "params": { "size": [40, 1, 40] }, "material": { "preset": "tiles", "color": "#9fb4c8", "world": true } }),
        json!({ "id": "agua", "name": "Água", "type": "water", "position": [0, -2, 0], "params": { "size": [300, 300] } }),
        json!({ "id": "p1", "name": "Plataforma 1", "type": "box", "position": [0, 1.5, -24], "params": { "size": [5, 0.4, 5] }, "material": { "preset": "metal", "color": "#c8a050" }, "scripts": [ { "name": "MovingPlatform", "params": { "to": [0, 1.5, -34], "speed": 1.2 } } ] }),
        json!({ "id": "p2", "name": "Plataforma 2", "type": "box", "position": [0, 3, -40], "params": { "size": [6, 0.4, 6] }, "material": { "preset": "tiles", "color": "#a8c0d8" } }),
        json!({ "id": "p3", "name": "Plataforma 3", "type": "box", "position": [8, 4.5, -40], "params": { "size": [4, 0.4, 4] }, "material": { "preset": "metal", "color": "#c8a050" }, "scripts": [ { "name": "MovingPlatform", "params": { "to": [8, 8, -40], "speed": 0.8 } } ] }),
        json!({ "id": "p4", "name": "Plataforma final", "type": "box", "position": [8, 8, -50], "params": { "size": [8, 0.4, 8] }, "material": { "preset": "marble" } }),
        json!({ "id": "chegada", "name": "Chegada", "type": "trigger", "position": [8, 9.5, -52], "params": { "size": [4, 3, 2], "visible": true }, "scripts": [ { "name": "Goal", "params": { "message": "Parabéns! Você terminou a fase." } } ] }),
        json!({ "id": "lava", "name": "Lava", "type": "box", "position": [-8, 0.05, -8], "params": { "size": [6, 0.1, 6] }, "material": { "preset": "lava" }, "collider": "none" }),
        json!({ "id": "perigo", "name": "Perigo (lava)", "type": "trigger", "position": [-8, 0.6, -8], "params": { "size": [6, 1, 6] }, "scripts": [ { "name": "Hazard", "params": { "damage": 25 } } ] }),
        json!({ "id": "fogo", "type": "effect", "position": [-8, 0.1, -8], "params": { "effect": "fire", "scale": 2 } }),
        json!({ "id": "luz_lava", "type": "light", "position": [-8, 1.5, -8], "params": { "kind": "point", "color": "#ff6020", "intensity": 14, "distance": 12, "flicker": "fire" } }),
        json!({ "id": "caixas", "name": "Caixas", "type": "group", "children": [
            { "id": "cx1", "type": "prefab", "position": [6, 0, 6], "params": { "prefab": "crate" }, "physics": { "dynamic": true, "mass": 2 } },
            { "id": "cx2", "type": "prefab", "position": [6.8, 0, 6.2], "params": { "prefab": "crate" }, "physics": { "dynamic": true, "mass": 2 } },
            { "id": "cx3", "type": "prefab", "position": [6.4, 0.6, 6.1], "params": { "prefab": "crate" }, "physics": { "dynamic": true, "mass": 2 } }
        ]}),
    ];
    let mut coins = vec![];
    for (i, (x, y, z)) in [(-4.0, 1.0, 0.0), (-2.0, 1.0, 0.0), (0.0, 1.0, 0.0), (2.0, 1.0, 0.0), (4.0, 1.0, 0.0), (0.0, 2.5, -24.0), (0.0, 4.0, -40.0), (8.0, 9.0, -48.0), (10.0, 1.0, 10.0), (-10.0, 1.0, 10.0)].iter().enumerate() {
        coins.push(json!({ "id": format!("moeda{}", i + 1), "name": format!("Moeda {}", i + 1), "type": "cylinder", "position": [x, y, z], "rotation": [90, 0, 0], "params": { "radius": 0.3, "height": 0.06 }, "material": { "preset": "gold" }, "collider": "none", "scripts": [ { "name": "Pickup", "params": { "item": "moeda", "score": 10 } }, { "name": "Rotate", "params": { "speed": [0, 120, 0] } }, { "name": "Bob", "params": { "height": 0.15 } } ] }));
    }
    objs.push(json!({ "id": "moedas", "name": "Moedas", "type": "group", "children": coins }));
    json!({
        "title": "Coleta de Moedas",
        "subtitle": "Pegue as moedas, desvie da lava e alcance a plataforma final.",
        "seed": 5,
        "environment": { "time": 11.5, "clouds": 0.45, "fog": 0.002 },
        "post": { "bloom": true, "ao": true, "saturation": 1.15 },
        "player": { "mode": "third", "position": [0, 0, 12], "yaw": 0, "health": 100, "character": { "sex": "f", "outfit": { "shirt": "#e0503a" } } },
        "ui": { "menu": true, "intro": "Pegue as moedas e chegue ao topo!", "hud": { "crosshair": false, "health": true, "score": true } },
        "audio": { "music": "happy" },
        "objects": objs
    })
}

fn village() -> Value {
    let mut objs = vec![
        json!({ "id": "terreno", "name": "Terreno", "type": "terrain", "params": { "size": 260, "height": 6, "mountains": 0.35, "flat": [[0, 0, 45]] } }),
        json!({ "id": "estrada", "name": "Estrada", "type": "road", "position": [0, 0.01, 0], "params": { "from": [0, -48], "to": [0, 48], "width": 7, "sidewalk": 2.2, "crosswalk": [0.5] }, "collider": "none" }),
        json!({ "id": "bosque", "name": "Bosque", "type": "scatter", "params": { "prefab": ["tree", "pine", "bush", "rock"], "count": 70, "area": [-90, -90, 90, 90], "avoid": [[-32, -50, 32, 50]], "seed": 4 } }),
    ];
    let colors = ["#b05a40", "#e8e2d8", "#c8a878", "#8aa0b0", "#d8b0a0", "#a8b890"];
    let mut k = 0;
    for side in [-1.0f64, 1.0] {
        for i in 0..3 {
            let z = -30.0 + i as f64 * 22.0;
            let x = side * 14.0;
            let (w, d) = (9.0 + (k % 3) as f64, 7.0 + (k % 2) as f64);
            objs.push(json!({ "id": format!("casa{}", k + 1), "name": format!("Casa {}", k + 1), "type": "building",
                "position": [if side < 0.0 { x - w } else { x }, 0, z], "params": { "w": w, "d": d, "floors": 1 + (k % 2), "roof": if k % 3 == 2 { "hip" } else { "gable" },
                "material": if k % 2 == 0 { "brick" } else { "plaster" }, "color": colors[k % colors.len()], "door": { "side": if side < 0.0 { "east" } else { "west" }, "at": 0.5 } } }));
            objs.push(json!({ "id": format!("poste{}", k + 1), "type": "prefab", "position": [side * 5.0, 0, z + 4.0], "params": { "prefab": "streetLamp" } }));
            objs.push(json!({ "id": format!("arv{}", k + 1), "type": "prefab", "position": [side * 30.0, 0, z + 6.0], "params": { "prefab": if k % 2 == 0 { "tree" } else { "pine" }, "height": 7 + (k % 3), "seed": k } }));
            k += 1;
        }
    }
    for i in 0..6 {
        objs.push(json!({ "id": format!("morador{}", i + 1), "name": format!("Morador {}", i + 1), "type": "character", "position": [(i as f64 - 3.0) * 3.0, 0, (i as f64 * 7.0) - 20.0], "params": { "random": i + 11, "ai": "wander", "lines": ["Bom dia!", "Que tempo bonito.", "Você é novo por aqui?"] } }));
    }
    objs.push(json!({ "id": "poco", "type": "prefab", "position": [6, 0, 30], "params": { "prefab": "well" } }));
    objs.push(json!({ "id": "carro1", "type": "prefab", "position": [1.8, 0, -12], "params": { "prefab": "car", "color": "#8a2a2a" } }));
    json!({
        "title": "Vila",
        "subtitle": "Explore a vila. O dia passa enquanto você caminha.",
        "seed": 21,
        "environment": { "time": 8.5, "dayLength": 900, "clouds": 0.4, "fog": 0.004 },
        "post": { "bloom": true, "ao": true },
        "player": { "mode": "fps", "position": [0, 0, 40], "yaw": 0, "stamina": true },
        "ui": { "menu": true, "intro": "Converse com os moradores (E).", "hud": { "crosshair": true, "minimap": true, "stamina": true } },
        "audio": { "ambience": ["wind"], "music": "adventure" },
        "nav": true,
        "objects": objs
    })
}
