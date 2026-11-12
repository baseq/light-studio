import { create } from 'zustand';
import { DEFAULT_ROTATE_STEP_DEG, DEFAULT_TRANSLATE_STEP } from '../core/math/snap';
import type { SceneDocument, Vec3 } from '../core/schema/types';
import type { ViewLayout } from '../core/view/viewRects';
import { useDocumentStore } from './documentStore';

export type GizmoMode = 'translate' | 'rotate' | 'scale';

export type ViewMode = 'layout' | 'lit';

export type { ViewLayout };

export type EditorState = {
  selectedId: string | null;
  gizmoMode: GizmoMode;
  snapEnabled: boolean;
  translateStep: number;
  rotateStepDeg: number;
  activeShotId: string | null;
  /**
   * The rotation last typed into the inspector per node, in degrees (YXZ Euler). Shown only while it still
   * matches the node's stored rotation, so the readback does not rewrite what was typed. Not saved, not undoable.
   */
  typedRotations: Record<string, Vec3>;
  /** Layout shows the working view, Lit the lighting result. Not saved, not undoable. */
  viewMode: ViewMode;
  /** Neutral clay material override for judging light alone (the editor view only). Not saved, not undoable. */
  clay: boolean;
  /** Which views the viewport shows: the editor view, the active camera's view, or both. Not saved, not undoable. */
  viewLayout: ViewLayout;
  select(id: string | null): void;
  setGizmoMode(m: GizmoMode): void;
  setSnapEnabled(on: boolean): void;
  setTranslateStep(s: number): void;
  setRotateStepDeg(s: number): void;
  setTypedRotation(id: string, deg: Vec3): void;
  setViewMode(m: ViewMode): void;
  setClay(on: boolean): void;
  setViewLayout(l: ViewLayout): void;
};

export const EDITOR_DEFAULTS = {
  selectedId: null,
  gizmoMode: 'translate',
  snapEnabled: true,
  translateStep: DEFAULT_TRANSLATE_STEP,
  rotateStepDeg: DEFAULT_ROTATE_STEP_DEG,
  activeShotId: null,
  typedRotations: {},
  viewMode: 'layout',
  clay: false,
  viewLayout: 'editor',
} as const satisfies Partial<EditorState>;

export const useEditorStore = create<EditorState>()((set) => ({
  ...EDITOR_DEFAULTS,
  select: (id) => set({ selectedId: id }),
  setGizmoMode: (m) => set({ gizmoMode: m }),
  setSnapEnabled: (on) => set({ snapEnabled: on }),
  setTranslateStep: (s) => set({ translateStep: s }),
  setRotateStepDeg: (s) => set({ rotateStepDeg: s }),
  setTypedRotation: (id, deg) => set((s) => ({ typedRotations: { ...s.typedRotations, [id]: deg } })),
  setViewMode: (m) => set({ viewMode: m }),
  setClay: (on) => set({ clay: on }),
  setViewLayout: (l) => set({ viewLayout: l }),
}));

/** The view a scene opens in: Lit when it has any light or an environment source other than none, otherwise Layout. */
export function viewModeFor(doc: SceneDocument): ViewMode {
  return doc.environment.source.kind !== 'none' || Object.values(doc.nodes).some((n) => n.kind === 'light') ? 'lit' : 'layout';
}

useDocumentStore.subscribe((state) => {
  const { selectedId } = useEditorStore.getState();
  if (selectedId !== null && !Object.hasOwn(state.doc.nodes, selectedId)) {
    useEditorStore.setState({ selectedId: null });
  }
});
