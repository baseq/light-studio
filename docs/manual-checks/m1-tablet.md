# M1 manual check on real tablets

Run this on a real iPad and a real Android tablet. Automated tests cannot judge finger and stylus feel, how fast the picture updates, or what the device's own file picker offers, so this list covers those.
You do not need to read any code. Each step says what to do and what you should see. It builds on the M0 list (`m0-tablet.md`): do that one first if you have not.

## What this checklist cannot cover

Installing the app to the Home Screen and using it offline need the app served over HTTPS. A plain `http://` local-network address does not allow them, so they cannot be checked here. The automated tests cover offline use (including the 3D model decoders and the bundled skies) against a local build; checking the install itself needs a deployed HTTPS address, which comes later. For the same reason, the one-tab-per-scene lock and OPFS storage are not exercised here: over a plain local-network address the app uses its fallback storage (step 1 checks that).

## Before you start

1. On the computer, in the project folder, run `npm run dev -- --host`. The terminal prints a "Network" line such as `http://192.168.1.20:5173`.
2. Put the tablet on the same Wi-Fi network and open that address in Safari (iPad) or Chrome (Android).
3. Put these files where the tablet's Files app (or the Android file picker) can see them: a small 3D model (`cube.glb` from `e2e/fixtures/`), and a large HDRI sky: a 4096 by 2048 `.hdr` or `.exr` with a very bright sun (a 4k image of a clear sky is ideal). AirDrop, a USB cable or cloud storage all work. If you have no 4k image, use the biggest one you have and say so in the notes for step 14.
4. Use landscape unless a step says otherwise. Mark each step Pass or Fail in the table at the end and write down anything odd.

## Checks

1. **Fallback storage over plain HTTP.** With the page open at the `http://` address, add a Box, wait until the top bar says "Saved", then close the tab, open a new one at the same address.
   Expected: no message about storage being blocked appears, the top bar says "Saved" after changes, and the Box is still there after reopening. (This is the fallback storage working where the secure storage is not available.)
2. **Opening message.** Reload the page and watch the top-right corner.
   Expected: for a moment it says "Opening your scene…", then it changes to "Saved". The toolbar and the 3D view do not jump or resize while this happens.
3. **Import a model from the device's files.** Tap Import model and pick `cube.glb` from the Files app (iPad) or the file picker (Android).
   Expected: the device's own file picker opens, the cube appears in the 3D view and in the object list as "cube", it is selected, and the Inspector says its size is "1.00 x 1.00 x 1.00 m". Cancelling the picker changes nothing.
4. **Add each light preset.** Tap Add and choose, one after another: Practical bulb, Small LED panel, Large soft box, Fresnel spot, Sun, Moon.
   Expected: each light appears in the object list under its name, the view switches to Lit the first time, and a small marker for the light shows in the 3D view. Each menu closes by itself after you choose.
5. **Menus close on a tap outside.** Open the Add menu, then tap an empty part of the 3D view. Do the same for the scene menu (the scene name at the left of the toolbar) and for the Environment panel.
   Expected: each one closes with that single tap, and the tap does not also select, deselect or press anything underneath it. A tap on a toolbar button while a menu is open only closes the menu, and a drag that starts on the 3D view while a menu is open does not turn the camera.
6. **Sliders with a finger.** Select a light. In the Inspector drag the Output slider and the Colour temperature slider slowly with one finger, from end to end.
   Expected: the picture changes continuously while your finger is still down (not only when you lift it), the number beside the slider follows, and the page does not scroll or zoom. Tap Undo once afterwards.
   Expected: one Undo returns the slider to where it was before the drag.
7. **Sliders with a stylus.** Repeat step 6 with a stylus.
   Expected: the same result as with a finger, with no jumps when the stylus touches down.
8. **Aim a light with the gizmo.** Select the Fresnel spot, choose Rotate, and drag a ring of the handle with a finger.
   Expected: the light turns and its lit patch moves across the model while you drag, in steps of 15 degrees.
9. **Shadows.** Select the Fresnel spot and make sure Cast shadows is on. Put it to one side of the cube, a little above it, and turn Cast shadows off and on.
   Expected: with it on, the cube casts a shadow on the floor that moves as you move the light; with it off, the shadow goes. Moving the light with a finger does not make the picture stutter badly.
   Then select the Sun and drag it with the move handles to one side of the cube, then to the other. The Sun has no Rotate mode and no Rotation fields: it shines from where it is placed toward the centre of the grid, and its Elevation and Azimuth sliders move it around that centre.
   Expected: the cube's shadow always falls on the side away from the Sun, and follows it while you drag.
10. **Choose and rotate an environment.** Tap Environment, choose "Overcast sky" and set the illuminance to 2000 lux. Drag the Rotation slider. Switch the source to "Sunny sky", then back to None.
    Expected: the scene is lit by the sky and the sky shows as the background (try "Show background" off and on); rotating the sky moves the bright part of it around the model; "None" removes it. The panel stays inside the screen and scrolls if it is taller than the screen.
11. **Auto exposure.** With the sky on, tap Auto. Then orbit a little and tap Auto again.
    Expected: the Exposure value changes once per tap, the picture ends up neither black nor washed out (about mid-grey on average), and Auto does not change anything by itself while you orbit. In Layout view the Auto button is greyed out with a hint to switch to Lit.
12. **Clay.** Tap Clay on, look at the model, tap it off.
    Expected: with Clay on every surface is plain matte grey and light and shadow still show; off brings back the model's own colours and textures.
13. **Reference balls.** Tap Add, then Chrome ball, then Add and Grey ball. Each appears resting on the floor where you are looking. Move one next to the cube.
    Expected: the chrome ball shows a mirror image of the sky and lights; the grey ball is a flat mid-grey that shows the light direction and colour. Both appear in the object list.
14. **A large HDRI.** Tap Environment, then Import…, and pick the large 4k HDRI from the Files app or file picker.
    Expected: "Processing image…" appears in the Environment panel straight away, before the page stops responding; the picture may freeze for a couple of seconds on a very bright image; then the message goes and the new sky is chosen. A file that is not an image shows a clear message instead. Note how long the freeze lasted.
15. **Reload.** Wait until the top bar says "Saved" (over plain HTTP wait a few seconds after your last change), then reload the page.
    Expected: the model, every light with its values, the sky and its illuminance, the exposure and the balls all come back; the view opens in Lit; the picture is not blank. Undo is greyed out (history is not saved).
16. **Frame-rate impression.** Build a busy scene: three Fresnel spots, each with Cast shadows on, and five models (import the cube five times, or duplicate it). Orbit with one finger, then drag a light with the gizmo.
    Expected: this one is a judgement, not a pass mark. Write down how it felt: smooth, a little stuttery, or slow, and roughly how many frames per second you think you see. Mark Fail only if it is so slow that orbiting is hard to control or the browser warns or reloads the page.
17. **The page never scrolls or zooms by itself.** Repeat steps 6 to 8 while watching the browser bar and the toolbar.
    Expected: the toolbar and the page stay still; nothing scrolls, bounces or zooms; the Environment panel opens and closes without moving the 3D view.
18. **Switch apps.** Leave the browser for about a minute, then come back.
    Expected: the 3D view is still showing with the sky and lights, and you can still select and move a light. If the view is blank, or says "Graphics paused" and does not come back, mark Fail.

## Results

| Step | iPad (Pass / Fail) | Android tablet (Pass / Fail) | Notes |
| ---- | ------------------ | ---------------------------- | ----- |
| 1  |  |  |  |
| 2  |  |  |  |
| 3  |  |  |  |
| 4  |  |  |  |
| 5  |  |  |  |
| 6  |  |  |  |
| 7  |  |  |  |
| 8  |  |  |  |
| 9  |  |  |  |
| 10 |  |  |  |
| 11 |  |  |  |
| 12 |  |  |  |
| 13 |  |  |  |
| 14 |  |  |  |
| 15 |  |  |  |
| 16 |  |  |  |
| 17 |  |  |  |
| 18 |  |  |  |

Frame-rate impression (step 16): iPad ______________  Android tablet ______________

Time the large HDRI blocked the page (step 14): iPad ______________  Android tablet ______________

Device and browser versions: iPad ______________  Android tablet ______________

Checked by: ______________  Date: ______________
