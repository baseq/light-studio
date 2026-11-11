import { createContext, useContext, type ReactNode } from 'react'
import type { AssetCache } from './assetCache'

const AssetCacheContext = createContext<AssetCache | null>(null)

/** Makes the app's one asset cache (created in app/, which knows where the files are stored) available to the viewport. */
export function AssetCacheProvider({ cache, children }: { cache: AssetCache | null; children: ReactNode }) {
  return <AssetCacheContext.Provider value={cache}>{children}</AssetCacheContext.Provider>
}

export function useAssetCache(): AssetCache | null {
  return useContext(AssetCacheContext)
}
