import { useFrame, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useEditorStore } from '../store/editorStore'
import { requestEditorFrame } from './frames'
import { useGestureElement } from './gesturePointers'
import { orbitPose, restoreOrbitPose, type OrbitPose } from './orbitPose'

/** Turns the orbit on or off (off: it takes no pointer, no wheel, and is not updated). */
function enableOrbit(controls: OrbitControlsImpl, on: boolean): void {
  controls.enabled = on
}

/**
 * The editor view's orbit controls (three-stdlib's, as drei's OrbitControls sets them up: updated before every frame, the renderer's
 * default controls). Unlike drei's, a move asks for an editor-only frame (`requestEditorFrame`): the editor camera is all it changes, and
 * the editor camera is in no view but the editor's, so the camera view presents the image it kept. Damping frames ask the same way. A
 * pointer that is not part of the orbit (a finger on the top bar or the drawer, say) can neither move nor end it (`useGestureElement`). A pointer dropped
 * by a press-and-hold (hold.ts) leaves the view where its press found it: a held finger's wobble, and its damping, are undone.
 */
export function EditorOrbitControls({ target, maxPolarAngle }: { target: [number, number, number]; maxPolarAngle: number }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const events = useThree((s) => s.events)
  const set = useThree((s) => s.set)
  const get = useThree((s) => s.get)
  const element = (events.connected as HTMLElement | undefined) ?? gl.domElement
  const [x, y, z] = target
  const controls = useMemo(() => {
    const c = new OrbitControlsImpl(camera)
    c.enableDamping = true
    c.maxPolarAngle = maxPolarAngle
    c.target.set(x, y, z)
    c.update()
    return c
  }, [camera, maxPolarAngle, x, y, z])
  // The plan has its own pan and zoom (PlanControls): the orbit takes no pointer and no wheel while the plan is shown.
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  useEffect(() => enableOrbit(controls, !plan), [controls, plan])
  useFrame(() => {
    if (controls.enabled) controls.update()
  }, -1)
  // The orbit follows only the pointers it took up (every press while enabled, its own pinch included): see gesturePointers.ts.
  const tookUp = useCallback(() => controls.enabled, [controls])
  // Where the latest press that started orbiting found the view (a hold needs its pointer to have gone down alone, so this is its press).
  const pressedAt = useRef<OrbitPose | null>(null)
  useEffect(() => {
    const started = () => {
      pressedAt.current = orbitPose(controls)
    }
    controls.addEventListener('start', started)
    return () => controls.removeEventListener('start', started)
  }, [controls])
  const dropped = useCallback(() => {
    if (pressedAt.current) restoreOrbitPose(controls, pressedAt.current)
  }, [controls])
  const standIn = useGestureElement(element, true, tookUp, dropped, 'orbit')
  useEffect(() => {
    controls.connect(standIn)
    return () => controls.dispose()
  }, [controls, standIn])
  useEffect(() => {
    const changed = () => requestEditorFrame()
    controls.addEventListener('change', changed)
    return () => controls.removeEventListener('change', changed)
  }, [controls])
  useEffect(() => {
    const old = get().controls
    set({ controls })
    return () => set({ controls: old })
  }, [controls, get, set])
  return null
}
