import { useId, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import * as THREE from 'three'
import { hasTarget, isAimable, updateNode, setTransform, setVisible } from '../core/scene/edit'
import { AIMED_ROTATE_REASON } from './aimLock'
import { boundsInParent } from '../core/scene/bounds'
import { CAMERA_LIMIT_REASON, canDuplicate } from '../core/scene/cameraLimit'
import { WALL_HEIGHT_RANGE, WALL_THICKNESS_RANGE, wallLength } from '../core/scene/walls'
import type { Quat, SceneNode, Transform, Vec3, WallNode } from '../core/schema/types'
import { parseFiniteNumber } from '../core/validate'
import { SizeFields } from './SizeFields'
import { useLiveTransform } from './useLiveTransform'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot, useActiveShot, useResolvedNode } from '../store/resolvedNode'
import { deleteSelected, dropSelectedToFloor, duplicateSelected } from './actions'
import { Button } from './components/ui/button'
import { BoardSection } from './BoardSection'
import { CameraSection } from './CameraSection'
import { ColourField } from './ColourField'
import { LightSection } from './LightSection'
import { TargetFields } from './TargetFields'
import { degreesShown, metresShown, NumberField } from './NumberField'
import { SliderField } from './SliderField'

const AXES = ['x', 'y', 'z'] as const
const EULER_ORDER = 'YXZ'
const RAD_TO_DEG = 180 / Math.PI

const ROTATION_TOLERANCE = 1e-6

function readbackDeg(q: Quat): Vec3 {
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), EULER_ORDER)
  return { x: e.x * RAD_TO_DEG, y: e.y * RAD_TO_DEG, z: e.z * RAD_TO_DEG }
}

function quatOfDeg(deg: Vec3): Quat {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg.x / RAD_TO_DEG, deg.y / RAD_TO_DEG, deg.z / RAD_TO_DEG, EULER_ORDER))
  return { x: q.x, y: q.y, z: q.z, w: q.w }
}

/** Same rotation within tolerance; q and -q are the same rotation. */
function sameRotation(a: Quat, b: Quat): boolean {
  const near = (s: number) => Math.abs(a.x - s * b.x) <= ROTATION_TOLERANCE && Math.abs(a.y - s * b.y) <= ROTATION_TOLERANCE && Math.abs(a.z - s * b.z) <= ROTATION_TOLERANCE && Math.abs(a.w - s * b.w) <= ROTATION_TOLERANCE
  return near(1) || near(-1)
}

/**
 * The rotation fields' degrees: what was last typed for this node while it still describes the stored rotation
 * (several Euler triples give one rotation, and at X = 90 the readback would rewrite the typed one), else the readback.
 * Undo, a gizmo rotate, a shot change or another node's selection all change the comparison, so nothing else invalidates it.
 */
function useShownRotation(id: string, rotation: Quat): Vec3 {
  const typed = useEditorStore((s) => (Object.hasOwn(s.typedRotations, id) ? s.typedRotations[id] : undefined))
  return typed && sameRotation(quatOfDeg(typed), rotation) ? typed : readbackDeg(rotation)
}

function commitNodeTransform(id: string, next: Transform) {
  useDocumentStore.getState().apply((d) => setTransform(d, activeShot(), id, next))
}

function TextField({ label, value, disabled, onCommit }: { label: string; value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setText(value)
  }
  const commit = () => {
    if (text.trim() !== '' && text !== value) onCommit(text)
    setText(value)
  }
  return (
    <input
      aria-label={label}
      disabled={disabled}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-40"
    />
  )
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {children}
    </div>
  )
}

function Vec3Row(props: { title: string; unit: string; prefix: string; values: [number, number, number]; parse: (t: string) => number | null; disabled: boolean; onCommit: (axis: number, v: number) => void; format?: (n: number) => string; describedBy?: string }) {
  return (
    <Row title={`${props.title} (${props.unit})`}>
      <div className="grid grid-cols-3 gap-1">
        {AXES.map((a, i) => (
          <NumberField key={a} label={`${props.prefix} ${a.toUpperCase()}`} value={props.values[i] ?? 0} parse={props.parse} disabled={props.disabled} format={props.format} describedBy={props.describedBy} onCommit={(v) => props.onCommit(i, v)} />
        ))}
      </div>
    </Row>
  )
}

/** The position fields' step (metres). */
const POSITION_STEP = 0.01

/**
 * Position as a slider and a number field per axis (M3 Task 5b), each labelled X, Y or Z under "Position (m)": X across the bounds' width, Y
 * from the floor to their height, Z across their depth (for a node under a parent, the box in its parent's space around the bounds). A
 * slider drag is one undo step; a typed value outside the range is held to it. The number fields keep the names "Position X", "Y", "Z".
 */
function PositionFields({ node, position, disabled, onCommit }: { node: Exclude<SceneNode, WallNode>; position: Vec3; disabled: boolean; onCommit: (axis: number, v: number) => void }) {
  // Only the range is subscribed to (the bounds, and the parents' transforms for a child), not the whole document (review M7); the shot as a
  // hook, so a shot switch renders it again (old minor D2).
  const shot = useActiveShot()
  const [x0, y0, z0, x1, y1, z1] = useDocumentStore(
    useShallow((s) => {
      const r = boundsInParent(s.doc, shot, node.parentId)
      return [r.min.x, r.min.y, r.min.z, r.max.x, r.max.y, r.max.z]
    }),
  )
  const range = { min: { x: x0!, y: y0!, z: z0! }, max: { x: x1!, y: y1!, z: z1! } }
  const p = position
  return (
    <Row title="Position (m)">
      <div className="flex flex-col gap-1">
        {AXES.map((a, i) => (
          <div key={a} className="flex items-center gap-2">
            <span data-slot="axis-label" className="w-4 shrink-0 text-sm font-medium text-muted-foreground" aria-hidden="true">
              {a.toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <SliderField
                label={`${a.toUpperCase()} position slider`}
                fieldLabel={`Position ${a.toUpperCase()}`}
                format={metresShown}
                value={p[a]}
                min={range.min[a]}
                max={range.max[a]}
                step={POSITION_STEP}
                exactTyped
                clampTyped
                heldNote={(v) => `Kept inside the set: ${v} m`}
                caption={false}
                disabled={disabled}
                onChange={(v) => onCommit(i, v)}
              />
            </div>
          </div>
        ))}
      </div>
    </Row>
  )
}

const metres = (v: number) => v.toFixed(2)

/** A number within a range, or null (the field then shows its value again). */
const inRange = (range: { min: number; max: number }) => (text: string) => {
  const n = parseFiniteNumber(text)
  return n !== null && n >= range.min && n <= range.max ? n : null
}
const parseWallThickness = inRange(WALL_THICKNESS_RANGE)

/**
 * A wall's settings (spec 7.5): its name, its length (read-only: it is drawn and dragged in the plan), height, thickness and colour, and
 * whether it is shown. No position, rotation or scale: a wall is moved in the plan (or by the 3D move handle) and shaped by its ends.
 * Walls are the same in every shot, so each edit goes to the wall itself.
 */
function WallInspector({ node }: { node: WallNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const id = node.id
  const set = (patch: Record<string, unknown>) => useDocumentStore.getState().apply((d) => updateNode(d, null, id, patch))
  // Up to the top of the scene's bounds (M3 Task 5b).
  const boundsHeight = useDocumentStore((s) => s.doc.bounds.height)
  return (
    <div className="flex flex-col gap-3 p-3">
      <Row title="Name">
        <TextField label="Name" value={node.name} disabled={readOnly} onCommit={(name) => set({ name })} />
      </Row>
      <Row title="Length">
        <output aria-label="Length" className="text-sm tabular-nums">
          {`${metres(wallLength(node))} m`}
        </output>
      </Row>
      <Row title="Height (m)">
        <SliderField
          label="Height slider"
          fieldLabel="Height"
          value={node.height}
          min={WALL_HEIGHT_RANGE.min}
          max={Math.min(WALL_HEIGHT_RANGE.max, boundsHeight)}
          step={POSITION_STEP}
          exactTyped
          // Above the bounds' height it is held to it (as core holds it); below a wall's least height it is refused.
          clampTyped="max"
          heldNote={boundsHeight <= WALL_HEIGHT_RANGE.max ? (v) => `Kept to the set's height: ${v} m` : undefined}
          caption={false}
          disabled={readOnly}
          onChange={(height) => set({ height })}
        />
      </Row>
      <Row title="Thickness (m)">
        <div className="w-36">
          <NumberField label="Thickness" value={node.thickness} parse={parseWallThickness} limits={WALL_THICKNESS_RANGE} noteUnit="m" disabled={readOnly} onCommit={(thickness) => set({ thickness })} />
        </div>
      </Row>
      <div className="flex flex-wrap items-center gap-4">
        <Row title="Colour">
          <ColourField value={node.color} disabled={readOnly} onCommit={(color) => set({ color })} />
        </Row>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" aria-label="Visible" disabled={readOnly} checked={node.visible} className="size-11" onChange={(ev) => set({ visible: ev.target.checked })} />
          Visible
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={readOnly} onClick={duplicateSelected}>Duplicate</Button>
        <Button variant="destructive" disabled={readOnly} onClick={deleteSelected}>Delete</Button>
      </div>
    </div>
  )
}

function NodeInspector({ node, kindFirst = false }: { node: SceneNode; kindFirst?: boolean }) {
  return node.kind === 'wall' ? <WallInspector node={node} /> : <TransformedNodeInspector node={node} kindFirst={kindFirst} />
}

function TransformedNodeInspector({ node, kindFirst = false }: { node: Exclude<SceneNode, WallNode>; kindFirst?: boolean }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const t = node.transform
  const id = node.id
  // What the fields show: the object as a drag has it, while one runs (live-fields design, rule 1); edits start from the saved `t`.
  const shown = useLiveTransform(id, t)
  const shownDeg = useShownRotation(id, shown.rotation)
  const aimed = hasTarget(node) && node.target !== null
  const aimedReasonId = useId()
  // A copy may not take the scene past the camera limit.
  const duplicable = useDocumentStore((s) => canDuplicate(s.doc, id))

  const setPosition = (i: number, v: number) => {
    const next = { ...t.position, [AXES[i] as 'x']: v }
    commitNodeTransform(id, { ...t, position: next })
  }
  const setRotation = (i: number, deg: number) => {
    const typed = { ...shownDeg, [AXES[i] as 'x']: deg }
    commitNodeTransform(id, { ...t, rotation: quatOfDeg(typed) })
    useEditorStore.getState().setTypedRotation(id, typed)
  }
  const kindSection = node.kind === 'light' ? <LightSection node={node} /> : node.kind === 'camera' ? <CameraSection node={node} /> : node.kind === 'board' || node.kind === 'frame' ? <BoardSection node={node} /> : null

  return (
    <div className="flex flex-col gap-3 p-3">
      <Row title="Name">
        <TextField label="Name" value={node.name} disabled={readOnly} onCommit={(name) => useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, { name }))} />
      </Row>
      {kindFirst && kindSection}
      {/* A sun stands in the sky, outside the bounds: plain number fields. Everything else moves within the bounds (M3 Task 5b). */}
      {node.kind === 'light' && node.lightType === 'sun' ? (
        <Vec3Row title="Position" unit="m" prefix="Position" values={[shown.position.x, shown.position.y, shown.position.z]} parse={parseFiniteNumber} disabled={readOnly} onCommit={setPosition} format={metresShown} />
      ) : (
        <PositionFields node={node} position={shown.position} disabled={readOnly} onCommit={setPosition} />
      )}
      {/* A sun is aimed by where it is (its Elevation and Azimuth), not by its rotation. */}
      {!(node.kind === 'light' && node.lightType === 'sun') && <Vec3Row title="Rotation" unit="deg" prefix="Rotation" values={[shownDeg.x, shownDeg.y, shownDeg.z]} parse={parseFiniteNumber} disabled={readOnly || aimed} onCommit={setRotation} format={degreesShown} describedBy={aimed ? aimedReasonId : undefined} />}
      {/* An aimed light or camera is turned by its target (aim-lock design, rule 4): its rotation is shown, not edited. */}
      {aimed && (
        // Tied to the disabled Rotation fields, so a screen reader says why with them (old minor E2).
        <p id={aimedReasonId} className="-mt-2 text-xs text-muted-foreground">
          {AIMED_ROTATE_REASON}
        </p>
      )}
      {/* Where a light (not the sun) or a camera is aimed, beside its rotation (final review M3); a board's or frame's is in its own section. */}
      {(node.kind === 'light' || node.kind === 'camera') && isAimable(node) && <TargetFields node={node} disabled={readOnly} />}
      {/* A prop's or model's size in metres (size-in-metres design); lights and cameras have none, a board or frame a standard one. */}
      {(node.kind === 'prop' || node.kind === 'model') && <SizeFields node={node} shownScale={shown.scale} disabled={readOnly} />}
      {!kindFirst && kindSection}
      <div className="flex flex-wrap items-center gap-4">
        {node.kind === 'prop' && node.surface !== 'paint' && (
          <Row title="Surface">
            <output aria-label="Surface" className="text-sm">
              {node.surface === 'chrome' ? 'Chrome ball' : '18% grey ball'}
            </output>
          </Row>
        )}
        {node.kind === 'prop' && node.surface === 'paint' && (
          <Row title="Colour">
            <ColourField value={node.color} disabled={readOnly} onCommit={(color) => useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, { color }))} />
          </Row>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" aria-label="Visible" disabled={readOnly} checked={node.visible} className="size-11" onChange={(ev) => useDocumentStore.getState().apply((d) => setVisible(d, activeShot(), id, ev.target.checked))} />
          Visible
        </label>
        {node.kind === 'model' && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" aria-label="Cast shadow" disabled={readOnly} checked={node.castShadow} className="size-11" onChange={(ev) => useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, { castShadow: ev.target.checked }))} />
              Cast shadow
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" aria-label="Receive shadow" disabled={readOnly} checked={node.receiveShadow} className="size-11" onChange={(ev) => useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, { receiveShadow: ev.target.checked }))} />
              Receive shadow
            </label>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={readOnly || !duplicable} aria-describedby={duplicable ? undefined : `duplicate-limit-${id}`} onClick={duplicateSelected}>
          Duplicate
        </Button>
        {(node.kind === 'prop' || node.kind === 'model') && <Button disabled={readOnly} onClick={() => dropSelectedToFloor(t)}>Drop to floor</Button>}
        <Button variant="destructive" disabled={readOnly} onClick={deleteSelected}>Delete</Button>
        {!duplicable && (
          <span id={`duplicate-limit-${id}`} className="self-center text-xs text-muted-foreground">
            {CAMERA_LIMIT_REASON}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * The inspector's sections for a node without the panel around them, for the settings drawer. `kindFirst` puts a light's or camera's
 * own section (output and beam, or lens, focus and exposure) right after its name, before position and rotation.
 */
export function NodeSettings({ id, kindFirst = false }: { id: string; kindFirst?: boolean }) {
  const node = useResolvedNode(id)
  const shot = useActiveShot()
  // Fresh for each node and shot: a field's note speaks of what was typed into this one (old minor E8 review), never another's.
  return node ? <NodeInspector key={`${id}:${shot ?? ''}`} node={node} kindFirst={kindFirst} /> : null
}
