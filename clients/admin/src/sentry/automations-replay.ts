import { setTag } from '@sentry/react';
import { AUTOMATIONS_MASK_ATTRIBUTE } from './sentry-config';

export const AUTOMATIONS_REPLAY_SAMPLE_RATE = 1;

export interface ReplayControls {
  start(): void;
  stop(): Promise<void>;
  startBuffering(): void;
}

export interface AutomationsReplay {
  /** Reports the router's current pathname. */
  update(pathname: string): void;
  dispose(): void;
}

export function isAutomationsPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '');
  return path === '/automations' || path.startsWith('/automations/');
}

export function isMembersPath(pathname: string): boolean {
  // The router matches the decoded path whatever its case, and the pathname keeps the URL's
  // case and escapes
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // A malformed escape: the router compares the raw path too
  }
  const path = decoded.toLowerCase().replace(/\/+$/, '');
  return path === '/members' || path.startsWith('/members/') || path === '/members-activity';
}

/**
 * Masks Automations and member content in replays while one of their routes shows and, when
 * `shouldStartRecording`, switches error buffering to a full recording on the first visit.
 */
export function createAutomationsReplay(
  replay: ReplayControls,
  shouldStartRecording: boolean,
  initialPathname: string,
): AutomationsReplay {
  let currentPathname = initialPathname;
  let initialCheckDone = false;
  let recordingStarted = false;

  // `document.body` can be null when something outside Admin has removed it, and Admin must
  // not crash on a replay mask
  const updateMask = () => {
    if (isAutomationsPath(currentPathname) || isMembersPath(currentPathname)) {
      document.body?.setAttribute(AUTOMATIONS_MASK_ATTRIBUTE, 'true');
    } else {
      document.body?.removeAttribute(AUTOMATIONS_MASK_ATTRIBUTE);
    }
  };

  const maybeStartRecording = () => {
    // Without a body there is nothing to carry the mask, so a recording would capture
    // Automations unmasked if a body appeared later; the body observer retries
    if (
      !shouldStartRecording ||
      !isAutomationsPath(currentPathname) ||
      recordingStarted ||
      !document.body
    ) {
      return;
    }
    recordingStarted = true;

    replay
      .stop()
      .then(() => {
        replay.start();
        setTag('replay_area', 'automations');
      })
      .catch(() => {
        try {
          replay.startBuffering();
        } catch {
          // Replay is still running; nothing to restore
        }
      });
  };

  // Mask direct loads before Replay records its initial buffer
  updateMask();

  const bodyObserver = new MutationObserver(() => {
    if (!document.body) {
      return;
    }
    updateMask();
    if (initialCheckDone) {
      maybeStartRecording();
    }
  });
  bodyObserver.observe(document.documentElement, { childList: true });

  // Replay initialises deferred from Sentry.init(); starting earlier would add a second recorder
  const initialCheck = setTimeout(() => {
    initialCheckDone = true;
    // The body may have appeared since the first mask write
    updateMask();
    maybeStartRecording();
  });

  return {
    update(pathname) {
      currentPathname = pathname;
      updateMask();
      if (initialCheckDone) {
        maybeStartRecording();
      }
    },
    dispose() {
      clearTimeout(initialCheck);
      bodyObserver.disconnect();
      document.body?.removeAttribute(AUTOMATIONS_MASK_ATTRIBUTE);
    },
  };
}
