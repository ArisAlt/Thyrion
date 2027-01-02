import { describe, it, expect } from 'vitest';
import { terminalShortcut, appShortcut, keySequenceFor, keyboardSettingsFrom, PUTTY_KEYBOARD, SHORTCUT_LIST } from '../services/shortcuts';

const key = (code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) => ({
  code,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
  metaKey: !!mods.meta,
});

describe('terminal shortcuts', () => {
  it('copies with Ctrl+Shift+C and PuTTY\'s Ctrl+Insert', () => {
    expect(terminalShortcut(key('KeyC', { ctrl: true, shift: true }))).toBe('copy');
    expect(terminalShortcut(key('Insert', { ctrl: true }))).toBe('copy');
  });

  it('pastes with Ctrl+Shift+V and PuTTY\'s Shift+Insert', () => {
    expect(terminalShortcut(key('KeyV', { ctrl: true, shift: true }))).toBe('paste');
    expect(terminalShortcut(key('Insert', { shift: true }))).toBe('paste');
  });

  it('selects all with Ctrl+Shift+A', () => {
    expect(terminalShortcut(key('KeyA', { ctrl: true, shift: true }))).toBe('selectAll');
  });

  it('sends the enable password with Ctrl+Shift+E, and leaves Ctrl+E (end of line) to the device', () => {
    expect(terminalShortcut(key('KeyE', { ctrl: true, shift: true }))).toBe('sendEnable');
    expect(terminalShortcut(key('KeyE', { ctrl: true }))).toBeNull();
    expect(SHORTCUT_LIST.some(s => s.keys.includes('Ctrl+Shift+E'))).toBe(true);
  });

  it('leaves Ctrl+C and Ctrl+V to the device, as PuTTY does', () => {
    // Ctrl+C stops a command on a router; taking it for copy would lose that.
    expect(terminalShortcut(key('KeyC', { ctrl: true }))).toBeNull();
    expect(terminalShortcut(key('KeyV', { ctrl: true }))).toBeNull();
    expect(terminalShortcut(key('KeyA', { ctrl: true }))).toBeNull();
  });

  it('matches the key position, so a Greek layout works too', () => {
    // On a Greek layout the C key reports e.key "ψ"; e.code is still KeyC.
    const greek = { ...key('KeyC', { ctrl: true, shift: true }), key: 'Ψ' };
    expect(terminalShortcut(greek)).toBe('copy');
  });

  it('ignores Alt and the Windows/Command key combinations', () => {
    expect(terminalShortcut(key('KeyV', { ctrl: true, shift: true, alt: true }))).toBeNull();
    expect(terminalShortcut(key('Insert', { shift: true, meta: true }))).toBeNull();
    expect(terminalShortcut(key('Insert'))).toBeNull();
  });
});

describe('app shortcuts', () => {
  it('switches tabs with Ctrl+Tab and Ctrl+Shift+Tab', () => {
    expect(appShortcut(key('Tab', { ctrl: true }))).toBe('nextTab');
    expect(appShortcut(key('Tab', { ctrl: true, shift: true }))).toBe('prevTab');
  });

  it('opens and closes tabs with Ctrl+Shift+T and Ctrl+Shift+W', () => {
    expect(appShortcut(key('KeyT', { ctrl: true, shift: true }))).toBe('newTab');
    expect(appShortcut(key('KeyW', { ctrl: true, shift: true }))).toBe('closeTab');
  });

  it('pins or folds the session list with Ctrl+Shift+S, and leaves Ctrl+S (XOFF) to the device', () => {
    expect(appShortcut(key('KeyS', { ctrl: true, shift: true }))).toBe('toggleSidebar');
    expect(appShortcut(key('KeyS', { ctrl: true }))).toBeNull();
    expect(appShortcut(key('KeyS', { ctrl: true, shift: true, alt: true }))).toBeNull();
  });

  it('leaves bare Ctrl+T and Ctrl+W to the shell', () => {
    // Ctrl+W deletes the word before the cursor in bash and on Cisco IOS.
    expect(appShortcut(key('KeyW', { ctrl: true }))).toBeNull();
    expect(appShortcut(key('KeyT', { ctrl: true }))).toBeNull();
    expect(appShortcut(key('Tab'))).toBeNull();
  });
});

describe('the list in Settings', () => {
  it('names every shortcut the handlers take', () => {
    const listed = SHORTCUT_LIST.flatMap(s => s.keys);
    for (const k of ['Ctrl+Shift+C', 'Ctrl+Insert', 'Ctrl+Shift+V', 'Shift+Insert', 'Ctrl+Shift+A',
      'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Ctrl+Shift+T', 'Ctrl+Shift+W', 'Ctrl+Shift+S']) {
      expect(listed).toContain(k);
    }
  });
});

describe('keys sent as PuTTY sends them', () => {
  const press = (keyName: string, code: string, mods: Parameters<typeof key>[1] = {}) => ({ ...key(code, mods), key: keyName });

  it('Home and End send ESC [1~ and ESC [4~, PuTTY\'s "Standard"', () => {
    // xterm.js sends ESC [H and ESC [F (end-to-end suite).
    expect(keySequenceFor(press('Home', 'Home'), PUTTY_KEYBOARD)).toBe('\x1b[1~');
    expect(keySequenceFor(press('End', 'End'), PUTTY_KEYBOARD)).toBe('\x1b[4~');
    // The keypad's, with Num Lock off.
    expect(keySequenceFor(press('Home', 'Numpad7'), PUTTY_KEYBOARD)).toBe('\x1b[1~');
  });

  it('F1 to F4 send ESC [11~ to ESC [14~, PuTTY\'s "ESC[n~"', () => {
    expect(['F1', 'F2', 'F3', 'F4'].map((f) => keySequenceFor(press(f, f), PUTTY_KEYBOARD)))
      .toEqual(['\x1b[11~', '\x1b[12~', '\x1b[13~', '\x1b[14~']);
    // F5 and up already match: left to xterm.js.
    expect(keySequenceFor(press('F5', 'F5'), PUTTY_KEYBOARD)).toBeNull();
  });

  it('a local shell keeps xterm\'s keys, which its TERM expects', () => {
    expect(keySequenceFor(press('Home', 'Home'), null)).toBeNull();
    expect(keySequenceFor(press('F1', 'F1'), null)).toBeNull();
  });

  it('with a modifier held, the key is left to xterm.js', () => {
    expect(keySequenceFor(press('Home', 'Home', { ctrl: true }), PUTTY_KEYBOARD)).toBeNull();
    expect(keySequenceFor(press('F1', 'F1', { shift: true }), PUTTY_KEYBOARD)).toBeNull();
  });

  it('Ctrl+Shift+6 sends Ctrl+^, the key Cisco\'s escape sequence starts with', () => {
    // "Ctrl+Shift+6, x" stops a ping or traceroute on IOS. xterm.js sends
    // 0x1e for Ctrl+6 but nothing with Shift held (end-to-end suite); PuTTY
    // sends 0x1e.
    expect(keySequenceFor(press('^', 'Digit6', { ctrl: true, shift: true }), PUTTY_KEYBOARD)).toBe('\x1e');
    expect(keySequenceFor(press('^', 'Digit6', { ctrl: true, shift: true }), null)).toBe('\x1e');
  });

  it('leaves every other key to xterm.js', () => {
    expect(keySequenceFor(press('6', 'Digit6', { ctrl: true }), PUTTY_KEYBOARD)).toBeNull();
    expect(keySequenceFor(press('^', 'Digit6', { shift: true }), PUTTY_KEYBOARD)).toBeNull();
    expect(keySequenceFor(press('^', 'Digit6', { ctrl: true, shift: true, alt: true }), PUTTY_KEYBOARD)).toBeNull();
    expect(keySequenceFor(press('V', 'KeyV', { ctrl: true, shift: true }), PUTTY_KEYBOARD)).toBeNull();
    expect(keySequenceFor(press('Delete', 'Delete'), PUTTY_KEYBOARD)).toBeNull();
  });
});

describe("the session's PuTTY keyboard settings", () => {
  const press = (keyName: string, shift = false) => ({ ...key(keyName, { shift }), key: keyName });
  const kb = (extra: Record<string, string>) => keyboardSettingsFrom(extra);
  const send = (keyName: string, extra: Record<string, string>, shift = false) => keySequenceFor(press(keyName, shift), kb(extra));

  it('reads PuTTY\'s defaults when the session sets nothing', () => {
    expect(keyboardSettingsFrom(undefined)).toEqual(PUTTY_KEYBOARD);
    expect(kb({ BackspaceIsDelete: 'x' })).toEqual(PUTTY_KEYBOARD);
  });

  it('Backspace sends Control-H when the session says so, and Shift the other one', () => {
    expect(send('Backspace', {})).toBeNull(); // DEL: xterm.js sends it already
    expect(send('Backspace', {}, true)).toBe('\b');
    expect(send('Backspace', { BackspaceIsDelete: '0' })).toBe('\b');
    expect(send('Backspace', { BackspaceIsDelete: '0' }, true)).toBe('\x7f');
    expect(keySequenceFor(press('Backspace'), null)).toBeNull();
  });

  it('rxvt Home and End', () => {
    expect(send('Home', { RXVTHomeEnd: '1' })).toBe('\x1b[H');
    expect(send('End', { RXVTHomeEnd: '1' })).toBe('\x1bOw');
  });

  it('function keys follow "Function keys and keypad"', () => {
    const fkeys = (mode: string) => ['F1', 'F4', 'F5', 'F6', 'F11', 'F12'].map(f => send(f, { LinuxFunctionKeys: mode }));
    // null: what xterm.js sends already.
    expect(fkeys('1')).toEqual(['\x1b[[A', '\x1b[[D', '\x1b[[E', null, null, null]); // Linux
    expect(fkeys('2')).toEqual([null, null, null, null, null, null]); // Xterm R6
    expect(fkeys('4')).toEqual([null, null, '\x1bOT', '\x1bOU', '\x1bOZ', '\x1bO[']); // VT100+
    expect(fkeys('5')).toEqual(['\x1b[M', '\x1b[P', '\x1b[Q', '\x1b[R', '\x1b[W', '\x1b[X']); // SCO
  });

  it('VT400 and SCO move the editing keys', () => {
    const edit = (mode: string) => ['Home', 'Insert', 'Delete', 'End', 'PageUp', 'PageDown'].map(k => send(k, { LinuxFunctionKeys: mode }));
    expect(edit('3')).toEqual(['\x1b[2~', '\x1b[1~', '\x1b[4~', '\x1b[5~', '\x1b[3~', null]);
    expect(edit('5')).toEqual(['\x1b[H', '\x1b[L', '\x7f', '\x1b[F', '\x1b[I', '\x1b[G']);
  });

  it('Shift with any key but Backspace is still left to xterm.js', () => {
    expect(send('F1', { LinuxFunctionKeys: '1' }, true)).toBeNull();
    expect(send('Home', {}, true)).toBeNull();
  });
});
