# Aims stay locked; new lights aim at the subject

Date: 2026-12-01. Status: approved by the owner on 2026-12-01. Changes rule 7.6 of `2026-11-26-m3-tablet-first-layout-design.md`.
From the iPad UX review (`docs/ux-reviews/2026-12-01-ipad-ux-review.md`), findings M1 and M3. Extended on 2026-12-01 after the UX
agent's review of this design (`docs/ux-reviews/2026-12-01-aim-lock-design-review.md`): rules 7 to 12 and the changes to rule 6, approved
by the owner.

## Why

Light Studio is a studio and shot designer. In a studio plan a light's or a camera's target is a point on the subject: it belongs to the
set, not to the light. Today turning an aimed light or camera directly (the 3D gizmo, the plan's rotate handle, the Rotation fields) throws
its target away without saying so (M1), and a new light aims at 1.6 m whatever it lights, so on a table the hot spot lands on the wall
behind (M3).

## The rules (owner, 2026-12-01)

1. **An aimed light or camera stays locked on its target until the user chooses Release aim.** Nothing else drops an aim.
2. **To point it elsewhere, move the target:** the dot in the plan, its height in the side view, or the Target fields in the drawer (Fine
   and Snap already apply to the target dot).
3. **Moving it keeps it aimed:** it turns to keep facing the target (as today).
4. **Turning an aimed one directly is not offered.**
   - The object ring's **Rotate** is disabled, with the reason "Aimed at its target: drag its target dot in the Plan, or Release aim" (as Aim is disabled
     with a reason today).
   - With the gizmo in Rotate mode, an aimed light or camera shows its move handles instead, as a sun does, and a small "Aimed: move only"
     label beside the Fine and Snap bar says why (rule 10).
   - The plan's rotate handle is not shown for it.
   - The drawer's Rotation fields are shown read-only (they still say where it points), with the same reason under them.
5. **Release aim** (new): in the object ring of an aimed light or camera (in place of the disabled Aim) and in the drawer beside the Target
   fields. It frees the object, keeping its rotation, in one undo step. A free one turns like any object, and **Aim** (as today) puts a
   target 3 m ahead of it, along the way it points now, tilt included (rule 11).
6. **A new light or camera aims at the subject's top, no higher than 1.6 m** (the centre of that object on the floor, at
   `min(top of the object, 1.6 m)`): a table's top, a standing actor's face height, a tall cabinet at 1.6 m.
   - The subject is the **selected object**, when one is selected (and is not a wall, a light or a camera); otherwise the object nearest
     where it is added, as today (owner, A).
   - Cameras use the same rule (owner, B), so a camera frames an actor's face rather than their belt.
   - On an empty floor: 3 m ahead at 1.6 m, as today. Walls are still left out.
7. **Set from view on an aimed camera** keeps it aimed: the camera goes to the view's position, and its target moves onto the view's centre
   line at the target's current distance, so the camera looks where the view looked. One undo step, as today.
8. **A target dropped onto an object takes its height:** when a target dot is released over an object in the plan, the target's height
   becomes that object's `min(top, 1.6 m)` (rule 6's height). Released over empty floor, it keeps its height, as today.
9. **Release aim says what happened:** the stage screen's notice shows "<name> is no longer aimed" with an **Undo** button, for a few
   seconds.
10. **Aimed is visible:** in the plan, an aimed light or camera has a small target mark on its symbol (selected or not); in 3D, the selected
    aimed light or camera shows its target as a small marker with a thin line to it; the drawer names the subject when the target is on
    one ("Aimed at Table 1"), else "Aimed at a point". The "Aimed: move only" label of rule 4 appears only while the gizmo is in Rotate
    mode.
11. **Aim keeps the direction:** Aim on a free light or camera puts the target 3 m along the way it points now, tilt included (today it
    goes level).
12. **Later, not now (owner, C):** targets that follow their subject when the subject moves.

## Approaches considered

- **Keep the aim; turning is not offered while aimed** (chosen by the owner). The target stays where the subject is.
- The target moves with a turn, at the same distance: rejected by the owner. The target is the subject's, so a turn must not move it.
- Keep releasing on a turn, with a notice and Undo: every small turn would still lose the aim.

## Builder notes

- The core is the guard: `setTransform` (`src/core/scene/edit.ts`) today frees an aimed node given a rotation that is not its aim. It
  instead keeps the target and the aimed rotation (a direct turn of an aimed node changes nothing; a move re-aims, as now). Freeing is
  only `setTarget(…, null)`, from Release aim. Shots: the same rules per shot override, as aiming works now.
- The default target height is `defaultTarget` in `src/core/scene/aim.ts`; it needs the object's top (its bounding box's top), not only
  its centre, and a preferred subject (the selection).
- Set from view: `setCameraFromView` (`src/ui/actions.ts`). Release notice: the stage screen's existing notice (`StageShell`). "Aimed at
  <name>": the object whose bounding box holds the target (nearest centre if several), else "a point".
- Existing scenes: nothing to migrate (targets are stored as they are; only what edits do changes).
- Left to the builder: the ring item's icon and order, the drawer button's look, and the read-only look of the Rotation fields.
- Tests: unit (setTransform keeps an aim; Release aim frees in one step; defaultTarget heights for a table, an actor-sized box, a tall box,
  an empty floor, a selected subject, a camera; Set from view keeps the aim; Aim keeps the tilt) and end-to-end on the quick tier (ring
  Rotate disabled with its reason; Rotate mode shows move handles and the label on an aimed light; no plan rotate handle; Release aim shows
  its notice and Undo works; a light added with a table selected aims at its top; a target dropped on a box takes its height).
