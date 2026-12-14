import * as THREE from 'three'
import { useAppearanceStore } from '../../store/appearanceStore'
import { planFrustum, type PlanView } from '../../core/view/plan'
import { hideEditorOnly, hideFlagged, PLAN_HIDDEN, showHidden } from '../editorOnly'

/**
 * The plan's look: the scene drawn from straight above like a floor plan on paper. Applied only to the plan's render, the way the camera
 * view puts its own look on and takes it off (viewLook.ts); the scene graph rests in the editor view's look.
 *
 * - A paper grid (`PLAN_GRID`): metre lines, every 5 m stronger, the axes darker, and tenth-metre lines when zoomed in; drawn first, behind
 *   everything, by a plane of its own that covers the view.
 * - Objects flat and unlit, in greys (a face turned up lighter than one turned aside), with a dark outline around what is seen from above:
 *   two passes with a material override, like Clay. The outline pass draws each mesh's back faces (a flat mesh's both sides) pushed
 *   outwards on the screen by `OUTLINE_PX` (from the middle of its bounding box), behind; the fill pass draws it over that, so the outline
 *   shows only around it.
 * - No shadows, no environment, no background; the editor aids (grid, helpers, gizmo, work light) are hidden (lights and cameras are drawn
 *   as symbols by the overlay). The plan camera sees the default layer only: no light reaches its render.
 * - Exposure and tone mapping do not apply: the colours are written as they are (sRGB).
 */

/** The plan's colours (sRGB, 0 to 1). */
export const PLAN_COLOURS = {
  paper: [0xf4 / 255, 0xf2 / 255, 0xec / 255],
  fine: [0xe9 / 255, 0xe6 / 255, 0xde / 255],
  minor: [0xdb / 255, 0xd7 / 255, 0xcc / 255],
  major: [0xc6 / 255, 0xc0 / 255, 0xb2 / 255],
  axis: [0xa8 / 255, 0xa0 / 255, 0x8e / 255],
  top: [0xc4 / 255, 0xc4 / 255, 0xc4 / 255],
  side: [0x8c / 255, 0x8c / 255, 0x8c / 255],
  outline: [0x26 / 255, 0x26 / 255, 0x26 / 255],
} as const

const hex = (h: number) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255] as const
/**
 * The plan on dark paper (dark-appearance design, rule 4): near-black paper and a dim grid, objects mid-grey from above and darker at their
 * sides, with a light outline. The same roles as `PLAN_COLOURS`.
 */
export const PLAN_COLOURS_DARK = {
  paper: hex(0x15171b),
  fine: hex(0x1b1e23),
  minor: hex(0x23272d),
  major: hex(0x2f343b),
  axis: hex(0x4b525c),
  top: hex(0x6b7079),
  side: hex(0x3a3e45),
  outline: hex(0xe8e8e8),
} as const

type PlanPalette = { readonly [K in keyof typeof PLAN_COLOURS]: readonly number[] }
/** The plan's palette for the interface's appearance now. */
export const planColours = (dark: boolean): PlanPalette => (dark ? PLAN_COLOURS_DARK : PLAN_COLOURS)

/**
 * How steeply the fill darkens as a surface turns away from straight up: grey = mix(side, top, facing^PLAN_SHADE_POWER). Flat tops (a box,
 * a cylinder) stay the top grey; a ball darkens towards its rim (halfway out already a third of the way to the side grey), so a sphere and a
 * cylinder, both circles from above, read differently.
 */
export const PLAN_SHADE_POWER = 3
/** How far the outline reaches out of an object, in CSS px. */
export const OUTLINE_PX = 2.5
/** Where the plan camera looks down from, and how deep it sees (metres): from 1 km above the floor to 1 km below it. */
export const PLAN_EYE_Y = 1000
const PLAN_DEPTH = 2000

const vec3 = (c: readonly number[]) => new THREE.Vector3(c[0], c[1], c[2])
const paperOf = (c: PlanPalette) => new THREE.Color().setRGB(c.paper[0]!, c.paper[1]!, c.paper[2]!, THREE.SRGBColorSpace)
const PAPER = paperOf(PLAN_COLOURS)
const PAPER_DARK = paperOf(PLAN_COLOURS_DARK)
const setVec3 = (u: THREE.IUniform, c: readonly number[]) => (u.value as THREE.Vector3).set(c[0]!, c[1]!, c[2]!)

/** Gives the plan's materials the palette of the appearance now (a few uniform copies per drawn plan). */
function applyPalette(l: ReturnType<typeof planLook>, c: PlanPalette): void {
  const g = l.grid.material.uniforms
  setVec3(g.uPaper!, c.paper)
  setVec3(g.uFine!, c.fine)
  setVec3(g.uMinor!, c.minor)
  setVec3(g.uMajor!, c.major)
  setVec3(g.uAxis!, c.axis)
  setVec3(l.fill.uniforms.uTop!, c.top)
  setVec3(l.fill.uniforms.uSide!, c.side)
  setVec3(l.outline.uniforms.uColour!, c.outline)
}

const MESH_PARS = /* glsl */ `
#include <common>
#include <batching_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
`
const MESH_MAIN = /* glsl */ `
  #include <morphinstance_vertex>
  #include <batching_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
`

/** The fill pass: flat grey, lighter where the surface faces the plan camera (up), darkening steeply as it turns away (`PLAN_SHADE_POWER`). */
function fillMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'plan-fill',
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: { uTop: { value: vec3(PLAN_COLOURS.top) }, uSide: { value: vec3(PLAN_COLOURS.side) }, uPower: { value: PLAN_SHADE_POWER } },
    vertexShader: /* glsl */ `
      ${MESH_PARS}
      varying vec3 vViewNormal;
      void main() {
        ${MESH_MAIN}
        vViewNormal = transformedNormal;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uSide;
      uniform float uPower;
      varying vec3 vViewNormal;
      void main() {
        float facing = abs(normalize(vViewNormal).z);
        gl_FragColor = vec4(mix(uSide, uTop, pow(facing, uPower)), 1.0);
      }`,
  })
}

/**
 * The outline pass: each vertex pushed `uWidth` device px outwards on the screen, along its direction from the middle of the mesh's
 * bounding box (as a unit box: a long thin box gets the same outline on every side), turned with the object but not stretched by its
 * scale; drawn behind the fill (polygon offset).
 */
function outlineMaterial(): THREE.ShaderMaterial {
  const box = new THREE.Box3()
  const m = new THREE.ShaderMaterial({
    name: 'plan-outline',
    toneMapped: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 4,
    uniforms: {
      uColour: { value: vec3(PLAN_COLOURS.outline) },
      uCentre: { value: new THREE.Vector3() },
      uHalf: { value: new THREE.Vector3(1, 1, 1) },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uWidth: { value: OUTLINE_PX },
    },
    vertexShader: /* glsl */ `
      ${MESH_PARS}
      uniform vec3 uCentre;
      uniform vec3 uHalf;
      uniform vec2 uViewport;
      uniform float uWidth;
      void main() {
        ${MESH_MAIN}
        vec3 rel = (position - uCentre) / max(uHalf, vec3(1e-6));
        mat3 turn = mat3(normalize(modelMatrix[0].xyz), normalize(modelMatrix[1].xyz), normalize(modelMatrix[2].xyz));
        vec2 s = (viewMatrix * vec4(turn * rel, 0.0)).xy;
        float len = length(s);
        if (len > 1e-5) gl_Position.xy += (s / len) * uWidth * 2.0 / uViewport * gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColour;
      void main() {
        gl_FragColor = vec4(uColour, 1.0);
      }`,
  })
  // The middle and half size of each mesh's own bounding box, for the one material all meshes are drawn with.
  m.onBeforeRender = (_renderer, _scene, _camera, geometry) => {
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    box.copy(geometry.boundingBox!)
    box.getCenter(m.uniforms.uCentre!.value as THREE.Vector3)
    const half = (m.uniforms.uHalf!.value as THREE.Vector3)
    box.getSize(half).multiplyScalar(0.5)
    m.uniformsNeedUpdate = true
    // Pushed out on the screen, a curved top would come up over its own fill (a point drawn further out comes from nearer the top), so a
    // solid's outline is drawn from its back faces, which lie under its top; a flat mesh (a plane) has no back faces seen from above and
    // is outlined from both sides, at its own depth, behind its fill. (Read before the material's state is set for the draw.)
    m.side = Math.min(half.x, half.y, half.z) < 1e-6 ? THREE.DoubleSide : THREE.BackSide
  }
  return m
}

/** The paper grid: lines at whole metres (every 5 m stronger, the axes darker) and at tenths when zoomed in, a set width in pixels. */
function gridMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'plan-grid',
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uMpp: { value: 0.01 },
      uPaper: { value: vec3(PLAN_COLOURS.paper) },
      uFine: { value: vec3(PLAN_COLOURS.fine) },
      uMinor: { value: vec3(PLAN_COLOURS.minor) },
      uMajor: { value: vec3(PLAN_COLOURS.major) },
      uAxis: { value: vec3(PLAN_COLOURS.axis) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vXZ = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uMpp;
      uniform vec3 uPaper;
      uniform vec3 uFine;
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec3 uAxis;
      varying vec2 vXZ;
      // How much of a line every 'step' metres, 'widthPx' wide, covers this pixel.
      float lines(float step, float widthPx) {
        vec2 px = abs(fract(vXZ / step - 0.5) - 0.5) * step / uMpp;
        return clamp(widthPx * 0.5 + 0.5 - min(px.x, px.y), 0.0, 1.0);
      }
      void main() {
        vec3 c = uPaper;
        c = mix(c, uFine, lines(0.1, 1.0) * smoothstep(8.0, 16.0, 0.1 / uMpp));
        c = mix(c, uMinor, lines(1.0, 1.0) * smoothstep(4.0, 10.0, 1.0 / uMpp));
        c = mix(c, uMajor, lines(5.0, 1.2));
        vec2 axisPx = abs(vXZ) / uMpp;
        c = mix(c, uAxis, clamp(1.25 - min(axisPx.x, axisPx.y), 0.0, 1.0));
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
}

type Look = { fill: THREE.ShaderMaterial; outline: THREE.ShaderMaterial; grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; gridScene: THREE.Scene }
let look: Look | null = null

/** The plan's materials and grid, made once for the page (a few small objects, reused by every plan frame). */
function planLook(): Look {
  if (look) return look
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gridMaterial())
  grid.rotation.x = -Math.PI / 2
  grid.frustumCulled = false
  const gridScene = new THREE.Scene()
  gridScene.add(grid)
  look = { fill: fillMaterial(), outline: outlineMaterial(), grid, gridScene }
  return look
}

/** What `enterPlanLook` changed, to be put back by `leavePlanLook`. Reused every frame. */
export type SavedPlanLook = {
  hidden: THREE.Object3D[]
  background: THREE.Scene['background']
  environment: THREE.Texture | null
  overrideMaterial: THREE.Material | null
}

export function createSavedPlanLook(): SavedPlanLook {
  return { hidden: [], background: null, environment: null, overrideMaterial: null }
}

/** Puts the plan's look on the scene (no background, no environment, editor aids and boards and frames hidden); `saved` holds what to put back. */
export function enterPlanLook(scene: THREE.Scene, saved: SavedPlanLook): void {
  saved.background = scene.background
  saved.environment = scene.environment
  saved.overrideMaterial = scene.overrideMaterial
  scene.background = null
  scene.environment = null
  hideEditorOnly(scene, saved.hidden)
  // Boards and frames: the overlay draws them (M3 Task 5c, review I1).
  hideFlagged(scene, PLAN_HIDDEN, saved.hidden)
}

/** Takes the plan's look off again. */
export function leavePlanLook(scene: THREE.Scene, saved: SavedPlanLook): void {
  showHidden(saved.hidden)
  scene.background = saved.background
  scene.environment = saved.environment
  scene.overrideMaterial = saved.overrideMaterial
}

/**
 * Makes `camera` the plan's: over the view's centre, looking straight down with north (-Z) up the screen, its frustum the view's rectangle
 * (`width` by `height` CSS px) at the view's zoom. Updates the projection only when it changed.
 */
export function syncPlanCamera(camera: THREE.OrthographicCamera, view: PlanView, width: number, height: number): void {
  const f = planFrustum(view, width, height)
  if (camera.left !== f.left || camera.right !== f.right || camera.top !== f.top || camera.bottom !== f.bottom || camera.near !== 1 || camera.far !== PLAN_DEPTH) {
    camera.left = f.left
    camera.right = f.right
    camera.top = f.top
    camera.bottom = f.bottom
    camera.near = 1
    camera.far = PLAN_DEPTH
    camera.updateProjectionMatrix()
  }
  camera.position.set(view.centre.x, PLAN_EYE_Y, view.centre.z)
  // Looking down -Y; up (+Y of the camera) is -Z.
  camera.rotation.set(-Math.PI / 2, 0, 0)
  camera.updateMatrixWorld(true)
}

/** The plan grid's plane: centred on the view and a little larger than it. */
export function placePlanGrid(grid: THREE.Object3D, view: PlanView, width: number, height: number): void {
  grid.position.set(view.centre.x, 0, view.centre.z)
  grid.scale.set(width * view.metresPerPixel * 1.1 + 1, height * view.metresPerPixel * 1.1 + 1, 1)
  grid.updateMatrixWorld(true)
}

/**
 * Draws the plan into the viewport and scissor already set (the editor rectangle, `width` by `height` CSS px at `pixelRatio`): the paper,
 * the grid, then the scene's outline and fill passes. Leaves the scene as it found it. Returns how many scene renders it made.
 */
export function drawPlan(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera, view: PlanView, width: number, height: number, pixelRatio: number, saved: SavedPlanLook): number {
  const l = planLook()
  syncPlanCamera(camera, view, width, height)
  gl.toneMapping = THREE.NoToneMapping
  gl.toneMappingExposure = 1
  const dark = useAppearanceStore.getState().dark
  applyPalette(l, planColours(dark))
  gl.setClearColor(dark ? PAPER_DARK : PAPER, 1)
  gl.clear()
  placePlanGrid(l.grid, view, width, height)
  l.grid.material.uniforms.uMpp!.value = view.metresPerPixel
  gl.render(l.gridScene, camera)
  const viewport = l.outline.uniforms.uViewport!.value as THREE.Vector2
  viewport.set(width * pixelRatio, height * pixelRatio)
  l.outline.uniforms.uWidth!.value = OUTLINE_PX * pixelRatio
  enterPlanLook(scene, saved)
  try {
    scene.overrideMaterial = l.outline
    gl.render(scene, camera)
    scene.overrideMaterial = l.fill
    gl.render(scene, camera)
  } finally {
    leavePlanLook(scene, saved)
  }
  return 2
}
