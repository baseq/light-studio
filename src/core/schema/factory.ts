import { IDENTITY_TRANSFORM } from './types';
import type { PropNode, PropShape, SceneDocument } from './types';

export function newId(): string {
  return crypto.randomUUID();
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
