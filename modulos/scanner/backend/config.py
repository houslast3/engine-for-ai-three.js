"""Configuration, lightweight multi-model registry, and CPU/GPU device selection for PRISMA 3D."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = Path(__file__).resolve().parent
DATA_DIR = BACKEND_DIR / "data"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"
FRONTEND_PRIMITIVES_JS = ROOT_DIR / "frontend" / "src" / "lib" / "primitives.js"
SAMPLES_DIR = BACKEND_DIR / "samples"
CLIP_BANK_PATH = DATA_DIR / "mobileclip_prompts.npz"

# Keep ONNX weights in cache directory (not committed / not duplicated in workspace snapshots)
MODEL_DIR = Path(
    os.environ.get("PRISMA_MODEL_DIR", str(Path.home() / ".cache" / "prisma3d-models"))
).expanduser()
MODEL_DIR.mkdir(parents=True, exist_ok=True)

# Optional persistent jobs/cache directory
JOBS_DIR = Path(
    os.environ.get("PRISMA_JOBS_DIR", str(Path.home() / ".cache" / "prisma3d-jobs"))
).expanduser()
JOBS_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_DEVICE = os.environ.get("PRISMA_DEVICE", "auto").lower()  # auto | cpu | gpu
MAX_UPLOAD_MB = 25
MAX_PHOTOS_PER_SCAN = 12

MODELS: dict[str, dict[str, Any]] = {
    "depth_vits_indoor": {
        "name": "Depth Anything V2 Metric Indoor (ViT-S)",
        "short": "Depth V2",
        "role": "Profundidade métrica (m)",
        "file": MODEL_DIR / "depth_anything_v2_metric_hypersim_vits_518.onnx",
        "url": "https://huggingface.co/k-okada/depth-anything-v2-metric-small-onnx/resolve/main/depth_anything_v2_metric_hypersim_vits_518.onnx",
        "input_size": 518,
        "max_depth_m": 20.0,
        "license": "Apache-2.0",
        "dataset": "Hypersim (indoor metric)",
    },
    "dfine_s_obj365": {
        "name": "D-FINE Small (Objects365 - 366 classes)",
        "short": "D-FINE-S",
        "role": "Detecção 2D ampla (366 classes)",
        "file": MODEL_DIR / "dfine_s_obj365.onnx",
        "url": "https://huggingface.co/onnx-community/dfine_s_obj365-ONNX/resolve/main/onnx/model.onnx",
        "config_file": MODEL_DIR / "dfine_s_obj365_config.json",
        "config_url": "https://huggingface.co/onnx-community/dfine_s_obj365-ONNX/raw/main/config.json",
        "input_size": 640,
        "license": "Apache-2.0",
        "dataset": "Objects365 (366 classes)",
    },
    "dfine_m_obj365_q8": {
        "name": "D-FINE Medium INT8 (Objects365 - 366 classes)",
        "short": "D-FINE-M",
        "role": "Detecção 2D reforçada (modo Ultra)",
        "file": MODEL_DIR / "dfine_m_obj365_q8.onnx",
        "url": "https://huggingface.co/onnx-community/dfine_m_obj365-ONNX/resolve/main/onnx/model_int8.onnx",
        "config_file": MODEL_DIR / "dfine_s_obj365_config.json",
        "config_url": "https://huggingface.co/onnx-community/dfine_s_obj365-ONNX/raw/main/config.json",
        "input_size": 640,
        "license": "Apache-2.0",
        "dataset": "Objects365 (366 classes)",
    },
    "rfdetr_small_coco_q8": {
        "name": "RF-DETR Small INT8 (DINOv2 · COCO)",
        "short": "RF-DETR",
        "role": "Detecção 2D por consenso (backbone DINOv2)",
        "file": MODEL_DIR / "rfdetr_small_coco_q8.onnx",
        "url": "https://huggingface.co/onnx-community/rfdetr_small-ONNX/resolve/main/onnx/model_int8.onnx",
        "config_file": MODEL_DIR / "rfdetr_small_coco_config.json",
        "config_url": "https://huggingface.co/onnx-community/rfdetr_small-ONNX/raw/main/config.json",
        "input_size": 512,
        "license": "Apache-2.0",
        "dataset": "COCO (91 classes)",
    },
    "segformer_b2_ade20k_q8": {
        "name": "SegFormer-B2 INT8 (ADE20K - 150 classes)",
        "short": "SegFormer-B2",
        "role": "Segmentação pixel-a-pixel (paredes, janelas, móveis)",
        "file": MODEL_DIR / "segformer_b2_ade20k_q8.onnx",
        "url": "https://huggingface.co/Xenova/segformer-b2-finetuned-ade-512-512/resolve/main/onnx/model_quantized.onnx",
        "config_file": MODEL_DIR / "segformer_b2_ade20k_config.json",
        "config_url": "https://huggingface.co/Xenova/segformer-b2-finetuned-ade-512-512/raw/main/config.json",
        "input_size": 512,
        "license": "NVIDIA/Apache",
        "dataset": "ADE20K (150 classes)",
    },
    "mobileclip_s0_vision": {
        "name": "MobileCLIP-S0 Vision (FastViT-S0)",
        "short": "MobileCLIP",
        "role": "Zero-shot: materiais, texturas, tipo de cômodo e validação",
        "file": MODEL_DIR / "mobileclip_s0_vision.onnx",
        "url": "https://huggingface.co/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx",
        "input_size": 256,
        "license": "Apple AMLR",
        "dataset": "DataCompDR (512-d)",
    },
}

DEFAULT_AUTO_ADJUST: dict[str, Any] = {
    "enabled": True,
    "round_edges": True,
    "round_strength": 0.78,
    "enhance_textures": True,
    "texture_strength": 0.80,
    "ground_occluded": True,
    "align_furniture": True,
    "infer_scene": True,
    "infer_context": True,
}

SAMPLE_SCENES = [
    {
        "id": "bedroom",
        "name": "Quarto Moderno",
        "subtitle": "Cama, criados, abajures, cômoda, cortinas, espelho redondo e janela",
        "photos": ["bedroom_main.jpg"],
        "default_fov": 68.0,
    },
    {
        "id": "bedroom_multi",
        "name": "Quarto Multi-Ângulo (2 fotos)",
        "subtitle": "Fusão 3D com registro SIFT + Umeyama + ICP entre 2 perspectivas",
        "photos": ["bedroom_main.jpg", "bedroom_angle2.jpg"],
        "default_fov": 68.0,
    },
    {
        "id": "office",
        "name": "Home Office & Leitura",
        "subtitle": "Mesa, monitor, cadeira giratória, estante de livros, poltrona e cortina",
        "photos": ["office_studio.jpg"],
        "default_fov": 68.0,
    },
    {
        "id": "living",
        "name": "Sala de Estar",
        "subtitle": "Sofá veludo esmeralda, poltrona terracota, TV, rack, mesa e luminária arco",
        "photos": ["living_room.jpg"],
        "default_fov": 68.0,
    },
]

GPU_PROVIDER_PRIORITY = [
    "TensorrtExecutionProvider",
    "CUDAExecutionProvider",
    "CoreMLExecutionProvider",
    "DmlExecutionProvider",
    "ROCMExecutionProvider",
    "OpenVINOExecutionProvider",
]


def is_low_memory_host() -> bool:
    """True on constrained hosts (< 4.5 GB RAM) where ONNX models should run 1 slot at a time."""
    if os.environ.get("PRISMA_LOW_MEM", "").strip() in ("1", "true", "yes"):
        return True
    if os.environ.get("PRISMA_LOW_MEM", "").strip() in ("0", "false", "no"):
        return False
    try:
        import psutil
        mem = psutil.virtual_memory()
        return (mem.total / (1024**3)) < 4.5 or (mem.available / (1024**3)) < 1.15
    except Exception:
        return True


def resolve_execution_providers(device: str = "auto") -> tuple[list[str], str, str]:
    """Return (providers, active_device_type, human_label)."""
    import onnxruntime as ort

    available = ort.get_available_providers()
    req = (device or "auto").lower().strip()

    if req == "cpu":
        return ["CPUExecutionProvider"], "cpu", "CPU (ONNX Runtime)"

    for prov in GPU_PROVIDER_PRIORITY:
        if prov in available:
            short = prov.replace("ExecutionProvider", "")
            return [prov, "CPUExecutionProvider"], "gpu", f"GPU · {short}"

    return ["CPUExecutionProvider"], "cpu", "CPU (ONNX Runtime)"


def get_system_info(device: str = "auto") -> dict[str, Any]:
    """Inspect runtime hardware, ONNX providers, and model download state."""
    import onnxruntime as ort
    import psutil

    available = ort.get_available_providers()
    providers, active_type, label = resolve_execution_providers(device)
    has_gpu = any(p in available for p in GPU_PROVIDER_PRIORITY)
    mem = psutil.virtual_memory()
    return {
        "device_requested": device,
        "device_active": active_type,
        "device_label": label,
        "has_gpu": has_gpu,
        "low_memory_mode": is_low_memory_host(),
        "clip_bank_ready": CLIP_BANK_PATH.exists(),
        "onnxruntime_version": ort.__version__,
        "available_providers": available,
        "selected_providers": providers,
        "cpu_count": os.cpu_count() or 1,
        "ram_total_gb": round(mem.total / (1024**3), 2),
        "ram_available_gb": round(mem.available / (1024**3), 2),
        "model_dir": str(MODEL_DIR),
        "models": {
            k: {
                "name": v["name"],
                "short": v.get("short", k),
                "role": v.get("role", ""),
                "ready": v["file"].exists(),
                "size_mb": round(v["file"].stat().st_size / 1e6, 1) if v["file"].exists() else None,
                "dataset": v["dataset"],
            }
            for k, v in MODELS.items()
        },
    }
