import { parseScene } from '../core/schema/parse'
import { referencedAssetIds } from '../core/scene/edit'
import { removeUnreferencedAssets } from './assetGc'
import { createIdbAssets, IDB_ASSETS_DATABASE } from './idbAssets'
import { createIdbStorage, IDB_SCENES_DATABASE } from './idbStorage'
import { createMemoryAssets } from './memoryAssets'
import { createOpfsAssets } from './opfsAssets'
import { createOpfsStorage } from './opfsStorage'
import { sha256Hex } from './sha256'
import { StorageError, type AppStorage } from './types'

export { createIdbAssets, createIdbStorage, IDB_ASSETS_DATABASE, IDB_SCENES_DATABASE, createMemoryAssets, createOpfsAssets, createOpfsStorage, removeUnreferencedAssets, sha256Hex }
export * from './types'

/** The backend last opened successfully, so a transient failure or a new browser feature never silently swaps it. */
export const BACKEND_KEY = 'light-studio:storageBackend'
type Backend = 'opfs' | 'idb'

/** Errors a browser raises when the user or a policy blocks site data. */
const DENIAL_NAMES = new Set(['SecurityError', 'NotAllowedError', 'InvalidStateError'])

function isDenial(e: unknown): boolean {
  return typeof e === 'object' && e !== null && DENIAL_NAMES.has((e as { name?: unknown }).name as string)
}

function rememberedBackend(): Backend | null {
  try {
    const v = localStorage.getItem(BACKEND_KEY)
    return v === 'opfs' || v === 'idb' ? v : null
  } catch {
    return null
  }
}

function rememberBackend(b: Backend): void {
  try {
    localStorage.setItem(BACKEND_KEY, b)
  } catch {
    // Without the memory a later boot may pick differently; nothing else depends on it.
  }
}

/**
 * Ids of scenes deleted on IndexedDB while the move to OPFS is pending. An earlier, incomplete copy may have put them in OPFS already;
 * the copy skips them and removes those copies, and the list is cleared once OPFS is recorded. Best effort: without localStorage a
 * deletion still succeeds, and the scene may then come back when the move completes.
 */
export const PENDING_MOVE_DELETIONS_KEY = 'light-studio:pendingMoveDeletions'

function pendingMoveDeletions(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PENDING_MOVE_DELETIONS_KEY) ?? '[]')
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function recordPendingMoveDeletion(id: string): void {
  try {
    localStorage.setItem(PENDING_MOVE_DELETIONS_KEY, JSON.stringify([...pendingMoveDeletions(), id].filter((x, i, all) => all.indexOf(x) === i)))
  } catch {
    // The deletion stands; the scene may come back when the move completes.
  }
}

function clearPendingMoveDeletions(): void {
  try {
    localStorage.removeItem(PENDING_MOVE_DELETIONS_KEY)
  } catch {
    // Harmless: the ids are of deleted scenes.
  }
}

/**
 * IndexedDB storage whose deletions are remembered for a later move to OPFS: a copy an earlier, failed move made of a deleted scene must
 * not bring it back. Used for every IndexedDB run on a browser that supports OPFS; a deletion is recorded once it has succeeded.
 */
function recordingDeletions(idb: AppStorage): AppStorage {
  return { ...idb, scenes: { ...idb.scenes, remove: async (id: string) => (await idb.scenes.remove(id), recordPendingMoveDeletion(id)) } }
}

function opfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  )
}

/** Opens OPFS for real: the listings read (and if needed create) the scenes and assets folders. */
async function openOpfs(): Promise<{ storage: AppStorage; root: FileSystemDirectoryHandle }> {
  const root = await navigator.storage.getDirectory()
  const storage = { scenes: createOpfsStorage(root), assets: createOpfsAssets(root) }
  await Promise.all([storage.scenes.list(), storage.assets.list()])
  return { storage, root }
}

/**
 * A file at the OPFS root, written once the IndexedDB scenes have all been copied into OPFS, and again after each catch-up copy (it holds
 * the date). While it exists only IndexedDB scenes modified at or after that date are copied, whatever localStorage says: clearing localStorage alone forgets that OPFS is the
 * backend, and a full copy would then bring back IndexedDB scenes the user has since deleted in OPFS; but a scene made or edited on
 * IndexedDB after the move (a session that fell back to IndexedDB because OPFS would not open) must still reach OPFS. The IndexedDB data
 * itself is never deleted (safer).
 */
export const MOVE_MARKER_FILE = '.moved-from-idb'

/** When the move completed (ms), from the marker's text, else its file time; null when there is no marker (or it cannot be read). */
async function moveMarkedAt(root: FileSystemDirectoryHandle): Promise<number | null> {
  try {
    const file = await (await root.getFileHandle(MOVE_MARKER_FILE)).getFile()
    const written = Date.parse(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/.exec(await file.text())?.[0] ?? '')
    return Number.isFinite(written) ? written : file.lastModified
  } catch {
    return null // NotFoundError, or unreadable: the copy runs as it always did
  }
}

/** Best effort: without the marker, a later boot that has lost localStorage copies everything again (deleted scenes may return; nothing is lost). */
async function markMoved(root: FileSystemDirectoryHandle): Promise<void> {
  try {
    const file = await root.getFileHandle(MOVE_MARKER_FILE, { create: true })
    const w = await file.createWritable()
    await w.write(`Scenes and assets moved from IndexedDB to OPFS on ${new Date(Date.now()).toISOString()}\n`)
    await w.close()
  } catch (e) {
    console.warn(`Could not write the OPFS move marker: ${String(e)}`)
  }
}

/**
 * Copies IndexedDB scenes and asset blobs that OPFS does not have (by id). The IndexedDB copies are kept.
 * Blobs go first, so a copied scene never lacks its blobs. Any failure rejects; what was copied stays, so the next attempt resumes.
 * An OPFS scene is replaced only by a newer IndexedDB one, and only when IndexedDB is the remembered backend: after a failed copy the
 * user works on IndexedDB, and an edit made there to a scene copied before the failure must not be lost to the stale copy. With nothing
 * remembered (localStorage unwritable, say) the copy runs at every start and the comparison rests on the device clock, so an OPFS scene is
 * never replaced. A blob is never replaced (its id is its content). A scene deleted on IndexedDB while the move was pending is never copied.
 *
 * `movedAt` (the marker's date, after a completed move): only scenes modified at or after it are copied (a catch-up copy: scenes made or
 * edited on IndexedDB since, in a session that fell back to it), with the same rule for an id OPFS already has as above (replaced only by a
 * newer IndexedDB copy, and only when IndexedDB is the remembered backend: the user's latest work is what they last saw), the blobs they
 * use first (all missing blobs if one cannot be parsed); OPFS scenes are never removed.
 */
async function copyIdbInto(opfs: AppStorage, idbIsCurrent: boolean, movedAt: number | null = null): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  // Opening a database that does not exist creates it, which costs a round trip and disk work on every fresh
  // browser's first boot: ask which ones exist (where the browser can say) and open only those.
  const existing = await indexedDB.databases?.().then((all) => new Set(all.map((d) => d.name))).catch(() => undefined)
  const hasScenes = !existing || existing.has(IDB_SCENES_DATABASE)
  const hasAssets = !existing || existing.has(IDB_ASSETS_DATABASE)
  const idbAssets = createIdbAssets()
  const idb = createIdbStorage()
  const [blobIds, summaries] = await Promise.all([hasAssets ? idbAssets.list() : [], hasScenes ? idb.list() : []])
  const deleted = pendingMoveDeletions()
  if (movedAt === null) for (const id of deleted) await opfs.scenes.remove(id) // copied by an earlier attempt, then deleted on IndexedDB
  if (blobIds.length === 0 && summaries.length === 0) return // nothing to copy: spare OPFS the listing
  const putMissingBlobs = async (ids: Iterable<string>) => {
    for (const id of ids) {
      if (await opfs.assets.has(id)) continue
      await opfs.assets.put(id, await idbAssets.get(id))
    }
  }
  if (movedAt !== null) {
    const have = new Map((await opfs.scenes.list()).map((s) => [s.id, s.modified]))
    const scenes: { summary: (typeof summaries)[number]; text: string }[] = []
    for (const summary of summaries) {
      // A tie is copied: hiding a scene costs more than copying one twice.
      if (summary.modified < movedAt || deleted.has(summary.id)) continue
      const opfsModified = have.get(summary.id)
      if (opfsModified !== undefined && (!idbIsCurrent || opfsModified >= summary.modified)) continue
      scenes.push({ summary, text: await idb.read(summary.id) })
    }
    if (scenes.length === 0) return
    const used = new Set<string>()
    let allBlobs = false
    for (const { text } of scenes) {
      const parsed = parseScene(text)
      if (!parsed.ok) allBlobs = true
      else for (const a of [...Object.keys(parsed.doc.assets), ...referencedAssetIds(parsed.doc)]) used.add(a)
    }
    const stored = new Set(blobIds)
    await putMissingBlobs(allBlobs ? blobIds : [...used].filter((id) => stored.has(id)))
    for (const { summary, text } of scenes) await opfs.scenes.write(summary, text)
    return
  }
  await putMissingBlobs(blobIds)
  const have = new Map((await opfs.scenes.list()).map((s) => [s.id, s.modified]))
  for (const summary of summaries) {
    if (deleted.has(summary.id)) continue
    const opfsModified = have.get(summary.id)
    if (opfsModified !== undefined && (!idbIsCurrent || opfsModified >= summary.modified)) continue
    await opfs.scenes.write(summary, await idb.read(summary.id))
  }
}

async function openIdb(): Promise<AppStorage> {
  if (typeof indexedDB === 'undefined') throw new StorageError('unavailable', 'No supported storage is available')
  const storage = { scenes: createIdbStorage(), assets: createIdbAssets() }
  try {
    await Promise.all([storage.scenes.list(), storage.assets.list()])
  } catch (e) {
    if (isDenial(e)) throw new StorageError('unavailable', 'This browser is not allowing storage')
    throw new StorageError('failed', `Could not open IndexedDB: ${String(e)}`)
  }
  return storage
}

/**
 * The opened storage. `movePending`: the scenes kept in IndexedDB could not all be copied to OPFS this time; the copy is tried
 * again at the next open. The storage is then IndexedDB, where every scene is.
 */
export type OpenedStorage = AppStorage & { movePending?: boolean }

/**
 * Opens the scene and asset storage: OPFS where the browser supports it, else IndexedDB.
 * Rejects StorageError('unavailable') when storage is absent or denied, and StorageError('failed')
 * for any other failure, including OPFS failing after it was used before (falling back would hide every scene).
 * A copy of the IndexedDB scenes into OPFS that does not finish (a full disk, an unreadable record) opens IndexedDB instead,
 * with `movePending`, and records nothing new, so the next open resumes the copy where it stopped. If IndexedDB then cannot be
 * opened, the open fails when IndexedDB was the remembered backend, and runs on OPFS only when no backend was ever remembered.
 * A completed copy leaves (or moves on) a marker in OPFS (MOVE_MARKER_FILE); with it, only IndexedDB scenes modified since are copied, even when localStorage has lost
 * which backend was used.
 */
export async function openStorage(): Promise<OpenedStorage> {
  const remembered = rememberedBackend()
  let storage: OpenedStorage | undefined
  if (opfsSupported()) {
    let opfs: AppStorage | undefined
    let root: FileSystemDirectoryHandle | undefined
    try {
      const opened = await openOpfs()
      opfs = opened.storage
      root = opened.root
    } catch (e) {
      if (remembered === 'opfs') throw new StorageError('failed', `Could not open OPFS: ${String(e)}`)
      // First use, or IndexedDB was used before: fall back to IndexedDB.
    }
    if (opfs && remembered === 'opfs') storage = opfs
    else if (opfs && root) {
      // A marker: the move completed before and localStorage has forgotten it. Only scenes made or edited on IndexedDB since are copied.
      const movedAt = await moveMarkedAt(root)
      try {
        await copyIdbInto(opfs, remembered === 'idb', movedAt)
        // Written after the first move and moved on after each catch-up copy: a scene it copied and the user then deletes in OPFS is older
        // than the marker, so another localStorage-only clear does not bring it back.
        await markMoved(root)
        rememberBackend('opfs')
        clearPendingMoveDeletions()
        storage = opfs
      } catch (copyError) {
        // Opening OPFS without every scene would hide them: work on IndexedDB, where every scene is, and try again next time.
        console.warn(`Could not copy the scenes from IndexedDB to OPFS: ${String(copyError)}`)
        try {
          storage = { ...recordingDeletions(await openIdb()), movePending: true }
          rememberBackend('idb')
        } catch (idbError) {
          // IndexedDB cannot be opened at all. When it was the backend before, its scenes are the current ones and OPFS may hold stale
          // copies of some of them: editing those would lose the IndexedDB edits once the move completes, so fail (Retry) as for OPFS.
          if (remembered === 'idb') throw new StorageError('failed', `Could not open IndexedDB, where the scenes are: ${String(idbError)}`)
          // Never remembered: a first run with nothing to copy. OPFS is the only usable store; nothing is recorded, so the copy is
          // tried again next time.
          console.warn(`Could not open IndexedDB: ${String(idbError)}`)
          storage = opfs
        }
      }
    }
  } else if (remembered === 'opfs') {
    throw new StorageError('failed', 'OPFS was used before but is no longer available')
  }
  if (!storage) {
    // On a browser that supports OPFS (it failed to open this time), a move may follow later: remember deletions for it.
    const idb = await openIdb()
    storage = opfsSupported() ? recordingDeletions(idb) : idb
    rememberBackend('idb')
  }
  try {
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined)
  } catch {
    // persist() is best effort
  }
  return storage
}
