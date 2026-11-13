import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { useEditorStore } from '../store/editorStore'
import { runQualityBenchmark } from './qualityBenchmark'
import { runQualityTest, setQualityTestRunner, startUpTestWanted } from './qualitySettings'
import { viewStats } from './views/viewStats'

/** How long the viewport must have drawn nothing before the start-up test runs (ms), and how often that is checked. */
export const IDLE_BEFORE_TEST_MS = 1000
const CHECK_MS = 250

/**
 * Inside the canvas: gives the timing test (src/engine/qualitySettings.ts) the renderer, and starts it at the first start once the viewport
 * is idle: its first frame drawn, then nothing drawn for IDLE_BEFORE_TEST_MS, no depth of field pending, the page visible and the WebGL
 * context there. It runs between tasks (the page stays responsive), so it never delays the first paint of the scene. Renders nothing.
 */
export function QualityTest() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    setQualityTestRunner(() => runQualityBenchmark(gl, { appFrames: () => viewStats.frames }))
    if (!startUpTestWanted()) return () => setQualityTestRunner(null)
    let frames = viewStats.frames
    let quietSince = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      if (viewStats.frames !== frames) {
        frames = viewStats.frames
        quietSince = now
        return
      }
      const idle =
        frames > 0 &&
        now - quietSince >= IDLE_BEFORE_TEST_MS &&
        !useEditorStore.getState().dofPending &&
        document.visibilityState === 'visible' &&
        !gl.getContext().isContextLost()
      if (!idle) return
      clearInterval(timer)
      if (startUpTestWanted()) void runQualityTest()
    }, CHECK_MS)
    return () => {
      clearInterval(timer)
      setQualityTestRunner(null)
    }
  }, [gl])
  return null
}
