// "Connect all" of a folder: every session connects, not only the one shown,
// and the tabs behind it are counted, reached and reconnected like it.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { startSshd, writePuttySession, waitUntil } from '../lib/fixtures.mjs';
import { clickButton, fill } from '../lib/actions.mjs';

export const title = 'Connect all, and tabs that are not shown';

const NAMES = ['Lab A', 'Lab B', 'Lab C'];

export async function setup({ home, runDir, defer }) {
  const sshd = await startSshd(path.join(runDir, 'sshd-connect-all'));
  if (!sshd) return { skip: 'needs sshd, ssh-keygen and puttygen', expectedSkip: process.platform === 'win32' };
  defer(() => sshd.stop());
  for (const name of NAMES) {
    writePuttySession(home, name, {
      HostName: '127.0.0.1', PortNumber: sshd.port, Protocol: 'ssh',
      UserName: os.userInfo().username, PublicKeyFile: sshd.ppk,
      PlinkyFolder: 'Lab', PlinkyAutoReconnect: '1',
    });
  }
  return { state: { sshd } };
}

const logins = (sshd) => (sshd.log().match(/Accepted publickey/g) ?? []).length;
const submitBroadcast = (app) => app.run((e) => e.click(
  document.querySelector('[aria-label="Broadcast command"]').closest('form').querySelector('button[type="submit"]')));

export const tests = [
  ['the host key is trusted once, from a first session', async ({ app }) => {
    await app.waitFor(() => !!document.querySelector('[data-session-row="Lab A"]'));
    await app.run((e) => e.dblclick(document.querySelector('[data-session-row="Lab A"]')));
    await clickButton(app, 'Trust and store key');
    await app.waitForTab('Lab A', 'live', { timeoutMs: 8000 });
    await app.run((e) => e.focusTerminal());
    await app.type('echo "FATAL ERROR: in a log"; exit');
    await app.key('Enter');
    await app.waitForTab('Lab A', 'disconnected', { timeoutMs: 5000 });
  }],

  ['Connect all logs in to every session without a click on its tab', async ({ app, sshd }) => {
    const before = logins(sshd);
    await app.run((e) => e.rightClick(document.querySelector('[data-folder-path="Lab"]')));
    await app.waitFor((e) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Connect All (3)...' && e.visible(x));
      if (b) e.click(b);
      return !!b;
    }, [], { what: 'Connect All' });
    await clickButton(app, 'Open 3');
    for (const name of ['Lab A (2)', 'Lab B', 'Lab C']) await app.waitForTab(name, 'live', { timeoutMs: 10000 });
    assert.equal(logins(sshd) - before, 3);
  }],

  ['a broadcast counts and reaches the tabs behind, which then reconnect by themselves', async ({ app, sshd }) => {
    const before = logins(sshd);
    await app.run((e) => e.click(document.querySelector('button[title^="Show or hide the broadcast bar"]')));
    // Each shell ends its own sshd process: a dropped connection, not an exit.
    await fill(app, '[aria-label="Broadcast command"]', 'kill -9 $PPID');
    await app.waitFor(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Send to 3'), [], { what: '"Send to 3"' });
    await submitBroadcast(app);
    await app.waitFor(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Confirm: send to 3'), [], { what: 'the second Enter asked for' });
    await submitBroadcast(app);
    await app.waitForTab('Lab B', 'disconnected', { timeoutMs: 5000 });
    await waitUntil(() => logins(sshd) - before === 3, { timeoutMs: 15000, what: 'three new logins' });
    for (const name of ['Lab A (2)', 'Lab B', 'Lab C']) await app.waitForTab(name, 'live', { timeoutMs: 10000 });
    // The one left with `exit` stays as it was, though its auto-reconnect is
    // on and its output said what plink says of a lost connection.
    assert.equal(await app.run((e) => e.tabs().find((t) => t.title === 'Lab A').status), 'disconnected');
  }],
];
