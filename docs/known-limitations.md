# Known limitations

## An area light (a panel, a soft box's face) reads about 4% brighter than other lights of the same illuminance

- **What:** on a dielectric surface (F0 0.04), the light of an area light (a panel, or the face of a soft box fitted to a lamp) lights a surface about 4% (0.06 stop) more than a sun, spot or point light of the same illuminance.
- **How large:** measured with a panel on a white matte plane at 2 m: panel 330.1 nits against 316.8 for a point light (ratio 1.042). The offset is the same for panel sizes from 0.05 to 0.2 m and for different view angles. On a black plane (specular only) the two agree. A soft box that does not cast is all area light: about 4% too. A soft box that casts shines `FRAME_SPOT_SHARE` (60%) of its on-axis light through its hidden shadow spot, a punctual light that three.js does reduce, so on its axis only the area light's 40% is over: about 0.4 × 4%, under 2% (estimated, not measured); off its axis the split follows the area light's mask (src/engine/areaLightMask.ts).
- **Why:** three.js applies a (1 - F0) energy-conservation factor to the diffuse term of its punctual lights and not to its area lights. `softboxNits` is the physically right conversion and is deliberately not adjusted: a correction would be wrong for any surface other than a dielectric with F0 0.04.
- **Status:** accepted on 2026-11-12 (measured then on the soft box light type, an area light like today's panel). `e2e/lights.spec.ts` pins the panel's ratio between 1.00 and 1.06. The soft box share: accepted by the owner on 2026-12-14.

## The Lit-view floor is an ideal matte grey card

- **What:** the floor of Lit view is a perfectly diffuse 18% grey surface. It shows no highlights and no reflection of the sky or of lights, and it reads about 4% brighter under sun, spot and point lights than a real matte non-metal floor would (a real one reflects F0 4% of the light as a specular term and passes only (1 - F0) of it to the diffuse term; the floor does neither).
- **How large:** under an image sky a real matte floor would add its reflection of the sky: about 6% looking straight down and 12% from the default camera (measured by switching the floor's specular back on). The floor does not, so its luminance under a sky of E lux is exactly 0.18 E / pi.
- **Why:** it is the reference the environment's lux calibration is measured against (`e2e/environment.spec.ts`); a view-dependent reflection would make that measurement depend on the camera.
- **Status:** accepted on 2026-11-12.

## A very bright sun in an imported HDRI is limited

- **What:** an environment image is stored on the GPU as half-float texels, which hold at most 65504. When the sun in an image is so small and bright that, after the image is normalised to its illuminance, some texels would pass that maximum, those texels are limited to it and the whole image is scaled up (in closed form, `equirectNormalisation` in `src/core/light/equirect.ts`) until the limited image again gives exactly the scene's lux on an upward-facing surface.
- **How large:** the total light (the illuminance on the ground) is exact; what changes is the split between the sun and the sky: the sun is a little less intense and the sky a little brighter than in the file, so shadows from that sun are slightly softer in contrast. None of the bundled skies is limited (`src/engine/assets/bundledHdri.test.ts`).
- **Shown:** the Environment panel says beside the source: "The brightest part of this image was limited. Total light is correct; the sun is slightly less intense than in the file."
- **Why:** half-float textures are what WebGL2 filters on every target device; a float32 environment would double the memory and is not filterable everywhere.
- **Status:** accepted on 2026-11-12. `e2e/environment.spec.ts` checks the ground at the set lux and the notice for a one-pixel 1e6-nit sun.

## The editor camera cannot look up at the sky

- **What:** the editor camera orbits a point and is kept above the floor, so the top of the view never rises more than about 24 degrees above the horizon. A high sun or the upper part of a sky image cannot be seen directly.
- **Workaround:** a scene camera aims freely (M2): aim one up (its Rotation X in the Inspector) and look through it, in the Split or Camera layout, to see a high sun or the sky. A chrome reference ball also shows where the light comes from, including from above.
- **Why:** changing the editor camera's orbit model risks the touch, gizmo and orbit behaviour hardened in M0.
- **Status:** deferred to M2 on 2026-11-12; on 2026-11-26 (end of M2) the editor camera's orbit is unchanged, and the scene camera is the way to look up.

## Focus distance is measured from the lens, not the film plane

- **What:** a camera's focus distance is measured from the camera's position, which is the lens. The focus marks on a cine lens are measured from the film plane (the sensor), so a mark reads longer than the distance from the lens by roughly the focal length.
- **How large:** about 5 cm at 50 mm, which is 1.7% at 3 m; more at a long focal length and a short distance (135 mm focused at 1 m differs by 13.5%).
- **Shown:** the inspector says "Measured from the camera's position, along the way it looks: Focus on target sets it to the target's distance along that axis." under Focus distance.
- **Why:** the lens model in `src/core/optics/lens.ts` uses the distance from the lens, and the camera node's origin is the lens, so the frustum's focus plane is exactly where the focus distance says.
- **Status:** accepted on 2026-11-12.

## The camera view shows anything at or above 65000 cd/m² as white

- **What:** the camera view's image is held in half float, whose largest value is 65504. A surface at or above 65000 cd/m² (`CLIP_LEVEL` in `src/engine/effects/display.ts`), or one that overflowed, is shown as display white at every exposure: its true brightness is unknown, only that it is at least that bright.
- **How large:** the step is abrupt. At a very high EV (EV100 18, for example), 60000 cd/m² is exposed and tone-mapped to a dark grey while 65000 cd/m² is white. At ordinary exposures both are white anyway. Sunlit matte surfaces (about 32000 cd/m² under 100 000 lux) are below the ceiling; sun discs and strong specular highlights can be above it.
- **Why:** half-float targets are what every target device can render to and filter; a float32 image would double the memory of the camera view.
- **Status:** accepted on 2026-11-12. `e2e/views.spec.ts` checks the ceiling, edge pixels at partial coverage, and non-finite values.

## Depth of field draws blur circles at most 16% of the image width (12% at Low quality)

- **What:** the camera view's depth of field draws each point's blur circle at the size the thin-lens formula gives (`blurCircleMm` in `src/core/optics/lens.ts`), up to a limit: 16% of the image width at High and Medium quality, 12% at Low (at least 8 px). A larger blur circle is drawn at the limit: such a strongly defocused part of the picture looks less blurred than the lens would make it.
- **How large:** a background at infinity through an 85 mm at f/1.4 focused at 2 m has a blur circle of f² / (N (s − f)) = 85² / (1.4 × 1915) = 2.69 mm, 7.5% of a 36 mm sensor: drawn true at every tier. Through a 135 mm at f/1.4 focused at 2 m it is 6.98 mm, 19% of the width: drawn at 16% (12% at Low). Long lenses wide open on close subjects, and anything very close to the lens, reach the limit.
- **Shown:** the camera view's controls say "Blur limited" whenever something in view may have a blur circle above the limit. The bound comes from the lens and the nearest object in view (by bounding box) or, behind the focus, infinity: it can say "Blur limited" when the frame holds nothing quite that near.
- **Why:** each pixel averages a fixed number of samples (64 at High, 32 at Medium, 16 at Low) over its blur circle. At each tier's limit a blurred straight edge is still smooth, straight and of the predicted width (`e2e/dof.spec.ts`): at High on gates of 670, 923, 1106 and 4020 px; at Medium and Low on the 670, 923 and 1106 px gates in the suite (Medium and Low at 4020 px were measured once, within the same bounds, and left out of the suite for its run time). The far gather reads prefiltered levels up to 64 px blocks; at each tier's limit its samples are at most that far apart on the largest working image the memory budget allows (`src/engine/quality.test.ts`, on each tier's own budget; 16 samples over 16% of the largest working image Medium's budget allows would be 78 px apart, hence 12% at Low, chosen before the tiers had budgets of their own and kept). Beyond that a small bright source would turn speckled. The cost does not depend on the limit.
- **Status:** accepted on 2026-11-12; the per-tier limit on 2026-11-13. `src/core/view/quality.ts` (`maxBlurFraction`); `e2e/dof.spec.ts` checks the note at 400 mm f/0.95.

## Depth of field: what it approximates

- **Clipped highlights:** a pixel at the half-float ceiling (see above) is blurred as if it were exactly at the ceiling. The disc of an out-of-focus sun glint or lamp is therefore as bright as the dimmest it could be and usually shows grey, where a real lens would show a white disc. A disc stays white only where the blurred values stay at or above the ceiling (a large clipped area).
- **What is behind a blurred object:** the image holds only the nearest surface at each pixel. Through the soft edge of a blurred object, the background is taken from what is visible around the object. Each side of a silhouette estimates that hidden background over its own blur radius, so where a less blurred object stands before a more blurred background whose brightness changes across the edge (a cube against the far ground at the horizon) the two sides' estimates differ slightly: a faint line along the silhouette. Its size is about (1 − the share of the pixel its own depth covers) × (the background's mean over the smaller blur radius − its mean over the larger one), at most the background's contrast within the larger radius: it grows with how much the background varies there. In the one scene measured (`e2e/dof.spec.ts`, cubes and a sphere over sunlit ground at the horizon) it is about 4% of the edge's contrast, and 9% where two blurred edges cross; these are measurements in that scene, not bounds. Accepted for M2 on 2026-11-13 (a limitation of a gather blur; the exact fix, lens-sampled accumulation, is proposed for M3's stills export).
- **Edges of objects in focus:** a pixel on a silhouette holds a mix of the object and what is behind it (multisampling) but one depth. Such pixels are given the nearer depth (the nearest in the 3 by 3 neighbourhood), so the object's edge stays sharp and never spreads over a blurred background; a blurred background keeps a one-pixel unblurred rim against an object in focus. When depth of field works on a smaller image than the camera's (large views), what is in focus is left out of that image wherever it covers something blurred too, and is drawn from the full image: the blurred background beside it is not brightened or darkened beyond that one pixel.
- **Transparent and cut-out materials:** the depth is the camera render's own: a cut-out (alpha-tested) leaf has its own depth and its holes the depth of what is seen through them; a transparent surface that writes depth (three.js's default) is blurred at its own depth together with what is seen through it.
- **Noise:** the samples are turned per pixel, so a strongly blurred area shows a fine, still grain rather than rings. It is most visible in the faint outer edge of a blurred object over a dark background (where a few percent of the light is spread thin), and over the edge of a moderately blurred object beside a much more blurred one. A small bright source far out of focus makes a round, even disc whose edge is softened by about the samples' spacing.
- **Thin blurred foreground objects:** a wire or edge 1 to 2 px wide, far in front of the focus, spreads its little light over a large disc; with a fixed number of samples its blur is a faint, grainy veil rather than an even one. Its average brightness is right.
- **Large camera views:** depth of field works on an image of at most about 4 megapixels at High on a desktop, about 2 at High on a touch device, 3.2 at Medium and 1.4 at Low (the memory budgets, below). Blur circles under about 1 / scale pixels of the screen (under 2 px for a full-screen 12.9-inch tablet gate at Low) are drawn as the soft step of scaling that image up rather than at their own size. Pixels in focus are always taken from the full image.
- **The first blurred frame comes a moment later:** when depth of field first runs (and after a quality change or a lost graphics context), its programs compile while the camera view shows the picture without blur; the blurred picture follows, and the controls say "Rendering depth of field…" meanwhile. Measured on the software renderer the tests once used: the plain picture in about 0.5 s and the blur 7 to 12 s later; on a GPU it is a fraction of a second. The tablets' times were a step of the M2 checklist (`docs/manual-checks/m2-tablet.md`, B4), now superseded; `m3-tablet.md` does not measure them.
- **Status:** accepted on 2026-11-12; the pending note on 2026-11-13. `e2e/dof.spec.ts` measures:
  - disc size: within 5% of the prediction;
  - a blurred straight edge's width (within 2%) and straightness;
  - a moderately blurred object's edge over a strongly blurred background;
  - sharp edges and thin objects in focus;
  - the absence of halos and a blurred foreground's edge;
  - brightness: unchanged within 0.5% (measured 0.06%).

## Depth of field on a full-screen tablet camera view is a little softer at its edges

- **What:** a tablet keeps the camera view's depth of field within a memory budget. On a large camera view (the Camera view filling an iPad or Android tablet screen) the blur is worked out on a smaller copy of the picture and scaled back up, so the edge of a moderately blurred object comes out about half a screen pixel softer than the lens alone would make it.
- **How large:** measured at 2.2 to 2.3 device pixels for a 10-to-90% edge where 1.7 was predicted (about 25% wider) on the full-screen iPad and Android tablet sizes; nothing on desktop, where the budget is larger.
- **Status:** accepted on 2026-11-29 (M3 Task 7); it is the budget trade-off described below.

## Large camera views render with less multisampling, or below screen resolution

- **What:** the camera view's image and its depth of field have memory budgets that depend on the quality tier and on the device's class (`QUALITY_TIERS` and `cameraBudgets` in `src/core/view/quality.ts`, applied by `src/core/view/cameraBudget.ts`), so that a large camera view does not make a tablet's browser reload the page. A large gate first gives up multisampling (4, then 2, then no samples): edges then step by one device pixel, half a CSS pixel on such screens. Only beyond that is the image rendered smaller and scaled up to the gate. Depth of field works at the largest size that fits its budget.
- **Budgets:** High 192 MiB for the image and 128 MiB for depth of field on a desktop or laptop; Medium 128 + 64 MiB (sized for tablets in M2); Low 64 + 32 MiB. On a touch device (any device with a touch screen: `navigator.maxTouchPoints > 0` and `(any-pointer: coarse)`, whatever else is attached) image and depth of field never take more than 128 + 64 MiB at any tier, High included: mobile browsers, Safari in particular, reload a page whose tab uses too much memory. The only memory hint, `navigator.deviceMemory` (High is never chosen at 4 GB or less), exists in Chrome alone and only in a secure context (HTTPS): it says nothing on an iPad, in Firefox, or over the plain-HTTP LAN address, so the device class is what keeps tablets within the smaller budget. A tablet with a trackpad, mouse or keyboard-trackpad case attached still counts as a touch device (ruling R8-5); a laptop with a touch screen does too and so gets the smaller budget at High, which is accepted. At Low a slow device pays for every large target in time as well as memory.
- **How large:** sizes in device pixels; memory in MiB. A tablet of pixel ratio 2 shows a gate at Medium three quarters as wide (ratio 1.5) and at Low half as wide (ratio 1) as at High: the last four rows of Medium and of Low are the gates those tiers actually render on such a tablet (the 1106, 1640, 2360 and 2732 px gates of High).

  | Tier | Gate | MSAA | Image scale | Depth of field works at (scale) | Image + depth of field |
  |---|---|---|---|---|---|
  | High, desktop or laptop | 1106 × 737 | 4 | 1 | 1106 × 737 (1) | 46.6 + 25.3 = 72.0 |
  | High, desktop or laptop | 1640 × 1093 | 4 | 1 | 1640 × 1093 (1) | 102.6 + 55.7 = 158.2 |
  | High, desktop or laptop | 2360 × 1573 | 2 | 1 | 2360 × 1573 (1) | 127.5 + 115.3 = 242.7 |
  | High, desktop or laptop | 2732 × 1821 | 2 | 1 | 2475 × 1650 (0.91) | 170.8 + 127.8 = 298.6 |
  | High, touch device | 1106 × 737 | 4 | 1 | 1106 × 737 (1) | 46.6 + 25.3 = 72.0 |
  | High, touch device | 1640 × 1093 | 4 | 1 | 1640 × 1093 (1) | 102.6 + 55.7 = 158.2 |
  | High, touch device | 2360 × 1573 | 2 | 1 | 1731 × 1154 (0.73) | 127.5 + 63.9 = 191.3 |
  | High, touch device | 2732 × 1821 | none | 1 | 1712 × 1141 (0.63) | 56.9 + 63.9 = 120.8 |
  | Medium | 1106 × 737 | 4 | 1 | 1106 × 737 (1) | 46.6 + 16.0 = 62.6 |
  | Medium | 1640 × 1093 | 4 | 1 | 1640 × 1093 (1) | 102.6 + 35.1 = 137.7 |
  | Medium | 2360 × 1573 | 2 | 1 | 2202 × 1468 (0.93) | 127.5 + 63.9 = 191.3 |
  | Medium | 2732 × 1821 | none | 1 | 2177 × 1451 (0.80) | 56.9 + 63.9 = 120.8 |
  | Medium | 830 × 553 | 4 | 1 | 830 × 553 (1) | 26.3 + 9.0 = 35.3 |
  | Medium | 1230 × 820 | 4 | 1 | 1230 × 820 (1) | 57.7 + 19.8 = 77.5 |
  | Medium | 1770 × 1180 | 4 | 1 | 1770 × 1180 (1) | 119.5 + 40.9 = 160.5 |
  | Medium | 2049 × 1366 | 2 | 1 | 2049 × 1366 (1) | 96.1 + 54.9 = 151.0 |
  | Low | 1106 × 737 | 4 | 1 | 1106 × 737 (1) | 46.6 + 16.0 = 62.6 |
  | Low | 1640 × 1093 | 2 | 1 | 1559 × 1039 (0.95) | 61.5 + 31.9 = 93.5 |
  | Low | 2360 × 1573 | none | 1 | 1505 × 1003 (0.64) | 42.5 + 32.0 = 74.4 |
  | Low | 2732 × 1821 | none | 1 | 1468 × 978 (0.54) | 56.9 + 31.9 = 88.9 |
  | Low | 553 × 369 | 4 | 1 | 553 × 369 (1) | 11.7 + 4.0 = 15.7 |
  | Low | 820 × 547 | 4 | 1 | 820 × 547 (1) | 25.7 + 8.8 = 34.5 |
  | Low | 1180 × 787 | 4 | 1 | 1180 × 787 (1) | 53.1 + 18.2 = 71.3 |
  | Low | 1366 × 911 | 2 | 1 | 1366 × 911 (1) | 42.7 + 24.4 = 67.1 |

  Medium and Low run depth of field's gathers at half resolution, so a working image of a given size costs them less. Depth of field's sizes count the formats allocated: where float targets are not renderable its one-channel targets are four-channel half float, and it works at a smaller size. The image is rendered below the gate only beyond about 16 megapixels at High on a desktop, 11 at High on a touch device and at Medium, and 5.6 at Low. Depth of field's memory is freed when it is off, when it has been skipped (blur under a pixel) for 2 s, and with the camera's image when no camera view is shown.
- **Status:** accepted on 2026-11-12; per tier on 2026-11-13; per device class on 2026-11-24 (`src/core/view/cameraBudget.test.ts` pins the table above).

## Quality tiers: what differs, and the start-up test's thresholds are a first estimate

- **What:** three tiers (`QUALITY_TIERS` in `src/core/view/quality.ts`) trade sharpness and smoothness for speed: the canvas's pixel ratio is the device's held to 2 (High), 1.5 (Medium) or 1 (Low); shadow maps are as chosen on the light (High) or at most 2048 (Medium) or 1024 px (Low), with a point light's half size on top; depth of field takes 64 samples at full resolution (High), or 32 and 16 at half resolution (Medium, Low), up to 16%, 16% and 12% of the image width; and the camera view's memory budgets above. Sizes of blur, exposure, false colour, framing and light calibration are the same at every tier (the browser tests run those checks at Medium and Low on desktop and the iPad project): lower tiers show softer edges, blockier or softer shadow edges and grainier blur.
- **Shadows at a lower tier:** a sun's map covers the scene's shadow casters seen from the sun (an empty scene: a 10 m box). Over that box a 1024 px map has texels of about 1.0 cm (sun overhead) to 1.4 cm (sun at 45°), stretched to about 2 cm along the ground at 45°; the filtering softens a shadow edge over two or three texels, so at Low a sun's shadow edge is 3 to 6 cm wide where a 4096 map chosen at High draws it in about 1 cm. Small scenes are fitted more tightly (a 1 m box and its shadow under a 45° sun: about 0.2 cm per texel even at 1024). The inspector says "Drawn at 1024 px at Low quality" when the tier draws a map smaller than chosen. Where the shadow falls does not change.
- **The start-up timing test:** at the first start (no stored result) the app times a fixed scene of its own (`BENCHMARK` in `src/core/view/quality.ts`): each measured frame times a shaded full-screen pass with one 32-tap gather, and the same with a chain of gathers (4 at first, doubled up to 64 until the chain takes at least 8 ms longer), each followed by its own one-pixel read. Their difference per gather cancels the read's fixed synchronisation (about 0.3 ms in desktop Chrome, 1 to 4 ms through ANGLE on Metal or Android's command buffer) and keeps Safari's 1 ms timer steps from deciding. The decision predicts a picture-changing camera-view frame (a drag, a focus pull: depth of field recomputes every pass) on the largest gate the screen can show at each tier (the whole screen at the tier's pixel ratio) as per-gather time × megapixels × a measured factor (31 at High, 22 at Medium, 31 at Low), and chooses the highest tier predicted within 40 ms. So the same device chooses a lower tier on a larger screen. On an 11-inch iPad (1194 × 834 at a ratio of 2) High needs at most about 0.32 ms a gather and Medium 0.81 ms; on a 12.9-inch iPad (1366 × 1024) 0.23 and 0.58 ms; on a 1440 × 900 monitor at a ratio of 1, 1.0 ms for High. The factors come from the ratio of such frames to the test's per-gather time measured on the GPU (a desktop Radeon through ANGLE on Vulkan) and on the software renderer, the larger of the two at each tier; a tablet GPU may weigh the camera view's passes against the test differently, and no real tablet has been measured. The GPU's camera-view frames also carry a fixed 4 to 5 ms (passes and work that do not grow with the gate), which the factors absorb for small gates. Only a result the measurement decided is stored; one with too few frames or unsteady timings (decided cautiously, one tier lower or from the slow quartile) applies for the session and the next start tests again. The Quality control shows the test's reading ("Tested: 0.42 ms per test pass → High") so it can be read off each device; the owner's iPad and Android tablet readings are to be checked against the camera view's feel at each tier (`docs/manual-checks/m3-tablet.md`, part J). A device that reports 4 GB of memory or less (Chrome over HTTPS only) is not given High.
- **Pixel ratio:** the canvas, the view rectangles, the frame guides' positions, the legend and the browser hook use the tier's ratio. The frame guides' line thickness stays whole pixels of the screen (`window.devicePixelRatio`), since the browser draws them at the screen's ratio, not the canvas's: at a ratio of 1.5 on a screen of 2 a guide's edge is still where the gate's edge is (within the browser tests' 1.5 CSS px), but the canvas's own pixels are drawn 1.33 screen pixels wide.
- **Changing the test:** a change to the test itself (its scene, its passes, its loads) needs `BENCHMARK.version` raised, so stored results are measured again.
- **Status:** accepted on 2026-11-13; the thresholds are still unverified on any tablet GPU at the end of M3 (2026-11-29). They are to be confirmed by part J of `docs/manual-checks/m3-tablet.md` (carried over from the M2 list's parts A and C).

## False colour bands the Rec. 709 video signal, not the picture

- **What:** false colour shows the Rec. 709 video signal for the camera's exposure (`videoSignalPercent` in `src/core/optics/falseColour.ts`; decision 9 in section 19 of the spec), not the brightness of the on-screen picture. The picture is tone-mapped with ACES Filmic, which rolls highlights off gently. In bright highlights the picture can still show detail where false colour is already red, and a mid-grey area can look brighter on screen than its 41% signal suggests.
- **Bands in stops:** the bands are anchored in stops from 18% grey (decision 10 in section 19 of the spec): teal, green, pink and orange sit at two stops under, grey, one and two stops over, a sixth of a stop either side. Between bands the picture shows grey at the signal's level.
- **Red means "over Rec. 709 white":** the renderer has no sensor model. Red marks a signal of 99.18% or more (from 2.45 stops over 18% grey), or a pixel the half-float image could not store. It does not mean a particular camera's clipping point; a real camera's log or HDR curve holds several more stops.
- **Empty space** (where nothing was drawn, for example the sky without an environment) reads 0%, which is purple. A drawn HDRI sky has its own value.
- **Clipped highlights out of focus:** false colour marks a pixel red when the image before depth of field is clipped there. The blurred disc of a clipped glint falls under the ceiling (see "Depth of field: what it approximates") and is banded by its blurred level. Only the pixels where the source itself is clipped are red, not the whole disc, so out-of-focus clipped highlights are under-reported in area. In the picture the disc stays grey, as before.
- **Clip marking on a reduced image:** when the camera view's image is rendered below the gate's resolution (gates above about 11 Mpx, see "Large camera views…"), each screen pixel reads a bilinear mix of four stored texels, and the clip test sees the mix. A single clipped texel mixed with darker ones can fall under the ceiling, so a clipped pixel may not be marked red there. This is rare: at the gate's own size every pixel reads one texel exactly.
- **Status:** accepted on 2026-11-13 (ruling in Task 6). `e2e/monitoring.spec.ts` checks the shader's signal against the core function over a ramp from 5 stops under to 3 over grey, and that an 18% surface exposed by the meter convention reads 40.9% (green).

## Frame guides follow the canvas's pixels

- **What:** the frame guides are drawn in the page over the camera view's gate, placed on the renderer's pixels (from the same rectangle maths as the image). On a screen whose pixel ratio is above the renderer's (held to 2; 2.25 on some Android tablets) the browser scales the whole canvas up, guides and image alike; the guide lines are a whole number of the screen's pixels thick, so they stay crisp, and land within half a screen pixel of the image's own edge.
- **Room for the legend:** when no bar beside or under the gate is large enough for the false-colour legend (for example the camera layout filling a 3:2 gate exactly, or a stacked split), the gate is made smaller while false colour is on, to leave a strip under it as tall as the legend's content at that width (measured in the page; it wraps to more rows on a narrow view). Beside the gate, the legend is a column as wide as its rows (also measured).
- **Status:** accepted on 2026-11-13 (Task 6). `e2e/monitoring.spec.ts` checks the guides against `deliveryFrame` within 1 px. It also checks a scene marker on the delivery frame's edge against the guide's edge within 1.5 px, on all three projects, in four layouts: the camera layout, a stacked split, a side-by-side split, and the gate shrunk by the legend. Measured: at most 0.68 px (Android, side-by-side split).

## Auto ISO meters the whole frame, and sets only the ISO

- **What:** a camera's Auto ISO meters its view once and sets the ISO so the average of everything in frame lands on 18% grey (`autoIso` in `src/core/optics/exposure.ts`): it averages the covered pixels of the gate (surfaces and a shown sky image; empty space does not count), before depth of field. It is not a spot meter: one surface (a grey card, a face) lands on 18% only when it is as bright as the frame's average. Aperture, shutter and ND are held; Auto changes only the ISO, within ISO 50 to 25600.
- **How large:** in the M2 acceptance scene (`e2e/m2-acceptance.spec.ts`: a Fresnel spot, two 80% cubes and an 18% grey ball on the floor), Auto lands the frame's average on 18% within 0.001 stop, and the grey ball's lit face then reads 0.52 to 0.57 stop under 18% grey: between the teal and green bands, not green. Exposing for the ball takes one more step (the ISO moved by the ball's offset, read from false colour). In sunlight a new camera (f/2.8, 180° at 24 fps, ND 0) needs less than ISO 50: Auto stops at ISO 50 and says "Still 6.1 stops over at ISO 50. Close the aperture or add ND (ND 6.1 would do it)." (the Sun preset, measured in Task 7; under the Sunny sky image it is 6.5 stops over).
- **Shown:** the help text under the buttons says what Auto averages; the note names the stops still over or under and the ND or aperture change that would do it; the "Exposure" read-out shows where the last reading sits.
- **Why:** the plan's M2 decision (Auto is a one-shot that sets ISO, metering the camera's view). Solving for ND or aperture, snapped to real increments, and a spot meter are proposed for a later milestone.
- **Status:** the clamp accepted on 2026-11-13 (Task 7). The whole-frame reading of the grey ball found by the M2 acceptance test on 2026-11-26 and reported for a ruling.

## A camera's body is a small tap target on a tablet

- **What:** a camera is selected in the 3D view by tapping its body (the body and lens, plus 5 cm all round). At its default placement it is about 36 to 47 px wide on screen, under the 44 px touch target the rest of the app keeps.
- **How large:** measured at the default new-camera placement: desktop 47 × 76 px, iPad 43 × 70 px, Android tablet 36 × 58 px. Further away it is smaller.
- **Workaround:** the camera's row in the object list (at least 44 px tall) always selects it.
- **Status:** accepted on 2026-11-12 (Task 3).

## Drop to floor passes through a model that is still loading

- **What:** while a model is loading, it is shown as a wireframe placeholder box, which is an editor marker. Drop to floor (and the resting height of a model being imported) does not see editor markers, so an object dropped over a model that has not loaded yet lands on whatever is under it (usually the floor) and ends up inside the model once it appears.
- **How large:** only while the model loads (a moment for small files; longer for large ones or a slow device).
- **Workaround:** wait until the model shows, then Drop to floor again.
- **Status:** accepted on 2026-11-12 (Task 3).

## Touch is tested in emulation only

- **What:** the browser tests run the iPad and Android tablet as emulated touch screens in desktop Chromium (there is no WebKit test project, by the owner's decision). Two touch defects were found and fixed in M2 this way (a tap right after a flick was lost in Chromium; the first gizmo drag after selecting started from a stale position), but Safari on a real iPad, and the feel of the camera view at each quality tier on a real tablet, have not been checked. M3's press-and-hold, rings, drawer swipe and plan gestures were checked by the owner on the iPad at two checkpoints during the build.
- **Status:** open on 2026-11-29: `docs/manual-checks/m3-tablet.md` (the stage screen) is the check, on the owner's devices. It supersedes `m2-tablet.md`; that list's timing test, camera-view feel at each tier and interrupted-drag steps are its part J.

## A button tapped while another finger is down does nothing (Chromium)

- **What:** Chromium sends no click for a tap made while another finger is already down anywhere on the page (measured in the emulated tablets with the first finger on the hierarchy panel, so neither the canvas nor the editor controls are involved): its pointerdown and pointerup reach the button, but the button's action does not run. Tapping Undo, Snap or Fine with the other hand during a gizmo drag or an orbit therefore does nothing (so Fine cannot be turned on mid-drag that way: Shift on a keyboard can); since the M2 final fix wave it no longer ends or commits the drag or disturbs the orbit either (the editor controls follow only the pointers of their own gesture).
- **Workaround:** lift the dragging finger, then tap.
- **Status:** accepted on 2026-11-26 (browser behaviour); Safari on a real iPad is not checked.

## A drag or orbit whose release the browser never delivers

- **What:** the editor's gizmo and orbit follow only the pointers of their own gesture, and end a gesture on its release or cancel. If the browser delivers neither (a release lost while the system takes the touch, for example a notification, Slide Over or a four-finger swipe mid-drag on an iPad), the gizmo stays in its drag: the move is not committed and the orbit stays off until the next finger press on the viewport, which commits the move once (at the last position seen) and re-enables the orbit; a pen or mouse press does not end it. A mouse whose release is lost keeps dragging the object, or rotating the view, on hover until the next click, as three-stdlib's controls always did.
- **Workaround:** touch the viewport once with a finger (or click once with the mouse).
- **Status:** accepted on 2026-11-26 (final review of the M2 fix wave); whether iPad Safari sends a cancel in those cases is step J7 of `docs/manual-checks/m3-tablet.md` (carried over from the superseded `m2-tablet.md`, part D). A cheap hardening for M3: treat a mouse move with no button held as a release, and end gestures when the page is hidden.

## Scenes kept in IndexedDB after the move to OPFS: rare cases

- **What:** after scenes move from IndexedDB to OPFS, a marker in OPFS records when the last copy finished; only IndexedDB scenes changed after it are copied again (which happens only if the browser's local storage is cleared and OPFS fails to open, so the app falls back to IndexedDB for a session). Two rarer combinations remain: if the device clock was set backwards between such sessions, a scene made in the fallback session can be dated before the marker and stay hidden (it is still in IndexedDB, not lost); and if a catch-up copy itself fails, that session runs on IndexedDB and shows the older copies there, and an edit made to such a copy replaces the newer OPFS scene at the next boot.
- **Status:** accepted on 2026-11-26; each needs cleared local storage, an OPFS failure and a second fault at once.


## Bounce light is one approximate bounce, and casts no shadows

"Bounce light" (in the Environment settings; on in a new scene, off in a scene saved before it existed, so that scene looks as it did) is
not global illumination. Whenever the scene changes (not every frame), each
enabled light is traced with one ray to the centre of each wall face, flat prop face (box faces, a plane, a cylinder's top), imported model's
bounding-box face and bounce board; a surface it reaches becomes a soft rectangular light the size of that face, of luminance
illuminance x reflectance / pi, in the light's colour times the surface's. The floor bounces from the patch each light lights (its pool, held
to the scene's bounds), measured at nine points. Only the strongest sources by flux are kept: 12 at High quality, 8 at Medium, 4 at Low.
There is **one bounce only**, and bounce light **casts no shadows**.

- **No bounce shadows.** The derived lights cannot cast shadows, so bounce light passes through objects: a wall lit on one side can light a
  box on its other side. Treat it as fill, not as a shadow-accurate reading.
- **All or nothing per face.** One ray to a face's centre decides whether a face is lit: a face half in shadow bounces as if fully lit, or not
  at all.
- **One bounce.** Light bounced once does not bounce again.
- **Fixed reflectances.** A painted prop and a wall reflect their colour's luminance (the albedo they are drawn with), an imported model 25%
  (neutral), the floor 18% (neutral, as the Lit floor is drawn). A black flag reflects 4%, so it adds a little light rather than taking any
  away (real negative fill needs the ambient light it blocks, which the renderer does not shadow).
- **A budget per quality tier.** Only the strongest sources by flux are drawn: 12 at High, 8 at Medium, 4 at Low (frames' sources counted
  first). A scene with many lit faces loses its weakest fill first, more of it at a lower tier.
- Readings: metering and false colour include bounce (they read rendered pixels); "Beam centre" is the direct light's figure alone.

## Diffusion frames: the covered share of a beam becomes a soft source, without shadows

A diffusion frame (¼, ½ or full grid) takes the share f of each light's beam that passes through it (sampled over the beam for a spot or
soft box; the frame's solid angle over a hemisphere for a bulb) and gives it out again as a soft rectangular light the frame's size, facing
away from the light, of luminance (the covered flux spread over the frame) x transmission / pi. The light itself keeps 1 - f of its output
everywhere, not only beside the frame. A bulb's f is the frame's solid angle over the whole sphere (what it loses is what the frame passes
on). A **soft box counts as a point at its centre** when its coverage is measured: a large soft box close to a frame is approximated.

- **A soft shadow, approximated.** The strongest frame sources (2 at High, 1 at Medium and Low) also shine through a wide soft spot light at
  the frame (just behind it, where its cone meets the frame's edges) that casts the shadow and takes 60% of the frame's light; the frame's
  area light, which casts none, gives the rest, so a frame's shadow keeps 40% of the frame's light even in its core. The shadow's penumbra
  is the frame's (PCSS, below: the frame's side as the source, measured from the cloth), sharp where an object meets the floor and wider for a
  larger frame. A partly covered light also keeps a hard but weaker shadow of its own.
- **A frame's shadow comes from one point.** Its penumbra is estimated from that point's shadow map (PCSS, below) rather than traced over
  the frame, and it is blocked by anything between that point and the frame (a wall right behind a large frame).
- **A short hitch when a frame enters or leaves a beam.** The number of frame shadows changes then, and the renderer rebuilds its programs
  once (a fraction of a second on a desktop GPU, longer on a tablet); a drag that moves a frame across a beam's edge can stutter once there.
- **The sun is not dimmed** by a frame (it would dim the whole scene); a frame under the sun still glows and lights what is below it.
- Frames count against the same budget as bounce sources, and are kept first.

## Wall corners are joined only by extending the walls

- **What:** walls drawn as a chain, or whose ends were snapped together, share a corner. Each wall is a box of its own; where two meet, each
  is extended by half its thickness past the shared corner, which closes the gap at a right angle. The corners are not mitred: at angles
  other than 90 degrees a small notch or overlap shows on the outside of the corner, and the two walls' faces meet with a visible seam.
- **How large:** at most about half the wall's thickness (5 cm with the default 10 cm walls), on the outer side of the corner.
- **Flickering wall tops:** where two walls of different colours overlap at a corner, their tops lie in the same plane, so seen from above (the plan, or 3D looking down) the overlap can flicker between the two colours as the view moves.
- **Status:** accepted on 2026-11-28 (M3 Task 5).

## Placement and distances treat objects as upright boxes

- **What:** where the app keeps a new camera or reference ball clear of the objects, and where the plan shows the distance to the nearest
  object while dragging, each object counts as the box around it aligned with the floor's axes (its world bounding box). A diagonal wall, or
  a box turned 45 degrees, therefore takes up its whole bounding square: a new camera or ball is kept out of the empty corners of that square,
  and the plan's distance label can read less than the real gap to a turned object (up to about 40% of the object's width less).
- **Status:** accepted on 2026-11-28 (M3 Tasks 3 and 5).

## Set from view keeps the camera inside the scene's boundaries

- **What:** "Set from view" puts the camera where the editor view is. If the editor view is outside the scene's boundaries (zoomed far out, for example), the camera is placed at the nearest point inside them instead, without a message, so the camera then sees a closer view than the editor showed.
- **Workaround:** move the editor view inside the boundaries before Set from view, or make the boundaries larger (scene menu → New scene, or the Boundaries in the Environment drawer).
- **Status:** accepted on 2026-11-29 (M3 final review).

## The gizmo's free (trackball) turn has Fine but no Snap

- **What:** dragging inside the rotate gizmo (not on one of its rings) turns the object freely about an axis that follows the pointer, as three.js does it. Fine makes that turn a tenth of three's, but Snap (the toggle, or Ctrl held) does not step it, and its readout shows the angle without a sign. The X, Y, Z and outer rings turn by the angle swept round the object and snap in rotate steps from the start.
- **Why:** the free turn's axis changes as the pointer moves, so there is no single angle to count steps of.
- **Workaround:** turn on a ring when an exact angle matters, or type the rotation in the drawer.
- **Status:** accepted on 2026-11-30 (fine transform, Task 2).

## Scaling has no Fine, no readout, and snaps to a grid

- **What:** Fine and Snap counted from the drag's start apply to moves and turns. Dragging a scale handle ignores Fine (the toggle or Shift) and Ctrl or Cmd, shows no readout, and with Snap on scales to multiples of 0.1, as before.
- **Workaround:** type the scale in the drawer.
- **Status:** accepted on 2026-11-30 (fine transform: the spec scopes Fine and Snap to moves and turns).

## A two-finger pinch that starts on or near the gizmo can move the object

- **What:** the gizmo's handles are easier to grab on a tablet (a press just beside an arrow or ring grabs it). So when a pinch or two-finger orbit begins with one finger on or near a handle, that finger can take the handle: the object moves or turns instead of the view zooming.
- **Workaround:** one Undo puts the object back; start a pinch away from the gizmo, or deselect first.
- **Status:** accepted on 2026-11-30 (fine transform, Task 3: the bigger grab areas are what the spec asks for). The owner's iPad check measures how often it happens (`docs/manual-checks/m3-tablet.md`, K6).

## Switching from one camera view to the grid briefly uses more memory

- **What:** when the Camera view changes from a single camera to the grid of cameras, the single view's depth-of-field memory is kept for up to about 2 seconds before it is released. Meanwhile a tablet can hold up to about 240 MiB for the camera views, more than its budget of 128 + 64 MiB for image and depth of field.
- **Why it matters:** a browser that is very short of memory could reload the page in that moment. None has been seen in the tests; the owner's iPad check (`docs/manual-checks/m3-tablet.md`, F3 and F5) would show it.
- **Status:** accepted on 2026-11-29 (M3 final review).

## On the WebKit test project, the held sun drag reads a black ground under load

- **What:** `e2e/lights.spec.ts`, "dragging a sun with the gizmo moves its shadow while the pointer is still down": on the `ipad-webkit` project, during a full parallel run, the ground reads 0 while the sun is held mid-drag, on the first try and the retry. Run alone it passes. The Chromium projects pass.
- **Why it matters:** most likely the slow WebKit build under load, but not yet shown. If it were the app, a sun's shadow could fail to follow a held drag in Safari.
- **Check on the iPad:** add a box and a sun, drag the sun's arrow and keep the finger down: the shadow should follow before you lift.
- **Status:** open, found on 2026-11-30. The test is marked `fixme` on the WebKit project.

## Soft shadows (soft boxes and diffusion frames) are estimated, and their penumbra is limited per quality tier

- **What:** a soft box's or a diffusion frame's shadow is drawn by PCSS (src/engine/pcss.ts): from the hidden spot's shadow map, each pixel
  finds the blockers that matter to it and their median distance, and filters its shadow over the penumbra the face gives at that
  distance, along each of the face's axes from that side (`side × (dReceiver − dBlocker) / dBlocker`, from the face's plane;
  src/core/light/penumbra.ts): an ellipse turned with the face, so a strip box's or a 12 × 4 ft frame's shadow is as narrow across the
  strip as its narrow side makes it. Between the axes the search tells which blockers matter by the ellipse of the two sides in that
  direction. A gridded box (or a bare parabolic) lights a blocker only from the patch of its face inside the beam (2 · distance ·
  tan(cut-off) across, each side at most that), so its shadow hardens up close, as a real one's does; between the axes the search holds the
  ellipse to that patch as a disc, a little wider than holding each side would.
- **The penumbra is clamped to the tier's `maxPenumbraTexels`** (src/core/view/quality.ts: its radius along each axis at most 48 texels of the
  light's shadow map at High, 32 at Medium, 20 at Low). A wider penumbra (a large box close to its subject, a blocker far from the floor, a
  large shadow map) is drawn at that width: at High with a 1024 map, a 90 × 120 cm box 2 m from a blocker reaches it along its 120 cm side
  about 2.4 m behind the blocker. Each axis is clamped on its own, so past that a long face's ellipse is rounder than the face. Lower tiers
  clamp sooner and take fewer samples (a grainier penumbra, at a lower cost per pixel).
- **The shadow proxy carries `FRAME_SPOT_SHARE` (60%) of the face's on-axis intensity, and the area light the rest:** a soft box's shadow
  keeps that rest of the light, as a frame's keeps 40% of the frame's (above). Where the spot alone gives more than the face would (a plain
  box up close on its axis, see "A soft box's shadow comes from one spot" below), the area light adds nothing there and that shadow has no
  fill from that lamp.
- **Why it matters:** shadows are soft and harden at contact as under a real source, but their width is an estimate, not a trace over the
  face: in the browser tests (e2e/softbox.spec.ts) the 10–90% edge reads 0.7 to 1 times what a uniform source of the face's size gives,
  and its outermost part is grainy (the search's few samples miss some of the blockers that light it).
- **Status:** accepted by the owner on 2026-12-14 (light modifiers, Task 6).

## A soft box casts its shadow only within 60° of its axis

- **What:** a diffused soft box's shadow comes from a hidden spot just behind its face that lights the whole half space in front of it, as the face does. A shadow camera cannot cover 180°, so its shadow map covers 120° (`PROXY_SHADOW_FIELD_DEG`, src/engine/LightObject.tsx): something more than 60° off the box's axis is lit by the spot's share of the light without casting a shadow.
- **A shadow straddling the 60° edge is cut by a hard line:** three.js treats whatever lies outside a shadow camera's frustum as lit, so a shadow that falls partly inside and partly outside 60° stops abruptly at the edge of the shadow map, a straight hard line, instead of fading.
- **Why it matters:** only for objects far to the side of a box and close to it; a box is aimed at its subject. The light itself is right there (only the shadow is missing); moving the spot's share to the area light would look the same (ruling R12).
- **Status:** accepted by the owner on 2026-12-14 (light modifiers, Task 4 fix round 1; ruling R12).

## A soft box's shadow comes from one spot: where the spot alone out-shines the face, its shadow has no fill from that lamp

- **What:** a casting soft-boxed lamp is a hidden spot (a share of the face's on-axis intensity, casting the shadow) plus the face's area light, whose angular mask makes it carry what the spot does not (src/engine/areaLightMask.ts, ruling R14). A diffused box's spot stands just behind its face; a narrowed beam's (a grid that cuts, a bare parabolic) stands at the beam's virtual apex, √(A / π) / tan(half-angle) behind the face, with its shadow camera starting just short of the face so nothing behind the face casts (src/core/light/modifiers/softboxProxy.ts, ruling R16), and nothing behind the face's plane takes light from it, as nothing behind a real face does (the box's own shell, a person behind the lamp: each spot's light is cut by its face plane in the shader, src/engine/areaLightMask.ts, ruling R18). The mask cannot be negative: where the spot alone gives more than the face would (a plain, diffused box up close on its axis, where a point over-reads a large face: 0.5 m under a 90 x 120 cm box the spot alone gives 1.4 times the face, about 0.5 stop over; from 1 m the area light fills again), the area light adds nothing there, so the shadow the spot casts from that lamp has no area fill (it is as dark as the spot's share makes it), and the lit side reads a little over the meter.
- **Also:** a set-back spot's cone is fitted to the face's narrower side (from the apex it lights no further than that side does through the grid), so near the edge of a gridded or narrowed beam, toward the face's longer side, the light is the area light's alone, without a shadow from that lamp.
- **How large:** the picture is within 0.1 stop of the meter on the axis and 10° off it for 20°–50° grids at spill control 1 and 0.5, from 0.5 m to 6 m, for 90 x 120, 90 x 90, 30 x 120 cm and octagonal boxes and a bare parabolic (src/engine/areaLightMask.test.ts); on the floor 2 m below, within 0.3 stop from 0° to 60°.
- **Status:** accepted by the owner on 2026-12-14, with the 60% shadow share (shadows no darker than 40% of full light) and the strip shadow covering only the middle of a tall figure (light modifiers, Task 5 fix round 2).
