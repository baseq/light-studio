# M0 manual check on real tablets

Run this on a real iPad and a real Android tablet. Automated tests cannot judge finger and stylus feel, so this list covers it.
You do not need to read any code. Each step says what to do and what you should see.

## Before you start

1. On the computer, in the project folder, run `npm run dev -- --host`.
2. Find the computer's address on your network (it looks like `192.168.1.20`). The terminal also prints it as a "Network" line.
3. Put the tablet on the same Wi-Fi network as the computer.
4. In the tablet's browser (Safari on the iPad, Chrome on Android), open `http://<computer-address>:5173`.
   Expected: the page "Light Studio" appears with a toolbar, a 3D view, and a list of objects.

Over a plain `http://` local-network address the browser treats the page as not secure, so the app saves to its fallback storage (IndexedDB) and has no cross-tab lock. The HTTPS-only parts (OPFS storage, the one-tab-per-scene lock, installing, offline use) are therefore not exercised by this check.

Do each check in landscape unless the step says otherwise. Mark each step Pass or Fail in the table at the end, and write down anything odd.

## Checks

1. **Add each shape.** Tap Add, then Box. Repeat for Sphere, Cylinder and Plane.
   Expected: each shape appears in the 3D view and in the object list, named "Box 1", "Sphere 1", "Cylinder 1", "Plane 1".
2. **Select by tapping.** Tap an empty part of the 3D view, then tap a shape.
   Expected: tapping empty space shows "Nothing selected"; tapping a shape selects it and shows its name in the Inspector.
3. **Move with a finger.** Choose Move in the toolbar. Drag one arrow of the handle on the selected shape.
   Expected: the shape follows your finger along that arrow (snapping is off by default since the fine-transform work: smoothly, not in steps), and lets go cleanly when you lift.
4. **Move with a stylus.** Repeat step 3 with a stylus (Apple Pencil or an Android stylus).
   Expected: the same result as with a finger.
5. **Rotate.** Choose Rotate. Drag a ring of the handle with a finger, then with a stylus.
   Expected: the shape turns smoothly with your finger around it (snapping is off by default); with Snap on, in steps of 15 degrees.
6. **Scale.** Choose Scale. Drag a handle with a finger, then with a stylus.
   Expected: the shape grows or shrinks and never flips inside out.
7. **Zoom with a pinch.** Pinch two fingers apart and together over empty space in the 3D view.
   Expected: the view zooms in and out smoothly.
8. **Orbit with one finger.** Drag one finger across empty space.
   Expected: the camera circles the scene. No shape is selected or moved by this.
9. **Pan with two fingers.** Drag two fingers together across the 3D view.
   Expected: the view slides sideways.
10. **The page never scrolls or zooms by itself.** Do steps 3 to 9 again, watching the browser bar and the toolbar.
    Expected: the toolbar and the page stay still. The page does not scroll, bounce, or zoom, and the browser's own address bar does not move.
11. **Edit a number.** Select a shape, tap the Position X field in the Inspector, type `1.5` on the on-screen keyboard and confirm (Return, Go or Done).
    Expected: the keyboard appears, the shape moves to 1.5 m, and the keyboard does not hide the field you are typing in.
12. **Undo and redo.** Tap Undo, then Redo.
    Expected: the last change is taken back and then put back. Undo is greyed out when there is nothing to undo.
13. **Drawers in portrait.** Turn the tablet to portrait. Tap Hierarchy, close it, then tap Inspector, and close that.
    Expected: each panel opens over the 3D view and closes again. Every button is easy to hit with a finger.
14. **Close and reopen the tab.** Wait until the top bar says "Saved". Close the browser tab, open a new one, and go to the same address.
    Expected: your scene returns exactly as you left it.
15. **Switch apps.** Leave the browser for about a minute (use another app), then come back.
    Expected: the 3D view is still showing, and you can still select and move a shape. If the view is blank or frozen, mark Fail.

## Not checkable here

Installing to the Home Screen and using the app offline need the app served over HTTPS. A plain `http://` local-network address does not allow them, so they cannot be checked with the steps above. The automated tests cover offline use against a local build; checking the install itself needs a deployed HTTPS address, which comes later.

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

Device and browser versions: iPad ______________  Android tablet ______________

Checked by: ______________  Date: ______________
