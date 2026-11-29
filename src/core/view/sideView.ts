// The plan's side view (M3 spec 7.5, decision H3): a light or camera and its target seen side-on, along the line between them, to scale.

/** How high a side view's drag may put the object or its target (metres). */
export const SIDE_VIEW_MIN_HEIGHT_M = 0;
export const SIDE_VIEW_MAX_HEIGHT_M = 10;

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

/** Where the side view draws things: pixels per metre (the same both ways, so the tilt is drawn true), the object's x and the floor's y. */
export type SideViewLayout = { scale: number; objectX: number; floorY: number };

/**
 * The layout that fits an object at height `objectHeight` and its target `distance` metres away along the floor at `targetHeight` into a
 * side view of `width` x `height`: one scale for both axes, the pair centred across, the floor along the bottom. Heights count from at least
 * 0.5 m, with a tenth to spare above.
 */
export function sideViewLayout(width: number, height: number, distance: number, objectHeight: number, targetHeight: number): SideViewLayout {
  const across = Math.max(1, width - 2 * SIDE_VIEW_PAD.x);
  const up = Math.max(1, height - SIDE_VIEW_PAD.top - SIDE_VIEW_PAD.bottom);
  const tallest = Math.max(objectHeight, targetHeight, 0.5) * 1.1;
  const scale = Math.min(across / Math.max(distance, 1e-3), up / tallest);
  return { scale, objectX: SIDE_VIEW_PAD.x + (across - distance * scale) / 2, floorY: height - SIDE_VIEW_PAD.bottom };
}

/**
 * The height a vertical drag in the side view gives: `start` raised by the travel up the screen (`fromY` to `toY`, CSS px) at `scale`
 * pixels per metre, snapped to `snapStep` when given, and held to 0 to 10 m.
 */
export function heightFromDrag(start: number, fromY: number, toY: number, scale: number, snapStep: number | null): number {
  let h = start + (fromY - toY) / scale;
  if (snapStep !== null && snapStep > 0) h = Math.round(Math.round((h / snapStep) * 1e9) / 1e9) * snapStep;
  return Math.min(SIDE_VIEW_MAX_HEIGHT_M, Math.max(SIDE_VIEW_MIN_HEIGHT_M, h));
}
