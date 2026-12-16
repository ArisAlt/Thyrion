import { useSyncExternalStore } from 'react';

// What is going on in each tab's session, kept per tab and not in its view:
// a tab not on screen has no view, and as view state this was lost when the
// tab was left. "Pasting line 12 of 40" stayed up after a switch away and
// back, a running script lost its Stop button, and a hidden tab didn't know
// it had been connected, so a drop never reconnected it.

export interface TabRuntime {
  /** The protocol its connection was made with. */
  protocol?: string;
  /** The login of this connection worked. */
  wasLive: boolean;
  /** Automatic reconnects since a login last worked. */
  attempts: number;
  /** The user stopped the automatic reconnect; a reconnect clears it. */
  reconnectStopped: boolean;
  /** A paste going out line by line. */
  paste: { sent: number; total: number } | null;
  /** The script running on it, by file name. */
  script: string | null;
}

const states = new Map<string, TabRuntime>();
const listeners = new Set<() => void>();

export function tabRuntime(tabId: string): TabRuntime {
  let s = states.get(tabId);
  if (!s) {
    s = { wasLive: false, attempts: 0, reconnectStopped: false, paste: null, script: null };
    states.set(tabId, s);
  }
  return s;
}

/** The tab is closed. */
export function forgetTabRuntime(tabId: string) {
  states.delete(tabId);
}

/** A new connection starts in this tab. */
export function connectionStarts(tabId: string, protocol: string | undefined) {
  const s = tabRuntime(tabId);
  s.protocol = protocol;
  s.wasLive = false;
  s.reconnectStopped = false;
}

/** Its connection is up, and its login over: the next drop starts over. */
export function connectionIsLive(tabId: string) {
  const s = tabRuntime(tabId);
  s.wasLive = true;
  s.attempts = 0;
}

const changed = () => listeners.forEach(l => l());

export function setTabScript(tabId: string, script: string | null) {
  // Its end can come after the tab was closed: nothing to make a state for.
  if (!script && !states.has(tabId)) return;
  tabRuntime(tabId).script = script;
  changed();
}

export function setTabPaste(tabId: string, paste: TabRuntime['paste']) {
  if (!paste && !states.has(tabId)) return;
  tabRuntime(tabId).paste = paste;
  changed();
}

/** Progress of a paste under way. One already over stays over: its last
 *  progress can arrive after its end. */
export function tabPasteProgress(tabId: string, sent: number, total: number) {
  if (states.get(tabId)?.paste) setTabPaste(tabId, { sent, total });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

export const useTabScript = (tabId: string) => useSyncExternalStore(subscribe, () => states.get(tabId)?.script ?? null);
export const useTabPaste = (tabId: string) => useSyncExternalStore(subscribe, () => states.get(tabId)?.paste ?? null);
