# M3: a tablet-first layout with a floor-plan editor

Date: 2026-11-26. Status: design for approval. Extends `2026-11-11-scene-builder-design.md` (the product spec); where the two differ, this one wins for M3.

## 1. Intent and why

Light Studio is a previsualisation tool for filmmakers, used mostly on an iPad or Android tablet, also on desktop. Through M0 to M2 its screen grew as a desktop editor: a toolbar of buttons and dropdown menus across the top, panels on both sides. On the owner's real iPad (iOS 18.7) that layout failed outright (the toolbar's menus were clipped by Safari, fixed in M2) and, more generally, it asks a finger to do mouse work: small targets in a strip that scrolls sideways, a 3D gizmo for every placement.

The owner chose a new layout after comparing mock-ups (kept in `.superpowers/brainstorm/1304026-1795715155/content/`): almost no fixed controls, the work split into stages, actions offered on a ring under the finger, the selected object's settings in a drawer, and (the owner's own idea) a 2D floor-plan editor for setting up a scene, with the 3D view kept for the fine work. Setting up a set the way a crew draws it, a plan with lights and cameras aimed at their subjects, is both easier by touch and closer to how filmmakers already think.

Success: on the owner's iPad, a scene (a room with walls, a table and a chair made of boxes, a cylinder standing in for an actor, three lights and a camera) can be laid out in the plan and finished in 3D without fighting the interface, and every accuracy guarantee of M0 to M2 still holds.

## 2. Goals

- One layout on every device (owner's decision): tablet and desktop get the same screen.
- Stages: Set, Light, Camera (and Shots, hidden until M4) chosen from a small switch at the top centre.
- Rings: press and hold empty space for the current stage's add-and-tools ring; press and hold an object for its object ring.
- A settings drawer on the right that slides in when something is selected.
- A Plan view (overhead, orthographic) alongside the 3D view, editing the same scene.
- Aiming lights and cameras by a target dot dragged in the plan; height and tilt in a small side view.
- Simple walls, drawn in the plan, real in 3D.

## 3. Non-goals for M3

- Shots, 4K stills, PDF storyboard, scene bundle export (moved to M4; actors move to M5).
- Printable plan symbols (a clean lighting-plot drawing): M4, with the storyboard.
- Built-in furniture and an actor stand-in (the starter kit and human figures stay where the product spec puts them); boxes, cylinders and imported models fill that role in M3 [call].
- Editing inside the camera view: it stays display-only (owner, 2026-11-26).
- Doors, windows, curved walls, rooms as closed shapes, ceilings, wall materials beyond the default matte.
- A separate desktop layout.
- Changing any physics: lighting, exposure, optics, depth of field and false colour are unchanged.

## 4. Anti-goals (a failure even if it works)

- Anything that needs a mouse or keyboard to reach: every action reachable by touch alone, with targets of at least 44 points.
- A plan view whose positions disagree with the 3D scene by any visible amount.
- A layout that hides where you are: the current stage and the selection are always visible.
- A half-old, half-new app shipped to the owner: the old layout stays the default until the new one is complete.
- Losing a desktop user's speed: keyboard shortcuts keep working, and every ring action is also reachable without press-and-hold.

## 5. Constraints

- Everything in the product spec's sections 5 to 10 and 17 to 20 still holds (layers, on-demand rendering with zero idle frames, one undo step per gesture, storage, accuracy).
- Touch on a real iPad behaves differently from Chromium's emulation (three touch bugs and the menu clipping were found in M2). The owner does not want a WebKit test project (2026-11-26): the automated tests stay on Chromium, and iPad behaviour is checked at the owner's checkpoints on the device. When something misbehaves there, the on-device event log used for the M2 menu bug (a `?debug` overlay that sends its lines to a collector on the development PC) is the tool for finding out why, before any fix.
- Testing rule (owner's): fix rounds run only the touched specs; the complete suite once per task and before merging; the GPU, low priority, at most four browsers.
- The owner reaches the app on the iPad only through a server on the development PC, over its Tailscale IPv4 address and plain HTTP (owner: fine for now). Install to the home screen and offline use, which need HTTPS, are therefore not checked on the device in M3; `tailscale serve` is the route to HTTPS when wanted.
- Scene document changes need a version bump and migration (walls, target points).

## 6. Approaches considered

- **Plan drawn by the 3D engine from directly above, with a flat 2D overlay for handles (chosen, owner, "3").** The plan is the same scene rendered with an orthographic camera looking straight down, in a plan style (flat shading, outlines, the floor grid as paper). Handles, target dots, distance labels and the side view are DOM/SVG overlays positioned from the same projection, as the M2 frame guides are. Everything that exists in the scene appears in the plan with no per-type drawing code, and selection, picking, loading and undo are the ones already trusted.
- **Plan as a separate 2D vector drawing.** Clean symbols per object type, ideal for printing, but every type needs a symbol, models need a computed footprint, and a second picture must be kept in step. Deferred to M4 for printing only.
- **Two layouts (tablet and desktop).** Rejected by the owner: every feature twice.

## 7. The design

### 7.1 Screen

Fixed on screen, nothing else:
- top left: scene name (opens the scene menu: new, open, rename, duplicate, delete), Undo, Redo;
- top centre: the stage switch, Set · Light · Camera (Shots appears in M4);
- top right: the Plan / 3D switch, and the object-list button;
- a status line for save state and banners, as now.

Everything else is the scene, the rings, the drawer, and in the Camera stage the camera view.

### 7.2 Stages

| Stage | Opens in | Add ring (press and hold empty space) | Drawer shows first |
|---|---|---|---|
| Set | Plan | Wall, Box, Sphere, Cylinder, Plane, Import model, Grey ball, Chrome ball | Position, size, rotation, colour |
| Light | 3D | Sun, Moon, Fresnel, Soft box, LED panel, Practical, Environment, View mode (Layout / Lit / Clay) | Output, colour temperature, beam, shadows |
| Camera | 3D, split with the camera view | Camera, Editor / Camera / Split, Depth of field, False colour, Frame guides, Quality | Lens, focus, exposure, guides |

Switching stage never changes the scene or the selection; it changes the ring, the drawer's first section and the default view. The user's last Plan/3D choice per stage is remembered for the session.

### 7.3 Rings

- Press and hold (about 400 ms, a slight wobble allowed) on empty space: the stage's add ring opens centred on the finger; slide to an item and lift, or lift and tap an item. Added objects appear where the finger was (on the floor in the plan; on the floor under the finger in 3D).
- Press and hold an object: its object ring: Move, Rotate, Scale, Duplicate, Delete, To floor, Hide, Settings (opens the drawer). Lights and cameras add Aim (shows the target dot) and, for cameras, Look through. Move, Rotate and Scale choose the gizmo mode in 3D; in the plan, Move and Rotate are direct drags (see 7.5).
- A short tap selects; tapping empty space deselects.
- Desktop: right-click or a held click opens the same rings; keyboard shortcuts stay (W/E/R, Delete, Ctrl+Z, and so on); a "+" button at the bottom right opens the add ring for users who don't know about press-and-hold (also on touch).
- The ring never opens partly off screen; near an edge it shifts inwards.

### 7.4 Drawer

- Slides in from the right when something is selected; one scrolling column with all of that object's settings (today's inspector sections, reused). Swipe right (or the edge handle) to tuck it away; selecting again brings it back.
- With nothing selected, the Light stage's drawer can be opened to show the Environment settings; the Camera stage's to show the active camera.
- On a narrow portrait screen the drawer becomes a bottom sheet with the same content.

### 7.5 Plan view

- Orthographic camera looking straight down; pinch to zoom, two-finger drag to pan; a scale bar; the grid in metres.
- Objects are drawn as they are seen from above, in a flat plan style with outlines; lights and cameras with clear symbols (overlay) and their names.
- Drag an object to move it on the floor (snapping as in 3D); a rotate handle on the selected object turns it about the vertical.
- Lights and cameras have a target dot, drawn with a dashed line to it; drag the dot to aim. A camera shows its horizontal field of view as a wedge and its focus distance as an arc.
- Distances: while dragging, the distance to the nearest object and, for a light or camera, to its target are shown.
- The side view (decision H3): for a selected light or camera, a small side-on view along the line to its target shows the floor, the object, the target, their heights and the tilt in degrees; drag the object or the target up and down there.
- Walls: in the Set stage, "Wall" draws straight segments: press, drag, lift for one wall; tap to continue a chain, double-tap to finish; ends snap to other walls' ends and to 15° angles. Height (default 2.5 m) and thickness (default 0.1 m) in the drawer.
- Editing walls [call]: a wall stores its two end points; walls drawn as a chain, or whose ends were snapped together, share the corner, so dragging a corner in the plan moves both walls (one undo step). Dragging a wall's middle moves the whole wall and detaches it from its neighbours. Walls are edited in the plan and the drawer only: the 3D move handle moves them along the floor, and the rotate and scale handles are not offered for walls.

### 7.6 Aiming model

- Lights (except sun and moon, which keep their M1 sky placement) and cameras get an optional target point in the scene document. A light or camera added from a ring arrives aimed: its target is the centre of the object nearest the spot where it was added, at 1.6 m, or 3 m straight ahead at 1.6 m on an empty floor [call]. Every aimed light or camera shows its target dot in the plan; a free one shows a short direction tick instead.
- A camera's focus distance does not follow its target; the camera drawer has a "Focus on target" button that sets the focus distance to the distance from the lens to the target, along the optical axis [call]. When a target is set, the object's orientation is derived from its position and the target (no roll); dragging the object or the target keeps it aimed. Rotating the object directly in 3D clears the target (it becomes free), and Aim sets a new one in front of it. *Replaced on 2026-12-01 by `2026-12-01-aim-lock-design.md`: an aimed light or camera stays aimed until Release aim, and is not turned directly.*
- Migration: existing lights and cameras get no target (free), so existing scenes are unchanged.

### 7.7 Camera stage

- Split by default: the camera view large, the editor (Plan or 3D) in a corner window; tap the corner to swap them. Editor / Camera / Split from the ring.
- The camera view is display only (owner, 2026-11-26): no selection, rings or dragging inside it, as in M2. Editing while looking through the lens happens in the editor window, or after swapping the views.
- The camera view's overlays (frame guides, false colour legend, "Rendering depth of field…", "Blur limited") as in M2.

### 7.8 Walls in 3D

- A wall is a box of its length, thickness and height, standing on the floor, matte 70% grey by default, casting and receiving shadows, counted by metering and by the depth-of-field bound like any prop.

### 7.9 Switching over

- The new layout lives behind a setting (`?layout=new` and a toggle in the scene menu) while it is built; the old layout stays the default and keeps passing its tests.
- At the end of M3, after the owner's iPad check, the new layout becomes the only one and the old toolbar, panels and their tests are removed.

## 8. Left to the builder

- Exact press-and-hold timing and the wobble allowance (start from 400 ms and 10 px; check on the iPad).
- Ring geometry, icons and labels; the plan style's colours and line weights.
- How the plan's orthographic view shares the canvas with the 3D and camera views (one more rectangle in the M2 view layout is the expected route).
- The scene document fields for walls and targets, and the migration.
- How the drawer reuses today's inspector components.
- Whether the `?debug` on-device log becomes a permanent, opt-in developer tool (it was a throwaway in M2).

## 9. Order of work (for the plan)

1. A press-and-hold gesture primitive and the ring component.
2. The new screen frame behind the setting: stage switch, drawer (reusing the inspector), rings wired to today's actions.
   **Owner checkpoint 1 on the iPad** (press-and-hold timing, the rings, the drawer), over the dev server.
3. Plan view: orthographic rendering in the view layout, overlay, selection, dragging, rotating, snapping, distances.
   **Owner checkpoint 2 on the iPad** (dragging, pinch and pan in the plan).
4. Target points and the side view; migration.
5. Walls.
6. Camera stage layout.
7. Switch-over and removal of the old layout; acceptance on the owner's iPad.
