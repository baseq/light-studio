import * as THREE from 'three'
import { largestBlurCirclePx, maxBlurDiameterPx, type DofLens } from '../../core/optics/depthOfField'
import type { DofQuality } from '../quality'
import {
  DILATE_FRAGMENT,
  FAR_FRAGMENT,
  FULLSCREEN_VERTEX,
  GATE_FRAGMENT,
  GATED_VERTEX,
  HASH_FRAGMENT,
  IN_FOCUS_PX,
  MASK_FRAGMENT,
  MAX_DILATE,
  NEAR_FRAGMENT,
  PREFILTER_FRAGMENT,
  PREFILTER_LEVELS,
  PREP_COC_FRAGMENT,
  PREP_COLOUR_FRAGMENT,
  PROBE_BLUR_FRAGMENT,
  PROBE_COPY_FRAGMENT,
  ROWS_FRAGMENT,
  TILE,
  TILE_FRAGMENT,
} from './dofShaders'

/**
 * Depth of field of the camera view: thin-lens blur circles from the depth buffer, and a layered gather (in front of focus; and, for each
 * pixel, what is nearer, at its depth and behind it). It works on the camera view's linear image (scene-linear, premultiplied by coverage,
 * alpha = coverage) and its depth texture, and produces layers the present pass composites (see COMPOSITE_GLSL).
 *
 *   image, depth --hash--> per 16 px tile, a hash of every stored bit --rows, gate--> one texel: did anything change since the last run?
 *   (every pass below is gated by it: when nothing changed it draws no fragment and its target keeps the last run's values)
 *   image --prep colour--> the working colour (the image sanitised, box-filtered to the working size)
 *   depth --prep coc--> the working blur circles (signed, working px; nearest depth around each pixel)
 *   working --tiles, dilate--> per tile, the largest near radius that can reach it, and whether anything is drawn there
 *   working --prefilter--> far sources blurred at least 2, 4, 8, 16 px, averaged over such blocks (with their share)
 *   working --near gather--> near layer; --far gather--> far layer (gather resolution: the working size, or half of it)
 *   depth --mask--> at the image's size: in focus (0) or how much of the far layer to take (only when the working image is smaller:
 *   at full size the working blur circles serve)
 *
 * Sizes: the working image is the image scaled to fit the memory budget (src/core/view/cameraBudget.ts); blur circles are measured in its
 * pixels. In-focus pixels are taken from the image itself by the composite, so they stay exact at any working size.
 *
 * Depth: the image target's own depth texture, written by three.js's multisample resolve (one sample per pixel); the blur circles take the
 * nearest depth around each pixel so a silhouette's mixed pixels belong to the nearer object (see dofShaders.ts).
 *
 * Nothing is allocated per frame. The targets are made on first use, sized with the image, remade when that size, the working size or the
 * gather resolution changes, and freed by `release` (the view frees them when depth of field is off, skipped for a while, or not shown).
 */

export type DofPlan = {
  /** Whether the passes run this frame. */
  run: boolean
  /** Why not, when they do not. */
  reason: 'off' | 'unavailable' | 'under-a-pixel' | null
  /** The largest blur circle anything in view can have (px, from the nearest content and infinity). */
  largestPx: number
  /** The most a blur circle is drawn (px). */
  maxDiameterPx: number
  /** Some blur circle in view may be larger than drawn. */
  limited: boolean
}

export type DofPlanInput = { enabled: boolean; available: boolean; lens: DofLens; nearestM: number; imageWidthPx: number; maxFraction: number }

/**
 * Whether depth of field runs this frame, decided on the CPU from the lens and the nearest content in view (no pixel is read). The blur
 * circle grows monotonically away from the focus on either side, so nothing in view can be blurred more than at the nearest content or at
 * infinity (the sky, and empty space, are at infinity): when that is under one pixel, nothing would change and nothing runs. Writes into
 * `out` when given (reused every frame).
 */
export function planDepthOfField(input: DofPlanInput, out: DofPlan = { run: false, reason: null, largestPx: 0, maxDiameterPx: 0, limited: false }): DofPlan {
  out.maxDiameterPx = maxBlurDiameterPx(input.imageWidthPx, input.maxFraction)
  const nearest = Number.isFinite(input.nearestM) ? input.nearestM : Infinity
  out.largestPx = largestBlurCirclePx(input.lens, nearest, input.imageWidthPx)
  out.reason = !input.available ? 'unavailable' : !input.enabled ? 'off' : !(out.largestPx >= 1) ? 'under-a-pixel' : null
  out.run = out.reason === null
  out.limited = out.run && out.largestPx > out.maxDiameterPx
  return out
}

/** What one run needs besides the image. Lengths in image pixels unless named working. */
export type DofRun = {
  lens: DofLens
  near: number
  far: number
  maxDiameterPx: number
  /** The largest radius any gather in this frame can sample (image px): half the largest blur circle in view (at most the maximum) plus half a pixel. */
  largestReachPx: number
  /** The working image's size (from the budget); at most the image's. */
  workingWidth: number
  workingHeight: number
  quality: Readonly<DofQuality>
}

/**
 * What the present pass composites: the in-focus mask (image size) and the two layers (gather size). At a working scale of 1 the mask is the
 * working blur circles themselves (`maskIsCoc`: the present pass derives the blend from them), and no mask pass runs.
 */
export type DofLayers = { mask: THREE.Texture; maskIsCoc: boolean; near: THREE.Texture; far: THREE.Texture }

export type DepthOfField = {
  /** Runs every pass on `image` (and its depth texture) and returns the layers to composite; the renderer's target is null afterwards. */
  apply(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, run: DofRun): DofLayers
  /** Passes drawn by the last `apply` (0 before any). */
  readonly passes: number
  /** Render targets currently held. */
  targets(): number
  /** For the browser tests: each held target by name, and whether the renderer has given it its GPU texture yet (it does on first draw). */
  allocation(): { name: string; allocated: boolean }[]
  /** Frees every target (they are made again on the next run). */
  release(): void
  /** Forgets the last run (the next run recomputes every pass): its targets' contents are gone, as after a lost WebGL context. */
  invalidate(): void
  /** For the browser tests: the last blur circles (px of the image, signed) at an image pixel counted from the top left; null when none ran. */
  blurCircleAt(x: number, y: number): number | null
  /** For the browser tests: `blurCirclePx` of the GLSL, for one object distance (Infinity allowed). */
  probeBlurCircle(lens: DofLens, objectM: number, imageWidthPx: number, maxDiameterPx: number): number
  /**
   * The hash pass over one tile of a known image (TILE x TILE half-float RGBA colours as their 16-bit patterns, and a float depth per
   * pixel), as the target stores it (four pieces, wide or not as on this device): for checking against the reference (src/core/view/tileHash.ts).
   */
  probeHash(colourHalfBits: number[], depth: number[]): { pieces: number[]; wide: boolean }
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
  return { focalLengthMm: { value: 50 }, fNumber: { value: 2.8 }, focusM: { value: 3 }, sensorWidthMm: { value: 36 }, imageWidthPx: { value: 1 }, maxDiameterPx: { value: 8 }, near: { value: 0.05 }, far: { value: 500 } }
}

function setLens(u: Record<string, THREE.IUniform>, lens: DofLens, imageWidthPx: number, maxDiameterPx: number, near = 0.05, far = 500): void {
  u.focalLengthMm!.value = lens.focalLength
  u.fNumber!.value = lens.fNumber
  u.focusM!.value = lens.focusDistance
  u.sensorWidthMm!.value = lens.sensorWidth
  u.imageWidthPx!.value = imageWidthPx
  u.maxDiameterPx!.value = maxDiameterPx
  u.near!.value = near
  u.far!.value = far
}

const uniforms = (p: Pass) => (p.mesh.material as THREE.ShaderMaterial).uniforms

/** The far gather's uniform names of each prefiltered level. */
const LEVEL_COLOUR = Array.from({ length: PREFILTER_LEVELS }, (_, i) => `levelColour${i + 1}`)
const LEVEL_SHARE = Array.from({ length: PREFILTER_LEVELS }, (_, i) => `levelShare${i + 1}`)

/**
 * What a run's results depend on besides its inputs (the image and its depth, which the hashes compare): a change of any of these
 * recomputes everything. Exported for its test: dropping a field must make a change of that field go unseen.
 */
export const SETTINGS_FIELDS = ['focalLength', 'fNumber', 'focusDistance', 'sensorWidth', 'maxDiameterPx', 'near', 'far', 'samples', 'halfResolution', 'workingWidth', 'workingHeight', 'largestReachPx', 'maxBlurFraction'] as const

export function writeSettings(out: Float64Array, run: DofRun): void {
  out[0] = run.lens.focalLength
  out[1] = run.lens.fNumber
  out[2] = run.lens.focusDistance
  out[3] = run.lens.sensorWidth
  out[4] = run.maxDiameterPx
  out[5] = run.near
  out[6] = run.far
  out[7] = run.quality.samples
  out[8] = run.quality.halfResolution ? 1 : 0
  out[9] = run.workingWidth
  out[10] = run.workingHeight
  // Whether the prefiltered levels are drawn depends on it (and the far gather reads them).
  out[11] = run.largestReachPx
  out[12] = run.quality.maxBlurFraction
}

const scratchSettings = new Float64Array(SETTINGS_FIELDS.length)

/** Whether `kept` (written by `writeSettings` for the last run) equals `run`'s settings. */
export function sameSettings(kept: Float64Array, run: DofRun): boolean {
  writeSettings(scratchSettings, run)
  for (let i = 0; i < SETTINGS_FIELDS.length; i++) if (scratchSettings[i] !== kept[i]) return false
  return true
}

export function createDepthOfField(gl: THREE.WebGLRenderer): DepthOfField {
  const geometry = fullScreenTriangle()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  // One- and four-channel float targets need EXT_color_buffer_float; with only half-float rendering, four-channel half float throughout.
  const floats = gl.extensions.has('EXT_color_buffer_float')
  const scalarFormat = floats ? THREE.RedFormat : THREE.RGBAFormat

  const pass = (material: THREE.ShaderMaterial): Pass => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    const scene = new THREE.Scene()
    scene.add(mesh)
    return { scene, mesh }
  }

  const hash = pass(shader('dof-hash', HASH_FRAGMENT, { image: { value: null }, depthTexture: { value: null }, tile: { value: TILE } }, floats ? { WIDE: 1 } : {}))
  const rows = pass(shader('dof-rows', ROWS_FRAGMENT, { now: { value: null }, before: { value: null }, history: { value: 0 } }))
  const gate = pass(shader('dof-gate', GATE_FRAGMENT, { rows: { value: null } }))
  const prepColour = pass(gated('dof-prep-colour', PREP_COLOUR_FRAGMENT, { image: { value: null }, focusMask: { value: null }, ratio: { value: new THREE.Vector2(1, 1) }, separate: { value: 0 } }))
  const prepCoc = pass(gated('dof-prep-coc', PREP_COC_FRAGMENT, { depthTexture: { value: null }, focusMask: { value: null }, ratio: { value: new THREE.Vector2(1, 1) }, workingScale: { value: 1 }, separate: { value: 0 }, ...lensUniforms() }))
  const tile = pass(gated('dof-tiles', TILE_FRAGMENT, { coc: { value: null }, image: { value: null }, tile: { value: TILE } }))
  const dilate = pass(gated('dof-dilate', DILATE_FRAGMENT, { tiles: { value: null }, reach: { value: 1 } }))
  const prefilterColour = pass(gated('dof-prefilter-colour', PREFILTER_FRAGMENT, { image: { value: null }, coc: { value: null }, block: { value: 2 } }, { COLOUR: 1 }))
  const prefilterShare = pass(gated('dof-prefilter-share', PREFILTER_FRAGMENT, { image: { value: null }, coc: { value: null }, block: { value: 2 } }))
  const mask = pass(gated('dof-mask', MASK_FRAGMENT, { depthTexture: { value: null }, ...lensUniforms() }))
  // One gather program per sample count, made when that count is first used (the loop bound is a compile-time constant). Only the count in
  // use is kept: a change of quality tier releases the other's programs.
  const gathers = new Map<number, { near: Pass; far: Pass; both: Pass[] }>()
  const gather = (samples: number) => {
    let g = gathers.get(samples)
    if (!g) {
      for (const other of gathers.values()) for (const p of other.both) (p.mesh.material as THREE.Material).dispose()
      gathers.clear()
      const common = () => ({ image: { value: null }, coc: { value: null }, scale: { value: 1 }, nearTiles: { value: null } })
      const levels: Record<string, THREE.IUniform> = { levels: { value: 0 }, separate: { value: 0 }, inFocus: { value: 0 } }
      for (let i = 0; i < PREFILTER_LEVELS; i++) {
        levels[LEVEL_COLOUR[i]!] = { value: null }
        levels[LEVEL_SHARE[i]!] = { value: null }
      }
      const near = pass(gated(`dof-near-${samples}`, NEAR_FRAGMENT, common(), { SAMPLES: samples }))
      const far = pass(gated(`dof-far-${samples}`, FAR_FRAGMENT, { ...common(), ...levels }, { SAMPLES: samples }))
      g = { near, far, both: [near, far] }
      gathers.set(samples, g)
    }
    return g
  }

  type Targets = {
    imageWidth: number
    imageHeight: number
    width: number
    height: number
    half: boolean
    /** This run's and the last run's tile hashes, alternating (`current` is this run's). */
    hashes: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
    current: 0 | 1
    /** Whether the targets hold the last run's results, and the settings they were computed with. */
    history: boolean
    settings: Float64Array
    rows: THREE.WebGLRenderTarget
    gate: THREE.WebGLRenderTarget
    colour: THREE.WebGLRenderTarget
    coc: THREE.WebGLRenderTarget
    tiles: THREE.WebGLRenderTarget
    dilated: THREE.WebGLRenderTarget
    near: THREE.WebGLRenderTarget
    far: THREE.WebGLRenderTarget
    /** Only when the working image is smaller than the image. */
    mask: THREE.WebGLRenderTarget | null
    /** The prefiltered far sources, level 1 (2 px blocks) first: colour (times share), and share. */
    levels: { colour: THREE.WebGLRenderTarget; share: THREE.WebGLRenderTarget }[]
  }
  let t: Targets | null = null
  let ran = false
  let passes = 0
  const layers: DofLayers = { mask: new THREE.Texture(), maskIsCoc: true, near: new THREE.Texture(), far: new THREE.Texture() }

  const target = (w: number, h: number, format: THREE.PixelFormat, type: THREE.TextureDataType, linear: boolean) =>
    new THREE.WebGLRenderTarget(w, h, {
      type,
      format,
      depthBuffer: false,
      minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
      magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
      generateMipmaps: false,
    })
  const colour = (w: number, h: number) => target(w, h, THREE.RGBAFormat, THREE.HalfFloatType, true)
  const scalar = (w: number, h: number, linear = false) => target(w, h, scalarFormat, THREE.HalfFloatType, linear)

  const all = (x: Targets) => [...x.hashes, x.rows, x.gate, x.colour, x.coc, x.tiles, x.dilated, x.near, x.far, ...(x.mask ? [x.mask] : []), ...x.levels.flatMap((l) => [l.colour, l.share])]

  const release = () => {
    if (!t) return
    for (const r of all(t)) r.dispose()
    t = null
    ran = false
  }

  const targetsFor = (image: THREE.WebGLRenderTarget, width: number, height: number, half: boolean): Targets => {
    if (t && t.imageWidth === image.width && t.imageHeight === image.height && t.width === width && t.height === height && t.half === half) return t
    release()
    const gw = half ? Math.ceil(width / 2) : width
    const gh = half ? Math.ceil(height / 2) : height
    const htw = Math.ceil(image.width / TILE)
    const hth = Math.ceil(image.height / TILE)
    const hashTarget = () => target(htw, hth, THREE.RGBAFormat, floats ? THREE.FloatType : THREE.HalfFloatType, false)
    t = {
      imageWidth: image.width,
      imageHeight: image.height,
      width,
      height,
      half,
      hashes: [hashTarget(), hashTarget()],
      current: 0,
      history: false,
      settings: new Float64Array(SETTINGS_FIELDS.length),
      rows: scalar(1, hth),
      gate: scalar(1, 1),
      colour: colour(width, height),
      coc: scalar(width, height),
      // Two channels (near radius, coverage): four-channel half float, renderable wherever the image is.
      tiles: target(Math.ceil(width / TILE), Math.ceil(height / TILE), THREE.RGBAFormat, THREE.HalfFloatType, false),
      dilated: target(Math.ceil(width / TILE), Math.ceil(height / TILE), THREE.RGBAFormat, THREE.HalfFloatType, false),
      near: colour(gw, gh),
      far: colour(gw, gh),
      // How much of the far layer each image pixel takes: 8 bits are plenty for a blend over one pixel of blur.
      mask: width < image.width || height < image.height ? target(image.width, image.height, THREE.RedFormat, THREE.UnsignedByteType, true) : null,
      levels: [],
    }
    for (let level = 1; level <= PREFILTER_LEVELS; level++) {
      const w = Math.max(1, Math.ceil(width / 2 ** level))
      const h = Math.max(1, Math.ceil(height / 2 ** level))
      // Share, smallest and largest blur circle: four-channel half float, filtered linearly.
      t.levels.push({ colour: colour(w, h), share: colour(w, h) })
    }
    layers.mask = t.mask ? t.mask.texture : t.coc.texture
    layers.maskIsCoc = t.mask === null
    layers.near = t.near.texture
    layers.far = t.far.texture
    return t
  }

  const draw = (p: Pass, into: THREE.WebGLRenderTarget) => {
    gl.setRenderTarget(into)
    gl.render(p.scene, camera)
    passes++
  }

  const gatedPasses = [prepColour, prepCoc, tile, dilate, prefilterColour, prefilterShare, mask]
  const prefilterPair = [prefilterColour, prefilterShare]

  // Test probes: one float pixel target, and a reusable material each.
  let probeTarget: THREE.WebGLRenderTarget | null = null
  const probeBlur = pass(shader('dof-probe-blur', PROBE_BLUR_FRAGMENT, { objectM: { value: 1 }, ...lensUniforms() }))
  const probeCopy = pass(shader('dof-probe-copy', PROBE_COPY_FRAGMENT, { source: { value: null }, origin: { value: new THREE.Vector2() } }))
  const readPixels = (p: Pass, width: number, height: number): Float32Array => {
    const previous = gl.getRenderTarget()
    const into = probeTarget && probeTarget.width === width && probeTarget.height === height ? probeTarget : new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false })
    if (into !== probeTarget) {
      probeTarget?.dispose()
      probeTarget = into
    }
    const out = new Float32Array(width * height * 4)
    try {
      gl.setRenderTarget(into)
      gl.render(p.scene, camera)
      gl.readRenderTargetPixels(into, 0, 0, width, height, out)
    } finally {
      gl.setRenderTarget(previous)
    }
    return out
  }

  return {
    apply(renderer, image, run) {
      passes = 0
      const depth = image.depthTexture
      if (!depth) throw new Error('depth of field: the image target has no depth texture')
      const targets = targetsFor(image, run.workingWidth, run.workingHeight, run.quality.halfResolution)
      const last = targets.current
      const now = last === 0 ? 1 : 0
      targets.current = now
      const history = targets.history && sameSettings(targets.settings, run)
      // Gated passes keep their last values when nothing changed: nothing may clear a target, and until this run ends its targets are only
      // partly written.
      targets.history = false
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      const workingScale = targets.width / image.width
      try {
        // What changed: hashes of the image and its depth per tile, compared with the last run's, reduced to one texel.
        const hu = uniforms(hash)
        hu.image!.value = image.texture
        hu.depthTexture!.value = depth
        draw(hash, targets.hashes[now])
        const ru = uniforms(rows)
        ru.now!.value = targets.hashes[now].texture
        ru.before!.value = targets.hashes[last].texture
        ru.history!.value = history ? 1 : 0
        draw(rows, targets.rows)
        uniforms(gate).rows!.value = targets.rows.texture
        draw(gate, targets.gate)
        for (let i = 0; i < gatedPasses.length; i++) uniforms(gatedPasses[i]!).gate!.value = targets.gate.texture

        // Below a working scale of 1, the in-focus mask at the image's size first: the working image leaves out what it draws from the image.
        if (targets.mask) {
          const mu = uniforms(mask)
          mu.depthTexture!.value = depth
          setLens(mu, run.lens, image.width, run.maxDiameterPx, run.near, run.far)
          draw(mask, targets.mask)
        }

        // The working image: colour and blur circles (in working px).
        const pc = uniforms(prepColour)
        pc.image!.value = image.texture
        ;(pc.ratio!.value as THREE.Vector2).set(image.width / targets.width, image.height / targets.height)
        // Below a working scale of 1 what is in focus is drawn from the image (the mask): the working image keeps only what is blurred.
        pc.focusMask!.value = targets.mask ? targets.mask.texture : null
        pc.separate!.value = targets.mask ? 1 : 0
        draw(prepColour, targets.colour)
        const pz = uniforms(prepCoc)
        pz.depthTexture!.value = depth
        ;(pz.ratio!.value as THREE.Vector2).set(image.width / targets.width, image.height / targets.height)
        pz.workingScale!.value = workingScale
        pz.focusMask!.value = targets.mask ? targets.mask.texture : null
        pz.separate!.value = targets.mask ? 1 : 0
        setLens(pz, run.lens, image.width, run.maxDiameterPx, run.near, run.far)
        draw(prepCoc, targets.coc)

        const tu = uniforms(tile)
        tu.coc!.value = targets.coc.texture
        tu.image!.value = targets.colour.texture
        draw(tile, targets.tiles)
        const du = uniforms(dilate)
        du.tiles!.value = targets.tiles.texture
        // Tiles within the largest radius plus the half pixel the gathers sample beyond it.
        du.reach!.value = Math.min(MAX_DILATE, Math.ceil(((run.maxDiameterPx * workingScale) / 2 + 1) / TILE))
        draw(dilate, targets.dilated)

        // The prefiltered far sources; only when some pixel's samples can be more than 2 px apart (for n samples, beyond a radius of
        // sqrt(4 n / pi): see samplesFor), else no pixel reads them.
        const prefilter = run.largestReachPx * workingScale > Math.sqrt((4 * run.quality.samples) / Math.PI)
        for (let i = 0; prefilter && i < targets.levels.length; i++) {
          const level = targets.levels[i]!
          for (let k = 0; k < prefilterPair.length; k++) {
            const u = uniforms(prefilterPair[k]!)
            u.image!.value = targets.colour.texture
            u.coc!.value = targets.coc.texture
            u.block!.value = 2 ** (i + 1)
          }
          draw(prefilterColour, level.colour)
          draw(prefilterShare, level.share)
        }

        const g = gather(run.quality.samples)
        const scale = run.quality.halfResolution ? 2 : 1
        for (let k = 0; k < g.both.length; k++) {
          const u = uniforms(g.both[k]!)
          u.gate!.value = targets.gate.texture
          u.image!.value = targets.colour.texture
          u.coc!.value = targets.coc.texture
          u.scale!.value = scale
          u.nearTiles!.value = targets.dilated.texture
        }
        const fu = uniforms(g.far)
        fu.levels!.value = prefilter ? 1 : 0
        fu.separate!.value = targets.mask ? 1 : 0
        fu.inFocus!.value = IN_FOCUS_PX * workingScale
        for (let i = 0; i < PREFILTER_LEVELS; i++) {
          fu[LEVEL_COLOUR[i]!]!.value = targets.levels[i]!.colour.texture
          fu[LEVEL_SHARE[i]!]!.value = targets.levels[i]!.share.texture
        }
        draw(g.near, targets.near)
        draw(g.far, targets.far)
        targets.history = true
        writeSettings(targets.settings, run)
        ran = true
      } finally {
        renderer.setRenderTarget(null)
        renderer.autoClear = autoClear
      }
      return layers
    },
    get passes() {
      return passes
    },
    targets() {
      return t ? all(t).length : 0
    },
    allocation() {
      if (!t) return []
      const named: [string, THREE.WebGLRenderTarget][] = [
        ['hash-0', t.hashes[0]],
        ['hash-1', t.hashes[1]],
        ['rows', t.rows],
        ['gate', t.gate],
        ['colour', t.colour],
        ['coc', t.coc],
        ['tiles', t.tiles],
        ['dilated', t.dilated],
        ['near', t.near],
        ['far', t.far],
        ...(t.mask ? [['mask', t.mask] as [string, THREE.WebGLRenderTarget]] : []),
        ...t.levels.flatMap((l, i): [string, THREE.WebGLRenderTarget][] => [[`level-${i + 1}-colour`, l.colour], [`level-${i + 1}-share`, l.share]]),
      ]
      return named.map(([name, rt]) => ({ name, allocated: (gl.properties.get(rt.texture) as { __webglTexture?: unknown }).__webglTexture !== undefined }))
    },
    release,
    invalidate() {
      if (t) t.history = false
      ran = false
    },
    blurCircleAt(x, y) {
      if (!t || !ran) return null
      const s = t.width / t.imageWidth
      const u = uniforms(probeCopy)
      u.source!.value = t.coc.texture
      ;(u.origin!.value as THREE.Vector2).set(Math.min(t.width - 1, Math.max(0, Math.floor(x * s))), Math.min(t.height - 1, Math.max(0, t.height - 1 - Math.floor(y * s))))
      return readPixels(probeCopy, 1, 1)[0]! / s
    },
    probeHash(colourHalfBits, depth) {
      const image = new THREE.DataTexture(new Uint16Array(colourHalfBits), TILE, TILE, THREE.RGBAFormat, THREE.HalfFloatType)
      const depthTexture = new THREE.DataTexture(new Float32Array(depth), TILE, TILE, THREE.RedFormat, THREE.FloatType)
      for (const t of [image, depthTexture]) {
        t.magFilter = THREE.NearestFilter
        t.minFilter = THREE.NearestFilter
        t.needsUpdate = true
      }
      try {
        const u = uniforms(hash)
        u.image!.value = image
        u.depthTexture!.value = depthTexture
        return { pieces: Array.from(readPixels(hash, 1, 1)), wide: floats }
      } finally {
        image.dispose()
        depthTexture.dispose()
      }
    },
    probeBlurCircle(lens, objectM, imageWidthPx, maxDiameterPx) {
      const u = uniforms(probeBlur)
      setLens(u, lens, imageWidthPx, maxDiameterPx)
      u.objectM!.value = objectM === Infinity ? 1e38 : objectM
      return readPixels(probeBlur, 1, 1)[0]!
    },
    dispose() {
      release()
      probeTarget?.dispose()
      probeTarget = null
      geometry.dispose()
      for (const p of [hash, rows, gate, prepColour, prepCoc, tile, dilate, prefilterColour, prefilterShare, mask, probeBlur, probeCopy]) (p.mesh.material as THREE.Material).dispose()
      for (const g of gathers.values()) for (const p of [g.near, g.far]) (p.mesh.material as THREE.Material).dispose()
      gathers.clear()
    },
  }
}
