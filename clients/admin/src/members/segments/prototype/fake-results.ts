import { type Member, useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useMatchingMembers as useRealMatchingMembers } from '@/members/segments/use-matching-members';

const FAKE_KEY = 'prototype.fakeFilterResults';
const LOADING_MS = 1200;
const SHOWN = 25;
const listeners = new Set<() => void>();

const readStored = () => {
  // Tests check the real results.
  if (import.meta.env.MODE === 'test') {
    return false;
  }
  try {
    return localStorage.getItem(FAKE_KEY) !== 'off';
  } catch {
    return true;
  }
};

let current: boolean | undefined;
const getFakeResults = () => (current ??= readStored());

export const setFakeResults = (on: boolean) => {
  current = on;
  try {
    localStorage.setItem(FAKE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useFakeResults = () => useSyncExternalStore(subscribe, getFakeResults);

/** Numbers from 0 to 1, the same ones each time for the same text. */
function seededRandom(text: string) {
  let state = 2166136261;
  for (const character of text) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  }
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x6d2b79f5;
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

function shuffle(members: Member[], random: () => number): Member[] {
  const shuffled = [...members];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

/** Made-up matches for a filter. Only a status in it is honoured, as the list shows it. */
function fakeMatches(pool: Member[], total: number, filter: string) {
  const random = seededRandom(filter);
  const status = /(?:^|[+(])status:(-?)(\w+)/.exec(filter);
  const candidates = status
    ? pool.filter((member) => (member.status === status[2]) === (status[1] === ''))
    : pool;
  if (candidates.length === 0) {
    return { members: [], total: 0 };
  }
  const possible = total * (candidates.length / pool.length);
  const matched = Math.max(1, Math.round(possible * (0.08 + random() * 0.5)));
  const members = shuffle(candidates, random).slice(0, Math.min(matched, SHOWN));
  return { members, total: Math.max(matched, members.length) };
}

/**
 * Prototype only: filters that visibly load and bring back other members, whatever the site's
 * data. The real results when switched off from the prototype menu.
 */
export function useMatchingMembers(filter?: string, { allWithoutFilter = false } = {}) {
  const isFake = useFakeResults();
  const real = useRealMatchingMembers(filter, { allWithoutFilter });
  const { data, isLoading: isPoolLoading } = useBrowseMembers({
    searchParams: { limit: '100', order: 'created_at desc' },
    defaultErrorHandler: false,
    enabled: isFake,
  });
  const key = filter ?? '';
  const [settledKey, setSettledKey] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(key), LOADING_MS);
    return () => clearTimeout(timer);
  }, [key]);

  const fake = useMemo(() => {
    const pool = data?.members ?? [];
    const total = data?.meta?.pagination.total ?? pool.length;
    if (key) {
      return fakeMatches(pool, total, key);
    }
    return allWithoutFilter ? { members: pool.slice(0, SHOWN), total } : { members: [], total: 0 };
  }, [allWithoutFilter, data, key]);

  if (!isFake) {
    return real;
  }
  const isLoading = (key !== '' || allWithoutFilter) && (isPoolLoading || settledKey !== key);
  return {
    ...fake,
    members: isLoading ? [] : fake.members,
    total: isLoading ? 0 : fake.total,
    isLoading,
  };
}
