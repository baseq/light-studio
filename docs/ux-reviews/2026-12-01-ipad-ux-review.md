# iPad UX review, 2026-12-01

Reviewed on branch `m3-tablet-first-layout`, production build, in Playwright's WebKit as an 11-inch iPad Pro (1194 × 834 pt landscape,
834 × 1194 portrait, touch screen, scenes in IndexedDB). Taps were real touch taps; drags and holds used the mouse as one finger.
Screenshots are named below; they are in the reviewer's work folder (`<OS temp>/light-studio-ux/2026-12-01/`), not in the repo.

## 1. Summary

- Overall: a calm, well-made tool. Film terms are right, every step can be undone, and the Fine/Snap work does what the owner asked for.
  Where it hurts is **what happens around** a move: aims that silently let go, sizes that lift objects off the floor, and new lights and
  cameras that land somewhere unhelpful.
- Problem 1: turning an aimed light or camera with the gizmo silently drops its aim (the target dot vanishes; one grey line in the drawer says so).
- Problem 2: the size of a box is a multiplier, and changing it leaves the box floating (the "table" hovers 12.5 cm above the floor).
- Problem 3: auto-aim points lights at 1.6 m whatever the subject, so on a table the hot spot lands on the wall behind it.
- Best thing: Fine moves feel right. 40 pt of finger moved a light 34 cm normally and 3.4 cm with Fine, with a clear readout
  ("+3.4 cm along X · Fine") and one Undo per drag.

## 2. Findings

Counts: **0 Blocker, 6 Major, 10 Minor, 6 Polish.** Most severe first.

### Major

**M1. Turning an aimed light or camera silently releases its aim**
- Journey 4 (fine placement), turning the key light. The Fresnel spot had been auto-aimed, then re-aimed at the table top in the side view.
- What happened: Rotate on its ring, a short Fine turn (readout "+7.0° · Fine"). On release the light became "Free: turned by its rotation":
  the target fields went, the target dot left the plan, and the side view went away. Nothing on screen says so except a grey line far down
  the drawer. The aim work from journey 3 was gone. The same is true of a camera after "Set from view".
- What a user expects: a gaffer "pans the head a few degrees"; the light should still be aimed (the target moves with the turn), or at
  least the app should say it let go of the target.
- Screenshots: `42-light-rotate-fine-middrag.png`, `44-plan-after-rotate-unaimed.png`, `45-ring-after-unaim.png`.
- Suggestion: for an aimed object, turn the **target** round the light (pan and tilt) instead of switching to free rotation, so the aim
  survives. If free rotation must stay, show a short notice ("Fresnel spot 1 is no longer aimed · Undo · Re-aim") and keep Aim enabled
  on its ring. Blender's "Track To" and set-previs tools keep the constraint and move the target.
- Confidence: high (seen in the drawer, plan and ring).

**M2. Setting a box's size: it is a multiplier, and the box floats afterwards**
- Journey 2, "set its size" for a table. The drawer offers Scale (x) 1, 1, 1, not sizes in metres. To make a 1.6 × 0.75 × 0.8 m table I
  had to know that a new box is 1 m on every side. After Scale Y 0.75, Position Y stayed 0.5, so the table's underside is 12.5 cm above
  the floor. In 3D it is hard to notice; through the camera it is obvious.
- Screenshots: `12-scaled-table.png` (Scale fields), `62-camera-view-drawer-tucked.png` (the table hovering, its shadow apart from it).
- Suggestion: show **Size (m)**: width, depth, height, and keep the object's base where it was (resting objects stay on the floor). Keep
  Scale for imported models if needed. SketchUp and Shapr3D both type real dimensions.
- Confidence: high.
- Status (2026-12-01): fixed, `docs/superpowers/specs/2026-12-01-size-in-metres-design.md`: Size (m) replaces Scale; a typed size or a Scale-handle drag keeps the bottom where it was.

**M3. Auto-aim aims lights at 1.6 m, not at the subject**
- Journey 3, adding a key and a fill. Each new light was aimed at the table's X and Z but at a height of 1.6 m (eye height). The table top
  is under 1 m, so the beam's centre passed over it and the hot spot fell on the wall behind. The LED panel added in portrait did the same.
- Screenshots: `24-fresnel-added.png` (hot spot on the wall), `30-plan-key-selected.png` (side view: target 1.60 m),
  `90-portrait-plan-led.png` (Target Y 1.6).
- Suggestion: aim at the nearest object's centre (or the top of a low object); keep 1.6 m only when the nearest object is a person-sized
  one or there is none. Then re-aiming (which worked well in the side view) becomes the exception.
- Confidence: high.

**M4. Rotate, Aim and the other object tools are hidden behind a hold, with no hint**
- Journeys 1 and 2. The first screen is an empty grid, the top bar and a "+" (`01-first-open.png`): nothing says "hold on the floor or
  on an object". The "+" is found quickly and adds things well. But selecting an object only gives the move arrows and the drawer; to turn
  the table I needed the object ring, which only a press-and-hold opens. A first-time user who never holds can only type angles.
- Taps: turn a box = hold (about 0.6 s) + tap Rotate + drag. Without knowing the hold, there is no on-screen path to Rotate.
- Screenshots: `01-first-open.png`, `03-box-added.png`, `08-object-ring.png`.
- Suggestion: (a) an empty-scene hint ("Tap + to add a set piece · Hold on the floor or on an object for more"), dismissable, shown until
  the first hold; (b) Move / Rotate buttons on the Fine/Snap bar while something is selected (Procreate and Shapr3D keep mode switches
  in view); (c) "Rotate" and "Aim" also in the drawer.
- Confidence: medium-high; a real person may try holding sooner on an iPad than I would guess.
- Status (2026-12-01): fixed, `docs/superpowers/specs/2026-12-01-findable-tools-design.md`: Move, Rotate and Scale on the Transform bar; a one-time empty-scene hint. Part (c) was already in the drawer (Aim / Release aim).

**M5. The plan opens at an unhelpful zoom, with no way back to "show everything"**
- Journey 2 (walls) and journey 8. The first time, the plan opened so close that the table filled the screen (scale bar 0.2 m). Later it
  framed the whole set, but in portrait everything sat in a small cluster with overlapping labels. There is no "zoom to fit" or zoom
  button, so recovery depends on pinch (not testable here; I had to send synthetic wheel events to draw walls).
- Screenshots: `14-plan.png`, `15-wall-mode.png`, `90-portrait-plan-led.png`.
- Suggestion: open the plan framed on the set's boundary (or the objects plus a margin), and add a "Fit" button near the scale bar
  (Figma's Shift+1, Procreate's pinch-snap). A double-tap on empty plan could also fit.
- Confidence: medium; pinch may make this smaller on the iPad, but the first framing is still wrong.
- Status (2026-12-01): fixed, `docs/superpowers/specs/2026-12-01-plan-fit-design.md`: the plan opens framed on the set's boundary; a Fit button beside the scale bar frames it again.

**M6. New cameras land close to the subject, and further cameras stack on top of each other**
- Journey 5. "Add camera" put Camera 1 at the middle of the set, 1.6 m high and about 1.3 m from the table at 35 mm: the first frame was a
  bright close-up that was hard to read. Cameras 2 to 4 were placed almost on top of each other, so the grid showed four near-identical
  close-ups. "Set from view" (one tap) fixed Camera 1 nicely.
- Screenshots: `57-camera-added.png`, `59-set-from-view.png`, `82-camera-limit.png`.
- Suggestion: place a new camera where the editor view is (as Set from view does), aimed at the nearest object; offset each further
  camera (for example 30° round the subject) so a second camera is a second angle.
- Confidence: high.
- Status (2026-12-01): fixed, `docs/superpowers/specs/2026-12-01-camera-placement-design.md`: new cameras stand 2.5-6 m from the subject toward the view, each further one 30° round; the camera stage's small plan frames the objects.

### Minor

**m1. The drawer does not follow a drag, and shows long decimals**
- Journeys 2 and 4. While dragging, the readout updated but the drawer's Position X stayed at 0 until release; afterwards it showed
  -1.249 where the readout had said -1.25. Rotations read 45.665, 13.442; Auto ISO set ISO 447.
- Screenshots: `06-drag-x-arrow-middrag.png`, `53-plan-fine-turn-middrag.png`, `29-objects-list.png`.
- Suggestion: update the fields live during a drag; show 2 decimals for metres and 1 for degrees (keep full precision inside); round
  Auto ISO to the nearest third-stop ISO (400, 500…) or say why not.
- Confidence: high.
- Status (2026-12-02): fixed, `docs/superpowers/specs/2026-12-02-live-fields-design.md`: the drawer follows drags live; metres show 2 decimals and degrees 1; Auto ISO picks a real third-stop ISO.

**m2. Brightness is in lumens on a very steep slider**
- Journey 3. Dragging Output from 77% to 50% of its travel took the key from 15000 to 436 lumens (about 5 stops). Gaffers think in stops,
  dimmer percent or f-stop at the subject; lumens mean little to most.
- Screenshots: `32-output-slider-middrag.png`, `34-lit-3d.png`.
- Suggestion: add "−⅓ stop / +⅓ stop" buttons and show the change in stops (and, if possible, the f-stop the light gives at its target).
  Keep lumens as the stored unit.
- Confidence: high.
- Status (2026-12-07): fixed, `docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md`: −1, −⅓, +⅓, +1 stop buttons; the change in stops while dragging Output; lux and the f-stop at the light's target for the camera view's camera.

**m3. The side view covers the selected light in the plan**
- Journey 3, landscape. With the key selected in the plan, the side view sat over the lower part of the plan, including the light itself
  (only its beam showed above the panel). The plan did not move to keep the selection clear.
- Screenshot: `30-plan-key-selected.png`.
- Suggestion: pan the plan so the selection sits above the side view, or let the side view be collapsed to a strip.
- Confidence: high for this framing; depends on where the plan is panned.
- Status (2026-12-07): fixed, `docs/superpowers/specs/2026-12-07-side-view-clear-design.md`: when the side view would cover the selection in either corner, the plan pans up once so the symbol (and its target, when both fit) shows above it.

**m4. Rings mix "add" items with view switches and Snap**
- Journeys 1 and 3. The ring titled "Add" also holds Snap (Set), and in Light it holds Snap, Environment, Layout view, Lit view and Clay view
  (14 items). Snap is also on the Fine/Snap bar. "Environment" is in smaller type to fit.
- Screenshots: `02-add-ring-set.png`, `23-light-ring-hold.png`.
- Suggestion: keep the ring for adding; move view modes and Environment to a small "View" control (or the Plan/3D pill), and drop Snap
  from the ring now that the bar has it.
- Confidence: medium (a matter of taste, but the count of 14 is high for a radial menu).
- Status (2026-12-10): fixed, `docs/superpowers/specs/2026-12-10-rings-add-only-design.md`: rings only add (Set 8, Light 9); view settings, Environment, Snap settings and Quality are in the top bar's Options menu; the Camera stage's Add button adds a camera at once.

**m5. Rotate rings are thin lines and run under the top bar and off screen**
- Journeys 2 and 4. The rotate gizmo's rings are about 1 pt lines. Their grab area is wider than they look (a press beside an arrow did
  grab it), but they still read as fragile. For the key light the gizmo was larger than the free view: the rings ran under the top bar and
  off the left edge; the Y arrow of a high light also ends under the top bar.
- Screenshots: `09-rotate-gizmo.png`, `41-light-rotate-gizmo.png`, `24-fresnel-added.png`.
- Suggestion: draw the rings 3 to 4 pt wide (with a darker outline for contrast on bright floors), and cap the gizmo's screen size to the
  free area between the top bar, the drawer and the bottom bar.
- Status (2026-12-10): fixed, `docs/superpowers/specs/2026-12-10-gizmo-fit-design.md`: the gizmo's lines are 4 px bands with a dark outline; its size keeps its reach inside the view left free by the top bar, an open drawer and the bottom controls (down to rings 56 px across), held during a drag.
- Confidence: medium-high; finger feel is not testable here.

**m6. The false colour legend is partly hidden**
- Journey 5. The legend's last lines run under the Fine/Snap bar and the "+" ("Orange 80.1–90% …" and the explanation are cut), and its
  start is under the inset.
- Screenshot: `63-false-colour.png`.
- Suggestion: put the legend in its own strip above the bottom controls, or in the drawer, or show it only while a "?" is held.
- Confidence: high.
- Status (2026-12-09): fixed, `docs/superpowers/specs/2026-12-09-legend-clear-design.md`: while false colour is on, the camera picture and its legend fit the visible area, above the bottom controls and clear of the small plan and the drawer.

**m7. An open ring covers the Fine/Snap bar**
- Journeys 5 and 8. The ring from "+" opens over the Fine button (it shows faintly through the ring).
- Screenshots: `82-camera-limit.png`, `86-portrait-add-ring.png`.
- Suggestion: hide the Fine/Snap bar while a ring is open, or open the ring further up.
- Confidence: high.
- Status (2026-12-10): fixed, `docs/superpowers/specs/2026-12-10-ring-hides-transform-bar-design.md`: the Transform bar is hidden while a ring is open and comes back unchanged when it closes.

**m8. Portrait keeps a side drawer that leaves little room**
- Journey 8. In portrait (834 pt wide) the drawer takes about 40% of the width at full height, its lower half empty, and the box's X arrow
  goes under it.
- Screenshot: `85-portrait-table-selected.png`.
- Suggestion: use the bottom sheet in iPad portrait too (half height, draggable), as Procreate and Figma do on iPad.
- Confidence: high.
- Status (2026-12-10): fixed, `docs/superpowers/specs/2026-12-10-portrait-sheet-design.md`: every portrait window has the drawer as a bottom sheet over the lower half (not draggable to resize, for now); the 3D view pans once so a selection sits in the free view above it (owner's choice); split, camera and inset views lie above the sheet.

**m9. Labels overlap in the plan**
- Journeys 4 and 8. "Fresnel spot 1" and "Large soft box 1" print over each other; Camera 2, 3 and 4 stack; beam angles ("30°", "180°")
  sit on lines with no hint of what they are.
- Screenshots: `47-plan-snap-middrag.png`, `90-portrait-plan-led.png`.
- Suggestion: avoid label collisions (nudge or hide labels for unselected objects when crowded) and show the angle only for the selection.
- Confidence: high.
- Status (2026-12-10): fixed, `docs/superpowers/specs/2026-12-10-plan-labels-design.md`: labels move to a free place or are left out when crowded (never the selection's), and angles read "30° beam" / "40° view" (owner kept angles on every object).

**m10. Deleting and clamping happen silently**
- Journey 7. Delete removed the bounce board with no notice (only "Unsaved changes"); Undo brought it back. Typing 999 into Position X
  silently became 10 (the boundary); typing 0 for a scale silently went back to 0.75.
- Screenshots: `74-after-delete.png`, `76-x-999.png`.
- Suggestion: a short toast with Undo after Delete ("Bounce board 1 deleted · Undo"), and a line under a clamped field ("Kept inside the
  set: 10 m").
- Confidence: high.
- Status (2026-12-11): fixed, `docs/superpowers/specs/2026-12-11-say-what-happened-design.md`: a delete shows "<name> deleted" with Undo; a number field says under itself when it held ("Kept inside the set: 10 m") or refused ("A size must be more than 0 m · kept 0.75 m") what was typed.

### Polish

- **p1. Big invisible hit areas take holds.** A hold meant for the floor landed inside the soft box's frame and opened the soft box's ring
  instead of the Add ring (`28a-hold-on-softbox-frame.png`). The ring's title shows what was hit, which helps. Consider a smaller pick area
  for frames, or offering "Add here" on object rings.
  - Status (2026-12-14): fixed, `docs/superpowers/specs/2026-12-14-hit-areas-design.md`: a light's tap area is 22 px on screen (between its body and 0.25 m); every object's hold ring ends with "Add here".
- **p2. Camera wireframes clutter Set and Light.** Every camera's frustum is drawn in blue in 3D (`88-portrait-light-ring-hold.png`,
  `94-table-selected-landscape.png`). Show only the selected camera's, or fade the others.
  - Status (2026-12-14): fixed, `docs/superpowers/specs/2026-12-14-camera-outlines-design.md`: in Set only the selected camera's outline, in Light also the active camera's (owner's choice), in the Camera stage all.
- **p3. Wrong note on the LED panel.** The Small LED panel's drawer says "Soft boxes do not cast shadows in this version."
  (`90-portrait-plan-led.png`). Say "This light does not cast shadows…".
- **p4. Names for assistive tech.** The rename field has no accessible name (its "Scene name" label is not linked); objects in the plan
  canvas cannot be reached by role (only the turn and target handles have names).
  - Status (2026-12-14): fixed, `docs/superpowers/specs/2026-12-14-plan-object-names-design.md`: each object in the plan has a named button that selects it (VoiceOver touch exploration to confirm on the iPad, check K14); the rename field already had its name "Scene name" (pinned by a test).
- **p5. One appearance only.** With the system in dark mode the app looks the same (`95-dark-scheme.png`): white drawer and plan beside a
  black 3D view, bright on a set at night. A dark drawer would help.
  - Status (2026-12-14): fixed, `docs/superpowers/specs/2026-12-14-dark-appearance-design.md`: the app follows the device's dark mode, with Appearance (Automatic, Light, Dark) in the scene menu; the plan, its overlay and the side view have a dark palette; the 3D view and the camera picture are unchanged.
- **p6. The colour field shows a cut-off hex code** ("#b8b8b", `03-box-added.png`). This may be how Playwright's WebKit draws a colour
  input; check on the iPad. Low confidence.

## 3. What works well (keep it)

- **Fine and Snap.** Fine gave a tenth of the move (3D: 34 cm to 3.4 cm for 40 pt; plan: 1.5 m to 15 cm for 50 pt) and of the turn (plan:
  -4.7° for a 40 pt swing). Snap counted from the start (-1.249 to 0.251, exactly +1.50 m). The bar shows its state plainly (black when on),
  sits by the right thumb, and Fine resets on reload, so nobody gets stuck in it.
- **The drag readout.** "+3.4 cm along X · Fine", "+1.50 m along X · Snap", "-4.7° · Fine", "-70 cm along Y": short, above the finger,
  gone on release.
- **Grab beside the handle.** A press about 14 pt off the arrow still grabbed it (`38-beside-arrow-middrag.png`).
- **The side view** for heights and tilt ("tilt 24° down", heights at each end) is the clearest way to aim I have seen in a tablet tool.
- **Film language.** Colour temperature presets (2700 to 6500 K), real gels with "Lets through 55% of the light", bounce board sizes in
  feet and surfaces (White poly, Silver, Gold, Black), shutter angle, frame rates, ND in stops, hyperfocal and depth-of-field range.
- **Error prevention.** Aim greyed out with the reason ("Already aimed: drag its target in the plan"); Camera greyed out with "At most
  4 cameras"; Frame guides greyed out until a camera exists; walls clamp to the set's boundary; the camera stage's empty view offers
  "Add camera".
- **Undo everywhere**, including rename, and the save status in the top bar ("Saved", "Saving…", "Unsaved changes"). After a reload the
  scene, its name and all objects came back.
- **Clear dialogs.** Rename and "Delete this scene?" ("…will be deleted from this device. This cannot be undone.").
- **Targets.** Every control I measured was at least 44 × 44 pt; ring items are 64 pt.
- **Wall drawing.** Drag for the first wall, tap for the next corner, Done; the length shows while drawing (`17-wall-drawing-middrag.png`).
- **False colour** bands with stops and percentages, and Auto ISO reporting "+0.0 stops".

## 4. Not tested, and why

| Not tested | Why | What to try on the iPad |
|---|---|---|
| Pinch, two-finger pan, two-finger orbit | Playwright cannot move two fingers in WebKit | Pinch the plan in and out, then try to find "everything" again (M5); pinch near the gizmo (K6). |
| Tapping Fine with the other hand mid-drag | Needs two fingers | K8 of the manual check. |
| Apple Pencil, palm resting | No pen in the simulator | Grab a thin rotate ring with the Pencil; rest a palm and drag (J8). |
| Real finger size and feel of holds | The mouse is a point | Are 64 pt ring items and the 0.5 s hold comfortable? Does the hold give feedback while it builds? (The simulator's screenshots came too late to see.) |
| Hold feedback and Safari's own long-press menus | Not visible headless | Hold 2 s on the floor and on text: no callout (B1). |
| Speed on the iPad's GPU | Different hardware | Orbit and drag with four cameras and Bounce light on (F3, H4). |
| The on-screen keyboard | Not shown in WebKit on Windows | Rename a scene in portrait: is "Save name" above the keyboard? Type in drawer fields. |
| Gel and sensor pickers | Native select menus differ on iOS | Open Gel and Sensor; check they are easy to scroll. |
| Import model | Needs the Files picker | B1 Import model. |

## 5. Suggested next steps

1. Keep aims when turning (M1) and aim new lights at the subject's real height (M3): together they protect the core lighting task.
2. Replace Scale with Size in metres that keeps objects on the floor (M2).
3. Make the object tools findable: an empty-scene hint and Move/Rotate on the bottom bar (M4).
4. Add "Fit" to the plan and open it framed on the set (M5); place new cameras where the view is, offset from each other (M6).
5. Tidy feedback: live drawer values and rounding (m1), stops for brightness (m2), then the overlaps (m3, m6, m7, m9).
