import { useSyncExternalStore } from 'react';
import { useInStatesScope } from './states-scope';

export const SEGMENT_VERSIONS = [
  { id: 'v1', label: 'V1. Renato’s original' },
  { id: 'v2', label: 'V2. Modal 1 col' },
  { id: 'v3', label: 'V3. Modal 2 col' },
] as const;

export type SegmentVersion = (typeof SEGMENT_VERSIONS)[number]['id'];

const VERSION_KEY = 'prototype.segmentVersion';
const listeners = new Set<() => void>();

const readStored = (): SegmentVersion => {
  try {
    const stored = localStorage.getItem(VERSION_KEY);
    return SEGMENT_VERSIONS.find(({ id }) => id === stored)?.id ?? 'v2';
  } catch {
    return 'v2';
  }
};

let current: SegmentVersion | undefined;
const getVersion = () => (current ??= readStored());

export const setSegmentVersion = (version: SegmentVersion) => {
  current = version;
  try {
    localStorage.setItem(VERSION_KEY, version);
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

export const useSegmentVersion = (): SegmentVersion => {
  const stored = useSyncExternalStore(subscribe, getVersion);
  return useInStatesScope() ? 'v2' : stored;
};
