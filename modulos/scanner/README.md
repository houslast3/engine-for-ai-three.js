# PRISMA 3D (v2) — Scanner 3D Métrico de Ambientes

Aplicação web interativa (Three.js + React + FastAPI + ONNX Runtime) que transforma **1 ou mais fotos** de um ambiente em uma cena 3D métrica reconstruída com **primitivas paramétricas prontas**, **texturas/materiais PBR estimados**, **Auto-Ajuste em tempo real** e **dados estruturados** prontos para qualquer IA ou agente recriar a cena via script.

## Novidades da v2

1. **Ensemble multi-modelo + filtros semânticos** (5 modelos leves em ONNX, execução CPU ou GPU):
   - **Depth Anything V2 Metric Hypersim Small** — profundidade métrica real em metros (com guided filter e flip-TTA no modo Ultra).
   - **D-FINE-S / D-FINE-M INT8 (Objects365, 366 classes)** — detector primário de objetos internos.
   - **RF-DETR-Small INT8 (COCO, backbone DINOv2)** — consenso de arquitetura diferente via Weighted Boxes Fusion (WBF).
   - **SegFormer-B2 INT8 (ADE20K, 150 classes)** — segmentação pixel-a-pixel para verificar caixas, especializar móveis (`cômoda`, `estante`, `rack de TV`, `cadeira de escritório`, `poltrona`), resgatar `cortinas`/`portas`/`janelas`/`quadros`, filtrar áreas externas e recortar a profundidade real do objeto.
   - **MobileCLIP-S0 Vision (FastViT-S0, fp32)** — verificação zero-shot com banco pré-computado (`backend/data/mobileclip_prompts.npz`), classificação de cômodo/estilo e detecção de materiais.
   - **3 modos**: `Equilibrado` (5 modelos, padrão ~6–7s/foto em CPU), `Ultra` (D-FINE-M + TTA) e `Rápido` (2 modelos).
   - Gerenciamento sequencial de sessões ONNX para hosts com pouca RAM (~650–880 MB de pico).

2. **Estimativa de texturas e materiais PBR (25 materiais)**:
   - Combinação de descritores CV (gradiente, anisotropia, entropia, brilho) + MobileCLIP-S0 (restrito aos materiais válidos de cada classe).
   - Texturas procedurais PBR (`CanvasTexture` 256×256 com cache de albedo + bump, 100% offline) em `primitives.js` para madeira em tábuas, carvalho, nogueira, reboco, concreto, tijolo, cerâmica, mármore, linho, veludo, bouclé, tapete tecido, couro, rattan, metal escovado, folhagem, lousa e mais.
   - Extração e limpeza de patches reais da foto para **quadros/telas, lousas, tapetes e TVs/monitores**.

3. **Auto-Ajuste em tempo real (`POST /api/autoadjust`, `<50 ms`)**:
   - **Arredondar bordas**: bevel por material (`RoundedBoxGeometry` rápido), almofadas abauladas (`createCushion`), vasos torneados (`createLathe`) e sombras de contato (`createContactShadow`).
   - **Melhorar texturas e pares**: recuperação de albedo em sombra, ajuste de relevo/bump e harmonização de pares simétricos (ex.: criados-mudos, abajures) e paredes.
   - **Apoiar móveis oclusos e teto**: estende pernas oclusas de móveis de piso até `y = 0` e monta luminárias/ventiladores no teto.
   - **Alinhamento**: encosta móveis de parede, orienta cadeiras para mesas/pontos focais, alinha alturas de carteiras em sala de aula e reposiciona itens apoiados.
   - **Suposição da cena**: direciona a luz solar pela janela detectada e sugere itens contextuais claramente marcados como **Suposto** (4ª parede frontal, luminária de teto, cortinas, criado-mudo par simétrico), com botões para ocultar, aceitar ou remover.

## Biblioteca de primitivas (`primitives.js`)

29 funções prontas e independentes (`import * as P from './primitives.js'`): `createBox`, `createRoundedBox`, `createCushion`, `createLathe`, `createPlane`, `createCylinder`, `createSphere`, `createCone`, `createCapsule`, `createTorus`, `createWedge`, `createPrism`, `createExtrudedPolygon`, `createArch`, `createTube`, `createFloor`, `createCeiling`, `createWall`, `createWindow`, `createDoor`, `createBaseboard`, `createPillar`, `createStairs`, `createGroup`, `createObjectFromParts`, `createPrimitive`, `createLight`, `createContactShadow`, `createRoomScene`.

## Como executar

```bash
# Backend (Python 3.10+)
pip install -r backend/requirements.txt

# Frontend
cd frontend && npm install && npm run build && cd ..

# Servidor unificado (API + UI em http://localhost:8000)
uvicorn backend.app:app --host 0.0.0.0 --port 8000
```

## CLI

```bash
python3 -m backend.cli foto1.jpg foto2.jpg --mode balanced --name "Meu Quarto" --out ./saida
```
