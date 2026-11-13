import { describe, it, expect } from 'vitest';
import { produce } from 'immer';
import { addNode, setEnvironment, updateNode } from './edit';
import { createCamera, createEmptyScene, createProp } from '../schema/factory';
import { onlyViewerExposureChanged } from './viewerExposure';

const base = () => {
  let d = createEmptyScene('t', 0);
  d = produce(d, (x) => {
    addNode(x, { ...createProp('box', 'B'), id: 'b' });
    addNode(x, { ...createCamera('C'), id: 'c' });
  });
  return d;
};

describe('onlyViewerExposureChanged', () => {
  it('is true when an edit changed the viewer exposure and nothing else (setEnvironment copies the whole block)', () => {
    const a = base();
    const b = produce(a, (d) => setEnvironment(d, { exposureEv: 3 }));
    expect(onlyViewerExposureChanged(a, b)).toBe(true);
  });
  it('is false for the same document, and for any other environment field, node, or document key', () => {
    const a = base();
    expect(onlyViewerExposureChanged(a, a)).toBe(false);
    const edits: ((d: ReturnType<typeof base>) => void)[] = [
      (d) => setEnvironment(d, { exposureEv: 3, illuminanceLux: 10 }),
      (d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sunny' } }),
      (d) => setEnvironment(d, { rotationDeg: 10 }),
      (d) => setEnvironment(d, { showBackground: false }),
      (d) => updateNode(d, null, 'c', { iso: 400 }),
      (d) => updateNode(d, null, 'b', { visible: false }),
      (d) => {
        d.activeCameraId = null;
      },
      (d) => {
        d.metadata.title = 'u';
      },
    ];
    for (const edit of edits) expect(onlyViewerExposureChanged(a, produce(a, edit))).toBe(false);
  });
});
