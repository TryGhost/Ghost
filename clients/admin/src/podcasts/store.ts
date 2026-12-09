// THROWAWAY PROTOTYPE: native podcasts. Hard-coded data, kept in browser memory only.
import { useMemo, useSyncExternalStore } from 'react';

export interface Show {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  publicFeedUrl: string;
  /** Tiers whose members get a private feed. Empty means the show has no private feed. */
  privateTiers: string[];
  /** A podcast for paying members only: its episodes start as paid posts. */
  paidOnly?: boolean;
  status: 'active' | 'archived';
  /** Mock counts for the settings list. */
  episodeCount: number;
  privateFeedMembers: number;
  /** Episode downloads in the last 30 days, across the public and private feeds. */
  downloads: number;
}

export interface MockEpisode {
  showId: string;
  number: number;
  title: string;
  duration: string;
  access: string;
  published: string;
  status: 'Draft' | 'Published';
  downloads: string | null;
}

export const MOCK_TIERS = ['Supporter', 'Patron'];

export const MOCK_EPISODES: MockEpisode[] = [
  {
    showId: 'the-dispatch',
    number: 48,
    title: 'Why local news is back',
    duration: '42:18',
    access: 'Paid · 10 min free',
    published: '',
    status: 'Draft',
    downloads: null,
  },
  {
    showId: 'dispatch-extra',
    number: 12,
    title: 'Mailbag: your pricing questions',
    duration: '27:40',
    access: 'Paid',
    published: '30 Nov 2026',
    status: 'Published',
    downloads: '1,038',
  },
  {
    showId: 'the-dispatch',
    number: 47,
    title: 'The paywall question',
    duration: '38:02',
    access: 'Public',
    published: '26 Nov 2026',
    status: 'Published',
    downloads: '3,412',
  },
  {
    showId: 'dispatch-extra',
    number: 11,
    title: 'The cut interview with Ana Reyes',
    duration: '33:05',
    access: 'Paid',
    published: '23 Nov 2026',
    status: 'Published',
    downloads: '964',
  },
  {
    showId: 'the-dispatch',
    number: 46,
    title: 'What readers actually pay for',
    duration: '51:47',
    access: 'Paid · 10 min free',
    published: '19 Nov 2026',
    status: 'Published',
    downloads: '2,987',
  },
  {
    showId: 'the-dispatch',
    number: 45,
    title: 'A newsroom of one',
    duration: '44:15',
    access: 'Paid · 10 min free',
    published: '12 Nov 2026',
    status: 'Published',
    downloads: '2,640',
  },
  {
    showId: 'the-dispatch',
    number: 44,
    title: 'Starting over, with Ana Reyes',
    duration: '1:02:30',
    access: 'Members',
    published: '5 Nov 2026',
    status: 'Published',
    downloads: '4,105',
  },
];

export interface PodcastState {
  shows: Show[];
  /** The show this post is an episode of, or null for a regular post. */
  episodeShowId: string | null;
  episodeNumber: number;
  /** What the episode holds so far. A new episode starts with nothing. */
  media: 'none' | 'audio' | 'video';
  fileName: string;
  /** Seconds of audio in the mock episode. */
  durationSeconds: number;
  /** Minutes non-paying listeners hear before the paywall. 0 = none. */
  previewMinutes: number;
  /** The show whose settings modal is open in Settings, or 'new' while adding one. */
  editingShowId: string | null;
}

let state: PodcastState = {
  shows: [
    {
      id: 'the-dispatch',
      name: 'The Dispatch',
      description: 'A weekly conversation about independent publishing, from the people doing it.',
      author: 'The Dispatch',
      category: 'News',
      publicFeedUrl: 'https://thedispatch.example/podcast/the-dispatch/rss/',
      privateTiers: ['Supporter', 'Patron'],
      status: 'active',
      episodeCount: 48,
      privateFeedMembers: 1204,
      downloads: 14820,
    },
    {
      id: 'dispatch-extra',
      name: 'Dispatch Extra',
      description: 'Bonus episodes, mailbags and uncut interviews for paying members.',
      author: 'The Dispatch',
      category: 'News',
      publicFeedUrl: 'https://thedispatch.example/podcast/dispatch-extra/rss/',
      privateTiers: ['Patron'],
      paidOnly: true,
      status: 'active',
      episodeCount: 12,
      privateFeedMembers: 386,
      downloads: 3910,
    },
    {
      id: 'election-desk',
      name: 'Election Desk 2024',
      description: 'A limited series that ran through the 2024 election.',
      author: 'The Dispatch',
      category: 'News',
      publicFeedUrl: 'https://thedispatch.example/podcast/election-desk/rss/',
      privateTiers: [],
      status: 'archived',
      episodeCount: 9,
      privateFeedMembers: 0,
      downloads: 212,
    },
  ],
  // A post is a regular post until its Episode switch is turned on.
  episodeShowId: null,
  episodeNumber: 48,
  media: 'none',
  fileName: 'dispatch-ep48-final.mp3',
  durationSeconds: 42 * 60 + 18,
  previewMinutes: 10,
  editingShowId: null,
};

/** Which prototype concept is on screen. Shared with Portal through localStorage. */
export type Concept = 'core-page' | 'core-posts' | 'app';

export const CONCEPTS: { id: Concept; label: string; description: string; home: string }[] = [
  {
    id: 'core-page',
    label: 'Core: own page',
    description: 'Podcasts has its own place in the sidebar',
    home: '/podcasts',
  },
  {
    id: 'core-posts',
    label: 'Core: in Posts',
    description: 'Episodes are a view of the Posts list',
    home: '/posts-episodes',
  },
  {
    id: 'app',
    label: 'App',
    description: 'Episodes live in a Podcasts app',
    home: '/podcasts-app',
  },
];

const CONCEPT_KEY = 'ghost-proto:podcast-concept';

function readConcept(): Concept {
  try {
    const stored = window.localStorage.getItem(CONCEPT_KEY);
    return CONCEPTS.find((entry) => entry.id === stored)?.id ?? 'core-page';
  } catch {
    return 'core-page';
  }
}

let concept: Concept = readConcept();

const listeners = new Set<() => void>();

export function setPodcastState(patch: Partial<PodcastState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function setShow(id: string, patch: Partial<Show>): void {
  setPodcastState({
    shows: state.shows.map((show) => (show.id === id ? { ...show, ...patch } : show)),
  });
}

export function addShow(show: Show): void {
  setPodcastState({ shows: [...state.shows, show] });
}

/** Moves a show to where another sits in the list, as dragging its row does. */
export function moveShow(id: string, overId?: string): void {
  const from = state.shows.findIndex((show) => show.id === id);
  const to = state.shows.findIndex((show) => show.id === overId);
  if (from < 0 || to < 0 || from === to) {
    return;
  }
  const shows = [...state.shows];
  shows.splice(to, 0, ...shows.splice(from, 1));
  setPodcastState({ shows });
}

/** Opens a show's settings modal; Settings shows it once the writer is there. */
export function editShow(id: string | null): void {
  setPodcastState({ editingShowId: id });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function setConcept(next: Concept): void {
  concept = next;
  try {
    window.localStorage.setItem(CONCEPT_KEY, next);
  } catch {
    // storage unavailable: the choice lasts until reload
  }
  listeners.forEach((listener) => listener());
}

/** The concept right now, for code outside React. It does not follow later switches. */
export function getConcept(): Concept {
  return concept;
}

export function useConcept(): Concept {
  return useSyncExternalStore(subscribe, () => concept);
}

/** In the app concept no post is an episode, so the core concept's editor UI stays away. */
export function usePodcastState(): PodcastState & { show: Show; activeShows: Show[] } {
  const current = useSyncExternalStore(subscribe, () => state);
  const activeConcept = useConcept();
  return useMemo(() => {
    const activeShows = current.shows.filter((entry) => entry.status === 'active');
    // The show the open post belongs to, falling back to the first one.
    const show =
      current.shows.find((entry) => entry.id === current.episodeShowId) ??
      activeShows[0] ??
      current.shows[0];
    return {
      ...current,
      show,
      activeShows,
      episodeShowId: activeConcept !== 'app' ? current.episodeShowId : null,
    };
  }, [current, activeConcept]);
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

// Where the editor's back button returns to when a post was opened from one of the
// prototype's lists. Cleared once the writer goes back.
let editorOrigin: string | null = null;

export function setEditorOrigin(path: string | null): void {
  editorOrigin = path;
}

export function getEditorOrigin(): string | null {
  return editorOrigin;
}

// The title of an episode opened from a list. The editor types it in, which saves the
// post as a draft, so the header shows its status, Preview and Publish as it would
// for any saved post.
let pendingEpisodeTitle: string | null = null;

export function setPendingEpisodeTitle(title: string | null): void {
  pendingEpisodeTitle = title;
}

export function getPendingEpisodeTitle(): string | null {
  return pendingEpisodeTitle;
}

/** Opens the editor on an episode with nothing uploaded yet, in `showId` if one is given. */
export function startNewEpisode(origin: string, showId?: string): void {
  setEditorOrigin(origin);
  setAccessAppliedFor(null);
  const show =
    state.shows.find((entry) => entry.id === showId) ??
    state.shows.find((entry) => entry.id === state.episodeShowId) ??
    state.shows[0];
  setPodcastState({
    media: 'none',
    episodeShowId: show.id,
    episodeNumber: show.episodeCount + 1,
  });
}

/** What the settings search matches the Podcasts section on. */
export const PODCAST_SETTINGS_KEYWORDS = [
  'podcast',
  'podcasts',
  'show',
  'episode',
  'audio',
  'feed',
  'rss',
];

/** Opens the editor on a regular post; the writer can turn it into an episode there. */
export function startNewPost(origin: string): void {
  setEditorOrigin(origin);
  setAccessAppliedFor(null);
  setPodcastState({ media: 'none', episodeShowId: null });
}

/** The Podcast filter's key in the Posts filter bar ("Core: in Posts"). */
export const PODCAST_FILTER_FIELD = 'podcast';

// Shows picked in the real Posts list's Podcast filter, handed to the Episodes
// view, which stands in for the Posts list filtered by podcast.
let podcastFilterHandoff: string[] | null = null;

export function handOffPodcastFilter(showIds: string[]): void {
  podcastFilterHandoff = showIds;
}

/** Reading does not clear it: React may run a state initializer twice. */
export function peekPodcastFilterHandoff(): string[] | null {
  return podcastFilterHandoff;
}

export function clearPodcastFilterHandoff(): void {
  podcastFilterHandoff = null;
}

// Whether the site has no real email sending, so the publish flow is only pretending
// it can send. A publish then goes out without its email.
let emailFaked = false;

export function setEmailFaked(faked: boolean): void {
  emailFaked = faked;
}

export function isEmailFaked(): boolean {
  return emailFaked;
}

// The podcast whose access the open post last took. A post takes its podcast's access
// once, when the podcast is chosen, and the writer can change it afterwards.
let accessAppliedFor: string | null = null;

export function setAccessAppliedFor(showId: string | null): void {
  accessAppliedFor = showId;
}

export function getAccessAppliedFor(): string | null {
  return accessAppliedFor;
}
