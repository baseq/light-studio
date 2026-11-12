import { useEffect, useState } from 'react'
import type { EnvironmentSource } from '../../core/schema/types'
import { AssetError, type AssetCache, type AssetErrorCode, type EnvironmentImage } from './assetCache'

export type EnvironmentState =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; image: EnvironmentImage }
  | { status: 'error'; code: AssetErrorCode }

const NONE: EnvironmentState = { status: 'none' }
const LOADING: EnvironmentState = { status: 'loading' }

type Settled = { cache: AssetCache; source: EnvironmentSource; state: EnvironmentState }

/**
 * Holds one reference to the source's image while mounted, like `useModel`: every acquire is paired with one release in the effect's
 * cleanup. `source` must keep its identity while it means the same environment (the caller memoises it).
 */
export function useEnvironmentImage(cache: AssetCache | null, source: EnvironmentSource): EnvironmentState {
  const [settled, setSettled] = useState<Settled | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!cache || source.kind === 'none') return
    let current = true
    let held = true
    let unsubscribe = () => {}
    cache.acquireEnvironment(source).then(
      (image) => current && setSettled({ cache, source, state: { status: 'ready', image } }),
      (e: unknown) => {
        held = false
        if (e instanceof AssetError && e.code === 'unavailable') {
          // No storage right now: stay loading, and look again when the cache is given a source.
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
        console.error('The environment image could not be loaded', e)
        if (current) setSettled({ cache, source, state: { status: 'error', code: e instanceof AssetError ? e.code : 'invalid' } })
      },
    )
    return () => {
      current = false
      unsubscribe()
      if (held) cache.releaseEnvironment(source)
    }
  }, [cache, source, retry])
  if (source.kind === 'none') return NONE
  if (!cache) return LOADING
  return settled && settled.cache === cache && settled.source === source ? settled.state : LOADING
}
