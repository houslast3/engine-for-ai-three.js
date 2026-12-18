import React, { useState } from 'react';
import { X, Download, FileJson, FileCode2, Sparkles, Box, Globe, Package, Loader2 } from 'lucide-react';
import JSZip from 'jszip';
import { downloadBlob, downloadText, PRIMITIVES_JS_SOURCE } from '../lib/codegen.js';
import { buildStandaloneHTML } from '../lib/sceneBuilder.js';

export default function ExportModal({ sceneIR, scriptJs, promptMd, primitivesApi, onExportGLB, onClose }) {
  const [busy, setBusy] = useState(null);
  const slug = (sceneIR?.meta?.scene_name || 'quarto')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'quarto';

  const handleGLB = async () => {
    setBusy('glb');
    try {
      const blob = await onExportGLB();
      downloadBlob(`${slug}_3d.glb`, blob);
    } finally {
      setBusy(null);
    }
  };

  const handleZip = async () => {
    setBusy('zip');
    try {
      const zip = new JSZip();
      zip.file('scene_ir.json', JSON.stringify(sceneIR, null, 2));
      zip.file('agent_prompt.md', promptMd || '');
      zip.file('reconstruct_room.js', scriptJs || '');
      zip.file('primitives.js', PRIMITIVES_JS_SOURCE);
      zip.file('primitives_api.json', JSON.stringify(primitivesApi || [], null, 2));
      zip.file('viewer_standalone.html', buildStandaloneHTML(scriptJs, PRIMITIVES_JS_SOURCE, sceneIR?.meta?.scene_name));
      try {
        const glb = await onExportGLB();
        zip.file(`${slug}_3d.glb`, glb);
      } catch {
        // Optional GLB if viewport empty
      }
      const out = await zip.generateAsync({ type: 'blob' });
      downloadBlob(`${slug}_prisma3d_pacote.zip`, out);
    } finally {
      setBusy(null);
    }
  };

  const items = [
    {
      id: 'zip',
      title: 'Pacote Completo (.zip)',
      desc: 'Inclui tudo: scene_ir.json, agent_prompt.md, primitives.js, reconstruct_room.js, HTML autônomo e .glb.',
      icon: Package,
      primary: true,
      action: handleZip,
    },
    {
      id: 'prompt',
      title: 'Prompt para IA / Agente (.md)',
      desc: 'Prompt pronto com instruções, coordenadas, API das primitivas e JSON da cena para colar em qualquer IA.',
      icon: Sparkles,
      action: () => downloadText(`${slug}_agent_prompt.md`, promptMd, 'text/markdown;charset=utf-8'),
    },
    {
      id: 'ir',
      title: 'Dados Estruturados (scene_ir.json)',
      desc: 'Paredes, piso, teto, janelas, objetos, posições métricas, tamanhos, yaw, cores, texturas PBR, consenso e relações espaciais.',
      icon: FileJson,
      action: () => downloadText(`${slug}_scene_ir.json`, JSON.stringify(sceneIR, null, 2), 'application/json'),
    },
    {
      id: 'script',
      title: 'Script da Cena (reconstruct_room.js)',
      desc: 'Módulo ES Three.js que recria o ambiente chamando as funções de primitives.js.',
      icon: FileCode2,
      action: () => downloadText(`${slug}_reconstruct_room.js`, scriptJs, 'application/javascript'),
    },
    {
      id: 'prims',
      title: 'Biblioteca de Primitivas (primitives.js)',
      desc: 'Todas as 29 funções prontas (createBox, createCushion, createLathe, createWall, createRoomScene...).',
      icon: FileCode2,
      action: () => downloadText('primitives.js', PRIMITIVES_JS_SOURCE, 'application/javascript'),
    },
    {
      id: 'glb',
      title: 'Modelo 3D (.glb / glTF Binário)',
      desc: 'Importe direto no Blender, Three.js, Unity, Godot ou qualquer visualizador 3D.',
      icon: Box,
      action: handleGLB,
    },
    {
      id: 'html',
      title: 'Visualizador Web Autônomo (.html)',
      desc: 'Arquivo HTML único com primitives.js + cena reconstruída embutidos (carrega Three.js via CDN).',
      icon: Globe,
      action: () => downloadText(`${slug}_viewer.html`, buildStandaloneHTML(scriptJs, PRIMITIVES_JS_SOURCE, sceneIR?.meta?.scene_name), 'text/html;charset=utf-8'),
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl bg-[#13161f] border border-[#2a3142] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#262c3b]">
          <div>
            <h3 className="text-sm font-semibold text-white">Exportar Cena & Pacote para IA</h3>
            <p className="text-[11px] text-studio-muted">{sceneIR?.meta?.scene_name}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[#222838] text-studio-muted hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-3 space-y-2 max-h-[75vh] overflow-y-auto">
          {items.map((it) => {
            const Icon = it.icon;
            const isLoading = busy === it.id;
            return (
              <button
                key={it.id}
                onClick={it.action}
                disabled={busy !== null}
                className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition disabled:opacity-50 ${
                  it.primary
                    ? 'bg-cyan-500/12 hover:bg-cyan-500/20 border-cyan-500/40'
                    : 'bg-[#0f121a] hover:bg-[#1a1f2c] border-[#242a3a]'
                }`}
              >
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  it.primary ? 'bg-cyan-500 text-[#071018]' : 'bg-[#1a1f2c] text-cyan-400'
                }`}>
                  {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white">{it.title}</div>
                  <div className="text-[10px] text-studio-muted leading-snug mt-0.5">{it.desc}</div>
                </div>
                <Download className="w-4 h-4 text-studio-muted shrink-0" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
