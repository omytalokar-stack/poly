import { useEffect, useRef } from 'react';

/**
 * Visibility-aware polling hook.
 * Pauses requests when `document.visibilityState !== 'visible'` to conserve
 * Render backend bandwidth, then refreshes immediately when the tab returns.
 */
export function useVisibilityPolling(
  callback: () => void | Promise<void>,
  intervalMs: number,
  enabled = true,
): void {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void savedCallback.current();
        }
      }, intervalMs);
    };

    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void savedCallback.current();
        start();
      } else {
        stop();
      }
    };

    // Initial fetch when enabled and tab visible
    if (document.visibilityState === 'visible') {
      void savedCallback.current();
      start();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [intervalMs, enabled]);
}
