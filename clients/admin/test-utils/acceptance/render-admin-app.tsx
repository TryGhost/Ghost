import type { QueryClient } from '@tanstack/react-query';
import { render } from 'vitest-browser-react';

import '@/index.css';
import { AdminAppRoot } from '@/app-root';
import { captureDeliveredSecureKey } from '@/settings/api';

import {
  composeConfigBootOverrides,
  composeLabsBootOverrides,
  installBootOverrides,
  type BootOverrides,
} from './boot';
import { createFrameworkProps } from './framework-props';

export interface RenderAdminAppOptions {
  /**
   * Labs flags for this test; compiles to lockstep settings + config boot
   * overrides (the admin client reads labs from both). Merges into any
   * `boot` override for those entries; flags named here win.
   */
  labs?: Record<string, boolean>;
  /**
   * Boot-table overrides keyed by entry name (see boot.ts); `labs` flags
   * merge into `browseConfig`/`browseSettings` override responses.
   */
  boot?: BootOverrides;
  /**
   * Extra `/config/` fields, e.g. `security` from `servePreviewRenderer()`.
   * Merges into any `browseConfig` override; fields named here win.
   */
  config?: Record<string, unknown>;
  /**
   * The editor's autosave debounce in milliseconds, for a spec that must keep
   * autosave out of the way or run it fast; defaults to the editor's 3s.
   */
  autosaveDebounceMs?: number;
  /**
   * Router location state for the first entry, as a navigation from another
   * screen would leave it.
   */
  locationState?: unknown;
}

/**
 * The app's current hash route (e.g. "/members?filter=..."), for URL
 * assertions: `await expect.poll(currentRoute).toBe("/members")`.
 */
export function currentRoute(): string {
  return window.location.hash.replace(/^#/, '');
}

/**
 * Boots the real admin app (the same provider stack as src/main.tsx) at the
 * given hash route, e.g. "/tags" or "/members?filter=label:VIP". Resolves
 * with the render and the `queryClient` it booted.
 */
export async function renderAdminApp(
  route: string = '/',
  { labs, boot, config, autosaveDebounceMs, locationState }: RenderAdminAppOptions = {},
): Promise<Awaited<ReturnType<typeof render>> & { queryClient: QueryClient }> {
  let overrides: BootOverrides = labs ? composeLabsBootOverrides(labs, boot) : { ...boot };
  if (config) {
    overrides = composeConfigBootOverrides(config, overrides);
  }
  if (autosaveDebounceMs !== undefined) {
    overrides = composeConfigBootOverrides(
      { editorAutosaveDebounceMs: autosaveDebounceMs },
      overrides,
    );
  }

  if (Object.keys(overrides).length > 0) {
    installBootOverrides(overrides);
  }

  // Mirror the production host page (index.html): the react-admin body
  // class, the #admin-alerts row and the #root mount point drive the shell's
  // grid layout — without them the body grows with content and virtualized
  // lists never scroll.
  document.body.classList.add('react-admin');
  if (!document.getElementById('admin-alerts')) {
    const alertsElement = document.createElement('div');
    alertsElement.id = 'admin-alerts';
    document.body.prepend(alertsElement);
  }
  let rootElement = document.getElementById('root');
  if (!rootElement) {
    rootElement = document.createElement('div');
    rootElement.id = 'root';
    document.body.appendChild(rootElement);
  }

  // The framework RouterProvider is hash-based; set the initial route
  // before the router is created.
  window.location.hash = `#${route}`;
  // A same-route hash assignment keeps the previous test's entry and its state.
  window.history.replaceState(
    locationState === undefined ? null : { usr: locationState, key: 'initial', idx: 0 },
    '',
  );

  // As src/main.tsx does at startup, once the route is in the address.
  captureDeliveredSecureKey();

  const framework = createFrameworkProps();

  const rendered = await render(<AdminAppRoot framework={framework} />, { container: rootElement });
  return Object.assign(rendered, { queryClient: framework.queryClient });
}
