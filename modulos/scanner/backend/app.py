"""FastAPI backend for PRISMA 3D — CPU/GPU Metric 3D Room Scanner & AI Handoff API."""
from __future__ import annotations

import io
import json
import threading
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .autoadjust import apply_auto_adjust
from .clip_vocab import MATERIAL_SPECS
from .codegen import PRIMITIVES_API_SPEC, generate_agent_prompt, generate_threejs_script
from .config import (
    DEFAULT_AUTO_ADJUST,
    DEFAULT_DEVICE,
    FRONTEND_DIST_DIR,
    FRONTEND_PRIMITIVES_JS,
    JOBS_DIR,
    MAX_PHOTOS_PER_SCAN,
    MAX_UPLOAD_MB,
    SAMPLE_SCENES,
    SAMPLES_DIR,
    get_system_info,
)
from .geometry import run_room_scan

app = FastAPI(
    title="PRISMA 3D API",
    version="2.0.0",
    description="Metric 3D room scanner v2 (Depth Anything V2 + D-FINE + RF-DETR + SegFormer-B2 + MobileCLIP-S0) exporting Three.js primitives & AI/Agent Scene IR.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory job registry (stores lightweight metadata + last N completed results on disk in JOBS_DIR)
_jobs_lock = threading.Lock()
_jobs: dict[str, dict[str, Any]] = {}
_MAX_CACHED_JOBS = 12


def _job_file(job_id: str) -> Path:
    return JOBS_DIR / f"{job_id}.json"


def _prune_old_jobs() -> None:
    files = sorted(JOBS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[_MAX_CACHED_JOBS:]:
        if old.stem.startswith("sample_"):
            continue
        try:
            old.unlink()
        except OSError:
            pass


def _save_job_result(job_id: str, result: dict[str, Any]) -> None:
    _job_file(job_id).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    _prune_old_jobs()


def _load_job_result(job_id: str) -> dict[str, Any] | None:
    fp = _job_file(job_id)
    if not fp.exists():
        return None
    try:
        return json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return None


def _run_job_worker(job_id: str, photo_items: list[tuple[str, bytes]], params: dict[str, Any]) -> None:
    def on_progress(pct: int, msg: str) -> None:
        with _jobs_lock:
            if job_id in _jobs:
                _jobs[job_id]["progress"] = pct
                _jobs[job_id]["message"] = msg

    try:
        with _jobs_lock:
            _jobs[job_id]["status"] = "running"
            _jobs[job_id]["progress"] = 3
            _jobs[job_id]["message"] = "Iniciando pipeline 3D..."
        result = run_room_scan(
            photo_items=photo_items,
            scene_name=params["scene_name"],
            device=params["device"],
            fov_h_deg=params["fov_h_deg"],
            conf_threshold=params["conf_threshold"],
            use_detector=params["use_detector"],
            include_residuals=params["include_residuals"],
            use_compound=params["use_compound"],
            quality_mode=params.get("quality_mode", "balanced"),
            auto_adjust_options=params.get("auto_adjust_options"),
            on_progress=on_progress,
        )
        result["job_id"] = job_id
        _save_job_result(job_id, result)
        with _jobs_lock:
            _jobs[job_id].update({
                "status": "done",
                "progress": 100,
                "message": "Concluído!",
                "finished_at": time.time(),
            })
    except Exception as exc:
        with _jobs_lock:
            _jobs[job_id].update({
                "status": "error",
                "progress": 0,
                "message": f"Erro: {exc}",
                "error": str(exc),
                "finished_at": time.time(),
            })


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "service": "prisma3d"}


@app.get("/api/system")
def system_info(device: str = DEFAULT_DEVICE) -> dict[str, Any]:
    return get_system_info(device)


@app.get("/api/primitives/schema")
def primitives_schema() -> dict[str, Any]:
    return {"schema_version": "2.0.0", "functions": PRIMITIVES_API_SPEC}


@app.get("/api/materials")
def list_materials() -> dict[str, Any]:
    return {"materials": [{"id": k, **v} for k, v in MATERIAL_SPECS.items()]}


@app.get("/api/primitives/source")
def primitives_source() -> PlainTextResponse:
    if not FRONTEND_PRIMITIVES_JS.exists():
        raise HTTPException(404, "primitives.js não encontrado")
    return PlainTextResponse(
        FRONTEND_PRIMITIVES_JS.read_text(encoding="utf-8"),
        media_type="application/javascript",
    )


@app.get("/api/samples")
def list_samples() -> dict[str, Any]:
    items = []
    for s in SAMPLE_SCENES:
        available = all((SAMPLES_DIR / fn).exists() for fn in s["photos"])
        if not available:
            continue
        items.append({
            **s,
            "thumb_url": f"/api/samples/image/{s['photos'][0]}",
            "photo_urls": [f"/api/samples/image/{fn}" for fn in s["photos"]],
            "cached": _job_file(f"sample_v2_{s['id']}").exists(),
        })
    return {"samples": items}


@app.get("/api/samples/image/{filename}")
def sample_image(filename: str) -> FileResponse:
    safe = Path(filename).name
    fp = SAMPLES_DIR / safe
    if not fp.exists() or fp.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
        raise HTTPException(404, "Imagem de exemplo não encontrada")
    return FileResponse(fp)


def _parse_aa_form(raw: str | None) -> dict[str, Any] | None:
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return {**DEFAULT_AUTO_ADJUST, **parsed}
    except Exception:
        pass
    return None


@app.post("/api/samples/{sample_id}/scan")
def scan_sample(
    sample_id: str,
    device: str = Form(DEFAULT_DEVICE),
    fov_h_deg: float | None = Form(None),
    conf_threshold: float = Form(0.34),
    use_detector: bool = Form(True),
    include_residuals: bool = Form(False),
    use_compound: bool = Form(True),
    quality_mode: str = Form("balanced"),
    auto_adjust_json: str | None = Form(None),
    force_refresh: bool = Form(False),
) -> dict[str, Any]:
    sample = next((s for s in SAMPLE_SCENES if s["id"] == sample_id), None)
    if sample is None:
        raise HTTPException(404, f"Exemplo '{sample_id}' não encontrado")

    aa_opts = _parse_aa_form(auto_adjust_json)
    is_default = (
        (fov_h_deg is None or fov_h_deg <= 0)
        and abs(conf_threshold - 0.34) < 0.015
        and use_detector
        and not include_residuals
        and use_compound
        and (quality_mode or "balanced").lower() == "balanced"
        and aa_opts is None
    )
    cache_id = f"sample_v2_{sample_id}"
    if is_default and not force_refresh and _job_file(cache_id).exists():
        return {"job_id": cache_id, "status": "done", "cached": True}

    photo_items = [(fn, (SAMPLES_DIR / fn).read_bytes()) for fn in sample["photos"]]
    job_id = cache_id if is_default else f"job_{uuid.uuid4().hex[:10]}"
    params = {
        "scene_name": sample["name"],
        "device": device,
        "fov_h_deg": fov_h_deg if (fov_h_deg and fov_h_deg > 0) else None,
        "conf_threshold": float(conf_threshold),
        "use_detector": bool(use_detector),
        "include_residuals": bool(include_residuals),
        "use_compound": bool(use_compound),
        "quality_mode": (quality_mode or "balanced").lower(),
        "auto_adjust_options": aa_opts,
    }
    with _jobs_lock:
        _jobs[job_id] = {"job_id": job_id, "status": "queued", "progress": 1, "message": "Na fila...", "created_at": time.time()}
    threading.Thread(target=_run_job_worker, args=(job_id, photo_items, params), daemon=True).start()
    return {"job_id": job_id, "status": "queued", "cached": False}


@app.post("/api/scan")
async def start_scan(
    files: list[UploadFile] = File(...),
    scene_name: str = Form("Meu Quarto"),
    device: str = Form(DEFAULT_DEVICE),
    fov_h_deg: float | None = Form(None),
    conf_threshold: float = Form(0.34),
    use_detector: bool = Form(True),
    include_residuals: bool = Form(False),
    use_compound: bool = Form(True),
    quality_mode: str = Form("balanced"),
    auto_adjust_json: str | None = Form(None),
    sync: bool = Form(False),
) -> Any:
    if not files:
        raise HTTPException(400, "Envie pelo menos uma foto.")
    if len(files) > MAX_PHOTOS_PER_SCAN:
        raise HTTPException(400, f"Máximo de {MAX_PHOTOS_PER_SCAN} fotos por scan.")

    photo_items: list[tuple[str, bytes]] = []
    for f in files:
        data = await f.read()
        if len(data) == 0:
            continue
        if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
            raise HTTPException(400, f"Arquivo {f.filename} excede {MAX_UPLOAD_MB} MB.")
        photo_items.append((f.filename or f"foto_{len(photo_items)+1}.jpg", data))

    if not photo_items:
        raise HTTPException(400, "Nenhum arquivo válido recebido.")

    params = {
        "scene_name": scene_name.strip() or "Meu Quarto",
        "device": device,
        "fov_h_deg": fov_h_deg if (fov_h_deg and fov_h_deg > 0) else None,
        "conf_threshold": float(conf_threshold),
        "use_detector": bool(use_detector),
        "include_residuals": bool(include_residuals),
        "use_compound": bool(use_compound),
        "quality_mode": (quality_mode or "balanced").lower(),
        "auto_adjust_options": _parse_aa_form(auto_adjust_json),
    }

    job_id = f"job_{uuid.uuid4().hex[:10]}"
    if sync:
        result = run_room_scan(photo_items=photo_items, **params)
        result["job_id"] = job_id
        _save_job_result(job_id, result)
        return JSONResponse(result)

    with _jobs_lock:
        _jobs[job_id] = {"job_id": job_id, "status": "queued", "progress": 1, "message": "Na fila...", "created_at": time.time()}
    threading.Thread(target=_run_job_worker, args=(job_id, photo_items, params), daemon=True).start()
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}/status")
def job_status(job_id: str) -> dict[str, Any]:
    with _jobs_lock:
        info = _jobs.get(job_id)
    if info:
        return info
    if _job_file(job_id).exists():
        return {"job_id": job_id, "status": "done", "progress": 100, "message": "Concluído"}
    raise HTTPException(404, "Job não encontrado")


@app.get("/api/jobs/{job_id}/result")
def job_result(job_id: str) -> JSONResponse:
    res = _load_job_result(job_id)
    if res is None:
        raise HTTPException(404, "Resultado não encontrado")
    return JSONResponse(res)


@app.get("/api/jobs/{job_id}/ir")
def job_ir(job_id: str) -> JSONResponse:
    """Return strictly the clean Scene IR JSON (ideal for external AI agents)."""
    res = _load_job_result(job_id)
    if res is None:
        raise HTTPException(404, "Resultado não encontrado")
    return JSONResponse(res["scene_ir"])


@app.get("/api/jobs/{job_id}/prompt")
def job_prompt(job_id: str, mode: str = "threejs", include_sub: bool = False, include_api: bool = True) -> PlainTextResponse:
    res = _load_job_result(job_id)
    if res is None:
        raise HTTPException(404, "Resultado não encontrado")
    return PlainTextResponse(
        generate_agent_prompt(res["scene_ir"], mode=mode, include_sub_primitives=include_sub, include_api=include_api),
        media_type="text/markdown; charset=utf-8",
    )


@app.get("/api/jobs/{job_id}/script")
def job_script(job_id: str, use_compound: bool = True) -> PlainTextResponse:
    res = _load_job_result(job_id)
    if res is None:
        raise HTTPException(404, "Resultado não encontrado")
    return PlainTextResponse(
        generate_threejs_script(res["scene_ir"], use_compound=use_compound),
        media_type="application/javascript; charset=utf-8",
    )


@app.post("/api/autoadjust")
def run_autoadjust(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    """Re-apply idempotent Auto-Ajuste (<50ms) to a cached job's raw_scene_ir or inline raw_scene_ir."""
    raw_ir = payload.get("raw_scene_ir")
    job_id = payload.get("job_id")
    if raw_ir is None and job_id:
        res = _load_job_result(str(job_id))
        if res is not None:
            raw_ir = res.get("raw_scene_ir") or res.get("scene_ir")
    if raw_ir is None:
        raise HTTPException(400, "Informe job_id ou raw_scene_ir.")
    options = payload.get("options") or {}
    use_compound = bool(payload.get("use_compound", True))
    adjusted = apply_auto_adjust(raw_ir, options)
    return {
        "scene_ir": adjusted,
        "script_js": generate_threejs_script(adjusted, use_compound=use_compound),
        "prompt_md": generate_agent_prompt(adjusted, mode="threejs", include_sub_primitives=False, include_api=True),
    }


@app.post("/api/codegen")
def regenerate_codegen(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    """Regenerate script_js & agent_prompt.md from an edited scene_ir (used by UI or agents)."""
    scene_ir = payload.get("scene_ir")
    if not scene_ir:
        raise HTTPException(400, "scene_ir obrigatório")
    use_compound = bool(payload.get("use_compound", True))
    prompt_mode = str(payload.get("prompt_mode", "threejs"))
    include_sub = bool(payload.get("include_sub", False))
    include_api = bool(payload.get("include_api", True))
    return {
        "script_js": generate_threejs_script(scene_ir, use_compound=use_compound),
        "prompt_md": generate_agent_prompt(scene_ir, mode=prompt_mode, include_sub_primitives=include_sub, include_api=include_api),
    }


@app.post("/api/export/bundle")
def export_bundle(payload: dict[str, Any] = Body(...)) -> StreamingResponse:
    """Package scene_ir.json, agent_prompt.md, reconstruct_room.js, primitives.js and README into a ZIP."""
    scene_ir = payload.get("scene_ir")
    if not scene_ir:
        raise HTTPException(400, "scene_ir obrigatório")
    script_js = payload.get("script_js") or generate_threejs_script(scene_ir, use_compound=True)
    prompt_md = payload.get("prompt_md") or generate_agent_prompt(scene_ir, mode="threejs")
    standalone_html = payload.get("standalone_html")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("scene_ir.json", json.dumps(scene_ir, ensure_ascii=False, indent=2))
        zf.writestr("agent_prompt.md", prompt_md)
        zf.writestr("reconstruct_room.js", script_js)
        zf.writestr("primitives_api.json", json.dumps(PRIMITIVES_API_SPEC, ensure_ascii=False, indent=2))
        if FRONTEND_PRIMITIVES_JS.exists():
            zf.writestr("primitives.js", FRONTEND_PRIMITIVES_JS.read_text(encoding="utf-8"))
        if standalone_html:
            zf.writestr("viewer_standalone.html", standalone_html)
        zf.writestr(
            "README_PACOTE.txt",
            "PRISMA 3D — Pacote de Reconstrução 3D\n"
            "=====================================\n"
            "- scene_ir.json: Dados métricos completos (paredes, piso, teto, janelas, objetos, posições, tamanhos, rotações, cores e relações espaciais).\n"
            "- agent_prompt.md: Prompt pronto para colar em qualquer IA/agente (ChatGPT, Claude, Gemini, Cursor, etc.) para gerar ou refinar o script 3D.\n"
            "- primitives.js: Biblioteca Three.js com todas as funções prontas de primitivas (createBox, createWall, createCylinder, etc.).\n"
            "- reconstruct_room.js: Script Three.js gerado automaticamente chamando primitives.js.\n"
            "- primitives_api.json: Catálogo em JSON das assinaturas das funções de primitivas.\n"
            "- viewer_standalone.html: Visualizador 3D autônomo (requer internet para carregar Three.js via importmap CDN, ou sirva localmente).\n",
        )
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="prisma3d_pacote.zip"'},
    )


@app.on_event("startup")
def _warmup_models() -> None:
    """Pre-warm default sample cache in background if not yet cached, keeping server boot instant."""
    def _bg() -> None:
        try:
            cache_id = "sample_v2_bedroom"
            if not _job_file(cache_id).exists() and (SAMPLES_DIR / "bedroom_main.jpg").exists():
                items = [("bedroom_main.jpg", (SAMPLES_DIR / "bedroom_main.jpg").read_bytes())]
                res = run_room_scan(items, scene_name="Quarto Moderno", device=DEFAULT_DEVICE, quality_mode="balanced")
                res["job_id"] = cache_id
                _save_job_result(cache_id, res)
        except Exception as e:
            print(f"[warmup] aviso: {e}")

    threading.Thread(target=_bg, daemon=True).start()


# Serve built React frontend in production/preview mode
if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(404, "Endpoint não encontrado")
        cand = FRONTEND_DIST_DIR / full_path
        if full_path and cand.exists() and cand.is_file():
            return FileResponse(cand)
        return FileResponse(FRONTEND_DIST_DIR / "index.html")
