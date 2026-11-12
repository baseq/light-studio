import type { CSSProperties } from 'react'
import { useSyncExternalStore } from 'react'
import { FALSE_COLOUR_BANDS } from '../core/optics/falseColour'
import type { CameraNode } from '../core/schema/types'
import { frameGuideRects, guideLineWidth } from '../core/view/frameGuides'
import type { Rect } from '../core/view/viewRects'
import { liveViews, subscribeLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { useResolvedNode } from '../store/resolvedNode'

/** The active camera node as resolved for the active shot, or null. */
function useActiveCamera(): CameraNode | null {
  const id = useDocumentStore((s) => s.doc.activeCameraId)
  const node = useResolvedNode(id ?? '')
  return node?.kind === 'camera' ? (node as CameraNode) : null
}

/** A device-pixel rectangle as CSS placement at a pixel ratio. */
const place = (r: Rect, ratio: number): CSSProperties => ({ position: 'absolute', left: r.x / ratio, top: r.y / ratio, width: r.width / ratio, height: r.height / ratio })

/** Guide lines: white with a dark line either side, so they read over any picture. */
const DARK = 'rgba(0, 0, 0, 0.6)'

/**
 * The camera view's frame guides, drawn in the DOM over the sensor gate (the same rectangle the image is drawn in, from the same rectangle
 * maths, in device pixels converted to CSS): a thin outline of the gate itself (a black picture stays distinguishable from the black bars);
 * for a camera whose frame guide is not the whole gate, the delivery frame (deliveryFrame) outlined, with the rest of the gate dimmed; and,
 * each with its toggle, action safe, title safe and a centre cross. Lines are whole device pixels thick (1 CSS px at whole pixel ratios),
 * on whole device pixels. Takes no pointer events.
 */
export function FrameGuides() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const actionSafe = useEditorStore((s) => s.actionSafe)
  const titleSafe = useEditorStore((s) => s.titleSafe)
  const centreCross = useEditorStore((s) => s.centreCross)
  const node = useActiveCamera()
  const gate = views?.device.gate
  if (!views || layout === 'editor' || !gate || gate.width <= 0 || gate.height <= 0 || !node) return null
  const ratio = views.pixelRatio
  // Lines are whole pixels of the screen (whose ratio can differ from the renderer's, which is held to at most 2).
  const screen = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : ratio
  const lineCss = guideLineWidth(screen) / screen
  // The centre cross is laid out in the renderer's pixels, like the rectangles.
  const line = Math.max(1, Math.round(lineCss * ratio))
  const g = frameGuideRects(gate, node.sensorWidth, node.sensorHeight, node.frameGuide)
  const outline = (r: Rect): CSSProperties => ({
    ...place(r, ratio),
    boxSizing: 'border-box',
    border: `${lineCss}px solid white`,
    boxShadow: `0 0 0 ${lineCss}px ${DARK}, inset 0 0 0 ${lineCss}px ${DARK}`,
  })
  const d = g.delivery
  // The parts of the gate outside the delivery frame: above, below, left and right of it.
  const dims: Rect[] =
    node.frameGuide === 'gate'
      ? []
      : [
          { x: gate.x, y: gate.y, width: gate.width, height: d.y - gate.y },
          { x: gate.x, y: d.y + d.height, width: gate.width, height: gate.y + gate.height - (d.y + d.height) },
          { x: gate.x, y: d.y, width: d.x - gate.x, height: d.height },
          { x: d.x + d.width, y: d.y, width: gate.x + gate.width - (d.x + d.width), height: d.height },
        ].filter((r) => r.width > 0 && r.height > 0)
  // The centre cross: two bars about 24 CSS px long, each `line` device pixels thick, on whole device pixels.
  const arm = Math.round(12 * ratio)
  const cx = Math.round(g.centre.x - line / 2)
  const cy = Math.round(g.centre.y - line / 2)
  const crossBar = (r: Rect): CSSProperties => ({ ...place(r, ratio), background: 'white', boxShadow: `0 0 0 ${lineCss}px ${DARK}` })
  return (
    <div aria-hidden="true" data-testid="frame-guides" className="pointer-events-none absolute inset-0 overflow-hidden">
      {dims.map((r, i) => (
        <div key={i} data-testid="frame-guide-dim" style={{ ...place(r, ratio), background: 'rgba(0, 0, 0, 0.6)' }} />
      ))}
      <div data-testid="gate-outline" style={{ ...place(gate, ratio), boxSizing: 'border-box', border: `${lineCss}px solid rgba(255, 255, 255, 0.45)` }} />
      {node.frameGuide !== 'gate' && <div data-testid="frame-guide-delivery" style={outline(d)} />}
      {actionSafe && <div data-testid="frame-guide-action-safe" style={outline(g.action)} />}
      {titleSafe && <div data-testid="frame-guide-title-safe" style={outline(g.title)} />}
      {centreCross && (
        // A box around the cross, its bars inside it: each `line` px thick through the box's middle, so the box's centre is the bars' crossing.
        <div data-testid="frame-guide-centre" style={place({ x: cx - arm, y: cy - arm, width: 2 * arm + line, height: 2 * arm + line }, ratio)}>
          <div style={crossBar({ x: 0, y: arm, width: 2 * arm + line, height: line })} />
          <div style={crossBar({ x: arm, y: 0, width: line, height: 2 * arm + line })} />
        </div>
      )}
    </div>
  )
}

/** A band's range as the legend shows it: "38–42%". */
const rangeText = (from: number, to: number) => `${from}–${to}%`

/**
 * The false-colour legend, in the room the view renderer left for it beside or under the gate (never over it): each band of the core table
 * with its colour (the very values the shader is given), its name and its range, then what the signal is. No background of its own: it sits
 * on the camera view's black bars.
 */
export function FalseColourLegend() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const on = useEditorStore((s) => s.falseColour && !s.falseColourUnavailable && s.viewLayout !== 'editor')
  const rect = views?.css.legend
  if (!on || !views || !rect) return null
  const side = views.device.legend?.placement === 'side'
  return (
    <section
      aria-label="False colour legend"
      className="pointer-events-none absolute flex flex-col justify-center gap-1 overflow-hidden px-2 py-1 text-[11px] leading-tight text-white"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      <ul className={side ? 'flex flex-col gap-1' : 'flex flex-wrap justify-center gap-x-3 gap-y-1'}>
        {FALSE_COLOUR_BANDS.map((b) => {
          const [r, g, bl] = b.rgb.map((v) => Math.round(v * 255))
          return (
            <li key={b.name} className="flex items-center gap-1 whitespace-nowrap">
              <span data-swatch="" className="inline-block size-3 shrink-0 rounded-[2px]" style={{ background: `rgb(${r}, ${g}, ${bl})` }} />
              <span className="capitalize">{b.name}</span>
              <span className="tabular-nums text-white/75">{rangeText(b.from, b.to)}</span>
            </li>
          )
        })}
      </ul>
      <p className={side ? 'text-white/75' : 'text-center text-white/75'}>
        Percent of display signal after tone mapping (Rec. 709 luma). Black and empty sky read 0%; clipped pixels show red; other levels show grey.
      </p>
    </section>
  )
}
