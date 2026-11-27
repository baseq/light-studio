import { beforeEach, describe, expect, it } from 'vitest';
import { addAsset, addNode, setEnvironment } from '../core/scene/edit';
import { createEmptyScene, createLight, createProp } from '../core/schema/factory';
import { useDocumentStore } from './documentStore';
import { EDITOR_DEFAULTS, OVERLAY_ONLY_KEYS, useEditorStore, viewModeFor } from './editorStore';

const S = () => useDocumentStore.getState();
const E = () => useEditorStore.getState();

beforeEach(() => {
  S().load(createEmptyScene('T', 0));
  S().setReadOnly(false);
  useEditorStore.setState({ ...EDITOR_DEFAULTS });
});

describe('editor store', () => {
  it('has the documented defaults', () => {
    expect(E()).toMatchObject({
      selectedId: null,
      gizmoMode: 'translate',
      snapEnabled: true,
      translateStep: 0.1,
      rotateStepDeg: 15,
      activeShotId: null,
    });
  });
  it('opens in the editor layout and switches layouts without touching the document or its history', () => {
    expect(E().viewLayout).toBe('editor');
    const doc = S().doc;
    for (const l of ['camera', 'split', 'editor'] as const) {
      E().setViewLayout(l);
      expect(E().viewLayout).toBe(l);
    }
    expect(S().doc).toBe(doc);
    expect(S().canUndo).toBe(false);
  });
  it('false colour and the frame-guide overlays are off by default, editor state only, set without touching the document history', () => {
    expect(E()).toMatchObject({ falseColour: false, falseColourUnavailable: false, actionSafe: false, titleSafe: false, centreCross: false });
    E().setFalseColour(true);
    E().setActionSafe(true);
    E().setTitleSafe(true);
    E().setCentreCross(true);
    expect(E()).toMatchObject({ falseColour: true, actionSafe: true, titleSafe: true, centreCross: true });
    expect(S().canUndo).toBe(false);
  });
  it('setters update state', () => {
    E().setGizmoMode('rotate');
    E().setSnapEnabled(false);
    E().setTranslateStep(0.5);
    E().setRotateStepDeg(45);
    E().select('a');
    expect(E()).toMatchObject({ gizmoMode: 'rotate', snapEnabled: false, translateStep: 0.5, rotateStepDeg: 45, selectedId: 'a' });
  });
  it('clears the selection when the selected node disappears', () => {
    const p = createProp('box', 'Box');
    S().apply((d) => addNode(d, p));
    E().select(p.id);
    S().undo();
    expect(E().selectedId).toBeNull();
  });
  it('keeps the selection while the node exists', () => {
    const p = createProp('box', 'Box');
    S().apply((d) => addNode(d, p));
    E().select(p.id);
    S().apply((d) => addNode(d, createProp('box', 'Other')));
    expect(E().selectedId).toBe(p.id);
  });
  it('has Layout and no clay by default, and they are editor state only', () => {
    expect(E()).toMatchObject({ viewMode: 'layout', clay: false });
    E().setViewMode('lit');
    E().setClay(true);
    expect(E()).toMatchObject({ viewMode: 'lit', clay: true });
    expect(S().canUndo).toBe(false);
    useEditorStore.setState({ ...EDITOR_DEFAULTS });
    expect(E()).toMatchObject({ viewMode: 'layout', clay: false });
  });
  it('opens a scene with lights in Lit view and one without in Layout view', () => {
    const empty = createEmptyScene('t', 0);
    expect(viewModeFor(empty)).toBe('layout');
    S().load(empty);
    S().apply((d) => addNode(d, createProp('box', 'Box')));
    expect(viewModeFor(S().doc)).toBe('layout');
    S().apply((d) => addNode(d, createLight('point', 'Key')));
    expect(viewModeFor(S().doc)).toBe('lit');
  });
  it('opens a scene with an environment source in Lit view, even without lights, and one whose source is none in Layout view', () => {
    S().load(createEmptyScene('t', 0));
    S().apply((d) => addNode(d, createProp('box', 'Box')));
    expect(viewModeFor(S().doc)).toBe('layout');
    S().apply((d) => addAsset(d, { id: 'a'.repeat(64), kind: 'hdri', name: 'sky.hdr', ext: 'hdr', bytes: 1 }));
    S().apply((d) => setEnvironment(d, { source: { kind: 'asset', assetId: 'a'.repeat(64) } }));
    expect(viewModeFor(S().doc)).toBe('lit');
    S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sunny' } }));
    expect(viewModeFor(S().doc)).toBe('lit');
    S().apply((d) => setEnvironment(d, { source: { kind: 'none' } }));
    expect(viewModeFor(S().doc)).toBe('layout');
  });
});

describe("a camera's last Auto reading and note", () => {
  const reading = { cameraId: 'c', stops: 0 };
  const note = { cameraId: 'c', text: 'Still 2.0 stops over at ISO 50.' };
  it('start empty, and are DOM-only: they never ask for a frame', () => {
    expect(E().cameraReading).toBeNull();
    expect(E().cameraNote).toBeNull();
    expect(E().meterLights).toBe(false);
    expect(OVERLAY_ONLY_KEYS).toContain('cameraReading');
    expect(OVERLAY_ONLY_KEYS).toContain('cameraNote');
    // The lights mounted for a camera reading change the scene: not DOM-only.
    expect(OVERLAY_ONLY_KEYS).not.toContain('meterLights');
  });
  it('are cleared by any document change except one to the viewer exposure alone', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'B'), id: 'b' }));
    useEditorStore.setState({ cameraReading: reading, cameraNote: note });
    S().apply((d) => setEnvironment(d, { exposureEv: 3 }));
    expect(E().cameraReading).toEqual(reading);
    expect(E().cameraNote).toEqual(note);
    S().apply((d) => setEnvironment(d, { illuminanceLux: 50 }));
    expect(E().cameraReading).toBeNull();
    expect(E().cameraNote).toBeNull();
    useEditorStore.setState({ cameraReading: reading, cameraNote: note });
    S().undo();
    expect(E().cameraReading).toBeNull();
    expect(E().cameraNote).toBeNull();
  });
  it('are cleared by a load and by a change of shot', () => {
    useEditorStore.setState({ cameraReading: reading, cameraNote: note });
    S().load(createEmptyScene('U', 0));
    expect(E().cameraReading).toBeNull();
    useEditorStore.setState({ cameraReading: reading, cameraNote: note });
    useEditorStore.setState({ activeShotId: 'shot' });
    expect(E().cameraReading).toBeNull();
    expect(E().cameraNote).toBeNull();
  });
});

describe('the ring', () => {
  const ring = { kind: 'add' as const, at: { x: 10, y: 20 }, nodeId: null, floorPoint: { x: 1, y: 0, z: 2 }, pointerId: 3 };
  it('starts closed, opens and closes, and is DOM-only: it never asks for a frame', () => {
    expect(E().ring).toBeNull();
    E().openRing(ring);
    expect(E().ring).toEqual(ring);
    E().closeRing();
    expect(E().ring).toBeNull();
    expect(OVERLAY_ONLY_KEYS).toContain('ring');
  });
  it("closes when the node it was opened on leaves the scene, and on a load, but not on another change", () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'B'), id: 'b' }));
    E().openRing({ ...ring, kind: 'object', nodeId: 'b' });
    S().apply((d) => setEnvironment(d, { exposureEv: 2 }));
    expect(E().ring?.nodeId).toBe('b');
    S().undo();
    expect(E().ring?.nodeId).toBe('b');
    S().undo();
    expect(E().ring).toBeNull();
    E().openRing(ring);
    S().load(createEmptyScene('U', 0));
    expect(E().ring).toBeNull();
  });
});

describe('stages, the drawer and the editor projection (M3)', () => {
  it('starts in the Set stage with the drawer closed, the 3D editor view, and each stage remembering its own projection', () => {
    expect(E()).toMatchObject({ stage: 'set', drawer: 'closed', editorProjection: 'perspective', projectionByStage: { set: 'plan', light: 'perspective', camera: 'perspective' } });
  });
  it('setStage applies the stage’s remembered projection; changing the projection updates the current stage’s entry only', () => {
    E().setStage('light');
    expect(E()).toMatchObject({ stage: 'light', editorProjection: 'perspective' });
    E().setEditorProjection('plan');
    expect(E().projectionByStage).toEqual({ set: 'plan', light: 'plan', camera: 'perspective' });
    E().setStage('camera');
    expect(E().editorProjection).toBe('perspective');
    E().setStage('set');
    expect(E().editorProjection).toBe('plan');
    E().setEditorProjection('perspective');
    E().setStage('light');
    E().setStage('set');
    expect(E().editorProjection).toBe('perspective');
  });
  it('stage and drawer are editor state only: no document change, no undo step, and they ask for no frame', () => {
    const doc = S().doc;
    E().setStage('camera');
    E().setDrawer('open');
    expect(S().doc).toBe(doc);
    expect(S().canUndo).toBe(false);
    expect(OVERLAY_ONLY_KEYS).toContain('stage');
    expect(OVERLAY_ONLY_KEYS).toContain('drawer');
  });
  it('selecting a node opens the drawer; clearing the selection closes it; tucking it away leaves the selection', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'B'), id: 'b' }));
    E().select('b');
    expect(E().drawer).toBe('open');
    E().setDrawer('closed');
    expect(E().selectedId).toBe('b');
    E().select('b');
    expect(E().drawer).toBe('open');
    E().select(null);
    expect(E().drawer).toBe('closed');
  });
  it('closes the drawer when the selected node leaves the scene', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'B'), id: 'b' }));
    E().select('b');
    S().undo();
    expect(E()).toMatchObject({ selectedId: null, drawer: 'closed' });
  });
});
