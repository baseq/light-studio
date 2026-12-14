# Objects in the plan can be found by name (UX review p4)

Date: 2026-12-14. Status: approved by the owner ("go with A").

## Why

The review (p4): objects in the plan canvas could not be reached by role; only the turn and target handles had names. A VoiceOver user
could not explore the plan by touch. (The rename field's "Scene name", the other half of p4, already had its name in Chromium and
WebKit: checked, and pinned by a unit test.)

## What changes

1. Over each object the plan shows, an invisible button named after the object ("Box 1", "Fresnel spot 1"), 44 px square, centred on
   the middle of the object's footprint as seen from above (a light or camera: its position). Activating it selects the object, as a tap
   does; `aria-pressed` says which is selected. It takes no touches or clicks of its own (they reach the plan as before); keyboard focus
   shows its outline.
2. None where they could not be seen or tapped: for an object hidden, outside the plan's visible area (under the bars or an open
   drawer), or inside the camera inset's hole; none while drawing walls. Except the selected object's and the focused one's: selecting
   opens the drawer over the object, and a pan can move it out of view, and neither may take the focus away (review fix).
3. They are transparent, not `opacity: 0` (one less reason for a screen reader to pass them by). Tab order is the scene's order of
   objects, not their place in the plan.

## Not yet confirmed

The buttons take no touches (`pointer-events: none`), so the plan's drags, holds and pinches that start on an object are unchanged.
Whether VoiceOver's touch exploration finds such elements has not been checked on an iPad: WebKit may skip them when asked what is under
the finger, leaving only swiping through the page. Manual check K14 (`docs/manual-checks/m3-tablet.md`) settles it; if it fails, the
buttons need another way to be found by touch (taking presses and handing them on to the plan's input was set aside: that input runs
through a shared stand-in element for holds and pinches).

## Approaches considered

- A: named buttons over each object (chosen by the owner).
- B: only naming the plan and pointing to the Objects list: cheap, but the plan stays unexplorable by touch.

## Tests

Unit (PlanOverlay): a button per shown object, named and centred on its footprint; activating it selects; aria-pressed; none for a
hidden object, one outside the visible area, or in wall mode. E2E: in the plan, the box is found by role and name and selected through it.
