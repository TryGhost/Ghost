import { useEffect, useState, type ReactNode } from 'react';
import { ListClockContext } from './list-clock-context';

// One timer for the entire list. Only the date labels subscribe to it.
export function ListClock({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [now, setNow] = useState<Date>();
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return <ListClockContext.Provider value={now}>{children}</ListClockContext.Provider>;
}
