import type { CSSProperties } from 'react'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { FALSE_COLOUR_BANDS, MID_GREY_EXPOSED, bandPercentText, bandStopsText, falseColourOf, videoSignalPercent } from '../core/optics/falseColour'
import type { CameraNode } from '../core/schema/types'
import { frameGuideRects, guideLineWidth } from '../core/view/frameGuides'
import type { Rect } from '../core/view/viewRects'
import { setLegendRoom } from '../engine/views/legendRoom'
import { useViewCameraId } from '../engine/views/viewCamera'
import { liveViews, subscribeLiveViews, type LiveViews } from '../engine/views/viewState'
import { useEditorStore } from '../store/editorStore'
import { useResolvedNode } from '../store/resolvedNode'

/** A camera node as resolved for the active shot, or null. */
function useCameraNode(id: string | null): CameraNode | null {
  const node = useResolvedNode(id ?? '')
  return node?.kind === 'camera' ? (node as CameraNode) : null
}

/**
 * A CSS clip path for an overlay that spans the canvas, with a hole where the editor view is the inset drawn over the camera view (the
 * overlay must not cover it, nor take its presses); undefined otherwise.
 */
export function editorInsetHole(views: LiveViews | null): string | undefined {
  const e = views && views.inset === 'editor' ? views.css.editor : null
  if (!e) return undefined
  const x0 = e.x
  const y0 = e.y
  const x1 = e.x + e.width
  const y1 = e.y + e.height
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px, ${x0}px ${y0}px)`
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
 * on whole device pixels. Takes no pointer events. With the camera grid (M3 Task 6), each tile has its own camera's guides; where the editor
 * view is the inset over the camera view, nothing is drawn over it.
 */
export function FrameGuides() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const node = useCameraNode(useViewCameraId())
  if (!views || layout === 'editor') return null
  const tiles = views.deviceTiles ?? null
  const gate = views.device.gate
  if (!tiles && (!gate || gate.width <= 0 || gate.height <= 0 || !node)) return null
  return (
    <div aria-hidden="true" data-testid="frame-guides" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath: editorInsetHole(views) }}>
      {tiles ? tiles.map((t, i) => <TileGuides key={`${i}:${t.cameraId}`} cameraId={t.cameraId} gate={t.gate} ratio={views.pixelRatio} />) : <GateGuides gate={gate!} node={node!} ratio={views.pixelRatio} />}
    </div>
  )
}

/** One tile's guides, with its camera's frame guide. */
function TileGuides({ cameraId, gate, ratio }: { cameraId: string; gate: Rect; ratio: number }) {
  const node = useCameraNode(cameraId)
  if (!node || gate.width <= 0 || gate.height <= 0) return null
  return (
    <div data-testid="tile-guides" data-camera-id={cameraId}>
      <GateGuides gate={gate} node={node} ratio={ratio} />
    </div>
  )
}

/** The guides of one camera over its gate (device pixels at `ratio`). */
function GateGuides({ gate, node, ratio }: { gate: Rect; node: CameraNode; ratio: number }) {
  const actionSafe = useEditorStore((s) => s.actionSafe)
  const titleSafe = useEditorStore((s) => s.titleSafe)
  const centreCross = useEditorStore((s) => s.centreCross)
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
    <>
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
    </>
  )
}


/** What 18% grey reads, and its band's name, for the help text (computed from the core definition, not typed). */
const GREY_SIGNAL = videoSignalPercent(MID_GREY_EXPOSED, MID_GREY_EXPOSED, MID_GREY_EXPOSED)
const GREY_BAND = FALSE_COLOUR_BANDS.find((b) => falseColourOf(GREY_SIGNAL) === b.rgb)?.name
export const LEGEND_HELP = `Percent of Rec. 709 video signal for the camera's exposure. 18% grey reads ${Math.round(GREY_SIGNAL)}%${GREY_BAND ? ` (${GREY_BAND})` : ''}. Each band is labelled in stops from 18% grey. Red: over Rec. 709 white, or beyond what the renderer can store. Empty space reads 0%.`

/** The legend's rows and help text: a column (beside the gate) or rows that wrap (under it). */
function LegendContent({ side }: { side: boolean }) {
  return (
    <div className="flex flex-col gap-1 px-2 py-1 text-[11px] leading-tight text-white">
      <ul className={side ? 'flex flex-col gap-1' : 'flex flex-wrap justify-center gap-x-3 gap-y-1'}>
        {FALSE_COLOUR_BANDS.map((b, i) => {
          const [r, g, bl] = b.rgb.map((v) => Math.round(v * 255))
          return (
            <li key={b.name} className="flex items-center gap-1 whitespace-nowrap">
              <span data-swatch="" className="inline-block size-3 shrink-0 rounded-[2px]" style={{ background: `rgb(${r}, ${g}, ${bl})` }} />
              <span className="capitalize">{b.name}</span>
              <span className="tabular-nums text-white/75">{bandPercentText(i)}</span>
              <span className="tabular-nums text-white/60">{bandStopsText(i)}</span>
            </li>
          )
        })}
      </ul>
      {/* In the column the help wraps at the rows' width (it takes no width of its own), so the rows decide how wide the column is. */}
      <p className={side ? 'w-0 min-w-full text-white/75' : 'text-center text-white/75'}>{LEGEND_HELP}</p>
    </div>
  )
}

/**
 * Measures the legend's content in the page, at the camera view's width (the strip: its height) and as a column at its own width (its rows
 * on one line each: its width and height), and tells the view renderer, which leaves that room beside or under the gate. Mounted whenever a
 * camera view could show false colour, so the room is known before false colour is switched on (one frame per toggle). Invisible; it
 * re-measures when the width or the fonts change.
 */
function LegendMeasure({ width }: { width: number }) {
  const strip = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const s = strip.current?.getBoundingClientRect()
      const c = column.current?.getBoundingClientRect()
      if (s && c && s.height > 0 && c.width > 0 && c.height > 0) setLegendRoom({ strip: Math.ceil(s.height), side: { width: Math.ceil(c.width), height: Math.ceil(c.height) } })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    if (strip.current) observer.observe(strip.current)
    if (column.current) observer.observe(column.current)
    return () => observer.disconnect()
  }, [width])
  return (
    <div aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0">
      <div ref={strip} style={{ width }}>
        <LegendContent side={false} />
      </div>
      <div ref={column} className="w-max">
        <LegendContent side />
      </div>
    </div>
  )
}

/**
 * The false-colour legend, in the room the view renderer left for it beside or under the gate (never over it), sized from its own measured
 * content: each band of the core table with its colour (the very values the shader is given), its name, its range and what that range means
 * in stops from 18% grey, then what the signal is. No background of its own: it sits on the camera view's black bars.
 */
export function FalseColourLegend() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const shown = useEditorStore((s) => !s.falseColourUnavailable && s.viewLayout !== 'editor')
  const on = useEditorStore((s) => s.falseColour)
  const camera = views?.css.camera
  if (!shown || !views || !camera) return null
  // Where the editor view is the inset over the camera view (bottom left), a strip under the gate is drawn (and measured) right of it.
  const inset = views.inset === 'editor' ? views.css.editor : null
  const clear = inset ? inset.x + inset.width + 8 - camera.x : 0
  const legend = views.css.legend
  const rect =
    legend && inset && clear > 0 && legend.y < inset.y + inset.height && legend.y + legend.height > inset.y
      ? { ...legend, x: Math.max(legend.x, camera.x + clear), width: legend.x + legend.width - Math.max(legend.x, camera.x + clear) }
      : legend
  return (
    <>
      {/* Measured at the width its strip has, or would have once shown (legend-clear design), else at the camera view's. */}
      <LegendMeasure width={Math.max(1, views.css.stripWidth ?? camera.width - clear)} />
      {on && rect && (
        <section aria-label="False colour legend" className="pointer-events-none absolute flex flex-col justify-center" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
          <LegendContent side={views.device.legend?.placement === 'side'} />
        </section>
      )}
    </>
  )
}
