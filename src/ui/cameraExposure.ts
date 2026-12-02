import { autoIso, cameraEv100, shutterSeconds, stopsFromMidGrey, viewerEvFor } from '../core/optics/exposure'
import { autoIsoNote, viewerCopyNote } from '../core/optics/format'
import { setEnvironment, updateNode } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import type { CameraNode } from '../core/schema/types'
import { meterCamera } from '../engine/cameraMeter'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot } from '../store/resolvedNode'

export const NOTHING_TO_METER_CAMERA = 'Nothing to meter: the camera sees no lit surface.'
export const SCENE_CHANGED_WHILE_METERING = 'The scene changed while metering. Press Auto ISO again.'

const doc = () => useDocumentStore.getState()

/** The camera `id` resolved for the active shot now, or null when it is no longer a camera of the scene. */
function cameraNow(id: string): CameraNode | null {
  const d = doc().doc
  if (!Object.hasOwn(d.nodes, id)) return null
  const n = resolveNode(d, activeShot(), id)
  return n.kind === 'camera' ? n : null
}

const note = (cameraId: string, text: string | null) => useEditorStore.setState({ cameraNote: text === null ? null : { cameraId, text } })

/**
 * Auto for a camera: meters what the camera sees once (see `meterCamera`) and sets its ISO, alone, so the average lands on 18% grey, in one
 * document edit for the active shot (an override in a shot, as any camera edit). The ISO is a real third-stop value (within 1/6 stop of
 * grey: live-fields design, rule 3); outside the ISO
 * range it is clamped and a note says how far off the image still is and what to change. The "Exposure" read-out gets how the reading sits
 * against 18% grey at the new settings. With nothing to meter, or no reading, it changes nothing and says why. A reading taken while the
 * scene changed is dropped.
 */
export async function autoCameraIso(id: string): Promise<void> {
  if (doc().readOnly || !cameraNow(id)) return
  const loaded = doc().loadGeneration()
  const before = doc().doc
  const shot = activeShot()
  const result = await meterCamera(() => cameraNow(id))
  const node = cameraNow(id)
  if (!node || doc().readOnly) return
  if (doc().loadGeneration() !== loaded || doc().doc !== before || activeShot() !== shot) return note(id, SCENE_CHANGED_WHILE_METERING)
  if (result.kind === 'unavailable') return note(id, result.reason)
  const t = shutterSeconds(node.shutterAngle, node.frameRate)
  const auto = result.kind === 'reading' ? autoIso(result.average, node.fNumber, t, node.ndStops) : null
  if (result.kind !== 'reading' || !auto) return note(id, NOTHING_TO_METER_CAMERA)
  doc().apply((d) => updateNode(d, shot, id, { iso: auto.iso }))
  // Set after the edit, which clears a camera's last reading.
  useEditorStore.setState({
    cameraReading: { cameraId: id, stops: stopsFromMidGrey(result.average, cameraEv100(node.fNumber, t, auto.iso, node.ndStops)) },
    cameraNote: ((text) => (text === null ? null : { cameraId: id, text }))(autoIsoNote(auto.clampedStops, auto.iso, node.ndStops)),
  })
}

/**
 * Copy to viewer: sets the scene's viewer exposure (the editor view's EV) to the camera's EV100, in one document edit, so the two views show
 * the scene alike. Beyond the viewer's range it is clamped and a note says so. The camera's own reading and note stay (its view is unchanged).
 */
export function copyCameraToViewer(id: string): void {
  const node = cameraNow(id)
  if (doc().readOnly || !node) return
  const ev100 = cameraEv100(node.fNumber, shutterSeconds(node.shutterAngle, node.frameRate), node.iso, node.ndStops)
  const { ev, clamped } = viewerEvFor(ev100)
  doc().apply((d) => setEnvironment(d, { exposureEv: ev }))
  if (clamped) note(id, viewerCopyNote(ev100, ev))
}
