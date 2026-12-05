/**
 * Reflective surfaces: the canal water and the wet-road overlay.
 *
 * Both are custom `ShaderMaterial` planes that sample a planar reflection
 * texture the pipeline renders for them every frame (registered through
 * `PlanarReflectionTarget`). Everything below is procedural - wave normals,
 * expanding ripple rings, puddle masks and rain pockmarks are all GLSL noise,
 * so no image assets are needed.
 */
import * as THREE from 'three';
import { MAX_RIPPLES, RIPPLE_STRIDE } from '../contract';
import type { FrameContext, Layout, Pickable, Rect } from '../contract';
import { NOISE_CHUNK } from './shaders';
import { getReflectionRegistry } from './types';
import type {
  PlanarReflectionTarget,
  ReflectiveSurfaces,
  RenderHost,
  RenderPipeline,
} from './types';

const WATER_UPDATES_PER_FRAME = MAX_RIPPLES;

// ---- shared GLSL -----------------------------------------------------------

const VERTEX_SHADER = /* glsl */ `
  uniform mat4 uTextureMatrix;
  varying vec3 vWorldPos;
  varying vec4 vReflectUv;

  #include <fog_pars_vertex>

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vReflectUv = uTextureMatrix * worldPosition;
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  #define MAX_RIPPLES ${MAX_RIPPLES}

  uniform sampler2D uReflection;
  uniform float uHasReflection;
  uniform float uTime;
  uniform float uAmp;
  uniform float uNeon;
  uniform vec3 uWater;
  uniform vec3 uGlow;
  uniform int uRippleCount;
  uniform vec4 uRipples[MAX_RIPPLES];

  varying vec3 vWorldPos;
  varying vec4 vReflectUv;

  #include <fog_pars_fragment>

  ${NOISE_CHUNK}

  // Gradient of a handful of travelling swell waves (analytic, cheap).
  vec2 swellGradient(vec2 p, float t, float amp) {
    vec2 g = vec2(0.0);
    vec2 d1 = vec2(0.86, 0.51);
    vec2 d2 = vec2(-0.42, 0.91);
    vec2 d3 = vec2(0.98, -0.21);
    vec2 d4 = vec2(-0.16, -0.99);
    g += d1 * 0.45 * cos(dot(p, d1) * 0.45 + t * 0.55) * amp;
    g += d2 * 0.92 * cos(dot(p, d2) * 0.92 + t * 0.85 + 1.7) * amp * 0.75;
    g += d3 * 1.85 * cos(dot(p, d3) * 1.85 + t * 1.35 + 3.1) * amp * 0.5;
    g += d4 * 3.10 * cos(dot(p, d4) * 3.10 + t * 2.10 + 4.9) * amp * 0.3;
    // Fine chop: keeps the mirror image shimmering instead of acting like glass.
    vec2 d5 = vec2(0.62, 0.78);
    vec2 d6 = vec2(-0.78, 0.62);
    g += d5 * 6.4 * cos(dot(p, d5) * 6.1 + t * 2.60) * amp * 0.14;
    g += d6 * 5.6 * cos(dot(p, d6) * 5.3 - t * 2.20 + 1.1) * amp * 0.12;
    return g;
  }

  // Expanding rings; age grows in seconds and strength is already faded.
  vec2 rippleGradient(vec2 p, out float glow) {
    vec2 g = vec2(0.0);
    glow = 0.0;
    for (int i = 0; i < MAX_RIPPLES; i++) {
      float alive = step(float(i) + 0.5, float(uRippleCount));
      vec4 r = uRipples[i];
      vec2 delta = p - r.xy;
      float dist = length(delta) + 1e-3;
      float radius = 0.35 + r.z * 1.9;
      float width = 0.30 + r.z * 0.35;
      float x = (dist - radius) / width;
      float band = exp(-x * x);
      float decay = exp(-r.z * 0.55) * r.w * alive;
      g += (delta / dist) * band * decay * 1.2;
      glow += band * decay;
    }
    return g;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float amp = 0.010 + 0.028 * clamp(uAmp * 0.5, 0.0, 1.0);

    float ringGlow = 0.0;
    vec2 swell = swellGradient(p, uTime, amp);
    vec2 rings = rippleGradient(p, ringGlow);
    vec2 grad = swell + rings;

    vec3 normal = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float cosTheta = clamp(dot(normal, viewDir), 0.0, 1.0);

    // Schlick with F0 = 0.02 (water). The canal is looked down on at ~30 deg,
    // where the physical reflectance is only a few percent; used raw it made
    // the mirror invisible and the surface read as black asphalt. The canal is
    // the showcase of the reflections, so the curve is remapped into an
    // art-directed range: always reflective, more so towards grazing.
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);
    float weight = clamp(0.60 + 0.40 * fresnel, 0.0, 1.0) * uHasReflection;

    // Wave + ripple slope bends the mirror image, which is what makes the
    // canal read as water instead of a sheet of glass.
    vec2 uv = vReflectUv.xy / max(vReflectUv.w, 1e-4);
    float waveScale = 0.05 + 0.10 * clamp(uAmp * 0.5, 0.0, 1.0);
    // Ripple slopes bend the mirror harder than the swell does.
    uv += (swell * 3.2 + rings * 1.8) * waveScale;
    vec2 lo = vec2(0.002);
    vec2 hi = vec2(0.998);
    // The mirrored frame is compressed vertically; a small vertical smear
    // hides the sampling and softens the otherwise glassy copy.
    float smear = 0.004 + 0.010 * clamp(uAmp * 0.5, 0.0, 1.0);
    vec3 reflected = texture2D(uReflection, clamp(uv, lo, hi)).rgb * 0.55;
    reflected += texture2D(uReflection, clamp(uv + vec2(0.0, smear), lo, hi)).rgb * 0.27;
    reflected += texture2D(uReflection, clamp(uv - vec2(0.0, smear * 1.8), lo, hi)).rgb * 0.18;

    vec3 glow = uGlow * clamp(uNeon, 0.0, 2.0);
    // Mirror image is rendered without bloom, so lift it back towards the
    // brightness the main pass gives the same emitters.
    vec3 mirror = reflected * (1.05 + 0.30 * uNeon) + glow * 0.045;
    // Water body: dark, but never pure black - it carries the neon spill.
    vec3 body = uWater * 2.6 + glow * 0.05 + vec3(0.006, 0.010, 0.018);
    vec3 color = mix(body, mirror, weight);

    // Ripple crests catch the neon around the canal.
    color += glow * ringGlow * 0.55;
    color += vec3(0.30, 0.46, 0.62) * ringGlow * 0.10;
    color += vec3(0.010, 0.014, 0.022) * fresnel;

    gl_FragColor = vec4(color, 0.95);
    #include <fog_fragment>
  }
`;

const ROAD_FRAGMENT = /* glsl */ `
  uniform sampler2D uReflection;
  uniform float uHasReflection;
  uniform float uTime;
  uniform float uWetness;
  uniform float uRain;
  uniform float uNeon;
  uniform vec3 uRoad;
  uniform vec3 uGlow;
  uniform vec3 uAmbient;

  varying vec3 vWorldPos;
  varying vec4 vReflectUv;

  #include <fog_pars_fragment>

  ${NOISE_CHUNK}

  void main() {
    vec2 p = vWorldPos.xz;
    float wet = clamp(uWetness, 0.0, 1.0);

    // Broad puddle shapes plus a fine film of water. The broad term dominates:
    // high frequency noise turned the road into a flickering oil slick.
    float broad = neonFbm(p * 0.045 + vec2(uTime * 0.003, uTime * 0.0015));
    float fine = neonFbm(p * 0.30 + vec2(0.0, uTime * 0.015));
    float mask = broad * 0.88 + fine * 0.12;
    float puddle = smoothstep(0.52 - 0.30 * wet, 0.90 - 0.26 * wet, mask);

    // Rain drops pockmark the film.
    float drops = neonNoise(p * 2.3 + vec2(uTime * 0.9, -uTime * 0.7));
    drops = smoothstep(0.76, 0.99, drops) * clamp(uRain, 0.0, 1.0) * wet;

    float cover = clamp(wet * (0.36 + 0.78 * puddle) + drops * 0.22, 0.0, 1.0);

    vec2 ripple =
      (vec2(fine, neonFbm(p * 0.30 + 31.7)) - 0.5) * (0.002 + 0.006 * puddle);
    ripple += vec2(drops, -drops) * 0.003;

    // Three vertical taps fake the long neon smear a wet road shows.
    vec2 uv = vReflectUv.xy / max(vReflectUv.w, 1e-4) + ripple;
    float smear = 0.003 + 0.009 * puddle;
    vec2 lo = vec2(0.002);
    vec2 hi = vec2(0.998);
    vec3 reflected = texture2D(uReflection, clamp(uv, lo, hi)).rgb * 0.5;
    reflected += texture2D(uReflection, clamp(uv + vec2(0.0, smear), lo, hi)).rgb * 0.3;
    reflected += texture2D(uReflection, clamp(uv - vec2(0.0, smear * 1.7), lo, hi)).rgb * 0.2;

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 normal = normalize(vec3(ripple.x * 6.0, 1.0, ripple.y * 6.0));
    float cosTheta = clamp(dot(normal, viewDir), 0.0, 1.0);
    // Same Schlick remap as the canal: at the grazing angles a road is looked
    // down, the raw water Fresnel already returns a usable mirror.
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

    vec3 fake = uAmbient * 0.45 + uGlow * (0.25 + 0.35 * uNeon);
    vec3 mirrored = reflected * (1.20 + 0.45 * uNeon) + uGlow * uNeon * 0.08 + uAmbient * 0.14;
    vec3 mirror = mix(fake, mirrored, uHasReflection);

    float strength = cover * clamp(0.30 + 0.70 * fresnel, 0.0, 1.0);
    // Wet asphalt keeps its own tone; the mirror only rides on top of it.
    vec3 color = mix(uRoad * 0.9 + uAmbient * 0.05, mirror, clamp(strength * 1.45, 0.0, 1.0));
    // Light scattered by the water film; keeps a dry-looking road from being
    // the only thing the player sees when the reflected content is just sky.
    color += (uAmbient * 0.5 + uGlow * 0.35 * uNeon) * (cover * 0.22);
    color += uGlow * drops * 0.22;

    gl_FragColor = vec4(color, clamp(cover * 0.88, 0.0, 0.92));
    #include <fog_fragment>
  }
`;

// ---- helpers ---------------------------------------------------------------

function normaliseRect(rect: Rect | undefined): Rect | null {
  if (!rect) return null;
  const x0 = Math.min(rect.x0, rect.x1);
  const x1 = Math.max(rect.x0, rect.x1);
  const z0 = Math.min(rect.z0, rect.z1);
  const z1 = Math.max(rect.z0, rect.z1);
  if (![x0, x1, z0, z1].every((v) => Number.isFinite(v))) return null;
  return x1 - x0 > 0.05 && z1 - z0 > 0.05 ? { x0, x1, z0, z1 } : null;
}

/** `a \ b` as up to four rectangles (used to avoid double blending). */
function subtractRect(a: Rect, b: Rect): Rect[] {
  if (b.x1 <= a.x0 || b.x0 >= a.x1 || b.z1 <= a.z0 || b.z0 >= a.z1) return [a];
  const ix0 = Math.max(a.x0, b.x0);
  const ix1 = Math.min(a.x1, b.x1);
  const iz0 = Math.max(a.z0, b.z0);
  const iz1 = Math.min(a.z1, b.z1);
  const out: Rect[] = [];
  if (iz0 > a.z0) out.push({ x0: a.x0, x1: a.x1, z0: a.z0, z1: iz0 });
  if (iz1 < a.z1) out.push({ x0: a.x0, x1: a.x1, z0: iz1, z1: a.z1 });
  if (ix0 > a.x0) out.push({ x0: a.x0, x1: ix0, z0: iz0, z1: iz1 });
  if (ix1 < a.x1) out.push({ x0: ix1, x1: a.x1, z0: iz0, z1: iz1 });
  return out;
}

/** Non-overlapping pieces covering every input rectangle. */
function coverRects(rects: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const rect of rects) {
    let pieces: Rect[] = [rect];
    for (const taken of out) {
      const next: Rect[] = [];
      for (const piece of pieces) next.push(...subtractRect(piece, taken));
      pieces = next;
      if (pieces.length === 0) break;
    }
    for (const piece of pieces) out.push(piece);
    if (out.length > 64) break; // pathological layout guard
  }
  return out;
}

/** Flat, world-space quads facing +Y. */
function buildQuadGeometry(rects: Rect[], y: number): THREE.BufferGeometry {
  const positions = new Float32Array(Math.max(6, rects.length * 6) * 3);
  let o = 0;
  for (const r of rects) {
    const cx0 = r.x0;
    const cx1 = r.x1;
    const cz0 = r.z0;
    const cz1 = r.z1;
    // Counter-clockwise seen from +Y.
    positions[o++] = cx0; positions[o++] = y; positions[o++] = cz0;
    positions[o++] = cx1; positions[o++] = y; positions[o++] = cz1;
    positions[o++] = cx1; positions[o++] = y; positions[o++] = cz0;

    positions[o++] = cx0; positions[o++] = y; positions[o++] = cz0;
    positions[o++] = cx0; positions[o++] = y; positions[o++] = cz1;
    positions[o++] = cx1; positions[o++] = y; positions[o++] = cz1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, o), 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function fogUniforms(): Record<string, THREE.IUniform> {
  const out: Record<string, THREE.IUniform> = {};
  for (const [key, uniform] of Object.entries(THREE.UniformsLib.fog)) {
    out[key] = { value: uniform.value };
  }
  return out;
}

function placeholderTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([6, 8, 14, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

// ---- module ----------------------------------------------------------------

export function createReflectiveSurfaces(
  host: RenderHost,
  pipeline: RenderPipeline,
): ReflectiveSurfaces {
  const group = new THREE.Group();
  group.name = 'reflective-surfaces';
  host.scene.add(group);

  const emptyTexture = placeholderTexture();
  const registry = getReflectionRegistry(pipeline);

  let layout: Layout = host.layout;
  let waterY = Number.isFinite(layout?.canal?.waterY) ? layout.canal.waterY : -1.6;
  let canalRect = normaliseRect(layout?.canal);
  let roadRects: Rect[] = [];
  let wetness = 0;
  let hasWaterReflection = 0;
  let hasRoadReflection = 0;
  let lastThemeId = '';
  let lastLayoutSeed = -1;

  // ---- water ---------------------------------------------------------------
  const ripplesUniform: THREE.Vector4[] = [];
  for (let i = 0; i < WATER_UPDATES_PER_FRAME; i++) {
    ripplesUniform.push(new THREE.Vector4(0, 0, 99, 0));
  }

  const waterTextureMatrix = new THREE.Matrix4();
  const roadTextureMatrix = new THREE.Matrix4();

  const waterUniforms: Record<string, THREE.IUniform> = {
    ...fogUniforms(),
    uReflection: { value: emptyTexture },
    uTextureMatrix: { value: waterTextureMatrix },
    uHasReflection: { value: 0 },
    uTime: { value: 0 },
    uAmp: { value: 0.3 },
    uNeon: { value: 1 },
    uWater: { value: new THREE.Color('#12243d') },
    uGlow: { value: new THREE.Color('#ff3d81') },
    uRippleCount: { value: 0 },
    uRipples: { value: ripplesUniform },
  };

  const waterMaterial = new THREE.ShaderMaterial({
    name: 'neon-canal-water',
    uniforms: waterUniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.FrontSide,
  });

  const waterMesh = new THREE.Mesh(new THREE.BufferGeometry(), waterMaterial);
  waterMesh.name = 'canal-water';
  waterMesh.frustumCulled = true;
  waterMesh.renderOrder = 2;
  waterMesh.matrixAutoUpdate = false;
  group.add(waterMesh);

  // ---- wet road ------------------------------------------------------------
  const roadUniforms: Record<string, THREE.IUniform> = {
    ...fogUniforms(),
    uReflection: { value: emptyTexture },
    uTextureMatrix: { value: roadTextureMatrix },
    uHasReflection: { value: 0 },
    uTime: { value: 0 },
    uWetness: { value: 0 },
    uRain: { value: 0 },
    uNeon: { value: 1 },
    uRoad: { value: new THREE.Color('#1a1b22') },
    uGlow: { value: new THREE.Color('#ff3d81') },
    uAmbient: { value: new THREE.Color('#2a3350') },
  };

  const roadMaterial = new THREE.ShaderMaterial({
    name: 'neon-wet-road',
    uniforms: roadUniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: ROAD_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.FrontSide,
  });

  const roadMesh = new THREE.Mesh(new THREE.BufferGeometry(), roadMaterial);
  roadMesh.name = 'wet-road-overlay';
  roadMesh.renderOrder = 3;
  roadMesh.matrixAutoUpdate = false;
  roadMesh.visible = false;
  group.add(roadMesh);

  // ---- reflection targets --------------------------------------------------
  const waterTarget: PlanarReflectionTarget = {
    object: waterMesh,
    get mirrorY(): number {
      return waterY;
    },
    isActive(): boolean {
      return canalRect !== null && waterMesh.visible;
    },
    apply(texture: THREE.Texture | null, matrix: THREE.Matrix4): void {
      waterTextureMatrix.copy(matrix);
      waterUniforms.uReflection.value = texture ?? emptyTexture;
      hasWaterReflection = texture ? 1 : 0;
      waterUniforms.uHasReflection.value = hasWaterReflection;
    },
  };

  const roadTarget: PlanarReflectionTarget = {
    object: roadMesh,
    get mirrorY(): number {
      return 0;
    },
    isActive(): boolean {
      return wetness > 0.015 && roadMesh.visible;
    },
    apply(texture: THREE.Texture | null, matrix: THREE.Matrix4): void {
      roadTextureMatrix.copy(matrix);
      roadUniforms.uReflection.value = texture ?? emptyTexture;
      hasRoadReflection = texture ? 1 : 0;
      roadUniforms.uHasReflection.value = hasRoadReflection;
    },
  };

  registry?.addReflection(waterTarget);
  registry?.addReflection(roadTarget);

  // ---- geometry ------------------------------------------------------------
  function applyTheme(theme: FrameContext['theme']): void {
    if (theme.id === lastThemeId) return;
    lastThemeId = theme.id;
    (waterUniforms.uWater.value as THREE.Color).set(theme.water);
    (waterUniforms.uGlow.value as THREE.Color).set(theme.waterGlow);
    (roadUniforms.uRoad.value as THREE.Color).set(theme.road);
    (roadUniforms.uGlow.value as THREE.Color).set(theme.waterGlow);
    (roadUniforms.uAmbient.value as THREE.Color).set(theme.ambient);
  }

  function rebuildGeometry(next: Layout): void {
    layout = next;
    lastLayoutSeed = Number.isFinite(next?.seed) ? next.seed : -1;
    waterY = Number.isFinite(next?.canal?.waterY) ? next.canal.waterY : -1.6;
    canalRect = normaliseRect(next?.canal);

    const waterGeometry = canalRect ? buildQuadGeometry([canalRect], waterY) : new THREE.BufferGeometry();
    waterMesh.geometry.dispose();
    waterMesh.geometry = waterGeometry;
    waterMesh.visible = canalRect !== null;
    waterMesh.updateMatrix();
    waterMesh.updateMatrixWorld();

    const candidates: Rect[] = [];
    const main = normaliseRect(next?.road?.main);
    const cross = normaliseRect(next?.road?.cross);
    if (main) candidates.push(main);
    if (cross) candidates.push(cross);
    if (Array.isArray(next?.sidewalks)) {
      for (const sidewalk of next.sidewalks) {
        const rect = normaliseRect(sidewalk);
        if (rect) candidates.push(rect);
      }
    }
    roadRects = coverRects(candidates);

    const roadGeometry =
      roadRects.length > 0 ? buildQuadGeometry(roadRects, 0.02) : new THREE.BufferGeometry();
    roadMesh.geometry.dispose();
    roadMesh.geometry = roadGeometry;
    roadMesh.updateMatrix();
    roadMesh.updateMatrixWorld();
  }

  rebuildGeometry(host.layout);

  const pickables: Pickable[] = [{ object: waterMesh, kind: 'water', id: 0 }];

  return {
    group,
    pickables,
    update(ctx: FrameContext): void {
      applyTheme(ctx.theme);
      const env = ctx.env;
      const water = waterUniforms;
      water.uTime.value = ctx.time;
      water.uAmp.value = Number.isFinite(env.waterAmp) ? env.waterAmp : 0.3;
      water.uNeon.value = Number.isFinite(env.neonLevel) ? env.neonLevel : 1;
      water.uHasReflection.value = hasWaterReflection;

      // Ripples: [x, z, age, strength] per record, strength already faded.
      const ripples = ctx.sim.ripples;
      const count =
        ripples && Number.isFinite(ctx.sim.rippleCount)
          ? Math.min(Math.max(ctx.sim.rippleCount, 0), MAX_RIPPLES)
          : 0;
      for (let i = 0; i < count; i++) {
        const o = i * RIPPLE_STRIDE;
        ripplesUniform[i].set(ripples[o], ripples[o + 1], ripples[o + 2], ripples[o + 3]);
      }
      water.uRippleCount.value = count;

      wetness = Number.isFinite(env.wetness) ? THREE.MathUtils.clamp(env.wetness, 0, 1) : 0;
      const visible = wetness > 0.015;
      if (roadMesh.visible !== visible) roadMesh.visible = visible;
      roadUniforms.uTime.value = ctx.time;
      roadUniforms.uWetness.value = wetness;
      roadUniforms.uRain.value = Number.isFinite(env.rain) ? env.rain : 0;
      roadUniforms.uNeon.value = Number.isFinite(env.neonLevel) ? env.neonLevel : 1;
      roadUniforms.uHasReflection.value = hasRoadReflection;
    },
    rebuild(next: Layout): void {
      rebuildGeometry(next);
    },
    dispose(): void {
      registry?.removeReflection(waterTarget);
      registry?.removeReflection(roadTarget);
      group.remove(waterMesh);
      group.remove(roadMesh);
      host.scene.remove(group);
      waterMesh.geometry.dispose();
      roadMesh.geometry.dispose();
      waterMaterial.dispose();
      roadMaterial.dispose();
      emptyTexture.dispose();
    },
  };
}
