import { rotateVector } from '../scene/aim';
import { boardSurface, BOARD_THICKNESS_M, frameTransmission, panelMetres } from '../scene/modifiers';
import type { BoardNode, FrameNode, PropNode, Quat, Transform, Vec3, WallNode } from '../schema/types';
import type { BounceSurface, Diffuser, Occluder } from './bounce';
import { srgbHexToLinear } from './gels';
import type { LinearRgb } from './kelvin';
import { luminanceOf } from './luminance';

// What bounces light, and what stops it, for the bounce pass (bounce.ts), from the scene's nodes as they stand in the world (their world
// transforms, read from the scene as drawn, so a drag in progress counts). Faces are rectangles; occluders boxes.

/** A prop's reflectance is this share of its colour's luminance (a painted prop is not a perfect diffuser). */
export const PROP_REFLECTANCE_SHARE = 0.5;
/** An imported model bounces as a coarse fill from its bounding box's faces: neutral, at this reflectance. */
export const MODEL_REFLECTANCE = 0.25;

const WHITE: LinearRgb = { r: 1, g: 1, b: 1 };
const AXES: readonly Vec3[] = [
  { x: 1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 },
];
const comp = (v: Vec3, i: number) => (i === 0 ? v.x : i === 1 ? v.y : v.z);
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s + 0, y: a.y * s + 0, z: a.z * s + 0 });
const neg = (a: Vec3): Vec3 => scale(a, -1);

/**
 * The six faces of a box of `size` (metres along its own axes) centred at `centre`, turned by `rotation`: each with its outward normal and the
 * box's next axis along its width.
 */
export function boxFaces(centre: Vec3, rotation: Quat, size: Vec3): { centre: Vec3; normal: Vec3; xAxis: Vec3; width: number; height: number; face: string }[] {
  const out: { centre: Vec3; normal: Vec3; xAxis: Vec3; width: number; height: number; face: string }[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    const n = rotateVector(rotation, AXES[i]!);
    const x = rotateVector(rotation, AXES[j]!);
    for (const s of [1, -1]) {
      out.push({ centre: add(centre, scale(n, (s * comp(size, i)) / 2)), normal: scale(n, s), xAxis: x, width: Math.abs(comp(size, j)), height: Math.abs(comp(size, k)), face: `${s > 0 ? '+' : '-'}${'xyz'[i]}` });
    }
  }
  return out;
}

/** A box as an occluder. */
export function boxOccluder(nodeId: string, centre: Vec3, rotation: Quat, size: Vec3): Occluder {
  return { nodeId, centre, axes: [rotateVector(rotation, AXES[0]!), rotateVector(rotation, AXES[1]!), rotateVector(rotation, AXES[2]!)], half: { x: Math.abs(size.x) / 2, y: Math.abs(size.y) / 2, z: Math.abs(size.z) / 2 } };
}

/** A colour's luminance and hue: reflectance follows the luminance, the bounce's tint the hue. */
function colourOf(hex: string): { luminance: number; color: LinearRgb } {
  const c = srgbHexToLinear(hex);
  return { luminance: luminanceOf(c.r, c.g, c.b), color: c };
}

/**
 * A prop's bouncing faces (`world`: its transform in the world): a box's six, a plane's one (lit on either side), a cylinder's top (as a
 * square of the same area). Spheres and the curved side of a cylinder are left out. Reflectance 0.5 x its colour's luminance, in its colour;
 * a chrome or grey reference ball (a sphere) bounces nothing.
 */
export function propSurfaces(node: PropNode, world: Transform): BounceSurface[] {
  const { luminance, color } = colourOf(node.color);
  const base = { nodeId: node.id, reflectance: PROP_REFLECTANCE_SHARE * luminance, color };
  const { position: p, rotation: q, scale: s } = world;
  if (node.shape === 'box') return boxFaces(p, q, s).map((f) => ({ ...f, ...base, id: `${node.id}:${f.face}`, twoSided: false }));
  if (node.shape === 'plane') {
    // A unit plane in its own XY, facing +Z.
    return [{ ...base, id: `${node.id}:plane`, twoSided: true, centre: p, normal: rotateVector(q, AXES[2]!), xAxis: rotateVector(q, AXES[0]!), width: Math.abs(s.x), height: Math.abs(s.y) }];
  }
  if (node.shape === 'cylinder') {
    // The top: a disc of radius 0.5 at y = 0.5, as a square of the same area.
    const up = rotateVector(q, AXES[1]!);
    const side = 0.5 * Math.sqrt(Math.PI);
    return [{ ...base, id: `${node.id}:top`, twoSided: false, centre: add(p, scale(up, Math.abs(s.y) / 2)), normal: up, xAxis: rotateVector(q, AXES[0]!), width: side * Math.abs(s.x), height: side * Math.abs(s.z) }];
  }
  return [];
}

/** A prop as an occluder: the box around its unit shape (a plane is a sheet 1 mm thick). */
export function propOccluder(node: PropNode, world: Transform): Occluder {
  const s = world.scale;
  return boxOccluder(node.id, world.position, world.rotation, node.shape === 'plane' ? { x: s.x, y: s.y, z: 0.001 } : s);
}

/**
 * A wall's faces (`world`: the unit box's transform, `wallTransform` or as drawn now), in its colour at the reflectance its colour's
 * luminance gives (matte paint, which is what is drawn). The face on the floor is left out.
 */
export function wallSurfaces(node: WallNode, world: Transform): BounceSurface[] {
  const { luminance, color } = colourOf(node.color);
  return boxFaces(world.position, world.rotation, world.scale)
    .filter((f) => f.face !== '-y')
    .map((f) => ({ ...f, id: `${node.id}:${f.face}`, nodeId: node.id, twoSided: false, reflectance: luminance, color }));
}

/** An imported model's coarse fill: its world bounding box's faces (but the bottom), neutral at reflectance 0.25. */
export function modelSurfaces(nodeId: string, box: { min: Vec3; max: Vec3 }): BounceSurface[] {
  const centre = scale(add(box.min, box.max), 0.5);
  const size = { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z };
  return boxFaces(centre, { x: 0, y: 0, z: 0, w: 1 }, size)
    .filter((f) => f.face !== '-y')
    .map((f) => ({ ...f, id: `${nodeId}:${f.face}`, nodeId, twoSided: false, reflectance: MODEL_REFLECTANCE, color: WHITE }));
}

/** A box in the world as an occluder (an imported model's bounding box). */
export function aabbOccluder(nodeId: string, box: { min: Vec3; max: Vec3 }): Occluder {
  return boxOccluder(nodeId, scale(add(box.min, box.max), 0.5), { x: 0, y: 0, z: 0, w: 1 }, { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z });
}

/**
 * A board's panel (its own X and Y, facing its -Z, as an aimed node faces its target), its size in metres times the node's scale. Each side
 * bounces the same way, at its surface's reflectance and colour.
 */
export function boardSurfaces(node: BoardNode, world: Transform): BounceSurface[] {
  const m = panelMetres(node.size);
  const surface = boardSurface(node.surface);
  const { position: p, rotation: q, scale: s } = world;
  return [{ id: `${node.id}:panel`, nodeId: node.id, twoSided: true, reflectance: surface.reflectance, color: srgbHexToLinear(surface.color), centre: p, normal: neg(rotateVector(q, AXES[2]!)), xAxis: rotateVector(q, AXES[0]!), width: m * Math.abs(s.x), height: m * Math.abs(s.y) }];
}

/** A board as an occluder: only a black flag stops light (a white board in front of a light does not black it out). Null for the others. */
export function boardOccluder(node: BoardNode, world: Transform): Occluder | null {
  if (!boardSurface(node.surface).castsShadow) return null;
  const m = panelMetres(node.size);
  const s = world.scale;
  return boxOccluder(node.id, world.position, world.rotation, { x: m * s.x, y: m * s.y, z: BOARD_THICKNESS_M });
}

/** A diffusion frame's cloth: its size in metres times the node's scale, facing its -Z (as it is aimed), letting through its material's share. */
export function frameDiffuser(node: FrameNode, world: Transform): Diffuser {
  const m = panelMetres(node.size);
  const { position: p, rotation: q, scale: s } = world;
  return { id: node.id, nodeId: node.id, transmission: frameTransmission(node.material), centre: p, normal: neg(rotateVector(q, AXES[2]!)), xAxis: rotateVector(q, AXES[0]!), width: m * Math.abs(s.x), height: m * Math.abs(s.y) };
}
