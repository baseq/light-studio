import type { Locator, Page } from '@playwright/test'

/** Screenshots the element and counts distinct RGB values (decoded in the page, so no image dependency). */
export async function distinctPixelColours(page: Page, element: Locator): Promise<number> {
  const base64 = (await element.screenshot()).toString('base64')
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
