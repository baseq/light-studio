export const ASSET_GC_MARKS_KEY = 'light-studio:assetGcMarks'

/** When each stored blob was first seen unreferenced. */
export type Marks = Record<string, number>

/** Null: localStorage cannot be read, so nothing may be removed. An unparsable value is replaced by fresh marks. */
export function loadMarks(): Marks | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(ASSET_GC_MARKS_KEY)
  } catch {
    return null
  }
  if (raw === null) return {}
  try {
    const v: unknown = JSON.parse(raw)
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((t) => typeof t === 'number' && Number.isFinite(t))) return { ...(v as Marks) }
  } catch {
    // fall through to fresh marks
  }
  return {}
}

export function saveMarks(marks: Marks): boolean {
  try {
    localStorage.setItem(ASSET_GC_MARKS_KEY, JSON.stringify(marks))
    return true
  } catch {
    return false
  }
}

/** A blob that was just stored again is in use: it starts a fresh wait. Best effort; the stored time guards too. */
export function forgetMark(id: string): void {
  try {
    const marks = loadMarks()
    if (marks && Object.hasOwn(marks, id)) {
      delete marks[id]
      saveMarks(marks)
    }
  } catch {
    // localStorage unavailable: collection will not remove anything either
  }
}
