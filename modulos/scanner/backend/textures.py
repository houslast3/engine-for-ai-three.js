"""Real surface texture & material estimation (MobileCLIP + CV descriptors) and enhanced photo patches."""
from __future__ import annotations

import base64
from typing import Any

import cv2
import numpy as np

from .clip_vocab import MATERIAL_SPECS
from .labels import get_prior


def compute_cv_texture_descriptors(rgb_patch: np.ndarray, mask: np.ndarray | None = None) -> dict[str, float]:
    """Extract fast classical CV texture statistics from an RGB crop."""
    if rgb_patch is None or rgb_patch.size == 0 or min(rgb_patch.shape[:2]) < 8:
        return {"rough_idx": 0.5, "anisotropy": 0.0, "grain_angle": 0.0, "specular": 0.0, "grid_score": 0.0, "color_std": 0.0, "lum_med": 0.5, "sat_med": 0.0}

    patch = rgb_patch
    m = mask
    if max(patch.shape[:2]) > 160:
        scale = 160.0 / max(patch.shape[:2])
        nw, nh = max(12, int(patch.shape[1] * scale)), max(12, int(patch.shape[0] * scale))
        patch = cv2.resize(patch, (nw, nh), interpolation=cv2.INTER_AREA)
        if m is not None:
            m = cv2.resize(m.astype(np.uint8), (nw, nh), interpolation=cv2.INTER_NEAREST) > 0

    gray = cv2.cvtColor(patch, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    hsv = cv2.cvtColor(patch, cv2.COLOR_RGB2HSV).astype(np.float32)
    sat = hsv[..., 1] / 255.0
    val = hsv[..., 2] / 255.0

    # Gradients (structure tensor for anisotropy & grain direction)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3))

    if m is not None and m.sum() >= 25:
        sel = m
    else:
        sel = np.ones(gray.shape, dtype=bool)

    jxx = float(np.mean(gx[sel] * gx[sel]))
    jyy = float(np.mean(gy[sel] * gy[sel]))
    jxy = float(np.mean(gx[sel] * gy[sel]))
    trace = jxx + jyy + 1e-8
    diff = np.hypot(jxx - jyy, 2.0 * jxy)
    anisotropy = float(np.clip(diff / trace, 0.0, 1.0))
    # Dominant edge/grain tangent is perpendicular to dominant gradient
    grad_ang = 0.5 * np.arctan2(2.0 * jxy, jxx - jyy)
    grain_angle = float((np.degrees(grad_ang) + 90.0) % 180.0)

    # High-frequency roughness & specular highlight fraction
    hf = float(np.median(lap[sel]))
    rough_idx = float(np.clip(hf * 9.0, 0.0, 1.0))
    specular = float(np.mean((val[sel] > 0.90) & (sat[sel] < 0.14)))

    # Orthogonal grid score (strong horizontal AND vertical gradients with low diagonal)
    abs_x = float(np.mean(np.abs(gx[sel])))
    abs_y = float(np.mean(np.abs(gy[sel])))
    grid_score = float(np.clip(min(abs_x, abs_y) / (max(abs_x, abs_y) + 1e-6), 0.0, 1.0)) * float(np.clip((abs_x + abs_y) * 3.5, 0.0, 1.0))

    color_std = float(np.std(patch[sel].astype(np.float32)) / 80.0)
    return {
        "rough_idx": rough_idx,
        "anisotropy": anisotropy,
        "grain_angle": round(grain_angle, 1),
        "specular": specular,
        "grid_score": grid_score,
        "color_std": float(np.clip(color_std, 0.0, 1.0)),
        "lum_med": float(np.median(gray[sel])),
        "sat_med": float(np.median(sat[sel])),
    }


def _refine_wood_variant(mat_id: str, lum_med: float) -> str:
    if mat_id not in ("wood_oak", "wood_walnut", "wood_dark"):
        return mat_id
    if lum_med >= 0.52:
        return "wood_oak"
    if lum_med >= 0.28:
        return "wood_walnut"
    return "wood_dark"


def estimate_surface_texture(
    rgb_patch: np.ndarray | None,
    mask: np.ndarray | None,
    raw_label: str,
    primary_rgb: list[int],
    clip_emb: np.ndarray | None = None,
    model_manager: Any = None,
    allowed_override: tuple[str, ...] | None = None,
    default_override: str | None = None,
) -> dict[str, Any]:
    """Estimate material & texture specification using MobileCLIP + CV texture descriptors + class priors."""
    prior = get_prior(raw_label)
    allowed = allowed_override if allowed_override is not None else prior.allowed_materials
    default_mat = default_override or prior.default_material or "plaster_matte"
    desc = compute_cv_texture_descriptors(rgb_patch, mask) if rgb_patch is not None else {
        "rough_idx": 0.4, "anisotropy": 0.1, "grain_angle": 0.0, "specular": 0.0,
        "grid_score": 0.0, "color_std": 0.2,
        "lum_med": (0.2126 * primary_rgb[0] + 0.7152 * primary_rgb[1] + 0.0722 * primary_rgb[2]) / 255.0,
        "sat_med": (max(primary_rgb) - min(primary_rgb)) / max(1.0, float(max(primary_rgb))),
    }

    mat_id = default_mat
    conf = 0.55
    source = "cv+prior"

    if clip_emb is not None and model_manager is not None:
        keys = allowed if allowed else tuple(MATERIAL_SPECS.keys())
        top = model_manager.classify_clip(clip_emb, "mat", allowed_keys=keys, temp=26.0, top_k=3)
        if top:
            # Blend MobileCLIP prob with gentle CV compatibility bonus
            best_score = -1.0
            for mk, mp, _ in top:
                bonus = 0.0
                if mk.startswith("wood") and desc["anisotropy"] > 0.28:
                    bonus += 0.10
                if mk == "tile" and desc["grid_score"] > 0.45 and desc["specular"] > 0.02:
                    bonus += 0.12
                if mk in ("fabric_linen", "fabric_boucle", "rug_woven") and desc["rough_idx"] > 0.35 and desc["specular"] < 0.02:
                    bonus += 0.08
                if mk in ("plaster_matte", "plastic_matte") and desc["rough_idx"] < 0.22 and desc["color_std"] < 0.20:
                    bonus += 0.10
                if mk in ("glass", "screen_glass", "ceramic", "marble", "metal_brushed") and desc["specular"] > 0.03:
                    bonus += 0.08
                if mk == "brick" and desc["grid_score"] > 0.50 and desc["rough_idx"] > 0.45:
                    bonus += 0.12
                if mk == default_mat:
                    bonus += 0.06
                tot_s = mp + bonus
                if tot_s > best_score:
                    best_score = tot_s
                    mat_id = mk
                    conf = float(np.clip(mp * 0.85 + 0.15, 0.35, 0.96))
            source = "mobileclip+cv"
    else:
        # Pure CV refinement within allowed materials
        if default_mat == "wood_planks" and desc["grid_score"] > 0.55 and desc["anisotropy"] < 0.20 and desc["sat_med"] < 0.14:
            mat_id = "tile" if "tile" in (allowed or ("tile",)) else default_mat
        elif default_mat == "plaster_matte" and desc["rough_idx"] > 0.55 and desc["grid_score"] > 0.50:
            mat_id = "brick" if "brick" in (allowed or ("brick",)) else default_mat

    # Match wood tone to actual recovered luminance
    mat_id = _refine_wood_variant(mat_id, (0.2126 * primary_rgb[0] + 0.7152 * primary_rgb[1] + 0.0722 * primary_rgb[2]) / 255.0)
    spec = MATERIAL_SPECS.get(mat_id, MATERIAL_SPECS["plaster_matte"])

    # Modulate roughness & bump slightly from real measured surface variance
    roughness = float(np.clip(spec["roughness"] + (desc["rough_idx"] - 0.35) * 0.16 - desc["specular"] * 0.35, 0.06, 0.97))
    bump_scale = float(np.clip(spec["bump_scale"] * (0.75 + 0.75 * desc["rough_idx"]), 0.0, 0.045))

    return {
        "material_id": mat_id,
        "material_pt": spec["label_pt"],
        "pattern": spec["pattern"],
        "confidence": round(conf, 3),
        "source": source,
        "roughness": round(roughness, 2),
        "metalness": round(float(spec["metalness"]), 2),
        "bump_scale": round(bump_scale, 4),
        "repeat": round(float(spec["repeat"]), 2),
        "grain_angle_deg": desc["grain_angle"],
        "bevel_m": round(float(spec["bevel_m"]), 4),
        "cv_anisotropy": round(desc["anisotropy"], 2),
        "cv_roughness": round(desc["rough_idx"], 2),
        "patch_b64": None,
    }


def flatten_illumination_rgb(rgb: np.ndarray, strength: float = 0.65) -> np.ndarray:
    """Gentle single-scale Retinex shadow/gradient flattening in CIE Lab to recover clean albedo."""
    if rgb is None or rgb.size == 0 or min(rgb.shape[:2]) < 12 or strength <= 0.01:
        return rgb
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    L = lab[..., 0]
    sigma = max(12.0, min(rgb.shape[:2]) * 0.28)
    illum = cv2.GaussianBlur(L, (0, 0), sigmaX=sigma, sigmaY=sigma)
    target = float(np.clip(np.percentile(L, 62), 70.0, 215.0))
    L_flat = L * (target / np.maximum(illum, 28.0))
    L_out = np.clip((1.0 - strength) * L + strength * L_flat, 4.0, 252.0)
    lab[..., 0] = L_out
    return cv2.cvtColor(lab.astype(np.uint8), cv2.COLOR_LAB2RGB)


def extract_enhanced_photo_patch(
    rgb: np.ndarray,
    bbox_px: list[int],
    raw_label: str,
    max_side: int = 224,
    inset_frac: float = 0.06,
    seg_mask: np.ndarray | None = None,
) -> str | None:
    """Extract, denoise, flatten illumination, and sharpen a compact real JPEG texture patch.

    Used for visually distinctive flat items where the real photo texture shines dramatically:
    framed artwork/paintings, blackboards/whiteboards, rugs/carpets (when patterned), TV/monitors.
    """
    if raw_label not in ("Picture/Frame", "Blackboard/Whiteboard", "Carpet", "Monitor/TV", "Curtain"):
        return None
    h, w = rgb.shape[:2]
    x1, y1, x2, y2 = bbox_px
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    bw, bh = x2 - x1, y2 - y1
    if bw < 28 or bh < 24:
        return None
    # Slightly inset to trim outer frame/wall edges
    ins = 0.09 if raw_label == "Picture/Frame" else (0.10 if raw_label == "Carpet" else inset_frac)
    ix1 = max(x1, int(x1 + bw * ins))
    iy1 = max(y1, int(y1 + bh * ins))
    ix2 = min(x2, int(x2 - bw * ins))
    iy2 = min(y2, int(y2 - bh * ins))
    if ix2 - ix1 < 20 or iy2 - iy1 < 20:
        return None

    crop = rgb[iy1:iy2, ix1:ix2].copy()
    if raw_label == "Monitor/TV":
        # Only embed TV patch if screen actually shows vivid content (otherwise clean dark glossy glass looks nicer)
        if float(np.std(crop)) < 26.0 and float(np.mean(crop)) < 48.0:
            return None
    if raw_label == "Carpet":
        # For carpets, pick the cleanest unoccluded strip using seg_mask (avoids bed/sofa/dresser streaks).
        # If heavily occluded or mostly uniform, return None so the seamless procedural rug_woven texture is used.
        ch, cw = crop.shape[:2]
        sm = None
        if seg_mask is not None and seg_mask.shape[0] == bh and seg_mask.shape[1] == bw:
            sm = seg_mask[iy1 - y1 : iy2 - y1, ix1 - x1 : ix2 - x1].astype(bool)
        if sm is not None:
            # Restrict to lower portion first (foreground rug in front of bed/sofa)
            y0 = int(ch * 0.45) if ch > 44 else 0
            sub_c = crop[y0:ch, :]
            sub_m = sm[y0:ch, :]
            # Also try eroding mask slightly to stay away from dark furniture contact edges
            k = np.ones((5, 5), np.uint8)
            er = cv2.erode(sub_m.astype(np.uint8), k, iterations=1).astype(bool)
            if er.mean() >= 0.35:
                sub_m = er
            # Find cleanest horizontal contiguous window >= 35% of strip width with >= 90% valid rug pixels
            col_ok = sub_m.mean(axis=0) >= 0.88
            best_l, best_r = 0, 0
            cur_l = None
            for ci, ok in enumerate(col_ok):
                if ok and cur_l is None:
                    cur_l = ci
                elif not ok and cur_l is not None:
                    if ci - cur_l > best_r - best_l:
                        best_l, best_r = cur_l, ci
                    cur_l = None
            if cur_l is not None and len(col_ok) - cur_l > best_r - best_l:
                best_l, best_r = cur_l, len(col_ok)
            if (best_r - best_l) < max(36, int(cw * 0.34)):
                return None
            crop = sub_c[:, best_l:best_r].copy()
            cm = sub_m[:, best_l:best_r]
            if not cm.all():
                med = np.median(crop[cm], axis=0).astype(np.uint8)
                crop[~cm] = med
            # Check luminance/color std only on valid unoccluded rug pixels — skip plain solid rugs
            hsv_s = cv2.cvtColor(crop, cv2.COLOR_RGB2HSV)
            if float(np.std(crop)) < 22.0 and float(np.std(hsv_s[:, :, 0])) < 8.0:
                return None
        else:
            if ch > 40:
                crop = crop[int(ch * 0.50) : ch, :]
            if float(np.std(crop)) < 24.0:
                return None

    # Resize to compact square/aspect patch
    ch, cw = crop.shape[:2]
    scale = min(1.0, max_side / max(ch, cw))
    nw, nh = max(24, int(round(cw * scale))), max(24, int(round(ch * scale)))
    crop = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_AREA)

    # Edge-preserving denoise + Retinex illumination flattening + subtle unsharp mask
    crop = cv2.bilateralFilter(crop, d=5, sigmaColor=24, sigmaSpace=4)
    crop = flatten_illumination_rgb(crop, strength=0.42 if raw_label != "Picture/Frame" else 0.22)
    # Subtle micro-contrast CLAHE on L channel
    lab = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB)
    clahe = cv2.createCLAHE(clipLimit=1.6, tileGridSize=(4, 4))
    lab[..., 0] = clahe.apply(lab[..., 0])
    crop = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    blur = cv2.GaussianBlur(crop, (0, 0), 1.0)
    crop = cv2.addWeighted(crop, 1.25, blur, -0.25, 0)

    # For tileable textiles (Carpet / Curtain), gently mirror-blend edges so tiling looks seamless
    if raw_label in ("Carpet", "Curtain") and min(nh, nw) >= 48:
        crop = _make_seamless_tile(crop, border_frac=0.14)

    ok, buf = cv2.imencode(".jpg", cv2.cvtColor(crop, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 80])
    if not ok:
        return None
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def _make_seamless_tile(img: np.ndarray, border_frac: float = 0.14) -> np.ndarray:
    """Create a smooth seamless tile via half-roll + cosine feather blend across the seam."""
    h, w = img.shape[:2]
    f = img.astype(np.float32)
    rolled = np.roll(np.roll(f, h // 2, axis=0), w // 2, axis=1)
    # Raised-cosine diamond mask: 1 in center of original, 0 at borders (uses rolled center)
    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
    wx = np.clip((1.0 - np.abs(xx)) / max(border_frac * 2.0, 0.15), 0.0, 1.0)
    wy = np.clip((1.0 - np.abs(yy)) / max(border_frac * 2.0, 0.15), 0.0, 1.0)
    mask = (0.5 - 0.5 * np.cos(np.pi * wx)) * (0.5 - 0.5 * np.cos(np.pi * wy))
    mask = mask[..., None]
    out = f * mask + rolled * (1.0 - mask)
    return np.clip(out, 0, 255).astype(np.uint8)
