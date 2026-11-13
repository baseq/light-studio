# M2 quality tiers: notes for the tablet checklist (Task 9)

The start-up timing test's thresholds (`BENCHMARK_THRESHOLDS` in `src/core/view/quality.ts`: High at a median of at most 3 ms a frame, Medium at most 15 ms, Low beyond) are a first estimate made on the software renderer used by the automated tests. No real iPad or Android tablet has been measured. Task 9's checklist (`m2-tablet.md`) should include these steps on each tablet.

## What to record on each tablet

1. **The tested tier and its reading.** On a fresh install (or after clearing the site's data), open the app, wait two or three seconds after the scene appears, then tap the **Quality** button at the right end of the toolbar (scroll the toolbar sideways if needed).
   Expected: the first choice reads "Automatic (tested: High)", "(tested: Medium)" or "(tested: Low)", and the line under the choices reads "Tested: N ms per frame → Tier". Write down N and the tier. Tap Re-test twice and write down both readings too (they should agree within about 20%).
2. **How each tier feels.** Open a scene with a sun, a box and a camera at f/1.4 with depth of field on, in Split. Choose High, then Medium, then Low in the Quality menu. At each, drag the box with the gizmo for a few seconds and pull the camera's focus with its slider.
   Expected: write down whether the camera view keeps up with the finger at each tier (smooth, a little behind, or jerky). Nothing in the picture should move, change size or change brightness between tiers; edges are softer and the blur grainier at lower tiers.
3. **Whether the test chose well.** If the tested tier felt jerky while dragging, the thresholds are too generous for this device; if the tier above it felt smooth, they are too strict. Report N with the tier that felt right: the thresholds will be moved so that N falls in that tier.
4. **Memory.** On the 12.9-inch iPad at High, switch to the camera layout, turn the tablet both ways, and toggle depth of field a few times.
   Expected: the page never reloads by itself (the camera view uses up to about 300 MB at High on that screen).

## Background for whoever moves the thresholds

On the software renderer, a camera-view frame in which the picture changes (depth of field recomputes every pass) cost about 12.8 test frames at High in the 11-inch iPad's split view (a 1106 px gate), 2.3 at Medium and 0.9 at Low. So the thresholds aim for such frames at about 40 ms at the top of each tier's range. A real GPU may weigh texture reads and arithmetic differently: the readings from step 3 are what count. Changing the test itself (its size, its passes) needs `BENCHMARK.version` raised, so stored results are measured again.
