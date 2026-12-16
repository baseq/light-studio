# M3 manual check on the iPad

Run this on the owner's iPad (and, if there is one to hand, an Android tablet). The automated tests run in Chromium and emulate tablets: they cannot judge how a press-and-hold feels, whether a finger lands where the ring expects it, how Safari on iOS treats long presses, or how fast the views keep up on the device's GPU. This list covers those, the new stage screen end to end, and the published site.
You do not need to read any code. Each step says what to do, what to write down, and what the result means. This list supersedes the M2 list (`m2-tablet.md`), which drives the toolbar and panels M3 removed: do not run that one.

## Before you start

1. **Two addresses.**
   - **The development PC over Tailscale** (parts A to H, J and K): on the PC, in the project folder, run `npm run build && npm run preview -- --host`, and open `http://<the PC's Tailscale IP>:4173` on the iPad. Plain HTTP is fine for these parts.
   - **The published site** (part I): `https://baseq.github.io/light-studio/`. It is HTTPS, so adding it to the home screen and using it offline can be checked there.
2. **Files on the iPad** (Files app; AirDrop or cloud storage): `cube.glb` from `e2e/fixtures/`.
3. **How to clear the site's data** (parts A and I start empty): Settings → Apps → Safari → Advanced → Website Data, find the address, swipe it left and Delete. Close the tab.
4. Use landscape unless a step says otherwise. In each step, write down what it asks for in the results at the end, and anything odd. "Mark Fail" means the step's result is wrong, not just slow.

Words used below:
- The **top bar** floats over the scene: on the left the **scene pill** (the scene's name, which opens the scene menu, then Undo, Redo and the save status); in the middle the **stage switch** (Set · Light · Camera); on the right the **Plan / 3D** switch and **Objects** (the object list).
- The **Add button** is the round "+" at the bottom right. It opens the **ring** of the stage you are in: the same ring as a **hold** (press and keep your finger still for about half a second) on empty floor.
- A hold on an object opens its **object ring** (Move, Rotate, Aim, Scale, Duplicate, Delete, Drop to floor, Hide, Settings; Look through for a camera).
- The **drawer** is the settings panel that slides in from the right when something is selected (a sheet from the bottom on a narrow portrait screen). Its **handle** is the tab left on the screen's edge when you tuck it away.

## A. Opening the app, and old links

1. **No address options.** Clear the site's data and open the PC's address with nothing after the port.
   - Expected: the start-up loader, then the stage screen (top bar, the scene, the Add button). There is no row of toolbar buttons and no side panels. The stage switch shows **Set**.
2. **An old link.** Open the same address with `?layout=new` at the end, then with `?layout=classic`.
   - Expected: both open the same stage screen, with no error message. (Friends have links with `?layout=new` in them: they must keep working.)
3. **The scene menu.** Tap the scene pill.
   - Expected: New scene, Open…, Rename, Delete scene. There is no "Use the classic layout" (or "new layout") entry any more.

## B. Holds and rings in each stage

1. **Set.** In the Set stage, in 3D, hold a finger still on empty floor.
   - Expected: after about half a second a ring opens centred on your finger (shifted inwards if you were near an edge), and the view does not move. Items: Box, Sphere, Cylinder, Plane, Wall, Import model, Grey ball, Chrome ball, Snap.
   - Slide your finger onto **Box** and lift: a box appears on the floor where you held. Write down whether slide-and-lift worked first time.
   - Hold again, lift without moving, then tap **Sphere** on the ring that stays open: a sphere appears where you held.
   - Start a one-finger drag straight away (without holding first): the view orbits, and no ring opens however long you then keep your finger down.
   - Hold for a long time (two seconds) and lift: no text gets selected anywhere and no iOS callout (copy, look up) appears. Mark Fail if one does.
   - **Import a model.** Hold on empty floor again and pick **Import model**. The Files picker opens; pick `cube.glb` (from where you copied it).
     - Expected: the picker opens from the ring, and the cube appears in the scene where you held.
     - If the picker shows `cube.glb` greyed out (it cannot be picked), write that down with the folder it was in, and Mark Fail: the app cannot then import models on the iPad. Also write down if the picker does not open at all.
2. **Light.** Tap **Light** in the stage switch. Hold on empty floor.
   - Expected items: Sun, Moon, Fresnel spot, Monolight, Large soft box, Small LED panel, Practical bulb, Bounce board, Flag, Diffusion frame, Snap, Environment, Layout view, Lit view, Clay view.
   - Pick **Fresnel spot**. It appears over the spot you held, already aimed at the nearest object (its beam points at it), and the view switches to Lit.
3. **Camera.** Tap **Camera**. The view becomes the Camera stage's layout (the camera view large, the editor small in the bottom left corner; with no camera yet the large view says "No camera"). Tap the Add button.
   - Expected items: Camera, Editor view, Camera view, Split view, Inset view, Depth of field, False colour, Frame guides, Quality. Pick **Camera**: it is added aimed at the nearest object.
4. **The Add button.** In each stage tap the "+" button instead of holding.
   - Expected: the same ring, opening beside the button (above and to the left of it), wholly on screen, never under the drawer.
5. **Object rings.** Tap or hold on empty floor (both deselect; close the ring), then hold on the box.
   - Expected: its object ring, named "Box 1". Pick **Duplicate**: a copy appears and is selected. Tap Undo once: the copy goes.
   - Hold on the Fresnel spot: its ring has Aim (greyed out, since it is aimed already) and no Scale. Hold on the camera: it has Look through.
6. **A hold on the gizmo.** Select the box (tap it) and hold a finger still on one of its gizmo arrows.
   - Expected: a ring opens, and the box does not move while you hold. Lift and close the ring (tap outside it): Undo is not offered for a move that did not happen.

## C. The drawer

1. **Opens on selection.** Tap the box. The drawer slides in from the right with the box's settings (Name, Position as sliders with number fields, Rotation, Scale, Colour…).
   - Change the colour: the box changes at once. Tap Undo: it changes back.
2. **Tuck it away.** Swipe the drawer to the right with one finger (start on its heading, not on a slider). Then tap its handle on the right edge of the screen. Then tap the "›" tab on the drawer's left edge (Tuck settings away).
   - Expected: the swipe tucks it away and leaves the box selected (the gizmo stays); the handle brings it back; the button tucks it again. Write down whether the swipe felt natural, and whether it ever moved a slider instead.
3. **Sliders in the drawer.** Drag a Position slider slowly from end to end.
   - Expected: the box moves with your finger and stops at the scene's edge (it cannot leave the boundaries); the drawer does not scroll sideways or swipe away while you drag. One Undo puts the box back.
4. **With nothing selected.** Tap empty floor. In the Light stage, open the ring and pick **Environment**: the drawer shows the environment (sky, sun, exposure, Bounce light). In the Camera stage, tap the drawer's handle ("Camera settings"): it shows the camera the view shows.
5. **Portrait.** Turn the iPad to portrait and select the box.
   - Expected: the drawer (or, on a narrow screen, a sheet from the bottom) does not cover the top bar or the Add button, the ring still opens beside the Add button, and every button is a comfortable target.

## D. The plan

1. **Into the plan.** In the Set stage tap **Plan** (top right). Then tap **3D**, then **Plan** again.
   - Expected: an overhead view of the scene, the grid in metres, a scale bar. Objects are where they are in 3D. The choice of Plan or 3D is the same in every stage.
2. **Dragging.** Drag the box with one finger.
   - Expected: it follows your finger on the floor (in 0.1 m steps from where it started, with Snap on), with the distance to the nearest object shown while you drag. One Undo puts it back. A drag that starts on empty floor pans the plan instead.
3. **Pinch and pan.** Pinch to zoom in and out; move two fingers together to pan.
   - Expected: smooth, centred between your fingers, no jumps when a finger lifts. Write down: smooth, a little behind, or jerky.
4. **Rotate handle.** Select the box. Drag the small round handle beside it around the box.
   - Expected: the box turns about the vertical as far as your finger goes round it, in rotate steps from where it started with Snap on.
5. **Tap to place.** Tap an empty spot on the floor in the plan, then the Add button → Cylinder.
   - Expected: a cross marks the tapped spot; the cylinder is added there and the cross goes.
6. **Lights in the plan.** Each light shows where it shines: a spot as a wedge with its spread angle; a lamp with a soft box (the Large soft box is a monolight with a box fitted) as its dot with the box's face drawn as a thick line in front of it and a half disc, or, with a grid on, a wedge of the grid's angle; a bulb as a circle. A lamp with a box aimed straight down shows the box's outline round its dot. A camera shows its field of view as a wedge.

## E. The wall tool, target dots and the side view

1. **Walls.** In the Set stage open the ring and pick **Wall**. The plan comes up in wall mode.
   - Press, drag and lift: one wall. Tap at another point: the chain continues from the last corner. Double-tap to finish (or tap Done).
   - Draw a room of three walls. Expected: corners snap together and to 15° angles; a tap without dragging adds nothing; no ring opens while you draw, however slowly you press.
   - Drag a corner shared by two walls: both walls follow, one Undo. Drag a wall's middle: that wall moves alone.
   - Tap **3D**: the walls stand on the floor, 2.5 m high, casting shadows.
2. **Target dots.** In the plan, select the Fresnel spot. Its target dot shows with a dashed line from the light.
   - Drag the dot onto the cylinder: the light turns to follow it, and the distance to the target is shown while you drag. One Undo.
   - Drag the light itself: it stays aimed at the dot.
3. **The side view.** With the light still selected, the small side view (a profile along the line to the target) shows the floor, the light, the target, their heights and the tilt in degrees.
   - Drag the light up and down there: its height changes, the tilt follows. Drag the target up and down: the aim follows.
4. **Aim and focus.** Select the camera, drag its target dot onto the cylinder, and in the drawer tap **Focus on target**.
   - Expected: the focus distance becomes the distance to the cylinder; in the Camera stage the cylinder is sharp.

## F. The Camera stage

1. **Inset and Swap views.** In the Camera stage, the camera view is large and the editor (Plan or 3D, whichever is chosen) is a small window at the bottom left. Tap the **Swap views** button (top right corner of the small window), then again.
   - Expected: the two views change places and back. The small editor window is fully editable: a tap there selects, a drag there moves or orbits. The camera view never reacts to taps or drags (it is a display).
2. **Close camera view, then come back.** Tap the **×** (Close camera view) at the top right of the camera view.
   - Expected: the editor view alone. Tap **Set**, then **Camera** again: the inset layout comes back (closing was for now, not a choice). Choose **Camera view** on the ring, go to Set and back to Camera: the Camera view layout comes back (a choice on the ring is kept for the session).
   - In the **Set** stage, hold on a camera and pick **Look through**: the camera view opens beside the editor. Tap its **×**, then **Light**, then **Set** again. Expected: the editor alone; the camera view stays closed in Set until you Look through again.
3. **The camera grid.** Add a second camera (ring → Camera), then choose **Camera view** on the ring.
   - Expected: a grid of two tiles, one per camera, each with its name. Tap a tile: that camera is selected (outlined) and its settings open in the drawer. Add a third and a fourth camera: three and four tiles. The Camera item on the ring is then greyed out with "At most four cameras".
   - Orbit the editor (Inset view or Split view) and drag an object with the grid of four showing. Write down: smooth, a little behind, or jerky.
4. **Frame guides.** Pick **Frame guides** on the ring: the drawer opens on the camera's settings. Choose Frame guide → 2.39:1 and turn on Action safe, Title safe and Centre cross (under the frame guide).
   - Expected: the guides show on the camera view, and on each tile of the grid.
   - With two cameras, select the second one (tap it), then pick **Frame guides** on the ring. Expected: the camera view keeps showing the second camera, and the drawer opens on the second camera's settings.
5. **Portrait and landscape.** Turn the iPad in the Camera stage, in the inset layout and in the grid.
   - Expected: the views re-arrange and stay sharp; the inset never sits under the drawer or the top bar; the grid's tiles stay clear of the inset. The page does not reload.
   - In landscape the top bar floats over the top of the camera picture (the large camera view starts at the top of the screen). Write down whether that hides anything you need to see, or whether you would rather the picture started below the top bar.

## G. Gels, scenes and boundaries

1. **Gels.** Select the Fresnel spot. In the drawer choose Gel → Full CTB.
   - Expected: the light turns blue and dimmer (the note says "Lets through 36% of the light"); the plan's beam is tinted. Choose Red: red light. Choose a custom colour: one Undo goes back to Red.
2. **New scene presets.** Open the scene menu → New scene.
   - Expected: a dialog with Small room, Studio, Sound stage (chosen) and Outdoor, and Width, Depth and Height as sliders with number fields. Choose Small room and Create.
   - Add a box and drag it in the plan towards a wall of the boundary: it stops at the edge (the plan shows the boundary dashed, the outside tinted). Drag its Position X slider to the end: it stops there too.
3. **Rename and Delete.** Scene menu → Rename: type a name and save. Scene menu → Delete scene: read the dialog and Cancel.
   - Expected: both dialogs are fully on screen, above everything, in landscape and in portrait; the keyboard does not hide the name field or the buttons.

## H. Bounce light, boards, flags and frames

Judge these by eye: is the light where a gaffer would expect it?

1. **A bounce board.** In a scene with a box (a subject) and the Fresnel spot lighting it from one side: Light ring → **Bounce board**. In the plan, put it on the subject's shadow side, facing it (drag its target dot onto the subject).
   - Expected: with Bounce light on (Environment drawer) the shadow side gets brighter; turning Bounce light off removes that fill. White poly, Silver and Gold (Surface in the drawer) fill differently, gold warmer.
2. **A flag.** Light ring → **Flag**, between the light and part of the scene.
   - Expected: it casts a shadow and blocks the light behind it.
3. **A diffusion frame.** Light ring → **Diffusion frame**, in front of the Fresnel spot.
   - Expected: the light through it is softer and wider (in the plan, the beam reaches the frame and spreads beyond it); its shadow is soft.
4. **Speed with Bounce light on.** With walls, the board, the flag and the frame in the scene and Bounce light on: orbit in 3D, drag the light in the plan, drag the board.
   - Write down: smooth, a little behind, or jerky; and the same with Bounce light off.

## I. The published site

1. **Opens.** Open `https://baseq.github.io/light-studio/` in Safari.
   - Expected: the loader, then the stage screen, as over the PC. Do a short version of B1, C1 and D2.
2. **Add to home screen.** Share → Add to Home Screen. Open it from the home screen.
   - Expected: it opens full screen (no Safari bars), with the Light Studio icon and name.
3. **Offline.** Build a small scene in the home-screen app and wait for "Saved". Turn on Airplane mode, close the app fully (swipe it away) and open it again.
   - Expected: it opens offline with the scene as you left it, and you can keep working (add a box, wait for "Saved").
4. Turn Airplane mode off.

## J. Speed, memory and touch interruptions (carried over from the M2 list)

The M2 list's timing test, per-tier feel and memory steps were never run on a tablet. These are the same checks on the stage screen. Use the PC's address (plain HTTP) unless a step says otherwise.

1. **The start-up timing test.** Clear the site's data (Before you start, step 3), open the app, and wait two or three seconds after the scene appears without touching anything. Go to the **Camera** stage, open its ring and pick **Quality**.
   - Write down: the heading ("Quality: Auto (High)", "(Medium)" or "(Low)"), the first choice's text ("Automatic (tested: …)"), and the line "Tested: N ms per test pass → Tier", with any reason in brackets.
   - Expected: no "(the device reports 4 GB of memory or less)": Safari never reports memory. "(few frames measured)" or "(unsteady timings)" means the test was unsure; write it down.
2. **Re-test five times.** In the same sheet, tap **Re-test** five times, waiting for "Testing…" to go away each time. Write down all five readings and tiers.
   - Expected: the same tier every time, and every N within ±25% of the middle reading. If not, report all five readings.
3. **Feel at each tier.** Build a scene with `cube.glb`, a box beside it, one Fresnel spot and one camera aimed at the cube (50 mm, Aperture 1.4, then tap **Auto ISO**). Turn **Depth of field** on (Camera ring). For each tier (ring → Quality → High, Medium, Low; each choice closes the sheet):
   - in **Inset view**: drag the box in the small editor window for a few seconds, then select the camera and drag its **Focus distance** slider;
   - in **Camera view** (no editor is shown): select the camera and drag its **Focus distance** slider. Depth of field is recomputed on every change, so this is the heaviest case.
   - Write down for each tier and layout: **smooth**, **behind** or **jerky**. The tier the test chose should be smooth in Camera view. If it is jerky, the test should have chosen lower; if the tier above it is also smooth, it could have chosen higher. Report N (J1) with the tier that felt right.
4. **Switch tiers ten times.** In Camera view, switch Quality High → Medium → Low → High … ten switches in all (reopen ring → Quality for each, since a choice closes the sheet).
   - Expected: nothing moves, changes size or changes brightness; only edges get softer and the blur grainier at lower tiers. Mark Fail if the framing jumps, the brightness changes, or the page reloads.
5. **Memory.** Quality High. First with one camera in Camera view (the camera view full screen); then add cameras until there are four, so Camera view shows the grid of four (F3); this switch from one camera to the grid briefly uses the most memory. Add Fresnel spots until there are four lights with Cast shadows on, each with Shadow quality Very high. In each case turn the iPad to portrait and back, then turn Depth of field off and on ten times.
   - Expected: the page never reloads by itself. Write down when it did, if it did.
6. Set Quality back to **Automatic**.
7. **A drag the system interrupts.** In Light (3D), select the box and start dragging its X arrow; with the finger still down, pull down Notification Centre (or do a four-finger swipe), come back and lift the finger. Then drag again, and orbit.
   - Expected: the box stops where the finger was, one Undo puts it back, and the next drag and orbit behave normally. If it seems stuck, one touch on the 3D view must end it. Write down which happened.
8. **Pencil or trackpad with a resting palm.** Rest your palm on the 3D view and drag a gizmo arrow with the Apple Pencil (or the trackpad); then the other way round.
   - Expected: the drag works both ways. Write down whether a palm resting still for half a second ever opens a ring (the app relies on iPadOS rejecting the palm).

## K. Fine moves and turns

**Fine** and **Snap** are the two toggles beside the Add button, shown while something is selected (and while drawing walls, see step 5). With **Fine** on, a move or a turn follows your finger at a tenth of the usual amount. With **Snap** on, moves go in steps of the move step (0.1 m) and turns in steps of the rotate step, counted from where the drag started, not to a grid. Both start off. While you drag, a small readout above your finger shows the change ("+3 cm along X · Fine", "+4.5° · Fine"). Use the PC's address, the Set stage, and 3D unless a step says Plan. Add a camera and a box from the Add button.

For each step, besides Pass or Fail, write down how it **felt**: **fine enough** (you could place it where you wanted) or **still coarse**.

1. **A few centimetres with the arrow.** Select the camera and turn **Fine** on. Drag its X arrow slowly by about a finger's width.
   - Expected: the camera moves about a tenth as far as your finger; the readout shows a few cm along X and "Fine", and goes when you lift. One Undo puts it back.
2. **A few degrees with the ring.** Still with Fine on, open the camera's object ring and pick **Rotate**. Drag along a ring a short way round the camera.
   - Expected: the camera turns a tenth of the angle your finger swept round it (a quarter turn of your finger is about 9°); the readout shows the degrees and "Fine". One Undo.
3. **Grabbing an arrow by pressing just beside it.** Turn Fine off. Pick **Move** on the camera's ring. Press about half a finger's width beside the X arrow (not on it) and drag.
   - Expected: the arrow is grabbed and the camera moves along X; the camera stays selected and nothing behind it is selected.
   - With the **Apple Pencil**, press just beside a handle the same way. Write down whether grabbing it feels **right** or **too eager** (it grabs when you meant to press something else).
4. **Snap from 1.23 m.** Select the box. In the drawer set **Position X** to 1.23. Turn **Snap** on (Fine off) and drag the box's X arrow.
   - Expected: Position X goes 1.33, 1.43… (or 1.13, 1.03…), never 1.3 or 1.4; the readout shows "Snap". Turn Snap off again.
5. **The same in the plan.** Tap **Plan**.
   - With Fine on, drag the box: it moves a tenth as far as your finger. Drag the round rotate handle round the box: it turns a tenth of the angle swept. The readout shows each.
   - With Snap on (Fine off) and the box back at X 1.23 (drawer), drag it: X goes in 0.1 m steps from 1.23.
   - The side view's heights: in the Light stage add a **Fresnel spot** and select it in the plan; the small side view shows it and its target. With Fine on, drag the light's height handle up: it rises a tenth as far as your finger, with "along Y · Fine" in the readout. With Snap on (Fine off) and its Position Y at 1.23 (drawer), drag it: 1.33, 1.43… never 1.3 or 1.4.
   - Walls: open the ring and pick **Wall**. With Fine off, walls still snap to 15° and onto each other's ends (Snap makes no difference). The Fine and Snap bar stays beside the Add button while you draw, with nothing selected: tap **Fine** there, and a wall can be drawn at any angle (ends still join). Check that the bar covers neither the "Drawing walls" banner nor its Done button, in landscape and in portrait.
   - Each drag or turn is one Undo.
6. **A pinch that starts near the gizmo.** In 3D, select the box (Move). Put one finger just beside an arrow and a second finger elsewhere on the scene, and pinch to zoom several times.
   - Expected: the view zooms (and orbits); the box never moves. Write down whether a pinch ever became an arrow drag instead.
7. **A pause before a precise drag.** In 3D, with the box on Move, press its X arrow, keep your finger still for about half a second, then drag.
   - Write down whether its ring opened (the box goes back where it was and the drag ends) or the arrow moved. Then the same pressing just beside the arrow (step 3). The owner rules whether a press the arrow took should still become a hold.
8. **Fine toggled mid-drag by touch.** Start dragging the box's X arrow with one finger and, with the finger still down, tap **Fine** with the other hand; keep dragging.
   - Write down whether Fine turned on (the box slows to a tenth, without a jump, and the readout says "Fine") or the tap did nothing. In Chrome on Android it is expected to do nothing (see the known limitations); Safari is unmeasured.
9. **Aims stay locked (aim-lock design).** Select a box, then add a Fresnel from the Light stage's "+": it aims at the box's top. Hold on the light: **Rotate** is greyed out with "Aimed at its target: drag its target dot in the Plan, or Release aim". In the Plan, drag its target dot with Fine on; drop it on the box: its height becomes the box's top. Choose **Release aim**: "Fresnel spot 1 is no longer aimed" shows with **Undo**; tap it (the aim comes back), then Release aim again and turn the light with the gizmo.
   - Pass: nothing drops the aim except Release aim; the notice's Undo brings it back; the 3D view shows a small amber dot at the target of the selected light.
10. **Sizes in metres (size-in-metres design).** Add a box. The drawer shows **Size (m)** with Width, Depth and Height (no Scale). Type Width 1.6, Depth 0.8, Height 0.75: switch to a camera view, the table stands on the floor with its shadow under it. Hold on the box, **Scale**, drag its green (up) handle: it grows upward, its bottom stays on the floor; one Undo puts it back.
   - Pass: the sizes typed are the sizes shown; the box never floats or sinks after a size change or a Scale drag; one Undo per change.
11. **Findable tools (findable-tools design).** In a private tab (a device that has never held), start a new empty scene: a hint reads "Tap + to add a set piece · Hold on the floor or an object for more". Add a box with **+** (the hint stays until a hold or ×). With the box selected, the bar beside **+** shows **Move**, **Rotate**, **Scale**, Fine, Snap: tap **Rotate** and turn the box with its ring, no hold needed. Select an aimed light: Rotate is greyed out. Hold on the floor: the hint is gone and does not come back after a reload. In portrait, check the bar does not cover the small inset view.
   - Pass: the box turns with no hold; the hint shows once, never after the first hold or ×; nothing overlaps.
12. **Plan fit (plan-fit design).** With a box and a light in the scene, tap **Plan**: the whole set's boundary is in view, below the top bar. Pinch in close and pan away, then tap **Fit** beside the scale bar: the whole set again. Undo is not changed by Fit. Try it in portrait and with the drawer open.
   - Pass: the plan always opens on the whole set; Fit brings it back in one tap, clear of the drawer.
13. **Camera placement (camera-placement design).** Add a table (Height 0.75) and select it. In the Camera stage, add a camera with **+**, then another: Camera 1 stands a few metres from the table on your side of it, at eye height, looking at the table; Camera 2 is a second angle about 30° round, not on top of Camera 1. The camera grid shows two different shots. In the Camera stage, the small plan shows the table and cameras large enough to drag; back in the Set stage the plan shows the whole set.
   - Pass: each new camera is a readable shot of the table from a new angle; the small plan is usable.

The next four steps check the soft box fitted to a lamp (light modifiers design) on the iPad's GPU (Metal): its new shaders, its speed and its shadows. Use the PC's address. In the Light stage, set up: a box on the floor, and a **Large soft box** (a monolight with a soft box fitted; it casts shadows) aimed at it, in a camera view (Lit).

14. **The new shaders compile.** With the Large soft box added, look at the picture, then open the Light stage ring and add a **Monolight**; select it and in the drawer's Modifier group pick **Add modifier → Soft box**, and turn on **Cast shadows**.
   - Pass: both lamps light the box and the floor, and the box casts a soft shadow from each; the picture never goes black, white or blank, and the page does not reload. If you can attach Safari's Web Inspector from a Mac, write down any red shader or WebGL error in its console (none expected).
15. **Speed with boxed lamps.** With **one** boxed casting lamp, then with **four** (add three more Large soft boxes, all casting, aimed at the box), for each tier (Camera ring → Quality → High, Medium, Low): orbit the view and drag one lamp with the gizmo.
   - Write down for each count and tier: **smooth**, **behind** or **jerky**. Pass: the tier the timing test chose (J1) is smooth with one boxed lamp and at least usable with four. Set Quality back to **Automatic** afterwards.
16. **The penumbra looks right.** With one Large soft box (the others deleted), watch the box's shadow on the floor while you: drag the lamp closer to the box (Distance to subject in the drawer's soft box Position group), then farther; set the box's Width and Height larger, then smaller; then switch Shape to **Strip** and turn the Rotation.
   - Pass: the shadow is softer with the lamp closer or the box larger and harder farther away or smaller; a strip's shadow is soft along the strip and narrower (harder) across it, and turns with it; where the box touches the floor its shadow is sharp, and it softens away from the contact.
17. **A grid cuts the light.** Turn on **Honeycomb grid** at 20°, with Spill control 100%. Then try 40°, and Spill control 50%.
   - Pass: at 20° the light falls into a clearly smaller pool on the floor with darker surroundings than without the grid; at 40° the pool is wider; at Spill control 50% some light comes back outside the pool. The box's shadow is still there.

The last two steps use VoiceOver, in any stage.

18. **The plan's objects by VoiceOver (plan-object-names design).** Add a box and a light, tap **Plan**. Turn on VoiceOver (Settings → Accessibility → VoiceOver, or triple-click the top button if set up). Slide one finger slowly over the plan: on the box VoiceOver should say "Box 1, button"; on the light its name. Double-tap while it says "Box 1": the box is selected (its drawer opens) and VoiceOver stays on "Box 1". Swipe right through the plan: each object is read by name. Turn VoiceOver off; drag and pinch in the plan as usual: nothing changed.
   - Pass: touch exploration finds each object by name, a double-tap selects the one read, and plan drags work as before. If sliding the finger never finds the names (only swiping does), note it: the buttons then need another way to be found by touch.
19. **VoiceOver says what happened (old minors E1).** With VoiceOver on: delete a box from its ring (VoiceOver reads the "deleted · Undo" notice); type 999 in Position X (it reads the note under the field, once); open New scene from the scene menu and type a size past its limit (the note there is read too); select an aimed light and drag its Output slider, then let go (the reading at its target is read once, about a second later).
   - Pass: each is read once, as it happens, and nothing is read twice or long after.

## Results

| | iPad | Android tablet (if any) |
|---|---|---|
| Device model and screen size | | |
| OS version | | |
| Browser and version | | |
| Date | | |
| Address used for parts A to H, J and K | | |

**Notes**

| | iPad | Android tablet |
|---|---|---|
| B1, slide-and-lift worked first time? | | |
| B1, Import model: picker opened? `cube.glb` pickable or greyed out? cube appeared where held? | | |
| C2, swipe to tuck: natural? ever moved a slider instead? | | |
| D3, pinch and pan: smooth / behind / jerky | | |
| F3, four-camera grid while dragging: smooth / behind / jerky | | |
| H4, Bounce light on: smooth / behind / jerky | | |
| H4, Bounce light off: smooth / behind / jerky | | |
| J1, timing test heading, choice text and "Tested:" line | | |
| J2, five Re-test readings and tiers | | |
| J3, each tier in Inset view and Camera view: smooth / behind / jerky | | |
| K1, felt: fine enough / still coarse | | |
| K2, felt: fine enough / still coarse | | |
| K3, felt: fine enough / still coarse | | |
| K3, Apple Pencil: pressing just beside a handle grabs it: right / too eager | | |
| K4, felt: fine enough / still coarse | | |
| K5, felt: fine enough / still coarse | | |
| K6, a pinch near the gizmo ever became a drag? | | |
| K7, a pause on the arrow before dragging: ring opened / arrow moved (on it, and just beside it) | | |
| K8, Fine tapped mid-drag with the other hand: turned on / did nothing | | |
| K9, the aim lock: Rotate greyed with its reason, a target dropped on the box takes its top, Release aim and its Undo | | |
| K10, sizes in metres: the table rests on the floor; the Scale handle grows it upward | | |
| K11, findable tools: Rotate on the bar turns the box; the hint shows once; nothing overlaps in portrait | | |
| K12, plan fit: opens on the whole set; Fit returns to it | | |
| K13, camera placement: a readable first shot; the second camera a new angle; the small plan usable | | |
| K14, boxed lamps render (no black screen, no reload); any console shader error | | |
| K15, 1 boxed casting lamp, High / Medium / Low: smooth / behind / jerky | | |
| K15, 4 boxed casting lamps, High / Medium / Low: smooth / behind / jerky | | |
| K16, penumbra: bigger or closer softer; strip narrow across; contact sharp | | |
| K17, a grid visibly cuts the light; spill control brings some back | | |
| K18, the plan's objects by VoiceOver: found by touch and by swipe, a double-tap selects | | |
| K19, VoiceOver says what happened: a delete notice, a held value's note (in the drawer and in New scene), the reading at the target once after a drag; nothing read twice | | |

**Pass / Fail**

| Step | iPad | Android tablet | Notes |
|---|---|---|---|
| A1 | | | |
| A2 | | | |
| A3 | | | |
| B1 | | | |
| B2 | | | |
| B3 | | | |
| B4 | | | |
| B5 | | | |
| B6 | | | |
| C1 | | | |
| C2 | | | |
| C3 | | | |
| C4 | | | |
| C5 | | | |
| D1 | | | |
| D2 | | | |
| D3 | | | |
| D4 | | | |
| D5 | | | |
| D6 | | | |
| E1 | | | |
| E2 | | | |
| E3 | | | |
| E4 | | | |
| F1 | | | |
| F2 | | | |
| F3 | | | |
| F4 | | | |
| F5 | | | |
| G1 | | | |
| G2 | | | |
| G3 | | | |
| H1 | | | |
| H2 | | | |
| H3 | | | |
| I1 | | | |
| I2 | | | |
| I3 | | | |
| J1 | | | |
| J2 | | | |
| J3 | | | |
| J4 | | | |
| J5 | | | |
| J7 | | | |
| J8 | | | |
| K1 | | | |
| K2 | | | |
| K3 | | | |
| K4 | | | |
| K5 | | | |
| K6 | | | |
| K7 | | | |
| K8 | | | |
| K9 | | | |
| K10 | | | |
| K11 | | | |
| K12 | | | |
| K13 | | | |
| K14 | | | |
| K15 | | | |
| K16 | | | |
| K17 | | | |
| K18 | | | |
| K19 | | | |

Anything else odd: ______________

Checked by: ______________

Send the filled-in copy (or a photo of it) back; findings come back as fixes before M3 is merged.
