import { create } from 'zustand';
import { DEFAULT_ROTATE_STEP_DEG, DEFAULT_TRANSLATE_STEP } from '../core/math/snap';
import { useDocumentStore } from './documentStore';

export type GizmoMode = 'translate' | 'rotate' | 'scale';

export type EditorState = {
  selectedId: string | null;
  gizmoMode: GizmoMode;
  snapEnabled: boolean;
  translateStep: number;
  rotateStepDeg: number;
  activeShotId: string | null;
  select(id: string | null): void;
  setGizmoMode(m: GizmoMode): void;
  setSnapEnabled(on: boolean): void;
  setTranslateStep(s: number): void;
  setRotateStepDeg(s: number): void;
};

export const EDITOR_DEFAULTS = {
  selectedId: null,
  gizmoMode: 'translate',
  snapEnabled: true,
  translateStep: DEFAULT_TRANSLATE_STEP,
  rotateStepDeg: DEFAULT_ROTATE_STEP_DEG,
  activeShotId: null,
} as const satisfies Partial<EditorState>;

export const useEditorStore = create<EditorState>()((set) => ({
  ...EDITOR_DEFAULTS,
  select: (id) => set({ selectedId: id }),
  setGizmoMode: (m) => set({ gizmoMode: m }),
  setSnapEnabled: (on) => set({ snapEnabled: on }),
  setTranslateStep: (s) => set({ translateStep: s }),
  setRotateStepDeg: (s) => set({ rotateStepDeg: s }),
}));

useDocumentStore.subscribe((state) => {
  const { selectedId } = useEditorStore.getState();
  if (selectedId !== null && !Object.hasOwn(state.doc.nodes, selectedId)) {
    useEditorStore.setState({ selectedId: null });
  }
});
