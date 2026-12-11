import { test, expect, fill, nodeNames, press } from './helpers.js'

// UX review m10: a delete and a held value said nothing.
test('a delete says what it did, and its Undo brings the object back', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect.poll(() => nodeNames(page)).toContain('Box 1')
  await press(page, 'Delete')
  await expect.poll(() => nodeNames(page)).not.toContain('Box 1')
  const notice = page.getByRole('status', { name: 'Notice' })
  await expect(notice).toHaveText(/Box 1 deleted/)
  await press(page, 'Undo: Box 1 deleted')
  await expect.poll(() => nodeNames(page)).toContain('Box 1')
  await expect(notice).toHaveCount(0)
})

test('999 typed into Position X is kept inside the set, and the field says so', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position X', '999')
  const x = page.getByLabel('Position X', { exact: true })
  await expect.poll(async () => Number(await x.inputValue())).toBeLessThan(999)
  await expect(page.getByRole('status', { name: 'Position X note' })).toHaveText(`Kept inside the set: ${await x.inputValue()} m`)
})
