import { useFrame, useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import { fitPlanAround, planFitTarget, planViewAbout, planViewShows } from '../../core/view/plan'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { liveViews } from '../views/viewState'
import { requestFrame } from '../frames'
import { planCameraInset, planFitBoxes, planFitInsets, setPlanCamera } from './planScene'

/**
 * The scene (by its load generation) and the plan's size (full or the small inset) it was last fitted for: entering the plan for another
 * scene, or the plan changing between full size and the small inset, fits it again (camera-placement design, rule 8).
 */
let fittedFor: string | null = null

/** The key the plan is fitted for now: the scene's load generation and whether the plan is the small inset. */
function fitKey(): string {
  return `${useDocumentStore.getState().loadGeneration()}:${liveViews()?.inset === 'editor' ? 'small' : 'full'}`
}

/** Whether the plan's next frame will frame it afresh (a scene or a plan size not fitted yet, or a Fit asked for): its view is about to change. */
export function planFitPending(): boolean {
  return fittedFor !== fitKey()
}

/**
 * How many times the plan framed itself afresh because its size (or the scene) changed, not because a Fit was asked for: each discards the
 * view, and with it the pan that kept the selection clear of the side view, which is then due again (SideView).
 */
let ownRefits = 0
export const planOwnRefits = (): number => ownRefits

/** Marks the plan as fitted for what it shows now (the fit itself; tests that stand in for it). */
export function notePlanFitted(): void {
  if (fittedFor !== null && fittedFor !== fitKey()) ownRefits++
  fittedFor = fitKey()
}

/** Frames the plan again on the next plan frame (the plan's Fit button, plan-fit design rule 3): the view only, no undo step. */
export function requestPlanFit(): void {
  fittedFor = null
  requestFrame()
}

/** How far in from the small plan's edge a new camera must stand to count as shown (its symbol is about this size), in CSS pixels. */
const SHOWN_MARGIN_PX = 16

/**
 * Fits the small inset plan again when the floor point `p` (a camera just added) is outside it, so the new camera is not off-screen
 * until Fit (old minor D7). One inside leaves the view, and the user's pinch and pan, as they are; the full-size plan frames the set's
 * bounds, which hold every object.
 */
export function showInSmallPlan(p: { x: number; z: number }): void {
  const live = liveViews()
  const rect = live?.css.editor
  if (live?.inset !== 'editor' || !rect) return
  if (!planViewShows(useEditorStore.getState().planView, rect, p, SHOWN_MARGIN_PX)) requestPlanFit()
}

/**
 * The plan's camera: an orthographic camera looking straight down, north (-Z) up the screen, driven by the editor store's `planView` (the
 * view renderer fits it to the editor rectangle each plan frame, see planLook.ts). It sees the default layer only. Mounted once in the
 * canvas; the camera is published for the renderer, the controls and the picks (`planCamera`).
 *
 * The first frame that shows the plan for a scene (the first time per scene, by its load generation), and the next after `requestPlanFit`,
 * frames the set's boundary (plan-fit design: its bounds, which hold every object), or in the small inset plan the objects
 * (camera-placement design, rule 7), in the part of the editor rectangle the screen leaves uncovered (`setPlanFitInsets`) and clear of
 * the camera view drawn over it, before anything is drawn.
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
    if (!planFitPending()) return
    notePlanFitted()
    const small = liveViews()?.inset === 'editor'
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
    // The small inset plan frames the objects instead (camera-placement design, rule 7).
    const { view: fit, area } = fitPlanAround(planFitTarget(small, small ? planFitBoxes() : [], useDocumentStore.getState().doc.bounds), shown, hole)
    editor.setPlanView(planViewAbout(rect, { x: area.x + area.width / 2, y: area.y + area.height / 2 }, fit.centre, fit.metresPerPixel))
  }, -3)
  return null
}
