import { describe, it, expect, vi } from 'vitest';
import { render, act, screen, fireEvent } from '@testing-library/react';

function stand(): any {
  const fn: any = () => stand();
  return new Proxy(fn, {
    get: (_t, p) => {
      if (p === 'cols') return 100;
      if (p === 'rows') return 30;
      if (p === 'write') return (_d: unknown, cb?: () => void) => { cb?.(); };
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === 'then') return undefined;
      return stand();
    },
    apply: () => stand(),
    construct: () => stand(),
  });
}
vi.mock('@xterm/xterm', () => ({ Terminal: function Terminal() { return stand(); } }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: function FitAddon() { return stand(); } }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: function SearchAddon() { return stand(); } }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: function WebLinksAddon() { return stand(); } }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: function Unicode11Addon() { return stand(); } }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: function WebglAddon() { return stand(); } }));

const bridge = vi.hoisted(() => ({
  closes: 0, closed: false, attached: null as unknown,
  finishStart: null as null | (() => void), cutOff: true, output: null as null | ((b: Uint8Array) => void),
}));
vi.mock('../services/tauriBridge', async (orig) => ({
  ...(await orig<typeof import('../services/tauriBridge')>()),
  isTauriEnvironment: () => true,
  attachTerminalSession: async (_id: string, _seq: number, cb: (b: Uint8Array) => void) => { bridge.output = cb; return bridge.attached; },
  isSessionClosed: () => bridge.closed,
  reopenSessionId: () => { bridge.closed = false; },
  closeTerminalSession: async () => { bridge.closes += 1; bridge.closed = true; },
  readPuttySession: async () => ({ extra: { PlinkyAutoReconnect: '1' } }),
  sessionEndedByError: async () => bridge.cutOff,
  startTerminalSession: () => new Promise((resolve) => { bridge.finishStart = () => resolve({ started: true }); }),
}));

import { TerminalView } from '../components/terminal/TerminalView';
import { connectionIsLive, connectionStarts, forgetTabRuntime, setTabPaste, setTabScript, tabRuntime } from '../services/tabRuntime';
import type { TerminalTab } from '../types/session';

const tab: TerminalTab = {
  id: 'c1', title: 'R1', sessionName: 'R1', syncChannel: 'none', status: 'connecting',
  freeTypeMode: false, activeHighlighting: true, hostname: 'r1', port: 22, protocol: 'SSH',
};
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

describe('Cancel while the session is still starting', () => {
  it('closes the session that then starts', async () => {
    const { unmount } = render(<TerminalView tab={tab} onUpdateTab={() => {}} />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /cancel/i })); });
    expect(bridge.closes).toBe(1);
    // It ran on, connected, behind "Connection cancelled".
    await act(async () => { bridge.finishStart!(); });
    expect(bridge.closes).toBe(2);
    unmount();
    forgetTabRuntime('c1');
  });
});

describe('coming back to a tab', () => {
  const ended = { session_id: 'c1', replay_data: [], truncated: false, is_live: false, pending_prompt: null, ended: true };

  it('that dropped meanwhile counts down to its reconnect', async () => {
    bridge.closed = false;
    bridge.attached = ended;
    connectionStarts('c1', 'SSH');
    connectionIsLive('c1');
    const { unmount } = render(<TerminalView tab={{ ...tab, status: 'disconnected' }} onUpdateTab={() => {}} />);
    await settle();
    expect(tabRuntime('c1').attempts).toBe(1);
    expect(document.body.textContent).toMatch(/reconnecting in/i);
    unmount();
    forgetTabRuntime('c1');
  });

  it.each([[true, 1], [false, 0]])('one on screen that ends reconnects only if it was cut off (%s)', async (cutOff, attempts) => {
    bridge.cutOff = cutOff;
    bridge.attached = { ...ended, is_live: true, ended: false };
    const { unmount } = render(<TerminalView tab={{ ...tab, status: 'live' }} onUpdateTab={() => {}} />);
    await settle();
    // The words alone can be a log the user was reading before `exit`.
    await act(async () => { bridge.output!(new TextEncoder().encode('FATAL ERROR: x\r\n[Thyrion: Session closed]\r\n')); });
    await settle();
    expect(tabRuntime('c1').attempts).toBe(attempts);
    unmount();
    forgetTabRuntime('c1');
    bridge.cutOff = true;
  });

  it('still shows its script and its paste, until they end', async () => {
    bridge.attached = { ...ended, is_live: true, ended: false };
    setTabScript('c1', 'backup.py');
    setTabPaste('c1', { sent: 3, total: 40 });
    const { unmount } = render(<TerminalView tab={{ ...tab, status: 'live' }} onUpdateTab={() => {}} />);
    await settle();
    expect(document.body.textContent).toContain('backup.py');
    expect(document.body.textContent).toMatch(/line 4 of 40/);
    await act(async () => { setTabScript('c1', null); setTabPaste('c1', null); });
    expect(document.body.textContent).not.toContain('backup.py');
    expect(document.body.textContent).not.toMatch(/line 4 of 40/);
    unmount();
    forgetTabRuntime('c1');
  });
});
