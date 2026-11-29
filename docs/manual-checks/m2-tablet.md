# M2 manual check on real tablets

> **Superseded on 2026-11-29 by `m3-tablet.md`. Do not run this list.** It drives the toolbar, the Inspector and the Editor / Camera / Split
> buttons, which M3 removed (the stage screen is now the only layout). It is kept as a record of the M2 check. On the stage screen: Add is
> the stage's ring (a hold, or the "+" button); the toolbar's Depth of field, False colour, Quality and Editor, Camera and Split are items
> on the Camera stage's ring; the Inspector is the drawer. Parts A (the start-up timing test) and C (feel, speed and memory at each quality
> tier) have no step in `m3-tablet.md`: `docs/known-limitations.md` keeps the tier thresholds and the tablets' timings as unverified.

Run this on a real iPad and a real Android tablet. The automated tests emulate tablets in a desktop browser: they cannot judge how a drag feels, how fast the camera view keeps up, what the device's GPU measures in the start-up timing test, or whether the tablet's browser reloads a page that uses too much memory. This list covers those, plus the camera workflow end to end.
You do not need to read any code. Each step says what to do, what to write down, and what the result means. Do the M1 list (`m1-tablet.md`) first if you have not: this one assumes it passed.

This list replaces `m2-quality-notes.md` (the notes Task 8 left for it); everything in those notes is in part A and part C below.

## Before you start

1. **A plain-HTTP address on the LAN.** On the computer, in the project folder, run `npm run build && npm run preview -- --host`. The terminal prints a "Network" line such as `http://192.168.1.20:4173`. Use this production build, not `npm run dev`: the timing test and the frame-rate impressions must be of the real build. Put the tablet on the same Wi-Fi network.
2. **An HTTPS address for the same build.** Installing, offline use, the secure storage and Chrome's memory hint need HTTPS. Any HTTPS address that serves the preview works, for example a tunnel to `http://localhost:4173` (`cloudflared tunnel --url http://localhost:4173` prints an `https://…trycloudflare.com` address; `tailscale serve` is another) or a deployed copy. A self-signed certificate only works if the tablet trusts it. If you have no HTTPS address, do part A over HTTP only and write "no HTTPS" in the results.
3. **Files on the tablet** (Files app on the iPad, Downloads on Android; AirDrop, a USB cable or cloud storage): `cube.glb` and `cube-ktx2.glb` from `e2e/fixtures/`.
4. **How to clear the site's data** (part A needs a first start):
   - iPad: Settings → Apps → Safari → Advanced → Website Data, find the address (the LAN IP, or the HTTPS host), swipe it left and Delete. Close the tab.
   - Android (Chrome): open the address, tap the icon left of the address bar → Site settings → Delete data (or "Clear & reset"). Close the tab.
5. Use landscape unless a step says otherwise. In each step, write down what it asks for in the results at the end, and anything odd. "Mark Fail" means the step's result is wrong, not just slow.

Words used below: the **toolbar** is the row of buttons at the top (scroll it sideways if a button is out of sight); **Editor**, **Camera** and **Split** are its three layout buttons; the **Quality** button is at its right end. The **Inspector** is the panel of fields for the selected object.

## A. The start-up timing test

The first time the app starts on a device it times a small test scene and picks a quality tier (High, Medium or Low) from it. The tiers trade sharpness and smoothness for speed; sizes, brightness and framing are the same at every tier. The decision was tuned on a desktop GPU and on the software renderer only, so these readings are what tells us whether it suits real tablets.

1. **First start over the LAN (HTTP).** Clear the site's data (step 4 above), open the `http://` address, and wait two or three seconds after the scene appears without touching anything. Tap **Quality**.
   - Write down: the first choice's text ("Automatic (tested: High)", "(tested: Medium)" or "(tested: Low)"), and the line under the choices, which reads "Tested: N ms per test pass → Tier", sometimes with a reason in brackets.
   - Expected: no "(the device reports 4 GB of memory or less)". Over plain HTTP the browser does not tell the app its memory, so this note must never appear here. "(few frames measured)" or "(unsteady timings)" means the test was not sure; write it down; the app then tests again at the next start.
2. **First start over HTTPS.** Clear the site's data for the HTTPS address and do the same there. Write down the same three things.
   - Expected on the iPad: no memory note (Safari never reports memory). On Android: the memory note appears only if the tablet has 4 GB of memory or less; if it appears, write down the tablet's memory. The reading (N) should be close to the HTTP one.
3. **Re-test five times.** Still in the Quality menu, tap **Re-test** five times, waiting for each to finish ("Testing…" goes away). Write down all five readings and tiers.
   - Expected: the five tiers are the same, and every N is within ±25% of the middle reading.
   - If the tier changes between readings, or the readings vary by more than ±25%, the test is measuring overhead (the browser's synchronisation and timer steps), not the GPU: report it with all five readings. Nothing else in this list depends on it.
4. Leave Quality on **Automatic** for now.

## B. The camera workflow

Build a small scene and use the camera as a cinematographer would. Stay on one address (HTTPS if you have it).

1. **The scene.** Tap Import model and pick `cube.glb`. Tap Add → Fresnel spot. In the Inspector set its Position to X 2, Y 2.5, Z 3, and Rotation to X −29, Y 34 (it then points at the cube). Tap Add → Grey ball, then Add → Camera.
   - Expected: the camera appears in view, aimed at the cube, with an orange body (the active camera) and a frustum. It is listed as "Camera 1" with a camera icon.
   - Tap the camera's body in the 3D view. It is a small target on a tablet (known limitation): write down how many tries it took. Selecting it from the object list always works.
2. **Set from view.** Orbit and zoom the editor view (one finger to orbit, two to zoom and pan) until the cube, the spot's pool of light and the ball are framed as you like. Select Camera 1 and tap **Set from view**, then tap **Split**.
   - Expected: the camera view (the smaller rectangle, with a thin outline) shows the same framing as the editor view did, in the camera's 3:2 shape.
   - Known defect found by the M2 acceptance test, waiting for a decision: right after Set from view, the editor view looks out from inside the camera's own body, and a large orange shape (its lens) covers most of the editor view until you orbit away. Write down whether you see it, and whether it gets in the way.
   - Tap Undo once: the camera goes back to where it was. Tap Redo.
3. **Look through.** Tap **Editor** (the editor view alone). Select Camera 1 and tap **Look through**.
   - Expected: the layout becomes Split and Camera 1 stays the active camera (it already was; with a second camera, Look through also makes it the active one).
4. **A focus pull.** With Camera 1 selected, tap **50** (mm), set Aperture to 1.4, and make sure **Depth of field** in the toolbar is on. Drag the Focus distance slider slowly from its near end to beyond the cube, watching the camera view, then back.
   - Expected: the plane of sharp focus moves through the scene with your finger; the cube comes into focus and goes out again; the background softens as focus comes closer. Under the layout buttons a note "Rendering depth of field…" may show for a moment, the first time and after a quality change.
   - Write down: whether the note appears during the drag, how long it stays (a moment, a second, several seconds), and whether the camera view keeps up with the slider.
5. **Auto ISO in sunlight.** Tap Add → Sun. Select Camera 1 and set it back to the camera's defaults: Aperture 2.8, Shutter angle 180, ISO 800, ND 0. Tap **Auto ISO**.
   - Expected: the ISO drops to 50 and a note under the buttons says "Still N.N stops over at ISO 50. Close the aperture or add ND (ND N.N would do it)." Write the note down exactly. (Sunlight is far too bright for f/2.8 at 1/48 s; Auto only changes the ISO.)
   - Then type the ND the note names into the ND field and tap Auto ISO again. Expected: no note, and "Exposure" in the Inspector reads "+0.0 stops". The camera view is neither black nor washed out.
6. **False colour at known exposures.** Point the camera straight down at empty floor, away from the cube and its shadow: select Camera 1, set Position Y to 2 and Rotation to X −90, Y 0, Z 0, and move it (Position X and Z) to a spot where the camera view shows only floor. Set Aperture 8 and ND 6, then tap Auto ISO. Tap **False colour** in the toolbar.
   - Expected: the floor (an 18% grey card) fills the frame and shows green (Auto put the frame's average, the floor, at 18% grey). The legend under or beside the camera view lists the bands; green says "−0.17 to +0.17 stops". If a shadow falls into the frame, move the camera until it does not and tap Auto ISO again.
   - Write down the ISO Auto set. Type twice that ISO into the ISO field (one stop more): the floor turns pink (+1 stop). Four times the ISO: orange (+2 stops). Eight times: red (+3 stops: over Rec. 709 white). (Type the values: the − and + buttons step to the next third-stop mark, which after Auto's exact ISO is less than a third of a stop.) Write down the colour at each.
   - Tap False colour off. Turn Camera 1 back to look at the cube (Rotation X −20, or Set from view again).
7. **The 2.39:1 guide.** Select Camera 1 and choose Frame guide → 2.39:1. Turn on Action safe and Title safe in the toolbar.
   - Expected: two lines across the camera view mark a wide 2.39:1 frame (letterbox), centred, with two smaller rectangles inside it for action and title safe. They stay on the camera view's frame when you switch between Split and Camera, when you turn False colour on (the camera view may shrink to make room for the legend; the guides shrink with it), and when you turn the tablet.

## C. Feel, speed and memory at each quality tier

The test in part A aims for the camera view to keep up at about 25 frames a second (40 ms a frame) or better during a drag, at the chosen tier, full screen. These steps tell us whether it chose well. Use the scene from part B with the Sun deleted (the Fresnel spot alone). Select Camera 1, aim it back at the cube (Set from view after framing the cube in the editor view), set 50 mm, Aperture 1.4, ND 0, Frame guide Whole gate, and tap Auto ISO. Add a Box (Add → Box) beside the cube to drag.

1. **Split, depth of field on, each tier.** Tap Split. In the Quality menu choose High. Orbit the editor view with one finger for a few seconds, then select the Box and drag it with the move arrows. Do the same at Medium and at Low.
   - Write down for each tier: smooth, a little behind, or jerky, and roughly how many frames a second you think you see in the camera view.
2. **Split, then the camera layout, each tier: drag and pull focus.** At each tier (High, Medium, Low), first in Split and then in the Camera layout (the camera view full screen, the largest picture): drag the Box with the gizmo for a few seconds, then select Camera 1 and drag its Focus distance slider (both change the camera's picture, so every depth-of-field pass runs again).
   - Write down for each tier and layout: **smooth** (keeps up with the finger), **behind** (follows, but late), or **jerky** (jumps, or the finger gets ahead by a lot).
   - What it means: the tier the test chose (part A) should be smooth in the Camera layout.
     - If the tested tier is jerky in the Camera layout, the test's factor for that tier is too small for this GPU: the test should have chosen lower.
     - If the tier above the tested one is smooth too, the factor for that tier is too large: the test could have chosen higher.
     - If every tier is behind or jerky, report it: the target may need to change, not just the factors.
   - Report N (part A) with the tier that felt right in the Camera layout. The factor for that tier works out as 40 ms ÷ (N × the screen's megapixels at that tier). The screen's megapixels: an 11-inch iPad is 3.98 at High, 2.24 at Medium and 1.0 at Low; a 12.9-inch iPad 5.6, 3.15 and 1.4. For another tablet, write down its screen size in pixels.
3. **Pinch and drag in the editor view with the camera view visible.** In Split, inside the editor view: orbit with one finger, pinch to zoom, move two fingers together to pan. Then start the same gestures inside the camera view. Then start a one-finger drag in the editor view and carry it over the camera view.
   - Expected: in the editor view all three gestures work as in M1 and do not stutter more than without the camera view. Gestures that start in the camera view do nothing (it is a display); a drag that starts in the editor view carries on when the finger crosses into the camera view. Nothing selects or deselects by accident.
4. **Turn the tablet in Split.** Turn the tablet to portrait and back, twice, with depth of field on.
   - Expected: the views re-arrange (side by side or one above the other), both stay sharp (no blur from scaling), the guides follow the camera view's frame, and the page does not reload. Write down how long the camera view takes to come back sharp.
5. **Switch tiers ten times.** In the Camera layout, switch Quality High → Medium → Low → High … ten switches in all, looking at the picture each time.
   - Expected: nothing moves, changes size or changes brightness between tiers; only edges get softer, shadow edges blockier and the blur grainier at lower tiers. "Rendering depth of field…" may show for a moment after a switch. Mark Fail if the framing jumps, the brightness changes, or the page reloads.
6. **Memory on the largest tablet.** On your largest tablet (the 12.9-inch iPad if you have it), choose Quality High and the Camera layout. Add Fresnel spots until there are four lights with Cast shadows on, and set each one's Shadow quality to Very high. Turn the tablet to portrait and back, then tap Depth of field off and on ten times.
   - Expected: the page never reloads by itself. On a touch device the camera view keeps to at most 192 MiB (128 for the picture, 64 for depth of field) at every tier. Any reload by itself means that budget is too large for this tablet: write down when it happened.
7. Set Quality back to **Automatic**.

## D. The touch bugs fixed in M2, and two interruptions

1. **A tap right after a flick.** Select the Box. Drag its X arrow quickly and lift your finger while it is still moving (a flick), then tap **Undo** at once. Do it five times; then flick again and tap an object in the object list at once.
   - Expected: every Undo puts the box back where it was before that flick, and the list tap selects the object, every time. (Before M2 Chrome dropped such taps; the iPad was never checked.) Write down how many of the five worked on each tablet.
2. **The first drag after selecting lands under the finger.** Select the cube in the object list (not the 3D view), then at once drag its X arrow by a few centimetres with one finger. Repeat with the Box, with the ball, and with the Z arrow.
   - Expected: the arrow stays under your finger from the first moment and the object moves by as much as the finger did. Before M2 the first drag after selecting jumped by 20 cm to 90 cm. Mark Fail if the object jumps at the start of a drag.

3. **A drag the system interrupts.** Start dragging the Box's X arrow and, with the finger still on the screen, pull down a notification (or open Slide Over, or do a four-finger swipe on the iPad); come back and lift the finger. Then drag the arrow again, and orbit with one finger.
   - Expected: the box stops where the finger was, one Undo puts it back, and the next drag and orbit behave normally. If the box seems stuck, touch the 3D view once with a finger: that must end the stuck drag (once, at the last position) and the next touch must orbit normally. Write down which happened.
4. **Pencil or trackpad with a resting palm (iPad).** Rest your palm on the 3D view and drag a gizmo arrow with the Apple Pencil (or the trackpad); then the other way round.
   - Expected: the drag works in both cases.

## E. A KTX2-textured model survives reopening the scene

1. Tap Import model and pick `cube-ktx2.glb`.
   - Expected: a cube appears and it is red (its red comes only from a compressed KTX2 texture; untextured it would be white).
2. Wait until the top bar says "Saved", then reload the page. Then close the tab and open the address again.
   - Expected: both times the cube is red, not white. (Before M2 a model whose texture was decoded at start-up could come back untextured.) Mark Fail if it is white or grey.

## F. Reload keeps the camera

1. With the scene from parts B to E, wait for "Saved" and reload.
   - Expected: Camera 1 is still the active camera (orange, with the icon in the list) with the lens, focus, aperture, ISO, ND and frame guide you left; every other object is where it was. The layout comes back as Editor (the layout is not saved) and the picture is not blank. Tap Split: the camera view shows the same picture as before the reload.

## Results

Fill in one copy per tablet, or two columns as below.

| | iPad | Android tablet |
|---|---|---|
| Device model and screen size (inches; pixels if not an iPad) | | |
| OS version | | |
| Browser and version | | |
| Date | | |
| Address used for parts B to F (HTTP or HTTPS) | | |

**Part A readings**

| | iPad | Android tablet |
|---|---|---|
| A1, HTTP first start: Automatic tier | | |
| A1, HTTP first start: "Tested: N ms … → Tier (reason)" | | |
| A1, memory note shown? (should be no) | | |
| A2, HTTPS first start: Automatic tier | | |
| A2, HTTPS first start: "Tested: N ms … → Tier (reason)" | | |
| A2, memory note shown? (iPad: should be no) | | |
| A3, Re-test readings 1 to 5 (N and tier each) | | |

**Part B notes**

| | iPad | Android tablet |
|---|---|---|
| B1, taps to select the camera body | | |
| B2, lens covering the editor view after Set from view? | | |
| B4, "Rendering depth of field…": when, how long; keeps up? | | |
| B5, the Auto ISO clamp note, word for word | | |
| B6, colour at 0, +1, +2, +3 stops | | |

**Part C impressions** (smooth / behind / jerky, and rough frames a second)

| | iPad | Android tablet |
|---|---|---|
| C1, Split, High | | |
| C1, Split, Medium | | |
| C1, Split, Low | | |
| C2, Split, High: drag / focus pull | | |
| C2, Split, Medium: drag / focus pull | | |
| C2, Split, Low: drag / focus pull | | |
| C2, Camera layout, High: drag / focus pull | | |
| C2, Camera layout, Medium: drag / focus pull | | |
| C2, Camera layout, Low: drag / focus pull | | |
| C2, the tier that felt right in the Camera layout | | |
| C4, time to come back sharp after turning | | |
| C6, reloaded by itself? when? | | |

**Pass / Fail**

| Step | iPad | Android tablet | Notes |
|---|---|---|---|
| B1 | | | |
| B2 | | | |
| B3 | | | |
| B4 | | | |
| B5 | | | |
| B6 | | | |
| B7 | | | |
| C3 | | | |
| C4 | | | |
| C5 | | | |
| C6 | | | |
| D1 (how many of five Undos worked) | | | |
| D2 | | | |
| E1 | | | |
| E2 | | | |
| F1 | | | |

Anything else odd: ______________

Checked by: ______________

Send the filled-in copy (or a photo of it) with the readings to whoever is working on the next milestone; results go in the M3 plan's pre-flight notes.
