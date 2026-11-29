# Fine moves and turns: the gizmo, reworked (approach B)

Date: 2026-11-29. Status: approved by the owner on 2026-11-29. Extends `2026-11-26-m3-tablet-first-layout-design.md`.

## Why

The owner, trying to place and turn a camera: "everywhere it is a bit difficult to move it in a fine way", and "the controls are too
slim and you always select around them". Both apply to every object, in 3D and in the plan, on the iPad and with a mouse. They
asked for Blender's feel. We try the cheaper approach (B) first. If it is not enough, we add parts of approach A after it.

## What is wrong today (from the code)

- **Snapping is on by default** (10 cm, 15°). It snaps to a fixed grid, so a light at 1.23 m jumps to 1.2 m as soon as it is touched.
  The plan's drag and rotate handle do the same.
- **The gizmo turns fast.** three's TransformControls turns by an amount that grows as the camera comes closer. A finger moving 1 cm
  can turn an object by tens of degrees.
- **The handles are thin.** The touch areas are three's default picker shapes, scaled 1.5× on touch. A finger that misses them
  selects whatever is behind.

## Goals

1. Small, precise changes by hand, anywhere: in 3D with the gizmo, and in the plan with a drag or the rotate handle.
2. The handles are easy to hit with a finger, and a near miss does not change the selection.
3. Snapping only when the user asks for it, and in steps from where the object started.

## Non-goals and anti-goals

- **Non-goals:** the Blender modal "drag anywhere" (G, R, axis keys), the Drive camera mode, and typed values during a drag. These
  are approach A, which comes later if B is not enough.
- **Anti-goal:** fine control that makes ordinary moves slow. Crossing the room must still take one drag.
- **Anti-goal:** a mode the user can forget is on. Fine and Snap must always be visible while they are on.

## Approaches considered

- **A. A Blender-style modal transform**: pick Move or Rotate, then drag anywhere; X, Y, Z, Fine, Snap and Done chips. Best for
  fingers, but the larger change. Deferred.
- **B. Fix the gizmo** (chosen by the owner): wider touch areas, snapping off by default and in steps from the start, a Fine
  modifier, and a slower turn.
- **C. A without the gizmo:** loses the familiar handles on desktop. Rejected.

## The design

1. **Fine.** A **Fine** toggle in a small floating bar, shown while an object is selected (in 3D and in the plan, next to the Add
   button), together with a **Snap** toggle. On a keyboard, holding **Shift** during a drag is Fine, as in Blender.
   - With Fine on, a move or turn follows the finger at **one tenth** of its normal amount, counted from where the drag started.
     The object does not jump when Fine is turned on or off mid-drag (the drag re-bases at that moment).
   - Fine is an editor setting for the session. It is not saved and not undoable, like Snap.
2. **Snap.** Off by default.
   - With Snap on, or while **Ctrl** is held during a drag, moves go in steps of the move step from the object's position at the
     start of the drag, not to a world grid. Turns go in steps of the rotate step from the starting angle.
   - The step choices stay in the Snap settings (rings). The rotate steps gain 1°: 1, 5, 15, 45 and 90.
   - Walls keep their own corner snapping (onto other walls' ends, and 15° while drawing).
3. **A slower turn.** The gizmo's rotate ring turns by the angle the finger sweeps around the object's centre on screen, as Blender
   does, instead of three's distance-scaled speed. Half a turn of the finger around the object is half a turn of the object; Fine
   makes it a twentieth of a turn.
4. **Bigger touch areas.**
   - The invisible grab areas of the arrows, planes and rings are about 2.5× wider on touch and 1.5× with a mouse. The visible
     handles get a little thicker too.
   - A press that lands within about 24 px (touch) or 10 px (mouse) of a handle grabs the nearest handle. It never selects the
     object behind.
5. **A live readout** while dragging, near the finger but not under it: the change from the start ("+12 cm along X", "+3.5°"), and
   "Fine" or "Snap" when either is on.
6. **The plan.** The same Fine and Snap rules apply to dragging an object and to the rotate handle. Snapping there is also off by
   default and counted from the start.

## Tests (for the plan to detail)

- **Unit tests:**
  - relative snapping;
  - Fine scaling and re-basing mid-drag;
  - the swept-angle turn;
  - the near-miss rule for picking a handle.
- **End-to-end on the three device projects:**
  - a Fine drag moves the object by a tenth;
  - Snap moves it in steps from 1.23 m, not to a grid;
  - a turn follows the swept angle;
  - a press just off an arrow grabs the arrow and keeps the selection;
  - the plan does the same;
  - undo is one step per drag.

## Left to the builder

- The exact grab-area sizes, as long as they fit the numbers above. Check them on the iPad screenshots.
- Where the Fine and Snap bar sits at each layout, as long as it is clear of the drawer, the inset and the Add button.
- How to replace three's rotate maths. Either patch TransformControls' pointerMove for the rotate modes, or wrap it.

## My calls (the owner can change any of them)

- Fine is a tenth of the movement, as in Blender.
- Snap is off by default.
- Snapping counts from the drag's start, as in Blender's default.
- The plan follows the same rules.
- This work joins the M3 branch as **Task 8**, so the owner's iPad check covers it before the merge.
