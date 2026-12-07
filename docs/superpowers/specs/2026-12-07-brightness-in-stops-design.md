# Brightness in stops (m2)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding m2. Owner approved 2026-12-07 ("yes").

Why: gaffers think in stops and in the f-stop a light gives at the subject; the Output slider is in lumens on a steep log scale (a short
drag moved the key about 5 stops). Lumens stay the stored unit (lux for a sun).

## Rules

1. **Stop buttons** under Output: −1, −⅓, +⅓, +1 stop. Each multiplies the output by 2^(stops), held to the slider's range; one undo step each.
2. **Stops while dragging.** While the Output slider is dragged, it shows the change since the drag began, to the nearest third
   ("−2⅓ stops", "+1 stop", "0 stops"). After release it is gone.
3. **Reading at the target.** For an aimed light (a target set) and for a sun: "At target: 860 lux · f/4 ⅓".
   - Lux: this light alone at its target (a sun: its lux anywhere), a meter facing the light, after its gel; no bounce, no other lights,
     nothing in the way. The help line says so.
   - A soft box is measured as a lit rectangle on its axis (exact for its size and distance), not as a point. A sun below the horizon reads 0.
   - f-stop: for the camera the camera view shows (resolved for the active shot), with its ISO, shutter and ND:
     N = sqrt(E · t · ISO / C / 2^ND), C = 12.5 · π / 0.18 ≈ 218, the incident constant that agrees with the renderer's exposure
     (an 18% grey card in E lux renders at grey at exactly that N). A handheld meter's usual C (250) would read about ⅙ stop apart.
   - The help line names the camera's settings: "For Camera 1: ISO 800, 1/48 s, no ND. This light alone, no bounce."
   - No camera: lux only, and "Add a camera to read an f-stop." A light switched off shows no reading.
4. **Thirds as gaffers say them:** the f-stop is rounded to the nearest third of a stop and named by its full stop (f/1, 1.4, 2, 2.8, 4,
   5.6, 8, 11, 16, 22, 32, 45, 64, 90, 128) plus " ⅓" or " ⅔". Below f/1: "under f/1"; above f/128: "over f/128".

## Approaches

- **Buttons, a drag note, and a reading at the target, lumens kept.** Small, and gives stops both relative (buttons, drag) and absolute
  (the f-stop). Chosen.
- A slider in stops: needs a reference level to count from; lumens still needed for real fixtures. Dropped.
- A dimmer percentage: a 2K fixture's percent says nothing about the subject. Left out (owner).

## Left to the builder

- Where the reading sits in the drawer (after Output), its accessible names: "At target" for the reading, buttons named "−1 stop",
  "−⅓ stop", "+⅓ stop", "+1 stop".
- The reading updates on commit (not during a gizmo drag).
