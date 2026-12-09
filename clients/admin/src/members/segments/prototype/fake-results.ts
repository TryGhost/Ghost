import { type Member, useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  type MatchingMembersOptions,
  useMatchingMembers as useRealMatchingMembers,
} from '@/members/segments/use-matching-members';
import type { SegmentSuggestion } from '@/members/segments/segment-suggestions';
import { seededRandom, withFilteredValues } from './fake-values';
import { useInStatesScope } from './states-scope';

const FAKE_KEY = 'prototype.fakeFilterResults';
const LOADING_MS = { normal: 1200, slow: 10_000, fails: 1200 };
const SHOWN = 25;
const LOAD_FAIL_MS = 8000;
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

/** A suggestion whose results are slow, then fail, until they are retried. */
export const LOAD_FAIL_SUGGESTION: SegmentSuggestion = {
  name: 'Load fail',
  filter: "name:~'load fail'",
};

/** How the made-up results load, to see each state. */
export type FakeLoading = keyof typeof LOADING_MS;

let currentLoading: FakeLoading = 'normal';
const getFakeLoading = () => currentLoading;

export const setFakeLoading = (loading: FakeLoading) => {
  currentLoading = loading;
  listeners.forEach((listener) => listener());
};

export const useFakeLoading = () => useSyncExternalStore(subscribe, getFakeLoading);

export const useFakeResults = () => {
  const stored = useSyncExternalStore(subscribe, getFakeResults);
  return useInStatesScope() ? false : stored;
};

function shuffle(members: Member[], random: () => number): Member[] {
  const shuffled = [...members];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

/** Made-up matches for a filter, with values that fit it. */
function fakeMatches(pool: Member[], total: number, filter: string) {
  const random = seededRandom(filter);
  const status = /(?:^|[+(])status:(-?)(\w+)/.exec(filter);
  const candidates = pool.filter((member) => {
    if (status) {
      return (member.status === status[2]) === (status[1] === '');
    }
    return filter.includes('subscriptions.') ? member.status === 'paid' : true;
  });
  if (candidates.length === 0) {
    return { members: [], total: 0 };
  }
  const possible = total * (candidates.length / pool.length);
  const matched = Math.max(1, Math.round(possible * (0.08 + random() * 0.5)));
  const members = shuffle(candidates, random)
    .slice(0, Math.min(matched, SHOWN))
    .map((member) => withFilteredValues(member, filter))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { members, total: Math.max(matched, members.length) };
}

/**
 * Prototype only: filters that visibly load and bring back other members, whatever the site's
 * data. The real results when switched off from the prototype menu.
 */
export function useMatchingMembers(filter?: string, options: MatchingMembersOptions = {}) {
  const { allWithoutFilter = false } = options;
  const isFake = useFakeResults();
  const loading = useFakeLoading();
  const real = useRealMatchingMembers(isFake ? undefined : filter, {
    ...options,
    allWithoutFilter: allWithoutFilter && !isFake,
  });
  const [attempts, setAttempts] = useState({ key: '', count: 0 });
  const { data, isLoading: isPoolLoading } = useBrowseMembers({
    searchParams: { limit: '100', order: 'created_at desc' },
    defaultErrorHandler: false,
    enabled: isFake,
  });
  const key = filter ?? '';
  const attempt = attempts.key === key ? attempts.count : 0;
  const attemptKey = `${key}#${attempt}`;
  const isLoadFail = key.includes('load fail') && attempt === 0;
  const [settledKey, setSettledKey] = useState('#0');

  useEffect(() => {
    const timer = setTimeout(
      () => setSettledKey(attemptKey),
      isLoadFail ? LOAD_FAIL_MS : LOADING_MS[loading],
    );
    return () => clearTimeout(timer);
  }, [attemptKey, isLoadFail, loading]);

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
  const isLoading =
    (key !== '' || allWithoutFilter) && (isPoolLoading || settledKey !== attemptKey);
  const isError = key !== '' && !isLoading && (isLoadFail || loading === 'fails');
  return {
    ...fake,
    members: isLoading || isError ? [] : fake.members,
    total: isLoading || isError ? 0 : fake.total,
    isLoading,
    isError,
    retry: () => setAttempts({ key, count: attempt + 1 }),
  };
}
