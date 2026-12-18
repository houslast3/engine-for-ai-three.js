"""Memory-aware ONNX Runtime manager for the 5-model lightweight indoor scan pipeline (CPU or GPU).

Models:
  1. Depth Anything V2 Metric Indoor (ViT-S) — metric depth (m) + optional flip-TTA + Fast Guided Filter
  2. D-FINE Small / Medium INT8 (Objects365, 366 classes) — broad indoor 2D detection
  3. RF-DETR Small INT8 (DINOv2, COCO 91 classes) — second distinct architecture family for consensus
  4. SegFormer-B2 INT8 (ADE20K, 150 classes) — pixel-wise semantic segmentation (walls, windows, doors, curtains, furniture)
  5. MobileCLIP-S0 Vision (FastViT-S0) — zero-shot material/texture, room type, style & object verification

On constrained hosts (< 4.5 GB RAM), sessions are run sequentially (1 slot active at a time)
so peak RSS stays low and never triggers the OS OOM killer. On hosts with >= 4.5 GB RAM or GPU,
all loaded models remain cached warm in memory.
"""
from __future__ import annotations

import gc
import json
import os
import threading
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np
import onnxruntime as ort
import requests

from .config import (
    CLIP_BANK_PATH,
    DEFAULT_DEVICE,
    MODELS,
    is_low_memory_host,
    resolve_execution_providers,
)
from .labels import (
    ADE20K_ARCH_NAMES,
    ADE20K_OUTDOOR_NAMES,
    IGNORED_LABELS,
    canonicalize_coco,
    canonicalize_obj365,
    clean_label_en,
    get_prior,
)

ort.set_default_logger_severity(3)

_IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(1, 1, 3)
_IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(1, 1, 3)


def _download_file(url: str, dest: Path, on_progress: Callable[[str], None] | None = None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    if on_progress:
        on_progress(f"Baixando {dest.name}...")
    with requests.get(url, stream=True, timeout=240) as r:
        r.raise_for_status()
        total = int(r.headers.get("content-length", 0))
        done = 0
        with open(tmp, "wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    f.write(chunk)
                    done += len(chunk)
                    if on_progress and total > 0:
                        pct = int(done * 100 / total)
                        on_progress(f"Baixando {dest.name} ({pct}%)...")
    tmp.replace(dest)


def _fast_guided_filter(guide_gray: np.ndarray, src: np.ndarray, radius: int = 8, eps: float = 0.0025, sub: int = 2) -> np.ndarray:
    """Fast RGB-guided depth refinement (He et al. 2015) using pure OpenCV box filters.

    Aligns blurry monocular depth discontinuities tightly to crisp RGB object edges
    while smoothing flat wall/floor jitter without introducing edge halos.
    """
    h, w = src.shape[:2]
    I = guide_gray.astype(np.float32)
    p = src.astype(np.float32)
    if sub > 1 and min(h, w) >= 240:
        hs, ws = max(64, h // sub), max(64, w // sub)
        Is = cv2.resize(I, (ws, hs), interpolation=cv2.INTER_AREA)
        ps = cv2.resize(p, (ws, hs), interpolation=cv2.INTER_AREA)
        r = max(2, radius // sub)
    else:
        Is, ps, r = I, p, radius
    ksize = (2 * r + 1, 2 * r + 1)
    mean_I = cv2.boxFilter(Is, cv2.CV_32F, ksize)
    mean_p = cv2.boxFilter(ps, cv2.CV_32F, ksize)
    corr_I = cv2.boxFilter(Is * Is, cv2.CV_32F, ksize)
    corr_Ip = cv2.boxFilter(Is * ps, cv2.CV_32F, ksize)
    var_I = np.maximum(corr_I - mean_I * mean_I, 0.0)
    cov_Ip = corr_Ip - mean_I * mean_p
    a = cov_Ip / (var_I + eps)
    b = mean_p - a * mean_I
    mean_a = cv2.boxFilter(a, cv2.CV_32F, ksize)
    mean_b = cv2.boxFilter(b, cv2.CV_32F, ksize)
    if mean_a.shape != (h, w):
        mean_a = cv2.resize(mean_a, (w, h), interpolation=cv2.INTER_LINEAR)
        mean_b = cv2.resize(mean_b, (w, h), interpolation=cv2.INTER_LINEAR)
    return mean_a * I + mean_b


class ModelManager:
    """Thread-safe lazy & memory-aware loader for all PRISMA 3D ONNX models."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, tuple[str, ort.InferenceSession]] = {}  # key -> (device_type, sess)
        self._configs: dict[str, dict[int, str]] = {}
        self._clip_bank: dict[str, np.ndarray] | None = None
        self.active_providers: list[str] = ["CPUExecutionProvider"]
        self.active_device: str = "cpu"
        self.active_device_label: str = "CPU (ONNX Runtime)"

    def _make_session_options(self, active_type: str) -> ort.SessionOptions:
        so = ort.SessionOptions()
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        so.enable_mem_pattern = True
        so.enable_cpu_mem_arena = not is_low_memory_host()
        if active_type == "cpu":
            threads = max(1, min(4, os.cpu_count() or 2))
            so.intra_op_num_threads = threads
            so.inter_op_num_threads = 1
        return so

    def unload_except(self, keep_key: str | None = None) -> None:
        """Free cached ONNX sessions except `keep_key` to keep RAM minimal."""
        removed = False
        for k in list(self._sessions.keys()):
            if k != keep_key:
                del self._sessions[k]
                removed = True
        if removed:
            gc.collect()

    def _ensure_session(
        self,
        model_key: str,
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> ort.InferenceSession:
        with self._lock:
            providers, active_type, label = resolve_execution_providers(device)
            cached = self._sessions.get(model_key)
            if cached is not None and cached[0] == active_type:
                return cached[1]

            spec = MODELS[model_key]
            if not spec["file"].exists():
                _download_file(spec["url"], spec["file"], on_progress)

            # Evict other sessions first on low-RAM hosts before allocating the new graph
            if active_type == "cpu" and is_low_memory_host():
                self.unload_except(None)
            elif model_key in self._sessions:
                del self._sessions[model_key]
                gc.collect()

            if on_progress:
                on_progress(f"Carregando {spec['short']} ({label})...")
            so = self._make_session_options(active_type)
            sess = ort.InferenceSession(str(spec["file"]), so, providers=providers)
            self._sessions[model_key] = (active_type, sess)
            self.active_providers = sess.get_providers()
            self.active_device = (
                "gpu"
                if any(p not in ("CPUExecutionProvider", "AzureExecutionProvider") for p in self.active_providers)
                else "cpu"
            )
            self.active_device_label = label if self.active_device == active_type else "CPU (ONNX Runtime)"
            return sess

    def _ensure_id2label(
        self,
        model_key: str,
        on_progress: Callable[[str], None] | None = None,
    ) -> dict[int, str]:
        if model_key in self._configs:
            return self._configs[model_key]
        spec = MODELS[model_key]
        cfile = spec["config_file"]
        if not cfile.exists():
            _download_file(spec["config_url"], cfile, on_progress)
        cfg = json.loads(cfile.read_text(encoding="utf-8"))
        id2l = {int(k): str(v) for k, v in cfg.get("id2label", {}).items()}
        self._configs[model_key] = id2l
        return id2l

    def _ensure_clip_bank(self) -> dict[str, np.ndarray] | None:
        if self._clip_bank is not None:
            return self._clip_bank
        if not CLIP_BANK_PATH.exists():
            return None
        npz = np.load(CLIP_BANK_PATH, allow_pickle=False)
        self._clip_bank = {k: npz[k] for k in npz.files}
        return self._clip_bank

    # ------------------------------------------------------------------
    # 1. Metric Depth + Flip-TTA + Fast Guided Filter
    # ------------------------------------------------------------------
    def estimate_depth(
        self,
        rgb: np.ndarray,
        device: str = DEFAULT_DEVICE,
        tta_flip: bool = False,
        guided: bool = True,
        on_progress: Callable[[str], None] | None = None,
    ) -> np.ndarray:
        """Predict metric depth map in meters matching rgb (H, W)."""
        sess = self._ensure_session("depth_vits_indoor", device, on_progress)
        h, w = rgb.shape[:2]
        inp_size = MODELS["depth_vits_indoor"]["input_size"]
        in_name = sess.get_inputs()[0].name

        def _run_one(im_rgb: np.ndarray) -> np.ndarray:
            x = cv2.resize(im_rgb, (inp_size, inp_size), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255.0
            x = ((x - _IMAGENET_MEAN) / _IMAGENET_STD).transpose(2, 0, 1)[None, ...]
            return sess.run(None, {in_name: x})[0][0].astype(np.float32)

        depth_raw = _run_one(rgb)
        if tta_flip:
            depth_flip = _run_one(np.ascontiguousarray(rgb[:, ::-1, :]))[:, ::-1]
            # Average inverse depth (disparity) to avoid bias toward far outliers
            disp = 0.5 * (1.0 / np.maximum(depth_raw, 0.25) + 1.0 / np.maximum(depth_flip, 0.25))
            depth_raw = 1.0 / np.maximum(disp, 0.05)

        depth = cv2.resize(depth_raw, (w, h), interpolation=cv2.INTER_LINEAR)
        depth = np.clip(depth, 0.25, 19.5)

        if guided:
            # Normalize to [0, 1] for scale-independent guided filtering, preserving sharp boundaries
            d_min, d_max = float(depth.min()), float(depth.max())
            span = max(0.5, d_max - d_min)
            gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
            d_norm = (depth - d_min) / span
            d_filt = _fast_guided_filter(gray, d_norm, radius=7, eps=0.0018, sub=2 if min(h, w) >= 480 else 1)
            # Blend 75% guided + 25% raw to keep crisp edges without flattening textured wallpapers/rugs
            depth = np.clip(d_min + (0.75 * d_filt + 0.25 * d_norm) * span, 0.25, 19.5)

        depth = cv2.bilateralFilter(depth.astype(np.float32), d=5, sigmaColor=0.09, sigmaSpace=4.5)
        return depth

    # ------------------------------------------------------------------
    # 2. D-FINE (Objects365 - 366 classes, Small or Medium INT8)
    # ------------------------------------------------------------------
    def detect_dfine(
        self,
        rgb: np.ndarray,
        variant: str = "s",
        conf_threshold: float = 0.22,
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> list[dict[str, Any]]:
        """Run D-FINE-S or D-FINE-M INT8 and return raw canonicalized candidate boxes."""
        mkey = "dfine_m_obj365_q8" if variant == "m" else "dfine_s_obj365"
        id2label = self._ensure_id2label(mkey, on_progress)
        sess = self._ensure_session(mkey, device, on_progress)
        h, w = rgb.shape[:2]
        inp_size = MODELS[mkey]["input_size"]
        img = cv2.resize(rgb, (inp_size, inp_size), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
        img = img.transpose(2, 0, 1)[None, ...]
        outs = {o.name: v for o, v in zip(sess.get_outputs(), sess.run(None, {sess.get_inputs()[0].name: img}))}
        logits = outs["logits"][0]
        pred_boxes = outs["pred_boxes"][0]
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -30.0, 30.0)))
        scores = probs.max(axis=-1)
        class_ids = probs.argmax(axis=-1)

        out: list[dict[str, Any]] = []
        tag = "D-FINE-M" if variant == "m" else "D-FINE-S"
        for idx in np.argsort(-scores):
            score = float(scores[idx])
            if score < conf_threshold:
                break
            orig_label = id2label.get(int(class_ids[idx]), "")
            if not orig_label or orig_label in IGNORED_LABELS:
                continue
            canon = canonicalize_obj365(orig_label)
            if canon in IGNORED_LABELS:
                continue
            cx, cy, bw, bh = [float(v) for v in pred_boxes[idx]]
            x1 = float(np.clip(cx - bw / 2.0, 0.0, 1.0))
            y1 = float(np.clip(cy - bh / 2.0, 0.0, 1.0))
            x2 = float(np.clip(cx + bw / 2.0, 0.0, 1.0))
            y2 = float(np.clip(cy + bh / 2.0, 0.0, 1.0))
            if (x2 - x1) < 0.012 or (y2 - y1) < 0.012 or (x2 - x1) * (y2 - y1) < 0.0004:
                continue
            out.append({
                "model": tag,
                "raw_label": canon,
                "score": score,
                "box": [x1, y1, x2, y2],
            })
        return out

    # ------------------------------------------------------------------
    # 3. RF-DETR Small INT8 (DINOv2 backbone, COCO)
    # ------------------------------------------------------------------
    def detect_rfdetr(
        self,
        rgb: np.ndarray,
        conf_threshold: float = 0.28,
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> list[dict[str, Any]]:
        """Run RF-DETR Small INT8 (DINOv2, COCO) for cross-architecture consensus."""
        mkey = "rfdetr_small_coco_q8"
        id2label = self._ensure_id2label(mkey, on_progress)
        sess = self._ensure_session(mkey, device, on_progress)
        inp_size = MODELS[mkey]["input_size"]
        img = cv2.resize(rgb, (inp_size, inp_size), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
        img = ((img - _IMAGENET_MEAN) / _IMAGENET_STD).transpose(2, 0, 1)[None, ...]
        outs = {o.name: v for o, v in zip(sess.get_outputs(), sess.run(None, {sess.get_inputs()[0].name: img}))}
        logits = outs["logits"][0]
        pred_boxes = outs["pred_boxes"][0]
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -30.0, 30.0)))
        scores = probs.max(axis=-1)
        class_ids = probs.argmax(axis=-1)

        out: list[dict[str, Any]] = []
        for idx in np.argsort(-scores):
            score = float(scores[idx])
            if score < conf_threshold:
                break
            orig_label = id2label.get(int(class_ids[idx]), "")
            canon = canonicalize_coco(orig_label)
            if not canon or canon in IGNORED_LABELS:
                continue
            cx, cy, bw, bh = [float(v) for v in pred_boxes[idx]]
            x1 = float(np.clip(cx - bw / 2.0, 0.0, 1.0))
            y1 = float(np.clip(cy - bh / 2.0, 0.0, 1.0))
            x2 = float(np.clip(cx + bw / 2.0, 0.0, 1.0))
            y2 = float(np.clip(cy + bh / 2.0, 0.0, 1.0))
            if (x2 - x1) < 0.015 or (y2 - y1) < 0.015 or (x2 - x1) * (y2 - y1) < 0.0005:
                continue
            out.append({
                "model": "RF-DETR",
                "raw_label": canon,
                "score": score,
                "box": [x1, y1, x2, y2],
            })
        return out

    # ------------------------------------------------------------------
    # 4. SegFormer-B2 INT8 (ADE20K - 150 indoor classes)
    # ------------------------------------------------------------------
    def segment_ade20k(
        self,
        rgb: np.ndarray,
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> dict[str, Any]:
        """Run SegFormer-B2 ADE20K semantic segmentation and return masks at native (H, W) resolution."""
        mkey = "segformer_b2_ade20k_q8"
        id2label = self._ensure_id2label(mkey, on_progress)
        sess = self._ensure_session(mkey, device, on_progress)
        h, w = rgb.shape[:2]
        inp_size = MODELS[mkey]["input_size"]
        img = cv2.resize(rgb, (inp_size, inp_size), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
        img = ((img - _IMAGENET_MEAN) / _IMAGENET_STD).transpose(2, 0, 1)[None, ...]
        logits = sess.run(None, {sess.get_inputs()[0].name: img})[0][0]  # (150, 128, 128)
        # Compute softmax confidence at 128x128 for speed
        l_max = logits.max(axis=0, keepdims=True)
        ex = np.exp(np.clip(logits - l_max, -25.0, 0.0))
        prob_max = (ex.max(axis=0) / np.maximum(ex.sum(axis=0), 1e-8)).astype(np.float32)
        pred_128 = logits.argmax(axis=0).astype(np.uint8)
        del logits, ex

        seg_map = cv2.resize(pred_128, (w, h), interpolation=cv2.INTER_NEAREST)
        seg_conf = cv2.resize(prob_max, (w, h), interpolation=cv2.INTER_LINEAR)

        # Build quick class lookup sets
        clean_id2l = {k: v.strip().lower() for k, v in id2label.items()}
        vals, cnts = np.unique(pred_128, return_counts=True)
        tot = float(pred_128.size)
        outdoor_frac = 0.0
        arch_frac = 0.0
        summary = []
        for c, v in sorted(zip(cnts, vals), reverse=True):
            frac = float(c) / tot
            nm = clean_id2l.get(int(v), "")
            if nm in ADE20K_OUTDOOR_NAMES:
                outdoor_frac += frac
            if nm in ADE20K_ARCH_NAMES:
                arch_frac += frac
            if frac >= 0.005:
                summary.append({"id": int(v), "name": nm, "pct": round(frac * 100.0, 1)})

        return {
            "seg_map": seg_map,
            "seg_conf": seg_conf,
            "id2label": clean_id2l,
            "outdoor_frac": round(outdoor_frac, 3),
            "arch_frac": round(arch_frac, 3),
            "summary": summary[:16],
        }

    # ------------------------------------------------------------------
    # 5. MobileCLIP-S0 Vision (Zero-shot embeddings)
    # ------------------------------------------------------------------
    def encode_clip_images(
        self,
        rgb_crops: list[np.ndarray],
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> np.ndarray | None:
        """Encode a list of RGB crops into L2-normalized (N, 512) float32 embeddings."""
        if not rgb_crops:
            return np.zeros((0, 512), dtype=np.float32)
        if self._ensure_clip_bank() is None:
            return None
        sess = self._ensure_session("mobileclip_s0_vision", device, on_progress)
        in_name = sess.get_inputs()[0].name
        sz = MODELS["mobileclip_s0_vision"]["input_size"]

        embs = []
        bs = 10
        for s in range(0, len(rgb_crops), bs):
            chunk = rgb_crops[s : s + bs]
            arr = []
            for im in chunk:
                if im is None or im.size == 0:
                    arr.append(np.zeros((3, sz, sz), dtype=np.float32))
                else:
                    r = cv2.resize(im, (sz, sz), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
                    arr.append(r.transpose(2, 0, 1))
            batch = np.stack(arr, axis=0)
            e = sess.run(None, {in_name: batch})[0].astype(np.float32)
            e = e / np.maximum(np.linalg.norm(e, axis=-1, keepdims=True), 1e-8)
            embs.append(e)
        return np.concatenate(embs, axis=0)

    def classify_clip(
        self,
        emb: np.ndarray,
        bank_kind: str,
        allowed_keys: tuple[str, ...] | list[str] | None = None,
        temp: float = 28.0,
        top_k: int = 3,
    ) -> list[tuple[str, float, float]]:
        """Return list of (key, prob, raw_cosine) sorted descending."""
        bank = self._ensure_clip_bank()
        if bank is None or emb is None:
            return []
        keys = [str(k) for k in bank[f"{bank_kind}_keys"]]
        vecs = bank[f"{bank_kind}_vecs"].astype(np.float32)
        if allowed_keys:
            allowed_set = set(allowed_keys)
            keep_idx = [i for i, k in enumerate(keys) if k in allowed_set]
            if keep_idx:
                keys = [keys[i] for i in keep_idx]
                vecs = vecs[keep_idx]
        sims = emb.astype(np.float32) @ vecs.T
        scaled = (sims - sims.max()) * temp
        ex = np.exp(np.clip(scaled, -30.0, 0.0))
        probs = ex / np.maximum(ex.sum(), 1e-8)
        order = np.argsort(-sims)[:top_k]
        return [(keys[int(i)], float(probs[int(i)]), float(sims[int(i)])) for i in order]

    # Legacy convenience wrapper
    def detect_objects(
        self,
        rgb: np.ndarray,
        conf_threshold: float = 0.36,
        device: str = DEFAULT_DEVICE,
        on_progress: Callable[[str], None] | None = None,
    ) -> list[dict[str, Any]]:
        raw = self.detect_dfine(rgb, variant="s", conf_threshold=conf_threshold, device=device, on_progress=on_progress)
        h, w = rgb.shape[:2]
        out = []
        for d in raw:
            prior = get_prior(d["raw_label"])
            x1, y1, x2, y2 = d["box"]
            out.append({
                "raw_label": d["raw_label"],
                "label": clean_label_en(d["raw_label"]),
                "label_pt": prior.label_pt,
                "category": prior.category,
                "score": round(d["score"], 3),
                "models_agreed": [d["model"]],
                "bbox_norm": [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)],
                "bbox_px": [int(x1 * w), int(y1 * h), int(x2 * w), int(y2 * h)],
            })
        return out


model_manager = ModelManager()
