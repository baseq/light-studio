# Aim lock design: UX review, 2026-12-01

Reviewed: `docs/superpowers/specs/2026-12-01-aim-lock-design.md` and its plan, against findings M1 and M3 of
`2026-12-01-ipad-ux-review.md`. A paper review: I read the design, the plan and the code it changes; I did not run the simulator again
(today's ring, target dot and side view are as seen in this morning's review). The owner's rule stands: a target is a point on the set, and
only Release aim lets go of it.

## 1. Verdict

- **M1 is solved.** Nothing drops an aim silently any more. A gaffer's aim work survives every move, and the one way out is a named,
  undoable action. This is a clear, safe model ("a head locked on a mark"), and it removes the plan's rotate handle clutter as a bonus.
- **M3 is mostly solved** for the common case (a light placed beside a table or a standing actor). It is still a guess from "the nearest
  object to where the light was put", which is often not the subject on a real set (section 2, item 5).
- The cost of the lock is that **"turn it a little" now always means "move the target"**, and today the target can only be reached in the
  plan, the side view or the drawer. Where that is easy (plan, side view, with Fine) the design works well. Where it is not (the 3D view,
  the camera view, Set from view) users will get stuck. Those gaps are below.

## 2. Where a user will still get stuck or surprised

1. **Set from view will silently not do what it says (Major, a gap in the design).** `setCameraFromView` sends a new position and rotation
   through `setTransform`. Under the new guard the rotation is ignored for an aimed camera, so the camera jumps to the view's position but
   keeps looking at its old target. Every camera added from a ring is aimed, so this hits most cameras. The plan's tests do not cover it.
   Fix inside the rules: Set from view moves the target onto the view's line of sight (at the old target's distance, or where that line
   first meets an object or the floor).
2. **In 3D and in the camera view there is no target to drag (Major).** The target dot exists only in the plan and the side view. A DP
   framing through the lens, with the 3D view in the inset, sees Rotate greyed out, reads "drag the target", and finds no target anywhere on
   screen. They must know to switch the inset to Plan (or type Target fields). The reason text should say where the target is, and the 3D
   view should at least show it (suggestions 2 and 3).
3. **Rotate mode quietly becomes Move (Minor).** With Rotate chosen on a box, selecting an aimed light shows move arrows with no word of
   why; pressing `r` does nothing. A user who meant to turn will drag an arrow and move the light instead. One Undo fixes it, but it feels
   broken. Show the reason where the mode is shown (suggestion 4).
4. **Aim after Release aim loses the tilt (Minor).** Aim puts the target 3 m ahead *at the light's own height*: a light tilted 30° down,
   released, panned 5°, then aimed again, snaps level and points over the subject's head. Users will do exactly this round trip to "pan it
   a bit". Aim should keep where it points (suggestion 5).
5. **The height rule picks the nearest object, not the subject (Major for lights, the core of M3).** Height by kind of subject:
   - Table 0.75 m: aims at 0.75 m, its top centre. Right.
   - Standing actor (a 1.8 m box): 1.6 m, face height. Right. Seated actor (1.3 m): 1.3 m, top of the head; close enough.
   - Low prop (a 0.3 m case on the floor): 0.3 m. Right.
   - Tall prop (a 2.2 m cabinet, a flat, a large imported model): 1.6 m at its centre. Acceptable.
   But the light is added where the finger held, about 1 to 2 m from the subject, and the nearest object there is often a chair, a plant, a
   flag, or the table in front of the actor. The key then aims at the wrong thing at the right kind of height. Aiming at the selected
   object, when there is one, would match how people work: "select the actor, add a key" (suggestion 6).
6. **Cameras still aim at an object's middle (Major for cameras; the spec keeps this rule).** For a 1.8 m actor that is 0.9 m: the frame
   is centred on the belt. For a table it is 0.375 m: the frame is centred under the table top. A DP expects eye height for a person and the
   top for a table, the same as the new light rule. Cameras were the other half of M3's complaint in practice (owner's decision).
7. **Moving the subject leaves every aim on empty air (Major, needs a decision).** Targets are points, so moving the table 50 cm leaves the
   key, the fill, the bounce and the camera aimed where the table was. Under the owner's own reasoning ("the target is a point on the
   subject"), a user will expect the aims to go with the subject. Today nothing tells them they did not.
8. **Aiming at a wall or the floor works, but slowly.** Drag the dot to the wall line in the plan, then set its height in the side view,
   or type Target Y 0 for the floor. That is two places for one idea. A drop onto an object or wall in the plan could set the height for
   you (suggestion 3).
9. **Boards, flags and frames (Minor).** Facing the subject is right for a bounce or negative fill and for a frame between light and subject.
   It is wrong for a flag cutting spill off a wall or the lens, which faces the light, not the subject; and "feathering" a board (turning it
   slightly off) now means dragging its target off the subject, which then reads as aimed at nothing. Acceptable on day one; the drawer's
   wording should say "faces" for these (suggestion 8).
10. **No Dutch angle while aimed (Polish).** An aimed camera has no roll. Release aim, then Rotation Z, is the only way, and the camera no
    longer follows its subject. Worth a line in the known limitations. Their existing workaround ("aim one up with its Rotation X") now
    needs Release aim first and should say so.
11. **Fine aiming is good, with one surprise.** Fine applies to the target dot, so small turns are possible. But the same finger move turns a
    light more when its target is close (1 m away: 3 cm is about 2 degrees; 5 m away: under half a degree). Showing the change in degrees
    while dragging the target would make this predictable (suggestion 7).
12. **"Add camera" in the empty camera view adds a free camera**, while the ring's Camera adds an aimed one. Two cameras that behave
    differently, depending on which button made them, will confuse (Rotate works on one, not the other). Small; make both aimed.

## 3. Missing on day one

- **Feedback when Release aim happens.** The dot, the dashed line and the side view vanish; nothing says why. A short notice ("Fresnel
  spot 1 turns freely now · Undo") matches how the app already reports saves.
- **Showing the locked state.** Plan: the dot and dashed line for the selected object (exists). Missing: a small aim mark on every aimed
  light or camera symbol, selected or not, so the lock is visible before you try to turn. 3D: a target marker and line for the selection.
- **The drawer's words.** Aimed: "Aimed at Table 1 (0.75 m)" (name the object under the target, if any) above the Target fields, with
  Release aim beside them. Free: "Free: turned by its rotation" reads oddly; "Not aimed: turn it, or Aim" is plainer. Under read-only
  Rotation fields: "Set by its target. Release aim to type a rotation." Greyed fields without a reason look broken on a touch screen.
- **Reason text.** "Aimed at its target: drag the target, or Release aim" assumes the user can see the target. "Aimed: drag its target dot
  in the Plan, or Release aim" tells them where to go.

## 4. Suggestions, most important first

1. **Set from view moves the target onto the view's centre line** (keeps the camera aimed). Without it a visible button stops working.
   *Fits the owner's rules* (it moves the target).
2. **Reason text names the place:** "Aimed: drag its target dot in the Plan, or Release aim". Same for the drawer hint under Rotation.
   *Fits the rules* (wording; the plan fixes the exact string, so it needs updating there).
3. **A dropped target takes the height of what it lands on:** dropping the plan dot on an object sets Target Y by the M3 rule (its top,
   at most 1.6 m; a camera the same, see 9); on a wall, keep the current height; on bare floor, keep it too. One drag, then "aimed at the
   actor". *Fits the rules* (it moves the target).
4. **Say why Rotate mode shows arrows:** a small chip by the Fine/Snap bar, "Aimed: move only", while an aimed object is selected in
   Rotate mode, and the same when `r` is pressed. *Fits the rules.*
5. **Aim keeps the current direction:** a free light's new target lies along its beam (3 m along its axis, or where the axis meets an
   object or the floor), not level at its own height. *Fits the rules* (only where Aim puts the target).
6. **New lights aim at the selected object first, else the nearest.** *Needs the owner's decision* (a change to rule 6).
7. **Target drag readout in degrees:** "pan +2.1° · tilt −0.5° · Fine" beside the distance, in the plan and the side view. *Fits the rules.*
8. **Show the lock:** an aim mark on aimed symbols in the plan; a target marker and line for the selection in 3D; a notice with Undo after
   Release aim; "faces" instead of "aimed at" in the drawer for boards, flags and frames. *Fits the rules* (display only).
9. **Cameras use the light rule for height** (top of the object, at most 1.6 m). *Needs the owner's decision* (the spec keeps cameras as
   they are).
10. **Targets ride along when their subject moves** (a target on an object moves with it, in the same undo step). *Needs the owner's
    decision*; it follows from "the target belongs to the subject", but it is a bigger change and should be its own design.
11. **The camera view's "Add camera" aims the new camera too.** *Fits the rules.*

## 5. Check on the iPad once built (add to manual check K9)

- Select a light in the 3D inset of the Camera stage, try to turn it: can you find the target from the message alone?
- Set from view on an aimed camera: does the camera look where you were looking?
- Release aim, pan a little, Aim again: does the light still point at the subject?
- Add a key with the actor 1.5 m away and a chair nearer: what does it aim at?
