# Delete and held values say what happened (UX review m10)

Date: 2026-12-11. Status: approved by the owner ("yes").

## Why

The review (m10): Delete removed the bounce board with no notice (only "Unsaved changes"); typing 999 into Position X silently became 10
(the bounds); typing 0 into a size silently went back to 0.75.

## What changes

1. **Delete says what it did.** Every delete (the drawer's Delete, the object ring's, the Delete or Backspace key: all `deleteSelected`)
   shows the editor notice "<name> deleted" with its Undo button (the notice Release aim uses: it goes after 5 s, or on any other
   document change, so its Undo only ever undoes the delete). Nothing is shown when nothing was deleted (no selection, read-only).
2. **A number field says when it did not take what was typed**, in a line under the field (`role="status"`), gone after 5 s
   (`NOTICE_MS`) or when the field is typed in again:
   - held at a limit (the typed number is outside the field's `limits`, and a value at the limit was committed): the caller's wording,
     else "Held at <v>, the most it takes" / "the least it takes". Position: "Kept inside the set: <v> m". A wall's height held to the
     set's height: "Kept to the set's height: <v> m".
   - refused (the field's parse gave nothing): "Type a number · kept <v>" for text that is no number; with `limits`, "Takes <min> to
     <max> · kept <v>"; else the caller's wording, or "<n> can't be used here · kept <v>". Size: "A size must be more than 0 m · kept
     <v> m" for 0 or less, "Too small · kept <v> m" otherwise.
   - nothing for an empty field, an unchanged one, or a value only rounded to the field's step (no limit passed).
   The unit, when the field has one, follows each value.
3. `limits` are given by every SliderField (its min and max), the camera fields' and the wall thickness' ranges.

## Approaches considered

- A toast for held values: far from the field, and a second notice could replace a delete's Undo. A line under the field chosen.
- Refusing out-of-range positions instead of holding them: holding is the existing rule (M3 Task 5b), only the silence is the finding.

## Tests

- Unit: the delete notice (and none without a selection or read-only); NumberField's held, refused, not-a-number, rounding, empty,
  custom wording, the line going after 5 s and on typing; Position's and Size's wording in the inspector.
- E2E: delete shows the notice and its Undo brings the object back; 999 in Position X shows "Kept inside the set".
