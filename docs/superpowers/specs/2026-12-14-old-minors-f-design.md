# Old minors, round F: polish

Source: deferred minors from the reviews of the iPad UX review's items (m2, m7, m8, m9, m10, aim lock), listed to the owner as round F and
approved on 2026-12-14. Branch `m3-tablet-first-layout`.

## F1. Plan labels

- **Width of a name.** A label's box is no longer `characters x 7.2 px`: each character counts by its kind (narrow letters such as `i l t
  f`, the space, lower case, digits, capitals, the widest letters `M W m w`), so a name in capitals is not drawn wider than its box and
  over a neighbour. The estimate may be a little wide; it must not be narrow. An e2e test compares the drawn width (`getBBox`) with the
  box for names in capitals, in lower case and with digits.
- **Never on its own beam.** A name has no spot on the side its symbol faces (a spot whose direction from the symbol is within 45° of
  the heading on screen): the below spot of a light shining down the screen, the right spot of one shining right. A light aimed steeply
  down has no heading on the plan, as now.
- **No jumping during a drag.** Each spot has a slot name (`right`, `left`, `above`, `below`; an angle's `usual`, `lower`, `upper`). While
  an object (or a target) is dragged in the plan, a label goes back to the slot it had in the last placement when that slot is still
  offered and free; otherwise to its first free spot, as now. A kept label (the selection's) with no free spot stays in its last slot.
  After the drag, labels take their preferred free places again (review: remembered for good, a label pushed aside would stay aside).

## F2. Field notes name their unit

A field whose unit is in its row title, not beside it (a wall's Thickness, a camera's Sensor width and height), gives its unit to its
notes only: "Takes 0.02 to 1 m · kept 0.1 m", "Takes 4 to 70 mm · kept 36 mm". `NumberField` takes `noteUnit`, used where `unit` is
not given.

## F3. The portrait pan glides

When a selection is panned clear of the bottom sheet (portrait-sheet design, rule 4), the view moves over 200 ms, the sheet's own slide
time, easing out, instead of in one frame. The glide stops where it is when the person starts to orbit, pinch or pan, the selection
changes, or the view turns to the plan. Its frames are editor-only (`requestEditorFrame`): the camera view keeps its image (review). With reduced motion asked for, it moves in one frame as before. When the pan fires is unchanged (once per selection, on the
first frame the sheet is open while it is selected), so an Undo that reselects an object now glides rather than jumps.

## F4. "Aimed: move only" only where it applies

The pill under the Transform bar shows only in the 3D view. The plan has no gizmo, so it says nothing there.

## F5. The help line's ISO is a whole number

The f-stop help under a light's target reading writes ISO as the ISO field shows it (`Math.round`): "ISO 813", never "ISO 812.7".

## Review

A fresh reviewer found nothing Critical. Important, both fixed test-first: the glide's frames redrew the camera view too; a kept label
with no free spot jumped to its first spot. Minors fixed: slots remembered only during a drag; round capitals (`O C D G H N Q U`) counted
wider, with an e2e case ("DOOR" drew 35.2 px against a 34.4 px box); the glide stops on turning to the plan.

## Left for later

- Text outside Latin letters (CJK, emoji) is counted as a lower-case letter and draws wider; the 3 px halo is only partly in the gap.

- A label still ignores beams other than its own, drag readouts, the scale bar and the Fit button.
- Other NumberFields without a unit (ISO, f-number) need none.
