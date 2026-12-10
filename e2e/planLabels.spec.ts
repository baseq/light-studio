import { test, expect, activate, openSceneDocument, selectNode, settled } from './helpers.js'

// The plan's labels never print over each other (docs/superpowers/specs/2026-12-10-plan-labels-design.md, UX review m9).

const ID = { x: 0, y: 0, z: 0, w: 1 }
const ONE = { x: 1, y: 1, z: 1 }
type V = { x: number; y: number; z: number }

/** A Fresnel at `at`, aimed at the middle of the set. */
function spot(id: string, name: string, at: V) {
  const target = { x: 0, y: 0.5, z: 0 }
  const yaw = Math.atan2(-(target.x - at.x), -(target.z - at.z))
  const pitch = Math.atan2(target.y - at.y, Math.hypot(target.x - at.x, target.z - at.z))
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)]
  return {
    id, kind: 'light', name, parentId: null, transform: { position: at, rotation: { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp }, scale: ONE }, visible: true,
    lightType: 'spot', enabled: true, colorKelvin: 3200, intensity: 15000, coneDeg: 30, penumbra: 0.2, width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target,
  }
}

const box = { id: 'box', kind: 'prop', name: 'Box 1', parentId: null, transform: { position: { x: 0, y: 0.5, z: 0 }, rotation: ID, scale: ONE }, visible: true, shape: 'box', color: '#808080', surface: 'paint', castShadow: true, receiveShadow: true }

const scene = {
  version: 9,
  metadata: { title: 'Crowd', author: '', created: 1, modified: 1 },
  nodes: Object.fromEntries([box, spot('a', 'Fresnel spot 1', { x: -2, y: 2.5, z: 2 }), spot('b', 'Fresnel spot 2', { x: -2, y: 2.5, z: 2.12 }), spot('c', 'Fresnel spot 3', { x: -1.9, y: 2.5, z: 2.06 })].map((n) => [n.id, n])),
  nodeOrder: ['box', 'a', 'b', 'c'],
  shots: {},
  shotOrder: [],
  assets: {},
  environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 9.5 },
  activeCameraId: null,
  bounds: { width: 20, depth: 20, height: 8 },
  bounce: false,
}

/** Every name and angle the plan draws (not its lengths: the scale bar, distances), with the box the browser drew it in. */
const drawnLabels = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<SVGTextElement>('[data-testid="plan-overlay"] text')]
      .filter((t) => !/ m$/.test(t.textContent ?? ''))
      .map((t) => {
        const b = t.getBoundingClientRect()
        return { text: t.textContent ?? '', x: b.x, y: b.y, width: b.width, height: b.height }
      }),
  )

test('three lights close together: no two labels overlap as drawn, and the selected light’s name and beam are shown', async ({ page }) => {
  await openSceneDocument(page, scene)
  await activate(page, page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name: 'Plan', exact: true }))
  await settled(page)
  await selectNode(page, 'Fresnel spot 3')
  await settled(page)
  const labels = await drawnLabels(page)
  // The halo makes a box a little larger than its letters: 1 px of touching is not an overlap.
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++) {
      const [p, q] = [labels[i]!, labels[j]!]
      const apart = p.x + p.width <= q.x + 1 || q.x + q.width <= p.x + 1 || p.y + p.height <= q.y + 1 || q.y + q.height <= p.y + 1
      expect(apart, `${p.text} / ${q.text}`).toBe(true)
    }
  const texts = labels.map((l) => l.text)
  expect(texts).toContain('Fresnel spot 3')
  expect(texts).toContain('30° beam')
})
