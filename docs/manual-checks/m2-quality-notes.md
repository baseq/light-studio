# M2 quality tiers: notes for the tablet checklist (Task 9)

The start-up timing test decides by a prediction (`decideTier` in `src/core/view/quality.ts`). It takes the test's time per gather, the screen's largest camera gate at each tier, and a factor per tier (`FRAME_PER_GATHER_MPX`: 31 at High, 22 at Medium, 31 at Low). It chooses the highest tier whose predicted picture-changing camera-view frame stays within 40 ms. The factors were measured on a desktop GPU (a Radeon through ANGLE on Vulkan) and on the software renderer used by the automated tests. No real iPad or Android tablet has been measured. Task 9's checklist (`m2-tablet.md`) should include these steps on each tablet.

## What to record on each tablet

1. **The tested tier and its reading.**
   - On a fresh install (or after clearing the site's data), open the app and wait two or three seconds after the scene appears.
   - Tap the **Quality** button at the right end of the toolbar (scroll the toolbar sideways if needed).
   - Expected: the first choice reads "Automatic (tested: High)", "(tested: Medium)" or "(tested: Low)". The line under the choices reads "Tested: N ms per test pass → Tier".
   - Write down N and the tier.
   - Tap Re-test five times and write down each reading. They should agree within about 20%, and the tier should not change between them.
2. **How each tier feels.**
   - Open a scene with a sun, a box and a camera at f/1.4 with depth of field on, in the **camera layout** (the largest gate).
   - Choose High, then Medium, then Low in the Quality menu.
   - At each tier, drag the box with the gizmo for a few seconds and pull the camera's focus with its slider.
   - Expected: write down whether the camera view keeps up with the finger at each tier (smooth, a little behind, or jerky). Nothing in the picture should move, change size or change brightness between tiers; edges are softer and the blur grainier at lower tiers.
3. **Whether the test chose well.** The aim is about 25 frames a second (40 ms) or better for such drags at the chosen tier, on the full screen.
   - If the tested tier felt jerky, the factor for that tier is too small for this device's GPU.
   - If the tier above it felt smooth, the factor for the tier above is too large.
   - Report N with the tier that felt right. The factor of the tier in question is then (40 ms) ÷ (N × the screen's megapixels at that tier).
   - The screen's megapixels: an 11-inch iPad is 3.98 at High, 2.24 at Medium and 1.0 at Low; a 12.9-inch iPad is 5.6, 3.15 and 1.4.
4. **Memory.**
   - On the 12.9-inch iPad at High, switch to the camera layout, turn the tablet both ways, and toggle depth of field a few times.
   - Expected: the page never reloads by itself. On a touch device the camera view uses at most 128 + 64 MiB at any tier.

## Background for whoever changes the test

Changing the test itself (its size, its passes, its loads) needs `BENCHMARK.version` raised, so stored results are measured again.
