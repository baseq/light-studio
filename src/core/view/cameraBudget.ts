/**
 * The camera view's GPU memory budget: how its image target and its depth of field are sized for a gate of a given size, so that a
 * large camera view (a full-screen gate on a 12.9-inch tablet is 2732 x 1821 device pixels) does not use so much memory that a mobile
 * browser reloads the page. Pure: the engine allocates what this decides. The budgets are the quality tier's (`QUALITY_TIERS` in
 * src/core/view/quality.ts).
 */

export const MIB = 1024 * 1024

/**
 * Bytes per pixel of the image target: half-float RGBA colour (8) and a 24-bit depth (stored as 4), each multisampled with `samples`
 * samples when there are any, plus the resolved colour (8) and the depth texture the resolve writes (4).
 */
export function imageBytesPerPixel(samples: number): number {
  return samples > 0 ? 12 * samples + 12 : 12
}

/**
 * Bytes per working pixel of depth of field, in the formats the engine allocates: the working colour (8, half-float RGBA), the blur circles
 * (2 as R16F where float targets are renderable, 8 as RGBA16F where they are not), the near and far layers (8 each, a quarter of that when
 * they are at half resolution), and the prefiltered levels (colour 8 and share 8, both RGBA16F, over a third of the working area in all).
 * The per-tile data is a few bytes per 256 pixels.
 */
export function dofBytesPerWorkingPixel(halfResolution: boolean, floatTargets = true): number {
  const layers = halfResolution ? 4 : 16
  const scalar = floatTargets ? 2 : 8
  return 8 + scalar + layers + 16 / 3 + 0.1
}

/** Bytes per image pixel that depth of field keeps at the image's own size: the in-focus mask (1, R8) and the change hashes (per tile). */
export const DOF_BYTES_PER_IMAGE_PIXEL = 1.125

export type CameraBudgetInput = {
  /** The sensor gate on screen, in device pixels. */
  gateWidth: number
  gateHeight: number
  /** Whether depth of field will run (its working set is then budgeted). */
  depthOfField: boolean
  dofHalfResolution: boolean
  /** The most MSAA samples this device offers for half-float colour (0 or 4). */
  maxSamples: number
  /** Whether float targets are renderable (EXT_color_buffer_float): one-channel targets are then R16F, otherwise RGBA16F. */
  floatTargets?: boolean
  /** At most this for the image target (colour, depth, multisampled buffers and their resolves): the tier's. */
  imageBudgetBytes: number
  /** At most this for depth of field's working set (every target it holds): the tier's. */
  dofBudgetBytes: number
}

export type CameraBudget = {
  /** MSAA samples of the image target (4, 2 or 0). */
  samples: number
  /** The image target's size over the gate's (at most 1); the present pass draws it into the whole gate, filtered linearly. */
  scale: number
  imageWidth: number
  imageHeight: number
  imageBytes: number
  /** Depth of field's working image over the image target (at most 1), its size and the bytes it holds in all (0 when it does not run). */
  dofScale: number
  dofWidth: number
  dofHeight: number
  dofBytes: number
}

/** A size `scale` times (w, h), whole pixels, at least 1 each, with the same aspect within one pixel. */
function scaled(w: number, h: number, scale: number): [number, number] {
  if (scale >= 1) return [w, h]
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
}

/**
 * Sizes the camera view for a gate. The image keeps the gate's resolution and gives up multisampling first (4, then 2, then none); only
 * when even an image without MSAA exceeds its budget is it rendered smaller and drawn scaled up. On the high-density screens where this
 * happens (a pixel ratio of 2), an edge without multisampling steps by half a CSS pixel, which is less visible than the softness of a
 * picture rendered below the screen's resolution and scaled up. Depth of field then works at the largest size that fits its budget (blur
 * circles are scaled with it), at most the image's.
 */
export function cameraViewBudget(input: CameraBudgetInput): CameraBudget {
  const w = Math.max(1, Math.round(input.gateWidth))
  const h = Math.max(1, Math.round(input.gateHeight))
  const px = w * h
  const IMAGE_BUDGET_BYTES = input.imageBudgetBytes
  const DOF_BUDGET_BYTES = input.dofBudgetBytes
  let samples = 0
  for (const s of [4, 2]) {
    if (s <= input.maxSamples && px * imageBytesPerPixel(s) <= IMAGE_BUDGET_BYTES) {
      samples = s
      break
    }
  }
  const scale = samples > 0 || px * imageBytesPerPixel(0) <= IMAGE_BUDGET_BYTES ? 1 : Math.sqrt(IMAGE_BUDGET_BYTES / (px * imageBytesPerPixel(0))) * 0.999
  const [imageWidth, imageHeight] = scaled(w, h, scale)
  const imagePx = imageWidth * imageHeight
  const imageBytes = imagePx * imageBytesPerPixel(samples)
  if (!input.depthOfField) return { samples, scale, imageWidth, imageHeight, imageBytes, dofScale: 1, dofWidth: imageWidth, dofHeight: imageHeight, dofBytes: 0 }
  const perWorking = dofBytesPerWorkingPixel(input.dofHalfResolution, input.floatTargets ?? true)
  const fixed = imagePx * DOF_BYTES_PER_IMAGE_PIXEL
  const workingPx = Math.min(imagePx, (DOF_BUDGET_BYTES - fixed) / perWorking)
  // A pixel short of the budget's square root, so rounding the sides up cannot pass it.
  const dofScale = workingPx >= imagePx ? 1 : Math.sqrt(workingPx / imagePx) * 0.999
  const [dofWidth, dofHeight] = scaled(imageWidth, imageHeight, dofScale)
  return { samples, scale, imageWidth, imageHeight, imageBytes, dofScale, dofWidth, dofHeight, dofBytes: Math.ceil(fixed + dofWidth * dofHeight * perWorking) }
}

/**
 * The budgets of one of `views` camera views shown at once (the camera grid, M3 Task 6): the single view's budgets shared equally, so the
 * views together never hold more than one view may (on a touch device, the touch cap). With 0 or 1 view, the budgets as they are.
 */
export function sharedCameraBudgets(budgets: { imageBudgetBytes: number; dofBudgetBytes: number }, views: number): { imageBudgetBytes: number; dofBudgetBytes: number } {
  const n = Math.max(1, Math.floor(views))
  return { imageBudgetBytes: budgets.imageBudgetBytes / n, dofBudgetBytes: budgets.dofBudgetBytes / n }
}
