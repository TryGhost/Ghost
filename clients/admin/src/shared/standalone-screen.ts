import { createContext, useContext, useLayoutEffect } from 'react';

// Some routes only discover that they need a standalone screen after a server response.
// Keep the route mounted so the page keeps its session and its original deep link.
export const StandaloneScreenContext = createContext<
  readonly [boolean, (visible: boolean) => void]
>([false, () => {}]);

export function useStandaloneScreen() {
  const [, setStandalone] = useContext(StandaloneScreenContext);
  useLayoutEffect(() => {
    setStandalone(true);
    return () => setStandalone(false);
  }, [setStandalone]);
}
