# Findable object tools (M4)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding M4. Owner approved 2026-12-01.

## Why

On a tablet, Move/Rotate/Scale live only in the object ring, which only a press-and-hold opens, and nothing says to hold. A first-time user
who never holds can only type angles. The drawer's Aim / Release aim already covers the review's part (c).

## Rules

1. **Mode buttons on the Transform bar.** While an object is selected, in 3D, and the scene can be edited, the bar shows **Move**,
   **Rotate**, **Scale** before Fine and Snap: exactly those of the three that the object's ring offers (`objectRingItems`), with the
   ring's disabled state. A disabled button says why (its reason, e.g. `AIMED_ROTATE_REASON`, as its accessible description and title).
   The current gizmo mode's button is pressed (`aria-pressed`). Tapping one sets the gizmo mode (as W/E/R do).
2. **In the plan**, and while the wall tool draws, the bar shows Fine and Snap only (the plan moves and turns by dragging).
3. **Placement**: the bar's width grows with its buttons; where it does not fit beside the Add button (it would reach the inset, or the
   window's left edge), it stands above the button as a column, as today.
4. **Empty-scene hint.** While the scene has no nodes and can be edited, a one-line hint shows: "Tap + to add a set piece · Hold on the
   floor or an object for more", with a close button ("Close hint").
5. **The hint goes for good** after the first ring opened by a hold (not by the Add button), or when closed. Remembered per device in
   `localStorage` (key `lightStudio.holdHintDone`); where storage fails, it is remembered for the session only.

## Approaches

- **Chosen: mode buttons on the existing Transform bar + a dismissable hint.** Keeps one floating control group; mirrors Procreate/Shapr3D.
- A separate toolbar for modes: more floating chrome on a small screen. Dropped.
- A coach-mark tour: heavier, and the review asked for one line. Dropped.

## Non-goals

- Changing the ring, the drawer, or keyboard shortcuts.
- A hint that returns on every new empty scene (owner: only until the first hold).

## Left to the builder

- The hint's exact place (clear of the top bar, the Add button and the drawer) and its look (the bar's `FLOATING` style).
- Button sizes within the existing 44 px touch minimum.
