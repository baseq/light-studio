import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { addNode, addShot, setEnvironment, updateNode } from './edit';
import { createCamera, createEmptyScene, createLight, createProp } from '../schema/factory';
import type { SceneDocument, PlacedNode } from '../schema/types';
import { CAMERA_EXPOSURE_KEYS, CAMERA_OPTICS_KEYS, onlyCameraExposureChanged, onlyCameraSettingsChanged } from './cameraSettings';

const base = (): SceneDocument =>
  produce(createEmptyScene('t', 0), (x) => {
    addNode(x, { ...createProp('box', 'B'), id: 'b' });
    addNode(x, { ...createCamera('C'), id: 'c' });
    addNode(x, { ...createCamera('D'), id: 'd' });
    addNode(x, { ...createLight('spot', 'L'), id: 'l' });
    addShot(x, { id: 's', name: 'S', notes: '', cameraId: 'c', overrides: {} }, null);
  });

const edit = (d: SceneDocument, f: (x: SceneDocument) => void) => produce(d, f);

describe('the camera key groups', () => {
  it('exposure: ISO, shutter angle, frame rate, ND, and the frame guide (a DOM overlay); optics: lens, focus, aperture, sensor', () => {
    expect([...CAMERA_EXPOSURE_KEYS]).toEqual(['iso', 'shutterAngle', 'frameRate', 'ndStops', 'frameGuide']);
    expect([...CAMERA_OPTICS_KEYS]).toEqual(['focalLength', 'fNumber', 'focusDistance', 'sensorWidth', 'sensorHeight', 'sensorPreset']);
  });
});

describe('onlyCameraExposureChanged: the camera view may present its kept image with the new exposure', () => {
  it('true for each exposure key of a camera, on the base node or in a shot override, alone or together', () => {
    const a = base();
    const edits: [string, (x: SceneDocument) => void][] = [
      ['iso', (x) => updateNode(x, null, 'c', { iso: 1600 })],
      ['shutter', (x) => updateNode(x, null, 'c', { shutterAngle: 90 })],
      ['frame rate', (x) => updateNode(x, null, 'c', { frameRate: 48 })],
      ['nd', (x) => updateNode(x, null, 'c', { ndStops: 3 })],
      ['guide', (x) => updateNode(x, null, 'c', { frameGuide: '2.39:1' })],
      ['two at once', (x) => updateNode(x, null, 'c', { iso: 1600, ndStops: 2 })],
      ['another camera', (x) => updateNode(x, null, 'd', { iso: 200 })],
      ['override in a shot (new override entry)', (x) => updateNode(x, 's', 'c', { iso: 400 })],
    ];
    for (const [name, f] of edits) expect(onlyCameraExposureChanged(a, edit(a, f)), name).toBe(true);
    // A change to an existing override entry.
    const b = edit(a, (x) => updateNode(x, 's', 'c', { iso: 400 }));
    expect(onlyCameraExposureChanged(b, edit(b, (x) => updateNode(x, 's', 'c', { ndStops: 1 })))).toBe(true);
    // An override entry removed whose keys were exposure keys only.
    expect(onlyCameraExposureChanged(b, edit(b, (x) => void delete x.shots.s!.overrides.c))).toBe(true);
  });

  it('false for optics, for any other node, environment, shot or document change, and for no change at all', () => {
    const a = base();
    expect(onlyCameraExposureChanged(a, a)).toBe(false);
    const edits: [string, (x: SceneDocument) => void][] = [
      ['focus', (x) => updateNode(x, null, 'c', { focusDistance: 5 })],
      ['aperture', (x) => updateNode(x, null, 'c', { fNumber: 4 })],
      ['focal length', (x) => updateNode(x, null, 'c', { focalLength: 85 })],
      ['camera moved', (x) => void ((x.nodes.c as PlacedNode).transform.position.x += 1)],
      ['camera hidden', (x) => updateNode(x, null, 'c', { visible: false })],
      ['camera renamed', (x) => void (x.nodes.c!.name = 'E')],
      ['exposure and focus together', (x) => updateNode(x, null, 'c', { iso: 1600, focusDistance: 5 })],
      ['a prop', (x) => updateNode(x, null, 'b', { visible: false })],
      ['a light', (x) => updateNode(x, null, 'l', { intensity: 2 })],
      ['a light override', (x) => updateNode(x, 's', 'l', { intensity: 2 })],
      ['viewer exposure', (x) => setEnvironment(x, { exposureEv: 3 })],
      ['active camera', (x) => void (x.activeCameraId = 'd')],
      ['shot camera', (x) => void (x.shots.s!.cameraId = 'd')],
      ['shot notes', (x) => void (x.shots.s!.notes = 'n')],
      ['node order', (x) => void x.nodeOrder.reverse()],
      ['metadata', (x) => void (x.metadata.title = 'u')],
    ];
    for (const [name, f] of edits) expect(onlyCameraExposureChanged(a, edit(a, f)), name).toBe(false);
  });

  it('a key it does not know counts as a change, on a camera node, in an override, or at the top level', () => {
    const a = base();
    const unknownOnCamera = edit(a, (x) => void ((x.nodes.c as unknown as Record<string, unknown>).futureLensKey = 1));
    expect(onlyCameraExposureChanged(a, unknownOnCamera)).toBe(false);
    const both = edit(unknownOnCamera, (x) => updateNode(x, null, 'c', { iso: 1600 }));
    expect(onlyCameraExposureChanged(a, both)).toBe(false);
    // Left alone (same value, even as a new object) it does not matter.
    expect(onlyCameraExposureChanged(unknownOnCamera, both)).toBe(true);
    const unknownInOverride = edit(a, (x) => void (x.shots.s!.overrides.c = { iso: 400, future: 1 } as never));
    expect(onlyCameraExposureChanged(a, unknownInOverride)).toBe(false);
    const topLevel = { ...edit(a, (x) => updateNode(x, null, 'c', { iso: 1600 })), futureTop: 1 } as unknown as SceneDocument;
    expect(onlyCameraExposureChanged(a, topLevel)).toBe(false);
    // A node added or removed.
    expect(onlyCameraExposureChanged(a, edit(a, (x) => addNode(x, { ...createCamera('E'), id: 'e' })))).toBe(false);
  });
});

describe('onlyCameraSettingsChanged: no shadow map needs drawing again', () => {
  it('true for any optics or exposure key of a camera, on the node or in an override, together or apart', () => {
    const a = base();
    const edits: [string, (x: SceneDocument) => void][] = [
      ['focus', (x) => updateNode(x, null, 'c', { focusDistance: 5 })],
      ['aperture', (x) => updateNode(x, null, 'c', { fNumber: 4 })],
      ['focal length', (x) => updateNode(x, null, 'c', { focalLength: 85 })],
      ['sensor', (x) => updateNode(x, null, 'c', { sensorPreset: 'super-35', sensorWidth: 24.89, sensorHeight: 18.66 })],
      ['iso', (x) => updateNode(x, null, 'c', { iso: 1600 })],
      ['iso and focus', (x) => updateNode(x, null, 'c', { iso: 1600, focusDistance: 5 })],
      ['focus in a shot', (x) => updateNode(x, 's', 'c', { focusDistance: 5 })],
    ];
    for (const [name, f] of edits) expect(onlyCameraSettingsChanged(a, edit(a, f)), name).toBe(true);
  });

  it('false when a camera moves, is hidden or renamed, or anything that is not a camera setting changes', () => {
    const a = base();
    expect(onlyCameraSettingsChanged(a, a)).toBe(false);
    const edits: [string, (x: SceneDocument) => void][] = [
      ['camera moved', (x) => void ((x.nodes.c as PlacedNode).transform.position.x += 1)],
      ['camera moved in a shot', (x) => updateNode(x, 's', 'c', { transform: { ...(x.nodes.c as PlacedNode).transform, position: { x: 9, y: 1, z: 1 } } })],
      ['camera hidden', (x) => updateNode(x, null, 'c', { visible: false })],
      ['a light', (x) => updateNode(x, null, 'l', { intensity: 2 })],
      ['a prop', (x) => void ((x.nodes.b as PlacedNode).transform.position.x += 1)],
      ['environment', (x) => setEnvironment(x, { illuminanceLux: 10 })],
      ['focus and a prop', (x) => {
        updateNode(x, null, 'c', { focusDistance: 5 });
        updateNode(x, null, 'b', { visible: false });
      }],
    ];
    for (const [name, f] of edits) expect(onlyCameraSettingsChanged(a, edit(a, f)), name).toBe(false);
  });
});
