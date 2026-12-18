import React, { useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Plus,
  Scan,
  SlidersHorizontal,
  Trash2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  Box,
} from 'lucide-react';
import { PRIMITIVE_TYPES } from '../lib/primitives.js';

export default function LeftPanel({
  activeTab,
  onChangeTab,
  samples,
  queuedFiles,
  onAddFiles,
  onRemoveFile,
  onClearFiles,
  scanSettings,
  onChangeSettings,
  onStartUploadScan,
  onStartSampleScan,
  isScanning,
  scanError,
  sceneIR,
  scannedPhotos,
  selectedId,
  onSelect,
  onToggleVisibility,
  onInspectPhoto,
  onSnapCamera,
  onAddManualPrimitive,
}) {
  const fileInputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [openGroups, setOpenGroups] = useState({ arch: true, objs: true, cams: false });

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length) onAddFiles(files);
  };

  return (
    <aside className="w-[292px] shrink-0 h-full bg-[#13161f] border-r border-[#262c3b] flex flex-col overflow-hidden">
      {/* Tabs */}
      <div className="flex border-b border-[#262c3b] shrink-0">
        <button
          onClick={() => onChangeTab('photos')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-[11px] font-semibold border-b-2 transition ${
            activeTab === 'photos'
              ? 'border-cyan-400 text-white bg-[#171b26]'
              : 'border-transparent text-studio-muted hover:text-white'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5" />
          Fotos & Scan
        </button>
        <button
          onClick={() => onChangeTab('scene')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-[11px] font-semibold border-b-2 transition ${
            activeTab === 'scene'
              ? 'border-cyan-400 text-white bg-[#171b26]'
              : 'border-transparent text-studio-muted hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          Cena {sceneIR ? `(${sceneIR.objects?.length || 0})` : ''}
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {activeTab === 'photos' ? (
          <>
            {/* Upload Dropzone */}
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length) onAddFiles(files);
                  e.target.value = '';
                }}
              />
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition ${
                  dragOver
                    ? 'border-cyan-400 bg-cyan-500/10'
                    : 'border-[#2c3448] hover:border-cyan-500/50 bg-[#0f121a]'
                }`}
              >
                <Upload className="w-5 h-5 text-cyan-400 mx-auto mb-1.5" />
                <div className="text-xs font-medium text-white">Arraste fotos do quarto aqui</div>
                <div className="text-[10px] text-studio-muted mt-0.5">
                  1 ou várias fotos (JPG, PNG, WEBP) · Fusão 3D automática
                </div>
              </div>

              {/* Queued photos list */}
              {queuedFiles.length > 0 && (
                <div className="mt-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">
                      Fila ({queuedFiles.length} {queuedFiles.length === 1 ? 'foto' : 'fotos'})
                    </span>
                    <button onClick={onClearFiles} className="text-[10px] text-studio-muted hover:text-rose-400">
                      Limpar
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {queuedFiles.map((item, idx) => (
                      <div key={item.id} className="relative group aspect-square rounded-lg overflow-hidden border border-[#2a3142] bg-black">
                        <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover" />
                        <span className="absolute top-1 left-1 px-1 rounded bg-black/70 text-[9px] font-mono text-cyan-300">
                          {idx + 1}
                        </span>
                        <button
                          onClick={(e) => { e.stopPropagation(); onRemoveFile(item.id); }}
                          className="absolute top-1 right-1 p-0.5 rounded bg-black/75 text-rose-400 opacity-0 group-hover:opacity-100 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="aspect-square rounded-lg border border-dashed border-[#303950] hover:border-cyan-400 flex items-center justify-center text-studio-muted hover:text-cyan-400 transition"
                      title="Adicionar mais fotos"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={scanSettings.sceneName}
                    onChange={(e) => onChangeSettings({ ...scanSettings, sceneName: e.target.value })}
                    placeholder="Nome do ambiente (ex: Quarto)"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0c0e13] border border-[#262c3b] text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    onClick={onStartUploadScan}
                    disabled={isScanning}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#071018] text-xs font-semibold transition disabled:opacity-50"
                  >
                    <Scan className="w-3.5 h-3.5" />
                    Escanear {queuedFiles.length === 1 ? 'Foto' : `${queuedFiles.length} Fotos`} em 3D
                  </button>
                </div>
              )}

              {scanError && (
                <div className="mt-2 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/35 text-[11px] text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{scanError}</span>
                </div>
              )}
            </div>

            {/* Collapsible Scan Parameters */}
            <div className="rounded-xl bg-[#0f121a] border border-[#232938]">
              <button
                onClick={() => setShowSettings((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-medium text-[#d8dfeb] hover:text-white"
              >
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                  Parâmetros · <span className="text-cyan-300 capitalize">{scanSettings.qualityMode === 'ultra' ? 'Ultra' : (scanSettings.qualityMode === 'fast' ? 'Rápido' : 'Equilibrado')}</span>
                </span>
                {showSettings ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
              {showSettings && (
                <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-[#1e2432] text-[11px]">
                  <div>
                    <label className="block text-[10px] text-studio-muted mb-1">Qualidade / Modelos IA</label>
                    <select
                      value={scanSettings.qualityMode || 'balanced'}
                      onChange={(e) => onChangeSettings({ ...scanSettings, qualityMode: e.target.value })}
                      className="w-full px-2 py-1 rounded-md bg-[#161a24] border border-[#2a3142] text-xs text-white"
                    >
                      <option value="balanced">Equilibrado · 5 modelos (~7s CPU)</option>
                      <option value="ultra">Ultra · D-FINE-M + TTA (~12s CPU)</option>
                      <option value="fast">Rápido · 2 modelos (~3s CPU)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-studio-muted mb-1">Processamento (ONNX)</label>
                    <select
                      value={scanSettings.device}
                      onChange={(e) => onChangeSettings({ ...scanSettings, device: e.target.value })}
                      className="w-full px-2 py-1 rounded-md bg-[#161a24] border border-[#2a3142] text-xs text-white"
                    >
                      <option value="auto">Automático (GPU se disponível, senão CPU)</option>
                      <option value="gpu">Forçar GPU (CUDA/CoreML/DirectML)</option>
                      <option value="cpu">CPU</option>
                    </select>
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] text-studio-muted mb-0.5">
                      <span>FOV Horizontal (lente)</span>
                      <span className="font-mono text-[#dce2ec]">{scanSettings.fov ? `${scanSettings.fov}°` : 'Auto / EXIF'}</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="95"
                      step="1"
                      value={scanSettings.fov || 0}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        onChangeSettings({ ...scanSettings, fov: v < 40 ? 0 : v });
                      }}
                      className="w-full h-1"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] text-studio-muted mb-0.5">
                      <span>Confiança mínima (objetos)</span>
                      <span className="font-mono text-[#dce2ec]">{Math.round(scanSettings.conf * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.20"
                      max="0.70"
                      step="0.02"
                      value={scanSettings.conf}
                      onChange={(e) => onChangeSettings({ ...scanSettings, conf: parseFloat(e.target.value) })}
                      className="w-full h-1"
                    />
                  </div>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-[#cfd6e3]">Detectar objetos (Ensemble IA)</span>
                    <input
                      type="checkbox"
                      checked={scanSettings.useDetector}
                      onChange={(e) => onChangeSettings({ ...scanSettings, useDetector: e.target.checked })}
                      className="accent-cyan-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-[#cfd6e3]">Volumes geométricos extras</span>
                    <input
                      type="checkbox"
                      checked={scanSettings.includeResiduals}
                      onChange={(e) => onChangeSettings({ ...scanSettings, includeResiduals: e.target.checked })}
                      className="accent-cyan-400"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Scanned photos with depth/detection inspector */}
            {scannedPhotos && scannedPhotos.length > 0 && (
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">
                  Fotos do Scan Atual (clique p/ inspecionar)
                </div>
                <div className="space-y-2">
                  {scannedPhotos.map((ph) => {
                    const cam = sceneIR?.cameras?.find((c) => c.photo_index === ph.photo_index);
                    const ok = cam?.status === 'anchor' || cam?.status === 'registered';
                    return (
                      <button
                        key={ph.photo_index}
                        onClick={() => onInspectPhoto(ph.photo_index)}
                        className="w-full group flex items-center gap-2.5 p-1.5 rounded-lg bg-[#0f121a] hover:bg-[#1a1f2c] border border-[#242a3a] hover:border-cyan-500/40 text-left transition"
                      >
                        <div className="relative w-14 h-11 rounded overflow-hidden shrink-0 bg-black">
                          <img src={ph.thumb_data_url || ph.original_data_url} alt={ph.filename} className="w-full h-full object-cover" />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                            <Maximize2 className="w-3.5 h-3.5 text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium text-white truncate">{ph.filename}</div>
                          <div className="flex items-center gap-1.5 text-[10px] text-studio-muted mt-0.5">
                            {ok ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <span className="truncate">
                              {ph.detection_count} obj · {cam?.depth_range_m ? `${cam.depth_range_m[0]}–${cam.depth_range_m[1]}m` : ''}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Sample scenes */}
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">
                Ambientes de Exemplo
              </div>
              <div className="space-y-2">
                {samples.map((s) => (
                  <button
                    key={s.id}
                    disabled={isScanning}
                    onClick={() => onStartSampleScan(s.id)}
                    className="w-full group flex items-center gap-2.5 p-1.5 rounded-lg bg-[#0f121a] hover:bg-[#1a1f2c] border border-[#242a3a] hover:border-cyan-500/40 text-left transition disabled:opacity-50"
                  >
                    <img
                      src={s.thumb_url}
                      alt={s.name}
                      className="w-14 h-11 rounded object-cover shrink-0 border border-[#2a3142]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-[#eef1f6] group-hover:text-cyan-300 truncate transition">
                        {s.name}
                      </div>
                      <div className="text-[10px] text-studio-muted line-clamp-2 leading-tight mt-0.5">
                        {s.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          /* Scene Outliner Tab */
          !sceneIR ? (
            <div className="text-center text-xs text-studio-muted py-12">
              Nenhum ambiente escaneado ainda.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Add primitive button */}
              <div className="relative">
                <button
                  onClick={() => setShowAddMenu((v) => !v)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#23293a] border border-[#2d3548] text-[11px] font-medium text-cyan-300 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Inserir Primitiva na Cena
                </button>
                {showAddMenu && (
                  <div className="mt-1.5 grid grid-cols-3 gap-1 p-1.5 rounded-lg bg-[#0f121a] border border-[#2d3548]">
                    {PRIMITIVE_TYPES.map((pt) => (
                      <button
                        key={pt.id}
                        onClick={() => {
                          onAddManualPrimitive(pt.id);
                          setShowAddMenu(false);
                        }}
                        className="px-1.5 py-1 rounded text-[10px] text-[#dce2ec] hover:bg-cyan-500/20 hover:text-cyan-200 transition truncate"
                      >
                        {pt.label.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Architecture group */}
              <div>
                <button
                  onClick={() => setOpenGroups((g) => ({ ...g, arch: !g.arch }))}
                  className="w-full flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-studio-muted hover:text-white mb-1"
                >
                  {openGroups.arch ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  Arquitetura ({(sceneIR.architecture?.walls?.length || 0) + 2})
                </button>
                {openGroups.arch && (
                  <div className="space-y-0.5 pl-1">
                    {[sceneIR.architecture?.floor, sceneIR.architecture?.ceiling, ...(sceneIR.architecture?.walls || [])]
                      .filter(Boolean)
                      .map((item) => (
                        <OutlinerRow
                          key={item.id}
                          id={item.id}
                          label={(item.name || item.id).replace(' · suposta', '')}
                          sub={item.openings?.length ? `${item.openings.length} janela` : (item.inferred ? 'estimado' : '')}
                          badge={item.source === 'inferred' ? 'SUPOSTA' : undefined}
                          badgeTone="violet"
                          color={item.colors?.primary_hex}
                          visible={item.visible !== false}
                          selected={selectedId === item.id}
                          onSelect={() => onSelect(item.id)}
                          onToggle={() => onToggleVisibility(item.id, 'arch')}
                        />
                      ))}
                  </div>
                )}
              </div>

              {/* Objects group */}
              <div>
                <button
                  onClick={() => setOpenGroups((g) => ({ ...g, objs: !g.objs }))}
                  className="w-full flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-studio-muted hover:text-white mb-1"
                >
                  {openGroups.objs ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  Objetos ({sceneIR.objects?.length || 0})
                </button>
                {openGroups.objs && (
                  <div className="space-y-0.5 pl-1">
                    {(sceneIR.objects || []).map((o) => {
                      const src = o.source;
                      const cons = o.consensus_count || 1;
                      let badge = `${cons}×`;
                      let badgeTone = cons >= 2 ? 'emerald' : 'cyan';
                      if (src === 'inferred') { badge = 'SUPOSTO'; badgeTone = 'violet'; }
                      else if (src === 'inferred_accepted') { badge = 'ACEITO'; badgeTone = 'cyan'; }
                      else if (src === 'segformer_rescue') { badge = 'SEG'; badgeTone = 'amber'; }
                      else if (src === 'manual') { badge = 'MAN'; badgeTone = 'emerald'; }
                      else if (src === 'geometry_cluster') { badge = 'GEO'; badgeTone = 'amber'; }
                      else if (cons <= 1) { badge = '1×'; badgeTone = 'cyan'; }
                      return (
                        <OutlinerRow
                          key={o.id}
                          id={o.id}
                          label={o.label_pt.split('/')[0].trim()}
                          sub={o.colors?.texture?.material_pt || o.best_primitive?.type}
                          badge={badge}
                          badgeTone={badgeTone}
                          color={o.colors?.primary_hex}
                          visible={o.visible !== false}
                          selected={selectedId === o.id}
                          onSelect={() => onSelect(o.id)}
                          onToggle={() => onToggleVisibility(o.id, 'object')}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cameras group */}
              <div>
                <button
                  onClick={() => setOpenGroups((g) => ({ ...g, cams: !g.cams }))}
                  className="w-full flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-studio-muted hover:text-white mb-1"
                >
                  {openGroups.cams ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  Câmeras ({sceneIR.cameras?.length || 0})
                </button>
                {openGroups.cams && (
                  <div className="space-y-1 pl-1">
                    {(sceneIR.cameras || []).map((c) => (
                      <button
                        key={c.photo_index}
                        onClick={() => onSnapCamera(c.photo_index)}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-[#1e2433] text-left text-[11px]"
                      >
                        <Camera className={`w-3.5 h-3.5 shrink-0 ${c.status === 'anchor' ? 'text-cyan-400' : (c.status === 'registered' ? 'text-emerald-400' : 'text-amber-400')}`} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[#e6ebf4] truncate">Foto {c.photo_index + 1} · {c.fov_h_deg}°</div>
                          <div className="text-[9px] text-studio-muted truncate">{c.note}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </div>
    </aside>
  );
}

function OutlinerRow({ label, sub, badge, badgeTone = 'cyan', color, visible, selected, onSelect, onToggle }) {
  const toneCls = {
    emerald: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25',
    cyan: 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/25',
    amber: 'bg-amber-500/15 text-amber-300 border border-amber-500/25',
    violet: 'bg-violet-500/15 text-violet-300 border border-violet-500/30',
  }[badgeTone] || 'bg-cyan-500/15 text-cyan-300';
  return (
    <div
      onClick={onSelect}
      className={`group flex items-center gap-2 px-2 py-1 rounded-md cursor-pointer transition ${
        selected
          ? 'bg-cyan-500/18 text-white border border-cyan-500/35'
          : 'text-[#d4dbe7] hover:bg-[#1c2130] border border-transparent'
      } ${!visible ? 'opacity-45' : ''}`}
    >
      <span
        className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/20"
        style={{ backgroundColor: color || '#888' }}
      />
      <span className="text-[11px] truncate flex-1">{label}</span>
      {badge && (
        <span className={`px-1 rounded text-[8px] font-mono shrink-0 ${toneCls}`}>
          {badge}
        </span>
      )}
      {sub && !badge && <span className="text-[9px] text-studio-muted">{sub}</span>}
      <button
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        className="p-0.5 text-studio-muted hover:text-white opacity-60 group-hover:opacity-100"
        title={visible ? 'Ocultar' : 'Mostrar'}
      >
        {visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
      </button>
    </div>
  );
}
