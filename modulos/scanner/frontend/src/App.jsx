import React, { useCallback, useEffect, useRef, useState } from 'react';
import TopBar from './components/TopBar.jsx';
import LeftPanel from './components/LeftPanel.jsx';
import RightPanel from './components/RightPanel.jsx';
import Viewport3D from './components/Viewport3D.jsx';
import PhotoModal from './components/PhotoModal.jsx';
import ExportModal from './components/ExportModal.jsx';
import { buildScriptClient, createManualPrimitiveObject } from './lib/codegen.js';

const DEFAULT_AUTO_ADJUST = {
  enabled: true,
  round_edges: true,
  round_strength: 0.78,
  enhance_textures: true,
  texture_strength: 0.80,
  ground_occluded: true,
  align_furniture: true,
  infer_scene: true,
  infer_context: true,
};

export default function App() {
  const viewportRef = useRef(null);
  const pollTimerRef = useRef(null);
  const codegenTimerRef = useRef(null);
  const aaTimerRef = useRef(null);

  const [systemInfo, setSystemInfo] = useState(null);
  const [samples, setSamples] = useState([]);
  const [primitivesApi, setPrimitivesApi] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [currentJobId, setCurrentJobId] = useState(null);
  const [rawSceneIR, setRawSceneIR] = useState(null);
  const [autoAdjust, setAutoAdjust] = useState(DEFAULT_AUTO_ADJUST);
  const [autoAdjustBusy, setAutoAdjustBusy] = useState(false);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState('photos');
  const [rightTab, setRightTab] = useState('inspector');

  const [queuedFiles, setQueuedFiles] = useState([]);
  const [scanSettings, setScanSettings] = useState({
    sceneName: 'Meu Quarto',
    device: 'auto',
    qualityMode: 'balanced', // balanced | ultra | fast
    fov: 0, // 0 = auto / EXIF
    conf: 0.34,
    useDetector: true,
    includeResiduals: false,
  });

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ progress: 0, message: '' });
  const [scanError, setScanError] = useState(null);

  const [sceneIR, setSceneIR] = useState(null);
  const [pointcloud, setPointcloud] = useState(null);
  const [scannedPhotos, setScannedPhotos] = useState([]);
  const [scriptJs, setScriptJs] = useState('');
  const [editorCode, setEditorCode] = useState('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [customScriptVersion, setCustomScriptVersion] = useState(0);
  const [customScriptStatus, setCustomScriptStatus] = useState(null);

  const [promptMd, setPromptMd] = useState('');
  const [promptOpts, setPromptOpts] = useState({ mode: 'threejs', includeApi: true, includeSub: false });

  const [viewMode, setViewMode] = useState('primitives'); // primitives | hybrid | pointcloud | wireframe
  const [useCompound, setUseCompound] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [layers, setLayers] = useState({
    walls: true,
    cutaway: true,
    ceiling: false, // hidden by default for crisp dollhouse interior view!
    objects: true,
    textures: true,
    inferred: true,
    pointcloud: false,
    cameras: true,
    labels: false,
    grid: true,
  });

  const [inspectPhotoIdx, setInspectPhotoIdx] = useState(null);
  const [showExport, setShowExport] = useState(false);

  const applyScanResult = useCallback((data) => {
    setSceneIR(data.scene_ir);
    setRawSceneIR(data.raw_scene_ir || data.scene_ir);
    if (data.job_id) setCurrentJobId(data.job_id);
    if (data.scene_ir?.auto_adjust?.options) {
      setAutoAdjust({ ...DEFAULT_AUTO_ADJUST, ...data.scene_ir.auto_adjust.options });
    }
    setPointcloud(data.pointcloud);
    setScannedPhotos(data.photos || []);
    const gen = data.script_js || buildScriptClient(data.scene_ir, true);
    setScriptJs(gen);
    setEditorCode(gen);
    setEditorDirty(false);
    setCustomScriptVersion(0);
    setCustomScriptStatus(null);
    setPromptMd(data.prompt_md || '');
    if (data.primitives_api?.length) setPrimitivesApi(data.primitives_api);
    setSelectedId(null);
    setIsScanning(false);
    setScanError(null);
  }, []);

  const pollJob = useCallback((jobId) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    let settled = false;
    const check = async () => {
      if (settled) return;
      try {
        const sr = await fetch(`/api/jobs/${jobId}/status`);
        if (!sr.ok) throw new Error('Falha ao consultar status do scan.');
        const st = await sr.json();
        if (settled) return;
        setScanProgress({ progress: st.progress ?? 10, message: st.message || 'Processando...' });
        if (st.status === 'done') {
          settled = true;
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          setScanProgress({ progress: 98, message: 'Carregando cena 3D...' });
          const rr = await fetch(`/api/jobs/${jobId}/result`);
          if (!rr.ok) throw new Error('Falha ao baixar resultado do scan.');
          const data = await rr.json();
          applyScanResult(data);
        } else if (st.status === 'error') {
          settled = true;
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          setIsScanning(false);
          setScanError(st.error || st.message || 'Erro durante o scan.');
        }
      } catch (err) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
        setIsScanning(false);
        setScanError(err.message || String(err));
      }
    };
    check();
    pollTimerRef.current = setInterval(check, 550);
  }, [applyScanResult]);

  const startSampleScan = useCallback(async (sampleId) => {
    setIsScanning(true);
    setScanError(null);
    setScanProgress({ progress: 5, message: 'Iniciando scan do exemplo...' });
    try {
      const fd = new FormData();
      fd.append('device', scanSettings.device);
      fd.append('quality_mode', scanSettings.qualityMode || 'balanced');
      if (scanSettings.fov > 0) fd.append('fov_h_deg', String(scanSettings.fov));
      fd.append('conf_threshold', String(scanSettings.conf));
      fd.append('use_detector', String(scanSettings.useDetector));
      fd.append('include_residuals', String(scanSettings.includeResiduals));
      fd.append('use_compound', String(useCompound));
      const res = await fetch(`/api/samples/${sampleId}/scan`, { method: 'POST', body: fd });
      if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
      const data = await res.json();
      pollJob(data.job_id);
    } catch (err) {
      setIsScanning(false);
      setScanError(err.message || String(err));
    }
  }, [scanSettings, useCompound, pollJob]);

  // Initial boot: fetch system info, samples, API schema, and load default real bedroom scan
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sysR, smpR, apiR, matR] = await Promise.all([
          fetch('/api/system'),
          fetch('/api/samples'),
          fetch('/api/primitives/schema'),
          fetch('/api/materials'),
        ]);
        if (cancelled) return;
        if (sysR.ok) setSystemInfo(await sysR.json());
        if (apiR.ok) {
          const ad = await apiR.json();
          setPrimitivesApi(ad.functions || []);
        }
        if (matR.ok) {
          const md = await matR.json();
          setMaterials(md.materials || []);
        }
        if (smpR.ok) {
          const sd = await smpR.json();
          setSamples(sd.samples || []);
          // Auto-load real default bedroom scan so user immediately sees an interactive reconstructed room
          if (sd.samples?.some((s) => s.id === 'bedroom')) {
            startSampleScan('bedroom');
          }
        }
      } catch (e) {
        console.error('Boot error:', e);
      }
    })();
    return () => {
      cancelled = true;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  // Keep script & AI prompt synchronized whenever sceneIR / useCompound / promptOpts change
  useEffect(() => {
    if (!sceneIR) return;
    const localScript = buildScriptClient(sceneIR, useCompound);
    setScriptJs(localScript);
    if (!editorDirty) setEditorCode(localScript);

    if (codegenTimerRef.current) clearTimeout(codegenTimerRef.current);
    codegenTimerRef.current = setTimeout(async () => {
      try {
        const r = await fetch('/api/codegen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scene_ir: sceneIR,
            use_compound: useCompound,
            prompt_mode: promptOpts.mode,
            include_sub: promptOpts.includeSub,
            include_api: promptOpts.includeApi,
          }),
        });
        if (r.ok) {
          const d = await r.json();
          if (d.prompt_md) setPromptMd(d.prompt_md);
        }
      } catch {
        // Keep previous prompt silently on transient error
      }
    }, 280);
    return () => clearTimeout(codegenTimerRef.current);
  }, [sceneIR, useCompound, promptOpts]);

  const handleAddFiles = (files) => {
    const mapped = files.slice(0, 12).map((file) => ({
      id: `${file.name}_${file.size}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setQueuedFiles((prev) => [...prev, ...mapped].slice(0, 12));
  };

  const handleRemoveFile = (id) => {
    setQueuedFiles((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.id !== id);
    });
  };

  const handleClearFiles = () => {
    queuedFiles.forEach((x) => URL.revokeObjectURL(x.previewUrl));
    setQueuedFiles([]);
  };

  const handleStartUploadScan = async () => {
    if (!queuedFiles.length) return;
    setIsScanning(true);
    setScanError(null);
    setScanProgress({ progress: 4, message: `Enviando ${queuedFiles.length} foto(s)...` });
    try {
      const fd = new FormData();
      queuedFiles.forEach((item) => fd.append('files', item.file, item.file.name));
      fd.append('scene_name', scanSettings.sceneName || 'Meu Quarto');
      fd.append('device', scanSettings.device);
      fd.append('quality_mode', scanSettings.qualityMode || 'balanced');
      fd.append('auto_adjust_json', JSON.stringify(autoAdjust));
      if (scanSettings.fov > 0) fd.append('fov_h_deg', String(scanSettings.fov));
      fd.append('conf_threshold', String(scanSettings.conf));
      fd.append('use_detector', String(scanSettings.useDetector));
      fd.append('include_residuals', String(scanSettings.includeResiduals));
      fd.append('use_compound', String(useCompound));
      const res = await fetch('/api/scan', { method: 'POST', body: fd });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `Erro HTTP ${res.status}`);
      }
      const data = await res.json();
      pollJob(data.job_id);
    } catch (err) {
      setIsScanning(false);
      setScanError(err.message || String(err));
    }
  };

  const handleUpdateObject = (id, patch) => {
    setSceneIR((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        objects: prev.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)),
      };
    });
  };

  const handleUpdateArch = (id, patch) => {
    setSceneIR((prev) => {
      if (!prev) return prev;
      const arch = { ...prev.architecture };
      if (id === 'floor' && arch.floor) arch.floor = { ...arch.floor, ...patch };
      else if (id === 'ceiling' && arch.ceiling) arch.ceiling = { ...arch.ceiling, ...patch };
      else arch.walls = (arch.walls || []).map((w) => (w.id === id ? { ...w, ...patch } : w));
      return { ...prev, architecture: arch };
    });
  };

  const handleToggleVisibility = (id, kind) => {
    if (kind === 'object') {
      const target = sceneIR?.objects?.find((o) => o.id === id);
      if (target) handleUpdateObject(id, { visible: target.visible === false });
    } else {
      if (id === 'ceiling') {
        setLayers((l) => ({ ...l, ceiling: !l.ceiling }));
      } else if (id === 'floor') {
        handleUpdateArch('floor', { visible: sceneIR?.architecture?.floor?.visible === false });
      } else {
        const w = sceneIR?.architecture?.walls?.find((x) => x.id === id);
        if (w) handleUpdateArch(id, { visible: w.visible === false });
      }
    }
  };

  const handleChangeAutoAdjust = useCallback((nextOpts) => {
    setAutoAdjust(nextOpts);
    if (!currentJobId && !rawSceneIR) return;
    if (aaTimerRef.current) clearTimeout(aaTimerRef.current);
    aaTimerRef.current = setTimeout(async () => {
      setAutoAdjustBusy(true);
      try {
        const r = await fetch('/api/autoadjust', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job_id: currentJobId,
            raw_scene_ir: currentJobId ? undefined : rawSceneIR,
            options: nextOpts,
            use_compound: useCompound,
          }),
        });
        if (r.ok) {
          const d = await r.json();
          if (d.scene_ir) setSceneIR(d.scene_ir);
          if (d.prompt_md) setPromptMd(d.prompt_md);
        }
      } catch (err) {
        console.error('Auto-adjust error:', err);
      } finally {
        setAutoAdjustBusy(false);
      }
    }, 140);
  }, [currentJobId, rawSceneIR, useCompound]);

  const handleAcceptInferred = (id) => {
    handleUpdateObject(id, { source: 'inferred_accepted', models_agreed: ['Aceito pelo usuário'] });
    setRawSceneIR((prev) => {
      if (!prev) return prev;
      const found = sceneIR?.objects?.find((o) => o.id === id);
      if (!found) return prev;
      const accepted = { ...JSON.parse(JSON.stringify(found)), source: 'inferred_accepted', models_agreed: ['Aceito pelo usuário'] };
      return { ...prev, objects: [...prev.objects.filter((o) => o.id !== id), accepted] };
    });
  };

  const handleDeleteObject = (id) => {
    setSceneIR((prev) => (prev ? { ...prev, objects: prev.objects.filter((o) => o.id !== id) } : prev));
    if (selectedId === id) setSelectedId(null);
  };

  const handleDuplicateObject = (id) => {
    const src = sceneIR?.objects?.find((o) => o.id === id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = `${src.id}_copy_${Date.now().toString(36).slice(-3)}`;
    copy.label_pt = `${src.label_pt} (cópia)`;
    copy.transform.position_bottom[0] += 0.35;
    copy.transform.position_center[0] += 0.35;
    setSceneIR((prev) => (prev ? { ...prev, objects: [...prev.objects, copy] } : prev));
    setSelectedId(copy.id);
  };

  const handleAddManualPrimitive = (type) => {
    if (!sceneIR) return;
    const obj = createManualPrimitiveObject(type, sceneIR.objects.length);
    setSceneIR((prev) => ({ ...prev, objects: [...prev.objects, obj] }));
    setSelectedId(obj.id);
    setRightTab('inspector');
    setRightOpen(true);
  };

  const inspectedPhoto = inspectPhotoIdx !== null ? scannedPhotos.find((p) => p.photo_index === inspectPhotoIdx) : null;
  const inspectedCam = inspectPhotoIdx !== null ? sceneIR?.cameras?.find((c) => c.photo_index === inspectPhotoIdx) : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0c0e13] text-[#eef1f6] overflow-hidden">
      <TopBar
        systemInfo={systemInfo}
        sceneIR={sceneIR}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        useCompound={useCompound}
        onToggleCompound={() => setUseCompound((v) => !v)}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onOpenExport={() => setShowExport(true)}
        onOpenAITab={() => {
          setRightTab('ai');
          setRightOpen(true);
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {leftOpen && (
          <LeftPanel
            activeTab={leftTab}
            onChangeTab={setLeftTab}
            samples={samples}
            queuedFiles={queuedFiles}
            onAddFiles={handleAddFiles}
            onRemoveFile={handleRemoveFile}
            onClearFiles={handleClearFiles}
            scanSettings={scanSettings}
            onChangeSettings={setScanSettings}
            onStartUploadScan={handleStartUploadScan}
            onStartSampleScan={startSampleScan}
            isScanning={isScanning}
            scanError={scanError}
            sceneIR={sceneIR}
            scannedPhotos={scannedPhotos}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              if (id) {
                setRightTab('inspector');
                setRightOpen(true);
              }
            }}
            onToggleVisibility={handleToggleVisibility}
            onInspectPhoto={(idx) => setInspectPhotoIdx(idx)}
            onSnapCamera={(idx) => viewportRef.current?.snapToCamera(idx)}
            onAddManualPrimitive={handleAddManualPrimitive}
          />
        )}

        <Viewport3D
          ref={viewportRef}
          sceneIR={sceneIR}
          pointcloud={pointcloud}
          viewMode={viewMode}
          useCompound={useCompound}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            if (id) setRightTab('inspector');
          }}
          customScriptCode={editorCode}
          customScriptVersion={customScriptVersion}
          onCustomScriptStatus={setCustomScriptStatus}
          layers={layers}
          onToggleLayer={(k) => setLayers((prev) => ({ ...prev, [k]: !prev[k] }))}
          isScanning={isScanning}
          scanProgress={scanProgress}
          onOpenSample={startSampleScan}
        />

        {rightOpen && (
          <RightPanel
            activeTab={rightTab}
            onChangeTab={setRightTab}
            sceneIR={sceneIR}
            selectedId={selectedId}
            materials={materials}
            autoAdjust={autoAdjust}
            autoAdjustBusy={autoAdjustBusy}
            onChangeAutoAdjust={handleChangeAutoAdjust}
            onAcceptInferred={handleAcceptInferred}
            onUpdateObject={handleUpdateObject}
            onUpdateArch={handleUpdateArch}
            onDeleteObject={handleDeleteObject}
            onDuplicateObject={handleDuplicateObject}
            onFocusId={(id) => viewportRef.current?.focusId(id)}
            onSelectId={setSelectedId}
            onAddManualPrimitive={handleAddManualPrimitive}
            scriptJs={scriptJs}
            editorCode={editorCode}
            onChangeEditorCode={(code) => {
              setEditorCode(code);
              setEditorDirty(true);
            }}
            onRunCustomScript={() => setCustomScriptVersion((v) => v + 1)}
            onResetCustomScript={() => {
              setEditorCode(scriptJs);
              setEditorDirty(false);
              setCustomScriptVersion(0);
              setCustomScriptStatus(null);
            }}
            customScriptStatus={customScriptStatus}
            promptMd={promptMd}
            promptOpts={promptOpts}
            onChangePromptOpts={setPromptOpts}
            primitivesApi={primitivesApi}
          />
        )}
      </div>

      {inspectedPhoto && (
        <PhotoModal
          photo={inspectedPhoto}
          camera={inspectedCam}
          onClose={() => setInspectPhotoIdx(null)}
        />
      )}

      {showExport && sceneIR && (
        <ExportModal
          sceneIR={sceneIR}
          scriptJs={editorCode || scriptJs}
          promptMd={promptMd}
          primitivesApi={primitivesApi}
          onExportGLB={() => viewportRef.current.exportGLB()}
          onClose={() => setShowExport(false)}
        />
      )}
    </div>
  );
}
