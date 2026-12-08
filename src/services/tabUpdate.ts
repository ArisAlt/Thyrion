import type { PuttySession, TerminalTab } from '../types/session';

/**
 * The tab list with `updates` applied to one tab, or the same list when
 * nothing would change. The terminal says "live" again on every prompt it
 * prints (a config paste on a Cisco console: every line ends in
 * `Switch(config)#`), and a new list each time re-rendered the whole window
 * and every tab: the screen stood still for 100 ms and more at a time, on a
 * C891F console at 9600 baud with nine tabs open.
 */
export function withTabUpdate(tabs: TerminalTab[], tabId: string, updates: Partial<TerminalTab>): TerminalTab[] {
  const i = tabs.findIndex(t => t.id === tabId);
  if (i < 0) return tabs;
  const tab = tabs[i];
  const changes = (Object.keys(updates) as (keyof TerminalTab)[]).some(k => tab[k] !== updates[k]);
  if (!changes) return tabs;
  const next = tabs.slice();
  next[i] = { ...tab, ...updates };
  return next;
}

/** What a tab takes from its saved session: where it connects, as whom. */
export type TabTarget = Pick<TerminalTab, 'hostname' | 'port' | 'username' | 'vaultKey' | 'protocol'>;

export function tabTargetOf(session: PuttySession): TabTarget {
  const serial = session.protocol === 'Serial';
  return {
    // A serial tab connects to its line; PortNumber means nothing to it.
    hostname: (serial ? session.extra?.SerialLine : undefined) || session.hostname || session.host_name || '',
    port: serial ? 0 : session.port || session.port_number || 22,
    username: session.username || session.user_name || undefined,
    vaultKey: session.extra?.PlinkyVaultKey,
    protocol: session.protocol,
  };
}

/** Whether two names are the same saved session. Without case: Windows
 *  keeps sessions in the registry, where Router and router are one key, and
 *  the session editor refuses names that differ only in case everywhere. */
export function sameSessionName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The tab list with every open tab of session `name` pointed at `target`:
 * after the session is changed, they show and reconnect to what it is now.
 * The same list (and the same tabs) where nothing changes.
 */
export function withSessionTarget(tabs: TerminalTab[], name: string, target: TabTarget): TerminalTab[] {
  return tabs.reduce((list, t) => (sameSessionName(t.sessionName, name) ? withTabUpdate(list, t.id, target) : list), tabs);
}
