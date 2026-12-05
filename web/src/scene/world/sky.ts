/**
 * Sky, stars, moon, sun, fog and the scene lights.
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
const STAR_COUNT = 900;

/** Direction of the moon disc in the sky (up and behind the block). */
const MOON_DIR = new THREE.Vector3(0.36, 0.44, -0.82).normalize();
/** Direction of the sun disc (opposite-ish side, high by day). */
const SUN_DIR = new THREE.Vector3(-0.42, 0.62, 0.66).normalize();
/**
 * Direction the key light comes from. It is deliberately *not* the moon
 * direction: the block is viewed from the canal side, so a light from behind
 * the camera keeps the facades readable at night.
 */
const KEY_DIR = new THREE.Vector3(0.26, 0.5, 0.83).normalize();

export interface SkyPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createSky(scene: THREE.Scene): SkyPart {
  const group = new THREE.Group();
  group.name = 'static-world-sky';

  // --- gradient dome -------------------------------------------------------
  const domeGeometry = new THREE.SphereGeometry(DOME_RADIUS, 28, 18);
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
    const u = starRng.range(-0.15, 1);
    const phi = starRng.range(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    const radius = DOME_RADIUS * 0.92;
    starPositions[i * 3] = Math.cos(phi) * r * radius;
    starPositions[i * 3 + 1] = u * radius;
    starPositions[i * 3 + 2] = Math.sin(phi) * r * radius;
    const shade = 0.35 + 0.65 * starRng.next() ** 2;
    starColors[i * 3] = shade * 0.95;
    starColors[i * 3 + 1] = shade * 0.97;
    starColors[i * 3 + 2] = shade;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMaterial = new THREE.PointsMaterial({
    size: 2.4,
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
    transparent: true,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(7.5, 16, 10), moonMaterial);
  moon.name = 'sky-moon';
  moon.position.copy(MOON_DIR).multiplyScalar(DOME_RADIUS * 0.86);
  moon.renderOrder = -8;
  moon.frustumCulled = false;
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
  const moonGlow = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), moonGlowMaterial);
  moonGlow.name = 'sky-moon-glow';
  moonGlow.position.copy(moon.position);
  moonGlow.renderOrder = -8;
  moonGlow.frustumCulled = false;
  group.add(moonGlow);

  // --- sun (dim disc by day) ----------------------------------------------
  const sunMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffe9c4),
    fog: false,
    toneMapped: true,
    transparent: true,
    opacity: 0,
  });
  const sun = new THREE.Mesh(new THREE.SphereGeometry(11, 16, 10), sunMaterial);
  sun.name = 'sky-sun';
  sun.position.copy(SUN_DIR).multiplyScalar(DOME_RADIUS * 0.86);
  sun.renderOrder = -8;
  sun.frustumCulled = false;
  sun.visible = false;
  group.add(sun);

  // --- lights --------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x101018, 0.4);
  hemi.name = 'sky-hemi';
  group.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 0.5);
  keyLight.name = 'sky-key';
  keyLight.position.copy(KEY_DIR).multiplyScalar(170);
  keyLight.target.position.set(0, 0, -12);
  group.add(keyLight);
  group.add(keyLight.target);

  const pointLights: THREE.PointLight[] = [];
  for (let i = 0; i < MAX_POINT_LIGHTS; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 34, 2);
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
  const nightColor = new THREE.Color();
  const duskColor = new THREE.Color();
  const dayColor = new THREE.Color();
  const horizonColor = new THREE.Color();
  const glowColor = new THREE.Color();
  const tmpColor = new THREE.Color();
  const neonColors: THREE.Color[] = [];
  // Quantised state of the last dome rewrite (avoids per-frame allocations).
  let lastSky = -1;
  let lastGlow = -1;

  function applyTheme(next: Theme): void {
    theme = next;
    nightColor.set(next.sky.night);
    duskColor.set(next.sky.dusk);
    dayColor.set(next.sky.day);
    horizonColor.set(next.sky.horizon);
    glowColor.set(next.waterGlow);
    moonMaterial.color.set(next.moon);
    sunMaterial.color.set(next.sky.horizon).lerp(new THREE.Color(0xffe9c4), 0.6);
    hemi.color.set(next.ambient);
    hemi.groundColor.set(next.sky.night);
    keyLight.color.set(next.moon);
    fog.color.set(next.fog);
    neonColors.length = 0;
    for (const hex of next.neon) neonColors.push(new THREE.Color(hex));
    if (neonColors.length === 0) neonColors.push(new THREE.Color(0x00e5ff));
    for (let i = 0; i < clusters.length; i++) {
      const c = neonColors[clusters[i].colorIndex % neonColors.length];
      pointLights[i]?.color.copy(c);
    }
    lastSky = -1;
    lastGlow = -1;
  }

  function rebuild(layout: Layout): void {
    // Pick sign clusters spread over the visible part of the street.
    const visible = layout.signs.filter((s) => Math.abs(s.x) < 85 && s.kind !== 2);
    const pool = visible.length >= 4 ? visible : layout.signs;
    const sorted = [...pool].sort((a, b) => a.x - b.x || a.y - b.y);
    clusters = [];
    if (sorted.length > 0) {
      const wanted = Math.min(MAX_POINT_LIGHTS, sorted.length);
      for (let i = 0; i < wanted; i++) {
        const idx = Math.min(sorted.length - 1, Math.round((i * (sorted.length - 1)) / Math.max(1, wanted - 1)));
        const sign = sorted[idx];
        clusters.push({
          x: sign.x,
          y: Math.min(9, Math.max(3, sign.y * 0.7 + 1.2)),
          z: sign.z + 2.6,
          colorIndex: Math.abs(sign.colorIndex) % 6,
          index: Math.max(0, layout.signs.indexOf(sign)),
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
      light.position.set(cluster.x, cluster.y, cluster.z);
      const c = neonColors[cluster.colorIndex % neonColors.length];
      if (c) light.color.copy(c);
    }
    lastSky = -1;
    lastGlow = -1;
  }

  function update(ctx: FrameContext): void {
    const env = ctx.env;
    const day = Math.max(0, Math.min(1, env.dayFactor));
    const lightning = Math.max(0, Math.min(1, env.lightning));

    // --- sky gradient -------------------------------------------------------
    if (theme) horizonColor.set(theme.sky.horizon);
    mixColor(nightColor, duskColor, smoothstep(0, 0.5, day), skyColor);
    mixColor(skyColor, dayColor, smoothstep(0.42, 1, day), skyColor);
    if (lightning > 0.001) {
      tmpColor.setRGB(1, 1, 1);
      mixColor(skyColor, tmpColor, Math.min(0.8, lightning), skyColor);
    }

    // The horizon lifts towards the day sky so noon does not read as night.
    horizonColor.lerp(dayColor, Math.min(1, day * 0.85));
    horizonColor.lerp(skyColor, Math.min(1, day * 0.35));

    // Only rewrite the dome colours when they actually changed.
    const skyKey =
      ((Math.round(skyColor.r * 32) * 33 + Math.round(skyColor.g * 32)) * 33 +
        Math.round(skyColor.b * 32)) *
        32 +
      Math.round(day * 24);
    const glowKey = Math.round(lightning * 8);
    if (skyKey !== lastSky || glowKey !== lastGlow) {
      lastSky = skyKey;
      lastGlow = glowKey;
      const attr = domeGeometry.getAttribute('color') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const pos = domeGeometry.attributes.position;
      const glowStrength = (1 - day) * 0.14;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / DOME_RADIUS;
        const t = Math.min(1, Math.max(0, (y + 0.06) / 1.06));
        if (t < 0.5) {
          // Below the horizon: dark ground haze + a warm city glow band.
          const k = t / 0.5;
          tmpColor.copy(horizonColor).multiplyScalar(0.3 + 0.7 * k);
          tmpColor.lerp(skyColor, k * k);
          // City glow sits just above the horizon.
          const band = Math.max(0, 1 - Math.abs(k - 0.78) * 5.5) * glowStrength;
          tmpColor.r += glowColor.r * band * 0.55;
          tmpColor.g += glowColor.g * band * 0.55;
          tmpColor.b += glowColor.b * band * 0.55;
        } else {
          const k = (t - 0.5) / 0.5;
          const ramp = k * k * (3 - 2 * k) * 0.5 + k * 0.5;
          tmpColor.copy(horizonColor).lerp(skyColor, ramp);
          const band = Math.max(0, 1 - Math.abs(t - 0.54) * 16) * glowStrength;
          tmpColor.r += glowColor.r * band * 0.4;
          tmpColor.g += glowColor.g * band * 0.4;
          tmpColor.b += glowColor.b * band * 0.4;
        }
        arr[i * 3] = tmpColor.r;
        arr[i * 3 + 1] = tmpColor.g;
        arr[i * 3 + 2] = tmpColor.b;
      }
      attr.needsUpdate = true;
    }

    // --- stars, moon and sun ------------------------------------------------
    const clearSky = 1 - Math.min(1, env.cloud) * 0.85;
    starMaterial.opacity = Math.max(0, (1 - day) * clearSky);
    const moonFade = Math.max(0, 1 - day * 1.25) * (0.35 + 0.65 * clearSky);
    moonMaterial.opacity = moonFade;
    moon.visible = moonFade > 0.02;
    moonGlow.visible = moon.visible;
    moonGlowMaterial.opacity = 0.55 * moonFade;
    const sunFade = smoothstep(0.35, 0.9, day) * (0.4 + 0.6 * clearSky);
    sunMaterial.opacity = sunFade * 0.9;
    sun.visible = sunFade > 0.02;

    // --- fog ----------------------------------------------------------------
    if (theme) fog.color.set(theme.fog);
    else fog.color.setHex(0x101828);
    fog.color.lerp(skyColor, 0.35 * day);
    if (lightning > 0.001) fog.color.lerp(tmpColor.setRGB(1, 1, 1), lightning * 0.5);
    fog.density = 0.0019 + env.fog * 0.009 + env.rain * 0.0016 + env.snow * 0.002 + lightning * 0.002;

    // --- lights -------------------------------------------------------------
    hemi.intensity = 0.55 + 1.75 * day + lightning * 1.6;
    keyLight.intensity = 0.6 + 1.5 * day + lightning * 1.4;
    if (theme) {
      hemi.color.set(theme.ambient);
      // Daylight is neutral-ish: blend the night ambient towards the day sky.
      hemi.color.lerp(dayColor, Math.min(1, day * 0.7));
      keyLight.color.set(theme.moon);
      keyLight.color.lerp(tmpColor.setHex(0xfff1dc), Math.min(1, day * 0.85));
      if (lightning > 0.001) hemi.color.lerp(tmpColor.setRGB(1, 1, 1), Math.min(0.75, lightning));
    }

    // --- neon point lights --------------------------------------------------
    const sim = ctx.sim;
    const neonLevel = Math.max(0, Math.min(1, env.neonLevel));
    for (let i = 0; i < clusters.length && i < pointLights.length; i++) {
      const cluster = clusters[i];
      const light = pointLights[i];
      const raw = sim.signs[cluster.index * 2];
      const glitch = sim.signs[cluster.index * 2 + 1];
      const level = Number.isFinite(raw) ? Math.max(0, Math.min(2, raw)) : 1;
      const flicker = 1 - (Number.isFinite(glitch) ? glitch : 0) * 0.5 * (0.5 + 0.5 * Math.sin(ctx.time * 23 + i));
      light.intensity = Math.max(0, level * neonLevel * 26 * flicker * (0.75 + 0.25 * (1 - day)));
    }
    if (theme && pointLights.length > 0) {
      // Keep the colours in sync even when the theme changed this frame.
      for (let i = 0; i < clusters.length && i < pointLights.length; i++) {
        const c = neonColors[clusters[i].colorIndex % neonColors.length];
        if (c) pointLights[i].color.copy(c);
      }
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
    moonGlow.geometry.dispose();
    moonGlowTexture.dispose();
    moonGlowMaterial.dispose();
    sun.geometry.dispose();
    sunMaterial.dispose();
    scene.fog = null;
  }

  return { group, rebuild, applyTheme, update, dispose };
}
