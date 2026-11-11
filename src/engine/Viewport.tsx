import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import { useEditorStore } from '../store/editorStore'
import { E2EHook } from './E2EHook'
import { Gizmo, gizmoEngaged } from './Gizmo'
import { GridFloor } from './GridFloor'
import { SceneNodes } from './SceneNodes'
import { WorkLight } from './WorkLight'

export function Viewport() {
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
    return () => {
      el.removeEventListener('webglcontextlost', lost, true)
      el.removeEventListener('webglcontextrestored', restored, true)
    }
  }, [])
  return (
    <div ref={root} style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        dpr={[1, 2]}
        shadows={false}
        camera={{ fov: 50, position: [4, 3, 6], near: 0.05, far: 500 }}
        onPointerMissed={() => {
          if (!gizmoEngaged()) useEditorStore.getState().select(null)
        }}
        onCreated={({ camera }) => camera.lookAt(0, 0, 0)}
      >
        <color attach="background" args={['#1f2328']} />
        <WorkLight />
        <GridFloor />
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
