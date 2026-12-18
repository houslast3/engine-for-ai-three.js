import primitivesRaw from './primitives.js?raw';

export const PRIMITIVES_JS_SOURCE = primitivesRaw;

export function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  downloadBlob(filename, blob);
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

export function estimateTokens(str) {
  if (!str) return 0;
  return Math.ceil(str.length / 3.8);
}

export function createManualPrimitiveObject(type = 'box', existingCount = 0) {
  const n = existingCount + 1;
  const presets = {
    box: { label: 'Box', label_pt: `Caixa ${n}`, size: [0.6, 0.6, 0.6], color: '#5b8fb9' },
    roundedBox: { label: 'Rounded Box', label_pt: `Caixa Arred. ${n}`, size: [0.7, 0.5, 0.7], color: '#7c9a92' },
    cylinder: { label: 'Cylinder', label_pt: `Cilindro ${n}`, size: [0.45, 0.75, 0.45], color: '#c48f65' },
    sphere: { label: 'Sphere', label_pt: `Esfera ${n}`, size: [0.5, 0.5, 0.5], color: '#d4a373' },
    cone: { label: 'Cone', label_pt: `Cone ${n}`, size: [0.45, 0.75, 0.45], color: '#e07a5f' },
    capsule: { label: 'Capsule', label_pt: `Cápsula ${n}`, size: [0.35, 0.9, 0.35], color: '#81b29a' },
    torus: { label: 'Torus', label_pt: `Anel / Toro ${n}`, size: [0.6, 0.6, 0.14], color: '#c9a959' },
    wedge: { label: 'Wedge', label_pt: `Cunha ${n}`, size: [0.7, 0.5, 0.7], color: '#9a8c98' },
    plane: { label: 'Plane', label_pt: `Plano ${n}`, size: [1.0, 0.02, 1.0], color: '#a8b5c2' },
  };
  const p = presets[type] || presets.box;
  const [w, h, d] = p.size;
  const id = `manual_${type}_${n}_${Date.now().toString(36).slice(-3)}`;
  return {
    id,
    label: p.label,
    label_pt: p.label_pt,
    category: 'manual',
    source: 'manual',
    confidence: 1.0,
    detected_in_photos: [],
    transform: {
      position_bottom: [0, 0, 0],
      position_center: [0, h / 2, 0],
      size_whd: [w, h, d],
      observed_size_whd: [w, h, d],
      depth_extrapolated: false,
      rotation_euler_rad: [0, 0, 0],
      yaw_deg: 0,
    },
    aabb: {
      min: [-w / 2, 0, -d / 2],
      max: [w / 2, h, d / 2],
    },
    colors: {
      primary_hex: p.color,
      primary_rgb: [120, 140, 160],
      primary_name_en: 'custom',
      primary_name_pt: 'personalizada',
      palette: [{ hex: p.color, rgb: [120, 140, 160], name_en: 'custom', name_pt: 'personalizada', weight: 1.0 }],
      material_hint: { roughness: 0.65, metalness: 0.08, opacity: 1.0, brightness: 0.6, texture_variance: 0.0 },
    },
    best_primitive: { type, params: {}, fit_rmse_m: 0, all_candidates: [] },
    sub_primitives: [],
    use_compound: false,
    placement: type === 'torus' ? 'any' : 'floor',
    hints: {},
    point_count: 0,
    visible: true,
    spatial_relations: { on_floor: true, height_above_floor_m: 0, resting_on: null, nearest_wall: null, distance_to_nearest_wall_m: null, adjacent_to: [] },
    notes: 'Primitiva adicionada manualmente pelo usuário',
  };
}

function fmt(v) {
  return Number(v ?? 0).toFixed(3).replace(/\.?0+$/, '') || '0';
}

function fmtVec(arr) {
  return `[${(arr || []).map(fmt).join(', ')}]`;
}

function callFromSpec(spec) {
  const map = {
    box: 'createBox',
    roundedBox: 'createRoundedBox',
    plane: 'createPlane',
    cylinder: 'createCylinder',
    sphere: 'createSphere',
    cone: 'createCone',
    capsule: 'createCapsule',
    torus: 'createTorus',
    cushion: 'createCushion',
    lathe: 'createLathe',
    contactShadow: 'createContactShadow',
    wedge: 'createWedge',
    prism: 'createPrism',
    extrudedPolygon: 'createExtrudedPolygon',
    arch: 'createArch',
    tube: 'createTube',
  };
  const fn = map[spec.type] || 'createBox';
  const entries = Object.entries(spec)
    .filter(([k, v]) => k !== 'type' && k !== 'patch_b64' && v !== undefined && v !== null)
    .map(([k, v]) => {
      if (typeof v === 'number') return `${k}: ${fmt(v)}`;
      if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return `${k}: ${fmtVec(v)}`;
      return `${k}: ${JSON.stringify(v)}`;
    });
  return `P.${fn}({ ${entries.join(', ')} })`;
}

export function buildScriptClient(sceneIR, useCompound = true) {
  if (!sceneIR) return '';
  const dims = sceneIR.room?.dimensions_whd_m || [4, 2.7, 4];
  const arch = sceneIR.architecture || {};
  const lt = sceneIR.lighting_estimate || {};
  const objs = (sceneIR.objects || []).filter((o) => o.visible !== false);

  const lines = [
    '/**',
    ` * PRISMA 3D — Reconstrução em Primitivas (${sceneIR.meta?.scene_name || 'Ambiente'})`,
    ` * Dimensões: ${dims[0].toFixed(2)}m × ${dims[1].toFixed(2)}m × ${dims[2].toFixed(2)}m · Área: ${sceneIR.room?.floor_area_m2 ?? 0} m²`,
    ' * Coordenadas: mão direita, +Y para cima, 1 unidade = 1 metro, piso em y = 0.',
    ` * Paredes: ${(arch.walls || []).length} · Objetos: ${objs.length}`,
    ' */',
    "import * as P from './primitives.js';",
    '',
    'export function buildRoom(THREE) {',
    "  const root = P.createGroup({ name: 'reconstructed_room' });",
    '',
    '  // ── Iluminação estimada ─────────────────────────────────────────────',
    `  root.add(P.createLight({ kind: 'hemisphere', color: ${JSON.stringify(lt.ambient_hex || '#f4f2ee')}, groundColor: '#6b5e52', intensity: ${fmt((lt.ambient_intensity ?? 0.65) * 1.05)} }));`,
    `  root.add(P.createLight({ kind: 'directional', color: ${JSON.stringify(lt.key_hex || '#fff8ee')}, intensity: ${fmt(lt.key_intensity ?? 1.2)}, position: [${fmt(dims[0] * 0.45)}, ${fmt(dims[1] * 1.5)}, ${fmt(dims[2] * 0.55)}], castShadow: true }));`,
    '',
    '  // ── Arquitetura ─────────────────────────────────────────────────────',
    "  const architecture = P.createGroup({ name: 'architecture' });",
  ];

  if (arch.floor && arch.floor.visible !== false) {
    const fm = arch.floor.colors?.texture?.material_id ? `, material: ${JSON.stringify(arch.floor.colors.texture.material_id)}` : '';
    lines.push(`  architecture.add(P.createFloor({ id: 'floor', name: 'Piso', position: ${fmtVec(arch.floor.position)}, size: ${fmtVec(arch.floor.size_wd)}, thickness: ${fmt(arch.floor.thickness ?? 0.12)}, color: ${JSON.stringify(arch.floor.colors?.primary_hex || '#b8946e')}, roughness: ${fmt(arch.floor.colors?.material_hint?.roughness ?? 0.72)}${fm} }));`);
  }
  if (arch.ceiling && arch.ceiling.visible !== false) {
    const cm = arch.ceiling.colors?.texture?.material_id ? `, material: ${JSON.stringify(arch.ceiling.colors.texture.material_id)}` : '';
    lines.push(`  architecture.add(P.createCeiling({ id: 'ceiling', name: 'Teto', position: ${fmtVec([arch.ceiling.position[0], arch.ceiling.position[2]])}, y: ${fmt(arch.ceiling.y)}, size: ${fmtVec(arch.ceiling.size_wd)}, thickness: ${fmt(arch.ceiling.thickness ?? 0.12)}, color: ${JSON.stringify(arch.ceiling.colors?.primary_hex || '#f1f0ec')}, roughness: 0.92${cm} }));`);
  }
  for (const w of arch.walls || []) {
    if (w.visible === false) continue;
    const wm = w.colors?.texture?.material_id ? `, material: ${JSON.stringify(w.colors.texture.material_id)}` : '';
    const ops = w.openings?.length ? `, openings: ${JSON.stringify(w.openings.map(({ world_position, frame_color, ...rest }) => rest))}` : '';
    lines.push(`  architecture.add(P.createWall({ id: ${JSON.stringify(w.id)}, name: ${JSON.stringify(w.name || w.id)}, position: ${fmtVec(w.position)}, width: ${fmt(w.width)}, height: ${fmt(w.height)}, thickness: ${fmt(w.thickness ?? 0.14)}, rotation: ${fmtVec(w.rotation || [0, 0, 0])}, color: ${JSON.stringify(w.colors?.primary_hex || '#e2ddd4')}, roughness: ${fmt(w.colors?.material_hint?.roughness ?? 0.88)}${wm}${ops} }));`);
    (w.openings || []).forEach((op, idx) => {
      if (op.type === 'window') {
        lines.push(`  architecture.add(P.createWindow({ id: ${JSON.stringify(`${w.id}_win_${idx + 1}`)}, position: ${fmtVec(op.world_position || w.position)}, width: ${fmt(op.width)}, height: ${fmt(op.height)}, depth: ${fmt((w.thickness ?? 0.14) + 0.02)}, rotation: ${fmtVec(w.rotation || [0, 0, 0])}, frameColor: ${JSON.stringify(op.frame_color || '#262a30')} }));`);
      }
    });
  }

  lines.push('  root.add(architecture);', '', '  // ── Objetos e primitivas ────────────────────────────────────────────', "  const objects = P.createGroup({ name: 'objects' });");

  for (const o of objs) {
    const tr = o.transform;
    const c = o.colors || {};
    const rel = o.spatial_relations || {};
    const note = rel.resting_on ? `sobre ${rel.resting_on}` : (rel.on_floor ? 'no piso' : `y=${fmt(tr.position_bottom[1])}m`);
    lines.push(`  // ${o.label_pt || o.label} — ${c.primary_name_pt || ''} ${c.primary_hex || ''} · ${fmt(tr.size_whd[0])}×${fmt(tr.size_whd[1])}×${fmt(tr.size_whd[2])}m · ${note}`);

    const rot = tr.rotation_euler_rad || tr.rotation_rad || [0, 0, 0];
    const wantSub = useCompound && o.use_compound !== false && Array.isArray(o.sub_primitives) && o.sub_primitives.length > 0;
    if (wantSub) {
      const v = o.id.replace(/[^a-zA-Z0-9_]/g, '_');
      lines.push(`  const ${v} = P.createGroup({ id: ${JSON.stringify(o.id)}, name: ${JSON.stringify(o.label_pt || o.label)}, position: ${fmtVec(tr.position_bottom)}, rotation: ${fmtVec(rot)} });`);
      for (const sp of o.sub_primitives) {
        lines.push(`  ${v}.add(${callFromSpec(sp)});`);
      }
      lines.push(`  objects.add(${v});`);
    } else {
      const [w, h, d] = tr.size_whd;
      const t = o.best_primitive?.type || 'box';
      const spec = {
        type: t,
        id: o.id,
        name: o.label_pt || o.label,
        position: t === 'torus' || (t === 'cylinder' && o.placement === 'wall') ? tr.position_center : tr.position_bottom,
        anchor: t === 'torus' || (t === 'cylinder' && o.placement === 'wall') ? 'center' : 'bottom',
        rotation: rot,
        color: c.primary_hex || '#b8bec8',
        material: c.texture?.material_id,
        roughness: c.texture?.roughness ?? c.material_hint?.roughness ?? 0.72,
        metalness: c.texture?.metalness ?? c.material_hint?.metalness ?? 0.05,
      };
      if (t === 'cylinder') {
        spec.radius = Number(((w + (o.placement === 'wall' ? h : d)) * 0.25).toFixed(3));
        spec.height = o.placement === 'wall' ? d : h;
        if (o.placement === 'wall') spec.rotation = [1.571, rot[1] || 0, 0];
      } else if (t === 'sphere') {
        spec.radius = 0.5;
        spec.scale = [w, h, d];
      } else if (t === 'cone') {
        spec.radius = Number(((w + d) * 0.25).toFixed(3));
        spec.height = h;
      } else if (t === 'capsule') {
        const r = Math.min(w, d) * 0.5;
        spec.radius = Number(r.toFixed(3));
        spec.length = Number(Math.max(0.01, h - 2 * r).toFixed(3));
      } else if (t === 'torus') {
        spec.radius = Number((Math.max(w, h) * 0.42).toFixed(3));
        spec.tube = Number(Math.max(0.018, Math.min(w, h) * 0.08).toFixed(3));
      } else {
        spec.size = [w, h, d];
      }
      lines.push(`  objects.add(${callFromSpec(spec)});`);
    }
  }

  lines.push('  root.add(objects);', '', '  return root;', '}');
  return lines.join('\n');
}
