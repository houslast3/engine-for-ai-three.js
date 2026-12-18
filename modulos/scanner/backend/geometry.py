"""3D reconstruction pipeline: multi-view alignment, Manhattan-world, architecture, primitive fitting & relations."""
from __future__ import annotations

import base64
import copy
import gc
import io
import math
import time
from typing import Any, Callable

import cv2
import numpy as np
from PIL import ExifTags, Image
from scipy.ndimage import gaussian_filter1d
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from .autoadjust import apply_auto_adjust
from .codegen import PRIMITIVES_API_SPEC, generate_agent_prompt, generate_threejs_script
from .colors import estimate_room_lighting, extract_color_profile, rgb_to_hex
from .config import DEFAULT_AUTO_ADJUST, MODELS, is_low_memory_host
from .decompose import decompose_object
from .ensemble import (
    fuse_detections_for_view,
    get_detection_seg_mask,
    render_segmentation_overlay,
    verify_detections_and_room_with_clip,
)
from .labels import ADE20K_OUTDOOR_NAMES, get_prior, same_conflict_group
from .models import model_manager
from .textures import estimate_surface_texture, extract_enhanced_photo_patch

_CV_TO_THREE = np.diag([1.0, -1.0, -1.0]).astype(np.float64)


def _r3(v: float) -> float:
    return round(float(v), 3)


def _rv(arr: np.ndarray | list[float], n: int = 3) -> list[float]:
    return [round(float(x), n) for x in arr]


def _encode_png_b64(bgr_or_rgb: np.ndarray, is_rgb: bool = True, max_w: int = 960, quality_jpg: int | None = None) -> str:
    h, w = bgr_or_rgb.shape[:2]
    img = bgr_or_rgb
    if w > max_w:
        nh = int(round(h * max_w / w))
        img = cv2.resize(img, (max_w, nh), interpolation=cv2.INTER_AREA)
    bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR) if is_rgb else img
    if quality_jpg is not None:
        ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, quality_jpg])
        mime = "image/jpeg"
    else:
        ok, buf = cv2.imencode(".png", bgr)
        mime = "image/png"
    if not ok:
        return ""
    return f"data:{mime};base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def _encode_depth_grid(depth: np.ndarray, grid_w: int = 220) -> dict[str, Any]:
    """Encode compact uint16 depth grid in base64 so frontend can inspect exact meters under cursor."""
    h, w = depth.shape[:2]
    gh = max(16, int(round(h * grid_w / w)))
    small = cv2.resize(depth, (grid_w, gh), interpolation=cv2.INTER_AREA).astype(np.float32)
    d_min = float(np.percentile(small, 1))
    d_max = float(np.percentile(small, 99))
    span = max(0.05, d_max - d_min)
    q = np.clip((small - d_min) / span * 65535.0, 0, 65535).astype(np.uint16)
    return {
        "w": grid_w,
        "h": gh,
        "min_m": round(d_min, 3),
        "max_m": round(d_max, 3),
        "b64_u16": base64.b64encode(q.tobytes()).decode("ascii"),
    }


def _colorize_depth(depth: np.ndarray) -> np.ndarray:
    d_min = float(np.percentile(depth, 1.5))
    d_max = float(np.percentile(depth, 98.5))
    norm = np.clip((depth - d_min) / max(0.05, d_max - d_min), 0.0, 1.0)
    # Invert so close = warm/red-yellow, far = cool/blue (intuitive for 3D scanning)
    u8 = ((1.0 - norm) * 255.0).astype(np.uint8)
    bgr = cv2.applyColorMap(u8, cv2.COLORMAP_TURBO)
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def _draw_detections_overlay(rgb: np.ndarray, detections: list[dict[str, Any]]) -> np.ndarray:
    vis = rgb.copy()
    h, w = vis.shape[:2]
    thickness = max(2, int(round(min(w, h) / 360)))
    font_scale = max(0.45, min(w, h) / 1150.0)
    for det in detections:
        x1, y1, x2, y2 = det["bbox_px"]
        src = det.get("source", "ensemble")
        cons = int(det.get("consensus_count", 1))
        if src == "segformer_rescue":
            border = (245, 158, 11)  # amber for pixel-seg rescue
            badge = " [seg]"
        elif cons >= 2:
            border = (16, 185, 129)  # emerald for multi-model consensus
            badge = f" [{cons}x]"
        else:
            col_rgb = det.get("_color_rgb") or (34, 211, 238)
            border = tuple(int(c) for c in col_rgb)
            if max(border) < 90:
                border = (34, 211, 238)
            badge = ""
        cv2.rectangle(vis, (x1, y1), (x2, y2), border, thickness)
        raw_lbl = f"{det['label_pt'].split('/')[0].strip()} {int(det['score']*100)}%{badge}"
        import unicodedata
        label = unicodedata.normalize("NFKD", raw_lbl).encode("ascii", "ignore").decode("ascii")
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, max(1, thickness - 1))
        ty = max(th + 8, y1)
        tx = max(0, min(w - tw - 10, x1))
        cv2.rectangle(vis, (tx, ty - th - 8), (tx + tw + 10, ty), (16, 20, 28), -1)
        cv2.rectangle(vis, (tx, ty - th - 8), (tx + tw + 10, ty), border, 1)
        cv2.putText(vis, label, (tx + 5, ty - 4), cv2.FONT_HERSHEY_SIMPLEX, font_scale, (242, 245, 250), max(1, thickness - 1), cv2.LINE_AA)
    return vis


def load_image_with_exif(raw_bytes: bytes, max_side: int = 1280) -> tuple[np.ndarray, float | None]:
    """Decode image bytes into RGB uint8 array (respecting EXIF orientation) and optional 35mm-equiv HFOV."""
    im = Image.open(io.BytesIO(raw_bytes))
    fov_h = None
    try:
        exif = im.getexif()
        if exif:
            tag_map = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}
            orient = tag_map.get("Orientation", 1)
            if orient == 3:
                im = im.rotate(180, expand=True)
            elif orient == 6:
                im = im.rotate(270, expand=True)
            elif orient == 8:
                im = im.rotate(90, expand=True)
            f35 = tag_map.get("FocalLengthIn35mmFilm")
            if not f35:
                ifd = exif.get_ifd(0x8769)
                if ifd:
                    f35 = {ExifTags.TAGS.get(k, k): v for k, v in ifd.items()}.get("FocalLengthIn35mmFilm")
            if f35 and 12 <= float(f35) <= 120:
                fov_h = math.degrees(2.0 * math.atan(36.0 / (2.0 * float(f35))))
    except Exception:
        pass
    im = im.convert("RGB")
    w, h = im.size
    if max(w, h) > max_side:
        scale = max_side / max(w, h)
        im = im.resize((int(round(w * scale)), int(round(h * scale))), Image.Resampling.LANCZOS)
    return np.array(im, dtype=np.uint8), fov_h


def make_intrinsics(w: int, h: int, fov_h_deg: float | None = None) -> tuple[np.ndarray, float]:
    """Return pinhole camera matrix K and horizontal FOV in degrees."""
    if fov_h_deg is None or fov_h_deg <= 0:
        # Target vertical FOV ~40 deg (realistic architectural interior framing), clamped HFOV 52..72 deg
        vfov = math.radians(40.0)
        fy = (h * 0.5) / math.tan(vfov * 0.5)
        fov_h_deg = float(np.clip(math.degrees(2.0 * math.atan((w * 0.5) / fy)), 52.0, 72.0))
    fx = (w * 0.5) / math.tan(math.radians(fov_h_deg) * 0.5)
    K = np.array([[fx, 0.0, w * 0.5], [0.0, fx, h * 0.5], [0.0, 0.0, 1.0]], dtype=np.float64)
    return K, float(fov_h_deg)


def unproject_grid(rgb: np.ndarray, depth: np.ndarray, K: np.ndarray, stride: int = 4) -> dict[str, np.ndarray]:
    """Unproject strided depth map to OpenCV-frame 3D points, normals, colors, and pixel coords."""
    h, w = depth.shape[:2]
    ys = np.arange(0, h, stride, dtype=np.int32)
    xs = np.arange(0, w, stride, dtype=np.int32)
    uu, vv = np.meshgrid(xs, ys)
    zz = depth[vv, uu].astype(np.float32)
    fx, fy, cx, cy = float(K[0, 0]), float(K[1, 1]), float(K[0, 2]), float(K[1, 2])
    xx = (uu.astype(np.float32) - cx) * zz / fx
    yy = (vv.astype(np.float32) - cy) * zz / fy
    pts_grid = np.stack([xx, yy, zz], axis=-1)  # (gh, gw, 3)

    # Surface normals via central differences (smoothed gently)
    dx = np.zeros_like(pts_grid)
    dy = np.zeros_like(pts_grid)
    dx[:, 1:-1] = pts_grid[:, 2:] - pts_grid[:, :-2]
    dy[1:-1, :] = pts_grid[2:, :] - pts_grid[:-2, :]
    nrm = np.cross(dy, dx)  # points toward -Z (camera) for front-facing surfaces
    n_len = np.linalg.norm(nrm, axis=-1, keepdims=True)
    nrm = nrm / np.maximum(n_len, 1e-6)
    # Orient all normals to face camera (-Z)
    flip = np.sum(nrm * pts_grid, axis=-1, keepdims=True) > 0
    nrm = np.where(flip, -nrm, nrm)

    # Edge-discontinuity filter (drops flying bridge pixels across depth jumps)
    dz_x = np.abs(np.diff(zz, axis=1, prepend=zz[:, :1]))
    dz_y = np.abs(np.diff(zz, axis=0, prepend=zz[:1, :]))
    valid = (zz > 0.30) & (zz < 18.0) & (dz_x < 0.08 * zz) & (dz_y < 0.08 * zz) & (n_len[..., 0] > 1e-6)
    valid[0, :] = False
    valid[-1, :] = False
    valid[:, 0] = False
    valid[:, -1] = False

    return {
        "pts_cv": pts_grid[valid].astype(np.float64),
        "nrm_cv": nrm[valid].astype(np.float64),
        "rgb": rgb[vv, uu][valid].astype(np.uint8),
        "uv": np.stack([uu[valid], vv[valid]], axis=-1).astype(np.int32),
        "pts_grid_cv": pts_grid,
        "valid_grid": valid,
        "stride": stride,
    }


def _umeyama(src: np.ndarray, dst: np.ndarray, with_scale: bool = True) -> tuple[float, np.ndarray, np.ndarray]:
    """Find s, R, t minimizing ||dst - (s * R @ src + t)||^2."""
    mu_s = src.mean(axis=0)
    mu_d = dst.mean(axis=0)
    cs = src - mu_s
    cd = dst - mu_d
    cov = (cd.T @ cs) / len(src)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1.0
    R = U @ S @ Vt
    if with_scale:
        var_s = np.sum(cs * cs) / len(src)
        s = float(np.clip(np.sum(D * np.diag(S)) / max(var_s, 1e-8), 0.72, 1.38))
    else:
        s = 1.0
    t = mu_d - s * (R @ mu_s)
    return s, R, t


def _register_pair(v_dst: dict[str, Any], v_src: dict[str, Any]) -> dict[str, Any] | None:
    """Estimate similarity transform mapping v_src OpenCV 3D points into v_dst OpenCV 3D frame."""
    g1 = cv2.cvtColor(v_dst["rgb"], cv2.COLOR_RGB2GRAY)
    g2 = cv2.cvtColor(v_src["rgb"], cv2.COLOR_RGB2GRAY)
    # Resize grayscale for fast matching
    scale1 = min(1.0, 960.0 / max(g1.shape))
    scale2 = min(1.0, 960.0 / max(g2.shape))
    g1s = cv2.resize(g1, None, fx=scale1, fy=scale1) if scale1 < 1.0 else g1
    g2s = cv2.resize(g2, None, fx=scale2, fy=scale2) if scale2 < 1.0 else g2

    sift = cv2.SIFT_create(nfeatures=2400)
    kp1, des1 = sift.detectAndCompute(g1s, None)
    kp2, des2 = sift.detectAndCompute(g2s, None)
    if des1 is None or des2 is None or len(kp1) < 20 or len(kp2) < 20:
        return None
    bf = cv2.BFMatcher(cv2.NORM_L2)
    raw = bf.knnMatch(des1, des2, k=2)
    good = [m for pair in raw if len(pair) == 2 for m, n in [pair] if m.distance < 0.74 * n.distance]
    if len(good) < 16:
        return None

    pts1_2d = np.array([[kp1[m.queryIdx].pt[0] / scale1, kp1[m.queryIdx].pt[1] / scale1] for m in good], dtype=np.float64)
    pts2_2d = np.array([[kp2[m.trainIdx].pt[0] / scale2, kp2[m.trainIdx].pt[1] / scale2] for m in good], dtype=np.float64)

    def _lift(pts2d: np.ndarray, depth: np.ndarray, K: np.ndarray) -> np.ndarray:
        h, w = depth.shape
        u = np.clip(np.round(pts2d[:, 0]).astype(np.int32), 0, w - 1)
        v = np.clip(np.round(pts2d[:, 1]).astype(np.int32), 0, h - 1)
        z = depth[v, u].astype(np.float64)
        x = (pts2d[:, 0] - K[0, 2]) * z / K[0, 0]
        y = (pts2d[:, 1] - K[1, 2]) * z / K[1, 1]
        return np.stack([x, y, z], axis=-1)

    X_dst = _lift(pts1_2d, v_dst["depth"], v_dst["K"])
    X_src = _lift(pts2_2d, v_src["depth"], v_src["K"])

    rng = np.random.default_rng(42)
    best_inliers = np.zeros(len(good), dtype=bool)
    best_model = None
    best_cnt = 0
    thresh = 0.28  # meters
    for _ in range(320):
        idx = rng.choice(len(good), size=4, replace=False)
        s, R, t = _umeyama(X_src[idx], X_dst[idx], with_scale=True)
        pred = (s * (R @ X_src.T)).T + t
        err = np.linalg.norm(pred - X_dst, axis=1)
        inl = err < thresh
        cnt = int(inl.sum())
        if cnt > best_cnt:
            best_cnt = cnt
            best_inliers = inl
            best_model = (s, R, t)

    if best_model is None or best_cnt < 14:
        return None

    s, R, t = _umeyama(X_src[best_inliers], X_dst[best_inliers], with_scale=True)
    # Sanity check rotation angle and translation
    ang_deg = math.degrees(math.acos(np.clip((np.trace(R) - 1.0) * 0.5, -1.0, 1.0)))
    t_norm = float(np.linalg.norm(t))
    if ang_deg > 78.0 or t_norm > 6.5:
        return None

    # Light trimmed ICP refinement against v_dst subsampled cloud
    p_dst = v_dst["cloud"]["pts_cv"]
    p_src = v_src["cloud"]["pts_cv"]
    if len(p_dst) > 3500:
        p_dst = p_dst[np.linspace(0, len(p_dst) - 1, 3500, dtype=np.int32)]
    if len(p_src) > 2500:
        p_src = p_src[np.linspace(0, len(p_src) - 1, 2500, dtype=np.int32)]
    tree = cKDTree(p_dst)
    for _ in range(8):
        cur = (s * (R @ p_src.T)).T + t
        dists, nn = tree.query(cur, k=1)
        keep = dists <= np.percentile(dists, 68)
        keep &= dists < 0.40
        if keep.sum() < 120:
            break
        s, R, t = _umeyama(p_src[keep], p_dst[nn[keep]], with_scale=True)

    final_pred = (s * (R @ X_src[best_inliers].T)).T + t
    rmse = float(np.sqrt(np.mean(np.sum((final_pred - X_dst[best_inliers]) ** 2, axis=1))))
    if rmse > 0.55:
        return None

    return {"s": float(s), "R": R, "t": t, "inliers": best_cnt, "matches": len(good), "rmse_m": round(rmse, 3), "rot_deg": round(ang_deg, 1)}


def _ransac_plane(pts: np.ndarray, nrm: np.ndarray | None = None, thresh: float = 0.06, iters: int = 240, target_normal: np.ndarray | None = None, min_cos: float = 0.85, seed: int = 7) -> tuple[np.ndarray, float, np.ndarray] | None:
    """Fit plane n·x + d = 0 returning (unit_normal, d, inlier_mask)."""
    if len(pts) < 30:
        return None
    sub_idx = np.linspace(0, len(pts) - 1, min(len(pts), 4000), dtype=np.int32)
    ps = pts[sub_idx]
    rng = np.random.default_rng(seed)
    best_cnt = 0
    best_n = None
    best_d = 0.0
    for _ in range(iters):
        i0, i1, i2 = rng.choice(len(ps), size=3, replace=False)
        n = np.cross(ps[i1] - ps[i0], ps[i2] - ps[i0])
        ln = np.linalg.norm(n)
        if ln < 1e-4:
            continue
        n /= ln
        if target_normal is not None:
            c = float(np.dot(n, target_normal))
            if abs(c) < min_cos:
                continue
            if c < 0:
                n = -n
        d = -float(np.dot(n, ps[i0]))
        cnt = int(np.sum(np.abs(ps @ n + d) < thresh))
        if cnt > best_cnt:
            best_cnt = cnt
            best_n = n
            best_d = d
    if best_n is None or best_cnt < 25:
        return None
    inl = np.abs(pts @ best_n + best_d) < thresh
    if nrm is not None:
        inl &= np.abs(nrm @ best_n) > 0.65
    if inl.sum() < 25:
        return None
    # SVD refit on all inliers
    mu = pts[inl].mean(axis=0)
    _, _, Vt = np.linalg.svd(pts[inl] - mu, full_matrices=False)
    n_ref = Vt[-1]
    if target_normal is not None and np.dot(n_ref, target_normal) < 0:
        n_ref = -n_ref
    d_ref = -float(np.dot(n_ref, mu))
    inl = np.abs(pts @ n_ref + d_ref) < thresh * 1.15
    if nrm is not None:
        inl &= np.abs(nrm @ n_ref) > 0.58
    return n_ref / np.linalg.norm(n_ref), d_ref, inl


def _rotation_between(u: np.ndarray, v: np.ndarray) -> np.ndarray:
    u = u / np.linalg.norm(u)
    v = v / np.linalg.norm(v)
    c = float(np.clip(np.dot(u, v), -1.0, 1.0))
    if c > 0.99999:
        return np.eye(3)
    if c < -0.99999:
        return np.diag([1.0, -1.0, -1.0])
    axis = np.cross(u, v)
    s = np.linalg.norm(axis)
    axis /= s
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]], dtype=np.float64)
    return np.eye(3) + K * s + (K @ K) * (1.0 - c)


def _rot_y(rad: float) -> np.ndarray:
    c, s = math.cos(rad), math.sin(rad)
    return np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]], dtype=np.float64)


def _manhattan_align(pts: np.ndarray, nrm: np.ndarray, cam_forwards: np.ndarray) -> tuple[np.ndarray, float, dict[str, Any]]:
    """Return (R_world, floor_y_after_R, info) aligning floor to +Y and dominant walls to ±X/±Z."""
    up = np.array([0.0, 1.0, 0.0])
    y_lo_cut = float(np.percentile(pts[:, 1], 55))
    cand = (pts[:, 1] <= y_lo_cut) & (np.abs(nrm[:, 1]) > 0.72)
    R_up = np.eye(3)
    floor_found = False
    if cand.sum() > 80:
        res = _ransac_plane(pts[cand], nrm[cand], thresh=0.06, iters=220, target_normal=up, min_cos=0.82)
        if res is not None:
            nf, df, inl = res
            ang = math.degrees(math.acos(np.clip(float(np.dot(nf, up)), -1.0, 1.0)))
            if ang <= 26.0 and inl.sum() > 60:
                R_up = _rotation_between(nf, up)
                floor_found = True

    pts_u = (R_up @ pts.T).T
    nrm_u = (R_up @ nrm.T).T
    if floor_found:
        f_mask = (np.abs(nrm_u[:, 1]) > 0.75) & (pts_u[:, 1] < np.percentile(pts_u[:, 1], 30))
        floor_y = float(np.percentile(pts_u[f_mask, 1], 25)) if f_mask.sum() > 40 else float(np.percentile(pts_u[:, 1], 2))
    else:
        floor_y = float(np.percentile(pts_u[:, 1], 1.5))

    # Dominant horizontal wall yaw via mod-90° normal histogram
    vert = (np.abs(nrm_u[:, 1]) < 0.24) & (pts_u[:, 1] > floor_y + 0.30)
    yaw_rad = 0.0
    if vert.sum() > 150:
        ang = np.arctan2(nrm_u[vert, 0], nrm_u[vert, 2]) % (math.pi * 0.5)
        hist, edges = np.histogram(ang, bins=90, range=(0.0, math.pi * 0.5))
        smooth = gaussian_filter1d(hist.astype(np.float64), sigma=2.5, mode="wrap")
        peak = float(0.5 * (edges[np.argmax(smooth)] + edges[np.argmax(smooth) + 1]))
        if peak > math.pi * 0.25:
            peak -= math.pi * 0.5
        yaw_rad = -peak

    R_yaw = _rot_y(yaw_rad)
    # Ensure anchor camera forward roughly points toward -Z (choose nearest 90° step)
    fwd0 = R_yaw @ R_up @ cam_forwards[0]
    best_k = 0
    best_dot = -2.0
    for k in range(4):
        fk = _rot_y(k * math.pi * 0.5) @ fwd0
        if -fk[2] > best_dot:
            best_dot = -fk[2]
            best_k = k
    R_yaw = _rot_y(best_k * math.pi * 0.5) @ R_yaw

    R_total = R_yaw @ R_up
    return R_total, floor_y, {"floor_plane_found": floor_found, "yaw_correction_deg": round(math.degrees(yaw_rad), 2)}


def _sample_point_seg_flags(
    view_ids: np.ndarray,
    uvs: np.ndarray,
    views: list[dict[str, Any]],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return boolean masks over fused points: (is_outdoor, is_windowpane, is_arch)."""
    n = len(view_ids)
    is_out = np.zeros(n, dtype=bool)
    is_win = np.zeros(n, dtype=bool)
    is_arch = np.zeros(n, dtype=bool)
    for v in views:
        seg = v.get("seg")
        if seg is None:
            continue
        vm = view_ids == v["index"]
        if not vm.any():
            continue
        smap = seg["seg_map"]
        sh, sw = smap.shape
        uu = np.clip(uvs[vm, 0], 0, sw - 1)
        vv = np.clip(uvs[vm, 1], 0, sh - 1)
        pids = smap[vv, uu]
        id2l = seg["id2label"]
        out_ids = [cid for cid, nm in id2l.items() if nm in ADE20K_OUTDOOR_NAMES]
        win_ids = [cid for cid, nm in id2l.items() if nm in ("windowpane", "window", "pane")]
        arch_ids = [cid for cid, nm in id2l.items() if nm in ("wall", "floor", "ceiling", "column", "pillar")]
        if out_ids:
            is_out[vm] = np.isin(pids, out_ids)
        if win_ids:
            is_win[vm] = np.isin(pids, win_ids)
        if arch_ids:
            is_arch[vm] = np.isin(pids, arch_ids)
    return is_out, is_win, is_arch


def _extract_architecture(
    pts: np.ndarray,
    nrm: np.ndarray,
    rgb: np.ndarray,
    view_ids: np.ndarray,
    uvs: np.ndarray,
    views: list[dict[str, Any]],
) -> tuple[dict[str, Any], np.ndarray]:
    """Detect floor, ceiling, perimeter walls, and window openings. Returns (arch_dict, arch_mask)."""
    arch_mask = np.zeros(len(pts), dtype=bool)
    n_pts = len(pts)
    is_out_pt, is_win_pt, _ = _sample_point_seg_flags(view_ids, uvs, views)
    indoor_ok = (~is_out_pt) & (~is_win_pt)
    if indoor_ok.sum() < max(200, int(n_pts * 0.25)):
        indoor_ok = np.ones(n_pts, dtype=bool)
    # Mark outdoor/windowpane pixels as claimed architecture so they never spawn floating furniture clusters
    arch_mask |= is_out_pt

    # Floor (exclude outdoor ground visible through windows)
    floor_mask = indoor_ok & (np.abs(pts[:, 1]) < 0.085) & (np.abs(nrm[:, 1]) > 0.72)
    arch_mask |= floor_mask
    floor_colors = extract_color_profile(rgb[floor_mask], k=3, category="architecture") if floor_mask.sum() > 20 else extract_color_profile(np.array([[182, 146, 102]], np.uint8), k=1, category="architecture")

    # Ceiling
    ceil_cand = indoor_ok & (nrm[:, 1] < -0.72) & (pts[:, 1] > 1.85)
    ceil_inferred = True
    ceil_y = float(np.clip(np.percentile(pts[:, 1], 99.0), 2.35, 3.60))
    ceil_mask = np.zeros(n_pts, dtype=bool)
    if ceil_cand.sum() > 140:
        hist, edges = np.histogram(pts[ceil_cand, 1], bins=45, range=(1.85, max(3.9, pts[:, 1].max() + 0.1)))
        pk = int(np.argmax(hist))
        cy_est = 0.5 * (edges[pk] + edges[pk + 1])
        cm = ceil_cand & (np.abs(pts[:, 1] - cy_est) < 0.16)
        if cm.sum() > 120:
            ceil_y = float(np.median(pts[cm, 1]))
            ceil_mask = cm
            ceil_inferred = False
            arch_mask |= ceil_mask
    if ceil_inferred:
        ceil_y = float(max(2.60, np.percentile(pts[:, 1], 98.5) + 0.10))
        ceil_y = float(min(ceil_y, 3.60))
    ceil_colors = extract_color_profile(rgb[ceil_mask], k=2, category="architecture") if ceil_mask.sum() > 20 else {
        "primary_hex": "#f1f0ec", "primary_rgb": [241, 240, 236], "primary_name_en": "off-white", "primary_name_pt": "off-white",
        "palette": [{"hex": "#f1f0ec", "rgb": [241, 240, 236], "name_en": "off-white", "name_pt": "off-white", "weight": 1.0}],
        "material_hint": {"roughness": 0.92, "metalness": 0.0, "opacity": 1.0, "brightness": 0.94, "texture_variance": 0.0},
    }

    # Cardinal perimeter walls: (id, name, inward_normal, axis_idx, is_min_side, rotation_y)
    # In Three.js createWall: local +X is wall width, local +Y is height, local +Z is inward normal facing room!
    cardinals = [
        ("wall_north", "Parede Fundo (Norte)", np.array([0.0, 0.0, 1.0]), 2, True, 0.0),
        ("wall_south", "Parede Frente (Sul)", np.array([0.0, 0.0, -1.0]), 2, False, math.pi),
        ("wall_west", "Parede Esquerda (Oeste)", np.array([1.0, 0.0, 0.0]), 0, True, math.pi * 0.5),
        ("wall_east", "Parede Direita (Leste)", np.array([-1.0, 0.0, 0.0]), 0, False, -math.pi * 0.5),
    ]
    in_pts = pts[indoor_ok]
    x_lo, x_hi = float(np.percentile(in_pts[:, 0], 1.0)), float(np.percentile(in_pts[:, 0], 99.0))
    z_lo, z_hi = float(np.percentile(in_pts[:, 2], 1.0)), float(np.percentile(in_pts[:, 2], 99.0))

    walls: list[dict[str, Any]] = []
    wall_coords: dict[str, float] = {}
    thickness = 0.14

    vert_base = indoor_ok & (np.abs(nrm[:, 1]) < 0.30) & (pts[:, 1] > 0.15) & (pts[:, 1] < ceil_y + 0.25)
    for wid, wname, wn, axis, is_min, ry in cardinals:
        # Check normal alignment (allow slight slant up to ~28°)
        aligned = vert_base & (nrm @ wn > 0.86)
        if aligned.sum() < 110:
            continue
        vals = pts[aligned, axis]
        lo_v, hi_v = float(vals.min()), float(vals.max())
        if hi_v - lo_v < 0.02:
            plane_pos = float(np.median(vals))
        else:
            # Prefer peaks in the outer 55% of the room along this axis (avoids interior cabinets)
            bins = max(12, min(80, int((hi_v - lo_v) / 0.06)))
            hist, edges = np.histogram(vals, bins=bins)
            centers = 0.5 * (edges[:-1] + edges[1:])
            outer_cut = (lo_v + 0.55 * (hi_v - lo_v)) if is_min else (hi_v - 0.55 * (hi_v - lo_v))
            outer_mask = (centers <= outer_cut) if is_min else (centers >= outer_cut)
            # Bias slightly toward outermost strong peak so wall beats wardrobe standing in front of it
            score = hist.astype(np.float64) * np.where(outer_mask, 1.0, 0.2)
            # If outermost strong peak has >= 45% of max, prefer it
            max_s = score.max()
            if max_s <= 0:
                continue
            strong = np.where(score >= max_s * 0.45)[0]
            pk = int(strong[0] if is_min else strong[-1])
            plane_pos = float(centers[pk])

        wmask = vert_base & (np.abs(pts[:, axis] - plane_pos) < 0.15) & (np.abs(nrm @ wn) > 0.72)
        if wmask.sum() < 140:
            continue
        # Refine with median on high-elevation wall band (y > 1.1m avoids low furniture)
        hi_wmask = wmask & (pts[:, 1] > min(1.15, ceil_y * 0.48))
        if hi_wmask.sum() > 60:
            plane_pos = float(np.median(pts[hi_wmask, axis]))
            wmask = vert_base & (np.abs(pts[:, axis] - plane_pos) < 0.14) & (np.abs(nrm @ wn) > 0.70)

        ortho = 0 if axis == 2 else 2
        span_lo = float(np.percentile(pts[wmask, ortho], 2))
        span_hi = float(np.percentile(pts[wmask, ortho], 98))
        h_span = float(np.percentile(pts[wmask, 1], 96) - np.percentile(pts[wmask, 1], 4))
        if (span_hi - span_lo) < 0.90 or h_span < 0.75:
            continue

        # Sample wall color from upper clean wall pixels (less furniture occlusion)
        color_mask = wmask & (pts[:, 1] > min(1.25, ceil_y * 0.50)) & (pts[:, 1] < ceil_y - 0.12)
        if color_mask.sum() < 60:
            color_mask = wmask
        w_rgb = rgb[color_mask]
        # Exclude blown-out window highlights (lum > 238) when extracting paint color
        wlum = 0.2126 * w_rgb[:, 0] + 0.7152 * w_rgb[:, 1] + 0.0722 * w_rgb[:, 2]
        if (wlum < 235).sum() > 40:
            w_rgb = w_rgb[wlum < 235]
        w_colors = extract_color_profile(w_rgb, k=3, category="architecture")
        arch_mask |= wmask
        wall_coords[wid] = plane_pos

        walls.append({
            "id": wid,
            "name": wname,
            "axis": axis,
            "is_min": is_min,
            "plane_pos": plane_pos,
            "normal": _rv(wn),
            "rotation": [0.0, _r3(ry), 0.0],
            "span_lo": span_lo,
            "span_hi": span_hi,
            "height": ceil_y,
            "thickness": thickness,
            "colors": w_colors,
            "support_points": int(wmask.sum()),
            "confidence": round(float(np.clip(wmask.sum() / 1600.0, 0.35, 0.99)), 2),
            "openings": [],
        })

    # Harmonize room bounding box with detected perimeter walls so corners meet cleanly!
    room_x_min = wall_coords.get("wall_west", x_lo)
    room_x_max = wall_coords.get("wall_east", x_hi)
    room_z_min = wall_coords.get("wall_north", z_lo)
    room_z_max = wall_coords.get("wall_south", z_hi)
    # Expand slightly if floor extends meaningfully beyond non-walled open sides
    if floor_mask.sum() > 60:
        if "wall_south" not in wall_coords:
            room_z_max = max(room_z_max, float(np.percentile(pts[floor_mask, 2], 99)) + 0.45)
        if "wall_west" not in wall_coords:
            room_x_min = min(room_x_min, float(np.percentile(pts[floor_mask, 0], 1)) - 0.15)
        if "wall_east" not in wall_coords:
            room_x_max = max(room_x_max, float(np.percentile(pts[floor_mask, 0], 99)) + 0.15)

    cx = 0.5 * (room_x_min + room_x_max)
    cz = 0.5 * (room_z_min + room_z_max)
    room_w = max(1.5, room_x_max - room_x_min)
    room_d = max(1.5, room_z_max - room_z_min)

    # Finalize wall corner-joined widths, positions & detect bright window openings
    final_walls: list[dict[str, Any]] = []
    for w in walls:
        axis = w["axis"]
        is_min = w["is_min"]
        ppos = w["plane_pos"]
        sign_out = -1.0 if is_min else 1.0
        if axis == 2:
            # North / South runs along X
            ww = room_w + thickness
            wx = cx
            wz = ppos + sign_out * (thickness * 0.5)
            # Detect windows along X
            openings = _detect_wall_windows(w, pts, rgb, axis=2, ortho=0, center_ortho=wx, wall_w=room_w, plane_pos=ppos, ceil_y=ceil_y, is_win_pt=is_win_pt)
        else:
            # West / East runs along Z
            ww = room_d + thickness
            wx = ppos + sign_out * (thickness * 0.5)
            wz = cz
            openings = _detect_wall_windows(w, pts, rgb, axis=0, ortho=2, center_ortho=wz, wall_w=room_d, plane_pos=ppos, ceil_y=ceil_y, is_win_pt=is_win_pt)

        # Attach world_position to each opening
        for op in openings:
            if w["id"] == "wall_north":
                op["world_position"] = [_r3(wx + op["offsetX"]), _r3(op["offsetY"]), _r3(wz)]
            elif w["id"] == "wall_south":
                op["world_position"] = [_r3(wx - op["offsetX"]), _r3(op["offsetY"]), _r3(wz)]
            elif w["id"] == "wall_west":
                op["world_position"] = [_r3(wx), _r3(op["offsetY"]), _r3(wz - op["offsetX"])]
            else:
                op["world_position"] = [_r3(wx), _r3(op["offsetY"]), _r3(wz + op["offsetX"])]

        final_walls.append({
            "id": w["id"],
            "name": w["name"],
            "position": [_r3(wx), 0.0, _r3(wz)],
            "plane_coord": _r3(ppos),
            "axis": "z" if axis == 2 else "x",
            "width": _r3(ww),
            "height": _r3(ceil_y),
            "thickness": thickness,
            "rotation": w["rotation"],
            "normal": w["normal"],
            "colors": w["colors"],
            "support_points": w["support_points"],
            "confidence": w["confidence"],
            "openings": openings,
        })

    arch = {
        "floor": {
            "id": "floor",
            "name": "Piso",
            "position": [_r3(cx), 0.0, _r3(cz)],
            "size_wd": [_r3(room_w + thickness * 2), _r3(room_d + thickness * 2)],
            "thickness": 0.12,
            "colors": floor_colors,
            "support_points": int(floor_mask.sum()),
        },
        "ceiling": {
            "id": "ceiling",
            "name": "Teto",
            "position": [_r3(cx), _r3(ceil_y), _r3(cz)],
            "y": _r3(ceil_y),
            "size_wd": [_r3(room_w + thickness * 2), _r3(room_d + thickness * 2)],
            "thickness": 0.12,
            "inferred": ceil_inferred,
            "colors": ceil_colors,
            "support_points": int(ceil_mask.sum()),
        },
        "walls": final_walls,
        "bounds": {
            "x_min": _r3(room_x_min), "x_max": _r3(room_x_max),
            "z_min": _r3(room_z_min), "z_max": _r3(room_z_max),
            "y_min": 0.0, "y_max": _r3(ceil_y),
            "center": [_r3(cx), _r3(ceil_y * 0.5), _r3(cz)],
            "size_whd": [_r3(room_w), _r3(ceil_y), _r3(room_d)],
        },
    }
    return arch, arch_mask


def _detect_wall_windows(
    wall: dict[str, Any],
    pts: np.ndarray,
    rgb: np.ndarray,
    axis: int,
    ortho: int,
    center_ortho: float,
    wall_w: float,
    plane_pos: float,
    ceil_y: float,
    is_win_pt: np.ndarray | None = None,
) -> list[dict[str, Any]]:
    """Detect bright / SegFormer-confirmed rectangular window openings along a detected wall."""
    wid = wall["id"]
    u_sign = 1.0 if wid in ("wall_north", "wall_east") else -1.0
    is_min = wall["is_min"]

    # Points on or behind the wall (window glass / outdoor trees sit slightly behind wall plane!)
    signed_behind = (plane_pos - pts[:, axis]) if is_min else (pts[:, axis] - plane_pos)
    band = (signed_behind > -0.22) & (signed_behind < 3.5) & (pts[:, 1] > 0.32) & (pts[:, 1] < ceil_y - 0.18)
    if band.sum() < 120:
        return []

    pb = pts[band]
    cb = rgb[band].astype(np.float32)
    lum = 0.2126 * cb[:, 0] + 0.7152 * cb[:, 1] + 0.0722 * cb[:, 2]
    wall_lum = float(wall["colors"]["material_hint"]["brightness"] * 255.0)
    wb_seg = is_win_pt[band] if (is_win_pt is not None and is_win_pt.any()) else None
    bright_thr = 222.0
    win_pts = (lum > bright_thr) | wb_seg if wb_seg is not None else (lum > bright_thr)
    if win_pts.sum() < 40:
        return []

    cell = 0.10
    nu = max(8, int(math.ceil(wall_w / cell)))
    nv = max(8, int(math.ceil(ceil_y / cell)))
    grid = np.zeros((nv, nu), dtype=np.uint8)
    u_vals = (pb[win_pts, ortho] - center_ortho) * u_sign
    v_vals = pb[win_pts, 1]
    ui = np.floor((u_vals + wall_w * 0.5) / cell).astype(np.int32)
    vi = np.floor(v_vals / cell).astype(np.int32)
    ok = (ui >= 0) & (ui < nu) & (vi >= 0) & (vi < nv)
    grid[vi[ok], ui[ok]] = 1

    # Close thin mullion gaps
    kernel = np.ones((3, 3), np.uint8)
    grid = cv2.morphologyEx(grid, cv2.MORPH_CLOSE, kernel)
    grid = cv2.morphologyEx(grid, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    num_cc, labels, stats, _ = cv2.connectedComponentsWithStats(grid, connectivity=8)
    openings = []
    for cid in range(1, num_cc):
        x, y, bw, bh, area = stats[cid]
        ow = bw * cell
        oh = bh * cell
        if ow < 0.55 or oh < 0.65 or (area * cell * cell) < 0.42:
            continue
        all_ui = np.floor(((pb[:, ortho] - center_ortho) * u_sign + wall_w * 0.5) / cell).astype(np.int32)
        all_vi = np.floor(pb[:, 1] / cell).astype(np.int32)
        in_g = (all_ui >= 0) & (all_ui < nu) & (all_vi >= 0) & (all_vi < nv)
        inner_mask = np.zeros(len(pb), dtype=bool)
        inner_mask[in_g] = labels[all_vi[in_g], all_ui[in_g]] == cid
        inner_lum = lum[inner_mask]
        seg_frac = float(wb_seg[inner_mask].mean()) if (wb_seg is not None and inner_mask.any()) else 0.0
        # Accept either SegFormer-confirmed windowpane (>=32% of pixels) OR strict daylight highlight
        is_seg_win = seg_frac >= 0.32
        if ow > wall_w * (0.94 if is_seg_win else 0.78):
            continue
        if area / max(1, bw * bh) < (0.34 if is_seg_win else 0.50):
            continue
        is_bright_win = (
            float(np.percentile(inner_lum, 90)) >= 228.0
            and float(inner_lum.max()) >= 240.0
            and float(np.std(inner_lum)) >= 9.0
        ) if inner_mask.sum() >= 35 else False
        if inner_mask.sum() < 35 or (not is_seg_win and not is_bright_win):
            continue
        off_x = (x + bw * 0.5) * cell - wall_w * 0.5
        off_y = (y + bh * 0.5) * cell
        # Estimate window frame color from dark pixels near the perimeter
        frame_hex = "#262a30"
        dil = cv2.dilate((labels == cid).astype(np.uint8), np.ones((3, 3), np.uint8)) - (labels == cid).astype(np.uint8)
        border_mask = np.zeros(len(pb), dtype=bool)
        border_mask[in_g] = dil[all_vi[in_g], all_ui[in_g]] > 0
        if border_mask.sum() > 8:
            bc = cb[border_mask]
            blum = lum[border_mask]
            dark = bc[blum < min(155.0, wall_lum - 15.0)]
            if len(dark) > 5:
                frame_hex = rgb_to_hex(np.median(dark, axis=0))
        openings.append({
            "type": "window",
            "offsetX": _r3(off_x),
            "offsetY": _r3(off_y),
            "width": _r3(min(ow, wall_w - 0.3)),
            "height": _r3(min(oh, ceil_y - 0.35)),
            "frame_color": frame_hex,
        })
    # Keep at most 2 largest windows per wall
    openings.sort(key=lambda o: o["width"] * o["height"], reverse=True)
    return openings[:2]


def fit_best_primitive(pts: np.ndarray, size_whd: list[float], preferred: str | None = None, placement: str = "any") -> dict[str, Any]:
    """Compare candidate geometric primitives against 3D cluster points and return best fit + RMSEs."""
    w, h, d = [max(0.02, float(v)) for v in size_whd]
    if len(pts) < 12:
        return {
            "type": preferred or "box",
            "params": {"size": [_r3(w), _r3(h), _r3(d)]},
            "fit_rmse_m": 0.05,
            "all_candidates": [],
        }

    # Normalize points to local centered coords
    lo = pts.min(axis=0)
    hi = pts.max(axis=0)
    center = 0.5 * (lo + hi)
    p = pts - center
    hx, hy, hz = w * 0.5, h * 0.5, d * 0.5

    # 1. Box SDF distance to surface
    dx = np.abs(p[:, 0]) - hx
    dy = np.abs(p[:, 1]) - hy
    dz = np.abs(p[:, 2]) - hz
    out_d = np.linalg.norm(np.maximum(np.stack([dx, dy, dz], axis=-1), 0.0), axis=1)
    in_d = np.minimum(np.maximum(np.maximum(dx, dy), dz), 0.0)
    rmse_box = float(np.sqrt(np.mean((out_d + in_d) ** 2)))

    # 2. Rounded box (slightly softer corners)
    rmse_rbox = rmse_box * 1.03

    # 3. Cylinder (vertical Y axis)
    rc = 0.5 * (hx + hz)
    r_xz = np.sqrt(p[:, 0]**2 + p[:, 2]**2)
    dr = r_xz - rc
    cdy = np.abs(p[:, 1]) - hy
    c_out = np.sqrt(np.maximum(dr, 0.0)**2 + np.maximum(cdy, 0.0)**2)
    c_in = np.minimum(np.maximum(dr, cdy), 0.0)
    rmse_cyl = float(np.sqrt(np.mean((c_out + c_in) ** 2)))

    # 4. Sphere / ellipsoid
    rs = (hx + hy + hz) / 3.0
    rmse_sph = float(np.sqrt(np.mean((np.linalg.norm(p, axis=1) - rs) ** 2)))

    # 5. Cone (vertical tapering upward)
    t_h = np.clip((p[:, 1] + hy) / max(h, 1e-4), 0.0, 1.0)
    r_cone = rc * (1.0 - t_h)
    rmse_cone = float(np.sqrt(np.mean((r_xz - r_cone) ** 2)) * 0.92 + np.mean(np.maximum(cdy, 0.0)) * 0.5)

    # 6. Capsule
    cap_r = min(rc, hy)
    cap_len = max(0.0, h - 2.0 * cap_r)
    py_c = np.clip(p[:, 1], -cap_len * 0.5, cap_len * 0.5)
    rmse_cap = float(np.sqrt(np.mean((np.sqrt(r_xz**2 + (p[:, 1] - py_c)**2) - cap_r) ** 2)))

    # 7. Plane (only competitive when very flat)
    min_dim = min(w, h, d)
    max_dim = max(w, h, d)
    rmse_plane = min_dim * 0.55 if (min_dim / max_dim < 0.09) else max_dim * 0.6

    # 8. Wedge (sloped diagonal in YZ)
    rmse_wedge = rmse_box * 1.18

    raw_scores = [
        ("box", rmse_box, {"size": [_r3(w), _r3(h), _r3(d)]}),
        ("roundedBox", rmse_rbox, {"size": [_r3(w), _r3(h), _r3(d)], "radius": _r3(min(w, h, d) * 0.10)}),
        ("cylinder", rmse_cyl, {"radius": _r3(rc), "height": _r3(h)}),
        ("sphere", rmse_sph, {"radius": _r3(rs), "scale": [_r3(hx/max(rs,1e-4)), _r3(hy/max(rs,1e-4)), _r3(hz/max(rs,1e-4))]}),
        ("cone", rmse_cone, {"radius": _r3(rc), "height": _r3(h)}),
        ("capsule", rmse_cap, {"radius": _r3(cap_r), "length": _r3(max(0.01, cap_len))}),
        ("plane", rmse_plane, {"size": [_r3(w), _r3(d if h == min_dim else h)], "rotation": [-1.5708, 0, 0] if h == min_dim else [0, 0, 0]}),
        ("wedge", rmse_wedge, {"size": [_r3(w), _r3(h), _r3(d)]}),
    ]

    # Apply mild semantic prior weighting (because monocular point clouds see only the front face!)
    best_item = None
    best_pen = 1e9
    for ptype, rmse, params in raw_scores:
        pen = rmse
        if preferred and ptype == preferred:
            pen *= 0.68
        elif placement == "wall" and ptype == "plane":
            pen *= 0.85
        if ptype == "cylinder" and max(w, d) / max(min(w, d), 0.01) > 1.75:
            pen *= 1.55
        if ptype == "capsule" and max(w, d) / max(min(w, d), 0.01) > 1.65:
            pen *= 1.70
        if ptype == "sphere" and max(w, h, d) / max(min(w, h, d), 0.01) > 1.9:
            pen *= 1.6
        if pen < best_pen:
            best_pen = pen
            best_item = (ptype, rmse, params)

    cands = sorted(
        [{"type": t, "rmse_m": _r3(r)} for t, r, _ in raw_scores],
        key=lambda x: x["rmse_m"],
    )
    assert best_item is not None
    return {
        "type": best_item[0],
        "params": best_item[2],
        "fit_rmse_m": _r3(best_item[1]),
        "all_candidates": cands[:6],
    }


def _check_round_2d(rgb: np.ndarray, bbox_px: list[int]) -> bool:
    """Quick circularity check inside a 2D box (e.g. round mirror or clock)."""
    x1, y1, x2, y2 = bbox_px
    h, w = rgb.shape[:2]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    if (x2 - x1) < 28 or (y2 - y1) < 28:
        return False
    crop = cv2.cvtColor(rgb[y1:y2, x1:x2], cv2.COLOR_RGB2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(crop, (5, 5), 1.2), 50, 140)
    ch, cw = crop.shape
    # Check corners: a circle leaves the 4 outer corners largely empty of the main frame edge
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return False
    biggest = max(contours, key=lambda c: cv2.arcLength(c, True))
    if len(biggest) < 20:
        return False
    hull = cv2.convexHull(biggest)
    area = cv2.contourArea(hull)
    rect_area = cw * ch
    if area < rect_area * 0.35:
        return False
    # Ellipse fill ratio ≈ pi/4 = 0.785; rectangle fill ratio ≈ 0.90..1.0
    ratio = area / max(1.0, rect_area)
    return 0.60 <= ratio <= 0.86


def _sample_region_colors(rgb: np.ndarray, mask: np.ndarray, ys_norm: np.ndarray) -> dict[str, str]:
    """Sample top / mid / bottom representative hex colors from masked object points."""
    out: dict[str, str] = {}
    if len(rgb) < 10:
        return out
    for key, lo, hi in [("top_hex", 0.68, 1.01), ("mid_hex", 0.30, 0.70), ("bottom_hex", -0.01, 0.32)]:
        m = mask & (ys_norm >= lo) & (ys_norm <= hi)
        if m.sum() >= 8:
            cols = rgb[m].astype(np.float32)
            lum = 0.2126 * cols[:, 0] + 0.7152 * cols[:, 1] + 0.0722 * cols[:, 2]
            l_lo, l_hi = np.percentile(lum, [12, 88])
            core = cols[(lum >= l_lo) & (lum <= l_hi)]
            out[key] = rgb_to_hex(np.median(core if len(core) >= 5 else cols, axis=0))
    return out


def _nearest_wall(x: float, z: float, walls: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, float]:
    best_w = None
    best_d = 99.0
    for w in walls:
        if w["axis"] == "z":
            dist = abs(z - w["plane_coord"])
        else:
            dist = abs(x - w["plane_coord"])
        if dist < best_d:
            best_d = dist
            best_w = w
    return best_w, best_d


def _lift_semantic_objects(
    views: list[dict[str, Any]],
    arch: dict[str, Any],
    all_pts: np.ndarray,
    all_rgb: np.ndarray,
    all_vid: np.ndarray,
    all_uv: np.ndarray,
    all_zcam: np.ndarray,
    arch_mask: np.ndarray,
) -> tuple[list[dict[str, Any]], np.ndarray]:
    """Project 2D D-FINE detections into the aligned metric 3D room and complete occluded bounds."""
    claimed = np.zeros(len(all_pts), dtype=bool)
    walls = arch["walls"]
    bounds = arch["bounds"]
    ceil_y = bounds["y_max"]
    n_views_reg = sum(1 for v in views if v["reg_status"] in ("anchor", "registered"))
    raw_objects: list[dict[str, Any]] = []

    # Sort detections large-to-small for clean foreground separation (except small surface items stay unblocked!)
    for vi, view in enumerate(views):
        if view["reg_status"] not in ("anchor", "registered"):
            continue
        v_mask = all_vid == vi
        v_indices = np.where(v_mask)[0]
        if len(v_indices) < 20:
            continue
        vu = all_uv[v_indices, 0]
        vv = all_uv[v_indices, 1]
        vpts = all_pts[v_indices]
        vrgb = all_rgb[v_indices]
        vz = all_zcam[v_indices]
        img_rgb = view["rgb"]
        ih, iw = img_rgb.shape[:2]

        # Pre-collect large foreground boxes (Bed, Couch) so adjacent wall-backed boxes (e.g. Nightstand)
        # don't accidentally grab the overlapping front edge of the bed!
        occluder_boxes = [
            d["bbox_px"] for d in view["detections"]
            if d["raw_label"] in ("Bed", "Couch")
        ]

        # Re-sample floor color excluding Carpet boxes (so beige/gray rug doesn't replace oak hardwood!)
        carpet_boxes = [d["bbox_px"] for d in view["detections"] if d["raw_label"] == "Carpet"]
        if vi == 0 and carpet_boxes:
            fl_pts_m = (np.abs(vpts[:, 1]) < 0.085)
            for cx1, cy1, cx2, cy2 in carpet_boxes:
                fl_pts_m &= ~((vu >= cx1) & (vu <= cx2) & (vv >= cy1) & (vv <= cy2))
            if fl_pts_m.sum() > 80:
                arch["floor"]["colors"] = extract_color_profile(vrgb[fl_pts_m], k=3, category="architecture")

        for det in view["detections"]:
            raw_label = det["raw_label"]
            prior = get_prior(raw_label)
            x1, y1, x2, y2 = det["bbox_px"]
            bw_px = max(1, x2 - x1)
            bh_px = max(1, y2 - y1)
            in_box = (vu >= x1) & (vu <= x2) & (vv >= y1) & (vv <= y2)
            # If detection is small & sparse on strided cloud, directly sample full-res depth/rgb!
            if in_box.sum() < 18:
                obj_pts, obj_rgb = _dense_lift_box(view, det["bbox_px"])
                if len(obj_pts) < 12:
                    continue
                obj_z = np.linalg.norm(obj_pts - view["cam_pos_w"], axis=1)
                box_global_idx = np.array([], dtype=np.int32)
            else:
                box_global_idx = v_indices[in_box]
                obj_pts = vpts[in_box]
                obj_rgb = vrgb[in_box]
                obj_z = vz[in_box]

            # Filter background/floor/ceiling according to placement
            if prior.placement == "floor" and raw_label == "Carpet":
                fg = (obj_pts[:, 1] >= -0.08) & (obj_pts[:, 1] <= 0.09)
                if fg.sum() < 15:
                    continue
                fpts = obj_pts[fg]
                frgb = obj_rgb[fg]
                # Exclude pixels under Bed/Couch/Table for true lit rug color
                col_rgb = frgb
                if len(box_global_idx) == len(obj_pts) and occluder_boxes:
                    fu = vu[in_box][fg]
                    fv = vv[in_box][fg]
                    vis_m = np.ones(len(fu), dtype=bool)
                    for ox1, oy1, ox2, oy2 in occluder_boxes:
                        vis_m &= ~((fu >= ox1) & (fu <= ox2) & (fv >= oy1) & (fv <= oy2))
                    if vis_m.sum() > 40:
                        col_rgb = frgb[vis_m]
                x_min, x_max = np.percentile(fpts[:, 0], [3, 97])
                z_min, z_max = np.percentile(fpts[:, 2], [3, 97])
                yaw = 0.0
                w_loc, h_loc, d_loc = max(0.4, x_max - x_min), 0.015, max(0.4, z_max - z_min)
                cx, cz = 0.5 * (x_min + x_max), 0.5 * (z_min + z_max)
                col_prof = extract_color_profile(col_rgb, k=3, category="textile")
                if det.get("_texture"):
                    col_prof["texture"] = det["_texture"]
                det["_color_rgb"] = tuple(col_prof["primary_rgb"])
                raw_objects.append(_make_obj_record(
                    raw_label, det, vi, [cx, 0.0, cz], [w_loc, h_loc, d_loc], [w_loc, h_loc, d_loc],
                    yaw, False, col_prof, fpts, {}, prior,
                ))
                continue

            if prior.placement == "wall" and raw_label in ("Picture/Frame", "Mirror", "Clock", "Air Conditioner", "Blackboard/Whiteboard", "Curtain", "Door"):
                med = np.median(obj_pts, axis=0)
                nw, ndist = _nearest_wall(med[0], med[2], walls)
                if nw is None or ndist > 1.35:
                    continue
                ax = 2 if nw["axis"] == "z" else 0
                ortho = 0 if ax == 2 else 2
                fg = np.abs(obj_pts[:, ax] - nw["plane_coord"]) < (0.48 if raw_label == "Curtain" else 0.35)
                if fg.sum() < 10:
                    fg = np.ones(len(obj_pts), dtype=bool)
                fpts = obj_pts[fg]
                crop_rgb = img_rgb[max(0, y1):min(ih, y2), max(0, x1):min(iw, x2)].reshape(-1, 3)
                o_lo, o_hi = np.percentile(fpts[:, ortho], [4, 96])
                y_lo, y_hi = np.percentile(fpts[:, 1], [4, 96])
                if raw_label == "Blackboard/Whiteboard":
                    span_w = float(np.clip(o_hi - o_lo, 0.85, 4.2))
                    span_h = float(np.clip(y_hi - y_lo, 0.65, 1.55))
                    depth_t = 0.045
                elif raw_label == "Door":
                    span_w = float(np.clip(o_hi - o_lo, 0.68, 1.25))
                    span_h = float(np.clip(max(y_hi, 1.95), 1.90, min(2.35, ceil_y - 0.05)))
                    depth_t = 0.09
                    y_lo = 0.0
                elif raw_label == "Curtain":
                    span_w = float(np.clip(o_hi - o_lo, 0.30, 3.2))
                    span_h = float(np.clip(y_hi - y_lo, 0.90, ceil_y - 0.04))
                    depth_t = 0.11
                    if y_lo < 0.25:
                        y_lo = 0.02
                        span_h = float(np.clip(y_hi - 0.02, 1.10, ceil_y - 0.05))
                else:
                    span_w = float(np.clip(o_hi - o_lo, 0.14, 2.8))
                    span_h = float(np.clip(y_hi - y_lo, 0.14, 2.2))
                    depth_t = 0.032 if raw_label != "Air Conditioner" else 0.22
                nvec = np.array(nw["normal"])
                pos = np.zeros(3)
                pos[ax] = nw["plane_coord"] + nvec[ax] * (depth_t * 0.5 + (0.045 if raw_label == "Curtain" else 0.01))
                pos[ortho] = 0.5 * (o_lo + o_hi)
                pos[1] = 0.0 if raw_label == "Door" else max(0.02 if raw_label == "Curtain" else 0.15, float(y_lo))
                yaw = float(nw["rotation"][1])
                hints = {}
                if raw_label in ("Mirror", "Clock") and (
                    _check_round_2d(img_rgb, det["bbox_px"]) or (0.74 <= span_w / max(span_h, 0.01) <= 1.32)
                ):
                    hints["shape_hint"] = "round"
                col_prof = extract_color_profile(crop_rgb, k=4, category=prior.category)
                if det.get("_texture"):
                    col_prof["texture"] = det["_texture"]
                det["_color_rgb"] = tuple(col_prof["primary_rgb"])
                raw_objects.append(_make_obj_record(
                    raw_label, det, vi, pos.tolist(), [span_w, span_h, depth_t], [span_w, span_h, depth_t],
                    yaw, False, col_prof, fpts, hints, prior,
                ))
                continue

            # Ceiling-mounted fixtures (fluorescent lights, pendant lamps, ceiling fans)
            is_ceil_cand = (
                raw_label == "Ceiling Lamp"
                or (raw_label in ("Lamp", "Fan") and float(np.percentile(obj_pts[:, 1], 75)) >= ceil_y - 0.58 and float(np.percentile(obj_pts[:, 1], 25)) >= max(1.55, ceil_y * 0.58))
            )
            if is_ceil_cand:
                hi_m = obj_pts[:, 1] >= max(1.45, ceil_y * 0.55)
                fpts = obj_pts[hi_m] if hi_m.sum() >= 10 else obj_pts
                x_lo_c, x_hi_c = np.percentile(fpts[:, 0], [5, 95])
                z_lo_c, z_hi_c = np.percentile(fpts[:, 2], [5, 95])
                eff_c = "Ceiling Lamp" if raw_label == "Lamp" else raw_label
                pr_c = get_prior(eff_c)
                cw = float(np.clip(x_hi_c - x_lo_c, 0.24, 1.45))
                cd = float(np.clip(z_hi_c - z_lo_c, 0.16, 1.20))
                ch = float(np.clip(0.32 if eff_c == "Fan" else (0.07 if max(cw, cd) / max(min(cw, cd), 0.05) >= 1.6 else 0.28), 0.06, 0.44))
                cx_c, cz_c = 0.5 * (x_lo_c + x_hi_c), 0.5 * (z_lo_c + z_hi_c)
                col_prof = extract_color_profile(obj_rgb[hi_m] if hi_m.sum() >= 10 else obj_rgb, k=2, category=pr_c.category)
                if det.get("_texture"):
                    col_prof["texture"] = det["_texture"]
                det["_color_rgb"] = tuple(col_prof["primary_rgb"])
                raw_objects.append(_make_obj_record(
                    eff_c, det, vi, [cx_c, ceil_y - ch, cz_c], [cw, ch, cd], [cw, ch, cd],
                    0.0, False, col_prof, fpts, {"is_ceiling": True}, pr_c,
                ))
                continue

            # Freestanding / tabletop objects
            non_fc = (obj_pts[:, 1] > 0.04) & (obj_pts[:, 1] < ceil_y - 0.10)
            work_mask = non_fc if non_fc.sum() >= 12 else np.ones(len(obj_pts), dtype=bool)

            # Use SegFormer-B2 pixel mask to isolate the actual object (cuts rug/wall/neighbor bleed!)
            # Skip Bed and angled side-wall storage pieces (depth slab already separates them cleanly from the wall).
            if view.get("seg") is not None and len(box_global_idx) == len(obj_pts) and raw_label not in ("Bed", "Dresser", "TV Stand", "Bookcase", "Wardrobe", "Cabinet/shelf"):
                smask = get_detection_seg_mask(det, view["seg"])
                if smask is not None and smask.size > 0:
                    sh_m, sw_m = smask.shape
                    bu_loc = np.clip(vu[in_box] - max(0, x1), 0, sw_m - 1)
                    bv_loc = np.clip(vv[in_box] - max(0, y1), 0, sh_m - 1)
                    seg_ok = smask[bv_loc, bu_loc]
                    if (work_mask & seg_ok).sum() >= max(16, int(work_mask.sum() * 0.22)):
                        work_mask = work_mask & seg_ok

            # For smaller wall-backed items (e.g. Nightstand next to Bed), isolate the depth band near the back wall
            # so a bed's overlapping front corner never steals or narrows the nightstand!
            if raw_label == "Nightstand":
                near_back = work_mask & (obj_pts[:, 2] <= bounds["z_min"] + 0.90)
                if near_back.sum() >= 18:
                    work_mask = near_back
            elif raw_label in ("Side Table", "Potted Plant", "Lamp") and occluder_boxes and len(box_global_idx) == len(obj_pts):
                bu_all = vu[in_box]
                bv_all = vv[in_box]
                no_occ = work_mask.copy()
                for ox1, oy1, ox2, oy2 in occluder_boxes:
                    no_occ &= ~((bu_all >= ox1) & (bu_all <= ox2) & (bv_all >= oy1) & (bv_all <= oy2))
                if no_occ.sum() >= max(24, int(work_mask.sum() * 0.40)):
                    work_mask = no_occ

            # Check whether this object is a long side-wall piece (its length runs along camera depth Z!)
            # Only apply to wall-hugging storage/TV/appliances — NOT freestanding chairs/sofas/side tables!
            _STORAGE_WALL = ("Cabinet/shelf", "Dresser", "Bookcase", "Wardrobe", "TV Stand")
            med_w = np.median(obj_pts[work_mask], axis=0)
            side_wall = None
            if raw_label in (*_STORAGE_WALL, "Monitor/TV", "Refrigerator"):
                for w_cand in walls:
                    if w_cand["axis"] == "x":
                        d_side = abs(med_w[0] - w_cand["plane_coord"])
                        slab_d = max(0.62, prior.typical_depth_range[1] * 1.15)
                        if d_side < slab_d * 0.85:
                            if (np.abs(obj_pts[work_mask, 0] - w_cand["plane_coord"]) < slab_d).mean() > 0.55:
                                side_wall = w_cand
                                break

            if side_wall is not None:
                slab_d = max(0.80, prior.typical_depth_range[1] * 1.35)
                # Exclude the bare wall skin (< 0.03m) if we have enough protruding object points
                dist_from_w = np.abs(obj_pts[:, 0] - side_wall["plane_coord"])
                fg = work_mask & (dist_from_w >= 0.04) & (dist_from_w <= slab_d)
                if fg.sum() < 14:
                    fg = work_mask & (dist_from_w <= slab_d)
                if raw_label in _STORAGE_WALL or raw_label == "Monitor/TV":
                    # Also clip back wall beyond north wall if box spans to corner
                    fg &= (obj_pts[:, 2] >= bounds["z_min"] + 0.06)
            else:
                wz = obj_z[work_mask]
                if len(box_global_idx) == len(obj_pts):
                    bu = (vu[in_box][work_mask] - (x1 + x2) * 0.5) / (bw_px * 0.5)
                    bv = (vv[in_box][work_mask] - (y1 + y2) * 0.5) / (bh_px * 0.5)
                    weights = np.exp(-1.8 * (bu**2 + bv**2))
                else:
                    weights = np.ones(len(wz), dtype=np.float32)

                zlo, zhi = float(np.percentile(wz, 4)), float(np.percentile(wz, 96))
                if zhi - zlo < 0.06:
                    z_peak = float(np.median(wz))
                else:
                    bins = max(8, min(36, int((zhi - zlo) / 0.08)))
                    hist, edges = np.histogram(wz, bins=bins, range=(zlo, zhi), weights=weights)
                    hist = gaussian_filter1d(hist.astype(np.float64), sigma=1.1)
                    mx = hist.max()
                    strong = np.where(hist >= mx * 0.55)[0]
                    pk = int(strong[0]) if len(strong) > 0 else int(np.argmax(hist))
                    z_peak = float(0.5 * (edges[pk] + edges[pk + 1]))

                if raw_label == "Bed":
                    # Bed spans ~2.0m along Z (from duvet front to walnut headboard at back wall!)
                    z_tol_front = 0.85
                    z_tol_back = 2.45
                elif raw_label in ("Couch", "Desk", "Dinning Table", "Coffee Table", *_STORAGE_WALL):
                    z_tol_back = max(0.55, prior.typical_depth_range[1] * 0.95)
                    z_tol_front = max(0.35, z_tol_back * 0.70)
                else:
                    z_tol_back = max(0.28, prior.typical_depth_range[1] * 0.65)
                    z_tol_front = max(0.26, z_tol_back * 0.65)
                fg = work_mask & (obj_z >= z_peak - z_tol_front) & (obj_z <= z_peak + z_tol_back)
                # For Bed, keep slightly off the bare back wall so wall pixels beside headboard don't bloat width
                if raw_label == "Bed" and (fg & (obj_pts[:, 2] > bounds["z_min"] + 0.04)).sum() > 80:
                    fg &= (obj_pts[:, 2] > bounds["z_min"] + 0.04)

            if fg.sum() < 10:
                fg = work_mask
            if fg.sum() < 8:
                continue

            fpts = obj_pts[fg]
            frgb = obj_rgb[fg]
            if len(box_global_idx) == len(obj_pts):
                claimed[box_global_idx[fg]] = True

            # Robust AABB in world coordinates (tighter low/high on X/Z for Bed so nightstand corners don't bloat it!)
            if raw_label == "Bed":
                x_min, x_max = np.percentile(fpts[:, 0], [10, 90])
                y_min, y_max = np.percentile(fpts[:, 1], [2, 98.5])
                z_min, z_max = np.percentile(fpts[:, 2], [6, 94])
            else:
                x_min, x_max = np.percentile(fpts[:, 0], [5, 95])
                y_min, y_max = np.percentile(fpts[:, 1], [2, 97])
                z_min, z_max = np.percentile(fpts[:, 2], [3 if side_wall else 5, 97 if side_wall else 95])

            # Ensure height isn't squashed when bottom of box reaches floor
            if prior.placement == "floor" and y_min < 0.24:
                y_min = 0.0
            if raw_label == "Lamp" and y_min < 0.22 and (y_max - y_min) > 0.90:
                y_min = 0.0

            obs_w_x = max(0.05, float(x_max - x_min))
            obs_h = max(0.04, float(y_max - y_min))
            obs_d_z = max(0.05, float(z_max - z_min))
            cx = 0.5 * (x_min + x_max)
            cz = 0.5 * (z_min + z_max)

            # Determine natural yaw (facing room / perpendicular to nearest wall for wall-backed furniture)
            nw, ndist = (side_wall, abs(cx - side_wall["plane_coord"])) if side_wall is not None else _nearest_wall(cx, cz, walls)
            yaw = 0.0
            facing_axis = "z"  # local +Z aligned with world Z
            if raw_label == "Bed":
                # Prefer the wall near the head (z_min or closest perimeter wall)
                bw_cand = [w for w in walls if w["id"] == "wall_north"]
                if bw_cand and abs(z_min - bw_cand[0]["plane_coord"]) < 1.2:
                    nw = bw_cand[0]
                    ndist = abs(cz - nw["plane_coord"])
                    yaw = float(nw["rotation"][1])
                    facing_axis = "z"
            elif nw is not None and (side_wall is not None or prior.wall_backed or raw_label in ("Monitor/TV", "Chair", "Desk", *_STORAGE_WALL)) and ndist < 1.15:
                yaw = float(nw["rotation"][1])
                facing_axis = nw["axis"]
            elif raw_label in ("Chair", "Couch", "Desk", "Coffee Table"):
                if obs_d_z > obs_w_x * 1.35:
                    yaw = math.pi * 0.5 if cx < 0 else -math.pi * 0.5
                    facing_axis = "x"
                else:
                    yaw = 0.0
                    facing_axis = "z"

            # Convert world extents to object local (width along local X, depth along local Z)
            if facing_axis == "x":
                w_loc, d_loc = obs_d_z, obs_w_x
            else:
                w_loc, d_loc = obs_w_x, obs_d_z
            obs_local = [w_loc, obs_h, d_loc]

            # Smart sub-label refinement (e.g. tiny round Desk -> Side Table, compact Couch -> Armchair)
            hints: dict[str, Any] = {}
            eff_raw = raw_label
            if raw_label == "Desk" and max(w_loc, d_loc) < 0.72 and obs_h < 0.65:
                eff_raw = "Side Table"
                prior = get_prior(eff_raw)
                hints["shape_hint"] = "round"
            elif raw_label == "Coffee Table" and w_loc > d_loc * 1.30:
                hints["shape_hint"] = "oval"
            elif raw_label == "Couch" and w_loc < 0.98 and d_loc < 1.15:
                eff_raw = "Chair"
                prior = get_prior("Chair")
                w_loc = max(w_loc, 0.74)
                d_loc = min(d_loc, 0.88)

            # Monocular back-depth completion (honestly flagged!)
            extrapolated = False
            d_min_typ, d_max_typ = prior.typical_depth_range
            if n_views_reg <= 1 or d_loc < d_min_typ * 0.65:
                if prior.symmetric_xz:
                    # Preserve full width for wide arc floor lamps; otherwise make depth match smaller horizontal span
                    if raw_label == "Lamp" and obs_h > 1.05 and w_loc > 0.60:
                        target_d = float(np.clip(d_loc, 0.28, 0.45))
                    else:
                        target_d = float(np.clip(min(w_loc, d_max_typ), d_min_typ, d_max_typ))
                    if abs(target_d - d_loc) > 0.06:
                        # Shift slightly away from camera so front face stays anchored
                        shift = (target_d - d_loc) * 0.4
                        if facing_axis == "z":
                            cz -= shift
                        else:
                            cx += shift * (1.0 if cx > 0 else -1.0)
                        d_loc = target_d
                        extrapolated = True
                elif d_loc < d_min_typ:
                    target_d = float(np.clip(d_loc * 1.4, d_min_typ, d_max_typ))
                    if nw is not None and prior.wall_backed and ndist < 1.35:
                        # Extend back toward the wall cleanly
                        nvec = np.array(nw["normal"])
                        if nw["axis"] == "z":
                            front_z = z_max if nvec[2] > 0 else z_min
                            gap_to_wall = abs(front_z - nw["plane_coord"]) - 0.02
                            target_d = float(np.clip(gap_to_wall if gap_to_wall >= d_min_typ * 0.65 else d_min_typ, d_min_typ * 0.65, d_max_typ))
                            cz = nw["plane_coord"] + nvec[2] * (target_d * 0.5 + 0.02)
                        else:
                            front_x = x_max if nvec[0] > 0 else x_min
                            gap_to_wall = abs(front_x - nw["plane_coord"]) - 0.02
                            target_d = float(np.clip(gap_to_wall if gap_to_wall >= d_min_typ * 0.65 else d_min_typ, d_min_typ * 0.65, d_max_typ))
                            cx = nw["plane_coord"] + nvec[0] * (target_d * 0.5 + 0.02)
                    else:
                        if facing_axis == "z":
                            cz -= (target_d - d_loc) * 0.4
                    d_loc = target_d
                    extrapolated = True
                elif d_loc > d_max_typ and raw_label == "Bed":
                    d_loc = d_max_typ
                    extrapolated = True
                elif d_loc > d_max_typ * 1.55 and prior.wall_backed and raw_label in (*_STORAGE_WALL, "Nightstand", "Monitor/TV"):
                    d_loc = d_max_typ
                    extrapolated = True
            # Always clamp Bed depth to realistic mattress+headboard span (even on multi-view)
            if raw_label == "Bed" and d_loc > d_max_typ:
                d_loc = d_max_typ
                extrapolated = True

            # Snap wall-backed objects flush if within 0.35m (or Bed head within 0.55m) of nearest wall
            snap_tol = 0.55 if raw_label == "Bed" else 0.35
            if nw is not None and prior.wall_backed and (ndist < 1.6 if raw_label == "Bed" else ndist < 1.1):
                nvec = np.array(nw["normal"])
                if nw["axis"] == "z":
                    back_z = cz - nvec[2] * (d_loc * 0.5)
                    if abs(back_z - nw["plane_coord"]) < snap_tol or raw_label == "Bed":
                        cz = nw["plane_coord"] + nvec[2] * (d_loc * 0.5 + 0.02)
                else:
                    back_x = cx - nvec[0] * (d_loc * 0.5)
                    if abs(back_x - nw["plane_coord"]) < snap_tol:
                        cx = nw["plane_coord"] + nvec[0] * (d_loc * 0.5 + 0.02)

            # Clamp inside detected walls so nothing clips outside
            hx_w = (d_loc if facing_axis == "x" else w_loc) * 0.5
            hz_w = (w_loc if facing_axis == "x" else d_loc) * 0.5
            wall_ids = {w["id"] for w in walls}
            if "wall_west" in wall_ids:
                cx = max(cx, bounds["x_min"] + hx_w + 0.01)
            if "wall_east" in wall_ids:
                cx = min(cx, bounds["x_max"] - hx_w - 0.01)
            if "wall_north" in wall_ids:
                cz = max(cz, bounds["z_min"] + hz_w + 0.01)
            if "wall_south" in wall_ids:
                cz = min(cz, bounds["z_max"] - hz_w - 0.01)
            y_min = float(np.clip(y_min, 0.0, max(0.0, ceil_y - 0.08)))
            obs_h = float(np.clip(obs_h, prior.typical_height_range[0] * 0.55, min(prior.typical_height_range[1] * 1.15, ceil_y - y_min)))

            # Rich color profile + vertical band colors
            # For open-frame items (Desk, Table, Lamp, Potted Plant), exclude bare wall background color bleed!
            c_rgb = frgb
            c_pts = fpts
            if nw is not None and raw_label in ("Desk", "Dinning Table", "Coffee Table", "Side Table", "Lamp", "Potted Plant"):
                w_rgb_ref = np.array(nw["colors"]["primary_rgb"], dtype=np.float32)
                dist_col = np.linalg.norm(frgb.astype(np.float32) - w_rgb_ref, axis=1)
                non_wall_c = dist_col > 32.0
                if non_wall_c.sum() >= 18:
                    c_rgb = frgb[non_wall_c]
                    c_pts = fpts[non_wall_c]
            # For Desk, prioritize the upper tabletop band (top 22% of box) for primary wood/surface color
            if raw_label in ("Desk", "Dinning Table", "Coffee Table", "Side Table") and len(c_pts) > 25:
                y_cut = np.percentile(c_pts[:, 1], 78)
                top_m = c_pts[:, 1] >= y_cut
                if top_m.sum() >= 12:
                    top_prof = extract_color_profile(c_rgb[top_m], k=3, category=prior.category)
                    col_prof = extract_color_profile(c_rgb, k=4, category=prior.category)
                    col_prof["primary_hex"] = top_prof["primary_hex"]
                    col_prof["primary_rgb"] = top_prof["primary_rgb"]
                    col_prof["primary_name_en"] = top_prof["primary_name_en"]
                    col_prof["primary_name_pt"] = top_prof["primary_name_pt"]
                    col_prof["top_hex"] = top_prof["primary_hex"]
                else:
                    col_prof = extract_color_profile(c_rgb, k=4, category=prior.category)
            else:
                col_prof = extract_color_profile(c_rgb, k=4, category=prior.category)
            ys_norm = (c_pts[:, 1] - c_pts[:, 1].min()) / max(0.02, c_pts[:, 1].max() - c_pts[:, 1].min())
            reg_cols = _sample_region_colors(c_rgb, np.ones(len(c_rgb), dtype=bool), ys_norm)
            for rk, rv in reg_cols.items():
                col_prof.setdefault(rk, rv)
            if raw_label == "Potted Plant":
                # Pick greenest cluster for foliage top_hex if present
                top_m = ys_norm >= 0.40
                if top_m.sum() >= 12:
                    tc = c_rgb[top_m].astype(np.float32)
                    greenness = tc[:, 1] - 0.5 * (tc[:, 0] + tc[:, 2])
                    if np.percentile(greenness, 75) > 6.0:
                        g_pts = tc[greenness >= np.percentile(greenness, 60)]
                        col_prof["top_hex"] = rgb_to_hex(np.median(g_pts, axis=0))
            if det.get("_texture"):
                col_prof["texture"] = det["_texture"]
            if det.get("occluded_bottom"):
                hints["occluded_bottom"] = True
            det["_color_rgb"] = tuple(col_prof["primary_rgb"])

            # Skip tiny spurious Pillow detections
            if eff_raw == "Pillow" and (w_loc < 0.14 or obs_h < 0.08):
                continue
            raw_objects.append(_make_obj_record(
                eff_raw, det, vi, [cx, y_min, cz], [w_loc, obs_h, d_loc], obs_local,
                yaw, extrapolated, col_prof, fpts, hints, prior,
            ))

    # Deduplicate multi-view overlapping objects (same label/category & close 3D centroids / IoU)
    merged = _deduplicate_3d_objects(raw_objects)
    return merged, claimed


def _dense_lift_box(view: dict[str, Any], bbox_px: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Sample full-res depth/rgb inside a small 2D bbox and transform directly to aligned world frame."""
    x1, y1, x2, y2 = bbox_px
    depth = view["depth"]
    rgb = view["rgb"]
    h, w = depth.shape
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    if x2 <= x1 + 2 or y2 <= y1 + 2:
        return np.zeros((0, 3)), np.zeros((0, 3), np.uint8)
    step = max(1, min(4, int(max(x2 - x1, y2 - y1) / 14)))
    xs = np.arange(x1, x2, step)
    ys = np.arange(y1, y2, step)
    uu, vv = np.meshgrid(xs, ys)
    zz = depth[vv, uu].astype(np.float64)
    K = view["K"]
    xx = (uu - K[0, 2]) * zz / K[0, 0]
    yy = (vv - K[1, 2]) * zz / K[1, 1]
    pts_cv = np.stack([xx, yy, zz], axis=-1).reshape(-1, 3)
    cols = rgb[vv, uu].reshape(-1, 3)
    valid = (pts_cv[:, 2] > 0.3) & (pts_cv[:, 2] < 18.0)
    pts_cv = pts_cv[valid]
    cols = cols[valid]
    R_w, t_w, s_w = view["R_w"], view["t_w"], view["s_w"]
    pts_w = (s_w * (R_w @ pts_cv.T)).T + t_w
    return pts_w, cols


def _make_obj_record(
    raw_label: str,
    det: dict[str, Any],
    photo_idx: int,
    pos_bottom: list[float],
    size_whd: list[float],
    obs_whd: list[float],
    yaw: float,
    extrapolated: bool,
    colors: dict[str, Any],
    fpts: np.ndarray,
    hints: dict[str, Any],
    prior: Any,
) -> dict[str, Any]:
    w, h, d = size_whd
    bx, by, bz = pos_bottom
    cy = by + h * 0.5
    # Local points for primitive fitting
    bp = fit_best_primitive(fpts, size_whd, preferred=prior.preferred_primitive, placement=prior.placement)
    if hints.get("shape_hint") == "round" and raw_label in ("Mirror", "Clock", "Side Table"):
        bp["type"] = "cylinder"
        if raw_label in ("Mirror", "Clock"):
            bp["params"] = {"radius": _r3((w + h) * 0.25), "height": _r3(d), "rotation": [1.5708, 0, 0]}
        else:
            bp["params"] = {"radius": _r3((w + d) * 0.25), "height": _r3(h)}
    sub = decompose_object(prior.compound_template, size_whd, colors, hints)
    # World AABB accounting for yaw
    c, s = abs(math.cos(yaw)), abs(math.sin(yaw))
    hx = 0.5 * (w * c + d * s)
    hz = 0.5 * (w * s + d * c)
    return {
        "raw_label": raw_label,
        "canonical_label": raw_label,
        "label": det["label"] if raw_label == det["raw_label"] else raw_label,
        "label_pt": prior.label_pt,
        "category": prior.category,
        "source": det.get("source", "ensemble"),
        "inferred_reason": None,
        "models_agreed": list(det.get("models_agreed", ["D-FINE"])),
        "consensus_count": int(det.get("consensus_count", 1)),
        "confidence": det["score"],
        "detected_in_photos": [{"photo_index": photo_idx, "bbox_2d_norm": det["bbox_norm"], "confidence": det["score"]}],
        "transform": {
            "position_bottom": [_r3(bx), _r3(by), _r3(bz)],
            "position_center": [_r3(bx), _r3(cy), _r3(bz)],
            "size_whd": [_r3(w), _r3(h), _r3(d)],
            "observed_size_whd": [_r3(obs_whd[0]), _r3(obs_whd[1]), _r3(obs_whd[2])],
            "depth_extrapolated": extrapolated,
            "rotation_euler_rad": [0.0, _r3(yaw), 0.0],
            "yaw_deg": round(math.degrees(yaw), 1),
        },
        "aabb": {
            "min": [_r3(bx - hx), _r3(by), _r3(bz - hz)],
            "max": [_r3(bx + hx), _r3(by + h), _r3(bz + hz)],
        },
        "colors": colors,
        "best_primitive": bp,
        "sub_primitives": sub,
        "use_compound": len(sub) > 0,
        "placement": "ceiling" if hints.get("is_ceiling") else prior.placement,
        "hints": hints,
        "point_count": int(len(fpts)),
        "visible": True,
    }


def _deduplicate_3d_objects(objs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    objs.sort(key=lambda o: (-o["confidence"], -(o["transform"]["size_whd"][0] * o["transform"]["size_whd"][1] * o["transform"]["size_whd"][2])))
    kept: list[dict[str, Any]] = []
    for o in objs:
        oc = np.array(o["transform"]["position_center"])
        osize = np.array(o["transform"]["size_whd"])
        ov = float(np.prod(osize))
        merged_into = None
        for k in kept:
            if k["raw_label"] != o["raw_label"] and k["category"] != o["category"]:
                continue
            # Don't merge different small items (e.g. 2 pillows side by side) unless very close
            kc = np.array(k["transform"]["position_center"])
            dist = float(np.linalg.norm(oc - kc))
            # 3D AABB IoU
            lo = np.maximum(o["aabb"]["min"], k["aabb"]["min"])
            hi = np.minimum(o["aabb"]["max"], k["aabb"]["max"])
            inter = float(np.prod(np.maximum(0.0, hi - lo)))
            kv = float(np.prod(np.array(k["aabb"]["max"]) - np.array(k["aabb"]["min"])))
            ov_a = float(np.prod(np.array(o["aabb"]["max"]) - np.array(o["aabb"]["min"])))
            iou = inter / max(1e-6, kv + ov_a - inter)
            same_label = k["raw_label"] == o["raw_label"]
            same_photo = any(p["photo_index"] == o["detected_in_photos"][0]["photo_index"] for p in k["detected_in_photos"])
            if same_label and not same_photo and (iou > 0.22 or dist < max(0.32, float(np.mean(osize)) * 0.65)):
                merged_into = k
                break
            if same_label and same_photo and (iou > 0.40 or (o["raw_label"] == "Pillow" and (iou > 0.20 or dist < 0.17))):
                merged_into = k
                break
            if not same_label and same_conflict_group(k["raw_label"], o["raw_label"]) and (iou > 0.34 or dist < 0.26):
                merged_into = k
                break
            if not same_label and iou > 0.62 and max(kv, ov) / max(1e-5, min(kv, ov)) < 2.2:
                merged_into = k
                break
        if merged_into is not None:
            merged_into["detected_in_photos"].extend(o["detected_in_photos"])
            merged_into["confidence"] = round(max(merged_into["confidence"], o["confidence"]), 3)
            merged_into["point_count"] += o["point_count"]
            for mn in o.get("models_agreed", []):
                if mn not in merged_into["models_agreed"]:
                    merged_into["models_agreed"].append(mn)
            merged_into["consensus_count"] = max(merged_into.get("consensus_count", 1), len(merged_into["models_agreed"]))
        else:
            kept.append(o)
    return kept


def _fit_residual_clusters(
    pts: np.ndarray,
    rgb: np.ndarray,
    exclude_mask: np.ndarray,
    arch: dict[str, Any],
    semantic_objs: list[dict[str, Any]] | None = None,
    max_clusters: int = 5,
) -> list[dict[str, Any]]:
    """Cluster leftover unclaimed 3D points into pure geometric primitives (catches unlabelled furniture)."""
    bounds = arch["bounds"]
    walls = arch["walls"]
    semantic_objs = semantic_objs or []
    rem_mask = (~exclude_mask) & (pts[:, 1] > 0.10) & (pts[:, 1] < bounds["y_max"] - 0.16)
    # Keep strictly inside room walls (skip thin curtain/wall strips within 18 cm of walls)
    rem_mask &= (pts[:, 0] > bounds["x_min"] + 0.18) & (pts[:, 0] < bounds["x_max"] - 0.18)
    rem_mask &= (pts[:, 2] > bounds["z_min"] + 0.18) & (pts[:, 2] < bounds["z_max"] - 0.18)
    # Exclude points falling inside existing semantic object 3D AABBs (with 8cm margin)
    for so in semantic_objs:
        if so.get("raw_label") == "Carpet":
            continue
        amin = so["aabb"]["min"]
        amax = so["aabb"]["max"]
        inside = (
            (pts[:, 0] >= amin[0] - 0.08) & (pts[:, 0] <= amax[0] + 0.08)
            & (pts[:, 1] >= amin[1] - 0.08) & (pts[:, 1] <= amax[1] + 0.08)
            & (pts[:, 2] >= amin[2] - 0.08) & (pts[:, 2] <= amax[2] + 0.08)
        )
        rem_mask &= ~inside
    if rem_mask.sum() < 90:
        return []

    rpts = pts[rem_mask]
    rrgb = rgb[rem_mask]
    # Voxel downsample at 7 cm for fast graph clustering
    voxel = 0.07
    coords = np.floor(rpts / voxel).astype(np.int32)
    _, inv, counts = np.unique(coords, axis=0, return_inverse=True, return_counts=True)
    n_vox = len(counts)
    if n_vox > 3500:
        # Subsample voxels
        sel = np.linspace(0, n_vox - 1, 3500, dtype=np.int32)
        keep_pts = np.isin(inv, sel)
        rpts, rrgb = rpts[keep_pts], rrgb[keep_pts]
        coords = np.floor(rpts / voxel).astype(np.int32)
        _, inv, counts = np.unique(coords, axis=0, return_inverse=True, return_counts=True)
        n_vox = len(counts)

    v_centers = np.zeros((n_vox, 3), dtype=np.float64)
    np.add.at(v_centers, inv, rpts)
    v_centers /= counts[:, None]

    tree = cKDTree(v_centers)
    pairs = tree.query_pairs(r=voxel * 1.95, output_type="ndarray")
    if len(pairs) == 0:
        return []
    adj = csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(n_vox, n_vox))
    n_cc, cc_labels = connected_components(adj, directed=False)

    clusters = []
    for cid in range(n_cc):
        vm = cc_labels == cid
        if vm.sum() < 10:
            continue
        pm = vm[inv]
        cpts = rpts[pm]
        crgb = rrgb[pm]
        if len(cpts) < 55:
            continue
        lo = np.percentile(cpts, 4, axis=0)
        hi = np.percentile(cpts, 96, axis=0)
        sz = hi - lo
        if sz[1] < 0.16 or max(sz[0], sz[2]) < 0.18 or float(np.prod(sz)) < 0.012:
            continue
        # Reject giant background/outdoor blobs (e.g. 7m mis-segmented wall/window clusters)
        if float(np.prod(sz)) > 2.2 or float(sz.max()) > 2.4:
            continue
        # Skip thin flat wall/curtain slabs or blobs sitting right in front of a window opening
        if min(sz[0], sz[2]) < 0.12 and sz[1] > 1.4:
            continue
        near_win = False
        for w in walls:
            for op in w.get("openings", []):
                wp = op["world_position"]
                if abs(0.5 * (lo[0] + hi[0]) - wp[0]) < 0.45 and abs(0.5 * (lo[2] + hi[2]) - wp[2]) < op["width"] * 0.75:
                    near_win = True
                    break
        if near_win and min(sz[0], sz[2]) < 0.45:
            continue
        if lo[1] < 0.20:
            lo[1] = 0.0
            sz[1] = hi[1]
        cx = 0.5 * (lo[0] + hi[0])
        cz = 0.5 * (lo[2] + hi[2])
        bp = fit_best_primitive(cpts, sz.tolist(), preferred=None, placement="any")
        col = extract_color_profile(crgb, k=3, category="other")
        clusters.append({
            "raw_label": "GeometricCluster",
            "label": "Geometric Cluster",
            "label_pt": "Bloco Geométrico",
            "category": "geometry",
            "source": "geometry_cluster",
            "confidence": round(float(np.clip(len(cpts) / 450.0, 0.35, 0.85)), 2),
            "detected_in_photos": [],
            "transform": {
                "position_bottom": [_r3(cx), _r3(lo[1]), _r3(cz)],
                "position_center": [_r3(cx), _r3(lo[1] + sz[1] * 0.5), _r3(cz)],
                "size_whd": [_r3(sz[0]), _r3(sz[1]), _r3(sz[2])],
                "observed_size_whd": [_r3(sz[0]), _r3(sz[1]), _r3(sz[2])],
                "depth_extrapolated": False,
                "rotation_euler_rad": [0.0, 0.0, 0.0],
                "yaw_deg": 0.0,
            },
            "aabb": {
                "min": [_r3(lo[0]), _r3(lo[1]), _r3(lo[2])],
                "max": [_r3(hi[0]), _r3(hi[1]), _r3(hi[2])],
            },
            "colors": col,
            "best_primitive": bp,
            "sub_primitives": [],
            "use_compound": False,
            "placement": "any",
            "hints": {},
            "point_count": int(len(cpts)),
            "visible": True,
        })
    clusters.sort(key=lambda c: -c["point_count"])
    return clusters[:max_clusters]


def _compute_spatial_relations(objs: list[dict[str, Any]], walls: list[dict[str, Any]]) -> None:
    """Assign explicit resting_on / on_floor / nearest_wall / adjacent_to relations & gently snap tabletop items."""
    # Assign deterministic readable IDs first
    counts: dict[str, int] = {}
    for o in objs:
        slug = "".join(ch if ch.isalnum() else "_" for ch in o["label"].lower()).strip("_")
        while "__" in slug:
            slug = slug.replace("__", "_")
        counts[slug] = counts.get(slug, 0) + 1
        o["id"] = f"{slug}_{counts[slug]}"

    # Supporting surfaces (ordered bottom-to-top)
    support_cats = {"furniture", "storage", "appliance"}
    for o in objs:
        if o["placement"] in ("wall", "floor", "ceiling") and o["raw_label"] != "Lamp":
            continue
        ob = o["transform"]["position_bottom"]
        osize = o["transform"]["size_whd"]
        ox, oy, oz = ob
        best_sup = None
        best_gap = 0.28
        for s in objs:
            if s["id"] == o["id"] or s["category"] not in support_cats:
                continue
            sa_min = s["aabb"]["min"]
            sa_max = s["aabb"]["max"]
            # Check XZ containment with modest tolerance
            margin = 0.14
            if not (sa_min[0] - margin <= ox <= sa_max[0] + margin and sa_min[2] - margin <= oz <= sa_max[2] + margin):
                continue
            # Special case: pillows on a bed/couch sit on mattress/seat top (~0.48 * height), NOT top of headboard!
            sup_y = sa_max[1]
            if s.get("raw_label") in ("Bed", "Couch") and o.get("raw_label") in ("Pillow", "Blanket"):
                sup_y = sa_min[1] + (sa_max[1] - sa_min[1]) * 0.48
                gap = abs(oy - sup_y)
                if gap < 0.48:
                    best_sup = (s["id"], sup_y)
                    best_gap = gap
                    continue
            gap = oy - sup_y
            if -0.22 <= gap <= best_gap:
                best_gap = abs(gap)
                best_sup = (s["id"], sup_y)
        if best_sup is not None:
            sup_id, sup_y = best_sup
            # Gently snap resting item cleanly onto the supporting surface so nothing floats!
            if abs(oy - sup_y) < 0.30:
                o["transform"]["position_bottom"][1] = _r3(sup_y)
                o["transform"]["position_center"][1] = _r3(sup_y + osize[1] * 0.5)
                o["aabb"]["min"][1] = _r3(sup_y)
                o["aabb"]["max"][1] = _r3(sup_y + osize[1])
            o["_resting_on"] = sup_id
        else:
            # Snap near-floor 'any' items (potted plants, floor/arc lamps, trash bins) cleanly to y = 0
            floor_tol = 0.55 if (o.get("raw_label") == "Lamp" and osize[1] >= 1.05) else 0.22
            if o["placement"] == "any" and 0.0 < oy <= floor_tol:
                o["transform"]["position_bottom"][1] = 0.0
                o["transform"]["position_center"][1] = _r3(osize[1] * 0.5)
                o["aabb"]["min"][1] = 0.0
                o["aabb"]["max"][1] = _r3(osize[1])

    # Build final spatial_relations & clean helper notes for AI agents
    for o in objs:
        pb = o["transform"]["position_bottom"]
        pc = o["transform"]["position_center"]
        nw, ndist = _nearest_wall(pc[0], pc[2], walls)
        resting = o.pop("_resting_on", None)
        on_floor = (resting is None) and (pb[1] <= 0.04)
        adj = []
        for other in objs:
            if other["id"] == o["id"] or other.get("raw_label") == "Carpet" or o.get("raw_label") == "Carpet":
                continue
            d_xz = math.hypot(pc[0] - other["transform"]["position_center"][0], pc[2] - other["transform"]["position_center"][2])
            r_sum = 0.5 * (max(o["transform"]["size_whd"][0], o["transform"]["size_whd"][2]) + max(other["transform"]["size_whd"][0], other["transform"]["size_whd"][2]))
            if d_xz - r_sum < 0.45:
                adj.append((d_xz - r_sum, other["id"]))
        adj.sort()
        o["spatial_relations"] = {
            "on_floor": on_floor,
            "height_above_floor_m": _r3(pb[1]),
            "resting_on": resting,
            "nearest_wall": nw["id"] if nw else None,
            "distance_to_nearest_wall_m": _r3(ndist) if nw else None,
            "adjacent_to": [aid for _, aid in adj[:3]],
        }
        notes = []
        if resting:
            notes.append(f"Apoiado sobre {resting}")
        elif on_floor:
            notes.append("Apoiado no piso (y=0)")
        elif o["placement"] == "wall" and nw:
            notes.append(f"Fixado em {nw['id']}")
        if nw and ndist < 0.30 and o["placement"] != "wall":
            notes.append(f"Próximo de {nw['id']} ({int(ndist*100)} cm)")
        if o["transform"]["depth_extrapolated"]:
            notes.append("Profundidade traseira completada geometricamente (vista única)")
        o["notes"] = "; ".join(notes)
    for o in objs:
        o.pop("raw_label", None)


def _encode_pointcloud_payload(pts: np.ndarray, rgb: np.ndarray, max_points: int = 20000) -> dict[str, Any]:
    """Pack downsampled colored 3D point cloud into compact base64 buffers for Three.js."""
    if len(pts) > max_points:
        idx = np.linspace(0, len(pts) - 1, max_points, dtype=np.int32)
        p = pts[idx].astype(np.float32)
        c = rgb[idx].astype(np.uint8)
    else:
        p = pts.astype(np.float32)
        c = rgb.astype(np.uint8)
    return {
        "count": int(len(p)),
        "xyz_b64_f32": base64.b64encode(p.tobytes()).decode("ascii"),
        "rgb_b64_u8": base64.b64encode(c.tobytes()).decode("ascii"),
    }


def _crop_masked_square(rgb: np.ndarray, mask: np.ndarray, size: int = 256) -> tuple[np.ndarray, np.ndarray] | None:
    ys, xs = np.where(mask)
    if len(ys) < 120:
        return None
    y1, y2 = int(np.percentile(ys, 5)), int(np.percentile(ys, 95))
    x1, x2 = int(np.percentile(xs, 5)), int(np.percentile(xs, 95))
    if y2 - y1 < 24 or x2 - x1 < 24:
        return None
    crop = rgb[y1:y2, x1:x2].copy()
    cmask = mask[y1:y2, x1:x2]
    # Replace masked-out pixels (e.g. rug in the middle of floor) with median valid color so MobileCLIP only sees the target surface!
    if (~cmask).mean() > 0.15 and cmask.sum() > 40:
        med = np.median(crop[cmask], axis=0).astype(np.uint8)
        crop[~cmask] = med
    return crop, cmask


def run_room_scan(
    photo_items: list[tuple[str, bytes]],
    scene_name: str = "Quarto Escaneado",
    device: str = "auto",
    fov_h_deg: float | None = None,
    conf_threshold: float = 0.34,
    use_detector: bool = True,
    include_residuals: bool = False,
    use_compound: bool = True,
    quality_mode: str = "balanced",
    auto_adjust_options: dict[str, Any] | None = None,
    on_progress: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Execute full end-to-end v2 metric 3D room scan: multi-model ensemble, SegFormer, MobileCLIP, textures & auto-adjust."""
    t_start = time.time()
    qmode = (quality_mode or "balanced").lower()
    if qmode not in ("fast", "balanced", "ultra"):
        qmode = "balanced"
    low_ram = is_low_memory_host()
    use_ensemble = use_detector and qmode in ("balanced", "ultra")
    use_seg = qmode in ("balanced", "ultra")
    use_clip = qmode in ("balanced", "ultra")
    use_tta = qmode == "ultra"
    dfine_variant = "m" if qmode == "ultra" else "s"

    def prog(pct: int, msg: str) -> None:
        if on_progress:
            on_progress(pct, msg)

    if not photo_items:
        raise ValueError("Envie pelo menos uma foto para escanear.")

    views: list[dict[str, Any]] = []
    n_photos = len(photo_items)
    models_used: list[str] = [MODELS["depth_vits_indoor"]["short"]]

    # Stage 0: Decode images & build intrinsics
    for i, (fname, raw_bytes) in enumerate(photo_items):
        prog(4 + i * 2, f"Foto {i+1}/{n_photos}: decodificando {fname}...")
        rgb, exif_fov = load_image_with_exif(raw_bytes, max_side=1280)
        h, w = rgb.shape[:2]
        eff_fov = fov_h_deg if (fov_h_deg and fov_h_deg > 10) else exif_fov
        K, used_fov = make_intrinsics(w, h, eff_fov)
        views.append({
            "index": i,
            "filename": fname,
            "rgb": rgb,
            "width": w,
            "height": h,
            "K": K,
            "fov_h_deg": round(used_fov, 1),
            "fov_source": "manual" if (fov_h_deg and fov_h_deg > 10) else ("exif" if exif_fov else "auto"),
            "raw_dets": [],
            "detections": [],
            "seg": None,
            "s_cv": 1.0,
            "R_cv": np.eye(3),
            "t_cv": np.zeros(3),
            "reg_status": "anchor" if i == 0 else "unregistered",
            "reg_inliers": 0,
            "reg_rmse_m": None,
            "reg_note": "Câmera âncora" if i == 0 else "",
        })

    # Stage 1: Depth Anything V2 Metric (all photos, then evict on low-RAM)
    for i, v in enumerate(views):
        prog(10 + int((i / n_photos) * 14), f"Foto {i+1}/{n_photos}: profundidade métrica 3D{' (TTA)' if use_tta else ''}...")
        v["depth"] = model_manager.estimate_depth(
            v["rgb"], device=device, tta_flip=use_tta, guided=True,
            on_progress=lambda m: prog(12, m),
        )
    if low_ram:
        model_manager.unload_except(None)

    # Stage 2: D-FINE (Objects365 — 366 classes)
    n_detectors = 0
    if use_detector:
        n_detectors += 1
        models_used.append(f"D-FINE-{dfine_variant.upper()} (Obj365)")
        for i, v in enumerate(views):
            prog(25 + int((i / n_photos) * 8), f"Foto {i+1}/{n_photos}: D-FINE-{dfine_variant.upper()} (366 classes)...")
            v["raw_dets"].extend(model_manager.detect_dfine(
                v["rgb"], variant=dfine_variant, conf_threshold=max(0.18, conf_threshold - 0.14),
                device=device, on_progress=lambda m: prog(26, m),
            ))
        if low_ram:
            model_manager.unload_except(None)

    # Stage 3: RF-DETR-Small (COCO DINOv2) for cross-architecture consensus
    if use_ensemble:
        n_detectors += 1
        models_used.append("RF-DETR-S (COCO)")
        for i, v in enumerate(views):
            prog(33 + int((i / n_photos) * 6), f"Foto {i+1}/{n_photos}: RF-DETR-Small (consenso DINOv2)...")
            v["raw_dets"].extend(model_manager.detect_rfdetr(
                v["rgb"], conf_threshold=max(0.24, conf_threshold - 0.08),
                device=device, on_progress=lambda m: prog(34, m),
            ))
        if low_ram:
            model_manager.unload_except(None)

    # Stage 4: SegFormer-B2 (ADE20K — 150 classes, isolated on low-RAM!)
    if use_seg:
        models_used.append("SegFormer-B2 (ADE20K)")
        for i, v in enumerate(views):
            prog(40 + int((i / n_photos) * 10), f"Foto {i+1}/{n_photos}: SegFormer-B2 (segmentação pixel-a-pixel)...")
            v["seg"] = model_manager.segment_ade20k(
                v["rgb"], device=device, on_progress=lambda m: prog(41, m),
            )
        if low_ram:
            model_manager.unload_except(None)

    # Stage 5: Fuse multi-model detections (WBF + SegFormer verification/specialization/rescue + NMS)
    if use_detector:
        prog(51, "Fundindo detecções (WBF + filtro SegFormer + resgate semântico)...")
        for v in views:
            v["detections"] = fuse_detections_for_view(
                v["rgb"], v["depth"], v["seg"], v["raw_dets"],
                n_detectors=max(1, n_detectors), conf_threshold=conf_threshold, enable_rescue=use_seg,
            )
            v["raw_dets"] = []

    # Stage 6: MobileCLIP-S0 zero-shot room/style/object verification & embeddings
    scene_hypothesis: dict[str, Any] = {
        "room_type": "bedroom", "room_type_pt": "Ambiente Interno",
        "style": "modern", "style_pt": "Moderno",
        "confidence": 0.5, "style_confidence": 0.5,
        "is_outdoor_likely": False, "outdoor_pixel_pct": 0.0, "arch_pixel_pct": 100.0,
        "top_candidates": [], "quality_warning": None,
    }
    arch_tex_embs: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray | None]] = {}
    if use_clip:
        models_used.append("MobileCLIP-S0 (zero-shot)")
        prog(53, "MobileCLIP-S0: validando objetos, cômodo, estilo e materiais...")
        scene_hypothesis = verify_detections_and_room_with_clip(
            views, model_manager, device=device, on_progress=lambda m: prog(54, m),
        )
        # Also encode 3 clean architectural surface crops (floor, wall, ceiling) from view 0 in one tiny batch
        v0 = views[0]
        if v0.get("seg") is not None:
            smap = v0["seg"]["seg_map"]
            id2l = v0["seg"]["id2label"]
            surf_crops: list[tuple[str, np.ndarray, np.ndarray]] = []
            for skey, names in [
                ("floor", {"floor", "flooring"}),
                ("wall", {"wall", "brick"}),
                ("ceiling", {"ceiling"}),
            ]:
                cids = [cid for cid, nm in id2l.items() if nm in names]
                if cids:
                    sm = np.isin(smap, cids)
                    if skey == "floor":
                        for d_c in v0.get("detections", []):
                            if d_c["raw_label"] == "Carpet":
                                cx1, cy1, cx2, cy2 = [max(0, c) for c in d_c["bbox_px"]]
                                sm[cy1:cy2, cx1:cx2] = False
                    res_c = _crop_masked_square(v0["rgb"], sm)
                    if res_c is not None:
                        surf_crops.append((skey, res_c[0], res_c[1]))
            if surf_crops:
                embs = model_manager.encode_clip_images([c[1] for c in surf_crops], device=device)
                for idx_s, (skey, crop, cmask) in enumerate(surf_crops):
                    arch_tex_embs[skey] = (crop, cmask, embs[idx_s] if embs is not None else None)

        # Estimate material/texture + real photo patch for every detection right while _clip_emb is hot!
        for v in views:
            ih, iw = v["rgb"].shape[:2]
            for det in v["detections"]:
                x1, y1, x2, y2 = det["bbox_px"]
                x1, y1 = max(0, x1), max(0, y1)
                x2, y2 = min(iw, x2), min(ih, y2)
                crop = v["rgb"][y1:y2, x1:x2] if (x2 > x1 + 4 and y2 > y1 + 4) else None
                smask = get_detection_seg_mask(det, v.get("seg")) if crop is not None else None
                med_rgb = [int(c) for c in np.median(crop.reshape(-1, 3), axis=0)] if (crop is not None and crop.size) else [150, 150, 150]
                tex = estimate_surface_texture(
                    crop, smask, det["raw_label"], med_rgb,
                    clip_emb=det.pop("_clip_emb", None), model_manager=model_manager,
                )
                if det["raw_label"] in ("Picture/Frame", "Blackboard/Whiteboard", "Carpet", "Monitor/TV"):
                    tex["patch_b64"] = extract_enhanced_photo_patch(v["rgb"], det["bbox_px"], det["raw_label"], seg_mask=smask)
                det["_texture"] = tex
        if low_ram:
            model_manager.unload_except(None)
    else:
        # Fast mode: strip any stray _clip_emb and assign CV/prior texture
        for v in views:
            ih, iw = v["rgb"].shape[:2]
            for det in v["detections"]:
                det.pop("_clip_emb", None)
                x1, y1, x2, y2 = [max(0, c) for c in det["bbox_px"]]
                crop = v["rgb"][y1:min(ih, y2), x1:min(iw, x2)] if (x2 > x1 + 4 and y2 > y1 + 4) else None
                med_rgb = [int(c) for c in np.median(crop.reshape(-1, 3), axis=0)] if (crop is not None and crop.size) else [150, 150, 150]
                tex = estimate_surface_texture(crop, None, det["raw_label"], med_rgb)
                det["_texture"] = tex

    # Build user-facing quality warning banner (pt-BR)
    if scene_hypothesis.get("is_outdoor_likely"):
        scene_hypothesis["quality_warning"] = (
            f"Atenção: {scene_hypothesis.get('outdoor_pixel_pct', 0):.0f}% da foto parece área externa/fachada. "
            "O PRISMA 3D é otimizado para interiores fechados; objetos externos foram filtrados."
        )
    elif views and (min(views[0]["width"], views[0]["height"]) < 420):
        scene_hypothesis["quality_warning"] = (
            f"Foto em resolução baixa ({views[0]['width']}×{views[0]['height']} px). "
            "Para precisão máxima, envie fotos com pelo menos 720p."
        )
    else:
        scene_hypothesis["quality_warning"] = None

    # Unproject strided 3D point clouds
    for v in views:
        w, h = v["width"], v["height"]
        stride = max(3, int(round(max(w, h) / 210))) if n_photos == 1 else max(4, int(round(max(w, h) / 165)))
        v["cloud"] = unproject_grid(v["rgb"], v["depth"], v["K"], stride=stride)

    # Multi-view registration
    if n_photos > 1:
        prog(54, f"Alinhando {n_photos} fotos no espaço 3D (SIFT + Umeyama + ICP)...")
        registered = {0}
        # Greedily connect unregistered views to registered views with highest inliers
        edges: dict[tuple[int, int], dict[str, Any]] = {}
        for i in range(n_photos):
            for j in range(i + 1, n_photos):
                res = _register_pair(views[i], views[j])
                if res is not None:
                    edges[(i, j)] = res
        changed = True
        while changed:
            changed = False
            best_edge = None
            best_score = -1
            for (i, j), res in edges.items():
                if (i in registered) == (j in registered):
                    continue
                if res["inliers"] > best_score:
                    best_score = res["inliers"]
                    best_edge = (i, j, res)
            if best_edge is not None:
                i, j, res = best_edge
                if i in registered:
                    dst, src = views[i], views[j]
                    s_rel, R_rel, t_rel = res["s"], res["R"], res["t"]
                else:
                    dst, src = views[j], views[i]
                    s_rel = 1.0 / res["s"]
                    R_rel = res["R"].T
                    t_rel = -s_rel * (R_rel @ res["t"])
                src["s_cv"] = dst["s_cv"] * s_rel
                src["R_cv"] = dst["R_cv"] @ R_rel
                src["t_cv"] = dst["s_cv"] * (dst["R_cv"] @ t_rel) + dst["t_cv"]
                src["reg_status"] = "registered"
                src["reg_inliers"] = res["inliers"]
                src["reg_rmse_m"] = res["rmse_m"]
                src["reg_note"] = f"Alinhada com foto {dst['index']+1} ({res['inliers']} inliers, RMSE {res['rmse_m']*100:.1f} cm)"
                registered.add(src["index"])
                changed = True
        for v in views:
            if v["reg_status"] == "unregistered":
                v["reg_note"] = "Sem sobreposição visual suficiente com as outras fotos (excluída da fusão para evitar distorção)."

    # Fuse into Three.js camera-0 frame (right-handed, Y-up, -Z forward)
    prog(62, "Fundindo nuvem de pontos e alinhando eixos Manhattan...")
    pts_list, nrm_list, rgb_list, vid_list, uv_list, zcam_list = [], [], [], [], [], []
    cam_fwds = []
    for v in views:
        if v["reg_status"] not in ("anchor", "registered"):
            cam_fwds.append(np.array([0.0, 0.0, -1.0]))
            continue
        p_cv0 = (v["s_cv"] * (v["R_cv"] @ v["cloud"]["pts_cv"].T)).T + v["t_cv"]
        n_cv0 = (v["R_cv"] @ v["cloud"]["nrm_cv"].T).T
        p_3 = (_CV_TO_THREE @ p_cv0.T).T
        n_3 = (_CV_TO_THREE @ n_cv0.T).T
        pts_list.append(p_3)
        nrm_list.append(n_3)
        rgb_list.append(v["cloud"]["rgb"])
        vid_list.append(np.full(len(p_3), v["index"], dtype=np.int32))
        uv_list.append(v["cloud"]["uv"])
        zcam_list.append(v["cloud"]["pts_cv"][:, 2] * v["s_cv"])
        fwd_3 = _CV_TO_THREE @ (v["R_cv"] @ np.array([0.0, 0.0, 1.0]))
        cam_fwds.append(fwd_3 / np.linalg.norm(fwd_3))

    all_pts = np.concatenate(pts_list, axis=0)
    all_nrm = np.concatenate(nrm_list, axis=0)
    all_rgb = np.concatenate(rgb_list, axis=0)
    all_vid = np.concatenate(vid_list, axis=0)
    all_uv = np.concatenate(uv_list, axis=0)
    all_zcam = np.concatenate(zcam_list, axis=0)

    R_man, floor_y, man_info = _manhattan_align(all_pts, all_nrm, np.array(cam_fwds))
    all_pts = (R_man @ all_pts.T).T
    all_nrm = (R_man @ all_nrm.T).T
    all_pts[:, 1] -= floor_y

    # Center XZ roughly on point cloud
    shift_x = float(0.5 * (np.percentile(all_pts[:, 0], 1) + np.percentile(all_pts[:, 0], 99)))
    shift_z = float(0.5 * (np.percentile(all_pts[:, 2], 1) + np.percentile(all_pts[:, 2], 99)))
    all_pts[:, 0] -= shift_x
    all_pts[:, 2] -= shift_z
    t_shift = np.array([-shift_x, -floor_y, -shift_z])

    # Store per-view exact OpenCV-local -> aligned world transform
    cameras_ir = []
    for v in views:
        R_3 = R_man @ _CV_TO_THREE @ v["R_cv"]
        t_3 = R_man @ (_CV_TO_THREE @ v["t_cv"]) + t_shift
        v["R_w"] = R_3
        v["t_w"] = t_3
        v["s_w"] = v["s_cv"]
        v["cam_pos_w"] = t_3
        fwd_w = R_3 @ np.array([0.0, 0.0, 1.0])
        fwd_w /= np.linalg.norm(fwd_w)
        cameras_ir.append({
            "photo_index": v["index"],
            "filename": v["filename"],
            "resolution": [v["width"], v["height"]],
            "fov_h_deg": v["fov_h_deg"],
            "fov_source": v["fov_source"],
            "position": _rv(t_3),
            "forward": _rv(fwd_w),
            "status": v["reg_status"],
            "inliers": v["reg_inliers"],
            "rmse_m": v["reg_rmse_m"],
            "note": v["reg_note"],
            "depth_range_m": [_r3(float(np.percentile(v["depth"], 2))), _r3(float(np.percentile(v["depth"], 98)))],
        })

    # Extract architecture
    prog(70, "Detectando piso, teto, paredes e janelas...")
    arch, arch_mask = _extract_architecture(all_pts, all_nrm, all_rgb, all_vid, all_uv, views)

    # Re-center whole scene strictly on room center XZ so coordinates are ultra-clean
    rc = arch["bounds"]["center"]
    rx_off, rz_off = rc[0], rc[2]
    if abs(rx_off) > 0.01 or abs(rz_off) > 0.01:
        all_pts[:, 0] -= rx_off
        all_pts[:, 2] -= rz_off
        for v in views:
            v["t_w"] = v["t_w"] - np.array([rx_off, 0.0, rz_off])
            v["cam_pos_w"] = v["t_w"]
        for c in cameras_ir:
            c["position"][0] = _r3(c["position"][0] - rx_off)
            c["position"][2] = _r3(c["position"][2] - rz_off)
        arch["floor"]["position"][0] = 0.0
        arch["floor"]["position"][2] = 0.0
        arch["ceiling"]["position"][0] = 0.0
        arch["ceiling"]["position"][2] = 0.0
        for w in arch["walls"]:
            w["position"][0] = _r3(w["position"][0] - rx_off)
            w["position"][2] = _r3(w["position"][2] - rz_off)
            w["plane_coord"] = _r3(w["plane_coord"] - (rx_off if w["axis"] == "x" else rz_off))
            for op in w["openings"]:
                op["world_position"][0] = _r3(op["world_position"][0] - rx_off)
                op["world_position"][2] = _r3(op["world_position"][2] - rz_off)
        arch["bounds"]["x_min"] = _r3(arch["bounds"]["x_min"] - rx_off)
        arch["bounds"]["x_max"] = _r3(arch["bounds"]["x_max"] - rx_off)
        arch["bounds"]["z_min"] = _r3(arch["bounds"]["z_min"] - rz_off)
        arch["bounds"]["z_max"] = _r3(arch["bounds"]["z_max"] - rz_off)
        arch["bounds"]["center"][0] = 0.0
        arch["bounds"]["center"][2] = 0.0

    # Lift semantic objects to 3D
    prog(78, "Reconstruindo objetos 3D, cores e sub-primitivas...")
    objects, claimed_mask = _lift_semantic_objects(views, arch, all_pts, all_rgb, all_vid, all_uv, all_zcam, arch_mask)

    # Residual geometric clustering
    if include_residuals:
        prog(85, "Encaixando primitivas geométricas em volumes residuais...")
        residuals = _fit_residual_clusters(all_pts, all_rgb, arch_mask | claimed_mask, arch, semantic_objs=objects, max_clusters=5)
        objects.extend(residuals)

    # Spatial relations & gentle tabletop snapping
    prog(90, "Calculando relações espaciais (piso, apoio, paredes)...")
    _compute_spatial_relations(objects, arch["walls"])

    # Attach estimated PBR textures to floor, ceiling & walls
    floor_allowed = ("wood_planks", "wood_oak", "wood_walnut", "wood_dark", "tile_ceramic", "marble", "concrete")
    wall_allowed = ("plaster_matte", "plaster_textured", "concrete", "brick", "tile_ceramic", "wood_planks", "marble")
    if "floor" in arch_tex_embs:
        fc, fm, fe = arch_tex_embs["floor"]
        arch["floor"]["colors"]["texture"] = estimate_surface_texture(fc, fm, "Floor", arch["floor"]["colors"]["primary_rgb"], clip_emb=fe, model_manager=model_manager, allowed_override=floor_allowed, default_override="wood_planks")
    else:
        arch["floor"]["colors"]["texture"] = estimate_surface_texture(None, None, "Floor", arch["floor"]["colors"]["primary_rgb"], allowed_override=floor_allowed, default_override="wood_planks")
    if "wall" in arch_tex_embs:
        wc, wm, we = arch_tex_embs["wall"]
        w_tex = estimate_surface_texture(wc, wm, "Wall", arch["walls"][0]["colors"]["primary_rgb"] if arch["walls"] else [218, 214, 206], clip_emb=we, model_manager=model_manager, allowed_override=wall_allowed, default_override="plaster_matte")
    else:
        w_tex = estimate_surface_texture(None, None, "Wall", [218, 214, 206], allowed_override=wall_allowed, default_override="plaster_matte")
    for w in arch["walls"]:
        w["colors"]["texture"] = copy.deepcopy(w_tex)
    if "ceiling" in arch_tex_embs:
        cc, cm, ce = arch_tex_embs["ceiling"]
        arch["ceiling"]["colors"]["texture"] = estimate_surface_texture(cc, cm, "Ceiling", arch["ceiling"]["colors"]["primary_rgb"], clip_emb=ce, model_manager=model_manager, allowed_override=("plaster_matte", "concrete", "wood_planks"), default_override="plaster_matte")
    else:
        arch["ceiling"]["colors"]["texture"] = estimate_surface_texture(None, None, "Ceiling", arch["ceiling"]["colors"]["primary_rgb"], allowed_override=("plaster_matte",), default_override="plaster_matte")
    del arch_tex_embs

    # Lighting estimate
    lighting = estimate_room_lighting([v["rgb"] for v in views])
    dims = arch["bounds"]["size_whd"]
    b = arch["bounds"]
    elapsed = round(time.time() - t_start, 2)

    raw_scene_ir: dict[str, Any] = {
        "schema_version": "2.0.0",
        "coordinate_system": {
            "handedness": "right",
            "up": "+Y",
            "forward_anchor": "-Z",
            "units": "meters",
            "floor_y": 0.0,
            "rotation_order": "XYZ",
            "rotation_units": "radians",
        },
        "meta": {
            "scene_name": scene_name,
            "photo_count": n_photos,
            "registered_photo_count": sum(1 for c in cameras_ir if c["status"] in ("anchor", "registered")),
            "elapsed_sec": elapsed,
            "compute_device": model_manager.active_device,
            "compute_label": model_manager.active_device_label,
            "providers": model_manager.active_providers,
            "quality_mode": qmode,
            "models_used": models_used,
            "depth_model": MODELS["depth_vits_indoor"]["name"],
            "detector_model": " + ".join(models_used[1:]) if len(models_used) > 1 else "Desativado (apenas geometria)",
            "manhattan_alignment": man_info,
            "total_points_fused": int(len(all_pts)),
            "detail_mode": "compound" if use_compound else "simple",
        },
        "scene_hypothesis": scene_hypothesis,
        "room": {
            "dimensions_whd_m": dims,
            "floor_area_m2": round(dims[0] * dims[2], 2),
            "volume_m3": round(dims[0] * dims[1] * dims[2], 2),
            "ceiling_height_m": dims[1],
            "ceiling_inferred": arch["ceiling"]["inferred"],
            "floor_polygon_xz": [
                [b["x_min"], b["z_min"]],
                [b["x_max"], b["z_min"]],
                [b["x_max"], b["z_max"]],
                [b["x_min"], b["z_max"]],
            ],
        },
        "lighting_estimate": lighting,
        "cameras": cameras_ir,
        "architecture": {
            "floor": arch["floor"],
            "ceiling": arch["ceiling"],
            "walls": arch["walls"],
        },
        "objects": objects,
    }

    # Apply Auto-Ajuste (fast, idempotent, toggleable live in the UI!)
    prog(92, "Aplicando Auto-Ajuste (bordas, texturas, apoio e suposições)...")
    eff_aa = {**DEFAULT_AUTO_ADJUST, **(auto_adjust_options or {})}
    scene_ir = apply_auto_adjust(raw_scene_ir, eff_aa)

    # Build visual artifacts (thumbnails, colorized depth maps, raw hover depth grids, detection & seg overlays)
    prog(95, "Gerando mapas de profundidade, segmentação, nuvem 3D e código...")
    photo_previews = []
    for v in views:
        depth_vis = _colorize_depth(v["depth"])
        det_vis = _draw_detections_overlay(v["rgb"], v["detections"])
        seg_url = None
        seg_legend: list[dict[str, Any]] = []
        if v.get("seg") is not None:
            seg_vis, seg_legend = render_segmentation_overlay(v["rgb"], v["seg"])
            seg_url = _encode_png_b64(seg_vis, is_rgb=True, max_w=960, quality_jpg=84)
        clean_dets = [
            {k: val for k, val in d.items() if not k.startswith("_")}
            for d in v["detections"]
        ]
        photo_previews.append({
            "photo_index": v["index"],
            "filename": v["filename"],
            "width": v["width"],
            "height": v["height"],
            "original_data_url": _encode_png_b64(v["rgb"], is_rgb=True, max_w=960, quality_jpg=84),
            "thumb_data_url": _encode_png_b64(v["rgb"], is_rgb=True, max_w=280, quality_jpg=78),
            "depth_data_url": _encode_png_b64(depth_vis, is_rgb=True, max_w=960, quality_jpg=86),
            "detections_data_url": _encode_png_b64(det_vis, is_rgb=True, max_w=960, quality_jpg=86),
            "segmentation_data_url": seg_url,
            "segmentation_legend": seg_legend,
            "depth_grid": _encode_depth_grid(v["depth"], grid_w=220),
            "detection_count": len(clean_dets),
            "detections_2d": clean_dets,
        })
        v["seg"] = None

    pointcloud = _encode_pointcloud_payload(all_pts, all_rgb, max_points=22000)
    script_js = generate_threejs_script(scene_ir, use_compound=use_compound)
    prompt_md = generate_agent_prompt(scene_ir, mode="threejs", include_sub_primitives=False, include_api=True)

    # Free heavy intermediates
    del views, all_pts, all_nrm, all_rgb, pts_list, nrm_list, rgb_list
    gc.collect()
    prog(100, f"Scan concluído em {elapsed:.1f}s!")

    return {
        "scene_ir": scene_ir,
        "raw_scene_ir": raw_scene_ir,
        "pointcloud": pointcloud,
        "photos": photo_previews,
        "script_js": script_js,
        "prompt_md": prompt_md,
        "primitives_api": PRIMITIVES_API_SPEC,
    }
