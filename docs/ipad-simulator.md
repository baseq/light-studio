# The iPad-like window on Windows

`npm run ipad` builds the app, serves it on this PC and opens it in a window that behaves like an 11-inch iPad Pro.

- The engine is **WebKit**, the engine of Safari (Playwright's build). It is not Safari, and not iOS.
- The screen is 1194 × 834 points at a pixel ratio of 2, the same as the real iPad.
- The page is told it is on a touch screen (`pointer: coarse`, 5 touch points), with an iPad user agent.

## Commands

| Command | What it does |
|---|---|
| `npm run ipad` | Builds, serves and opens the app in landscape. |
| `npm run ipad -- --portrait` | The same, in portrait. |
| `npm run ipad -- --no-build` | Serves the last build without building again. |
| `npm run ipad -- --url http://localhost:5173/` | Opens another address instead: the dev server, or the published site `https://baseq.github.io/light-studio/`. Nothing is built. |
| `npm run ipad -- --fresh` | Starts with no saved scenes. |

Scenes and settings are kept between runs, as Safari keeps them on the iPad. They are saved in IndexedDB, as on an iPad before iOS 26: Playwright's WebKit on Windows cannot write OPFS files, so the window hides that API. Close the window to stop.

## What it is good for

- Seeing the stage screen at the iPad's size, in both orientations.
- Catching layout problems: menus, the drawer, the Fine/Snap bar, the inset.
- Catching WebKit-only bugs (rendering, CSS, storage) before they reach the iPad.

The mouse stands in for one finger. A press-and-hold opens the rings, and drags move objects and handles.

## What it cannot show

- **Two-finger gestures:** pinch, two-finger pan, or tapping Fine with the other hand mid-drag.
- **How a real finger feels:** its size, palm rejection, the Apple Pencil.
- **iPad Safari's own behaviour:** Safari's long-press menus, home-screen apps, memory limits that reload the page, the iPad's GPU speed, and the real timing-test readings.

Those are what `docs/manual-checks/m3-tablet.md` checks on the real iPad.

## The automatic tests on the same engine

The end-to-end suite runs on this engine too, as the `ipad-webkit` project (`npm run e2e` includes it; on its own:
`npx playwright test --project=ipad-webkit`). It catches WebKit-only bugs without opening a window. Playwright's WebKit for Windows
differs from iPad Safari in a few ways, and the tests make up for each (`e2e/helpers.ts`):

| Difference | What the tests do |
|---|---|
| It cannot write OPFS files, and a test window cannot open OPFS at all. | The app keeps its scenes in IndexedDB (no `createWritable`, as on an iPad before iOS 26). The tests read and write storage through one helper that follows the app's backend. |
| A throwaway test window cannot store files (Blobs) in IndexedDB. | Each test gets a profile on disk of its own, removed after it. |
| It reports no touch points. | The page is told 5, as an iPad reports. |
| Playwright can only tap on it, not drag a finger. | Drags and holds use the mouse as one finger. Tests that need two fingers at once are skipped there. |
| Mouse presses land on whole pixels. | A press aimed at a thin gizmo ring moves to the nearest whole pixel still on it. |
| A file chosen by its path cannot always be read back. | Files are handed over by their bytes. |
| Filling a colour field fires `input` but no `change`. | The tests send the `change` that closing the picker sends. |
| It runs slower than Chromium on this PC. | Its checks wait 10 s instead of 5. |

The tests that measure rendering accuracy run at High quality only on this project.
