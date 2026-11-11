import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { setNodeProps, setTransform, setVisible } from '../core/scene/edit'
import type { SceneNode, Transform } from '../core/schema/types'
import { parseFiniteNumber, parseScale } from '../core/validate'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot, useResolvedNode } from '../store/resolvedNode'
import { deleteSelected, dropSelectedToFloor, duplicateSelected } from './actions'
import { Button } from './components/ui/button'
import { NumberField } from './NumberField'

const AXES = ['x', 'y', 'z'] as const
const EULER_ORDER = 'YXZ'
const RAD_TO_DEG = 180 / Math.PI

function eulerOf(t: Transform): THREE.Euler {
  const q = new THREE.Quaternion(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w)
  return new THREE.Euler().setFromQuaternion(q, EULER_ORDER)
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

function ColourField({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const commitRef = useRef(onCommit)
  useEffect(() => {
    commitRef.current = onCommit
  })
  // The native `change` event fires once when the picker closes; React's onChange fires on every drag.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const handler = () => commitRef.current(el.value)
    el.addEventListener('change', handler)
    return () => el.removeEventListener('change', handler)
  }, [])
  return <input ref={ref} type="color" aria-label="Colour" disabled={disabled} defaultValue={value} key={value} className="h-11 w-16 rounded-md border border-input bg-background p-1 disabled:opacity-40" />
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {children}
    </div>
  )
}

function Vec3Row(props: { title: string; unit: string; prefix: string; values: [number, number, number]; parse: (t: string) => number | null; disabled: boolean; onCommit: (axis: number, v: number) => void }) {
  return (
    <Row title={`${props.title} (${props.unit})`}>
      <div className="grid grid-cols-3 gap-1">
        {AXES.map((a, i) => (
          <NumberField key={a} label={`${props.prefix} ${a.toUpperCase()}`} value={props.values[i] ?? 0} parse={props.parse} disabled={props.disabled} onCommit={(v) => props.onCommit(i, v)} />
        ))}
      </div>
    </Row>
  )
}

function NodeInspector({ node }: { node: SceneNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const t = node.transform
  const e = eulerOf(t)
  const id = node.id

  const setPosition = (i: number, v: number) => {
    const next = { ...t.position, [AXES[i] as 'x']: v }
    commitNodeTransform(id, { ...t, position: next })
  }
  const setRotation = (i: number, deg: number) => {
    const euler = eulerOf(t)
    euler[AXES[i] as 'x'] = deg / RAD_TO_DEG
    const q = new THREE.Quaternion().setFromEuler(euler)
    commitNodeTransform(id, { ...t, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } })
  }
  const setScale = (i: number, v: number) => commitNodeTransform(id, { ...t, scale: { ...t.scale, [AXES[i] as 'x']: v } })

  return (
    <div className="flex flex-col gap-3 p-3">
      <Row title="Name">
        <TextField label="Name" value={node.name} disabled={readOnly} onCommit={(name) => useDocumentStore.getState().apply((d) => setNodeProps(d, id, { name }))} />
      </Row>
      <Vec3Row title="Position" unit="m" prefix="Position" values={[t.position.x, t.position.y, t.position.z]} parse={parseFiniteNumber} disabled={readOnly} onCommit={setPosition} />
      <Vec3Row title="Rotation" unit="deg" prefix="Rotation" values={[e.x * RAD_TO_DEG, e.y * RAD_TO_DEG, e.z * RAD_TO_DEG]} parse={parseFiniteNumber} disabled={readOnly} onCommit={setRotation} />
      <Vec3Row title="Scale" unit="x" prefix="Scale" values={[t.scale.x, t.scale.y, t.scale.z]} parse={parseScale} disabled={readOnly} onCommit={setScale} />
      <div className="flex items-center gap-4">
        <Row title="Colour">
          <ColourField value={node.color} disabled={readOnly} onCommit={(color) => useDocumentStore.getState().apply((d) => setNodeProps(d, id, { color }))} />
        </Row>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" aria-label="Visible" disabled={readOnly} checked={node.visible} className="size-11" onChange={(ev) => useDocumentStore.getState().apply((d) => setVisible(d, activeShot(), id, ev.target.checked))} />
          Visible
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={readOnly} onClick={duplicateSelected}>Duplicate</Button>
        <Button disabled={readOnly} onClick={() => dropSelectedToFloor(t)}>Drop to floor</Button>
        <Button variant="destructive" disabled={readOnly} onClick={deleteSelected}>Delete</Button>
      </div>
    </div>
  )
}

export function InspectorPanel() {
  const selectedId = useEditorStore((s) => s.selectedId)
  return selectedId === null ? <p className="p-3 text-sm text-muted-foreground">Nothing selected</p> : <Selected id={selectedId} />
}

function Selected({ id }: { id: string }) {
  const node = useResolvedNode(id)
  return node ? <NodeInspector node={node} /> : <p className="p-3 text-sm text-muted-foreground">Nothing selected</p>
}
