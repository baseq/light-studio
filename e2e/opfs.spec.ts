import { expect, test } from '@playwright/test'

test('OPFS storage round-trips in a real browser', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.goto('/?storage-test')
  await expect(page.getByTestId('storage-test-result')).toHaveText('ok')
})

test('asset storage round-trips on the IndexedDB fallback in a real browser', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop project only')
  await page.goto('/?storage-test&backend=idb')
  await expect(page.getByTestId('storage-test-result')).toHaveText('ok')
})
