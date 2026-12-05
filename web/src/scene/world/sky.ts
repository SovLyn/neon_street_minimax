/**
 * Sky, stars, moon, fog and the scene lights.
 *
 * The gradient dome is a vertex coloured sphere (cheap, no texture), the
 * stars are a single Points object and the neon spill of the street is
 * carried by at most eight point lights placed on sign clusters.
 */
import * as THREE from 'three';
import type { FrameContext, Layout, Theme } from '../../contract';
import { Rng, clearGroup, mixColor, radialTexture, smoothstep, type WorldPart } from './util';

/** Number of neon point lights (upper bound from the contract). */
const MAX_POINT_LIGHTS = 8;

const DOME_RADIUS = 460;
const STAR_COUNT = 700;

/** Direction of the moon (and of the night key light). */
const MOON_DIR = new THREE.Vector3(0.34, 0.42, -0.84).normalize();

export interface SkyPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createSky(scene: THREE.Scene): SkyPart {
  const group = new THREE.Group();
  group.name = 'static-world-sky';

  // --- gradient dome -------------------------------------------------------
  const domeGeometry = new THREE.SphereGeometry(DOME_RADIUS, 24, 16);
  const domeColors = new Float32Array(domeGeometry.attributes.position.count * 3);
  domeGeometry.setAttribute('color', new THREE.BufferAttribute(domeColors, 3));
  const domeMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    toneMapped: true,
  });
  const dome = new THREE.Mesh(domeGeometry, domeMaterial);
  dome.name = 'sky-dome';
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  group.add(dome);

  // --- stars ---------------------------------------------------------------
  const starRng = new Rng(0x5eed5);
  const starPositions = new Float32Array(STAR_COUNT * 3);
  const starColors = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    const u = starRng.range(-1, 1);
    const phi = starRng.range(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    const radius = DOME_RADIUS * 0.93;
    starPositions[i * 3] = Math.cos(phi) * r * radius;
    starPositions[i * 3 + 1] = u * radius;
    starPositions[i * 3 + 2] = Math.sin(phi) * r * radius;
    const shade = 0.55 + 0.45 * starRng.next();
    starColors[i * 3] = shade;
    starColors[i * 3 + 1] = shade;
    starColors[i * 3 + 2] = shade * 1.05;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMaterial = new THREE.PointsMaterial({
    size: 1.9,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
  const stars = new THREE.Points(starGeometry, starMaterial);
  stars.name = 'sky-stars';
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  group.add(stars);

  // --- moon ----------------------------------------------------------------
  const moonMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffffff),
    fog: false,
    toneMapped: true,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(7, 12, 8), moonMaterial);
  moon.name = 'sky-moon';
  moon.position.copy(MOON_DIR).multiplyScalar(DOME_RADIUS * 0.88);
  moon.renderOrder = -8;
  group.add(moon);

  const moonGlowTexture = radialTexture(128, 2.4);
  const moonGlowMaterial = new THREE.MeshBasicMaterial({
    map: moonGlowTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
  const moonGlow = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), moonGlowMaterial);
  moonGlow.name = 'sky-moon-glow';
  moonGlow.position.copy(moon.position);
  moonGlow.renderOrder = -8;
  group.add(moonGlow);

  // --- lights --------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x101018, 0.4);
  hemi.name = 'sky-hemi';
  group.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 0.5);
  keyLight.name = 'sky-key';
  keyLight.position.copy(MOON_DIR).multiplyScalar(160);
  keyLight.target.position.set(0, 0, -12);
  group.add(keyLight);
  group.add(keyLight.target);

  const pointLights: THREE.PointLight[] = [];
  for (let i = 0; i < MAX_POINT_LIGHTS; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 30, 2);
    light.name = `neon-light-${i}`;
    light.visible = false;
    group.add(light);
    pointLights.push(light);
  }

  // Sign clusters that carry the neon point lights.
  let clusters: { x: number; y: number; z: number; colorIndex: number; index: number }[] = [];

  const fog = new THREE.FogExp2(0x101828, 0.002);
  scene.fog = fog;

  let theme: Theme | null = null;
  const skyColor = new THREE.Color();
  const duskColor = new THREE.Color();
  const dayColor = new THREE.Color();
  const horizonColor = new THREE.Color();
  const nightColor = new THREE.Color();
  const tmpColor = new THREE.Color();
  const neonColors: THREE.Color[] = [];
  let lastSkyKey = '';

  function applyTheme(next: Theme): void {
    theme = next;
    nightColor.set(next.sky.night);
    duskColor.set(next.sky.dusk);
    dayColor.set(next.sky.day);
    horizonColor.set(next.sky.horizon);
    moonMaterial.color.set(next.moon);
    hemi.color.set(next.ambient);
    hemi.groundColor.set(next.sky.night);
    keyLight.color.set(next.moon);
    fog.color.set(next.fog);
    neonColors.length = 0;
    for (const hex of next.neon) neonColors.push(new THREE.Color(hex));
    for (let i = 0; i < clusters.length; i++) {
      const c = neonColors[clusters[i].colorIndex % neonColors.length];
      pointLights[i]?.color.copy(c);
    }
    lastSkyKey = '';
  }

  function rebuild(layout: Layout): void {
    // Pick the sign clusters that spread over the whole street.
    const signs = [...layout.signs].sort((a, b) => a.x - b.x);
    clusters = [];
    if (signs.length > 0) {
      const wanted = Math.min(MAX_POINT_LIGHTS, signs.length);
      for (let i = 0; i < wanted; i++) {
        const idx = Math.min(signs.length - 1, Math.round((i * (signs.length - 1)) / Math.max(1, wanted - 1)));
        const sign = signs[idx];
        clusters.push({
          x: sign.x,
          y: sign.y,
          z: sign.z,
          colorIndex: sign.colorIndex % 6,
          index: layout.signs.indexOf(sign),
        });
      }
    }
    for (let i = 0; i < pointLights.length; i++) {
      const light = pointLights[i];
      const cluster = clusters[i];
      if (!cluster) {
        light.visible = false;
        light.intensity = 0;
        continue;
      }
      light.visible = true;
      light.position.set(cluster.x, cluster.y, cluster.z + 1.4);
      const c = neonColors[cluster.colorIndex % neonColors.length];
      if (c) light.color.copy(c);
    }
    lastSkyKey = '';
  }

  function update(ctx: FrameContext): void {
    const env = ctx.env;
    const day = env.dayFactor;
    const lightning = env.lightning;

    // --- sky gradient -------------------------------------------------------
    mixColor(nightColor, duskColor, smoothstep(0, 0.5, day), skyColor);
    mixColor(skyColor, dayColor, smoothstep(0.45, 1, day), skyColor);
    if (lightning > 0.001) {
      tmpColor.setRGB(1, 1, 1);
      mixColor(skyColor, tmpColor, Math.min(0.85, lightning), skyColor);
    }

    // Only rewrite the dome colours when they actually changed.
    const skyKey = `${Math.round(skyColor.r * 40)}|${Math.round(skyColor.g * 40)}|${Math.round(skyColor.b * 40)}|${Math.round(horizonColor.r * 40)}`;
    if (skyKey !== lastSkyKey) {
      lastSkyKey = skyKey;
      const attr = domeGeometry.getAttribute('color') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const pos = domeGeometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / DOME_RADIUS;
        const t = Math.min(1, Math.max(0, (y + 0.08) / 1.08));
        if (t < 0.5) {
          // Below the horizon: fade into a dark haze.
          const k = t / 0.5;
          tmpColor.copy(horizonColor).multiplyScalar(0.35 + 0.65 * k);
          tmpColor.lerp(skyColor, k * k);
        } else {
          const k = (t - 0.5) / 0.5;
          tmpColor.copy(horizonColor).lerp(skyColor, k * k * (3 - 2 * k) * 0.5 + k * 0.5);
        }
        arr[i * 3] = tmpColor.r;
        arr[i * 3 + 1] = tmpColor.g;
        arr[i * 3 + 2] = tmpColor.b;
      }
      attr.needsUpdate = true;
    }

    // --- stars & moon -------------------------------------------------------
    starMaterial.opacity = Math.max(0, (1 - day) * (1 - env.cloud * 0.85));
    const moonFade = 1 - day * 0.9;
    moonMaterial.opacity = moonFade;
    moonMaterial.transparent = moonFade < 0.99;
    moon.visible = moonFade > 0.02;
    moonGlow.visible = moon.visible;
    moonGlowMaterial.opacity = 0.5 * moonFade;

    // --- fog ----------------------------------------------------------------
    fog.color.set(theme ? theme.fog : 0x101828);
    fog.color.lerp(skyColor, 0.35 * day);
    fog.density = 0.0016 + env.fog * 0.0075 + env.rain * 0.0012 + lightning * 0.002;

    // --- lights -------------------------------------------------------------
    const ambient = 0.22 + 1.05 * day + lightning * 1.8;
    hemi.intensity = ambient;
    keyLight.intensity = 0.15 + 0.85 * (1 - day) + lightning * 1.2;
    hemi.color.set(theme ? theme.ambient : 0xffffff);
    if (lightning > 0.001) {
      hemi.color.lerp(tmpColor.setRGB(1, 1, 1), Math.min(0.7, lightning));
    }

    // --- neon point lights --------------------------------------------------
    const sim = ctx.sim;
    for (let i = 0; i < clusters.length && i < pointLights.length; i++) {
      const cluster = clusters[i];
      const light = pointLights[i];
      const raw = sim.signs[cluster.index * 2] ?? 1;
      const glitch = sim.signs[cluster.index * 2 + 1] ?? 0;
      const level = Math.max(0, Math.min(2, raw));
      const flicker = 1 - glitch * 0.5 * ((Math.sin(ctx.time * 23 + i) + 1) / 2);
      light.intensity = Math.max(0, level * env.neonLevel * 9 * flicker);
    }
  }

  function dispose(): void {
    clearGroup(group);
    domeGeometry.dispose();
    domeMaterial.dispose();
    starGeometry.dispose();
    starMaterial.dispose();
    moon.geometry.dispose();
    moonMaterial.dispose();
    moonGlowTexture.dispose();
    moonGlowMaterial.dispose();
    moonGlow.geometry.dispose();
    scene.fog = null;
  }

  return { group, rebuild, applyTheme, update, dispose };
}
