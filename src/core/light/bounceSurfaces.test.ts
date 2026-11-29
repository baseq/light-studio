import { describe, expect, it } from 'vitest';
import { createBoard, createFrame, createProp, createWall } from '../schema/factory';
import { wallTransform } from '../scene/walls';
import type { Transform } from '../schema/types';
import { boardOccluder, boardSurfaces, boxFaces, frameDiffuser, MODEL_REFLECTANCE, modelSurfaces, propOccluder, propSurfaces, PROP_REFLECTANCE_SHARE, wallSurfaces } from './bounceSurfaces';
import { srgbHexToLinear } from './gels';

const at = (x: number, y: number, z: number, scale = { x: 1, y: 1, z: 1 }): Transform => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale });
const lum = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('bouncing surfaces', () => {
  it('a box has six faces, each on its side with its outward normal and the size of that side', () => {
    const faces = boxFaces({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 2, y: 4, z: 6 });
    expect(faces).toHaveLength(6);
    const top = faces.find((f) => f.face === '+y')!;
    expect(top.centre).toEqual({ x: 0, y: 3, z: 0 });
    expect(top.normal).toEqual({ x: 0, y: 1, z: 0 });
    expect(top.width * top.height).toBe(12);
    const front = faces.find((f) => f.face === '+z')!;
    expect(front.centre).toEqual({ x: 0, y: 1, z: 3 });
    expect(front.width * front.height).toBe(8);
  });

  it('a painted box prop bounces from its six faces at 0.5 x its colour’s luminance, in its colour', () => {
    const box = { ...createProp('box', 'Box 1'), color: '#808080' };
    const faces = propSurfaces(box, at(0, 0.5, 0));
    expect(faces).toHaveLength(6);
    const grey = srgbHexToLinear('#808080');
    for (const f of faces) {
      expect(f.reflectance).toBeCloseTo(PROP_REFLECTANCE_SHARE * lum(grey), 12);
      expect(f.nodeId).toBe(box.id);
      expect(f.twoSided).toBe(false);
    }
  });

  it('a plane bounces from either side; a cylinder from its top only (a square of the disc’s area); a sphere not at all', () => {
    const plane = propSurfaces(createProp('plane', 'Plane 1'), at(0, 1, 0, { x: 2, y: 3, z: 1 }));
    expect(plane).toHaveLength(1);
    expect(plane[0]!.twoSided).toBe(true);
    expect(plane[0]!.width * plane[0]!.height).toBe(6);
    const cyl = propSurfaces(createProp('cylinder', 'Cylinder 1'), at(0, 0.5, 0));
    expect(cyl).toHaveLength(1);
    expect(cyl[0]!.centre.y).toBeCloseTo(1, 12);
    expect(cyl[0]!.width * cyl[0]!.height).toBeCloseTo(Math.PI * 0.25, 12);
    expect(propSurfaces(createProp('sphere', 'Sphere 1'), at(0, 0.5, 0))).toEqual([]);
    expect(propOccluder(createProp('plane', 'Plane 1'), at(0, 1, 0)).half.z).toBeLessThan(0.01);
  });

  it('a wall bounces from every face but the one on the floor, at its colour’s luminance', () => {
    const wall = createWall({ x: -2, z: 0 }, { x: 2, z: 0 }, 'Wall 1')!;
    const faces = wallSurfaces(wall, wallTransform(wall));
    expect(faces).toHaveLength(5);
    expect(faces.some((f) => f.normal.y < -0.5)).toBe(false);
    expect(faces[0]!.reflectance).toBeCloseTo(lum(srgbHexToLinear(wall.color)), 12);
    const big = faces.filter((f) => f.width * f.height > 9.9)
    expect(big).toHaveLength(2); // the two 4 m x 2.5 m sides
  });

  it('an imported model bounces as a neutral fill from its bounding box’s faces (not the bottom)', () => {
    const faces = modelSurfaces('m', { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } });
    expect(faces).toHaveLength(5);
    for (const f of faces) {
      expect(f.reflectance).toBe(MODEL_REFLECTANCE);
      expect(f.color).toEqual({ r: 1, g: 1, b: 1 });
    }
  });

  it('a board bounces from either side at its surface’s reflectance and size; only a black flag stops light', () => {
    const white = createBoard('Bounce board 1');
    const [panel] = boardSurfaces(white, at(0, 1.3, 0));
    expect(panel!.twoSided).toBe(true);
    expect(panel!.reflectance).toBe(0.85);
    expect(panel!.width).toBeCloseTo(1.22, 12);
    expect(panel!.height).toBeCloseTo(1.22, 12);
    // It faces its -Z (the way it is aimed).
    expect(panel!.normal).toEqual({ x: 0, y: 0, z: -1 });
    expect(boardOccluder(white, at(0, 1.3, 0))).toBeNull();
    const gold = boardSurfaces({ ...white, surface: 'gold', size: '12x12' }, at(0, 2, 0))[0]!;
    expect(gold.reflectance).toBe(0.8);
    expect(gold.width).toBeCloseTo(3.66, 12);
    expect(gold.color.r).toBeGreaterThan(gold.color.b);
    const flag = { ...white, surface: 'black' as const };
    expect(boardSurfaces(flag, at(0, 1.3, 0))[0]!.reflectance).toBe(0.04);
    expect(boardOccluder(flag, at(0, 1.3, 0))?.half.x).toBeCloseTo(0.61, 12);
  });
});

describe('diffusion frames (M3 Task 5c-2)', () => {
  it('a frame diffuses through its cloth, its size, facing its -Z, at its material’s transmission (¼ 0.8, ½ 0.65, full 0.5)', () => {
    const frame = createFrame('Diffusion frame 1')
    const d = frameDiffuser(frame, at(0, 1.3, 0))
    expect(d.transmission).toBe(0.5)
    expect(d.width).toBeCloseTo(1.22, 12)
    expect(d.normal).toEqual({ x: 0, y: 0, z: -1 })
    expect(frameDiffuser({ ...frame, material: 'quarter', size: '8x8' }, at(0, 1.3, 0))).toMatchObject({ transmission: 0.8, width: 2.44 })
    expect(frameDiffuser({ ...frame, material: 'half' }, at(0, 1.3, 0)).transmission).toBe(0.65)
  })
})
