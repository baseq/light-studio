import { create } from 'zustand';
import { DEFAULT_ROTATE_STEP_DEG, DEFAULT_TRANSLATE_STEP } from '../core/math/snap';
import type { SceneDocument, Vec3 } from '../core/schema/types';
import type { ViewLayout } from '../core/view/viewRects';
import { useDocumentStore } from './documentStore';

export type GizmoMode = 'translate' | 'rotate' | 'scale';

export type ViewMode = 'layout' | 'lit';

/** Rendering quality tiers (the engine's table in src/engine/quality.ts gives what each means). */
export type QualityTier = 'high' | 'medium' | 'low';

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
  /** Depth of field in the camera view (on by default). Not saved, not undoable. */
  depthOfField: boolean;
  /**
   * Set by the camera view, not the user. `blurLimited`: the last frame had blur circles larger than the depth of field draws (they were drawn
   * at its maximum); `depthOfFieldUnavailable`: this device cannot render the camera view's linear image, so there is no depth of field.
   */
  blurLimited: boolean;
  depthOfFieldUnavailable: boolean;
  /**
   * Set by the camera view, not the user: depth of field is needed but the camera view still shows the image without it (its first frame
   * presents the plain image while its programs compile; the blurred frame follows). False once a blurred frame is presented, or when depth
   * of field is skipped or off. Anything reading or exporting the camera view's pixels must wait for it to be false.
   */
  dofPending: boolean;
  /** The rendering quality tier (fixed at High until Task 8 chooses it per device; tests set it). */
  qualityTier: QualityTier;
  /** False colour in the camera view (off by default). Not saved, not undoable. */
  falseColour: boolean;
  /** Set by the camera view, not the user: this device has no display pass (no linear image), so there is no false colour. */
  falseColourUnavailable: boolean;
  /** Frame-guide overlays of the camera view beside the delivery frame (off by default). Not saved, not undoable. */
  actionSafe: boolean;
  titleSafe: boolean;
  centreCross: boolean;
  select(id: string | null): void;
  setGizmoMode(m: GizmoMode): void;
  setSnapEnabled(on: boolean): void;
  setTranslateStep(s: number): void;
  setRotateStepDeg(s: number): void;
  setTypedRotation(id: string, deg: Vec3): void;
  setViewMode(m: ViewMode): void;
  setClay(on: boolean): void;
  setViewLayout(l: ViewLayout): void;
  setDepthOfField(on: boolean): void;
  setQualityTier(t: QualityTier): void;
  setFalseColour(on: boolean): void;
  setActionSafe(on: boolean): void;
  setTitleSafe(on: boolean): void;
  setCentreCross(on: boolean): void;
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
  depthOfField: true,
  blurLimited: false,
  depthOfFieldUnavailable: false,
  dofPending: false,
  qualityTier: 'high',
  falseColour: false,
  falseColourUnavailable: false,
  actionSafe: false,
  titleSafe: false,
  centreCross: false,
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
  setDepthOfField: (on) => set({ depthOfField: on }),
  setQualityTier: (t) => set({ qualityTier: t }),
  setFalseColour: (on) => set({ falseColour: on }),
  setActionSafe: (on) => set({ actionSafe: on }),
  setTitleSafe: (on) => set({ titleSafe: on }),
  setCentreCross: (on) => set({ centreCross: on }),
}));

/**
 * Editor state that only the DOM reads: changing it needs no new frame of the viewport. The frame-guide overlays, and what the camera view
 * reports about itself for the controls' status ("Blur limited", depth of field pending), which it writes during a frame.
 */
export const OVERLAY_ONLY_KEYS = ['actionSafe', 'titleSafe', 'centreCross', 'blurLimited', 'dofPending'] as const satisfies readonly (keyof EditorState)[];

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
