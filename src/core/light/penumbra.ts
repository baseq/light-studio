/**
 * The penumbra of an area source (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Simulation" 5): the shadow
 * filter of a soft box or a diffusion frame (src/engine/pcss.ts) is as wide as these say. Distances are measured from the source's face
 * (not from the hidden spot behind it that casts the shadow), along the light's axis. Pure.
 *
 * A face has two sides (the effective face, `AreaEmitter.widthM` and `heightM`: a less diffused box's is smaller), and each casts its own
 * penumbra along its own axis: a strip's shadow is sharper across the strip than along it. The shader filters an ellipse, each axis as wide
 * as that axis's penumbra (`penumbraWidthsM`), and its blocker search asks, along each search point's direction, the source size of the
 * face's ellipse in that direction (`sourceSizeAlongM`, `blockerDistanceForPenumbraAlong`).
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

/** The source size along each of a face's axes for a blocker `dBlockerM` from it: each side through `effectiveSourceSizeM`. */
export function faceSourceSizesM(widthM: number, heightM: number, beamHalfRad: number, dBlockerM: number): { widthM: number; heightM: number } {
  return { widthM: effectiveSourceSizeM(widthM, beamHalfRad, dBlockerM), heightM: effectiveSourceSizeM(heightM, beamHalfRad, dBlockerM) }
}

/**
 * The penumbra's width along each of a face's axes (metres at the receiver), each from that axis's source size (`faceSourceSizesM`): the
 * axes of the ellipse the shader filters over.
 */
export function penumbraWidthsM(widthM: number, heightM: number, beamHalfRad: number, dBlockerM: number, dReceiverM: number): { widthM: number; heightM: number } {
  const s = faceSourceSizesM(widthM, heightM, beamHalfRad, dBlockerM)
  return { widthM: penumbraWidth(s.widthM, dBlockerM, dReceiverM), heightM: penumbraWidth(s.heightM, dBlockerM, dReceiverM) }
}

/** The radius of the ellipse of the face's two sides along a direction `angleRad` from its width axis: 1 / √((cos a / w)² + (sin a / h)²). */
function faceSizeAlongM(widthM: number, heightM: number, angleRad: number): number {
  return 1 / Math.hypot(Math.cos(angleRad) / widthM, Math.sin(angleRad) / heightM)
}

/**
 * The source size along a direction `angleRad` from the face's width axis (in its plane) for a blocker `dBlockerM` from it: the face's
 * ellipse of its two sides in that direction, held to a narrowed beam's patch (`effectiveSourceSizeM` of that size). On an axis, that axis's
 * `faceSourceSizesM`; between the axes, a narrowed beam's patch clips the ellipse to a disc, slightly larger than clipping each axis would
 * give (the search alone uses it, to tell which blockers matter: the filter's ellipse is per axis).
 */
export function sourceSizeAlongM(widthM: number, heightM: number, beamHalfRad: number, dBlockerM: number, angleRad: number): number {
  return effectiveSourceSizeM(faceSizeAlongM(widthM, heightM, angleRad), beamHalfRad, dBlockerM)
}

/**
 * The blocker distance from the face at which the face gives a penumbra `widthM` wide along a direction `angleRad` from its width axis:
 * `penumbraWidth` of `sourceSizeAlongM`, inverted (`blockerDistanceForPenumbra` of the face's size along it). The shader transcribes it
 * with w / size = width · √((cos a / w)² + (sin a / h)²) (src/engine/pcss.ts).
 */
export function blockerDistanceForPenumbraAlong(widthM: number, faceWidthM: number, faceHeightM: number, beamHalfRad: number, angleRad: number, dReceiverM: number): number {
  return blockerDistanceForPenumbra(widthM, faceSizeAlongM(faceWidthM, faceHeightM, angleRad), beamHalfRad, dReceiverM)
}
