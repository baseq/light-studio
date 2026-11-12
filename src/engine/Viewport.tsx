import { OrbitControls } from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import { PCFShadowMap } from 'three'
import { exposureFromEv } from '../core/light/exposure'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { configureKtx2 } from './assets/loaders'
import { FrameRequester } from './FrameRequester'
import { E2EHook } from './E2EHook'
import { Gizmo } from './Gizmo'
import { GroundPlane } from './GroundPlane'
import { GridFloor } from './GridFloor'
import { EDITOR_ONLY } from './metering'
import { SceneNodes } from './SceneNodes'
import { ShadowFitter } from './ShadowFitter'
import { resetTapClaim, tapClaimed, TAP_SLOP_PX } from './tap'
import { WorkLight } from './WorkLight'

/** Layout view keeps the fixed work-light exposure; Lit view shows the scene at the document's exposure. */
function ViewExposure() {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const ev = useDocumentStore((s) => s.doc.environment.exposureEv)
  useEffect(() => {
    get().gl.toneMappingExposure = lit ? exposureFromEv(ev) : 1
    invalidate() // set on the renderer, not through a prop: ask for the frame that shows it
  }, [get, invalidate, lit, ev])
  return null
}

/**
 * Lit view only. three.js 0.187 removed PCFSoftShadowMap (it falls back to PCFShadowMap with a warning), so that is asked for directly.
 * The maps are drawn on request (`ShadowFitter` asks when something changed), not every frame.
 */
const LIT_SHADOWS = { type: PCFShadowMap, autoUpdate: false }

export function Viewport() {
  const viewMode = useEditorStore((s) => s.viewMode)
  const [paused, setPaused] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // Context events do not bubble, so listen in the capture phase on the wrapper. That is set up
  // before the canvas exists, so an early loss cannot be missed.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const lost = (e: Event) => {
      e.preventDefault()
      setPaused(true)
    }
    const restored = () => setPaused(false)
    el.addEventListener('webglcontextlost', lost, true)
    el.addEventListener('webglcontextrestored', restored, true)
    // Deselect on a tap that nothing claimed. R3F's onPointerMissed has a fixed 2 px slop, so decide here
    // with the shared 4 px rule. The decision waits a task so node and gizmo handlers run first.
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => {
      resetTapClaim()
      down = { x: e.clientX, y: e.clientY }
    }
    const onClick = (e: MouseEvent) => {
      const start = down
      if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP_PX) return
      setTimeout(() => {
        if (!tapClaimed()) useEditorStore.getState().select(null)
      }, 0)
    }
    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('click', onClick, true)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('click', onClick, true)
      el.removeEventListener('webglcontextlost', lost, true)
      el.removeEventListener('webglcontextrestored', restored, true)
    }
  }, [])
  return (
    <div ref={root} className="light-studio-viewport" style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* three-stdlib's TransformControls resets the inline touch-action to "" on every pointer up (anywhere on the
          page), after which the browser steals touch drags as pans (pointercancel). A stylesheet rule survives that. */}
      <style>{'.light-studio-viewport, .light-studio-viewport * { touch-action: none; }'}</style>
      <Canvas
        dpr={[1, 2]}
        frameloop="demand"
        shadows={viewMode === 'lit' ? LIT_SHADOWS : false}
        camera={{ fov: 50, position: [4, 3, 6], near: 0.05, far: 500 }}
        onCreated={({ camera, gl, invalidate }) => {
          camera.lookAt(0, 0, 0)
          invalidate()
          configureKtx2(gl)
        }}
      >
        <color attach="background" args={['#1f2328']} />
        {viewMode === 'layout' && <WorkLight />}
        <ViewExposure />
        <FrameRequester />
        <ShadowFitter />
        {viewMode === 'lit' && <GroundPlane />}
        <group userData={{ [EDITOR_ONLY]: true }}>
          <GridFloor />
        </group>
        <SceneNodes />
        <Gizmo />
        <E2EHook />
        <OrbitControls makeDefault target={[0, 0, 0]} enableDamping maxPolarAngle={Math.PI / 2 - 0.02} />
      </Canvas>
      {paused && (
        <div
          role="status"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.6)',
            color: 'white',
          }}
        >
          Graphics paused
        </div>
      )}
    </div>
  )
}
