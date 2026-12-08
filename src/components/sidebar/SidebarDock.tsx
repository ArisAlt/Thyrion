import React, { useEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Terminal } from 'lucide-react';
import {
  DockAction,
  DockState,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_STRIP,
  clampWidth,
  dockReducer,
  loadPinned,
  loadWidth,
  panelShown,
  reservedWidth,
  savePinned,
  saveWidth,
} from '../../services/sidebarDock';

/** How long the pointer rests on the strip before the list opens, and how
 *  long it may stray off a list it opened before that closes. */
const HOVER_OPEN_MS = 300;
const HOVER_CLOSE_MS = 400;

export interface Dock {
  state: DockState;
  dispatch: React.Dispatch<DockAction>;
  width: number;
  setWidth: (n: number) => void;
  /** Pin or unpin (auto-hide) the list: its header's pin and Ctrl+Shift+S. */
  togglePin: () => void;
  /** Opens a folded list over the terminals, at once, so its search box
   *  can take the focus next (Ctrl+Shift+O). */
  reveal: () => void;
  stripRef: React.RefObject<HTMLButtonElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
}

export function useSidebarDock(): Dock {
  const [state, dispatch] = useReducer(dockReducer, undefined, () => ({ pinned: loadPinned(), overlay: 'closed' as const }));
  const [width, setWidth] = useState(loadWidth);
  const stateRef = useRef(state);
  stateRef.current = state;
  const stripRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const togglePin = () => {
    const wasPinned = stateRef.current.pinned;
    const focusInside = !!panelRef.current?.contains(document.activeElement);
    flushSync(() => dispatch('togglePin'));
    savePinned(!wasPinned);
    // The pin that was pressed has just folded away with the list: the
    // keyboard goes to the strip that replaced it, not to nowhere.
    if (wasPinned && focusInside) stripRef.current?.focus();
  };
  const reveal = () => {
    if (!stateRef.current.pinned) flushSync(() => dispatch('open'));
  };
  return { state, dispatch, width, setWidth, togglePin, reveal, stripRef, panelRef };
}

const searchBox = (panel: HTMLElement | null) =>
  panel?.querySelector<HTMLInputElement>('input[aria-label="Search sessions"]') ?? null;

/** The session list beside the terminals, or folded to a strip at the left
 *  edge (SecureCRT's auto-hide Session Manager). */
export const SidebarDock: React.FC<{ dock: Dock; children: React.ReactNode }> = ({ dock, children }) => {
  const { state, dispatch, width, setWidth, stripRef, panelRef } = dock;
  const rootRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const clearTimer = () => { window.clearTimeout(timer.current); timer.current = undefined; };
  const later = (ms: number, action: DockAction) => {
    clearTimer();
    timer.current = window.setTimeout(() => { timer.current = undefined; dispatch(action); }, ms);
  };
  useEffect(() => clearTimer, []);

  const shown = panelShown(state);
  const overlay = !state.pinned && shown;

  // Click away: a press anywhere outside the strip and the list hides it.
  // Not inside a dialog: one the list opened (Delete session?) sits on top.
  useEffect(() => {
    if (!overlay) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || rootRef.current?.contains(t) || t.closest?.('[aria-modal="true"]')) return;
      dispatch('close');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [overlay, dispatch]);

  const onFocusOut = (e: React.FocusEvent) => {
    // The keyboard left the list (Tab, or a session opened and its terminal
    // took the focus): it folds away, as SecureCRT's does.
    const next = e.relatedTarget as Element | null;
    if (!overlay || !next || rootRef.current?.contains(next) || next.closest('[aria-modal="true"]')) return;
    dispatch('close');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' || !overlay || e.defaultPrevented) return;
    // A name being typed (a new folder) takes its own Escape.
    const field = (e.target as HTMLElement).closest('input, textarea');
    if (field && field !== searchBox(panelRef.current)) return;
    e.preventDefault();
    dispatch('close');
    stripRef.current?.focus();
  };

  const resizeTo = (n: number, save = true) => {
    const next = clampWidth(n);
    setWidth(next);
    if (save) saveWidth(next);
  };
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = width;
    let next = startWidth;
    const move = (ev: PointerEvent) => {
      next = clampWidth(startWidth + ev.clientX - startX);
      setWidth(next);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      saveWidth(next);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  };

  return (
    <div
      ref={rootRef}
      data-sidebar={state.pinned ? 'pinned' : 'collapsed'}
      data-overlay={state.overlay}
      onKeyDown={onKeyDown}
      onBlur={onFocusOut}
      onPointerEnter={() => { if (state.overlay === 'hover') clearTimer(); }}
      onPointerLeave={() => { if (state.overlay === 'hover') later(HOVER_CLOSE_MS, 'hoverLeave'); else if (state.overlay === 'closed') clearTimer(); }}
      className="relative flex-shrink-0 h-full"
      style={{ width: reservedWidth(state, width) }}
    >
      {!state.pinned && (
        <button
          ref={stripRef}
          type="button"
          aria-label="Session list"
          aria-expanded={shown}
          aria-controls="session-panel"
          title="Session list. The pin in its header keeps it open (Ctrl+Shift+S)"
          onPointerEnter={() => { if (state.overlay === 'closed') later(HOVER_OPEN_MS, 'hoverOpen'); }}
          onClick={() => {
            clearTimer();
            const opening = state.overlay !== 'open';
            flushSync(() => dispatch('toggleOpen'));
            if (opening) searchBox(panelRef.current)?.focus();
          }}
          className={`sidebar-strip h-full w-full flex flex-col items-center gap-2 pt-2.5 border-r border-plinky-800 focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sky-500 ${
            shown ? 'bg-plinky-800 text-sky-300' : 'bg-plinky-900 text-slate-300 hover:bg-plinky-800 hover:text-sky-300'
          }`}
        >
          <Terminal aria-hidden className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-semibold text-meta tracking-wider uppercase [writing-mode:vertical-rl]">Sessions</span>
        </button>
      )}
      <div
        id="session-panel"
        ref={panelRef}
        hidden={!shown}
        onFocusCapture={() => { if (state.overlay === 'hover') { clearTimer(); dispatch('open'); } }}
        className={state.pinned ? 'relative h-full' : 'sidebar-overlay absolute top-0 bottom-0 z-30 shadow-2xl'}
        style={state.pinned ? undefined : { left: SIDEBAR_STRIP, width }}
      >
        {children}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize session list"
          aria-valuenow={width}
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={() => { setWidth(SIDEBAR_DEFAULT); saveWidth(null); }}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
            if (!step) return;
            e.preventDefault();
            resizeTo(width + step);
          }}
          className="absolute top-0 -right-1 w-2 h-full cursor-col-resize z-10 group/resize focus:outline-none"
        >
          <div className="mx-auto h-full w-px bg-transparent group-hover/resize:bg-sky-500/60 group-focus/resize:bg-sky-500/60 transition-colors" />
        </div>
      </div>
    </div>
  );
};
