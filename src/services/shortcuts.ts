// Keyboard shortcuts. Bare Ctrl+letters belong to the device (Ctrl+C stops
// a command on a router, Ctrl+V is the shell's literal-next), so the
// terminal's own shortcuts use Ctrl+Shift, plus PuTTY's Ctrl+Insert and
// Shift+Insert.
//
// Matched on the physical key (KeyboardEvent.code), not the character: with
// a Greek layout the C key types "ψ", and a check on e.key never fires.

type KeyInfo = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

export type TerminalShortcut = 'copy' | 'paste' | 'selectAll' | 'sendEnable';

export function terminalShortcut(e: KeyInfo): TerminalShortcut | null {
  if (e.altKey || e.metaKey) return null;
  if (e.ctrlKey && e.shiftKey) {
    if (e.code === 'KeyC') return 'copy';
    if (e.code === 'KeyV') return 'paste';
    if (e.code === 'KeyA') return 'selectAll';
    // Types the session's enable password from the vault (E for enable).
    if (e.code === 'KeyE') return 'sendEnable';
    return null;
  }
  if (e.code === 'Insert') {
    if (e.ctrlKey) return 'copy';
    if (e.shiftKey) return 'paste';
  }
  return null;
}

/** A saved session's PuTTY keyboard settings (Terminal > Keyboard). */
export interface KeyboardSettings {
  /** BackspaceIsDelete: Backspace sends DEL (0x7f), else Control-H. */
  backspaceIsDelete: boolean;
  /** RXVTHomeEnd: Home and End as rxvt sends them. */
  rxvtHomeEnd: boolean;
  /** LinuxFunctionKeys: 0 ESC[n~, 1 Linux, 2 Xterm R6, 3 VT400, 4 VT100+,
   *  5 SCO, 6 Xterm 216+. */
  functionKeys: number;
}

/** PuTTY's defaults, for a session that doesn't set them. */
export const PUTTY_KEYBOARD: KeyboardSettings = { backspaceIsDelete: true, rxvtHomeEnd: false, functionKeys: 0 };

export function keyboardSettingsFrom(extra: Record<string, string> | undefined): KeyboardSettings {
  const int = (key: string, fallback: number) => {
    const n = Number.parseInt(extra?.[key] ?? '', 10);
    return Number.isNaN(n) ? fallback : n;
  };
  return {
    backspaceIsDelete: int('BackspaceIsDelete', 1) !== 0,
    rxvtHomeEnd: int('RXVTHomeEnd', 0) !== 0,
    functionKeys: int('LinuxFunctionKeys', 0),
  };
}

const FUNKY_LINUX = 1, FUNKY_XTERM = 2, FUNKY_VT400 = 3, FUNKY_VT100P = 4, FUNKY_SCO = 5, FUNKY_XTERM_216 = 6;

/** F1 to F12 under ESC[n~: the VT220 numbers, with their gaps. */
const TILDE_CODES = [11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 23, 24];

/** PuTTY's format_function_key (terminal/terminal.c) for an unmodified F1
 *  to F12. */
function functionKey(n: number, funky: number): string {
  if (funky === FUNKY_SCO) return `\x1b[${'MNOPQRSTUVWX'[n - 1]}`;
  // VT100+: ESC O P to ESC O [ for all twelve (PuTTY counts from the
  // ESC[n~ codes, less their gaps, which comes to the same).
  if (funky === FUNKY_VT100P) return `\x1bO${String.fromCharCode(0x50 + n - 1)}`;
  if (funky === FUNKY_LINUX && n <= 5) return `\x1b[[${String.fromCharCode(0x41 + n - 1)}`;
  if ((funky === FUNKY_XTERM || funky === FUNKY_XTERM_216) && n <= 4) return `\x1bO${String.fromCharCode(0x50 + n - 1)}`;
  return `\x1b[${TILDE_CODES[n - 1]}~`;
}

/** The editing keys' VT220 numbers: Home 1, Insert 2, Delete 3, End 4,
 *  PgUp 5, PgDn 6. */
const EDIT_CODES: Record<string, number> = { Home: 1, Insert: 2, Delete: 3, End: 4, PageUp: 5, PageDown: 6 };

/** PuTTY's format_small_keypad_key (terminal/terminal.c) for an
 *  unmodified editing key. */
function editKey(code: number, kb: KeyboardSettings): string {
  // VT400 puts the keys where a VT220's Find, Insert, Remove, Select,
  // Prev and Next sit.
  if (kb.functionKeys === FUNKY_VT400) code = [0, 2, 1, 4, 5, 3, 6][code];
  if (kb.functionKeys === FUNKY_SCO) return code === 3 ? '\x7f' : `\x1b[${'HL.FIG'[code - 1]}`;
  if (kb.rxvtHomeEnd && (code === 1 || code === 4)) return code === 1 ? '\x1b[H' : '\x1bOw';
  return `\x1b[${code}~`;
}

/** What xterm.js already sends for these keys unmodified, outside
 *  application cursor mode: where PuTTY sends the same, xterm.js is left
 *  to send it. Home and End aren't here: xterm.js changes them in
 *  application cursor mode, PuTTY doesn't. */
const XTERM_SENDS: Record<string, string> = {
  Backspace: '\x7f', Insert: '\x1b[2~', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~',
  F1: '\x1bOP', F2: '\x1bOQ', F3: '\x1bOR', F4: '\x1bOS',
  ...Object.fromEntries(TILDE_CODES.slice(4).map((c, i) => [`F${i + 5}`, `\x1b[${c}~`])),
};

/** What PuTTY sends, with the session's keyboard settings, for keys
 *  xterm.js sends differently. `keyboard` is null for a local shell: it is
 *  not a PuTTY session, and its TERM expects xterm's keys.
 *
 *  - Backspace: DEL, or Control-H with "Backspace key: Control-H"; Shift
 *    sends the other one, as in PuTTY.
 *  - Home, End, Insert, Delete, PgUp, PgDn: ESC [1~ to ESC [6~ (PuTTY's
 *    "Standard"; xterm.js sends ESC [H and ESC [F for Home and End), or
 *    rxvt's Home and End, or the VT400 and SCO layouts.
 *  - F1 to F12: as the session's "Function keys and keypad" says. With the
 *    default, ESC[n~, F1 to F4 are ESC [11~ to ESC [14~, where xterm.js
 *    sends ESC O P to ESC O S.
 *  - Ctrl+Shift+6 (any session, local too): Ctrl+^, 0x1e, the first key of
 *    Cisco's escape sequence -- Ctrl+Shift+6, then x -- that stops a ping
 *    or traceroute. xterm.js sends it for Ctrl+6 but nothing with Shift held,
 *    which is how every Cisco guide writes it.
 *
 *  Named keys are matched on e.key, which a layout doesn't change, so the
 *  keypad's Home and End count too; Ctrl+Shift+6 on the physical key, like
 *  the shortcuts. Keys with Ctrl, Alt or (but for Backspace) Shift are left
 *  to xterm.js. */
export function keySequenceFor(e: KeyInfo & Pick<KeyboardEvent, 'key'>, keyboard: KeyboardSettings | null): string | null {
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'Digit6') return '\x1e';
  if (!keyboard || e.ctrlKey || e.altKey || e.metaKey) return null;
  let sequence: string | undefined;
  if (e.key === 'Backspace') {
    sequence = keyboard.backspaceIsDelete !== e.shiftKey ? '\x7f' : '\b';
    if (e.shiftKey) return sequence;
  } else if (e.shiftKey) {
    return null;
  } else if (EDIT_CODES[e.key]) {
    sequence = editKey(EDIT_CODES[e.key], keyboard);
  } else {
    const f = /^F([1-9]|1[0-2])$/.exec(e.key);
    if (f) sequence = functionKey(Number(f[1]), keyboard.functionKeys);
  }
  return sequence && sequence !== XTERM_SENDS[e.key] ? sequence : null;
}

export type AppShortcut = 'nextTab' | 'prevTab' | 'newTab' | 'closeTab' | 'toggleSidebar';

export function appShortcut(e: KeyInfo): AppShortcut | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.code === 'Tab') return e.shiftKey ? 'prevTab' : 'nextTab';
  if (!e.shiftKey) return null;
  if (e.code === 'KeyT') return 'newTab';
  if (e.code === 'KeyW') return 'closeTab';
  // S for Sessions: pin the session list, or fold it to the left edge.
  // Taken here, so a focused terminal never sends it as Ctrl+S (XOFF),
  // which would freeze the session's output.
  if (e.code === 'KeyS') return 'toggleSidebar';
  return null;
}

/** The list Settings shows. Keep it in step with the handlers above and
 *  with the ones that already existed (search, prompts, broadcast bar). */
export const SHORTCUT_LIST: { keys: string[]; action: string }[] = [
  { keys: ['Ctrl+Shift+C', 'Ctrl+Insert'], action: 'Copy the selection' },
  { keys: ['Ctrl+Shift+V', 'Shift+Insert'], action: 'Paste' },
  { keys: ['Ctrl+Shift+A'], action: 'Select all' },
  { keys: ['Ctrl+Shift+E'], action: 'Send the session\'s enable password' },
  { keys: ['Ctrl+F'], action: 'Find in the terminal' },
  { keys: ['Shift+PgUp', 'Shift+PgDn'], action: 'Scroll back and forward' },
  { keys: ['Ctrl+↑', 'Ctrl+↓'], action: 'Jump to the previous or next command' },
  { keys: ['Ctrl+Tab', 'Ctrl+Shift+Tab'], action: 'Next or previous tab' },
  { keys: ['Ctrl+Shift+T'], action: 'Open a tab' },
  { keys: ['Ctrl+Shift+W'], action: 'Close the tab' },
  { keys: ['Ctrl+Shift+O'], action: 'Search sessions' },
  { keys: ['Ctrl+Shift+S'], action: 'Pin the session list, or fold it to the left edge' },
  { keys: ['Ctrl+Shift+B'], action: 'Show or hide the broadcast bar' },
  { keys: ['Ctrl+Shift+=', 'Ctrl+Shift+-'], action: 'Make the terminal text larger or smaller' },
  { keys: ['Ctrl+Shift+0'], action: 'Reset the terminal text size' },
];
