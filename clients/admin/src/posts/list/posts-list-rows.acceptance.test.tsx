import { beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { focusManager } from '@tanstack/react-query';

import {
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakePages,
  fakePosts,
  fakePostsListScreen,
  post,
  fakeAdminStats,
  renderAdminApp,
  settingsResponse,
  settleRequests,
  staffRole,
  tag,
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
    await expect.element(row).toMatchTextContent('A published post');
    await expect.element(row).toMatchTextContent('By Ada Lovelace');
    await expect.element(row).toMatchTextContent('Engineering');
    await expect.element(row).toMatchTextContent('Published');
  });

  it('shows the planned publication time and delivery details for a scheduled post', async () => {
    const publishedAt = '2032-03-19T12:30:00.000Z';
    fakePosts([
      post({
        status: 'scheduled',
        published_at: publishedAt,
        updated_at: '2026-03-18T10:00:00.000Z',
      }),
    ]);
    await renderAdminApp('/posts?type=scheduled', { labs: { admin7Design: true } });
    const row = postsListScreen.listItems().first();
    await expect.element(row.getByText('Scheduled')).toBeVisible();
    const date = row.element().querySelector('time');
    expect(date?.dateTime).toBe(publishedAt);
    expect(date?.title).toContain('to be published');
  });

  it.each([false, true])(
    'keeps post editing and featured markers with admin7Design %s',
    async (admin7Design) => {
      const target = post({
        title: 'Weekly news',
        status: 'published',
        featured: true,
        authors: [{ id: 'one', name: 'Ada' }],
        primary_tag: tag({ name: 'Travel' }),
      });
      fakePosts([target]);
      await renderAdminApp('/posts?type=published', { labs: { admin7Design } });
      const row = postsListScreen.listItems().first();
      await expect
        .element(postsListScreen.rowLink().first())
        .toHaveAttribute('href', `#/editor/post/${target.id}`);
      await expect.element(row.getByLabelText('Featured')).toBeVisible();
      await expect.element(row.getByText('Published')).toBeVisible();
      if (admin7Design) {
        await expect.element(row).toMatchTextContent('By Ada in Travel');
      } else {
        await expect.element(row).toMatchTextContent('By Ada - in Travel');
        await expect.element(postsListScreen.rowAction().first()).toBeVisible();
      }
    },
  );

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
      .toMatchTextContent('Published but failed to send newsletter');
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
    await expect.element(row).toMatchTextContent('Failed to send newsletter');
    // A substring check alone would pass against "Sent - Failed to ...".
    await expect.element(row).not.toMatchTextContent(/(^|[^-])\bSent\b/);
  });

  it('links a row to the editor', async () => {
    const target = post({ title: 'Editable', status: 'draft' });
    fakePosts([target]);
    await renderAdminApp('/posts');

    await expect
      .element(postsListScreen.rowLink().first())
      .toHaveAttribute('href', `#/editor/post/${target.id}`);
  });

  it.each([false, true])(
    'matches post hit areas to the highlight with admin7Design %s',
    async (admin7Design) => {
      const target = post({ title: 'Row target', status: 'draft' });
      fakePosts([target]);
      await renderAdminApp('/posts', { labs: { admin7Design } });

      const row = postsListScreen.listItems().first();
      const link = postsListScreen.rowLink().first();
      await expect.element(link).toBeVisible();

      await expect
        .poll(() => {
          const bounds = row.element().getBoundingClientRect();
          const y = bounds.top + bounds.height / 2;
          const hitsLink = (x: number) =>
            document.elementFromPoint(x, y)?.closest('a') === link.element();
          return (
            hitsLink(bounds.left + 8) &&
            hitsLink(bounds.left - 8) === !admin7Design &&
            hitsLink(bounds.right + 8) === !admin7Design
          );
        })
        .toBe(true);
    },
  );

  describe('as a Contributor', () => {
    const asContributor = () => {
      const me = currentUserResponse();
      me.users[0].roles = [staffRole({ name: 'Contributor' })];
      me.users[0].slug = 'contrib';
      return { boot: { browseMe: { response: me } } };
    };

    it.each([false, true])(
      'links a published post offsite with admin7Design %s',
      async (admin7Design) => {
        const target = post({
          title: 'Live post',
          status: 'published',
          url: 'https://example.com/live-post/',
        });
        fakePosts([target]);
        await renderAdminApp('/posts?type=published', {
          ...asContributor(),
          labs: { admin7Design },
        });

        const link = postsListScreen.rowLink().first();
        await expect.element(link).toHaveAttribute('href', 'https://example.com/live-post/');
        await expect.element(link).toHaveAttribute('target', '_blank');
      },
    );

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

  it.each([false, true])('links to the page editor with admin7Design %s', async (admin7Design) => {
    const target = post({ title: 'A page', status: 'draft' });
    fakePages([target]);
    await renderAdminApp('/pages?type=draft', { labs: { admin7Design } });

    await expect
      .element(postsListScreen.rowLink().first())
      .toHaveAttribute('href', `#/editor/page/${target.id}`);
  });

  it.each(['posts', 'pages'] as const)(
    'aligns featured and ordinary titles on Admin 7 %s',
    async (resource) => {
      const browse = resource === 'pages' ? fakePages : fakePosts;
      browse([
        post({ title: 'Featured', featured: true, status: 'published' }),
        post({ title: 'Ordinary', featured: false, status: 'published' }),
      ]);
      await renderAdminApp(`/${resource}?type=published`, { labs: { admin7Design: true } });
      await expect(postsListScreen.rowLink()).toHaveCount(2);
      const [first, second] = postsListScreen.rowLink().elements();
      const star = postsListScreen.featuredMarkers().element().getBoundingClientRect();
      expect(first.getBoundingClientRect().left).toBe(second.getBoundingClientRect().left);
      expect(star.right).toBeLessThan(first.getBoundingClientRect().left);
    },
  );

  it.each([false, true])(
    'keeps page metrics unlinked with admin7Design %s',
    async (admin7Design) => {
      fakeAdminEndpoint('POST', '/stats/posts-visitor-counts/', {
        stats: [{ data: { visitor_counts: { about: 123 } } }],
      });
      fakePages([post({ uuid: 'about', title: 'A tracked page', status: 'published' })]);
      await renderAdminApp('/pages?type=published', {
        labs: { admin7Design },
        boot: {
          browseSettings: {
            response: settingsResponse({ settings: { web_analytics_enabled: true } }),
          },
        },
      });

      const row = postsListScreen.listItems().first();
      const visitors = admin7Design
        ? row.getByText('Visitors')
        : postsListScreen.metricCell('Visitors');
      await expect.element(visitors).toBeVisible();
      await expect.element(row.getByText('123')).toBeVisible();
      expect(visitors.element().closest('a')).toBeNull();
      if (admin7Design) {
        await expect.element(row.getByText('Published')).toBeVisible();
        await expect(postsListScreen.rowAction()).toHaveCount(0);
      }
    },
  );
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
    await expect.element(row).toMatchTextContent('Preparing emails · 250 of 1,000');
    await expect.element(row).not.toMatchTextContent('minute');
    await expect.element(row).not.toMatchTextContent('Published and sent');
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
    await expect.element(row).toMatchTextContent('Sending emails');
    await expect.element(row).not.toMatchTextContent('Published and sent');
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
    await expect.element(row).toMatchTextContent('Sending emails · 500 of 1,000');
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
    await expect.element(row).toMatchTextContent('Sending emails · 500 of 1,000');
    await expect.element(row.getByLabelText(/Sent/)).not.toBeInTheDocument();

    sendingComplete = true;
    const pendingStatusRequestCount = statusRequestCount;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(pendingStatusRequestCount);
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(1);
    await expect.element(row).toMatchTextContent('Published and sent');
    await expect.element(row).not.toMatchTextContent('Sending emails');
    await expect.element(row.getByLabelText(/Opens/)).toMatchTextContent('40%');
    await expect.element(row.getByLabelText(/Clicks/)).toMatchTextContent('6%');
  });

  it.each([false, true])('shows a polling failure with admin7Design %s', async (admin7Design) => {
    const expected = admin7Design ? 'Email failed' : 'Published but failed to send newsletter';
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

    await renderAdminApp('/posts?type=published', { labs: { admin7Design } });
    const row = postsListScreen.listItems().first();
    await expect.element(row).toMatchTextContent('Sending emails');
    await expect.element(row).not.toMatchTextContent('Published & sent');

    sendingFailed = true;
    const pendingStatusRequestCount = statusRequestCount;
    await expect
      .poll(() => statusRequestCount, { timeout: 3500 })
      .toBeGreaterThan(pendingStatusRequestCount);
    await expect.element(row).toMatchTextContent(expected);
    await expect.element(row).not.toMatchTextContent('Emails failed to send');
    await expect.poll(() => postsApi.requests.length).toBeGreaterThan(1);
  });

  it.each([false, true])(
    'falls back when the status endpoint is unavailable with admin7Design %s',
    async (admin7Design) => {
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

      const app = await renderAdminApp('/posts?type=published', { labs: { admin7Design } });

      const row = postsListScreen.listItems().first();
      await expect
        .element(row.getByText(admin7Design ? 'Published & sent' : 'Published and sent'))
        .toBeVisible();
      await expect.element(row).not.toMatchTextContent('Sending emails');
      await expect.poll(() => statusApi.requests.length).toBe(1);
      await app.unmount();
    },
  );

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

    await expect.element(postsListScreen.listItems().nth(0)).toMatchTextContent('100 of 1,000');
    await expect.element(postsListScreen.listItems().nth(1)).toMatchTextContent('200 of 2,000');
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
    await expect.element(postsListScreen.emptyCold()).toMatchTextContent('Start creating content');
  });

  it('uses the page wording on the pages screen', async () => {
    fakePages([]);
    await renderAdminApp('/pages');

    await expect
      .element(postsListScreen.emptyCold())
      .toMatchTextContent('Tell the world about yourself');
  });

  it('offers a way back when a filter matched nothing', async () => {
    fakePosts([]);
    await renderAdminApp('/posts?type=draft');

    await expect.element(postsListScreen.emptyFiltered()).toBeVisible();
    await expect
      .element(postsListScreen.emptyFiltered())
      .toMatchTextContent('No posts match the current filter');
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

  it('keeps the editor link and hides admin-only analytics links for authors in the editorial layout', async () => {
    fakeAdminEndpoint('GET', /^\/settings\//, settingsWithTracking);
    fakePosts([emailedPost]);
    await renderAdminApp('/posts?type=published', {
      ...asRole('Author', 'an-author'),
      labs: { admin7Design: true },
    });
    const row = postsListScreen.listItems().first();
    await expect.element(row.getByText('50%')).toBeVisible();
    await expect(row.getByRole('link')).toHaveCount(1);
    await expect
      .element(postsListScreen.rowLink().first())
      .toHaveAttribute('href', `#/editor/post/${emailedPost.id}`);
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

  const editorialOptions = {
    labs: { admin7Design: true },
    boot: {
      browseSettings: {
        response: settingsResponse({
          settings: {
            email_track_opens: true,
            email_track_clicks: true,
            members_track_sources: true,
            web_analytics_enabled: true,
            members_signup_access: 'all',
          },
        }),
      },
    },
  };

  it('opens each editorial breakdown on focus and groups the newsletter figures on hover', async () => {
    fakeAdminEndpoint('POST', '/stats/posts-visitor-counts/', {
      stats: [{ data: { visitor_counts: { weekly: 12804 } } }],
    });
    fakeAdminEndpoint('POST', '/stats/posts-member-counts/', {
      stats: [{ weekly: { free_members: 140, paid_members: 3 } }],
    });
    fakePosts([
      post({
        id: 'weekly',
        uuid: 'weekly',
        title: 'The weekly issue',
        status: 'published',
        feature_image: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
        email: { email_count: 100, opened_count: 68, track_opens: true, track_clicks: true },
        count: { clicks: 12, negative_feedback: 0, positive_feedback: 0 },
      }),
    ]);
    await renderAdminApp('/posts?type=published', editorialOptions);
    const row = postsListScreen.listItems().first();
    const analytics = row.getByRole('link', { name: /View analytics for The weekly issue/ });
    await expect.element(row.getByText('Published & sent')).toBeVisible();
    await expect(analytics).toHaveCount(3);
    await expect.element(analytics.first().getByText('12,804')).toBeVisible();
    await expect.element(analytics.last().getByText('143')).toBeVisible();
    const panel = postsListScreen.metricPanel();
    postsListScreen.rowLink().first().element().focus();
    for (const [index, title] of [
      'Web traffic',
      'Newsletter performance',
      'New members',
    ].entries()) {
      await userEvent.tab();
      await expect.element(analytics.nth(index)).toHaveFocus();
      await expect
        .element(analytics.nth(index))
        .toHaveAttribute('href', '#/posts/analytics/weekly');
      await expect.element(panel).toMatchTextContent(title);
    }
    postsListScreen.rowLink().first().element().focus();
    await expect.element(panel).not.toBeInTheDocument();
    await row.hover();
    await expect.element(row).not.toMatchTextContent(/sent to 100 members/i);
    const opens = analytics.nth(1).getByText('68%');
    const clicks = analytics.nth(1).getByText('12%');
    await opens.hover();
    await expect.element(panel).toMatchTextContent('Newsletter performance');
    await expect.element(panel).toMatchTextContent(/Sent\s*100/);
    const original = panel.element();
    await clicks.hover();
    expect(panel.element()).toBe(original);
  });

  it('keeps measured zeroes and skips unavailable figures on editorial rows', async () => {
    const email = { email_count: 100, opened_count: 0, track_opens: true, track_clicks: true };
    const count = { clicks: 4, negative_feedback: 0, positive_feedback: 0 };
    fakeAdminEndpoint('POST', '/stats/posts-visitor-counts/', {
      stats: [{ data: { visitor_counts: { web: 1 } } }],
    });
    fakeAdminEndpoint('POST', '/stats/posts-member-counts/', {
      stats: [{ web: { free_members: 0, paid_members: 0 } }],
    });
    fakePosts([
      post({ id: 'web', uuid: 'web', title: 'Just web', status: 'published' }),
      post({ id: 'both', title: 'Both rates', status: 'sent', email_only: true, email, count }),
      post({
        id: 'partial',
        title: 'One rate',
        status: 'sent',
        email_only: true,
        email: { ...email, track_opens: false },
        count,
      }),
      post({
        id: 'empty',
        title: 'No rates',
        status: 'sent',
        email_only: true,
        email: { ...email, status: 'failed' },
      }),
    ]);
    await renderAdminApp('/posts?type=published,sent', editorialOptions);
    const items = postsListScreen.listItems();
    const web = items.filter({ hasText: 'Just web' }).first();
    const both = items.filter({ hasText: 'Both rates' }).first();
    const partial = items.filter({ hasText: 'One rate' }).first();
    const empty = items.filter({ hasText: 'No rates' }).first();
    await expect.element(both.getByText('Sent')).toBeVisible();
    await expect.element(both.getByText('0%')).toBeVisible();
    await expect.element(both).not.toMatchTextContent(/—|Visitors|Members/);
    await expect.element(partial.getByText('4%')).toBeVisible();
    await expect.element(partial).not.toMatchTextContent(/—|Visitors|Members|Opens/);
    await expect.element(web.getByText('Visitors')).toBeVisible();
    await expect.element(web.getByText('Members')).toBeVisible();
    await expect.element(web).not.toMatchTextContent(/Opens|Clicks/);
    await expect.element(web.getByText('0')).toBeVisible();
    await expect.element(web.getByText('1')).toBeVisible();
    await expect.element(empty.getByText('Email failed')).toBeVisible();
    await expect.element(empty).not.toMatchTextContent(/—|Visitors|Members|Opens|Clicks/);
    await expect(empty.getByRole('link')).toHaveCount(1);
  });

  it('keeps the sent count when neither newsletter rate is tracked', async () => {
    fakePosts([
      post({
        id: 'untracked',
        title: 'Untracked',
        status: 'sent',
        email_only: true,
        email: { email_count: 247, opened_count: 0, track_opens: false, track_clicks: false },
      }),
    ]);
    await renderAdminApp('/posts?type=sent', editorialOptions);
    const row = postsListScreen.listItems().first();
    await expect.element(postsListScreen.rowAction().first().getByText('Sent')).toBeVisible();
    await expect.element(row.getByText('247')).toBeVisible();
    await expect
      .element(postsListScreen.rowAction().first())
      .toHaveAttribute('href', '#/posts/analytics/untracked/newsletter');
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
    await expect.element(postsListScreen.metricCell('Opens')).toMatchTextContent('30%');
    await postsListScreen.metricCell('Opens').hover();

    const panel = postsListScreen.metricPanel();
    await expect.element(panel).toBeVisible();
    await expect.element(panel).toMatchTextContent('Newsletter performance');
    await expect.element(panel).toMatchTextContent('Sent');
    await expect.element(panel).toMatchTextContent('200');
    await expect.element(panel).toMatchTextContent('60');
  });
});
