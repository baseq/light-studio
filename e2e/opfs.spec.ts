import { type Page } from '@playwright/test'
import { expect, test } from './helpers.js'

/** What the self-test may leave behind: the OPFS root's entries, the scene files and the IndexedDB databases. */
const leftovers = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const names: string[] = []
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name)
    const scenes: string[] = []
    if (names.includes('scenes')) {
      const dir = await root.getDirectoryHandle('scenes')
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) scenes.push(name)
    }
    const databases = (await indexedDB.databases()).map((d) => d.name ?? '')
    return { root: names, scenes, databases }
  })

test('OPFS storage round-trips in a real browser, in a directory of its own that it removes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.goto('/?storage-test')
  await expect(page.getByTestId('storage-test-result')).toHaveText('ok')
  const left = await leftovers(page)
  expect(left.root).not.toContain('light-studio-self-test')
  expect(left.scenes.filter((n) => n.includes('self-test'))).toEqual([])
})

test('asset storage round-trips on the IndexedDB fallback in a real browser, in databases of its own that it deletes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.goto('/?storage-test&backend=idb')
  await expect(page.getByTestId('storage-test-result')).toHaveText('ok')
  const left = await leftovers(page)
  expect(left.databases.filter((n) => n.includes('self-test'))).toEqual([])
  expect(left.databases).not.toContain('light-studio')
  expect(left.databases).not.toContain('light-studio-assets')
})
