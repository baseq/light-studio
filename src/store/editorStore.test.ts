import { beforeEach, describe, expect, it } from 'vitest';
import { addNode } from '../core/scene/edit';
import { createEmptyScene, createProp } from '../core/schema/factory';
import { useDocumentStore } from './documentStore';
import { EDITOR_DEFAULTS, useEditorStore } from './editorStore';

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
});
