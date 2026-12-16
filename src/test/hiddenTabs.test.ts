import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TerminalTab } from '../types/session';

// Tabs that aren't on screen have no TerminalView: what it does for a tab
// that drops, or whose session is saved, happens here for them.
const bridge = vi.hoisted(() => ({
  auto: true, cutOff: true, startWorks: true, serial: 'applied' as string,
  started: [] as string[], closed: [] as string[], applied: [] as string[],
}));
vi.mock('../services/tauriBridge', () => ({
  readPuttySession: async () => ({ extra: bridge.auto ? { PlinkyAutoReconnect: '1' } : {} }),
  sessionEndedByError: async () => bridge.cutOff,
  startSessionInBackground: async (t: TerminalTab) => { bridge.started.push(t.id); return bridge.startWorks; },
  closeTerminalSession: async (id: string) => { bridge.closed.push(id); },
  applySerialSettings: async (id: string) => { bridge.applied.push(id); return bridge.serial; },
  isSessionClosed: () => false,
  reopenSessionId: () => {},
  setSyncChannel: async () => {},
  trackStart: () => {},
}));

import { applySavedToHidden, reconnectIfHidden, setHiddenTabsHost, startHidden, stopHiddenReconnect } from '../services/hiddenTabs';
import { connectionIsLive, connectionStarts, forgetTabRuntime, tabRuntime } from '../services/tabRuntime';
import { terminalManager } from '../services/terminalManager';

const tab = (over: Partial<TerminalTab> = {}): TerminalTab => ({
  id: 't1', title: 'R1', sessionName: 'R1', syncChannel: 'none', status: 'disconnected',
  freeTypeMode: false, activeHighlighting: true, hostname: 'r1', port: 22, protocol: 'SSH', ...over,
});
let tabs: TerminalTab[] = [];
let undo = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(bridge, { auto: true, cutOff: true, startWorks: true, serial: 'applied', started: [], closed: [], applied: [] });
  tabs = [tab()];
  undo = setHiddenTabsHost({
    tabs: () => tabs,
    update: (id, changes) => { tabs = tabs.map(t => (t.id === id ? { ...t, ...changes } : t)); },
  });
});
afterEach(() => {
  undo();
  forgetTabRuntime('t1');
  terminalManager.unregisterTerminal('t1');
  vi.useRealTimers();
});

describe('a tab that dropped while another was shown', () => {
  const wasLive = () => { connectionStarts('t1', 'SSH'); connectionIsLive('t1'); };

  it('reconnects, waiting longer each time', async () => {
    wasLive();
    await reconnectIfHidden('t1');
    await vi.advanceTimersByTimeAsync(1900);
    expect(bridge.started).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(bridge.started).toEqual(['t1']);
    expect(tabs[0].status).toBe('connecting');
    // That one failed before any login: the next still goes out, 4 s on.
    await reconnectIfHidden('t1');
    await vi.advanceTimersByTimeAsync(2100);
    expect(bridge.started).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(bridge.started).toHaveLength(2);
  });

  it.each([
    ['the session has it off', () => { bridge.auto = false; }],
    ['it was left with exit', () => { bridge.cutOff = false; }],
    ['its login never worked', () => { connectionStarts('t1', 'SSH'); }],
    ['the user stopped the countdown', () => { tabRuntime('t1').reconnectStopped = true; }],
    ['it gave up already', () => { tabRuntime('t1').attempts = 5; }],
    ['it is a serial line', () => { tabs = [tab({ protocol: 'Serial' })]; }],
  ])('stays disconnected when %s', async (_why, set) => {
    wasLive();
    set();
    await reconnectIfHidden('t1');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bridge.started).toEqual([]);
  });

  it('is left to its view once it is shown, with the attempt not used up', async () => {
    wasLive();
    await reconnectIfHidden('t1');
    expect(tabRuntime('t1').attempts).toBe(1);
    stopHiddenReconnect('t1');
    expect(tabRuntime('t1').attempts).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(bridge.started).toEqual([]);
  });
});

describe('a session saved while its tab is not shown', () => {
  const saved = { name: 'r1', pasteLineDelayMs: 0, autoReconnect: false };
  beforeEach(() => { tabs = [tab({ status: 'live', protocol: 'Serial' })]; connectionStarts('t1', 'Serial'); });

  it('gives an open serial line its new settings', async () => {
    await applySavedToHidden({ ...saved, protocol: 'Serial' });
    expect(bridge.applied).toEqual(['t1']);
    expect(bridge.started).toEqual([]);
  });

  it('reconnects for a new COM port, and for a new protocol', async () => {
    bridge.serial = 'reconnect';
    await applySavedToHidden({ ...saved, protocol: 'Serial' });
    expect(bridge.started).toEqual(['t1']);
    tabs = tabs.map(t => ({ ...t, protocol: 'SSH' })); // as App does first
    await applySavedToHidden({ ...saved, protocol: 'SSH' });
    expect(bridge.started).toHaveLength(2);
    expect(tabRuntime('t1').protocol).toBe('SSH');
  });

  it('leaves a tab on screen to its view, and a disconnected one alone', async () => {
    terminalManager.registerTerminal('t1', {} as never);
    await applySavedToHidden({ ...saved, protocol: 'SSH' });
    terminalManager.unregisterTerminal('t1');
    tabs = [tab({ protocol: 'Serial' })];
    await applySavedToHidden({ ...saved, protocol: 'SSH' });
    expect(bridge.started).toEqual([]);
    expect(bridge.applied).toEqual([]);
  });
});

describe('starting a tab that is not shown', () => {
  it('shows one that could not start as disconnected', async () => {
    bridge.startWorks = false;
    tabs = [tab({ status: 'connecting' })];
    await startHidden(tabs[0]);
    expect(tabs[0].status).toBe('disconnected');
  });
  it('a serial line is up once it is open', async () => {
    tabs = [tab({ status: 'connecting', protocol: 'Serial' })];
    await startHidden(tabs[0]);
    expect(tabs[0].status).toBe('live');
  });
});
