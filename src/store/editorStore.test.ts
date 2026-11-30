import { beforeEach, describe, expect, it } from 'vitest';
import { addAsset, addNode, addShot, removeNode, setEnvironment, setVisible, updateNode } from '../core/scene/edit';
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
      snapEnabled: false,
      fineEnabled: false,
      dragReadout: null,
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
  it('Fine, Snap and the drag readout are editor state only: no document change, no undo step; Fine and the readout ask for no frame', () => {
    const doc = S().doc;
    E().setFineEnabled(true);
    E().setSnapEnabled(true);
    E().setDragReadout('+12 cm along X', { x: 10, y: 20 });
    expect(E()).toMatchObject({ fineEnabled: true, snapEnabled: true, dragReadout: { text: '+12 cm along X', at: { x: 10, y: 20 } } });
    E().setDragReadout('+3.5°');
    expect(E().dragReadout).toEqual({ text: '+3.5°', at: null });
    E().setDragReadout(null);
    expect(E().dragReadout).toBeNull();
    expect(S().doc).toBe(doc);
    expect(S().canUndo).toBe(false);
    expect(OVERLAY_ONLY_KEYS).toContain('fineEnabled');
    expect(OVERLAY_ONLY_KEYS).toContain('dragReadout');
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
  it('starts in the Set stage with the drawer closed and the 3D editor view', () => {
    expect(E()).toMatchObject({ stage: 'set', drawer: 'closed', editorProjection: 'perspective' });
  });
  // Owner checkpoint 2: lights and cameras are added in the plan too, so the Plan / 3D choice no longer differs per stage.
  it('changing the stage keeps the Plan / 3D choice', () => {
    E().setEditorProjection('plan');
    E().setStage('light');
    expect(E()).toMatchObject({ stage: 'light', editorProjection: 'plan' });
    E().setStage('camera');
    expect(E().editorProjection).toBe('plan');
    E().setEditorProjection('perspective');
    E().setStage('set');
    expect(E().editorProjection).toBe('perspective');
  });
  // Owner checkpoint 2: a tap on the floor, then Add, adds there.
  it('remembers the floor point of a tap on empty space for the next add, until something is selected', () => {
    expect(E().addPoint).toBeNull();
    E().setAddPoint({ x: 1, y: 0, z: 2 });
    expect(E().addPoint).toEqual({ x: 1, y: 0, z: 2 });
    E().select(null);
    expect(E().addPoint).toEqual({ x: 1, y: 0, z: 2 });
    E().select('n');
    expect(E().addPoint).toBeNull();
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

describe('a scene left without light falls back to Layout view', () => {
  const light = () => ({ ...createLight('spot', 'Key'), id: 'l' });
  /** A scene with a box and one light, in Lit view (as adding the light leaves it), history clean. */
  function litScene() {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'b' }));
    S().apply((d) => addNode(d, light()));
    S().load(S().doc);
    E().setViewMode('lit');
  }
  it('deleting the last light switches Lit to Layout; undoing the delete brings Lit back', () => {
    litScene();
    S().apply((d) => removeNode(d, 'l'));
    expect(E().viewMode).toBe('layout');
    S().undo();
    expect(E().viewMode).toBe('lit');
    S().redo();
    expect(E().viewMode).toBe('layout');
  });
  it('hiding the last light does too; showing it again brings Lit back', () => {
    litScene();
    S().apply((d) => setVisible(d, null, 'l', false));
    expect(E().viewMode).toBe('layout');
    S().apply((d) => setVisible(d, null, 'l', true));
    expect(E().viewMode).toBe('lit');
  });
  it('a light hidden in the active shot counts as gone in that shot', () => {
    litScene();
    S().apply((d) => addShot(d, { id: 's', name: 'Shot 1', notes: '', cameraId: null, overrides: {} }, null));
    useEditorStore.setState({ activeShotId: 's' });
    S().apply((d) => setVisible(d, 's', 'l', false));
    expect(E().viewMode).toBe('layout');
  });
  it('an environment source is light: deleting the last light then leaves Lit view alone', () => {
    litScene();
    S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sunny' } }));
    S().apply((d) => removeNode(d, 'l'));
    expect(E().viewMode).toBe('lit');
    // Taking the environment away too leaves nothing: Layout.
    S().apply((d) => setEnvironment(d, { source: { kind: 'none' } }));
    expect(E().viewMode).toBe('layout');
  });
  it('a light switched off (not deleted or hidden) leaves Lit view alone: the dark picture is what is being judged', () => {
    litScene();
    S().apply((d) => updateNode(d, null, 'l', { enabled: false }));
    expect(E().viewMode).toBe('lit');
  });
  it('a view chosen by the user stays: Layout stays Layout, and after a fall-back a choice of view is not undone by an undo', () => {
    litScene();
    E().setViewMode('layout');
    S().apply((d) => removeNode(d, 'l'));
    expect(E().viewMode).toBe('layout');
    S().undo();
    expect(E().viewMode).toBe('layout');
    // Fall back, then the user picks Lit and Layout again by hand: undo then leaves the view as chosen.
    E().setViewMode('lit');
    S().apply((d) => removeNode(d, 'l'));
    expect(E().viewMode).toBe('layout');
    E().setViewMode('layout');
    S().undo();
    expect(E().viewMode).toBe('layout');
  });
  it('Lit view chosen by hand in a scene without light stays (nothing was taken away)', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'b' }));
    E().setViewMode('lit');
    S().apply((d) => updateNode(d, null, 'b', { name: 'Table' }));
    expect(E().viewMode).toBe('lit');
  });
  it('a load is not a fall-back: the scene opens in the view its session chooses', () => {
    litScene();
    S().load(createEmptyScene('U', 0));
    expect(E().viewMode).toBe('lit');
  });
  it('a scene opens in Layout view when its only lights are hidden (viewModeFor follows the same rule)', () => {
    S().apply((d) => addNode(d, { ...light(), visible: false }));
    expect(viewModeFor(S().doc)).toBe('layout');
  });
});

describe('wall mode (M3 Task 5)', () => {
  it('is off by default; starting it shows the plan, clears the selection, the add point and an open ring', () => {
    expect(E().wallMode).toBe(false);
    useEditorStore.setState({ selectedId: 'x', drawer: 'open', addPoint: { x: 1, y: 0, z: 1 }, ring: { kind: 'add', at: { x: 1, y: 1 }, nodeId: null, floorPoint: null, pointerId: null } });
    E().setWallMode(true);
    expect(E()).toMatchObject({ wallMode: true, editorProjection: 'plan', selectedId: null, drawer: 'closed', addPoint: null, ring: null });
    E().setWallMode(false);
    expect(E().wallMode).toBe(false);
    expect(E().editorProjection).toBe('plan');
  });
  it('ends when the stage leaves Set, when the editor view goes to 3D, and when a scene is loaded', () => {
    E().setWallMode(true);
    E().setStage('set');
    expect(E().wallMode).toBe(true);
    E().setStage('light');
    expect(E().wallMode).toBe(false);
    E().setStage('set');
    E().setWallMode(true);
    E().setEditorProjection('plan');
    expect(E().wallMode).toBe(true);
    E().setEditorProjection('perspective');
    expect(E().wallMode).toBe(false);
    E().setWallMode(true);
    S().apply((d) => addNode(d, createProp('box', 'B')));
    expect(E().wallMode).toBe(true);
    S().load(createEmptyScene('Other', 1));
    expect(E().wallMode).toBe(false);
  });
  it('is overlay-only editor state (drawing needs no new frame of the scene)', () => {
    expect(OVERLAY_ONLY_KEYS).toContain('wallMode');
  });
});

describe('the Camera stage layout (M3 Task 6)', () => {
  it('entering the Camera stage shows the inset (the camera view large, the editor small)', () => {
    expect(E().insetSwapped).toBe(false);
    E().setStage('camera');
    expect(E().viewLayout).toBe('inset');
  });
  // Fix round 1, ruling R6-1: the inset belongs to the Camera stage; each stage keeps its own layout.
  it('leaving the Camera stage restores the other stage’s own layout: the editor alone for Set and Light by default', () => {
    E().setStage('camera');
    E().setStage('set');
    expect(E().viewLayout).toBe('editor');
    E().setStage('camera');
    expect(E().viewLayout).toBe('inset');
    E().setStage('light');
    expect(E().viewLayout).toBe('editor');
  });
  it('each stage restores the layout the user last chose in it this session', () => {
    E().setStage('camera');
    E().setViewLayout('split');
    E().setStage('light');
    E().setViewLayout('camera');
    E().setStage('set');
    expect(E().viewLayout).toBe('editor');
    E().setStage('camera');
    expect(E().viewLayout).toBe('split');
    E().setStage('light');
    expect(E().viewLayout).toBe('camera');
    E().setStage('set');
    E().setViewLayout('split');
    E().setStage('camera');
    E().setStage('set');
    expect(E().viewLayout).toBe('split');
  });
  // Fix round 2, ruling R6-4: closing the camera view is not a layout choice.
  it('Close camera view shows the editor alone for now; leaving and re-entering the Camera stage shows its own layout (the inset) again', () => {
    E().setStage('camera');
    E().closeCameraView();
    expect(E().viewLayout).toBe('editor');
    E().setStage('set');
    E().setStage('camera');
    expect(E().viewLayout).toBe('inset');
    // A layout chosen before is kept through a close as well.
    E().setViewLayout('split');
    E().closeCameraView();
    E().setStage('light');
    E().setStage('camera');
    expect(E().viewLayout).toBe('split');
  });
  // Final review I1: in Set and Light, closing is the only way back to the editor, so it is remembered there.
  it('Close camera view in Set or Light is that stage’s choice: after Look through (split), Close, another stage and back, the editor', () => {
    for (const stage of ['set', 'light'] as const) {
      E().setStage(stage);
      E().setViewLayout('split'); // what Look through does from the editor layout
      E().closeCameraView();
      expect(E().viewLayout).toBe('editor');
      E().setStage(stage === 'set' ? 'light' : 'set');
      E().setStage(stage);
      expect(E().viewLayout).toBe('editor');
      E().setStage('camera');
      E().setStage(stage);
      expect(E().viewLayout).toBe('editor');
    }
  });
  it('an explicit choice of the editor view (the ring) is remembered: leaving and re-entering still gives the editor', () => {
    E().setStage('camera');
    E().setViewLayout('editor');
    E().setStage('set');
    E().setStage('camera');
    expect(E().viewLayout).toBe('editor');
  });
  it('Swap views toggles which view is large; it is editor state only, not saved, not undoable, and asks for a frame', () => {
    const doc = S().doc;
    E().toggleInsetSwapped();
    expect(E().insetSwapped).toBe(true);
    E().toggleInsetSwapped();
    expect(E().insetSwapped).toBe(false);
    expect(S().doc).toBe(doc);
    expect(S().canUndo).toBe(false);
    expect(OVERLAY_ONLY_KEYS as readonly string[]).not.toContain('insetSwapped');
  });
});
