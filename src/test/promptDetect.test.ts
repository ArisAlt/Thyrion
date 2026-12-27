import { describe, it, expect } from 'vitest';
import {
  classifyPasswordPrompt, appendRecentOutput, isUsernamePrompt, trackTypedInput, isPrivilegeCommand, TypedInput, UNKNOWN_LINE, isCommandSubmission,
} from '../services/promptDetect';

describe('classifyPasswordPrompt', () => {
  it('treats the SSH login prompt as the login password', () => {
    expect(classifyPasswordPrompt("ops@192.0.2.10's password: ")).toBe('login');
    expect(classifyPasswordPrompt('Password:')).toBe('login');
  });

  it("recognises Cisco IOS's enable prompt, which is a bare Password:", () => {
    // It used to offer the login password here: only "Enable password:" matched.
    expect(classifyPasswordPrompt('\r\nSwitch>enable\r\nPassword: ')).toBe('enable');
    expect(classifyPasswordPrompt('Switch>en\r\nPassword:')).toBe('enable');
    expect(classifyPasswordPrompt('Enable password: ')).toBe('enable');
  });

  it('and the enable prompt of a privilege level, or of Huawei\'s super', () => {
    // These were read as a login prompt: "Send password" sent the login
    // password to the enable prompt.
    for (const typed of ['enable 15', 'en 15', 'ENABLE 2']) {
      expect(classifyPasswordPrompt(`Switch>${typed}\r\nPassword: `)).toBe('enable');
    }
    expect(classifyPasswordPrompt('<HUAWEI>super\r\nPassword:')).toBe('enable');
    expect(classifyPasswordPrompt('<HUAWEI>super 3\r\nPassword:')).toBe('enable');
    // A command that only starts like one is not.
    expect(classifyPasswordPrompt('Switch>ssh -l admin 10.0.0.2\r\nPassword: ')).toBe('login');
    expect(classifyPasswordPrompt('Switch>enable15x\r\nPassword: ')).toBe('login');
  });

  it('is not fooled by a Password: that has scrolled past', () => {
    expect(classifyPasswordPrompt('Password:\r\nLast login: Thu\r\nuser@host:~$ ')).toBeNull();
    expect(classifyPasswordPrompt('Switch#')).toBeNull();
  });

  it('keeps a bounded tail without escape sequences, across chunks', () => {
    let buf = appendRecentOutput('', 'Switch>ena');
    buf = appendRecentOutput(buf, 'ble\r\n\x1b[1mPassword:\x1b[0m ');
    expect(classifyPasswordPrompt(buf)).toBe('enable');
    expect(appendRecentOutput('', 'x'.repeat(1000)).length).toBe(300);
  });
});


describe('network-device automation helpers', () => {
  const type = (keys: string[], t0 = 1000) =>
    keys.reduce<TypedInput>((s, k, i) => trackTypedInput(s, k, t0 + i), { line: '', submitted: null });

  it('knows the command the user submitted, from keystrokes', () => {
    expect(type(['e', 'n', 'a', 'b', 'l', 'e', '\r']).submitted?.line).toBe('enable');
    expect(type(['e', 'n', 'x', '\x7f', '\r']).submitted?.line).toBe('en');
    expect(type(['e', 'n', '\x03', 's', 'h', '\r']).submitted?.line).toBe('sh');
  });

  it('refuses to guess a line edited with arrow keys, but counts it as a command', () => {
    // After an arrow key the visible line is unknowable -- never treat it as "enable".
    const edited = type(['e', 'n', '\x1b[D', 'x', '\r']).submitted;
    expect(edited?.line).toBe(UNKNOWN_LINE);
    expect(isPrivilegeCommand(edited!.line)).toBe(false);
    // Up + Enter re-runs `ssh admin@10.0.0.2` from a console: a command, so
    // the console's automatic login no longer answers that ssh's Password:.
    const recalled = type(['\x1b[A', '\r']).submitted;
    expect(isCommandSubmission(recalled!.line, 'Router>')).toBe(true);
    // ...but not at a login prompt, where it is the username or password.
    expect(isCommandSubmission(recalled!.line, 'Username: ')).toBe(false);
    expect(isCommandSubmission(recalled!.line, 'Password: ')).toBe(false);
  });

  it('a username the device echoes back is still part of logging in', () => {
    // By the Enter the output reads "Username: admin". Taken for a command,
    // it ended the automatic login, and the password was never sent.
    expect(isCommandSubmission('admin', '\r\nUser Access Verification\r\n\r\nUsername: admin')).toBe(false);
    expect(isCommandSubmission('root', 'debian login: root')).toBe(false);
    expect(isCommandSubmission(UNKNOWN_LINE, 'Username: adm')).toBe(false);
    // Those words in a command, or in a line above, are not a login.
    expect(isCommandSubmission('show login: x', 'Router#show login: x')).toBe(true);
    expect(isCommandSubmission('ssh 10.0.0.2', 'Last login: Tue Dec 15\r\nops@jump:~$ ssh 10.0.0.2')).toBe(true);
    expect(isCommandSubmission('ssh 10.0.0.2', 'Username: admin\r\nRouter>ssh 10.0.0.2')).toBe(true);
  });

  it('what the terminal answers by itself is not typing', () => {
    for (const report of ['\x1b[?1;2c', '\x1b[24;80R', '\x1b[0n', '\x1b[I', '\x1b[O', '\x1b]11;rgb:0000/0000/0000\x1b\\', '\x1b[?62;22c\x1b[5;1R']) {
      expect(type(['e', 'n', report, '\r']).submitted?.line).toBe('en');
      expect(type([report, '\r']).submitted?.line).toBe(''); // only wakes the console
    }
    // Arrows, and F3 with Shift, are keys.
    for (const key of ['\x1b[A', '\x1bOA', '\x1b[1;2R']) expect(type([key, '\r']).submitted?.line).toBe(UNKNOWN_LINE);
  });

  it('recognises privilege commands, not look-alikes', () => {
    for (const ok of ['enable', 'en', 'ENABLE', 'enable 15', ' ena ', 'super', 'super 3']) {
      expect(isPrivilegeCommand(ok)).toBe(true);
    }
    for (const no of ['e', 'enables', 'show enable', 'enable secret x', 'supervisor', '']) {
      expect(isPrivilegeCommand(no)).toBe(false);
    }
  });

  it('spots Username:/login: prompts', () => {
    expect(isUsernamePrompt('\r\nUser Access Verification\r\n\r\nUsername: ')).toBe(true);
    expect(isUsernamePrompt('switch login: ')).toBe(true);
    expect(isUsernamePrompt('Password: ')).toBe(false);
  });
});
