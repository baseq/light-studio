import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import { create } from 'zustand';
import { createEmptyScene } from '../core/schema/factory';
import type { SceneDocument } from '../core/schema/types';
import { PatchHistory } from './history';

enablePatches();

export type DocumentState = {
  doc: SceneDocument;
  canUndo: boolean;
  canRedo: boolean;
  /** One history entry; no entry if nothing changed; a throwing recipe changes nothing and rethrows. */
  apply(recipe: (draft: SceneDocument) => void): void;
  beginGesture(): void;
  endGesture(): void;
  undo(): void;
  redo(): void;
  /** Replaces the document and clears history. */
  load(doc: SceneDocument): void;
  readOnly: boolean;
  /** Lives here, not in the editor store, to avoid a circular import. */
  setReadOnly(on: boolean): void;
};

const history = new PatchHistory();

export const useDocumentStore = create<DocumentState>()((set, get) => {
  const sync = () => ({ canUndo: history.canUndo, canRedo: history.canRedo });
  return {
    doc: createEmptyScene('Untitled', 0),
    canUndo: false,
    canRedo: false,
    readOnly: false,
    apply(recipe) {
      if (get().readOnly) return;
      const [next, patches, inverse] = produceWithPatches(get().doc, recipe);
      if (patches.length === 0) return;
      history.record(patches, inverse);
      set({ doc: next, ...sync() });
    },
    beginGesture() {
      history.beginGesture();
    },
    endGesture() {
      history.endGesture();
      set(sync());
    },
    undo() {
      if (get().readOnly) return;
      const inverse = history.undo();
      if (inverse) set({ doc: applyPatches(get().doc, inverse), ...sync() });
      else set(sync());
    },
    redo() {
      if (get().readOnly) return;
      const patches = history.redo();
      if (patches) set({ doc: applyPatches(get().doc, patches), ...sync() });
      else set(sync());
    },
    load(doc) {
      history.clear();
      set({ doc, ...sync() });
    },
    setReadOnly(on) {
      set({ readOnly: on });
    },
  };
});
