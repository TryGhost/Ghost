import { describe, expect, it, onTestFinished } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  currentRoute,
  currentUserResponse,
  fakeAdminStats,
  fakeAnalyticsOverview,
  fakeAutomations,
  fakeFrameOrigin,
  fakePosts,
  fakePostsListScreen,
  fakeTags,
  fakeTinybirdPipe,
  fakeTinybirdToken,
  renderAdminApp,
  settingsResponse,
  siteResponse,
  staffRole,
  webAnalyticsBootOverrides,
  type RenderAdminAppOptions,
} from '@test-utils/acceptance';
import type { StaffRoleName } from '@tryghost/test-data';
import { adminFrameScreen } from './admin-frame.screen';
import { sidebarScreen } from './sidebar.screen';

/** admin7Design on, as the given staff role, with any further boot overrides. */
function framed({
  role,
  boot = {},
}: { role?: StaffRoleName; boot?: RenderAdminAppOptions['boot'] } = {}): RenderAdminAppOptions {
  const me = currentUserResponse();
  if (role) {
    me.users[0].roles = [staffRole({ name: role })];
  }
  return { labs: { admin7Design: true }, boot: { browseMe: { response: me }, ...boot } };
}

describe('Admin 7 frame top bar', () => {
  it('is left out, asking for no numbers, with admin7Design off', async () => {
    fakeTags([]);
    const memberCount = fakeAdminStats.memberCount();
    const mrr = fakeAdminStats.mrr();
    await renderAdminApp('/tags', { labs: { admin7Design: false } });

    // The docked sidebar keeps View site and search, which the frame takes over
    await expect.element(sidebarScreen.navLink('View site')).toBeVisible();
    await expect
      .element(sidebarScreen.shellNav().getByRole('button', { name: /Search site/ }))
      .toBeVisible();
    await expect.element(adminFrameScreen.topBar()).not.toBeInTheDocument();
    expect(memberCount.requests).toHaveLength(0);
    expect(mrr.requests).toHaveLength(0);
  });

  it('shows the current members and MRR, in the currency that brings in the most', async () => {
    fakeTags([]);
    fakeAdminStats.memberCount({
      totals: { free: 800, paid: 150, comped: 40, gift: 10 },
    });
    fakeAdminStats.mrr({
      totals: [
        { currency: 'eur', mrr: 5000 },
        { currency: 'usd', mrr: 93700 },
      ],
    });
    await renderAdminApp('/tags', framed());

    await expect.element(adminFrameScreen.stat('Members')).toMatchTextContent(/1,000/);
    await expect.element(adminFrameScreen.stat('MRR')).toMatchTextContent(/\$937/);
    // Totals without history still work as links, without an empty chart.
    adminFrameScreen.stat('Members').element().focus();
    await userEvent.tab();
    await expect.element(adminFrameScreen.stat('MRR')).toHaveFocus();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  });

  it('previews each 30-day trend separately on hover and keyboard focus', async () => {
    await page.viewport(1440, 900);
    onTestFinished(() => page.viewport(1280, 800));
    fakeTags([]);
    fakeTinybirdToken();
    fakeTinybirdPipe('api_active_visitors', [{ active_visitors: 1234 }]);
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - 29);
    const date = start.toISOString().slice(0, 10);
    const memberCount = fakeAdminStats.memberCount({
      stats: [
        { date, free: 123456 },
        { date: new Date().toISOString().slice(0, 10), free: 123457 },
      ],
      totals: { free: 123457, paid: 0, comped: 0, gift: 0 },
    });
    const mrr = fakeAdminStats.mrr({
      stats: [{ date, mrr: 12345600 }],
      totals: [{ currency: 'usd', mrr: 12345600 }],
    });
    await renderAdminApp('/tags', framed({ boot: webAnalyticsBootOverrides() }));

    await expect.element(adminFrameScreen.stat('Online')).toMatchTextContent(/1,234 Online/i);
    await expect.element(adminFrameScreen.stat('Members')).toMatchTextContent(/123,457/);
    await expect.element(adminFrameScreen.stat('MRR')).toMatchTextContent(/\$123,456/);
    for (const endpoint of [memberCount, mrr]) {
      expect(endpoint.requests).toHaveLength(1);
      expect(endpoint.lastRequest?.url).toContain(`date_from=${date}`);
    }

    const bar = adminFrameScreen.topBar();
    const search = bar.getByRole('button', { name: /Search/ }).element();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toHaveCount(0);
    for (const label of ['Members', 'MRR'] as const) {
      expect(adminFrameScreen.stat(label).element().querySelector('svg')).toBeNull();
    }
    for (const width of [1440, 1024, 820]) {
      await page.viewport(width, 900);
      expect(search.getBoundingClientRect().right).toBeLessThan(
        adminFrameScreen.stat('Online').element().getBoundingClientRect().left,
      );
      expect(bar.element().scrollWidth).toBeLessThanOrEqual(bar.element().clientWidth);
    }

    for (const label of ['Members', 'MRR'] as const) {
      const link = adminFrameScreen.stat(label);
      await link.hover();
      await expect.element(link).toHaveAccessibleDescription(new RegExp(`${label}.*30 days`, 'i'));
      await expect(tooltip).toHaveCount(1);
      const chart = tooltip.element().parentElement?.querySelector('svg') ?? null;
      await expect.element(chart).toBeVisible();
    }
    await userEvent.keyboard('{Escape}');
    await expect(tooltip).toHaveCount(0);

    adminFrameScreen.stat('Online').element().focus();
    await userEvent.tab();
    await expect.element(adminFrameScreen.stat('Members')).toHaveAccessibleDescription(/30 days/i);
    await userEvent.tab();
    await expect.element(adminFrameScreen.stat('MRR')).toHaveAccessibleDescription(/30 days/i);
    await userEvent.tab();
    await expect(tooltip).toHaveCount(0);
  });

  it('leaves MRR out, without asking for it, when paid members are off', async () => {
    fakeTags([]);
    fakeAdminStats.memberCount({ totals: { free: 5, paid: 0, comped: 0, gift: 0 } });
    const mrr = fakeAdminStats.mrr();
    await renderAdminApp(
      '/tags',
      framed({
        boot: {
          browseSettings: {
            response: settingsResponse({ settings: { paid_members_enabled: false } }),
          },
        },
      }),
    );

    await expect.element(adminFrameScreen.stat('Members')).toMatchTextContent(/5/);
    await expect.element(adminFrameScreen.stat('MRR')).not.toBeInTheDocument();
    expect(mrr.requests).toHaveLength(0);
  });

  it('shows the visitors online from Tinybird when web analytics is on', async () => {
    fakeTags([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    fakeTinybirdToken();
    fakeTinybirdPipe('api_active_visitors', [{ active_visitors: 12 }]);
    await renderAdminApp('/tags', framed({ boot: webAnalyticsBootOverrides() }));

    await expect.element(adminFrameScreen.stat('Online')).toMatchTextContent(/12 Online/i);
  });

  it('leaves Online out when web analytics is off', async () => {
    fakeTags([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/tags', framed());

    await expect.element(adminFrameScreen.stat('Members')).toBeVisible();
    await expect.element(adminFrameScreen.stat('Online')).not.toBeInTheDocument();
  });

  it('shows no numbers, and asks for none, to staff without admin access', async () => {
    fakeTags([]);
    const memberCount = fakeAdminStats.memberCount();
    const mrr = fakeAdminStats.mrr();
    await renderAdminApp('/tags', framed({ role: 'Editor' }));

    await expect.element(adminFrameScreen.place('Ghost')).toBeVisible();
    await expect.element(adminFrameScreen.stat('Members')).not.toBeInTheDocument();
    await expect.element(adminFrameScreen.stat('MRR')).not.toBeInTheDocument();
    expect(memberCount.requests).toHaveLength(0);
    expect(mrr.requests).toHaveLength(0);
  });

  it('switches between Ghost and View site with Option + 1 and Option + 2', async () => {
    const siteOrigin = new URL(String(siteResponse().site.url)).origin;
    await fakeFrameOrigin(siteOrigin, '<!doctype html>');
    fakeTags([]);
    fakeAnalyticsOverview();
    await renderAdminApp('/tags', framed());
    await expect.element(adminFrameScreen.place('Ghost')).toHaveAttribute('aria-current', 'page');

    await userEvent.keyboard('{Alt>}2{/Alt}');
    await expect.poll(currentRoute).toBe('/site');
    await expect
      .element(adminFrameScreen.place('View site'))
      .toHaveAttribute('aria-current', 'page');

    await userEvent.keyboard('{Alt>}1{/Alt}');
    // Home, which sends an admin on to Analytics
    await expect.poll(currentRoute).toBe('/analytics');
    await expect.element(adminFrameScreen.place('Ghost')).toHaveAttribute('aria-current', 'page');
  });

  it.each(['Editor', 'Super Editor', 'Author'] as const)(
    'takes %s from View site to the navigation and back',
    async (role) => {
      const siteOrigin = new URL(String(siteResponse().site.url)).origin;
      await fakeFrameOrigin(siteOrigin, '<!doctype html>');
      fakePostsListScreen();
      fakePosts([]);
      await renderAdminApp('/site', framed({ role }));
      await expect
        .element(adminFrameScreen.place('View site'))
        .toHaveAttribute('aria-current', 'page');
      await expect.element(sidebarScreen.userMenuTrigger()).not.toBeInTheDocument();

      await adminFrameScreen.place('Ghost').click();
      // Home, which sends them on to Posts
      await expect.poll(currentRoute).toBe('/posts');
      await expect.element(sidebarScreen.navLink('Posts')).toBeVisible();
      await expect.element(sidebarScreen.userMenuTrigger()).toBeVisible();

      await adminFrameScreen.place('View site').click();
      await expect.poll(currentRoute).toBe('/site');
    },
  );

  it('keeps its places out of reach while the frame is closed around a full-screen surface', async () => {
    fakeAutomations([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/automations/new', {
      ...framed(),
      labs: {
        admin7Design: true,
        automations: true,
      },
    });
    await expect.element(page.getByRole('button', { name: 'Add step', exact: true })).toBeVisible();

    await userEvent.keyboard('{Alt>}2{/Alt}');

    expect(currentRoute()).toBe('/automations/new');
    expect(adminFrameScreen.topBar().element().closest('[inert]')).not.toBeNull();
  });
});
