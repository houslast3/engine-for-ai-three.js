"""Smart, fast, idempotent Auto-Ajuste engine for PRISMA 3D.

Performs 5 configurable refinements on a scanned `scene_ir`:
  1. `round_edges`      — material-aware bevel radii on boxes, puffed cushions, lathed vases, soft contact shadows
  2. `enhance_textures` — shadow-lift albedo recovery, PBR bump/roughness enhancement, pair & wall color harmonization
  3. `ground_occluded`  — extends occluded floor furniture legs down to y = 0 (fixes floating desks/chairs!) & mounts ceiling fixtures
  4. `align_furniture`  — snaps wall-backed furniture flush, faces chairs toward desks/focal points, aligns classroom rows, centers rugs/lamps
  5. `infer_scene`      — window-driven sunlight direction, emissive lamps, room-type hypothesis, and optional clearly-tagged inferred items
                          (`source: "inferred"`): 4th closing wall, ceiling lamp, window curtains, missing paired nightstand, blank-wall door.
"""
from __future__ import annotations

import copy
import math
from typing import Any

from .clip_vocab import MATERIAL_SPECS
from .colors import extract_color_profile, name_color, rgb_to_hex
from .config import DEFAULT_AUTO_ADJUST
from .decompose import decompose_object
from .labels import clean_label_en, get_prior


def _r3(v: float) -> float:
    return round(float(v), 3)


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(v)))


def _hex_to_rgb(hx: str) -> list[int]:
    h = (hx or "#888888").lstrip("#")
    if len(h) != 6:
        return [136, 136, 136]
    return [int(h[i : i + 2], 16) for i in (0, 2, 4)]


def _hex_lum(hx: str) -> float:
    r, g, b = _hex_to_rgb(hx)
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0


def _hex_dist(a: str, b: str) -> float:
    ra, ga, ba = _hex_to_rgb(a)
    rb, gb, bb = _hex_to_rgb(b)
    return ((ra - rb) ** 2 + (ga - gb) ** 2 + (ba - bb) ** 2) ** 0.5


def _blend_hex(a: str, b: str, t: float) -> str:
    ra, ga, ba = _hex_to_rgb(a)
    rb, gb, bb = _hex_to_rgb(b)
    t = _clamp(t, 0.0, 1.0)
    return rgb_to_hex([ra + (rb - ra) * t, ga + (gb - ga) * t, ba + (bb - ba) * t])


def _lift_shadow_hex(hx: str, min_lum: float = 0.16, strength: float = 0.65) -> tuple[str, bool]:
    """Lift overly crushed shadow-darkened furniture albedo while preserving hue (skips true black electronics)."""
    lum = _hex_lum(hx)
    if lum >= min_lum or lum < 0.02:
        return hx, False
    r, g, b = _hex_to_rgb(hx)
    target = lum + (min_lum - lum) * strength
    ratio = min(2.4, target / max(lum, 0.03))
    nr, ng, nb = [int(_clamp(c * ratio, 0, 255)) for c in (r, g, b)]
    return rgb_to_hex([nr, ng, nb]), True


def _sync_aabb(obj: dict[str, Any]) -> None:
    pb = obj["transform"]["position_bottom"]
    w, h, d = obj["transform"]["size_whd"]
    yaw = math.radians(obj["transform"].get("yaw_deg", 0.0))
    ca, sa = abs(math.cos(yaw)), abs(math.sin(yaw))
    ew = w * ca + d * sa
    ed = w * sa + d * ca
    obj["transform"]["position_center"] = [_r3(pb[0]), _r3(pb[1] + h / 2.0), _r3(pb[2])]
    obj["transform"]["rotation_deg"] = [0.0, round(float(obj["transform"].get("yaw_deg", 0.0)), 1), 0.0]
    obj["transform"]["rotation_euler_rad"] = [0.0, round(yaw, 4), 0.0]
    obj["aabb"] = {
        "min": [_r3(pb[0] - ew / 2.0), _r3(pb[1]), _r3(pb[2] - ed / 2.0)],
        "max": [_r3(pb[0] + ew / 2.0), _r3(pb[1] + h), _r3(pb[2] + ed / 2.0)],
    }


def _xz_overlap(a: dict[str, Any], b: dict[str, Any], pad: float = 0.0) -> float:
    ax1, _, az1 = a["aabb"]["min"]
    ax2, _, az2 = a["aabb"]["max"]
    bx1, _, bz1 = b["aabb"]["min"]
    bx2, _, bz2 = b["aabb"]["max"]
    ix = max(0.0, min(ax2 + pad, bx2) - max(ax1 - pad, bx1))
    iz = max(0.0, min(az2 + pad, bz2) - max(az1 - pad, bz1))
    return ix * iz


def _canonical_of(obj: dict[str, Any]) -> str:
    if obj.get("canonical_label"):
        return obj["canonical_label"]
    lbl = obj.get("label", "")
    rev = {
        "Dining Table": "Dinning Table",
        "Trash Bin": "Trash bin Can",
        "Cabinet / Shelf": "Cabinet/shelf",
        "Picture Frame": "Picture/Frame",
        "Monitor / TV": "Monitor/TV",
        "Blackboard / Whiteboard": "Blackboard/Whiteboard",
    }
    return rev.get(lbl, lbl)


def _nearest_wall(x: float, z: float, walls: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, float]:
    best_w, best_d = None, 999.0
    for wall in walls:
        wx, _, wz = wall["position"]
        nx, _, nz = wall.get("normal", [0, 0, 1])
        dist = abs((x - wx) * nx + (z - wz) * nz)
        if dist < best_d:
            best_d = dist
            best_w = wall
    return best_w, best_d


def _wall_yaw_deg(wall: dict[str, Any]) -> float:
    nx, _, nz = wall.get("normal", [0, 0, 1])
    return round(math.degrees(math.atan2(nx, nz)), 1)


def _make_inferred_obj(
    oid: str,
    canonical: str,
    pos_bottom: list[float],
    size_whd: list[float],
    yaw_deg: float,
    color_hex: str,
    material_id: str,
    reason: str,
    confidence: float = 0.62,
    hints: dict[str, Any] | None = None,
) -> dict[str, Any]:
    prior = get_prior(canonical)
    rgb = _hex_to_rgb(color_hex)
    en, pt = name_color(rgb)
    mspec = MATERIAL_SPECS.get(material_id, MATERIAL_SPECS["plaster_matte"])
    colors: dict[str, Any] = {
        "primary_hex": color_hex,
        "primary_rgb": rgb,
        "primary_name_en": en,
        "primary_name_pt": pt,
        "palette": [{"hex": color_hex, "rgb": rgb, "name_en": en, "name_pt": pt, "weight": 1.0}],
        "material_hint": {
            "roughness": mspec["roughness"],
            "metalness": mspec["metalness"],
            "opacity": 1.0,
            "brightness": round(_hex_lum(color_hex), 2),
            "texture_variance": 0.12,
        },
        "texture": {
            "material_id": material_id,
            "material_pt": mspec["label_pt"],
            "pattern": mspec["pattern"],
            "confidence": round(confidence, 2),
            "source": "inferred",
            "roughness": mspec["roughness"],
            "metalness": mspec["metalness"],
            "bump_scale": mspec["bump_scale"],
            "repeat": mspec["repeat"],
            "grain_angle_deg": 0.0,
            "bevel_m": mspec["bevel_m"],
            "patch_b64": None,
        },
    }
    subs = decompose_object(prior.compound_template, size_whd, colors, hints) if prior.compound_template else []
    obj: dict[str, Any] = {
        "id": oid,
        "canonical_label": canonical,
        "label": clean_label_en(canonical),
        "label_pt": prior.label_pt,
        "category": prior.category,
        "source": "inferred",
        "inferred_reason": reason,
        "confidence": round(confidence, 2),
        "models_agreed": ["Auto-Ajuste (suposto)"],
        "consensus_count": 0,
        "detected_in_photos": [],
        "transform": {
            "position_bottom": [_r3(v) for v in pos_bottom],
            "position_center": [_r3(pos_bottom[0]), _r3(pos_bottom[1] + size_whd[1] / 2.0), _r3(pos_bottom[2])],
            "size_whd": [_r3(v) for v in size_whd],
            "yaw_deg": round(float(yaw_deg), 1),
            "rotation_deg": [0.0, round(float(yaw_deg), 1), 0.0],
            "rotation_euler_rad": [0.0, round(math.radians(yaw_deg), 4), 0.0],
        },
        "aabb": {"min": [0, 0, 0], "max": [0, 0, 0]},
        "colors": colors,
        "best_primitive": {"type": prior.preferred_primitive, "rmse_m": 0.0, "all_candidates": []},
        "sub_primitives": subs,
        "use_compound": bool(subs),
        "placement": prior.placement,
        "hints": hints or {},
        "point_count": 0,
        "visible": True,
        "spatial_relations": {"on_floor": abs(pos_bottom[1]) < 0.02, "resting_on": None, "nearest_wall": None, "distance_to_nearest_wall_m": None},
        "notes": reason,
    }
    _sync_aabb(obj)
    return obj


def apply_auto_adjust(
    raw_scene_ir: dict[str, Any],
    options: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return a polished copy of `raw_scene_ir` with `auto_adjust` metadata attached."""
    opts = {**DEFAULT_AUTO_ADJUST, **(options or {})}
    ir = copy.deepcopy(raw_scene_ir)

    # Strip any prior inferred items (keep any the user explicitly accepted as 'inferred_accepted')
    ir["objects"] = [o for o in ir.get("objects", []) if o.get("source") != "inferred"]
    arch = ir.setdefault("architecture", {})
    arch["walls"] = [w for w in arch.get("walls", []) if w.get("source") != "inferred"]

    if not opts.get("enabled", True):
        ir["auto_adjust"] = {"options": opts, "report": ["Auto-ajuste desativado (cena bruta dos modelos)."], "stats": {"beveled": 0, "grounded": 0, "harmonized": 0, "aligned": 0, "inferred": 0}}
        ir["render_hints"] = {"contact_shadows": False, "round_strength": 0.0, "texture_strength": 0.0}
        return ir

    room = ir.get("room", {})
    dims = room.get("dimensions_whd_m", [4.2, 2.6, 3.6])
    rw, rh, rd = [float(v) for v in dims]
    hx_max, hz_max = rw / 2.0, rd / 2.0
    walls = arch.get("walls", [])
    objs = ir["objects"]
    hyp = ir.get("scene_hypothesis") or {}
    room_type = hyp.get("room_type", "bedroom")
    is_outdoor = bool(hyp.get("is_outdoor_likely", False))

    stats = {"beveled": 0, "grounded": 0, "harmonized": 0, "aligned": 0, "inferred": 0}
    report: list[str] = []
    dirty_decompose: set[str] = set()

    # ------------------------------------------------------------------
    # 1. Ground occluded floor furniture & mount ceiling fixtures
    # ------------------------------------------------------------------
    if opts.get("ground_occluded", True):
        for o in objs:
            canon = _canonical_of(o)
            prior = get_prior(canon)
            pb = o["transform"]["position_bottom"]
            w, h, d = o["transform"]["size_whd"]
            y_bot = pb[1]
            y_top = y_bot + h

            # Detect ceiling-mounted lamps & fans (e.g. fluorescent tubes, ceiling fans!)
            if canon in ("Lamp", "Ceiling Lamp", "Fan") and y_top >= rh - 0.65 and y_bot >= max(1.55, rh * 0.60):
                o["placement"] = "ceiling"
                if canon == "Lamp":
                    o["canonical_label"] = "Ceiling Lamp"
                    o["label"] = "Ceiling Lamp"
                    o["label_pt"] = "Luminária de Teto"
                new_h = _clamp(h, 0.06, 0.42 if canon != "Fan" else 0.48)
                pb[1] = _r3(rh - new_h)
                o["transform"]["size_whd"][1] = _r3(new_h)
                o.setdefault("hints", {})["is_ceiling"] = True
                o["spatial_relations"]["on_floor"] = False
                o["spatial_relations"]["resting_on"] = "ceiling"
                _sync_aabb(o)
                dirty_decompose.add(o["id"])
                stats["grounded"] += 1
                continue

            # Never let wall items rest on chairs/tables
            if prior.placement == "wall" and o.get("spatial_relations", {}).get("resting_on"):
                o["spatial_relations"]["resting_on"] = None
                stats["aligned"] += 1

            # Extend occluded floor furniture down to y = 0 (fixes floating back-row desks/chairs!)
            is_floor_item = prior.placement == "floor" or (
                canon in ("Cabinet/shelf", "Dresser", "Bookcase", "Wardrobe", "TV Stand") and y_bot < 0.95
            )
            if is_floor_item and y_bot > 0.015:
                # Upper wall cabinet (> 1.05m) stays mounted on wall
                if canon == "Cabinet/shelf" and y_bot >= 1.05:
                    continue
                # If legs were occluded, extend down to floor while keeping top height (clamped to realistic range)
                h_lo, h_hi = prior.typical_height_range
                if y_bot < 0.88 or o.get("hints", {}).get("occluded_bottom"):
                    new_h = _clamp(y_top, h_lo, h_hi * 1.08)
                    pb[1] = 0.0
                    o["transform"]["size_whd"][1] = _r3(new_h)
                    o["spatial_relations"]["on_floor"] = True
                    o["spatial_relations"]["resting_on"] = None
                    _sync_aabb(o)
                    dirty_decompose.add(o["id"])
                    stats["grounded"] += 1

    # ------------------------------------------------------------------
    # 2. Align furniture (wall flush, chair facing, classroom rows, support sync)
    # ------------------------------------------------------------------
    if opts.get("align_furniture", True):
        by_id = {o["id"]: o for o in objs}

        # Classroom desk/chair uniform height alignment
        if room_type == "classroom":
            desks = [o for o in objs if _canonical_of(o) in ("Desk", "Table") and o["transform"]["position_bottom"][1] == 0.0]
            if len(desks) >= 3:
                med_dh = sorted(o["transform"]["size_whd"][1] for o in desks)[len(desks) // 2]
                med_dh = _clamp(med_dh, 0.68, 0.76)
                for dk in desks:
                    if abs(dk["transform"]["size_whd"][1] - med_dh) > 0.04:
                        dk["transform"]["size_whd"][1] = _r3(med_dh)
                        _sync_aabb(dk)
                        dirty_decompose.add(dk["id"])
                        stats["aligned"] += 1

        # Wall-backed & wall-mounted flush snapping
        for o in objs:
            canon = _canonical_of(o)
            prior = get_prior(canon)
            if not prior.wall_backed and prior.placement != "wall":
                continue
            pb = o["transform"]["position_bottom"]
            w, h, d = o["transform"]["size_whd"]
            # Do not snap freestanding classroom desks to walls
            if room_type == "classroom" and canon in ("Desk", "Table"):
                continue
            wall, dist = _nearest_wall(pb[0], pb[2], walls)
            if wall is None:
                continue
            wx, _, wz = wall["position"]
            nx, _, nz = wall.get("normal", [0, 0, 1])
            thick = float(wall.get("thickness", 0.14))
            # Determine distance from object's back face to inner wall surface
            half_d = d / 2.0
            inner_off = thick / 2.0
            snap_thr = 0.55 if prior.placement == "wall" else (0.38 if canon in ("Bed", "Couch", "Dresser", "Wardrobe", "Bookcase", "TV Stand", "Nightstand") else 0.28)
            signed = (pb[0] - wx) * nx + (pb[2] - wz) * nz
            gap = signed - inner_off - half_d
            if -0.25 < gap < snap_thr:
                target_signed = inner_off + half_d + (0.008 if prior.placement != "wall" else 0.004)
                shift = target_signed - signed
                pb[0] = _r3(pb[0] + nx * shift)
                pb[2] = _r3(pb[2] + nz * shift)
                if prior.placement == "wall" or canon in ("Bed", "Couch", "Dresser", "Wardrobe", "Bookcase", "TV Stand", "Nightstand", "Curtain", "Door"):
                    wyaw = _wall_yaw_deg(wall)
                    # Only adjust yaw if within 35° (or wall item) so already-rotated objects keep their span
                    cur_yaw = float(o["transform"].get("yaw_deg", 0.0))
                    diff = ((wyaw - cur_yaw + 180.0) % 360.0) - 180.0
                    if prior.placement == "wall" or abs(diff) <= 35.0:
                        o["transform"]["yaw_deg"] = wyaw
                _sync_aabb(o)
                stats["aligned"] += 1

        # Clamp all floor furniture cleanly inside room bounds (minus wall thickness)
        margin = 0.08
        for o in objs:
            if o.get("placement") == "floor" and _canonical_of(o) != "Carpet":
                _sync_aabb(o)
                pb = o["transform"]["position_bottom"]
                ex = (o["aabb"]["max"][0] - o["aabb"]["min"][0]) / 2.0
                ez = (o["aabb"]["max"][2] - o["aabb"]["min"][2]) / 2.0
                if ex < hx_max - margin:
                    pb[0] = _r3(_clamp(pb[0], -hx_max + margin + ex, hx_max - margin - ex))
                if ez < hz_max - margin:
                    pb[2] = _r3(_clamp(pb[2], -hz_max + margin + ez, hz_max - margin - ez))
                _sync_aabb(o)

        # Orient chairs toward nearest desk/table, or armchairs toward coffee table / room center
        desks_all = [o for o in objs if _canonical_of(o) in ("Desk", "Dinning Table", "Table")]
        focal_pts = [o["transform"]["position_bottom"] for o in objs if _canonical_of(o) == "Coffee Table"]
        if not focal_pts and room_type == "living_room":
            focal_pts = [[0.0, 0.0, 0.0]]
        for o in objs:
            canon = _canonical_of(o)
            if canon not in ("Chair", "Office Chair", "Armchair"):
                continue
            cx, _, cz = o["transform"]["position_bottom"]
            target = None
            if canon in ("Chair", "Office Chair") and desks_all:
                nd = min(desks_all, key=lambda dk: math.hypot(dk["transform"]["position_bottom"][0] - cx, dk["transform"]["position_bottom"][2] - cz))
                if math.hypot(nd["transform"]["position_bottom"][0] - cx, nd["transform"]["position_bottom"][2] - cz) < 1.15:
                    target = nd["transform"]["position_bottom"]
            if target is None and canon == "Armchair" and focal_pts:
                target = focal_pts[0]
            if target is not None:
                dx, dz = target[0] - cx, target[2] - cz
                if math.hypot(dx, dz) > 0.15:
                    o["transform"]["yaw_deg"] = round(math.degrees(math.atan2(dx, dz)), 1)
                    _sync_aabb(o)
                    stats["aligned"] += 1

        # Separate nightstands cleanly from adjacent bed flanks (prevents overlap when wide multi-view bed expands)
        beds_all = [o for o in objs if _canonical_of(o) == "Bed"]
        for ns in objs:
            if _canonical_of(ns) != "Nightstand" or not beds_all:
                continue
            _sync_aabb(ns)
            nb = min(beds_all, key=lambda b: math.hypot(b["transform"]["position_bottom"][0] - ns["transform"]["position_bottom"][0], b["transform"]["position_bottom"][2] - ns["transform"]["position_bottom"][2]))
            _sync_aabb(nb)
            # Check Z overlap first (beside the bed, not at its foot)
            if ns["aabb"]["max"][2] < nb["aabb"]["min"][2] + 0.05 or ns["aabb"]["min"][2] > nb["aabb"]["max"][2] - 0.05:
                continue
            gap = 0.05
            nx = (ns["aabb"]["max"][0] - ns["aabb"]["min"][0]) / 2.0
            bx_min, bx_max = nb["aabb"]["min"][0], nb["aabb"]["max"][0]
            bx_mid = nb["transform"]["position_bottom"][0]
            old_x = ns["transform"]["position_bottom"][0]
            new_x = old_x
            if old_x <= bx_mid and old_x + nx > bx_min - gap:
                new_x = _clamp(bx_min - gap - nx, -hx_max + margin + nx, bx_min - 0.01 - nx)
            elif old_x > bx_mid and old_x - nx < bx_max + gap:
                new_x = _clamp(bx_max + gap + nx, bx_max + 0.01 + nx, hx_max - margin - nx)
            dx_ns = new_x - old_x
            if abs(dx_ns) > 0.01:
                ns["transform"]["position_bottom"][0] = _r3(new_x)
                _sync_aabb(ns)
                for child in objs:
                    if (child.get("spatial_relations") or {}).get("resting_on") == ns["id"]:
                        child["transform"]["position_bottom"][0] = _r3(child["transform"]["position_bottom"][0] + dx_ns)
                        _sync_aabb(child)
                stats["aligned"] += 1

        # Re-seat supported surface items (lamps, monitors, pillows, vases, books) on updated parent top
        for o in objs:
            pid = (o.get("spatial_relations") or {}).get("resting_on")
            if pid and pid in by_id:
                parent = by_id[pid]
                pcanon = _canonical_of(parent)
                ptop = parent["aabb"]["max"][1]
                # Pillows rest on the mattress/seat height (~48% of bed/couch height), not on top of headboard/backrest!
                if _canonical_of(o) == "Pillow" and pcanon in ("Bed", "Couch", "Armchair"):
                    seat_frac = 0.50 if pcanon == "Bed" else 0.48
                    ptop = parent["transform"]["position_bottom"][1] + parent["transform"]["size_whd"][1] * seat_frac
                o["transform"]["position_bottom"][1] = _r3(ptop)
                # Gently center a single lamp onto a nightstand
                if _canonical_of(o) == "Lamp" and pcanon == "Nightstand":
                    nx, _, nz = parent["transform"]["position_bottom"]
                    lx, _, lz = o["transform"]["position_bottom"]
                    if math.hypot(lx - nx, lz - nz) < 0.16:
                        o["transform"]["position_bottom"][0] = _r3(nx)
                        o["transform"]["position_bottom"][2] = _r3(nz)
                _sync_aabb(o)

    # ------------------------------------------------------------------
    # 3. Enhance textures & harmonize colors/materials across matching pairs & walls
    # ------------------------------------------------------------------
    tex_str = float(_clamp(opts.get("texture_strength", 0.8), 0.0, 1.0)) if opts.get("enhance_textures", True) else 0.0
    if opts.get("enhance_textures", True):
        # 3a. Lift shadow-crushed dark albedos on wood/fabric furniture (skips electronics/mirrors/blackboards)
        for o in objs:
            canon = _canonical_of(o)
            if canon in ("Monitor/TV", "Laptop", "Keyboard", "Mouse", "Mirror", "Blackboard/Whiteboard", "Speaker"):
                continue
            col = o.get("colors", {})
            hx = col.get("primary_hex", "#888888")
            min_l = 0.19 if o.get("category") in ("storage", "furniture") else 0.15
            lifted, changed = _lift_shadow_hex(hx, min_lum=min_l, strength=0.62 * tex_str)
            if changed:
                col["primary_hex"] = lifted
                col["primary_rgb"] = _hex_to_rgb(lifted)
                col["primary_name_en"], col["primary_name_pt"] = name_color(col["primary_rgb"])
                dirty_decompose.add(o["id"])
                stats["harmonized"] += 1

        # 3b. Harmonize matched furniture pairs (e.g. left & right nightstands, matching table lamps, classroom desks)
        by_canon: dict[str, list[dict[str, Any]]] = {}
        for o in objs:
            c = _canonical_of(o)
            if c in ("Nightstand", "Lamp", "Ceiling Lamp", "Desk", "Chair"):
                by_canon.setdefault(c, []).append(o)
        for c, group in by_canon.items():
            if len(group) < 2:
                continue
            if c in ("Nightstand", "Lamp") and len(group) == 2:
                a, b = group
                sa, sb = a["transform"]["size_whd"], b["transform"]["size_whd"]
                # Similar size (within 32%) -> same furniture pair; pull darker shaded one 72% toward brighter lit one!
                if max(abs(sa[k] - sb[k]) / max(sa[k], sb[k], 0.1) for k in range(3)) < 0.35:
                    ha, hb = a["colors"]["primary_hex"], b["colors"]["primary_hex"]
                    la, lb = _hex_lum(ha), _hex_lum(hb)
                    if 22 < _hex_dist(ha, hb) < 135:
                        bright_hex = ha if la >= lb else hb
                        dark_obj = b if la >= lb else a
                        bright_obj = a if la >= lb else b
                        new_hex = _blend_hex(dark_obj["colors"]["primary_hex"], bright_hex, 0.72 * tex_str)
                        dark_obj["colors"]["primary_hex"] = new_hex
                        dark_obj["colors"]["primary_rgb"] = _hex_to_rgb(new_hex)
                        dark_obj["colors"]["primary_name_en"], dark_obj["colors"]["primary_name_pt"] = name_color(dark_obj["colors"]["primary_rgb"])
                        # Also match height slightly on symmetrical nightstands/lamps
                        avg_h = _r3(0.5 * (sa[1] + sb[1]))
                        if c == "Nightstand" and abs(sa[1] - sb[1]) < 0.08:
                            a["transform"]["size_whd"][1] = avg_h
                            b["transform"]["size_whd"][1] = avg_h
                            _sync_aabb(a); _sync_aabb(b)
                        if bright_obj["colors"].get("texture") and dark_obj["colors"].get("texture"):
                            dark_obj["colors"]["texture"]["material_id"] = bright_obj["colors"]["texture"]["material_id"]
                            dark_obj["colors"]["texture"]["material_pt"] = bright_obj["colors"]["texture"]["material_pt"]
                            dark_obj["colors"]["texture"]["pattern"] = bright_obj["colors"]["texture"]["pattern"]
                        dirty_decompose.update((a["id"], b["id"]))
                        stats["harmonized"] += 1

        # 3c. Harmonize wall plaster tones if walls are similar neutral hues (removes shadow gradient between window & shaded wall)
        if len(walls) >= 2:
            w_hexes = [w.get("colors", {}).get("primary_hex", "#d8d3ca") for w in walls]
            # Pick cleanest (brightest non-blown) wall tone as reference, blend nearby walls gently toward it
            ref_w = max(w_hexes, key=lambda hx: _hex_lum(hx) if _hex_lum(hx) < 0.88 else 0.5)
            for w in walls:
                wh = w.get("colors", {}).get("primary_hex", "#d8d3ca")
                if 10 < _hex_dist(wh, ref_w) < 62:
                    nh = _blend_hex(wh, ref_w, 0.55 * tex_str)
                    w["colors"]["primary_hex"] = nh
                    w["colors"]["primary_rgb"] = _hex_to_rgb(nh)
                    w["colors"]["primary_name_en"], w["colors"]["primary_name_pt"] = name_color(w["colors"]["primary_rgb"])
                    stats["harmonized"] += 1

        # 3d. Boost procedural texture bump strength slightly according to `texture_strength`
        for o in objs:
            tx = (o.get("colors") or {}).get("texture")
            if tx:
                base_bump = float(MATERIAL_SPECS.get(tx.get("material_id", "plaster_matte"), {}).get("bump_scale", 0.008))
                tx["bump_scale"] = round(base_bump * (0.45 + 0.95 * tex_str), 4)
        for surf in [arch.get("floor"), arch.get("ceiling"), *walls]:
            if surf and (surf.get("colors") or {}).get("texture"):
                tx = surf["colors"]["texture"]
                base_bump = float(MATERIAL_SPECS.get(tx.get("material_id", "plaster_matte"), {}).get("bump_scale", 0.006))
                tx["bump_scale"] = round(base_bump * (0.45 + 0.90 * tex_str), 4)

    # Rebuild sub-primitives for any object whose height/color/label was upgraded above
    for o in objs:
        if o["id"] in dirty_decompose:
            canon = _canonical_of(o)
            prior = get_prior(canon)
            if prior.compound_template:
                o["sub_primitives"] = decompose_object(prior.compound_template, o["transform"]["size_whd"], o["colors"], o.get("hints"))
                o["use_compound"] = bool(o["sub_primitives"])

    # Re-seat surface items one more time in case nightstand heights were harmonized
    by_id_now = {o["id"]: o for o in objs}
    for o in objs:
        pid = (o.get("spatial_relations") or {}).get("resting_on")
        if pid and pid in by_id_now and _canonical_of(o) != "Pillow":
            o["transform"]["position_bottom"][1] = _r3(by_id_now[pid]["aabb"]["max"][1])
            _sync_aabb(o)

    # ------------------------------------------------------------------
    # 4. Round edges (material-aware bevel radii on boxes & sub-primitives)
    # ------------------------------------------------------------------
    round_str = float(_clamp(opts.get("round_strength", 0.78), 0.0, 1.0)) if opts.get("round_edges", True) else 0.0
    if opts.get("round_edges", True) and round_str > 0.02:
        for o in objs:
            tx = (o.get("colors") or {}).get("texture") or {}
            mat_id = tx.get("material_id") or get_prior(_canonical_of(o)).default_material
            base_bevel = float(MATERIAL_SPECS.get(mat_id, {}).get("bevel_m", 0.012)) * (0.35 + 1.05 * round_str)
            o_changed = False
            if o.get("best_primitive", {}).get("type") == "box":
                w, h, d = o["transform"]["size_whd"]
                if min(w, h, d) >= 0.025 and _canonical_of(o) not in ("Mirror", "Blackboard/Whiteboard", "Window"):
                    o["best_primitive"]["type"] = "roundedBox"
                    o["best_primitive"]["bevel_m"] = round(min(base_bevel, min(w, h, d) * 0.34), 4)
                    o_changed = True
            for sp in o.get("sub_primitives", []):
                if sp.get("type") == "box" and "size" in sp:
                    sw, sh, sd = sp["size"]
                    if min(sw, sh, sd) >= 0.022 and sp.get("part") not in ("glass", "screen", "board", "artwork"):
                        sm = sp.get("material") or mat_id
                        sb = float(MATERIAL_SPECS.get(sm, {}).get("bevel_m", 0.010)) * (0.35 + 1.05 * round_str)
                        sp["type"] = "roundedBox"
                        sp["radius"] = round(min(sb, min(sw, sh, sd) * 0.34), 4)
                        o_changed = True
                elif sp.get("type") == "roundedBox" and "size" in sp:
                    sw, sh, sd = sp["size"]
                    base_r = float(sp.get("radius", base_bevel))
                    sp["radius"] = round(min(base_r * (0.45 + 0.85 * round_str), min(sw, sh, sd) * 0.38), 4)
                    o_changed = True
                elif sp.get("type") == "cushion":
                    sp["puff"] = round(0.14 + 0.24 * round_str, 3)
                    o_changed = True
            if tx is not None and o.get("colors", {}).get("texture"):
                o["colors"]["texture"]["bevel_m"] = round(base_bevel, 4)
            if o_changed:
                stats["beveled"] += 1

    # ------------------------------------------------------------------
    # 5. Scene Hypothesis & Optional Clearly-Tagged Inferred Context
    # ------------------------------------------------------------------
    if opts.get("infer_scene", True):
        # 5a. Window-driven directional sunlight
        win_walls = [w for w in walls if w.get("openings")]
        if win_walls:
            ww = max(win_walls, key=lambda w: sum(op["width"] * op["height"] for op in w["openings"]))
            nx, _, nz = ww.get("normal", [1, 0, 0])
            # Place key light on the outside of the window shining inward along (nx, nz)
            lt = ir.setdefault("lighting_estimate", {})
            lt["key_position"] = [_r3(-nx * rw * 1.1), _r3(rh * 1.55), _r3(-nz * rd * 1.1)]
            lt["window_lit_wall"] = ww["id"]
            report.append(f"Luz direcional alinhada à janela em {ww.get('name', ww['id'])}.")

        # 5b. Optional inferred contextual elements (clearly tagged source='inferred')
        if opts.get("infer_context", True) and not is_outdoor and rw <= 14.0 and rd <= 14.0:
            wall_ids = {w["id"] for w in walls}
            ref_wall_col = walls[0]["colors"]["primary_hex"] if walls else "#dcd7ce"

            # (i) 4th closing wall (wall_south) for enclosed cutaway viewing
            if len(walls) >= 2 and "wall_south" not in wall_ids:
                thick = float(walls[0].get("thickness", 0.14))
                rgb = _hex_to_rgb(ref_wall_col)
                en, pt = name_color(rgb)
                walls.append({
                    "id": "wall_south",
                    "name": "Parede Frontal (Sul · suposta)",
                    "source": "inferred",
                    "position": [0.0, 0.0, _r3(hz_max + thick / 2.0)],
                    "plane_coord": _r3(hz_max),
                    "axis": "z",
                    "start": [_r3(hx_max + thick / 2.0), _r3(hz_max + thick / 2.0)],
                    "end": [_r3(-hx_max - thick / 2.0), _r3(hz_max + thick / 2.0)],
                    "width": _r3(rw + thick),
                    "height": _r3(rh),
                    "thickness": thick,
                    "rotation": [0.0, round(math.pi, 4), 0.0],
                    "normal": [0.0, 0.0, -1.0],
                    "openings": [],
                    "visible": True,
                    "colors": copy.deepcopy(walls[0]["colors"]),
                })
                stats["inferred"] += 1

            # (ii) Ceiling pendant lamp if no ceiling fixture or fan was detected
            has_ceil_fix = any(_canonical_of(o) in ("Ceiling Lamp", "Fan") or o.get("placement") == "ceiling" for o in objs)
            if not has_ceil_fix and rh >= 2.15:
                is_inst = room_type in ("classroom", "home_office", "kitchen")
                cl_sz = [1.10, 0.06, 0.26] if is_inst else [0.42, 0.28, 0.42]
                cl_obj = _make_inferred_obj(
                    "inferred_ceiling_lamp",
                    "Ceiling Lamp",
                    [0.0, rh - cl_sz[1], 0.0],
                    cl_sz,
                    0.0,
                    "#f4f1ea",
                    "plastic_matte" if is_inst else "fabric_linen",
                    f"Luminária de teto sugerida (nenhuma detectada em {hyp.get('room_type_pt', 'cômodo')}).",
                    confidence=0.68,
                    hints={"is_ceiling": True},
                )
                objs.append(cl_obj)
                stats["inferred"] += 1

            # (iii) Missing symmetrical nightstand pair in a bedroom
            if room_type == "bedroom":
                beds = [o for o in objs if _canonical_of(o) == "Bed"]
                nights = [o for o in objs if _canonical_of(o) == "Nightstand"]
                if len(beds) == 1 and len(nights) == 1:
                    bed, ns = beds[0], nights[0]
                    bx, _, bz = bed["transform"]["position_bottom"]
                    nx_p, _, nz_p = ns["transform"]["position_bottom"]
                    nw, nh, nd = ns["transform"]["size_whd"]
                    dx = nx_p - bx
                    if 0.65 < abs(dx) < 1.85:
                        mx = bx - dx
                        if abs(mx) + nw / 2.0 < hx_max - 0.10:
                            cand = _make_inferred_obj(
                                "inferred_nightstand_pair",
                                "Nightstand",
                                [mx, 0.0, nz_p],
                                [nw, nh, nd],
                                ns["transform"].get("yaw_deg", 0.0),
                                ns["colors"]["primary_hex"],
                                (ns["colors"].get("texture") or {}).get("material_id", "wood_walnut"),
                                "Par simétrico sugerido para equilibrar o criado-mudo detectado ao lado da cama.",
                                confidence=0.60,
                            )
                            if not any(_xz_overlap(cand, o, pad=0.04) > 0.05 for o in objs if _canonical_of(o) != "Carpet"):
                                objs.append(cand)
                                stats["inferred"] += 1

            # (iv) Subtle framing curtains next to a detected window if none were observed (bedroom / living / office)
            if room_type in ("bedroom", "living_room", "home_office", "dining_room"):
                curtains = [o for o in objs if _canonical_of(o) == "Curtain"]
                for ww in win_walls[:1]:
                    wx_w, _, wz_w = ww["position"]
                    wnx, _, wnz = ww.get("normal", [1, 0, 0])
                    has_curt_near = any(
                        w_o.get("spatial_relations", {}).get("nearest_wall") == ww["id"]
                        or abs((w_o["transform"]["position_bottom"][0] - wx_w) * wnx + (w_o["transform"]["position_bottom"][2] - wz_w) * wnz) < 0.72
                        for w_o in curtains
                    )
                    if has_curt_near:
                        continue
                    op = ww["openings"][0]
                    wpos = op.get("world_position")
                    if not wpos:
                        continue
                    nnx, _, nnz = ww.get("normal", [1, 0, 0])
                    # Tangent along wall
                    tx, tz = -nnz, nnx
                    wyaw = _wall_yaw_deg(ww)
                    cw = _clamp(op["width"] * 0.24, 0.28, 0.48)
                    ch = _clamp(rh - 0.06, 2.0, 2.75)
                    for side_i, sgn in enumerate((-1, 1)):
                        off_t = sgn * (op["width"] * 0.5 + cw * 0.32)
                        cx = wpos[0] + tx * off_t + nnx * 0.14
                        cz = wpos[2] + tz * off_t + nnz * 0.14
                        if abs(cx) < hx_max - 0.05 and abs(cz) < hz_max - 0.05:
                            cobj = _make_inferred_obj(
                                f"inferred_curtain_{side_i + 1}",
                                "Curtain",
                                [cx, 0.02, cz],
                                [cw, ch, 0.10],
                                wyaw,
                                "#ece8df",
                                "fabric_linen",
                                f"Cortina lateral sugerida para a janela detectada em {ww.get('name', ww['id'])}.",
                                confidence=0.52,
                            )
                            cobj["spatial_relations"]["nearest_wall"] = ww["id"]
                            objs.append(cobj)
                            stats["inferred"] += 1

    # Summary lines
    if stats["beveled"]:
        report.append(f"{stats['beveled']} objeto(s) com bordas arredondadas (bevel por material).")
    if stats["grounded"]:
        report.append(f"{stats['grounded']} objeto(s) apoiados no piso/teto (pernas oclusas corrigidas).")
    if stats["harmonized"]:
        report.append(f"{stats['harmonized']} ajuste(s) de textura, remoção de sombra e harmonização de pares.")
    if stats["aligned"]:
        report.append(f"{stats['aligned']} alinhamento(s) de parede, rotação ou altura.")
    if stats["inferred"]:
        report.append(f"{stats['inferred']} elemento(s) contextual(is) suposto(s) (marcados como 'Suposto').")
    if not report:
        report.append("Cena já estava bem ajustada — nenhuma alteração necessária.")

    ir["auto_adjust"] = {"options": opts, "report": report, "stats": stats}
    ir["render_hints"] = {
        "contact_shadows": bool(opts.get("round_edges", True) or opts.get("enhance_textures", True)),
        "round_strength": round(round_str, 2),
        "texture_strength": round(tex_str, 2),
    }
    return ir
