import { useEffect, useState } from 'react'
import { AssetError, type AssetCache, type AssetErrorCode, type ModelTemplate } from './assetCache'

export type ModelState =
  | { status: 'loading' }
  | { status: 'ready'; template: ModelTemplate }
  | { status: 'error'; code: AssetErrorCode }

const LOADING: ModelState = { status: 'loading' }

type Settled = { cache: AssetCache; assetId: string; state: ModelState }

/**
 * Holds one reference to the model while mounted. Every acquire is paired with exactly one release, in the effect's
 * cleanup, so React StrictMode's mount, unmount, mount leaves one reference. An acquire that rejected holds none.
 */
export function useModel(cache: AssetCache | null, assetId: string): ModelState {
  const [settled, setSettled] = useState<Settled | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!cache) return
    let current = true
    let held = true
    let unsubscribe = () => {}
    cache.acquireModel(assetId).then(
      (template) => current && setSettled({ cache, assetId, state: { status: 'ready', template } }),
      (e: unknown) => {
        held = false
        // No storage right now is not a missing file: stay loading; a new cache (storage is back) re-runs this effect.
        if (e instanceof AssetError && e.code === 'unavailable') {
          // Look again when the cache is given a source (the same cache lives for the whole app: no remount).
          // (A source that arrived while the rejection was on its way has nothing left to announce: look again now.)
          if (cache.hasBlobSource()) {
            if (current) setRetry((n) => n + 1)
            return
          }
          unsubscribe = cache.subscribeSource(() => {
            unsubscribe()
            if (current) setRetry((n) => n + 1)
          })
          return
        }
        if (current) setSettled({ cache, assetId, state: { status: 'error', code: e instanceof AssetError ? e.code : 'invalid' } })
      },
    )
    return () => {
      current = false
      unsubscribe()
      if (held) cache.releaseModel(assetId)
    }
  }, [cache, assetId, retry])
  // No asset source (storage unavailable, or the scene is not being saved) is not a missing file: nothing can be said yet.
  if (!cache) return LOADING
  // A result for another cache or asset is stale: the new one is loading.
  return settled && settled.cache === cache && settled.assetId === assetId ? settled.state : LOADING
}
