# Hit areas no bigger than a finger, and "Add here" on every object's ring (UX review p1)

Date: 2026-12-14. Status: approved by the owner ("both, go ahead").

## Why

The review (p1): a hold meant for the floor landed inside a soft box's drawn outline and opened the soft box's ring instead of the Add
ring. A light is tapped through an invisible sphere of 0.25 m radius round it; from close by that sphere covers a large part of the screen,
much more than a finger needs.

## What changes

1. **A light's tap area is a finger's size on screen** (approach A). The invisible sphere a tap or hold finds a light by has the radius that
   is 22 px on screen at the light's distance (a 44 px target, the plan symbols' size), never more than 0.25 m (from far off, as before)
   and never less than the light's visible body (0.075 m). Measured in the view the press is in (the editor view's height in CSS px; the
   plan's orthographic camera alike). Without a known view size it stays 0.25 m. Cameras are unchanged: their tap box is only 5 cm beyond
   the drawn body.
2. **"Add here" on every object's ring** (approach B). An object's ring (a hold on it) ends with "Add here": it opens the stage's add ring
   at the same place, adding at the floor point the hold met. Disabled in a read-only scene and when the hold met no floor (no point to add
   at).

## Approaches considered

- A alone: fixes lights and cameras, not other objects a hold can land on by mistake.
- B alone: every mistake costs a second step.
- Both (chosen): A removes most mistakes, B makes any left cost one tap. The soft-box work (branch light-modifiers-softbox) changes how a
  soft box is drawn and picked; B covers whatever it adds.

## Tests

Unit: the pick radius (far, near, between, orthographic, no view size); a light's pick sphere found at its centre and not 0.2 m beside it
from 1 m away; "Add here" in each object ring, disabled read-only or without a floor point; running it opens the add ring at the same place
and floor point. E2E: a hold on a box, "Add here", Box: a second box at the floor point held.
