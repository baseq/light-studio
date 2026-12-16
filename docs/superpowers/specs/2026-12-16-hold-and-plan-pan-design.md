# A hold on empty floor deselects; the plan pans once per selection; taps pass through "Importing model…"

Owner decisions 2026-12-16, after the old minors rounds.

1. **A hold (or right-click) on nothing deselects**, as a tap there does, and opens the Add ring. Before, a light added from it was aimed at
   the object still selected, perhaps far away. A hold on a gizmo handle standing over empty floor keeps the selection (the gizmo claims
   the press, as it claims a tap; a right-click too), and so does a hold on an object, "Add here" on its ring included. Closing the ring does not select again.
   So lights added one after another by holds are each aimed at the object nearest the hold; from the Add button they still share a subject.
   Code: `src/engine/holdRing.ts`.
2. **The plan pans clear of the side view once per selection**, not on every return to the plan: the person's own pan stays. Deselecting
   and selecting again, in 3D too, is a new selection. This narrows rule 1 of the side-view-clear design ("or the side view first
   appears for it"). When the plan frames itself afresh (it went to the small inset and back), the pan is due again: the person's own pan
   went with the old framing. Not after a Fit they asked for. Code: `PanOnce` held by `SideView`.
3. **"Importing model…" takes no taps.** It stays a moment after the model is in the scene, and a tap on it did nothing. The failure
   message, with its OK button, takes them. This was the cause of the `modelImport.spec.ts` failure on ipad-webkit ("0,0,255"): the test's
   deselecting tap landed on the message, so the gizmo's Z arrow stood before the cube. The KTX2 texture itself was right.

Approaches for 1: deselecting in `openRing` was set aside, since "Add here" opens an Add ring from a held object and must keep the selection.
