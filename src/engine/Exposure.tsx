import { addAfterEffect, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { exposureScale } from '../core/optics/exposure'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { createMeter, setMeterProbe, type Meter } from './metering'
import { requestEditorFrame } from './frames'
import { activeCameraNode, prepareCineCameraFor } from './views/activeCamera'
import { litSceneMounted, litSomewhere } from './views/litSomewhere'
import { createSavedLook, enterCameraLook, leaveCameraLook } from './views/viewLook'
import { liveViews } from './views/viewState'
import { viewStats } from './views/viewStats'

/**
 * Pixels on the long side of the float target a frame average is metered in (the canvas's aspect is kept), and at least as many on its
 * short side: the stage screen's editor view fills a wide window, and a target only 160 px tall there sampled a small bright source too
 * coarsely (Auto jumped by over half a stop as the view turned by a pixel; environment.spec).
 */
const METER_SIZE = 256

/**
 * The one owner of the renderer's tone-mapping exposure for the editor view: Lit view shows the scene at the document's (viewer) exposure,
 * Layout view at the fixed work-light exposure of 1 (the camera view has its own: see views/ViewLayout.tsx). It also offers metering of
 * either view (see `meterAverageLuminance`).
 */
export function Exposure() {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const ev = useDocumentStore((s) => s.doc.environment.exposureEv)
  useEffect(() => {
    get().gl.toneMappingExposure = lit ? exposureScale(ev) : 1
    // Set on the renderer, not through a prop: ask for the frame that shows it. Only the editor view uses it (the camera view keeps its image);
    // a change of view mode is an editor-state change, which asks for a full frame of its own.
    requestEditorFrame()
  }, [get, lit, ev])

  useEffect(() => {
    let meter: Meter | null | undefined
    const saved = createSavedLook()
    setMeterProbe({
      average(view, metered) {
        const { gl, scene, camera } = get()
        if (meter === undefined) meter = createMeter(gl, METER_SIZE, METER_SIZE)
        if (!meter) return null
        scene.updateMatrixWorld()
        if (view === 'editor') {
          camera.updateMatrixWorld()
          // The editor view's shape (its rectangle in the layout); the whole canvas before the first frame.
          const editor = liveViews()?.device.editor
          return meter.capture(scene, camera, editor && editor.width > 0 && editor.height > 0 ? editor : undefined).averageLuminance()
        }
        // Scene lights exist only while some view is Lit or a camera's Auto asked for them, and only once they are mounted: before that a
        // camera reading would be of an unlit scene, so there is none (null) rather than a wrong one.
        if (!litSomewhere() || !litSceneMounted()) return null
        const node = metered ?? activeCameraNode()
        const cine = node ? prepareCineCameraFor(node) : null
        if (!node || !cine) return null
        enterCameraLook(scene, saved)
        viewStats.cameraMeterRenders++
        try {
          // The sensor's shape: only the aspect matters, the meter target has a fixed long side.
          return meter.capture(scene, cine, { width: node.sensorWidth * 100, height: node.sensorHeight * 100 }).averageLuminance()
        } finally {
          leaveCameraLook(scene, saved)
        }
      },
      supported() {
        if (meter === undefined) meter = createMeter(get().gl, METER_SIZE, METER_SIZE)
        return meter !== null
      },
      afterNextFrame(callback, editorOnly) {
        const remove = addAfterEffect(() => {
          remove()
          callback()
        })
        if (editorOnly) requestEditorFrame()
        else invalidate()
      },
    })
    return () => {
      setMeterProbe(null)
      meter?.dispose()
    }
  }, [get, invalidate])
  return null
}
