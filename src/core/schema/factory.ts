import { EXPOSURE_CONSTANT } from '../optics/exposure';
import { SENSOR_PRESETS } from '../optics/sensors';
import { DEFAULT_BOUNDS } from '../scene/bounds';
import { PANEL_HEIGHT_M } from '../scene/modifiers';
import { JOIN_EPSILON_M, WALL_DEFAULTS } from '../scene/walls';
import { IDENTITY_TRANSFORM, SCENE_VERSION } from './types';
import type { BoardNode, Bounds, CameraNode, FrameNode, Environment, FloorPoint, LightNode, LightType, ModelNode, PropNode, PropShape, SceneDocument, WallNode } from './types';

/** The default exposure of a new scene in versions 2 and 3. */
export const V2_DEFAULT_EXPOSURE_EV = 8;
/** What the version 3 to 4 migration adds to a stored exposure: the old constant 1.2 against the new one (about 0.79). */
export const EXPOSURE_SHIFT_V4 = Math.log2(1.2 / EXPOSURE_CONSTANT);

/** Frozen: copy it (see `freshEnvironment`) before putting it into a document. */
export const DEFAULT_ENVIRONMENT: Readonly<Environment> = Object.freeze({
  source: Object.freeze({ kind: 'none' as const }),
  illuminanceLux: 0,
  rotationDeg: 0,
  showBackground: true,
  // EV 8 before version 4, raised by exactly what the migration adds to every stored exposure, so new and migrated scenes agree (about 8.79).
  exposureEv: V2_DEFAULT_EXPOSURE_EV + EXPOSURE_SHIFT_V4,
});

export function freshEnvironment(): Environment {
  return { ...DEFAULT_ENVIRONMENT, source: { ...DEFAULT_ENVIRONMENT.source } };
}

/**
 * A random v4 UUID. `crypto.randomUUID` exists only in secure contexts, so a plain-HTTP LAN
 * address (how tablets load a dev build) builds the same format from `getRandomValues`.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] as number) & 0x0f) | 0x40; // version 4
  b[8] = ((b[8] as number) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** An empty scene. `bounds` are its boundaries (the New scene dialog's choice); any other new scene gets `DEFAULT_BOUNDS`. */
export function createEmptyScene(title: string, now: number, bounds: Bounds = DEFAULT_BOUNDS): SceneDocument {
  return {
    version: SCENE_VERSION,
    metadata: { title, author: '', created: now, modified: now },
    nodes: {},
    nodeOrder: [],
    shots: {},
    shotOrder: [],
    assets: {},
    environment: freshEnvironment(),
    activeCameraId: null,
    bounds: { width: bounds.width, depth: bounds.depth, height: bounds.height },
    bounce: true,
  };
}

export function createProp(shape: PropShape, name: string): PropNode {
  return {
    id: newId(),
    kind: 'prop',
    name,
    parentId: null,
    // Unit primitives are 1 m tall, so y = 0.5 rests them on the floor.
    transform: {
      position: { x: 0, y: 0.5, z: 0 },
      rotation: { ...IDENTITY_TRANSFORM.rotation },
      scale: { ...IDENTITY_TRANSFORM.scale },
    },
    visible: true,
    shape,
    color: '#b8b8b8',
    surface: 'paint',
    castShadow: true,
    receiveShadow: true,
  };
}

export function createModel(assetId: string, name: string): ModelNode {
  return {
    id: newId(),
    kind: 'model',
    name,
    parentId: null,
    transform: { ...createProp('box', name).transform, position: { x: 0, y: 0, z: 0 } },
    visible: true,
    assetId,
    castShadow: true,
    receiveShadow: true,
  };
}

export function createLight(lightType: LightType, name: string): LightNode {
  const { rotation, scale } = IDENTITY_TRANSFORM;
  return {
    id: newId(),
    kind: 'light',
    name,
    parentId: null,
    transform: { position: { x: 0, y: 2, z: 0 }, rotation: { ...rotation }, scale: { ...scale } },
    visible: true,
    lightType,
    enabled: true,
    colorKelvin: 5600,
    intensity: lightType === 'sun' ? 100000 : 1000,
    coneDeg: 40,
    penumbra: 0.2,
    width: 1,
    height: 1,
    gel: { kind: 'none' },
    modifier: null,
    castShadow: lightType !== 'panel',
    shadowMapSize: 1024,
    target: null,
  };
}

/** A camera at standing eye height 4 m back from the origin, looking along -Z toward it, with a 35 mm lens on a full-frame sensor. */
export function createCamera(name: string): CameraNode {
  const { rotation, scale } = IDENTITY_TRANSFORM;
  const sensor = SENSOR_PRESETS['full-frame'];
  return {
    id: newId(),
    kind: 'camera',
    name,
    parentId: null,
    transform: { position: { x: 0, y: 1.6, z: 4 }, rotation: { ...rotation }, scale: { ...scale } },
    visible: true,
    sensorPreset: 'full-frame',
    sensorWidth: sensor.width,
    sensorHeight: sensor.height,
    focalLength: 35,
    fNumber: 2.8,
    focusDistance: 3,
    iso: 800,
    shutterAngle: 180,
    frameRate: 24,
    ndStops: 0,
    frameGuide: '16:9',
    target: null,
  };
}

/**
 * A wall from `start` to `end` on the floor (see `WallNode`): 2.5 m high, 10 cm thick, matte 70% grey. Null for a wall of no length (ends
 * closer than `JOIN_EPSILON_M`) or ends that are not finite: nothing is made.
 */
export function createWall(start: FloorPoint, end: FloorPoint, name: string): WallNode | null {
  if (![start.x, start.z, end.x, end.z].every(Number.isFinite)) return null;
  if (!(Math.hypot(end.x - start.x, end.z - start.z) >= JOIN_EPSILON_M)) return null;
  return {
    id: newId(),
    kind: 'wall',
    name,
    parentId: null,
    visible: true,
    start: { x: start.x, z: start.z },
    end: { x: end.x, z: end.z },
    ...WALL_DEFAULTS,
  };
}

/**
 * A bounce board (M3 Task 5c): white poly, 4x4 ft, its centre 1.3 m above the floor at the origin, free (no target: it faces -Z). Added from
 * the Light stage's ring it is placed and aimed like a light.
 */
export function createBoard(name: string): BoardNode {
  const { rotation, scale } = IDENTITY_TRANSFORM;
  return {
    id: newId(),
    kind: 'board',
    name,
    parentId: null,
    transform: { position: { x: 0, y: PANEL_HEIGHT_M, z: 0 }, rotation: { ...rotation }, scale: { ...scale } },
    visible: true,
    size: '4x4',
    surface: 'white',
    target: null,
  };
}

/** A diffusion frame (M3 Task 5c-2): full grid, 4x4 ft, its centre 1.3 m above the floor at the origin, free (facing -Z). */
export function createFrame(name: string): FrameNode {
  const { rotation, scale } = IDENTITY_TRANSFORM;
  return {
    id: newId(),
    kind: 'frame',
    name,
    parentId: null,
    transform: { position: { x: 0, y: PANEL_HEIGHT_M, z: 0 }, rotation: { ...rotation }, scale: { ...scale } },
    visible: true,
    size: '4x4',
    material: 'full',
    target: null,
  };
}
