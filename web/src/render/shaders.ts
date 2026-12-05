/**
 * GLSL used by the render module.
 *
 * Everything is procedural: the noise functions below replace texture lookups
 * so the project stays asset free (no CDN, no binary blobs).
 */

/** Shared 2D value-noise / fbm helpers (GLSL ES 1.0). */
export const NOISE_CHUNK = /* glsl */ `
float neonHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float neonNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = neonHash21(i);
  float b = neonHash21(i + vec2(1.0, 0.0));
  float c = neonHash21(i + vec2(0.0, 1.0));
  float d = neonHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float neonFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * neonNoise(p);
    p = p * 2.03 + vec2(11.7, 5.3);
    a *= 0.5;
  }
  return v;
}
`;

/** Radial chromatic aberration, applied in linear HDR before tone mapping. */
export const ChromaticAberrationShader = {
  name: 'NeonChromaticAberration',
  uniforms: {
    tDiffuse: { value: null as unknown },
    amount: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float amount;
    varying vec2 vUv;

    void main() {
      vec2 dir = vUv - 0.5;
      float r2 = dot(dir, dir);
      // No fringing in the centre, growing towards the corners.
      vec2 offset = dir * (0.0012 + 0.0075 * r2) * amount;
      vec4 color;
      color.r = texture2D(tDiffuse, vUv + offset).r;
      color.g = texture2D(tDiffuse, vUv).g;
      color.b = texture2D(tDiffuse, vUv - offset).b;
      color.a = 1.0;
      gl_FragColor = color;
    }
  `,
};

/** Animated film grain; keeps the neon look from feeling too clean. */
export const FilmGrainShader = {
  name: 'NeonFilmGrain',
  uniforms: {
    tDiffuse: { value: null as unknown },
    time: { value: 0 },
    intensity: { value: 0.05 },
    aspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float time;
    uniform float intensity;
    uniform float aspect;
    varying vec2 vUv;

    float grainHash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      vec2 px = vUv * vec2(1280.0 * aspect, 720.0);
      float n = grainHash(px + vec2(time * 137.13, time * 71.79));
      n = n * 2.0 - 1.0;
      float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      // Grain reads best in the shadows and midtones; highlights stay clean.
      float weight = 1.0 - smoothstep(0.0, 2.5, luma);
      color.rgb += n * intensity * (0.35 + 0.65 * weight);
      gl_FragColor = clamp(color, 0.0, 32.0);
    }
  `,
};
