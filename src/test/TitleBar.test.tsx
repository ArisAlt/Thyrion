import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TitleBar } from '../components/layout/TitleBar';
import { PuttySession } from '../types/session';

describe('TitleBar Component - Quick Connect History & Auto-Complete', () => {
  const mockSessions: PuttySession[] = [
    {
      name: 'Server 23',
      protocol: 'SSH',
      hostname: '192.0.2.10',
      port: 22,
      username: 'ops',
    },
    {
      name: 'Bastion Jump',
      protocol: 'SSH',
      hostname: '192.168.1.50',
      port: 2222,
    },
  ];

  beforeEach(() => {
    localStorage.clear();
  });

  it('renders brand and navigation tabs', () => {
    render(
      <TitleBar
        onQuickConnect={vi.fn()}
        onOpenSession={vi.fn()}
        onNewSession={vi.fn()}
        activeView="sessions"
        setActiveView={vi.fn()}
        sessions={mockSessions}
      />
    );

    expect(screen.getByText('THYRION')).toBeDefined();
    expect(screen.getByText('Sessions')).toBeDefined();
    expect(screen.getByText('SFTP Pane')).toBeDefined();
    expect(screen.getByText('SSH Tunnels')).toBeDefined();
    expect(screen.getByText('Host Keys')).toBeDefined();
    expect(screen.getByText('Vault')).toBeDefined();
  });

  it('submits quick connect and saves entry to localStorage history', () => {
    const onQuickConnect = vi.fn();

    render(
      <TitleBar
        onQuickConnect={onQuickConnect}
        onOpenSession={vi.fn()}
        onNewSession={vi.fn()}
        activeView="sessions"
        setActiveView={vi.fn()}
        sessions={mockSessions}
      />
    );

    const input = screen.getByLabelText('Quick connect');
    fireEvent.change(input, { target: { value: 'admin@192.168.1.1:2222' } });
    fireEvent.submit(input.closest('form')!);

    expect(onQuickConnect).toHaveBeenCalledWith('192.168.1.1', 2222, 'admin');

    const history = JSON.parse(localStorage.getItem('plinky_quick_connect_history') || '[]');
    expect(history).toContain('admin@192.168.1.1:2222');
  });

  it('shows autocomplete suggestions matching saved sessions and history', () => {
    localStorage.setItem('plinky_quick_connect_history', JSON.stringify(['root@10.0.0.1:22']));
    const onOpenSession = vi.fn();

    render(
      <TitleBar
        onQuickConnect={vi.fn()}
        onOpenSession={onOpenSession}
        onNewSession={vi.fn()}
        activeView="sessions"
        setActiveView={vi.fn()}
        sessions={mockSessions}
      />
    );

    const input = screen.getByLabelText('Quick connect');
    fireEvent.focus(input);

    // Initial dropdown with history and saved sessions
    expect(screen.getByText('root@10.0.0.1:22')).toBeDefined();
    expect(screen.getByText('Server 23')).toBeDefined();

    // Type filter for "Bastion"
    fireEvent.change(input, { target: { value: 'Bastion' } });
    expect(screen.getByText('Bastion Jump')).toBeDefined();
    expect(screen.queryByText('Server 23')).toBeNull();

    // Clicking suggestion connects immediately
    fireEvent.click(screen.getByText('Bastion Jump'));
    expect(onOpenSession).toHaveBeenCalledWith(mockSessions[1]);
  });

  it('removes item from history and clears all history', () => {
    localStorage.setItem('plinky_quick_connect_history', JSON.stringify(['old-target:22', 'another-target:22']));

    render(
      <TitleBar
        onQuickConnect={vi.fn()}
        onOpenSession={vi.fn()}
        onNewSession={vi.fn()}
        activeView="sessions"
        setActiveView={vi.fn()}
        sessions={mockSessions}
      />
    );

    const input = screen.getByLabelText('Quick connect');
    fireEvent.focus(input);

    expect(screen.getByText('old-target:22')).toBeDefined();
    const removeBtn = screen.getByLabelText('Remove old-target:22 from history');
    fireEvent.click(removeBtn);

    expect(screen.queryByText('old-target:22')).toBeNull();
    expect(screen.getByText('another-target:22')).toBeDefined();

    // Click "Clear All"
    const clearAllBtn = screen.getByText('Clear All');
    fireEvent.click(clearAllBtn);
    expect(screen.queryByText('another-target:22')).toBeNull();
  });

  it('correctly parses bracketed IPv6 hosts with and without custom ports', () => {
    const onQuickConnect = vi.fn();

    render(
      <TitleBar
        onQuickConnect={onQuickConnect}
        onOpenSession={vi.fn()}
        onNewSession={vi.fn()}
        activeView="sessions"
        setActiveView={vi.fn()}
        sessions={mockSessions}
      />
    );

    const input = screen.getByLabelText('Quick connect');

    // With port and user
    fireEvent.change(input, { target: { value: 'ops@[2001:db8::1]:2222' } });
    fireEvent.submit(input.closest('form')!);
    expect(onQuickConnect).toHaveBeenLastCalledWith('2001:db8::1', 2222, 'ops');

    // Without port
    fireEvent.change(input, { target: { value: '[fe80::1]' } });
    fireEvent.submit(input.closest('form')!);
    expect(onQuickConnect).toHaveBeenLastCalledWith('fe80::1', 22, undefined);
  });

  it('takes the last @ as the one before the host', () => {
    const onQuickConnect = vi.fn();
    render(
      <TitleBar onQuickConnect={onQuickConnect} onOpenSession={vi.fn()} onNewSession={vi.fn()}
        activeView="sessions" setActiveView={vi.fn()} sessions={[]} />
    );
    const input = screen.getByLabelText('Quick connect');
    fireEvent.change(input, { target: { value: 'jo@corp.example@10.0.0.5:2222' } });
    fireEvent.submit(input.closest('form')!);
    expect(onQuickConnect).toHaveBeenCalledWith('10.0.0.5', 2222, 'jo@corp.example');
  });

  it('opens a saved session from the suggestions as it is saved, not by SSH to its host', () => {
    const onQuickConnect = vi.fn();
    const onOpenSession = vi.fn();
    const console7: PuttySession = { name: 'Lab console', protocol: 'Serial', hostname: '', port: 22, extra: { SerialLine: 'COM7' } };
    render(
      <TitleBar onQuickConnect={onQuickConnect} onOpenSession={onOpenSession} onNewSession={vi.fn()}
        activeView="sessions" setActiveView={vi.fn()} sessions={[console7]} />
    );
    const input = screen.getByLabelText('Quick connect');
    fireEvent.focus(input);
    expect(screen.getByText('Serial - COM7')).toBeDefined();
    fireEvent.click(screen.getByText('Lab console'));
    expect(onOpenSession).toHaveBeenCalledWith(console7);
    // And with the keyboard.
    fireEvent.change(input, { target: { value: 'lab' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onOpenSession).toHaveBeenCalledTimes(2);
    expect(onQuickConnect).not.toHaveBeenCalled();
  });

  it("opens a saved session whose name is typed in full, without picking it", () => {
    const onQuickConnect = vi.fn();
    const onOpenSession = vi.fn();
    render(
      <TitleBar onQuickConnect={onQuickConnect} onOpenSession={onOpenSession} onNewSession={vi.fn()}
        activeView="sessions" setActiveView={vi.fn()} sessions={mockSessions} />
    );
    const input = screen.getByLabelText('Quick connect');
    for (const typed of ['Bastion Jump', 'bastion jump ']) {
      fireEvent.change(input, { target: { value: typed } });
      fireEvent.submit(input.closest('form')!);
    }
    expect(onOpenSession).toHaveBeenCalledTimes(2);
    expect(onOpenSession).toHaveBeenCalledWith(mockSessions[1]);
    // A name no session has is still a host.
    fireEvent.change(input, { target: { value: 'Bastion' } });
    fireEvent.submit(input.closest('form')!);
    expect(onQuickConnect).toHaveBeenCalledWith('Bastion', 22, undefined);
  });
});
