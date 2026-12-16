# iPad checks for an automated test platform

These are the iPad checks of `m3-tablet.md`, rewritten so a device platform (or an AI tester) can run them on a **real iPad** without knowing the app. Every test says what to start from, what to tap, and what makes it pass. Each test stands alone, except T42, which continues T41.

- **App:** `https://baseq.github.io/light-studio/` (public, no login).
- **Written for:** the build published on 2026-12-14 (commit `881718b`).
- **Tried out:** on 2026-12-16 the steps marked ✔ were run against that build in an iPad-sized WebKit window on a PC, not on an iPad. The others come from the code and the older checklist.
- **With a Mac:** `scripts/ipad-real.mjs` runs most of parts 1 and 2 on an iPad connected by USB. See [ipad-real.md](../ipad-real.md).
- **Old list:** `m3-tablet.md` still says to pick view settings such as Environment, Quality or Camera view from the ring. They are in the **Options** menu now. Where the two differ, follow this document.

| Part | Tests | Who runs it |
|---|---|---|
| 1. Must pass first | T01–T12 | Platform |
| 2. Everything else in the app | T20–T51 | Platform |
| 3. iPad system features | T60–T65 | Platform, if it can control the iPad outside Safari |
| 4. Needs a person | P1–P9 | A person holding an iPad |

## Setup

**Device.** A real iPad with Safari, iPadOS 18 or later, in **landscape** unless a test says portrait. A simulator is not enough: it has no iPad graphics chip, which is what T01–T07 are about.

**Address.** Open `https://baseq.github.io/light-studio/?e2e`. The `?e2e` turns on a test interface in the page (`window.__lightStudioE2E`) that the helper below uses. Wait until the **Add** button shows, then 3 more seconds.

**Fresh scene.** Every test starts here unless it says otherwise:
1. Tap the button whose name starts with `Scene menu:` (top left), then **New scene**, then **Create**.
2. Tap **Set** (top centre), then **3D** (top right).
3. Run the helper script below (again after every page load).

**Finding controls.** Names in **bold** are the controls' exact accessibility names (`aria-label` or text). Number fields take a typed value; press Return after it. A slider and its number field have different names: `Width (cm)` is the slider, `Width (cm) value` the field.

**Words used below**
- **Add → X**: tap **Add** (round +, bottom right), then X in the menu that opens.
- **Options → X**: tap **Options** (top bar), then X.
- **Select X**: tap **Objects**, then X in the list. Its settings open on the right.
- **Hold**: touch, keep still for 0.75 seconds, lift.
- **Drag A to B**: touch A, move to B over about half a second, lift.
- **Settled**: wait 2 seconds after the last change.

**Touching the 3D picture.** The objects are drawn in a canvas, so they cannot be found by name. The helper gives the point to touch, in page (CSS) points from the top left of the web page. If your platform taps in screen coordinates, add the height of Safari's bars. Ask for the point right before each touch: the view can move.

**Between tests** nothing needs cleaning up. To start from an empty app, run `await ls.reset()` and reload.

### Helper script

```js
window.ls = (() => {
  const h = () => window.__lightStudioE2E
  const node = (name) => h().sceneNodes().find((n) => n.name === name)
  const id = (name) => node(name).id
  const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
  const p95 = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length * 0.95)]
  const r = (n) => Math.round(n * 1000) / 1000
  const nits = (x, z) => h().luminanceAtWorld({ x, y: 0.001, z })
  let openLine = null, gaps = null, last = 0
  return {
    ready: () => !!h(),
    names: () => h().sceneNodes().map((n) => n.name),
    state: () => h().editorState(),
    pos: (name) => h().worldPositionOf(id(name)),
    size: (name) => { const b = h().nodeWorldBox(id(name)); return { w: r(b.max.x - b.min.x), h: r(b.max.y - b.min.y), d: r(b.max.z - b.min.z), bottom: r(b.min.y) } },
    target: (name) => h().nodeTarget(id(name)),
    turn: (name) => h().worldForward(id(name)),
    // Where to put the finger, in page points
    at: (name) => h().screenPointOf(id(name)),
    floor: (x, z) => h().screenPointAt({ x, y: 0, z }),
    plan: (x, z) => h().planPointAtWorld({ x, y: 0, z }),
    arrow: (name, axis) => h().gizmoHandlePoint(id(name), axis),
    axis: (name, axis) => h().screenAxisOf(id(name), axis),
    // Light on the floor
    nits,
    // Shadow edge of a subject standing at the origin, lit from -X: call edgeOpen() with the subject hidden, then edge() with it shown
    edgeOpen: () => { openLine = Array.from({ length: 66 }, (_, i) => nits(0.62, i * 0.02)); return openLine.length },
    edge: () => {
      const v = openLine.map((o, i) => nits(0.62, i * 0.02) / o), lo = Math.min(...v), hi = Math.max(...v)
      return { widthM: r(v.filter((x) => x > lo + 0.1 * (hi - lo) && x < lo + 0.9 * (hi - lo)).length * 0.02), darkest: r(lo) }
    },
    // Speed: frames() draws 30 full frames now; fpsStart()/fpsStop() watch a real drag
    frames: (n = 30) => { const t = h().timeFrames(n, false, true); return { medianMs: r(median(t)), slowMs: r(p95(t)) } },
    fpsStart: () => { gaps = []; last = 0; const tick = (t) => { if (!gaps) return; if (last) gaps.push(t - last); last = t; requestAnimationFrame(tick) }; requestAnimationFrame(tick); return true },
    fpsStop: () => { const g = gaps; gaps = null; return { frames: g.length, medianMs: r(median(g)), slowMs: r(p95(g)) } },
    // Deletes every scene, model and setting this site keeps on the device. Await it, then reload the page.
    reset: async () => {
      localStorage.clear()
      for (const [db, store] of [['light-studio', 'scenes'], ['light-studio-assets', 'assets']]) {
        await new Promise((done) => {
          const o = indexedDB.open(db)
          o.onerror = done
          o.onupgradeneeded = () => o.result.createObjectStore(store)
          o.onsuccess = () => { const t = o.result.transaction(store, 'readwrite'); t.objectStore(store).clear(); t.oncomplete = t.onerror = () => { o.result.close(); done() } }
        })
      }
      try { const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) await root.removeEntry(name, { recursive: true }) } catch {}
      return true
    },
    // Still the same page? mark() once, then marked() is true until the page reloads
    mark: () => { window.__lsMark = true; return true },
    marked: () => window.__lsMark === true && !h().contextLost(),
  }
})()
```

**On any failure**, save a screenshot, the browser console, and the result of `JSON.stringify(ls.state())`.

---

## 1. Must pass first

The soft box and its shadows (T01–T06) have never run on a real iPad. T07 is a fault already seen on a PC.

### T01 · Soft boxes draw at all ✔
*Old list: K14*
1. Run `ls.mark()`.
2. **Add → Box**.
3. Tap **Light**. **Add → Large soft box**.
4. **Add → Monolight**. In its settings tap **Add modifier**, then **Soft box**.
5. Settled. Take a screenshot.

**Pass:**
- **Cast shadows** and **Soft box on** are both ticked for Monolight 1.
- The screenshot shows a lit box and floor with a shadow: not a black, white or empty picture.
- `ls.marked()` is `true` (the page did not reload and kept its graphics).
- The console has no line containing `shader`, `WebGL` or `GL_INVALID` marked as an error.

### T02 · A grid narrows the light ✔
*Old list: K17*
1. Tap **Light**. **Add → Large soft box**. Tap **Release aim**.
2. Type **Position X** `0`, **Position Y** `2`, **Position Z** `0`, **Rotation X** `-90`, **Rotation Y** `0`. The lamp now points straight down.
3. Settled. Note `A = ls.nits(0, 0)` (below the lamp) and `B = ls.nits(0, 1.155)` (30° to the side).
4. Tick **Honeycomb grid**, tap **20°**. Settled. Note `A20`, `B20` the same way.
5. Tap **40°**. Settled. Note `A40`, `B40`.
6. Tap **20°**, type **Spill control value** `50`. Settled. Note `Bspill`.

**Pass:**

| Check | Must be | Seen on the PC |
|---|---|---|
| `B / A`, no grid | 0.4 to 0.8 | 0.61 |
| `B20 / A20` | below 0.02 | 0 |
| `B40 / A40` | above `B20 / A20` and below `B / A` | 0.10 |
| `Bspill / B` | 0.4 to 0.6 | 0.50 |

If `ls.nits` returns `null`, this iPad cannot measure light: report that as its own finding and compare screenshots instead.

### T03 · Bigger or closer light makes softer shadows ✔
*Old list: K16*

Set up:
1. **Add → Cylinder**. Type **Width** `0.6`, **Depth** `0.6`, **Height** `1.8`, **Position X** `0`, **Position Z** `0`.
2. Tap **Light**. **Add → Large soft box**. Type **Position X** `-2`, **Position Y** `1.2`, **Position Z** `0`, **Target X** `0`, **Target Y** `0.9`, **Target Z** `0`.
3. **Options → Environment**. Untick **Bounce light**.

To **measure the shadow**:
1. Tap **Objects**, **Hide Cylinder 1**, **Close objects**. Settled. Run `ls.edgeOpen()`.
2. Tap **Objects**, **Show Cylinder 1**, **Close objects**. Settled. Run `ls.edge()`. `widthM` is how wide the shadow's soft edge is, in metres.

Measure with each of these (select **Large soft box 1** before changing it):

| Name | Settings | Seen on the PC |
|---|---|---|
| small | **Width (cm) value** `60`, **Height (cm) value** `60` | 0.10 |
| big | both `180` | 0.28 |
| far | `90` × `120`, **Distance to subject value** `3` | 0.10 |
| near | the same, distance `1.5` | 0.20 |

**Pass:** `big` is more than 1.5 × `small`; `near` is more than `far`; `darkest` is below 0.8 every time (there is a shadow).

### T04 · A strip box gives a narrow shadow edge that turns with it ✔
*Old list: K16*
1. Set up as in T03. Select **Large soft box 1**, type **Distance to subject value** `2`, tap **Strip**.
2. Measure: `upright`.
3. Select the lamp, type **Rotation value** `90`. Measure: `lying`.

**Pass:** `lying` is more than 2 × `upright` (PC: 0.20 and 0.06).

### T05 · Speed with one and four soft boxes ✔
*Old list: K15*

1. **Add → Box**. Tap **Light**. **Add → Large soft box**. Run `ls.mark()`.
2. Tap **Camera**, then **Add** (adds a camera). **Options → Camera view**.
3. For each of **High**, **Medium** and **Low** (**Options → Quality**, then the choice): settled, then note `ls.frames()`.
4. Tap **Light** and add three more **Large soft box**. Repeat step 3 in **Camera view** (tap **Camera**; don't add another camera).
5. **Options → Quality → Automatic (…)**. **Options → Editor view**, tap **Light**.
6. Run `ls.fpsStart()`. Drag one finger across empty floor for 3 seconds (the view turns). Note `ls.fpsStop()`.

**Pass** at the quality the app chose itself (see T06):
- One soft box: `medianMs` at most 20.
- Four soft boxes: `medianMs` at most 50.
- While turning: `medianMs` at most 34.
- `ls.marked()` is `true`.

These limits are proposals, not measured on an iPad. Report every number, not only pass or fail. `ls.frames()` does not redraw the shadows in each frame; the turning test is the closer match to real use.

### T06 · The automatic quality test is steady ✔
*Old list: J1, J2*
1. Run `await ls.reset()`, reload, wait 5 seconds without touching anything.
2. Tap **Camera**. **Options → Quality**. Note the heading and the line starting `Tested:`.
3. Tap **Re-test** and wait until the button says **Re-test** again. Do this five times and note each `Tested:` line.

**Pass:** the heading reads `Quality: Auto (High)`, `(Medium)` or `(Low)`; all five tests choose the same one; every time is within 25% of the middle one; no line says `4 GB of memory or less`.

### T07 · Importing a model works every time ✔ (fails on the PC)
*Old list: B1*

Needs `cube.glb` in the iPad's Files app: `https://github.com/baseq/light-studio/raw/main/e2e/fixtures/cube.glb`.

1. Reload the page and wait for **Add**, then 3 seconds.
2. **Add → Import model**. Pick `cube.glb`. Wait 5 seconds.
3. Do steps 1 and 2 **ten times**.

**Pass:** all ten times a `cube` is added (`ls.names()` has one more `cube`), and `That file could not be read as a 3D model.` never shows.

**Known:** in WebKit on a PC this failed 5 times out of 11, with `Failed to load resource: blob:…` in the console. Chrome never failed (9 tries). Whether a real iPad does it is the question. Also fail the test if the file is greyed out in the picker.

### T08 · Imported textures have the right colours
1. As T07, once, with `https://github.com/baseq/light-studio/raw/main/e2e/fixtures/cube-ktx2.glb`.
2. **Add → Box** beside it for comparison, take a screenshot.
3. Do this five times.

**Pass:** the cube looks the same in all five screenshots, with no error message. Known: in WebKit on a PC the texture sometimes comes out blue.

### T09 · Work is kept after a reload ✔
1. **Add → Box**, type **Position X** `1.5`. Wait until the status next to Undo reads **Saved**.
2. Reload, run the helper.

**Pass:** `ls.names()` is `["Box 1"]` and `ls.pos('Box 1').x` is `1.5`.

### T10 · Four cameras at once don't crash the page ✔
*Old list: F3, J5*
1. Run `ls.mark()`. **Add → Box**. Tap **Light** and add four **Fresnel spot**; for each tap **Very high** under Shadow quality.
2. Tap **Camera**. Tap **Add** four times, then once more.
3. **Options → Quality → High**. **Options → Camera view**.
4. Turn the iPad to portrait and back. Then **Options → Depth of field**, ten times.
5. Note `ls.frames(10)`. Set **Options → Quality → Automatic (…)**.

**Pass:** the fifth Add shows `At most 4 cameras`; the picture has four tiles, **Select Camera 1** to **Select Camera 4**; `ls.marked()` is `true` at the end.

### T11 · A hold opens the ring, with no iOS pop-ups ✔
*Old list: B1*
1. Hold on `ls.floor(1.5, 1.5)`.
2. Tap **Box** in the menu that opens.
3. Hold on `ls.floor(-1.5, 1.5)` for **2 seconds**. Take a screenshot while the finger is down. Tap outside the menu.

**Pass:** the menu has Box, Sphere, Cylinder, Plane, Wall, Import model, Grey ball, Chrome ball; `ls.pos('Box 1')` is within 0.1 of x 1.5, z 1.5; the screenshot shows no iOS menu (Copy, Look Up, Share) and no selected text.

### T12 · Old links still work ✔
*Old list: A1, A2*

Open the address with nothing after it, then with `?layout=new`, then `?layout=classic`.

**Pass:** each time **Add**, **Objects** and **Options** show, **Set** is selected, and there is no error.

---

## 2. Everything else in the app

### Adding and selecting

**T20 · Slide and lift** ✔ *(B1)*
Touch `ls.floor(1, 1)`, keep still for 0.75 seconds, slide onto **Sphere**, lift.
**Pass:** `ls.names()` has `Sphere 1`.

**T21 · A quick drag turns the view** ✔ *(B1)*
Note `__lightStudioE2E.editorCamera().position`. Touch `ls.floor(2, 2)`, move 100 points sideways at once, keep the finger down 1 second, lift.
**Pass:** the camera position changed and no menu opened.

**T22 · The Light list** ✔ *(B2)*
**Add → Box**. Tap **Light**, then **Add**. Read the menu, then pick **Fresnel spot**.
**Pass:** the menu has Sun, Moon, Fresnel spot, Monolight, Large soft box, Small LED panel, Practical bulb, Bounce board, Flag, Diffusion frame. The lamp's settings say `Aimed at Box 1`. `ls.state().viewMode` is `lit`.

**T23 · The Options menus** ✔ *(B2, B3)*
**Pass:**
- In **Light**: Layout view, Lit view, Clay view, Environment, Snap settings.
- In **Camera**: Editor view, Camera view, Split view, Inset view, Depth of field, False colour, Frame guides, Quality.

**T24 · Hold on an object** ✔ *(B5)*
**Add → Box**. Hold on `ls.at('Box 1')`. Pick **Duplicate**. Tap **Undo**.
**Pass:** the menu has Move, Rotate, Scale, Duplicate, Delete, Drop to floor, Hide, Settings, Add here. After Duplicate `ls.names()` has `Box 1 copy`; after Undo it is gone.

**T25 · Holding an arrow moves nothing** ✔ *(B6)*
**Add → Box**. Note `ls.pos('Box 1')`. Hold on `ls.arrow('Box 1', 'X')` for 1 second.
**Pass:** a menu opens and the position is unchanged.

**T26 · Delete can be undone** ✔
**Add → Box**, tap **Delete** in its settings. Tap **Undo** in the notice.
**Pass:** the notice reads `Box 1 deleted`; after Undo the box is back.

**T27 · The first-time hint** ✔ *(K11)*
Run `await ls.reset()`, reload, run the helper. Add nothing. Read the hint. Hold on `ls.floor(-1.5, 1.5)`, then tap outside the menu. Reload.
**Pass:** the hint reads `Tap + to add a set piece · Hold on the floor or an object for more`. It goes after the hold and does not return after the reload.

### Settings panel

**T28 · Tuck away and back** ✔ *(C2)*
**Add → Box**. Tap **Tuck settings away**. Tap **Settings** (right edge). Then drag the panel's heading 260 points to the right.
**Pass:** it closes, opens and closes again. `ls.state().selectedId` is never `null`.

**T29 · Sliders stop at the set's edge** ✔ *(C3)*
**Add → Box**. Drag the **X position slider** knob fully right. Tap **Undo**.
**Pass:** **Position X** becomes `10`, then `0`. The panel did not close or scroll sideways.

**T30 · Typed values are held, and it says so** ✔
**Add → Box**. Type **Position X** `999`.
**Pass:** the field shows `10` and the note under it reads `Kept inside the set: 10 m`.

**T31 · Sizes in metres** ✔ *(K10)*
**Add → Box**. Type **Width** `1.6`, **Depth** `0.8`, **Height** `0.75`. Tap **Scale**, drag from `ls.arrow('Box 1', 'Y')` up 60 points. Tap **Undo**.
**Pass:** `ls.size('Box 1')` is w 1.6, d 0.8, h 0.75 before the drag; taller after it; back after Undo. `bottom` is `0` all three times.

### Precise moves

**T32 · Fine moves a tenth** ✔ *(K1)*
**Add → Box**. Let `p = ls.arrow('Box 1', 'X')` and `d = ls.axis('Box 1', 'x')`. Drag from `p` to `p + 60 × d`. Note the change in x, tap **Undo**. Tap **Fine** and repeat.
**Pass:** the Fine move is 8% to 12% of the normal one (PC: 0.052 and 0.525 m). One Undo takes back each.

**T33 · Snap counts from where you start** ✔ *(K4)*
**Add → Box**. Type **Position X** `1.23`. Tap **Snap**. Drag the X arrow as in T32.
**Pass:** **Position X** ends in 3 at the second decimal (1.33, 1.43 …), never 1.3 or 1.4.

**T34 · An aim stays locked until released** ✔ *(K9)*
**Add → Box**. Tap **Light**, **Add → Fresnel spot**. Hold on `ls.at('Fresnel spot 1')`. Pick **Release aim**. Tap **Undo** in the notice.
**Pass:** **Rotate** is greyed out, and the menu says `Aimed at its target: drag its target dot in the Plan, or Release aim`. The notice reads `Fresnel spot 1 is no longer aimed`. `ls.target('Fresnel spot 1')` is `null` after the release and back after Undo.

### The plan (tap **Plan**, top right)

**T35 · Drag in the plan** ✔ *(D2, K5)*
**Add → Box**, tap **Plan**. Drag from `ls.plan(0, 0)` to `ls.plan(2, 1)`. Note the position, tap **Undo**. Tap **Fine** and repeat.
**Pass:** about x 2, z 1 the first time; about x 0.2, z 0.1 with Fine (within 0.05).

**T36 · Turn in the plan** ✔ *(D4)*
**Add → Box**, tap **Plan**. Drag the **Turn Box 1** handle a quarter circle round `ls.plan(0, 0)`.
**Pass:** **Rotation Y** is 90 or -90, within 3.

**T37 · Tap to place** ✔ *(D5)*
Tap **Plan**. Tap `ls.plan(3, 2)`. **Add → Cylinder**.
**Pass:** a cross marks the spot, then goes; the cylinder is within 0.1 of x 3, z 2.

**T38 · Fit** ✔ *(K12)*
**Add → Box**, tap **Plan**. Note `__lightStudioE2E.planZoom()`. Drag from `ls.plan(4, 4)` to `ls.plan(-2, -2)`. Tap **Fit**.
**Pass:** the view moved, and Fit returns it to the first reading.

**T39 · Pinch in the plan** *(D3)*
As T38, but pinch out with two fingers instead of dragging.
**Pass:** `metresPerPixel` gets smaller, nothing in the scene moves, and **Fit** restores it.

**T40 · Draw walls** ✔ *(E1)*
**Add → Wall**. Drag `ls.plan(-3, -3)` to `ls.plan(3, -3)`, then `ls.plan(3, -3)` to `ls.plan(3, 3)`. Tap **Done**. Tap **3D**, take a screenshot.
**Pass:** `ls.names()` has `Wall 1` and `Wall 2`, joined at the corner in the screenshot.

**T41 · Aim with the target dot** ✔ *(E2)*
**Add → Box**. Tap **Light**, **Add → Fresnel spot**, type **Position X** `-3`. Tap **Set**, **Add → Cylinder**, type **Position X** `3`. Tap **Plan**, then select **Fresnel spot 1**. Drag **Target of Fresnel spot 1** to `ls.plan(3, 0)`.
**Pass:** `ls.target('Fresnel spot 1')` goes from x 0 to x 3 (within 0.1).

**T42 · Height in the side view** ✔ *(E3)*
Continue from T41. Drag **Height of Fresnel spot 1** up 25 points.
**Pass:** **Position Y** goes up from `2`.

### Camera

**T43 · Layouts** ✔ *(F1, F2)*
**Add → Box**. Tap **Camera**, then **Add**. Tap **Swap views** twice. Tap **Close camera view**. Tap **Set**, then **Camera**.
**Pass:** `ls.state().insetSwapped` is true, then false; `viewLayout` is `editor` after closing and `inset` after coming back.

**T44 · Look through** ✔ *(F2)*
Tap **Camera**, **Add**. Tap **Set**. Tap **Look through**. Tap **Close camera view**. Tap **Light**, then **Set**.
**Pass:** `ls.state().viewLayout` is `split`, then `editor` and stays `editor`.

**T45 · New cameras get different shots** ✔ *(K13)*
**Add → Box**. Tap **Camera**, **Add** twice. **Options → Camera view**. Take a screenshot.
**Pass:** Camera 1 and Camera 2 are more than 1 m apart, and the two tiles show the box from different sides.

**T46 · Focus on target** ✔ *(E4)*
**Add → Cylinder**. Tap **Camera**, **Add**. Tap **Focus on target**.
**Pass:** **Focus distance value** equals the distance between `ls.pos('Camera 1')` and `ls.target('Camera 1')`, within 0.02.

**T47 · Frame guides** ✔ *(F4)*
**Add → Box**. Tap **Camera**, **Add**. **Options → Frame guides**. Choose **Frame guide** `2.39:1`, tap **Action safe**, **Title safe**, **Centre cross**. Take a screenshot.
**Pass:** the guides are drawn over the camera picture.

**T48 · Portrait** *(C5, F5, K11)*
With a box selected, turn to portrait. Take a screenshot in **Set** and in **Camera**. Turn back.
**Pass:** nothing covers the top bar or **Add**; settings open as a sheet in the lower half; the picture is sharp; `ls.marked()` stays true (run `ls.mark()` first).

### Light and scenes

**T49 · Colour filters** ✔ *(G1)*
**Add → Box**. Tap **Light**, **Add → Fresnel spot**. Note **At target**. Choose **Gel** `Full CTB`. Take a screenshot.
**Pass:** the light is blue; the note says `Lets through 36% of the light`; At target is 34% to 38% of before (PC: 85400, then 30700 lux).

**T50 · Boards, flags and frames** ✔ (bounce and flag) *(H1–H3)*
1. Bounce: **Add → Cylinder**. Tap **Light**, **Add → Fresnel spot**, type **Position X** `-3`. **Add → Bounce board**, type **Position X** `1.5`. Settled. Note `__lightStudioE2E.bounceSources().length`. **Options → Environment**, untick **Bounce light**, read it again.
2. Flag: fresh scene. Tap **Light**, **Add → Monolight**, tap **Release aim** if it shows, type position `0, 3, 0` and **Rotation X** `-90`. Settled, note `ls.nits(0, 0)`. **Add → Flag**, release its aim too, type position `0, 1.5, 0` and **Rotation X** `-90`. Settled, read it again.
3. Frame: the same as 2 with a **Diffusion frame**. Take a screenshot before and after.

**Pass:** 1: above 0, then 0. 2: the second reading is below 10% of the first. 3: the pool of light is wider and softer.

**T51 · Scene sizes and names** ✔ *(G2, G3)*
1. **New scene**, choose **Small room**, **Create**, run the helper. **Add → Box**, tap **Plan**, drag from `ls.plan(0, 0)` to `ls.plan(5, 0)`.
2. Scene menu → **Rename**: type `iPad test` in **Scene name**, tap **Save name**. Take a screenshot while the keyboard is up.
3. Scene menu → **Delete scene**, then **Cancel**.

**Pass:** the box stops at x 3; the scene menu's name becomes `Scene menu: iPad test`; the keyboard covers neither the field nor the buttons; Cancel deletes nothing.

---

## 3. iPad system features

These need control of the iPad itself, not only the web page. Skip what your platform cannot do, and say so in the results.

| # | Do | Pass | Old list |
|---|---|---|---|
| T60 | In Safari: Share → Add to Home Screen. Open it from there. | Opens full screen, with the Light Studio icon and name | I2 |
| T61 | In the home-screen app add a box, wait for **Saved**. Airplane mode on, close the app fully, open it. Add a second box. | Opens offline with the first box; the second one also reaches **Saved** | I3 |
| T62 | Start dragging the box's X arrow. With the finger down, open Notification Centre, come back, lift. Drag again. | The box stops where the finger was; one **Undo** puts it back; the next drag works | J7 |
| T63 | Two fingers: pinch, starting one finger just beside the box's arrow. Five times. | The view zooms; `ls.pos('Box 1')` never changes | K6 |
| T64 | Drag the box's X arrow; with that finger down tap **Fine** with another; keep dragging. | Report whether Fine turned on. Either result is useful | K8 |
| T65 | Set the iPad to Dark, then Light. | The app follows each time, with all text readable | – |

## 4. Needs a person

A platform cannot judge these. They take about 15 minutes with an iPad in hand.

| # | Check | Old list |
|---|---|---|
| P1 | Do holds, slides and the swipe that tucks settings away feel natural? | B1, C2 |
| P2 | With **Fine** on, can you place things exactly where you want? | K1, K2, K5 |
| P3 | Pressing just beside an arrow: does it grab when you mean it to, and not when you don't? | K3 |
| P4 | Press an arrow, pause half a second, drag: do you get the menu, or the move? Which did you expect? | K7 |
| P5 | Apple Pencil: does it grab arrows well? Does a resting palm ever open a ring? | J8, K3 |
| P6 | Do the soft box, grid, board and diffusion look like the real thing to a photographer? | H1–H3, K16, K17 |
| P7 | Does each quality level feel smooth in **Camera view** while you pull focus? Does anything but sharpness change between levels? | J3, J4 |
| P8 | VoiceOver: slide a finger over the plan. Is each object named, and does a double-tap select it? | K18 |
| P9 | VoiceOver: delete a box; type `999` in **Position X**; drag an aimed lamp's output. Is each result read once? | K19 |

---

## Results

| Device and iPadOS version | Date | Platform | Address |
|---|---|---|---|
| | | | |

For each test: number, pass / fail / skipped, the numbers it asked for, and a screenshot for every fail. For T02–T07 and T10, always include the numbers.
