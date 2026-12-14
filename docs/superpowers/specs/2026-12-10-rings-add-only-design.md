# Rings only add; view settings move to an Options menu (UX review m4)

## Why

The ring titled "Add" also held Snap (Set), and in Light Snap, Environment and three view modes (14 items); in Camera only one of its ten
items added anything (review m4, screenshots `02-add-ring-set.png`, `23-light-ring-hold.png`). A radial menu of 14 is too many, and the
mix makes "Add" mean two things. Snap is already on the Transform bar.

## Approaches

- **Rings add; an Options button in the top bar holds the rest, per stage (chosen).** One new control, next to Plan/3D, that always says
  what the stage's settings are.
- Put the view modes into the Plan/3D pill. Rejected: the Camera stage's layouts, Depth of field, False colour, Frame guides and Quality do
  not fit a pill, and Snap's steps would still need a home.
- Drop the view items with no new home. Rejected: Move step and Rotate step are reached only from the ring's Snap.

## Rules

1. The add rings (the Add button's and a hold's on empty space) hold only what adds to the scene:
   - Set: Box, Sphere, Cylinder, Plane, Wall, Import model, Grey ball, Chrome ball.
   - Light: Sun, Moon, Fresnel spot, Monolight, Large soft box, Small LED panel, Practical bulb, Bounce board, Flag, Diffusion frame.
   - Camera: Camera.
   Object rings (a hold on an object) are unchanged.
2. An "Options" button (an icon button, accessible name "Options") sits in the top bar's right group, before Plan/3D. It opens a menu named
   "Options" with the current stage's settings, each working, and showing its state, as its ring item did:
   - Set: Snap settings.
   - Light: Layout view, Lit view, Clay view (one is on), Environment, Snap settings.
   - Camera: Editor view, Camera view, Split view, Inset view (one is on), Depth of field, False colour (on or off; disabled without a camera
     view, or with the reason "Not available on this device"), Frame guides (disabled without an active camera), Quality.
   "Snap settings" opens the Snap settings sheet (Snap, Move step, Rotate step). Picking an item runs it and closes the menu; a tap outside
   or Escape closes it and puts focus back on the button.
3. In the Camera stage the Add button adds a camera at once (aimed, placed as the ring's Camera places it), with no ring. At the camera
   limit it adds nothing and shows the notice "At most 4 cameras". A hold on empty space still opens the ring with its one Camera item.

## Tests

- Unit (`src/ui/stage/stageRings.test.ts`): the add rings' items per stage; `optionItems` per stage, with states, disabled and reasons;
  "Snap settings" asks for the snap settings.
- Unit (`src/ui/stage/StageShell.test.tsx`): the Options menu lists the stage's items, runs a pick and closes; the Camera stage's Add button
  adds a camera with no ring, and at the limit shows the notice and adds none.
- E2E: the shared helpers that reached view items through the ring use the Options menu; a new spec checks the Light stage's Options menu
  switches to Clay view and the Add ring has 9 items.
