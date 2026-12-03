import { beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { focusManager } from '@tanstack/react-query';

import {
  currentRoute,
  currentUserResponse,
  browseResponse,
  fakeAdminEndpoint,
  fakeLabels,
  fakePages,
  fakePosts,
  fakePostsListScreen,
  fakeTiers,
  label,
  newsletter,
  post,
  fakeAdminStats,
  renderAdminApp,
  settingsResponse,
  settleRequests,
  staffRole,
  tag,
  tier,
} from '@test-utils/acceptance';
import { postsListScreen } from './posts-list.screen';

const EMAIL_ID = '64d623b64676110001e897ab';

const emailMetricsSettings = settingsResponse({
  settings: {
    email_track_opens: true,
    email_track_clicks: true,
    web_analytics_enabled: true,
    members_signup_access: 'all',
  },
});

/**
 * What a row says, and the two empty states. The strings themselves are
 * unit-tested in post-row-copy.test.ts; these check they reach the screen and
 * that the states switch correctly.
 */
beforeEach(() => {
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
});

describe('Posts list rows', () => {
  // The filter bar mounts with the screen and probes these to resolve any
  // author/tag slug in the URL into a name.
  beforeEach(() => {
    fakePostsListScreen();
  });

  it('shows the title, byline, primary tag and status', async () => {
    fakePosts([
      post({
        title: 'A published post',
        status: 'published',
        authors: [{ id: 'a1', name: 'Ada Lovelace' }],
        primary_tag: tag({ name: 'Engineering' }),
      }),
    ]);
    await renderAdminApp('/posts');

    const row = postsListScreen.listItems().first();
    await expect.element(row).toBeVisible();
    await expect.element(row).toHaveTextContent('A published post');
    await expect.element(row).toHaveTextContent('By Ada Lovelace');
    await expect.element(row).toHaveTextContent('Engineering');
    await expect.element(row).toHaveTextContent('Published');
  });

  // Scoped to one bucket: the fake doesn't implement NQL, so an unfiltered
  // render would serve these same posts to all three status queries.
  it('marks a featured post', async () => {
    fakePosts([
      post({ title: 'Featured one', status: 'published', featured: true }),
      post({ title: 'Ordinary one', status: 'published', featured: false }),
    ]);
    await renderAdminApp('/posts?type=published');

    await expect(postsListScreen.listItems()).toHaveCount(2);
    await expect(postsListScreen.featuredMarkers()).toHaveCount(1);
  });

  // The wording that would not survive a visual check.
  it("says a published post's newsletter failed", async () => {
    fakePosts([
      post({
        title: 'Failed send',
        status: 'published',
        email: { status: 'failed', email_count: 10, opened_count: 0 },
      }),
    ]);
    await renderAdminApp('/posts');

    await expect
      .element(postsListScreen.listItems().first())
      .toHaveTextContent('Published but failed to send newsletter');
  });

  it("does not say 'Sent' for an email-only post that failed", async () => {
    fakePosts([
      post({
        title: 'Failed email',
        status: 'sent',
        email: { status: 'failed', email_count: 10, opened_count: 0 },
      }),
    ]);
    await renderAdminApp('/posts?type=sent');

    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Failed to send newsletter');
    // A substring check alone would pass against "Sent - Failed to ...".
    await expect.element(row).not.toHaveTextContent(/(^|[^-])\bSent\b/);
  });

  it('links a row to the editor', async () => {
    const target = post({ title: 'Editable', status: 'draft' });
    fakePosts([target]);
    await renderAdminApp('/posts');

    await expect
      .element(postsListScreen.rowLink().first())
      .toHaveAttribute('href', `#/editor/post/${target.id}`);
  });

  it.each([false, true])('expands post hit areas with admin7Design %s', async (admin7Design) => {
    const target = post({ title: 'Expanded target', status: 'draft' });
    fakePosts([target]);
    await renderAdminApp('/posts', { labs: { admin7Design } });

    const row = postsListScreen.listItems().first();
    const link = postsListScreen.rowLink().first();
    await expect.element(link).toBeVisible();

    await expect
      .poll(() => {
        const bounds = row.element().getBoundingClientRect();
        const y = bounds.top + bounds.height / 2;
        return [bounds.left - 8, bounds.right + 8].every(
          (x) => document.elementFromPoint(x, y)?.closest('a') === link.element(),
        );
      })
      .toBe(true);
  });

  describe('as a Contributor', () => {
    const asContributor = () => {
      const me = currentUserResponse();
      me.users[0].roles = [staffRole({ name: 'Contributor' })];
      me.users[0].slug = 'contrib';
      return { boot: { browseMe: { response: me } } };
    };

    it('links a published post out to the site instead of the editor', async () => {
      const target = post({
        title: 'Live post',
        status: 'published',
        url: 'https://example.com/live-post/',
      });
      fakePosts([target]);
      await renderAdminApp('/posts?type=published', asContributor());

      const link = postsListScreen.rowLink().first();
      await expect.element(link).toHaveAttribute('href', 'https://example.com/live-post/');
      await expect.element(link).toHaveAttribute('target', '_blank');
    });

    // Only status === 'published' counts as published, so an
    // email-only post still opens in the editor.
    it('still links an email-only post to the editor', async () => {
      const target = post({ title: 'Email only', status: 'sent' });
      fakePosts([target]);
      await renderAdminApp('/posts?type=sent', asContributor());

      await expect
        .element(postsListScreen.rowLink().first())
        .toHaveAttribute('href', `#/editor/post/${target.id}`);
    });

    it('links a draft to the editor', async () => {
      const target = post({ title: 'My draft', status: 'draft' });
      fakePosts([target]);
      await renderAdminApp('/posts?type=draft', asContributor());

      await expect
        .element(postsListScreen.rowLink().first())
        .toHaveAttribute('href', `#/editor/post/${target.id}`);
    });
  });

  it('links a page row to the page editor', async () => {
    const target = post({ title: 'A page', status: 'draft' });
    fakePages([target]);
    await renderAdminApp('/pages');

    await expect
      .element(postsListScreen.rowLink().first())
      .toHaveAttribute('href', `#/editor/page/${target.id}`);
  });

  it('renders page metrics without linking to post analytics', async () => {
    fakePages([post({ title: 'A tracked page', status: 'published' })]);
    await renderAdminApp('/pages?type=published', {
      boot: {
        browseSettings: {
          response: settingsResponse({ settings: { web_analytics_enabled: true } }),
        },
      },
    });

    const visitors = postsListScreen.metricCell('Visitors');
    await expect.element(visitors).toBeVisible();
    await expect.element(visitors).not.toHaveAttribute('href');
  });
});

describe('Posts list email sending status', () => {
  beforeEach(() => {
    fakePostsListScreen();
  });

  it('shows preparing progress and hides only email metrics', async () => {
    fakePosts([
      post({
        id: 'preparing-post',
        title: 'Preparing post',
        status: 'published',
        email: {
          id: EMAIL_ID,
          status: 'pending',
          email_count: 1000,
          opened_count: 0,
          track_opens: true,
          track_clicks: true,
        },
        count: { clicks: 0, positive_feedback: 0, negative_feedback: 0 },
      }),
    ]);
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, {
      email_statuses: [
        {
          id: EMAIL_ID,
          sending: {
            status: 'preparing',
            progress: { completed: 250, total: 1000, estimated_seconds_remaining: 30 },
          },
        },
      ],
    });

    await renderAdminApp('/posts?type=published', {
      boot: { browseSettings: { response: emailMetricsSettings } },
    });

    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Preparing emails · 250 of 1,000');
    await expect.element(row).not.toHaveTextContent('minute');
    await expect.element(row).not.toHaveTextContent('Published and sent');
    await expect.element(row.getByLabelText(/Visitors/)).toBeVisible();
    await expect.element(row.getByLabelText(/Sent/)).not.toBeInTheDocument();
    await expect.element(row.getByLabelText(/Opens/)).not.toBeInTheDocument();
    await expect.element(row.getByLabelText(/Clicks/)).not.toBeInTheDocument();
    await expect.element(row.getByRole('status')).not.toBeInTheDocument();
  });

  it('shows coarse sending copy through a transient error and recovers on focus', async () => {
    fakePosts([
      post({
        id: 'sending-post',
        title: 'Sending post',
        status: 'published',
        email: { id: EMAIL_ID, status: 'submitting', email_count: 1000, opened_count: 0 },
      }),
    ]);
    const failedStatusApi = fakeAdminEndpoint(
      'GET',
      `/emails/${EMAIL_ID}/status/`,
      { errors: [{ message: 'Bad gateway' }] },
      { status: 502 },
    );

    await renderAdminApp('/posts?type=published');

    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Sending emails');
    await expect.element(row).not.toHaveTextContent('Published and sent');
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
            progress: { completed: 500, total: 1000, estimated_seconds_remaining: null },
          },
        },
      ],
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await expect.poll(() => recoveredStatusApi.requests.length).toBeGreaterThan(0);
    await expect.element(row).toHaveTextContent('Sending emails · 500 of 1,000');
    focusManager.setFocused(undefined);
  });

  it('refreshes the post and restores settled copy and metrics after sending', async () => {
    const sendingPost = post({
      id: 'completed-post',
      title: 'Completed post',
      status: 'published',
      email: {
        id: EMAIL_ID,
        status: 'submitting',
        email_count: 0,
        opened_count: 0,
        track_opens: true,
        track_clicks: true,
      },
      count: { clicks: 0, positive_feedback: 0, negative_feedback: 0 },
    });
    const submittedPost = post({
      ...sendingPost,
      email: {
        ...sendingPost.email!,
        status: 'submitted',
        email_count: 1000,
        opened_count: 400,
      },
      count: { clicks: 60, positive_feedback: 0, negative_feedback: 0 },
    });
    let sendingComplete = false;
    const postsApi = fakePosts(() => [sendingComplete ? submittedPost : sendingPost]);
    let statusRequestCount = 0;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => {
      statusRequestCount += 1;
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: sendingComplete
              ? {
                  status: 'submitted',
                  progress: { completed: 1000, total: 1000, estimated_seconds_remaining: 0 },
                }
              : {
                  status: 'submitting',
                  progress: { completed: 500, total: 1000, estimated_seconds_remaining: null },
                },
          },
        ],
      };
    });

    await renderAdminApp('/posts?type=published', {
      boot: { browseSettings: { response: emailMetricsSettings } },
    });

    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Sending emails · 500 of 1,000');
    await expect.element(row.getByLabelText(/Sent/)).not.toBeInTheDocument();

    sendingComplete = true;
    const pendingStatusRequestCount = statusRequestCount;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(pendingStatusRequestCount);
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(1);
    await expect.element(row).toHaveTextContent('Published and sent');
    await expect.element(row).not.toHaveTextContent('Sending emails');
    await expect.element(row.getByLabelText(/Opens/)).toHaveTextContent('40%');
    await expect.element(row.getByLabelText(/Clicks/)).toHaveTextContent('6%');
  });

  it('uses the existing failure state when polling reports a failure', async () => {
    const sendingPost = post({
      id: 'failed-post',
      title: 'Failed post',
      status: 'published',
      email: { id: EMAIL_ID, status: 'submitting', email_count: 0, opened_count: 0 },
    });
    let sendingFailed = false;
    const postsApi = fakePosts(() => [
      sendingFailed
        ? post({
            ...sendingPost,
            email: { ...sendingPost.email!, status: 'failed', error: 'The send failed.' },
          })
        : sendingPost,
    ]);
    let statusRequestCount = 0;
    fakeAdminEndpoint('GET', `/emails/${EMAIL_ID}/status/`, () => {
      statusRequestCount += 1;
      return {
        email_statuses: [
          {
            id: EMAIL_ID,
            sending: sendingFailed
              ? {
                  status: 'failed',
                  failed_during: 'submitting',
                  progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
                }
              : {
                  status: 'submitting',
                  progress: { completed: 250, total: 1000, estimated_seconds_remaining: null },
                },
          },
        ],
      };
    });

    await renderAdminApp('/posts?type=published');
    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Sending emails');

    sendingFailed = true;
    const pendingStatusRequestCount = statusRequestCount;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(pendingStatusRequestCount);
    await expect.element(row).toHaveTextContent('Published but failed to send newsletter');
    await expect.element(row).not.toHaveTextContent('Emails failed to send');
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(1);
  });

  it('falls back to the existing row when the status endpoint is unavailable', async () => {
    fakePosts([
      post({
        id: 'unsupported-post',
        title: 'Unsupported post',
        status: 'published',
        email: { id: EMAIL_ID, status: 'submitting', email_count: 1000, opened_count: 0 },
      }),
    ]);
    const statusApi = fakeAdminEndpoint(
      'GET',
      `/emails/${EMAIL_ID}/status/`,
      { errors: [{ message: 'Resource not found' }] },
      { status: 404 },
    );

    const app = await renderAdminApp('/posts?type=published');

    const row = postsListScreen.listItems().first();
    await expect.element(row).toHaveTextContent('Published and sent');
    await expect.element(row).not.toHaveTextContent('Sending emails');
    await expect.poll(() => statusApi.requests.length).toBe(1);
    await app.unmount();
  });

  it('polls every concurrently active email independently', async () => {
    const firstEmailId = '64d623b64676110001e897a1';
    const secondEmailId = '64d623b64676110001e897a2';
    fakePosts([
      post({
        id: 'first-active-post',
        title: 'First active post',
        status: 'published',
        email: { id: firstEmailId, status: 'submitting', email_count: 1000, opened_count: 0 },
      }),
      post({
        id: 'second-active-post',
        title: 'Second active post',
        status: 'sent',
        email_only: true,
        email: { id: secondEmailId, status: 'pending', email_count: 2000, opened_count: 0 },
      }),
    ]);
    const firstStatusApi = fakeAdminEndpoint('GET', `/emails/${firstEmailId}/status/`, {
      email_statuses: [
        {
          id: firstEmailId,
          sending: {
            status: 'submitting',
            progress: { completed: 100, total: 1000, estimated_seconds_remaining: null },
          },
        },
      ],
    });
    const secondStatusApi = fakeAdminEndpoint('GET', `/emails/${secondEmailId}/status/`, {
      email_statuses: [
        {
          id: secondEmailId,
          sending: {
            status: 'preparing',
            progress: { completed: 200, total: 2000, estimated_seconds_remaining: null },
          },
        },
      ],
    });

    await renderAdminApp('/posts?type=published');

    await expect.element(postsListScreen.listItems().nth(0)).toHaveTextContent('100 of 1,000');
    await expect.element(postsListScreen.listItems().nth(1)).toHaveTextContent('200 of 2,000');
    await expect.poll(() => firstStatusApi.requests.length).toBeGreaterThan(0);
    await expect.poll(() => secondStatusApi.requests.length).toBeGreaterThan(0);
  });
});

describe('Posts list empty states', () => {
  // The filter bar mounts with the screen and probes these to resolve any
  // author/tag slug in the URL into a name.
  beforeEach(() => {
    fakePostsListScreen();
  });

  it('invites you to write when there is nothing at all', async () => {
    fakePosts([]);
    await renderAdminApp('/posts');

    await expect.element(postsListScreen.emptyCold()).toBeVisible();
    await expect.element(postsListScreen.emptyCold()).toHaveTextContent('Start creating content');
  });

  it('uses the page wording on the pages screen', async () => {
    fakePages([]);
    await renderAdminApp('/pages');

    await expect
      .element(postsListScreen.emptyCold())
      .toHaveTextContent('Tell the world about yourself');
  });

  it('offers a way back when a filter matched nothing', async () => {
    fakePosts([]);
    await renderAdminApp('/posts?type=draft');

    await expect.element(postsListScreen.emptyFiltered()).toBeVisible();
    await expect
      .element(postsListScreen.emptyFiltered())
      .toHaveTextContent('No posts match the current filter');
  });

  // "Show all posts" resets the filters but deliberately not the
  // sort, so a chosen order survives.
  it('clears the filters but keeps the sort when taking that way back', async () => {
    fakePosts([]);
    await renderAdminApp('/posts?type=draft&tag=news&order=published_at+asc');

    await postsListScreen.showAllButton('posts').click();

    await expect.poll(currentRoute).toBe('/posts?order=published_at+asc');
  });

  // Sorting is not filtering: `order` is excluded from this check, so
  // re-sorting an empty list still offers "write your first post".
  it('treats a sort-only URL as unfiltered', async () => {
    fakePosts([]);
    await renderAdminApp('/posts?order=published_at+asc');

    await expect.element(postsListScreen.emptyCold()).toBeVisible();
  });

  /**
   * The trailing button. Which of the three it is depends on the post *and*
   * the signed-in role, and getting it wrong sends people somewhere they
   * can't act — a contributor into an editor they have no rights to, or an
   * author to an analytics screen they can't open.
   */
});

describe('Posts list trailing action button', () => {
  beforeEach(() => {
    fakePostsListScreen();
  });

  const settingsWithTracking = {
    settings: [
      { key: 'email_track_opens', value: true },
      { key: 'members_signup_access', value: 'all' },
    ],
  };

  const emailedPost = post({
    title: 'A sent post',
    status: 'published',
    email: { opened_count: 5, email_count: 10, track_opens: true, track_clicks: false },
  });

  function asRole(name: 'Administrator' | 'Author' | 'Contributor', slug: string) {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name })];
    me.users[0].slug = slug;
    return { boot: { browseMe: { response: me } } };
  }

  it('goes to analytics for an admin on a post with newsletter engagement', async () => {
    fakeAdminEndpoint('GET', /^\/settings\//, settingsWithTracking);
    fakePosts([emailedPost]);
    await renderAdminApp('/posts?type=published', asRole('Administrator', 'admin-user'));

    const action = postsListScreen.rowAction().first();
    await expect.element(action).toHaveAccessibleName('Post analytics');
    await expect.element(action).toHaveAttribute('href', `#/posts/analytics/${emailedPost.id}`);
    await expect.element(action).not.toHaveAttribute('title');
    await action.hover();
    expect(action.element()).toHaveAttribute('data-state', 'closed');
    await expect.element(postsListScreen.actionTooltip('Post analytics')).toBeVisible();
  });

  // Same post, lesser role: the analytics screen needs Owner or Administrator.
  it('falls back to the editor for an author', async () => {
    fakeAdminEndpoint('GET', /^\/settings\//, settingsWithTracking);
    fakePosts([emailedPost]);
    await renderAdminApp('/posts?type=published', asRole('Author', 'an-author'));

    const action = postsListScreen.rowAction().first();
    await expect.element(action).toHaveAccessibleName('Edit');
    await expect.element(action).toHaveAttribute('href', `#/editor/post/${emailedPost.id}`);
  });

  it('links a contributor out to the live post', async () => {
    const published = post({
      title: 'Live one',
      status: 'published',
      url: 'https://example.com/live/',
    });
    fakePosts([published]);
    await renderAdminApp('/posts?type=published', asRole('Contributor', 'a-contributor'));

    const action = postsListScreen.rowAction().first();
    await expect.element(action).toHaveAccessibleName('View post');
    await expect.element(action).toHaveAttribute('href', 'https://example.com/live/');
    await expect.element(action).toHaveAttribute('target', '_blank');
  });

  it('goes to the editor on a page, which has no analytics screen', async () => {
    const page = post({ title: 'About', status: 'published' });
    fakePages([page]);
    await renderAdminApp('/pages?type=published', asRole('Administrator', 'admin-user'));

    const action = postsListScreen.rowAction().first();
    await expect.element(action).toHaveAccessibleName('Edit');
    await expect.element(action).toHaveAttribute('href', `#/editor/page/${page.id}`);
    await expect.element(action).not.toHaveAttribute('title');
    await action.hover();
    expect(action.element()).toHaveAttribute('data-state', 'closed');
    await expect.element(postsListScreen.actionTooltip('Edit')).toBeVisible();
  });
});

/**
 * The hover panel is the whole visible half of the metrics feature, and until
 * now nothing rendered it: the contents were asserted against the pure
 * `getPostMetricTooltip`, so the trigger could have stopped cloning onto the
 * anchor, or the portal could have broken, with every test still green.
 */
describe('Posts list metric hover panels', () => {
  beforeEach(() => {
    fakePostsListScreen();
  });

  it('opens the newsletter breakdown on hovering a metric', async () => {
    fakeAdminEndpoint('GET', /^\/settings\//, {
      settings: [
        { key: 'email_track_opens', value: true },
        { key: 'members_signup_access', value: 'all' },
      ],
    });
    fakePosts([
      post({
        title: 'A sent post',
        status: 'published',
        email: { opened_count: 60, email_count: 200, track_opens: true, track_clicks: false },
      }),
    ]);
    await renderAdminApp('/posts?type=published');

    // The column shows the rate; the panel underneath shows raw counts.
    await expect.element(postsListScreen.metricCell('Opens')).toHaveTextContent('30%');
    await postsListScreen.metricCell('Opens').hover();

    const panel = postsListScreen.metricPanel();
    await expect.element(panel).toBeVisible();
    await expect.element(panel).toHaveTextContent('Newsletter performance');
    await expect.element(panel).toHaveTextContent('Sent');
    await expect.element(panel).toHaveTextContent('200');
    await expect.element(panel).toHaveTextContent('60');
  });
});

/**
 * Who a scheduled email goes to. The wording is unit-tested in
 * post-row-copy.test.ts and scheduled-audience.test.ts; these check the count
 * and the tooltip reach the real row, that names are asked for only once
 * the tooltip opens, and that the tooltip stays bounded.
 */
describe('Posts list scheduled audience', () => {
  const PUBLISH_AT = '2099-08-05T09:00:00.000Z';
  /** The tooltip's one-second open delay, plus room for the name lookups. */
  const TOOLTIP_WAIT = 3000;
  const WEEKLY = newsletter({ id: 'n1', name: 'Weekly', slug: 'weekly', visibility: 'members' });
  const BRONZE = tier({ id: 't-bronze', name: 'Bronze', slug: 'bronze' });
  const SILVER = tier({ id: 't-silver', name: 'Silver', slug: 'silver' });
  const GOLD = tier({ id: 't-gold', name: 'Gold', slug: 'gold' });

  const scheduled = (emailSegment: string) =>
    post({
      title: 'Scheduled one',
      status: 'scheduled',
      published_at: PUBLISH_AT,
      newsletter: WEEKLY,
      email_segment: emailSegment,
    });

  /** Serves a members count of `total` for any newsletter-scoped filter. */
  function fakeRecipientCount(total: number) {
    return fakeAdminEndpoint('GET', /^\/members\/\?.*filter=newsletters/, {
      ...browseResponse('members', [], { limit: 1 }),
      meta: { pagination: { page: 1, limit: 1, pages: total, total, next: null, prev: null } },
    });
  }

  /** Answers a label browse the way Ghost does: matching slugs, A to Z, paged. */
  function fakeLabelsBySlug(labels: ReturnType<typeof label>[]) {
    return fakeLabels(({ filter }) => {
      const slugs =
        /^slug:\[(.*)\]$/
          .exec(filter ?? '')?.[1]
          .split(',')
          .map((slug) => slug.replace(/^'|'$/g, '')) ?? [];
      return labels
        .filter((item) => slugs.includes(item.slug))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  beforeEach(() => {
    fakePostsListScreen();
  });

  it('counts a specific audience and names its tiers and labels on hover', async () => {
    const countApi = fakeRecipientCount(290);
    const tiersApi = fakeTiers([BRONZE, SILVER, GOLD]);
    const labelsApi = fakeLabelsBySlug([
      label({ name: 'VIP', slug: 'vip' }),
      label({ name: 'Press', slug: 'press' }),
      label({ name: 'Beta testers', slug: 'beta-testers' }),
    ]);
    fakePosts([
      scheduled('tier:gold,tier:silver,label:vip,label:press,label:beta-testers,label:gone'),
    ]);
    await renderAdminApp('/posts?type=scheduled');

    const row = postsListScreen.listItems().first();
    await row.hover();
    await expect
      .element(row)
      .toHaveTextContent(
        /Scheduled to be published and sent to 290 specific members of Weekly at \d\d:\d\d \(UTC[^)]*\) on 05 Aug 2099/,
      );
    await expect.element(row).not.toHaveTextContent(/tier:|label:|gold|vip/i);
    expect(new URL(countApi.lastRequest?.url ?? '').searchParams.get('filter')).toBe(
      'newsletters.slug:weekly+email_disabled:0+(tier:gold,tier:silver,label:vip,label:press,label:beta-testers,label:gone)',
    );

    // Names are only looked up once the tooltip opens.
    expect(tiersApi.requests).toHaveLength(0);
    expect(labelsApi.requests).toHaveLength(0);

    const audienceTrigger = postsListScreen.audienceTrigger();
    await expect.element(audienceTrigger).toHaveTextContent('290 specific members');
    expect(getComputedStyle(audienceTrigger.element()).textDecorationLine).toContain('underline');
    expect(getComputedStyle(audienceTrigger.element()).textDecorationStyle).toBe('dotted');
    await postsListScreen.hoverAudience();
    const panel = postsListScreen.audiencePanel();
    // The tooltip waits a second before opening, like the header's.
    await expect.element(panel, { timeout: TOOLTIP_WAIT }).toBeVisible();
    // Tiers in the site's order; labels A to Z, three named and the deleted one counted.
    await expect
      .element(panel)
      .toHaveTextContent(/^Tiers: Silver, GoldLabels: Beta testers, Press, VIP and 1 more$/);

    expect(tiersApi.lastRequest?.filter).toBe('type:paid');
    expect(tiersApi.lastRequest?.limit).toBe('all');
    expect(labelsApi.lastRequest?.filter).toBe("slug:['vip','press','beta-testers','gone']");
    expect(labelsApi.lastRequest?.order).toBe('name asc');
    expect(labelsApi.lastRequest?.limit).toBe(3);
  });

  it('names the segments of a specific audience on hover, in the site order', async () => {
    const countApi = fakeRecipientCount(75);
    fakeAdminEndpoint('GET', '/segments/', {
      segments: [
        { id: 's1', name: 'Engaged', slug: 'engaged', filter: 'email_open_rate:>50' },
        { id: 's2', name: 'Lapsed', slug: 'lapsed', filter: 'last_seen_at:<2099-01-01' },
      ],
    });
    fakeLabelsBySlug([label({ name: 'VIP', slug: 'vip' })]);
    fakePosts([scheduled('segment:lapsed,segment:engaged,label:vip')]);
    await renderAdminApp('/posts?type=scheduled');

    const row = postsListScreen.listItems().first();
    await row.hover();
    await expect.element(row).toHaveTextContent(/sent to 75 specific members of Weekly/);
    expect(new URL(countApi.lastRequest?.url ?? '').searchParams.get('filter')).toBe(
      'newsletters.slug:weekly+email_disabled:0+(segment:lapsed,segment:engaged,label:vip)',
    );

    await postsListScreen.hoverAudience();
    await expect
      .element(postsListScreen.audiencePanel(), { timeout: TOOLTIP_WAIT })
      .toHaveTextContent(/^Segments: Engaged, LapsedLabel: VIP$/);
  });

  it('loads every capped tier page before naming the audience', async () => {
    fakeRecipientCount(12);
    const tiersApi = fakeAdminEndpoint('GET', /^\/tiers\/\?/, ({ url }) => {
      const pageNumber = Number(new URL(url).searchParams.get('page') ?? '1');
      return browseResponse('tiers', [BRONZE, GOLD], { page: pageNumber, limit: 1 });
    });
    fakePosts([scheduled('tier:gold')]);
    await renderAdminApp('/posts?type=scheduled');

    await postsListScreen.listItems().first().hover();
    await postsListScreen.hoverAudience();

    const panel = postsListScreen.audiencePanel();
    await expect.element(panel, { timeout: TOOLTIP_WAIT }).toBeVisible();
    await expect.element(panel).toHaveTextContent('Tier: Gold');
    await expect
      .poll(() =>
        tiersApi.requests.map((request) => new URL(request.url).searchParams.get('page') ?? '1'),
      )
      .toEqual(['1', '2']);
  });

  it('does not create an oversized label lookup URL', async () => {
    fakeRecipientCount(12);
    const labelsApi = fakeLabelsBySlug([]);
    const labelSlugs = Array.from({ length: 50 }, (_, index) => `label-${index}-${'x'.repeat(30)}`);
    fakePosts([scheduled(labelSlugs.map((slug) => `label:${slug}`).join(','))]);
    await renderAdminApp('/posts?type=scheduled');

    await postsListScreen.listItems().first().hover();
    await postsListScreen.hoverAudience();

    const panel = postsListScreen.audiencePanel();
    await expect.element(panel, { timeout: TOOLTIP_WAIT }).toBeVisible();
    await expect.element(panel).toHaveTextContent('50 labels');
    expect(labelsApi.requests).toHaveLength(0);
  });

  it('reveals the audience trigger on row focus and opens the breakdown only when it is focused', async () => {
    fakeRecipientCount(12);
    const tiersApi = fakeTiers([GOLD]);
    fakePosts([scheduled('tier:gold')]);
    await renderAdminApp('/posts?type=scheduled');

    const rowLink = postsListScreen.rowLink();
    await expect.element(rowLink).toBeVisible();
    rowLink.element().focus();
    await new Promise((resolve) => {
      window.setTimeout(resolve, 1100);
    });

    const trigger = postsListScreen.audienceTrigger();
    await expect.element(trigger).toBeVisible();
    expect(tiersApi.requests).toHaveLength(0);

    await userEvent.keyboard('{Tab}');
    await expect.element(trigger).toHaveFocus();
    const panel = postsListScreen.audiencePanel();
    await expect.element(panel, { timeout: TOOLTIP_WAIT }).toBeVisible();
    await expect.element(panel).toHaveTextContent('Tier: Gold');
  });

  it('does not open the audience breakdown when the pointer is outside the audience phrase', async () => {
    fakeRecipientCount(12);
    const tiersApi = fakeTiers([GOLD]);
    fakePosts([scheduled('tier:gold')]);
    await renderAdminApp('/posts?type=scheduled');

    await postsListScreen.listItems().first().hover();
    await expect.element(postsListScreen.audienceTrigger()).toBeVisible();
    await new Promise((resolve) => {
      window.setTimeout(resolve, 1100);
    });

    expect(tiersApi.requests).toHaveLength(0);
  });

  it.each([
    ['all', 'all 1,240 members'],
    ['status:free', '1,240 free members'],
    ['status:-free', '1,240 paid members'],
    ['status:free,status:-free,label:vip', 'all 1,240 members'],
  ])('counts %s with no breakdown', async (segment, phrase) => {
    fakeRecipientCount(1240);
    fakePosts([scheduled(segment)]);
    await renderAdminApp('/posts?type=scheduled');

    const row = postsListScreen.listItems().first();
    await row.hover();
    await expect.element(row).toHaveTextContent(`to be published and sent to ${phrase} of Weekly`);
    expect(postsListScreen.audienceTrigger().elements()).toHaveLength(0);
  });

  it('leaves the number out when the count cannot be read', async () => {
    fakeAdminEndpoint(
      'GET',
      /^\/members\/\?.*filter=newsletters/,
      { errors: [{ message: 'Down' }] },
      { status: 500 },
    );
    fakePosts([scheduled('label:vip')]);
    await renderAdminApp('/posts?type=scheduled');

    const row = postsListScreen.listItems().first();
    await row.hover();
    await expect
      .element(row)
      .toHaveTextContent(/to be published and sent to specific members of Weekly at/);
  });

  it('counts tiers and labels instead of naming them when the names cannot be loaded', async () => {
    fakeRecipientCount(12);
    fakeAdminEndpoint('GET', /^\/tiers\/\?/, { errors: [{ message: 'Down' }] }, { status: 500 });
    fakeAdminEndpoint('GET', /^\/labels\/\?/, { errors: [{ message: 'Down' }] }, { status: 500 });
    fakePosts([scheduled('status:free,tier:gold,tier:silver,label:vip')]);
    await renderAdminApp('/posts?type=scheduled');

    await postsListScreen.listItems().first().hover();
    await postsListScreen.hoverAudience();

    await expect
      .element(postsListScreen.audiencePanel(), { timeout: TOOLTIP_WAIT })
      .toHaveTextContent(/^Free members2 tiers1 label$/);
  });

  it('stays at three lines for 7 tiers and 40 labels', async () => {
    const tiers = [
      'Bronze',
      'Silver',
      'Gold',
      'Platinum',
      'Founding member',
      'Student',
      'Nonprofit',
    ].map((name) => tier({ id: `t-${name}`, name, slug: name.toLowerCase().replace(/ /g, '-') }));
    const labels = [
      label({ name: 'Attended the 2025 Ghost Conference in Lisbon', slug: 'lisbon' }),
      ...Array.from({ length: 39 }, (_, index) =>
        label({ name: `Import batch ${index + 10}`, slug: `batch-${index}` }),
      ),
    ];
    fakeRecipientCount(4812);
    fakeTiers(tiers);
    fakeLabelsBySlug(labels);
    fakePosts([
      scheduled(
        [
          'status:free',
          ...tiers.map((item) => `tier:${item.slug}`),
          ...labels.map((item) => `label:${item.slug}`),
        ].join(','),
      ),
    ]);
    await renderAdminApp('/posts?type=scheduled');

    await postsListScreen.listItems().first().hover();
    await postsListScreen.hoverAudience();

    const panel = postsListScreen.audiencePanel();
    await expect
      .element(panel, { timeout: TOOLTIP_WAIT })
      .toHaveTextContent(
        /^Free membersAll paid tiersLabels: Attended the 2025 Ghost…, Import batch 10, Import batch 11 and 37 more$/,
      );
    expect(panel.element().parentElement?.getBoundingClientRect().width).toBeLessThanOrEqual(300);
  });
});
