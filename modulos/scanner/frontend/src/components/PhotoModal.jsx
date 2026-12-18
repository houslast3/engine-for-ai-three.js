import React, { useEffect, useMemo, useState } from 'react';
import { X, Crosshair } from 'lucide-react';
import { b64ToUint16 } from '../lib/sceneBuilder.js';

const MODES = [
  { id: 'compare', label: 'Comparar (Original ↔ Profundidade)' },
  { id: 'depth', label: 'Profundidade Métrica' },
  { id: 'detections', label: 'Detecções 2D (Ensemble)' },
  { id: 'segmentation', label: 'Segmentação (ADE20K)' },
  { id: 'original', label: 'Foto Original' },
];

export default function PhotoModal({ photo, camera, onClose }) {
  const [mode, setMode] = useState('compare');
  const [split, setSplit] = useState(50);
  const [hoverDepth, setHoverDepth] = useState(null);

  useEffect(() => {
    if (!photo) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photo, onClose]);

  const depthData = useMemo(() => {
    if (!photo?.depth_grid?.b64_u16) return null;
    return {
      ...photo.depth_grid,
      arr: b64ToUint16(photo.depth_grid.b64_u16),
    };
  }, [photo]);

  if (!photo) return null;

  const handleMouseMove = (e) => {
    if (!depthData) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const gx = Math.min(depthData.w - 1, Math.floor(u * depthData.w));
    const gy = Math.min(depthData.h - 1, Math.floor(v * depthData.h));
    const raw = depthData.arr[gy * depthData.w + gx];
    const meters = depthData.min_m + (raw / 65535) * (depthData.max_m - depthData.min_m);
    setHoverDepth({ meters: meters.toFixed(2), x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-5xl rounded-2xl bg-[#13161f] border border-[#2a3142] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#262c3b]">
          <div>
            <div className="text-sm font-semibold text-white">
              Foto {photo.photo_index + 1} — {photo.filename}
            </div>
            <div className="text-[11px] text-studio-muted">
              {photo.width}×{photo.height}px
              {camera && ` · FOV ${camera.fov_h_deg}° (${camera.fov_source}) · ${camera.note}`}
              {` · ${photo.detection_count} objetos detectados`}
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[#222838] text-studio-muted hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#0f121a] border-b border-[#222838]">
          <div className="flex flex-wrap gap-1">
            {MODES.filter((m) => m.id !== 'segmentation' || photo.segmentation_data_url).map((m) => (
              <button
                key={m.id}
                onClick={() => setMode(m.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                  mode === m.id
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35'
                    : 'text-studio-muted hover:text-white hover:bg-[#1c2130]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {depthData && (
            <div className="flex items-center gap-2 text-[10px] font-mono text-studio-muted">
              <span className="text-rose-400">{depthData.min_m.toFixed(1)}m (perto)</span>
              <div className="w-24 h-2 rounded-full" style={{ background: 'linear-gradient(90deg, #b41f1f, #f59e0b, #84cc16, #06b6d4, #2563eb)' }} />
              <span className="text-blue-400">{depthData.max_m.toFixed(1)}m (longe)</span>
            </div>
          )}
        </div>

        {/* Image Stage */}
        <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-[#090b0f]">
          <div
            className="relative max-w-full max-h-[68vh] select-none cursor-crosshair rounded-lg overflow-hidden border border-[#262c3b]"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverDepth(null)}
          >
            {mode === 'compare' ? (
              <>
                <img src={photo.original_data_url} alt="Original" className="block max-h-[68vh] w-auto object-contain" draggable={false} />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 0 0 ${split}%)` }}
                >
                  <img src={photo.depth_data_url} alt="Profundidade" className="block w-full h-full object-contain" draggable={false} />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_8px_#22d3ee]"
                  style={{ left: `${split}%` }}
                />
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={split}
                  onChange={(e) => setSplit(Number(e.target.value))}
                  className="absolute inset-x-4 bottom-3 z-10 accent-cyan-400"
                />
              </>
            ) : (
              <img
                src={
                  mode === 'depth'
                    ? photo.depth_data_url
                    : mode === 'detections'
                    ? photo.detections_data_url
                    : mode === 'segmentation'
                    ? photo.segmentation_data_url
                    : photo.original_data_url
                }
                alt={mode}
                className="block max-h-[68vh] w-auto object-contain"
                draggable={false}
              />
            )}

            {hoverDepth && (
              <div
                className="pointer-events-none absolute z-20 flex items-center gap-1 px-2 py-0.5 rounded bg-black/85 border border-cyan-400/60 text-cyan-300 text-[11px] font-mono shadow-lg"
                style={{ left: Math.min(hoverDepth.x + 12, 680), top: Math.max(8, hoverDepth.y - 28) }}
              >
                <Crosshair className="w-3 h-3" />
                {hoverDepth.meters} m
              </div>
            )}
          </div>
        </div>

        {/* Footer legend for segmentation / ensemble detections */}
        {mode === 'segmentation' && photo.segmentation_legend?.length > 0 && (
          <div className="px-4 py-2 bg-[#0f121a] border-t border-[#222838] flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
            {photo.segmentation_legend.slice(0, 14).map((item, i) => (
              <span key={i} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#181d2a] border border-[#283044] text-[10px] text-[#dce2ec]">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.hex }} />
                {item.name} <span className="font-mono text-studio-muted">{item.pct}%</span>
              </span>
            ))}
          </div>
        )}
        {mode === 'detections' && (
          <div className="px-4 py-1.5 bg-[#0f121a] border-t border-[#222838] flex flex-wrap items-center gap-4 text-[10px] text-studio-muted">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> [2x–4x] Consenso multi-modelo</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-cyan-400" /> 1 detector</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> [seg] Resgatado pelo SegFormer-B2</span>
          </div>
        )}
      </div>
    </div>
  );
}
