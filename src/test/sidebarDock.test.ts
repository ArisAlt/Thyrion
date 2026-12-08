import { describe, it, expect, beforeEach } from 'vitest';
import {
  dockReducer,
  DockState,
  panelShown,
  reservedWidth,
  loadPinned,
  savePinned,
  loadWidth,
  saveWidth,
  clampWidth,
  SIDEBAR_PINNED_KEY,
  SIDEBAR_STRIP,
  SIDEBAR_DEFAULT,
  SIDEBAR_MIN,
  SIDEBAR_MAX,
} from '../services/sidebarDock';

const pinned: DockState = { pinned: true, overlay: 'closed' };
const folded: DockState = { pinned: false, overlay: 'closed' };

describe('the session list dock', () => {
  it('unpinning folds the list to the strip, and pinning brings it back beside the terminals', () => {
    const f = dockReducer(pinned, 'togglePin');
    expect(f).toEqual(folded);
    expect(panelShown(f)).toBe(false);
    expect(dockReducer(f, 'togglePin')).toEqual(pinned);
  });

  it('pinning from the open overlay docks it, with no overlay left behind', () => {
    expect(dockReducer({ pinned: false, overlay: 'open' }, 'togglePin')).toEqual(pinned);
  });

  it('a click on the strip opens the list over the terminals, and a second click hides it', () => {
    const open = dockReducer(folded, 'toggleOpen');
    expect(open.overlay).toBe('open');
    expect(panelShown(open)).toBe(true);
    expect(dockReducer(open, 'toggleOpen').overlay).toBe('closed');
  });

  it('a list the pointer opened hides when it leaves; one opened by a click stays', () => {
    const hover = dockReducer(folded, 'hoverOpen');
    expect(hover.overlay).toBe('hover');
    expect(dockReducer(hover, 'hoverLeave').overlay).toBe('closed');
    const clicked = dockReducer(hover, 'open');
    expect(clicked.overlay).toBe('open');
    expect(dockReducer(clicked, 'hoverLeave').overlay).toBe('open');
    // Hovering the strip again doesn't downgrade an open list.
    expect(dockReducer(clicked, 'hoverOpen').overlay).toBe('open');
  });

  it('a click away closes the overlay, however it was opened', () => {
    expect(dockReducer({ pinned: false, overlay: 'open' }, 'close').overlay).toBe('closed');
    expect(dockReducer({ pinned: false, overlay: 'hover' }, 'close').overlay).toBe('closed');
  });

  it('a pinned list has no overlay: opening, hovering and closing change nothing', () => {
    for (const a of ['open', 'toggleOpen', 'hoverOpen', 'hoverLeave', 'close'] as const) {
      expect(dockReducer(pinned, a)).toBe(pinned);
    }
  });

  it('the terminals get the freed width when folded, and keep it while the overlay is open', () => {
    expect(reservedWidth(pinned, 300)).toBe(300);
    expect(reservedWidth(folded, 300)).toBe(SIDEBAR_STRIP);
    expect(reservedWidth({ pinned: false, overlay: 'open' }, 300)).toBe(SIDEBAR_STRIP);
  });
});

describe('the dock across restarts', () => {
  beforeEach(() => localStorage.clear());

  it('starts pinned the first time', () => {
    expect(loadPinned()).toBe(true);
  });

  it('remembers a folded list, and a pinned one', () => {
    savePinned(false);
    expect(localStorage.getItem(SIDEBAR_PINNED_KEY)).toBe('0');
    expect(loadPinned()).toBe(false);
    savePinned(true);
    expect(loadPinned()).toBe(true);
  });

  it('keeps the width it was dragged to, within its limits', () => {
    expect(loadWidth()).toBe(SIDEBAR_DEFAULT);
    saveWidth(320);
    expect(loadWidth()).toBe(320);
    localStorage.setItem('plinky_sidebar_width', '9000');
    expect(loadWidth()).toBe(SIDEBAR_DEFAULT);
    saveWidth(null);
    expect(localStorage.getItem('plinky_sidebar_width')).toBeNull();
    expect(clampWidth(10)).toBe(SIDEBAR_MIN);
    expect(clampWidth(9000)).toBe(SIDEBAR_MAX);
  });
});
