#!/usr/bin/env python3
"""CLI do PRISMA 3D — escaneie 1 ou mais fotos via terminal (CPU ou GPU) e gere o pacote para IA/Three.js."""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.codegen import PRIMITIVES_API_SPEC, generate_agent_prompt, generate_threejs_script
from backend.config import FRONTEND_PRIMITIVES_JS
from backend.geometry import run_room_scan


def main() -> None:
    ap = argparse.ArgumentParser(description="PRISMA 3D — Scan 3D métrico de ambientes para primitivas Three.js e agentes de IA")
    ap.add_argument("photos", nargs="+", help="Caminhos de 1 ou mais fotos do ambiente (JPG/PNG/WEBP)")
    ap.add_argument("--out", "-o", default="prisma3d_out", help="Pasta de saída (padrão: prisma3d_out)")
    ap.add_argument("--name", default="Ambiente Escaneado", help="Nome da cena")
    ap.add_argument("--device", choices=["auto", "cpu", "gpu"], default="auto", help="Dispositivo de inferência ONNX")
    ap.add_argument("--fov", type=float, default=None, help="Campo de visão horizontal em graus (padrão: EXIF/auto)")
    ap.add_argument("--conf", type=float, default=0.34, help="Confiança mínima do ensemble (0.15–0.85)")
    ap.add_argument("--mode", choices=["fast", "balanced", "ultra"], default="balanced", help="Modo de qualidade/modelos")
    ap.add_argument("--no-detector", action="store_true", help="Usar apenas profundidade + clustering geométrico")
    ap.add_argument("--residuals", action="store_true", help="Incluir blocos geométricos sem rótulo (desativado por padrão)")
    ap.add_argument("--no-auto-adjust", action="store_true", help="Desativar auto-ajuste (bordas, texturas e suposições)")
    ap.add_argument("--simple", action="store_true", help="Emitir primitivas simples em vez de objetos compostos")
    ap.add_argument("--prompt-mode", choices=["threejs", "generic", "compact"], default="threejs")
    args = ap.parse_args()

    items: list[tuple[str, bytes]] = []
    for p_str in args.photos:
        p = Path(p_str)
        if not p.exists():
            print(f"Erro: arquivo não encontrado: {p}", file=sys.stderr)
            sys.exit(1)
        items.append((p.name, p.read_bytes()))

    print(f"PRISMA 3D v2 · Escaneando {len(items)} foto(s) (mode={args.mode}, device={args.device})...")
    res = run_room_scan(
        photo_items=items,
        scene_name=args.name,
        device=args.device,
        fov_h_deg=args.fov,
        conf_threshold=args.conf,
        use_detector=not args.no_detector,
        include_residuals=bool(args.residuals),
        use_compound=not args.simple,
        quality_mode=args.mode,
        auto_adjust_options={"enabled": False} if args.no_auto_adjust else None,
        on_progress=lambda pct, msg: print(f"  [{pct:3d}%] {msg}"),
    )

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    ir = res["scene_ir"]
    (out_dir / "scene_ir.json").write_text(json.dumps(ir, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "reconstruct_room.js").write_text(generate_threejs_script(ir, use_compound=not args.simple), encoding="utf-8")
    (out_dir / "agent_prompt.md").write_text(generate_agent_prompt(ir, mode=args.prompt_mode), encoding="utf-8")
    (out_dir / "primitives_api.json").write_text(json.dumps(PRIMITIVES_API_SPEC, ensure_ascii=False, indent=2), encoding="utf-8")
    if FRONTEND_PRIMITIVES_JS.exists():
        shutil.copyfile(FRONTEND_PRIMITIVES_JS, out_dir / "primitives.js")

    dims = ir["room"]["dimensions_whd_m"]
    print(f"\nPronto! ({ir['meta']['elapsed_sec']}s em {ir['meta']['compute_label']})")
    print(f"  Cômodo: {dims[0]:.2f} × {dims[1]:.2f} × {dims[2]:.2f} m ({ir['room']['floor_area_m2']} m²)")
    print(f"  Paredes: {len(ir['architecture']['walls'])} · Objetos: {len(ir['objects'])}")
    print(f"  Arquivos salvos em: {out_dir.resolve()}")


if __name__ == "__main__":
    main()
