/**
 * The penumbra of an area source (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Simulation" 5): the shadow
 * filter of a soft box or a diffusion frame (src/engine/pcss.ts) is as wide as these say. Distances are measured from the source's face
 * (not from the hidden spot behind it that casts the shadow), along the light's axis. Pure.
 *
 * The source size is the face's larger side (`AreaEmitter.sourceSizeM`, the effective face: a less diffused box's is smaller): a soft
 * shadow is one disc-shaped filter, so a face's two sides cannot each be honoured; the larger side errs soft (a strip's shadow across it is
 * softer than a real strip's).
 */

/**
 * The penumbra's width (metres, across the light's axis at the receiver) a source `sourceSizeM` across gives a blocker `dBlockerM` from its
 * face on a receiver `dReceiverM` from it, by similar triangles: sourceSize × (dReceiver − dBlocker) / dBlocker. 0 when the receiver is not
 * beyond the blocker (contact is sharp), and for a blocker at the face or a size that is not a positive number.
 */
export function penumbraWidth(sourceSizeM: number, dBlockerM: number, dReceiverM: number): number {
  if (!(sourceSizeM > 0) || !(dBlockerM > 0) || !(dReceiverM > dBlockerM)) return 0
  return (sourceSizeM * (dReceiverM - dBlockerM)) / dBlockerM
}

/**
 * The part of a face of `faceSizeM` a blocker `dBlockerM` from it is lit by, as a source size (metres). A face whose beam is not narrowed
 * (`beamHalfRad` π/2: a diffused box, a frame) lights it from all of itself. A narrowed beam (a grid that cuts, a bare parabolic: the beam's
 * half-angle, `softboxBeamHalfRad`) reaches the blocker only from the patch of the face inside that angle seen from the blocker, a disc 2 ·
 * dBlocker · tan(half-angle) across, at most the face: a gridded box's shadow hardens up close, as a real one's does.
 */
export function effectiveSourceSizeM(faceSizeM: number, beamHalfRad: number, dBlockerM: number): number {
  if (!(beamHalfRad < Math.PI / 2)) return faceSizeM
  return Math.min(faceSizeM, 2 * Math.max(0, dBlockerM) * Math.tan(Math.max(0, beamHalfRad)))
}

/**
 * The blocker distance from the face (metres) at which a face of `faceSizeM` with a beam of `beamHalfRad` gives a penumbra `widthM` wide on
 * a receiver `dReceiverM` from it: `penumbraWidth` of `effectiveSourceSizeM`, inverted (it grows as the blocker nears the face). The
 * shader's blocker search asks this of every width it tries (src/engine/pcss.ts, transcribed there). Each of the two sizes inverts on its
 * own; the penumbra is the smaller of the two, so the blocker distance is the nearer:
 * - the whole face: w = S · (d − b) / b, so b = d / (1 + w / S);
 * - a narrowed beam's patch: w = 2 · b · tan(a) · (d − b) / b = 2 · tan(a) · (d − b), so b = d − w / (2 · tan(a)).
 * 0 (the face) when no blocker gives a penumbra that wide (a narrowed beam's is at most 2 · d · tan(a)).
 */
export function blockerDistanceForPenumbra(widthM: number, faceSizeM: number, beamHalfRad: number, dReceiverM: number): number {
  let b = dReceiverM / (1 + Math.max(0, widthM) / faceSizeM)
  if (beamHalfRad < Math.PI / 2) b = Math.min(b, dReceiverM - Math.max(0, widthM) / (2 * Math.tan(Math.max(1e-6, beamHalfRad))))
  return Math.max(0, b)
}
