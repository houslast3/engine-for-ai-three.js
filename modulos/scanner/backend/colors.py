"""Color palette extraction, perceptual PT/EN naming, and material hint estimation."""
from __future__ import annotations

from typing import Any
import cv2
import numpy as np

# Reference swatches (name_en, name_pt, (R, G, B)) for readable naming in AI handoff JSON
NAMED_COLORS: list[tuple[str, str, tuple[int, int, int]]] = [
    ("white", "branco", (245, 245, 245)),
    ("off-white", "off-white", (236, 232, 224)),
    ("cream", "creme", (238, 226, 200)),
    ("ivory", "marfim", (242, 238, 222)),
    ("light beige", "bege claro", (214, 198, 174)),
    ("beige", "bege", (192, 172, 144)),
    ("sand", "areia", (184, 160, 126)),
    ("taupe", "taupe", (142, 128, 114)),
    ("light gray", "cinza claro", (198, 202, 206)),
    ("cool gray", "cinza frio", (158, 168, 176)),
    ("warm gray", "cinza quente", (156, 150, 142)),
    ("gray", "cinza", (126, 130, 136)),
    ("dark gray", "cinza escuro", (76, 80, 86)),
    ("charcoal", "grafite", (48, 50, 56)),
    ("black", "preto", (24, 24, 28)),
    ("light oak", "carvalho claro", (186, 148, 102)),
    ("natural wood", "madeira natural", (166, 124, 78)),
    ("warm oak", "carvalho quente", (156, 110, 66)),
    ("walnut", "nogueira", (96, 64, 42)),
    ("dark brown", "marrom escuro", (68, 44, 30)),
    ("brown", "marrom", (118, 78, 48)),
    ("chestnut", "castanho", (134, 82, 52)),
    ("terracotta", "terracota", (176, 102, 68)),
    ("rust", "ferrugem", (152, 72, 46)),
    ("burnt orange", "laranja queimado", (188, 96, 44)),
    ("peach", "pêssego", (224, 174, 140)),
    ("dusty rose", "rosa queimado", (192, 138, 134)),
    ("red", "vermelho", (176, 48, 48)),
    ("burgundy", "vinho", (112, 34, 44)),
    ("mustard", "mostarda", (184, 138, 52)),
    ("ochre", "ocre", (172, 126, 56)),
    ("gold", "dourado", (196, 162, 82)),
    ("brass", "latão", (166, 138, 78)),
    ("yellow", "amarelo", (228, 198, 74)),
    ("olive", "verde oliva", (112, 118, 66)),
    ("sage green", "verde sálvia", (134, 148, 132)),
    ("forest green", "verde escuro", (44, 86, 52)),
    ("leaf green", "verde folha", (72, 118, 64)),
    ("emerald teal", "verde esmeralda", (22, 108, 94)),
    ("teal", "azul petróleo", (38, 112, 118)),
    ("cyan", "ciano", (58, 168, 184)),
    ("light blue", "azul claro", (156, 188, 214)),
    ("slate blue", "azul ardósia", (96, 120, 144)),
    ("steel blue", "azul aço", (72, 104, 136)),
    ("blue", "azul", (46, 92, 162)),
    ("navy blue", "azul marinho", (24, 46, 82)),
    ("midnight blue", "azul noite", (20, 32, 58)),
    ("lavender", "lavanda", (168, 152, 196)),
    ("purple", "roxo", (108, 68, 136)),
]

_NAMED_RGB = np.array([c[2] for c in NAMED_COLORS], dtype=np.uint8).reshape(-1, 1, 3)
_NAMED_LAB = cv2.cvtColor(_NAMED_RGB, cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float32)


def rgb_to_hex(rgb: np.ndarray | list[float] | tuple[int, int, int]) -> str:
    r, g, b = [int(np.clip(round(float(v)), 0, 255)) for v in rgb[:3]]
    return f"#{r:02x}{g:02x}{b:02x}"


def name_color(rgb: tuple[int, int, int] | list[int]) -> tuple[str, str]:
    """Return (name_en, name_pt) via perceptual CIE Lab nearest swatch."""
    r, g, b = [int(np.clip(v, 0, 255)) for v in rgb[:3]]
    arr = np.array([[[r, g, b]]], dtype=np.uint8)
    lab = cv2.cvtColor(arr, cv2.COLOR_RGB2LAB).reshape(3).astype(np.float32)
    sat = (max(r, g, b) - min(r, g, b)) / (max(r, g, b) + 1e-5)
    diff = _NAMED_LAB - lab
    # Emphasize hue/chroma for saturated or dark-colored objects (e.g. navy duvet, emerald sofa, dark leaf green)
    diff[:, 1:] *= 2.4 if sat > 0.18 else 1.25
    diff[:, 0] *= 0.65 if (sat > 0.22 and max(r, g, b) < 110) else 1.0
    idx = int(np.argmin(np.sum(diff * diff, axis=1)))
    return NAMED_COLORS[idx][0], NAMED_COLORS[idx][1]


def extract_color_profile(
    rgb_pixels: np.ndarray,
    k: int = 4,
    category: str = "other",
) -> dict[str, Any]:
    """Extract dominant color, k-means palette, and rough material hints from Nx3 uint8/float RGB."""
    if rgb_pixels is None or len(rgb_pixels) == 0:
        return {
            "primary_hex": "#b8b8b8",
            "primary_rgb": [184, 184, 184],
            "primary_name_en": "light gray",
            "primary_name_pt": "cinza claro",
            "palette": [{"hex": "#b8b8b8", "rgb": [184, 184, 184], "name_en": "light gray", "name_pt": "cinza claro", "weight": 1.0}],
            "material_hint": {"roughness": 0.78, "metalness": 0.05, "opacity": 1.0, "brightness": 0.72, "texture_variance": 0.0},
        }

    pts = np.asarray(rgb_pixels, dtype=np.float32).reshape(-1, 3)
    if pts.max() <= 1.01 and len(pts) > 4:
        pts = pts * 255.0

    # Subsample for speed
    if len(pts) > 2000:
        idx = np.linspace(0, len(pts) - 1, 2000, dtype=np.int32)
        sample = pts[idx]
    else:
        sample = pts

    # Brightness & texture variance
    lum = 0.2126 * sample[:, 0] + 0.7152 * sample[:, 1] + 0.0722 * sample[:, 2]
    brightness = float(np.clip(np.median(lum) / 255.0, 0.0, 1.0))
    tex_var = float(np.clip(np.std(sample) / 90.0, 0.0, 1.0))

    # Trim cast-shadow tail & specular blowouts so we recover true lit albedo (avoids double-darkening in 3D PBR)
    if len(sample) > 40:
        lo_q = 28 if category not in ("electronics",) else 8
        hi_q = 92
        lo, hi = np.percentile(lum, [lo_q, hi_q])
        mask = (lum >= lo) & (lum <= hi)
        if mask.sum() > 20:
            core = sample[mask]
        else:
            core = sample
    else:
        core = sample

    n_clusters = int(min(max(1, k), max(1, len(core) // 12)))
    if n_clusters == 1:
        med = np.median(core, axis=0)
        rgb = [int(np.clip(round(v), 0, 255)) for v in med]
        en, pt = name_color(rgb)
        palette = [{"hex": rgb_to_hex(rgb), "rgb": rgb, "name_en": en, "name_pt": pt, "weight": 1.0}]
    else:
        criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 15, 2.0)
        _, labels, centers = cv2.kmeans(
            core.astype(np.float32), n_clusters, None, criteria, 2, cv2.KMEANS_PP_CENTERS
        )
        counts = np.bincount(labels.flatten(), minlength=n_clusters).astype(np.float32)
        weights = counts / counts.sum()
        order = np.argsort(-weights)
        palette = []
        for oi in order:
            w = float(weights[oi])
            if w < 0.04:
                continue
            rgb = [int(np.clip(round(v), 0, 255)) for v in centers[oi]]
            en, pt = name_color(rgb)
            palette.append({
                "hex": rgb_to_hex(rgb),
                "rgb": rgb,
                "name_en": en,
                "name_pt": pt,
                "weight": round(w, 3),
            })
        if not palette:
            rgb = [int(np.clip(round(v), 0, 255)) for v in centers[order[0]]]
            en, pt = name_color(rgb)
            palette = [{"hex": rgb_to_hex(rgb), "rgb": rgb, "name_en": en, "name_pt": pt, "weight": 1.0}]

    primary = palette[0]
    roughness, metalness = _estimate_material(category, primary["rgb"], brightness, tex_var)

    return {
        "primary_hex": primary["hex"],
        "primary_rgb": primary["rgb"],
        "primary_name_en": primary["name_en"],
        "primary_name_pt": primary["name_pt"],
        "palette": palette,
        "material_hint": {
            "roughness": round(roughness, 2),
            "metalness": round(metalness, 2),
            "opacity": 1.0,
            "brightness": round(brightness, 2),
            "texture_variance": round(tex_var, 2),
        },
    }


def _estimate_material(category: str, rgb: list[int], brightness: float, tex_var: float) -> tuple[float, float]:
    """Return heuristic (roughness, metalness) suitable for PBR shading."""
    r, g, b = rgb
    sat = (max(r, g, b) - min(r, g, b)) / (max(r, g, b) + 1e-5)
    if category == "textile":
        return 0.90, 0.0
    if category == "electronics":
        return 0.25 if brightness < 0.25 else 0.42, 0.35
    if category == "appliance":
        return 0.35, 0.35 if sat < 0.15 else 0.12
    if category == "lighting":
        return 0.55, 0.22 if sat < 0.22 else 0.08
    if category == "storage":
        return float(np.clip(0.62 - 0.1 * (1 - tex_var), 0.45, 0.80)), 0.04
    if category == "furniture":
        return float(np.clip(0.76 - 0.08 * brightness, 0.52, 0.88)), 0.03
    if category == "architecture":
        return float(np.clip(0.84 - 0.06 * (1 - tex_var), 0.72, 0.94)), 0.0
    if category == "decor":
        return 0.58, 0.12 if (sat > 0.25 and r > g > b and brightness > 0.35) else 0.05
    return 0.72, 0.06


def estimate_room_lighting(rgb_images: list[np.ndarray]) -> dict[str, Any]:
    """Estimate overall ambient brightness, warm/cool tint, and daylight intensity."""
    if not rgb_images:
        return {"ambient_hex": "#f5f3ef", "ambient_intensity": 0.65, "key_hex": "#fff8ee", "key_intensity": 1.15, "mood": "neutral_daylight"}

    means = []
    brights = []
    for img in rgb_images:
        small = cv2.resize(img, (160, 90), interpolation=cv2.INTER_AREA).astype(np.float32)
        lum = 0.2126 * small[..., 0] + 0.7152 * small[..., 1] + 0.0722 * small[..., 2]
        means.append(small.reshape(-1, 3).mean(axis=0))
        brights.append(np.percentile(lum, 92) / 255.0)

    avg_rgb = np.mean(means, axis=0)
    # Mix gently toward white so ambient light isn't oversaturated
    tint = 0.72 * np.array([248, 246, 244]) + 0.28 * avg_rgb
    warmth = (avg_rgb[0] - avg_rgb[2]) / 255.0
    avg_lum = float((0.2126 * avg_rgb[0] + 0.7152 * avg_rgb[1] + 0.0722 * avg_rgb[2]) / 255.0)
    peak = float(np.mean(brights))

    mood = "warm_bright" if (warmth > 0.04 and avg_lum > 0.45) else (
        "cool_bright" if (warmth < -0.02 and avg_lum > 0.45) else (
            "warm_cozy" if warmth > 0.04 else "neutral_daylight"
        )
    )
    key_rgb = [255, 248, 236] if warmth >= 0.01 else [242, 248, 255]
    return {
        "ambient_hex": rgb_to_hex(tint),
        "ambient_intensity": round(float(np.clip(0.45 + avg_lum * 0.45, 0.42, 0.88)), 2),
        "key_hex": rgb_to_hex(key_rgb),
        "key_intensity": round(float(np.clip(0.85 + peak * 0.55, 0.85, 1.45)), 2),
        "mood": mood,
        "warmth_index": round(float(warmth), 3),
    }
