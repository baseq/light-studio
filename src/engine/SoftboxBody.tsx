import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { softboxUniformity, type Softbox } from '../core/light/modifiers/softbox'
import { EDITOR_ONLY, NOT_METERED, PLAN_HIDDEN } from './editorOnly'
import { LIT_LAYER } from './views/cineCamera'

const clamp = THREE.MathUtils.clamp

/** The schema's ranges (softbox.ts): opening sides 20–200 cm, depth 10–100 cm. */
const sideM = (cm: number) => (Number.isFinite(cm) ? clamp(cm, 20, 200) : 20) / 100
const depthM = (cm: number) => (Number.isFinite(cm) ? clamp(cm, 10, 100) : 10) / 100

/** Points around the outline, so a radial shading of a rectangle's face is smooth. */
const OUTLINE_POINTS = 64
/** Rings from the centre of the face to its rim: the hot spot's resolution. */
const FACE_RINGS = 8
/** Leg of an octagon's corner cut, as a share of the side it cuts (a regular octagon: 1 / (2 + √2), as softbox.ts). */
const OCTAGON_CUT = 1 / (2 + Math.SQRT2)

/**
 * The outline of a box's front opening, in the face's plane (x along its width, y along its height, centred), counter-clockwise seen from
 * behind (+Z): a rectangle for rectangle, square and strip; a regular octagon in w x h for octagon; a 16-gon (an ellipse) for parabolic.
 */
export function softboxOutline(box: Softbox): THREE.Vector2[] {
  const w = sideM(box.widthCm) / 2
  const h = sideM(box.heightCm) / 2
  switch (box.shape) {
    case 'octagon': {
      const cx = w * (1 - 2 * OCTAGON_CUT)
      const cy = h * (1 - 2 * OCTAGON_CUT)
      return [[w, -cy], [w, cy], [cx, h], [-cx, h], [-w, cy], [-w, -cy], [-cx, -h], [cx, -h]].map(([x, y]) => new THREE.Vector2(x, y))
    }
    case 'parabolic':
      return Array.from({ length: 16 }, (_, i) => new THREE.Vector2(w * Math.cos((i / 16) * 2 * Math.PI), h * Math.sin((i / 16) * 2 * Math.PI)))
    default:
      return [[w, -h], [w, h], [-w, h], [-w, -h]].map(([x, y]) => new THREE.Vector2(x, y))
  }
}

/** The closed outline resampled to `count` points evenly along its perimeter (each corner kept as nearly as the spacing allows). */
function resampled(outline: THREE.Vector2[], count: number): THREE.Vector2[] {
  const edges = outline.map((p, i) => [p, outline[(i + 1) % outline.length]!] as const)
  const perimeter = edges.reduce((s, [a, b]) => s + a.distanceTo(b), 0)
  const out: THREE.Vector2[] = []
  let edge = 0
  let start = 0
  for (let i = 0; i < count; i++) {
    const at = (i / count) * perimeter
    while (edge < edges.length - 1 && start + edges[edge]![0].distanceTo(edges[edge]![1]) < at) start += edges[edge]![0].distanceTo(edges[edge++]![1])
    const [a, b] = edges[edge]!
    const len = a.distanceTo(b)
    out.push(a.clone().lerp(b, len > 0 ? (at - start) / len : 0))
  }
  return out
}

/**
 * The face's relative luminance at a share `s` of the way from its centre (0) to its rim (1): 1 + k(1 − 2s²), whose mean over the face is 1
 * (the area within s is s² of the face for an outline scaled about its centre). k = (1 − u) / (1 + u) from the box's uniformity u
 * (`softboxUniformity`): flat with full diffusion (u = 1); the centre 1 / u times the rim otherwise (a bare silver box, u = ¼: two stops).
 */
export function hotSpot(s: number, uniformity: number): number {
  const u = clamp(Number.isFinite(uniformity) ? uniformity : 1, 1e-3, 1)
  const k = (1 - u) / (1 + u)
  return 1 + k * (1 - 2 * s * s)
}

/** The front face: a fan of rings from the centre (vertex 0) to the rim (the last ring), each vertex coloured by the hot spot, facing -Z. */
function faceGeometry(outline: THREE.Vector2[], uniformity: number): THREE.BufferGeometry {
  const rim = resampled(outline, OUTLINE_POINTS)
  const positions: number[] = [0, 0, 0]
  const centre = hotSpot(0, uniformity)
  const colours: number[] = [centre, centre, centre]
  for (let r = 1; r <= FACE_RINGS; r++) {
    const s = r / FACE_RINGS
    const w = hotSpot(s, uniformity)
    for (const p of rim) {
      positions.push(p.x * s, p.y * s, 0)
      colours.push(w, w, w)
    }
  }
  const index: number[] = []
  const n = rim.length
  const at = (ring: number, i: number) => (ring === 0 ? 0 : 1 + (ring - 1) * n + (i % n))
  for (let i = 0; i < n; i++) index.push(0, at(1, i + 1), at(1, i))
  for (let r = 1; r < FACE_RINGS; r++)
    for (let i = 0; i < n; i++) index.push(at(r, i), at(r, i + 1), at(r + 1, i + 1), at(r, i), at(r + 1, i + 1), at(r + 1, i))
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** The sides from the face's outline back `depth` (+Z), and the back closed: a black shell. */
function shellGeometry(outline: THREE.Vector2[], depth: number): THREE.BufferGeometry {
  const positions: number[] = []
  const index: number[] = []
  const n = outline.length
  for (const p of outline) positions.push(p.x, p.y, 0)
  for (const p of outline) positions.push(p.x, p.y, depth)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    index.push(i, j, n + j, i, n + j, n + i)
  }
  // The back: a fan about the outline's first back corner (the outline is convex).
  for (let i = 1; i < n - 1; i++) index.push(n, n + i, n + i + 1)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

const onLitLayer = (o: THREE.Object3D | null) => void o?.layers.set(LIT_LAYER)
const SHELL_COLOUR = new THREE.Color(0x050505)

/**
 * A soft box's body, in its face's frame (faceFrame.ts): the opening's outline extruded `depthCm` behind the face (+Z), black outside, and
 * the front face glowing at the face's mean luminance (`luminance` nits: the face's on-axis luminance x its uniformity, so the drawn face
 * sends out the face's light) in the light's `colour`, with the hot spot of a box short of diffusion (`hotSpot`). Seen by Lit views and the
 * camera view (a box in frame is in the picture); casts and receives no shadow; left out of metering (`NOT_METERED`) and of the plan's
 * render (`PLAN_HIDDEN`: the plan draws a lamp's box as its own symbol). Its meshes are on the
 * Lit layer only, which rays do not see, so an invisible copy of its shell on the default layer, editor-only, makes a tap on it pick the lamp.
 */
export function SoftboxBody({ box, colour, nits }: { box: Softbox; colour: THREE.Color; nits: number }) {
  const outline = useMemo(() => softboxOutline(box), [box])
  const uniformity = softboxUniformity(box)
  const depth = depthM(box.depthCm)
  const face = useMemo(() => faceGeometry(outline, uniformity), [outline, uniformity])
  const shell = useMemo(() => shellGeometry(outline, depth), [outline, depth])
  useEffect(() => () => face.dispose(), [face])
  useEffect(() => () => shell.dispose(), [shell])
  const glow = useMemo(() => colour.clone().multiplyScalar(Math.max(0, nits) * uniformity), [colour, nits, uniformity])
  return (
    <group name="softbox-body" userData={{ [NOT_METERED]: true, [PLAN_HIDDEN]: true }}>
      <mesh name="softbox-face" ref={onLitLayer} geometry={face} castShadow={false} receiveShadow={false}>
        <meshBasicMaterial color={glow} vertexColors side={THREE.DoubleSide} />
      </mesh>
      <mesh name="softbox-shell" ref={onLitLayer} geometry={shell} castShadow={false} receiveShadow={false}>
        <meshStandardMaterial color={SHELL_COLOUR} roughness={0.9} metalness={0} side={THREE.DoubleSide} />
      </mesh>
      <mesh name="softbox-pick" geometry={shell} castShadow={false} receiveShadow={false} userData={{ [EDITOR_ONLY]: true }}>
        <meshBasicMaterial visible={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
