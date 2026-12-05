/**
 * Weather particles: rain streaks and snow flakes.
 *
 * Both systems use one pre-allocated buffer that is rewritten in place every
 * frame (no allocation, one draw call each). Rain is drawn as camera facing
 * streaks built in the vertex shader (one instanced quad per particle),
 * snow is drawn as soft round points.
 */
import * as THREE from 'three';
import {
  MAX_RAIN,
  RAIN_ALPHA,
  RAIN_LEN,
  RAIN_STRIDE,
  RAIN_X,
  RAIN_Y,
  RAIN_Z,
  type FrameContext,
} from '../../contract';

const RAIN_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aData;
attribute vec2 aCorner;
uniform vec2 uWind;
uniform float uWidth;
varying float vAlpha;

void main() {
  vec3 dir = normalize(vec3(uWind.x, -1.0, uWind.y));
  vec3 toCam = cameraPosition - aCenter;
  float dist = length(toCam);
  vec3 view = dist > 1e-4 ? toCam / dist : vec3(0.0, 0.0, 1.0);
  vec3 side = cross(dir, view);
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
  vec3 p = aCenter + dir * (aCorner.y * aData.x) + side * (aCorner.x * uWidth);
  vAlpha = aData.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const RAIN_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;

void main() {
  gl_FragColor = vec4(uColor, vAlpha * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SNOW_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aSeed;
uniform float uSize;
uniform float uTime;
varying float vAlpha;

void main() {
  vec3 p = position;
  float s = aSeed * 6.2831853;
  p.x += sin(uTime * 1.3 + s) * 0.35;
  p.z += cos(uTime * 1.1 + s * 1.7) * 0.3;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (300.0 / max(0.001, -mv.z));
  vAlpha = aAlpha;
}
`;

const SNOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;

void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d);
  float soft = smoothstep(0.5, 0.04, r);
  if (soft <= 0.001) discard;
  gl_FragColor = vec4(uColor, soft * vAlpha * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface WeatherSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  /** Number of live rain / snow particles (debug). */
  particleCount(): number;
  dispose(): void;
}

export function createWeatherSystem(): WeatherSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-weather';

  // --- rain: one instanced quad per particle ------------------------------
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 3),
  );
  rainGeo.setIndex([0, 1, 2, 2, 1, 3]);
  rainGeo.setAttribute(
    'aCorner',
    new THREE.BufferAttribute(
      new Float32Array([1, 0.5, -1, 0.5, 1, -0.5, -1, -0.5]),
      2,
    ),
  );
  const rainCenters = new Float32Array(MAX_RAIN * 3);
  const rainData = new Float32Array(MAX_RAIN * 2);
  const rainCenterAttr = new THREE.InstancedBufferAttribute(rainCenters, 3);
  const rainDataAttr = new THREE.InstancedBufferAttribute(rainData, 2);
  rainCenterAttr.setUsage(THREE.DynamicDrawUsage);
  rainDataAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute('aCenter', rainCenterAttr);
  rainGeo.setAttribute('aData', rainDataAttr);
  rainGeo.instanceCount = 0;

  const rainMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0.6, 0.68, 0.88) },
      uOpacity: { value: 1 },
      uWidth: { value: 0.03 },
      uWind: { value: new THREE.Vector2(0, 0) },
    },
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const rainMesh = new THREE.Mesh(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 4;
  group.add(rainMesh);

  // --- snow: soft round points --------------------------------------------
  const snowPositions = new Float32Array(MAX_RAIN * 3);
  const snowAlphas = new Float32Array(MAX_RAIN);
  const snowSeeds = new Float32Array(MAX_RAIN);
  for (let i = 0; i < MAX_RAIN; i++) {
    const v = Math.sin(i * 12.9898) * 43758.5453;
    snowSeeds[i] = v - Math.floor(v);
  }
  const snowGeo = new THREE.BufferGeometry();
  const snowPosAttr = new THREE.BufferAttribute(snowPositions, 3);
  const snowAlphaAttr = new THREE.BufferAttribute(snowAlphas, 1);
  snowPosAttr.setUsage(THREE.DynamicDrawUsage);
  snowAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  snowGeo.setAttribute('position', snowPosAttr);
  snowGeo.setAttribute('aAlpha', snowAlphaAttr);
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 1));
  snowGeo.setDrawRange(0, 0);

  const snowMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0.86, 0.9, 1) },
      uOpacity: { value: 1 },
      uSize: { value: 0.14 },
      uTime: { value: 0 },
    },
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const snowMesh = new THREE.Points(snowGeo, snowMat);
  snowMesh.frustumCulled = false;
  snowMesh.renderOrder = 4;
  group.add(snowMesh);

  let particles = 0;

  function update(ctx: FrameContext): void {
    const data = ctx.sim.rain;
    const count = Math.min(ctx.sim.rainCount, MAX_RAIN);
    const snowing = ctx.env.snow > ctx.env.rain;
    const wind = ctx.env.wind;
    particles = count;
    rainMat.uniforms.uWind.value.set(wind * 0.3, wind * 0.1);
    snowMat.uniforms.uTime.value = ctx.time;

    if (snowing) {
      rainMesh.visible = false;
      snowMesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const o = i * RAIN_STRIDE;
        const p = i * 3;
        snowPositions[p] = data[o + RAIN_X];
        snowPositions[p + 1] = data[o + RAIN_Y];
        snowPositions[p + 2] = data[o + RAIN_Z];
        snowAlphas[i] = data[o + RAIN_ALPHA];
      }
      snowGeo.setDrawRange(0, count);
      snowPosAttr.needsUpdate = true;
      snowAlphaAttr.needsUpdate = true;
    } else {
      snowMesh.visible = false;
      rainMesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const o = i * RAIN_STRIDE;
        const p = i * 3;
        const d = i * 2;
        rainCenters[p] = data[o + RAIN_X];
        rainCenters[p + 1] = data[o + RAIN_Y];
        rainCenters[p + 2] = data[o + RAIN_Z];
        rainData[d] = data[o + RAIN_LEN];
        rainData[d + 1] = data[o + RAIN_ALPHA];
      }
      rainGeo.instanceCount = count;
      rainCenterAttr.needsUpdate = true;
      rainDataAttr.needsUpdate = true;
    }
  }

  function dispose(): void {
    rainGeo.dispose();
    rainMat.dispose();
    snowGeo.dispose();
    snowMat.dispose();
  }

  return { group, update, particleCount: () => particles, dispose };
}
