"""Parameterized compound sub-primitive decomposition driven by measured bounds, real colors, and estimated materials."""
from __future__ import annotations

import math
from typing import Any


def _r(v: float) -> float:
    return round(float(v), 3)


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(v)))


def _darken(hex_color: str, factor: float = 0.72) -> str:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return hex_color
    rgb = [int(h[i : i + 2], 16) for i in (0, 2, 4)]
    rgb = [int(_clamp(c * factor, 0, 255)) for c in rgb]
    return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"


def _lighten(hex_color: str, factor: float = 1.22) -> str:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return hex_color
    rgb = [int(h[i : i + 2], 16) for i in (0, 2, 4)]
    rgb = [int(_clamp(c + (255 - c) * (factor - 1.0), 0, 255)) for c in rgb]
    return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"


def _hex_lum(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return 0.5
    r, g, b = [int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _hex_dist(a: str, b: str) -> float:
    ha, hb = a.lstrip("#"), b.lstrip("#")
    if len(ha) != 6 or len(hb) != 6:
        return 0.0
    ra, ga, ba = [int(ha[i : i + 2], 16) for i in (0, 2, 4)]
    rb, gb, bb = [int(hb[i : i + 2], 16) for i in (0, 2, 4)]
    return ((ra - rb) ** 2 + (ga - gb) ** 2 + (ba - bb) ** 2) ** 0.5


def _pick_distinct(palette: list[dict[str, Any]], avoid: str, fallback: str, min_dist: float = 42.0) -> str:
    for item in palette:
        hx = item.get("hex", "")
        if hx and _hex_dist(hx, avoid) >= min_dist:
            return hx
    return fallback


def _wood_for_hex(hex_color: str) -> str:
    lum = _hex_lum(hex_color)
    return "wood_oak" if lum >= 0.48 else ("wood_walnut" if lum >= 0.22 else "wood_dark")


def _soft_mat(tex_mat: str | None) -> str:
    if tex_mat in ("fabric_velvet", "fabric_linen", "fabric_boucle", "leather"):
        return tex_mat
    return "fabric_linen"


def decompose_object(
    template: str | None,
    size_whd: list[float],
    colors: dict[str, Any],
    hints: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Return a list of primitive specs in LOCAL coordinates centered in XZ with base at y = 0.
    Local +Z faces forward (toward the room / viewer), local -Z faces back (toward the wall).
    """
    w, h, d = [float(v) for v in size_whd]
    hints = hints or {}
    primary = colors.get("primary_hex", "#b8b8b8")
    palette = colors.get("palette", [])
    top_hex = colors.get("top_hex") or primary
    mid_hex = colors.get("mid_hex") or primary
    bot_hex = colors.get("bottom_hex") or primary
    mh = colors.get("material_hint", {})
    tex = colors.get("texture") or {}
    tex_mat = tex.get("material_id")
    patch_b64 = tex.get("patch_b64")
    rough = mh.get("roughness", tex.get("roughness", 0.72))

    if template == "bed":
        duvet = mid_hex if _hex_dist(mid_hex, top_hex) > 25 else primary
        headboard_col = top_hex if _hex_dist(top_hex, duvet) > 35 else _pick_distinct(palette, duvet, "#7a563c", 35)
        frame_col = _darken(headboard_col, 0.88) if _hex_lum(headboard_col) > 0.2 else headboard_col
        sheet_col = _lighten(
            _pick_distinct(palette, duvet, "#eeeae2", 65) if _hex_lum(duvet) < 0.45 else "#f2efe8",
            1.16,
        )
        wood_m = _wood_for_hex(headboard_col)
        leg_h = _clamp(h * 0.16, 0.10, 0.20)
        base_h = _clamp(h * 0.12, 0.08, 0.16)
        matt_h = _clamp(h * 0.22, 0.16, 0.26)
        hb_h = _clamp(h, 0.75, 1.32)
        hb_d = _clamp(d * 0.04, 0.055, 0.10)
        leg_r = 0.028
        parts = [
            {"type": "cylinder", "part": "leg_fl", "position": [_r(-w / 2 + 0.08), 0, _r(d / 2 - 0.08)], "radiusTop": leg_r, "radiusBottom": leg_r * 0.78, "height": _r(leg_h), "anchor": "bottom", "color": frame_col, "material": wood_m},
            {"type": "cylinder", "part": "leg_fr", "position": [_r(w / 2 - 0.08), 0, _r(d / 2 - 0.08)], "radiusTop": leg_r, "radiusBottom": leg_r * 0.78, "height": _r(leg_h), "anchor": "bottom", "color": frame_col, "material": wood_m},
            {"type": "cylinder", "part": "leg_bl", "position": [_r(-w / 2 + 0.08), 0, _r(-d / 2 + 0.08)], "radiusTop": leg_r, "radiusBottom": leg_r * 0.78, "height": _r(leg_h), "anchor": "bottom", "color": frame_col, "material": wood_m},
            {"type": "cylinder", "part": "leg_br", "position": [_r(w / 2 - 0.08), 0, _r(-d / 2 + 0.08)], "radiusTop": leg_r, "radiusBottom": leg_r * 0.78, "height": _r(leg_h), "anchor": "bottom", "color": frame_col, "material": wood_m},
            {"type": "roundedBox", "part": "frame", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(base_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": frame_col, "material": wood_m},
            {"type": "roundedBox", "part": "headboard", "position": [0, _r(leg_h * 0.75), _r(-d / 2 + hb_d / 2)], "size": [_r(w * 1.02), _r(hb_h - leg_h * 0.75), _r(hb_d)], "radius": 0.018, "anchor": "bottom", "color": headboard_col, "material": wood_m},
            {"type": "roundedBox", "part": "mattress", "position": [0, _r(leg_h + base_h), _r(hb_d * 0.4)], "size": [_r(w * 0.94), _r(matt_h), _r(d - hb_d - 0.04)], "radius": 0.045, "anchor": "bottom", "color": sheet_col, "material": "fabric_linen"},
            {"type": "roundedBox", "part": "duvet", "position": [0, _r(leg_h + base_h + 0.01), _r(d * 0.14)], "size": [_r(w * 0.99), _r(matt_h * 1.09), _r((d - hb_d) * 0.72)], "radius": 0.068, "anchor": "bottom", "color": duvet, "material": _soft_mat(tex_mat)},
            # Folded sheet cuff
            {"type": "roundedBox", "part": "sheet_fold", "position": [0, _r(leg_h + base_h + matt_h * 0.88), _r(-d * 0.16)], "size": [_r(w * 0.97), 0.055, _r(d * 0.10)], "radius": 0.024, "anchor": "bottom", "color": sheet_col, "material": "fabric_linen"},
        ]
        runner_col = _pick_distinct(palette, duvet, "", 55)
        if runner_col and _hex_dist(runner_col, headboard_col) > 35:
            parts.append({
                "type": "roundedBox", "part": "throw_blanket",
                "position": [0, _r(leg_h + base_h + matt_h * 0.95), _r(d * 0.30)],
                "size": [_r(w * 1.00), 0.052, _r(d * 0.15)],
                "radius": 0.024, "anchor": "bottom", "color": runner_col, "material": "fabric_boucle",
            })
        return parts

    if template in ("couch", "armchair"):
        body = primary
        mat = _soft_mat(tex_mat if tex_mat in ("fabric_velvet", "fabric_linen", "fabric_boucle", "leather") else "fabric_velvet")
        leg_col = bot_hex if _hex_dist(bot_hex, body) > 40 else "#4a382b"
        leg_m = _wood_for_hex(leg_col)
        leg_h = _clamp(h * 0.16, 0.09, 0.16)
        base_h = _clamp(h * 0.20, 0.13, 0.22)
        seat_h = _clamp(h * 0.19, 0.12, 0.19)
        arm_w = _clamp(w * 0.11 if template == "armchair" else w * 0.085, 0.09, 0.17)
        arm_h = _clamp(h * 0.62, 0.44, 0.62)
        back_d = _clamp(d * 0.24, 0.16, 0.24)
        back_h = _clamp(h - leg_h, 0.54, 0.86)
        inner_w = max(0.32, w - 2 * arm_w)
        n_cush = 1 if template == "armchair" else (3 if w >= 1.65 else (2 if w >= 1.15 else 1))
        cush_w = inner_w / n_cush - 0.015
        parts = [
            {"type": "roundedBox", "part": "base", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(base_h), _r(d)], "radius": 0.022, "anchor": "bottom", "color": _darken(body, 0.92), "material": mat},
            {"type": "roundedBox", "part": "backrest", "position": [0, _r(leg_h), _r(-d / 2 + back_d / 2)], "size": [_r(w), _r(back_h), _r(back_d)], "radius": 0.048, "anchor": "bottom", "color": _darken(body, 0.96), "material": mat},
            {"type": "roundedBox", "part": "arm_left", "position": [_r(-w / 2 + arm_w / 2), _r(leg_h), 0], "size": [_r(arm_w), _r(arm_h), _r(d)], "radius": 0.042, "anchor": "bottom", "color": body, "material": mat},
            {"type": "roundedBox", "part": "arm_right", "position": [_r(w / 2 - arm_w / 2), _r(leg_h), 0], "size": [_r(arm_w), _r(arm_h), _r(d)], "radius": 0.042, "anchor": "bottom", "color": body, "material": mat},
        ]
        for i in range(n_cush):
            cx = -inner_w / 2 + (i + 0.5) * (inner_w / n_cush)
            parts.append({"type": "roundedBox", "part": f"seat_{i + 1}", "position": [_r(cx), _r(leg_h + base_h), _r(back_d * 0.42)], "size": [_r(cush_w), _r(seat_h), _r(d - back_d - 0.02)], "radius": 0.052, "anchor": "bottom", "color": _lighten(body, 1.07), "material": mat})
            parts.append({"type": "cushion", "part": f"back_cushion_{i + 1}", "position": [_r(cx), _r(leg_h + base_h + seat_h - 0.02), _r(-d / 2 + back_d + 0.04)], "size": [_r(cush_w), _r(max(0.28, back_h - base_h - seat_h + 0.08)), 0.16], "puff": 0.22, "anchor": "bottom", "color": body, "material": mat})
        for sx in (-1, 1):
            for sz in (-1, 1):
                parts.append({"type": "cylinder", "part": "leg", "position": [_r(sx * (w / 2 - 0.09)), 0, _r(sz * (d / 2 - 0.09))], "radiusTop": 0.026, "radiusBottom": 0.017, "height": _r(leg_h), "anchor": "bottom", "color": leg_col, "material": leg_m})
        return parts

    if template == "office_chair":
        body = top_hex if _hex_dist(top_hex, bot_hex) > 20 else primary
        mat = _soft_mat(tex_mat) if tex_mat in ("fabric_linen", "leather") else "fabric_linen"
        base_col = "#25282e"
        seat_y = _clamp(h * 0.46, 0.40, 0.52)
        seat_h = _clamp(h * 0.08, 0.055, 0.09)
        back_h = _clamp(h - seat_y, 0.38, 0.58)
        star_r = _clamp(min(w, d) * 0.46, 0.24, 0.32)
        parts = [
            {"type": "roundedBox", "part": "seat", "position": [0, _r(seat_y), 0], "size": [_r(w * 0.88), _r(seat_h), _r(d * 0.84)], "radius": 0.032, "anchor": "bottom", "color": body, "material": mat},
            {"type": "roundedBox", "part": "backrest", "position": [0, _r(seat_y + seat_h * 0.4), _r(-d * 0.38)], "size": [_r(w * 0.80), _r(back_h), 0.06], "radius": 0.035, "rotation": [-0.11, 0, 0], "anchor": "bottom", "color": body, "material": mat},
            {"type": "cylinder", "part": "gas_lift", "position": [0, 0.06, 0], "radius": 0.026, "height": _r(seat_y - 0.06), "anchor": "bottom", "color": base_col, "material": "metal_dark"},
            {"type": "roundedBox", "part": "arm_l", "position": [_r(-w * 0.45), _r(seat_y + seat_h + 0.14), -0.02], "size": [0.05, 0.03, _r(d * 0.48)], "radius": 0.012, "anchor": "bottom", "color": base_col, "material": "plastic_matte"},
            {"type": "roundedBox", "part": "arm_r", "position": [_r(w * 0.45), _r(seat_y + seat_h + 0.14), -0.02], "size": [0.05, 0.03, _r(d * 0.48)], "radius": 0.012, "anchor": "bottom", "color": base_col, "material": "plastic_matte"},
            {"type": "cylinder", "part": "arm_post_l", "position": [_r(-w * 0.44), _r(seat_y + 0.02), -0.02], "radius": 0.013, "height": 0.18, "anchor": "bottom", "color": base_col, "material": "metal_dark"},
            {"type": "cylinder", "part": "arm_post_r", "position": [_r(w * 0.44), _r(seat_y + 0.02), -0.02], "radius": 0.013, "height": 0.18, "anchor": "bottom", "color": base_col, "material": "metal_dark"},
        ]
        for i in range(5):
            ang = i * 2.0 * math.pi / 5.0
            sx, sz = math.cos(ang) * star_r * 0.5, math.sin(ang) * star_r * 0.5
            parts.append({"type": "roundedBox", "part": f"spoke_{i}", "position": [_r(sx), 0.045, _r(sz)], "size": [_r(star_r), 0.03, 0.034], "radius": 0.008, "rotation": [0, _r(-ang), 0], "anchor": "bottom", "color": base_col, "material": "metal_dark"})
        return parts

    if template == "chair":
        if w >= 0.64 and d >= 0.64:
            return decompose_object("armchair", [w, h, d], colors, hints)
        body = top_hex if _hex_dist(top_hex, bot_hex) > 25 else primary
        leg_col = bot_hex if _hex_lum(bot_hex) < 0.38 else _darken(body, 0.65)
        seat_mat = tex_mat or _wood_for_hex(body)
        leg_mat = "metal_dark" if _hex_lum(leg_col) < 0.25 else _wood_for_hex(leg_col)
        seat_y = _clamp(h * 0.52, 0.39, 0.48)
        seat_h = _clamp(h * 0.055, 0.032, 0.065)
        back_h = _clamp(h - seat_y - 0.04, 0.28, 0.44)
        parts = [
            {"type": "roundedBox", "part": "seat", "position": [0, _r(seat_y), 0], "size": [_r(w * 0.90), _r(seat_h), _r(d * 0.86)], "radius": 0.020, "anchor": "bottom", "color": body, "material": seat_mat},
            {"type": "roundedBox", "part": "backrest", "position": [0, _r(seat_y + seat_h + back_h * 0.25), _r(-d * 0.39)], "size": [_r(w * 0.84), _r(back_h * 0.72), 0.038], "radius": 0.018, "rotation": [-0.08, 0, 0], "anchor": "bottom", "color": body, "material": seat_mat},
        ]
        # 4 sturdy legs (back 2 continue up to support backrest)
        ix, iz = w * 0.38, d * 0.36
        for sx in (-1, 1):
            parts.append({"type": "cylinder", "part": "leg_f", "position": [_r(sx * ix), 0, _r(iz)], "radius": 0.016, "height": _r(seat_y), "anchor": "bottom", "color": leg_col, "material": leg_mat})
            parts.append({"type": "cylinder", "part": "leg_b", "position": [_r(sx * ix), 0, _r(-iz)], "radius": 0.016, "height": _r(h * 0.92), "anchor": "bottom", "color": leg_col, "material": leg_mat})
        return parts

    if template == "stool":
        top_col = top_hex or primary
        leg_col = bot_hex if _hex_dist(bot_hex, top_col) > 30 else "#3c3530"
        rad = min(w, d) / 2.0
        return [
            {"type": "cylinder", "part": "seat", "position": [0, _r(h - 0.06), 0], "radius": _r(rad), "height": 0.06, "anchor": "bottom", "color": top_col, "material": tex_mat or _wood_for_hex(top_col)},
            {"type": "cylinder", "part": "leg_1", "position": [_r(-rad * 0.55), 0, _r(rad * 0.55)], "radius": 0.017, "height": _r(h - 0.06), "anchor": "bottom", "color": leg_col, "material": _wood_for_hex(leg_col)},
            {"type": "cylinder", "part": "leg_2", "position": [_r(rad * 0.55), 0, _r(rad * 0.55)], "radius": 0.017, "height": _r(h - 0.06), "anchor": "bottom", "color": leg_col, "material": _wood_for_hex(leg_col)},
            {"type": "cylinder", "part": "leg_3", "position": [_r(-rad * 0.55), 0, _r(-rad * 0.55)], "radius": 0.017, "height": _r(h - 0.06), "anchor": "bottom", "color": leg_col, "material": _wood_for_hex(leg_col)},
            {"type": "cylinder", "part": "leg_4", "position": [_r(rad * 0.55), 0, _r(-rad * 0.55)], "radius": 0.017, "height": _r(h - 0.06), "anchor": "bottom", "color": leg_col, "material": _wood_for_hex(leg_col)},
        ]

    if template in ("desk", "coffee_table"):
        top_col = top_hex if _hex_lum(top_hex) > 0.25 else primary
        leg_col = bot_hex if _hex_dist(bot_hex, top_col) > 40 else _darken(top_col, 0.48)
        top_mat = tex_mat or _wood_for_hex(top_col)
        leg_mat = "metal_dark" if _hex_lum(leg_col) < 0.24 else _wood_for_hex(leg_col)
        top_h = _clamp(h * 0.055, 0.026, 0.052)
        leg_h = max(0.15, h - top_h)
        is_round = hints.get("shape_hint") == "round" or (0.82 <= w / max(d, 0.01) <= 1.22 and max(w, d) <= 0.72)
        if is_round:
            rad = (w + d) / 4.0
            parts = [{"type": "cylinder", "part": "tabletop", "position": [0, _r(leg_h), 0], "radius": _r(rad), "height": _r(top_h), "anchor": "bottom", "color": top_col, "material": top_mat}]
            for a_idx in range(3):
                ang = a_idx * 2.0 * math.pi / 3.0 + 0.3
                lx, lz = math.cos(ang) * rad * 0.62, math.sin(ang) * rad * 0.62
                parts.append({"type": "cylinder", "part": f"leg_{a_idx + 1}", "position": [_r(lx), 0, _r(lz)], "radiusTop": 0.020, "radiusBottom": 0.014, "height": _r(leg_h), "anchor": "bottom", "color": leg_col, "material": leg_mat})
            return parts
        is_oval = hints.get("shape_hint") == "oval" or (template == "coffee_table" and 1.35 <= w / max(d, 0.01) <= 2.15)
        leg_r = _clamp(min(w, d) * 0.032, 0.016, 0.028)
        parts = []
        if is_oval:
            parts.append({"type": "cylinder", "part": "tabletop", "position": [0, _r(leg_h), 0], "radius": 0.5, "height": _r(top_h), "scale": [_r(w), 1, _r(d)], "anchor": "bottom", "color": top_col, "material": top_mat})
        else:
            parts.append({"type": "roundedBox", "part": "tabletop", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(top_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": top_col, "material": top_mat})
            # Subtle apron frame under tabletop
            parts.append({"type": "roundedBox", "part": "apron", "position": [0, _r(leg_h - 0.045), 0], "size": [_r(w * 0.88), 0.045, _r(d * 0.82)], "radius": 0.006, "anchor": "bottom", "color": _darken(top_col, 0.88), "material": top_mat})
        inset_x = _clamp(w * 0.07, 0.04, 0.14) if not is_oval else w * 0.24
        inset_z = _clamp(d * 0.10, 0.04, 0.10) if not is_oval else d * 0.20
        for sx in (-1, 1):
            for sz in (-1, 1):
                parts.append({"type": "cylinder", "part": "leg", "position": [_r(sx * (w / 2 - inset_x)), 0, _r(sz * (d / 2 - inset_z))], "radiusTop": _r(leg_r), "radiusBottom": _r(leg_r * 0.78), "height": _r(leg_h), "anchor": "bottom", "color": leg_col, "material": leg_mat})
        return parts

    if template == "nightstand":
        body = primary
        mat = tex_mat if tex_mat and tex_mat.startswith("wood") else _wood_for_hex(body)
        trim = _darken(body, 0.80)
        leg_h = _clamp(h * 0.18, 0.07, 0.13)
        body_h = h - leg_h
        parts = [
            {"type": "roundedBox", "part": "body", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(body_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": body, "material": mat},
            {"type": "roundedBox", "part": "drawer_front", "position": [0, _r(leg_h + body_h * 0.54), _r(d / 2 + 0.006)], "size": [_r(w * 0.88), _r(body_h * 0.36), 0.016], "radius": 0.006, "anchor": "bottom", "color": _lighten(body, 1.09), "material": mat},
            {"type": "cylinder", "part": "knob", "position": [0, _r(leg_h + body_h * 0.72), _r(d / 2 + 0.02)], "radius": 0.011, "height": 0.016, "rotation": [1.5708, 0, 0], "color": "#b89a5a", "material": "metal_brushed"},
            {"type": "roundedBox", "part": "niche", "position": [0, _r(leg_h + body_h * 0.08), _r(d / 2 - 0.008)], "size": [_r(w * 0.84), _r(body_h * 0.36), 0.028], "radius": 0.004, "anchor": "bottom", "color": trim, "material": mat},
        ]
        for sx in (-1, 1):
            for sz in (-1, 1):
                parts.append({"type": "cylinder", "part": "leg", "position": [_r(sx * (w / 2 - 0.045)), 0, _r(sz * (d / 2 - 0.045))], "radiusTop": 0.017, "radiusBottom": 0.012, "height": _r(leg_h), "anchor": "bottom", "color": trim, "material": mat})
        return parts

    if template == "tv_stand":
        body = primary
        mat = tex_mat if tex_mat and tex_mat.startswith("wood") else _wood_for_hex(body)
        leg_h = _clamp(h * 0.24, 0.10, 0.18)
        body_h = h - leg_h
        parts = [
            {"type": "roundedBox", "part": "carcass", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(body_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": body, "material": mat},
            # Center open media cubby + 2 side doors
            {"type": "roundedBox", "part": "cubby", "position": [0, _r(leg_h + 0.04), _r(d / 2 - 0.01)], "size": [_r(w * 0.32), _r(body_h - 0.08), 0.025], "radius": 0.004, "anchor": "bottom", "color": _darken(body, 0.45), "material": "metal_dark"},
            {"type": "roundedBox", "part": "door_l", "position": [_r(-w * 0.33), _r(leg_h + 0.02), _r(d / 2 + 0.006)], "size": [_r(w * 0.30), _r(body_h - 0.04), 0.014], "radius": 0.006, "anchor": "bottom", "color": _lighten(body, 1.07), "material": mat},
            {"type": "roundedBox", "part": "door_r", "position": [_r(w * 0.33), _r(leg_h + 0.02), _r(d / 2 + 0.006)], "size": [_r(w * 0.30), _r(body_h - 0.04), 0.014], "radius": 0.006, "anchor": "bottom", "color": _lighten(body, 1.07), "material": mat},
            {"type": "cylinder", "part": "knob_l", "position": [_r(-w * 0.21), _r(leg_h + body_h * 0.55), _r(d / 2 + 0.018)], "radius": 0.010, "height": 0.014, "rotation": [1.5708, 0, 0], "color": "#b89a5a", "material": "metal_brushed"},
            {"type": "cylinder", "part": "knob_r", "position": [_r(w * 0.21), _r(leg_h + body_h * 0.55), _r(d / 2 + 0.018)], "radius": 0.010, "height": 0.014, "rotation": [1.5708, 0, 0], "color": "#b89a5a", "material": "metal_brushed"},
        ]
        for sx in (-1, 1):
            for sz in (-1, 1):
                parts.append({"type": "cylinder", "part": "leg", "position": [_r(sx * (w / 2 - 0.10)), 0, _r(sz * (d / 2 - 0.06))], "radiusTop": 0.020, "radiusBottom": 0.014, "height": _r(leg_h), "anchor": "bottom", "color": _darken(body, 0.72), "material": mat})
        return parts

    if template in ("dresser", "cabinet"):
        if template == "cabinet" and h >= 1.50:
            return decompose_object("wardrobe" if w >= 0.90 and _hex_lum(primary) > 0.65 else "bookcase", [w, h, d], colors, hints)
        body = primary
        mat = tex_mat or _wood_for_hex(body)
        accent = _darken(body, 0.82)
        leg_h = _clamp(h * 0.12, 0.06, 0.12)
        body_h = h - leg_h
        parts = [
            {"type": "roundedBox", "part": "plinth", "position": [0, 0, 0], "size": [_r(w * 0.94), _r(leg_h), _r(d * 0.92)], "radius": 0.008, "anchor": "bottom", "color": accent, "material": mat},
            {"type": "roundedBox", "part": "carcass", "position": [0, _r(leg_h), 0], "size": [_r(w), _r(body_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": body, "material": mat},
        ]
        n_rows = 3 if h >= 0.66 else 2
        n_cols = 2 if w >= 0.95 else 1
        dh = (body_h - 0.04) / n_rows
        dw = (w - 0.04) / n_cols
        for r in range(n_rows):
            for c in range(n_cols):
                dx = -w / 2 + 0.02 + (c + 0.5) * dw
                dy = leg_h + 0.02 + r * dh
                parts.append({"type": "roundedBox", "part": f"drawer_{r}_{c}", "position": [_r(dx), _r(dy), _r(d / 2 + 0.006)], "size": [_r(dw - 0.018), _r(dh - 0.018), 0.014], "radius": 0.006, "anchor": "bottom", "color": _lighten(body, 1.07), "material": mat})
                parts.append({"type": "cylinder", "part": f"knob_{r}_{c}", "position": [_r(dx), _r(dy + dh * 0.48), _r(d / 2 + 0.018)], "radius": 0.010, "height": 0.014, "rotation": [1.5708, 0, 0], "color": "#b89a5a", "material": "metal_brushed"})
        return parts

    if template == "bookcase":
        body = primary
        mat = tex_mat or _wood_for_hex(body)
        side_t = 0.028
        back_t = 0.016
        plinth_h = _clamp(h * 0.04, 0.04, 0.08)
        parts = [
            {"type": "roundedBox", "part": "back", "position": [0, 0, _r(-d / 2 + back_t / 2)], "size": [_r(w), _r(h), back_t], "radius": 0.004, "anchor": "bottom", "color": _darken(body, 0.78), "material": mat},
            {"type": "roundedBox", "part": "side_l", "position": [_r(-w / 2 + side_t / 2), 0, 0], "size": [side_t, _r(h), _r(d)], "radius": 0.006, "anchor": "bottom", "color": body, "material": mat},
            {"type": "roundedBox", "part": "side_r", "position": [_r(w / 2 - side_t / 2), 0, 0], "size": [side_t, _r(h), _r(d)], "radius": 0.006, "anchor": "bottom", "color": body, "material": mat},
            {"type": "roundedBox", "part": "top", "position": [0, _r(h - side_t), 0], "size": [_r(w), side_t, _r(d)], "radius": 0.008, "anchor": "bottom", "color": _lighten(body, 1.05), "material": mat},
            {"type": "roundedBox", "part": "plinth", "position": [0, 0, 0], "size": [_r(w - side_t * 2), _r(plinth_h), _r(d)], "radius": 0.004, "anchor": "bottom", "color": _darken(body, 0.85), "material": mat},
        ]
        n_shelves = int(_clamp(round(h / 0.34), 3, 6))
        book_cols = [p["hex"] for p in palette[:4]] or ["#466078", "#a85c42", "#5d7a5e", "#c9a868"]
        for i in range(1, n_shelves):
            sy = plinth_h + (h - plinth_h - side_t) * (i / n_shelves)
            parts.append({"type": "roundedBox", "part": f"shelf_{i}", "position": [0, _r(sy), 0], "size": [_r(w - side_t * 2), 0.024, _r(d - back_t)], "radius": 0.004, "anchor": "bottom", "color": _lighten(body, 1.04), "material": mat})
            # Book clusters seated inside shelf
            inner_w = max(0.25, w - side_t * 2 - 0.06)
            for b in range(2):
                bw = inner_w * (0.28 + 0.08 * ((i + b) % 2))
                bh = 0.18 + 0.05 * ((i * 2 + b) % 3)
                bx = (-0.28 + 0.56 * b + 0.06 * ((i % 3) - 1)) * inner_w
                parts.append({"type": "roundedBox", "part": f"books_{i}_{b}", "position": [_r(bx), _r(sy - (h - plinth_h) / n_shelves + 0.024), _r(-0.02)], "size": [_r(bw), _r(min(bh, 0.24)), _r(max(0.10, d * 0.62))], "radius": 0.005, "anchor": "bottom", "color": book_cols[(i + b) % len(book_cols)], "material": "plaster_matte"})
        return parts

    if template == "wardrobe":
        body = primary
        mat = tex_mat or _wood_for_hex(body)
        plinth_h = _clamp(h * 0.04, 0.05, 0.09)
        body_h = h - plinth_h
        n_doors = 3 if w >= 1.55 else 2
        dw = (w - 0.03) / n_doors
        parts = [
            {"type": "roundedBox", "part": "plinth", "position": [0, 0, 0], "size": [_r(w * 0.96), _r(plinth_h), _r(d * 0.94)], "radius": 0.006, "anchor": "bottom", "color": _darken(body, 0.80), "material": mat},
            {"type": "roundedBox", "part": "carcass", "position": [0, _r(plinth_h), 0], "size": [_r(w), _r(body_h), _r(d)], "radius": 0.012, "anchor": "bottom", "color": body, "material": mat},
        ]
        for i in range(n_doors):
            dx = -w / 2 + 0.015 + (i + 0.5) * dw
            parts.append({"type": "roundedBox", "part": f"door_{i + 1}", "position": [_r(dx), _r(plinth_h + 0.015), _r(d / 2 + 0.006)], "size": [_r(dw - 0.012), _r(body_h - 0.03), 0.018], "radius": 0.006, "anchor": "bottom", "color": _lighten(body, 1.06), "material": mat})
            hx = dx + (dw * 0.36 if i % 2 == 0 else -dw * 0.36)
            parts.append({"type": "roundedBox", "part": f"handle_{i + 1}", "position": [_r(hx), _r(h * 0.48), _r(d / 2 + 0.022)], "size": [0.014, 0.22, 0.018], "radius": 0.005, "anchor": "bottom", "color": "#a8a49c", "material": "metal_brushed"})
        return parts

    if template == "curtain":
        col = _lighten(primary, 1.06)
        rod_col = "#36383e"
        n_pleats = int(_clamp(round(w / 0.14), 4, 14))
        pw = w / n_pleats
        parts = [
            {"type": "cylinder", "part": "rod", "position": [0, _r(h - 0.02), 0.02], "radius": 0.012, "height": _r(w + 0.12), "rotation": [0, 0, 1.5708], "color": rod_col, "material": "metal_dark"},
        ]
        for i in range(n_pleats):
            px = -w / 2 + (i + 0.5) * pw
            pz = 0.018 * (1 if i % 2 == 0 else -1)
            parts.append({
                "type": "cylinder", "part": f"pleat_{i}",
                "position": [_r(px), 0, _r(pz)],
                "radius": _r(pw * 0.56), "height": _r(h - 0.03),
                "anchor": "bottom", "color": col if i % 2 == 0 else _darken(col, 0.94),
                "material": "fabric_linen", "opacity": 0.90, "transparent": True,
            })
        return parts

    if template == "door":
        panel = primary
        mat = tex_mat or _wood_for_hex(panel)
        frame_c = _lighten(panel, 1.25) if _hex_lum(panel) < 0.45 else _darken(panel, 0.85)
        ft = 0.055
        return [
            {"type": "roundedBox", "part": "frame_l", "position": [_r(-w / 2 + ft / 2), 0, 0], "size": [ft, _r(h), _r(max(0.08, d))], "radius": 0.006, "anchor": "bottom", "color": frame_c, "material": mat},
            {"type": "roundedBox", "part": "frame_r", "position": [_r(w / 2 - ft / 2), 0, 0], "size": [ft, _r(h), _r(max(0.08, d))], "radius": 0.006, "anchor": "bottom", "color": frame_c, "material": mat},
            {"type": "roundedBox", "part": "frame_t", "position": [0, _r(h - ft), 0], "size": [_r(w), ft, _r(max(0.08, d))], "radius": 0.006, "anchor": "bottom", "color": frame_c, "material": mat},
            {"type": "roundedBox", "part": "leaf", "position": [0, 0, 0], "size": [_r(w - ft * 2), _r(h - ft), 0.042], "radius": 0.006, "anchor": "bottom", "color": panel, "material": mat},
            {"type": "cylinder", "part": "handle", "position": [_r(w / 2 - ft - 0.09), 0.98, 0.036], "radius": 0.014, "height": 0.11, "rotation": [0, 0, 1.5708], "color": "#c8ad6e", "material": "metal_brushed"},
        ]

    if template == "blackboard":
        slate = primary
        frame_c = "#b8bcc2"
        ft = 0.04
        parts = [
            {"type": "roundedBox", "part": "frame", "position": [0, 0, 0], "size": [_r(w), _r(h), 0.036], "radius": 0.006, "anchor": "bottom", "color": frame_c, "material": "metal_brushed"},
            {"type": "plane", "part": "board", "position": [0, _r(h / 2), 0.020], "size": [_r(max(0.1, w - ft * 2)), _r(max(0.1, h - ft * 2))], "color": slate, "material": "chalkboard", **({"patch_b64": patch_b64} if patch_b64 else {})},
            {"type": "roundedBox", "part": "tray", "position": [0, 0.01, 0.045], "size": [_r(w * 0.96), 0.028, 0.075], "radius": 0.004, "anchor": "bottom", "color": frame_c, "material": "metal_brushed"},
        ]
        return parts

    if template == "ceiling_lamp":
        is_linear = max(w, d) / max(min(w, d), 0.05) >= 1.55
        if is_linear:
            return [
                {"type": "roundedBox", "part": "housing", "position": [0, _r(h - 0.035), 0], "size": [_r(w), 0.035, _r(min(0.32, d))], "radius": 0.008, "anchor": "bottom", "color": "#e6e8ec", "material": "metal_brushed"},
                {"type": "roundedBox", "part": "diffuser", "position": [0, _r(h - 0.055), 0], "size": [_r(w * 0.94), 0.024, _r(min(0.24, d * 0.78))], "radius": 0.008, "anchor": "bottom", "color": "#fffdf8", "emissive": "#fff7e6", "emissiveIntensity": 0.85, "material": "plastic_matte"},
            ]
        rad = _clamp(min(w, d) * 0.45, 0.14, 0.34)
        return [
            {"type": "cylinder", "part": "canopy", "position": [0, _r(h - 0.03), 0], "radius": 0.08, "height": 0.03, "anchor": "bottom", "color": "#383a40", "material": "metal_dark"},
            {"type": "cylinder", "part": "cord", "position": [0, _r(max(0.08, h * 0.25)), 0], "radius": 0.008, "height": _r(max(0.05, h * 0.72)), "anchor": "bottom", "color": "#383a40", "material": "metal_dark"},
            {"type": "cylinder", "part": "shade", "position": [0, 0, 0], "radiusTop": _r(rad * 0.65), "radiusBottom": _r(rad), "height": _r(_clamp(h * 0.32, 0.08, 0.24)), "anchor": "bottom", "color": "#f6f2ea", "emissive": "#ffefd2", "emissiveIntensity": 0.75, "material": "fabric_linen"},
        ]

    if template == "ceiling_fan":
        col = primary if _hex_lum(primary) > 0.2 else "#42464e"
        mat = "metal_dark" if _hex_lum(col) < 0.35 else "metal_brushed"
        span = _clamp(max(w, d), 0.65, 1.15)
        blade_l = span * 0.46
        parts = [
            {"type": "cylinder", "part": "canopy", "position": [0, _r(h - 0.04), 0], "radius": 0.075, "height": 0.04, "anchor": "bottom", "color": col, "material": mat},
            {"type": "cylinder", "part": "rod", "position": [0, 0.09, 0], "radius": 0.014, "height": _r(max(0.08, h - 0.13)), "anchor": "bottom", "color": col, "material": mat},
            {"type": "cylinder", "part": "hub", "position": [0, 0.04, 0], "radius": 0.11, "height": 0.08, "anchor": "bottom", "color": col, "material": mat},
            {"type": "sphere", "part": "light_dome", "position": [0, 0, 0], "radius": 0.085, "scale": [1, 0.55, 1], "anchor": "bottom", "color": "#fff8ec", "emissive": "#ffefd0", "emissiveIntensity": 0.45, "material": "glass"},
        ]
        for i in range(4):
            ang = i * math.pi / 2.0
            bx, bz = math.cos(ang) * (0.08 + blade_l * 0.5), math.sin(ang) * (0.08 + blade_l * 0.5)
            parts.append({"type": "roundedBox", "part": f"blade_{i + 1}", "position": [_r(bx), 0.07, _r(bz)], "size": [_r(blade_l), 0.014, 0.11], "radius": 0.006, "rotation": [0.12, _r(-ang), 0], "anchor": "bottom", "color": _lighten(col, 1.12), "material": mat})
        return parts

    if template == "lamp":
        if hints.get("is_ceiling"):
            return decompose_object("ceiling_lamp", [w, h, d], colors, hints)
        shade_col = _lighten(top_hex or primary, 1.10)
        base_col = bot_hex if _hex_dist(bot_hex, shade_col) > 30 else _darken(shade_col, 0.68)
        is_floor = h >= 1.05
        is_arc = is_floor and w >= 0.60
        if is_arc:
            shade_r = _clamp(min(w, d) * 0.34, 0.14, 0.22)
            shade_h = _clamp(h * 0.14, 0.16, 0.26)
            return [
                {"type": "cylinder", "part": "base", "position": [_r(w * 0.32), 0, 0], "radius": 0.15, "height": 0.042, "anchor": "bottom", "color": base_col, "material": "metal_brushed"},
                {"type": "tube", "part": "arc_stem", "points": [[_r(w * 0.32), 0.04, 0], [_r(w * 0.32), _r(h * 0.72), 0], [_r(w * 0.12), _r(h * 0.99), 0], [_r(-w * 0.24), _r(h * 0.94), 0], [_r(-w * 0.28), _r(h * 0.84), 0]], "radius": 0.012, "color": base_col, "material": "metal_brushed"},
                {"type": "cylinder", "part": "shade", "position": [_r(-w * 0.28), _r(h * 0.84 - shade_h), 0], "radiusTop": _r(shade_r * 0.88), "radiusBottom": _r(shade_r), "height": _r(shade_h), "anchor": "bottom", "color": shade_col, "emissive": "#ffebc8", "emissiveIntensity": 0.38, "material": "fabric_linen"},
            ]
        if is_floor:
            shade_r = _clamp(min(w, d) * 0.42, 0.11, 0.20)
            shade_h = _clamp(h * 0.15, 0.14, 0.26)
            stem_col = base_col if _hex_lum(base_col) < 0.45 else "#26282c"
            return [
                {"type": "cylinder", "part": "base", "position": [0, 0, 0], "radius": _r(_clamp(shade_r * 0.85, 0.10, 0.16)), "height": 0.028, "anchor": "bottom", "color": stem_col, "material": "metal_dark"},
                {"type": "cylinder", "part": "stem", "position": [0, 0.028, 0], "radius": 0.012, "height": _r(h - shade_h * 0.7), "anchor": "bottom", "color": stem_col, "material": "metal_dark"},
                {"type": "cone", "part": "shade", "position": [0, _r(h - shade_h), 0], "radius": _r(shade_r), "height": _r(shade_h), "anchor": "bottom", "color": shade_col, "emissive": "#ffebc8", "emissiveIntensity": 0.30, "material": "metal_dark" if _hex_lum(shade_col) < 0.28 else "fabric_linen"},
            ]
        r_max = _clamp(min(w, d) * 0.48, 0.08, 0.19)
        base_h = h * 0.52
        shade_h = h * 0.44
        return [
            {"type": "lathe", "part": "base", "position": [0, 0, 0], "profile": [[0.0, 0.0], [r_max * 0.56, 0.0], [r_max * 0.64, base_h * 0.35], [r_max * 0.52, base_h * 0.78], [r_max * 0.24, base_h]], "anchor": "bottom", "color": base_col, "material": "ceramic"},
            {"type": "cylinder", "part": "neck", "position": [0, _r(base_h), 0], "radius": 0.012, "height": _r(h * 0.08), "anchor": "bottom", "color": "#b89a5a", "material": "metal_brushed"},
            {"type": "cylinder", "part": "shade", "position": [0, _r(h - shade_h), 0], "radiusTop": _r(r_max * 0.90), "radiusBottom": _r(r_max), "height": _r(shade_h), "anchor": "bottom", "color": shade_col, "emissive": "#ffebc8", "emissiveIntensity": 0.36, "material": "fabric_linen"},
        ]

    if template == "plant":
        leaf_col = top_hex
        pot_col = bot_hex if _hex_dist(bot_hex, leaf_col) > 35 else _pick_distinct(palette, leaf_col, "#b66a44", 35)
        r_max = _clamp(min(w, d) * 0.48, 0.07, 0.34)
        pot_h = _clamp(h * 0.28, 0.09, 0.38)
        pot_r = _clamp(r_max * 0.62, 0.06, 0.22)
        fol_h = max(0.08, h - pot_h * 0.85)
        parts = [
            {"type": "cylinder", "part": "pot", "position": [0, 0, 0], "radiusTop": _r(pot_r), "radiusBottom": _r(pot_r * 0.76), "height": _r(pot_h), "anchor": "bottom", "color": pot_col, "material": "terracotta"},
            {"type": "cylinder", "part": "pot_rim", "position": [0, _r(pot_h - 0.028), 0], "radius": _r(pot_r * 1.07), "height": 0.028, "anchor": "bottom", "color": _lighten(pot_col, 1.06), "material": "terracotta"},
            {"type": "cylinder", "part": "soil", "position": [0, _r(pot_h - 0.014), 0], "radius": _r(pot_r * 0.92), "height": 0.02, "anchor": "bottom", "color": "#3d2f24", "material": "speckled"},
            {"type": "sphere", "part": "foliage_main", "position": [0, _r(pot_h * 0.85), 0], "radius": 0.5, "scale": [_r(r_max * 1.85), _r(fol_h), _r(r_max * 1.85)], "anchor": "bottom", "color": leaf_col, "material": "foliage"},
        ]
        if h > 0.42:
            for ang, dist, rad_f, yf, cf in [
                (0.5, 0.44, 0.50, 0.22, 0.84),
                (2.4, 0.42, 0.46, 0.30, 1.12),
                (4.3, 0.38, 0.44, 0.16, 0.92),
            ]:
                fx, fz = math.cos(ang) * r_max * dist, math.sin(ang) * r_max * dist
                parts.append({"type": "sphere", "part": "foliage_lobe", "position": [_r(fx), _r(pot_h + fol_h * yf), _r(fz)], "radius": _r(r_max * rad_f), "anchor": "bottom", "color": _darken(leaf_col, cf) if cf < 1 else _lighten(leaf_col, cf), "material": "foliage"})
        return parts

    if template == "mirror":
        frame_col = _pick_distinct(palette, "#c8ccd0", "#9c7e48", 35)
        is_round = hints.get("shape_hint") == "round" or (0.72 <= w / max(h, 0.01) <= 1.32)
        if is_round:
            rad = (w + h) / 4.0
            return [
                {"type": "torus", "part": "frame", "position": [0, _r(h / 2), 0], "radius": _r(rad), "tube": 0.018, "color": frame_col, "material": "metal_brushed"},
                {"type": "cylinder", "part": "glass", "position": [0, _r(h / 2), 0], "radius": _r(rad - 0.012), "height": 0.014, "rotation": [1.5708, 0, 0], "color": "#d4dde2", "metalness": 0.88, "roughness": 0.08},
            ]
        return [
            {"type": "roundedBox", "part": "frame", "position": [0, 0, 0], "size": [_r(w), _r(h), 0.028], "radius": 0.008, "anchor": "bottom", "color": frame_col, "material": "metal_brushed"},
            {"type": "plane", "part": "glass", "position": [0, _r(h / 2), 0.016], "size": [_r(w - 0.05), _r(h - 0.05)], "color": "#d4dde2", "metalness": 0.88, "roughness": 0.08},
        ]

    if template == "frame":
        frame_col = _pick_distinct(palette, "#e4e4e2", "#a27e58", 40)
        mat_col = _lighten(primary, 1.18) if _hex_lum(primary) > 0.4 else "#eceae4"
        art_col = _pick_distinct(palette, mat_col, "#363a40", 45)
        parts = [
            {"type": "roundedBox", "part": "frame", "position": [0, 0, 0], "size": [_r(w), _r(h), 0.028], "radius": 0.005, "anchor": "bottom", "color": frame_col, "material": _wood_for_hex(frame_col)},
        ]
        if patch_b64:
            # Show the ACTUAL real denoised & contrast-enhanced photo artwork inside the frame!
            parts.append({"type": "plane", "part": "artwork", "position": [0, _r(h / 2), 0.016], "size": [_r(max(0.05, w - 0.042)), _r(max(0.05, h - 0.042))], "color": "#ffffff", "patch_b64": patch_b64, "roughness": 0.72})
        else:
            parts.append({"type": "plane", "part": "mat", "position": [0, _r(h / 2), 0.015], "size": [_r(max(0.05, w - 0.045)), _r(max(0.05, h - 0.045))], "color": mat_col, "roughness": 0.90})
            parts.append({"type": "plane", "part": "artwork", "position": [0, _r(h / 2), 0.017], "size": [_r(max(0.04, w * 0.62)), _r(max(0.04, h * 0.62))], "color": art_col, "roughness": 0.85})
        return parts

    if template == "tv":
        screen_col = "#14161a" if _hex_lum(primary) < 0.35 else primary
        stand_h = _clamp(h * 0.16, 0.05, 0.12)
        scr_h = max(0.18, h - stand_h)
        parts = [
            {"type": "roundedBox", "part": "base", "position": [0, 0, 0], "size": [_r(_clamp(w * 0.36, 0.16, 0.55)), 0.016, _r(_clamp(d, 0.10, 0.24))], "radius": 0.005, "anchor": "bottom", "color": "#202328", "material": "metal_dark"},
            {"type": "roundedBox", "part": "stand", "position": [0, 0.016, 0], "size": [_r(_clamp(w * 0.10, 0.04, 0.14)), _r(stand_h), 0.032], "radius": 0.005, "anchor": "bottom", "color": "#202328", "material": "metal_dark"},
            {"type": "roundedBox", "part": "bezel", "position": [0, _r(stand_h), 0.01], "size": [_r(w), _r(scr_h), 0.030], "radius": 0.007, "anchor": "bottom", "color": "#16181c", "material": "metal_dark"},
            {"type": "plane", "part": "screen", "position": [0, _r(stand_h + scr_h / 2), 0.026], "size": [_r(max(0.12, w - 0.024)), _r(max(0.10, scr_h - 0.024))], "color": "#ffffff" if patch_b64 else screen_col, **({"patch_b64": patch_b64, "emissive": "#ffffff", "emissiveIntensity": 0.12} if patch_b64 else {"material": "screen_glass"})},
        ]
        return parts

    if template == "pillow":
        return [
            {"type": "cushion", "part": "pillow", "position": [0, 0, 0], "size": [_r(w), _r(h), _r(d)], "puff": 0.28, "anchor": "bottom", "color": primary, "material": _soft_mat(tex_mat)},
        ]

    if template == "vase":
        rad = _clamp(min(w, d) / 2.0, 0.03, 0.14)
        return [
            {"type": "lathe", "part": "vase", "position": [0, 0, 0], "profile": [[0.0, 0.0], [rad * 0.68, 0.0], [rad * 1.0, h * 0.36], [rad * 0.86, h * 0.68], [rad * 0.44, h * 0.88], [rad * 0.56, h]], "anchor": "bottom", "color": primary, "material": tex_mat or "ceramic"},
        ]

    if template == "carpet":
        return [
            {"type": "roundedBox", "part": "rug", "position": [0, 0, 0], "size": [_r(w), 0.015, _r(d)], "radius": 0.005, "anchor": "bottom", "color": "#ffffff" if patch_b64 else primary, "material": tex_mat or "rug_woven", **({"patch_b64": patch_b64} if patch_b64 else {})},
        ]

    return []
