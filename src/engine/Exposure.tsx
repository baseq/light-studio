import { addAfterEffect, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { exposureFromEv } from '../core/light/exposure'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { createMeter, setMeterProbe, type Meter } from './metering'

/** Pixels on the long side of the float target a frame average is metered in (the canvas's aspect is kept). */
const METER_SIZE = 256

/**
 * The one owner of the renderer's tone-mapping exposure: Lit view shows the scene at the document's exposure, Layout view at the fixed
 * work-light exposure of 1. It also offers metering of the frame (see `meterAverageLuminance`).
 */
export function Exposure() {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const ev = useDocumentStore((s) => s.doc.environment.exposureEv)
  useEffect(() => {
    get().gl.toneMappingExposure = lit ? exposureFromEv(ev) : 1
    invalidate() // set on the renderer, not through a prop: ask for the frame that shows it
  }, [get, invalidate, lit, ev])

  useEffect(() => {
    let meter: Meter | null | undefined
    setMeterProbe({
      average() {
        const { gl, scene, camera } = get()
        if (meter === undefined) meter = createMeter(gl, METER_SIZE)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        return meter.capture(scene, camera).averageLuminance()
      },
      afterNextFrame(callback) {
        const remove = addAfterEffect(() => {
          remove()
          callback()
        })
        invalidate()
      },
    })
    return () => {
      setMeterProbe(null)
      meter?.dispose()
    }
  }, [get, invalidate])
  return null
}
