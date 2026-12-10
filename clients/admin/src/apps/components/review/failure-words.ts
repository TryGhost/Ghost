import type { InstallFailure } from '@/apps/lib/install-failure';

/** What the publisher was doing when it failed. */
export type Attempted = 'check' | 'install' | 'approve';

const TITLES: Record<Attempted, string> = {
  check: 'Couldn’t load app details',
  install: 'Couldn’t install this app',
  approve: 'Couldn’t approve the changes',
};

// Whatever the publisher was doing, the app itself can't be installed.
const REFUSED_TITLE = 'Can’t install this app';

/** What failed, as a heading. */
export function failureTitle(failure: InstallFailure, attempted: Attempted): string {
  if (failure.kind === 'another-developer' || failure.kind === 'unconfirmed') {
    return REFUSED_TITLE;
  }
  return TITLES[attempted];
}

/** Why it failed, in a sentence or two. */
export function describeFailure(failure: InstallFailure): string {
  switch (failure.kind) {
    case 'unreachable':
      return 'The app didn’t answer as expected. It might be down or having a temporary problem.';
    case 'another-developer':
      return 'This link is for an app that’s already installed, but it doesn’t come from the same developer. If you weren’t expecting it, you can ignore it.';
    case 'unconfirmed':
      // Ghost's explanation starts with this sentence, so it stands in for it.
      return failure.detail || 'Ghost couldn’t confirm it comes from its developer.';
    case 'problems':
      return 'Send these details to the app’s developer.';
    case 'incomplete-link':
      return 'This install link doesn’t say which app to install. Ask whoever sent it for the full link.';
    case 'error':
      return failure.message;
  }
}

/** Whether trying again could help. */
export function isRetryable(failure: InstallFailure): boolean {
  return failure.kind === 'unreachable' || failure.kind === 'error';
}
