import { z } from 'zod';

export const SCENE_VERSION = 3;

const num = z.number().finite();
const nonEmpty = z.string().refine((s) => s.trim().length > 0, 'must not be blank');

const Vec3Schema = z.object({ x: num, y: num, z: num });
const QuatSchema = z.object({ x: num, y: num, z: num, w: num });
const ScaleSchema = z.object({
  x: num.min(0.001),
  y: num.min(0.001),
  z: num.min(0.001),
});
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
export const LightTypeSchema = z.enum(['sun', 'spot', 'point', 'softbox']);
export const ShadowMapSizeSchema = z.union([z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096)]);

const PropNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('prop'),
  shape: PropShapeSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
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
};

const LightNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('light'),
  lightType: LightTypeSchema,
  ...lightFields,
  castShadow: z.boolean(),
  shadowMapSize: ShadowMapSizeSchema,
});

// Every light field is always present, so lights are told apart by `lightType`, not by a nested union.
export const SceneNodeSchema = z.discriminatedUnion('kind', [PropNodeSchema, ModelNodeSchema, LightNodeSchema]);

/** Field schemas by node kind, used to validate one field of an edit. */
export const NODE_FIELD_SCHEMAS = {
  prop: PropNodeSchema.shape,
  model: ModelNodeSchema.shape,
  light: LightNodeSchema.shape,
} as const;

export const OVERRIDABLE_KEYS = [
  'transform', 'visible', 'enabled', 'colorKelvin', 'intensity',
  'coneDeg', 'penumbra', 'width', 'height', 'castShadow',
] as const;

/** Override keys that only a light has. */
export const LIGHT_ONLY_OVERRIDE_KEYS = ['enabled', 'colorKelvin', 'intensity', 'coneDeg', 'penumbra', 'width', 'height'] as const;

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
  castShadow: z.boolean().optional(),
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
  exposureEv: num.min(-6).max(20),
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
export type ShadowMapSize = z.infer<typeof ShadowMapSizeSchema>;
export type AssetEntry = z.infer<typeof AssetEntrySchema>;
export type AssetKind = AssetEntry['kind'];
export type EnvironmentSource = z.infer<typeof EnvironmentSourceSchema>;
export type Environment = z.infer<typeof EnvironmentSchema>;
export type SceneNode = z.infer<typeof SceneNodeSchema>;
export type NodeOverride = z.infer<typeof NodeOverrideSchema>;
export type Shot = z.infer<typeof ShotSchema>;
export type SceneDocument = z.infer<typeof SceneDocumentSchema>;

export const IDENTITY_TRANSFORM: Transform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  scale: { x: 1, y: 1, z: 1 },
};
