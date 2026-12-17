import { page } from 'vitest/browser';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
  TINYBIRD_SITE_UUID,
  currentRoute,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeAnalyticsOverview,
  fakeNewsletters,
  fakePosts,
  fakeSnippets,
  fakeTiers,
  fakeTinybirdPipe,
  fakeTinybirdToken,
  newsletter,
  post,
  renderAdminApp,
  settingsResponse,
  webAnalyticsBootOverrides,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { deferred } from '@/utils/deferred';
import { analyticsScreen } from './analytics.screen';

const LATEST_POST_ID = '64d623b64676110001e897d1';

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

function localDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The world every stats view reads: growth history and the latest-post lookup
 * from the Admin API, visitor KPIs and the header's active-visitors probe
 * from Tinybird. View-specific endpoints are declared per test.
 */
function seedAnalyticsWorld() {
  fakeAdminStats.memberCount({
    stats: [
      { date: daysAgo(2), free: 100, paid: 40, comped: 5, paid_subscribed: 2 },
      { date: daysAgo(1), free: 120, paid: 50, comped: 5, paid_subscribed: 3, paid_canceled: 1 },
    ],
    totals: { free: 120, paid: 50, comped: 5, gift: 0 },
  });
  fakeAdminStats.mrr({
    stats: [
      { date: daysAgo(2), mrr: 40000 },
      { date: daysAgo(1), mrr: 50000 },
    ],
    totals: [{ currency: 'usd', mrr: 50000 }],
  });
  fakeAdminStats.subscriptions();
  const postsApi = fakePosts([
    post({
      id: LATEST_POST_ID,
      title: 'Attack of the Clones',
      status: 'published',
      published_at: `${daysAgo(3)}T10:00:00.000Z`,
      url: 'https://example.com/attack-of-the-clones/',
      email: { email_count: 1000, opened_count: 400, status: 'submitted' },
      count: { clicks: 50, positive_feedback: 0, negative_feedback: 0 },
    }),
  ]);
  fakeAdminStats.post(LATEST_POST_ID, {
    recipient_count: 1000,
    opened_count: 400,
    free_members: 10,
    paid_members: 2,
    visitors: 300,
  });
  fakeTinybirdToken();
  fakeTinybirdPipe('api_active_visitors', [{ active_visitors: 12 }]);
  return {
    postsApi,
    kpisApi: fakeTinybirdPipe('api_kpis', [
      { date: daysAgo(2), visits: 100 },
      { date: daysAgo(1), visits: 150 },
    ]),
  };
}

function seedTopPostsViews() {
  return fakeAdminStats.topPostViews([
    {
      post_id: LATEST_POST_ID,
      title: 'A Popular Post',
      published_at: `${daysAgo(5)}T10:00:00.000Z`,
      authors: 'Ann Author',
      views: 240,
      free_members: 12,
      sent_count: 1000,
      opened_count: 400,
    },
  ]);
}

/**
 * The stats views' world with web analytics on but nothing recorded yet: a
 * site with no members, no MRR, no posts and no visits — the empty states.
 */
function seedEmptyAnalyticsWorld() {
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  fakeAdminStats.subscriptions();
  fakeAdminStats.topPostViews();
  fakePosts([]);
  fakeTinybirdToken();
  fakeTinybirdPipe('api_active_visitors', []);
  fakeTinybirdPipe('api_kpis', []);
}

/** The web traffic view's own cards, all empty. */
function seedEmptyWebTraffic() {
  fakeAdminStats.topContent([]);
  fakeTinybirdPipe('api_top_sources', []);
  fakeTinybirdPipe('api_top_locations', []);
}

/**
 * A member-count history of zero rows, the shape the server serves for a
 * site with no members — a fully empty history would collapse the growth
 * view into its no-stats state instead of rendering the empty cards.
 */
function seedZeroMemberHistory() {
  fakeAdminStats.memberCount({
    stats: [{ date: daysAgo(1), free: 0, paid: 0, comped: 0 }],
    totals: { free: 0, paid: 0, comped: 0, gift: 0 },
  });
}

describe('Analytics overview', () => {
  it('renders zero KPIs when growth history is empty', async () => {
    fakeAnalyticsOverview();
    await renderAdminApp('/analytics');

    await expect.element(analyticsScreen.membersValue()).toMatchTextContent(/^0$/);
    await expect.element(analyticsScreen.mrrValue()).toMatchTextContent(/^\$0$/);
  });

  it.each([
    [320, true],
    [390, true],
    [820, true],
    [390, false],
    [1440, true],
    [1440, false],
  ] as const)(
    'keeps Top posts spacing consistent at %spx (mobile flag: %s)',
    async (width, mobile) => {
      await page.viewport(width, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedAnalyticsWorld();
      seedTopPostsViews();
      await renderAdminApp('/analytics', {
        labs: { admin7Mobile: mobile, admin7Design: false },
        boot: webAnalyticsBootOverrides(),
      });
      const card = analyticsScreen.topPostsCard();
      await expect.element(card).toMatchTextContent('A Popular Post');
      const action = card.getByRole('button', { name: /^A Popular Post/ }).element();
      const row = action.closest('.group')!;
      const header = card.element().firstElementChild!;
      const metric = card
        .getByRole('link', { name: 'Web traffic', exact: true })
        .element()
        .querySelector('[id$="-web-value"]')!;
      const compact = mobile && width < 640;
      expect(getComputedStyle(header).paddingLeft).toBe(compact ? '16px' : '24px');
      expect(getComputedStyle(row).paddingTop).toBe(compact ? '8px' : '16px');
      expect(getComputedStyle(row).paddingBottom).toBe(compact ? '0px' : '16px');
      expect(getComputedStyle(metric).paddingRight).toBe(compact ? '0px' : '8px');
      if (compact) {
        expect(
          Math.abs(metric.getBoundingClientRect().right - row.getBoundingClientRect().right),
        ).toBeLessThan(1);
        expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
      }
    },
  );

  it.each([false, true])(
    'renders the seeded KPIs and top posts with admin7Design %s',
    async (admin7Design) => {
      const { postsApi } = seedAnalyticsWorld();
      seedTopPostsViews();
      await renderAdminApp('/analytics', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      // Headline KPIs: visitors summed from the Tinybird rows, members from
      // the member-count totals, MRR from the mrr history.
      await expect.element(analyticsScreen.uniqueVisitorsValue()).toMatchTextContent('250');
      await expect.element(analyticsScreen.membersValue()).toMatchTextContent('175');
      await expect.element(analyticsScreen.mrrValue()).toMatchTextContent('$500');

      // Chart region inside the visitors KPI card.
      await expect
        .poll(() => analyticsScreen.uniqueVisitorsCard().element().querySelector('svg'))
        .not.toBeNull();

      await expect.element(analyticsScreen.latestPost()).toMatchTextContent('Attack of the Clones');
      await expect(postsApi).toHaveSentFilter('status:[published,sent]');
      expect(postsApi.lastRequest).toMatchObject({ order: 'published_at DESC', limit: 1 });
      await expect.element(analyticsScreen.topPostsCard()).toMatchTextContent('A Popular Post');
      await expect(
        analyticsScreen.topPostsCard().getByRole('button', { name: /^A Popular Post/ }),
      ).toHaveCount(1);
      for (const [name, tab] of [
        ['Web traffic', 'web'],
        ['Newsletter performance', 'newsletter'],
        ['New members', 'growth'],
      ]) {
        await expect
          .element(analyticsScreen.topPostsCard().getByRole('link', { name }))
          .toHaveAttribute('href', `#/posts/analytics/${LATEST_POST_ID}/${tab}`);
      }

      // The header's active-visitors probe (Tinybird) resolved.
      if (!admin7Design) {
        await expect.element(analyticsScreen.activeVisitors()).toMatchTextContent('12 online');
      }
    },
  );

  it.each([false, true])(
    'updates visitors and top posts for the selected period with admin7Design %s',
    async (admin7Design) => {
      const { kpisApi } = seedAnalyticsWorld();
      const topPostsApi = seedTopPostsViews();
      await renderAdminApp('/analytics', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      await expect.element(analyticsScreen.uniqueVisitorsValue()).toMatchTextContent('250');
      const initialDateFrom = kpisApi.lastRequest?.params.get('date_from');
      expect(initialDateFrom).toBeTruthy();
      expect(kpisApi.lastRequest?.params.get('site_uuid')).toBe(TINYBIRD_SITE_UUID);

      await analyticsScreen.dateRangeSelect().click();
      await analyticsScreen.rangeOption('Last 7 days').click();

      await expect.element(analyticsScreen.dateRangeSelect()).toMatchTextContent('Last 7 days');
      await expect
        .poll(() => kpisApi.lastRequest?.params.get('date_from'))
        .not.toBe(initialDateFrom);
      const newDateFrom = kpisApi.lastRequest?.params.get('date_from');
      expect(newDateFrom).toBeTruthy();
      await expect
        .poll(() => {
          const request = topPostsApi.lastRequest;
          return request && new URL(request.url).searchParams.get('date_from');
        })
        .toBe(newDateFrom);
    },
  );

  it('keeps both guides available on the empty Admin 7 overview', async () => {
    seedEmptyAnalyticsWorld();
    await renderAdminApp('/analytics', {
      labs: { admin7Design: true },
      boot: webAnalyticsBootOverrides(),
    });

    await expect
      .element(analyticsScreen.latestPost().getByRole('button', { name: 'New post' }))
      .toBeVisible();
    await expect
      .element(page.getByRole('link', { name: /Understanding analytics in Ghost/ }))
      .toHaveAttribute('href', 'https://ghost.org/help/native-analytics');
    await expect
      .element(page.getByRole('link', { name: /How to get your content seen online/ }))
      .toHaveAttribute('href', 'https://ghost.org/resources/content-distribution/');
  });

  it('renders the latest and top posts with zeroed stats when nothing is recorded', async () => {
    seedEmptyAnalyticsWorld();
    fakePosts([
      post({
        id: LATEST_POST_ID,
        title: 'Attack of the Clones',
        status: 'published',
        published_at: `${daysAgo(3)}T10:00:00.000Z`,
        url: 'https://example.com/attack-of-the-clones/',
      }),
    ]);
    fakeAdminStats.post(LATEST_POST_ID);
    // The server lists recently published posts in top posts even before
    // they record any views; the row must render its zeros as zeros.
    fakeAdminStats.topPostViews([
      {
        post_id: LATEST_POST_ID,
        title: 'Attack of the Clones',
        published_at: `${daysAgo(3)}T10:00:00.000Z`,
      },
    ]);
    await renderAdminApp('/analytics', { boot: webAnalyticsBootOverrides() });

    await expect.element(analyticsScreen.latestPost()).toMatchTextContent('Attack of the Clones');
    await expect.element(analyticsScreen.latestPostVisitors()).toMatchTextContent('0');
    await expect.element(analyticsScreen.latestPostMembers()).toMatchTextContent('0');

    await expect.element(analyticsScreen.topPostsCard()).toMatchTextContent('Attack of the Clones');
    const visitorsStatistics = analyticsScreen.topPostsVisitorsStatistics();
    await expect.element(visitorsStatistics).toMatchTextContent('Unique visitors');
    await expect.element(visitorsStatistics).toMatchTextContent('0');
    const membersStatistics = analyticsScreen.topPostsMembersStatistics();
    await expect.element(membersStatistics).toMatchTextContent('New members');
    await expect.element(membersStatistics).toMatchTextContent('Free');
    await expect.element(membersStatistics).toMatchTextContent('0');
  });

  it.each([false, true])(
    'opens the latest post in the editor with a way back to the overview with admin7Design %s',
    async (admin7Design) => {
      const latest = post({
        id: LATEST_POST_ID,
        title: 'Attack of the Clones',
        status: 'published',
        published_at: `${daysAgo(3)}T10:00:00.000Z`,
        url: 'https://example.com/attack-of-the-clones/',
      });
      fakeAdminStats.memberCount();
      fakeAdminStats.mrr();
      fakeAdminStats.subscriptions();
      fakeAdminStats.topPostViews();
      fakePosts([latest]);
      fakeAdminStats.post(LATEST_POST_ID);
      fakeSnippets([]);
      fakeNewsletters([]);
      fakeAdminEndpoint('GET', new RegExp(`^/posts/${LATEST_POST_ID}/\\?`), { posts: [latest] });
      // Without web analytics or member source tracking, the latest post opens the editor.
      await renderAdminApp('/analytics', {
        labs: { admin7Design },
        boot: {
          browseSettings: {
            response: settingsResponse({ settings: { members_track_sources: false } }),
          },
        },
      });

      await analyticsScreen.latestPost().getByText('Attack of the Clones').click();

      await expect.poll(currentRoute).toBe(`/editor/post/${LATEST_POST_ID}`);
      await expect.element(editorScreen.analyticsBackLink()).toHaveAttribute('href', '#/analytics');
    },
  );

  it.each([false, true])(
    'navigates to web traffic from the visitors KPI with admin7Design %s',
    async (admin7Design) => {
      seedEmptyAnalyticsWorld();
      seedEmptyWebTraffic();
      await renderAdminApp('/analytics', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      await analyticsScreen.uniqueVisitorsViewMoreButton().click();

      await expect.poll(currentRoute).toMatch(/^\/analytics\/web\/?$/);
      await expect.element(analyticsScreen.uniqueVisitorsTab()).toBeVisible();
    },
  );

  it('navigates to the growth view from the members KPI', async () => {
    seedEmptyAnalyticsWorld();
    seedZeroMemberHistory();
    fakeAdminStats.topPosts();
    await renderAdminApp('/analytics', { boot: webAnalyticsBootOverrides() });

    await analyticsScreen.membersViewMoreButton().click();

    await expect.poll(currentRoute).toMatch(/^\/analytics\/growth\//);
    await expect.element(analyticsScreen.totalMembersCard()).toBeVisible();
  });
});

describe('Analytics web traffic', () => {
  it.each([
    [320, true],
    [390, true],
    [820, true],
    [1440, false],
    [1440, true],
    [390, false],
  ] as const)('fits traffic lists at %spx (mobile: %s)', async (width, mobile) => {
    await page.viewport(width, 1000);
    onTestFinished(() => page.viewport(1280, 800));
    seedAnalyticsWorld();
    seedTopPostsViews();
    fakeTinybirdPipe(
      'api_top_sources',
      Array.from({ length: 12 }, (_, i) => ({
        source:
          i === 0 ? 'A newsletter with a particularly long source name' : `Example source ${i}`,
        visits: 100 - i * 3,
      })),
    );
    fakeTinybirdPipe(
      'api_top_locations',
      ['US', 'GB', 'DE', 'CA', 'FR', 'AU', 'JP', 'NL', 'NZ', 'AE', 'ZA', 'KR'].map(
        (location, i) => ({ location, visits: 100 - i * 3 }),
      ),
    );
    fakeAdminStats.topContent(
      Array.from({ length: 7 }, (_, i) => ({
        pathname: `/post-${i}/`,
        title:
          i === 0
            ? 'A particularly long post title that should wrap comfortably on a small screen'
            : `Example post ${i}`,
        visits: 100 - i * 3,
        post_id: LATEST_POST_ID,
        post_type: 'post',
      })),
    );
    await renderAdminApp('/analytics/web', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Mobile: mobile, admin7Design: false },
    });
    for (const id of ['top-content-card', 'top-sources-card', 'visitors-card']) {
      const card = page.getByTestId(id);
      await expect.element(card).toBeVisible();
      await expect
        .poll(() => card.element().querySelectorAll('[data-type="value-perc"]').length)
        .toBeGreaterThan(0);
      const percentage = card.element().querySelector('[data-type="value-perc"]')!;
      if (mobile && width < 1024) {
        expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
        expect(getComputedStyle(percentage).display).toBe('none');
      } else {
        expect(getComputedStyle(percentage).visibility).toBe('hidden');
        expect(getComputedStyle(percentage).opacity).toBe('0');
      }
    }
    const sources = page.getByTestId('top-sources-card');
    await sources.getByRole('button', { name: 'View all', exact: true }).click();
    const sheet = page.getByRole('dialog');
    await expect.element(sheet).toMatchTextContent('Example source 11');
    await expect.element(sheet).toHaveClass(mobile && width <= 800 ? 'border-t' : 'border-l');
    if (mobile && width < 1024) {
      expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
    }
  });

  it('stays on the Web route while settings load, then renders seeded analytics', async () => {
    const boot = webAnalyticsBootOverrides();
    const settings = boot.browseSettings?.response;
    const pendingSettings = deferred<unknown>();
    boot.browseSettings = {
      response: () => pendingSettings.promise,
    };
    seedAnalyticsWorld();
    seedTopPostsViews();
    fakeAdminStats.topContent([
      {
        pathname: '/attack-of-the-clones/',
        title: 'Attack of the Clones',
        visits: 240,
        post_id: LATEST_POST_ID,
        post_type: 'post',
      },
    ]);
    fakeTinybirdPipe('api_top_sources', [{ source: 'google.com', visits: 170 }]);
    fakeTinybirdPipe('api_top_locations', [{ location: 'US', visits: 200 }]);

    try {
      await renderAdminApp('/analytics/web', { boot });

      // Prove the lazy route renders while settings are still unresolved.
      // Resolving settings only after this assertion makes the ordering
      // deterministic instead of relying on an arbitrary response delay.
      await expect.element(analyticsScreen.dateRangeSelect()).toBeVisible();
      await expect.poll(currentRoute).toBe('/analytics/web');
    } finally {
      pendingSettings.resolve(settings);
    }

    await expect
      .element(analyticsScreen.webGraph().getByRole('tab', { name: 'Unique visitors' }))
      .toMatchTextContent('250');

    await expect
      .element(analyticsScreen.topContentCard())
      .toMatchTextContent('Attack of the Clones');
    await expect.element(analyticsScreen.sourceRow('google.com')).toMatchTextContent('170');
    await expect.element(analyticsScreen.locationRow('US')).toMatchTextContent('United States');
  });

  it('renders zeroed KPIs and empty cards when there are no visits', async () => {
    seedEmptyAnalyticsWorld();
    seedEmptyWebTraffic();
    await renderAdminApp('/analytics/web', { boot: webAnalyticsBootOverrides() });

    await expect.element(analyticsScreen.uniqueVisitorsTab()).toMatchTextContent('0');
    await expect.element(analyticsScreen.totalViewsTab()).toMatchTextContent('0');
    await expect.element(analyticsScreen.topContentCard()).toMatchTextContent('No visitors');
    await expect.element(analyticsScreen.topSourcesCard()).toMatchTextContent('No visitors');
    await expect.element(analyticsScreen.locationsCard()).toMatchTextContent('No visitors');
    await expect(analyticsScreen.locationRows()).toHaveCount(0);
    await expect.element(analyticsScreen.worldMapCountry('United States')).toBeInTheDocument();
  });

  it.each([false, true])(
    'draws the world map beside the seeded locations, unknown ones last (Admin 7: %s)',
    async (admin7Design) => {
      seedEmptyAnalyticsWorld();
      fakeAdminStats.topContent([]);
      fakeTinybirdPipe('api_top_sources', []);
      fakeTinybirdPipe('api_top_locations', [
        { location: '', visits: 30 },
        { location: 'US', visits: 200 },
        { location: 'GB', visits: 50 },
      ]);
      await renderAdminApp('/analytics/web', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      await expect.element(analyticsScreen.locationRow('US')).toMatchTextContent('United States');
      await expect.element(analyticsScreen.locationRow('US')).toMatchTextContent('200');
      await expect.element(analyticsScreen.locationRow('GB')).toMatchTextContent('United Kingdom');
      expect(
        analyticsScreen
          .locationRows()
          .elements()
          .map((row) => row.getAttribute('data-testid')),
      ).toEqual(['location-row-US', 'location-row-GB', 'location-row-Unknown']);

      // The map's countries come from a bundled data package, not from the API.
      await expect.element(analyticsScreen.worldMapCountry('United States')).toBeInTheDocument();
      await expect.element(analyticsScreen.worldMapCountry('United Kingdom')).toBeInTheDocument();
    },
  );

  it.each([false, true])(
    'filters by a clicked source until the filter is removed (Admin 7: %s)',
    async (admin7Design) => {
      const { kpisApi } = seedAnalyticsWorld();
      fakeAdminStats.topContent([]);
      const sourcesApi = fakeTinybirdPipe('api_top_sources', [
        { source: 'google.com', visits: 170 },
        { source: '', visits: 80 },
      ]);
      const locationsApi = fakeTinybirdPipe('api_top_locations', [{ location: 'US', visits: 200 }]);
      await renderAdminApp('/analytics/web', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      await expect.element(analyticsScreen.sourceRow('direct')).toMatchTextContent('Direct');
      await analyticsScreen.sourceRow('google.com').click();

      await expect.poll(currentRoute).toBe('/analytics/web?source=google.com');
      await expect.element(analyticsScreen.filterContainer()).toMatchTextContent('Source');
      await expect.element(analyticsScreen.filterContainer()).toMatchTextContent('google.com');
      await expect.poll(() => kpisApi.lastRequest?.params.get('source')).toBe('google.com');
      await expect.poll(() => locationsApi.lastRequest?.params.get('source')).toBe('google.com');
      // The applied filter reads its own options from the same pipe, unfiltered.
      await expect
        .poll(() => sourcesApi.requests.some(({ params }) => params.get('source') === 'google.com'))
        .toBe(true);

      await analyticsScreen.removeFilterButton().click();

      await expect.poll(currentRoute).toBe('/analytics/web');
      await expect(analyticsScreen.removeFilterButton()).toHaveCount(0);
      await expect.element(analyticsScreen.sourceRow('direct')).toMatchTextContent('Direct');
      await analyticsScreen.totalViewsTab().click();
      await expect
        .element(analyticsScreen.totalViewsTab())
        .toHaveAttribute('aria-selected', 'true');
    },
  );

  it('offers the filter fields and lists each source with its visits', async () => {
    const { kpisApi } = seedAnalyticsWorld();
    fakeAdminStats.topContent([]);
    fakeTinybirdPipe('api_top_sources', [
      { source: 'google.com', visits: 170 },
      { source: '', visits: 80 },
    ]);
    fakeTinybirdPipe('api_top_locations', [{ location: 'US', visits: 200 }]);
    await renderAdminApp('/analytics/web', { boot: webAnalyticsBootOverrides() });

    await analyticsScreen.filterButton().click();
    for (const field of [
      'Audience',
      'Post or page',
      'Source',
      'Device',
      'Location',
      'Gift link',
      'UTM Source',
      'UTM Medium',
      'UTM Campaign',
    ]) {
      await expect.element(analyticsScreen.filterOption(field)).toBeVisible();
    }

    await analyticsScreen.filterOption('Source').click();
    await expect.element(analyticsScreen.filterOption(/google\.com/)).toMatchTextContent('170');
    await expect.element(analyticsScreen.filterOption(/Direct/)).toMatchTextContent('80');
    await analyticsScreen.filterOption(/Direct/).click();

    // Direct traffic is the empty source, which the URL carries as a marker.
    await expect.poll(currentRoute).toBe('/analytics/web?source=__empty__');
    await expect.element(analyticsScreen.filterContainer()).toMatchTextContent('Direct');
    await expect.poll(() => kpisApi.lastRequest?.params.get('source')).toBe('');
  });

  it('scopes the web pipes to gift link traffic from the Gift link filter', async () => {
    const { kpisApi } = seedAnalyticsWorld();
    seedEmptyWebTraffic();
    await renderAdminApp('/analytics/web', { boot: webAnalyticsBootOverrides() });

    await analyticsScreen.filterButton().click();
    await analyticsScreen.filterOption('Gift link').click();
    await analyticsScreen.filterOption('used').click();

    await expect.poll(currentRoute).toBe('/analytics/web?gift_link=true');
    await expect.element(analyticsScreen.filterContainer()).toMatchTextContent('Gift link');
    await expect.poll(() => kpisApi.lastRequest?.params.get('gift_link')).toBe('true');
  });

  it('filters web traffic from the Admin 7 content heading and names the full list after the selection', async () => {
    seedAnalyticsWorld();
    const content = fakeAdminStats.topContent(
      Array.from({ length: 7 }, (_, i) => ({
        pathname: `/article-${i + 1}/`,
        title: `Article ${i + 1}`,
        visits: 20 - i,
      })),
    );
    fakeTinybirdPipe('api_top_sources', [{ source: 'google.com', visits: 170 }]);
    fakeTinybirdPipe('api_top_locations', []);
    await renderAdminApp('/analytics/web?source=google.com', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });

    const card = analyticsScreen.topContentCard();
    const query = () => content.lastRequest && new URL(content.lastRequest.url).searchParams;
    await expect.poll(() => query()?.get('source')).toBe('google.com');
    expect(query()?.has('post_type')).toBe(false);
    await expect
      .element(card.getByRole('button', { name: 'View all top posts and pages', exact: true }))
      .toBeVisible();
    await card.getByRole('button', { name: 'Top posts and pages', exact: true }).click();
    await expect
      .element(page.getByRole('menuitemradio', { name: 'Posts & pages', exact: true }))
      .toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: 'Sources' })).toHaveCount(0);
    await page.getByRole('menuitemradio', { name: 'Posts', exact: true }).click();
    await expect.poll(() => query()?.get('post_type')).toBe('post');

    await card.getByRole('button', { name: 'Top posts', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Pages', exact: true }).click();
    await expect.poll(() => query()?.get('post_type')).toBe('page');
    expect(query()?.get('source')).toBe('google.com');
    await expect
      .element(card.getByRole('heading', { name: 'Top pages', exact: true }))
      .toBeVisible();
    await card.getByRole('button', { name: 'View all top pages', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Top pages', exact: true });
    await expect.element(sheet).toMatchTextContent('Article 7');
  });

  it('keeps the empty state across the legacy top content tabs', async () => {
    seedEmptyAnalyticsWorld();
    seedEmptyWebTraffic();
    await renderAdminApp('/analytics/web', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: false },
    });

    await analyticsScreen.topContentTab('Posts').click();
    await expect.element(analyticsScreen.topContentCard()).toMatchTextContent('No visitors');

    await analyticsScreen.topContentTab('Pages').click();
    await expect.element(analyticsScreen.topContentCard()).toMatchTextContent('No visitors');
  });
});

describe('Analytics growth', () => {
  it.each([
    [320, true],
    [390, true],
    [820, true],
    [1440, true],
    [320, false],
    [1440, false],
    [390, false],
  ] as const)(
    'keeps Growth metrics and sorting accessible at %spx (mobile flag: %s)',
    async (width, mobile) => {
      await page.viewport(width, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedAnalyticsWorld();
      fakeAdminStats.topPosts([
        {
          post_id: LATEST_POST_ID,
          attribution_url: '/attack-of-the-clones/',
          attribution_type: 'post',
          attribution_id: LATEST_POST_ID,
          title: 'A longer post title that still leaves room for every growth metric',
          free_members: 30,
          paid_members: 5,
          mrr: 500,
          published_at: `${daysAgo(3)}T10:00:00.000Z`,
        },
      ]);
      const sources = fakeAdminEndpoint('GET', /^\/stats\/top-sources-growth/, {
        stats: Array.from({ length: 21 }, (_, i) => ({
          source: `Source ${i + 1}`,
          signups: 30,
          paid_conversions: 5,
          mrr: 500,
        })),
        meta: {},
      });
      await renderAdminApp('/analytics/growth', {
        boot: webAnalyticsBootOverrides(),
        labs: { admin7Mobile: mobile, admin7Design: false },
      });
      const card = analyticsScreen.topContentCard();
      await expect.element(card).toMatchTextContent('A longer post title');
      const publishedPrefix = card.getByText('Published on', { exact: true });
      if (mobile && width < 1440) {
        await expect.element(publishedPrefix).not.toBeVisible();
      } else {
        await expect.element(publishedPrefix).toBeVisible();
      }

      if (mobile) {
        expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
      }
      if (mobile && width < 400) {
        const trigger = card.getByRole('button', { name: 'Sort growth' });
        const triggerElement = trigger.element();
        await trigger.click();
        const sheet = page.getByRole('dialog', { name: 'Sort growth' });
        await expect
          .poll(() => getComputedStyle(triggerElement).backgroundColor)
          .toBe('rgba(0, 0, 0, 0)');
        const selectedOption = sheet.getByRole('button', { name: 'Most free members' });
        await selectedOption.hover();
        expect(getComputedStyle(selectedOption.element()).backgroundColor).toBe('rgba(0, 0, 0, 0)');

        await sheet.getByRole('button', { name: 'Most paid members' }).click();
        expect(sheet).not.toBeInTheDocument();
      } else if (mobile && width === 820) {
        const trigger = card.getByRole('combobox', { name: 'Sort growth' });
        const triggerElement = trigger.element();
        await trigger.click();
        await expect
          .poll(() => getComputedStyle(triggerElement).backgroundColor)
          .toBe('rgba(0, 0, 0, 0)');
        await page.getByRole('option', { name: 'Most paid members' }).click();
      } else {
        expect(card.getByRole('combobox', { name: 'Sort growth' })).not.toBeInTheDocument();
        await card.getByRole('button', { name: 'Paid members', exact: true }).click();
      }
      await card.getByRole('tab', { name: 'Sources', exact: true }).click();
      await expect.element(card).toMatchTextContent('Source 1');
      await expect
        .poll(() =>
          sources.requests.some(
            ({ url }) => new URL(url).searchParams.get('order') === 'paid_conversions desc',
          ),
        )
        .toBe(true);
      if (mobile) {
        expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
      }
      await card.getByRole('button', { name: 'View all' }).click();
      const dialog = page.getByRole('dialog', { name: 'Top sources' });
      await expect.element(dialog).toMatchTextContent('Source 21');
      if (width >= 1024) {
        expect(getComputedStyle(dialog.element().querySelector('thead')!).display).toBe(
          'table-header-group',
        );
        expect(getComputedStyle(dialog.element().querySelector('tbody tr')!).display).toBe(
          'table-row',
        );
        expect(
          dialog.getByRole('button', { name: 'Sort growth', exact: true }),
        ).not.toBeInTheDocument();
      }
      if (mobile && width < 1024) {
        await dialog.getByRole('button', { name: 'Sort growth' }).click();
        const sortSheet = page.getByRole('dialog', { name: 'Sort growth' });
        await sortSheet.getByRole('button', { name: 'Most free members' }).click();
        expect(sortSheet).not.toBeInTheDocument();
        await expect.element(dialog).toBeVisible();
        await expect
          .poll(() =>
            sources.requests.some(
              ({ url }) => new URL(url).searchParams.get('order') === 'signups desc',
            ),
          )
          .toBe(true);
      }

      if (mobile && width < 1024) {
        expect(dialog.element().scrollWidth).toBeLessThanOrEqual(dialog.element().clientWidth);
      }
    },
  );

  it.each([false, true])(
    'shows only free-member metrics when paid memberships are disabled (Admin 7: %s)',
    async (admin7Design) => {
      await page.viewport(320, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedAnalyticsWorld();
      fakeAdminStats.topPosts([
        {
          post_id: LATEST_POST_ID,
          attribution_url: '/post/',
          title: 'Free publication',
          free_members: 30,
        },
      ]);
      fakeAdminEndpoint('GET', /^\/stats\/top-sources-growth/, {
        stats: [{ source: 'Direct', signups: 30, paid_conversions: 0, mrr: 0 }],
        meta: {},
      });
      const boot = webAnalyticsBootOverrides();
      await renderAdminApp('/analytics/growth', {
        labs: { admin7Mobile: true, admin7Design },
        boot: {
          ...boot,
          browseSettings: {
            response: settingsResponse({
              settings: { web_analytics_enabled: true, paid_members_enabled: false },
            }),
          },
        },
      });
      const card = analyticsScreen.topContentCard();
      await expect.element(card).toMatchTextContent('Free publication');
      await expect.element(card).toMatchTextContent('+30');
      await expect.element(card).not.toMatchTextContent('Paid members');
      expect(card.getByRole('button', { name: 'Sort growth' })).not.toBeInTheDocument();
      if (admin7Design) {
        await card.getByRole('button', { name: 'Top posts and pages', exact: true }).click();
        await page.getByRole('menuitemradio', { name: 'Sources' }).click();
      } else {
        await card.getByRole('tab', { name: 'Sources', exact: true }).click();
      }
      await expect.element(card).toMatchTextContent('Direct');
      await expect.element(card).toMatchTextContent('+30');
      await expect.element(card).not.toMatchTextContent('MRR impact');
    },
  );

  it('keeps the Admin 7 Growth selector but hides column headers without conversions', async () => {
    await page.viewport(1440, 900);
    onTestFinished(() => page.viewport(1280, 800));
    seedAnalyticsWorld();
    fakeAdminStats.topPosts([]);
    fakeAdminEndpoint('GET', /^\/stats\/top-sources-growth/, { stats: [], meta: {} });
    await renderAdminApp('/analytics/growth', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });
    const card = analyticsScreen.topContentCard();
    await expect.element(card).toMatchTextContent('No conversions');
    await expect(card.getByRole('columnheader')).toHaveCount(0);
    await card.getByRole('button', { name: 'Top posts and pages', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Sources' }).click();
    await expect.element(card.getByRole('heading', { name: 'Top sources' })).toBeVisible();
    await expect.element(card).toMatchTextContent('No conversions');
    await expect(card.getByRole('columnheader')).toHaveCount(0);
  });

  it('switches to paid growth and keeps all sources open while sorting in Admin 7', async () => {
    await page.viewport(1440, 900);
    onTestFinished(() => page.viewport(1280, 800));
    seedAnalyticsWorld();
    fakeAdminStats.topPosts([]);
    fakeTiers([]);
    const sources = Array.from({ length: 22 }, (_, i) => ({
      source: `Source ${i + 1}`,
      signups: 30 - i,
      paid_conversions: i,
      mrr: 500,
    }));
    fakeAdminEndpoint('GET', /^\/stats\/top-sources-growth/, ({ url }) => {
      const params = new URL(url).searchParams;
      const limit = params.get('limit');
      const sorted =
        params.get('order') === 'paid_conversions desc' ? [...sources].reverse() : sources;
      return { stats: limit === 'all' ? sorted : sorted.slice(0, Number(limit)), meta: {} };
    });
    await renderAdminApp('/analytics/growth', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true, admin7Mobile: false },
    });
    await analyticsScreen.totalMembersCard().getByRole('tab', { name: 'Paid members' }).click();
    await expect
      .element(page.getByRole('heading', { name: 'Paid subscriptions', exact: true }))
      .toBeVisible();
    const card = analyticsScreen.topContentCard();
    await card.getByRole('button', { name: 'Top posts and pages', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Sources' }).click();
    await expect
      .element(card.getByRole('heading', { name: 'Top sources', exact: true }))
      .toBeVisible();
    await expect.element(card).toMatchTextContent('Source 20');
    await expect
      .element(card.getByRole('columnheader', { name: 'Source', exact: true }))
      .toBeVisible();
    await expect.element(card).not.toMatchTextContent('Source 21');
    await card.getByRole('button', { name: 'View all' }).click();
    const sheet = page.getByRole('dialog', { name: 'Top sources' });
    await expect.element(sheet).toMatchTextContent('Source 22');
    await sheet.getByRole('button', { name: 'Sort growth' }).click();
    await page
      .getByRole('dialog', { name: 'Sort growth' })
      .getByRole('button', { name: 'Most paid members' })
      .click();
    await expect.element(sheet.getByRole('row').first()).toMatchTextContent('Source 22');
  });

  it('renders the seeded member growth and top content', async () => {
    seedAnalyticsWorld();
    fakeAdminStats.topPosts([
      {
        post_id: LATEST_POST_ID,
        attribution_url: '/attack-of-the-clones/',
        attribution_type: 'post',
        attribution_id: LATEST_POST_ID,
        title: 'Attack of the Clones',
        free_members: 30,
        paid_members: 5,
        mrr: 500,
        published_at: `${daysAgo(3)}T10:00:00.000Z`,
      },
    ]);
    await renderAdminApp('/analytics/growth', { boot: webAnalyticsBootOverrides() });

    await expect
      .element(analyticsScreen.totalMembersCard().getByRole('tab', { name: 'Total members' }))
      .toMatchTextContent('175');
    await expect
      .element(analyticsScreen.topContentCard())
      .toMatchTextContent('Attack of the Clones');
    await expect.element(analyticsScreen.topContentCard()).toMatchTextContent('+30');
  });

  it.each([false, true])(
    'shows No conversions across the top content tabs (mobile flag: %s)',
    async (mobile) => {
      await page.viewport(320, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedEmptyAnalyticsWorld();
      seedZeroMemberHistory();
      fakeAdminStats.topPosts();
      fakeAdminEndpoint('GET', /^\/stats\/top-sources-growth/, { stats: [], meta: {} });
      await renderAdminApp('/analytics/growth', {
        boot: webAnalyticsBootOverrides(),
        labs: { admin7Mobile: mobile, admin7Design: false },
      });

      const contentCard = analyticsScreen.topContentCard();
      await expect
        .element(contentCard)
        .toMatchTextContent('Which posts or pages drove the most growth in the last 30 days');
      await expect.element(contentCard).toMatchTextContent('No conversions');
      if (mobile) {
        const cardBounds = contentCard.element().getBoundingClientRect();
        const emptyBounds = contentCard
          .getByRole('heading', { name: 'No conversions in the last 30 days' })
          .element()
          .getBoundingClientRect();
        expect(
          Math.abs(
            (emptyBounds.left + emptyBounds.right) / 2 - (cardBounds.left + cardBounds.right) / 2,
          ),
        ).toBeLessThan(1);
      }

      await analyticsScreen.topContentTab('Posts').click();
      await expect
        .element(contentCard)
        .toMatchTextContent('Which posts drove the most growth in the last 30 days');
      await expect.element(contentCard).toMatchTextContent('No conversions');
      if (mobile) {
        const cardBounds = contentCard.element().getBoundingClientRect();
        const emptyBounds = contentCard
          .getByRole('heading', { name: 'No conversions in the last 30 days' })
          .element()
          .getBoundingClientRect();
        expect(
          Math.abs(
            (emptyBounds.left + emptyBounds.right) / 2 - (cardBounds.left + cardBounds.right) / 2,
          ),
        ).toBeLessThan(1);
      }

      await analyticsScreen.topContentTab('Pages').click();
      await expect
        .element(contentCard)
        .toMatchTextContent('Which pages drove the most growth in the last 30 days');
      await expect.element(contentCard).toMatchTextContent('No conversions');
      if (mobile) {
        const cardBounds = contentCard.element().getBoundingClientRect();
        const emptyBounds = contentCard
          .getByRole('heading', { name: 'No conversions in the last 30 days' })
          .element()
          .getBoundingClientRect();
        expect(
          Math.abs(
            (emptyBounds.left + emptyBounds.right) / 2 - (cardBounds.left + cardBounds.right) / 2,
          ),
        ).toBeLessThan(1);
      }

      await analyticsScreen.topContentTab('Sources').click();
      await expect
        .element(contentCard)
        .toMatchTextContent('Which sources drove the most growth in the last 30 days');
      await expect.element(contentCard).toMatchTextContent('No conversions');
      if (mobile) {
        const cardBounds = contentCard.element().getBoundingClientRect();
        const emptyBounds = contentCard
          .getByRole('heading', { name: 'No conversions in the last 30 days' })
          .element()
          .getBoundingClientRect();
        expect(
          Math.abs(
            (emptyBounds.left + emptyBounds.right) / 2 - (cardBounds.left + cardBounds.right) / 2,
          ),
        ).toBeLessThan(1);
      }
    },
  );
});

describe('Analytics newsletters', () => {
  it.each([
    [320, true],
    [390, true],
    [820, true],
    [1440, true],
    [390, false],
  ] as const)(
    'places the newsletter and date selectors at %spx (mobile flag: %s)',
    async (width, mobile) => {
      await page.viewport(width, 850);
      onTestFinished(() => page.viewport(1280, 800));
      seedAnalyticsWorld();
      fakeNewsletters([
        newsletter({
          id: 'newsletter-weekly',
          name: 'Weekly Digest',
          sort_order: 0,
          status: 'active',
        }),
        newsletter({
          id: 'newsletter-monthly',
          name: 'Handcrafted questioner',
          sort_order: 1,
          status: 'active',
        }),
      ]);
      fakeAdminStats.newsletterSubscribers();
      fakeAdminStats.newsletterBasic();
      fakeAdminStats.newsletterClicks();
      await renderAdminApp('/analytics/newsletters', {
        labs: { admin7Mobile: mobile, admin7Design: false },
      });
      const compact = mobile && width <= 800;
      const newsletterButton = page.getByRole(compact ? 'button' : 'combobox', {
        name: /^Newsletter\b/,
      });
      const dateButton = page.getByRole(compact ? 'button' : 'combobox', { name: /^Date range/ });
      await expect.element(newsletterButton).toBeVisible();
      await expect.element(dateButton).toBeVisible();
      if (compact) {
        await expect.element(newsletterButton).toHaveAccessibleName('Newsletter, Weekly Digest');
        await expect.element(dateButton).toHaveAccessibleName('Date range, Last 30 days');
        const heading = page.getByRole('heading', { name: 'Analytics', exact: true }).element();
        const row = heading.getBoundingClientRect();
        for (const button of [newsletterButton, dateButton]) {
          const bounds = button.element().getBoundingClientRect();
          expect((bounds.top + bounds.bottom) / 2).toBeCloseTo((row.top + row.bottom) / 2, 0);
          expect(bounds.right).toBeLessThanOrEqual(width);
        }
        await newsletterButton.click();
        const newsletters = page.getByRole('dialog', { name: 'Newsletters', exact: true });
        await expect
          .element(newsletters.getByRole('button', { name: 'Weekly Digest', pressed: true }))
          .toBeVisible();
        await newsletters.getByRole('button', { name: 'Handcrafted questioner' }).click();
        await expect.element(newsletters).not.toBeInTheDocument();
        await expect
          .element(newsletterButton)
          .toHaveAccessibleName('Newsletter, Handcrafted questioner');
        await dateButton.click();
        const period = page.getByRole('dialog', { name: 'Period', exact: true });
        await expect
          .element(period.getByRole('button', { name: 'Last 30 days', pressed: true }))
          .toBeVisible();
        await period.getByRole('button', { name: 'Last 7 days' }).click();
        await expect.element(period).not.toBeInTheDocument();
        await expect.element(dateButton).toHaveAccessibleName('Date range, Last 7 days');
      } else {
        await expect.element(newsletterButton).toHaveTextContent('Weekly Digest');
        await expect.element(dateButton).toHaveTextContent('Last 30 days');
        expect(dateButton.element().closest('[data-navbar="navbar-actions"]')).toBeTruthy();
      }
    },
  );

  it.each([
    [320, false],
    [820, false],
    [1440, false],
    [320, true],
    [820, true],
    [1440, true],
  ] as const)('sorts top newsletters at %spx (Admin 7: %s)', async (width, admin7Design) => {
    await page.viewport(width, 1000);
    seedAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers();
    const sends = [
      {
        post_id: '000000000000000000000001',
        post_title: 'Newest newsletter',
        send_date: localDaysAgo(1) + 'T10:00:00.000Z',
        sent_to: 1200,
        total_opens: 600,
        open_rate: 0.5,
      },
      {
        post_id: '000000000000000000000002',
        post_title: 'Most opened newsletter',
        send_date: localDaysAgo(2) + 'T10:00:00.000Z',
        sent_to: 1000,
        total_opens: 800,
        open_rate: 0.8,
      },
    ];
    fakeAdminEndpoint('GET', /^\/stats\/newsletter-basic-stats\//, ({ url }) => ({
      stats:
        new URL(url).searchParams.get('order') === 'open_rate desc' ? [...sends].reverse() : sends,
      meta: {},
    }));
    fakeAdminStats.newsletterClicks(
      sends.map((send) => ({
        post_id: send.post_id,
        total_clicks: 100,
        click_rate: 0.1,
        email_count: send.sent_to,
      })),
    );
    await renderAdminApp('/analytics/newsletters', {
      labs: { admin7Mobile: true, admin7Design },
      boot: webAnalyticsBootOverrides(),
    });
    const card = analyticsScreen.topNewslettersCard();
    const titles = card.getByRole('button', { name: /Newest newsletter|Most opened newsletter/ });
    await expect.element(titles.first()).toMatchTextContent('Most opened newsletter');
    if (width < 1440) {
      await expect
        .element(card.getByRole('button', { name: 'Date', exact: true }))
        .not.toBeInTheDocument();
    }
    if (width === 320) {
      await card.getByRole('button', { name: 'Sort newsletters' }).click();
      const sheet = page.getByRole('dialog', { name: 'Sort newsletters' });
      await expect
        .element(sheet.getByRole('button', { name: 'Highest open rate' }))
        .toHaveAttribute('aria-pressed', 'true');
      await sheet.getByRole('button', { name: 'Newest first' }).click();
      await expect.element(sheet).not.toBeInTheDocument();
    } else if (width === 820) {
      await card.getByRole('combobox', { name: 'Sort newsletters' }).click();
      await page.getByRole('option', { name: 'Newest first' }).click();
    } else {
      await expect
        .element(card.getByRole('combobox', { name: 'Sort newsletters' }))
        .not.toBeInTheDocument();
      await expect
        .element(card.getByRole('button', { name: 'Sort newsletters', exact: true }))
        .not.toBeInTheDocument();
      await card.getByRole('button', { name: 'Date', exact: true }).click();
    }
    await expect.element(titles.first()).toMatchTextContent('Newest newsletter');
  });

  it('sorts newsletters by date when open tracking is disabled in Admin 7', async () => {
    await page.viewport(560, 900);
    onTestFinished(() => page.viewport(1280, 800));
    seedAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers();
    fakeAdminStats.newsletterBasic([
      {
        post_id: LATEST_POST_ID,
        post_title: 'Weekly Digest',
        send_date: daysAgo(1) + 'T10:00:00.000Z',
        sent_to: 100,
        total_opens: 0,
      },
    ]);
    fakeAdminStats.newsletterClicks();
    await renderAdminApp('/analytics/newsletters', {
      labs: { admin7Design: true, admin7Mobile: true },
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: { email_track_opens: false, email_track_clicks: false },
          }),
        },
      },
    });
    const sort = analyticsScreen
      .topNewslettersCard()
      .getByRole('combobox', { name: 'Sort newsletters' });
    await expect.element(sort).toMatchTextContent('Newest first');
    await sort.click();
    await expect.element(page.getByRole('option', { name: 'Most sent' })).toBeVisible();
    await expect
      .element(page.getByRole('option', { name: 'Highest open rate' }))
      .not.toBeInTheDocument();
  });

  it('keeps subscriber and open statistics visible and retries failed click statistics', async () => {
    seedAnalyticsWorld();
    const newsletterId = '64d623b64676110001e897d2';
    fakeNewsletters([
      newsletter({
        id: newsletterId,
        name: 'Weekly Digest',
        status: 'active',
        sort_order: 0,
        count: { posts: 3, active_members: 543 },
      }),
    ]);
    fakeAdminStats.newsletterSubscribers({
      total: 543,
      values: [{ date: daysAgo(1), value: 543 }],
    });
    const basicRequests = fakeAdminStats.newsletterBasic([
      {
        post_id: LATEST_POST_ID,
        post_title: 'Weekly Digest Issue #1',
        send_date: `${localDaysAgo(3)}T10:00:00.000Z`,
        sent_to: 100,
        total_opens: 50,
      },
    ]);
    let clicksUnavailable = true;
    const loadingClicks = deferred<void>();
    onTestFinished(() => loadingClicks.resolve());
    const clickRequests = fakeAdminEndpoint(
      'GET',
      /^\/stats\/newsletter-click-stats\//,
      async ({ url }) => {
        if (new URL(url).searchParams.get('fail_on_error') !== 'true') {
          return { stats: [], meta: {} };
        }
        if (clicksUnavailable) {
          await loadingClicks.promise;
          return Response.json(
            { errors: [{ message: 'Unavailable', type: 'InternalServerError' }] },
            { status: 500 },
          );
        }
        return {
          stats: [{ post_id: LATEST_POST_ID, total_clicks: 10, click_rate: 0.1, email_count: 100 }],
          meta: {},
        };
      },
    );

    await renderAdminApp('/analytics/newsletters', { boot: webAnalyticsBootOverrides() });
    await expect.element(analyticsScreen.totalSubscribersValue()).toMatchTextContent('543');
    await expect
      .element(analyticsScreen.newslettersCardTab('Avg. open rate'))
      .toMatchTextContent('50%');
    const row = analyticsScreen
      .topNewslettersCard()
      .getByRole('row')
      .filter({ hasText: 'Weekly Digest Issue #1' });
    await expect.element(row).toMatchTextContent('50%');
    await analyticsScreen.newslettersCardTab('Avg. open rate').click();
    await expect
      .poll(
        () =>
          analyticsScreen.newslettersCard().element().querySelectorAll('.recharts-bar-rectangle')
            .length,
      )
      .toBe(1);
    loadingClicks.resolve();
    await analyticsScreen.newslettersCardTab('Avg. click rate').click();
    const card = analyticsScreen.newslettersCard();
    await expect.element(card).toMatchTextContent('Unable to load click statistics');

    await expect.poll(() => clickRequests.requests.length).toBeGreaterThanOrEqual(2);
    const basicCount = basicRequests.requests.length;
    const clickCount = clickRequests.requests.length;
    clicksUnavailable = false;
    await card.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect
      .element(analyticsScreen.newslettersCardTab('Avg. click rate'))
      .toMatchTextContent('10%');
    await expect.element(row).toMatchTextContent('50%');
    expect(clickRequests.requests.length).toBeGreaterThan(clickCount);
    expect(basicRequests.requests.length).toBe(basicCount);
  });

  it.each([false, true])(
    'shows the subscriber change between the first and last day of the period (Admin 7: %s)',
    async (admin7Design) => {
      seedAnalyticsWorld();
      fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
      fakeAdminStats.newsletterSubscribers({
        total: 3,
        values: [
          { date: daysAgo(20), value: 1 },
          { date: daysAgo(10), value: 2 },
          { date: daysAgo(1), value: 3 },
        ],
      });
      fakeAdminStats.newsletterBasic();
      fakeAdminStats.newsletterClicks();
      await renderAdminApp('/analytics/newsletters', {
        labs: { admin7Design },
        boot: webAnalyticsBootOverrides(),
      });

      await expect.element(analyticsScreen.totalSubscribersValue()).toMatchTextContent('3');
      await expect.element(analyticsScreen.totalSubscribersDiff()).toMatchTextContent('+200%');
    },
  );

  it('uses every send for averages and charts while limiting top newsletters', async () => {
    seedAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers();
    const sends = Array.from({ length: 121 }, (_, index) => ({
      post_id: String(index).padStart(24, '0'),
      post_title: 'Issue ' + index,
      send_date: localDaysAgo(Math.floor(index / 6)) + 'T10:00:00.000Z',
      sent_to: 100,
      total_opens: (120 - index) / 2,
      open_rate: (120 - index) / 200,
    }));
    const basicRequests = fakeAdminStats.newsletterBasic(sends);
    const sendsById = new Map(sends.map((send) => [send.post_id, send]));
    fakeAdminEndpoint('GET', /^\/stats\/newsletter-click-stats\//, ({ url }) => {
      const ids = new URL(url).searchParams.get('post_ids')?.split(',') ?? [];
      return {
        stats: ids.map((postId) => ({
          post_id: postId,
          total_clicks: sendsById.get(postId)!.total_opens,
          click_rate: sendsById.get(postId)!.open_rate,
          email_count: 100,
        })),
        meta: {},
      };
    });

    await renderAdminApp('/analytics/newsletters', { boot: webAnalyticsBootOverrides() });
    await expect
      .element(analyticsScreen.newslettersCardTab('Avg. open rate'))
      .toMatchTextContent('30%');
    await expect
      .element(analyticsScreen.newslettersCardTab('Avg. click rate'))
      .toMatchTextContent('30%');
    expect(
      basicRequests.requests.some(({ url }) => new URL(url).searchParams.get('page') === '3'),
    ).toBe(true);

    await analyticsScreen.newslettersCardTab('Avg. open rate').click();
    const bars = () =>
      analyticsScreen.newslettersCard().element().querySelectorAll('.recharts-bar-rectangle');
    await expect.poll(() => bars().length).toBe(121);
    const heights = [...bars()].map((bar) => bar.getBoundingClientRect().height);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(heights[0]).toBeLessThan(heights[120]);
    await expect
      .poll(
        () => analyticsScreen.topNewslettersCard().element().querySelectorAll('tbody tr').length,
      )
      .toBe(20);
  }, 30_000);

  it.each([320, 390, 820, 1024])(
    'centers the empty Top newsletters message at %spx',
    async (width) => {
      await page.viewport(width, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedEmptyAnalyticsWorld();
      fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
      fakeAdminStats.newsletterSubscribers();
      fakeAdminStats.newsletterBasic();
      fakeAdminStats.newsletterClicks();
      await renderAdminApp('/analytics/newsletters', {
        boot: webAnalyticsBootOverrides(),
        labs: { admin7Mobile: true, admin7Design: false },
      });

      const card = analyticsScreen.topNewslettersCard();
      const message = card.getByRole('heading', { name: 'No newsletters in the last 30 days' });
      await expect.element(message).toBeVisible();
      const bounds = card.element().getBoundingClientRect();
      const heading = message.element().getBoundingClientRect();
      expect(
        Math.abs((heading.left + heading.right - bounds.left - bounds.right) / 2),
      ).toBeLessThan(1);
      expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);

      if (width < 640) {
        const trigger = analyticsScreen
          .newslettersCard()
          .getByRole('button', { name: /Total subscribers/ });
        await trigger.hover();
        await expect
          .poll(() => getComputedStyle(trigger.element()).backgroundColor)
          .toBe('rgba(0, 0, 0, 0)');
        await trigger.click();
        await expect.element(page.getByRole('menuitem', { name: 'Avg. open rate' })).toBeVisible();
      }
    },
  );

  it('hides the Admin 7 newsletter columns when no newsletters were sent', async () => {
    seedEmptyAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers();
    fakeAdminStats.newsletterBasic();
    fakeAdminStats.newsletterClicks();
    await renderAdminApp('/analytics/newsletters', {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });
    const card = analyticsScreen.topNewslettersCard();
    await expect.element(card).toMatchTextContent('No newsletters in the last 30 days');
    await expect(card.getByRole('columnheader')).toHaveCount(0);
  });

  it('shows the empty state on every newsletter card when none were sent', async () => {
    seedEmptyAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers();
    fakeAdminStats.newsletterBasic();
    fakeAdminStats.newsletterClicks();
    await renderAdminApp('/analytics/newsletters', { boot: webAnalyticsBootOverrides() });

    await expect.element(analyticsScreen.newslettersCard()).toBeVisible();
    await expect
      .element(analyticsScreen.topNewslettersCard())
      .toMatchTextContent('newsletters in the last 30 days');

    await analyticsScreen.newslettersCardTab('Avg. open rate').click();
    await expect
      .element(analyticsScreen.newslettersCard())
      .toMatchTextContent('No newsletters in the last 30 days');

    await analyticsScreen.newslettersCardTab('Avg. click rate').click();
    await expect
      .element(analyticsScreen.newslettersCard())
      .toMatchTextContent('No newsletters in the last 30 days');
  });

  it('does not show incomplete averages on a backend without pagination', async () => {
    seedAnalyticsWorld();
    fakeNewsletters([newsletter({ name: 'Weekly Digest', status: 'active', sort_order: 0 })]);
    fakeAdminStats.newsletterSubscribers({ total: 543 });
    fakeAdminEndpoint('GET', /^\/stats\/newsletter-basic-stats\//, { stats: [], meta: {} });
    fakeAdminStats.newsletterClicks();
    await renderAdminApp('/analytics/newsletters', { boot: webAnalyticsBootOverrides() });

    await expect.element(analyticsScreen.totalSubscribersValue()).toMatchTextContent('543');
    await expect
      .element(analyticsScreen.newslettersCardTab('Avg. open rate'))
      .toMatchTextContent('—');
    await analyticsScreen.newslettersCardTab('Avg. open rate').click();
    await expect
      .element(analyticsScreen.newslettersCard())
      .toMatchTextContent('Update Ghost to see newsletter statistics for the whole period.');
  });
});

it('uses the shared mobile sheet and summary for analytics filters', async () => {
  await page.viewport(390, 844);
  onTestFinished(async () => {
    await page.viewport(1280, 800);
  });
  seedEmptyAnalyticsWorld();
  seedEmptyWebTraffic();
  await renderAdminApp('/analytics/web', {
    boot: webAnalyticsBootOverrides(),
    labs: { admin7Mobile: false, admin7Design: false },
  });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('option', { name: 'Audience', exact: true }).click();
  await page.getByRole('option', { name: 'Free members', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters', exact: true });
  await expect.element(sheet).toBeVisible();
  expect(sheet.element().scrollWidth).toBe(sheet.element().clientWidth);
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect
    .element(page.getByRole('button', { name: 'Edit active filters', exact: true }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit active filters', exact: true })).toHaveCount(
    0,
  );
});
