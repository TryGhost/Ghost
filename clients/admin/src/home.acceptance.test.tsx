import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';

import {
  allowUnhandledRequests,
  configResponse,
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakePosts,
  fakePostsListScreen,
  renderAdminApp,
  staffRole,
  type CapturedEndpointRequest,
  type EndpointCapture,
  type RenderAdminAppOptions,
} from '@test-utils/acceptance';
import type { StaffRoleName } from '@tryghost/test-data';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { onboardingScreen } from '@/onboarding/onboarding.screen';

function asRole(name: StaffRoleName): RenderAdminAppOptions {
  const me = currentUserResponse();
  me.users[0].roles = [staffRole({ name })];
  return { boot: { browseMe: { response: me } } };
}

function fakePreferenceEdits(): EndpointCapture {
  return fakeAdminEndpoint('PUT', /^\/users\/\w+\/\?include=roles/, ({ body }) => body);
}

function onboardingPreferencesOf(
  request: CapturedEndpointRequest | undefined,
): Record<string, unknown> | undefined {
  const body = request?.body as { users?: Array<{ accessibility?: string }> } | undefined;
  const accessibility = body?.users?.[0]?.accessibility;
  if (!accessibility) {
    return undefined;
  }
  return (JSON.parse(accessibility) as { onboarding?: Record<string, unknown> }).onboarding;
}

describe('Home route', () => {
  afterEach(async () => {
    await page.viewport(1280, 800);
  });

  it('sends admins to Analytics', async () => {
    // The analytics screens own their request graph; these specs assert only the dispatch.
    allowUnhandledRequests();
    await renderAdminApp('/', asRole('Administrator'));

    await expect.poll(currentRoute).toBe('/analytics');
  });

  it('sends contributors to Posts', async () => {
    fakePostsListScreen();
    fakePosts([]);
    await renderAdminApp('/', asRole('Contributor'));

    await expect.poll(currentRoute).toBe('/posts');
  });

  it.each(['Editor', 'Super Editor', 'Author'] as const)('sends %s to Site', async (role) => {
    await renderAdminApp('/', { ...asRole(role), labs: { admin7Design: false } });

    await expect.poll(currentRoute).toBe('/site');
  });

  it.each(['Editor', 'Super Editor', 'Author'] as const)(
    'sends %s to Posts with admin7Design on',
    async (role) => {
      fakePostsListScreen();
      fakePosts([]);
      await renderAdminApp('/', { ...asRole(role), labs: { admin7Design: true } });

      await expect.poll(currentRoute).toBe('/posts');
    },
  );

  it('waits for the Labs config before sending other staff roles home', async () => {
    fakePostsListScreen();
    fakePosts([]);
    let releaseConfig = () => {};
    const configReleased = new Promise<void>((resolve) => {
      releaseConfig = resolve;
    });
    await renderAdminApp('/', {
      labs: { admin7Design: true },
      boot: {
        ...asRole('Editor').boot,
        browseConfig: {
          response: async () => {
            await configReleased;
            return configResponse();
          },
        },
      },
    });

    // The navigation renders for the signed-in user before the config arrives
    try {
      await expect.element(sidebarScreen.navLink('Posts')).toBeVisible();
      expect(currentRoute()).toBe('/');
    } finally {
      releaseConfig();
    }
    await expect.poll(currentRoute).toBe('/posts');
  });

  it('keeps Site as their home on mobile, which has no frame, with admin7Design on', async () => {
    await page.viewport(390, 844);
    await renderAdminApp('/', { ...asRole('Editor'), labs: { admin7Design: true } });

    await expect.poll(currentRoute).toBe('/site');
  });

  it('starts the owner checklist and continues to onboarding on firstStart', async () => {
    const preferencesApi = fakePreferenceEdits();
    await renderAdminApp('/?firstStart=true');

    await expect.element(onboardingScreen.checklist()).toBeVisible();
    await expect.poll(currentRoute).toBe('/setup/onboarding?returnTo=/analytics');
    await expect
      .poll(() => onboardingPreferencesOf(preferencesApi.lastRequest))
      .toMatchObject({
        checklistState: 'started',
        completedSteps: [],
      });
    expect(typeof onboardingPreferencesOf(preferencesApi.lastRequest)?.startedAt).toBe('string');
  });

  it('continues admins to Analytics without starting the checklist on firstStart', async () => {
    allowUnhandledRequests();
    const preferencesApi = fakePreferenceEdits();
    await renderAdminApp('/?firstStart=true', asRole('Administrator'));

    await expect.poll(currentRoute).toBe('/analytics');
    // Unrelated preference writes (e.g. the what's-new init) may happen,
    // but none of them may start the checklist for a non-owner.
    const checklistStates = preferencesApi.requests.map(
      (request) => onboardingPreferencesOf(request)?.checklistState,
    );
    expect(checklistStates).not.toContain('started');
  });
});

describe('Dashboard route', () => {
  it('redirects to Analytics', async () => {
    // The analytics screens own their request graph; this spec asserts only the redirect.
    allowUnhandledRequests();
    await renderAdminApp('/dashboard');

    await expect.poll(currentRoute).toBe('/analytics');
  });
});
