import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls } from 'three-stdlib'
import { useEditorStore } from '../store/editorStore'
import { PAN_GLIDE_MS, PanGlide, PanOnce, cameraShiftFor, clearShiftPx } from './clearPan'
import { freeGizmoArea } from './gizmoFit'
import { getObject } from './objectRegistry'
import { cameraGridInsets } from './views/gridInsets'
import { editorRectOnPage } from './views/viewState'

const world = new THREE.Vector3()
const ndc = new THREE.Vector3()

/**
 * Keeps a selection clear of an open bottom sheet (portrait-sheet design, rule 4, UX review m8): once per selection, on the first frame
 * the sheet is open while it is selected, a selected object whose centre would lie under the sheet, the bottom controls or near the free
 * view's edge is panned (the orbit's camera and target moved together) to the middle of the free view. Not in the plan, or with the
 * editor view hidden. The pan glides over the sheet's slide time (old minor F3), and stops where it is when the person presses or scrolls
 * the view, or the selection changes; with reduced motion asked for, it moves in one frame.
 */
export function ClearOfSheet() {
  const canvas = useThree((s) => s.gl.domElement)
  const [once] = useState(() => new PanOnce())
  const glide = useRef<{ id: string; glide: PanGlide } | null>(null)
  // The person taking the view (a press: orbit, pan, pinch; a wheel) stops a glide where it is.
  useEffect(() => {
    const stop = () => glide.current?.glide.stop()
    canvas.addEventListener('pointerdown', stop)
    canvas.addEventListener('wheel', stop, { passive: true })
    return () => {
      canvas.removeEventListener('pointerdown', stop)
      canvas.removeEventListener('wheel', stop)
    }
  }, [canvas])
  useFrame(({ controls, invalidate }) => {
    const s = useEditorStore.getState()
    const orbitNow = controls as unknown as OrbitControls | null
    const g = glide.current
    if (g) {
      const part = g.id === s.selectedId && orbitNow ? g.glide.step(performance.now()) : null
      if (part && orbitNow) {
        orbitNow.object.position.add(part)
        orbitNow.target.add(part)
        orbitNow.update()
      }
      // The view draws on demand: a glide asks for its next frame.
      if (!part || g.glide.done) glide.current = null
      else invalidate()
    }
    const insets = cameraGridInsets()
    const sheetOpen = insets !== null && insets.bottom > 0 && s.editorProjection !== 'plan'
    const id = s.selectedId
    if (id === null || !once.due(id, sheetOpen)) return
    const orbit = controls as unknown as OrbitControls | null
    const object = getObject(id)
    const page = canvas.getBoundingClientRect()
    const editor = editorRectOnPage(page)
    // Not drawn yet (a new object registers on its first render), or no editor view to pan: tried again next frame.
    if (!orbit || !object || !editor || editor.width === 0 || editor.height === 0) return
    once.done(id)
    const camera = orbit.object
    camera.updateMatrixWorld()
    object.getWorldPosition(world)
    ndc.copy(world).project(camera)
    if (ndc.z > 1) return // behind the eye
    const centre = { x: editor.x + ((ndc.x + 1) / 2) * editor.width, y: editor.y + ((1 - ndc.y) / 2) * editor.height }
    const shift = clearShiftPx(centre, freeGizmoArea(editor, { x: page.left, y: page.top, width: page.width, height: page.height }, insets))
    if (!shift) return
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const move = new PanGlide(cameraShiftFor(camera, world, shift, editor.height), performance.now(), reduced ? 0 : PAN_GLIDE_MS)
    glide.current = { id, glide: move }
    const part = move.step(performance.now())
    if (part) {
      camera.position.add(part)
      orbit.target.add(part)
      orbit.update()
    }
    if (!move.done) invalidate()
  })
  return null
}
