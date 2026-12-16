import type { TerminalTab } from '../types/session';
import {
  applySerialSettings, closeTerminalSession, isSessionClosed, readPuttySession, reopenSessionId,
  sessionEndedByError, setSyncChannel, startSessionInBackground, trackStart,
} from './tauriBridge';
import { RECONNECT_DELAYS_S, SessionSavedDetail } from './appEvents';
import { resetConsoleLogin } from './consoleLogin';
import { isNetworkProtocol, reconnectsAfterEnd } from './outputStatus';
import { sameSessionName } from './tabUpdate';
import { connectionIsLive, connectionStarts, tabRuntime } from './tabRuntime';
import { terminalManager } from './terminalManager';

// What a tab on screen does in its view (TerminalView), done for the tabs
// that aren't: reconnect after a drop, and take a saved session's new
// settings. Both only happened for a tab that was on screen at that moment.

interface Host {
  tabs: () => TerminalTab[];
  update: (tabId: string, changes: Partial<TerminalTab>) => void;
}

let host: Host | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** App's tabs. Returns its undo. */
export function setHiddenTabsHost(h: Host): () => void {
  host = h;
  return () => {
    if (host === h) host = null;
    timers.forEach(clearTimeout);
    timers.clear();
  };
}

const tabOf = (id: string) => host?.tabs().find(t => t.id === id);
/** On screen: its view looks after it. */
const hasView = (id: string) => terminalManager.getTerminal(id) !== undefined;

/** Starts a tab's session with no view. A serial line is up once open. */
export async function startHidden(tab: TerminalTab): Promise<void> {
  connectionStarts(tab.id, tab.protocol);
  const started = await startSessionInBackground(tab);
  if (!started) {
    host?.update(tab.id, { status: 'disconnected' });
  } else if (tab.protocol === 'Serial') {
    connectionIsLive(tab.id);
    host?.update(tab.id, { status: 'live' });
  }
}

/** Closes what is left of a hidden tab's session and starts it again. */
function restartHidden(id: string): Promise<void> {
  // Tracked from now: a view that appears meanwhile waits for it, instead
  // of finding no session and starting a second one.
  const restart = (async () => {
    await closeTerminalSession(id);
    const tab = tabOf(id);
    if (!tab) return;
    reopenSessionId(id);
    resetConsoleLogin(id);
    host?.update(id, { status: 'connecting', connectCancelled: false });
    // Closing took it off its broadcast channel.
    void setSyncChannel(id, tab.syncChannel === 'none' ? null : tab.syncChannel);
    await startHidden(tab);
  })();
  trackStart(id, restart);
  return restart;
}

/** A tab's view is here: it counts down by itself. */
export function stopHiddenReconnect(id: string) {
  const timer = timers.get(id);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(id);
  // The attempt this timer was for wasn't made.
  tabRuntime(id).attempts -= 1;
}

/** A session ended, or its tab was left while counting down: reconnect it
 *  if its session asks for that, waiting as a tab on screen does. */
export async function reconnectIfHidden(id: string): Promise<void> {
  const ours = () => {
    const tab = tabOf(id);
    return tab && !hasView(id) && !timers.has(id) && !isSessionClosed(id) && !tab.connectCancelled && !tab.deferConnect
      && !tabRuntime(id).reconnectStopped ? tab : null;
  };
  const tab = ours();
  if (!tab || !isNetworkProtocol(tab.protocol)) return;
  const saved = await readPuttySession(tab.sessionName).catch(() => null);
  if (saved?.extra?.PlinkyAutoReconnect !== '1') return;
  const cutOff = await sessionEndedByError(id);
  const s = tabRuntime(id);
  if (!ours() || s.attempts >= RECONNECT_DELAYS_S.length || !reconnectsAfterEnd({
    autoReconnect: true, networkProtocol: true, recent: cutOff ? 'FATAL ERROR:' : '', reachedLive: s.wasLive, attempts: s.attempts,
  })) return;
  const wait = RECONNECT_DELAYS_S[s.attempts];
  s.attempts += 1;
  timers.set(id, setTimeout(() => {
    timers.delete(id);
    if (!hasView(id) && tabOf(id)) void restartHidden(id);
  }, wait * 1000));
}

/** A session was saved: its open tabs that aren't on screen take its new
 *  serial settings, or reconnect for a new line or protocol. */
export async function applySavedToHidden(saved: SessionSavedDetail): Promise<void> {
  for (const tab of host?.tabs() ?? []) {
    if (!sameSessionName(tab.sessionName, saved.name) || hasView(tab.id)) continue;
    if (tab.status === 'disconnected' || tab.deferConnect || isSessionClosed(tab.id)) continue;
    const running = tabRuntime(tab.id).protocol ?? tab.protocol;
    if (saved.protocol && saved.protocol !== running) {
      await restartHidden(tab.id);
    } else if (running === 'Serial') {
      // Refused settings show when the tab is reconnected; the line goes on.
      const done = await applySerialSettings(tab.id, tab.sessionName).catch(() => null);
      if (done === 'reconnect') await restartHidden(tab.id);
    }
  }
}
