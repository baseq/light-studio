/**
 * Notes for the on-device event log (`?debug`, see src/app/debugLog.ts): the hold detector, the gizmo, the orbit and the viewport say what
 * they decided, next to the raw pointer and touch events the log records. Without `?debug` no sink is set and a note does nothing (the
 * detail is built only when there is a sink to take it).
 */
export type DebugSink = (source: string, what: string, detail?: Record<string, unknown>) => void

let sink: DebugSink | null = null

/** Sets (or, with null, clears) where notes go. */
export function setDebugSink(s: DebugSink | null): void {
  sink = s
}

/** Whether notes are being taken. */
export function debugging(): boolean {
  return sink !== null
}

/** Records a decision; `detail` is a function so nothing is built while no one is listening. */
export function debugNote(source: string, what: string, detail?: () => Record<string, unknown>): void {
  if (sink) sink(source, what, detail?.())
}
