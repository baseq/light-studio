# A dark appearance that follows the iPad (UX review p5)

Date: 2026-12-14. Status: approved by the owner ("ok" to the proposal: follow the iPad, with an Appearance choice).

## Why

The review (p5): with the system in dark mode the app looks the same: a white drawer and a cream plan beside a black 3D view, bright on a
set at night.

## What changes

1. **Appearance: Automatic, Light or Dark**, in the scene menu (a radio group). Automatic (the default) follows the device's setting
   (`prefers-color-scheme`) and changes live when the device does. The choice is kept on the device (local storage), not in the scene, and
   is not undoable. An unreadable stored value is Automatic.
2. **Dark turns dark:** the interface's theme colours (the existing `.dark` set: top bar, drawer and bottom sheet, menus and rings, dialogs,
   fields), the plan's drawing (paper, grid, objects' fills and outlines, the set's boundary) and what is drawn over the plan and the side
   view (symbols, labels, handles, the wall tool). `color-scheme` follows, so form controls and scroll bars match.
3. **Unchanged:** the 3D editor view (already dark) and the camera view (the picture). The dark pills (notices, readouts, the hint) are
   the same in both.
4. **The dark plan:** near-black paper with a dim grid; objects mid-grey from above, darker at their sides, with a light outline; symbols
   in lighter tints of the same hues (lights amber, cameras sky blue, the active camera orange, the selection blue), so each reads on dark
   paper. Light mode is exactly as today.

## Approaches considered

- Follow the device only: simplest, but no way to keep the app light on a dark iPad (or dark in a dark studio on a light one).
- A choice with Automatic as default (chosen).

## Implementation notes

- `src/store/appearanceStore.ts`: the choice, the device's setting, `dark` (resolved); applies `dark` to the root element's classes and
  `color-scheme`.
- The plan's palette (`planLook.ts`) has a light and a dark set; the plan's materials and clear colour take the current set when the plan is
  drawn (a change asks for a frame). The overlay's inks (`PlanOverlay`, `SideView`, `WallTool`) come from one palette by appearance.

## Tests

Unit: the store (default, following the device, live change, the choice kept, a bad stored value, the root class); the dark palette's order
(paper darkest, outline lightest, sides darker than tops); the plan drawn with the dark set when dark; the overlay's inks when dark; the
scene menu's Appearance group. E2E: with the browser in dark mode the drawer and the plan are dark; Light in the scene menu turns them light
and survives a reload; Automatic follows again.
