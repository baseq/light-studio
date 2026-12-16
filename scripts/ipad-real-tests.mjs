// The tests scripts/ipad-real.mjs runs, with the numbers and limits of docs/manual-checks/ipad-automated-checks.md. Each gets `t`: the finger
// (tap, touch, hold, drag, fingers), `js` (an expression in the page, where `ls`, `ui` and the app's test interface are), `check` and `note`.
// A test starts on a new empty scene in the Set stage, in 3D; one that is `emptied` starts with everything the site stored deleted.

const near = (a, b, by) => Math.abs(a - b) <= by
const hasAll = (names, wanted) => wanted.every((w) => names.includes(w))
const q = JSON.stringify
/** A place where a touch only closes an open menu. */
const ASIDE = { x: 300, y: 130 }

// ---- Steps the tests share ----

const button = (t, name) => t.tap('button', name)
const stage = (t, name) => t.tap('radio', name)
const field = (t, name) => t.js(`ui.value('field', ${q(name)})`)
async function type(t, values) {
  for (const [name, v] of Object.entries(values)) {
    await t.js(`ui.type(${q(name)}, ${q(v)})`)
    await t.wait(300)
  }
}
async function plan(t) {
  await t.tap('radio', 'Plan')
  await t.wait(900)
}
async function add(t, name) {
  await button(t, 'Add')
  if (name) await t.tap('menuitem', name)
  await t.wait(700)
}
async function option(t, name) {
  await button(t, 'Options')
  await t.tap('menuitem', name)
  await t.wait(400)
}
async function tick(t, name, on = true) {
  if ((await t.js(`ui.checked('checkbox', ${q(name)})`)) !== on) await t.tap('checkbox', name)
}
async function select(t, name) {
  await button(t, 'Objects')
  await t.tap('treeitem', name)
  await t.wait(500)
}
async function quality(t, name) {
  await option(t, 'Quality')
  await t.tap('radio', name)
  await t.wait(600)
}
/** Waits until the picture has stopped redrawing (at most 12 s). */
async function settled(t) {
  for (let i = 0, before = -1; i < 30; i++) {
    const now = await t.js('__lightStudioE2E.frameCount()')
    if (now === before) return
    before = now
    await t.wait(400)
  }
}
/** The floor's light under a lamp facing down 2 m up, and 30° to its side. */
async function light(t) {
  await settled(t)
  const [below, side] = await t.js('[ls.nits(0, 0), ls.nits(0, 1.155)]')
  if (below === null) throw new Error('This iPad cannot measure light (no float render targets)')
  return { side, ratio: side / below }
}
/** The selected lamp or board straight above the middle of the floor, facing down. */
async function faceDown(t, height) {
  if (await t.js("ui.has('button', 'Release aim')")) await button(t, 'Release aim')
  await type(t, { 'Position X': 0, 'Position Y': height, 'Position Z': 0, 'Rotation Y': 0, 'Rotation Z': 0, 'Rotation X': -90 })
}
/** A cylinder 60 cm wide and 1.8 m tall at the middle, lit from the left by a soft box 2 m away, with no bounce light. */
async function shadowScene(t) {
  await add(t, 'Cylinder')
  await type(t, { Width: 0.6, Depth: 0.6, Height: 1.8, 'Position X': 0, 'Position Z': 0 })
  await stage(t, 'Light')
  await add(t, 'Large soft box')
  await type(t, { 'Position X': -2, 'Position Y': 1.2, 'Position Z': 0, 'Target X': 0, 'Target Y': 0.9, 'Target Z': 0 })
  await option(t, 'Environment')
  await tick(t, 'Bounce light', false)
}
/** The shadow's soft edge: its width in metres, and how dark the shadow gets. */
async function shadow(t) {
  const inList = async (name) => {
    await button(t, 'Objects')
    await button(t, name)
    await button(t, 'Close objects')
    await settled(t)
  }
  await inList('Hide Cylinder 1')
  await t.js('ls.edgeOpen()')
  await inList('Show Cylinder 1')
  return t.js('ls.edge()')
}
async function importFile(t, file) {
  const before = (await t.js('ls.names()')).length
  await t.js(`ui.importModel(${q(file)}, ${q(t.fixture(file))})`)
  for (let i = 0; i < 24; i++) {
    await t.wait(500)
    if ((await t.js('ls.names()')).length > before) return 'ok'
    if (await t.js("ui.says('could not be read')")) return 'could not be read'
  }
  return 'nothing happened in 12 s'
}
/** Drags the X arrow of Box 1 by 60 points along its axis; how far the box went, in metres. */
async function pullX(t) {
  const [p, d, before] = await t.js("[ls.arrow('Box 1', 'X'), ls.axis('Box 1', 'x'), ls.pos('Box 1').x]")
  await t.drag(p, { x: p.x + 60 * d.x, y: p.y + 60 * d.y })
  return (await t.js("ls.pos('Box 1').x")) - before
}
/** Changes the plan's view, then expects Fit to restore it. */
async function fitAfter(t, what, change, changed) {
  const zoom = () => t.js('__lightStudioE2E.planZoom()')
  const a = await zoom()
  await change()
  const b = await zoom()
  t.check(what, changed(a, b), [a, b])
  await button(t, 'Fit')
  await t.wait(600)
  const c = await zoom()
  t.check('Fit brings the whole set back', near(a.centre.x, c.centre.x, 0.05) && near(a.metresPerPixel, c.metresPerPixel, a.metresPerPixel * 0.02), c)
}

// ---- The tests ----

const test = (id, name, steps, { emptied = false, fingers = 1 } = {}) => ({ id, name, steps, emptied, fingers })

export const TESTS = [
  test('T01', 'Soft boxes draw at all', async (t) => {
    await t.js('ls.mark()')
    await add(t, 'Box')
    await stage(t, 'Light')
    await add(t, 'Large soft box')
    await add(t, 'Monolight')
    await button(t, 'Add modifier')
    await button(t, 'Soft box')
    await settled(t)
    t.check('Cast shadows is ticked', await t.js("ui.checked('checkbox', 'Cast shadows')"))
    t.check('The soft box is fitted and on', await t.js("ui.checked('checkbox', 'Soft box on')"))
    const colours = await t.js('ui.colours()')
    t.check('The picture is not blank (over 20 colours)', colours > 20, colours)
    t.check('The page did not reload', await t.js('ls.marked()'))
  }),
  test('T02', 'A grid narrows the light', async (t) => {
    await stage(t, 'Light')
    await add(t, 'Large soft box')
    await faceDown(t, 2)
    const plain = await light(t)
    await tick(t, 'Honeycomb grid')
    await button(t, '20°')
    const g20 = await light(t)
    await button(t, '40°')
    const g40 = await light(t)
    await button(t, '20°')
    await type(t, { 'Spill control value': 50 })
    const spill = (await light(t)).side / plain.side
    t.check('Without a grid, the side gets 0.4 to 0.8 of the middle', plain.ratio > 0.4 && plain.ratio < 0.8, plain.ratio.toFixed(3))
    t.check('A 20° grid leaves under 0.02', g20.ratio < 0.02, g20.ratio.toFixed(3))
    t.check('A 40° grid lies between the two', g40.ratio > g20.ratio && g40.ratio < plain.ratio, g40.ratio.toFixed(3))
    t.check('Half spill brings back 0.4 to 0.6 of the side light', spill > 0.4 && spill < 0.6, spill.toFixed(3))
  }),
  test('T03', 'Bigger or closer light makes softer shadows', async (t) => {
    await shadowScene(t)
    const measure = async (width, height, distance) => {
      await select(t, 'Large soft box 1')
      await type(t, { 'Width (cm) value': width, 'Height (cm) value': height, ...(distance && { 'Distance to subject value': distance }) })
      return shadow(t)
    }
    const small = await measure(60, 60)
    const big = await measure(180, 180)
    const far = await measure(90, 120, 3)
    const close = await measure(90, 120, 1.5)
    t.check('A 180 cm box is over 1.5 times as soft as a 60 cm one', big.widthM > 1.5 * small.widthM, `${big.widthM} m and ${small.widthM} m`)
    t.check('Softer from 1.5 m than from 3 m', close.widthM > far.widthM, `${close.widthM} m and ${far.widthM} m`)
    const darkest = [small, big, far, close].map((e) => e.darkest)
    t.check('There is a shadow every time (below 0.8)', darkest.every((d) => d < 0.8), darkest)
  }),
  test('T04', 'A strip box gives a narrow shadow edge that turns with it', async (t) => {
    await shadowScene(t)
    await select(t, 'Large soft box 1')
    await button(t, 'Strip')
    const upright = await shadow(t)
    await select(t, 'Large soft box 1')
    await type(t, { 'Rotation value': 90 })
    const lying = await shadow(t)
    t.check('Lying down it is over twice as soft as upright', lying.widthM > 2 * upright.widthM, `${lying.widthM} m and ${upright.widthM} m`)
  }),
  test('T05', 'Speed with one and four soft boxes', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Light')
    await add(t, 'Large soft box')
    await t.js('ls.mark()')
    await stage(t, 'Camera')
    await add(t)
    await option(t, 'Camera view')
    const chosen = (await t.js('__lightStudioE2E.quality()')).tier
    const atEveryLevel = async (boxes) => {
      const times = {}
      for (const level of ['High', 'Medium', 'Low']) {
        await quality(t, level)
        await settled(t)
        times[level.toLowerCase()] = await t.js('ls.frames()')
        t.note(`${boxes}, ${level}`, times[level.toLowerCase()])
      }
      return times[chosen].medianMs
    }
    const one = await atEveryLevel('1 soft box')
    await stage(t, 'Light')
    for (let i = 0; i < 3; i++) await add(t, 'Large soft box')
    await stage(t, 'Camera')
    await option(t, 'Camera view')
    const four = await atEveryLevel('4 soft boxes')
    await quality(t, '^Automatic')
    await option(t, 'Editor view')
    await stage(t, 'Light')
    await t.js('ls.fpsStart()')
    const p = await t.js('ls.floor(3, 3)')
    await t.drag(p, { x: p.x - 220, y: p.y }, 60, 50)
    const turning = await t.js('ls.fpsStop()')
    t.note('Turning the view', turning)
    t.check(`One soft box at ${chosen}: at most 20 ms a frame`, one <= 20, `${one} ms`)
    t.check(`Four soft boxes at ${chosen}: at most 50 ms a frame`, four <= 50, `${four} ms`)
    t.check('Turning the view with four: at most 34 ms a frame', turning.medianMs <= 34, `${turning.medianMs} ms`)
    t.check('The page did not reload', await t.js('ls.marked()'))
  }),
  test(
    'T06',
    'The automatic quality test is steady',
    async (t) => {
      await t.wait(2000)
      await stage(t, 'Camera')
      await option(t, 'Quality')
      const read = (what) => t.js(`document.querySelector('[aria-label="Quality settings"] ${what}').innerText.trim()`)
      const heading = await read('h2')
      t.note('At the start', `${heading}; ${await read('[role=status]')}`)
      const lines = []
      for (let i = 0; i < 5; i++) {
        await button(t, 'Re-test')
        for (let n = 0; n < 120 && !(await t.js("ui.has('button', 'Re-test')")); n++) await t.wait(500)
        lines.push(await read('[role=status]'))
      }
      t.note('Five tests', lines)
      const ms = lines.map((l) => Number(l.match(/([\d.]+) ms/)?.[1]))
      const middle = [...ms].sort((a, b) => a - b)[2]
      t.check('The heading names a level', /^Quality: Auto \((High|Medium|Low)\)$/.test(heading), heading)
      t.check('All five choose the same level', new Set(lines.map((l) => l.match(/→ (\w+)/)?.[1])).size === 1)
      t.check('Every time is within 25% of the middle one', ms.every((m) => near(m, middle, middle * 0.25)), ms)
      t.check('It does not claim low memory', !lines.some((l) => l.includes('4 GB')))
    },
    { emptied: true },
  ),
  test('T07', 'Importing a model works every time', async (t) => {
    const results = []
    for (let i = 0; i < 10; i++) {
      await t.reload()
      results.push(await importFile(t, 'cube.glb'))
    }
    const good = results.filter((r) => r === 'ok').length
    t.check('Ten imports of ten', good === 10, `${good} of 10 (${results.join(', ')})`)
    t.note('About this test', "the script hands over the file without the iPad's file picker, in Safari's automation window, which may store files differently. If it fails, try it by hand in normal Safari too.")
  }),
  test('T08', 'Imported textures have the right colours', async (t) => {
    const results = []
    for (let i = 1; i <= 5; i++) {
      await t.newScene()
      await t.reload()
      results.push(await importFile(t, 'cube-ktx2.glb'))
      await settled(t)
      await t.shot(i)
    }
    t.check('Five imports of five', results.every((r) => r === 'ok'), results)
    t.note('Look at', 'T08-1.png to T08-5.png: the cube must have the same colours in all five (a known fault turns it blue). The script cannot judge this.')
  }),
  test('T09', 'Work is kept after a reload', async (t) => {
    await add(t, 'Box')
    await type(t, { 'Position X': 1.5 })
    await t.wait(1000)
    for (let i = 0; i < 30 && !(await t.js("ui.names('output').includes('Saved')")); i++) await t.wait(500)
    await t.reload()
    const names = await t.js('ls.names()')
    t.check('The box is back', names.length === 1 && names[0] === 'Box 1', names)
    const x = await t.js("ls.pos('Box 1').x")
    t.check('At 1.5', near(x, 1.5, 0.001), x)
  }),
  test('T10', "Four cameras at once don't crash the page", async (t) => {
    await t.js('ls.mark()')
    await add(t, 'Box')
    await stage(t, 'Light')
    for (let i = 0; i < 4; i++) {
      await add(t, 'Fresnel spot')
      await button(t, 'Very high')
    }
    await stage(t, 'Camera')
    for (let i = 0; i < 5; i++) await add(t)
    const said = await t.js('ui.notice()')
    t.check('A fifth camera is refused', said.includes('At most 4 cameras'), said)
    await quality(t, 'High')
    await option(t, 'Camera view')
    for (let i = 0; i < 10; i++) await option(t, 'Depth of field')
    const tiles = await t.js("ui.count('button', '^Select Camera')")
    t.check('Four camera pictures', tiles === 4, tiles)
    t.note('Speed', await t.js('ls.frames(10)'))
    t.note('Memory', await t.js('__lightStudioE2E.cameraViewMemory()'))
    t.check('The page did not reload', await t.js('ls.marked()'))
    await quality(t, '^Automatic')
  }),
  test('T11', 'A hold opens the ring', async (t) => {
    await t.hold(await t.js('ls.floor(1.5, 1.5)'))
    const names = await t.js("ui.names('menuitem')")
    t.check('The menu has every item', hasAll(names, ['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball']), names)
    await t.tap('menuitem', 'Box')
    await t.wait(500)
    const p = await t.js("ls.pos('Box 1')")
    t.check('The box stands where the finger was', near(p.x, 1.5, 0.1) && near(p.z, 1.5, 0.1), p)
    await t.hold(await t.js('ls.floor(-1.5, 1.5)'), 2000)
    t.check('A long hold selects no text', (await t.js('String(getSelection())')) === '')
  }),
  test('T12', 'Old links still work', async (t) => {
    for (const query of ['', '?layout=new', '?layout=classic']) {
      await t.load(query)
      t.check(`${query || 'No options'}: the app opens in Set`, await t.js("['Add', 'Objects', 'Options'].every((n) => ui.has('button', n)) && ui.checked('radio', 'Set')"))
    }
    await t.load()
  }),
  test('T20', 'Slide and lift', async (t) => {
    // The ring opens the same way each time for the same place: where the item will be is read from a first hold.
    const p = await t.js('ls.floor(1, 1)')
    await t.hold(p)
    const to = await t.js("ui.spot('menuitem', 'Sphere')")
    await t.touch(ASIDE)
    await t.fingers([{ p }, { still: 800 }, ...t.along(p, to, 10), { still: 100 }])
    const names = await t.js('ls.names()')
    t.check('A sphere is added', names.includes('Sphere 1'), names)
  }),
  test('T21', 'A quick drag turns the view', async (t) => {
    const pose = () => t.js('JSON.stringify(__lightStudioE2E.editorCamera().position)')
    const before = await pose()
    const p = await t.js('ls.floor(2, 2)')
    await t.fingers([{ p }, ...t.along(p, { x: p.x + 100, y: p.y }, 8, 20), { still: 1000 }])
    t.check('The view turned', before !== (await pose()))
    t.check('No menu opened', !(await t.js("ui.has('menu')")))
  }),
  test('T22', 'The Light list', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Light')
    await button(t, 'Add')
    const names = await t.js("ui.names('menuitem')")
    t.check('Every light is there', hasAll(names, ['Sun', 'Moon', 'Fresnel spot', 'Monolight', 'Large soft box', 'Small LED panel', 'Practical bulb', 'Bounce board', 'Flag', 'Diffusion frame']), names)
    await t.tap('menuitem', 'Fresnel spot')
    await t.wait(700)
    t.check('The lamp is aimed at the box', (await t.js('ui.settings()')).includes('Aimed at Box 1'))
    t.check('The view is lit', (await t.js('ls.state()')).viewMode === 'lit')
  }),
  test('T23', 'The Options menus', async (t) => {
    const menus = {
      Light: ['Layout view', 'Lit view', 'Clay view', 'Environment', 'Snap settings'],
      Camera: ['Editor view', 'Camera view', 'Split view', 'Inset view', 'Depth of field', 'False colour', 'Frame guides', 'Quality'],
    }
    for (const [name, items] of Object.entries(menus)) {
      await stage(t, name)
      await button(t, 'Options')
      const names = await t.js("ui.names('menuitem')")
      t.check(`${name} has every option`, hasAll(names, items), names)
      await t.touch(ASIDE)
    }
  }),
  test('T24', 'Hold on an object', async (t) => {
    await add(t, 'Box')
    await t.hold(await t.js("ls.at('Box 1')"))
    const names = await t.js("ui.names('menuitem')")
    t.check('The menu has every item', hasAll(names, ['Move', 'Rotate', 'Scale', 'Duplicate', 'Delete', 'Drop to floor', 'Hide', 'Settings', 'Add here']), names)
    await t.tap('menuitem', 'Duplicate')
    await t.wait(500)
    t.check('Duplicate adds a copy', (await t.js('ls.names()')).includes('Box 1 copy'))
    await button(t, 'Undo')
    t.check('Undo takes it back', (await t.js('ls.names()')).length === 1)
  }),
  test('T25', 'Holding an arrow moves nothing', async (t) => {
    await add(t, 'Box')
    const before = await t.js("ls.pos('Box 1')")
    await t.hold(await t.js("ls.arrow('Box 1', 'X')"), 1000)
    t.check('A menu opens', await t.js("ui.has('menu')"))
    const after = await t.js("ls.pos('Box 1')")
    t.check('The box did not move', q(before) === q(after), after)
  }),
  test('T26', 'Delete can be undone', async (t) => {
    await add(t, 'Box')
    await button(t, 'Delete')
    const said = await t.js('ui.notice()')
    t.check('The notice says so', said.includes('Box 1 deleted'), said)
    await button(t, '^Undo: ')
    t.check('Undo brings the box back', (await t.js('ls.names()')).includes('Box 1'))
  }),
  test(
    'T27',
    'The first-time hint',
    async (t) => {
      const hint = () => t.js("ui.says('Tap + to add a set piece · Hold on the floor or an object for more')")
      t.check('It shows on an empty scene', await hint())
      await t.hold(await t.js('ls.floor(-1.5, 1.5)'))
      await t.touch(ASIDE)
      t.check('It goes after a hold', !(await hint()))
      await t.reload()
      t.check('It does not come back', !(await hint()))
    },
    { emptied: true },
  ),
  test('T28', 'Tuck settings away and back', async (t) => {
    await add(t, 'Box')
    const open = () => t.js("!!document.querySelector('aside[aria-label=Settings]')")
    await button(t, 'Tuck settings away')
    await t.wait(400)
    t.check('The button closes it', !(await open()))
    await button(t, 'Settings')
    await t.wait(400)
    t.check('The handle opens it', await open())
    const h = await t.js("(() => { const r = document.querySelector('[data-testid=drawer-header]').getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 } })()")
    await t.drag(h, { x: h.x + 260, y: h.y })
    await t.wait(400)
    t.check('A swipe closes it', !(await open()))
    t.check('The box stays selected', (await t.js('ls.state()')).selectedId !== null)
  }),
  test('T29', "Sliders stop at the set's edge", async (t) => {
    await add(t, 'Box')
    const s = await t.js("ui.spot('slider', 'X position slider')")
    await t.drag(s, { x: s.right - 3, y: s.y })
    const x = await field(t, 'Position X')
    t.check('The box stops at 10', x === '10', x)
    await button(t, 'Undo')
    const back = await field(t, 'Position X')
    t.check('One Undo puts it back', back === '0', back)
  }),
  test('T30', 'Typed values are held, and it says so', async (t) => {
    await add(t, 'Box')
    await type(t, { 'Position X': 999 })
    const x = await field(t, 'Position X')
    t.check('It is held at 10', x === '10', x)
    t.check('The note says why', (await t.js('ui.settings()')).includes('Kept inside the set: 10 m'))
  }),
  test('T31', 'Sizes in metres', async (t) => {
    await add(t, 'Box')
    await type(t, { Width: 1.6, Depth: 0.8, Height: 0.75 })
    const size = () => t.js("ls.size('Box 1')")
    const a = await size()
    t.check('The size typed is the size drawn', near(a.w, 1.6, 0.002) && near(a.d, 0.8, 0.002) && near(a.h, 0.75, 0.002), a)
    await button(t, 'Scale')
    const p = await t.js("ls.arrow('Box 1', 'Y')")
    await t.drag(p, { x: p.x, y: p.y - 60 })
    const b = await size()
    t.check('The handle makes it taller', b.h > a.h + 0.05, b.h)
    await button(t, 'Undo')
    const c = await size()
    t.check('Undo restores it', near(c.h, a.h, 0.002), c.h)
    t.check('It never leaves the floor', [a, b, c].every((s) => near(s.bottom, 0, 0.002)), [a.bottom, b.bottom, c.bottom])
  }),
  test('T32', 'Fine moves a tenth', async (t) => {
    await add(t, 'Box')
    const normal = await pullX(t)
    await button(t, 'Undo')
    await button(t, 'Fine')
    const fine = await pullX(t)
    await button(t, 'Undo')
    await button(t, 'Fine')
    t.check('A normal drag moves it', Math.abs(normal) > 0.1, `${normal.toFixed(3)} m`)
    t.check('Fine is 8% to 12% of it', fine / normal > 0.08 && fine / normal < 0.12, `${fine.toFixed(3)} m`)
    t.check('Undo takes back each', near(await t.js("ls.pos('Box 1').x"), 0, 0.001))
  }),
  test('T33', 'Snap counts from where you start', async (t) => {
    await add(t, 'Box')
    await type(t, { 'Position X': 1.23 })
    await button(t, 'Snap')
    await pullX(t)
    const x = await field(t, 'Position X')
    await button(t, 'Snap')
    t.check('It moves in whole steps from 1.23', x !== '1.23' && /^\d\.\d3$/.test(x), x)
  }),
  test('T34', 'An aim stays locked until released', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Light')
    await add(t, 'Fresnel spot')
    const target = () => t.js("ls.target('Fresnel spot 1')")
    t.check('Rotate is greyed out', await t.js("ui.disabled('button', 'Rotate')"))
    await t.hold(await t.js("ls.at('Fresnel spot 1')"))
    const menu = await t.js("ui.text('menu', 'Fresnel spot 1')")
    t.check('The menu says why', menu.includes('Aimed at its target: drag its target dot in the Plan, or Release aim'), menu)
    await t.tap('menuitem', 'Release aim')
    await t.wait(400)
    const said = await t.js('ui.notice()')
    t.check('The notice says it is released', said.includes('Fresnel spot 1 is no longer aimed'), said)
    t.check('It has no target', (await target()) === null)
    await button(t, '^Undo: ')
    t.check('Undo brings the aim back', (await target()) !== null)
  }),
  test('T35', 'Drag in the plan', async (t) => {
    await add(t, 'Box')
    await plan(t)
    const move = async () => {
      await t.drag(await t.js('ls.plan(0, 0)'), await t.js('ls.plan(2, 1)'))
      return t.js("ls.pos('Box 1')")
    }
    const a = await move()
    t.check('The box follows the finger', near(a.x, 2, 0.1) && near(a.z, 1, 0.1), a)
    await button(t, 'Undo')
    await button(t, 'Fine')
    const b = await move()
    await button(t, 'Fine')
    t.check('With Fine, a tenth as far', near(b.x, 0.2, 0.05) && near(b.z, 0.1, 0.05), b)
  }),
  test('T36', 'Turn in the plan', async (t) => {
    await add(t, 'Box')
    await plan(t)
    const [h, c] = await t.js("[ui.middle('Turn Box 1'), ls.plan(0, 0)]")
    const radius = Math.hypot(h.x - c.x, h.y - c.y)
    const from = Math.atan2(h.y - c.y, h.x - c.x)
    const arc = Array.from({ length: 16 }, (_, i) => from + ((Math.PI / 2) * (i + 1)) / 16).map((a) => ({ p: { x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) }, ms: 35 }))
    await t.fingers([{ p: h }, { still: 40 }, ...arc, { still: 60 }])
    const turn = Number(await field(t, 'Rotation Y'))
    t.check('A quarter circle turns it 90°', near(Math.abs(turn), 90, 3), turn)
  }),
  test('T37', 'Tap to place', async (t) => {
    await plan(t)
    const cross = () => t.js("!!document.querySelector('[data-testid=add-point]')")
    await t.touch(await t.js('ls.plan(3, 2)'))
    t.check('A cross marks the spot', await cross())
    await add(t, 'Cylinder')
    const p = await t.js("ls.pos('Cylinder 1')")
    t.check('The cylinder stands there', near(p.x, 3, 0.1) && near(p.z, 2, 0.1), p)
    t.check('The cross is gone', !(await cross()))
  }),
  test('T38', 'Fit', async (t) => {
    await add(t, 'Box')
    await plan(t)
    const pan = async () => t.drag(await t.js('ls.plan(4, 4)'), await t.js('ls.plan(-2, -2)'))
    await fitAfter(t, 'The plan moved', pan, (a, b) => !near(a.centre.x, b.centre.x, 0.5))
  }),
  test('T39', 'Pinch in the plan', async (t) => {
    await add(t, 'Box')
    await plan(t)
    const before = await t.js("ls.pos('Box 1')")
    const pinch = async () => {
      const c = await t.js('ls.plan(3, 3)')
      const finger = (way) => {
        const from = { x: c.x + 30 * way, y: c.y }
        return [{ p: from }, { still: 40 }, ...t.along(from, { x: c.x + 130 * way, y: c.y })]
      }
      await t.fingers(finger(-1), finger(1))
    }
    await fitAfter(t, 'The plan zoomed in', pinch, (a, b) => b.metresPerPixel < a.metresPerPixel * 0.8)
    t.check('Nothing in the scene moved', q(before) === q(await t.js("ls.pos('Box 1')")))
  }, { fingers: 2 }),
  test('T40', 'Draw walls', async (t) => {
    await add(t, 'Wall')
    await t.drag(await t.js('ls.plan(-3, -3)'), await t.js('ls.plan(3, -3)'))
    await t.drag(await t.js('ls.plan(3, -3)'), await t.js('ls.plan(3, 3)'))
    await button(t, 'Done')
    const walls = await t.js("__lightStudioE2E.sceneNodes().filter((n) => n.kind === 'wall').map((n) => __lightStudioE2E.wall(n.id))")
    t.check('Two walls', walls.length === 2, walls.length)
    t.check('They join at the corner', walls.length === 2 && near(walls[0].end.x, walls[1].start.x, 0.01) && near(walls[0].end.z, walls[1].start.z, 0.01))
    await stage(t, '3D')
  }),
  test('T41', 'Aim with the target dot, and height in the side view (T42)', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Light')
    await add(t, 'Fresnel spot')
    await type(t, { 'Position X': -3 })
    await stage(t, 'Set')
    await add(t, 'Cylinder')
    await type(t, { 'Position X': 3 })
    await plan(t)
    await select(t, 'Fresnel spot 1')
    await t.wait(900)
    await t.drag(await t.js("ui.middle('Target of Fresnel spot 1')"), await t.js('ls.plan(3, 0)'))
    const target = await t.js("ls.target('Fresnel spot 1')")
    t.check('The lamp aims at the cylinder', near(target.x, 3, 0.1), target)
    const h = await t.js("ui.middle('Height of Fresnel spot 1')")
    await t.drag(h, { x: h.x, y: h.y - 25 })
    const y = Number(await field(t, 'Position Y'))
    t.check('T42: dragging it up raises the lamp from 2 m', y > 2.1, y)
  }),
  test('T43', 'Camera layouts', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Camera')
    await add(t)
    const state = () => t.js('ls.state()')
    await button(t, 'Swap views')
    t.check('Swap views swaps', (await state()).insetSwapped === true)
    await button(t, 'Swap views')
    t.check('And swaps back', (await state()).insetSwapped === false)
    await button(t, 'Close camera view')
    t.check('Close leaves the editor', (await state()).viewLayout === 'editor')
    await stage(t, 'Set')
    await stage(t, 'Camera')
    t.check('Coming back shows it again', (await state()).viewLayout === 'inset')
  }),
  test('T44', 'Look through', async (t) => {
    await stage(t, 'Camera')
    await add(t)
    await stage(t, 'Set')
    await button(t, 'Look through')
    t.check('The camera view opens beside the editor', (await t.js('ls.state()')).viewLayout === 'split')
    await button(t, 'Close camera view')
    await stage(t, 'Light')
    await stage(t, 'Set')
    t.check('Closed, it stays closed', (await t.js('ls.state()')).viewLayout === 'editor')
  }),
  test('T45', 'New cameras get different shots', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Camera')
    await add(t)
    await add(t)
    await option(t, 'Camera view')
    const [a, b] = await t.js("[ls.pos('Camera 1'), ls.pos('Camera 2')]")
    const apart = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    t.check('They stand over 1 m apart', apart > 1, `${apart.toFixed(2)} m`)
  }),
  test('T46', 'Focus on target', async (t) => {
    await add(t, 'Cylinder')
    await stage(t, 'Camera')
    await add(t)
    await button(t, 'Focus on target')
    const [a, b] = await t.js("[ls.pos('Camera 1'), ls.target('Camera 1')]")
    const distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    const focus = Number(await field(t, 'Focus distance value'))
    t.check('The focus is the distance to the target', near(focus, distance, 0.02), `${focus} m, ${distance.toFixed(3)} m`)
  }),
  test('T47', 'Frame guides', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Camera')
    await add(t)
    await option(t, 'Frame guides')
    await t.js("ui.choose('Frame guide', '2.39:1')")
    for (const name of ['Action safe', 'Title safe', 'Centre cross']) await button(t, name)
    const missing = await t.js("['delivery', 'action-safe', 'title-safe', 'centre'].filter((n) => !document.querySelector('[data-testid=frame-guide-' + n + ']'))")
    t.check('All four guides are drawn', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : '')
  }),
  test('T49', 'Colour filters', async (t) => {
    await add(t, 'Box')
    await stage(t, 'Light')
    await add(t, 'Fresnel spot')
    const lux = async () => parseFloat(await t.js("ui.text('output', 'At target')"))
    const before = await lux()
    await t.js("ui.choose('Gel', 'Full CTB')")
    await t.wait(600)
    const after = await lux()
    t.check('The note gives the loss', (await t.js('ui.settings()')).includes('Lets through 36% of the light'))
    t.check('The reading drops to 34% to 38%', after / before > 0.34 && after / before < 0.38, `${before} to ${after} lux`)
  }),
  test('T50', 'Boards and flags', async (t) => {
    await add(t, 'Cylinder')
    await stage(t, 'Light')
    await add(t, 'Fresnel spot')
    await type(t, { 'Position X': -3 })
    await add(t, 'Bounce board')
    await type(t, { 'Position X': 1.5 })
    await settled(t)
    const sources = () => t.js('__lightStudioE2E.bounceSources().length')
    const on = await sources()
    await option(t, 'Environment')
    await tick(t, 'Bounce light', false)
    await settled(t)
    const off = await sources()
    t.check('Light bounces, and stops when switched off', on > 0 && off === 0, `${on}, then ${off}`)
    await t.newScene()
    await stage(t, 'Light')
    await add(t, 'Monolight')
    await faceDown(t, 3)
    await settled(t)
    const open = await t.js('ls.nits(0, 0)')
    await add(t, 'Flag')
    await faceDown(t, 1.5)
    await settled(t)
    const blocked = await t.js('ls.nits(0, 0)')
    t.check('A flag blocks the light (below 10%)', open > 0 && blocked < 0.1 * open, `${open.toFixed(1)}, then ${blocked.toFixed(1)}`)
  }),
  test('T51', 'Scene sizes and names', async (t) => {
    await t.newScene('^Small room')
    await add(t, 'Box')
    await plan(t)
    await t.drag(await t.js('ls.plan(0, 0)'), await t.js('ls.plan(5, 0)'))
    const x = await t.js("ls.pos('Box 1').x")
    t.check("The box stops at the room's edge, 3 m", near(x, 3, 0.01), x)
    await button(t, '^Scene menu')
    await button(t, 'Rename')
    await t.js("ui.type('Scene name', 'iPad test')")
    await t.wait(300)
    if (await t.js("ui.has('button', 'Save name')")) await button(t, 'Save name')
    await t.wait(300)
    t.check('The scene has its new name', await t.js("ui.has('button', 'Scene menu: iPad test')"))
    await button(t, '^Scene menu')
    await button(t, 'Delete scene')
    await button(t, 'Cancel')
    t.check('Cancel deletes nothing', (await t.js('ls.names()')).includes('Box 1'))
  }),
]
