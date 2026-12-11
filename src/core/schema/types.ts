import { z } from 'zod';
import { GEL_IDS } from '../light/gels';
import { ModifierSchema } from '../light/modifiers';
import { MAX_EV, MIN_EV } from '../optics/exposure';
import { BOUNDS_LIMITS } from '../scene/bounds';
import { BOARD_SURFACE_IDS, FRAME_MATERIAL_IDS, PANEL_SIZE_IDS } from '../scene/modifiers';
import { WALL_HEIGHT_RANGE, WALL_THICKNESS_RANGE } from '../scene/walls';

export const SCENE_VERSION = 10;

const num = z.number().finite();
const nonEmpty = z.string().refine((s) => s.trim().length > 0, 'must not be blank');

const Vec3Schema = z.object({ x: num, y: num, z: num });
const QuatSchema = z.object({ x: num, y: num, z: num, w: num });
const ScaleSchema = z.object({
  x: num.min(0.001),
  y: num.min(0.001),
  z: num.min(0.001),
});
/**
 * Where a light or camera is aimed (M3 spec 7.6): a point in the same space as its position (its parent's; the world for a node at the top
 * level), or null when it is free. An aimed node's rotation is derived from its position and its target (src/core/scene/aim.ts). A sun or
 * moon keeps its sky placement and is never aimed (its target stays null).
 */
const TargetSchema = Vec3Schema.nullable();
const TransformSchema = z.object({
  position: Vec3Schema,
  rotation: QuatSchema,
  scale: ScaleSchema,
});

export const PropShapeSchema = z.enum(['box', 'sphere', 'cylinder', 'plane']);

const nodeBase = {
  id: z.string().min(1),
  name: nonEmpty,
  parentId: z.string().nullable(),
  transform: TransformSchema,
  visible: z.boolean(),
};

export const SurfaceSchema = z.enum(['paint', 'chrome', 'grey18']);
/**
 * A light's type (scene version 10): a sun (or moon), a Fresnel spot, a bulb, a flat LED panel (an area source; the `softbox` type of
 * version 9 renamed), or a monolight (a bare lamp with a standard reflector, shining as a spot, to which a modifier such as a soft box is
 * fitted).
 */
export const LightTypeSchema = z.enum(['sun', 'spot', 'point', 'panel', 'mono']);
export const ShadowMapSizeSchema = z.union([z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096)]);

/** An sRGB colour as `#rrggbb`. */
const HexColourSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** A gel on a light (src/core/light/gels.ts): none, one from the catalogue, or a custom colour. */
export const GelSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('named'), id: z.enum(GEL_IDS) }),
  z.object({ kind: z.literal('custom'), color: HexColourSchema }),
]);

const PropNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('prop'),
  shape: PropShapeSchema,
  color: HexColourSchema,
  surface: SurfaceSchema,
  castShadow: z.boolean(),
  receiveShadow: z.boolean(),
});

const ModelNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('model'),
  assetId: z.string().min(1),
  castShadow: z.boolean(),
  receiveShadow: z.boolean(),
});

// Fields that exist only on lights, and so may be overridden only for a light.
const lightFields = {
  enabled: z.boolean(),
  colorKelvin: num.min(2000).max(10000),
  intensity: num.min(0),
  coneDeg: num.min(2).max(160),
  penumbra: num.min(0).max(1),
  width: num.min(0.05).max(10),
  height: num.min(0.05).max(10),
  gel: GelSchema,
  /**
   * The modifier fitted to the lamp (src/core/light/modifiers), or null. Only a lamp in `MODIFIER_LAMPS` may hold one; overridden per shot
   * as a whole record.
   */
  modifier: ModifierSchema.nullable(),
};

/** The lamps a modifier can be fitted to: a monolight and a Fresnel spot. A sun, a bulb and a panel hold none. */
export const MODIFIER_LAMPS: readonly LightType[] = ['mono', 'spot'];

const LightNodeSchema = z
  .object({
    ...nodeBase,
    kind: z.literal('light'),
    lightType: LightTypeSchema,
    ...lightFields,
    castShadow: z.boolean(),
    shadowMapSize: ShadowMapSizeSchema,
    target: TargetSchema,
  })
  .superRefine((light, ctx) => {
    if (light.modifier !== null && !MODIFIER_LAMPS.includes(light.lightType)) {
      ctx.addIssue({ code: 'custom', path: ['modifier'], message: `light ${light.id} is a ${light.lightType}, which cannot hold a modifier` });
    }
  });

export const SensorPresetSchema = z.enum(['full-frame', 'super-35', 'micro-four-thirds', 'custom']);
/** The delivery frame shown inside the sensor gate: the whole gate, or a centred frame of that aspect ratio. */
export const FrameGuideSchema = z.enum(['gate', '16:9', '1.85:1', '2.39:1', '4:3']);

// Fields that exist only on cameras. Lengths in millimetres except the focus distance (metres); shutter as an angle at a frame rate.
const cameraFields = {
  focalLength: num.min(8).max(400),
  fNumber: num.min(0.95).max(32),
  focusDistance: num.min(0.1).max(1000),
  iso: num.min(50).max(25600),
  shutterAngle: num.min(1).max(360),
  ndStops: num.min(0).max(10),
  frameGuide: FrameGuideSchema,
};

/** A film camera: a sensor, a lens and an exposure. It looks along its local -Z axis. */
const CameraNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('camera'),
  sensorPreset: SensorPresetSchema,
  sensorWidth: num.min(4).max(70),
  sensorHeight: num.min(4).max(70),
  ...cameraFields,
  frameRate: num.min(1).max(120),
  target: TargetSchema,
});

/** A point on the floor (metres): world X and Z. */
const FloorPointSchema = z.object({ x: num, z: num });

/**
 * A wall (M3 spec 7.5, 7.8): a straight box standing on the floor between two floor points, `height` tall and `thickness` thick, centred on
 * the line between them. Its geometry is its two ends, height and thickness; it has no transform in the document (its 3D transform is derived:
 * src/core/scene/walls.ts `wallTransform`). Always at the top level (no parent, never a parent). Walls drawn as a chain, or whose ends were
 * snapped together, share a corner (ends within 1 mm), which moves both. Not overridable per shot. A wall of no length is refused when the
 * scene is opened (see parse.ts).
 */
const WallNodeSchema = z.object({
  id: nodeBase.id,
  name: nodeBase.name,
  parentId: z.null(),
  visible: z.boolean(),
  kind: z.literal('wall'),
  start: FloorPointSchema,
  end: FloorPointSchema,
  height: num.min(WALL_HEIGHT_RANGE.min).max(WALL_HEIGHT_RANGE.max),
  thickness: num.min(WALL_THICKNESS_RANGE.min).max(WALL_THICKNESS_RANGE.max),
  color: HexColourSchema,
});

/**
 * A bounce board (M3 Task 5c, scene version 9): a square panel of a standard size (4x4, 8x8 or 12x12 ft) on a stand, in white poly, silver,
 * gold or black (a flag, which also cuts light). Placed like an object and aimed like a light: it faces its target (its local -Z points at
 * it). Each side bounces light (src/core/light/bounce.ts).
 */
const BoardNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('board'),
  size: z.enum(PANEL_SIZE_IDS),
  surface: z.enum(BOARD_SURFACE_IDS),
  target: TargetSchema,
});

/**
 * A diffusion frame (M3 Task 5c-2): a square frame of cloth (quarter, half or full grid) of a standard size on a stand, aimed like a light.
 * A light shining through it becomes a large soft source the frame's size, and keeps the rest of its output; the frame casts no shadow.
 */
const FrameNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('frame'),
  size: z.enum(PANEL_SIZE_IDS),
  material: z.enum(FRAME_MATERIAL_IDS),
  target: TargetSchema,
});

// Every light field is always present, so lights are told apart by `lightType`, not by a nested union.
export const SceneNodeSchema = z.discriminatedUnion('kind', [PropNodeSchema, ModelNodeSchema, LightNodeSchema, CameraNodeSchema, WallNodeSchema, BoardNodeSchema, FrameNodeSchema]);

/** Field schemas by node kind, used to validate one field of an edit. */
export const NODE_FIELD_SCHEMAS = {
  prop: PropNodeSchema.shape,
  model: ModelNodeSchema.shape,
  light: LightNodeSchema.shape,
  camera: CameraNodeSchema.shape,
  wall: WallNodeSchema.shape,
  board: BoardNodeSchema.shape,
  frame: FrameNodeSchema.shape,
} as const;

/** Override keys that only a light has. */
export const LIGHT_ONLY_OVERRIDE_KEYS = ['enabled', 'colorKelvin', 'intensity', 'coneDeg', 'penumbra', 'width', 'height', 'gel', 'modifier'] as const;

/** Override keys that only a camera has: the lens and exposure settings a shot may change. The sensor and frame rate are the camera's own. */
export const CAMERA_OVERRIDABLE_KEYS = ['focalLength', 'fNumber', 'focusDistance', 'iso', 'shutterAngle', 'ndStops', 'frameGuide'] as const;

export const OVERRIDABLE_KEYS = [
  'transform', 'visible', 'enabled', 'colorKelvin', 'intensity',
  'coneDeg', 'penumbra', 'width', 'height', 'gel', 'modifier', 'castShadow',
  ...CAMERA_OVERRIDABLE_KEYS, 'target',
] as const;

const NodeOverrideSchema = z.object({
  transform: TransformSchema.optional(),
  visible: z.boolean().optional(),
  enabled: lightFields.enabled.optional(),
  colorKelvin: lightFields.colorKelvin.optional(),
  intensity: lightFields.intensity.optional(),
  coneDeg: lightFields.coneDeg.optional(),
  penumbra: lightFields.penumbra.optional(),
  width: lightFields.width.optional(),
  height: lightFields.height.optional(),
  gel: lightFields.gel.optional(),
  /** The lamp's modifier in this shot, a whole record (null: none in this shot). Only for a lamp in `MODIFIER_LAMPS` (see parse.ts). */
  modifier: lightFields.modifier.optional(),
  castShadow: z.boolean().optional(),
  focalLength: cameraFields.focalLength.optional(),
  fNumber: cameraFields.fNumber.optional(),
  focusDistance: cameraFields.focusDistance.optional(),
  iso: cameraFields.iso.optional(),
  shutterAngle: cameraFields.shutterAngle.optional(),
  ndStops: cameraFields.ndStops.optional(),
  frameGuide: cameraFields.frameGuide.optional(),
  /** A light's or camera's target in this shot (null: free in this shot). */
  target: TargetSchema.optional(),
});

export const AssetEntrySchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  kind: z.enum(['model', 'hdri']),
  name: z.string(),
  /**
   * The loader family the stored bytes are read with, not the file's extension: 'glb' is any glTF 2.0 model, binary (.glb) or a
   * self-contained text .gltf stored as its original bytes (`name` keeps the real file name). A 'gltf' value is not added because a
   * build that reads version 2 without it would refuse the whole scene as invalid.
   */
  ext: z.enum(['glb', 'hdr', 'exr']),
  bytes: num.int().min(0),
  /** Unused: written by early M1 builds, no longer read or written (the image is measured when it loads). Kept so those scenes still parse; removing it needs a migration. */
  upIrradiance: num.min(0).optional(),
});

const EnvironmentSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('builtin'), name: z.string() }),
  z.object({ kind: z.literal('asset'), assetId: z.string() }),
]);

export const EnvironmentSchema = z.object({
  source: EnvironmentSourceSchema,
  illuminanceLux: num.min(0),
  rotationDeg: num,
  showBackground: z.boolean(),
  exposureEv: num.min(MIN_EV).max(MAX_EV),
});

/**
 * The scene's boundaries (M3 Task 5b, scene version 8), in metres: a box centred on the origin, x from -width/2 to width/2, z from -depth/2
 * to depth/2, y from the floor (0) to `height`. Every move keeps what it moves inside (src/core/scene/bounds.ts). Not overridable per shot.
 */
export const BoundsSchema = z.object({
  width: num.min(BOUNDS_LIMITS.width.min).max(BOUNDS_LIMITS.width.max),
  depth: num.min(BOUNDS_LIMITS.depth.min).max(BOUNDS_LIMITS.depth.max),
  height: num.min(BOUNDS_LIMITS.height.min).max(BOUNDS_LIMITS.height.max),
});

const ShotSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  notes: z.string(),
  cameraId: z.string().nullable(),
  overrides: z.record(z.string(), NodeOverrideSchema),
});

export const SceneDocumentSchema = z.object({
  version: z.literal(SCENE_VERSION),
  metadata: z.object({
    title: nonEmpty,
    author: z.string(),
    created: num,
    modified: num,
  }),
  nodes: z.record(z.string(), SceneNodeSchema),
  nodeOrder: z.array(z.string()),
  shots: z.record(z.string(), ShotSchema),
  shotOrder: z.array(z.string()),
  assets: z.record(z.string(), AssetEntrySchema),
  environment: EnvironmentSchema,
  /** The camera the camera view looks through: null, or the id of a camera node. Not overridable per shot. */
  activeCameraId: z.string().nullable(),
  bounds: BoundsSchema,
  /**
   * Whether surfaces bounce light (M3 Task 5c, scene version 9): an approximate single bounce from walls, the floor, objects and bounce
   * boards, without bounce shadows (src/core/light/bounce.ts). Diffusion frames diffuse either way. Not overridable per shot.
   */
  bounce: z.boolean(),
});

export type Vec3 = z.infer<typeof Vec3Schema>;
export type Quat = z.infer<typeof QuatSchema>;
export type Transform = z.infer<typeof TransformSchema>;
export type PropShape = z.infer<typeof PropShapeSchema>;
export type Surface = z.infer<typeof SurfaceSchema>;
export type PropNode = z.infer<typeof PropNodeSchema>;
export type ModelNode = z.infer<typeof ModelNodeSchema>;
export type LightNode = z.infer<typeof LightNodeSchema>;
export type LightType = z.infer<typeof LightTypeSchema>;
export type CameraNode = z.infer<typeof CameraNodeSchema>;
export type WallNode = z.infer<typeof WallNodeSchema>;
export type BoardNode = z.infer<typeof BoardNodeSchema>;
export type FrameNode = z.infer<typeof FrameNodeSchema>;
/** A node placed by a transform of its own: every kind but a wall (whose transform is derived from its ends). */
export type PlacedNode = Exclude<SceneNode, WallNode>;
export type FloorPoint = z.infer<typeof FloorPointSchema>;
export type SensorPreset = z.infer<typeof SensorPresetSchema>;
export type FrameGuide = z.infer<typeof FrameGuideSchema>;
export type ShadowMapSize = z.infer<typeof ShadowMapSizeSchema>;
export type AssetEntry = z.infer<typeof AssetEntrySchema>;
export type AssetKind = AssetEntry['kind'];
export type EnvironmentSource = z.infer<typeof EnvironmentSourceSchema>;
export type Environment = z.infer<typeof EnvironmentSchema>;
export type SceneNode = z.infer<typeof SceneNodeSchema>;
export type NodeOverride = z.infer<typeof NodeOverrideSchema>;
export type Shot = z.infer<typeof ShotSchema>;
export type SceneDocument = z.infer<typeof SceneDocumentSchema>;
export type Bounds = z.infer<typeof BoundsSchema>;

export const IDENTITY_TRANSFORM: Transform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  scale: { x: 1, y: 1, z: 1 },
};
