import { useBrowseAutomations } from '@tryghost/admin-x-framework/api/automations';
import { useSyncExternalStore } from 'react';
import { useInStatesScope } from './states-scope';

/** How many active automations a segment pretends to trigger. */
export type FakeInUse = 'off' | 'one' | 'several';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// Kept in memory, so both last across pages until a reload.
let deleted = false;
let inUse: FakeInUse = 'off';

export const setFakeDeletedSegment = (on: boolean) => {
  deleted = on;
  notify();
};

export const setFakeSegmentInUse = (value: FakeInUse) => {
  inUse = value;
  notify();
};

/** Prototype only: whether the trigger's segment pretends to be deleted. */
export const useFakeDeletedSegment = () => {
  const stored = useSyncExternalStore(subscribe, () => deleted);
  return useInStatesScope() ? false : stored;
};

export const useFakeSegmentInUseSetting = (): FakeInUse => {
  const stored = useSyncExternalStore(subscribe, () => inUse);
  return useInStatesScope() ? 'off' : stored;
};

/**
 * Prototype only: real automations standing in for the ones a segment triggers, so the
 * warning's links open something.
 */
export function useFakeSegmentInUse(): { id: string; name: string }[] {
  const setting = useFakeSegmentInUseSetting();
  const standIns = useStandInAutomations(setting === 'off' ? 0 : setting === 'one' ? 1 : 3);
  return setting === 'off' ? [] : standIns;
}

/** Prototype only: the first few real automations, or made-up ones where there aren't enough. */
export function useStandInAutomations(count: number): { id: string; name: string }[] {
  const { data } = useBrowseAutomations({ enabled: count > 0, defaultErrorHandler: false });
  const automations = (data?.automations ?? []).map(({ id, name }) => ({ id, name }));
  const fallback = [
    { id: 'fake-1', name: 'VIP welcome' },
    { id: 'fake-2', name: 'VIP follow-up' },
    { id: 'fake-3', name: 'Win back lapsed VIPs' },
  ];
  const pool = automations.length >= 3 ? automations : [...automations, ...fallback];
  return pool.slice(0, count);
}
