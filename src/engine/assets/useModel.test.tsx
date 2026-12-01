// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import * as THREE from 'three'
import { AssetError, type AssetCache, type ModelTemplate } from './assetCache'
import { noEnvironments } from './cacheFakes'
import { useModel } from './useModel'

const template = (): ModelTemplate => ({ scene: new THREE.Group(), size: new THREE.Vector3(1, 1, 1), box: { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } } })

/** A cache that only counts: references per id, and how many times each was acquired. */
function fakeCache(acquire: (id: string) => Promise<ModelTemplate> = () => Promise.resolve(template())) {
  const refs = new Map<string, number>()
  const acquired: string[] = []
  const cache: AssetCache = {
    acquireModel: (id) => {
      acquired.push(id)
      refs.set(id, (refs.get(id) ?? 0) + 1)
      return acquire(id).catch((e: unknown) => {
        refs.set(id, (refs.get(id) ?? 1) - 1)
        throw e
      })
    },
    releaseModel: (id) => void refs.set(id, (refs.get(id) ?? 0) - 1),
    stats: () => ({ models: 0, references: [...refs.values()].reduce((a, b) => a + b, 0) }),
    ...noEnvironments,
  }
  return { cache, refs, acquired }
}

it('is loading, then ready, and holds one reference while mounted', async () => {
  const { cache, refs } = fakeCache()
  const { result, unmount } = renderHook(() => useModel(cache, 'a'))
  expect(result.current.status).toBe('loading')
  await waitFor(() => expect(result.current.status).toBe('ready'))
  expect(refs.get('a')).toBe(1)
  unmount()
  expect(refs.get('a')).toBe(0)
})

it('keeps exactly one reference through a StrictMode double mount', async () => {
  const { cache, refs } = fakeCache()
  const { result, unmount } = renderHook(() => useModel(cache, 'a'), { wrapper: StrictMode })
  await waitFor(() => expect(result.current.status).toBe('ready'))
  expect(refs.get('a')).toBe(1)
  unmount()
  expect(refs.get('a')).toBe(0)
})

it('remounting acquires again after the release', async () => {
  const { cache, refs, acquired } = fakeCache()
  const first = renderHook(() => useModel(cache, 'a'))
  await waitFor(() => expect(first.result.current.status).toBe('ready'))
  first.unmount()
  const second = renderHook(() => useModel(cache, 'a'))
  await waitFor(() => expect(second.result.current.status).toBe('ready'))
  expect(acquired).toEqual(['a', 'a'])
  expect(refs.get('a')).toBe(1)
  second.unmount()
  expect(refs.get('a')).toBe(0)
})

it('an asset id change releases the old model, acquires the new one and shows loading in between', async () => {
  const { cache, refs } = fakeCache()
  const { result, rerender, unmount } = renderHook(({ id }) => useModel(cache, id), { initialProps: { id: 'a' } })
  await waitFor(() => expect(result.current.status).toBe('ready'))
  rerender({ id: 'b' })
  expect(result.current.status).toBe('loading')
  expect(refs.get('a')).toBe(0)
  expect(refs.get('b')).toBe(1)
  await waitFor(() => expect(result.current.status).toBe('ready'))
  unmount()
  expect(refs.get('b')).toBe(0)
})

it('releases a still-pending acquire on unmount and ignores its result', async () => {
  let finish!: (t: ModelTemplate) => void
  const { cache, refs } = fakeCache(() => new Promise((r) => (finish = r)))
  const { result, unmount } = renderHook(() => useModel(cache, 'a'))
  unmount()
  expect(refs.get('a')).toBe(0)
  finish(template())
  await Promise.resolve()
  expect(result.current.status).toBe('loading')
  expect(refs.get('a')).toBe(0)
})

it('reports the error code and holds no reference after a failed load', async () => {
  const { cache, refs } = fakeCache(() => Promise.reject(new AssetError('missing', 'gone')))
  const { result, unmount } = renderHook(() => useModel(cache, 'a'))
  await waitFor(() => expect(result.current).toEqual({ status: 'error', code: 'missing' }))
  unmount()
  expect(refs.get('a')).toBe(0)
})

it('without a cache the model stays loading (not missing), as one stable object', () => {
  const { result, rerender } = renderHook(() => useModel(null, 'a'))
  const first = result.current
  expect(first).toEqual({ status: 'loading' })
  rerender()
  expect(result.current).toBe(first)
})

it('retries at once when the source arrived while the rejected lookup was on its way', async () => {
  // The source is set in the same stretch of code as the acquire call, before the rejection reaches the hook: there is nothing to subscribe for.
  let hasSource = false
  let acquires = 0
  const { cache } = fakeCache()
  const racing: AssetCache = {
    ...cache,
    hasBlobSource: () => hasSource,
    acquireModel: () => {
      acquires++
      if (acquires === 1) {
        hasSource = true
        return Promise.reject(new AssetError('unavailable', 'no storage yet'))
      }
      return Promise.resolve(template())
    },
  }
  const { result } = renderHook(() => useModel(racing, 'a'))
  await waitFor(() => expect(result.current.status).toBe('ready'))
  expect(acquires).toBe(2)
})
