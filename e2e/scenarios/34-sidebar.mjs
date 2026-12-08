// The Sessions panel folds away to a strip at the left edge, the way
// SecureCRT's Session Manager does with its pin (auto-hide), and comes back
// over the terminals from the strip.
import assert from 'node:assert/strict';
import { startConsole, writePuttySession } from '../lib/fixtures.mjs';
import { openSession } from '../lib/actions.mjs';

export const title = 'Session list: pin, auto-hide strip and overlay';

export async function setup({ home, defer }) {
  const s1 = await startConsole({ name: 'S1' });
  defer(() => s1.stop());
  const s2 = await startConsole({ name: 'S2' });
  defer(() => s2.stop());
  writePuttySession(home, 'Side R2', { HostName: '127.0.0.1', PortNumber: s2.port, Protocol: 'telnet' });
  return {
    args: ['--telnet', '127.0.0.1', String(s1.port), '--title', 'S1'],
    state: { s1, s2, sizes: {} },
  };
}

const dock = (app) => app.run(() => {
  const d = document.querySelector('[data-sidebar]');
  const panel = document.getElementById('session-panel');
  return {
    mode: d?.dataset.sidebar,
    overlay: d?.dataset.overlay,
    width: d?.getBoundingClientRect().width,
    panelShown: !!panel && panel.getClientRects().length > 0,
  };
});

const strip = 'button[aria-label="Session list"]';
const pin = 'button[aria-label="Pin session list"]';

export const tests = [
  ['the pin folds the list to a "Sessions" strip, and the terminal widens into the space', async ({ app, sizes }) => {
    await app.waitForTab('S1', 'live', { timeoutMs: 5000 });
    assert.equal((await dock(app)).mode, 'pinned');
    sizes.pinned = await app.run((e) => e.termSize());
    assert.ok(sizes.pinned?.cols > 0, 'the terminal has a size');

    await app.run((e, sel) => e.click(document.querySelector(sel)), pin);
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.sidebar === 'collapsed', [], { what: 'the list to fold' });
    const d = await dock(app);
    assert.equal(d.panelShown, false, 'the list is off screen');
    assert.ok(d.width < 40, `the strip is thin (${d.width} px)`);
    assert.equal(await app.run((e, sel) => document.querySelector(sel)?.textContent.trim(), strip), 'Sessions');
    // The terminal refits to the freed width and tells the device.
    await app.waitFor((e, cols) => e.termSize()?.cols > cols + 10, [sizes.pinned.cols], { what: 'the terminal to widen' });
    sizes.folded = await app.run((e) => e.termSize());
  }],

  ['the strip opens the list over the terminal, which keeps its size, and a click on the terminal hides it', async ({ app, sizes }) => {
    await app.run((e, sel) => e.click(document.querySelector(sel)), strip);
    await app.waitFor(() => document.getElementById('session-panel')?.getClientRects().length > 0, [], { what: 'the list over the terminal' });
    assert.equal((await dock(app)).overlay, 'open');
    assert.equal(await app.run(() => document.activeElement?.getAttribute('aria-label')), 'Search sessions');
    assert.equal((await app.run((e) => e.termSize())).cols, sizes.folded.cols, 'the overlay takes no width from the terminal');

    await app.run((e) => e.click(document.querySelector('.xterm-screen')));
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.overlay === 'closed', [], { what: 'the list to hide' });
    assert.equal((await dock(app)).panelShown, false);
  }],

  ['resting the pointer on the strip opens the list, and moving off it hides it', async ({ app }) => {
    await app.run((e, sel) => {
      document.querySelector(sel).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body }));
    }, strip);
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.overlay === 'hover', [], { what: 'the list to open on hover' });
    assert.equal((await dock(app)).panelShown, true);
    await app.run(() => {
      document.getElementById('session-panel').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.querySelector('.xterm-screen') }));
    });
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.overlay === 'closed', [], { what: 'the list to hide when the pointer leaves' });
  }],

  ['a session opened from the overlay connects, and the list folds away again', async ({ app, s2 }) => {
    await app.run((e, sel) => e.click(document.querySelector(sel)), strip);
    await openSession(app, 'Side R2');
    await app.waitForTab('Side R2', 'live', { timeoutMs: 5000 });
    assert.equal(s2.connections, 1);
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.overlay === 'closed', [], { what: 'the list to fold once the terminal has the keyboard' });
  }],

  ['Ctrl+Shift+S pins the list from a focused terminal, which sends the device nothing', async ({ app, s2, sizes }) => {
    await app.run((e) => e.focusTerminal());
    const before = s2.received.length;
    await app.key('Ctrl+Shift+S');
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.sidebar === 'pinned', [], { what: 'the list to pin' });
    assert.equal((await dock(app)).panelShown, true);
    await app.waitFor((e, cols) => e.termSize()?.cols === cols, [sizes.pinned.cols], { what: 'the terminal to narrow back' });
    // Not Ctrl+S (XOFF), which would freeze the session's output.
    assert.equal(s2.received.length, before, 'nothing typed to the device');
    await app.key('Ctrl+Shift+S');
    await app.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.sidebar === 'collapsed', [], { what: 'the list to fold again' });
  }],

  ['a folded list stays folded after a restart', async ({ app, ctx }) => {
    await app.waitFor(() => localStorage.getItem('plinky_sidebar_pinned') === '0', [], { what: 'the folded list to be saved' });
    const again = await ctx.restart();
    await again.waitFor(() => document.querySelector('[data-sidebar]')?.dataset.sidebar === 'collapsed', [], { what: 'the restored list to be folded', timeoutMs: 10000 });
    assert.equal((await dock(again)).panelShown, false);
    // And the pin brings it back for good.
    await again.run((e, sel) => e.click(document.querySelector(sel)), strip);
    await again.waitFor((e, sel) => e.visible(document.querySelector(sel)), [pin], { what: 'the pin in the overlay' });
    await again.run((e, sel) => e.click(document.querySelector(sel)), pin);
    await again.waitFor(() => localStorage.getItem('plinky_sidebar_pinned') === '1', [], { what: 'the pinned list to be saved' });
  }],
];
