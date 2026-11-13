import * as THREE from 'three'
import { BENCHMARK } from '../core/view/quality'

/**
 * The start-up timing test's renderer work (the decision is `decideTier` in src/core/view/quality.ts; when it runs is
 * src/engine/qualitySettings.ts). A fixed scene of its own, drawn with the app's renderer (one WebGL context) into targets of its own, of a
 * fixed size whatever the canvas: the canvas, the user's scene and the frame counters are untouched, and everything it makes is disposed.
 *
 * What it measures, and why: every camera-view cost measured so far is fill-rate bound (depth of field's gathers and the full-screen passes:
 * the task 5 report). So a frame of the test is
 *   1. a full-screen "scene" pass with some shading arithmetic per pixel into a half-float image (alpha: a blur radius that varies over the
 *      frame, up to BENCHMARK.maxRadiusPx), standing in for the scene render;
 *   2. a full-screen gather: BENCHMARK.gatherSamples taps per pixel on a turned spiral over a disc of that radius, each a filtered read of
 *      the image and an exact read of its radius (the far gather reads colour and share per sample), into an 8-bit target;
 *   3. a one-pixel `readPixels` of the result.
 *
 * Why `readPixels` and not `gl.finish()`: WebGL's `finish` may return before the GPU is done (browsers are allowed to implement it as a
 * flush, and do), whereas reading a pixel the gather wrote must wait for the gather, which must wait for the scene pass it reads: on a
 * tile-based mobile GPU, which defers drawing until a target's tiles are needed, the read forces both passes to be drawn. The caveats: the
 * read stalls the pipeline, so CPU and GPU work are added rather than overlapped (a frame reads a little slower than a pipelined one would);
 * it adds the read's round trip (in Chrome, to its GPU process: well under a millisecond); and with coarse timers (`performance.now` is
 * rounded, by 0.1 ms to 1 ms depending on the browser) a fast frame reads as 0 or one step, which is still far under the High threshold.
 * The median of many frames, after `warmUpFrames` uncounted ones (shader compilation, first allocation), is what decides.
 */

export type BenchmarkRun = {
  /** Frame times (ms) of the counted frames. */
  samplesMs: number[]
  /** Frames left out because the app drew a frame of its own just before (its GPU work could have been counted). */
  discarded: number
  /** The uncounted warm-up frames (ms, compilation included). */
  warmUpMs: number
}

export type BenchmarkOptions = {
  /** The app's own frame count: a frame drawn between two of the test's makes the next sample unreliable, and it is left out. */
  appFrames: () => number
  /** Runs between frames, so the page stays responsive (a task each). */
  yieldToPage?: () => Promise<void>
  now?: () => number
}

const VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

/** A few lit spheres over a ground, shaded with some arithmetic per pixel; alpha: a blur radius in pixels that varies over the frame. */
const SCENE_FRAGMENT = /* glsl */ `
uniform vec2 size;
uniform float phase;
uniform float maxRadius;

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec3 colour = vec3(0.18) * (0.6 + 0.4 * uv.y);
  for (int i = 0; i < 6; i++) {
    vec2 c = vec2(0.12 + 0.15 * float(i), 0.45 + 0.2 * sin(float(i) * 1.7 + phase));
    vec2 d = (uv - c) * vec2(size.x / size.y, 1.0);
    float r2 = dot(d, d);
    if (r2 < 0.01) {
      vec3 n = normalize(vec3(d * 10.0, sqrt(max(0.0, 1.0 - r2 * 100.0))));
      vec3 l = normalize(vec3(0.4, 0.7, 0.6));
      vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
      float diffuse = max(dot(n, l), 0.0);
      float specular = pow(max(dot(n, h), 0.0), 48.0);
      colour = vec3(0.6, 0.5 + 0.08 * float(i), 0.4) * diffuse + vec3(specular) * 4.0;
    }
  }
  float radius = maxRadius * clamp(abs(uv.y - 0.45) * 2.2 + 0.1 * sin(uv.x * 9.0 + phase), 0.0, 1.0);
  gl_FragColor = vec4(colour, radius);
}
`

const GATHER_FRAGMENT = /* glsl */ `
uniform highp sampler2D image;
uniform float phase;

void main() {
  vec2 size = vec2(textureSize(image, 0));
  vec2 p = gl_FragCoord.xy;
  ivec2 ip = ivec2(p);
  float radius = texelFetch(image, ip, 0).a;
  // A spiral turned per pixel (as the gathers' samples are), its taps reaching the radius.
  float turn = fract(sin(dot(p, vec2(12.9898, 78.233)) + phase) * 43758.5453) * 6.2831853;
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float t = (float(i) + 0.5) / float(SAMPLES);
    float a = float(i) * 2.3999632 + turn;
    vec2 at = p + vec2(cos(a), sin(a)) * sqrt(t) * radius;
    ivec2 q = clamp(ivec2(at), ivec2(0), ivec2(size) - 1);
    float r = texelFetch(image, q, 0).a;
    float w = r >= length(at - p) * 0.5 ? 1.0 : 0.25;
    sum += w * texture(image, at / size);
    weight += w;
  }
  gl_FragColor = vec4(sum.rgb / max(weight, 1e-4), 1.0);
}
`

/**
 * Runs the timing test with `gl` and returns the frame times, or null when it had to be abandoned (the WebGL context was lost before or
 * during it). Leaves the renderer as it found it (render target, clearing, shadow-map flags) and frees every target, geometry and program
 * it made.
 */
export async function runQualityBenchmark(gl: THREE.WebGLRenderer, options: BenchmarkOptions): Promise<BenchmarkRun | null> {
  const context = gl.getContext()
  if (context.isContextLost()) return null
  const yieldToPage = options.yieldToPage ?? (() => new Promise<void>((r) => setTimeout(r, 0)))
  const now = options.now ?? (() => performance.now())
  const { width, height } = BENCHMARK
  const halfFloat = gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float')
  const image = new THREE.WebGLRenderTarget(width, height, {
    type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  })
  const output = new THREE.WebGLRenderTarget(width, height, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const material = (name: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number> = {}) =>
    new THREE.ShaderMaterial({ name, vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending })
  const sceneMaterial = material('quality-test-scene', SCENE_FRAGMENT, { size: { value: new THREE.Vector2(width, height) }, phase: { value: 0 }, maxRadius: { value: BENCHMARK.maxRadiusPx } })
  const gatherMaterial = material('quality-test-gather', GATHER_FRAGMENT, { image: { value: image.texture }, phase: { value: 0 } }, { SAMPLES: BENCHMARK.gatherSamples })
  const pass = (m: THREE.ShaderMaterial) => {
    const mesh = new THREE.Mesh(geometry, m)
    mesh.frustumCulled = false
    const scene = new THREE.Scene()
    scene.add(mesh)
    return scene
  }
  const scenePass = pass(sceneMaterial)
  const gatherPass = pass(gatherMaterial)
  const pixel = new Uint8Array(4)

  let lost = false
  const onLost = () => {
    lost = true
  }
  gl.domElement.addEventListener('webglcontextlost', onLost)

  /** One frame of the test, timed through the read of its result; null when the context was lost. */
  const frame = (index: number): number | null => {
    const previousTarget = gl.getRenderTarget()
    const autoClear = gl.autoClear
    // The renderer's shadow maps are drawn on request (needsUpdate): the test's renders must neither draw nor consume that request.
    const shadows = gl.shadowMap.enabled
    gl.shadowMap.enabled = false
    try {
      gl.autoClear = false
      sceneMaterial.uniforms.phase!.value = index * 0.37
      gatherMaterial.uniforms.phase!.value = index * 0.61
      const t0 = now()
      gl.setRenderTarget(image)
      gl.render(scenePass, camera)
      gl.setRenderTarget(output)
      gl.render(gatherPass, camera)
      gl.readRenderTargetPixels(output, (index * 97) % width, (index * 53) % height, 1, 1, pixel)
      const t = now() - t0
      return lost || context.isContextLost() ? null : t
    } finally {
      gl.setRenderTarget(previousTarget)
      gl.autoClear = autoClear
      gl.shadowMap.enabled = shadows
    }
  }

  try {
    const start = now()
    let warmUpMs = 0
    for (let i = 0; i < BENCHMARK.warmUpFrames; i++) {
      const t = frame(i)
      if (t === null) return null
      warmUpMs += t
      await yieldToPage()
      if (lost) return null
    }
    const samplesMs: number[] = []
    let discarded = 0
    let measured = 0
    let appFrames = options.appFrames()
    for (let i = 0; i < BENCHMARK.maxFrames && measured < BENCHMARK.budgetMs && now() - start < BENCHMARK.capMs; i++) {
      // The app drew a frame of its own since the test's last one: its GPU work may still be running, and would be counted.
      const polluted = options.appFrames() !== appFrames
      const t = frame(BENCHMARK.warmUpFrames + i)
      if (t === null) return null
      measured += t
      if (polluted) discarded++
      else samplesMs.push(t)
      appFrames = options.appFrames()
      await yieldToPage()
      if (lost) return null
    }
    return { samplesMs, discarded, warmUpMs }
  } finally {
    gl.domElement.removeEventListener('webglcontextlost', onLost)
    image.dispose()
    output.dispose()
    geometry.dispose()
    sceneMaterial.dispose()
    gatherMaterial.dispose()
  }
}
