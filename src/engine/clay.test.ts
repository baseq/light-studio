import * as THREE from 'three'
import { applyClay, CLAY, clayMaterialFor, disposeClayFor } from './clay'

describe('clay materials', () => {
  it('builds one clay material per original and keeps its normal map and side', () => {
    const normalMap = new THREE.Texture()
    const original = new THREE.MeshStandardMaterial({ color: 'red', roughness: 0.1, metalness: 1, emissive: 'blue', map: new THREE.Texture(), side: THREE.DoubleSide, normalMap, transparent: true, opacity: 0.4 })
    original.normalScale.set(0.5, 2)
    const clay = clayMaterialFor(original) as THREE.MeshStandardMaterial
    expect(clay).not.toBe(original)
    expect(clay.normalMap).toBe(normalMap)
    expect(clay.normalScale.toArray()).toEqual([0.5, 2])
    expect(clay.side).toBe(THREE.DoubleSide)
    expect(clay.map).toBeNull()
    expect(clay.roughness).toBe(CLAY.roughness)
    expect(clay.metalness).toBe(CLAY.metalness)
    expect(clay.emissive.getHex()).toBe(0)
    expect(clay.transparent).toBe(false)
    expect(clay.color.getHexString(THREE.SRGBColorSpace)).toBe('808080') // read as sRGB
    expect(clay.color.r).toBeCloseTo(0.216, 2)
    expect(original.color.getHexString()).toBe('ff0000') // untouched
  })

  it('keeps the alpha map of a cut-out only', () => {
    const alphaMap = new THREE.Texture()
    const cut = clayMaterialFor(new THREE.MeshStandardMaterial({ alphaMap, alphaTest: 0.5 })) as THREE.MeshStandardMaterial
    expect(cut.alphaMap).toBe(alphaMap)
    expect(cut.alphaTest).toBe(0.5)
    const blended = clayMaterialFor(new THREE.MeshStandardMaterial({ alphaMap, transparent: true })) as THREE.MeshStandardMaterial
    expect(blended.alphaMap).toBeNull()
  })

  it('returns the same clay material for the same original', () => {
    const original = new THREE.MeshStandardMaterial()
    expect(clayMaterialFor(original)).toBe(clayMaterialFor(original))
    expect(clayMaterialFor(new THREE.MeshStandardMaterial())).not.toBe(clayMaterialFor(original))
  })

  it('disposeClayFor disposes and forgets it', () => {
    const original = new THREE.MeshStandardMaterial()
    const first = clayMaterialFor(original)
    const dispose = vi.spyOn(first, 'dispose')
    const originalDispose = vi.spyOn(original, 'dispose')
    disposeClayFor(original)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(originalDispose).not.toHaveBeenCalled()
    expect(clayMaterialFor(original)).not.toBe(first)
    disposeClayFor(new THREE.MeshStandardMaterial()) // nothing to forget: no error
  })
})

describe('applyClay', () => {
  it('swaps the materials of the meshes under a root, single and multi-material, and restores the originals', () => {
    const a = new THREE.MeshStandardMaterial({ color: 'red' })
    const b = new THREE.MeshStandardMaterial({ color: 'green' })
    const c = new THREE.MeshBasicMaterial({ color: 'blue' })
    const single = new THREE.Mesh(new THREE.BufferGeometry(), a)
    const multi = new THREE.Mesh(new THREE.BufferGeometry(), [b, c])
    const root = new THREE.Group().add(single, multi)
    applyClay(root, true)
    expect(single.material).toBe(clayMaterialFor(a))
    expect(multi.material).toEqual([clayMaterialFor(b), clayMaterialFor(c)])
    applyClay(root, true) // idempotent: the originals are not forgotten
    applyClay(root, false)
    expect(single.material).toBe(a)
    expect(multi.material).toEqual([b, c])
    expect(a.color.getHexString()).toBe('ff0000')
  })
})
