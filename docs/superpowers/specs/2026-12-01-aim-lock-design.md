# Aims stay locked; new lights aim at the subject

Date: 2026-12-01. Status: approved by the owner on 2026-12-01. Changes rule 7.6 of `2026-11-26-m3-tablet-first-layout-design.md`.
From the iPad UX review (`docs/ux-reviews/2026-12-01-ipad-ux-review.md`), findings M1 and M3.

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
   - The object ring's **Rotate** is disabled, with the reason "Aimed at its target: drag the target, or Release aim" (as Aim is disabled
     with a reason today).
   - With the gizmo in Rotate mode, an aimed light or camera shows its move handles instead, as a sun does.
   - The plan's rotate handle is not shown for it.
   - The drawer's Rotation fields are shown read-only (they still say where it points).
5. **Release aim** (new): in the object ring of an aimed light or camera (in place of the disabled Aim) and in the drawer beside the Target
   fields. It frees the object, keeping its rotation, in one undo step. A free one turns like any object, and **Aim** (as today) puts a
   target 3 m ahead of it.
6. **A new light aims at the nearest object's top, no higher than 1.6 m** (the centre of that object on the floor, at
   `min(top of the object, 1.6 m)`): a table's top, a standing actor's face height, a tall cabinet at 1.6 m. On an empty floor: 3 m ahead
   at 1.6 m, as today. Cameras keep their rule (the object's centre height). Walls are still left out.

## Approaches considered

- **Keep the aim; turning is not offered while aimed** (chosen by the owner). The target stays where the subject is.
- The target moves with a turn, at the same distance: rejected by the owner. The target is the subject's, so a turn must not move it.
- Keep releasing on a turn, with a notice and Undo: every small turn would still lose the aim.

## Builder notes

- The core is the guard: `setTransform` (`src/core/scene/edit.ts`) today frees an aimed node given a rotation that is not its aim. It
  instead keeps the target and the aimed rotation (a direct turn of an aimed node changes nothing; a move re-aims, as now). Freeing is
  only `setTarget(…, null)`, from Release aim. Shots: the same rules per shot override, as aiming works now.
- The default target height is `defaultTarget` in `src/core/scene/aim.ts`; it needs the nearest object's top (its bounding box's top),
  not only its centre.
- Existing scenes: nothing to migrate (targets are stored as they are; only what edits do changes).
- Left to the builder: the ring item's icon and order, the drawer button's look, and the read-only look of the Rotation fields.
- Tests: unit (setTransform keeps an aim; Release aim frees in one step; defaultTarget heights for a table, an actor-sized box, a tall box,
  an empty floor) and end-to-end on the quick tier (ring Rotate disabled with its reason; Rotate mode shows move handles on an aimed light;
  no plan rotate handle; Release aim then Rotate works; a light added beside a table aims at its top).
