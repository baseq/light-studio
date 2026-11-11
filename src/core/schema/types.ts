import { z } from 'zod';

export const SCENE_VERSION = 1;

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

const PropNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('prop'),
  name: nonEmpty,
  parentId: z.string().nullable(),
  transform: TransformSchema,
  visible: z.boolean(),
  shape: PropShapeSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

// Later milestones add members to this union.
export const SceneNodeSchema = z.discriminatedUnion('kind', [PropNodeSchema]);

const NodeOverrideSchema = z.object({
  transform: TransformSchema.optional(),
  visible: z.boolean().optional(),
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
});

export type Vec3 = z.infer<typeof Vec3Schema>;
export type Quat = z.infer<typeof QuatSchema>;
export type Transform = z.infer<typeof TransformSchema>;
export type PropShape = z.infer<typeof PropShapeSchema>;
export type PropNode = z.infer<typeof PropNodeSchema>;
export type SceneNode = z.infer<typeof SceneNodeSchema>;
export type NodeOverride = z.infer<typeof NodeOverrideSchema>;
export type Shot = z.infer<typeof ShotSchema>;
export type SceneDocument = z.infer<typeof SceneDocumentSchema>;

export const IDENTITY_TRANSFORM: Transform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  scale: { x: 1, y: 1, z: 1 },
};
