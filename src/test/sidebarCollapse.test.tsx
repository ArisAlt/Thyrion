import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { App } from '../App';

const dockEl = () => document.querySelector<HTMLElement>('[data-sidebar]')!;
const panel = () => document.getElementById('session-panel')!;
const search = () => screen.getByLabelText('Search sessions') as HTMLInputElement;
const ctrlShift = (code: string) => fireEvent.keyDown(window, { code, key: code.slice(-1), ctrlKey: true, shiftKey: true });

async function renderApp() {
  render(<App />);
  await screen.findAllByText('Edge Gateway Router'); // saved sessions loaded
}

describe('folding the session list away (SecureCRT\'s auto-hide)', () => {
  beforeEach(() => localStorage.clear());

  it('the pin in the header folds the list to a "Sessions" strip and gives the terminals the width', async () => {
    await renderApp();
    const pin = screen.getByRole('button', { name: 'Pin session list' });
    expect(pin).toHaveAttribute('aria-pressed', 'true');
    expect(dockEl().dataset.sidebar).toBe('pinned');
    expect(dockEl().style.width).toBe('256px');

    pin.focus();
    fireEvent.click(pin);
    expect(dockEl().dataset.sidebar).toBe('collapsed');
    expect(dockEl().style.width).toBe('24px');
    expect(panel()).not.toBeVisible();
    const strip = screen.getByRole('button', { name: 'Session list' });
    expect(strip).toHaveTextContent('Sessions');
    expect(strip).toHaveAttribute('aria-expanded', 'false');
    // The pin folded away with the list: the keyboard is on the strip.
    expect(document.activeElement).toBe(strip);
    expect(localStorage.getItem('plinky_sidebar_pinned')).toBe('0');
  });

  it('the strip opens the list over the terminals, and a click away hides it again', async () => {
    localStorage.setItem('plinky_sidebar_pinned', '0');
    await renderApp();
    const strip = screen.getByRole('button', { name: 'Session list' });
    fireEvent.click(strip);
    expect(panel()).toBeVisible();
    expect(strip).toHaveAttribute('aria-expanded', 'true');
    expect(dockEl().dataset.overlay).toBe('open');
    // Over the terminals: they keep their width.
    expect(dockEl().style.width).toBe('24px');
    expect(document.activeElement).toBe(search());

    // A press inside the list keeps it.
    fireEvent.pointerDown(search());
    expect(panel()).toBeVisible();
    // A press anywhere else hides it.
    fireEvent.pointerDown(document.body);
    expect(panel()).not.toBeVisible();
    expect(dockEl().dataset.overlay).toBe('closed');
  });

  it('Escape hides the overlay and puts the keyboard back on the strip', async () => {
    localStorage.setItem('plinky_sidebar_pinned', '0');
    await renderApp();
    const strip = screen.getByRole('button', { name: 'Session list' });
    fireEvent.click(strip);
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(panel()).not.toBeVisible();
    expect(document.activeElement).toBe(strip);
  });

  it('the pin in the open overlay docks the list again', async () => {
    localStorage.setItem('plinky_sidebar_pinned', '0');
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Session list' }));
    const pin = screen.getByRole('button', { name: 'Pin session list' });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pin);
    expect(dockEl().dataset.sidebar).toBe('pinned');
    expect(screen.queryByRole('button', { name: 'Session list' })).toBeNull();
    expect(localStorage.getItem('plinky_sidebar_pinned')).toBe('1');
  });

  it('Ctrl+Shift+S folds and pins it from anywhere', async () => {
    await renderApp();
    ctrlShift('KeyS');
    expect(dockEl().dataset.sidebar).toBe('collapsed');
    ctrlShift('KeyS');
    expect(dockEl().dataset.sidebar).toBe('pinned');
    expect(panel()).toBeVisible();
  });

  it('Ctrl+Shift+O opens a folded list to search it', async () => {
    localStorage.setItem('plinky_sidebar_pinned', '0');
    await renderApp();
    ctrlShift('KeyO');
    expect(panel()).toBeVisible();
    expect(document.activeElement).toBe(search());
  });

  it('starts folded after a restart when it was folded', async () => {
    await renderApp();
    ctrlShift('KeyS');
    cleanup();
    await renderApp();
    expect(dockEl().dataset.sidebar).toBe('collapsed');
    expect(panel()).not.toBeVisible();
  });
});
