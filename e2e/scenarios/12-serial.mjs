// A saved serial session, to a router on the other end of the line.
import assert from 'node:assert/strict';
import path from 'node:path';
import { startSerialDevice, writePuttySession } from '../lib/fixtures.mjs';

export const title = 'Serial console, from a saved session';

export async function setup({ home, runDir, defer }) {
  const dev = await startSerialDevice(path.join(runDir, 'serial'));
  if (!dev) return { skip: 'needs socat', expectedSkip: process.platform === 'win32' };
  defer(() => dev.stop());
  // A second console, for the session to be moved to (another COM port).
  const other = await startSerialDevice(path.join(runDir, 'serial2'), { name: 'R8' });
  defer(() => other.stop());
  writePuttySession(home, 'Console Cable', {
    Protocol: 'serial', SerialLine: dev.path, SerialSpeed: 9600,
    SerialDataBits: 8, SerialStopHalfbits: 2, SerialParity: 0, SerialFlowControl: 0,
  });
  return { state: { dev, other } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const tests = [
  ['a serial session opens ready, though the router prints nothing', async ({ app }) => {
    await app.waitFor(() => !!document.querySelector('[data-session-row="Console Cable"]'), [], { what: 'the session in the list' });
    await app.run((e) => e.dblclick(document.querySelector('[data-session-row="Console Cable"]')));
    await app.waitForTab('Console Cable', 'live', { timeoutMs: 3000 });
  }],

  ['Enter sends CR, like PuTTY on a serial line, and the prompt shows', async ({ app, dev }) => {
    await app.run((e) => e.focusTerminal());
    dev.clear();
    await app.key('Enter');
    await dev.waitForBytes('\r');
    await sleep(150);
    assert.equal(JSON.stringify(dev.received.toString('latin1')), JSON.stringify('\r'));
    await app.waitForScreen('R9>');
  }],

  ['typing is echoed once, by the router', async ({ app, dev }) => {
    dev.clear();
    await app.type('show version');
    await app.key('Enter');
    await dev.waitForLine('show version');
    await app.waitForScreen('you typed: show version');
    const screen = await app.screen();
    assert.equal(screen.filter((l) => l.includes('R9>show version')).length, 1, screen.join('\n'));
  }],

  ['Backspace sends DEL (0x7f), like PuTTY', async ({ app, dev }) => {
    dev.clear();
    await app.key('Backspace');
    await dev.waitForBytes(Buffer.from([0x7f]));
    assert.deepEqual([...dev.received], [0x7f]);
  }],

  ['a typed key is on screen within a frame or two of the echo', async ({ app, dev }) => {
    // The device echoes at once here, so this is Thyrion's own path: the
    // key to the line, the echo to the page, the page to the screen. On a
    // real Cisco console at 9600 baud the echo itself takes 7-14 ms.
    const took = await app.run(async (e) => {
      // Drawn: the first frame xterm renders (DOM or WebGL) that shows it.
      const t = e.xterm();
      const text = () => e.screen().join('\n');
      const times = [];
      for (const ch of 'abcdefghij') {
        times.push(await new Promise((resolve) => {
          const before = text();
          const t0 = performance.now();
          const sub = t.onRender(() => {
            if (text() !== before) { sub.dispose(); resolve(performance.now() - t0); }
          });
          e.type(ch);
          setTimeout(() => { sub.dispose(); resolve(Infinity); }, 2000);
        }));
      }
      for (let i = 0; i < 10; i++) e.key('Backspace');
      return times.sort((a, b) => a - b);
    });
    assert.ok(took[5] < 60, `median key to screen ${took[5]} ms (all: ${took.join(', ')})`);
    assert.ok(took[9] < 250, `slowest key to screen ${took[9]} ms`);
  }],

  ['a multi-line paste goes one line at a time, each after the last one is echoed', async ({ app, dev }) => {
    // A console sent a paste flat out falls behind its own echo and drops
    // lines (a real C891F lost 1 line in 10, through PuTTY 1 in 5).
    const lines = Array.from({ length: 30 }, (_, i) => `interface GigabitEthernet0/${i} description e2e paste ${'x'.repeat(i)}`);
    await app.invoke('write_clipboard_text', { text: lines.map((l) => `${l}\n`).join('') });
    dev.clear();
    await app.run((e) => e.focusTerminal());
    await app.key('Ctrl+Shift+V');
    await app.waitFor(() => !!document.querySelector('[aria-labelledby="paste-title"]'), [], { what: 'the paste window' });
    const summary = await app.run(() => document.getElementById('paste-summary').textContent);
    assert.match(summary, /as the device echoes each/);
    await app.key('Enter');
    await dev.waitForLine(lines.at(-1), { timeoutMs: 15000 });
    await sleep(200);
    assert.deepEqual(dev.lines, lines);
    await app.waitForScreen(`you typed: ${lines.at(-1)}`);
  }],

  ['a new speed saved for the session changes the open line at once, as PuTTY\'s Change Settings does', async ({ app, dev }) => {
    // Reported on Windows: changing a saved serial session's speed seemed
    // not to save. It had saved; the open tab went on at the old speed.
    // The app holds the line exclusively, as PuTTY does, so its speed
    // can't be read from outside here: the backend's own answer, in the
    // tab's Event Log, says whether the open line took the new settings
    // (plinky-core's unit test checks the speed itself on a pty).
    await app.run((e) => {
      const btn = document.querySelector('button[aria-label="Edit Console Cable"]');
      btn.scrollIntoView();
      return e.click(btn);
    });
    await app.waitFor(() => !!document.getElementById('new-session-modal-speed-baud'), [], { what: 'the serial session editor' });
    await app.run(() => {
      const sel = document.getElementById('new-session-modal-speed-baud');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '115200');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    await sleep(50);
    await app.run((e) => {
      const b = [...document.querySelectorAll('button[type="submit"]')].find((x) => /Save Changes/.test(x.textContent));
      return e.click(b);
    });
    await app.run((e) => e.click([...document.querySelectorAll('button')].find((b) => (b.title || '').startsWith('PuTTY Event Log'))));
    await app.waitFor(() => (document.querySelector('[aria-label="Event Log: Console Cable"]')?.textContent || '').includes('Serial settings applied to the open line'),
      [], { what: 'the new settings applied to the open line', timeoutMs: 3000 });
    await app.run((e) => e.click(document.querySelector('button[aria-label="Close event log"]')));
    assert.equal((await app.invoke('list_putty_sessions')).find((x) => x.name === 'Console Cable').extra.SerialSpeed, '115200', 'saved too');
    // The same line, still open: no reconnect for a speed.
    await app.waitForTab('Console Cable', 'live', { timeoutMs: 1000 });
    dev.clear();
    await app.run((e) => e.focusTerminal());
    await app.type('show clock');
    await app.key('Enter');
    await dev.waitForLine('show clock');
  }],

  ['a serial tab restored at startup leaves its line alone until Connect', async ({ app, dev, ctx }) => {
    // The app started again with the tab in its saved layout, while the line
    // is in use (here by the first app: a console script or another
    // terminal in real life). Opening it at startup took it from them.
    await sleep(500); // the layout is saved
    const again = await ctx.launch({});
    try {
      await again.waitForTab('Console Cable', 'disconnected', { timeoutMs: 10000 });
      await again.waitForScreen('was not reopened at startup');
      assert.equal(await again.run(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Connect')), true, 'a Connect button');
      // The line is still the first app's: what it types gets there.
      dev.clear();
      await app.run((e) => e.focusTerminal());
      await app.type('show clock');
      await app.key('Enter');
      await dev.waitForLine('show clock');
      // Connect opens it, and here says it's busy rather than taking it.
      await again.run((e) => e.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Connect')));
      await again.waitForScreen(/Failed to open serial line[\s\S]*busy/i, { timeoutMs: 10000 });
    } finally {
      await again.stop();
    }
  }],

  ['a new COM port saved for the session reconnects its open tab there', async ({ app, dev, other }) => {
    await app.run((e) => {
      const btn = document.querySelector('button[aria-label="Edit Console Cable"]');
      btn.scrollIntoView();
      return e.click(btn);
    });
    await app.waitFor((e) => [...document.querySelectorAll('[aria-label="Serial line"]')].some(e.visible), [], { what: 'the serial session editor' });
    await app.run((e) => {
      const sel = [...document.querySelectorAll('select[aria-label="Serial line"]')].find(e.visible);
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '__custom__');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    await sleep(100);
    await app.run((e, line) => e.fill([...document.querySelectorAll('input[aria-label="Serial line"]')].find(e.visible), line), other.path);
    await sleep(50);
    await app.run((e) => {
      const b = [...document.querySelectorAll('button[type="submit"]')].find((x) => /Save Changes/.test(x.textContent));
      return e.click(b);
    });
    await app.waitForScreen('Reconnecting', { timeoutMs: 3000 });
    await app.waitForTab('Console Cable', 'live', { timeoutMs: 3000 });
    // Typing goes to the new line, not the old one; the header names it.
    dev.clear();
    other.clear();
    await app.run((e) => e.focusTerminal());
    await app.type('show clock');
    await app.key('Enter');
    await other.waitForLine('show clock');
    assert.equal(dev.lines.length, 0, 'nothing went to the old line');
    const header = await app.run(() => document.body.textContent);
    assert.ok(header.includes(`(${other.path})`), 'the tab header shows the new line, with no :22');
  }],

  ['pulling out the USB adapter shows the tab as disconnected', async ({ app, other }) => {
    await other.unplug();
    await app.waitForTab('Console Cable', 'disconnected', { timeoutMs: 5000 });
  }],
];
