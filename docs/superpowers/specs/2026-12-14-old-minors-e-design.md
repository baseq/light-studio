# Old minors, round E: VoiceOver and touch

Source: the old minor findings recovered from the M1-m10 and pre-review reviews (scratch list, not tracked); round E as approved by the
owner on 2026-12-14 ("yes please"). Each was reproduced with a failing test first.

## Fixes

- **E1, things said aloud.** A live region that mounts with its text is not read by many screen readers, VoiceOver among them. The stage
  screen now has one always-present, polite live region (`LiveAnnouncer`, `announce(text)` in `src/ui/announcer.tsx`). The notice and the
  number fields' notes speak through it; their own pills keep `role="status"` with `aria-live="off"`, so nothing is read twice. The region
  is emptied, then given the words 0.1 s later (so the same words said twice are read twice), and emptied again after 7 s (a swipe through
  the page finds no stale message). A modal dialog holds a region of its own, which speaks while it is open: VoiceOver does not read the
  page behind a modal dialog (review fix).
- **E2, the aimed Rotation fields.** The reason under them ("aimed") describes the three disabled fields (`aria-describedby`;
  `NumberField` takes `describedBy`).
- **E3, a disabled Transform bar mode on touch.** A mode disabled with a reason (an aimed light's Rotate, a sun's Rotate) stays tappable
  (`aria-disabled`, dimmed) and a tap shows the reason as a notice: a touch screen shows no tooltip. A mode disabled without a reason is
  still plainly disabled.
- **E4, a sun's Rotate.** Disabled with a reason: "A sun always faces the set: move it to change its angle".
- **E5, Fit.** Its name stays "Fit" (the words on it); it is described as "Frames the whole set", or "Frames the objects" in the Camera
  stage's small plan, and shows a focus ring for the keyboard.
- **E6, the reading at the target.** It no longer announces every step of a slider drag: the output is not live, and the reading is said
  once ("At target: 400 lux · f/4") after it has held still for 0.7 s. A light newly selected is not read out.
- **E7, focus after Options.** After a pick that opens nothing, focus goes back to the Options button; a sheet (Snap settings, Quality,
  the object list) takes focus as it opens.
- **E8, a note under a field.** It no longer goes by itself after 5 s (the fields below would move under a tap); it goes on typing in
  the field, or when the value changes to another. The inspector is rebuilt for each object and shot, so a note never carries over to another object whose value
  happens to match (review fix). A slider's row is top-aligned, so a note under its number no longer moves the slider.
- **E9, ring and Options descriptions.** Only a disabled item's reason is shown, so only a disabled item is described (no id pointing at
  nothing).

## Calls made (builder's)

- E3: a tappable, dimmed mode with a reason, rather than a disabled one with a long-press tooltip: the notice is how the app already
  explains refusals (the Camera stage's Add at the camera limit).
- E7: the sheet focuses its own panel (not its first control), so VoiceOver reads the sheet's name first.
- E8: the note stays until the user acts on that field, instead of 5 s; it was approved with the 5 s in m10, so this reverses that
  detail.

## Left for later

- Closing a sheet leaves focus on the page, not on what opened it.
- Tapping a dimmed mode replaces an open notice, an "X deleted · Undo" one included (its Undo is then gone).
- A typed Output can say the field's note and, 0.7 s later, the reading: the later words replace the earlier in the one region.
- The `r` key on a sun stays silent where a tap now explains why (as before).
- iPad check: VoiceOver reads a held value's note in the New scene dialog, and is silent on `aria-live="off"` pills.
