import { describe, expect, it } from 'vitest';

import {
  fakeEndpoint,
  fakePrivateSiteGrant,
  privateSiteBoot,
  renderAdminApp,
  settingsResponse,
  settleRequests,
  siteResponse,
} from '@test-utils/acceptance';

const PRIVATE_LOGIN_URL = `${String(siteResponse().site.url)}private/`;

describe('Private site login', () => {
  it('signs into a private site frontend once on load', async () => {
    const privateLogin = fakeEndpoint('POST', PRIVATE_LOGIN_URL, {});
    // View site opens the site with a grant
    fakePrivateSiteGrant('grant-1');

    await renderAdminApp('/site', {
      boot: {
        browseSettings: {
          response: settingsResponse({ settings: { is_private: true, password: 'open sesame' } }),
        },
      },
    });

    await expect.poll(() => privateLogin.requests).toHaveLength(1);
    await settleRequests();
    expect(privateLogin.requests).toHaveLength(1);
    expect(privateLogin.lastRequest?.url).toBe(`${PRIVATE_LOGIN_URL}?r=%2F`);
    expect(privateLogin.lastRequest?.body).toEqual({ password: 'open sesame' });
  });

  it('leaves a public site frontend alone', async () => {
    const privateLogin = fakeEndpoint('POST', PRIVATE_LOGIN_URL, {});

    await renderAdminApp('/site');

    await settleRequests();
    expect(privateLogin.requests).toHaveLength(0);
  });

  describe('with the isolatedPreviews flag', () => {
    it('leaves the site frontend alone when Ghost gives grants', async () => {
      const privateLogin = fakeEndpoint('POST', PRIVATE_LOGIN_URL, {});
      const grants = fakePrivateSiteGrant('grant-1');

      await renderAdminApp('/site', {
        labs: { isolatedPreviews: true },
        boot: privateSiteBoot(),
      });

      await expect.poll(() => grants.requests.length).toBeGreaterThan(0);
      await settleRequests();
      expect(privateLogin.requests).toHaveLength(0);
    });

    it('signs into the site frontend when Ghost gives no grants', async () => {
      const privateLogin = fakeEndpoint('POST', PRIVATE_LOGIN_URL, {});
      fakePrivateSiteGrant(null);

      await renderAdminApp('/site', {
        labs: { isolatedPreviews: true },
        boot: privateSiteBoot(),
      });

      await expect.poll(() => privateLogin.requests).toHaveLength(1);
      expect(privateLogin.lastRequest?.body).toEqual({ password: 'fake-123' });
    });
  });
});
