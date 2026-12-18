import React from 'react';
import {
  Box,
  Cpu,
  Download,
  PanelLeft,
  PanelRight,
  Scan,
  Sparkles,
  Layers,
  Grid,
  Cloud,
} from 'lucide-react';

const VIEW_MODES = [
  { id: 'primitives', label: 'Primitivas', icon: Box },
  { id: 'hybrid', label: 'Híbrido', icon: Layers },
  { id: 'pointcloud', label: 'Nuvem 3D', icon: Cloud },
  { id: 'wireframe', label: 'Wire', icon: Grid },
];

export default function TopBar({
  systemInfo,
  sceneIR,
  viewMode,
  onChangeViewMode,
  useCompound,
  onToggleCompound,
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
  onOpenExport,
  onOpenAITab,
}) {
  const dims = sceneIR?.room?.dimensions_whd_m;
  const isGpu = systemInfo?.has_gpu || sceneIR?.meta?.compute_device === 'gpu';

  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-3 px-3 bg-[#13161f] border-b border-[#262c3b] z-30">
      {/* Left: toggle + brand + hardware pill */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          onClick={onToggleLeft}
          className={`p-1.5 rounded-md transition ${leftOpen ? 'bg-[#222838] text-white' : 'text-studio-muted hover:text-white hover:bg-[#1d2230]'}`}
          title="Alternar painel de fotos e cena"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-400 shrink-0">
            <Scan className="w-4 h-4" />
          </div>
          <div className="leading-tight whitespace-nowrap">
            <div className="text-[13px] font-bold tracking-tight text-white">PRISMA <span className="text-cyan-400">3D</span> <span className="text-[9px] font-mono font-semibold text-cyan-300/80 bg-cyan-500/10 border border-cyan-500/25 px-1 py-px rounded align-middle ml-0.5">v2</span></div>
            <div className="text-[10px] text-studio-muted hidden xl:block">Multi-modelo · Texturas · Auto-Ajuste</div>
          </div>
        </div>

        <div
          className={`hidden lg:flex items-center gap-1 ml-1 px-2 py-0.5 rounded-full text-[10px] font-medium border whitespace-nowrap shrink-0 ${
            isGpu
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-[#1a1e2a] border-[#2a3142] text-studio-muted'
          }`}
          title={systemInfo ? `${sceneIR?.meta?.compute_label || systemInfo.device_label} · Providers: ${systemInfo.available_providers?.join(', ')} · RAM: ${systemInfo.ram_total_gb} GB` : 'Detectando hardware'}
        >
          <Cpu className="w-3 h-3 shrink-0" />
          <span className="hidden 2xl:inline">{sceneIR?.meta?.compute_label || systemInfo?.device_label || 'CPU · ONNX'}</span>
          <span className="2xl:hidden">{isGpu ? 'GPU' : 'CPU · ONNX'}</span>
        </div>

        {dims && (
          <div className="hidden xl:flex items-center gap-1.5 ml-1 text-[11px] font-mono text-studio-muted bg-[#0f121a] px-2 py-1 rounded-md border border-[#222838] whitespace-nowrap shrink-0">
            <span className="text-[#dce2ec]">{dims[0].toFixed(1)}×{dims[1].toFixed(1)}×{dims[2].toFixed(1)}m</span>
            <span className="hidden 2xl:inline text-[#3a4358]">·</span>
            <span className="hidden 2xl:inline">{sceneIR.room.floor_area_m2}m²</span>
            <span className="text-[#3a4358]">·</span>
            <span>{sceneIR.objects?.length || 0} obj</span>
          </div>
        )}
      </div>

      {/* Center: view mode segmented toggle + detail switch */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center bg-[#0c0e13] p-0.5 rounded-lg border border-[#262c3b]">
          {VIEW_MODES.map((m) => {
            const Icon = m.icon;
            const active = viewMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => onChangeViewMode(m.id)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition ${
                  active
                    ? 'bg-[#222838] text-cyan-300 shadow-sm'
                    : 'text-studio-muted hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">{m.label}</span>
              </button>
            );
          })}
        </div>

        <button
          onClick={onToggleCompound}
          disabled={!sceneIR}
          className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap transition disabled:opacity-40 ${
            useCompound
              ? 'bg-cyan-500/12 border-cyan-500/35 text-cyan-300'
              : 'bg-[#1a1e2a] border-[#262c3b] text-studio-muted hover:text-white'
          }`}
          title="Alterna entre objetos detalhados em sub-primitivas e primitivas geométricas puras únicas"
        >
          <span>{useCompound ? 'Detalhado' : 'Simples'}</span>
        </button>
      </div>

      {/* Right: AI handoff + Export + toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenAITab}
          disabled={!sceneIR}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1a1e2a] hover:bg-[#242a3b] border border-[#2e364a] text-[11px] font-medium text-[#e6ebf4] whitespace-nowrap transition disabled:opacity-40"
          title="Copiar prompt/JSON ou rodar script de uma IA/agente"
        >
          <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="hidden sm:inline">Dados p/ IA</span>
        </button>

        <button
          onClick={onOpenExport}
          disabled={!sceneIR}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#071018] text-[11px] font-semibold whitespace-nowrap transition disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Exportar</span>
        </button>

        <button
          onClick={onToggleRight}
          className={`p-1.5 rounded-md transition ${rightOpen ? 'bg-[#222838] text-white' : 'text-studio-muted hover:text-white hover:bg-[#1d2230]'}`}
          title="Alternar inspetor e código"
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
