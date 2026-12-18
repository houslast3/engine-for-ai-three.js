import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Crosshair,
  Download,
  FileJson,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  CopyPlus,
  BookOpen,
  AlertCircle,
  CheckCircle2,
  Wand2,
} from 'lucide-react';
import { PRIMITIVE_TYPES } from '../lib/primitives.js';
import { copyToClipboard, downloadText, estimateTokens, PRIMITIVES_JS_SOURCE } from '../lib/codegen.js';

export default function RightPanel({
  activeTab, // inspector | ai
  onChangeTab,
  sceneIR,
  selectedId,
  materials = [],
  autoAdjust,
  autoAdjustBusy,
  onChangeAutoAdjust,
  onAcceptInferred,
  onUpdateObject,
  onUpdateArch,
  onDeleteObject,
  onDuplicateObject,
  onFocusId,
  onSelectId,
  onAddManualPrimitive,
  scriptJs,
  editorCode,
  onChangeEditorCode,
  onRunCustomScript,
  onResetCustomScript,
  customScriptStatus,
  promptMd,
  promptOpts,
  onChangePromptOpts,
  primitivesApi,
}) {
  const [aiSub, setAiSub] = useState('prompt'); // prompt | json | script | api
  const [copiedKey, setCopiedKey] = useState(null);

  const doCopy = async (key, text) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const selectedObj = useMemo(
    () => (sceneIR?.objects || []).find((o) => o.id === selectedId) || null,
    [sceneIR, selectedId]
  );

  const selectedArch = useMemo(() => {
    if (!sceneIR || !selectedId || selectedObj) return null;
    if (selectedId === 'floor') return sceneIR.architecture?.floor || null;
    if (selectedId === 'ceiling') return sceneIR.architecture?.ceiling || null;
    return (sceneIR.architecture?.walls || []).find((w) => w.id === selectedId) || null;
  }, [sceneIR, selectedId, selectedObj]);

  const jsonString = useMemo(() => {
    if (!sceneIR) return '';
    return JSON.stringify(
      sceneIR,
      (k, v) => (k === 'patch_b64' && typeof v === 'string' && v.length > 64 ? `[base64 JPEG · ${Math.round(v.length * 0.75 / 1024)} KB]` : v),
      2
    );
  }, [sceneIR]);

  return (
    <aside className="w-[348px] shrink-0 h-full bg-[#13161f] border-l border-[#262c3b] flex flex-col overflow-hidden">
      {/* Main Tabs */}
      <div className="flex border-b border-[#262c3b] shrink-0">
        <button
          onClick={() => onChangeTab('inspector')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-[11px] font-semibold border-b-2 transition ${
            activeTab === 'inspector'
              ? 'border-cyan-400 text-white bg-[#171b26]'
              : 'border-transparent text-studio-muted hover:text-white'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          Inspetor
        </button>
        <button
          onClick={() => onChangeTab('ai')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-[11px] font-semibold border-b-2 transition ${
            activeTab === 'ai'
              ? 'border-cyan-400 text-white bg-[#171b26]'
              : 'border-transparent text-studio-muted hover:text-white'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          IA / Script / API
        </button>
      </div>

      {/* Body */}
      {activeTab === 'inspector' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
          {!sceneIR ? (
            <EmptyHint text="Escaneie um ambiente ou abra um exemplo para inspecionar objetos e primitivas." />
          ) : selectedObj ? (
            <ObjectInspector
              obj={selectedObj}
              materials={materials}
              onUpdate={(patch) => onUpdateObject(selectedObj.id, patch)}
              onDelete={() => onDeleteObject(selectedObj.id)}
              onDuplicate={() => onDuplicateObject(selectedObj.id)}
              onAcceptInferred={() => onAcceptInferred?.(selectedObj.id)}
              onFocus={() => onFocusId(selectedObj.id)}
              onSelectId={onSelectId}
            />
          ) : selectedArch ? (
            <ArchInspector
              item={selectedArch}
              materials={materials}
              onUpdate={(patch) => onUpdateArch(selectedArch.id, patch)}
              onFocus={() => onFocusId(selectedArch.id)}
            />
          ) : (
            <RoomSummaryInspector
              sceneIR={sceneIR}
              autoAdjust={autoAdjust}
              autoAdjustBusy={autoAdjustBusy}
              onChangeAutoAdjust={onChangeAutoAdjust}
              onAddManualPrimitive={onAddManualPrimitive}
              onOpenAI={() => onChangeTab('ai')}
            />
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Sub-tabs */}
          <div className="flex items-center gap-1 px-2.5 py-2 bg-[#0f121a] border-b border-[#222838] shrink-0">
            {[
              { id: 'prompt', label: 'Prompt IA', icon: Sparkles },
              { id: 'script', label: 'Script JS', icon: Code2 },
              { id: 'json', label: 'JSON IR', icon: FileJson },
              { id: 'api', label: 'API', icon: BookOpen },
            ].map((t) => {
              const Icon = t.icon;
              const active = aiSub === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setAiSub(t.id)}
                  className={`flex-1 flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition ${
                    active
                      ? 'bg-[#222838] text-cyan-300 border border-cyan-500/30'
                      : 'text-studio-muted hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {!sceneIR && aiSub !== 'api' ? (
            <div className="p-4">
              <EmptyHint text="Escaneie uma foto primeiro para gerar o prompt de IA, o JSON métrico e o script Three.js." />
            </div>
          ) : aiSub === 'prompt' ? (
            <div className="flex-1 flex flex-col overflow-hidden p-3 gap-2">
              <div className="space-y-1.5 text-[11px]">
                <div className="text-[10px] text-studio-muted leading-snug">
                  Copie e cole em <b>qualquer IA ou agente</b> (ChatGPT, Claude, Gemini, Cursor…). Depois cole o script retornado na aba <b>Script JS</b> e clique em Executar.
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={promptOpts.mode}
                    onChange={(e) => onChangePromptOpts({ ...promptOpts, mode: e.target.value })}
                    className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[#0c0e13] border border-[#2a3142] text-[11px] text-white"
                  >
                    <option value="threejs">Three.js (usando primitives.js)</option>
                    <option value="generic">Genérico (qualquer engine/linguagem)</option>
                    <option value="compact">Compacto (menos tokens)</option>
                  </select>
                  <span className="px-2 py-1 rounded-md bg-[#0c0e13] border border-[#222838] text-[10px] font-mono text-studio-muted self-center whitespace-nowrap shrink-0">
                    ~{estimateTokens(promptMd).toLocaleString('pt-BR')} tok
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[10px] text-studio-muted">
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promptOpts.includeApi}
                      onChange={(e) => onChangePromptOpts({ ...promptOpts, includeApi: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    Incluir API de primitivas
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promptOpts.includeSub}
                      onChange={(e) => onChangePromptOpts({ ...promptOpts, includeSub: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    Sub-primitivas
                  </label>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => doCopy('prompt', promptMd)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#071018] text-[11px] font-semibold transition"
                  >
                    {copiedKey === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'prompt' ? 'Prompt Copiado!' : 'Copiar Prompt Completo'}
                  </button>
                  <button
                    onClick={() => downloadText('agent_prompt.md', promptMd, 'text/markdown;charset=utf-8')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-white"
                    title="Baixar agent_prompt.md"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-auto rounded-lg bg-[#090b0f] border border-[#222838] p-2.5 text-[10px] font-mono text-[#c9d2e3] whitespace-pre-wrap break-words leading-relaxed">
                {promptMd}
              </pre>
            </div>
          ) : aiSub === 'script' ? (
            <div className="flex-1 flex flex-col overflow-hidden p-3 gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={onRunCustomScript}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#06140e] text-[11px] font-semibold transition"
                  title="Executa buildRoom(THREE) no sandbox e atualiza a cena 3D"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Executar na Cena 3D
                </button>
                <button
                  onClick={onResetCustomScript}
                  className="px-2 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-studio-muted hover:text-white"
                  title="Restaurar script gerado automaticamente"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => doCopy('script', editorCode)}
                  className="px-2 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-studio-muted hover:text-white"
                  title="Copiar script"
                >
                  {copiedKey === 'script' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <button
                  onClick={() => downloadText('reconstruct_room.js', editorCode, 'application/javascript')}
                  className="px-2 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-studio-muted hover:text-white"
                  title="Baixar reconstruct_room.js"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>

              {customScriptStatus && (
                <div
                  className={`flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] border ${
                    customScriptStatus.ok
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
                  }`}
                >
                  {customScriptStatus.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                  <span className="break-words">{customScriptStatus.message}</span>
                </div>
              )}

              <textarea
                value={editorCode}
                onChange={(e) => onChangeEditorCode(e.target.value)}
                spellCheck={false}
                placeholder="Cole aqui o script retornado por qualquer IA contendo export function buildRoom(THREE) { ... }"
                className="flex-1 w-full resize-none rounded-lg bg-[#090b0f] border border-[#262c3b] focus:border-cyan-500 focus:outline-none p-2.5 text-[10px] font-mono text-[#d4dced] leading-relaxed"
              />
              <div className="flex items-center justify-between text-[10px] text-studio-muted">
                <span>Todas as funções `P.create*` estão injetadas.</span>
                <button
                  onClick={() => downloadText('primitives.js', PRIMITIVES_JS_SOURCE, 'application/javascript')}
                  className="text-cyan-400 hover:underline"
                >
                  Baixar primitives.js
                </button>
              </div>
            </div>
          ) : aiSub === 'json' ? (
            <div className="flex-1 flex flex-col overflow-hidden p-3 gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => doCopy('json', jsonString)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-white text-[11px] font-semibold transition"
                >
                  {copiedKey === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'json' ? 'JSON Copiado!' : 'Copiar scene_ir.json'}
                </button>
                <button
                  onClick={() => downloadText('scene_ir.json', jsonString, 'application/json')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#242b3d] border border-[#2d3548] text-white"
                  title="Baixar scene_ir.json"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
              <pre className="flex-1 overflow-auto rounded-lg bg-[#090b0f] border border-[#222838] p-2.5 text-[10px] font-mono text-[#c5d0e4] leading-relaxed">
                {jsonString}
              </pre>
            </div>
          ) : (
            /* Primitives API Catalog */
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] text-studio-muted">
                  <b>{primitivesApi.length}</b> funções prontas em <code className="text-cyan-300">primitives.js</code>
                </span>
                <button
                  onClick={() => doCopy('prims', PRIMITIVES_JS_SOURCE)}
                  className="text-[10px] text-cyan-400 hover:underline flex items-center gap-1"
                >
                  {copiedKey === 'prims' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  Copiar módulo
                </button>
              </div>
              {primitivesApi.map((fn) => {
                const insertable = PRIMITIVE_TYPES.find((pt) => fn.name.toLowerCase() === `create${pt.id.toLowerCase()}`);
                return (
                  <div key={fn.name} className="p-2 rounded-lg bg-[#0f121a] border border-[#232938]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-mono font-semibold text-cyan-300">{fn.name}</span>
                      <div className="flex items-center gap-1">
                        <span className="text-[8px] uppercase px-1 rounded bg-[#1d2332] text-studio-muted">{fn.group}</span>
                        {insertable && sceneIR && (
                          <button
                            onClick={() => onAddManualPrimitive(insertable.id)}
                            className="p-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-300"
                            title="Inserir na cena 3D"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[10px] text-studio-muted mt-0.5 leading-snug">{fn.description}</p>
                    <code className="block mt-1 text-[9px] font-mono text-[#9cb0cc] break-all bg-[#090b0f] p-1 rounded">
                      P.{fn.signature}
                    </code>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function EmptyHint({ text }) {
  return (
    <div className="rounded-xl bg-[#0f121a] border border-[#232938] p-4 text-center text-[11px] text-studio-muted leading-relaxed">
      {text}
    </div>
  );
}

function RoomSummaryInspector({ sceneIR, autoAdjust, autoAdjustBusy, onChangeAutoAdjust, onAddManualPrimitive, onOpenAI }) {
  const dims = sceneIR.room?.dimensions_whd_m || [0, 0, 0];
  const meta = sceneIR.meta || {};
  const lt = sceneIR.lighting_estimate || {};
  const hyp = sceneIR.scene_hypothesis || {};
  const aa = autoAdjust || sceneIR.auto_adjust?.options || { enabled: true };
  const aaReport = sceneIR.auto_adjust?.report || [];
  const aaStats = sceneIR.auto_adjust?.stats || {};
  const setAA = (patch) => onChangeAutoAdjust?.({ ...aa, ...patch });

  return (
    <div className="space-y-3">
      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-white">{meta.scene_name}</div>
            <div className="text-[10px] text-studio-muted mt-0.5">
              {hyp.room_type_pt ? `${hyp.room_type_pt} · ${hyp.style_pt} (${Math.round((hyp.confidence || 0) * 100)}%)` : 'Clique em um móvel ou parede para editar.'}
            </div>
          </div>
          {meta.quality_mode && (
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/12 border border-cyan-500/25 text-[9px] font-mono text-cyan-300 uppercase shrink-0">
              {meta.quality_mode}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5 mt-3">
          <MetricBox label="Largura" value={`${dims[0].toFixed(2)}m`} />
          <MetricBox label="Altura" value={`${dims[1].toFixed(2)}m`} />
          <MetricBox label="Profund." value={`${dims[2].toFixed(2)}m`} />
        </div>
        <div className="grid grid-cols-2 gap-1.5 mt-1.5">
          <MetricBox label="Área" value={`${sceneIR.room?.floor_area_m2} m²`} />
          <MetricBox label="Tempo Scan" value={`${meta.elapsed_sec}s`} />
        </div>
      </div>

      {/* Live Auto-Ajuste Panel */}
      {onChangeAutoAdjust && (
        <div className="p-3 rounded-xl bg-[#0f121a] border border-cyan-500/30 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
              <Wand2 className="w-3.5 h-3.5" />
              Auto-Ajuste {autoAdjustBusy ? '…' : ''}
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[10px]">
              <span className={aa.enabled ? 'text-cyan-300 font-semibold' : 'text-studio-muted'}>
                {aa.enabled ? 'Ativo' : 'Desligado'}
              </span>
              <input
                type="checkbox"
                checked={Boolean(aa.enabled)}
                onChange={(e) => setAA({ enabled: e.target.checked })}
                className="accent-cyan-400"
              />
            </label>
          </div>
          {aa.enabled && (
            <div className="space-y-2 pt-0.5">
              <div>
                <label className="flex items-center justify-between cursor-pointer text-[10px] text-[#dce2ec]">
                  <span>Arredondar bordas {aaStats.beveled ? `(${aaStats.beveled})` : ''}</span>
                  <input type="checkbox" checked={aa.round_edges !== false} onChange={(e) => setAA({ round_edges: e.target.checked })} className="accent-cyan-400" />
                </label>
                {aa.round_edges !== false && (
                  <input type="range" min="0.1" max="1" step="0.05" value={aa.round_strength ?? 0.78} onChange={(e) => setAA({ round_strength: parseFloat(e.target.value) })} className="w-full h-1 mt-1" />
                )}
              </div>
              <div>
                <label className="flex items-center justify-between cursor-pointer text-[10px] text-[#dce2ec]">
                  <span>Melhorar texturas e pares {aaStats.harmonized ? `(${aaStats.harmonized})` : ''}</span>
                  <input type="checkbox" checked={aa.enhance_textures !== false} onChange={(e) => setAA({ enhance_textures: e.target.checked })} className="accent-cyan-400" />
                </label>
                {aa.enhance_textures !== false && (
                  <input type="range" min="0" max="1" step="0.05" value={aa.texture_strength ?? 0.80} onChange={(e) => setAA({ texture_strength: parseFloat(e.target.value) })} className="w-full h-1 mt-1" />
                )}
              </div>
              <label className="flex items-center justify-between cursor-pointer text-[10px] text-[#dce2ec]">
                <span>Apoiar móveis oclusos / teto {aaStats.grounded ? `(${aaStats.grounded})` : ''}</span>
                <input type="checkbox" checked={aa.ground_occluded !== false} onChange={(e) => setAA({ ground_occluded: e.target.checked })} className="accent-cyan-400" />
              </label>
              <label className="flex items-center justify-between cursor-pointer text-[10px] text-[#dce2ec]">
                <span>Alinhar paredes e cadeiras {aaStats.aligned ? `(${aaStats.aligned})` : ''}</span>
                <input type="checkbox" checked={aa.align_furniture !== false} onChange={(e) => setAA({ align_furniture: e.target.checked })} className="accent-cyan-400" />
              </label>
              <label className="flex items-center justify-between cursor-pointer text-[10px] text-[#dce2ec]">
                <span>Supor itens faltantes {aaStats.inferred ? `(${aaStats.inferred})` : ''}</span>
                <input type="checkbox" checked={aa.infer_context !== false} onChange={(e) => setAA({ infer_context: e.target.checked, infer_scene: true })} className="accent-violet-400" />
              </label>
            </div>
          )}
          {aaReport.length > 0 && (
            <div className="pt-1.5 border-t border-[#1e2434] space-y-0.5">
              {aaReport.slice(0, 4).map((line, i) => (
                <div key={i} className="text-[9px] text-studio-muted leading-snug">• {line}</div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-1.5 text-[10px]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Pipeline Executado ({meta.models_used?.length || 2} modelos)</div>
        <RowKV k="Hardware" v={meta.compute_label} />
        <RowKV k="Profundidade" v={meta.depth_model} />
        <RowKV k="Detecção" v={meta.detector_model} />
        <RowKV k="Pontos fundidos" v={(meta.total_points_fused || 0).toLocaleString('pt-BR')} />
        <RowKV k="Alinhamento" v={meta.manhattan_alignment?.floor_plane_found ? `Piso OK (${meta.manhattan_alignment.yaw_correction_deg}°)` : 'Aproximado'} />
        <RowKV k="Iluminação" v={`${lt.mood || 'neutral'} (${lt.ambient_hex})`} />
      </div>

      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted mb-2">
          Inserir Primitiva Pronta
        </div>
        <div className="grid grid-cols-3 gap-1">
          {PRIMITIVE_TYPES.map((pt) => (
            <button
              key={pt.id}
              onClick={() => onAddManualPrimitive(pt.id)}
              className="flex items-center justify-center gap-1 py-1.5 px-1 rounded-md bg-[#171c28] hover:bg-cyan-500/20 border border-[#262d3f] hover:border-cyan-500/40 text-[10px] text-[#dce3f0] transition"
            >
              <Plus className="w-2.5 h-2.5 text-cyan-400" />
              <span className="truncate">{pt.short || pt.label.split(' ')[0]}</span>
            </button>
          ))}
        </div>
      </div>

      <button
        onClick={onOpenAI}
        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-xs font-semibold transition"
      >
        <Sparkles className="w-3.5 h-3.5" />
        Abrir Prompt & Dados para IA
      </button>
    </div>
  );
}

function ObjectInspector({ obj, materials = [], onUpdate, onDelete, onDuplicate, onAcceptInferred, onFocus, onSelectId }) {
  const tr = obj.transform;
  const col = obj.colors || {};
  const mh = col.material_hint || {};
  const tx = col.texture || {};
  const rel = obj.spatial_relations || {};
  const hasSub = Array.isArray(obj.sub_primitives) && obj.sub_primitives.length > 0;
  const isInferred = obj.source === 'inferred';

  const setPos = (axis, val) => {
    const num = parseFloat(val);
    if (Number.isNaN(num)) return;
    const pb = [...tr.position_bottom];
    pb[axis] = num;
    const pc = [pb[0], pb[1] + tr.size_whd[1] / 2, pb[2]];
    onUpdate({ transform: { ...tr, position_bottom: pb, position_center: pc } });
  };

  const setSize = (axis, val) => {
    const num = Math.max(0.02, parseFloat(val) || 0.02);
    const sz = [...tr.size_whd];
    sz[axis] = num;
    const pc = [tr.position_bottom[0], tr.position_bottom[1] + sz[1] / 2, tr.position_bottom[2]];
    onUpdate({
      use_compound: false, // resizing switches cleanly to exact parametric primitive
      transform: { ...tr, size_whd: sz, position_center: pc },
    });
  };

  const setYawDeg = (degStr) => {
    const deg = parseFloat(degStr);
    if (Number.isNaN(deg)) return;
    const rad = (deg * Math.PI) / 180;
    onUpdate({ transform: { ...tr, yaw_deg: deg, rotation_euler_rad: [0, rad, 0] } });
  };

  const setColor = (hex) => {
    const updatedSub = hasSub
      ? obj.sub_primitives.map((sp, i) => (i === 0 ? { ...sp, color: hex } : sp))
      : obj.sub_primitives;
    onUpdate({
      colors: { ...col, primary_hex: hex },
      sub_primitives: updatedSub,
    });
  };

  const setMaterial = (key, val) => {
    onUpdate({
      colors: { ...col, material_hint: { ...mh, [key]: val }, texture: { ...tx, [key]: val } },
    });
  };

  const setTextureId = (matId) => {
    const spec = materials.find((m) => m.id === matId);
    const nextTx = {
      ...tx,
      material_id: matId,
      material_pt: spec?.label_pt || matId,
      roughness: spec?.roughness ?? tx.roughness ?? 0.72,
      metalness: spec?.metalness ?? tx.metalness ?? 0.04,
      bump_scale: spec?.bump_scale ?? tx.bump_scale ?? 0.008,
      source: 'manual',
    };
    const nextSub = hasSub
      ? obj.sub_primitives.map((sp) => (sp.part && ['glass', 'screen', 'knob', 'soil', 'artwork'].some((k) => sp.part.includes(k)) ? sp : { ...sp, material: matId }))
      : obj.sub_primitives;
    onUpdate({
      colors: { ...col, texture: nextTx, material_hint: { ...mh, roughness: nextTx.roughness, metalness: nextTx.metalness } },
      sub_primitives: nextSub,
    });
  };

  const setBevel = (bevelM) => {
    const nextSub = hasSub
      ? obj.sub_primitives.map((sp) => (sp.type === 'roundedBox' ? { ...sp, radius: bevelM } : sp))
      : obj.sub_primitives;
    onUpdate({
      colors: { ...col, texture: { ...tx, bevel_m: bevelM } },
      best_primitive: obj.best_primitive?.type === 'roundedBox' ? { ...obj.best_primitive, bevel_m: bevelM } : obj.best_primitive,
      sub_primitives: nextSub,
    });
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="p-2.5 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={obj.label_pt}
            onChange={(e) => onUpdate({ label_pt: e.target.value })}
            className="flex-1 bg-transparent text-xs font-semibold text-white border-b border-transparent focus:border-cyan-400 focus:outline-none py-0.5"
          />
          <button onClick={onFocus} className="p-1 rounded hover:bg-[#222838] text-studio-muted hover:text-cyan-300" title="Focar câmera">
            <Crosshair className="w-3.5 h-3.5" />
          </button>
          <button onClick={onDuplicate} className="p-1 rounded hover:bg-[#222838] text-studio-muted hover:text-white" title="Duplicar">
            <CopyPlus className="w-3.5 h-3.5" />
          </button>
          <button onClick={onDelete} className="p-1 rounded hover:bg-rose-500/20 text-studio-muted hover:text-rose-400" title="Remover">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[9px] font-mono">
          <span className="px-1.5 py-0.5 rounded bg-[#1b2030] text-studio-muted">{obj.id}</span>
          <span className={`px-1.5 py-0.5 rounded ${
            isInferred
              ? 'bg-violet-500/15 text-violet-300 border border-violet-500/30'
              : obj.source === 'segformer_rescue'
              ? 'bg-amber-500/15 text-amber-300'
              : (obj.consensus_count || 1) >= 2
              ? 'bg-emerald-500/15 text-emerald-300'
              : obj.source === 'manual'
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-cyan-500/15 text-cyan-300'
          }`}>
            {isInferred
              ? 'Suposto (Auto-Ajuste)'
              : obj.source === 'manual'
              ? 'Manual'
              : obj.source === 'geometry_cluster'
              ? `Geometria ${Math.round((obj.confidence || 0) * 100)}%`
              : `${obj.consensus_count || 1}× modelos · ${Math.round((obj.confidence || 0) * 100)}%`}
          </span>
          {obj.point_count > 0 && <span className="text-studio-muted">{obj.point_count} pts</span>}
        </div>
        {obj.models_agreed?.length > 0 && !isInferred && (
          <div className="text-[9px] text-studio-muted leading-snug">
            Consenso: <span className="text-[#cfd6e3]">{obj.models_agreed.join(' · ')}</span>
          </div>
        )}
        {isInferred && (
          <div className="mt-1 p-2 rounded-lg bg-violet-500/10 border border-violet-500/30 space-y-1.5">
            <div className="text-[10px] text-violet-200 leading-snug">
              {obj.inferred_reason || 'Item sugerido pelo Auto-Ajuste com base no tipo de cômodo.'}
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={onAcceptInferred}
                className="flex-1 py-1 rounded bg-violet-500 hover:bg-violet-400 text-[#0c0818] text-[10px] font-semibold transition"
              >
                Aceitar na cena
              </button>
              <button
                onClick={onDelete}
                className="px-2.5 py-1 rounded bg-[#1b2030] hover:bg-rose-500/20 text-studio-muted hover:text-rose-300 text-[10px] transition"
              >
                Remover
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Primitive Selector */}
      <div className="p-2.5 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Forma Primitiva</span>
          {hasSub && (
            <button
              onClick={() => onUpdate({ use_compound: obj.use_compound === false })}
              className={`px-2 py-0.5 rounded text-[9px] font-semibold border transition ${
                obj.use_compound !== false
                  ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                  : 'bg-[#1a1f2c] border-[#2c3448] text-studio-muted'
              }`}
            >
              {obj.use_compound !== false ? `Composto (${obj.sub_primitives.length} peças)` : 'Usar Composto'}
            </button>
          )}
        </div>
        <select
          value={obj.best_primitive?.type || 'box'}
          onChange={(e) => onUpdate({ use_compound: false, best_primitive: { ...obj.best_primitive, type: e.target.value } })}
          className="w-full px-2 py-1.5 rounded-md bg-[#161a24] border border-[#2a3142] text-xs text-white"
        >
          {PRIMITIVE_TYPES.map((pt) => (
            <option key={pt.id} value={pt.id}>{pt.label}</option>
          ))}
        </select>

        {/* Fit RMSE candidates */}
        {obj.best_primitive?.all_candidates?.length > 0 && (
          <div className="space-y-1 pt-1">
            <div className="text-[9px] text-studio-muted">Erro de ajuste (RMSE) na nuvem 3D:</div>
            {obj.best_primitive.all_candidates.slice(0, 4).map((c) => {
              const pct = Math.min(100, Math.max(8, (c.rmse_m / 0.35) * 100));
              const active = c.type === obj.best_primitive.type;
              return (
                <button
                  key={c.type}
                  onClick={() => onUpdate({ use_compound: false, best_primitive: { ...obj.best_primitive, type: c.type } })}
                  className="w-full flex items-center gap-2 text-[10px] hover:bg-[#191e2b] px-1 py-0.5 rounded"
                >
                  <span className={`w-16 text-left font-mono truncate ${active ? 'text-cyan-300 font-semibold' : 'text-studio-muted'}`}>{c.type}</span>
                  <div className="flex-1 h-1.5 rounded-full bg-[#1d2332] overflow-hidden">
                    <div className={`h-full ${active ? 'bg-cyan-400' : 'bg-[#46516d]'}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-11 text-right font-mono text-[9px] text-studio-muted">{(c.rmse_m * 100).toFixed(1)}cm</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Transform (metric) */}
      <div className="p-2.5 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Transformação (metros)</span>
        <Vec3Input label="Posição base" values={tr.position_bottom} axes={['X', 'Y', 'Z']} onChange={setPos} />
        <Vec3Input label="Tamanho L×A×P" values={tr.size_whd} axes={['L', 'A', 'P']} min={0.02} onChange={setSize} />
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-studio-muted w-24">Rotação Yaw</span>
          <input
            type="range"
            min="-180"
            max="180"
            step="1"
            value={Math.round(tr.yaw_deg || 0)}
            onChange={(e) => setYawDeg(e.target.value)}
            className="flex-1 h-1"
          />
          <input
            type="number"
            value={Math.round(tr.yaw_deg || 0)}
            onChange={(e) => setYawDeg(e.target.value)}
            className="w-14 px-1.5 py-0.5 rounded bg-[#161a24] border border-[#2a3142] text-[11px] font-mono text-right text-white"
          />
          <span className="text-[10px] text-studio-muted">°</span>
        </div>
        {tr.depth_extrapolated && (
          <div className="text-[9px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
            Profundidade traseira completada geometricamente (observada: {tr.observed_size_whd?.map((v) => v.toFixed(2)).join('×')}m).
          </div>
        )}
      </div>

      {/* Colors & Material */}
      <div className="p-2.5 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Cores Extraídas & Material</span>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={col.primary_hex || '#b8b8b8'}
            onChange={(e) => setColor(e.target.value)}
            className="w-8 h-8 rounded cursor-pointer border border-[#323b50] bg-transparent p-0"
          />
          <div className="flex-1 min-w-0">
            <div className="text-xs font-mono text-white">{col.primary_hex}</div>
            <div className="text-[10px] text-studio-muted capitalize">{col.primary_name_pt || col.primary_name_en}</div>
          </div>
        </div>
        {col.palette?.length > 1 && (
          <div className="flex gap-1.5">
            {col.palette.map((sw, i) => (
              <button
                key={i}
                onClick={() => setColor(sw.hex)}
                className="flex-1 group flex flex-col items-center gap-0.5"
                title={`${sw.name_pt} (${sw.hex}) · ${Math.round(sw.weight * 100)}%`}
              >
                <div className="w-full h-5 rounded border border-white/15 group-hover:scale-105 transition" style={{ backgroundColor: sw.hex }} />
                <span className="text-[8px] font-mono text-studio-muted">{Math.round(sw.weight * 100)}%</span>
              </button>
            ))}
          </div>
        )}
        {materials.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-studio-muted">Textura / Material</span>
              {tx.confidence !== undefined && (
                <span className="font-mono text-[9px] text-cyan-300/80">{Math.round(tx.confidence * 100)}% ({tx.source === 'manual' ? 'manual' : (isInferred ? 'Auto-Ajuste' : 'CLIP+CV')})</span>
              )}
            </div>
            <select
              value={tx.material_id || 'plaster_matte'}
              onChange={(e) => setTextureId(e.target.value)}
              className="w-full px-2 py-1 rounded-md bg-[#161a24] border border-[#2a3142] text-[11px] text-white"
            >
              {materials.map((m) => (
                <option key={m.id} value={m.id}>{m.label_pt} ({m.id})</option>
              ))}
            </select>
          </div>
        )}
        {tx.patch_b64 && (
          <div className="flex items-center gap-2 p-1.5 rounded-lg bg-[#161a24] border border-[#262d3f]">
            <img
              src={tx.patch_b64.startsWith('data:') ? tx.patch_b64 : `data:image/jpeg;base64,${tx.patch_b64}`}
              alt="Textura extraída da foto"
              className="w-10 h-10 rounded object-cover border border-white/15 shrink-0"
            />
            <div className="text-[9px] text-studio-muted leading-snug">
              <div className="text-[#dce2ec] font-medium">Textura real da foto</div>
              Recortada, limpa e aplicada sobre a superfície 3D.
            </div>
          </div>
        )}
        <div className="space-y-1 pt-1 text-[10px]">
          <div className="flex items-center gap-2">
            <span className="w-20 text-studio-muted">Rugosidade</span>
            <input type="range" min="0" max="1" step="0.02" value={tx.roughness ?? mh.roughness ?? 0.72} onChange={(e) => setMaterial('roughness', parseFloat(e.target.value))} className="flex-1 h-1" />
            <span className="w-8 text-right font-mono text-studio-muted">{(tx.roughness ?? mh.roughness ?? 0.72).toFixed(2)}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-20 text-studio-muted">Metálico</span>
            <input type="range" min="0" max="1" step="0.02" value={tx.metalness ?? mh.metalness ?? 0.05} onChange={(e) => setMaterial('metalness', parseFloat(e.target.value))} className="flex-1 h-1" />
            <span className="w-8 text-right font-mono text-studio-muted">{(tx.metalness ?? mh.metalness ?? 0.05).toFixed(2)}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-20 text-studio-muted">Arredond.</span>
            <input type="range" min="0" max="0.08" step="0.002" value={tx.bevel_m ?? 0.014} onChange={(e) => setBevel(parseFloat(e.target.value))} className="flex-1 h-1" />
            <span className="w-8 text-right font-mono text-studio-muted">{Math.round((tx.bevel_m ?? 0.014) * 1000)}mm</span>
          </div>
        </div>
      </div>

      {/* Spatial Relations */}
      <div className="p-2.5 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-1.5 text-[10px]">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Relações Espaciais (p/ IA)</span>
        <div className="flex flex-wrap gap-1">
          {rel.on_floor && <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-emerald-300">No piso (y=0)</span>}
          {rel.resting_on && (
            <button onClick={() => onSelectId(rel.resting_on)} className="px-2 py-0.5 rounded-full bg-cyan-500/12 border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/25">
              Sobre: {rel.resting_on}
            </button>
          )}
          {rel.nearest_wall && (
            <button onClick={() => onSelectId(rel.nearest_wall)} className="px-2 py-0.5 rounded-full bg-[#1a1f2c] border border-[#2c3448] text-[#d4dbe7] hover:border-cyan-400">
              {rel.nearest_wall} ({Math.round((rel.distance_to_nearest_wall_m || 0) * 100)} cm)
            </button>
          )}
        </div>
        {obj.notes && <p className="text-[10px] text-studio-muted leading-snug">{obj.notes}</p>}
      </div>
    </div>
  );
}

function ArchInspector({ item, materials = [], onUpdate, onFocus }) {
  const col = item.colors || {};
  const tx = col.texture || {};
  const setColor = (hex) => onUpdate({ colors: { ...col, primary_hex: hex } });
  const setMat = (matId) => {
    const spec = materials.find((m) => m.id === matId);
    onUpdate({
      colors: {
        ...col,
        texture: { ...tx, material_id: matId, material_pt: spec?.label_pt || matId, roughness: spec?.roughness ?? 0.85, bump_scale: spec?.bump_scale ?? 0.008 },
      },
    });
  };
  return (
    <div className="space-y-3">
      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a] flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold text-white">{item.name || item.id}</div>
          <div className="text-[10px] font-mono text-studio-muted">{item.id}{item.source === 'inferred' ? ' · suposta' : ''}</div>
        </div>
        <button onClick={onFocus} className="p-1.5 rounded hover:bg-[#222838] text-studio-muted hover:text-cyan-300">
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2 text-[10px]">
        {item.width && <RowKV k="Largura" v={`${item.width.toFixed(2)} m`} />}
        {item.height && <RowKV k="Altura" v={`${item.height.toFixed(2)} m`} />}
        {item.size_wd && <RowKV k="Dimensões" v={`${item.size_wd[0].toFixed(2)} × ${item.size_wd[1].toFixed(2)} m`} />}
        {item.support_points !== undefined && <RowKV k="Pontos de suporte" v={item.support_points.toLocaleString('pt-BR')} />}
        {item.openings?.length > 0 && <RowKV k="Aberturas" v={`${item.openings.length} janela(s)`} />}
      </div>
      <div className="p-3 rounded-xl bg-[#0f121a] border border-[#242a3a] space-y-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-muted">Cor & Textura da Superfície</span>
        <div className="flex items-center gap-2">
          <input type="color" value={col.primary_hex || '#d8d4cc'} onChange={(e) => setColor(e.target.value)} className="w-8 h-8 rounded cursor-pointer border border-[#323b50] bg-transparent p-0" />
          <div>
            <div className="text-xs font-mono text-white">{col.primary_hex}</div>
            <div className="text-[10px] text-studio-muted capitalize">{col.primary_name_pt}</div>
          </div>
        </div>
        {materials.length > 0 && (
          <select
            value={tx.material_id || (item.id === 'floor' ? 'wood_planks' : 'plaster_matte')}
            onChange={(e) => setMat(e.target.value)}
            className="w-full px-2 py-1 rounded-md bg-[#161a24] border border-[#2a3142] text-[11px] text-white"
          >
            {materials.map((m) => (
              <option key={m.id} value={m.id}>{m.label_pt} ({m.id})</option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function Vec3Input({ label, values, axes, min, onChange }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] text-studio-muted">{label}</div>
      <div className="grid grid-cols-3 gap-1">
        {axes.map((ax, i) => (
          <div key={ax} className="flex items-center bg-[#161a24] border border-[#2a3142] rounded px-1.5 py-0.5">
            <span className="text-[9px] font-mono text-cyan-400 mr-1">{ax}</span>
            <input
              type="number"
              step="0.05"
              min={min}
              value={Number(values?.[i] ?? 0).toFixed(2)}
              onChange={(e) => onChange(i, e.target.value)}
              className="w-full bg-transparent text-[11px] font-mono text-white text-right focus:outline-none"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function MetricBox({ label, value }) {
  return (
    <div className="p-2 rounded-lg bg-[#161a25] border border-[#23293a] text-center">
      <div className="text-[9px] text-studio-muted">{label}</div>
      <div className="text-xs font-mono font-semibold text-white mt-0.5">{value}</div>
    </div>
  );
}

function RowKV({ k, v }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="text-studio-muted shrink-0">{k}</span>
      <span className="text-[#dce2ec] text-right break-words">{v}</span>
    </div>
  );
}
