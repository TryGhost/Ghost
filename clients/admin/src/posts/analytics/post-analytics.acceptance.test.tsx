import { describe, expect, it, onTestFinished } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { focusManager } from '@tanstack/react-query';

import {
  currentRoute,
  currentUserResponse,
  fakeAdminStats,
  fakeAdminEndpoint,
  fakeMembers,
  fakeNewsletters,
  fakePosts,
  fakePostsListScreen,
  fakeSnippets,
  fakeTinybirdPipe,
  fakeTinybirdToken,
  post,
  renderAdminApp,
  settingsResponse,
  settleRequests,
  staffRole,
  webAnalyticsBootOverrides,
  type TinybirdPipeCapture,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { membersScreen } from '@/members/members.screen';
import { postsListScreen } from '@/posts/list/posts-list.screen';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { postAnalyticsScreen } from './post-analytics.screen';

const POST_ID = '64d623b64676110001e897d9';
const POST_UUID = '0d5cea22-f4d5-4b23-a0f7-1d9c46ae5f2a';
const NEWSLETTER_ID = '64d623b64676110001e897aa';
const EMAIL_ID = '64d623b64676110001e897ab';

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

function seededPost(overrides: Partial<ReturnType<typeof post>> = {}) {
  return post({
    id: POST_ID,
    uuid: POST_UUID,
    title: 'Attack of the Clones',
    slug: 'attack-of-the-clones',
    status: 'published',
    visibility: 'public',
    published_at: `${daysAgo(10)}T10:00:00.000Z`,
    url: 'https://example.com/attack-of-the-clones/',
    email: { id: EMAIL_ID, email_count: 1000, opened_count: 400, status: 'submitted' },
    count: { clicks: 60, positive_feedback: 0, negative_feedback: 0 },
    newsletter: { id: NEWSLETTER_ID },
    ...overrides,
  });
}

/**
 * The world every post-analytics tab reads: the routed post, its growth
 * stats (referrers/growth/mrr feed both the overview and the growth tab),
 * and the Tinybird KPI + active-visitors pipes. Tab-specific endpoints are
 * declared per test.
 */
function seedPostAnalyticsWorld(
  postOverrides: Partial<ReturnType<typeof post>> = {},
  postResponse: Parameters<typeof fakePosts>[0] = [seededPost(postOverrides)],
) {
  const postsApi = fakePosts(postResponse);
  fakeAdminStats.postReferrers(POST_ID, [
    {
      source: 'Google',
      referrer_url: 'https://google.com',
      free_members: 80,
      paid_members: 20,
      mrr: 1000,
    },
  ]);
  fakeAdminStats.postGrowth(POST_ID, { free_members: 100, paid_members: 25, mrr: 1250 });
  fakeAdminStats.mrr({
    stats: [{ date: daysAgo(1), mrr: 50000 }],
    totals: [{ currency: 'usd', mrr: 50000 }],
  });
  const linksApi = fakeAdminEndpoint('GET', /^\/links\//, {
    links: [
      {
        post_id: POST_ID,
        link: {
          link_id: 'link-1',
          from: '/r/abc',
          to: 'https://example.com/subscribe',
          edited: false,
        },
        count: { clicks: 10 },
      },
    ],
    meta: {},
  });
  fakeTinybirdToken();
  fakeTinybirdPipe('api_active_visitors', [{ active_visitors: 3 }]);
  const topSourcesApi = fakeTinybirdPipe('api_top_sources', [
    { source: 'google.com', visits: 170 },
  ]);
  const topLocationsApi = fakeTinybirdPipe('api_top_locations', [{ location: 'US', visits: 200 }]);
  return {
    postsApi,
    linksApi,
    topSourcesApi,
    topLocationsApi,
    kpisApi: fakeTinybirdPipe('api_kpis', [
      { date: daysAgo(2), visits: 100 },
      { date: daysAgo(1), visits: 150 },
    ]),
  };
}

/**
 * The world for a freshly published post with no activity at all: no visits,
 * no attributed members, no link clicks — the empty states every tab shows.
 * The post never went out as an email, so no newsletter endpoints fire.
 */
function seedEmptyPostAnalyticsWorld() {
  fakePosts([
    post({
      id: POST_ID,
      uuid: POST_UUID,
      title: 'Attack of the Clones',
      slug: 'attack-of-the-clones',
      status: 'published',
      visibility: 'public',
      published_at: `${daysAgo(1)}T10:00:00.000Z`,
      url: 'https://example.com/attack-of-the-clones/',
    }),
  ]);
  fakeAdminStats.postReferrers(POST_ID);
  fakeAdminStats.postGrowth(POST_ID);
  fakeAdminStats.mrr();
  fakeAdminEndpoint('GET', /^\/links\//, { links: [], meta: {} });
  fakeTinybirdToken();
  fakeTinybirdPipe('api_active_visitors', []);
  fakeTinybirdPipe('api_kpis', []);
  fakeTinybirdPipe('api_top_sources', []);
  fakeTinybirdPipe('api_top_locations', []);
}

describe('Post analytics overview', () => {
  it('links the Admin 7 overview headings directly to their analytics tabs', async () => {
    seedPostAnalyticsWorld();
    fakeAdminStats.memberCount();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });

    for (const [name, tab] of [
      ['Web performance', 'web'],
      ['Newsletter performance', 'newsletter'],
      ['Growth', 'growth'],
    ]) {
      const heading = page.getByRole('heading', { level: 2, name, exact: true });
      await expect
        .element(heading.getByRole('link', { name, exact: true }))
        .toHaveAttribute('href', `#/posts/analytics/${POST_ID}/${tab}`);
    }
    await expect.element(page.getByText(/^View more/)).not.toBeInTheDocument();
  });

  it('keeps post actions alongside the title when the Admin 7 overview scrolls', async () => {
    await page.viewport(1440, 620);
    onTestFinished(() => page.viewport(1280, 800));
    const title =
      'A field guide to growing a newsletter your readers look forward to and share with friends';
    seedPostAnalyticsWorld({
      title,
      feature_image: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
    });
    fakeAdminStats.memberCount();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });

    await expect.element(postAnalyticsScreen.uniqueVisitors()).toMatchTextContent('250');
    await expect
      .element(page.getByRole('heading', { name: 'Newsletter performance' }))
      .toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Post analytics' })).toBeVisible();
    const heading = page.getByRole('heading', { level: 1, name: title });
    await expect.element(heading).toBeVisible();
    expect(getComputedStyle(heading.element()).fontSize).toBe('28px');

    postAnalyticsScreen.growthCard().element().scrollIntoView();
    const breadcrumb = page.getByRole('link', { name: title });
    const readers = page.getByText('3 reading now');
    await expect.element(breadcrumb).toBeVisible();
    await expect.element(readers).toBeVisible();
    const stickyTitle = breadcrumb.element();
    expect(getComputedStyle(stickyTitle).fontSize).toBe('28px');
    expect(stickyTitle.scrollWidth).toBeGreaterThan(stickyTitle.clientWidth);
    expect(stickyTitle.scrollHeight).toBe(stickyTitle.clientHeight);
    const bounds = stickyTitle.getBoundingClientRect();
    expect(bounds.right).toBeLessThanOrEqual(readers.element().getBoundingClientRect().left);
    const menu = postAnalyticsScreen.moreActionsButton();
    const actions = menu.element().getBoundingClientRect();
    expect((bounds.top + bounds.bottom) / 2).toBeCloseTo((actions.top + actions.bottom) / 2, 0);
    await expect.element(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
    await menu.click();
    await expect.element(postAnalyticsScreen.editPostMenuItem()).toBeVisible();
  });

  it.each([320, 390])(
    'keeps mobile navigation and post actions on one row at %spx',
    async (width) => {
      await page.viewport(width, 850);
      onTestFinished(() => page.viewport(1280, 800));
      const title = 'A field guide to growing a newsletter your readers look forward to';
      seedPostAnalyticsWorld({ title });
      fakeAdminStats.memberCount();
      fakeAdminStats.subscriptions();
      fakeAdminStats.topPostViews();
      fakeAdminStats.post(POST_ID);
      await renderAdminApp(`/posts/analytics/${POST_ID}`, {
        boot: webAnalyticsBootOverrides(),
        labs: { admin7Mobile: true, admin7Design: false },
      });
      const parentCrumb = page.getByRole('button', { name: 'Analytics', exact: true });
      const menu = page.getByRole('button', { name: 'More post actions' });
      const share = page.getByRole('button', { name: 'Share', exact: true }).first();
      const heading = page.getByRole('heading', { name: title, exact: true });
      await expect.element(heading).toBeVisible();
      const crumbBounds = parentCrumb.element().getBoundingClientRect();
      for (const control of [menu, share]) {
        const bounds = control.element().getBoundingClientRect();
        expect((bounds.top + bounds.bottom) / 2).toBeCloseTo(
          (crumbBounds.top + crumbBounds.bottom) / 2,
          0,
        );
        expect(bounds.right).toBeLessThanOrEqual(width);
      }
      expect(heading.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
        crumbBounds.bottom,
      );
      await menu.click();
      await expect.element(page.getByRole('menuitem', { name: 'Edit post' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await share.click();
      await expect.element(page.getByRole('dialog')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await parentCrumb.click();
      await expect.poll(currentRoute).toMatch(/^\/analytics\/?$/);
    },
  );

  it('shows sending progress and refreshes newsletter figures when sending finishes', async () => {
    const postOverrides = {
      email: { id: EMAIL_ID, email_count: 0, opened_count: 0, status: 'submitting' },
    } as const;
    let postRequestCount = 0;
    const { linksApi, postsApi } = seedPostAnalyticsWorld(postOverrides, () => {
      postRequestCount += 1;
      return [
        seededPost(
          postRequestCount === 1
            ? postOverrides
            : {
                email: {
                  id: EMAIL_ID,
                  email_count: 1000,
                  opened_count: 400,
                  status: 'submitted',
                },
                count: { clicks: 60, positive_feedback: 3, negative_feedback: 1 },
              },
        ),
      ];
    });
    fakeAdminEndpoint('GET', new RegExp(`^/feedback/${POST_ID}/`), { feedback: [] });
    const basicStatsApi = fakeAdminEndpoint('GET', /^\/stats\/newsletter-basic-stats\//, {
      stats: [
        {
          post_id: POST_ID,
          post_title: 'Attack of the Clones',
          send_date: `${daysAgo(10)}T10:00:00.000Z`,
          sent_to: 1000,
          total_opens: 400,
          open_rate: 0.4,
        },
      ],
      meta: {},
    });
    const clickStatsApi = fakeAdminEndpoint('GET', /^\/stats\/newsletter-click-stats\//, () => {
      return {
        stats: [
          {
            post_id: POST_ID,
            total_clicks: 60,
            click_rate: 0.06,
            email_count: 1000,
          },
        ],
        meta: {},
      };
    });
    let statusRequestCount = 0;
    let completeSending = false;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => {
      statusRequestCount += 1;
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: !completeSending
              ? {
                  status: 'submitting',
                  progress: { completed: 500, total: 1000, estimated_seconds_remaining: 30 },
                }
              : {
                  status: 'submitted',
                  progress: { completed: 1000, total: 1000, estimated_seconds_remaining: 0 },
                },
          },
        ],
      };
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(page.getByText('Sending emails')).toBeVisible();
    await expect.element(page.getByText(/500 of 1,000/)).toBeVisible();
    await expect.element(page.getByText('Your newsletter is being sent')).toBeVisible();
    await expect.element(page.getByText(/^Published on your site on/)).toBeVisible();
    await expect.element(page.getByText(/^Published and sent/)).not.toBeInTheDocument();
    await expect.element(postAnalyticsScreen.uniqueVisitors()).toMatchTextContent('250');

    await postAnalyticsScreen.newsletterTab().click();
    // The first visit loads the lazy Newsletter route; cold CI transforms can exceed 5s.
    await expect
      .poll(currentRoute, { timeout: 10_000 })
      .toBe(`/posts/analytics/${POST_ID}/newsletter`);
    await expect.element(page.getByText('Newsletter clicks')).not.toBeInTheDocument();
    await expect
      .element(page.getByText("You'll see sends, opens and clicks here once it finishes"))
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /View members/ }).first())
      .not.toBeInTheDocument();

    const pendingLinkRequestCount = linksApi.requests.length;
    completeSending = true;
    const pendingStatusRequestCount = statusRequestCount;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(pendingStatusRequestCount);
    await expect.element(postAnalyticsScreen.emailSendingStatusLine()).not.toBeInTheDocument();
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(1);
    await expect.poll(() => basicStatsApi.requests.length).toBeGreaterThan(0);
    await expect.poll(() => clickStatsApi.requests.length).toBeGreaterThan(0);
    await expect.poll(() => linksApi.requests.length).toBeGreaterThan(pendingLinkRequestCount);
    await expect.element(page.getByText('1,000').first()).toBeVisible();
    await expect.element(page.getByText('400').first()).toBeVisible();
    await expect.element(page.getByRole('tab', { name: 'More like this 75%' })).toBeVisible();
    await expect.element(page.getByRole('tab', { name: 'Less like this 25%' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: /View members/ }).first()).toBeEnabled();
    await expect.element(page.getByText(/^Published and sent to 1,000 members on/)).toBeVisible();
    await expect.element(page.getByText(/^Published on your site on/)).not.toBeInTheDocument();
  });

  it('shows only recipient counts until a sending estimate is available', async () => {
    seedPostAnalyticsWorld({
      email: { id: EMAIL_ID, email_count: 1000, opened_count: 0, status: 'submitting' },
    });
    let estimate: number | null = null;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => ({
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'submitting',
            progress: { completed: 250, total: 1000, estimated_seconds_remaining: estimate },
          },
        },
      ],
    }));

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Sending emails · 250 of 1,000');
    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .not.toMatchTextContent('minute');
    estimate = 30;
    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Sending emails · 250 of 1,000');
    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Less than 1 minute left');
  });

  it('does not show a send as complete while its status is loading', async () => {
    seedPostAnalyticsWorld({
      email: { id: EMAIL_ID, email_count: 1000, opened_count: 0, status: 'submitting' },
    });
    let releaseStatus = () => {};
    const statusReleased = new Promise<void>((resolve) => {
      releaseStatus = resolve;
    });
    // A held request would block teardown if an assertion fails first.
    onTestFinished(() => releaseStatus());
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, async () => {
      await statusReleased;
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: {
              status: 'submitting',
              progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
            },
          },
        ],
      };
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(page.getByText(/^Published on your site on/)).toBeVisible();
    await expect.element(page.getByText(/^Published and sent/)).not.toBeInTheDocument();

    releaseStatus();
    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Sending emails · 250 of 1,000');
    await expect.element(page.getByText(/^Published on your site on/)).toBeVisible();
  });

  it('only shows an email-only post as sent once the send finishes', async () => {
    seedPostAnalyticsWorld({
      email_only: true,
      status: 'sent',
      email: { id: EMAIL_ID, email_count: 1000, opened_count: 0, status: 'submitting' },
    });
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'submitting',
            progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
          },
        },
      ],
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Sending emails · 250 of 1,000');
    await expect.element(page.getByText(/^Sent\b/)).not.toBeInTheDocument();
  });

  it('shows the recipient count for a sent email-only post', async () => {
    seedPostAnalyticsWorld({ email_only: true, status: 'sent' });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(page.getByText(/^Sent to 1,000 members on/)).toBeVisible();
  });

  it('shows a failed send and its retry action under the title', async () => {
    const postOverrides = {
      email: {
        id: EMAIL_ID,
        email_count: 250,
        opened_count: 0,
        status: 'failed',
        error: 'Mailgun rejected the batch.',
      },
    } as const;
    seedPostAnalyticsWorld(postOverrides);
    let hasRetried = false;
    let hasCompleted = false;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => {
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: !hasRetried
              ? {
                  status: 'failed',
                  retryable: true,
                  failed_during: 'submitting',
                  progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
                }
              : !hasCompleted
                ? {
                    status: 'submitting',
                    progress: { completed: 250, total: 1000, estimated_seconds_remaining: 30 },
                  }
                : {
                    status: 'submitted',
                    progress: { completed: 1000, total: 1000, estimated_seconds_remaining: 0 },
                  },
          },
        ],
      };
    });
    const retryApi = fakeAdminEndpoint('PUT', `/emails/${EMAIL_ID}/retry/`, () => {
      hasRetried = true;
      return {
        emails: [{ id: EMAIL_ID, email_count: 250, opened_count: 0, status: 'submitting' }],
      };
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(page.getByText('Emails failed to send')).toBeVisible();
    await expect.element(page.getByText(/^Published on your site on/)).toBeVisible();
    await expect.element(page.getByText(/^Published and sent on/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/Mailgun rejected the batch/)).toBeVisible();
    await expect.element(page.getByText('No newsletter data available')).toBeVisible();

    await page.getByRole('button', { name: 'Retry sending email' }).click();
    await expect.poll(() => retryApi.requests.length).toBe(1);
    await expect.element(page.getByText('Sending emails')).toBeVisible();
    // Keep submission visible until asserted, regardless of how many polls CI runs.
    hasCompleted = true;
    await expect.element(postAnalyticsScreen.emailSendingStatusLine()).not.toBeInTheDocument();
  });

  it('does not describe completed exclusions as sent emails after a submission failure', async () => {
    seedPostAnalyticsWorld({
      email: {
        id: EMAIL_ID,
        email_count: 1000,
        opened_count: 0,
        status: 'failed',
        error: 'Please retry sending your newsletter.',
      },
    });
    // The completed batch excluded all 250 recipients; the other batch failed.
    // Progress includes exclusions and therefore cannot establish a sent count.
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'failed',
            retryable: true,
            failed_during: 'submitting',
            progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
          },
        },
      ],
    });
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    const statusLine = postAnalyticsScreen.emailSendingStatusLine();
    await expect.element(statusLine).toMatchTextContent('250 of 1,000 recipients processed.');
    await expect.element(statusLine).not.toMatchTextContent('emails were sent');
    await expect.element(page.getByText('Emails failed to send')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Retry sending email' })).toBeVisible();
  });

  it.each([false, undefined])(
    'shows a generic failure without retry for API eligibility %s',
    async (retryable) => {
      seedPostAnalyticsWorld({
        email: {
          id: EMAIL_ID,
          email_count: 250,
          opened_count: 0,
          status: 'failed',
          error: 'An error occurred, and your newsletter was only partially sent.',
        },
      });
      fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: {
              status: 'failed',
              ...(retryable === undefined ? {} : { retryable }),
              failed_during: 'submitting',
              progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
            },
          },
        ],
      });
      await renderAdminApp(`/posts/analytics/${POST_ID}`, {
        boot: webAnalyticsBootOverrides(),
      });

      await expect.element(page.getByText('Emails failed to send')).toBeVisible();
      await expect.element(page.getByText(/only partially sent/)).toBeVisible();
      await expect
        .element(
          postAnalyticsScreen.emailSendingStatusLine().getByRole('button', { name: /send|retry/i }),
        )
        .not.toBeInTheDocument();
    },
  );

  it('refreshes the failure reason and does not count prepared recipients as sent', async () => {
    const postOverrides = {
      email: { id: EMAIL_ID, email_count: 0, opened_count: 0, status: 'submitting' },
    } as const;
    let preparationFailed = false;
    const { postsApi } = seedPostAnalyticsWorld(postOverrides, () => {
      return [
        seededPost(
          !preparationFailed
            ? postOverrides
            : {
                email: {
                  id: EMAIL_ID,
                  email_count: 0,
                  opened_count: 0,
                  status: 'failed',
                  error: 'Preparation failed.',
                },
              },
        ),
      ];
    });
    let statusRequestCount = 0;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => {
      statusRequestCount += 1;
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: !preparationFailed
              ? {
                  status: 'preparing',
                  progress: { completed: 100, total: 1000, estimated_seconds_remaining: 30 },
                }
              : {
                  status: 'failed',
                  retryable: true,
                  failed_during: 'preparing',
                  progress: {
                    completed: 250,
                    total: 1000,
                    estimated_seconds_remaining: null,
                  },
                },
          },
        ],
      };
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .toMatchTextContent('Preparing emails · 10% complete · 1,000 total');
    await expect
      .element(postAnalyticsScreen.emailSendingStatusLine())
      .not.toMatchTextContent('minute');
    // Advance the fake server only after the initial state is visible: extra
    // mount-time requests must not race the assertion straight into failure.
    const initialStatusRequests = statusRequestCount;
    const initialPostRequests = postsApi.requests.length;
    preparationFailed = true;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(initialStatusRequests);
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(initialPostRequests);
    await expect.element(page.getByText('Emails failed to send')).toBeVisible();
    await expect
      .element(page.getByText(/None of the 1,000 emails were sent\. Preparation failed\./))
      .toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Retry sending email' })).toBeVisible();
  });

  it('falls back to the production analytics UI when the status endpoint is unavailable', async () => {
    seedPostAnalyticsWorld({
      email: { id: EMAIL_ID, email_count: 1000, opened_count: 400, status: 'submitting' },
    });
    const statusApi = fakeAdminEndpoint(
      'GET',
      `/emails/${EMAIL_ID}/status/`,
      { errors: [{ message: 'Resource not found' }] },
      { status: 404 },
    );

    const app = await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(page.getByText('Newsletter performance')).toBeVisible();
    await expect.element(page.getByText('Your newsletter is being sent')).not.toBeInTheDocument();
    await expect.element(postAnalyticsScreen.emailSendingStatusLine()).not.toBeInTheDocument();
    await expect.poll(() => statusApi.requests.length).toBe(1);
    await app.unmount();
  });

  it('recovers from a transient status error on focus', async () => {
    seedPostAnalyticsWorld({
      email: { id: EMAIL_ID, email_count: 1000, opened_count: 400, status: 'submitting' },
    });
    const failedStatusApi = fakeAdminEndpoint(
      'GET',
      `/emails/${EMAIL_ID}/status/`,
      { errors: [{ message: 'Bad gateway' }] },
      { status: 502 },
    );

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.poll(() => failedStatusApi.requests.length).toBe(1);
    // Focus doesn't refetch a query that's still fetching, and the fake records
    // the request before the app has its error, so let it finish first
    await settleRequests();

    const recoveredStatusApi = fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'submitting',
            progress: { completed: 500, total: 1000, estimated_seconds_remaining: 30 },
          },
        },
      ],
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await expect.poll(() => recoveredStatusApi.requests.length).toBeGreaterThan(0);
    await expect.element(page.getByText('Sending emails')).toBeVisible();
    focusManager.setFocused(undefined);
  });

  it('does not show sending UI or retry a failed email after the post is unpublished', async () => {
    seedPostAnalyticsWorld({
      status: 'draft',
      email: { id: EMAIL_ID, email_count: 0, opened_count: 0, status: 'failed' },
    });
    const statusApi = fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'failed',
            retryable: false,
            failed_during: 'preparing',
            progress: { completed: 0, total: 1000, estimated_seconds_remaining: null },
          },
        },
      ],
    });

    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.emailSendingStatusLine()).not.toBeInTheDocument();
    await expect.element(postAnalyticsScreen.newsletterTab()).not.toBeInTheDocument();
    expect(statusApi.requests).toHaveLength(0);
  });

  it('renders the seeded post with web and growth sections', async () => {
    const { postsApi } = seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot: webAnalyticsBootOverrides() });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await expect(postsApi).toHaveSentFilter(`id:${POST_ID}`);
    await expect
      .element(sidebarScreen.navLink('Analytics'))
      .toHaveAttribute('aria-current', 'page');
    await expect.element(sidebarScreen.navLink('Posts')).not.toHaveAttribute('aria-current');

    // Web performance: visitors summed from the Tinybird rows.
    await expect.element(postAnalyticsScreen.webPerformanceCard()).toBeVisible();
    await expect.element(postAnalyticsScreen.uniqueVisitors()).toMatchTextContent('250');

    // Growth: totals from the post growth stats.
    await expect.element(postAnalyticsScreen.growthCard()).toMatchTextContent('Free members');
    await expect.element(postAnalyticsScreen.growthCard()).toMatchTextContent('100');
  });

  it('renders for an administrator', async () => {
    seedPostAnalyticsWorld();
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Administrator' })];
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: { ...webAnalyticsBootOverrides(), browseMe: { response: me } },
    });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await expect.element(postAnalyticsScreen.uniqueVisitors()).toMatchTextContent('250');
  });

  it('keeps the post context when switching to the web tab', async () => {
    const { kpisApi } = seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await expect.element(page.getByText(/^Published and sent to 1,000 members on/)).toBeVisible();
    await expect.element(postAnalyticsScreen.uniqueVisitors()).toMatchTextContent('250');
    const overviewKpiRequestCount = kpisApi.requests.length;

    await postAnalyticsScreen.webTrafficTab().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/web`);
    await expect.element(postAnalyticsScreen.locationsCard()).toBeVisible();
    // Same routed post: the header stays, and the KPI queries stay scoped to it.
    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await expect.poll(() => kpisApi.requests.length).toBeGreaterThan(overviewKpiRequestCount);
    await expect.poll(() => kpisApi.lastRequest?.params.get('post_uuid')).toBe(POST_UUID);
  });

  it('renders every tab and zeroed sections for a post with no activity', async () => {
    seedEmptyPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot: webAnalyticsBootOverrides() });

    await expect.element(postAnalyticsScreen.overviewTab()).toBeVisible();
    await expect.element(postAnalyticsScreen.webTrafficTab()).toBeVisible();
    await expect.element(postAnalyticsScreen.growthTab()).toBeVisible();

    await expect.element(postAnalyticsScreen.growthCard()).toMatchTextContent('Free members');
    await expect.element(postAnalyticsScreen.growthCard()).toMatchTextContent('0');
  });

  it('reaches the empty web traffic view through web performance view more', async () => {
    seedEmptyPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot: webAnalyticsBootOverrides() });

    await postAnalyticsScreen.webPerformanceViewMoreButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/web`);
    // No visits at all: the web view renders its whole-view empty state.
    await expect.element(page.getByText('No visitors in the last 30 days').first()).toBeVisible();
  });

  it('reaches the empty growth view through growth view more', async () => {
    seedEmptyPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot: webAnalyticsBootOverrides() });

    await postAnalyticsScreen.growthViewMoreButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/growth`);
    await expect
      .element(postAnalyticsScreen.topSourcesCard())
      .toMatchTextContent('No sources data available');
  });

  it('distinguishes gift link visitors from total views on the Admin 7 overview', async () => {
    seedPostAnalyticsWorld({ visibility: 'paid' });
    fakeAdminStats.memberCount();
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/gift_links/`), {
      gift_links: [{ token: 'gift-token', created_at: `${daysAgo(1)}T10:00:00.000Z` }],
    });
    fakeTinybirdPipe('api_gift_link_visits', [{ gift_link: 'gift-token', visits: 2, views: 3 }]);
    await renderAdminApp(`/posts/analytics/${POST_ID}`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });

    await expect.element(postAnalyticsScreen.giftLinkCardVisitors()).toMatchTextContent(/^2$/);
    await expect.element(page.getByTestId('gift-link-card')).toMatchTextContent(/Total views\s*3/);
  });

  it.each([
    { visits: 0, badge: 'No visitors yet' },
    { visits: 1, badge: '1 visitor' },
  ])(
    'shows $visits gift link visitors on the card and in the gift link dialog',
    async ({ visits, badge }) => {
      seedPostAnalyticsWorld({ visibility: 'paid' });
      const giftLinks = {
        gift_links: [{ token: 'gift-token', created_at: `${daysAgo(1)}T10:00:00.000Z` }],
      };
      fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/gift_links/`), giftLinks);
      fakeAdminEndpoint('PUT', new RegExp(`^/posts/${POST_ID}/gift_links/`), giftLinks);
      const visitsApi = fakeTinybirdPipe(
        'api_gift_link_visits',
        visits ? [{ gift_link: 'gift-token', visits, views: visits }] : [],
      );
      await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot: webAnalyticsBootOverrides() });

      await expect
        .element(postAnalyticsScreen.giftLinkCardVisitors())
        .toMatchTextContent(new RegExp(`^${visits}$`));
      expect(visitsApi.lastRequest?.params.get('gift_link')).toBe('gift-token');
      expect(visitsApi.lastRequest?.params.get('post_uuid')).toBe(POST_UUID);

      await postAnalyticsScreen.giftLinkShareButton().click();

      await expect.element(postAnalyticsScreen.giftLinkVisitorsBadge()).toMatchTextContent(badge);
    },
  );

  it('hides the growth tab and section when member source tracking is off', async () => {
    seedEmptyPostAnalyticsWorld();
    const boot = webAnalyticsBootOverrides();
    boot.browseSettings = {
      response: settingsResponse({
        settings: { web_analytics_enabled: true, members_track_sources: false },
      }),
    };
    await renderAdminApp(`/posts/analytics/${POST_ID}`, { boot });

    await expect.element(postAnalyticsScreen.overviewTab()).toBeVisible();
    await expect.element(postAnalyticsScreen.webTrafficTab()).toBeVisible();
    await expect.element(postAnalyticsScreen.growthTab()).not.toBeInTheDocument();
    await expect.element(postAnalyticsScreen.growthCard()).not.toBeInTheDocument();
  });
});

describe('Post analytics edit', () => {
  it('opens the editor with a way back to the analytics screen it left', async () => {
    seedPostAnalyticsWorld();
    fakeSnippets([]);
    fakeNewsletters([]);
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), { posts: [seededPost()] });
    await renderAdminApp(`/posts/analytics/${POST_ID}/web`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await postAnalyticsScreen.moreActionsButton().click();
    await postAnalyticsScreen.editPostMenuItem().click();

    await expect.poll(currentRoute).toBe(`/editor/post/${POST_ID}`);
    await expect
      .element(editorScreen.analyticsBackLink())
      .toHaveAttribute('href', `#/posts/analytics/${POST_ID}/web`);
    await editorScreen.analyticsBackLink().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/web`);
    await expect.element(postAnalyticsScreen.locationsCard()).toBeVisible();
  });
});

describe('Post analytics delete', () => {
  const PUBLISHED_BUCKET = 'status:[published,sent]';

  it('leaves for a posts list that no longer carries the deleted post', async () => {
    fakePostsListScreen();
    const deleteApi = fakeAdminEndpoint('DELETE', `/posts/${POST_ID}/`, null, { status: 204 });
    // The list's published bucket and this screen's read by id, both of which
    // stop serving the post once it is gone.
    const { postsApi } = seedPostAnalyticsWorld({}, ({ filter }) =>
      !deleteApi.requests.length && (filter === PUBLISHED_BUCKET || filter === `id:${POST_ID}`)
        ? [seededPost()]
        : [],
    );
    const listBrowses = () =>
      postsApi.requests.filter(({ filter }) => filter === PUBLISHED_BUCKET).length;

    await renderAdminApp('/posts', { boot: webAnalyticsBootOverrides() });
    await expect
      .element(postsListScreen.listItems().first())
      .toMatchTextContent('Attack of the Clones');

    await postsListScreen.rowAction().first().click();
    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await postAnalyticsScreen.moreActionsButton().click();
    await postAnalyticsScreen.deletePostMenuItem().click();
    const browsesBefore = listBrowses();
    await postAnalyticsScreen.confirmDeleteButton().click();

    await expect.poll(() => deleteApi.requests.length).toBe(1);
    await expect.poll(currentRoute).toBe('/posts/');
    // Without the delete invalidating it, the list is served from the cache it
    // was left with — within the five-minute staleTime, deleted row and all.
    await expect.poll(listBrowses).toBeGreaterThan(browsesBefore);
    await expect.poll(() => postsListScreen.listItems().elements().length).toBe(0);
  });
});

describe('Post analytics web', () => {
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
    seedPostAnalyticsWorld();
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

    await renderAdminApp(`/posts/analytics/${POST_ID}/web`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Mobile: mobile, admin7Design: false },
    });
    for (const id of ['top-sources-card', 'locations-card']) {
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

  it('renders the seeded KPIs, locations and sources', async () => {
    const { topSourcesApi, topLocationsApi } = seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}/web`, { boot: webAnalyticsBootOverrides() });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    await expect
      .element(page.getByRole('tab', { name: 'Unique visitors' }))
      .toMatchTextContent('250');
    await expect.element(postAnalyticsScreen.locationRow('US')).toMatchTextContent('United States');
    await expect.element(postAnalyticsScreen.sourceRow('google.com')).toMatchTextContent('170');
    await expect.poll(() => topLocationsApi.lastRequest?.params.get('post_uuid')).toBe(POST_UUID);
    await expect.poll(() => topSourcesApi.lastRequest?.params.get('post_uuid')).toBe(POST_UUID);
  });

  it('filters the post analytics pipes when a location row is clicked', async () => {
    const { kpisApi, topLocationsApi, topSourcesApi } = seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}/web`, { boot: webAnalyticsBootOverrides() });

    await expect.element(postAnalyticsScreen.locationRow('US')).toMatchTextContent('United States');

    await postAnalyticsScreen.locationRow('US').click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/web?location=US`);
    await expect.element(postAnalyticsScreen.filterContainer()).toMatchTextContent('Location');
    // The applied filter looks up its location options on the same pipe, deliberately
    // without the location it filters by, so the filtered request need not come last.
    const sentLocation = (pipeApi: TinybirdPipeCapture) =>
      pipeApi.requests.some(({ params }) => params.get('location') === 'US');
    await expect.poll(() => sentLocation(kpisApi)).toBe(true);
    await expect.poll(() => sentLocation(topLocationsApi)).toBe(true);
    await expect.poll(() => sentLocation(topSourcesApi)).toBe(true);
  });

  it('filters by a clicked source and stops offering the applied field', async () => {
    const { kpisApi } = seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}/web`, { boot: webAnalyticsBootOverrides() });

    await expect.element(postAnalyticsScreen.sourceRow('google.com')).toMatchTextContent('170');
    await postAnalyticsScreen.sourceRow('google.com').click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}/web?source=google.com`);
    await expect.element(postAnalyticsScreen.filterContainer()).toMatchTextContent('Source');
    await expect
      .poll(() =>
        kpisApi.requests.some(
          ({ params }) =>
            params.get('source') === 'google.com' && params.get('post_uuid') === POST_UUID,
        ),
      )
      .toBe(true);

    await postAnalyticsScreen.filterButton().click();
    for (const field of ['Audience', 'Device', 'Location', 'UTM Source', 'UTM Medium']) {
      await expect.element(postAnalyticsScreen.filterOption(field)).toBeVisible();
    }
    await expect(postAnalyticsScreen.filterOption('Source')).toHaveCount(0);
    // The view is already scoped to one post.
    await expect(postAnalyticsScreen.filterOption('Post or page')).toHaveCount(0);
  });
});

describe('Post analytics growth', () => {
  it.each([
    [320, true, true],
    [390, true, true],
    [820, true, true],
    [1440, true, true],
    [390, false, true],
    [1440, false, true],
    [390, true, false],
  ] as const)(
    'adapts source metrics at %spx (mobile: %s, paid memberships: %s)',
    async (width, mobile, paid) => {
      await page.viewport(width, 900);
      onTestFinished(() => page.viewport(1280, 800));
      seedPostAnalyticsWorld();
      fakeAdminStats.postReferrers(
        POST_ID,
        Array.from({ length: 11 }, (_, index) => ({
          source:
            index === 0
              ? 'Google'
              : index === 1
                ? 'A newsletter with a particularly long source name'
                : `Source ${index + 1}`,
          referrer_url: index === 0 ? 'https://google.com' : undefined,
          free_members: 80 - index * 6,
          paid_members: paid ? 20 - index : 0,
          mrr: paid ? 1000 - index * 50 : 0,
        })),
      );
      await renderAdminApp(`/posts/analytics/${POST_ID}/growth`, {
        boot: {
          ...webAnalyticsBootOverrides(),
          browseSettings: {
            response: settingsResponse({
              settings: { web_analytics_enabled: true, paid_members_enabled: paid },
            }),
          },
        },
        labs: { admin7Mobile: mobile, admin7Design: false },
      });
      const card = postAnalyticsScreen.topSourcesCard();
      await expect.element(card).toMatchTextContent('Google');
      await expect.element(card).toMatchTextContent('+80');
      if (mobile) {
        expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
      }
      const tableHeader = card.element().querySelector('thead')!;
      const compact = mobile && width < 1024 && card.element().clientWidth < 800;
      expect(getComputedStyle(tableHeader).display === 'none').toBe(compact);
      if (!paid) {
        await expect.element(card).not.toMatchTextContent('Paid members');
        await expect.element(card).not.toMatchTextContent('MRR impact');
      }
      await card.getByRole('button', { name: 'View all' }).click();
      const sheet = page.getByRole('dialog', { name: 'Sources', exact: true });
      await expect.element(sheet).toMatchTextContent('Source 11');
      if (width >= 1024) {
        expect(getComputedStyle(sheet.element().querySelector('thead')!).display).toBe(
          'table-header-group',
        );
        expect(getComputedStyle(sheet.element().querySelector('tbody tr')!).display).toBe(
          'table-row',
        );
      }
      if (mobile && width < 1024) {
        expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
      }
    },
  );

  it('renders the seeded member totals and top sources', async () => {
    seedPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}/growth`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.membersCard()).toMatchTextContent('Free members');
    await expect.element(postAnalyticsScreen.membersCard()).toMatchTextContent('100');
    await expect.element(page.getByText('Top sources')).toBeVisible();
    await expect.element(page.getByText('Google')).toBeVisible();
  });

  it.each([false, true])('renders empty sources (mobile flag: %s)', async (mobile) => {
    await page.viewport(390, 844);
    onTestFinished(() => page.viewport(1280, 800));
    seedEmptyPostAnalyticsWorld();
    await renderAdminApp(`/posts/analytics/${POST_ID}/growth`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Mobile: mobile, admin7Design: false },
    });

    await expect.element(postAnalyticsScreen.membersCard()).toMatchTextContent('Free members');
    await expect.element(postAnalyticsScreen.membersCard()).toMatchTextContent('0');
    await expect
      .element(postAnalyticsScreen.topSourcesCard())
      .toMatchTextContent('No sources data available');
    if (mobile) {
      const card = postAnalyticsScreen.topSourcesCard();
      const cardBounds = card.element().getBoundingClientRect();
      const headingBounds = card
        .getByRole('heading', { name: /No sources data available/ })
        .element()
        .getBoundingClientRect();
      expect(
        Math.abs(
          (cardBounds.left + cardBounds.right) / 2 - (headingBounds.left + headingBounds.right) / 2,
        ),
      ).toBeLessThan(1);
    }
  });

  it('links the members KPI to the members list filtered to this post', async () => {
    seedEmptyPostAnalyticsWorld();
    const membersApi = fakeMembers([]);
    // The filter bar resolves attribution ids to post/page titles.
    fakeAdminEndpoint('GET', /^\/pages\//, {
      pages: [],
      meta: { pagination: { page: 1, limit: 25, pages: 1, total: 0, next: null, prev: null } },
    });
    await renderAdminApp(`/posts/analytics/${POST_ID}/growth`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.membersCard()).toMatchTextContent('Free members');
    await postAnalyticsScreen.freeMembersViewMembersButton().click();

    // The members screen re-serializes the handed-over filter clauses.
    await expect.poll(currentRoute).toMatch(/^\/members\?/);
    await expect(membersApi).toHaveSentFilter(`conversion:-'${POST_ID}'+signup:'${POST_ID}'`);
    await expect.element(membersScreen.noResults()).toBeVisible();
  });
});

describe('Post analytics newsletter', () => {
  it('fills the Admin 7 link cell with the focused URL editor', async () => {
    seedPostAnalyticsWorld();
    fakeAdminStats.memberCount();
    fakeAdminStats.newsletterBasic();
    fakeAdminStats.newsletterClicks();
    await renderAdminApp(`/posts/analytics/${POST_ID}/newsletter`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });

    await page.getByRole('button', { name: 'Edit link', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Link URL' });
    await expect.element(input).toHaveFocus();
    const cell = input.element().closest('td')!;
    const update = page.getByRole('button', { name: 'Update', exact: true }).element();
    const padding = getComputedStyle(cell);
    const bounds = cell.getBoundingClientRect();
    expect(input.element().getBoundingClientRect().left).toBeCloseTo(
      bounds.left + parseFloat(padding.paddingLeft),
      0,
    );
    expect(update.getBoundingClientRect().right).toBeCloseTo(
      bounds.right - parseFloat(padding.paddingRight),
      0,
    );
  });

  it('hides the feedback date label on empty Admin 7 feedback tabs', async () => {
    seedPostAnalyticsWorld({ count: { clicks: 60, positive_feedback: 0, negative_feedback: 1 } });
    fakeAdminStats.memberCount();
    fakeAdminStats.newsletterBasic();
    fakeAdminStats.newsletterClicks();
    fakeAdminEndpoint('GET', new RegExp(`^/feedback/${POST_ID}/`), { feedback: [] });
    await renderAdminApp(`/posts/analytics/${POST_ID}/newsletter`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Design: true },
    });
    const card = page.getByTestId('newsletter-feedback-card');
    await expect.element(card).toMatchTextContent('No positive feedback yet');
    expect(card.getByText('Date', { exact: true })).not.toBeInTheDocument();
    await expect.element(card.getByRole('tab', { name: /Less like this/ })).toBeVisible();
  });

  it.each([320, 390, 820])('fits newsletter links and feedback at %spx', async (width) => {
    await page.viewport(width, 1000);
    onTestFinished(() => page.viewport(1280, 800));
    seedPostAnalyticsWorld({ count: { clicks: 60, positive_feedback: 3, negative_feedback: 1 } });
    fakeAdminStats.newsletterBasic([
      {
        post_id: POST_ID,
        post_title: 'Attack of the Clones',
        send_date: `${daysAgo(10)}T10:00:00.000Z`,
        sent_to: 1000,
        total_opens: 400,
      },
    ]);
    fakeAdminStats.newsletterClicks([{ post_id: POST_ID, total_clicks: 60, email_count: 1000 }]);
    fakeAdminEndpoint('GET', new RegExp(`^/feedback/${POST_ID}/`), {
      feedback: [
        {
          id: 'feedback-1',
          score: 1,
          created_at: '2026-12-01T12:00:00Z',
          member: {
            id: 'member-1',
            name: 'A reader with a particularly long name',
            email: 'reader@example.com',
            avatar_image: null,
          },
        },
      ],
    });
    fakeAdminEndpoint('GET', /^\/links\//, {
      links: [
        {
          post_id: POST_ID,
          link: {
            link_id: 'link-long',
            from: '/r/long',
            to: 'https://example.com/a-particularly-long-link-that-needs-to-wrap-on-mobile',
            edited: false,
          },
          count: { clicks: 10 },
        },
      ],
      meta: {},
    });
    await renderAdminApp(`/posts/analytics/${POST_ID}/newsletter`, {
      boot: webAnalyticsBootOverrides(),
      labs: { admin7Mobile: true, admin7Design: false },
    });
    const ringSelector = '.recharts-radial-bar-background-sector';
    await expect
      .poll(() =>
        Array.from(document.querySelectorAll<SVGTSpanElement>('svg tspan'))
          .filter((label) => label.ownerSVGElement?.querySelector(ringSelector))
          .map((label) => label.textContent),
      )
      .toEqual(expect.arrayContaining(['Sent', 'Open rate', 'Click rate']));
    for (const ring of document.querySelectorAll<SVGGraphicsElement>(ringSelector)) {
      const bounds = ring.getBoundingClientRect();
      const svg = ring.ownerSVGElement!;
      const chart = svg.getBoundingClientRect();
      const column = svg.closest('[data-chart]')!.parentElement!.getBoundingClientRect();
      expect(bounds.left).toBeGreaterThanOrEqual(chart.left - 1);
      expect(bounds.right).toBeLessThanOrEqual(chart.right + 1);
      expect(chart.left).toBeGreaterThanOrEqual(column.left - 1);
      expect(chart.right).toBeLessThanOrEqual(column.right + 1);
    }

    for (const id of ['newsletter-clicks-card', 'newsletter-feedback-card']) {
      const card = page.getByTestId(id);
      await expect.element(card).toBeVisible();
      await expect
        .element(card)
        .toMatchTextContent(id.includes('clicks') ? 'example.com' : 'A reader with');
      expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
    }
    await page.getByRole('button', { name: 'Edit link', exact: true }).click();
    const input = page.getByRole('textbox').last();
    await expect
      .element(input)
      .toHaveValue('https://example.com/a-particularly-long-link-that-needs-to-wrap-on-mobile');
    const card = page.getByTestId('newsletter-clicks-card');
    expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);

    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await expect
      .element(page.getByRole('button', { name: 'Edit link', exact: true }))
      .toBeVisible();
  });

  it('renders the seeded email performance', async () => {
    seedPostAnalyticsWorld();
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/`), { posts: [seededPost()] });
    const basicStats = {
      post_id: POST_ID,
      post_title: 'Attack of the Clones',
      send_date: `${daysAgo(10)}T10:00:00.000Z`,
      sent_to: 1000,
      total_opens: 400,
    };
    fakeAdminStats.newsletterBasic([basicStats]);
    fakeAdminStats.newsletterClicks([
      {
        post_id: POST_ID,
        total_clicks: 60,
        email_count: 1000,
      },
    ]);
    await renderAdminApp(`/posts/analytics/${POST_ID}/newsletter`, {
      boot: webAnalyticsBootOverrides(),
    });

    await expect.element(postAnalyticsScreen.postTitle('Attack of the Clones')).toBeVisible();
    // The funnel KPI labels also appear inside the radial chart's svg; take the KPI card's.
    await expect.element(page.getByText('Sent', { exact: true }).first()).toBeVisible();
    await expect.element(page.getByText('1,000').first()).toBeVisible();
    await expect.element(page.getByText('400').first()).toBeVisible();
  });
});
