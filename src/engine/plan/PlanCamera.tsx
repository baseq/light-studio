import { useFrame, useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import { boundsFloorBox, fitPlanAround, planViewAbout } from '../../core/view/plan'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { liveViews } from '../views/viewState'
import { requestFrame } from '../frames'
import { planCameraInset, planFitInsets, setPlanCamera } from './planScene'

/** The scene (by its load generation) the plan was last fitted to: entering the plan for another scene fits it again. */
let fittedLoad: number | null = null

/** Frames the set's boundary again on the next plan frame (the plan's Fit button, plan-fit design rule 3): the view only, no undo step. */
export function requestPlanFit(): void {
  fittedLoad = null
  requestFrame()
}

/**
 * The plan's camera: an orthographic camera looking straight down, north (-Z) up the screen, driven by the editor store's `planView` (the
 * view renderer fits it to the editor rectangle each plan frame, see planLook.ts). It sees the default layer only. Mounted once in the
 * canvas; the camera is published for the renderer, the controls and the picks (`planCamera`).
 *
 * The first frame that shows the plan for a scene (the first time per scene, by its load generation), and the next after `requestPlanFit`,
 * frames the set's boundary (plan-fit design: its bounds, which hold every object; `fitPlan` in the part of the editor rectangle the screen
 * leaves uncovered: `setPlanFitInsets`), before anything is drawn.
 */
export function PlanCamera() {
  const canvas = useThree((s) => s.gl.domElement)
  const camera = useMemo(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000), [])
  useLayoutEffect(() => {
    setPlanCamera(camera, canvas)
    return () => setPlanCamera(null, null)
  }, [camera, canvas])
  // Before the frame's cause is taken (-2) and the views are drawn: the fitted view is drawn in this frame, and its request is this frame's.
  useFrame(({ scene, size }) => {
    const editor = useEditorStore.getState()
    if (editor.editorProjection !== 'plan') return
    const load = useDocumentStore.getState().loadGeneration()
    if (fittedLoad === load) return
    fittedLoad = load
    scene.updateMatrixWorld()
    const rect = liveViews()?.css.editor ?? { x: 0, y: 0, width: size.width, height: size.height }
    // Fitted into the part the screen leaves uncovered (planFitInsets), then centred there.
    const i = planFitInsets()
    // The insets are the canvas's edges; the editor rectangle may be part of it (split view).
    const x0 = Math.max(rect.x, i.left)
    const y0 = Math.max(rect.y, i.top)
    const x1 = Math.min(rect.x + rect.width, size.width - i.right)
    const y1 = Math.min(rect.y + rect.height, size.height - i.bottom)
    const open = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    const shown = open.width > 100 && open.height > 100 ? open : rect
    // The set's boundary, objects or none (plan-fit design, rules 1 and 2), clear of the camera view where it is the inset over the plan.
    const page = canvas.getBoundingClientRect()
    const over = planCameraInset()
    const hole = over ? { x: over.x - page.left, y: over.y - page.top, width: over.width, height: over.height } : null
    const { view: fit, area } = fitPlanAround([boundsFloorBox(useDocumentStore.getState().doc.bounds)], shown, hole)
    editor.setPlanView(planViewAbout(rect, { x: area.x + area.width / 2, y: area.y + area.height / 2 }, fit.centre, fit.metresPerPixel))
  }, -3)
  return null
}
