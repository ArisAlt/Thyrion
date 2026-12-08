import { describe, it, expect } from 'vitest';
import { withTabUpdate, withSessionTarget, tabTargetOf, sameSessionName } from '../services/tabUpdate';
import type { PuttySession, TerminalTab } from '../types/session';

const tab = (id: string, status: TerminalTab['status'] = 'live'): TerminalTab => ({
  id, title: id, sessionName: id, syncChannel: 'none', status, freeTypeMode: false, activeHighlighting: true, hostname: '', port: 0,
});

describe('withTabUpdate', () => {
  it('gives back the same list when nothing changes, so nothing re-renders', () => {
    const tabs = [tab('a'), tab('b')];
    expect(withTabUpdate(tabs, 'b', { status: 'live' })).toBe(tabs);
    expect(withTabUpdate(tabs, 'nope', { status: 'disconnected' })).toBe(tabs);
  });

  it('changes only the tab that changed', () => {
    const tabs = [tab('a'), tab('b')];
    const next = withTabUpdate(tabs, 'b', { status: 'disconnected' });
    expect(next).not.toBe(tabs);
    expect(next[0]).toBe(tabs[0]);
    expect(next[1]).toEqual({ ...tabs[1], status: 'disconnected' });
  });
});

describe('a saved session reaching its open tabs', () => {
  const serial = (line: string): PuttySession => ({
    name: 'R1 console', hostname: line, port: 22, protocol: 'Serial', extra: { SerialLine: line, SerialSpeed: '115200' },
  });

  it('points a serial tab at its new line, with no TCP port to show', () => {
    expect(tabTargetOf(serial('COM4'))).toEqual({ hostname: 'COM4', port: 0, username: undefined, vaultKey: undefined, protocol: 'Serial' });
  });

  it('keeps a network session\'s host, port, user and vault entry', () => {
    const ssh: PuttySession = { name: 'core', hostname: '192.0.2.1', port: 2222, protocol: 'SSH', username: 'ops', extra: { PlinkyVaultKey: 'session:core' } };
    expect(tabTargetOf(ssh)).toEqual({ hostname: '192.0.2.1', port: 2222, username: 'ops', vaultKey: 'session:core', protocol: 'SSH' });
  });

  it('changes every tab of that session and no other', () => {
    const tabs = [
      { ...tab('t1'), sessionName: 'R1 console', hostname: 'COM3', port: 22 },
      { ...tab('t2'), sessionName: 'other', hostname: 'COM3', port: 22 },
      { ...tab('t3'), sessionName: 'R1 console', hostname: 'COM3', port: 22 },
    ];
    const next = withSessionTarget(tabs, 'R1 console', tabTargetOf(serial('COM4')));
    expect(next.map(t => `${t.hostname}:${t.port}`)).toEqual(['COM4:0', 'COM3:22', 'COM4:0']);
    expect(next[1]).toBe(tabs[1]);
    expect(withSessionTarget(next, 'R1 console', tabTargetOf(serial('COM4')))).toBe(next);
  });

  it('takes the session\'s new protocol, so the tab behaves as what it now is', () => {
    const tabs = [{ ...tab('t1'), sessionName: 'R1 console', protocol: 'Serial' as const }];
    const telnet: PuttySession = { name: 'R1 console', hostname: '192.0.2.9', port: 2001, protocol: 'Telnet', extra: {} };
    expect(withSessionTarget(tabs, 'R1 console', tabTargetOf(telnet))[0].protocol).toBe('Telnet');
  });

  it('finds the tabs of a session saved with only its case changed (one registry key on Windows)', () => {
    expect(sameSessionName('Router', 'router')).toBe(true);
    expect(sameSessionName('Router', 'Router 2')).toBe(false);
    const tabs = [{ ...tab('t1'), sessionName: 'Router', hostname: 'COM3', port: 22 }];
    expect(withSessionTarget(tabs, 'router', tabTargetOf(serial('COM4')))[0].hostname).toBe('COM4');
  });
});
