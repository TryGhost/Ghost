// THROWAWAY PROTOTYPE: native podcasts. Hard-coded data, kept in browser memory only.
import { useSyncExternalStore } from 'react';

export interface Show {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  publicFeedUrl: string;
  privateTiers: string[];
}

export interface MockEpisode {
  number: number;
  title: string;
  duration: string;
  access: string;
  published: string;
}

export const MOCK_TIERS = ['Supporter', 'Patron'];

export const MOCK_EPISODES: MockEpisode[] = [
  {
    number: 47,
    title: 'The paywall question',
    duration: '38:02',
    access: 'Public',
    published: '26 Nov 2026',
  },
  {
    number: 46,
    title: 'What readers actually pay for',
    duration: '51:47',
    access: 'Paid · 10 min free',
    published: '19 Nov 2026',
  },
  {
    number: 45,
    title: 'A newsroom of one',
    duration: '44:15',
    access: 'Paid · 10 min free',
    published: '12 Nov 2026',
  },
  {
    number: 44,
    title: 'Starting over, with Ana Reyes',
    duration: '1:02:30',
    access: 'Members',
    published: '5 Nov 2026',
  },
];

export interface PodcastState {
  show: Show;
  /** The show this post is an episode of, or null for a regular post. */
  episodeShowId: string | null;
  episodeNumber: number;
  /** Seconds of audio in the mock episode. */
  durationSeconds: number;
  /** Minutes non-paying listeners hear before the paywall. 0 = none. */
  previewMinutes: number;
}

let state: PodcastState = {
  show: {
    id: 'the-dispatch',
    name: 'The Dispatch',
    description: 'A weekly conversation about independent publishing, from the people doing it.',
    author: 'The Dispatch',
    category: 'News',
    publicFeedUrl: 'https://thedispatch.example/podcast/rss/',
    privateTiers: ['Supporter', 'Patron'],
  },
  episodeShowId: 'the-dispatch',
  episodeNumber: 48,
  durationSeconds: 42 * 60 + 18,
  previewMinutes: 10,
};

const listeners = new Set<() => void>();

export function setPodcastState(patch: Partial<PodcastState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function setShow(patch: Partial<Show>): void {
  setPodcastState({ show: { ...state.show, ...patch } });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePodcastState(): PodcastState {
  return useSyncExternalStore(subscribe, () => state);
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** One line describing where an episode's audio goes, from the post's access. */
export function feedSummary(visibility: string | null | undefined, previewMinutes: number): string {
  if (!visibility || visibility === 'public') {
    return 'Public feed';
  }
  const audience =
    visibility === 'members'
      ? 'Members'
      : visibility === 'tiers'
        ? 'Selected tiers'
        : 'Paid members';
  return previewMinutes > 0
    ? `Private feed for ${audience.toLowerCase()} · first ${previewMinutes} min on the public feed`
    : `Private feed for ${audience.toLowerCase()} only`;
}
