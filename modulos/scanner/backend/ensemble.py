"""Multi-model detection ensemble (WBF + SegFormer-B2 mask consensus + MobileCLIP verification)."""
from __future__ import annotations

from typing import Any

import cv2
import numpy as np

from .clip_vocab import MATERIAL_SPECS, ROOM_STYLES, ROOM_TYPES
from .labels import (
    ADE20K_OUTDOOR_NAMES,
    ADE20K_RESCUE_CANONICAL,
    CONFLICT_GROUP_OF,
    IGNORED_LABELS,
    canonicalize_ade20k,
    clean_label_en,
    get_prior,
    same_conflict_group,
)

# Model weights in Weighted Boxes Fusion (WBF)
MODEL_WEIGHTS = {
    "D-FINE-S": 1.00,
    "D-FINE-M": 1.28,
    "RF-DETR": 1.15,
}

# Preference order when fusing two compatible labels (more specific wins!)
LABEL_SPECIFICITY = {
    "Dresser": 3, "Wardrobe": 3, "Bookcase": 3, "TV Stand": 3, "Nightstand": 3,
    "Armchair": 3, "Office Chair": 3, "Stool": 2, "Bench": 2, "Chair": 1, "Couch": 2,
    "Coffee Table": 3, "Side Table": 2, "Desk": 2, "Dinning Table": 2, "Table": 1,
    "Floor Lamp": 3, "Ceiling Lamp": 3, "Lamp": 1,
    "Blackboard/Whiteboard": 3, "Mirror": 3, "Picture/Frame": 2,
    "Cabinet/shelf": 1,
    "Potted Plant": 3, "Flower": 2, "Vase": 2, "Bottle": 1,
}

# SegFormer ADE20K fine-grained class upgrades over generic 2D detector labels
_SEG_UPGRADES = {
    ("Cabinet/shelf", "Dresser"): "Dresser",
    ("Cabinet/shelf", "Bookcase"): "Bookcase",
    ("Cabinet/shelf", "Wardrobe"): "Wardrobe",
    ("Cabinet/shelf", "TV Stand"): "TV Stand",
    ("Chair", "Armchair"): "Armchair",
    ("Chair", "Office Chair"): "Office Chair",
    ("Couch", "Armchair"): "Armchair",
    ("Table", "Coffee Table"): "Coffee Table",
    ("Desk", "Coffee Table"): "Coffee Table",
    ("Dinning Table", "Coffee Table"): "Coffee Table",
    ("Lamp", "Ceiling Lamp"): "Ceiling Lamp",
}

# Pairs allowed to overlap heavily in 2D without suppressing the smaller one
_ALLOW_NESTED = {
    ("Pillow", "Bed"), ("Pillow", "Couch"), ("Pillow", "Armchair"),
    ("Blanket", "Bed"), ("Blanket", "Couch"),
    ("Book", "Bookcase"), ("Book", "Cabinet/shelf"), ("Book", "Desk"), ("Book", "Coffee Table"),
    ("Lamp", "Nightstand"), ("Lamp", "Desk"), ("Lamp", "Dresser"), ("Lamp", "TV Stand"), ("Lamp", "Side Table"),
    ("Monitor/TV", "Desk"), ("Monitor/TV", "TV Stand"), ("Monitor/TV", "Cabinet/shelf"),
    ("Laptop", "Desk"), ("Keyboard", "Desk"), ("Mouse", "Desk"),
    ("Cup", "Desk"), ("Cup", "Coffee Table"), ("Cup", "Dinning Table"),
    ("Vase", "Coffee Table"), ("Vase", "Dresser"), ("Vase", "Desk"), ("Vase", "Cabinet/shelf"), ("Vase", "Bookcase"),
    ("Potted Plant", "Dresser"), ("Potted Plant", "Cabinet/shelf"), ("Potted Plant", "Desk"), ("Potted Plant", "Side Table"),
    ("Picture/Frame", "Bed"), ("Mirror", "Dresser"),
    ("Curtain", "Window"), ("Chair", "Desk"), ("Chair", "Dinning Table"), ("Office Chair", "Desk"),
    ("Carpet", "Bed"), ("Carpet", "Couch"), ("Carpet", "Coffee Table"), ("Carpet", "Chair"),
    ("Bed", "Carpet"), ("Couch", "Carpet"), ("Coffee Table", "Carpet"), ("Chair", "Carpet"), ("Desk", "Carpet"),
    ("Armchair", "Carpet"), ("Office Chair", "Carpet"), ("Dinning Table", "Carpet"), ("Side Table", "Carpet"),
    ("Stool", "Carpet"), ("Nightstand", "Carpet"), ("Dresser", "Carpet"), ("TV Stand", "Carpet"),
    ("Cabinet/shelf", "Carpet"), ("Bookcase", "Carpet"), ("Potted Plant", "Carpet"),
}


def box_iou(a: list[float] | np.ndarray, b: list[float] | np.ndarray) -> float:
    x1 = max(float(a[0]), float(b[0]))
    y1 = max(float(a[1]), float(b[1]))
    x2 = min(float(a[2]), float(b[2]))
    y2 = min(float(a[3]), float(b[3]))
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    aa = max(0.0, float(a[2]) - float(a[0])) * max(0.0, float(a[3]) - float(a[1]))
    ab = max(0.0, float(b[2]) - float(b[0])) * max(0.0, float(b[3]) - float(b[1]))
    return inter / (aa + ab - inter + 1e-8)


def box_contain(small: list[float], big: list[float]) -> float:
    x1 = max(small[0], big[0])
    y1 = max(small[1], big[1])
    x2 = min(small[2], big[2])
    y2 = min(small[3], big[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    asm = max(0.0, small[2] - small[0]) * max(0.0, small[3] - small[1])
    return inter / (asm + 1e-8)


def _are_nested_allowed(la: str, lb: str) -> bool:
    return (la, lb) in _ALLOW_NESTED or (lb, la) in _ALLOW_NESTED


def _weighted_boxes_fusion(
    raw_dets: list[dict[str, Any]],
    n_detectors: int,
    iou_thr: float = 0.50,
) -> list[dict[str, Any]]:
    """Fuse 2D boxes from multiple detector architectures using semantic-group WBF."""
    if not raw_dets:
        return []
    ordered = sorted(raw_dets, key=lambda d: d["score"] * MODEL_WEIGHTS.get(d["model"], 1.0), reverse=True)
    clusters: list[list[dict[str, Any]]] = []
    cluster_boxes: list[list[float]] = []
    cluster_labels: list[str] = []

    for det in ordered:
        best_i = -1
        best_iou = iou_thr
        for i, cbox in enumerate(cluster_boxes):
            if not same_conflict_group(det["raw_label"], cluster_labels[i]):
                # Allow very tight cross-class fusion unless explicitly nested (e.g. Chair+Desk)
                if _are_nested_allowed(det["raw_label"], cluster_labels[i]):
                    continue
                if box_iou(det["box"], cbox) < 0.80:
                    continue
            # Don't fuse two distinct instances from the exact same model unless IoU is very high
            iou = box_iou(det["box"], cbox)
            if iou > best_iou:
                best_iou = iou
                best_i = i

        if best_i >= 0:
            clusters[best_i].append(det)
            # Recompute weighted average box
            ws = [d["score"] * MODEL_WEIGHTS.get(d["model"], 1.0) for d in clusters[best_i]]
            wsum = sum(ws) + 1e-8
            avg_box = [
                sum(d["box"][k] * w for d, w in zip(clusters[best_i], ws)) / wsum
                for k in range(4)
            ]
            cluster_boxes[best_i] = avg_box
            # Keep the strongest label (preferring higher specificity when scores are close)
            best_det = max(
                clusters[best_i],
                key=lambda d: d["score"] * MODEL_WEIGHTS.get(d["model"], 1.0) + 0.08 * LABEL_SPECIFICITY.get(d["raw_label"], 1),
            )
            cluster_labels[best_i] = best_det["raw_label"]
        else:
            clusters.append([det])
            cluster_boxes.append(list(det["box"]))
            cluster_labels.append(det["raw_label"])

    fused: list[dict[str, Any]] = []
    for cl, cbox, clab in zip(clusters, cluster_boxes, cluster_labels):
        models_seen = sorted({d["model"] for d in cl})
        # Weighted score per unique model (take max if same model fired twice on same cluster)
        by_model: dict[str, float] = {}
        for d in cl:
            m = d["model"]
            by_model[m] = max(by_model.get(m, 0.0), d["score"])
        top_score = max(by_model.values())
        # Consensus bonus: reward distinct detector agreement without punishing Objects365-only classes
        # (since RF-DETR/COCO only knows ~30 indoor classes, not Nightstand/Lamp/Mirror/Picture/Carpet!)
        agree_n = len(models_seen)
        if agree_n >= 3:
            fused_score = min(0.99, top_score + 0.14)
        elif agree_n == 2:
            fused_score = min(0.98, top_score + 0.09)
        else:
            fused_score = top_score
        fused.append({
            "raw_label": clab,
            "score": float(fused_score),
            "raw_score": float(top_score),
            "box": [float(np.clip(v, 0.0, 1.0)) for v in cbox],
            "models_agreed": models_seen,
            "source": "ensemble" if agree_n >= 2 else "detector",
        })
    return fused


def _analyze_seg_and_depth_in_box(
    box: list[float],
    depth: np.ndarray,
    seg_info: dict[str, Any] | None,
) -> dict[str, Any]:
    """Compute depth coherence, occlusion, and SegFormer semantic breakdown inside a normalized box."""
    h, w = depth.shape[:2]
    x1 = int(np.clip(box[0] * w, 0, w - 1))
    y1 = int(np.clip(box[1] * h, 0, h - 1))
    x2 = int(np.clip(box[2] * w, x1 + 1, w))
    y2 = int(np.clip(box[3] * h, y1 + 1, h))
    dp = depth[y1:y2, x1:x2]
    valid = dp[np.isfinite(dp) & (dp > 0.25) & (dp < 19.0)]
    if valid.size < 10:
        return {"valid": False}
    d_med = float(np.median(valid))
    d_p20 = float(np.percentile(valid, 20))
    d_p80 = float(np.percentile(valid, 80))
    d_iqr = d_p80 - d_p20

    # Check if bottom edge is occluded by a significantly closer foreground object (e.g. classroom desks!)
    occluded_bottom = False
    if y2 < h - 4:
        strip_h = max(3, int(0.025 * h))
        below = depth[y2 : min(h, y2 + strip_h), x1:x2]
        if below.size > 10 and float(np.median(below)) < d_med - 0.18:
            occluded_bottom = True

    clipped = {
        "left": box[0] <= 0.012,
        "right": box[2] >= 0.988,
        "top": box[1] <= 0.012,
        "bottom": box[3] >= 0.988,
    }
    if clipped["bottom"]:
        occluded_bottom = True

    res: dict[str, Any] = {
        "valid": True,
        "d_med": d_med,
        "d_iqr": d_iqr,
        "occluded_bottom": occluded_bottom,
        "clipped": clipped,
        "outdoor_frac": 0.0,
        "bg_frac": 0.0,
        "top_seg_canon": None,
        "top_seg_frac": 0.0,
        "seg_match_frac": 0.0,
        "seg_canon_counts": {},
    }
    if seg_info is None:
        return res

    seg_map = seg_info["seg_map"][y1:y2, x1:x2]
    id2l = seg_info["id2label"]
    # Subsample slightly for very large boxes
    if seg_map.size > 25000:
        step = max(2, int((seg_map.size / 12000) ** 0.5))
        seg_sub = seg_map[::step, ::step]
    else:
        seg_sub = seg_map
    vals, cnts = np.unique(seg_sub, return_counts=True)
    tot = float(seg_sub.size) + 1e-8
    canon_fracs: dict[str, float] = {}
    outdoor_f = 0.0
    bg_f = 0.0
    for v, c in zip(vals, cnts):
        f = float(c) / tot
        nm = id2l.get(int(v), "")
        if nm in ADE20K_OUTDOOR_NAMES:
            outdoor_f += f
        elif nm in ("wall", "ceiling", "floor"):
            bg_f += f
        else:
            cn = canonicalize_ade20k(nm)
            if cn:
                canon_fracs[cn] = canon_fracs.get(cn, 0.0) + f
    res["outdoor_frac"] = outdoor_f
    res["bg_frac"] = bg_f
    res["seg_canon_counts"] = canon_fracs
    if canon_fracs:
        tc = max(canon_fracs.items(), key=lambda kv: kv[1])
        res["top_seg_canon"] = tc[0]
        res["top_seg_frac"] = tc[1]
    return res


def _rescue_from_segformer(
    seg_info: dict[str, Any],
    depth: np.ndarray,
    existing_dets: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Extract coherent indoor object instances from SegFormer-B2 masks missed by 2D detectors."""
    seg_map = seg_info["seg_map"]
    seg_conf = seg_info["seg_conf"]
    id2l = seg_info["id2label"]
    h, w = seg_map.shape[:2]
    # Work at 256-wide grid for clean, fast connected components
    sw = 256
    sh = max(64, int(round(h * sw / max(1, w))))
    sm = cv2.resize(seg_map, (sw, sh), interpolation=cv2.INTER_NEAREST)
    sc = cv2.resize(seg_conf, (sw, sh), interpolation=cv2.INTER_LINEAR)
    dm = cv2.resize(depth, (sw, sh), interpolation=cv2.INTER_NEAREST)

    # Depth edge mask splits two overlapping same-class objects at different distances
    gx = cv2.Sobel(dm, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(dm, cv2.CV_32F, 0, 1, ksize=3)
    d_edge = np.hypot(gx, gy) > np.maximum(0.45, 0.22 * dm)

    # Group ADE20K ids by canonical rescue label
    canon_ids: dict[str, list[int]] = {}
    for cid, nm in id2l.items():
        cn = canonicalize_ade20k(nm)
        if cn in ADE20K_RESCUE_CANONICAL:
            canon_ids.setdefault(cn, []).append(cid)

    rescued: list[dict[str, Any]] = []
    tot_px = float(sw * sh)
    for canon, cids in canon_ids.items():
        mask = np.isin(sm, cids)
        if mask.sum() < max(30, int(0.004 * tot_px)):
            continue
        # Gently split on sharp depth jumps and clean specks
        split_mask = (mask & (~d_edge)).astype(np.uint8)
        kernel = np.ones((3, 3), np.uint8)
        split_mask = cv2.morphologyEx(split_mask, cv2.MORPH_OPEN, kernel)
        num, labels, stats, _ = cv2.connectedComponentsWithStats(split_mask, connectivity=8)
        for k in range(1, num):
            area = int(stats[k, cv2.CC_STAT_AREA])
            min_area = int(0.0055 * tot_px) if canon not in ("Curtain", "Carpet") else int(0.012 * tot_px)
            if area < max(32, min_area):
                continue
            bx = int(stats[k, cv2.CC_STAT_LEFT])
            by = int(stats[k, cv2.CC_STAT_TOP])
            bw = int(stats[k, cv2.CC_STAT_WIDTH])
            bh = int(stats[k, cv2.CC_STAT_HEIGHT])
            if bw < 6 or bh < 6:
                continue
            comp_mask = labels == k
            mean_conf = float(sc[comp_mask].mean())
            if mean_conf < 0.56:
                continue
            box = [bx / sw, by / sh, (bx + bw) / sw, (by + bh) / sh]
            # Check if already covered by an existing 2D detection of same or conflicting group
            covered = False
            for ex in existing_dets:
                if _are_nested_allowed(canon, ex["raw_label"]):
                    continue
                iou = box_iou(box, ex["box"])
                cont = box_contain(box, ex["box"])
                if same_conflict_group(canon, ex["raw_label"]) and (iou > 0.30 or cont > 0.52):
                    covered = True
                    break
                if iou > 0.58:
                    covered = True
                    break
            if covered:
                continue
            # Ignore tiny Curtain slivers or huge Curtains that are actually mislabeled blank walls
            if canon == "Curtain" and (bh / sh) < 0.20:
                continue
            rescued.append({
                "raw_label": canon,
                "score": float(np.clip(mean_conf * 0.78, 0.34, 0.80)),
                "raw_score": float(mean_conf),
                "box": box,
                "models_agreed": ["SegFormer-B2"],
                "source": "segformer_rescue",
            })
    return rescued


def fuse_detections_for_view(
    rgb: np.ndarray,
    depth: np.ndarray,
    seg_info: dict[str, Any] | None,
    raw_dets: list[dict[str, Any]],
    n_detectors: int = 2,
    conf_threshold: float = 0.34,
    enable_rescue: bool = True,
) -> list[dict[str, Any]]:
    """Run full multi-model fusion + SegFormer mask verification + rescue + occlusion-aware NMS."""
    h, w = rgb.shape[:2]
    fused = _weighted_boxes_fusion(raw_dets, n_detectors=max(1, n_detectors), iou_thr=0.50)

    verified: list[dict[str, Any]] = []
    for det in fused:
        lab = det["raw_label"]
        if lab in IGNORED_LABELS or lab == "Window":
            # Windows are carved directly into architectural walls (not floating box objects)
            continue
        prior = get_prior(lab)
        stats = _analyze_seg_and_depth_in_box(det["box"], depth, seg_info)
        if not stats.get("valid"):
            continue

        # 1. Reject outdoor bleed-through (trees/sky/cars/buildings/water visible through windows)
        if stats["outdoor_frac"] > 0.45:
            continue

        # 2. Cross-check with SegFormer semantic mask
        score = det["score"]
        models_agreed = list(det["models_agreed"])
        seg_match = 0.0
        seg_canon_ids: list[str] = []
        if seg_info is not None:
            scounts = stats["seg_canon_counts"]
            for sc_lab, frac in scounts.items():
                if same_conflict_group(lab, sc_lab) or (lab == "Potted Plant" and sc_lab == "Vase"):
                    seg_match += frac
                    seg_canon_ids.append(sc_lab)

            # Fine-grained label specialization from SegFormer (e.g. Cabinet -> Dresser/Bookcase/Wardrobe, Chair -> Armchair)
            top_sc = stats.get("top_seg_canon")
            top_sf = stats.get("top_seg_frac", 0.0)
            if top_sc and top_sf >= 0.32 and (lab, top_sc) in _SEG_UPGRADES:
                lab = _SEG_UPGRADES[(lab, top_sc)]
                prior = get_prior(lab)

            # Boost when SegFormer confirms the object class
            if seg_match >= 0.22:
                if "SegFormer-B2" not in models_agreed:
                    models_agreed.append("SegFormer-B2")
                score = min(0.99, score + (0.09 if seg_match >= 0.42 else 0.05))
            else:
                # Reject flat blank wall/ceiling/floor hallucinations for non-flat objects
                flat_allowed = lab in ("Picture/Frame", "Blackboard/Whiteboard", "Mirror", "Clock", "Carpet", "Ceiling Lamp")
                if not flat_allowed and stats["bg_frac"] > 0.80 and stats["d_iqr"] < 0.14 and len(models_agreed) == 1:
                    continue
                if stats["bg_frac"] > 0.88 and len(models_agreed) == 1 and det["raw_score"] < 0.62:
                    continue
                # Slight penalty if SegFormer strongly says a completely unrelated foreground object (e.g. Bed labeled as Couch? No, same group; Lamp labeled as Vase ok)
                if top_sc and top_sf >= 0.62 and not same_conflict_group(lab, top_sc) and not _are_nested_allowed(lab, top_sc) and len(models_agreed) == 1:
                    if det["raw_score"] < 0.65:
                        score -= 0.14

        # 3. Adaptive per-class threshold (single-model must be a bit stricter; multi-model consensus keeps valid occluded items!)
        base_min = max(conf_threshold, prior.keep_min_conf)
        if len(models_agreed) >= 2:
            eff_min = max(0.28, base_min - 0.07)
        else:
            eff_min = min(0.75, base_min + 0.04)
        if score < eff_min:
            continue

        # 4. Specialize Lamp -> Ceiling Lamp if flush near very top of image and flat-ish
        x1, y1, x2, y2 = det["box"]
        if lab == "Lamp" and y1 < 0.18 and (y2 - y1) < 0.14 and (x2 - x1) > (y2 - y1) * 1.6:
            lab = "Ceiling Lamp"
            prior = get_prior(lab)

        # Build compact normalized SegFormer mask crop info for 3D lifting & texture sampling
        verified.append({
            "raw_label": lab,
            "label": clean_label_en(lab),
            "label_pt": prior.label_pt,
            "category": prior.category,
            "score": round(float(score), 3),
            "raw_score": round(float(det["raw_score"]), 3),
            "models_agreed": models_agreed,
            "consensus_count": len(models_agreed),
            "source": "ensemble" if len(models_agreed) >= 2 else det["source"],
            "seg_match_frac": round(float(seg_match), 3),
            "seg_match_labels": seg_canon_ids,
            "occluded_bottom": bool(stats["occluded_bottom"]),
            "clipped": stats["clipped"],
            "box": [x1, y1, x2, y2],
            "bbox_norm": [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)],
            "bbox_px": [int(x1 * w), int(y1 * h), int(x2 * w), int(y2 * h)],
        })

    # 5. Rescue missed indoor objects from SegFormer-B2 masks (curtains, doors, bookcases, etc.)
    if enable_rescue and seg_info is not None:
        rescued = _rescue_from_segformer(seg_info, depth, verified)
        for r in rescued:
            lab = r["raw_label"]
            if lab in IGNORED_LABELS or lab == "Window":
                continue
            prior = get_prior(lab)
            stats = _analyze_seg_and_depth_in_box(r["box"], depth, seg_info)
            if not stats.get("valid") or stats["outdoor_frac"] > 0.40:
                continue
            x1, y1, x2, y2 = r["box"]
            verified.append({
                "raw_label": lab,
                "label": clean_label_en(lab),
                "label_pt": prior.label_pt,
                "category": prior.category,
                "score": round(float(r["score"]), 3),
                "raw_score": round(float(r["raw_score"]), 3),
                "models_agreed": ["SegFormer-B2"],
                "consensus_count": 1,
                "source": "segformer_rescue",
                "seg_match_frac": round(float(stats.get("seg_canon_counts", {}).get(lab, 0.5)), 3),
                "seg_match_labels": [lab],
                "occluded_bottom": bool(stats["occluded_bottom"]),
                "clipped": stats["clipped"],
                "box": [x1, y1, x2, y2],
                "bbox_norm": [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)],
                "bbox_px": [int(x1 * w), int(y1 * h), int(x2 * w), int(y2 * h)],
            })

    # 6. Final occlusion-aware cross-class NMS
    verified.sort(key=lambda d: (d["consensus_count"], d["score"]), reverse=True)
    kept: list[dict[str, Any]] = []
    for cand in verified:
        suppress = False
        ca = (cand["box"][2] - cand["box"][0]) * (cand["box"][3] - cand["box"][1])
        for k in kept:
            if _are_nested_allowed(cand["raw_label"], k["raw_label"]):
                # Still suppress near-identical box between Desk and Chair only if almost 100% same box
                if box_iou(cand["box"], k["box"]) > 0.88:
                    suppress = True
                    break
                continue
            iou = box_iou(cand["box"], k["box"])
            kb = (k["box"][2] - k["box"][0]) * (k["box"][3] - k["box"][1])
            same_grp = same_conflict_group(cand["raw_label"], k["raw_label"])
            if cand["raw_label"] == k["raw_label"] and iou > 0.45:
                suppress = True
                break
            if same_grp and (iou > 0.46 or (ca < kb and box_contain(cand["box"], k["box"]) > 0.72)):
                suppress = True
                break
            if iou > 0.76:
                suppress = True
                break
        if not suppress:
            kept.append(cand)

    for k in kept:
        k.pop("box", None)
    return kept


def get_detection_seg_mask(
    det: dict[str, Any],
    seg_info: dict[str, Any] | None,
) -> np.ndarray | None:
    """Return a boolean (h_crop, w_crop) mask for the detection's bbox from SegFormer, or None."""
    if seg_info is None:
        return None
    match_labels = set(det.get("seg_match_labels") or [])
    match_labels.add(det["raw_label"])
    # Include all labels in same conflict group
    grp = CONFLICT_GROUP_OF.get(det["raw_label"])
    id2l = seg_info["id2label"]
    valid_ids = [
        cid for cid, nm in id2l.items()
        if (cn := canonicalize_ade20k(nm)) is not None and (cn in match_labels or (grp and CONFLICT_GROUP_OF.get(cn) == grp))
    ]
    if not valid_ids:
        return None
    x1, y1, x2, y2 = det["bbox_px"]
    sub = seg_info["seg_map"][y1:y2, x1:x2]
    mask = np.isin(sub, valid_ids)
    # Require a meaningful portion of the box (otherwise SegFormer mask is too sparse/partial)
    if mask.sum() < max(40, int(0.14 * mask.size)):
        return None
    return mask


def verify_detections_and_room_with_clip(
    views: list[dict[str, Any]],
    model_manager: Any,
    device: str = "auto",
    on_progress: Any = None,
) -> dict[str, Any]:
    """Run a single batched MobileCLIP-S0 pass across all rooms and object crops.

    Populates:
      - det["clip_emb"] (512-d float32, reused by textures.py!)
      - det["clip_label"], det["clip_score"]
      - refines ambiguous labels (e.g. Cabinet -> TV Stand / Dresser / Bookcase)
      - rejects low-confidence single-model 'Background Wall' false positives
    Returns room_classification dict {room_type, room_type_pt, style, style_pt, confidence, is_outdoor_likely}.
    """
    crops: list[np.ndarray] = []
    # 1. Full room images first
    n_views = len(views)
    for v in views:
        crops.append(v["rgb"])

    # 2. All object crops (padded slightly for context, masking nothing so CLIP sees shape+context)
    det_refs: list[tuple[int, int]] = []  # (view_idx, det_idx)
    for vi, v in enumerate(views):
        rgb = v["rgb"]
        h, w = rgb.shape[:2]
        for di, det in enumerate(v.get("detections", [])):
            x1, y1, x2, y2 = det["bbox_px"]
            pw = max(6, int((x2 - x1) * 0.08))
            ph = max(6, int((y2 - y1) * 0.08))
            cx1, cy1 = max(0, x1 - pw), max(0, y1 - ph)
            cx2, cy2 = min(w, x2 + pw), min(h, y2 + ph)
            crops.append(rgb[cy1:cy2, cx1:cx2])
            det_refs.append((vi, di))

    embs = model_manager.encode_clip_images(crops, device=device, on_progress=on_progress)
    if embs is None or len(embs) == 0:
        return {
            "room_type": "bedroom",
            "room_type_pt": "Ambiente Interno",
            "style": "modern",
            "style_pt": "Moderno",
            "confidence": 0.4,
            "is_outdoor_likely": False,
        }

    # Room type & style (average embedding across views)
    room_emb = embs[:n_views].mean(axis=0)
    room_emb = room_emb / max(float(np.linalg.norm(room_emb)), 1e-8)
    r_top = model_manager.classify_clip(room_emb, "room", temp=24.0, top_k=3)
    s_top = model_manager.classify_clip(room_emb, "style", temp=24.0, top_k=2)

    room_key, room_prob, _ = r_top[0] if r_top else ("bedroom", 0.5, 0.2)
    style_key, style_prob, _ = s_top[0] if s_top else ("modern", 0.5, 0.2)

    # Cross-check outdoor warning with SegFormer outdoor_frac
    avg_outdoor = float(np.mean([v.get("seg_info", {}).get("outdoor_frac", 0.0) for v in views if v.get("seg_info")])) if any(v.get("seg_info") for v in views) else 0.0
    avg_arch = float(np.mean([v.get("seg_info", {}).get("arch_frac", 0.5) for v in views if v.get("seg_info")])) if any(v.get("seg_info") for v in views) else 0.5
    is_outdoor = (room_key == "outdoor_or_other" and avg_outdoor > 0.28) or (avg_outdoor > 0.48 and avg_arch < 0.20)
    if room_key == "outdoor_or_other" and not is_outdoor and len(r_top) > 1:
        room_key, room_prob, _ = r_top[1]

    # Object-level verification & disambiguation
    disambig_sets = {
        "Cabinet/shelf": ("Cabinet/shelf", "Dresser", "Wardrobe", "Bookcase", "TV Stand", "Nightstand", "Background Wall"),
        "Chair": ("Chair", "Armchair", "Office Chair", "Stool", "Couch", "Background Wall"),
        "Lamp": ("Lamp", "Floor Lamp", "Ceiling Lamp", "Vase", "Background Wall"),
        "Picture/Frame": ("Picture/Frame", "Blackboard/Whiteboard", "Mirror", "Monitor/TV", "Window", "Background Wall"),
        "Blackboard/Whiteboard": ("Blackboard/Whiteboard", "Picture/Frame", "Monitor/TV", "Background Wall"),
        "Desk": ("Desk", "Dinning Table", "Coffee Table", "Side Table", "Background Wall"),
        "Table": ("Desk", "Dinning Table", "Coffee Table", "Side Table", "Nightstand", "Background Wall"),
    }

    drop_set: set[tuple[int, int]] = set()
    for idx, (vi, di) in enumerate(det_refs):
        det = views[vi]["detections"][di]
        emb = embs[n_views + idx]
        det["_clip_emb"] = emb
        lab = det["raw_label"]

        # Quick check against all objects + Background Wall
        top_obj = model_manager.classify_clip(emb, "obj", temp=26.0, top_k=3)
        if not top_obj:
            continue
        best_l, best_p, best_cos = top_obj[0]
        det["clip_label"] = best_l
        det["clip_score"] = round(float(best_p), 3)

        # Reject weak single-model / rescued detections that CLIP strongly identifies as blank background wall
        if best_l == "Background Wall" and best_p > 0.42 and det["consensus_count"] == 1:
            if det["source"] == "segformer_rescue" or det["raw_score"] < 0.56:
                drop_set.add((vi, di))
                continue

        # Boost & tag MobileCLIP consensus when CLIP agrees with the detector
        if same_conflict_group(lab, best_l) and best_p >= 0.25 and best_cos >= 0.20:
            if "MobileCLIP" not in det["models_agreed"]:
                det["models_agreed"].append("MobileCLIP")
                det["consensus_count"] = len(det["models_agreed"])
                det["score"] = round(min(0.99, det["score"] + 0.03), 3)

        # Disambiguate fine-grained classes with high CLIP confidence (never override high-conf Bed/Couch/Nightstand)
        if lab in disambig_sets:
            sub = model_manager.classify_clip(emb, "obj", allowed_keys=disambig_sets[lab], temp=28.0, top_k=2)
            if sub:
                sl, sp, scos = sub[0]
                if sl == "Background Wall" and sp > 0.62 and det["consensus_count"] == 1 and det["raw_score"] < 0.58:
                    drop_set.add((vi, di))
                    continue
                if sl != "Background Wall" and sl != lab and sp > 0.56 and scos >= 0.21:
                    # Keep Blackboard if already Blackboard/Whiteboard, only promote Picture->Blackboard when very sure
                    if lab == "Picture/Frame" and sl == "Window" and det["raw_score"] > 0.70:
                        pass
                    elif sl == "TV Stand" and (det["bbox_norm"][3] < 0.55):
                        pass  # upper wall cabinet isn't a TV stand
                    elif sl == "Ceiling Lamp" and det["bbox_norm"][1] > 0.35:
                        pass
                    elif sl == "Floor Lamp" and (det["bbox_norm"][3] - det["bbox_norm"][1]) < 0.28:
                        pass
                    elif sl == "Nightstand" and lab == "Cabinet/shelf" and (det["bbox_norm"][2] - det["bbox_norm"][0]) > 0.16:
                        pass
                    elif sl == "Mirror" and lab == "Picture/Frame" and det["raw_score"] > 0.75:
                        pass
                    elif sl in ("Dresser", "Bookcase", "Wardrobe", "TV Stand", "Armchair", "Office Chair", "Coffee Table", "Floor Lamp", "Ceiling Lamp", "Blackboard/Whiteboard", "Dinning Table", "Desk"):
                        # Respect SegFormer if SegFormer already explicitly identified a specific subclass
                        if not (lab in ("Dresser", "Bookcase", "Wardrobe", "Armchair", "Office Chair")):
                            det["raw_label"] = sl
                            pr = get_prior(sl)
                            det["label"] = clean_label_en(sl)
                            det["label_pt"] = pr.label_pt
                            det["category"] = pr.category

    # Apply rejections
    if drop_set:
        for vi, v in enumerate(views):
            v["detections"] = [d for di, d in enumerate(v.get("detections", [])) if (vi, di) not in drop_set]

    # Combine room type signal with observed object histogram (e.g. Blackboard + >=3 Desks -> Classroom!)
    all_labs = [d["raw_label"] for v in views for d in v.get("detections", [])]
    if "Blackboard/Whiteboard" in all_labs and (all_labs.count("Desk") + all_labs.count("Chair") >= 4):
        room_key = "classroom"
        room_prob = max(room_prob, 0.90)
    elif "Bed" in all_labs and room_key not in ("bedroom", "studio"):
        room_key = "bedroom"
    elif "Couch" in all_labs and "Bed" not in all_labs and room_key not in ("living_room", "studio"):
        room_key = "living_room"
    elif "Refrigerator" in all_labs and "Oven" in all_labs:
        room_key = "kitchen"
    elif "Toilet" in all_labs and ("Sink" in all_labs or "Bathtub" in all_labs):
        room_key = "bathroom"

    # Also return room_emb for optional downstream use
    return {
        "room_type": room_key,
        "room_type_pt": ROOM_TYPES.get(room_key, {}).get("label_pt", "Ambiente Interno"),
        "style": style_key,
        "style_pt": ROOM_STYLES.get(style_key, {}).get("label_pt", "Moderno"),
        "confidence": round(float(room_prob), 3),
        "style_confidence": round(float(style_prob), 3),
        "is_outdoor_likely": bool(is_outdoor),
        "outdoor_pixel_pct": round(avg_outdoor * 100.0, 1),
        "arch_pixel_pct": round(avg_arch * 100.0, 1),
        "top_candidates": [{"type": k, "label_pt": ROOM_TYPES.get(k, {}).get("label_pt", k), "prob": round(p, 3)} for k, p, _ in r_top],
    }


def render_segmentation_overlay(rgb: np.ndarray, seg_info: dict[str, Any]) -> tuple[np.ndarray, list[dict[str, Any]]]:
    """Render a crisp semi-transparent RGB visualization of the SegFormer-B2 ADE20K mask + legend."""
    seg_map = seg_info["seg_map"]
    id2l = seg_info["id2label"]
    # Deterministic vibrant palette for 150 ADE20K classes (with friendly architectural colors)
    fixed = {
        "wall": (130, 148, 178),
        "floor": (176, 134, 88),
        "ceiling": (205, 212, 224),
        "windowpane": (94, 214, 255),
        "curtain": (224, 186, 118),
        "door": (168, 108, 72),
        "bed": (96, 136, 232),
        "sofa": (46, 188, 152),
        "armchair": (228, 118, 76),
        "chair": (240, 168, 68),
        "swivel chair": (240, 148, 52),
        "desk": (198, 146, 94),
        "table": (204, 156, 102),
        "coffee table": (218, 170, 108),
        "rug": (214, 198, 164),
        "cabinet": (146, 108, 196),
        "chest of drawers": (162, 116, 212),
        "bookcase": (128, 96, 192),
        "wardrobe": (152, 104, 176),
        "lamp": (255, 228, 96),
        "chandelier": (255, 238, 130),
        "painting": (236, 108, 158),
        "mirror": (142, 232, 240),
        "plant": (78, 196, 94),
        "pot": (198, 108, 68),
        "television receiver": (72, 92, 118),
        "pillow": (242, 214, 228),
        "cushion": (242, 196, 148),
    }
    lut = np.zeros((256, 3), dtype=np.uint8)
    for cid in range(256):
        nm = id2l.get(cid, "")
        if nm in fixed:
            lut[cid] = fixed[nm]
        else:
            lut[cid] = [(cid * 67 + 53) % 210 + 35, (cid * 131 + 91) % 210 + 35, (cid * 197 + 41) % 210 + 35]
    color_mask = lut[seg_map]
    overlay = (rgb.astype(np.float32) * 0.48 + color_mask.astype(np.float32) * 0.52).clip(0, 255).astype(np.uint8)
    # Subtle contour edges between semantic regions
    edge = (np.abs(np.diff(seg_map.astype(np.int16), axis=1, prepend=seg_map[:, :1])) > 0) | (
        np.abs(np.diff(seg_map.astype(np.int16), axis=0, prepend=seg_map[:1, :])) > 0
    )
    overlay[edge] = (overlay[edge].astype(np.float32) * 0.45 + 140.0).clip(0, 255).astype(np.uint8)

    legend = []
    for item in seg_info.get("summary", [])[:12]:
        c = lut[item["id"]]
        legend.append({
            "name": item["name"],
            "pct": item["pct"],
            "hex": f"#{int(c[0]):02x}{int(c[1]):02x}{int(c[2]):02x}",
        })
    return overlay, legend
