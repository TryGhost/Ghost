import { EXPLORATION } from './explorations';

// SHAPING PROTOTYPE ONLY — never merge (see src/shaping/README.md).
//
// The prototype always shows Exploration 3: the release-shaped work in the
// release plan with some screens swapped for its own (see explorations/).
//
// `data-analytics-proto` on <html> turns the prototype's analytics pieces on
// (Shade's `useRootFlag('analytics-proto')` and the `analytics-proto:`
// variant), and `data-shaping-view` scopes the exploration's CSS. It is
// separate from main's real admin7Design switch: keep that Labs flag on, so
// the rest of Admin (frame, palette, members) shows Admin 7.

export const ACTIVE_EXPLORATION = EXPLORATION;

// Called from main.tsx before Admin renders
export const applyView = () => {
  const root = document.documentElement;
  root.setAttribute('data-analytics-proto', '');
  root.setAttribute('data-shaping-view', ACTIVE_EXPLORATION.id);
};
