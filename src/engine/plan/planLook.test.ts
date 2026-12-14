import * as THREE from 'three'
import { planToScreen, type PlanView } from '../../core/view/plan'
import { EDITOR_ONLY, PLAN_HIDDEN } from '../editorOnly'
import { createSavedPlanLook, drawPlan, enterPlanLook, leavePlanLook, PLAN_COLOURS, PLAN_COLOURS_DARK, PLAN_EYE_Y, placePlanGrid, syncPlanCamera } from './planLook'
import { useAppearanceStore } from '../../store/appearanceStore'

// A failed dark assertion must not leave later tests drawing the dark palette.
afterEach(() => useAppearanceStore.setState({ dark: false }))

describe('syncPlanCamera', () => {
  it('looks straight down with north (-Z) up: a world point lands where planToScreen puts it, at any height', () => {
    const camera = new THREE.OrthographicCamera()
    const rect = { x: 0, y: 0, width: 800, height: 600 }
    for (const view of [
      { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 },
      { centre: { x: 3.5, z: -2 }, metresPerPixel: 0.0037 },
      { centre: { x: -40, z: 12 }, metresPerPixel: 0.19 },
    ] satisfies PlanView[]) {
      syncPlanCamera(camera, view, rect.width, rect.height)
      for (const [x, y, z] of [
        [1, 0, 2],
        [view.centre.x - 1.3, 2.5, view.centre.z + 0.7],
        [view.centre.x, -0.5, view.centre.z],
      ] as const) {
        const ndc = new THREE.Vector3(x, y, z).project(camera)
        const s = planToScreen(view, rect, { x, z })
        expect(((ndc.x + 1) / 2) * rect.width).toBeCloseTo(s.x, 6)
        expect(((1 - ndc.y) / 2) * rect.height).toBeCloseTo(s.y, 6)
        // In front of the camera, inside its depth range.
        expect(ndc.z).toBeGreaterThan(-1)
        expect(ndc.z).toBeLessThan(1)
      }
      expect(camera.position.y).toBe(PLAN_EYE_Y)
    }
  })
})

describe('the plan look', () => {
  function scene() {
    const s = new THREE.Scene()
    const env = new THREE.Texture()
    s.background = new THREE.Color('#123456')
    s.environment = env
    const helper = new THREE.Group()
    helper.userData[EDITOR_ONLY] = true
    const prop = new THREE.Mesh(new THREE.BoxGeometry())
    s.add(helper, prop)
    return { s, env, helper, prop }
  }

  it('enter: no background, no environment, editor aids hidden; leave: all as it was', () => {
    const { s, env, helper, prop } = scene()
    const saved = createSavedPlanLook()
    enterPlanLook(s, saved)
    expect(s.background).toBeNull()
    expect(s.environment).toBeNull()
    expect(helper.visible).toBe(false)
    expect(prop.visible).toBe(true)
    leavePlanLook(s, saved)
    expect((s.background as THREE.Color).getHexString()).toBe('123456')
    expect(s.environment).toBe(env)
    expect(helper.visible).toBe(true)
    expect(s.overrideMaterial).toBeNull()
  })

  it('drawPlan clears to paper without exposure, draws the grid, then the scene twice (outline, then fill) with unlit overrides, and leaves the scene as it was', () => {
    const { s, env, helper } = scene()
    const calls: { scene: THREE.Scene; override: THREE.Material | null; helperVisible: boolean; background: unknown }[] = []
    const clear = new THREE.Color()
    const gl = {
      toneMapping: THREE.ACESFilmicToneMapping as THREE.ToneMapping,
      toneMappingExposure: 4,
      setClearColor: (c: THREE.Color) => clear.copy(c),
      clear: () => {},
      render: (sc: THREE.Scene) => calls.push({ scene: sc, override: sc.overrideMaterial, helperVisible: helper.visible, background: sc.background }),
    }
    const camera = new THREE.OrthographicCamera()
    const renders = drawPlan(gl as unknown as THREE.WebGLRenderer, s, camera, { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }, 800, 600, 2, createSavedPlanLook())
    expect(renders).toBe(2)
    expect(gl.toneMapping).toBe(THREE.NoToneMapping)
    expect(gl.toneMappingExposure).toBe(1)
    const paper = new THREE.Color().setRGB(PLAN_COLOURS.paper[0], PLAN_COLOURS.paper[1], PLAN_COLOURS.paper[2], THREE.SRGBColorSpace)
    expect(clear.equals(paper)).toBe(true)
    expect(calls).toHaveLength(3)
    expect(calls[0]!.scene).not.toBe(s)
    expect(calls[1]).toMatchObject({ scene: s, helperVisible: false, background: null })
    expect(calls[1]!.override?.name).toBe('plan-outline')
    expect(calls[2]!.override?.name).toBe('plan-fill')
    for (const c of calls.slice(1)) expect(c.override!.toneMapped).toBe(false)
    expect(s.overrideMaterial).toBeNull()
    expect(s.environment).toBe(env)
    expect(helper.visible).toBe(true)
  })

  it('the outline sits behind the fill and reaches out by its width in device pixels', () => {
    const { s } = scene()
    const seen: THREE.ShaderMaterial[] = []
    const gl = { setClearColor: () => {}, clear: () => {}, render: (sc: THREE.Scene) => sc.overrideMaterial && seen.push(sc.overrideMaterial as THREE.ShaderMaterial) }
    drawPlan(gl as unknown as THREE.WebGLRenderer, s, new THREE.OrthographicCamera(), { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }, 800, 600, 2, createSavedPlanLook())
    const outline = seen[0]!
    expect(outline.polygonOffset).toBe(true)
    expect(outline.polygonOffsetFactor).toBeGreaterThan(0)
    expect((outline.uniforms.uViewport!.value as THREE.Vector2).toArray()).toEqual([1600, 1200])
    expect(outline.uniforms.uWidth!.value).toBe(5)
  })

  it('the grid covers the view with room to spare, centred on it', () => {
    const grid = new THREE.Object3D()
    placePlanGrid(grid, { centre: { x: 2, z: -3 }, metresPerPixel: 0.02 }, 1000, 500)
    expect(grid.position.toArray()).toEqual([2, 0, -3])
    expect(grid.scale.x).toBeGreaterThan(20)
    expect(grid.scale.y).toBeGreaterThan(10)
  })

  it('reads as a plan: paper lighter than an object’s top, its top lighter than its sides, the outline darkest', () => {
    const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    expect(lum(PLAN_COLOURS.paper)).toBeGreaterThan(lum(PLAN_COLOURS.top) + 0.15)
    expect(lum(PLAN_COLOURS.top)).toBeGreaterThan(lum(PLAN_COLOURS.side))
    expect(lum(PLAN_COLOURS.side)).toBeGreaterThan(lum(PLAN_COLOURS.outline) + 0.3)
    expect(lum(PLAN_COLOURS.paper)).toBeGreaterThan(lum(PLAN_COLOURS.major))
  })
})

describe('boards and frames in the plan (review I1)', () => {
  it('their meshes, flagged plan-hidden, are left out of the plan’s render (the overlay draws them) and put back after', () => {
    const s = new THREE.Scene()
    const panel = new THREE.Group()
    panel.userData[PLAN_HIDDEN] = true
    panel.add(new THREE.Mesh(new THREE.BoxGeometry()))
    const prop = new THREE.Mesh(new THREE.BoxGeometry())
    s.add(panel, prop)
    const saved = createSavedPlanLook()
    enterPlanLook(s, saved)
    expect(panel.visible).toBe(false)
    expect(prop.visible).toBe(true)
    leavePlanLook(s, saved)
    expect(panel.visible).toBe(true)
  })

  it('the dark plan reads as a plan on dark paper: paper darkest, tops lighter than sides, the outline lightest (dark-appearance design, rule 4)', () => {
    const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    const d = PLAN_COLOURS_DARK
    expect(lum(d.top)).toBeGreaterThan(lum(d.paper) + 0.15)
    expect(lum(d.top)).toBeGreaterThan(lum(d.side))
    expect(lum(d.side)).toBeGreaterThan(lum(d.paper) + 0.03)
    expect(lum(d.outline)).toBeGreaterThan(lum(d.top) + 0.3)
    expect(lum(d.major)).toBeGreaterThan(lum(d.paper))
    expect(lum(d.axis)).toBeGreaterThan(lum(d.major))
  })

  it('drawPlan takes the dark set while the appearance is dark, and the light set again after', () => {
    const s = new THREE.Scene()
    s.add(new THREE.Mesh(new THREE.BoxGeometry()))
    const clear = new THREE.Color()
    const mats: THREE.ShaderMaterial[] = []
    const gl = { setClearColor: (c: THREE.Color) => clear.copy(c), clear: () => {}, render: (sc: THREE.Scene) => sc.overrideMaterial && mats.push(sc.overrideMaterial as THREE.ShaderMaterial) }
    const look = createSavedPlanLook()
    const draw = () => drawPlan(gl as unknown as THREE.WebGLRenderer, s, new THREE.OrthographicCamera(), { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }, 800, 600, 2, look)
    const srgb = (c: readonly number[]) => new THREE.Color().setRGB(c[0]!, c[1]!, c[2]!, THREE.SRGBColorSpace)
    useAppearanceStore.setState({ dark: true })
    draw()
    expect(clear.equals(srgb(PLAN_COLOURS_DARK.paper))).toBe(true)
    expect((mats[0]!.uniforms.uColour!.value as THREE.Vector3).toArray()).toEqual([...PLAN_COLOURS_DARK.outline])
    expect((mats[1]!.uniforms.uTop!.value as THREE.Vector3).toArray()).toEqual([...PLAN_COLOURS_DARK.top])
    useAppearanceStore.setState({ dark: false })
    mats.length = 0
    draw()
    expect(clear.equals(srgb(PLAN_COLOURS.paper))).toBe(true)
    expect((mats[1]!.uniforms.uTop!.value as THREE.Vector3).toArray()).toEqual([...PLAN_COLOURS.top])
  })
})
