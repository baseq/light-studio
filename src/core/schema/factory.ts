import { IDENTITY_TRANSFORM } from './types';
import type { PropNode, PropShape, SceneDocument } from './types';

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

export function createEmptyScene(title: string, now: number): SceneDocument {
  return {
    version: 1,
    metadata: { title, author: '', created: now, modified: now },
    nodes: {},
    nodeOrder: [],
    shots: {},
    shotOrder: [],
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
  };
}
