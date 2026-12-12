import { afterEach, beforeAll, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { toast } from 'sonner';

import './matchers';
import './locators';
import { defaultBootResolver, defaultBootRoutes } from './boot';
import {
  resetFakeApi,
  settleRequests,
  startFakeApi,
  trackIssuedRequests,
  verifyNoUnhandledRequests,
} from './worker';
import { resetDeclaredResources } from './resources';
import { resetSharedViews } from './shared-views';
import { guardFrameNavigations, resetFakeFrameOrigins } from './frames';
import { resetModuleRoutes } from './module-loads';

// At import, before the spec module (and the app) loads.
trackIssuedRequests();

beforeAll(async () => {
  // Playwright waits for an element to stop moving before it acts on it, so every
  // click that opens an animated surface pays that animation — Shade's toaster-in
  // alone is 0.8s, and a modal-opening click costs ~209ms against ~37ms without.
  // Scoped to elements carrying an `animate-*` utility (Shade's --animate-* tokens
  // plus Radix's data-[state]:animate-in), so transitions — which one analytics
  // test asserts on — are untouched.
  const style = document.createElement('style');
  style.textContent = `[class*="animate-"] {
    animation-duration: 0s !important;
    animation-delay: 0s !important;
  }`;
  document.head.appendChild(style);

  // Journeys end, and the app unmounts, as soon as a navigation lands, often
  // while its view transition still waits on the new screen. The real API then
  // times the transition out and reports an unhandled TimeoutError, so run the
  // update straight away instead: no snapshots, nothing left pending to time out.
  document.startViewTransition = (
    update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
  ) => {
    const callback = typeof update === 'function' ? update : update?.update;
    const updateCallbackDone = Promise.resolve().then(async () => {
      await callback?.();
    });
    return {
      ready: updateCallbackDone,
      finished: updateCallbackDone,
      updateCallbackDone,
      skipTransition() {},
      types: new Set<string>(),
    };
  };

  await startFakeApi({ resolver: defaultBootResolver, routes: defaultBootRoutes() });
  await guardFrameNavigations();
});

beforeEach(async () => {
  // The editor hides its chrome while the writer types and brings it back once the
  // pointer travels. A writer's pointer always comes from somewhere, but Chromium
  // reports no travel for a page's first pointer event or for a click where the
  // pointer already rests, so each test starts with it parked in the corner.
  const corner = document.createElement('div');
  corner.style.cssText = 'position:fixed;top:0;left:0;width:20px;height:20px;z-index:2147483647';
  document.body.appendChild(corner);
  try {
    await userEvent.hover(page.elementLocator(corner));
  } finally {
    corner.remove();
  }
});

afterEach(async () => {
  // Order is load-bearing: unmount first (a live app refetches against a
  // reset worker); drain before the reset (stragglers must hit their
  // declared fakes) and before the verification (late 418s belong to the
  // test that caused them); finally so a drain timeout can't leak handlers
  // or 418 records into the next test.
  await cleanup();
  try {
    await settleRequests();
  } finally {
    try {
      const activeToasts = toast.getToasts();
      for (const activeToast of activeToasts) {
        // A save can emit a toast while requests drain after unmount. Dismiss
        // each id to mark it dismissed in Sonner's module-level store too.
        toast.dismiss(activeToast.id);
      }
      if (activeToasts.length > 0) {
        // Drain Sonner's queued publications before the next test mounts a
        // subscriber or reuses an id.
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });
      }
    } finally {
      resetFakeApi();
      resetDeclaredResources();
      resetSharedViews();
      // A journey can end mid screen transition; its markers would hide the next app's content.
      delete document.documentElement.dataset.screenExit;
      delete document.documentElement.dataset.screenTransition;
      sessionStorage.clear();
      // The editor keeps local copies of drafts here, and the restore screen lists them all.
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('post-revision-')) {
          localStorage.removeItem(key);
        }
      }
      // Where the writer last left the editor's settings panel.
      localStorage.removeItem('ghost-editor-settings-open');
      // Each draft's remembered newsletter.
      localStorage.removeItem('ghost-editor-draft-newsletters');
      window.location.hash = '';
      try {
        await Promise.all([resetFakeFrameOrigins(), resetModuleRoutes()]);
      } finally {
        verifyNoUnhandledRequests();
      }
    }
  }
});
