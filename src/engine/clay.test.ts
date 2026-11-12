import * as THREE from 'three'
import { applyClay, CLAY, clayMaterialFor, disposeClayFor, resumeClay, suspendClay } from './clay'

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

  it('keeps a cut-out made from the base-colour alpha (glTF MASK, alphaHash too): the same map object and threshold, still clay grey, its own program', () => {
    const map = new THREE.Texture()
    const mask = new THREE.MeshStandardMaterial({ color: 'red', map, alphaTest: 0.5 })
    const clay = clayMaterialFor(mask) as THREE.MeshStandardMaterial
    expect(clay.map).toBe(map)
    expect(clay.alphaTest).toBe(0.5)
    expect(clay.color.getHexString(THREE.SRGBColorSpace)).toBe('808080')
    expect(clay.customProgramCacheKey()).not.toBe(clayMaterialFor(new THREE.MeshStandardMaterial()).customProgramCacheKey())
    const hash = clayMaterialFor(new THREE.MeshStandardMaterial({ map, alphaHash: true })) as THREE.MeshStandardMaterial
    expect(hash.map).toBe(map)
    expect(hash.alphaHash).toBe(true)
    // The patched shader takes the map's alpha and not its colour.
    const shader = { fragmentShader: 'a\n#include <map_fragment>\nb' } as THREE.WebGLProgramParametersWithUniforms
    clay.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).toContain('diffuseColor.a *= texture2D( map, vMapUv ).a;')
    expect(shader.fragmentShader).not.toContain('diffuseColor *=')
  })

  it('gives no map to an original without a cut-out', () => {
    const map = new THREE.Texture()
    expect((clayMaterialFor(new THREE.MeshStandardMaterial({ map })) as THREE.MeshStandardMaterial).map).toBeNull()
    expect((clayMaterialFor(new THREE.MeshStandardMaterial({ map, transparent: true, opacity: 0.5 })) as THREE.MeshStandardMaterial).map).toBeNull()
  })

  it('disposes the clay twin when its original is disposed', () => {
    const original = new THREE.MeshStandardMaterial()
    const twin = clayMaterialFor(original)
    const dispose = vi.spyOn(twin, 'dispose')
    original.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(clayMaterialFor(original)).not.toBe(twin)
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

describe('clay for one view only', () => {
  it('suspendClay puts every clayed mesh\'s originals back and resumeClay puts the clay back, without new materials', () => {
    const a = new THREE.MeshStandardMaterial({ color: 'red' })
    const b = new THREE.MeshStandardMaterial({ color: 'green' })
    const single = new THREE.Mesh(new THREE.BufferGeometry(), a)
    const multi = new THREE.Mesh(new THREE.BufferGeometry(), [a, b])
    const untouched = new THREE.Mesh(new THREE.BufferGeometry(), b)
    applyClay(new THREE.Group().add(single, multi), true)
    const clayArray = multi.material
    suspendClay()
    expect(single.material).toBe(a)
    expect(multi.material).toEqual([a, b])
    expect(untouched.material).toBe(b)
    resumeClay()
    expect(single.material).toBe(clayMaterialFor(a))
    expect(multi.material).toBe(clayArray) // the same array: nothing is built per frame
    applyClay(single, false)
    applyClay(multi, false)
  })

  it('leaves alone a mesh whose material someone else replaced while clay was on, and forgets it', () => {
    const a = new THREE.MeshStandardMaterial()
    const replacement = new THREE.MeshStandardMaterial()
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), a)
    applyClay(mesh, true)
    mesh.material = replacement // e.g. React swapped the material
    suspendClay()
    expect(mesh.material).toBe(replacement)
    resumeClay()
    expect(mesh.material).toBe(replacement)
    applyClay(mesh, false)
    expect(mesh.material).toBe(replacement)
    applyClay(mesh, true) // and clay can go on again over the new material
    expect(mesh.material).toBe(clayMaterialFor(replacement))
    applyClay(mesh, false)
    expect(mesh.material).toBe(replacement)
  })

  it('follows the original\'s side when it changes (a prop that becomes a plane)', () => {
    const a = new THREE.MeshStandardMaterial({ side: THREE.FrontSide })
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), a)
    applyClay(mesh, true)
    applyClay(mesh, false)
    a.side = THREE.DoubleSide
    applyClay(mesh, true)
    expect((mesh.material as THREE.Material).side).toBe(THREE.DoubleSide)
    applyClay(mesh, false)
  })
})
