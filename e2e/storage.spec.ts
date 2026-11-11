import { expect, test, type Page } from '@playwright/test'
import { activate, fill, press } from './helpers.js'

const NO_STORAGE = 'This browser is not allowing storage. Your work will not be saved.'

/** The stored text of the last opened scene, read straight from the app's IndexedDB store. */
function readIdbScene(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const id = localStorage.getItem('light-studio:lastSceneId')
    if (!id) return null
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('light-studio')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    try {
      const rec = await new Promise<{ text: string } | undefined>((resolve, reject) => {
        const r = db.transaction('scenes', 'readonly').objectStore('scenes').get(id)
        r.onsuccess = () => resolve(r.result as { text: string } | undefined)
        r.onerror = () => reject(r.error)
      })
      return rec?.text ?? null
    } finally {
      db.close()
    }
  })
}

test('with site data blocked the editor still works, and says nothing is saved', async ({ page }) => {
  await page.addInitScript(() => {
    const deny = () => new DOMException('The user denied permission to access the database.', 'SecurityError')
    StorageManager.prototype.getDirectory = () => Promise.reject(deny())
    IDBFactory.prototype.open = () => {
      throw deny()
    }
  })
  await page.goto('/')
  await expect(page.getByText(NO_STORAGE, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  await fill(page, 'Position X', '1')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1')
})

test('when the storage used before fails to open, the app is read-only and Retry recovers', async ({ page }) => {
  await page.addInitScript(() => {
    // OPFS was used before; now it fails until the test lifts the block.
    localStorage.setItem('light-studio:storageBackend', 'opfs')
    const w = window as unknown as { __blockOpfs: boolean }
    w.__blockOpfs = true
    const real = StorageManager.prototype.getDirectory
    StorageManager.prototype.getDirectory = function (this: StorageManager) {
      return w.__blockOpfs ? Promise.reject(new DOMException('Transient failure', 'UnknownError')) : real.call(this)
    }
  })
  await page.goto('/')
  await expect(page.getByText('Could not open your scene.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
  await page.evaluate(() => ((window as unknown as { __blockOpfs: boolean }).__blockOpfs = false))
  await press(page, 'Retry')
  await expect(page.getByText('Could not open your scene.', { exact: true })).toBeHidden()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
})

/** X positions of every node in the stored scene. */
async function storedXs(page: Page): Promise<number[]> {
  const text = await readIdbScene(page)
  if (!text) return []
  const nodes = JSON.parse(text).nodes as Record<string, { transform: { position: { x: number } } }>
  return Object.values(nodes).map((n) => n.transform.position.x)
}

test('work survives a reload on the IndexedDB backend', async ({ page }) => {
  await page.addInitScript(() => {
    delete (FileSystemFileHandle.prototype as { createWritable?: unknown }).createWritable
  })
  await page.goto('/')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('light-studio:storageBackend'))).toBe('idb')
  await press(page, 'Add')
  await press(page, 'Sphere')
  await fill(page, 'Position X', '2')
  await expect.poll(() => storedXs(page), { timeout: 15_000 }).toEqual([2])
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await activate(page, page.getByRole('treeitem', { name: 'Sphere 1', exact: true }))
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('2')
})
