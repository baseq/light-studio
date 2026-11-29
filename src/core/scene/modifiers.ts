// Light modifiers you place (M3 Task 5c): bounce boards (and the black flag) and diffusion frames. Both are square panels of a standard size,
// aimed like a light (they face their target: their local -Z points at it), standing on a single pole. These tables are the only place their
// sizes, surfaces and materials live.

/** Panel sizes, by the feet they are sold in (4×4, 8×8, 12×12 ft), with their side in metres. */
export const PANEL_SIZES = [
  { id: '4x4', label: '4×4 ft', metres: 1.22 },
  { id: '8x8', label: '8×8 ft', metres: 2.44 },
  { id: '12x12', label: '12×12 ft', metres: 3.66 },
] as const;

export type PanelSize = (typeof PANEL_SIZES)[number]['id'];
export const PANEL_SIZE_IDS = PANEL_SIZES.map((s) => s.id) as unknown as readonly [PanelSize, ...PanelSize[]];

/**
 * A bounce board's surfaces, in this order: white poly, silver, gold, and black (a flag). `reflectance` is the share of the light it sends
 * back (each side the same); `color` the colour it has (sRGB). Black is the only one that casts shadows of lights: a flag cuts light.
 */
export const BOARD_SURFACES = [
  { id: 'white', label: 'White poly', reflectance: 0.85, color: '#ffffff', castsShadow: false },
  { id: 'silver', label: 'Silver', reflectance: 0.9, color: '#f2f4f7', castsShadow: false },
  { id: 'gold', label: 'Gold', reflectance: 0.8, color: '#f0c36a', castsShadow: false },
  { id: 'black', label: 'Black (flag)', reflectance: 0.04, color: '#111111', castsShadow: true },
] as const;

export type BoardSurface = (typeof BOARD_SURFACES)[number]['id'];
export const BOARD_SURFACE_IDS = BOARD_SURFACES.map((s) => s.id) as unknown as readonly [BoardSurface, ...BoardSurface[]];

/** A diffusion frame's materials, in this order, with the share of the light each lets through. */
export const FRAME_MATERIALS = [
  { id: 'quarter', label: '¼ grid', transmission: 0.8 },
  { id: 'half', label: '½ grid', transmission: 0.65 },
  { id: 'full', label: 'Full grid', transmission: 0.5 },
] as const;

export type FrameMaterial = (typeof FRAME_MATERIALS)[number]['id'];
export const FRAME_MATERIAL_IDS = FRAME_MATERIALS.map((m) => m.id) as unknown as readonly [FrameMaterial, ...FrameMaterial[]];

/** A panel's side in metres (a 4×4 for an unknown size, which validation rejects). */
export function panelMetres(size: PanelSize): number {
  return PANEL_SIZES.find((s) => s.id === size)?.metres ?? PANEL_SIZES[0].metres;
}

/** A board surface's entry (white for an unknown id, which validation rejects). */
export function boardSurface(id: BoardSurface): (typeof BOARD_SURFACES)[number] {
  return BOARD_SURFACES.find((s) => s.id === id) ?? BOARD_SURFACES[0];
}

/** A frame material's transmission (full grid's for an unknown id, which validation rejects). */
export function frameTransmission(id: FrameMaterial): number {
  return FRAME_MATERIALS.find((m) => m.id === id)?.transmission ?? FRAME_MATERIALS[2].transmission;
}

/** How thick a board is drawn (metres), and the height a new board or frame's centre stands at. */
export const BOARD_THICKNESS_M = 0.02;
export const PANEL_HEIGHT_M = 1.3;
