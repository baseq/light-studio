# The iPad-like window on Windows

`npm run ipad` builds the app, serves it on this PC and opens it in a window that behaves like an 11-inch iPad Pro.

- The engine is **WebKit**, the engine of Safari (Playwright's build). It is not Safari, and not iOS.
- The screen is 1194 × 834 points at a pixel ratio of 2, the same as the real iPad.
- The page is told it is on a touch screen (`pointer: coarse`), with an iPad user agent.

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
