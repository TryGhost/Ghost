import { useCallback, useRef } from 'react';

// The row menu unmounts before its action dialog closes. Keep the original
// element so a recycled virtual row never receives focus for a different record.
export function useListRowMenuFocus() {
  const trigger = useRef<HTMLElement | null>(null);
  const rememberTrigger = (element: HTMLElement) => {
    trigger.current = element;
  };
  // Member dialogs restore focus in an effect when they close.
  const restoreFocus = useCallback(() => {
    if (trigger.current?.isConnected) {
      trigger.current.focus({ preventScroll: true });
    }
    trigger.current = null;
  }, []);
  return { rememberTrigger, restoreFocus };
}
