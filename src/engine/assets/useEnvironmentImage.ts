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
  useEffect(() => {
    if (!cache || source.kind === 'none') return
    let current = true
    let held = true
    cache.acquireEnvironment(source).then(
      (image) => current && setSettled({ cache, source, state: { status: 'ready', image } }),
      (e: unknown) => {
        held = false
        if (e instanceof AssetError && e.code === 'unavailable') return // no storage right now: stay loading
        console.error('The environment image could not be loaded', e)
        if (current) setSettled({ cache, source, state: { status: 'error', code: e instanceof AssetError ? e.code : 'invalid' } })
      },
    )
    return () => {
      current = false
      if (held) cache.releaseEnvironment(source)
    }
  }, [cache, source])
  if (source.kind === 'none') return NONE
  if (!cache) return LOADING
  return settled && settled.cache === cache && settled.source === source ? settled.state : LOADING
}
