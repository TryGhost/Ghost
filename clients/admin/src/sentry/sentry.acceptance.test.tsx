import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type EndpointCapture,
  closeSentry,
  envelopeItems,
  failModuleLoads,
  fakeAdminEndpoint,
  fakeMembers,
  fakeSentryIngest,
  fakeSettingsScreens,
  fakeTags,
  fakeTiers,
  member,
  renderAdminApp,
  sentryBoot,
  sentryEvents,
  settleRequests,
} from '@test-utils/acceptance';
import { reloadAdmin } from '@/auth/reload';
import { sidebarScreen } from '@/layout/sidebar.screen';

vi.mock('@/auth/reload', () => ({ reloadAdmin: vi.fn() }));

function handledErrorEvents(ingest: EndpointCapture): Sentry.Event[] {
  return sentryEvents(ingest).filter(({ tags }) => tags?.source === 'useHandleError');
}

describe('Sentry', () => {
  afterEach(closeSentry);

  it('stays off when the site has no DSN', async () => {
    fakeTags([]);

    await renderAdminApp('/tags');
    await settleRequests();

    expect(Sentry.getClient()).toBeUndefined();
  });

  it('reports to the site DSN with the release, role and route', async () => {
    fakeTags([]);
    const ingest = fakeSentryIngest();

    await renderAdminApp('/tags', { boot: sentryBoot() });

    await expect
      .poll(() => envelopeItems(ingest).some(({ type }) => type === 'session'))
      .toBe(true);
    expect(ingest.lastRequest?.url).toContain('sentry_key=public');
    const session = envelopeItems(ingest).find(({ type }) => type === 'session');
    expect(session?.payload.attrs).toMatchObject({ release: 'ghost@x.x', environment: 'testing' });

    await settleRequests();
    Sentry.captureMessage('Acceptance probe');

    await expect
      .poll(() => envelopeItems(ingest).find(({ type }) => type === 'event')?.payload)
      .toMatchObject({
        message: 'Acceptance probe',
        environment: 'testing',
        release: 'ghost@6.52.1',
        user: { role: 'Owner' },
        tags: { route: '/tags', shown_to_user: false },
      });
  });

  it('never reports a Stripe secure key delivered in the address', async () => {
    fakeSettingsScreens();
    fakeTiers([]);
    fakeAdminEndpoint('PUT', '/settings/', {}, { status: 400 });
    const ingest = fakeSentryIngest();
    const key = 'SECUREKEYMARKER0123456789';

    await renderAdminApp(`/settings/stripe-connect?secure_key=${key}`, {
      labs: { oauthBridge: true },
      boot: sentryBoot(),
    });
    await expect
      .poll(() => envelopeItems(ingest).some(({ type }) => type === 'session'))
      .toBe(true);
    await settleRequests();
    Sentry.captureMessage('Acceptance probe');

    await expect.poll(() => envelopeItems(ingest).some(({ type }) => type === 'event')).toBe(true);
    expect(ingest.requests.some(({ body }) => String(body).includes(key))).toBe(false);
  });

  it('reports an automatic reload after code failed to load as a warning of its own', async () => {
    await failModuleLoads('/src/posts/list/pages-route.tsx');
    fakeTags([]);
    const ingest = fakeSentryIngest();
    await renderAdminApp('/tags', { boot: sentryBoot() });
    await expect
      .poll(() => envelopeItems(ingest).some(({ type }) => type === 'session'))
      .toBe(true);

    await sidebarScreen.navLink('Pages').click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/pages']]);
    await expect
      .poll(() =>
        envelopeItems(ingest)
          .filter(({ type }) => type === 'event')
          .map(({ payload }) => payload as Sentry.Event)
          .map(({ level, fingerprint, tags }) => ({
            level,
            fingerprint,
            chunkLoad: tags?.chunk_load,
          })),
      )
      .toEqual([
        {
          level: 'warning',
          fingerprint: ['{{ default }}', 'chunk-load-reload'],
          chunkLoad: 'reloaded',
        },
      ]);
  });

  it('reports handled errors the user was not shown', async () => {
    fakeMembers([member({ name: 'First Member' })]);
    // The newsletters schema rejects this response
    fakeAdminEndpoint('GET', /^\/newsletters\//, { newsletters: [{}] });
    const offersApi = fakeAdminEndpoint(
      'GET',
      /^\/offers\//,
      { errors: [{ message: 'Offers could not be loaded.' }] },
      { status: 400 },
    );
    const ingest = fakeSentryIngest();

    await renderAdminApp('/members', { boot: sentryBoot() });

    await expect
      .poll(() => handledErrorEvents(ingest)[0])
      .toMatchObject({
        exception: { values: [{ type: 'ZodError' }] },
        tags: { source: 'useHandleError', shown_to_user: false },
      });
    await expect.poll(() => offersApi.requests.length).toBeGreaterThan(0);
    await settleRequests();
    await Sentry.flush();
    expect(handledErrorEvents(ingest).filter(({ tags }) => tags?.api_url)).toEqual([]);
  });
});
