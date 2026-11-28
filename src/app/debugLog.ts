import { setDebugSink } from '../engine/debugNote'
import { useEditorStore } from '../store/editorStore'

/**
 * The on-device event log, a developer tool that is off unless the address has `?debug` (the M3 spec, section 5: when touch misbehaves on
 * a real tablet, find out why on the device before any fix). It records, from capture listeners on the window, every pointer, touch and
 * mouse event, click, context menu, selection change and pointer capture change (with whether it was prevented, as seen first and as seen
 * last), the engine's own decisions (debugNote.ts: the hold detector, the gizmo, the orbit, the viewport) and the editor's state changes
 * (stage, selection, ring, drawer), and sends them in batches to a collector on the development computer
 * (`node scripts/debug-collector.mjs`). A small line at the bottom left of the page says how much has been sent.
 *
 * `?debug` sends to the page's own host on port `DEBUG_PORT`; `?debug=<url>` sends to that URL instead, when it is on the page's host, this
 * machine, a private network or Tailscale.
 */
export const DEBUG_PORT = 8787

/**
 * Whether a host is one a developer's collector may be on: the page's own host, this machine, a private network (10/8, 172.16/12,
 * 192.168/16, IPv6 unique-local and link-local), Tailscale (100.64/10) or a `.local` name. The log describes everything the user touches,
 * so a link must not be able to send it to a server on the internet.
 */
function collectorHostAllowed(host: string, pageHost: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === pageHost.toLowerCase() || h === 'localhost' || h === '::1' || h.endsWith('.local')) return true
  if (/^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

/** Where the log goes, or null when the address has no `debug`, or names a collector that is not allowed (see `collectorHostAllowed`). */
export function debugCollectorUrl(search: string, hostname: string): string | null {
  const params = new URLSearchParams(search)
  if (!params.has('debug')) return null
  const given = params.get('debug')
  if (!given) return `http://${hostname}:${DEBUG_PORT}/log`
  let url: URL
  try {
    url = new URL(given)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return collectorHostAllowed(url.hostname, hostname) ? given : null
}

type Line = Record<string, unknown>

/** A short description of an event target: tag, id, test id, role, label and the first classes. */
function describe(t: EventTarget | Node | null | undefined): string | null {
  if (!t) return null
  if (t === window) return 'window'
  if (t === document) return 'document'
  const node = t as Node
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement
  if (!el) return node.nodeName
  const parts = [el.tagName.toLowerCase()]
  if (el.id) parts.push(`#${el.id}`)
  for (const a of ['data-testid', 'role', 'aria-label']) {
    const v = el.getAttribute(a)
    if (v) parts.push(`[${a}=${v.slice(0, 40)}]`)
  }
  const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 4).join('.') : ''
  if (cls) parts.push(`.${cls}`)
  if (node.nodeType !== 1) parts.unshift(`${node.nodeName} in`)
  return parts.join('')
}

const r1 = (n: number) => Math.round(n * 10) / 10

const POINTER = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'gotpointercapture', 'lostpointercapture']
const TOUCH = ['touchstart', 'touchmove', 'touchend', 'touchcancel']
const MOUSE = ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu']
const OTHER = ['selectstart', 'dragstart', 'gesturestart', 'gesturechange', 'gestureend', 'focusin', 'scroll']

/** Starts the log, sending to `url`. Returns the function that stops it. */
export function installDebugLog(url: string): () => void {
  const session = Math.random().toString(36).slice(2, 8)
  const queue: Line[] = []
  let sent = 0
  let failed: string | null = null
  let batch = 0
  const push = (line: Line) => {
    line.t = r1(performance.now())
    queue.push(line)
    if (queue.length > 20000) queue.splice(0, queue.length - 20000)
  }

  // Each event's line, so the bubble-phase listener can add whether it was prevented by the time it got back to the window.
  const lines = new WeakMap<Event, Line>()
  const onEvent = (e: Event) => {
    const line: Line = { kind: 'event', type: e.type, target: describe(e.target), prevented: e.defaultPrevented, cancelable: e.cancelable }
    if (e instanceof PointerEvent) Object.assign(line, { pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, button: e.button, buttons: e.buttons, x: r1(e.clientX), y: r1(e.clientY) })
    else if (e instanceof MouseEvent) Object.assign(line, { button: e.button, buttons: e.buttons, x: r1(e.clientX), y: r1(e.clientY) })
    if (typeof TouchEvent !== 'undefined' && e instanceof TouchEvent) {
      const t = (l: TouchList) => [...l].map((p) => ({ id: p.identifier, x: r1(p.clientX), y: r1(p.clientY) }))
      Object.assign(line, { touches: e.touches.length, changed: t(e.changedTouches) })
    }
    if (e.type === 'pointerdown' || e.type === 'click' || e.type === 'touchstart') {
      const p = e instanceof MouseEvent ? { x: e.clientX, y: e.clientY } : typeof TouchEvent !== 'undefined' && e instanceof TouchEvent && e.changedTouches[0] ? { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY } : null
      if (p && typeof document.elementFromPoint === 'function') line.hit = describe(document.elementFromPoint(p.x, p.y))
    }
    if (e.type === 'focusin') line.active = describe(document.activeElement)
    lines.set(e, line)
    push(line)
  }
  const onEventLast = (e: Event) => {
    const line = lines.get(e)
    if (line) line.preventedLast = e.defaultPrevented
  }
  const onSelection = () => {
    const s = document.getSelection()
    push({ kind: 'event', type: 'selectionchange', selection: s?.type ?? null, length: s?.toString().length ?? 0, anchor: describe(s?.anchorNode), focus: describe(s?.focusNode) })
  }
  const onPlain = (e: Event) => push({ kind: 'event', type: e.type, visibility: document.visibilityState })
  const onError = (e: ErrorEvent) => push({ kind: 'error', message: e.message, where: `${e.filename}:${e.lineno}:${e.colno}` })
  const onRejection = (e: PromiseRejectionEvent) => push({ kind: 'error', message: String(e.reason) })

  const types = [...POINTER, ...TOUCH, ...MOUSE, ...OTHER]
  // Passive: the log only looks, so it must not make the browser wait on it before scrolling or change what any gesture does.
  for (const type of types) {
    window.addEventListener(type, onEvent, { capture: true, passive: true })
    window.addEventListener(type, onEventLast, { capture: false, passive: true })
  }
  document.addEventListener('selectionchange', onSelection)
  for (const type of ['blur', 'focus', 'resize', 'pagehide', 'pageshow']) window.addEventListener(type, onPlain)
  document.addEventListener('visibilitychange', onPlain)
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)

  setDebugSink((source, what, detail) => push({ kind: 'note', source, what, ...detail }))

  // The editor state the bugs are about: the stage, the selection, the ring, the drawer, the views and the gizmo mode.
  const unsubscribe = useEditorStore.subscribe((s, prev) => {
    const changed: Line = {}
    if (s.stage !== prev.stage) changed.stage = s.stage
    if (s.selectedId !== prev.selectedId) changed.selectedId = s.selectedId
    if (s.ring !== prev.ring) changed.ring = s.ring ? { kind: s.ring.kind, nodeId: s.ring.nodeId, pointerId: s.ring.pointerId } : null
    if (s.drawer !== prev.drawer) changed.drawer = s.drawer
    if (s.viewLayout !== prev.viewLayout) changed.viewLayout = s.viewLayout
    if (s.gizmoMode !== prev.gizmoMode) changed.gizmoMode = s.gizmoMode
    if (s.editorProjection !== prev.editorProjection) changed.editorProjection = s.editorProjection
    if (Object.keys(changed).length > 0) push({ kind: 'state', ...changed })
  })

  const badge = document.createElement('div')
  badge.setAttribute('aria-hidden', 'true')
  badge.style.cssText =
    'position:fixed;left:4px;bottom:4px;z-index:2147483647;pointer-events:none;user-select:none;-webkit-user-select:none;font:11px/1.3 monospace;color:#fff;background:rgba(0,0,0,.6);padding:2px 6px;border-radius:4px'
  const showBadge = () => {
    badge.textContent = `debug ${session}: ${sent} sent${queue.length ? `, ${queue.length} waiting` : ''}${failed ? `, NOT SENT: ${failed}` : ''}`
  }
  const addBadge = () => {
    document.body.appendChild(badge)
    showBadge()
  }
  if (document.body) addBadge()
  else window.addEventListener('DOMContentLoaded', addBadge, { once: true })

  push({
    kind: 'meta',
    href: location.href,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    window: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    visualViewport: window.visualViewport ? { width: window.visualViewport.width, height: window.visualViewport.height, offsetTop: window.visualViewport.offsetTop } : null,
    coarse: typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)').matches : null,
  })

  let sending = false
  const flush = () => {
    if (sending || queue.length === 0) return
    sending = true
    const take = queue.splice(0, 2000)
    const body = JSON.stringify({ session, batch: batch++, lines: take })
    // text/plain makes it a simple request: no CORS preflight to the collector.
    fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        sent += take.length
        failed = null
      })
      .catch((err: unknown) => {
        queue.unshift(...take)
        failed = err instanceof Error ? err.message : String(err)
      })
      .finally(() => {
        sending = false
        showBadge()
      })
  }
  const timer = setInterval(flush, 500)
  const onHide = () => {
    if (queue.length > 0) navigator.sendBeacon?.(url, JSON.stringify({ session, batch: batch++, lines: queue.splice(0) }))
  }
  window.addEventListener('pagehide', onHide)

  return () => {
    clearInterval(timer)
    flush()
    setDebugSink(null)
    unsubscribe()
    for (const type of types) {
      window.removeEventListener(type, onEvent, { capture: true })
      window.removeEventListener(type, onEventLast, { capture: false })
    }
    document.removeEventListener('selectionchange', onSelection)
    for (const type of ['blur', 'focus', 'resize', 'pagehide', 'pageshow']) window.removeEventListener(type, onPlain)
    document.removeEventListener('visibilitychange', onPlain)
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
    window.removeEventListener('pagehide', onHide)
    badge.remove()
  }
}
