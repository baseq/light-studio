# Size in metres that keeps objects where they stand (M2)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding M2. Owner approved 2026-12-01.

## Why

A shot designer thinks in real sizes ("a 1.6 × 0.75 × 0.8 m table"), not multipliers of a hidden 1 m unit. Today the drawer shows Scale
(×1, ×1, ×1), and a change of height shrinks the object about its middle, so a 0.75 m table floats 12.5 cm above the floor. The camera
view shows it at once (a shadow apart from the table).

## Rules

1. **Size (m) replaces Scale** in the drawer for props and models: three fields labelled "Width", "Depth", "Height" (in that order: the
   object's own X, Z, Y), each a number field in metres.
   - Box, cylinder, sphere: all three. A plane (a 1 × 1 m sheet in its own X–Y) shows Width and Height only.
   - A model shows its size once its file has loaded (its loaded size × scale), a dash in each field and disabled until then. The old
     read-only model size line goes.
2. **The bottom stays put when a size is typed.** The object's lowest point in the world (of its box, as it is turned and parented) keeps its
   height; its centre across the floor (world X, Z of its origin) does not move. On the floor it stays on the floor; on a table, on the table.
3. **The 3D Scale handles follow the same rule**: while dragging, the object is shifted up or down so its lowest point stays where it was
   at the drag's start. Height grows upward; width and depth grow evenly on both sides (three's local scaling, unchanged). One undo step
   per drag, as now.
4. **Limits**: a size is refused below what `MIN_SCALE` (0.001) gives for that shape (0.001 m for a 1 m primitive), as Scale is now.
5. **Storage is unchanged**: scenes keep `transform.scale`. Size is shown and typed through it (size = base size × scale). No file
   format change, no migration.
6. One undo step per typed field.

## Approaches

- **Chosen: keep storing scale, show and type sizes.** No format change; the drawer converts; the bottom-keeping shift is computed at commit.
- Store sizes in the file: a format change and migration of every scene for no visible gain. Dropped.

## Non-goals

- Gizmo handles that grow from one side (width and depth stay centred).
- Changing walls, boards, frames, lights or cameras (they have their own sizes or none).
- Moving objects that already float onto the floor.

## Left to the builder

- Where the size maths lives (a pure core module is expected), how the model's loaded box (its min as well as its size) is published.
- The exact number formatting of the fields (as the Position fields do).
