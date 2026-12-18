"""Code, API catalog, and AI/Agent prompt generation from scene_ir."""
from __future__ import annotations

import json
import re
from typing import Any

PRIMITIVES_API_SPEC: list[dict[str, Any]] = [
    # Pure geometric primitives
    {"name": "createBox", "group": "geometric", "signature": "createBox({ position, size: [w,h,d], rotation, anchor, color, roughness, metalness, opacity })", "description": "Caixa / paralelepípedo (cuboide orientado)."},
    {"name": "createRoundedBox", "group": "geometric", "signature": "createRoundedBox({ position, size: [w,h,d], radius, smoothness, rotation, anchor, color, roughness })", "description": "Caixa com bordas chanfradas/arredondadas (colchões, sofás, almofadas, tampos)."},
    {"name": "createPlane", "group": "geometric", "signature": "createPlane({ position, size: [w,h], rotation, color, doubleSided, roughness, opacity })", "description": "Plano fino (tapetes, quadros, espelhos, superfícies planas)."},
    {"name": "createCylinder", "group": "geometric", "signature": "createCylinder({ position, radius, radiusTop, radiusBottom, height, radialSegments, rotation, anchor, color })", "description": "Cilindro ou tronco de cone (pés, vasos, cúpulas, colunas, garrafas, espelhos redondos)."},
    {"name": "createSphere", "group": "geometric", "signature": "createSphere({ position, radius, scale: [sx,sy,sz], widthSegments, heightSegments, anchor, color })", "description": "Esfera ou elipsoide (folhagem, globos, luminárias, bolas)."},
    {"name": "createCone", "group": "geometric", "signature": "createCone({ position, radius, height, radialSegments, openEnded, rotation, anchor, color })", "description": "Cone (cúpulas cônicas, copas de plantas, marcadores)."},
    {"name": "createCapsule", "group": "geometric", "signature": "createCapsule({ position, radius, length, rotation, anchor, color })", "description": "Cápsula com pontas semiesféricas (almofadas rolo, apoios, puxadores)."},
    {"name": "createTorus", "group": "geometric", "signature": "createTorus({ position, radius, tube, radialSegments, tubularSegments, rotation, color })", "description": "Toro / anel (molduras de espelhos redondos, aros, alças)."},
    {"name": "createWedge", "group": "geometric", "signature": "createWedge({ position, size: [w,h,d], rotation, anchor, color })", "description": "Cunha / prisma triangular (encostos inclinados, rampas, telhados)."},
    {"name": "createPrism", "group": "geometric", "signature": "createPrism({ position, sides, radius, height, rotation, anchor, color })", "description": "Prisma poligonal regular de N lados (bancos hexagonais, colunas octogonais)."},
    {"name": "createExtrudedPolygon", "group": "geometric", "signature": "createExtrudedPolygon({ points: [[x,z],...], height, bevel, position, rotation, anchor, color })", "description": "Polígono 2D arbitrário extrudado verticalmente (pisos em L, tampos ovais/irregulares)."},
    {"name": "createArch", "group": "geometric", "signature": "createArch({ position, width, height, depth, thickness, rotation, anchor, color })", "description": "Arco semicircular / nicho arquitetônico."},
    {"name": "createTube", "group": "geometric", "signature": "createTube({ points: [[x,y,z],...], radius, tubularSegments, color, metalness, roughness })", "description": "Tubo curvo ao longo de spline Catmull-Rom (luminária de arco, varões, cabos, hastes)."},
    {"name": "createCushion", "group": "geometric", "signature": "createCushion({ position, size: [w,h,d], puff, rotation, anchor, color, material })", "description": "Almofada / travesseiro estofado macio com volume abaulado (almofadas, encostos, puffs)."},
    {"name": "createLathe", "group": "geometric", "signature": "createLathe({ position, profile: [[r,y],...], segments, rotation, anchor, color, material })", "description": "Sólido de revolução torneado a partir de perfil 2D (vasos, bases de abajur, taças)."},
    # Architectural primitives
    {"name": "createFloor", "group": "architecture", "signature": "createFloor({ position, size: [w,d], thickness, points, color, roughness })", "description": "Piso do cômodo com topo alinhado exatamente em y = 0."},
    {"name": "createCeiling", "group": "architecture", "signature": "createCeiling({ y, size: [w,d], thickness, points, color, roughness })", "description": "Teto / forro com face inferior alinhada em y."},
    {"name": "createWall", "group": "architecture", "signature": "createWall({ position, width, height, thickness, rotation, color, roughness, openings: [{ offsetX, offsetY, width, height }] })", "description": "Parede arquitetônica com recorte real (booleano Shape+hole) para janelas e portas."},
    {"name": "createWindow", "group": "architecture", "signature": "createWindow({ position, width, height, depth, rotation, frameColor, glassColor, mullionsX, mullionsY })", "description": "Janela completa (moldura, montantes e vidro translúcido) feita de primitivas."},
    {"name": "createDoor", "group": "architecture", "signature": "createDoor({ position, width, height, depth, rotation, frameColor, panelColor, handleColor, openAngle })", "description": "Porta completa (batente, folha e maçaneta) feita de primitivas."},
    {"name": "createBaseboard", "group": "architecture", "signature": "createBaseboard({ position, width, height, depth, rotation, color })", "description": "Rodapé ao longo da base da parede."},
    {"name": "createPillar", "group": "architecture", "signature": "createPillar({ position, radius, width, depth, height, shape: 'cylinder'|'box', color })", "description": "Pilar / coluna com base e capitel opcionais."},
    {"name": "createStairs", "group": "architecture", "signature": "createStairs({ position, width, height, depth, steps, rotation, color })", "description": "Escada paramétrica composta por degraus."},
    # Scene helpers
    {"name": "createGroup", "group": "scene", "signature": "createGroup({ name, position, rotation, children })", "description": "Agrupa primitivas em um THREE.Group nomeado e posicionado."},
    {"name": "createObjectFromParts", "group": "scene", "signature": "createObjectFromParts({ id, name, position, rotation, parts: [spec,...] })", "description": "Cria um objeto composto a partir de uma lista declarativa de sub-primitivas."},
    {"name": "createPrimitive", "group": "scene", "signature": "createPrimitive(spec)", "description": "Dispatcher genérico: recebe { type: 'box'|'cylinder'|..., ... } e retorna o Object3D."},
    {"name": "createLight", "group": "scene", "signature": "createLight({ kind: 'ambient'|'hemisphere'|'directional'|'point'|'spot', color, intensity, position, castShadow })", "description": "Cria luzes configuradas para a cena."},
    {"name": "createContactShadow", "group": "scene", "signature": "createContactShadow({ position, size: [w,d], opacity })", "description": "Sombra de contato suave no piso sob móveis (ancoragem visual sem custo de shadow map)."},
    {"name": "createRoomScene", "group": "scene", "signature": "createRoomScene(sceneIR, { useCompound, includeCeiling, includeLights })", "description": "Reconstrói um scene_ir.json completo em uma única chamada."},
]


def _js_id(s: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_]", "_", s)
    if not clean or clean[0].isdigit():
        clean = "obj_" + clean
    return clean


def _fmt_num(v: float) -> str:
    return f"{float(v):.3f}".rstrip("0").rstrip(".") or "0"


def _fmt_vec(vals: list[float]) -> str:
    return "[" + ", ".join(_fmt_num(v) for v in vals) + "]"


def _js_primitive_call(spec: dict[str, Any], indent: str = "  ") -> str:
    t = spec.get("type", "box")
    fn_map = {
        "box": "createBox",
        "roundedBox": "createRoundedBox",
        "plane": "createPlane",
        "cylinder": "createCylinder",
        "sphere": "createSphere",
        "cone": "createCone",
        "capsule": "createCapsule",
        "torus": "createTorus",
        "wedge": "createWedge",
        "prism": "createPrism",
        "extrudedPolygon": "createExtrudedPolygon",
        "arch": "createArch",
        "tube": "createTube",
        "cushion": "createCushion",
        "lathe": "createLathe",
        "contactShadow": "createContactShadow",
        "window": "createWindow",
        "door": "createDoor",
        "baseboard": "createBaseboard",
        "pillar": "createPillar",
    }
    fn = fn_map.get(t, "createBox")
    opts = {k: v for k, v in spec.items() if k not in ("type", "patch_b64") and v is not None}
    parts = []
    for k, v in opts.items():
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            parts.append(f"{k}: {_fmt_num(v)}")
        elif isinstance(v, list) and v and all(isinstance(x, (int, float)) for x in v):
            parts.append(f"{k}: {_fmt_vec(v)}")
        else:
            parts.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")
    return f"{fn}({{ {', '.join(parts)} }})"


def generate_threejs_script(scene_ir: dict[str, Any], use_compound: bool = True) -> str:
    """Generate a clean, readable, runnable Three.js ES module reconstructing the room."""
    room = scene_ir.get("room", {})
    arch = scene_ir.get("architecture", {})
    objs = scene_ir.get("objects", [])
    lighting = scene_ir.get("lighting_estimate", {})
    dims = room.get("dimensions_whd_m", [4.0, 2.7, 4.0])

    lines = [
        "/**",
        f" * PRISMA 3D — Script de Reconstrução do Ambiente ({scene_ir.get('meta', {}).get('scene_name', 'Quarto')})",
        f" * Dimensões estimadas: {dims[0]:.2f}m (L) × {dims[1]:.2f}m (A) × {dims[2]:.2f}m (P) · Área: {room.get('floor_area_m2', 0):.2f} m²",
        " * Sistema de coordenadas: mão direita, Y para cima (+Y), 1 unidade = 1 metro, piso em y = 0.",
        f" * Objetos: {len(objs)} · Paredes: {len(arch.get('walls', []))}",
        " * Observação: você pode editar este script ou pedir a qualquer IA/agente para refiná-lo",
        " * e colá-lo diretamente no editor do PRISMA 3D para visualizar em tempo real.",
        " */",
        "import * as P from './primitives.js';",
        "",
        "export function buildRoom(THREE) {",
        "  const root = P.createGroup({ name: 'reconstructed_room' });",
        "",
        "  // ── 1. Iluminação estimada ─────────────────────────────────────────────",
        f"  root.add(P.createLight({{ kind: 'ambient', color: {json.dumps(lighting.get('ambient_hex', '#f4f2ee'))}, intensity: {_fmt_num(lighting.get('ambient_intensity', 0.65))} }}));",
        f"  root.add(P.createLight({{ kind: 'directional', color: {json.dumps(lighting.get('key_hex', '#fff8ee'))}, intensity: {_fmt_num(lighting.get('key_intensity', 1.15))}, position: [{_fmt_num(dims[0]*0.35)}, {_fmt_num(dims[1]*1.25)}, {_fmt_num(dims[2]*0.35)}], castShadow: true }}));",
        "",
        "  // ── 2. Arquitetura (piso, teto, paredes, janelas) ──────────────────────",
        "  const architecture = P.createGroup({ name: 'architecture' });",
    ]

    floor = arch.get("floor")
    if floor:
        fc = floor.get("colors", {})
        fm = fc.get("material_hint", {})
        ft = (fc.get("texture") or {}).get("material_id")
        ft_s = f", material: {json.dumps(ft)}" if ft else ""
        lines.append(
            f"  architecture.add(P.createFloor({{ id: 'floor', name: 'Piso', position: {_fmt_vec(floor['position'])}, size: {_fmt_vec(floor['size_wd'])}, thickness: {_fmt_num(floor.get('thickness', 0.12))}, color: {json.dumps(fc.get('primary_hex', '#c4a47c'))}, roughness: {_fmt_num(fm.get('roughness', 0.72))}{ft_s} }}));"
        )

    ceiling = arch.get("ceiling")
    if ceiling:
        cc = ceiling.get("colors", {})
        ct = (cc.get("texture") or {}).get("material_id")
        ct_s = f", material: {json.dumps(ct)}" if ct else ""
        lines.append(
            f"  architecture.add(P.createCeiling({{ id: 'ceiling', name: 'Teto', position: {_fmt_vec([ceiling['position'][0], ceiling['position'][2]])}, y: {_fmt_num(ceiling['y'])}, size: {_fmt_vec(ceiling['size_wd'])}, thickness: {_fmt_num(ceiling.get('thickness', 0.12))}, color: {json.dumps(cc.get('primary_hex', '#f2f1ed'))}, roughness: 0.92{ct_s} }}));"
        )

    for w in arch.get("walls", []):
        wc = w.get("colors", {})
        wm = wc.get("material_hint", {})
        wt = (wc.get("texture") or {}).get("material_id")
        wt_s = f", material: {json.dumps(wt)}" if wt else ""
        openings = w.get("openings", [])
        op_str = f", openings: {json.dumps(openings)}" if openings else ""
        lines.append(
            f"  architecture.add(P.createWall({{ id: {json.dumps(w['id'])}, name: {json.dumps(w.get('name', w['id']))}, position: {_fmt_vec(w['position'])}, width: {_fmt_num(w['width'])}, height: {_fmt_num(w['height'])}, thickness: {_fmt_num(w.get('thickness', 0.14))}, rotation: {_fmt_vec(w.get('rotation', [0,0,0]))}, color: {json.dumps(wc.get('primary_hex', '#e8e4dc'))}, roughness: {_fmt_num(wm.get('roughness', 0.88))}{wt_s}{op_str} }}));"
        )
        for idx, op in enumerate(openings):
            if op.get("type") == "window":
                lines.append(
                    f"  architecture.add(P.createWindow({{ id: {json.dumps(w['id']+'_win_'+str(idx+1))}, name: 'Janela', position: {_fmt_vec(op.get('world_position', w['position']))}, width: {_fmt_num(op['width'])}, height: {_fmt_num(op['height'])}, depth: {_fmt_num(w.get('thickness', 0.14) + 0.02)}, rotation: {_fmt_vec(w.get('rotation', [0,0,0]))}, frameColor: {json.dumps(op.get('frame_color', '#26292e'))}, mullionsX: 1, mullionsY: 1 }}));"
                )

    lines.extend(["  root.add(architecture);", "", "  // ── 3. Objetos detectados e primitivas ─────────────────────────────────"])
    lines.append("  const objects = P.createGroup({ name: 'objects' });")

    for obj in objs:
        oid = obj["id"]
        label_pt = obj.get("label_pt", obj.get("label", oid))
        tr = obj["transform"]
        col = obj.get("colors", {})
        c_hex = col.get("primary_hex", "#cccccc")
        c_pt = col.get("primary_name_pt", "")
        rel = obj.get("spatial_relations", {})
        rel_note = f"sobre {rel['resting_on']}" if rel.get("resting_on") else ("no piso" if rel.get("on_floor") else f"y={tr['position_bottom'][1]:.2f}m")
        lines.append(f"  // {label_pt} ({obj.get('label','')}) — {c_pt} {c_hex} · {tr['size_whd'][0]:.2f}×{tr['size_whd'][1]:.2f}×{tr['size_whd'][2]:.2f}m · {rel_note}")

        rot_rad = tr.get("rotation_euler_rad") or tr.get("rotation_rad") or [0.0, 0.0, 0.0]
        mat_id = (col.get("texture") or {}).get("material_id")
        sub = obj.get("sub_primitives") or []
        if use_compound and sub:
            var = _js_id(oid)
            lines.append(f"  const {var} = P.createGroup({{ id: {json.dumps(oid)}, name: {json.dumps(label_pt)}, position: {_fmt_vec(tr['position_bottom'])}, rotation: {_fmt_vec(rot_rad)} }});")
            for sp in sub:
                lines.append(f"  {var}.add(P.{_js_primitive_call(sp)});")
            lines.append(f"  objects.add({var});")
        else:
            bp = obj.get("best_primitive", {})
            spec = dict(bp.get("params", {}))
            spec["type"] = bp.get("type", "box")
            spec["id"] = oid
            spec["name"] = label_pt
            spec.setdefault("position", tr["position_bottom"])
            spec.setdefault("size", tr["size_whd"]) if spec["type"] in ("box", "roundedBox", "cushion", "wedge") else None
            spec.setdefault("anchor", "bottom")
            spec.setdefault("rotation", rot_rad)
            spec.setdefault("color", c_hex)
            if mat_id:
                spec.setdefault("material", mat_id)
            if bp.get("bevel_m") and spec["type"] == "roundedBox":
                spec.setdefault("radius", bp["bevel_m"])
            mh = col.get("material_hint", {})
            spec.setdefault("roughness", mh.get("roughness", 0.72))
            spec.setdefault("metalness", mh.get("metalness", 0.05))
            lines.append(f"  objects.add(P.{_js_primitive_call(spec)});")

    lines.extend(["  root.add(objects);", "", "  return root;", "}"])
    return "\n".join(lines)


def generate_agent_prompt(
    scene_ir: dict[str, Any],
    mode: str = "threejs",  # threejs | generic | compact
    include_sub_primitives: bool = False,
    include_api: bool = True,
) -> str:
    """Build a ready-to-paste prompt for ANY LLM or AI agent to recreate/refine the 3D room."""
    room = scene_ir.get("room", {})
    arch = scene_ir.get("architecture", {})
    objs = scene_ir.get("objects", [])
    dims = room.get("dimensions_whd_m", [4.0, 2.7, 4.0])
    meta = scene_ir.get("meta", {})

    # Compact JSON helper: keeps every metric/color/relation intact while cutting ~80% token bloat
    def _slim_colors(col):
        if not isinstance(col, dict):
            return col
        mh = col.get("material_hint", {})
        tx = col.get("texture") or {}
        out = {
            "hex": col.get("primary_hex"),
            "name": col.get("primary_name_en"),
            "name_pt": col.get("primary_name_pt"),
            "palette": [{"hex": p["hex"], "pct": round(p.get("weight", p.get("ratio", 0)) * 100)} for p in col.get("palette", [])[:4]],
            "roughness": tx.get("roughness", mh.get("roughness")),
            "metalness": tx.get("metalness", mh.get("metalness")),
        }
        if tx.get("material_id"):
            out["material"] = tx["material_id"]
            out["material_pt"] = tx.get("material_pt")
            out["pattern"] = tx.get("pattern")
        return out

    slim_arch = {
        "floor": {k: v for k, v in (arch.get("floor") or {}).items() if k in ("id", "position", "size", "thickness")} | {"color": _slim_colors((arch.get("floor") or {}).get("colors"))},
        "ceiling": {k: v for k, v in (arch.get("ceiling") or {}).items() if k in ("id", "position", "size", "thickness")} | {"color": _slim_colors((arch.get("ceiling") or {}).get("colors"))},
        "walls": [
            {
                "id": w.get("id"),
                "name": w.get("name"),
                "start": w.get("start"),
                "end": w.get("end"),
                "height": w.get("height"),
                "thickness": w.get("thickness"),
                "color": (w.get("colors") or {}).get("primary_hex"),
                "color_name": (w.get("colors") or {}).get("primary_name_en"),
                "openings": w.get("openings", []),
            }
            for w in arch.get("walls", [])
        ],
    }

    clean_ir = {
        "schema_version": scene_ir.get("schema_version", "2.0.0"),
        "coordinate_system": scene_ir.get("coordinate_system"),
        "scene_hypothesis": scene_ir.get("scene_hypothesis"),
        "room": room,
        "lighting": scene_ir.get("lighting_estimate"),
        "architecture": slim_arch,
        "objects": [],
    }
    for o in objs:
        col = o.get("colors", {})
        if mode == "compact":
            entry = {
                "id": o["id"],
                "label": o["label"],
                "pos_bottom": o["transform"]["position_bottom"],
                "size_whd": o["transform"]["size_whd"],
                "yaw_deg": o["transform"]["yaw_deg"],
                "color": col.get("primary_hex"),
                "palette": [p["hex"] for p in col.get("palette", [])[:3]],
                "primitive": o["best_primitive"]["type"],
                "resting_on": (o.get("spatial_relations") or {}).get("resting_on"),
            }
        else:
            entry = {
                "id": o["id"],
                "label": o["label"],
                "label_pt": o.get("label_pt"),
                "source": o.get("source"),
                "consensus": o.get("consensus_count"),
                "models_agreed": o.get("models_agreed"),
                "confidence": o.get("confidence"),
                "placement": o.get("placement"),
                "pos_bottom": o["transform"]["position_bottom"],
                "size_whd": o["transform"]["size_whd"],
                "yaw_deg": o["transform"]["yaw_deg"],
                "colors": _slim_colors(col),
                "primitive": {"type": o["best_primitive"]["type"], "rmse_m": o["best_primitive"].get("rmse_m")},
                "relations": o.get("spatial_relations"),
            }
            if include_sub_primitives and o.get("sub_primitives"):
                entry["sub_primitives"] = [{k: v for k, v in sp.items() if k != "patch_b64"} for sp in o["sub_primitives"]]
        clean_ir["objects"].append(entry)

    # Summary markdown table
    rows = ["| ID | Objeto | Origem | Pos. base (x, y, z) m | Tam. (L×A×P) m | Yaw° | Cor principal | Primitiva | Relação |",
            "|---|---|---|---|---|---:|---|---|---|"]
    for o in objs:
        pb = o["transform"]["position_bottom"]
        sz = o["transform"]["size_whd"]
        c = o["colors"]
        r = o.get("spatial_relations", {})
        rel = f"sobre `{r['resting_on']}`" if r.get("resting_on") else ("no piso" if r.get("on_floor") else f"y={pb[1]:.2f}m")
        dist_w = r.get("distance_to_nearest_wall_m")
        if r.get("nearest_wall") and dist_w is not None and dist_w < 0.35:
            rel += f", junto a `{r['nearest_wall']}`"
        rows.append(
            f"| `{o['id']}` | {o.get('label_pt', o['label'])} ({o['label']}) | {o.get('source')} ({o.get('confidence',0):.0%}) | "
            f"[{pb[0]:.2f}, {pb[1]:.2f}, {pb[2]:.2f}] | {sz[0]:.2f}×{sz[1]:.2f}×{sz[2]:.2f} | {o['transform']['yaw_deg']:.0f}° | "
            f"`{c['primary_hex']}` ({c['primary_name_pt']}) | `{o['best_primitive']['type']}` | {rel} |"
        )
    table_md = "\n".join(rows)

    api_md = ""
    if include_api and mode != "generic":
        api_lines = ["## Funções prontas disponíveis em `P` (`primitives.js`)", ""]
        for fn in PRIMITIVES_API_SPEC:
            api_lines.append(f"- `P.{fn['signature']}` — {fn['description']}")
        api_md = "\n".join(api_lines) + "\n\n"

    if mode == "threejs":
        task = (
            "## Tarefa\n"
            "Escreva um script JavaScript (Three.js) que exporte `function buildRoom(THREE)` retornando um `THREE.Group` com **todo o ambiente reconstruído exclusivamente usando as funções de primitivas `P.create*` abaixo**.\n"
            "O script será colado diretamente no editor do PRISMA 3D (onde `P` já está importado de `./primitives.js` e `THREE` é passado como argumento).\n\n"
            "### Regras importantes\n"
            "1. **Respeite a escala métrica real**: 1 unidade = 1 metro, eixo `+Y` para cima, piso em `y = 0`, sistema mão direita.\n"
            "2. **Sem objetos flutuando ou atravessando paredes**: use `anchor: 'bottom'` para apoiar objetos no piso (`y = 0`) ou exatamente no topo do objeto indicado em `resting_on`.\n"
            "3. **Preserve as cores reais extraídas**: use os códigos hex de `primary_hex` e da `palette` (ex.: almofadas, lençol, madeira, vaso, folhagem, parede).\n"
            "4. **Enriqueça móveis com sub-primitivas** (ex.: cama com estrado, pés, cabeceira e edredom; mesa com tampo e 4 pés; abajur com base, haste e cúpula; planta com vaso e folhas; espelho redondo com aro `createTorus` + disco `createCylinder`), **mantendo as dimensões e posições medidas**.\n"
            "5. Não use assets externos, URLs ou `fetch`. Retorne apenas código JavaScript limpo e válido.\n\n"
            "### Assinatura esperada\n"
            "```js\n"
            "import * as P from './primitives.js';\n\n"
            "export function buildRoom(THREE) {\n"
            "  const root = P.createGroup({ name: 'ai_reconstructed_room' });\n"
            "  // ... adicione luzes, piso, teto, paredes e objetos aqui ...\n"
            "  return root;\n"
            "}\n"
            "```\n\n"
        )
    elif mode == "generic":
        task = (
            "## Tarefa\n"
            "Usando os dados 3D métricos abaixo (gerados por estimativa de profundidade real + detecção de objetos + extração de cores), "
            "gere um script completo para reconstruir toda esta cena em 3D usando apenas **primitivas geométricas** "
            "(cubo/caixa, cilindro, esfera, cone, cápsula, plano, toro, cunha, polígono extrudado) na linguagem/engine solicitada pelo usuário.\n\n"
            "### Regras\n"
            "- Sistema de coordenadas de origem: mão direita, `+Y` para cima, unidades em metros, piso em `y = 0`.\n"
            "- Converta o eixo vertical caso a engine destino use `+Z` (ex.: Blender) ou mão esquerda (ex.: Unity/Unreal).\n"
            "- Preserve posições métricas, dimensões, orientações (`yaw_deg`), relações espaciais (`resting_on`, `nearest_wall`) e cores exatas (`palette`).\n"
            "- Crie funções reutilizáveis para cada primitiva antes de montar a cena.\n\n"
        )
    else:
        task = (
            "## Tarefa (Modo Compacto)\n"
            "Retorne `export function buildRoom(THREE)` (usando `P` de `./primitives.js`) recriando este ambiente métrico em 3D com primitivas detalhadas, "
            "respeitando `pos_bottom`, `size_whd`, `yaw_deg`, cores hex, piso em `y=0` e relações espaciais.\n\n"
        )

    # One-line-per-object JSON: super legible for humans and ~5x fewer tokens for LLMs
    header_json = {k: v for k, v in clean_ir.items() if k != "objects"}
    obj_lines = ",\n    ".join(json.dumps(o, ensure_ascii=False, separators=(",", ":")) for o in clean_ir["objects"])
    json_str = (
        "{\n  "
        + ",\n  ".join(
            f"{json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(',', ':'))}"
            for k, v in header_json.items()
        )
        + f",\n  \"objects\": [\n    {obj_lines}\n  ]\n}}"
    )
    hyp = scene_ir.get("scene_hypothesis") or {}
    hyp_line = f"- **Hipótese da cena**: {hyp.get('room_type_pt', 'Ambiente Interno')} · Estilo {hyp.get('style_pt', 'Moderno')} ({hyp.get('confidence', 0):.0%})\n" if hyp.get("room_type_pt") else ""
    return (
        f"# PRISMA 3D — Dados de Scan 3D Métrico para Reconstrução por IA\n\n"
        f"- **Ambiente**: {meta.get('scene_name', 'Quarto')} ({meta.get('photo_count', 1)} foto(s))\n"
        f"{hyp_line}"
        f"- **Dimensões**: {dims[0]:.2f} m (L) × {dims[1]:.2f} m (A) × {dims[2]:.2f} m (P) · Área: {room.get('floor_area_m2', 0):.2f} m²\n"
        f"- **Modelos usados**: {meta.get('depth_model', 'Depth Anything V2 Metric Indoor')} + {meta.get('detector_model', 'Ensemble v2')}\n"
        f"- **Paredes detectadas**: {len(arch.get('walls', []))} · **Objetos**: {len(objs)}\n\n"
        f"{task}"
        f"{api_md}"
        f"## Resumo dos objetos detectados\n\n{table_md}\n\n"
        f"## Dados estruturados da cena (`scene_ir.json`)\n\n"
        f"```json\n{json_str}\n```\n"
    )
