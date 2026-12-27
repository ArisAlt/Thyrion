/**
 * Which password, if any, the terminal is waiting for, judged from the
 * tail of its recent output (escape sequences already stripped).
 *
 * Cisco IOS asks for the enable secret with a bare "Password:" right after
 * the user types `enable` at a ">" prompt. Matching only "Enable
 * password:" meant IOS was offered the login password at its enable
 * prompt. Looking at the line before the prompt tells the two apart: any
 * privilege command at a `>` prompt, a level included (`enable 15`), and
 * Huawei's `super` at `<HUAWEI>`.
 */
export function classifyPasswordPrompt(recent: string): 'login' | 'enable' | null {
  const tail = recent.replace(/\r/g, '');
  if (!/password:\s*$/i.test(tail)) return null;
  if (/enable\s+password:\s*$/i.test(tail)) return 'enable';
  // "Switch>enable" / "Switch>en" (IOS accepts any prefix of "enable"),
  // echoed on the line just before "Password:".
  if (/>\s*(?:en|ena|enab|enabl|enable|super)(?:\s+\d+)?\s*\n+\s*password:\s*$/i.test(tail)) return 'enable';
  return 'login';
}

const ESCAPES = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;

/** Keeps the last `max` characters of output, without escape sequences. */
export function appendRecentOutput(prev: string, chunk: string, max = 300): string {
  return (prev + chunk.replace(ESCAPES, '')).slice(-max);
}

/** A Username:/login: prompt at the end of the output (Telnet, consoles). */
export function isUsernamePrompt(recent: string): boolean {
  return /(?:user\s?name|login)\s*:\s*$/i.test(recent.replace(/\r/g, ''));
}

/**
 * The line the user is typing, and the last one they submitted. Built from
 * keystrokes, not from the device's echo, so the device can't claim the
 * user typed "enable". Arrow keys and other escape sequences make the line
 * unknowable; it's dropped rather than guessed.
 */
export interface TypedInput {
  line: string | null;
  submitted: { line: string; at: number } | null;
}

/**
 * What `submitted.line` holds for a line edited with arrow keys, history or
 * other escape sequences: not empty (it was a command, unless typed at a
 * login prompt) and never a privilege command. An Enter on such a line
 * recorded nothing, so a command recalled with Up didn't count as one and
 * the console's automatic login answered the Password: of an ssh run from it.
 */
export const UNKNOWN_LINE = '\x1b';

/**
 * What the terminal answers by itself when a device asks (its type, the
 * cursor's place, a colour) or the window gains or loses focus. Nobody typed
 * it, so it changes nothing. ESC[1;2R to ESC[1;8R are left out: they are
 * also F3 with Shift, Alt or Ctrl.
 */
const TERMINAL_REPORT =
  /^(?:\x1b\[(?:[?>=][\d;]*(?:c|R|n|\$y)|(?!1;[2-8]R)\d+;\d+R|0n|[IO])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;

export function trackTypedInput(state: TypedInput, data: string, now: number): TypedInput {
  if (TERMINAL_REPORT.test(data)) return state;
  if (data.startsWith('\x1b')) return { ...state, line: null };
  let line = state.line;
  let submitted = state.submitted;
  for (const ch of data) {
    if (ch === '\r' || ch === '\n') {
      submitted = { line: line ?? UNKNOWN_LINE, at: now };
      line = '';
    } else if (ch === '\x7f' || ch === '\b') {
      if (line !== null) line = line.slice(0, -1);
    } else if (ch === '\x03' || ch === '\x15') {
      line = ''; // Ctrl-C / Ctrl-U
    } else if (ch >= ' ' && line !== null) {
      line = (line + ch).slice(-200);
    }
  }
  return { line, submitted };
}

/**
 * Commands that ask a network device for its privileged-mode password:
 * Cisco/Arista `enable` (any prefix down to `en`, optionally a level such
 * as `enable 15`), Huawei `super`.
 */
export function isPrivilegeCommand(line: string): boolean {
  return /^\s*(?:en|ena|enab|enabl|enable|super)(?:\s+\d+)?\s*$/i.test(line);
}

/**
 * Whether a line the user just submitted was a command, as opposed to part
 * of logging in: a username typed at a Username: prompt, a password typed
 * at a Password: prompt, or an Enter to wake a quiet console.
 *
 * The device echoes a username as it is typed, so by the Enter the output
 * ends in "Username: admin", not in the prompt. Looking for the prompt at
 * the very end took every typed username for a command, and the console's
 * automatic password never followed it. A command prompt earlier on the
 * line (#, >, $, %) means the words are part of a command.
 */
export function isCommandSubmission(line: string, recent: string): boolean {
  if (line.trim() === '') return false;
  const lastLine = recent.replace(/\r/g, '').split('\n').pop() ?? '';
  if (/^[^#>$%]*(?:user\s?name|login)\s*:/i.test(lastLine)) return false;
  return classifyPasswordPrompt(recent) === null;
}

/**
 * What a console's automatic login (Telnet or serial, the session's "log in
 * automatically" on) should send for the output so far, or null.
 *
 * Only while the console is logging in: once the user has run a command, a
 * Password: prompt belongs to something they started -- `ssh` to another
 * host, `su`, a device's own login to a neighbour -- and the console's
 * password must not go to it. It did: on a console that needed no login,
 * the first Password: of the session got it, whatever asked.
 */
export function consoleLoginAction(s: {
  enabled: boolean;
  commandRun: boolean;
  recent: string;
  promptKind: 'login' | 'enable' | null;
  hasUsername: boolean;
  sent: { user: boolean; password: boolean };
}): 'username' | 'password' | null {
  if (!s.enabled || s.commandRun) return null;
  if (isUsernamePrompt(s.recent) && s.hasUsername && !s.sent.user) return 'username';
  if (s.promptKind === 'login' && !s.sent.password) return 'password';
  return null;
}
