import { useEffect, useRef, useState } from 'react';
import { RECONNECT_DELAYS_S } from '../../services/appEvents';
import { tabRuntime } from '../../services/tabRuntime';
import { AddEventLog } from './TerminalLogDialogs';

export function useAutoReconnect(tabId: string, addEventLog: AddEventLog) {
  // ---- Reconnect (T-016) ---------------------------------------------------
  // Restarts the session in this same terminal, like PuTTY's "Restart
  // Session": the scrollback stays and the new connection continues below.
  // restartSessionRef is filled in by the mount effect, which owns the
  // terminal and its output handler.
  const restartSessionRef = useRef<(() => Promise<void>) | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const [reconnectIn, setReconnectIn] = useState<number | null>(null);

  const cancelAutoReconnect = () => {
    if (reconnectTimerRef.current !== null) window.clearInterval(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    setReconnectIn(null);
  };

  /** The user stopped it: it doesn't start again when the tab is left and
   *  shown again. */
  const stopAutoReconnect = () => {
    tabRuntime(tabId).reconnectStopped = true;
    cancelAutoReconnect();
  };

  const reconnectNow = () => {
    cancelAutoReconnect();
    void restartSessionRef.current?.();
  };

  const handleManualReconnect = () => {
    tabRuntime(tabId).attempts = 0;
    reconnectNow();
  };

  /**
   * After a drop from a live session: wait, then restart; the waits grow and
   * after the last one it stops, so a host that's gone isn't hammered.
   */
  const scheduleAutoReconnect = () => {
    const attempt = tabRuntime(tabId).attempts + 1;
    if (attempt > RECONNECT_DELAYS_S.length) {
      addEventLog(`Gave up reconnecting after ${RECONNECT_DELAYS_S.length} attempts`, 'warn');
      return;
    }
    tabRuntime(tabId).attempts = attempt;
    cancelAutoReconnect();
    let left = RECONNECT_DELAYS_S[attempt - 1];
    setReconnectIn(left);
    addEventLog(`Connection lost; reconnecting in ${left} s (attempt ${attempt} of ${RECONNECT_DELAYS_S.length})`, 'warn');
    reconnectTimerRef.current = window.setInterval(() => {
      left -= 1;
      if (left <= 0) reconnectNow();
      else setReconnectIn(left);
    }, 1000);
  };
  const scheduleAutoReconnectRef = useRef(scheduleAutoReconnect);
  scheduleAutoReconnectRef.current = scheduleAutoReconnect;
  useEffect(() => () => {
    if (reconnectTimerRef.current === null) return;
    window.clearInterval(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    // Left while counting down: the attempt wasn't made here. It goes on
    // without the view (hiddenTabs.ts).
    tabRuntime(tabId).attempts -= 1;
  }, []);

  return {
    restartSessionRef, reconnectIn,
    stopAutoReconnect, reconnectNow, handleManualReconnect, scheduleAutoReconnectRef,
  };
}
