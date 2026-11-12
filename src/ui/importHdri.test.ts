import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { importHdriFile, MAX_HDRI_BYTES, type ImportHdriDeps } from './importHdri'

const S = () => useDocumentStore.getState()

const hash = async (data: ArrayBuffer): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('')

function setup(over: Partial<ImportHdriDeps> = {}) {
  const blobs = new Map<string, Blob>()
  const state: { failWith: unknown } = { failWith: null }
  const deps: ImportHdriDeps = {
    assets: {
      async put(id, data) {
        if (state.failWith) throw state.failWith
        blobs.set(id, data)
      },
    },
    parseHdri: async (data) => {
      if (new TextDecoder().decode(data) !== 'sky') throw new Error('not an hdri')
      return { ext: 'hdr', upIrradiance: 3.5 }
    },
    hash,
    ...over,
  }
  return { blobs, state, deps }
}

beforeEach(() => {
  S().load(createEmptyScene('t', 0))
  S().setReadOnly(false)
})

it('stores the file, records its irradiance and makes it the environment in one undo step', async () => {
  const { blobs, deps } = setup()
  const r = await importHdriFile(new File(['sky'], 'studio.hdr'), deps)
  expect(r.ok).toBe(true)
  const id = (r as { assetId: string }).assetId
  expect(blobs.has(id)).toBe(true)
  expect(S().doc.assets[id]).toEqual({ id, kind: 'hdri', name: 'studio.hdr', ext: 'hdr', bytes: 3, upIrradiance: 3.5 })
  expect(S().doc.environment.source).toEqual({ kind: 'asset', assetId: id })
  expect(S().doc.environment.illuminanceLux).toBe(10000) // it was 0
  S().undo()
  expect(S().doc.environment.source).toEqual({ kind: 'none' })
  expect(S().doc.assets[id]).toBeUndefined()
  expect(S().canUndo).toBe(false)
})

it('keeps an illuminance the user already set', async () => {
  S().apply((d) => void (d.environment.illuminanceLux = 300))
  await importHdriFile(new File(['sky'], 'a.hdr'), setup().deps)
  expect(S().doc.environment.illuminanceLux).toBe(300)
})

it('refuses a file that is not an HDRI and changes nothing', async () => {
  const { blobs, deps } = setup()
  const before = S().doc
  expect(await importHdriFile(new File(['nope'], 'a.hdr'), deps)).toEqual({ ok: false, message: 'That file could not be read as an HDRI image.' })
  expect(S().doc).toBe(before)
  expect(blobs.size).toBe(0)
})

it('refuses a file over 100 MB, an all-dark image, a read-only scene and a full disk', async () => {
  const big = new File(['sky'], 'big.hdr')
  Object.defineProperty(big, 'size', { value: MAX_HDRI_BYTES + 1 })
  expect(await importHdriFile(big, setup().deps)).toEqual({ ok: false, message: 'That file is larger than 100 MB.' })
  expect(await importHdriFile(new File(['sky'], 'a.hdr'), setup({ parseHdri: async () => ({ ext: 'hdr', upIrradiance: 0 }) }).deps)).toMatchObject({ ok: false })
  S().setReadOnly(true)
  expect(await importHdriFile(new File(['sky'], 'a.hdr'), setup().deps)).toEqual({ ok: false, message: 'This scene cannot be changed right now.' })
  S().setReadOnly(false)
  const full = setup()
  full.state.failWith = new DOMException('full', 'QuotaExceededError')
  expect(await importHdriFile(new File(['sky'], 'a.hdr'), full.deps)).toEqual({ ok: false, message: 'There is not enough storage space for that file.' })
  expect(Object.keys(S().doc.assets)).toHaveLength(0)
})
