/**
 * Neon signs: dark panel + glowing tube frame + text.
 *
 * Every sign owns one canvas texture (white glyphs on black) that is used as
 * the `emissiveMap`, so the whole sign - frame and lettering - glows in the
 * theme colour. The panel itself is the pickable object of the sign.
 *
 * Per frame the sign reacts to `ctx.sim.signs` (intensity + glitch) and to
 * `env.neonLevel`.
 */
import * as THREE from 'three';
import {
  SIGN_VERTICAL,
  type FrameContext,
  type Layout,
  type Pickable,
  type Theme,
} from '../../contract';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clearGroup, radialTexture, type WorldPart } from './util';

/** Font stack with CJK support (system fonts only, no web fonts). */
const FONT_STACK =
  '"Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Heiti SC", sans-serif';

/** A sign that exists in the scene. */
interface SignEntry {
  id: number;
  /** Index of the sign inside `layout.signs` (the sim state order). */
  index: number;
  kind: number;
  style: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  baseX: number;
  baseY: number;
  baseZ: number;
  colorIndex: number;
  flicker: number;
  text: string;
  haloStart: number;
}

export interface SignsPart extends WorldPart {
  readonly group: THREE.Group;
  readonly pickables: Pickable[];
  /** Replace the lettering of one sign. */
  setSignText(id: number, text: string): void;
}

export function createSigns(): SignsPart {
  const group = new THREE.Group();
  group.name = 'static-world-signs';

  const pickables: Pickable[] = [];
  const entries: SignEntry[] = [];
  const byId = new Map<number, SignEntry>();

  const haloTexture = radialTexture(128, 2.6);
  const haloMaterial = new THREE.MeshBasicMaterial({
    map: haloTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });
  let haloMesh: THREE.Mesh | null = null;

  let theme: Theme | null = null;
  let neonColors: THREE.Color[] = [];

  function rebuild(layout: Layout): void {
    clearGroup(group);
    pickables.length = 0;
    entries.length = 0;
    byId.clear();

    const haloGeometries: THREE.BufferGeometry[] = [];
    let haloVertex = 0;

    for (const sign of layout.signs) {
      const canvas = document.createElement('canvas');
      const aspect = Math.max(0.08, sign.w / Math.max(0.2, sign.h));
      let cw = 128;
      let ch = 128;
      if (aspect >= 1) {
        cw = 512;
        ch = Math.max(48, Math.round(512 / aspect));
      } else {
        ch = 512;
        cw = Math.max(48, Math.round(512 * aspect));
      }
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;

      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x0a0a11),
        roughness: 0.45,
        metalness: 0.25,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: texture,
        emissiveIntensity: 2,
      });

      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sign.w, sign.h), material);
      mesh.name = `sign-${sign.id}`;
      mesh.position.set(sign.x, sign.y, sign.z + 0.04);
      mesh.rotation.y = sign.rotY;
      mesh.updateMatrixWorld();
      group.add(mesh);

      const entry: SignEntry = {
        id: sign.id,
        index: entries.length,
        kind: sign.kind,
        style: sign.style,
        mesh,
        material,
        texture,
        canvas,
        ctx,
        baseX: sign.x,
        baseY: sign.y,
        baseZ: sign.z,
        colorIndex: sign.colorIndex % 6,
        flicker: sign.flicker,
        text: sign.text,
        haloStart: haloVertex,
      };
      entries.push(entry);
      byId.set(sign.id, entry);
      pickables.push({ object: mesh, kind: 'sign', id: sign.id });

      // Soft glow spill on the facade behind the sign.
      const halo = new THREE.PlaneGeometry(sign.w * 2.1, sign.h * 2.4);
      halo.rotateY(sign.rotY);
      halo.translate(sign.x, sign.y, sign.z - 0.02);
      const flat = halo.index ? halo.toNonIndexed() : halo;
      const count = flat.attributes.position.count;
      const colors = new Float32Array(count * 3);
      flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      haloGeometries.push(flat);
      haloVertex += count;

      paintSign(entry, sign.kind, sign.style, sign.text);
    }

    if (haloGeometries.length > 0) {
      const merged = mergeSimple(haloGeometries);
      if (merged) {
        haloMesh = new THREE.Mesh(merged, haloMaterial);
        haloMesh.name = 'sign-glow';
        haloMesh.renderOrder = 2;
        group.add(haloMesh);
      }
    }

    if (theme) applyTheme(theme);
  }

  function applyTheme(next: Theme): void {
    theme = next;
    neonColors = next.neon.map((hex) => new THREE.Color(hex));
    for (const entry of entries) {
      const c = neonColors[entry.colorIndex % neonColors.length];
      entry.material.emissive.copy(c);
    }
  }

  function update(ctx: FrameContext): void {
    const neon = ctx.env.neonLevel;
    const sim = ctx.sim;
    const count = Math.min(sim.signCount, entries.length);
    const haloColors = haloMesh
      ? (haloMesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined)
      : undefined;
    let haloDirty = false;

    for (let i = 0; i < count; i++) {
      const entry = entries[i];
      const raw = sim.signs[entry.index * 2] ?? 1;
      const glitch = sim.signs[entry.index * 2 + 1] ?? 0;
      const intensity = Math.max(0, Math.min(2, raw));

      // Independent flicker of the sign plus the shared glitch amount.
      const n = hash01(entry.id * 13.7 + ctx.time * 7.3);
      const n2 = hash01(entry.id * 5.1 + ctx.time * 11.9 + 3.7);
      let level = intensity * (1 - entry.flicker * 0.45 * n);
      level *= 1 + glitch * (n2 - 0.5) * 1.4;
      level = Math.max(0, level);

      // The tube is dim in daylight but never fully off.
      const day = ctx.env.dayFactor;
      const base = 0.28 + 0.72 * neon;
      entry.material.emissiveIntensity = 0.35 + 2.3 * level * base * (1 - 0.55 * day);

      // Glitch: a tiny positional wobble.
      const wobble = glitch * 0.07;
      entry.mesh.position.set(
        entry.baseX + (n2 - 0.5) * wobble,
        entry.baseY + (n - 0.5) * wobble,
        entry.baseZ + 0.04,
      );

      if (haloColors) {
        const c = neonColors[entry.colorIndex % neonColors.length];
        const k = 0.12 + 0.5 * level * base * (1 - 0.6 * day);
        for (let v = 0; v < 6; v++) {
          const o = (entry.haloStart + v) * 3;
          haloColors.array[o] = c.r * k;
          haloColors.array[o + 1] = c.g * k;
          haloColors.array[o + 2] = c.b * k;
        }
        haloDirty = true;
      }
    }

    if (haloDirty && haloColors) haloColors.needsUpdate = true;
  }

  function setSignText(id: number, text: string): void {
    const entry = byId.get(id);
    if (!entry) return;
    entry.text = text;
    paintSign(entry, entry.kind, entry.style, text);
  }

  function dispose(): void {
    clearGroup(group);
    haloTexture.dispose();
    haloMaterial.dispose();
    pickables.length = 0;
    entries.length = 0;
    byId.clear();
  }

  return { group, rebuild, applyTheme, update, dispose, pickables, setSignText };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Cheap deterministic pseudo random in [0, 1). */
function hash01(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** Merge plain (non indexed) geometries that all carry a colour attribute. */
function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  return merged;
}

/** Draw the tube frame, the shape and the lettering of one sign. */
function paintSign(entry: SignEntry, kind: number, style: number, text: string): void {
  const ctx = entry.ctx;
  if (!ctx) return;
  const w = entry.canvas.width;
  const h = entry.canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  const thin = Math.min(w, h);
  const pad = Math.max(3, Math.round(thin * 0.1));

  // Neon tube frame.
  ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, Math.round(thin * 0.06));
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, ctx.lineWidth * 0.8);
  ctx.stroke();
  if (style === 1 || style === 3) {
    ctx.lineWidth = Math.max(1, Math.round(thin * 0.028));
    roundRect(ctx, pad * 2.2, pad * 2.2, w - pad * 4.4, h - pad * 4.4, ctx.lineWidth);
    ctx.stroke();
  }

  const innerX = pad * 1.9;
  const innerY = pad * 1.9;
  const innerW = w - innerX * 2;
  const innerH = h - innerY * 2;

  const glyphs = [...text.trim()];
  if (style === 2 || glyphs.length === 0) {
    drawShape(ctx, innerX, innerY, innerW, innerH, style);
    entry.texture.needsUpdate = true;
    return;
  }

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (kind === SIGN_VERTICAL) {
    const size = Math.max(8, Math.min(innerH / glyphs.length, innerW * 0.92));
    ctx.font = `700 ${Math.round(size)}px ${FONT_STACK}`;
    const step = innerH / glyphs.length;
    for (let i = 0; i < glyphs.length; i++) {
      ctx.fillText(glyphs[i], w / 2, innerY + step * (i + 0.5));
    }
  } else {
    const size = fitFont(ctx, glyphs.join(''), innerW, innerH * 0.92);
    ctx.font = `700 ${Math.round(size)}px ${FONT_STACK}`;
    if (style === 3) {
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillText(glyphs.join(''), w / 2 + size * 0.05, h / 2 + size * 0.05);
      ctx.fillStyle = '#ffffff';
    }
    ctx.fillText(glyphs.join(''), w / 2, h / 2);
  }

  entry.texture.needsUpdate = true;
}

/** Largest font size that still fits the given box. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxH: number): number {
  let size = Math.max(10, Math.round(maxH));
  ctx.font = `700 ${size}px ${FONT_STACK}`;
  let measured = ctx.measureText(text).width;
  if (measured > maxW) {
    size = Math.max(8, Math.floor((size * maxW) / measured));
  }
  return Math.min(size, maxH);
}

/** A pure shape sign (no lettering). */
function drawShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  style: number,
): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.min(w, h) * 0.36;
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.07));
  switch (style % 4) {
    case 0: {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 1: {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 2: {
      ctx.beginPath();
      ctx.moveTo(cx - r, cy + r * 0.6);
      ctx.lineTo(cx, cy - r * 0.7);
      ctx.lineTo(cx + r, cy + r * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx + r, cy);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

/** Rounded rectangle path. */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
