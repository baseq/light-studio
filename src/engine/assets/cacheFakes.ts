import { AssetError, type AssetCache } from './assetCache'

/** For test doubles of `AssetCache` that only care about models: the environment half, which refuses every request. */
export const noEnvironments: Pick<AssetCache, 'acquireEnvironment' | 'releaseEnvironment' | 'environmentStats'> = {
  acquireEnvironment: () => Promise.reject(new AssetError('missing', 'no environments in this test')),
  releaseEnvironment: () => {},
  environmentStats: () => ({ environments: 0, references: 0 }),
}
