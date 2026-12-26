import { describe, expect, it, onTestFinished } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';

import {
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeFrameOrigin,
  fakeSettingsScreens,
  fakeSitePreview,
  holdFrameLoads,
  renderAdminApp,
  servePreviewRenderer,
  siteResponse,
  staffRole,
  type RenderAdminAppOptions,
} from '@test-utils/acceptance';
import type { StaffRoleName } from '@tryghost/test-data';
import { adminFrameScreen } from '@/layout/admin-frame.screen';

const SITE_URL = String(siteResponse().site.url);
const SITE_ORIGIN = new URL(SITE_URL).origin;

/** View site and the design settings the Customize panel loads. */
async function fakeSiteWorld() {
  await fakeFrameOrigin(SITE_ORIGIN, '<!doctype html>');
  fakeSettingsScreens();
  const themeSettings = fakeAdminEndpoint('GET', '/custom_theme_settings/', {
    custom_theme_settings: [],
  });
  fakeAdminEndpoint('GET', /^\/posts\/.+limit=1/, { posts: [] });
  fakeSitePreview(SITE_URL, '<html><head><style></style></head><body>preview</body></html>');
  // The top bar shows the site's numbers where Customize isn't offered
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  return { themeSettings };
}

function customizeFlags({
  customize,
  role,
}: {
  customize: boolean;
  role?: StaffRoleName;
}): RenderAdminAppOptions {
  const me = currentUserResponse();
  if (role) {
    me.users[0].roles = [staffRole({ name: role })];
  }
  return {
    labs: { admin7Design: true, admin7CustomizeFromViewSite: customize },
    boot: { browseMe: { response: me } },
  };
}

const customizeLink = () => adminFrameScreen.topBar().getByRole('link', { name: 'Customize' });
const designPanel = () => page.getByRole('complementary', { name: 'Design' });

describe('Customize from View site', () => {
  it('opens the design settings over the site', async () => {
    await fakeSiteWorld();
    await renderAdminApp('/site', customizeFlags({ customize: true }));

    await customizeLink().click();

    await expect.poll(currentRoute).toBe('/site?customize');
    await expect.element(designPanel()).toBeVisible();
    await expect.element(customizeLink()).toHaveAttribute('aria-pressed', 'true');
  });

  it('restores the selected design tab from the URL', async () => {
    await fakeSiteWorld();
    fakeAdminEndpoint('GET', '/custom_theme_settings/', {
      custom_theme_settings: [
        {
          id: 'title',
          key: 'title',
          type: 'text',
          default: '',
          value: '',
        },
      ],
    });
    await renderAdminApp('/site?customize', customizeFlags({ customize: true }));
    await designPanel().getByRole('tab', { name: 'Theme' }).click();
    await expect.poll(currentRoute).toBe('/site?customize=&tab=theme');

    const route = currentRoute();
    await cleanup();
    await renderAdminApp(route, customizeFlags({ customize: true }));
    await expect
      .element(designPanel().getByRole('tab', { name: 'Theme' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the browsed post mounted when switching customizer tabs', async () => {
    await fakeSiteWorld();
    await fakeFrameOrigin(
      SITE_ORIGIN,
      `<!doctype html><script>
      parent.postMessage({ siteFrameLoaded: location.href }, '*');
    </script>`,
    );
    fakeAdminEndpoint('GET', '/custom_theme_settings/', {
      custom_theme_settings: [{ id: 'title', key: 'title', type: 'text', default: '', value: '' }],
    });
    const pages: string[] = [];
    const listener = (event: MessageEvent<{ siteFrameLoaded?: string } | null>) => {
      if (event.origin === SITE_ORIGIN && event.data?.siteFrameLoaded) {
        pages.push(event.data.siteFrameLoaded);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    await renderAdminApp('/site', customizeFlags({ customize: true }));
    await expect.poll(() => pages.length).toBe(1);
    const frame = page.getByTitle('Site preview').element() as HTMLIFrameElement;
    frame.contentWindow?.location.replace(`${SITE_ORIGIN}/a-post/`);
    await expect.poll(() => pages.at(-1)).toBe(`${SITE_ORIGIN}/a-post/`);

    await customizeLink().click();
    await designPanel().getByRole('tab', { name: 'Theme' }).click();
    await expect.poll(currentRoute).toBe('/site?customize=&tab=theme');
    expect(page.getByTitle('Site preview').element()).toBe(frame);
    await designPanel().getByRole('tab', { name: 'Brand' }).click();
    await expect.poll(currentRoute).toBe('/site?customize=&tab=brand');
    expect(page.getByTitle('Site preview').element()).toBe(frame);
    await designPanel().getByRole('button', { name: 'Close' }).click();
    await expect.poll(currentRoute).toBe('/site');
    expect(page.getByTitle('Site preview').element()).toBe(frame);
    expect(pages).toHaveLength(2);
  });

  it('is left out, loading nothing, without admin7CustomizeFromViewSite', async () => {
    const { themeSettings } = await fakeSiteWorld();
    await renderAdminApp('/site?customize', customizeFlags({ customize: false }));

    await expect.element(adminFrameScreen.stat('Members')).toBeVisible();
    await expect.element(customizeLink()).not.toBeInTheDocument();
    await expect.element(designPanel()).not.toBeInTheDocument();
    expect(themeSettings.requests).toHaveLength(0);
  });

  it('is left out for staff who cannot edit the design', async () => {
    const { themeSettings } = await fakeSiteWorld();
    await renderAdminApp('/site?customize', customizeFlags({ customize: true, role: 'Editor' }));

    await expect.element(adminFrameScreen.place('View site')).toBeVisible();
    await expect.element(customizeLink()).not.toBeInTheDocument();
    await expect.element(designPanel()).not.toBeInTheDocument();
    expect(themeSettings.requests).toHaveLength(0);
  });

  describe('with isolated previews', () => {
    const flags = async (): Promise<RenderAdminAppOptions> => {
      const options = customizeFlags({ customize: true });
      return {
        ...options,
        labs: { ...options.labs, isolatedPreviews: true },
        config: await servePreviewRenderer(),
      };
    };
    const previewFrames = () =>
      Array.from(
        document.querySelectorAll<HTMLIFrameElement>('[data-testid="theme-preview"] iframe'),
      );
    // Out of sight until the first change, so the one shown is the one on top of the other
    const shownFrame = () =>
      previewFrames().find((frame) => getComputedStyle(frame).opacity === '1');
    const shownPage = () => shownFrame()?.dataset.pageUrl;
    // The preview's page follows one of its own links as soon as it has loaded. The theme's own
    // script cancels the link's click, as one that handles a link itself would.
    const following = (href: string) =>
      `<!doctype html><html><body><a id="link" href="${href}">Link</a><script>
        document.getElementById('link').addEventListener('click', function (event) { event.preventDefault(); });
        addEventListener('load', function () { document.getElementById('link').click(); });
      </script></body></html>`;

    it('takes no focus while out of sight, before the first change', async () => {
      await fakeSiteWorld();
      await renderAdminApp('/site?customize', await flags());
      await expect.poll(() => previewFrames().some((frame) => frame.src)).toBe(true);

      // The preview comes just ahead of the panel's first button
      designPanel().getByRole('button', { name: 'Close' }).element().focus();
      await userEvent.tab({ shift: true });

      expect(document.activeElement).not.toBeNull();
      expect(previewFrames()).not.toContain(document.activeElement);
    });

    it("follows the site's links in the preview, even one whose click the theme cancels", async () => {
      await fakeSiteWorld();
      fakeSitePreview(SITE_URL, following('/about/'));
      const about = fakeSitePreview(`${SITE_URL}about/`, '<!doctype html><p>About</p>');
      await renderAdminApp('/site?customize', await flags());

      await expect.poll(() => about.requests.length).toBe(1);
      await expect.poll(shownPage).toBe(`${SITE_URL}about/`);
    });

    it('stays on the page it shows when a link fails to load, without loading it again', async () => {
      await fakeSiteWorld();
      const home = fakeSitePreview(SITE_URL, following('/broken/'));
      const broken = fakeSitePreview(`${SITE_URL}broken/`, '', { fails: true });
      await renderAdminApp('/site?customize', await flags());

      await expect.poll(() => broken.requests.length).toBe(1);
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });
      expect(home.requests).toHaveLength(1);
      expect(shownPage()).toBe(SITE_URL);
    });

    it('ends on the page it showed when a link fails while another page is still loading', async () => {
      await fakeSiteWorld();
      // Holds up loading the page it's in
      await fakeFrameOrigin('https://slow.example', '<!doctype html>');
      const releaseNext = await holdFrameLoads('https://slow.example');
      // Follows the broken link when the test asks
      const home = fakeSitePreview(
        SITE_URL,
        `<!doctype html><html><body><a id="next" href="/next/">Next</a><a id="broken" href="/broken/">Broken</a>
        <script>addEventListener('load', function () {
          document.getElementById('next').click();
        });
        addEventListener('message', function (event) {
          if (event.data === 'follow broken') { document.getElementById('broken').click(); }
        });</script></body></html>`,
      );
      fakeSitePreview(
        `${SITE_URL}next/`,
        '<!doctype html><p>Next</p><iframe src="https://slow.example/"></iframe>',
      );
      const broken = fakeSitePreview(`${SITE_URL}broken/`, '', { fails: true });
      await renderAdminApp('/site?customize', await flags());
      // The panel can take a while to appear when this is the first spec to run
      await expect.element(designPanel(), { timeout: 15000 }).toBeVisible();
      await expect.poll(() => home.requests.length).toBe(1);
      // Home again, without its links
      const homeAgain = fakeSitePreview(SITE_URL, '<!doctype html><p>Home</p>');
      await expect.poll(shownPage).toBe(SITE_URL);
      const firstHome = shownFrame();
      // Next is loading out of sight
      await expect
        .poll(() => previewFrames().some((frame) => frame.dataset.pageUrl === `${SITE_URL}next/`))
        .toBe(true);
      firstHome!.contentWindow!.postMessage('follow broken', '*');

      await expect.poll(() => broken.requests.length).toBe(1);
      // Next was still loading, so home is fetched again, and shows after it in a new frame
      await expect.poll(() => homeAgain.requests.length).toBe(1);
      await releaseNext();
      await expect
        .poll(() => (shownFrame() === firstHome ? null : shownPage()), { timeout: 8000 })
        .toBe(SITE_URL);
    });
  });
});
