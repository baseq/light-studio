# Deferred minors, group B: VoiceOver and keyboard (with group C housekeeping)

Date: 2026-12-14. Status: approved by the owner ("yes" to group B).

## B1. Arrow keys in the choice groups

Appearance (scene menu) and Quality (Options) follow the stage switch: one Tab stop (the chosen one), the arrow keys move and choose, wrapping
(`radioKeyDown`, src/ui/radioKeys.ts, now shared with the stage switch). In Quality the arrows choose without closing the settings (a click
still chooses and closes). The Environment's Source list is left as it is: each arrow would load an environment.

## B2. Objects that share a name in the plan

The plan's named buttons (UX review p4) say "Box, 1 of 2", "Box, 2 of 2" (in scene order) when objects share a name; a unique name is said
as it is.

## B3. The Snap item

Already right: since m4 it is "Snap settings" in the Options menu, a plain menu item (no checkbox). Nothing to change.

## C. Housekeeping

Stale comments (the stage's frames, the port in playwright.config), tests that left the dark appearance or the device query set, the
appearance's device listener guarded as deviceClass.ts guards its own, the appearance label's id generated.
