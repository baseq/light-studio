/**
 * The inks of what is drawn over the plan and the side view (symbols, labels, handles, the wall tool): theme variables (src/index.css), so
 * they follow the appearance with the plan's paper (dark-appearance design, rule 4). Valid wherever SVG or CSS takes a colour.
 */
export const PLAN_INK = {
  /** Labels and outlines. */
  ink: 'var(--plan-ink)',
  /** The paper: label halos, the side view's background. */
  paper: 'var(--plan-paper)',
  light: 'var(--plan-light)',
  lightFill: 'var(--plan-light-fill)',
  camera: 'var(--plan-camera)',
  activeCamera: 'var(--plan-active-camera)',
  selection: 'var(--plan-selection)',
  /** An object seen edge-on (a standing plane), in the plan's outline colour. */
  edgeOn: 'var(--plan-edge-on)',
  /** The side view's floor line. */
  floor: 'var(--plan-floor)',
  /** The set's bounds: on the light paper the grid's axis colour; on the dark a little lighter than its axis, to read as a line. */
  bounds: 'var(--plan-bounds)',
  /** The edge of a panel drawn on the paper (the side view), so it stands apart from the plan. */
  panelEdge: 'var(--plan-panel-edge)',
  /** How strongly the paper outside the bounds is darkened (black at this opacity). */
  outsideOpacity: 'var(--plan-outside-opacity)',
} as const
