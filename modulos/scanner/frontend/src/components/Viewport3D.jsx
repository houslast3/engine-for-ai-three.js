import React, { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Camera,
  Eye,
  EyeOff,
  Grid3x3,
  Layers,
  RotateCcw,
  Tag,
  Box,
  Compass,
  SquareDashed,
  Scan,
  Palette,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { createCameraMarker, createRoomScene, onTextureReady } from '../lib/primitives.js';
import { buildPointCloudMesh, disposeObject3D, evaluateRoomScript, exportSceneToGLB } from '../lib/sceneBuilder.js';

const Viewport3D = forwardRef(function Viewport3D(
  {
    sceneIR,
    pointcloud,
    viewMode, // primitives | hybrid | pointcloud | wireframe
    useCompound,
    selectedId,
    onSelect,
    customScriptCode,
    customScriptVersion,
    onCustomScriptStatus,
    layers,
    onToggleLayer,
    isScanning,
    scanProgress,
    onOpenSample,
  },
  ref
) {
  const containerRef = useRef(null);
  const threeRef = useRef({});
  const labelsContainerRef = useRef(null);
  const [hoveredName, setHoveredName] = useState(null);
  const [pointSize, setPointSize] = useState(0.036);
  const [customActive, setCustomActive] = useState(false);

  // Initialize renderer, scene, camera, controls once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 600);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c0e13');
    scene.fog = new THREE.Fog('#0c0e13', 16, 38);

    const camera = new THREE.PerspectiveCamera(48, (el.clientWidth || 800) / Math.max(1, el.clientHeight || 600), 0.05, 80);
    camera.position.set(2.9, 3.0, 5.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxDistance = 26;
    controls.minDistance = 0.4;
    controls.maxPolarAngle = Math.PI * 0.56;
    controls.target.set(0, 1.0, -0.2);

    // Subtle metric grid (1m major, 0.25m minor)
    const grid = new THREE.GridHelper(16, 32, '#2d374e', '#171c28');
    grid.position.y = -0.002;
    scene.add(grid);

    const axes = new THREE.AxesHelper(0.65);
    axes.position.set(0, 0.004, 0);
    scene.add(axes);

    // Default fallback studio lights (replaced/augmented when room builds its own lights)
    const fallbackLights = new THREE.Group();
    const hemi = new THREE.HemisphereLight('#f2f4f8', '#504842', 0.65);
    const dir = new THREE.DirectionalLight('#fff9f0', 0.9);
    dir.position.set(4, 6, 5);
    fallbackLights.add(hemi, dir);
    scene.add(fallbackLights);

    const roomHolder = new THREE.Group();
    const cloudHolder = new THREE.Group();
    const camHolder = new THREE.Group();
    const helperHolder = new THREE.Group();
    scene.add(roomHolder, cloudHolder, camHolder, helperHolder);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    threeRef.current = {
      renderer,
      scene,
      camera,
      controls,
      grid,
      axes,
      fallbackLights,
      roomHolder,
      cloudHolder,
      camHolder,
      helperHolder,
      raycaster,
      pointer,
      byId: new Map(),
      wallMeshes: [],
      ceilingMesh: null,
      labelNodes: [],
      layers: { ...layers },
      viewMode,
    };

    let downPos = { x: 0, y: 0 };
    const onPointerDown = (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const st = threeRef.current;
      if (!st.roomHolder.visible) {
        setHoveredName(null);
        return;
      }
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(st.roomHolder.children, true);
      const hit = hits.find((h) => h.object.visible && h.object.userData?.prismaId && h.object.userData.prismaKind !== 'architecture');
      if (hit) {
        let cur = hit.object;
        while (cur && !cur.userData?.prismaKind && cur.parent) cur = cur.parent;
        const name = cur?.name || hit.object.name || hit.object.userData.prismaId;
        setHoveredName(name);
        renderer.domElement.style.cursor = 'pointer';
      } else {
        setHoveredName(null);
        renderer.domElement.style.cursor = 'grab';
      }
    };
    const onPointerUp = (e) => {
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 5) return; // orbit drag
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const st = threeRef.current;
      // Check camera markers first
      if (st.camHolder.visible) {
        const chits = raycaster.intersectObjects(st.camHolder.children, true);
        if (chits.length) {
          let c = chits[0].object;
          while (c && c.userData?.prismaCameraIndex === undefined && c.parent) c = c.parent;
          if (c?.userData?.prismaCameraIndex !== undefined) {
            st.snapToCameraIndex?.(c.userData.prismaCameraIndex);
            return;
          }
        }
      }
      if (st.roomHolder.visible) {
        const hits = raycaster.intersectObjects(st.roomHolder.children, true);
        const hit = hits.find((h) => h.object.visible && h.object.userData?.prismaId && h.object.userData.prismaId !== 'floor' && h.object.userData.prismaId !== 'ceiling');
        if (hit) {
          st.onSelectRef?.(hit.object.userData.prismaId);
          return;
        }
      }
      st.onSelectRef?.(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(el);

    const tmpVec = new THREE.Vector3();
    const tmpCamDir = new THREE.Vector3();
    const tmpNorm = new THREE.Vector3();

    let rafId = 0;
    let settleFrames = 0;

    const renderFrame = () => {
      rafId = 0;
      const st = threeRef.current;
      if (!st.renderer || st.pausedForScan) return;
      const moved = controls.update();

      // Hide any camera frustum marker when the user camera is sitting inside/right next to it (e.g. "Foto" preset)
      if (st.camHolder.visible) {
        for (const cm of st.camHolder.children) {
          cm.visible = camera.position.distanceTo(cm.position) > 0.75;
        }
      }

      // Auto-cutaway front walls facing away from the orbit camera so interior stays visible!
      if (st.wallMeshes.length > 0) {
        for (const wm of st.wallMeshes) {
          const isInf = wm.spec.source === 'inferred';
          const allowed = st.layers.walls && wm.spec.visible !== false && (!isInf || st.layers.inferred !== false);
          if (!allowed) {
            wm.mesh.visible = false;
            wm.attached.forEach((a) => (a.visible = false));
            continue;
          }
          if (st.layers.cutaway) {
            tmpCamDir.copy(camera.position).sub(wm.mesh.position).normalize();
            tmpNorm.set(...(wm.spec.normal || [0, 0, 1]));
            const facingCamera = tmpCamDir.dot(tmpNorm) > -0.15;
            wm.mesh.visible = facingCamera;
            wm.attached.forEach((a) => (a.visible = facingCamera));
          } else {
            wm.mesh.visible = true;
            wm.attached.forEach((a) => (a.visible = true));
          }
        }
      }

      // Project 3D floating labels efficiently without React re-renders
      if (labelsContainerRef.current) {
        const showLabels = st.layers.labels && st.labelNodes.length > 0;
        labelsContainerRef.current.style.display = showLabels ? 'block' : 'none';
        if (showLabels) {
          const w = el.clientWidth;
          const h = el.clientHeight;
          const children = labelsContainerRef.current.children;
          for (let i = 0; i < st.labelNodes.length; i++) {
            const node = st.labelNodes[i];
            const dom = children[i];
            if (!dom) continue;
            if (node.isInferred && st.layers.inferred === false) {
              dom.style.opacity = '0';
              continue;
            }
            tmpVec.set(node.x, node.y, node.z).project(camera);
            if (tmpVec.z > 1 || tmpVec.z < -1) {
              dom.style.opacity = '0';
              continue;
            }
            const sx = (tmpVec.x * 0.5 + 0.5) * w;
            const sy = (-tmpVec.y * 0.5 + 0.5) * h;
            dom.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
            dom.style.opacity = '1';
          }
        }
      }

      renderer.render(scene, camera);

      if (moved && settleFrames > 0) {
        settleFrames -= 1;
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const requestRender = (frames = 1) => {
      settleFrames = Math.max(settleFrames, frames);
      if (!rafId) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };
    threeRef.current.requestRender = requestRender;

    const onControlChange = () => requestRender(18);
    controls.addEventListener('change', onControlChange);
    const unsubTex = onTextureReady(() => requestRender(2));
    requestRender(2);

    const ro2 = new ResizeObserver(() => requestRender(2));
    ro2.observe(el);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      ro2.disconnect();
      unsubTex();
      controls.removeEventListener('change', onControlChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    threeRef.current.onSelectRef = onSelect;
  }, [onSelect]);

  // Rebuild primitive room scene whenever sceneIR / useCompound / viewMode / customScript changes
  useEffect(() => {
    const st = threeRef.current;
    if (!st.roomHolder) return;
    disposeObject3D(st.roomHolder);
    st.roomHolder.clear();
    st.byId = new Map();
    st.wallMeshes = [];
    st.ceilingMesh = null;

    if (!sceneIR) {
      st.fallbackLights.visible = true;
      st.labelNodes = [];
      return;
    }

    const wireframe = viewMode === 'wireframe';

    if (customScriptVersion > 0 && customScriptCode) {
      try {
        const customRoot = evaluateRoomScript(customScriptCode, sceneIR);
        if (wireframe) {
          customRoot.traverse((c) => {
            if (c.isMesh && c.material) {
              const mats = Array.isArray(c.material) ? c.material : [c.material];
              mats.forEach((m) => (m.wireframe = true));
            }
          });
        }
        st.roomHolder.add(customRoot);
        let hasLight = false;
        const wallById = new Map((sceneIR.architecture?.walls || []).map((w) => [w.id, w]));
        customRoot.traverse((c) => {
          if (c.isLight) hasLight = true;
          const pid = c.userData?.prismaId;
          if (pid && !st.byId.has(pid)) {
            st.byId.set(pid, c);
          }
          if (pid === 'ceiling' || c.name === 'Teto' || c.userData?.isCeiling) {
            st.ceilingMesh = c;
          }
          if (pid && wallById.has(pid)) {
            st.wallMeshes.push({ spec: wallById.get(pid), mesh: c, attached: [] });
          }
        });
        st.fallbackLights.visible = !hasLight;
        setCustomActive(true);
        st.renderer.shadowMap.needsUpdate = true;
        st.requestRender?.(3);
        onCustomScriptStatus?.({ ok: true, message: 'Script executado com sucesso na cena 3D.' });
        return;
      } catch (err) {
        onCustomScriptStatus?.({ ok: false, message: err.message || String(err) });
        // Fall through to standard IR scene
      }
    }

    setCustomActive(false);
    const built = createRoomScene(sceneIR, {
      useCompound,
      includeCeiling: true,
      includeLights: true,
      includeBaseboards: true,
      wireframe,
      useTextures: layers.textures !== false,
    });
    st.roomHolder.add(built.root);
    st.byId = built.byId;
    st.wallMeshes = built.wallMeshes;
    st.ceilingMesh = built.ceilingMesh;
    st.fallbackLights.visible = false;

    // Labels for visible objects (skip Carpet and tiny items < 0.14m for cleanliness)
    st.labelNodes = (sceneIR.objects || [])
      .filter((o) => o.visible !== false && o.category !== 'small' && o.label !== 'Carpet')
      .map((o) => ({
        id: o.id,
        label: o.label_pt.split('/')[0].trim(),
        isInferred: o.source === 'inferred',
        color: o.colors?.primary_hex || '#22d3ee',
        x: o.transform.position_center[0],
        y: (o.aabb?.max?.[1] ?? (o.transform.position_bottom[1] + o.transform.size_whd[1])) + 0.10,
        z: o.transform.position_center[2],
      }));
    st.renderer.shadowMap.needsUpdate = true;
    st.requestRender?.(2);
  }, [sceneIR, useCompound, viewMode, customScriptVersion, layers.textures]);

  // Rebuild point cloud whenever pointcloud changes
  useEffect(() => {
    const st = threeRef.current;
    if (!st.cloudHolder) return;
    disposeObject3D(st.cloudHolder);
    st.cloudHolder.clear();
    if (!pointcloud) return;
    const mesh = buildPointCloudMesh(pointcloud, pointSize);
    if (mesh) st.cloudHolder.add(mesh);
    st.requestRender?.(2);
  }, [pointcloud]);

  // Update point size
  useEffect(() => {
    const st = threeRef.current;
    const pts = st.cloudHolder?.children?.[0];
    if (pts?.material) {
      pts.material.size = pointSize;
      st.requestRender?.(2);
    }
  }, [pointSize]);

  // Rebuild camera markers & frame view smoothly when a new scan arrives
  const lastScanKeyRef = useRef('');
  useEffect(() => {
    const st = threeRef.current;
    if (!st.camHolder) return;
    disposeObject3D(st.camHolder);
    st.camHolder.clear();
    if (!sceneIR) return;
    for (const c of sceneIR.cameras || []) {
      st.camHolder.add(createCameraMarker(c));
    }

    st.snapToCameraIndex = (idx) => {
      const c = (sceneIR.cameras || []).find((x) => x.photo_index === idx);
      if (!c) return;
      const pos = new THREE.Vector3(...c.position);
      const fwd = new THREE.Vector3(...c.forward).normalize();
      st.camera.position.copy(pos);
      st.controls.target.copy(pos.clone().add(fwd.multiplyScalar(3.2)));
      st.controls.update();
      st.requestRender?.(4);
    };

    const key = `${sceneIR.meta?.scene_name}_${sceneIR.meta?.total_points_fused}_${sceneIR.meta?.elapsed_sec}`;
    if (key !== lastScanKeyRef.current) {
      lastScanKeyRef.current = key;
      const dims = sceneIR.room?.dimensions_whd_m || [4.2, 2.6, 3.6];
      const maxD = Math.max(dims[0], dims[2]);
      st.axes.position.set(-dims[0] * 0.5 - 0.45, 0.01, dims[2] * 0.5 + 0.45);
      st.camera.position.set(maxD * 0.58, dims[1] * 1.18, maxD * 1.18);
      st.controls.target.set(0, dims[1] * 0.36, -dims[2] * 0.12);
      st.controls.update();
    }
    st.requestRender?.(4);
  }, [sceneIR]);

  // Apply layer & viewMode visibility flags
  useEffect(() => {
    const st = threeRef.current;
    if (!st.roomHolder) return;
    st.layers = { ...layers };
    st.viewMode = viewMode;
    st.pausedForScan = Boolean(isScanning);
    st.grid.visible = layers.grid;
    st.axes.visible = layers.grid;
    st.camHolder.visible = layers.cameras;

    const showRoom = viewMode !== 'pointcloud';
    const showCloud = viewMode === 'pointcloud' || viewMode === 'hybrid' || layers.pointcloud;
    st.roomHolder.visible = showRoom;
    st.cloudHolder.visible = showCloud;

    // In hybrid mode, gently soften primitive opacity so the real metric point cloud shines through
    st.roomHolder.traverse((child) => {
      if (child.isMesh && child.material && !Array.isArray(child.material) && !child.userData?.isContactShadow) {
        if (child.userData?.origOpacity === undefined) {
          child.userData.origOpacity = child.material.opacity;
          child.userData.origTransparent = child.material.transparent;
        }
        if (viewMode === 'hybrid') {
          child.material.opacity = Math.min(child.userData.origOpacity, 0.58);
          child.material.transparent = true;
        } else {
          child.material.opacity = child.userData.origOpacity;
          child.material.transparent = child.userData.origTransparent;
        }
      }
    });

    if (st.ceilingMesh) {
      st.ceilingMesh.visible = layers.ceiling && (sceneIR?.architecture?.ceiling?.visible !== false);
    }
    const objGroup = st.roomHolder.getObjectByName('objects');
    if (objGroup) {
      objGroup.visible = layers.objects;
      const specById = new Map((sceneIR?.objects || []).map((o) => [o.id, o]));
      for (const child of objGroup.children) {
        const spec = specById.get(child.userData?.prismaId);
        if (!spec) continue;
        const hideInf = child.userData?.isInferred && layers.inferred === false;
        const hideCeil = child.userData?.placement === 'ceiling' && !layers.ceiling;
        child.visible = spec.visible !== false && !hideInf && !hideCeil;
      }
    }
    st.renderer.shadowMap.needsUpdate = true;
    st.requestRender?.(3);
  }, [layers, viewMode, sceneIR, useCompound, customScriptVersion, isScanning]);

  // Selection highlight BoxHelper
  useEffect(() => {
    const st = threeRef.current;
    if (!st.helperHolder) return;
    disposeObject3D(st.helperHolder);
    st.helperHolder.clear();
    if (!selectedId) {
      st.requestRender?.(2);
      return;
    }
    const target = st.byId.get(selectedId);
    if (!target || !target.visible) {
      st.requestRender?.(2);
      return;
    }
    const box = new THREE.Box3().setFromObject(target);
    if (box.isEmpty()) return;
    const helper = new THREE.Box3Helper(box, new THREE.Color('#22d3ee'));
    st.helperHolder.add(helper);
    st.requestRender?.(2);
  }, [selectedId, sceneIR, useCompound, viewMode, customScriptVersion]);

  // Imperative actions exposed to parent (camera presets, focus object, GLB export)
  useImperativeHandle(ref, () => ({
    setCameraPreset(preset) {
      const st = threeRef.current;
      const dims = sceneIR?.room?.dimensions_whd_m || [4.2, 2.6, 3.6];
      const maxD = Math.max(dims[0], dims[2]);
      if (preset === 'top') {
        st.camera.position.set(0, maxD * 1.95, 0.01);
        st.controls.target.set(0, 0, 0);
      } else if (preset === 'front') {
        st.camera.position.set(0, dims[1] * 0.48, maxD * 1.35);
        st.controls.target.set(0, dims[1] * 0.42, -dims[2] * 0.2);
      } else if (preset === 'photo') {
        st.snapToCameraIndex?.(0);
        return;
      } else {
        st.camera.position.set(maxD * 0.58, dims[1] * 1.18, maxD * 1.18);
        st.controls.target.set(0, dims[1] * 0.36, -dims[2] * 0.12);
      }
      st.controls.update();
      st.requestRender?.(6);
    },
    snapToCamera(idx) {
      threeRef.current.snapToCameraIndex?.(idx);
    },
    focusId(id) {
      const st = threeRef.current;
      const target = st.byId.get(id);
      if (!target) return;
      const box = new THREE.Box3().setFromObject(target);
      if (box.isEmpty()) return;
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const dist = Math.max(1.2, size.length() * 1.55);
      st.camera.position.set(center.x + dist * 0.65, center.y + dist * 0.5, center.z + dist * 0.9);
      st.controls.target.copy(center);
      st.controls.update();
      st.requestRender?.(6);
    },
    async exportGLB() {
      const st = threeRef.current;
      if (!st.roomHolder || st.roomHolder.children.length === 0) {
        throw new Error('Nenhuma cena 3D carregada.');
      }
      return exportSceneToGLB(st.roomHolder);
    },
  }));

  const labelItems = (sceneIR?.objects || []).filter(
    (o) => o.visible !== false && o.category !== 'small' && o.label !== 'Carpet'
  );

  return (
    <div className="relative flex-1 h-full overflow-hidden bg-[#0c0e13]">
      <div ref={containerRef} className="w-full h-full" />

      {/* Projected 3D Labels */}
      <div ref={labelsContainerRef} className="pointer-events-none absolute inset-0 overflow-hidden" style={{ display: 'none' }}>
        {labelItems.map((o) => (
          <div
            key={o.id}
            className={`absolute top-0 left-0 px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap border backdrop-blur-sm transition-opacity ${
              selectedId === o.id
                ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                : 'bg-[#111520]/80 border-[#2b3245] text-[#dfe5f0]'
            }`}
            style={{ opacity: 0 }}
          >
            <span className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle" style={{ backgroundColor: o.colors?.primary_hex || '#22d3ee' }} />
            {o.label_pt.split('/')[0].trim()}
          </div>
        ))}
      </div>

      {/* Top-left subtle viewport status pills */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-col items-start gap-1.5 z-10">
        <div className="flex flex-wrap items-center gap-1.5">
          {customActive && (
            <div className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium backdrop-blur-md">
              Modo Script IA Ativo
            </div>
          )}
          {hoveredName && (
            <div className="px-2.5 py-1 rounded-md bg-[#13161f]/85 border border-[#2d3548] text-[#eef1f6] text-[11px] backdrop-blur-md">
              {hoveredName}
            </div>
          )}
          {sceneIR?.scene_hypothesis?.room_type_pt && !hoveredName && (
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#13161f]/80 border border-cyan-500/25 text-[10px] text-[#dce2ec] backdrop-blur-md">
              <Sparkles className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="font-semibold text-white">{sceneIR.scene_hypothesis.room_type_pt}</span>
              <span className="text-[#4a556e]">·</span>
              <span className="text-studio-muted">{sceneIR.scene_hypothesis.style_pt}</span>
              <span className="font-mono text-cyan-300/80">{Math.round((sceneIR.scene_hypothesis.confidence || 0) * 100)}%</span>
            </div>
          )}
          {sceneIR && !customActive && !hoveredName && (
            <div className="hidden xl:flex items-center gap-1.5 text-[10px] font-mono text-studio-muted/85 bg-[#13161f]/75 px-2 py-1 rounded border border-[#262c3b]/70 backdrop-blur-sm">
              <Compass className="w-3 h-3 text-cyan-400" />
              <span>1u = 1m · +Y</span>
            </div>
          )}
        </div>
        {sceneIR?.scene_hypothesis?.quality_warning && (
          <div className="max-w-lg flex items-start gap-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] backdrop-blur-md">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{sceneIR.scene_hypothesis.quality_warning}</span>
          </div>
        )}
      </div>

      {/* Top-right compact point-size slider when pointcloud is visible */}
      {(viewMode === 'pointcloud' || viewMode === 'hybrid' || layers.pointcloud) && pointcloud && (
        <div className="absolute top-3 right-3 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#13161f]/85 border border-[#262c3b] backdrop-blur-md text-[11px] text-studio-muted">
          <span>Pontos ({pointcloud.count.toLocaleString('pt-BR')})</span>
          <input
            type="range"
            min="0.014"
            max="0.075"
            step="0.004"
            value={pointSize}
            onChange={(e) => setPointSize(parseFloat(e.target.value))}
            className="w-20 h-1"
            title="Tamanho dos pontos 3D"
          />
        </div>
      )}

      {/* Empty state before any scan is loaded */}
      {!sceneIR && !isScanning && (
        <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
          <div className="pointer-events-auto max-w-md w-full rounded-2xl bg-[#13161f]/90 border border-[#262c3b] p-6 text-center backdrop-blur-xl shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center mx-auto mb-4">
              <Scan className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-white mb-1.5">Envie fotos de um quarto para escanear em 3D</h2>
            <p className="text-xs text-studio-muted leading-relaxed mb-4">
              O pipeline detecta profundidade métrica real (em metros), identifica objetos e cores, e reconstrói tudo com funções prontas de primitivas Three.js — pronto para exportar para qualquer IA ou agente.
            </p>
            <button
              onClick={() => onOpenSample?.('bedroom')}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#081018] text-xs font-semibold transition"
            >
              Testar com Quarto Moderno
            </button>
          </div>
        </div>
      )}

      {/* Scanning overlay */}
      {isScanning && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0c0e13]/70 backdrop-blur-sm z-20">
          <div className="w-80 rounded-xl bg-[#13161f] border border-cyan-500/35 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-white flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                Escaneando ambiente 3D
              </span>
              <span className="text-xs font-mono text-cyan-400">{scanProgress.progress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#222838] overflow-hidden mb-2.5">
              <div
                className="h-full bg-cyan-400 transition-all duration-300"
                style={{ width: `${Math.max(4, scanProgress.progress)}%` }}
              />
            </div>
            <p className="text-[11px] text-studio-muted truncate">{scanProgress.message}</p>
          </div>
        </div>
      )}

      {/* Bottom floating studio dock */}
      {sceneIR && (
        <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 max-w-[96%] flex items-center gap-0.5 px-1.5 py-1.5 rounded-xl bg-[#13161f]/90 border border-[#262c3b] backdrop-blur-md shadow-xl overflow-x-auto">
          <DockBtn active={layers.walls} onClick={() => onToggleLayer('walls')} title="Mostrar/ocultar paredes" icon={Layers} label="Paredes" />
          <DockBtn active={layers.cutaway} onClick={() => onToggleLayer('cutaway')} title="Recorte automático da parede frontal" icon={SquareDashed} label="Corte" />
          <DockBtn active={layers.ceiling} onClick={() => onToggleLayer('ceiling')} title="Mostrar/ocultar teto e luminárias de teto" icon={layers.ceiling ? Eye : EyeOff} label="Teto" />
          <DockBtn active={layers.objects} onClick={() => onToggleLayer('objects')} title="Mostrar/ocultar objetos" icon={Box} label="Objetos" />
          <DockBtn active={layers.textures !== false} onClick={() => onToggleLayer('textures')} title="Alternar texturas PBR procedurais e fotos" icon={Palette} label="Texturas" />
          <DockBtn active={layers.inferred !== false} onClick={() => onToggleLayer('inferred')} title="Mostrar/ocultar elementos supostos pelo Auto-Ajuste" icon={Sparkles} label="Supostos" />
          <DockBtn active={layers.cameras} onClick={() => onToggleLayer('cameras')} title="Mostrar câmeras das fotos" icon={Camera} />
          <DockBtn active={layers.labels} onClick={() => onToggleLayer('labels')} title="Mostrar rótulos 3D" icon={Tag} />
          <DockBtn active={layers.grid} onClick={() => onToggleLayer('grid')} title="Mostrar grade métrica (1m)" icon={Grid3x3} />
          <div className="w-px h-4 bg-[#262c3b] mx-1 shrink-0" />
          <button
            onClick={() => ref.current?.setCameraPreset('photo')}
            className="px-2 py-1 rounded-md text-[11px] text-studio-muted hover:text-white hover:bg-[#222838] transition whitespace-nowrap"
            title="Ir para o ângulo da foto original"
          >
            Foto
          </button>
          <button
            onClick={() => ref.current?.setCameraPreset('top')}
            className="px-2 py-1 rounded-md text-[11px] text-studio-muted hover:text-white hover:bg-[#222838] transition whitespace-nowrap"
            title="Vista planta baixa (topo)"
          >
            Topo
          </button>
          <button
            onClick={() => ref.current?.setCameraPreset('persp')}
            className="p-1.5 rounded-md text-studio-muted hover:text-white hover:bg-[#222838] transition shrink-0"
            title="Resetar câmera"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});

function DockBtn({ active, onClick, title, icon: Icon, label }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition ${
        active
          ? 'bg-cyan-500/18 text-cyan-300 border border-cyan-500/30'
          : 'text-studio-muted hover:text-white hover:bg-[#222838] border border-transparent'
      }`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      {label && <span className="hidden 2xl:inline">{label}</span>}
    </button>
  );
}

export default Viewport3D;
