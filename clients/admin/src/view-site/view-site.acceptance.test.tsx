import { describe, expect, it, onTestFinished } from 'vitest';
import {
  fakeEndpoint,
  fakeFrameOrigin,
  fakePrivateSiteGrant,
  privateSiteBoot,
  renderAdminApp,
  settleRequests,
  siteResponse,
} from '@test-utils/acceptance';
import { viewSiteScreen } from './view-site.screen';

const SITE_URL = String(siteResponse().site.url);
const SITE_ORIGIN = new URL(SITE_URL).origin;

// Reports each page the frame loads; a cross-origin frame's location is unreadable.
const siteStandIn = `<!doctype html><script>
  parent.postMessage({ siteFrameLoaded: location.href }, '*');
</script>`;

function loadedSitePages(): string[] {
  const pages: string[] = [];
  const listener = (event: MessageEvent<{ siteFrameLoaded?: string } | null>) => {
    if (event.origin === SITE_ORIGIN && event.data?.siteFrameLoaded) {
      pages.push(event.data.siteFrameLoaded);
    }
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return pages;
}

describe('View site', () => {
  it('shows the site homepage without the admin toolbar', async () => {
    await fakeFrameOrigin(SITE_ORIGIN, siteStandIn);
    const pages = loadedSitePages();
    await renderAdminApp('/site');

    await expect.poll(() => pages.length).toBe(1);
    const loaded = new URL(pages[0]);
    expect(loaded.origin + loaded.pathname).toBe(SITE_URL);
    expect(loaded.searchParams.get('admin')).toBe('1');
    expect(loaded.searchParams.get('admin_toolbar')).toBe('0');
    expect(loaded.searchParams.get('v')).toMatch(/^\d+$/);
  });

  it('returns to the homepage when View site is clicked again', async () => {
    await fakeFrameOrigin(SITE_ORIGIN, siteStandIn);
    const pages = loadedSitePages();
    await renderAdminApp('/site');
    await expect.poll(() => pages.length).toBe(1);

    const frame = viewSiteScreen.frame().element() as HTMLIFrameElement;
    frame.contentWindow?.location.replace(`${SITE_ORIGIN}/about/`);
    await expect.poll(() => pages.at(-1)).toBe(`${SITE_ORIGIN}/about/`);

    await viewSiteScreen.navLink().click();

    await expect.poll(() => pages.length).toBe(3);
    expect(new URL(pages[2]).pathname).toBe('/');
  });

  describe('on a private site', () => {
    it('opens the homepage through /private/ with a grant', async () => {
      await fakeFrameOrigin(SITE_ORIGIN, siteStandIn);
      const grants = fakePrivateSiteGrant('grant-1');
      const pages = loadedSitePages();
      await renderAdminApp('/site', { labs: { isolatedPreviews: true }, boot: privateSiteBoot() });

      await expect.poll(() => pages.length).toBe(1);
      const loaded = new URL(pages[0]);
      expect(loaded.origin + loaded.pathname).toBe(`${SITE_URL}private/`);
      expect(loaded.searchParams.get('grant')).toBe('grant-1');
      expect(loaded.searchParams.get('r')).toMatch(/^\/\?v=\d+&admin=1&admin_toolbar=0$/);
      expect(grants.requests.length).toBeGreaterThan(0);
    });

    it('opens the homepage at its own address, without signing in, when the grant request fails', async () => {
      await fakeFrameOrigin(SITE_ORIGIN, siteStandIn);
      const grants = fakePrivateSiteGrant(null);
      const signIn = fakeEndpoint('POST', `${SITE_URL}private/`, {});
      const pages = loadedSitePages();
      await renderAdminApp('/site', { labs: { isolatedPreviews: true }, boot: privateSiteBoot() });

      await expect.poll(() => pages.length).toBe(1);
      const loaded = new URL(pages[0]);
      expect(loaded.origin + loaded.pathname).toBe(SITE_URL);
      expect(loaded.searchParams.get('admin')).toBe('1');
      expect(loaded.searchParams.has('grant')).toBe(false);
      expect(grants.requests.length).toBeGreaterThan(0);
      await settleRequests();
      expect(signIn.requests).toHaveLength(0);
    });

    it('opens the homepage at its own address without the isolatedPreviews flag', async () => {
      await fakeFrameOrigin(SITE_ORIGIN, siteStandIn);
      const grants = fakePrivateSiteGrant('grant-1');
      const signIn = fakeEndpoint('POST', `${SITE_URL}private/`, {});
      const pages = loadedSitePages();
      await renderAdminApp('/site', { labs: { isolatedPreviews: false }, boot: privateSiteBoot() });

      await expect.poll(() => pages.length).toBe(1);
      const loaded = new URL(pages[0]);
      expect(loaded.origin + loaded.pathname).toBe(SITE_URL);
      expect(loaded.searchParams.get('admin')).toBe('1');
      await expect.poll(() => signIn.requests).toHaveLength(1);
      await settleRequests();
      expect(grants.requests).toHaveLength(0);
    });
  });
});
