import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test as base, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from '@playwright/test'
import { BENCHMARK } from '../src/core/view/quality.js'

/**
 * The suite's `test`: every page starts with a stored start-up timing test result of the current benchmark version that chose High (the
 * tier the browser tests were written at), written into `localStorage` before every load of every page of the test's context unless one
 * is already stored (so a test's own `localStorage.clear()` and reload keep it, and a result a test stores itself is kept). A test that
 * wants the real start-up path (no stored result: Medium until the test has run, then its decision) sets `test.use({ qualityStartUp: 'real' })`.
 */
export const test = base.extend<{ qualityStartUp: 'stored-high' | 'real' }>({
  qualityStartUp: ['stored-high', { option: true }],
  context: async ({ context: ephemeral, qualityStartUp, playwright }, provide, testInfo) => {
    const ipadSafari = testInfo.project.metadata.ipadSafari === true
    // On the WebKit project each test gets a profile on disk of its own (removed after it): an ephemeral WebKit context cannot store a Blob
    // in IndexedDB ("Error preparing Blob/File data"), so the app could not keep an imported model or HDRI there. Safari on the iPad keeps a
    // profile on disk, where it can.
    const profile = ipadSafari ? mkdtempSync(path.join(os.tmpdir(), 'light-studio-webkit-')) : null
    const context: BrowserContext = profile
      ? await playwright.webkit.launchPersistentContext(profile, { ...(testInfo.project.use as BrowserContextOptions), headless: true })
      : ephemeral
    if (qualityStartUp === 'stored-high') {
      await context.addInitScript((version) => {
        try {
          if (localStorage.getItem('light-studio:quality-test') === null)
            localStorage.setItem('light-studio:quality-test', JSON.stringify({ version, tier: 'high', medianMs: 0.1, date: '2026-11-24T00:00:00.000Z', reason: 'measured', memoryCapped: false }))
        } catch {
          // A page without storage (an opaque origin): nothing to store.
        }
      }, BENCHMARK.version)
    }
    // The WebKit project stands for iPad Safari on Playwright's WebKit for Windows, which differs from the iPad in two ways that matter here:
    // - It cannot write OPFS files (createWritable fails with an UnknownError). iPad Safari before iOS 26 has no createWritable at all, so
    //   without it the app keeps its scenes in IndexedDB, as on those iPads.
    // - It reports no touch points (navigator.maxTouchPoints 0) although its pointer is coarse; an iPad reports 5.
    if (ipadSafari) {
      await context.addInitScript(() => {
        const handle = globalThis.FileSystemFileHandle
        if (handle) delete (handle.prototype as { createWritable?: unknown }).createWritable
        Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true })
      })
    }
    await context.addInitScript(installStorageAccess)
    await provide(context)
    if (profile) {
      await context.close()
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  },
})
export { expect }

// ---- Stored scenes and assets, on whichever backend the app uses ----

/** The in-page API `installStorageAccess` puts on `window.__e2eStorage`. */
type StorageAccess = {
  /** Empties localStorage and the scenes and assets, in OPFS (where it opens) and in IndexedDB. */
  clear(): Promise<void>
  writeScene(id: string, text: string): Promise<void>
  readScene(id: string): Promise<string>
  /** The stored scenes' file names (`<id>.scene.json`, plus OPFS's `index.json`). */
  sceneFiles(): Promise<string[]>
  assetIds(): Promise<string[]>
  removeAssets(): Promise<void>
  /** While on, every scene or asset write rejects with a QuotaExceededError. */
  failWrites(on: boolean): void
  /** From now on, every removal from storage (an OPFS entry, an IndexedDB record) fails. */
  failDeletes(): void
  /** How many writes have been refused so far. */
  failedWrites(): number
}

/**
 * Installed on every page of every test (an init script): what the tests read and write in storage, on the app's own backend. The app keeps
 * its scenes in OPFS where files can be written there (`createWritable`, as src/storage/index.ts decides) and otherwise in IndexedDB (iPad
 * Safari before iOS 26, and the WebKit project, whose OPFS does not open at all). The layouts are the app's: OPFS `scenes/<id>.scene.json`
 * and `assets/<id>`; IndexedDB databases `light-studio` (store `scenes`, values `{ summary, text }`) and `light-studio-assets` (store `assets`).
 */
function installStorageAccess(): void {
  const usesOpfs = () => typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype
  const keysOf = async (dir: FileSystemDirectoryHandle) => {
    const names: string[] = []
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name)
    return names
  }
  const opfsDir = async (name: string) => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
  const request = <T,>(r: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  /** Runs `f` on the object store of the app's database (created as idb-keyval creates it, if it is not there yet). */
  const withStore = async <T,>(database: string, store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const open = indexedDB.open(database)
    open.onupgradeneeded = () => open.result.createObjectStore(store)
    const db = await request(open)
    try {
      const tx = db.transaction(store, mode)
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
      const result = await request(f(tx.objectStore(store)))
      await done
      return result
    } finally {
      db.close()
    }
  }
  const SCENES = ['light-studio', 'scenes'] as const
  const ASSETS = ['light-studio-assets', 'assets'] as const
  let failing = false
  let refused = 0
  const quota = () => {
    refused++
    return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  }
  const proto = typeof FileSystemFileHandle === 'undefined' ? undefined : (FileSystemFileHandle.prototype as unknown as { createWritable?: (...a: unknown[]) => Promise<unknown> })
  const realCreateWritable = proto?.createWritable
  if (proto && realCreateWritable)
    proto.createWritable = function (this: FileSystemFileHandle, ...a: unknown[]) {
      return failing ? Promise.reject(quota()) : realCreateWritable.apply(this, a)
    }
  const realPut = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore['put']>) {
    if (failing) throw quota()
    return realPut.apply(this, a)
  }
  const access: StorageAccess = {
    async clear() {
      localStorage.clear()
      try {
        const root = await navigator.storage.getDirectory()
        for (const name of await keysOf(root)) await root.removeEntry(name, { recursive: true })
      } catch (e) {
        if (usesOpfs()) throw e // the app's own backend must clear; elsewhere OPFS may not open at all
      }
      await withStore(...SCENES, 'readwrite', (s) => s.clear())
      await withStore(...ASSETS, 'readwrite', (s) => s.clear())
    },
    async writeScene(id, text) {
      if (usesOpfs()) {
        const w = await (await (await opfsDir('scenes')).getFileHandle(`${id}.scene.json`, { create: true })).createWritable()
        await w.write(text)
        await w.close()
        return
      }
      let title: string | undefined
      try {
        title = (JSON.parse(text) as { metadata?: { title?: string } }).metadata?.title
      } catch {
        // not a scene (a test damaging one): it keeps the title stored with it, as the app's summary would
      }
      title ??= (await withStore(...SCENES, 'readonly', (s) => s.get(id) as IDBRequest<{ summary?: { title?: string } } | undefined>))?.summary?.title ?? id
      await withStore(...SCENES, 'readwrite', (s) => s.put({ summary: { id, title, modified: Date.now() }, text }, id))
    },
    async readScene(id) {
      if (usesOpfs()) return (await (await (await opfsDir('scenes')).getFileHandle(`${id}.scene.json`)).getFile()).text()
      const r = await withStore(...SCENES, 'readonly', (s) => s.get(id) as IDBRequest<{ text: string } | undefined>)
      if (!r) throw new DOMException(`Scene ${id} not found`, 'NotFoundError')
      return r.text
    },
    async sceneFiles() {
      if (usesOpfs()) return keysOf(await opfsDir('scenes'))
      return (await withStore(...SCENES, 'readonly', (s) => s.getAllKeys())).map((k) => `${String(k)}.scene.json`)
    },
    async assetIds() {
      if (usesOpfs()) return keysOf(await opfsDir('assets'))
      return (await withStore(...ASSETS, 'readonly', (s) => s.getAllKeys())).map(String)
    },
    async removeAssets() {
      if (usesOpfs()) {
        const dir = await opfsDir('assets')
        for (const name of await keysOf(dir)) await dir.removeEntry(name)
        return
      }
      await withStore(...ASSETS, 'readwrite', (s) => s.clear())
    },
    failWrites(on) {
      failing = on
    },
    failDeletes() {
      const refuse = () => new DOMException('refused', 'QuotaExceededError')
      if (typeof FileSystemDirectoryHandle !== 'undefined') FileSystemDirectoryHandle.prototype.removeEntry = () => Promise.reject(refuse())
      IDBObjectStore.prototype.delete = () => {
        throw refuse()
      }
    },
    failedWrites: () => refused,
  }
  ;(window as unknown as { __e2eStorage: StorageAccess }).__e2eStorage = access
}

type WithStorage = { __e2eStorage: StorageAccess }

/** Empties the app's storage and localStorage (on a booted page: clearing mid-boot races the app's own first writes). */
export function clearStorage(page: Page): Promise<void> {
  return page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.clear())
}

/** Writes a scene's text where the app keeps scenes. */
export function writeStoredScene(page: Page, id: string, text: string): Promise<void> {
  return page.evaluate(([i, t]) => (window as unknown as WithStorage).__e2eStorage.writeScene(i, t), [id, text] as const)
}

/**
 * The stylesheet a screenshot of the scene's pixels is taken with: the stage screen's floating controls over the canvas (the top bar, the
 * settings drawer and its handle, the Add button, a notice, and the camera view's Close and Swap buttons) are hidden while it is taken, so a
 * reading is the rendered views and what belongs to them (frame guides, the false-colour legend, the plan's overlay), as it was beside the
 * classic toolbar and panels. That the controls lie where they should is the stage screen's own tests' to check (stages.spec).
 */
export const SCENE_ONLY = '[data-layout="stages"] > :not(main), main button[aria-label="Close camera view"], main button[aria-label="Swap views"] { visibility: hidden !important; }'

/** Screenshots the element and counts distinct RGB values (decoded in the page, so no image dependency). */
export async function distinctPixelColours(page: Page, element: Locator): Promise<number> {
  await dofPresented(page)
  const base64 = (await element.screenshot({ style: SCENE_ONLY })).toString('base64')
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob()
    const bmp = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    const seen = new Set<number>()
    for (let i = 0; i < d.length; i += 4) seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!)
    return seen.size
  }, base64)
}

type Point = { x: number; y: number }

const isTouch = (page: Page) => page.evaluate(() => navigator.maxTouchPoints > 0)

/** One finger (or, on desktop, the mouse's left button): pressed, moved and lifted. */
export type OnePointer = { down(p: Point): Promise<void>; move(p: Point): Promise<void>; up(): Promise<void> }

/**
 * One finger on touch projects, the mouse on desktop. Playwright drives real touch moves only in Chromium (through the DevTools protocol;
 * its touchscreen only taps), so on the WebKit iPad project the finger is the mouse: the mouse acting as one finger, as in `npm run ipad`.
 * The app reads a mouse there as a mouse (pointerType `mouse`): its touch-only sizes (the wider grab areas and near-miss distance) do not
 * apply to those presses.
 */
export async function onePointer(page: Page): Promise<OnePointer> {
  if ((await isTouch(page)) && cdpAvailable(page)) {
    const cdp = await page.context().newCDPSession(page)
    const send = async (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point): Promise<void> => void (await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] }))
    return {
      down: (p) => send('touchStart', p),
      move: (p) => send('touchMove', p),
      up: async () => {
        await send('touchEnd')
        await cdp.detach()
      },
    }
  }
  return {
    down: async (p) => {
      await page.mouse.move(p.x, p.y)
      await page.mouse.down()
    },
    move: (p) => page.mouse.move(p.x, p.y),
    up: () => page.mouse.up(),
  }
}

/** Whether the DevTools protocol (real touch moves, several fingers) is there: Chromium only. */
export function cdpAvailable(page: Page): boolean {
  return page.context().browser()?.browserType().name() === 'chromium'
}

/** What the app reports a hold made by `holdAt` with (`lastHold().button`): a right-click on desktop, the mouse on the WebKit project. */
export function holdButton(page: Page): 'right' | 'touch' | 'hold-mouse' {
  if (test.info().project.name === 'desktop') return 'right'
  return cdpAvailable(page) ? 'touch' : 'hold-mouse'
}

/** Skips the test where several fingers at once cannot be driven (the WebKit project: Playwright drives no multi-touch there). */
export function needsMultiTouch(page: Page): void {
  test.skip(!cdpAvailable(page), 'several fingers at once need the DevTools protocol (Chromium); the real iPad check covers them')
}

/**
 * Picks a colour in a colour field, as closing the system picker does: `input`, then `change`. Playwright's WebKit fills a colour input
 * with `input` alone, so there the `change` that ends the pick (and its undo step) is sent too.
 */
export async function pickColour(field: Locator, value: string): Promise<void> {
  await field.fill(value)
  if (!cdpAvailable(field.page())) await field.dispatchEvent('change')
}

/** Taps on touch projects, clicks on desktop. */
export async function activate(page: Page, locator: Locator): Promise<void> {
  if (await isTouch(page)) await locator.tap()
  else await locator.click()
}

/** Unchecks a checkbox with a tap or click, and waits until it reads as unchecked. */
export async function uncheck(page: Page, label: string): Promise<void> {
  const box = page.getByLabel(label, { exact: true })
  await activate(page, box)
  await expect(box).not.toBeChecked()
}

/** The scene menu button: its name is "Scene menu: <title>", so it is found by its prefix, whatever the title is. */
export const sceneMenuButton = (page: Page): Locator => page.getByRole('button', { name: /^Scene menu/ })

// ---- The stage screen (M3: the only layout) ----

export type Stage = 'set' | 'light' | 'camera'
const STAGE_LABELS: Record<Stage, string> = { set: 'Set', light: 'Light', camera: 'Camera' }

/** The stage the screen is in: the stage switch's checked choice. */
export async function currentStage(page: Page): Promise<Stage> {
  const label = (await page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { checked: true }).innerText()).trim()
  const stage = (Object.keys(STAGE_LABELS) as Stage[]).find((s) => STAGE_LABELS[s] === label)
  if (!stage) throw new Error(`No stage named ${label}`)
  return stage
}

/** Switches to `stage` with the stage switch (top centre), unless the screen is in it already. */
export async function inStage(page: Page, stage: Stage): Promise<void> {
  if ((await currentStage(page)) === stage) return
  const radio = page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: STAGE_LABELS[stage], exact: true })
  await activate(page, radio)
  await expect(radio).toHaveAttribute('aria-checked', 'true')
}

/** The stage whose add ring holds each item that adds something (the Add button opens the ring of the stage the screen is in). */
const ADD_RING_STAGE: Record<string, Stage> = {
  Box: 'set',
  Sphere: 'set',
  Cylinder: 'set',
  Plane: 'set',
  Wall: 'set',
  'Grey ball': 'set',
  'Chrome ball': 'set',
  Sun: 'light',
  Moon: 'light',
  'Fresnel spot': 'light',
  Monolight: 'light',
  'Large soft box': 'light',
  'Small LED panel': 'light',
  'Practical bulb': 'light',
  'Bounce board': 'light',
  Flag: 'light',
  'Diffusion frame': 'light',
  Camera: 'camera',
}

/** A ring's or menu's items, of any kind. */
const ringItems = (menu: Locator): Locator => menu.locator('[role^="menuitem"]')
/** The add ring (while open). */
export const addRing = (page: Page): Locator => page.getByRole('menu', { name: 'Add', exact: true })
/** A ring's item named `name`: a plain item or one that shows whether it is on. */
export const ringItem = (ring: Locator, name: string): Locator => ring.getByRole('menuitem', { name, exact: true }).or(ring.getByRole('menuitemcheckbox', { name, exact: true }))

/** The top bar's Options menu's items (rings-add-only design, rule 2): the view settings and Snap settings the add rings no longer hold. */
const OPTION_ITEMS = new Set(['Layout view', 'Lit view', 'Clay view', 'Environment', 'Snap settings', 'Editor view', 'Camera view', 'Split view', 'Inset view', 'Depth of field', 'False colour', 'Frame guides', 'Quality'])

/** The Options menu (while open). */
export const optionsMenu = (page: Page): Locator => page.getByRole('menu', { name: 'Options', exact: true })

/** Opens the top bar's Options menu and picks `item` on it (the stage the screen is in decides what it holds). */
export async function pickOption(page: Page, item: string): Promise<void> {
  const menu = optionsMenu(page)
  if (!(await menu.isVisible())) {
    await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
    await expect(menu).toBeVisible()
  }
  await activate(page, ringItem(menu, item))
  await expect(menu).toHaveCount(0)
}

/**
 * Picks `item` from what the stage the screen is in offers: on its add ring (opened with the round Add button, unless it is open), or, for a
 * view setting, on the Options menu (`pickOption`). In the Camera stage the Add button adds a camera at once (rings-add-only design, rule 3).
 */
export async function pickOnAddRing(page: Page, item: string): Promise<void> {
  if (OPTION_ITEMS.has(item)) return pickOption(page, item)
  const ring = addRing(page)
  if (item === 'Camera' && !(await ring.isVisible())) return activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  if (!(await ring.isVisible())) {
    await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
    await expect(ring).toBeVisible()
  }
  await activate(page, ringItem(ring, item))
  await expect(ring).toHaveCount(0)
}

/**
 * Picks `item` on the add ring of `stage`, then goes back to the stage the screen was in (whose view layout comes back with it), as a user
 * steps into a stage for one of its items and back.
 */
export async function pickInStage(page: Page, stage: Stage, item: string): Promise<void> {
  const before = await currentStage(page)
  await inStage(page, stage)
  await pickOnAddRing(page, item)
  if (before !== stage) await inStage(page, before)
}

export type ViewSettings = { viewMode: string; clay: boolean; viewLayout: string; depthOfField: boolean; falseColour: boolean; gizmoMode: string }

/** The view and camera-view settings (which the classic toolbar showed as pressed buttons; needs `/?e2e`). */
export async function viewSettings(page: Page): Promise<ViewSettings> {
  return editorState(page)
}

/** Whether the classic toolbar's toggle `name` (Layout, Lit, Clay, a view layout, Depth of field, False colour, Move, Rotate, Scale) would show as pressed. */
export async function isOn(page: Page, name: string): Promise<boolean> {
  const v = await viewSettings(page)
  switch (name) {
    case 'Layout':
      return v.viewMode === 'layout'
    case 'Lit':
      return v.viewMode === 'lit'
    case 'Clay':
      return v.clay
    case 'Editor view':
      return v.viewLayout === 'editor'
    case 'Camera view':
      return v.viewLayout === 'camera'
    case 'Split view':
      return v.viewLayout === 'split'
    case 'Depth of field':
      return v.depthOfField
    case 'False colour':
      return v.falseColour
    case 'Move':
      return v.gizmoMode === 'translate'
    case 'Rotate':
      return v.gizmoMode === 'rotate'
    case 'Scale':
      return v.gizmoMode === 'scale'
  }
  throw new Error(`No toggle named ${name}`)
}

/** Lets go of the focus a typed field keeps (a keyboard shortcut is ignored while a field has it). */
export async function blurField(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
}

const GIZMO_KEYS: Record<string, string> = { Move: 'w', Rotate: 'e', Scale: 'r' }

/**
 * Presses a control by the name the classic toolbar gave it, on the stage screen:
 * - what to add (a shape, a ball, a light, a modifier, a camera): the Add button's ring in the stage that offers it, then back;
 * - Layout, Lit and Clay: the Light ring's view items (Lit keeps clay on as the toolbar's Lit did), then back;
 * - the view layouts, Depth of field and False colour: the Camera ring (the screen stays in the Camera stage, where they are chosen);
 * - Environment: the Light ring's Environment, which opens the drawer on it (the screen stays in the Light stage until `closeEnvironment`);
 * - Action safe, Title safe and Centre cross: the camera's settings in the drawer (the Camera ring's "Frame guides" opens them);
 * - Move, Rotate and Scale: the gizmo's keys W, E and R (the object ring's Move, Rotate and Scale need a hold on the object: stages.spec);
 * - "Add" alone does nothing (the toolbar's Add opened a menu of everything; the stage screen's Add button opens the current stage's ring):
 *   the item pressed next opens the ring of the stage that offers it. New specs use `pickInStage` or `addFromAddButton` directly.
 * Anything else is the button of that name (the scene pill's menu, Undo and Redo, the drawer's buttons, dialogs).
 */
export async function press(page: Page, name: string): Promise<void> {
  if (name === 'Scene menu') return activate(page, sceneMenuButton(page))
  if (name === 'Add') return
  const stage = ADD_RING_STAGE[name]
  if (stage) return pickInStage(page, stage, name)
  // "Hide Box 1", "Show Box 1": the object list's row buttons (the list opened, the button tapped, the list closed).
  if (/^(Hide|Show) ./.test(name) && !(await page.getByRole('button', { name, exact: true }).isVisible())) {
    const sheet = await openObjects(page)
    await activate(page, sheet.getByRole('button', { name, exact: true }))
    return closeObjects(page)
  }
  switch (name) {
    case 'Lit':
      return pickInStage(page, 'light', (await viewSettings(page)).clay ? 'Clay view' : 'Lit view')
    case 'Layout':
      return pickInStage(page, 'light', 'Layout view')
    case 'Clay':
      return pickInStage(page, 'light', (await viewSettings(page)).clay ? 'Lit view' : 'Clay view')
    case 'Editor view':
    case 'Camera view':
    case 'Split view':
    case 'Depth of field':
    case 'False colour':
      await inStage(page, 'camera')
      return pickOnAddRing(page, name)
    case 'Environment':
      return openEnvironment(page)
    case 'Action safe':
    case 'Title safe':
    case 'Centre cross':
      // Under the frame guide in the camera's settings: the Camera ring's "Frame guides" opens the drawer on them.
      if (!(await page.getByRole('button', { name, exact: true }).isVisible())) {
        await inStage(page, 'camera')
        await pickOnAddRing(page, 'Frame guides')
      }
      break
    case 'Move':
    case 'Rotate':
    case 'Scale':
      await blurField(page)
      return page.keyboard.press(GIZMO_KEYS[name]!)
  }
  await activate(page, page.getByRole('button', { name, exact: true }))
}

const environmentFrom = new WeakMap<Page, { stage: Stage; selected: string | null }>()

/**
 * Opens the environment in the drawer (the Light stage's ring, "Environment", which clears the selection: the drawer shows the environment
 * with nothing selected), remembering the stage the screen was in and what was selected.
 */
export async function openEnvironment(page: Page): Promise<void> {
  const stage = await currentStage(page)
  const name = page.getByRole('complementary', { name: 'Settings', exact: true }).getByLabel('Name', { exact: true })
  // The drawer may be closing from a deselect just before: a Name field that goes away while being read means nothing is selected.
  const selected = (await name.count()) > 0 ? await name.inputValue({ timeout: 1000 }).catch(() => null) : null
  await inStage(page, 'light')
  await pickOnAddRing(page, 'Environment')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeVisible()
  if (!environmentFrom.has(page)) environmentFrom.set(page, { stage, selected })
}

/**
 * Closes the environment's drawer (Escape, as the toolbar's popover closed), goes back to the stage it was opened from and selects again
 * what was selected then (from the object list), as the classic popover left the selection alone.
 */
export async function closeEnvironment(page: Page): Promise<void> {
  await blurField(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
  const before = environmentFrom.get(page)
  environmentFrom.delete(page)
  if (!before) return
  await inStage(page, before.stage)
  if (before.selected !== null) await selectNode(page, before.selected)
}

/** Tucks the drawer away (its handle's button), when it is open, and waits until it is gone. */
export async function tuckDrawer(page: Page): Promise<void> {
  const tuck = page.getByRole('button', { name: 'Tuck settings away', exact: true })
  if ((await tuck.count()) === 0) return
  await activate(page, tuck)
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true })).toHaveCount(0)
}

/** The tucked drawer's handle (named after what it opens). */
const drawerHandle = (page: Page): Locator => page.getByRole('button', { name: /^(Settings|Environment|Camera settings)$/ })

/** Opens the drawer again from its handle (after `tuckDrawer`). */
export async function openDrawer(page: Page): Promise<void> {
  const drawer = page.getByRole('complementary', { name: 'Settings', exact: true })
  if (await drawer.isVisible()) return
  await activate(page, drawerHandle(page))
  await expect(drawer).toBeVisible()
}

/** The object list (the "Objects" sheet), opened. */
export async function openObjects(page: Page): Promise<Locator> {
  const sheet = page.getByRole('region', { name: 'Objects', exact: true })
  if (!(await sheet.isVisible())) await activate(page, page.getByRole('button', { name: 'Objects', exact: true }))
  await expect(sheet).toBeVisible()
  return sheet
}

/** Closes the object list, when it is open. */
export async function closeObjects(page: Page): Promise<void> {
  const sheet = page.getByRole('region', { name: 'Objects', exact: true })
  if ((await sheet.count()) === 0) return
  await activate(page, page.getByRole('button', { name: 'Close objects', exact: true }))
  await expect(sheet).toHaveCount(0)
}

/** Selects the object named `name` by choosing its row in the object list (which closes the list and opens the drawer on it). */
export async function selectNode(page: Page, name: string): Promise<void> {
  const sheet = await openObjects(page)
  await activate(page, sheet.getByRole('treeitem', { name, exact: true }))
  await expect(sheet).toHaveCount(0)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name)
}

/** Expects the object list to show a row named `name`: opens the list, looks, and closes it (for a page opened without the `/?e2e` hook). */
export async function expectListed(page: Page, name: string, options?: { timeout?: number }): Promise<void> {
  await expect((await openObjects(page)).getByRole('treeitem', { name, exact: true })).toBeVisible(options)
  await closeObjects(page)
}

/** The name of the selected node, or null (needs `/?e2e`). */
export async function selectedName(page: Page): Promise<string | null> {
  const { selectedId } = await editorState(page)
  return (await sceneNodes(page)).find((n) => n.id === selectedId)?.name ?? null
}

/** Expects the object list to show no row named `name` (opened, looked at, closed again): for a page opened without the `/?e2e` hook. */
export async function expectNotListed(page: Page, name: string): Promise<void> {
  const sheet = await openObjects(page)
  await expect(sheet.getByRole('tree', { name: 'Hierarchy', exact: true })).toBeVisible()
  await expect(sheet.getByRole('treeitem', { name, exact: true })).toHaveCount(0)
  await closeObjects(page)
}

/**
 * Expects the Add button's ring to offer its adds disabled (a read-only scene), and closes it again. In the Set or Light stage: the Camera
 * stage's Add button opens no ring (it adds a camera at once: rings-add-only design, rule 3).
 */
export async function expectAddsDisabled(page: Page): Promise<void> {
  expect(await currentStage(page), 'the Set or Light stage, whose Add button opens a ring').not.toBe('camera')
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await expect(addRing(page)).toBeVisible()
  // A ring holds only adds now (rings-add-only design, rule 1): every item is disabled.
  for (const item of await ringItems(addRing(page)).all()) await expect(item).toBeDisabled()
  await expect(ringItem(addRing(page), (await currentStage(page)) === 'set' ? 'Box' : 'Fresnel spot')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(addRing(page)).toHaveCount(0)
}

/**
 * Frees the selected light or camera from its target with the drawer's Release aim (one undo step; aim-lock design, rule 5). Nothing for a
 * node that is free already.
 */
export async function releaseSelectedAim(page: Page): Promise<void> {
  const id = (await editorState(page)).selectedId
  if (id === null || !(await nodeTarget(page, id))) return
  const button = page.getByRole('button', { name: 'Release aim', exact: true })
  if (!(await button.isVisible()) && (await drawerHandle(page).count()) > 0) await openDrawer(page)
  await activate(page, button)
  await expect.poll(() => nodeTarget(page, id)).toBeNull()
}

/**
 * Frees the selected light or camera from the target it arrived aimed at (a light or camera from a ring is aimed at its subject, aim-lock
 * design rule 6) with Release aim, then turns it straight ahead (-Z, level) as the classic toolbar added it: its rotation fields set to 0.
 * Each step is one undo step. Nothing for a node that is free already.
 */
export async function freeFromTarget(page: Page): Promise<void> {
  const id = (await editorState(page)).selectedId
  if (id === null || !(await nodeTarget(page, id))) return
  await releaseSelectedAim(page)
  for (const axis of ['X', 'Y', 'Z']) await fill(page, `Rotation ${axis}`, '0')
  await expect.poll(() => nodeTarget(page, id)).toBeNull()
  await expect.poll(() => page.evaluate((n) => (window as unknown as { __lightStudioE2E: { nodeRotation(id: string): { w: number } | null } }).__lightStudioE2E.nodeRotation(n)?.w, id)).toBe(1)
}

/**
 * Turns the selected light or camera to look at `target` (a world point) with its rotation fields, after Release aim frees it from a target
 * it was aimed at: for tests that need a camera to look where the classic toolbar's camera looked (the point the editor view turned around, the objects'
 * middle), as one from the Camera ring arrives aimed 1.6 m over the nearest object (spec 7.6). Rotation order YXZ, looking along -Z.
 */
export async function turnToward(page: Page, target: { x: number; y: number; z: number }): Promise<void> {
  const at = async (axis: string) => Number(await page.getByLabel(`Position ${axis}`, { exact: true }).inputValue())
  await releaseSelectedAim(page)
  const p = { x: await at('X'), y: await at('Y'), z: await at('Z') }
  const d = { x: target.x - p.x, y: target.y - p.y, z: target.z - p.z }
  const pitch = (Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI
  const yaw = (Math.atan2(-d.x, -d.z) * 180) / Math.PI
  await fill(page, 'Rotation Z', '0')
  await fill(page, 'Rotation X', pitch.toFixed(2))
  await fill(page, 'Rotation Y', yaw.toFixed(2))
  const id = (await editorState(page)).selectedId!
  await expect.poll(() => nodeTarget(page, id)).toBeNull()
}

/**
 * The items of a node's object ring (press and hold on it: a right-click on desktop), with whether each is disabled. The node is deselected
 * first (so the hold lands on the object, not on its gizmo) and selected again after, as it was.
 */
export async function objectRing(page: Page, nodeId: string): Promise<{ name: string; disabled: boolean }[]> {
  const wasSelected = (await editorState(page)).selectedId === nodeId
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await settled(page)
  await holdAt(page, await screenPointOf(page, nodeId))
  const name = (await sceneNodes(page)).find((n) => n.id === nodeId)!.name
  const ring = page.getByRole('menu', { name, exact: true })
  await expect(ring).toBeVisible()
  const items: { name: string; disabled: boolean }[] = []
  for (const item of await ring.locator('[role^="menuitem"]').all())
    items.push({ name: ((await item.getAttribute('aria-label')) ?? (await item.innerText())).trim(), disabled: await item.isDisabled() })
  await page.keyboard.press('Escape')
  await expect(ring).toHaveCount(0)
  if (wasSelected) await tapNode(page, nodeId)
  return items
}

/** A light's, camera's, board's or frame's stored target (null when it is free; undefined for anything else; needs `/?e2e`). */
export async function nodeTarget(page: Page, nodeId: string): Promise<{ x: number; y: number; z: number } | null | undefined> {
  return page.evaluate((id) => (window as unknown as { __lightStudioE2E: { nodeTarget(id: string): { x: number; y: number; z: number } | null | undefined } }).__lightStudioE2E.nodeTarget(id), nodeId)
}

/** Waits until the element and everything around it has come to rest (the drawer, the object list and the rings animate in). */
export async function atRest(target: Locator): Promise<void> {
  await target.evaluate(async (el) => {
    for (let e: Element | null = el; e; e = e.parentElement) await Promise.all(e.getAnimations().map((a) => a.finished))
  })
}

/** Expects nothing to be selected: no selection, and no settings drawer (the classic inspector said "Nothing selected"). */
export async function expectNothingSelected(page: Page): Promise<void> {
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true })).toHaveCount(0)
}

/** The names of the scene's nodes, sorted (the document's: the stage screen shows its object list only when asked). */
export async function nodeNames(page: Page): Promise<string[]> {
  return (await sceneNodes(page)).map((n) => n.name).sort()
}

/** Types into a field and commits with Enter (opening the tucked settings drawer first when the field is in it). */
export async function fill(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true })
  if (!(await field.isVisible()) && (await drawerHandle(page).count()) > 0) await openDrawer(page)
  await field.fill(value)
  await field.press('Enter')
}

export async function tapAt(page: Page, p: Point): Promise<void> {
  if (await isTouch(page)) await page.touchscreen.tap(p.x, p.y)
  else await page.mouse.click(p.x, p.y)
}

async function dragBetween(page: Page, from: Point, to: Point): Promise<void> {
  const steps = 12
  const at = (i: number): Point => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps })
  if (await isTouch(page)) {
    // page.touchscreen only taps, so a finger drag goes through `onePointer`.
    const finger = await onePointer(page)
    await finger.down(from)
    for (let i = 1; i <= steps; i++) await finger.move(at(i))
    await finger.up()
  } else {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) await page.mouse.move(at(i).x, at(i).y)
    await page.mouse.up()
  }
}

/** Where a node's origin is on the page (needs the page loaded with `/?e2e`). */
export async function screenPointOf(page: Page, nodeId: string): Promise<Point> {
  const handle = await page.waitForFunction((id) => (window as unknown as { __lightStudioE2E?: { screenPointOf(id: string): Point | null } }).__lightStudioE2E?.screenPointOf(id) ?? null, nodeId)
  return (await handle.jsonValue()) as Point
}

/** The id of the node named `name`, once the scene has one (the document's: the stage screen shows no hierarchy unless asked). */
export async function nodeIdOf(page: Page, name: string): Promise<string> {
  let id: string | undefined
  await expect.poll(async () => (id = (await sceneNodes(page)).find((n) => n.name === name)?.id), { message: `a node named ${name}` }).toBeTruthy()
  return id!
}

/** Taps empty scene near the bottom left of the canvas (clear of the top bar, the drawer and the Add button): deselects. */
export async function deselect(page: Page): Promise<void> {
  await tapEmptyScene(page)
}

export async function tapNode(page: Page, nodeId: string): Promise<void> {
  // Panels filling in can resize the canvas, which moves the node on the page: tap once its position holds still.
  let last = await screenPointOf(page, nodeId)
  let p = last
  await expect
    .poll(async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      p = await screenPointOf(page, nodeId)
      const still = Math.abs(p.x - last.x) < 0.5 && Math.abs(p.y - last.y) < 0.5
      last = p
      return still
    })
    .toBe(true)
  // Under the open drawer the node cannot be reached: tuck it away first (the tap selects, which opens it again).
  if (await underDrawer(page, [p])) await tuckDrawer(page)
  await tapAt(page, p)
}

/** Drags starting exactly on the node's origin, where its gizmo sits. */
export async function dragFromNode(page: Page, nodeId: string, d: { dx: number; dy: number }): Promise<void> {
  const from = await screenPointOf(page, nodeId)
  const to = { x: from.x + d.dx, y: from.y + d.dy }
  await clearOfDrawer(page, [from, to], () => dragBetween(page, from, to))
}

/** Whether any of the page points lies under the open settings drawer (which floats over the scene's right side, or its bottom). */
export async function underDrawer(page: Page, points: Point[]): Promise<boolean> {
  const drawer = page.getByRole('complementary', { name: 'Settings', exact: true })
  if ((await drawer.count()) === 0) return false
  const r = (await drawer.boundingBox())!
  return points.some((p) => p.x >= r.x - 1 && p.x <= r.x + r.width + 1 && p.y >= r.y - 1 && p.y <= r.y + r.height + 1)
}

/**
 * Runs `act` (a drag through `points`) with the scene there clear of the drawer: when a point lies under the open drawer, the drawer is tucked
 * away first and opened again after (as a user reaches an object the drawer covers). The canvas fills the window either way, so the points
 * stay where they were.
 */
export async function clearOfDrawer(page: Page, points: Point[], act: () => Promise<void>): Promise<void> {
  if (!(await underDrawer(page, points))) return act()
  await tuckDrawer(page)
  await act()
  await openDrawer(page)
}

type E2EHook = {
  gizmoHandlePoint(id: string, handle: string): Point | null
  screenAxisOf(id: string, axis: 'x' | 'y' | 'z'): Point | null
}

/** Drags a gizmo handle (for example 'Y' in Rotate mode, 'X' in Scale mode) of the selected node by d. */
export async function dragGizmoHandle(page: Page, nodeId: string, handle: string, d: { dx: number; dy: number }): Promise<void> {
  const from = await gizmoHandleAt(page, nodeId, handle)
  const to = { x: from.x + d.dx, y: from.y + d.dy }
  if (!(await underDrawer(page, [from, to]))) return dragBetween(page, from, to)
  // The gizmo keeps inside the view the drawer leaves (gizmo-fit design): with the drawer tucked away it may be larger, so its handle is
  // found again (clearOfDrawer's points would be stale).
  await tuckDrawer(page)
  await settled(page)
  const again = await gizmoHandleAt(page, nodeId, handle)
  await dragBetween(page, again, { x: again.x + d.dx, y: again.y + d.dy })
  await openDrawer(page)
}

/** The on-page unit direction of a node's local axis. */
export async function screenAxisOf(page: Page, nodeId: string, axis: 'x' | 'y' | 'z'): Promise<Point> {
  return (await (await page.waitForFunction(([id, a]) => (window as unknown as { __lightStudioE2E?: E2EHook }).__lightStudioE2E?.screenAxisOf(id!, a as 'x') ?? null, [nodeId, axis])).jsonValue()) as Point
}

/** The RGB colour of the page pixel at p, from a real screenshot. */
export async function pixelColour(page: Page, p: Point): Promise<[number, number, number]> {
  await dofPresented(page)
  const base64 = (await page.screenshot({ clip: { x: Math.round(p.x), y: Math.round(p.y), width: 1, height: 1 }, style: SCENE_ONLY })).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = 1
    c.height = 1
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return [d[0]!, d[1]!, d[2]!] as [number, number, number]
  }, base64)
}

/** Drags across empty canvas (an orbit), from near the bottom left, or from the middle of the left side (room to drag down). */
export async function dragEmptyArea(page: Page, d: { dx: number; dy: number }, start: 'bottom' | 'middle' = 'bottom'): Promise<void> {
  const b = (await page.locator('canvas').boundingBox())!
  const from = { x: b.x + 60, y: start === 'bottom' ? b.y + b.height - 80 : b.y + b.height / 2 }
  await dragBetween(page, from, { x: from.x + d.dx, y: from.y + d.dy })
}

// ---- Persistence helpers: they work on the real OPFS files, with no hook in the app. ----

const damagedSceneIds = new WeakMap<Page, string>()

/** The id of the scene the app last opened. */
async function lastSceneId(page: Page): Promise<string> {
  const id = await page.evaluate(() => localStorage.getItem('light-studio:lastSceneId'))
  if (!id) throw new Error('No last scene id in localStorage')
  return id
}

/** Overwrites the stored text of the last opened scene with `{`, and remembers which scene that was. */
export async function corruptStoredScene(page: Page): Promise<void> {
  const id = await lastSceneId(page)
  damagedSceneIds.set(page, id)
  await writeStoredScene(page, id, '{')
}

/** The stored text of the scene `corruptStoredScene` damaged, or else of the last opened scene. */
export async function readStoredScene(page: Page): Promise<string> {
  const id = damagedSceneIds.get(page) ?? (await lastSceneId(page))
  return page.evaluate((sceneId) => (window as unknown as WithStorage).__e2eStorage.readScene(sceneId), id)
}

export type StoredNode = { name: string; visible: boolean; transform: { position: { x: number; y: number; z: number } } }

/**
 * Waits until the autosave has written every change so far (the save indicator reads "Saved"). An edit marks the scene unsaved at once and
 * the write follows about a second later, so a test that reads storage right after an edit must wait for it: frames can settle sooner.
 */
export async function savedToStorage(page: Page, timeout = 10_000): Promise<void> {
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ }).first()).toBeAttached({ timeout })
}

/** The nodes of the last opened scene as stored in OPFS, or [] while it cannot be read yet. */
export async function storedNodes(page: Page): Promise<StoredNode[]> {
  try {
    return Object.values(JSON.parse(await readStoredScene(page)).nodes as Record<string, StoredNode>)
  } catch {
    return []
  }
}

/** While on, every write of a scene or asset to storage rejects with a QuotaExceededError. */
export async function failStorageWrites(page: Page, on: boolean): Promise<void> {
  await page.evaluate((fail) => (window as unknown as WithStorage).__e2eStorage.failWrites(fail), on)
}

/** From now on every removal from storage fails (deleting a scene then fails: the session gives the scene up, read-only). */
export async function failStorageDeletes(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.failDeletes())
}

/** How many writes `failStorageWrites` has refused so far. */
export function failedWrites(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.failedWrites())
}

// ---- Model helpers ----

/** Ids of the stored blobs (OPFS `assets/`, or the IndexedDB asset store). */
export function storedAssetIds(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.assetIds())
}

/** Deletes every stored blob directly in storage, so the scene's model files are gone. */
export function removeStoredAssets(page: Page): Promise<void> {
  return page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.removeAssets())
}

/** A file for `setInputFiles`. Path or payload, the page gets the same file. */
export type InputFile = string | { name: string; mimeType: string; buffer: Buffer }

/**
 * Playwright's WebKit on Windows gives the page a file chosen by path that it then cannot always read (`arrayBuffer()` rejects with a
 * NotFoundError, now and then under load). On that project a file is given by its bytes instead.
 */
export function asInputFile(page: Page, file: InputFile): InputFile {
  if (typeof file !== 'string' || cdpAvailable(page)) return file
  return { name: path.basename(file), mimeType: 'application/octet-stream', buffer: readFileSync(file) }
}

/** Imports a file through the model file input (the one the Set ring's "Import model" opens). */
export async function importModel(page: Page, file: string): Promise<void> {
  const input = page.getByLabel('Import model', { exact: true })
  await expect(input).toBeEnabled() // storage has opened
  await input.setInputFiles(asInputFile(page, file))
}

type MemoryHook = {
  rendererMemory(): { geometries: number; textures: number }
  cacheStats(): { models: number; references: number }
}

export async function rendererMemory(page: Page): Promise<{ geometries: number; textures: number }> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: MemoryHook }).__lightStudioE2E.rendererMemory())
}

export async function cacheStats(page: Page): Promise<{ models: number; references: number }> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: MemoryHook }).__lightStudioE2E.cacheStats())
}

/** How many environment images the asset cache holds, and the references on them. */
export async function environmentStats(page: Page): Promise<{ environments: number; references: number }> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { environmentStats(): { environments: number; references: number } } }).__lightStudioE2E.environmentStats())
}

// ---- Lighting helpers ----

export const FLOAT_TARGETS_MISSING = 'float render targets are unavailable in this browser'

/**
 * For the photometric accuracy tests, given whether a luminance reading came back null (no float render targets). On the `desktop` project
 * float render targets are required, so a missing reading fails the test with a clear message: a browser or CI change must not turn every
 * proof into a green skip. On the other projects the test is skipped, with the reason recorded.
 */
export function requireFloatTargets(missing: boolean): void {
  if (!missing) return
  failOnDesktopWithoutFloatTargets()
  test.skip(true, FLOAT_TARGETS_MISSING)
}

/**
 * Like `requireFloatTargets` for a test that goes on without its luminance assertions where float render targets are missing: fails on
 * `desktop`, and elsewhere records that those assertions were left out.
 */
export function noteMissingFloatTargets(missing: boolean): void {
  if (!missing) return
  failOnDesktopWithoutFloatTargets()
  test.info().annotations.push({ type: 'note', description: `${FLOAT_TARGETS_MISSING}: the luminance assertions were left out` })
}

function failOnDesktopWithoutFloatTargets(): void {
  if (test.info().project.name === 'desktop') throw new Error('Float render targets are required for the accuracy tests on the desktop project, and this browser has none.')
}

/**
 * The linear scene luminance (before exposure and tone mapping) at a page point, or at a node's origin when `at` is a node id, once
 * three consecutive readings agree so a pending React update cannot be caught half way. Null when the browser has no float render targets.
 */
export async function luminanceAt(page: Page, at: Point | string): Promise<number | null> {
  await dofPresented(page)
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  type Hook = { luminanceAt(p: Point): number | null; luminanceOfNode(id: string): number | null }
  // The canvas is its own React root: let it commit what the last edit changed (a few frames) before reading.
  const read = () =>
    page.evaluate(async (target) => {
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r))
      const hook = (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E
      return typeof target === 'string' ? hook.luminanceOfNode(target) : hook.luminanceAt(target)
    }, at)
  let last = await read()
  if (last === null) return null
  let value = last
  let agreeing = 0
  await expect
    .poll(async () => {
      value = (await read()) ?? NaN
      agreeing = Math.abs(value - last!) <= 1e-9 + 1e-6 * Math.abs(last!) ? agreeing + 1 : 0
      last = value
      return agreeing >= 2
    }, { timeout: 20_000 })
    .toBe(true)
  return value
}

/** How often the shadow cameras were refitted, and the renderer's shadow-map settings. */
export function shadowStats(page: Page): Promise<{ fits: number; autoUpdate: boolean; enabled: boolean }> {
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { shadowStats(): { fits: number; autoUpdate: boolean; enabled: boolean } } }).__lightStudioE2E.shadowStats())
}

/**
 * The linear scene luminance at a world point, located with the camera each frame is rendered with, once three consecutive readings agree.
 * Null when the browser has no float render targets.
 */
export async function luminanceAtWorld(page: Page, world: { x: number; y: number; z: number }): Promise<number | null> {
  await dofPresented(page)
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  type Hook = { luminanceAtWorld(w: unknown): number | null }
  const read = () =>
    page.evaluate(async (w) => {
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r))
      return (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.luminanceAtWorld(w)
    }, world)
  let last = await read()
  if (last === null) return null
  let value = last
  let agreeing = 0
  await expect
    .poll(async () => {
      value = (await read()) ?? NaN
      agreeing = Math.abs(value - last!) <= 1e-9 + 1e-6 * Math.abs(last!) ? agreeing + 1 : 0
      last = value
      return agreeing >= 2
    }, { timeout: 20_000 })
    .toBe(true)
  return value
}

/** Where a world point is on the page, for the camera as it is now (needs `/?e2e`). */
export async function screenPointAtWorld(page: Page, world: { x: number; y: number; z: number }): Promise<Point> {
  const handle = await page.waitForFunction((w) => (window as unknown as { __lightStudioE2E?: { screenPointAt(w: unknown): Point } }).__lightStudioE2E?.screenPointAt(w) ?? null, world)
  return (await handle.jsonValue()) as Point
}

/** How many frames the viewport has rendered so far. */
export function frameCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { frameCount(): number } }).__lightStudioE2E.frameCount())
}

/**
 * Waits until the camera view shows what it will show: not while depth of field is pending (its first frame presents the image without it
 * while its programs compile; the blurred frame follows). Every read of the camera view's pixels waits for this.
 */
export async function dofPresented(page: Page, timeout = 20_000): Promise<void> {
  // (A page opened without ?e2e has no hook and nothing to wait for.)
  await page.waitForFunction(
    () => {
      const w = window as unknown as { __lightStudioE2E?: { dofPending(): boolean } }
      if (!new URLSearchParams(window.location.search).has('e2e')) return true
      return w.__lightStudioE2E !== undefined && !w.__lightStudioE2E.dofPending()
    },
    null,
    { timeout },
  )
}

/**
 * Waits until the viewport stops rendering frames (a run of 60 display frames, about a second, in which none was rendered: the canvas can
 * still be re-measured once after a layout change) and depth of field is not pending.
 */
export async function settled(page: Page, timeout = 20_000): Promise<number> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  await dofPresented(page, timeout)
  let last = -1
  await expect
    .poll(async () => {
      const before = await frameCount(page)
      await page.evaluate(() => new Promise<void>((r) => { let n = 0; const f = () => (++n >= 60 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) }))
      const same = (await frameCount(page)) === before
      last = before
      return same && !(await page.evaluate(() => (window as unknown as { __lightStudioE2E: { dofPending(): boolean } }).__lightStudioE2E.dofPending()))
    }, { timeout })
    .toBe(true)
  return last
}

/** Lets `n` display frames pass (about a second at 60 Hz) and returns how many frames the viewport rendered meanwhile. */
export async function framesRenderedDuring(page: Page, displayFrames = 60): Promise<number> {
  const before = await frameCount(page)
  await page.evaluate((n) => new Promise<void>((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) }), displayFrames)
  return (await frameCount(page)) - before
}

// ---- Layout helpers ----

/** Call before `page.goto`: from then on every distinct bounding rectangle of the canvas, seen on any display frame, is recorded. */
export async function watchCanvasRect(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __canvasRects: string[] }).__canvasRects = seen
    const frame = () => {
      const canvas = document.querySelector('canvas')
      if (canvas) {
        const r = canvas.getBoundingClientRect()
        const key = JSON.stringify([r.x, r.y, r.width, r.height])
        if (seen[seen.length - 1] !== key) seen.push(key)
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

/** The distinct canvas rectangles `watchCanvasRect` has seen, as `[x, y, width, height]` in the order they occurred. */
export async function canvasRectsSeen(page: Page): Promise<number[][]> {
  const seen = await page.evaluate(() => (window as unknown as { __canvasRects: string[] }).__canvasRects)
  return seen.map((s) => JSON.parse(s) as number[])
}

/** Lets `n` display frames pass. */
export function displayFrames(page: Page, n: number): Promise<void> {
  return page.evaluate((count) => new Promise<void>((r) => { let i = 0; const f = () => (++i >= count ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) }), n)
}

/** File names in the stored `scenes` directory (on IndexedDB, `<id>.scene.json` for each stored scene). */
export function storedSceneFiles(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as WithStorage).__e2eStorage.sceneFiles())
}

/** The id of the scene the app last opened, from the page's local storage. */
export function lastOpenedSceneId(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('light-studio:lastSceneId'))
}

// ---- Held drags ----

export type HeldDrag = { moveTo(p: Point): Promise<void>; release(): Promise<void> }

/** Presses at `from` (a finger on touch projects, the mouse on desktop) and returns handles to move and release, so a test can look at the page while the pointer is still down. */
export async function holdDrag(page: Page, from: Point): Promise<HeldDrag> {
  if ((await isTouch(page)) && cdpAvailable(page)) {
    const finger = await onePointer(page)
    await finger.down(from)
    return { moveTo: (p) => finger.move(p), release: () => finger.up() }
  }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  return { moveTo: (p) => page.mouse.move(p.x, p.y, { steps: 6 }), release: () => page.mouse.up() }
}

/** How many press-and-holds the editor view has acted on (`lastHold`, needs `/?e2e`). */
export function holdCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { lastHold(): { count: number } } }).__lightStudioE2E.lastHold().count)
}

/**
 * A press-and-hold at `p`: on touch projects a finger pressed and held still for `ms` (through the DevTools protocol), and lifted once the
 * app has taken the hold (so a busy page cannot turn it into a slow tap); on desktop a right-click, which stands for it there.
 */
export async function holdAt(page: Page, p: Point, ms = 600): Promise<void> {
  if (!(await isTouch(page))) {
    await page.mouse.click(p.x, p.y, { button: 'right' })
    return
  }
  const before = await holdCount(page)
  const finger = await onePointer(page)
  await finger.down(p)
  const start = Date.now()
  // Held for `ms` and until the app has taken the hold: the time the finger stays down is the gesture itself.
  await expect.poll(async () => Date.now() - start >= ms && (await holdCount(page)) > before, { intervals: [50] }).toBe(true)
  await finger.up()
}

/** The page position of a gizmo handle of a node in the gizmo's current mode. */
export async function gizmoHandleAt(page: Page, nodeId: string, handle: string): Promise<Point> {
  const p = (await (
    await page.waitForFunction(
      ([id, h]) => (window as unknown as { __lightStudioE2E?: E2EHook }).__lightStudioE2E?.gizmoHandlePoint(id!, h!) ?? null,
      [nodeId, handle],
    )
  ).jsonValue()) as Point
  if (cdpAvailable(page)) return p
  // Playwright's WebKit presses the mouse at whole pixels: a point on a thin ring rounded inwards lands on the trackball inside it. The
  // nearest whole pixel (within 3 px) that still picks the handle stands for it.
  const whole = await page.evaluate(
    ([at, h]) => {
      const hook = (window as unknown as { __lightStudioE2E: { gizmoHandleAtPoint(p: Point): string | null } }).__lightStudioE2E
      const found: Point[] = []
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const q = { x: Math.round(at.x) + dx, y: Math.round(at.y) + dy }
          if (hook.gizmoHandleAtPoint(q) === h) found.push(q)
        }
      return found.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y))[0] ?? null
    },
    [p, handle] as const,
  )
  return whole ?? p
}

type World = { x: number; y: number; z: number }

/**
 * A point on the line `origin + t * dir` (world space) where a press picks the gizmo's `handle` in its current mode: the middle of the run
 * of t, in steps of 0.01, whose page points pick it. A drag along the line's page projection then has an exact expected outcome.
 */
export async function gizmoHandleAlong(page: Page, origin: World, dir: World, handle: string): Promise<World> {
  const ts = await page.evaluate(
    ([o, d, h]) => {
      const hook = (window as unknown as { __lightStudioE2E: { screenPointAt(w: World): Point; gizmoHandleAtPoint(p: Point): string | null } }).__lightStudioE2E
      const hits: number[] = []
      for (let i = 1; i <= 400; i++) {
        const t = i / 100
        if (hook.gizmoHandleAtPoint(hook.screenPointAt({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t })) === h) hits.push(t)
      }
      return hits
    },
    [origin, dir, handle] as const,
  )
  const t = ts[Math.floor(ts.length / 2)]
  if (t === undefined) throw new Error(`no ${handle} handle along ${JSON.stringify(dir)} from ${JSON.stringify(origin)}`)
  return { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t }
}

/**
 * Drags from `from` to `to` in 12 steps with a press that no hover came before: a finger on touch projects; on desktop a mouse press
 * dispatched at `from` with no move there first (the mouse rests where a handle appears, or reaches it and presses within one frame).
 */
export async function dragWithoutHover(page: Page, from: Point, to: Point): Promise<void> {
  if (await underDrawer(page, [from, to])) return clearOfDrawer(page, [from, to], () => dragWithoutHover(page, from, to))
  if (await isTouch(page)) return dragBetween(page, from, to)
  const steps = 12
  const cdp = await page.context().newCDPSession(page)
  const mouse = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', p: Point, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  await mouse('mousePressed', from, 1)
  for (let i = 1; i <= steps; i++) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, 1)
  await mouse('mouseReleased', to, 0)
  await cdp.detach()
}

/** True when some pixel within `radius` of the page point is clearly red (a red wireframe line, which is one pixel wide), from a real screenshot. */
export async function redPixelNear(page: Page, p: Point, radius = 4): Promise<boolean> {
  await dofPresented(page)
  const x = Math.max(0, Math.round(p.x) - radius)
  const y = Math.max(0, Math.round(p.y) - radius)
  const base64 = (await page.screenshot({ clip: { x, y, width: radius * 2 + 1, height: radius * 2 + 1 }, style: SCENE_ONLY })).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    for (let i = 0; i < d.length; i += 4) if (d[i]! - Math.max(d[i + 1]!, d[i + 2]!) > 60) return true
    return false
  }, base64)
}

/** True when some pixel within `radius` of the page point is within `tolerance` (per channel) of `colour`, from a real screenshot. A one-pixel line can land beside the projected point. */
export async function colourPixelNear(page: Page, p: Point, colour: [number, number, number], radius = 3, tolerance = 40): Promise<boolean> {
  await dofPresented(page)
  const x = Math.max(0, Math.round(p.x) - radius)
  const y = Math.max(0, Math.round(p.y) - radius)
  const base64 = (await page.screenshot({ clip: { x, y, width: radius * 2 + 1, height: radius * 2 + 1 }, style: SCENE_ONLY })).toString('base64')
  return page.evaluate(
    async ([b64, want, tol]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64 as string}`)).blob())
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      const w = want as number[]
      for (let i = 0; i < d.length; i += 4) if ([0, 1, 2].every((k) => Math.abs(d[i + k]! - w[k]!) <= (tol as number))) return true
      return false
    },
    [base64, colour, tolerance] as const,
  )
}

/** The mean brightness (Rec. 709 weights on the displayed sRGB values, 0 to 1) of the canvas as it looks on the page, from a real screenshot. */
export async function frameBrightness(page: Page): Promise<number> {
  await dofPresented(page)
  const base64 = (await page.locator('canvas').screenshot({ style: SCENE_ONLY })).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
    return sum / (d.length / 4) / 255
  }, base64)
}

// ---- Taps under load ----

/**
 * Waits until the page's main thread has had no long task (over 50 ms) for `quietMs`. Software WebGL can keep it busy for seconds at a time,
 * and Chromium reads a touch whose start and end reach a busy page more than about half a second apart as a long press, which makes no click.
 */
export async function waitForQuietMainThread(page: Page, quietMs = 300): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __lastBusyEnd?: number }
    if (w.__lastBusyEnd !== undefined) return
    w.__lastBusyEnd = performance.now()
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__lastBusyEnd = Math.max(w.__lastBusyEnd ?? 0, e.startTime + e.duration)
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      // No long-task entries here: a display frame that took long stands in for one.
      let last = performance.now()
      const frame = (t: number) => {
        if (t - last > 100) w.__lastBusyEnd = t
        last = t
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }
  })
  await expect
    .poll(() => page.evaluate((q) => performance.now() - ((window as unknown as { __lastBusyEnd: number }).__lastBusyEnd ?? 0) > q, quietMs), { timeout: 30_000 })
    .toBe(true)
}

// ---- Views (editor, camera, split) ----

export type PageRect = { x: number; y: number; width: number; height: number }
export type ViewRects = { editor: PageRect | null; camera: PageRect | null; gate: PageRect | null; arrangement: string | null; pixelRatio: number }

/** The views' rectangles on the page (CSS px) as the last frame drew them; waits for the first frame. */
export async function viewRects(page: Page): Promise<ViewRects> {
  const handle = await page.waitForFunction(() => {
    const hook = (window as unknown as { __lightStudioE2E?: { viewRects(): ViewRects } }).__lightStudioE2E
    const r = hook?.viewRects()
    return r && r.arrangement !== null ? r : null
  })
  return (await handle.jsonValue()) as ViewRects
}

/**
 * Chooses a view layout with the Camera ring (the screen stays in the Camera stage) and waits until a frame has drawn it (`timeout` ms, 10 s by default: the first frame that shows a
 * camera view with depth of field allocates and runs every pass, which takes over a second on the software renderer and, under the full
 * parallel suite, occasionally more than 5 s).
 */
export async function chooseLayout(page: Page, layout: 'Editor view' | 'Camera view' | 'Split view', timeout = 10_000): Promise<ViewRects> {
  await press(page, layout)
  const want = layout === 'Editor view' ? 'editor' : layout === 'Camera view' ? 'camera' : 'split'
  await expect.poll(async () => (await editorState(page)).viewLayout).toBe(want)
  // The control shows it (as the toolbar's button was pressed): the Camera stage's Options item is checked.
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  await expect(ringItem(optionsMenu(page), layout)).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(optionsMenu(page)).toHaveCount(0)
  await expect
    .poll(async () => {
      const r = await viewRects(page)
      // Split: both views side by side or stacked (the Camera stage's inset, which it may show first, also has both).
      return want === 'editor' ? r.camera === null : want === 'camera' ? r.editor === null && r.camera !== null : r.editor !== null && r.camera !== null && r.arrangement !== 'inset'
    }, { timeout })
    .toBe(true)
  return viewRects(page)
}

/** Where a world point lands in the camera view on the page, or null without a camera view. */
export async function cameraScreenPointAtWorld(page: Page, world: { x: number; y: number; z: number }): Promise<Point | null> {
  return page.evaluate((w) => (window as unknown as { __lightStudioE2E: { cameraScreenPointAtWorld(w: unknown): Point | null } }).__lightStudioE2E.cameraScreenPointAtWorld(w), world)
}

/** The page's pixels in a rectangle (whole CSS px), from a real screenshot, as RGBA rows from the top. */
export async function pagePixels(page: Page, r: PageRect): Promise<{ width: number; height: number; data: number[] }> {
  await dofPresented(page)
  const clip = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
  const base64 = (await page.screenshot({ clip, style: SCENE_ONLY })).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    return { width: c.width, height: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) }
  }, base64)
}

/** True when some pixel within `radius` of p is clearly red (red well above green and blue). */
export async function reddishNear(page: Page, p: Point, radius = 4): Promise<boolean> {
  await dofPresented(page)
  const px = await pagePixels(page, { x: p.x - radius, y: p.y - radius, width: radius * 2 + 1, height: radius * 2 + 1 })
  for (let i = 0; i < px.data.length; i += 4) {
    const [r, g, b] = [px.data[i]!, px.data[i + 1]!, px.data[i + 2]!]
    if (r >= 40 && r > 2 * g && r > 2 * b) return true
  }
  return false
}

/**
 * Several fingers on a touch project, through the DevTools protocol (`Input.dispatchTouchEvent`). A press or a move sends every finger
 * down; a lift sends `touchEnd` with that one finger (measured: Chromium then releases just it; leaving a finger out of a move does not).
 */
export async function fingers(page: Page): Promise<{ down(id: number, p: Point): Promise<void>; move(id: number, p: Point): Promise<void>; up(id: number): Promise<void>; done(): Promise<void> }> {
  needsMultiTouch(page)
  const cdp = await page.context().newCDPSession(page)
  const active = new Map<number, Point>()
  const points = () => [...active].map(([id, p]) => ({ x: p.x, y: p.y, id }))
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }).then(() => undefined)
  return {
    async down(id, p) {
      active.set(id, p)
      await send('touchStart', points())
    },
    async move(id, p) {
      active.set(id, p)
      await send('touchMove', points())
    },
    async up(id) {
      const p = active.get(id)
      if (!p) return
      active.delete(id)
      await send('touchEnd', [{ x: p.x, y: p.y, id }])
    },
    async done() {
      if (active.size) {
        active.clear()
        await send('touchEnd', [])
      }
      await cdp.detach()
    },
  }
}

/** An empty scene: storage cleared, the app opened with `/?e2e`, and the scene entered. */
export async function freshScene(page: Page): Promise<void> {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await page.goto('/?e2e')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
}

// ---- Scenes written straight into storage ----

/**
 * Opens `doc` (a whole scene document) as the app's scene: clears storage, writes it where the app keeps scenes (`writeStoredScene`), points the
 * next boot at it and reloads with `/?e2e`. For scenes whose exact geometry a test depends on.
 */
export async function openSceneDocument(page: Page, doc: { metadata: { title: string } }): Promise<void> {
  await page.goto('/?e2e')
  // Booted first: the app remembers the scene it opened, which must not overwrite the pointer written here.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await writeStoredScene(page, 'e2e-scene', JSON.stringify(doc))
  await page.evaluate(() => localStorage.setItem('light-studio:lastSceneId', 'e2e-scene'))
  await page.goto('/?e2e')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: `Scene menu: ${doc.metadata.title}` })).toBeVisible()
}

export type QualityTier = 'high' | 'medium' | 'low'

/**
 * Runs this page at a quality tier: the choice is written to `localStorage` (as the Quality control stores it) before every load of the
 * page, so it survives the set-up's `localStorage.clear()` and reloads. Without it a test runs at High (under automation Automatic is High and
 * the start-up timing test does not run: src/engine/qualitySettings.ts). High adds nothing, so a test at High runs exactly as before.
 */
export async function atQualityTier(page: Page, tier: QualityTier): Promise<void> {
  if (tier === 'high') return
  await page.addInitScript((t) => localStorage.setItem('light-studio:quality', t), tier)
}

/** Every tier, High first: a tier-parameterised test is defined once per tier (`tierTitle`, `runAtTier`). */
export const ALL_TIERS: readonly QualityTier[] = ['high', 'medium', 'low']

/** The tiers a tier-parameterised accuracy test runs at on a project: every tier on desktop and the iPad, High only on the Android tablet. */
export function tiersFor(project: string, tiers: readonly QualityTier[] = ALL_TIERS): QualityTier[] {
  // `npm run e2e:quick` and `e2e:changed` run High only; the full run covers Medium and Low.
  if (process.env.LIGHT_STUDIO_QUICK === '1') return tiers.filter((t) => t === 'high')
  return project === 'desktop' || project === 'ipad' ? [...tiers] : tiers.filter((t) => t === 'high')
}

/** The title suffix of a tier-parameterised test: nothing at High (its title is the test's title before the tiers), else ", at Low quality". */
export function tierTitle(tier: QualityTier): string {
  return tier === 'high' ? '' : `, at ${tier === 'medium' ? 'Medium' : 'Low'} quality`
}

/** The start of a tier-parameterised test: skipped where the tier does not run (`tiersFor`), otherwise the page is put at the tier. */
export async function runAtTier(page: Page, tier: QualityTier, tiers: readonly QualityTier[] = ALL_TIERS): Promise<void> {
  const project = test.info().project.name
  test.skip(!tiersFor(project, tiers).includes(tier), `${tier === 'medium' ? 'Medium' : 'Low'} quality runs on the desktop and iPad projects only (High runs on every project)`)
  await atQualityTier(page, tier)
}

// ---- The stage screen (M3) ----

export type SceneNodeInfo = { id: string; name: string; kind: string; visible: boolean; position: World; color: string | null }

/**
 * Waits for the selected model's Size (m) fields to show its loaded size (they show a dash until its file has loaded: size-in-metres design).
 * `metres` is the shown text of Width, Depth and Height, in that order.
 */
export async function expectModelSize(page: Page, metres: [string, string, string]): Promise<void> {
  for (const [i, label] of (['Width', 'Depth', 'Height'] as const).entries()) await expect(page.getByLabel(label, { exact: true })).toHaveValue(metres[i]!)
}

/** An empty scene (`/?e2e`), storage cleared, its first frames drawn and settled. */
export async function freshNewLayout(page: Page): Promise<void> {
  await page.goto('/?e2e')
  // Let the app finish opening storage first: clearing it mid-boot races the app's own writes (NoModificationAllowed).
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await page.goto('/?e2e')
  // The ring's model picker (hidden) is enabled once storage has opened.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await settled(page)
}

/** The scene's nodes as the document holds them (needs `/?e2e`). */
export async function sceneNodes(page: Page): Promise<SceneNodeInfo[]> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneNodes(): SceneNodeInfo[] } }).__lightStudioE2E.sceneNodes())
}

/** The selection, stage and drawer state (needs `/?e2e`). */
export type EditorStateInfo = { selectedId: string | null; stage: string; drawer: string; projection: string; viewLayout: string; insetSwapped: boolean; viewMode: string; clay: boolean; depthOfField: boolean; falseColour: boolean; gizmoMode: string }
export async function editorState(page: Page): Promise<EditorStateInfo> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(() => (window as unknown as { __lightStudioE2E: { editorState(): EditorStateInfo } }).__lightStudioE2E.editorState())
}

/** The id of the node named `name` (from the document: the stage screen shows no hierarchy unless asked). */
export async function nodeIdNamed(page: Page, name: string): Promise<string> {
  const n = (await sceneNodes(page)).find((x) => x.name === name)
  if (!n) throw new Error(`No node named ${name}`)
  return n.id
}

/** Opens the add ring with the round Add button and picks `item` on it. */
export async function addFromAddButton(page: Page, item: string): Promise<void> {
  // The Camera stage's Add button adds a camera at once (rings-add-only design, rule 3).
  if (item === 'Camera') return activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  const ring = page.getByRole('menu', { name: 'Add', exact: true })
  await expect(ring).toBeVisible()
  await activate(page, ring.getByRole('menuitem', { name: item, exact: true }))
  await expect(ring).toHaveCount(0)
}

/** Taps empty scene near the bottom left of the canvas (clear of the top bar, the drawer and the Add button): deselects. */
export async function tapEmptyScene(page: Page): Promise<void> {
  const b = (await page.locator('canvas').boundingBox())!
  await tapAt(page, { x: b.x + 40, y: b.y + b.height - 40 })
}

/** The Transform bar (Fine and Snap), beside the Add button while an object is selected and the scene can be edited. */
export const transformBar = (page: Page): Locator => page.getByRole('group', { name: 'Transform', exact: true })

/** Sets one of the Transform bar's toggles, pressing it only when it is not already as asked. */
async function setBarToggle(page: Page, name: 'Fine' | 'Snap', on: boolean): Promise<void> {
  const toggle = transformBar(page).getByRole('button', { name, exact: true })
  if ((await toggle.getAttribute('aria-pressed')) !== String(on)) await activate(page, toggle)
  await expect(toggle).toHaveAttribute('aria-pressed', String(on))
}

/**
 * Turns snapping on or off (off by default). With an object selected, through the Transform bar's Snap; with nothing selected (no bar),
 * through the Set or Light stage's Options menu's Snap settings (the Snap toggle), then closes them. Selects nothing.
 */
export async function setSnap(page: Page, on: boolean): Promise<void> {
  if (await transformBar(page).isVisible()) return setBarToggle(page, 'Snap', on)
  // The Camera stage's Options menu has no Snap settings: the Set stage's, and back.
  const before = await currentStage(page)
  if (before === 'camera') await inStage(page, 'set')
  await pickOption(page, 'Snap settings')
  const sheet = page.getByRole('region', { name: 'Snap settings', exact: true })
  const toggle = sheet.getByRole('button', { name: 'Snap', exact: true })
  if ((await toggle.getAttribute('aria-pressed')) !== String(on)) await activate(page, toggle)
  await expect(toggle).toHaveAttribute('aria-pressed', String(on))
  await activate(page, sheet.getByRole('button', { name: 'Close snap settings', exact: true }))
  await expect(sheet).toHaveCount(0)
  if (before === 'camera') await inStage(page, 'camera')
}

/** Turns Fine on or off with the Transform bar's Fine (shown while an object is selected: select one first). Selects nothing. */
export async function setFine(page: Page, on: boolean): Promise<void> {
  await expect(transformBar(page), 'Fine is on the Transform bar, shown while an object is selected').toBeVisible()
  await setBarToggle(page, 'Fine', on)
}

/**
 * Turns "Bounce light" (M3 Task 5c, on in every new scene; a migrated one has it off) off in the environment's drawer, and closes it: for
 * tests that measure the direct light alone (its photometric accuracy, a colour on a surface), which the floor's and walls' bounce would add to.
 */
export async function bounceOff(page: Page): Promise<void> {
  await openEnvironment(page)
  await uncheck(page, 'Bounce light')
  await closeEnvironment(page)
}
