// The plan's side view (M3 spec 7.5, decision H3): a light or camera and its target seen side-on, along the line between them, to scale.

import { snapRelative, type DragScaler } from '../math/fineDrag';

/** How high a side view's drag may put the object or its target (metres). */
export const SIDE_VIEW_MIN_HEIGHT_M = 0;

/** The side view's share of the editor view's width, and its height for its width (held between the limits, CSS px). */
export const SIDE_VIEW_WIDTH_SHARE = 0.36;
const HEIGHT_FOR_WIDTH = 0.5;
const MIN_HEIGHT_PX = 150;
const MAX_HEIGHT_PX = 220;

/** Room left around the drawing (CSS px): at the sides for the height labels, at the top for the tilt, at the bottom under the floor. */
export const SIDE_VIEW_PAD = { x: 58, top: 30, bottom: 22 } as const;

/** The side view's size for an editor view `editorWidth` wide, no wider than `maxWidth` (the part of the scene in view, less margins). */
export function sideViewSize(editorWidth: number, maxWidth: number): { width: number; height: number } {
  const width = Math.max(0, Math.min(editorWidth * SIDE_VIEW_WIDTH_SHARE, maxWidth));
  return { width, height: Math.min(MAX_HEIGHT_PX, Math.max(MIN_HEIGHT_PX, Math.round(width * HEIGHT_FOR_WIDTH))) };
}

/** The least the object and its target are drawn apart across the side view, so both 44 px handles can be reached (CSS px). */
export const SIDE_VIEW_MIN_SEPARATION_PX = 48;

/**
 * Where the side view draws things: pixels per metre (the same both ways, so the tilt is drawn true when they are far enough apart), the
 * object's and the target's x, and the floor's y.
 */
export type SideViewLayout = { scale: number; objectX: number; targetX: number; floorY: number };

/**
 * The layout that fits an object at height `objectHeight` and its target `distance` metres away along the floor at `targetHeight` into a
 * side view of `width` x `height`: one scale for both axes, the pair centred across, the floor along the bottom. Heights count from at least
 * 0.5 m, with a tenth to spare above. A target nearer than `SIDE_VIEW_MIN_SEPARATION_PX` across (straight below, say) is drawn that far
 * aside, so both handles can be reached; its height is still drawn to scale.
 */
export function sideViewLayout(width: number, height: number, distance: number, objectHeight: number, targetHeight: number): SideViewLayout {
  const across = Math.max(1, width - 2 * SIDE_VIEW_PAD.x);
  const up = Math.max(1, height - SIDE_VIEW_PAD.top - SIDE_VIEW_PAD.bottom);
  const tallest = Math.max(objectHeight, targetHeight, 0.5) * 1.1;
  const scale = Math.min(across / Math.max(distance, 1e-3), up / tallest);
  const spread = Math.max(distance * scale, SIDE_VIEW_MIN_SEPARATION_PX);
  const objectX = SIDE_VIEW_PAD.x + (across - spread) / 2;
  return { scale, objectX, targetX: objectX + spread, floorY: height - SIDE_VIEW_PAD.bottom };
}

/** How far the side view keeps from the visible scene's edges, and the room it leaves under it for the Add button (CSS px). */
export const SIDE_VIEW_MARGIN_PX = 16;
export const SIDE_VIEW_ADD_BUTTON_ROOM_PX = 56 + 16;
/** How near (CSS px) to the side view a point it must not cover may be: half a 44 px target. */
const KEEP_CLEAR_PX = 22;

/**
 * Where the side view goes in the visible scene `area` (page CSS px): at its bottom right, above the Add button; at its bottom left instead
 * when that would cover one of `keepClear` (the selected light's or camera's symbol and its target dot, on the page) and the left covers
 * fewer of them.
 */
export function sideViewPlace(
  area: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  keepClear: readonly { x: number; y: number }[],
): { left: number; top: number } {
  const top = area.y + area.height - SIDE_VIEW_MARGIN_PX - SIDE_VIEW_ADD_BUTTON_ROOM_PX - size.height;
  const right = area.x + area.width - SIDE_VIEW_MARGIN_PX - size.width;
  const left = area.x + SIDE_VIEW_MARGIN_PX;
  const covered = (x: number) => keepClear.filter((p) => isCovered({ left: x, top }, size, p)).length;
  const onRight = covered(right);
  return { left: onRight > 0 && covered(left) < onRight ? left : right, top };
}

/** Whether the side view at `place` covers `p` (within half a 44 px target). */
function isCovered(place: { left: number; top: number }, size: { width: number; height: number }, p: { x: number; y: number }): boolean {
  return p.x >= place.left - KEEP_CLEAR_PX && p.x <= place.left + size.width + KEEP_CLEAR_PX && p.y >= place.top - KEEP_CLEAR_PX && p.y <= place.top + size.height + KEEP_CLEAR_PX;
}

/**
 * How far up (CSS px, at least 0) the plan should pan so the side view, placed by {@link sideViewPlace}, covers neither the selected
 * `symbol` nor its `target` (side-view-clear design): the least that puts each covered point just over 22 px above it; only as far as the symbol
 * needs when that would take the symbol or the target within 22 px of the area's top; 0 when the symbol is outside `area`.
 */
export function sideViewClearShift(
  area: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  symbol: { x: number; y: number },
  target: { x: number; y: number },
): number {
  if (symbol.x < area.x || symbol.x > area.x + area.width || symbol.y < area.y || symbol.y > area.y + area.height) return 0;
  const place = sideViewPlace(area, size, [symbol, target]);
  // One pixel past the 22 px edge (which still counts as covered), so the side view does not change corners once it has panned.
  const need = (p: { x: number; y: number }) => (isCovered(place, size, p) ? p.y - (place.top - KEEP_CLEAR_PX) + 1 : 0);
  const both = Math.max(need(symbol), need(target));
  const inView = (p: { x: number; y: number }) => p.y - both >= area.y + KEEP_CLEAR_PX;
  return both > 0 && inView(symbol) && inView(target) ? both : need(symbol);
}

/**
 * The height a vertical drag in the side view gives (fine transform 6, as the plan's other drags): `start` raised by the travel up the
 * screen (`fromY` to `toY`, CSS px) at `pxPerMetre`, a tenth of it with `fine` (through the drag's running `scale`, so Fine turned on or off
 * mid-drag never jumps), in whole steps of `snapStep` from `start` when given (Snap counts from the drag's start, not a grid), and held from
 * the floor to `maxHeight` (the scene's bounds' height).
 */
export function heightFromDrag(
  start: number,
  fromY: number,
  toY: number,
  pxPerMetre: number,
  opts: { snapStep: number | null; scale: DragScaler; fine: boolean },
  maxHeight: number,
): number {
  const h = snapRelative(start, opts.scale.apply((fromY - toY) / pxPerMetre, opts.fine), opts.snapStep);
  return Math.min(maxHeight, Math.max(SIDE_VIEW_MIN_HEIGHT_M, h));
}
