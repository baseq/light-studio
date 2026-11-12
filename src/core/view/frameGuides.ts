/**
 * Where the camera view's frame guides fall: pure rectangle maths over the sensor gate in device pixels (the rectangle the camera view's image
 * is drawn into), so the DOM overlay lands on the same pixels as the image. Edges are rounded to whole device pixels once.
 */
import { ACTION_SAFE, TITLE_SAFE, deliveryFrame } from '../optics/frame'
import type { FrameGuide } from '../schema/types'
import type { Rect } from './viewRects'

export type GuideRects = {
  /** The delivery frame (deliveryFrame of the gate): the whole gate for 'gate'. */
  delivery: Rect
  /** ACTION_SAFE and TITLE_SAFE of the delivery frame, centred in it. */
  action: Rect
  title: Rect
  /** The delivery frame's centre (exact, not rounded). */
  centre: { x: number; y: number }
}

/** A rectangle from exact edges, each rounded to a whole pixel. */
function fromEdges(x0: number, y0: number, x1: number, y1: number): Rect {
  const l = Math.round(x0)
  const t = Math.round(y0)
  return { x: l, y: t, width: Math.round(x1) - l, height: Math.round(y1) - t }
}

/** The guides for a gate rectangle (device pixels) of a sensor `sensorWidth` by `sensorHeight` (mm) and a frame guide. */
export function frameGuideRects(gate: Rect, sensorWidth: number, sensorHeight: number, guide: FrameGuide): GuideRects {
  const f = deliveryFrame(sensorWidth, sensorHeight, guide)
  const x0 = gate.x + f.x * gate.width
  const y0 = gate.y + f.y * gate.height
  const w = f.width * gate.width
  const h = f.height * gate.height
  const cx = x0 + w / 2
  const cy = y0 + h / 2
  const safe = (k: number) => fromEdges(cx - (w * k) / 2, cy - (h * k) / 2, cx + (w * k) / 2, cy + (h * k) / 2)
  return { delivery: fromEdges(x0, y0, x0 + w, y0 + h), action: safe(ACTION_SAFE), title: safe(TITLE_SAFE), centre: { x: cx, y: cy } }
}

/**
 * A guide line's width in device pixels: a whole number, so a line is never smeared over a fraction of a pixel. 1 CSS px at whole pixel
 * ratios; at fractional ones the nearest whole number of device pixels (at least 1).
 */
export function guideLineWidth(pixelRatio: number): number {
  return Math.max(1, Math.round(pixelRatio))
}
