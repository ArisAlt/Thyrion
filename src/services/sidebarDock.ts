// The Sessions panel's dock, after SecureCRT's Session Manager: pinned, it
// sits beside the terminals; unpinned (auto-hide), it folds to a thin strip
// at the left edge and opens over the terminals when the strip is clicked
// or hovered, and hides again when you click away.
//
// Only "pinned" is remembered across restarts. Whether the overlay is open
// is not: the app always starts with it closed.

export const SIDEBAR_PINNED_KEY = 'plinky_sidebar_pinned';
export const SIDEBAR_WIDTH_KEY = 'plinky_sidebar_width';
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 480;
export const SIDEBAR_DEFAULT = 256;
/** The collapsed strip, wide enough for its vertical "Sessions" label. */
export const SIDEBAR_STRIP = 24;

/** closed: only the strip shows. hover: opened by the pointer resting on
 *  the strip, and it hides again when the pointer leaves. open: opened by a
 *  click, a key or focus inside it, and it stays until you click away. */
export type Overlay = 'closed' | 'hover' | 'open';

export interface DockState {
  pinned: boolean;
  overlay: Overlay;
}

export type DockAction =
  | 'togglePin'
  | 'open'
  | 'toggleOpen'
  | 'hoverOpen'
  | 'hoverLeave'
  | 'close';

export function dockReducer(s: DockState, a: DockAction): DockState {
  switch (a) {
    case 'togglePin':
      return { pinned: !s.pinned, overlay: 'closed' };
    case 'open':
      return s.pinned || s.overlay === 'open' ? s : { ...s, overlay: 'open' };
    case 'toggleOpen':
      if (s.pinned) return s;
      return { ...s, overlay: s.overlay === 'open' ? 'closed' : 'open' };
    case 'hoverOpen':
      return s.pinned || s.overlay !== 'closed' ? s : { ...s, overlay: 'hover' };
    case 'hoverLeave':
      // A panel the pointer opened goes when it leaves; one you clicked
      // into, or opened with a key, stays until you click away.
      return s.overlay === 'hover' ? { ...s, overlay: 'closed' } : s;
    case 'close':
      return s.overlay === 'closed' ? s : { ...s, overlay: 'closed' };
  }
}

/** Is the session list on screen, docked or over the terminals? */
export const panelShown = (s: DockState) => s.pinned || s.overlay !== 'closed';

/** The width the dock takes from the terminals. The overlay takes none: it
 *  lies over them, and they keep their size. */
export const reservedWidth = (s: DockState, width: number) => (s.pinned ? width : SIDEBAR_STRIP);

export const clampWidth = (n: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, n));

export function loadPinned(): boolean {
  try { return localStorage.getItem(SIDEBAR_PINNED_KEY) !== '0'; } catch { return true; }
}

export function savePinned(pinned: boolean) {
  try { localStorage.setItem(SIDEBAR_PINNED_KEY, pinned ? '1' : '0'); } catch { /* not remembered */ }
}

export function loadWidth(): number {
  try {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (saved >= SIDEBAR_MIN && saved <= SIDEBAR_MAX) return saved;
  } catch { /* storage unavailable: default width */ }
  return SIDEBAR_DEFAULT;
}

export function saveWidth(width: number | null) {
  try {
    if (width === null) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
    else localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
  } catch { /* not remembered */ }
}
