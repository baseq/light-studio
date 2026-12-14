import { create } from 'zustand';
import { DEFAULT_ROTATE_STEP_DEG, DEFAULT_TRANSLATE_STEP } from '../core/math/snap';
import { resolveNode } from '../core/scene/resolve';
import { onlyViewerExposureChanged } from '../core/scene/viewerExposure';
import type { SceneDocument, Vec3 } from '../core/schema/types';
import { DEFAULT_PLAN_VIEW, type PlanView } from '../core/view/plan';
import type { QualityChoice, QualityTestResult, QualityTier } from '../core/view/quality';
import type { ViewLayout } from '../core/view/viewRects';
import { useDocumentStore } from './documentStore';

export type GizmoMode = 'translate' | 'rotate' | 'scale';

export type ViewMode = 'layout' | 'lit';

/** Rendering quality tiers (the table in src/core/view/quality.ts gives what each means). */
export type { QualityChoice, QualityTestResult, QualityTier };

export type { ViewLayout };

/**
 * An open ring: an add ring (on empty space) or an object ring (on a node), opened at a page point. `floorPoint` is where the press met the
 * floor (y = 0), when it did; `pointerId` the pointer whose hold opened it, still down for slide-to-pick (null when no pointer opened it).
 */
export type RingState = {
  kind: 'add' | 'object';
  at: { x: number; y: number };
  nodeId: string | null;
  floorPoint: Vec3 | null;
  pointerId: number | null;
  /** Opened by a button (the Add button): placed beside it, anywhere in the visible scene, rather than in the editor view. */
  fromButton?: boolean;
};

/** The stages (M3): what the add ring offers, what the drawer shows first and the default editor view. */
export type Stage = 'set' | 'light' | 'camera';

/** How the editor view looks at the scene: the 3D perspective view or the overhead plan (M3 Task 3). */
export type EditorProjection = 'perspective' | 'plan';

export type EditorState = {
  selectedId: string | null;
  gizmoMode: GizmoMode;
  /** Snapping (off by default): moves and turns go in steps of the move and rotate step from where the drag started. Not saved, not undoable. */
  snapEnabled: boolean;
  /** Fine (off by default): moves and turns follow the pointer at a tenth of their normal amount. Not saved, not undoable. */
  fineEnabled: boolean;
  /**
   * The live readout of a drag (the change from its start), set by the drag code while a drag runs and null otherwise, with the page point the
   * pointer last gave the drag (null: none known). Not saved, not undoable.
   */
  dragReadout: { text: string; at: { x: number; y: number } | null } | null;
  /** A short notice over the scene ("Fresnel spot 1 is no longer aimed"), with an Undo button when `undo`; it goes by itself. Not saved. */
  notice: { text: string; undo: boolean } | null;
  /** Whether the empty-scene hint has done its job (findable-tools design, rule 5): kept on this device. Not saved, not undoable. */
  holdHintDone: boolean;
  /** Ends the hint for good (its close button; a ring opened by a hold does it too). */
  endHoldHint(): void;
  showNotice(text: string, options?: { undo?: boolean }): void;
  clearNotice(): void;
  setFineEnabled(on: boolean): void;
  setDragReadout(text: string | null, at?: { x: number; y: number }): void;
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
  /** In the inset layout (M3 Task 6): the editor view is the large one and the camera view the small one ("Swap views"). Not saved, not undoable. */
  insetSwapped: boolean;
  toggleInsetSwapped(): void;
  /**
   * The layout the user last chose in each stage this session (a stage absent: none yet). Entering a stage shows its own: the one chosen
   * there, else the inset layout for the Camera stage and the editor alone for Set and Light. Not saved, not undoable.
   */
  stageLayouts: Partial<Record<Stage, ViewLayout>>;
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
  /**
   * The rendering quality tier in use: the user's choice, or for Automatic the timing test's (src/engine/qualitySettings.ts sets it; tests
   * set it through the browser hook). A device setting: not saved with the scene, not undoable.
   */
  qualityTier: QualityTier;
  /** What the user chose in the Quality control (stored in `localStorage` by src/engine/qualitySettings.ts). */
  qualityChoice: QualityChoice;
  /** The timing test's result (stored with it), or null before one; set by src/engine/qualitySettings.ts. */
  qualityTest: QualityTestResult | null;
  /** The timing test is running. */
  qualityTesting: boolean;
  /** False colour in the camera view (off by default). Not saved, not undoable. */
  falseColour: boolean;
  /** Set by the camera view, not the user: this device has no display pass (no linear image), so there is no false colour. */
  falseColourUnavailable: boolean;
  /** Frame-guide overlays of the camera view beside the delivery frame (off by default). Not saved, not undoable. */
  actionSafe: boolean;
  titleSafe: boolean;
  centreCross: boolean;
  /**
   * Set while a camera's Auto meters with no Lit view on the canvas (the editor layout in Layout view): the scene lights are mounted for the
   * reading (the editor view does not see them: they are on the Lit layer) and taken out again after it. Not saved, not undoable.
   */
  meterLights: boolean;
  /**
   * How the last Auto reading of a camera sat against 18% grey at the camera's settings after Auto (stops: positive over), for the inspector's
   * "Exposure" read-out. Cleared by any change to the scene or the camera (except the viewer exposure alone), a load and a change of shot.
   */
  cameraReading: { cameraId: string; stops: number } | null;
  /** The note Auto or Copy to viewer left for a camera (clamped, or nothing to meter); cleared as `cameraReading` is. */
  cameraNote: { cameraId: string; text: string } | null;
  /** The open ring, or null. Not saved, not undoable; closed when its node leaves the scene and on a load. */
  ring: RingState | null;
  openRing(ring: RingState): void;
  closeRing(): void;
  /** The stage (M3). Not saved, not undoable. */
  stage: Stage;
  /**
   * The settings drawer. Selecting a node opens it and clearing the selection closes it;
   * tucking it away leaves the selection. Not saved, not undoable.
   */
  drawer: 'closed' | 'open';
  /** How the editor view projects the scene: the same in every stage (lights and cameras are added in the plan too). Not saved, not undoable. */
  editorProjection: EditorProjection;
  /** What the plan shows (its centre and zoom); set by pans and zooms, and fitted to the scene the first time the plan is entered for it. Not saved, not undoable. */
  planView: PlanView;
  setPlanView(v: PlanView): void;
  /**
   * Where the next add from the Add button goes: the floor point of the last tap on empty space in the plan (owner checkpoint 2), until something is
   * selected (an add selects what it added) or another scene is loaded; null for the usual placement. Not saved, not undoable.
   */
  addPoint: Vec3 | null;
  setAddPoint(p: Vec3 | null): void;
  /**
   * Wall mode (M3 Task 5): the Set stage's "Wall" draws walls in the plan, and the plan's presses are the wall tool's (src/ui/plan/WallTool.tsx):
   * no ring opens on a hold, a tap neither selects nor marks the add point, and one finger does not pan (two still pan and pinch). Starting it
   * shows the plan and clears the selection, the add point and an open ring; it ends with Done or a double-tap, and when the stage leaves Set,
   * the editor view goes to 3D or a scene is loaded. Not saved, not undoable.
   */
  wallMode: boolean;
  setWallMode(on: boolean): void;
  setStage(s: Stage): void;
  setDrawer(d: 'closed' | 'open'): void;
  setEditorProjection(p: EditorProjection): void;
  /** Selects a node (null: nothing) and opens the drawer on it; clearing the selection closes the drawer. */
  select(id: string | null): void;
  setGizmoMode(m: GizmoMode): void;
  setSnapEnabled(on: boolean): void;
  setTranslateStep(s: number): void;
  setRotateStepDeg(s: number): void;
  setTypedRotation(id: string, deg: Vec3): void;
  setViewMode(m: ViewMode): void;
  setClay(on: boolean): void;
  setViewLayout(l: ViewLayout): void;
  /**
   * "Close camera view": the editor alone. In the Camera stage (ruling R6-4) only for now, without making it the stage's chosen layout, so
   * entering the stage again shows its own layout (the inset unless another was chosen there; its ring offers "Editor view" to keep the
   * editor). In Set and Light, closing is the only way back to the editor, so it is that stage's chosen layout (final review I1): the camera
   * view a Look through opened there does not come back on the next visit.
   */
  closeCameraView(): void;
  setDepthOfField(on: boolean): void;
  setQualityTier(t: QualityTier): void;
  setFalseColour(on: boolean): void;
  setActionSafe(on: boolean): void;
  setTitleSafe(on: boolean): void;
  setCentreCross(on: boolean): void;
};

/** Where this device remembers that the empty-scene hint is done (findable-tools design, rule 5). */
export const HOLD_HINT_KEY = 'lightStudio.holdHintDone';

/** Whether this device has ended the hint; false where storage cannot be read (the hint then shows, and ends for the session). */
export function readHoldHintDone(): boolean {
  try {
    return localStorage.getItem(HOLD_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHoldHintDone(): void {
  try {
    localStorage.setItem(HOLD_HINT_KEY, '1');
  } catch {
    // Storage blocked: remembered for this session only (the store's flag).
  }
}

export const EDITOR_DEFAULTS = {
  selectedId: null,
  gizmoMode: 'translate',
  snapEnabled: false,
  fineEnabled: false,
  dragReadout: null,
  notice: null,
  holdHintDone: false,
  translateStep: DEFAULT_TRANSLATE_STEP,
  rotateStepDeg: DEFAULT_ROTATE_STEP_DEG,
  activeShotId: null,
  typedRotations: {},
  viewMode: 'layout',
  clay: false,
  viewLayout: 'editor',
  insetSwapped: false,
  stageLayouts: {},
  depthOfField: true,
  blurLimited: false,
  depthOfFieldUnavailable: false,
  dofPending: false,
  qualityTier: 'high',
  qualityChoice: 'auto',
  qualityTest: null,
  qualityTesting: false,
  falseColour: false,
  falseColourUnavailable: false,
  actionSafe: false,
  titleSafe: false,
  centreCross: false,
  meterLights: false,
  cameraReading: null,
  cameraNote: null,
  ring: null,
  stage: 'set',
  drawer: 'closed',
  editorProjection: 'perspective',
  planView: DEFAULT_PLAN_VIEW,
  addPoint: null,
  wallMode: false,
} as const satisfies Partial<EditorState>;

/** The layout each stage shows until the user chooses another there (ruling R6-1). */
const DEFAULT_STAGE_LAYOUT: Record<Stage, ViewLayout> = { set: 'editor', light: 'editor', camera: 'inset' };

export const useEditorStore = create<EditorState>()((set) => ({
  ...EDITOR_DEFAULTS,
  holdHintDone: readHoldHintDone(),
  endHoldHint: () => {
    writeHoldHintDone();
    set({ holdHintDone: true });
  },
  select: (id) => set(id === null ? { selectedId: null, drawer: 'closed' } : { selectedId: id, drawer: 'open', addPoint: null }),
  setGizmoMode: (m) => set({ gizmoMode: m }),
  setSnapEnabled: (on) => set({ snapEnabled: on }),
  setFineEnabled: (on) => set({ fineEnabled: on }),
  setDragReadout: (text, at) => set({ dragReadout: text === null ? null : { text, at: at ?? null } }),
  showNotice: (text, { undo = false } = {}) => set({ notice: { text, undo } }),
  clearNotice: () => set({ notice: null }),
  setTranslateStep: (s) => set({ translateStep: s }),
  setRotateStepDeg: (s) => set({ rotateStepDeg: s }),
  setTypedRotation: (id, deg) => set((s) => ({ typedRotations: { ...s.typedRotations, [id]: deg } })),
  setViewMode: (m) => {
    // A view chosen (by the user, or by adding a light) replaces any fall-back to Layout: an undo no longer turns Lit back on.
    fellBackToLayout = false;
    set({ viewMode: m });
  },
  setClay: (on) => set({ clay: on }),
  // A layout chosen in a stage is that stage's for the session (see setStage).
  setViewLayout: (l) => set((s) => ({ viewLayout: l, stageLayouts: { ...s.stageLayouts, [s.stage]: l } })),
  closeCameraView: () => set((s) => (s.stage === 'camera' ? { viewLayout: 'editor' } : { viewLayout: 'editor', stageLayouts: { ...s.stageLayouts, [s.stage]: 'editor' } })),
  toggleInsetSwapped: () => set((s) => ({ insetSwapped: !s.insetSwapped })),
  setDepthOfField: (on) => set({ depthOfField: on }),
  setQualityTier: (t) => set({ qualityTier: t }),
  setFalseColour: (on) => set({ falseColour: on }),
  setActionSafe: (on) => set({ actionSafe: on }),
  setTitleSafe: (on) => set({ titleSafe: on }),
  setCentreCross: (on) => set({ centreCross: on }),
  // A ring opened by a hold shows the gesture is known: the empty-scene hint goes for good (findable-tools design, rule 5).
  openRing: (ring) => {
    if (ring.fromButton) return set({ ring });
    writeHoldHintDone();
    set({ ring, holdHintDone: true });
  },
  closeRing: () => set({ ring: null }),
  // Each stage shows its own layout (ruling R6-1): the one chosen there this session, else the Camera stage's inset (the camera view large,
  // the editor in a corner) and the editor alone for Set and Light.
  setStage: (stage) =>
    set((s) => {
      if (stage === s.stage) return stage === 'set' ? { stage } : { stage, wallMode: false };
      const viewLayout = s.stageLayouts[stage] ?? DEFAULT_STAGE_LAYOUT[stage];
      return stage === 'set' ? { stage, viewLayout } : { stage, wallMode: false, viewLayout };
    }),
  setDrawer: (drawer) => set({ drawer }),
  setPlanView: (planView) => set({ planView }),
  setAddPoint: (addPoint) => set({ addPoint }),
  setEditorProjection: (editorProjection) => set(editorProjection === 'plan' ? { editorProjection } : { editorProjection, wallMode: false }),
  setWallMode: (on) => set(on ? { wallMode: true, editorProjection: 'plan', selectedId: null, drawer: 'closed', addPoint: null, ring: null } : { wallMode: false }),
}));

/**
 * Editor state that only the DOM reads: changing it needs no new frame of the viewport. The frame-guide overlays, what the camera view
 * reports about itself for the controls' status ("Blur limited", depth of field pending), which it writes during a frame, a camera's
 * last Auto reading and note, the Quality control's choice and test (the tier they lead to, `qualityTier`, is not overlay-only), the open ring, and the
 * stage (what it changes in the canvas, the cameras' outlines, asks for its own frame: CameraObject.tsx), drawer and remembered projections (the projection in use, `editorProjection`, is not overlay-only), Fine (read by the drag code
 * when the pointer moves), the drag readout, the notice and the hold hint.
 */
export const OVERLAY_ONLY_KEYS = ['actionSafe', 'titleSafe', 'centreCross', 'blurLimited', 'dofPending', 'cameraReading', 'cameraNote', 'qualityChoice', 'qualityTest', 'qualityTesting', 'ring', 'stage', 'drawer', 'addPoint', 'wallMode', 'stageLayouts', 'fineEnabled', 'dragReadout', 'notice', 'holdHintDone'] as const satisfies readonly (keyof EditorState)[];

/**
 * Editor state that only the editor view shows: changing it needs a frame of the editor view alone, in which the camera view presents the
 * image it kept (as an orbit does). How the editor view projects the scene, and the plan's pan and zoom.
 */
export const EDITOR_VIEW_ONLY_KEYS = ['editorProjection', 'planView'] as const satisfies readonly (keyof EditorState)[];

/**
 * Whether the scene has a light source in a shot (null: the base scene): an environment source other than none (a bundled sky or an
 * imported HDRI, whatever its brightness: as when a scene opens), or a light that is shown there (it and every parent visible in the shot).
 * A light switched off still counts: its dark picture is what is being judged.
 */
export function hasLightSource(doc: SceneDocument, shotId: string | null): boolean {
  if (doc.environment.source.kind !== 'none') return true;
  const shown = (id: string | null): boolean => id === null || (Object.hasOwn(doc.nodes, id) && resolveNode(doc, shotId, id).visible && shown(resolveNode(doc, shotId, id).parentId));
  return Object.values(doc.nodes).some((n) => n.kind === 'light' && shown(n.id));
}

/** The view a scene opens in: Lit when it has a light source (see `hasLightSource`), otherwise Layout. */
export function viewModeFor(doc: SceneDocument): ViewMode {
  return hasLightSource(doc, null) ? 'lit' : 'layout';
}

/**
 * Lit view with nothing to light the scene shows nothing, so the view follows the scene's light the other way too, beside the switch to Lit
 * that adding the first light makes (`addLight`): a change that leaves the scene without a light source (the last light deleted or
 * hidden, the environment set to none) turns Lit view into Layout view, and a change that brings light back (an undo, showing the light
 * again) turns it back into Lit, unless the user chose a view meanwhile. A load is neither: the session sets the view it opens in.
 */
let fellBackToLayout = false;
function followLight(prev: SceneDocument, next: SceneDocument): void {
  const { viewMode, activeShotId } = useEditorStore.getState();
  const shot = activeShotId !== null && Object.hasOwn(next.shots, activeShotId) ? activeShotId : null;
  const before = hasLightSource(prev, shot);
  const after = hasLightSource(next, shot);
  if (before && !after && viewMode === 'lit') {
    useEditorStore.setState({ viewMode: 'layout' });
    fellBackToLayout = true;
  } else if (!before && after && fellBackToLayout && viewMode === 'layout') {
    useEditorStore.setState({ viewMode: 'lit' });
    fellBackToLayout = false;
  }
}

let ringLoads = useDocumentStore.getState().loadGeneration();
useDocumentStore.subscribe((state, prev) => {
  const { selectedId, cameraReading, cameraNote, ring } = useEditorStore.getState();
  if (selectedId !== null && !Object.hasOwn(state.doc.nodes, selectedId)) {
    useEditorStore.setState({ selectedId: null, drawer: 'closed' });
  }
  // A ring offers actions on the scene it was opened in, and on its node.
  const loads = state.loadGeneration();
  if (state.doc !== prev.doc) {
    if (loads === ringLoads) followLight(prev.doc, state.doc);
    else fellBackToLayout = false;
  }
  if (loads !== ringLoads && useEditorStore.getState().addPoint !== null) useEditorStore.setState({ addPoint: null });
  // Another scene ends wall mode: its walls are not the ones being drawn.
  if (loads !== ringLoads && useEditorStore.getState().wallMode) useEditorStore.setState({ wallMode: false });
  if (ring && (loads !== ringLoads || (ring.nodeId !== null && !Object.hasOwn(state.doc.nodes, ring.nodeId)))) useEditorStore.setState({ ring: null });
  ringLoads = loads;
  // A camera's last reading describes the scene and the settings it was taken with: any other change makes it stale.
  if ((cameraReading || cameraNote) && state.doc !== prev.doc && !onlyViewerExposureChanged(prev.doc, state.doc)) {
    useEditorStore.setState({ cameraReading: null, cameraNote: null });
  }
});

useEditorStore.subscribe((state, prev) => {
  if (state.activeShotId !== prev.activeShotId && (state.cameraReading || state.cameraNote)) useEditorStore.setState({ cameraReading: null, cameraNote: null });
});
