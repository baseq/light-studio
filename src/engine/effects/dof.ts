import * as THREE from 'three'
import { largestBlurCirclePx, maxBlurDiameterPx, type DofLens } from '../../core/optics/depthOfField'
import type { DofQuality } from '../quality'
import {
  COC_FRAGMENT,
  COMPOSITE_FRAGMENT,
  DILATE_FRAGMENT,
  FAR_FRAGMENT,
  FULLSCREEN_VERTEX,
  GATE_FRAGMENT,
  GATED_VERTEX,
  KEEP_FRAGMENT,
  MAX_DILATE,
  NEAR_FRAGMENT,
  PREFILTER_FRAGMENT,
  PREFILTER_LEVELS,
  PROBE_BLUR_FRAGMENT,
  PROBE_COPY_FRAGMENT,
  TILE,
  TILE_FRAGMENT,
} from './dofShaders'

/**
 * Depth of field of the camera view: thin-lens blur circles from the depth buffer, and a two-layer gather (in front of focus; at and behind
 * focus) composited premultiplied. It works on the camera view's linear image (scene-linear, premultiplied by coverage, alpha = coverage)
 * and returns another image of the same kind, which the present pass draws instead.
 *
 *   image (MSAA resolved) + its resolved depth --blit--> depth texture; the image is kept sanitised (finite) for the later passes
 *   depth --coc--> signed blur-circle diameter per pixel (px)
 *   coc, image --tiles--> largest near radius and coverage per 16 px tile --dilate--> per tile, the largest that can reach it
 *   image, coc --prefilter--> far-layer sources averaged over blocks of 2, 4, 8 and 16 px (only those blurred at least that much)
 *   image, coc, tiles --near gather--> near layer (premultiplied; alpha = how much of the pixel it covers)
 *   image, coc, prefiltered levels --far gather--> far layer (in focus and behind; normalised)
 *   composite: near + (1 - near.a) * far, with in-focus pixels taken from the full-resolution image
 *
 * Depth: the scene render's own depth (all materials as drawn: cut-outs leave holes, transparent surfaces that write depth have it), resolved
 * from the multisampled buffer by three.js and copied into a 24-bit depth texture only while depth of field runs. A resolved depth is one
 * sample where the colour is the average of four; the blur-circle pass takes the nearest depth around each pixel so a silhouette's mixed
 * pixels belong to the nearer object (see dofShaders.ts).
 *
 * Nothing is allocated per frame. The targets are made on first use, sized with the gate, remade only when that size (or the gather
 * resolution) changes, kept while depth of field is off (toggling does not churn GPU memory), and freed by `dispose`.
 *
 * When neither the depth nor the image changed since the last run (with the same settings), every pass would compute what it
 * did then, so when nothing changed anywhere no pass after the test draws a fragment (see GATED_VERTEX): orbiting the editor view in split
 * redraws the camera view without running depth of field again.
 */

export type DofPlan = {
  /** Whether the passes run this frame. */
  run: boolean
  /** Why not, when they do not. */
  reason: 'off' | 'unavailable' | 'no-content' | 'under-a-pixel' | null
  /** The largest blur circle anything in view can have (px, from the nearest content and infinity). */
  largestPx: number
  /** The most a blur circle is drawn (px). */
  maxDiameterPx: number
  /** Some blur circle in view may be larger than drawn. */
  limited: boolean
}

/**
 * Whether depth of field runs this frame, decided on the CPU from the lens and the nearest content in view (no pixel is read). The blur
 * circle grows monotonically away from the focus on either side, so nothing in view can be blurred more than at the nearest content or at
 * infinity (the sky, and empty space, are at infinity): when that is under one pixel, nothing would change and nothing runs. Writes into
 * `out` when given (reused every frame).
 */
export type DofPlanInput = { enabled: boolean; available: boolean; lens: DofLens; nearestM: number; imageWidthPx: number; maxFraction: number }

export function planDepthOfField(input: DofPlanInput, out: DofPlan = { run: false, reason: null, largestPx: 0, maxDiameterPx: 0, limited: false }): DofPlan {
  out.maxDiameterPx = maxBlurDiameterPx(input.imageWidthPx, input.maxFraction)
  const nearest = Number.isFinite(input.nearestM) ? input.nearestM : Infinity
  out.largestPx = largestBlurCirclePx(input.lens, nearest, input.imageWidthPx)
  out.reason = !input.available ? 'unavailable' : !input.enabled ? 'off' : !(out.largestPx >= 1) ? 'under-a-pixel' : null
  out.run = out.reason === null
  out.limited = out.run && out.largestPx > out.maxDiameterPx
  return out
}

/** What one run needs besides the image. */
export type DofRun = {
  lens: DofLens
  near: number
  far: number
  maxDiameterPx: number
  /** The largest radius any gather in this frame can sample (px): half the largest blur circle in view (at most the maximum) plus half a pixel. */
  largestReachPx: number
  quality: Readonly<DofQuality>
}

export type DepthOfField = {
  /** Runs every pass on `image` (whose resolved depth is read) and returns the blurred image; the renderer's target is null afterwards. */
  apply(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, run: DofRun): THREE.Texture
  /** Passes drawn by the last `apply` (0 before any). */
  readonly passes: number
  /** Render targets currently held. */
  targets(): number
  /** For the browser tests: the last blur-circle pass's value (px, signed) at a full-resolution pixel counted from the top left; null when none ran. */
  blurCircleAt(gl: THREE.WebGLRenderer, x: number, y: number): number | null
  /** For the browser tests: `blurCirclePx` of the GLSL, for one object distance (Infinity allowed). */
  probeBlurCircle(gl: THREE.WebGLRenderer, lens: DofLens, objectM: number, imageWidthPx: number, maxDiameterPx: number): number
  /** For the browser tests: RGBA float pixels of `texture`'s rectangle (counted from the top left of an image `height` tall), rows from the top. */
  readTexture(gl: THREE.WebGLRenderer, texture: THREE.Texture, height: number, x: number, y: number, width: number, rows: number): Float32Array
  dispose(): void
}

/** A full-screen pass: a triangle covering the viewport with its own material. */
type Pass = { scene: THREE.Scene; mesh: THREE.Mesh }

function fullScreenTriangle(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  return g
}

function shader(name: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number> = {}, vertexShader = FULLSCREEN_VERTEX): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending })
}

/** A pass that runs only when something changed since the last run (see GATED_VERTEX). */
function gated(name: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number> = {}): THREE.ShaderMaterial {
  return shader(name, fragmentShader, { ...uniforms, gate: { value: null } }, defines, GATED_VERTEX)
}

function lensUniforms(): Record<string, THREE.IUniform> {
  return { focalLengthMm: { value: 50 }, fNumber: { value: 2.8 }, focusM: { value: 3 }, sensorWidthMm: { value: 36 }, imageWidthPx: { value: 1 }, maxDiameterPx: { value: 8 } }
}

function setLens(u: Record<string, THREE.IUniform>, lens: DofLens, imageWidthPx: number, maxDiameterPx: number): void {
  u.focalLengthMm!.value = lens.focalLength
  u.fNumber!.value = lens.fNumber
  u.focusM!.value = lens.focusDistance
  u.sensorWidthMm!.value = lens.sensorWidth
  u.imageWidthPx!.value = imageWidthPx
  u.maxDiameterPx!.value = maxDiameterPx
}

/** The far gather's uniform names of each prefiltered level. */
const LEVEL_COLOUR = Array.from({ length: PREFILTER_LEVELS }, (_, i) => `colour${i + 1}`)
const LEVEL_COC = Array.from({ length: PREFILTER_LEVELS }, (_, i) => `coc${i + 1}`)

function setPrefilterInputs(p: Pass, below: { colour: THREE.WebGLRenderTarget; coc: THREE.WebGLRenderTarget } | null, image: THREE.Texture, coc: THREE.Texture, index: number): void {
  const u = (p.mesh.material as THREE.ShaderMaterial).uniforms
  u.colourBelow!.value = below ? below.colour.texture : image
  u.cocBelow!.value = below ? below.coc.texture : coc
  u.fromFull!.value = below ? 0 : 1
  u.block!.value = 2 ** (index + 1)
}

function setGatherInputs(p: Pass, image: THREE.Texture, coc: THREE.Texture, scale: number): void {
  const u = (p.mesh.material as THREE.ShaderMaterial).uniforms
  u.image!.value = image
  u.coc!.value = coc
  u.scale!.value = scale
}

/** What a run's results depend on besides its inputs (depth and image): a change of any of these recomputes everything. */
const SETTINGS = 10
function writeSettings(out: Float64Array, run: DofRun, width: number): void {
  out[0] = run.lens.focalLength
  out[1] = run.lens.fNumber
  out[2] = run.lens.focusDistance
  out[3] = run.lens.sensorWidth
  out[4] = width
  out[5] = run.maxDiameterPx
  out[6] = run.near
  out[7] = run.far
  out[8] = run.quality.samples
  out[9] = run.quality.halfResolution ? 1 : 0
}
const scratchSettings = new Float64Array(SETTINGS)
function sameSettings(kept: Float64Array, run: DofRun, width: number): boolean {
  writeSettings(scratchSettings, run, width)
  for (let i = 0; i < SETTINGS; i++) if (scratchSettings[i] !== kept[i]) return false
  return true
}
function keepSettings(kept: Float64Array, run: DofRun, width: number): void {
  writeSettings(kept, run, width)
}

/** Internal three.js state the depth copy reads: the framebuffer a render target draws into (after a multisample resolve, the resolved one). */
type TargetProperties = { __webglFramebuffer?: WebGLFramebuffer }

export function createDepthOfField(gl: THREE.WebGLRenderer): DepthOfField {
  const geometry = fullScreenTriangle()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const ext = gl.extensions
  // A one-channel float target needs EXT_color_buffer_float; with only half-float rendering, a four-channel one.
  const scalarFormat = ext.has('EXT_color_buffer_float') ? THREE.RedFormat : THREE.RGBAFormat

  const pass = (material: THREE.ShaderMaterial): Pass => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    const scene = new THREE.Scene()
    scene.add(mesh)
    return { scene, mesh }
  }

  const coc = pass(gated('dof-coc', COC_FRAGMENT, { depthTexture: { value: null }, near: { value: 0.05 }, far: { value: 500 }, ...lensUniforms() }))
  const tile = pass(
    shader('dof-tiles', TILE_FRAGMENT, { depthNow: { value: null }, depthBefore: { value: null }, image: { value: null }, imageBefore: { value: null }, history: { value: 0 }, tile: { value: TILE }, near: { value: 0.05 }, far: { value: 500 }, ...lensUniforms() }),
  )
  const keep = pass(gated('dof-keep', KEEP_FRAGMENT, { image: { value: null } }))
  const gate = pass(shader('dof-gate', GATE_FRAGMENT, { tiles: { value: null } }))
  const dilate = pass(shader('dof-dilate', DILATE_FRAGMENT, { tiles: { value: null }, reach: { value: 1 } }))
  const prefilterColour = pass(gated('dof-prefilter-colour', PREFILTER_FRAGMENT, { colourBelow: { value: null }, cocBelow: { value: null }, fromFull: { value: 1 }, block: { value: 2 } }, { COLOUR: 1 }))
  const prefilterCoc = pass(gated('dof-prefilter-coc', PREFILTER_FRAGMENT, { colourBelow: { value: null }, cocBelow: { value: null }, fromFull: { value: 1 }, block: { value: 2 } }))
  const composite = pass(gated('dof-composite', COMPOSITE_FRAGMENT, { image: { value: null }, coc: { value: null }, nearLayer: { value: null }, farLayer: { value: null } }))
  // One gather program per sample count, made when that count is first used (the loop bound is a compile-time constant).
  const gathers = new Map<number, { near: Pass; far: Pass }>()
  const gather = (samples: number) => {
    let g = gathers.get(samples)
    if (!g) {
      const common = () => ({ image: { value: null }, coc: { value: null }, scale: { value: 1 } })
      g = {
        near: pass(gated(`dof-near-${samples}`, NEAR_FRAGMENT, { ...common(), nearTiles: { value: null } }, { SAMPLES: samples })),
        far: pass(
          gated(
            `dof-far-${samples}`,
            FAR_FRAGMENT,
            { ...common(), nearTiles: { value: null }, colour1: { value: null }, coc1: { value: null }, colour2: { value: null }, coc2: { value: null }, colour3: { value: null }, coc3: { value: null }, colour4: { value: null }, coc4: { value: null } },
            { SAMPLES: samples },
          ),
        ),
      }
      gathers.set(samples, g)
    }
    return g
  }

  type Targets = {
    width: number
    height: number
    half: boolean
    /** The image's depth, this run's and the last run's, alternating (`current` is this run's). */
    depth: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
    current: 0 | 1
    /** Whether the targets hold the last run's results, and the settings they were computed with. */
    history: boolean
    settings: Float64Array
    /** The last run's image (sanitised), to find what changed. */
    before: THREE.WebGLRenderTarget
    coc: THREE.WebGLRenderTarget
    tiles: THREE.WebGLRenderTarget
    dilated: THREE.WebGLRenderTarget
    near: THREE.WebGLRenderTarget
    far: THREE.WebGLRenderTarget
    /** One texel: whether anything changed since the last run. */
    gate: THREE.WebGLRenderTarget
    out: THREE.WebGLRenderTarget
    /** The prefiltered far sources, level 1 (2 px blocks) first: colour, and (blur circle, share, centroid). */
    levels: { colour: THREE.WebGLRenderTarget; coc: THREE.WebGLRenderTarget }[]
  }
  let t: Targets | null = null
  let ran = false
  let passes = 0

  const scalar = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: scalarFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false })
  const tileTarget = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false })
  const colour = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })

  const freeTargets = () => {
    if (!t) return
    for (const r of [...t.depth, t.near, t.far, t.gate, t.before, t.coc, t.tiles, t.dilated, t.out]) r.dispose()
    for (const l of t.levels) {
      l.colour.dispose()
      l.coc.dispose()
    }
    for (const d of t.depth) d.depthTexture?.dispose()
    t = null
    ran = false
  }

  const targetsFor = (width: number, height: number, half: boolean): Targets => {
    if (t && t.width === width && t.height === height && t.half === half) return t
    freeTargets()
    const gw = half ? Math.ceil(width / 2) : width
    const gh = half ? Math.ceil(height / 2) : height
    const tw = Math.ceil(width / TILE)
    const th = Math.ceil(height / TILE)
    // Same depth format as the image's (24-bit, no stencil), so the resolved depth can be copied straight in. The colour is unused.
    const depthTarget = () => {
      const d = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.UnsignedByteType,
        format: THREE.RedFormat,
        depthBuffer: true,
        depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
        generateMipmaps: false,
      })
      d.depthTexture!.minFilter = THREE.NearestFilter
      d.depthTexture!.magFilter = THREE.NearestFilter
      return d
    }
    t = {
      width,
      height,
      half,
      depth: [depthTarget(), depthTarget()],
      current: 0,
      history: false,
      settings: new Float64Array(SETTINGS),
      before: colour(width, height),
      coc: scalar(width, height),
      // Three channels (near radius, coverage, changed): four-channel half float, renderable wherever the image is.
      tiles: tileTarget(tw, th),
      dilated: tileTarget(tw, th),
      near: colour(gw, gh),
      far: colour(gw, gh),
      gate: tileTarget(1, 1),
      out: colour(width, height),
      levels: [],
    }
    for (let level = 1; level <= PREFILTER_LEVELS; level++) {
      const w = Math.max(1, Math.ceil(width / 2 ** level))
      const h = Math.max(1, Math.ceil(height / 2 ** level))
      const nearest = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }
      t.levels.push({ colour: new THREE.WebGLRenderTarget(w, h, nearest), coc: new THREE.WebGLRenderTarget(w, h, nearest) })
    }
    return t
  }

  const draw = (p: Pass, target: THREE.WebGLRenderTarget) => {
    gl.setRenderTarget(target)
    gl.render(p.scene, camera)
    passes++
  }

  /** Copies the image's resolved depth into the depth texture (a framebuffer blit; the scissor test is off on a render target). */
  const copyDepth = (image: THREE.WebGLRenderTarget, into: THREE.WebGLRenderTarget) => {
    gl.setRenderTarget(into) // makes sure its framebuffer exists, and binds it
    const context = gl.getContext() as WebGL2RenderingContext
    const from = (gl.properties.get(image) as TargetProperties).__webglFramebuffer
    const to = (gl.properties.get(into) as TargetProperties).__webglFramebuffer
    if (!from || !to) throw new Error('depth of field: a render target has no framebuffer')
    gl.state.bindFramebuffer(context.READ_FRAMEBUFFER, from)
    gl.state.bindFramebuffer(context.DRAW_FRAMEBUFFER, to)
    context.blitFramebuffer(0, 0, image.width, image.height, 0, 0, into.width, into.height, context.DEPTH_BUFFER_BIT, context.NEAREST)
    gl.state.bindFramebuffer(context.READ_FRAMEBUFFER, null)
    passes++
  }

  const gatedPasses = [coc, keep, prefilterColour, prefilterCoc, composite]

  // Test probes: one float pixel target, and a reusable material each.
  let probeTarget: THREE.WebGLRenderTarget | null = null
  const probeBlur = pass(shader('dof-probe-blur', PROBE_BLUR_FRAGMENT, { objectM: { value: 1 }, ...lensUniforms() }))
  const probeCopy = pass(shader('dof-probe-copy', PROBE_COPY_FRAGMENT, { source: { value: null }, origin: { value: new THREE.Vector2() } }))
  const readPixels = (p: Pass, width: number, height: number): Float32Array => {
    const previous = gl.getRenderTarget()
    const target = probeTarget && probeTarget.width === width && probeTarget.height === height ? probeTarget : new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false })
    if (target !== probeTarget) {
      probeTarget?.dispose()
      probeTarget = target
    }
    const out = new Float32Array(width * height * 4)
    try {
      gl.setRenderTarget(target)
      gl.render(p.scene, camera)
      gl.readRenderTargetPixels(target, 0, 0, width, height, out)
    } finally {
      gl.setRenderTarget(previous)
    }
    return out
  }

  return {
    apply(renderer, image, run) {
      passes = 0
      const { width, height } = image
      const targets = targetsFor(width, height, run.quality.halfResolution)
      // This run's depth goes into the other depth target; the last run's stays readable for the comparison.
      const last = targets.current
      const now = last === 0 ? 1 : 0
      targets.current = now
      const history = targets.history && sameSettings(targets.settings, run, width)
      // Passes keep their last values where nothing changed (they discard there): nothing may clear a target, and until this run ends its
      // targets are only partly written.
      targets.history = false
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      try {
        copyDepth(image, targets.depth[now])
        // Which tiles changed (and the near radius and coverage), then dilated: every later pass reads it.
        const tu = (tile.mesh.material as THREE.ShaderMaterial).uniforms
        tu.depthNow!.value = targets.depth[now].depthTexture
        tu.depthBefore!.value = targets.depth[last].depthTexture
        tu.image!.value = image.texture
        tu.imageBefore!.value = targets.before.texture
        tu.history!.value = history ? 1 : 0
        tu.near!.value = run.near
        tu.far!.value = run.far
        setLens(tu, run.lens, width, run.maxDiameterPx)
        draw(tile, targets.tiles)
        const du = (dilate.mesh.material as THREE.ShaderMaterial).uniforms
        du.tiles!.value = targets.tiles.texture
        // Tiles within the largest radius plus the half pixel the gathers sample beyond it, and the blur-circle pass's one pixel.
        du.reach!.value = Math.min(MAX_DILATE, Math.ceil((run.maxDiameterPx / 2 + 1) / TILE))
        draw(dilate, targets.dilated)
        ;(gate.mesh.material as THREE.ShaderMaterial).uniforms.tiles!.value = targets.tiles.texture
        draw(gate, targets.gate)
        for (let i = 0; i < gatedPasses.length; i++) (gatedPasses[i]!.mesh.material as THREE.ShaderMaterial).uniforms.gate!.value = targets.gate.texture
        // This run's image, sanitised (the tile pass has compared it with the last run's copy): every later pass reads it.
        ;(keep.mesh.material as THREE.ShaderMaterial).uniforms.image!.value = image.texture
        draw(keep, targets.before)
        const clean = targets.before.texture

        const cu = (coc.mesh.material as THREE.ShaderMaterial).uniforms
        cu.depthTexture!.value = targets.depth[now].depthTexture
        cu.near!.value = run.near
        cu.far!.value = run.far
        setLens(cu, run.lens, width, run.maxDiameterPx)
        draw(coc, targets.coc)

        // The prefiltered far sources, each level from the one below; only when some pixel's samples can be more than 2 px apart (for n
        // samples, beyond a radius of sqrt(4 n / pi): see samplesFor and the far gather's level choice), else no pixel reads them.
        const prefilter = run.largestReachPx > Math.sqrt((4 * run.quality.samples) / Math.PI)
        for (let i = 0; prefilter && i < targets.levels.length; i++) {
          const level = targets.levels[i]!
          const below = i === 0 ? null : targets.levels[i - 1]!
          setPrefilterInputs(prefilterColour, below, clean, targets.coc.texture, i)
          setPrefilterInputs(prefilterCoc, below, clean, targets.coc.texture, i)
          draw(prefilterColour, level.colour)
          draw(prefilterCoc, level.coc)
        }

        const g = gather(run.quality.samples)
        ;(g.near.mesh.material as THREE.ShaderMaterial).uniforms.gate!.value = targets.gate.texture
        ;(g.far.mesh.material as THREE.ShaderMaterial).uniforms.gate!.value = targets.gate.texture
        const scale = run.quality.halfResolution ? 2 : 1
        setGatherInputs(g.near, clean, targets.coc.texture, scale)
        setGatherInputs(g.far, clean, targets.coc.texture, scale)
        ;(g.near.mesh.material as THREE.ShaderMaterial).uniforms.nearTiles!.value = targets.dilated.texture
        ;(g.far.mesh.material as THREE.ShaderMaterial).uniforms.nearTiles!.value = targets.dilated.texture
        const fu = (g.far.mesh.material as THREE.ShaderMaterial).uniforms
        for (let i = 0; i < PREFILTER_LEVELS; i++) {
          fu[LEVEL_COLOUR[i]!]!.value = targets.levels[i]!.colour.texture
          fu[LEVEL_COC[i]!]!.value = targets.levels[i]!.coc.texture
        }
        draw(g.near, targets.near)
        draw(g.far, targets.far)

        const ou = (composite.mesh.material as THREE.ShaderMaterial).uniforms
        ou.image!.value = clean
        ou.coc!.value = targets.coc.texture
        ou.nearLayer!.value = targets.near.texture
        ou.farLayer!.value = targets.far.texture
        draw(composite, targets.out)
        targets.history = true
        keepSettings(targets.settings, run, width)
        ran = true
      } finally {
        renderer.setRenderTarget(null)
        renderer.autoClear = autoClear
      }
      return targets.out.texture
    },
    get passes() {
      return passes
    },
    targets() {
      return t ? 10 + 2 * t.levels.length : 0
    },
    blurCircleAt(renderer, x, y) {
      if (!t || !ran) return null
      const u = (probeCopy.mesh.material as THREE.ShaderMaterial).uniforms
      u.source!.value = t.coc.texture
      ;(u.origin!.value as THREE.Vector2).set(Math.min(t.width - 1, Math.max(0, Math.floor(x))), Math.min(t.height - 1, Math.max(0, t.height - 1 - Math.floor(y))))
      void renderer // the probes draw with the renderer this was made for
      return readPixels(probeCopy, 1, 1)[0]!
    },
    probeBlurCircle(_renderer, lens, objectM, imageWidthPx, maxDiameterPx) {
      const u = (probeBlur.mesh.material as THREE.ShaderMaterial).uniforms
      setLens(u, lens, imageWidthPx, maxDiameterPx)
      u.objectM!.value = objectM === Infinity ? 1e38 : objectM
      return readPixels(probeBlur, 1, 1)[0]!
    },
    readTexture(_renderer, texture, height, x, y, width, rows) {
      const u = (probeCopy.mesh.material as THREE.ShaderMaterial).uniforms
      u.source!.value = texture
      ;(u.origin!.value as THREE.Vector2).set(x, height - y - rows)
      const raw = readPixels(probeCopy, width, rows)
      // Rows come from the bottom: put them top first.
      const out = new Float32Array(raw.length)
      for (let r = 0; r < rows; r++) out.set(raw.subarray((rows - 1 - r) * width * 4, (rows - r) * width * 4), r * width * 4)
      return out
    },
    dispose() {
      freeTargets()
      probeTarget?.dispose()
      probeTarget = null
      geometry.dispose()
      for (const p of [coc, tile, keep, gate, dilate, prefilterColour, prefilterCoc, composite, probeBlur, probeCopy]) (p.mesh.material as THREE.Material).dispose()
      for (const g of gathers.values()) for (const p of [g.near, g.far]) (p.mesh.material as THREE.Material).dispose()
      gathers.clear()
    },
  }
}
