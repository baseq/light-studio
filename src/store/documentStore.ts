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
  /** Counts `load`s (a method, so reading it never notifies subscribers): a different value means a different scene (or the same one reopened). */
  loadGeneration(): number;
  /**
   * Changes whenever something other than an edit happens to the history: a gesture begins or ends, an undo, a redo, a load. A caller that holds
   * a gesture open across time compares it to see that the gesture is still its own and that nothing else has touched the history.
   */
  historyGeneration(): number;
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
let loads = 0;
let historyEvents = 0;

export const useDocumentStore = create<DocumentState>()((set, get) => {
  const sync = () => ({ canUndo: history.canUndo, canRedo: history.canRedo });
  return {
    doc: createEmptyScene('Untitled', 0),
    canUndo: false,
    canRedo: false,
    loadGeneration: () => loads,
    historyGeneration: () => historyEvents,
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
      historyEvents++;
    },
    endGesture() {
      history.endGesture();
      historyEvents++;
      set(sync());
    },
    undo() {
      if (get().readOnly) return;
      const inverse = history.undo();
      historyEvents++;
      if (inverse) set({ doc: applyPatches(get().doc, inverse), ...sync() });
      else set(sync());
    },
    redo() {
      if (get().readOnly) return;
      const patches = history.redo();
      historyEvents++;
      if (patches) set({ doc: applyPatches(get().doc, patches), ...sync() });
      else set(sync());
    },
    load(doc) {
      history.clear();
      loads++;
      historyEvents++;
      set({ doc, ...sync() });
    },
    setReadOnly(on) {
      set({ readOnly: on });
    },
  };
});
