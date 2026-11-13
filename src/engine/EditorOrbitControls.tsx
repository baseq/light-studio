import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { requestEditorFrame } from './frames'

/**
 * The editor view's orbit controls (three-stdlib's, as drei's OrbitControls sets them up: updated before every frame, the renderer's
 * default controls). Unlike drei's, a move asks for an editor-only frame (`requestEditorFrame`): the editor camera is all it changes, and
 * the editor camera is in no view but the editor's, so the camera view presents the image it kept. Damping frames ask the same way.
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
  useFrame(() => {
    if (controls.enabled) controls.update()
  }, -1)
  useEffect(() => {
    controls.connect(element)
    return () => controls.dispose()
  }, [controls, element])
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
