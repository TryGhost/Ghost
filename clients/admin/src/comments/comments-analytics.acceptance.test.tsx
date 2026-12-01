import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  browseResponse,
  comment,
  currentRoute,
  fakeAdminEndpoint,
  fakeComments,
  fakeMembers,
  fakePages,
  fakePosts,
  member,
  post,
  renderAdminApp,
  settingsResponse,
} from '@test-utils/acceptance';
import { commentsScreen } from './comments.screen';
import { deferred } from '@/utils/deferred';
import type { CommentsTopCommenterItem } from '@tryghost/admin-x-framework/api/stats';

const labs = { commentsAnalytics: true };

const totals = (comments: number, commenters: number, reported: number) => ({
  comments,
  commenters,
  reported,
});

const overview = {
  meta: { filters: true },
  stats: [
    {
      totals: totals(12, 7, 2),
      previous_totals: totals(10, 7, 1),
      interval: 'day',
      series: [
        { date: '2026-11-15', ...totals(5, 4, 1) },
        { date: '2026-11-16', ...totals(7, 5, 1) },
      ],
    },
  ],
};

function fakeCommentsStats(
  overviewResponse: Parameters<typeof fakeAdminEndpoint>[2] = overview,
  commenters: CommentsTopCommenterItem[] = [
    { member_id: 'member1', name: 'Regular Reader', comments: 4 },
    { member_id: 'member2', name: null, comments: 2 },
  ],
) {
  const overviewApi = fakeAdminEndpoint('GET', /^\/stats\/comments\/\?/, overviewResponse);
  const topPostsApi = fakeAdminEndpoint('GET', /^\/stats\/comments\/top-posts\/\?/, {
    meta: { filters: true },
    stats: topPosts.map(({ id, title }, index) => ({ post_id: id, title, comments: 10 - index })),
  });
  const topCommentersApi = fakeAdminEndpoint('GET', /^\/stats\/comments\/top-commenters\/\?/, {
    meta: { filters: true },
    stats: commenters,
  });
  return { overviewApi, topPostsApi, topCommentersApi };
}

const topPosts = Array.from({ length: 7 }, (_, index) =>
  post({ id: `post${index}`, title: `Popular post ${index + 1}` }),
);

/** The list's filter chips look up post and member names for the ids a panel click applies. */
function fakeFilterLookups() {
  fakePosts(topPosts);
  fakePages([]);
  fakeMembers([member({ id: 'member1', name: 'Regular Reader' })]);
}

const requestedFilter = (api: ReturnType<typeof fakeAdminEndpoint>) =>
  api.lastRequest ? new URL(api.lastRequest.url).searchParams.get('filter') : undefined;

const requestedDays = (url: string) => {
  const params = new URL(url).searchParams;
  return (Date.parse(params.get('date_to')!) - Date.parse(params.get('date_from')!)) / 86400000 + 1;
};

afterEach(async () => {
  await page.viewport(1280, 800);
});

describe('Comments analytics', () => {
  it.each([false, true])(
    'keeps mobile filters editable with comment analytics enabled: %s',
    async (commentsAnalytics) => {
      await page.viewport(390, 844);
      fakeComments([comment({ status: 'hidden', html: '<p>Mobile filtered comment</p>' })]);
      fakeCommentsStats();
      await renderAdminApp('/comments?range=7&filter=status:hidden', {
        labs: { commentsAnalytics, admin7Mobile: true },
      });

      const trigger = page.getByRole('button', { name: 'Filters, 1 active', exact: true });
      const chips = page.getByRole('button', { name: 'Edit active filters', exact: true });
      await expect.element(trigger).toBeVisible();
      await expect.element(chips).toBeVisible();
      expect(chips.element().closest('[data-list-page="header"]')).not.toBeNull();
      if (commentsAnalytics) {
        await expect.element(commentsScreen.analyticsDateRange()).toBeVisible();
      }

      await trigger.click();
      const sheet = page.getByRole('dialog', { name: 'Filters', exact: true });
      await expect.element(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Add filter', exact: true }).click();
      const date = page.getByRole('option', { name: 'Date', exact: true });
      if (commentsAnalytics) {
        await expect(date).toHaveCount(0);
      } else {
        await expect.element(date).toBeVisible();
      }
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      await expect(chips).toHaveCount(0);
      await expect
        .element(page.getByRole('button', { name: 'Filters', exact: true }))
        .toBeVisible();
      if (commentsAnalytics) {
        await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('Last 7 days');
      }
    },
  );

  it('defaults to All time and shows totals and rankings beside the list', async () => {
    fakeComments([comment({ html: '<p>A comment</p>' })]);
    const { overviewApi } = fakeCommentsStats();
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.commentRow('A comment')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    await expect.element(commentsScreen.analyticsKpiValue('commenters')).toHaveTextContent('7');
    await expect.element(commentsScreen.analyticsKpiValue('reported')).toHaveTextContent('2');
    // All time has no previous period to compare.
    await expect.element(commentsScreen.analyticsKpiTrend('comments')).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsKpiTrend('reported')).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsKpiTrend('commenters')).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsTopPosts()).toHaveTextContent('Popular post 1');
    await expect
      .element(commentsScreen.analyticsTopCommenters())
      .toHaveTextContent('Unknown member');
    // The rail sits beside the list on wide screens, so there is no button to open it
    await expect.element(commentsScreen.analyticsButton()).not.toBeInTheDocument();

    expect(new URL(overviewApi.requests[0].url).searchParams.has('date_from')).toBe(false);
    await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('All time');
    expect(new URL(overviewApi.requests[0].url).searchParams.get('timezone')).toBeTruthy();
  });

  it('shows comparison trends for an explicit range', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=30', { labs });

    await expect.element(commentsScreen.analyticsKpiTrend('comments')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiTrend('reported')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiTrend('commenters')).not.toBeInTheDocument();
  });

  it.each([
    { current: 1500, previous: 1000, change: 'up 50%', startingValue: '1,000' },
    { current: 5, previous: 10, change: 'down 50%', startingValue: '10' },
  ])(
    'uses the overview trend tooltip wording and emphasis for $change',
    async ({ current, previous, change, startingValue }) => {
      fakeComments([comment()]);
      fakeCommentsStats({
        ...overview,
        stats: [
          {
            ...overview.stats[0],
            totals: totals(current, 7, 2),
            previous_totals: totals(previous, 7, 1),
          },
        ],
      });
      await renderAdminApp('/comments?range=30', { labs });

      await commentsScreen.analyticsKpiTrend('comments').hover();
      const tooltip = page.getByRole('tooltip');
      await expect
        .element(tooltip)
        .toHaveTextContent(`Trending ${change} from ${startingValue} compared to the last 30 days`);
      expect(
        getComputedStyle(tooltip.getByText(change, { exact: true }).element()).fontWeight,
      ).toBe('600');
      expect(
        getComputedStyle(tooltip.getByText(startingValue, { exact: true }).element()).fontWeight,
      ).toBe('600');
    },
  );

  it('places the shared date control above both columns and removes Date from the filter menu', async () => {
    fakeComments([comment({ html: '<p>Below the page header</p>' })]);
    fakeCommentsStats();
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.analyticsPanel()).toBeVisible();
    await expect.element(commentsScreen.commentRow('Below the page header')).toBeVisible();
    const dateBounds = commentsScreen.analyticsDateRange().element().getBoundingClientRect();
    const analyticsBounds = commentsScreen.analyticsPanel().element().getBoundingClientRect();
    const commentBounds = commentsScreen
      .commentRow('Below the page header')
      .element()
      .getBoundingClientRect();
    expect(analyticsBounds.top).toBeGreaterThanOrEqual(dateBounds.bottom);
    expect(commentBounds.top).toBeGreaterThanOrEqual(dateBounds.bottom);

    await commentsScreen.filterButton().click();
    await expect.element(commentsScreen.filterFieldOption('Status')).toBeVisible();
    await expect.element(commentsScreen.filterFieldOption('Date')).not.toBeInTheDocument();
  });

  it('waits for the site timezone before fetching the shared date scope', async () => {
    const commentsApi = fakeComments([comment({ html: '<p>Listed after timezone resolves</p>' })]);
    const apis = fakeCommentsStats();
    const settingsLoaded = deferred<void>();
    await renderAdminApp('/comments', {
      labs,
      boot: {
        browseSettings: {
          response: async () => {
            await settingsLoaded.promise;
            return settingsResponse({ settings: { timezone: 'Asia/Tokyo' } });
          },
        },
      },
    });

    await expect.element(commentsScreen.analyticsDateRange()).toBeVisible();
    await expect
      .element(commentsScreen.commentRow('Listed after timezone resolves'))
      .not.toBeInTheDocument();
    expect(commentsApi.requests).toHaveLength(0);
    expect(apis.overviewApi.requests).toHaveLength(0);

    settingsLoaded.resolve();

    await expect.element(commentsScreen.commentRow('Listed after timezone resolves')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    for (const api of Object.values(apis)) {
      expect(api.requests.map(({ url }) => new URL(url).searchParams.get('timezone'))).toEqual([
        'Asia/Tokyo',
      ]);
    }
  });

  it('requests the selected range and keeps the range and tab in the URL', async () => {
    const commentsApi = fakeComments([comment()]);
    const { overviewApi } = fakeCommentsStats(({ url }) => ({
      ...overview,
      stats: [
        {
          ...overview.stats[0],
          totals: new URL(url).searchParams.has('date_from') ? totals(3, 2, 0) : totals(12, 7, 2),
        },
      ],
    }));
    await renderAdminApp('/comments', { labs });

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Last 7 days').click();

    await expect.poll(() => requestedDays(overviewApi.requests.at(-1)!.url)).toBe(7);
    await expect.poll(currentRoute).toContain('range=7');
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('3');

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('All time').click();

    // Core starts all time at the first comment
    await expect.poll(currentRoute).toContain('range=1000');
    // The initial All time result can be reused from the query cache.
    await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('All time');
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');

    const statsRequests = overviewApi.requests.length;
    await commentsScreen.analyticsKpiTab('Reported').click();

    await expect.poll(currentRoute).toContain('tab=reported');
    await expect
      .element(commentsScreen.analyticsKpiTab('Reported'))
      .toHaveAttribute('aria-selected', 'true');
    expect(commentsApi.lastRequest?.filter).not.toContain('count.reports');
    expect(new URL(overviewApi.requests.at(-1)!.url).searchParams.has('filter')).toBe(false);
    expect(overviewApi.requests).toHaveLength(statsRequests);
  });

  it('shares the filter and date scope while metric tabs only change the chart', async () => {
    const commentsApi = fakeComments([comment()]);
    const statsApis = fakeCommentsStats();
    const filter = 'status:hidden+count.reports:>0';
    await renderAdminApp(`/comments?range=7&filter=${encodeURIComponent(filter)}`, { labs });

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect(commentsApi).toHaveSentFilter(/count\.reports:>0/);
    await expect(commentsApi).toHaveSentFilter(/created_at:/);
    for (const api of Object.values(statsApis)) {
      await expect.poll(() => requestedFilter(api)).toMatch(/status:hidden/);
      await expect.poll(() => requestedFilter(api)).toMatch(/count\.reports:>0/);
      expect(requestedDays(api.requests.at(-1)!.url)).toBe(7);
    }

    const listFilter = commentsApi.lastRequest?.filter;
    const statsRequests = Object.values(statsApis).map(({ requests }) => requests.length);
    await commentsScreen.analyticsKpiTab('Reported').click();
    await expect
      .element(commentsScreen.analyticsKpiTab('Reported'))
      .toHaveAttribute('aria-selected', 'true');
    await expect.poll(currentRoute).toContain('tab=reported');
    expect(commentsApi.lastRequest?.filter).toBe(listFilter);
    expect(Object.values(statsApis).map(({ requests }) => requests.length)).toEqual(statsRequests);

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Last 30 days').click();
    for (const api of Object.values(statsApis)) {
      await expect.poll(() => requestedDays(api.requests.at(-1)!.url)).toBe(30);
      await expect.poll(() => requestedFilter(api)).toMatch(/status:hidden/);
      await expect.poll(() => requestedFilter(api)).toMatch(/count\.reports:>0/);
    }
    await expect
      .element(commentsScreen.analyticsKpiTab('Reported'))
      .toHaveAttribute('aria-selected', 'true');
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect(commentsApi).toHaveSentFilter(/count\.reports:>0/);
  });

  it('applies inclusive custom dates in the site timezone across daylight saving time', async () => {
    const commentsApi = fakeComments([comment()]);
    const statsApis = fakeCommentsStats();
    await renderAdminApp('/comments?filter=status:hidden', {
      labs,
      boot: {
        browseSettings: {
          response: settingsResponse({ settings: { timezone: 'America/New_York' } }),
        },
      },
    });

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Custom range').click();
    await commentsScreen.customDateRangeStart().fill('2026-03-08');
    await commentsScreen.customDateRangeEnd().fill('2026-03-08');
    await commentsScreen.applyCustomDateRangeButton().click();

    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect.poll(currentRoute).toContain('range=custom');
    await expect.poll(currentRoute).toContain('date_from=2026-03-08');
    await expect.poll(currentRoute).toContain('date_to=2026-03-08');
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect(commentsApi).toHaveSentFilter(/created_at:>='2026-03-08T05:00:00\.000Z'/);
    await expect(commentsApi).toHaveSentFilter(/created_at:<'2026-03-09T04:00:00\.000Z'/);
    for (const api of Object.values(statsApis)) {
      await expect
        .poll(() => new URL(api.requests.at(-1)!.url).searchParams.get('date_from'))
        .toBe('2026-03-08');
      expect(new URL(api.requests.at(-1)!.url).searchParams.get('date_to')).toBe('2026-03-08');
      expect(new URL(api.requests.at(-1)!.url).searchParams.get('timezone')).toBe(
        'America/New_York',
      );
      await expect.poll(() => requestedFilter(api)).toMatch(/status:hidden/);
    }

    await commentsScreen.clearCustomDateRangeButton().click();
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect(commentsApi).toHaveSentFilter(/created_at:/);
    await expect.poll(currentRoute).not.toContain('date_from=');
    await expect.poll(currentRoute).not.toContain('date_to=');
  });

  it('applies a typed custom date when Enter submits from its field', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    await commentsScreen.customDateRangeEnd().fill('2026-03-05');
    await userEvent.keyboard('{Enter}');

    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect.poll(currentRoute).toContain('date_from=2026-03-01');
    await expect.poll(currentRoute).toContain('date_to=2026-03-05');
  });

  it('enables Apply as soon as the typed date corrects an invalid range', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    const end = commentsScreen.customDateRangeEnd();
    const error = commentsScreen.customDateRangePopover().getByRole('alert');
    await end.fill('2026-02-20');
    await expect.element(commentsScreen.applyCustomDateRangeButton()).toBeDisabled();
    await expect.element(error).toHaveTextContent('Start date must be on or before end date.');
    await end.fill('2026-03-05');
    await expect.element(end).toHaveFocus();
    await expect.element(error).not.toBeInTheDocument();
    await expect.element(commentsScreen.applyCustomDateRangeButton()).toBeEnabled();
    await commentsScreen.applyCustomDateRangeButton().click();

    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect.poll(currentRoute).toContain('date_to=2026-03-05');
  });

  it('does not submit the custom range when Enter confirms IME composition', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    await commentsScreen.customDateRangeEnd().fill('2026-03-05');
    commentsScreen
      .customDateRangeEnd()
      .element()
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
      );

    await expect.element(commentsScreen.customDateRangePopover()).toBeVisible();
    expect(currentRoute()).toContain('date_to=2026-03-07');
  });

  it('keeps an impossible typed date for correction instead of applying another date', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-02-01&date_to=2026-02-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    await commentsScreen.customDateRangeEnd().fill('2026-02-30');
    await userEvent.keyboard('{Enter}');

    await expect.element(commentsScreen.customDateRangePopover()).toBeVisible();
    await expect.element(commentsScreen.customDateRangeEnd()).toHaveValue('2026-02-30');
    await expect
      .element(commentsScreen.customDateRangeEnd())
      .toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(commentsScreen.customDateRangeEnd())
      .toHaveAccessibleDescription('Enter valid dates as YYYY-MM-DD.');
    await expect.element(commentsScreen.customDateRangeStart()).not.toHaveAttribute('aria-invalid');
    await expect
      .element(commentsScreen.customDateRangePopover().getByRole('alert'))
      .toHaveTextContent('Enter valid dates as YYYY-MM-DD.');
    await expect.element(commentsScreen.applyCustomDateRangeButton()).toBeDisabled();
    expect(currentRoute()).toContain('date_to=2026-02-07');
  });

  it.each([
    { key: '{Enter}', label: 'Enter' },
    { key: ' ', label: 'Space' },
  ])('reopens the selected custom range with $label', async ({ key }) => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    const trigger = commentsScreen.customDateRangeButton();
    await expect.element(trigger).toBeVisible();
    (trigger.element() as HTMLButtonElement).focus();
    await userEvent.keyboard(key);

    await expect.element(commentsScreen.customDateRangePopover()).toBeVisible();
    await expect.element(commentsScreen.customDateRangeStart()).toHaveValue('2026-03-01');
    await expect.element(commentsScreen.customDateRangeEnd()).toHaveValue('2026-03-07');
  });

  it('lets the calendar open and close inside the custom range popover', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();

    const calendarButton = commentsScreen
      .customDateRangePopover()
      .getByRole('button', { name: 'Open calendar' })
      .last();
    const calendar = page.getByRole('grid', { name: 'March 2026' });
    await calendarButton.click();
    await expect.element(calendar).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(calendar).not.toBeInTheDocument();
    await expect.element(calendarButton).toHaveFocus();

    await calendarButton.click();
    await calendar.getByRole('button', { name: /Friday, March 6/ }).click();
    await expect.element(commentsScreen.customDateRangeEnd()).toHaveValue('2026-03-06');
    await userEvent.keyboard('{Escape}');
    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect.element(commentsScreen.customDateRangeButton()).toHaveFocus();
    expect(currentRoute()).toContain('date_to=2026-03-07');
  });

  it('keeps focus while editing a date and reopens the calendar on the typed month', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-02-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    const end = commentsScreen.customDateRangeEnd();
    await commentsScreen
      .customDateRangePopover()
      .getByRole('button', { name: 'Open calendar' })
      .last()
      .click();
    const march = page.getByRole('grid', { name: 'March 2026' });
    await expect.element(march).toBeVisible();
    await end.click();
    await end.fill('2026-02-20');
    await expect.element(march).not.toBeInTheDocument();
    await userEvent.keyboard('{End}{Backspace}1');
    await expect.element(end).toHaveValue('2026-02-21');

    await end.click();
    const february = page.getByRole('grid', { name: 'February 2026' });
    await expect
      .element(
        february
          .getByRole('gridcell', { selected: true })
          .getByRole('button', { name: /Saturday, February 21/ }),
      )
      .toBeVisible();
  });

  it.each([1280, 390])(
    'anchors the calendar to the focused date field and closes it while typing at %dpx',
    async (width) => {
      await page.viewport(width, 800);
      fakeComments([comment()]);
      fakeCommentsStats();
      await renderAdminApp('/comments?range=custom&date_from=2026-02-01&date_to=2026-03-07', {
        labs: { ...labs, admin7Mobile: width === 390 },
      });

      await commentsScreen.customDateRangeButton().click();
      const start = commentsScreen.customDateRangeStart();
      const end = commentsScreen.customDateRangeEnd();
      const calendar = page.getByRole('dialog', { name: 'Choose date' });
      const february = page.getByRole('grid', { name: 'February 2026' });
      const march = page.getByRole('grid', { name: 'March 2026' });
      const gapBelow = (field: Element) =>
        Math.abs(
          calendar.element().getBoundingClientRect().top - field.getBoundingClientRect().bottom,
        );

      await start.click();
      await expect.element(february).toBeVisible();
      await expect.element(start).toHaveFocus();
      await expect.poll(() => gapBelow(start.element())).toBeLessThan(2);

      await userEvent.tab();
      await userEvent.tab();
      await expect.element(february).not.toBeInTheDocument();
      await expect.element(march).toBeVisible();
      await expect.element(end).toHaveFocus();
      await expect.poll(() => gapBelow(end.element())).toBeLessThan(2);

      await end.fill('2026-03-06');
      await expect.element(march).not.toBeInTheDocument();
      await expect.element(end).toHaveFocus();
    },
  );

  it('closes the custom range on Cancel and returns focus to the date-range button', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments', { labs });

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Custom range').click();
    await expect.element(commentsScreen.customDateRangePopover()).toBeVisible();

    await commentsScreen.cancelCustomDateRangeButton().click();
    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect
      .element(commentsScreen.analyticsDateRangeOption('Last 30 days'))
      .not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsDateRange()).toHaveFocus();
    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Last 30 days').click();
    await expect.poll(currentRoute).toContain('range=30');
  });

  it('discards custom range edits on Cancel and clears the applied range with the X', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    await renderAdminApp('/comments?range=custom&date_from=2026-03-01&date_to=2026-03-07', {
      labs,
    });

    await commentsScreen.customDateRangeButton().click();
    await commentsScreen.customDateRangeEnd().fill('2026-03-06');
    await commentsScreen.cancelCustomDateRangeButton().click();
    await expect.element(commentsScreen.customDateRangePopover()).not.toBeInTheDocument();
    await expect
      .element(commentsScreen.analyticsDateRangeOption('Last 30 days'))
      .not.toBeInTheDocument();
    await expect.element(commentsScreen.customDateRangeButton()).toHaveFocus();
    expect(currentRoute()).toContain('date_to=2026-03-07');

    await commentsScreen.customDateRangeButton().click();
    await expect.element(commentsScreen.customDateRangeEnd()).toHaveValue('2026-03-07');
    await userEvent.keyboard('{Escape}');
    await expect.element(commentsScreen.customDateRangeButton()).toHaveFocus();
    await commentsScreen.clearCustomDateRangeButton().click();
    await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('All time');
    await expect.element(commentsScreen.analyticsDateRange()).toHaveFocus();
    await expect.element(commentsScreen.clearCustomDateRangeButton()).not.toBeInTheDocument();
    expect(currentRoute()).not.toContain('date_from=');
    expect(currentRoute()).not.toContain('date_to=');
  });

  it('replaces a legacy Date filter when selecting the shared range and preserves other filters', async () => {
    const commentsApi = fakeComments([comment()]);
    const statsApis = fakeCommentsStats();
    const legacyFilter = "created_at:>='2025-01-01T00:00:00.000Z'+status:hidden";
    await renderAdminApp(`/comments?filter=${encodeURIComponent(legacyFilter)}`, { labs });

    await expect(commentsApi).toHaveSentFilter(/created_at:>='2025-01-01T00:00:00\.000Z'/);
    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Last 7 days').click();

    await expect
      .poll(() => new URLSearchParams(currentRoute().split('?')[1]).get('filter'))
      .toBe('status:hidden');
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect.poll(() => commentsApi.lastRequest?.filter).not.toContain('2025-01-01');
    for (const api of Object.values(statsApis)) {
      await expect.poll(() => requestedFilter(api)).toBe('status:hidden');
      await expect.poll(() => requestedDays(api.requests.at(-1)!.url)).toBe(7);
    }
  });

  it('shows no figures from the previous range while the new one loads', async () => {
    fakeComments([comment()]);
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { topPostsApi, topCommentersApi } = fakeCommentsStats(async ({ url }) => {
      if (requestedDays(url) !== 1) {
        return overview;
      }
      await released;
      return { ...overview, stats: [{ ...overview.stats[0], totals: totals(3, 2, 0) }] };
    });
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');

    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Today').click();

    await expect.poll(() => topPostsApi.requests.length).toBe(2);
    await expect.poll(() => topCommentersApi.requests.length).toBe(2);
    await expect.element(commentsScreen.analyticsKpiValue('comments')).not.toHaveTextContent('12');

    release();

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('3');
  });

  it('keeps the current view visible while a filter is loading', async () => {
    const released = deferred<void>();
    const original = comment({ html: '<p>Original row</p>' });
    const filtered = comment({ html: '<p>Filtered result</p>' });
    fakeAdminEndpoint('GET', /^\/comments\/\?/, async ({ url }) => {
      if (new URL(url).searchParams.get('filter')?.includes('post_id')) {
        await released.promise;
        return browseResponse('comments', [filtered]);
      }
      return browseResponse('comments', [original]);
    });
    const { overviewApi } = fakeCommentsStats(async ({ url }) => {
      if (new URL(url).searchParams.has('filter')) {
        await released.promise;
      }
      return overview;
    });
    fakeFilterLookups();
    await renderAdminApp('/comments', { labs });
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    await expect.element(commentsScreen.commentRow('Original row')).toBeVisible();
    await commentsScreen.analyticsTopPosts().row('Popular post 1').click();
    await expect.poll(() => requestedFilter(overviewApi)).toContain('post_id');

    try {
      await expect.element(commentsScreen.analyticsPanel()).toHaveAttribute('aria-busy', 'true');
      await expect.element(commentsScreen.commentRow('Original row')).toBeVisible();
      await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    } finally {
      released.resolve();
    }
    await expect.element(commentsScreen.commentRow('Filtered result')).toBeVisible();
  });

  it.each(['post', 'author'] as const)(
    'keeps the filter bar mounted after selecting a top %s',
    async (field) => {
      const commentsApi = fakeComments([comment()]);
      fakeCommentsStats();
      fakeFilterLookups();
      await renderAdminApp(field === 'author' ? '/comments?tab=commenters' : '/comments', { labs });
      await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');

      const host = page.getByTestId('comments-page').element();
      const filterVisible = () => host.querySelector('[data-slot="filter-bar"]') !== null;
      const visibility = [filterVisible()];
      const observer = new MutationObserver(() => visibility.push(filterVisible()));
      observer.observe(host, { childList: true, subtree: true });

      try {
        if (field === 'post') {
          await commentsScreen.analyticsTopPosts().row('Popular post 1').click();
          await expect(commentsApi).toHaveSentFilter(/post_id:'?post0'?/);
        } else {
          await commentsScreen.analyticsTopCommenters().row('Regular Reader').click();
          await expect(commentsApi).toHaveSentFilter(/member_id:'?member1'?/);
          await expect
            .element(commentsScreen.analyticsKpiTab('Commenters'))
            .toHaveAttribute('aria-selected', 'true');
        }
        await expect.poll(filterVisible).toBe(true);
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
      } finally {
        observer.disconnect();
      }

      const transitions = visibility.filter(
        (value, index) => index === 0 || value !== visibility[index - 1],
      );
      expect(transitions).toEqual([false, true]);
    },
  );

  it('progressively narrows both list and analytics to a top post and commenter', async () => {
    const commentsApi = fakeComments([comment()]);
    const statsApis = fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments', { labs });

    await commentsScreen.analyticsTopPosts().row('Popular post 1').click();

    await expect(commentsApi).toHaveSentFilter(/post_id:'?post0'?/);
    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();

    await commentsScreen.analyticsTopCommenters().row('Regular Reader').click();

    await expect(commentsApi).toHaveSentFilter(/member_id:'?member1'?/);
    await expect(commentsApi).toHaveSentFilter(/post_id:'?post0'?/);
    for (const api of Object.values(statsApis)) {
      await expect.poll(() => requestedFilter(api)).toMatch(/member_id:'?member1'?/);
      await expect.poll(() => requestedFilter(api)).toMatch(/post_id:'?post0'?/);
    }
    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    for (const tab of ['Comments', 'Commenters', 'Reported']) {
      await expect.element(commentsScreen.analyticsKpiTab(tab)).toBeVisible();
    }
  });

  it('keeps both rankings and every tab for a selected post', async () => {
    fakeComments([comment()]);
    const { topPostsApi, topCommentersApi } = fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments?filter=post_id:post0', { labs });

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    for (const tab of ['Comments', 'Commenters', 'Reported']) {
      await expect.element(commentsScreen.analyticsKpiTab(tab)).toBeVisible();
    }
    for (const api of [topPostsApi, topCommentersApi]) {
      await expect.poll(() => requestedFilter(api)).toMatch(/post_id:'?post0'?/);
    }
  });

  it('keeps both rankings and the active commenters tab for a selected commenter and on Clear', async () => {
    fakeComments([comment()]);
    const { topPostsApi, topCommentersApi } = fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments?tab=commenters&filter=member_id:member1', { labs });

    await expect
      .element(commentsScreen.analyticsKpiTab('Commenters'))
      .toHaveAttribute('aria-selected', 'true');
    await expect.element(commentsScreen.analyticsKpiTab('Comments')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiTab('Reported')).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.poll(currentRoute).toContain('tab=commenters');
    for (const api of [topPostsApi, topCommentersApi]) {
      await expect.poll(() => requestedFilter(api)).toMatch(/member_id:'?member1'?/);
    }

    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect.element(commentsScreen.analyticsKpiTab('Commenters')).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    await expect
      .poll(() => new URL(topCommentersApi.lastRequest!.url).searchParams.has('filter'))
      .toBe(false);
    await expect
      .element(commentsScreen.analyticsKpiTab('Commenters'))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('keeps both rankings and the commenters tab for exclusion filters', async () => {
    fakeComments([comment()]);
    fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments?filter=post_id:-post0%2Bmember_id:-member1', { labs });

    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiTab('Commenters')).toBeVisible();
  });

  it('shows commenter avatars and initials in the sidebar and View all sheet', async () => {
    fakeComments([comment()]);
    const avatar =
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="blue"/></svg>';
    fakeCommentsStats(overview, [
      { member_id: 'member1', name: 'Regular Reader', avatar_image: avatar, comments: 7 },
      // Missing avatar_image also supports older Core responses.
      { member_id: 'member2', name: 'Initials Reader', comments: 6 },
      ...Array.from({ length: 4 }, (_, i) => ({
        member_id: `other${i}`,
        name: `Reader ${i}`,
        comments: 4 - i,
      })),
    ]);
    await renderAdminApp('/comments', { labs });

    const sidebar = commentsScreen.analyticsTopCommenters();
    await expect.element(sidebar.row('Regular Reader')).toBeVisible();
    expect(sidebar.row('Regular Reader').element().querySelector('img')?.getAttribute('src')).toBe(
      avatar,
    );
    expect(sidebar.row('Initials Reader').element().textContent).toContain('IR');

    await sidebar.viewAll().click();
    const sheet = commentsScreen.analyticsTopCommentersSheet();
    await expect.element(sheet.row('Reader 3')).toBeVisible();
    expect(sheet.row('Regular Reader').element().querySelector('img')?.getAttribute('src')).toBe(
      avatar,
    );
    expect(sheet.row('Initials Reader').element().textContent).toContain('IR');
  });

  it('lists the top 25 in a sheet from View all', async () => {
    const commentsApi = fakeComments([comment()]);
    fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.analyticsTopPosts()).toHaveTextContent('Popular post 5');
    await expect
      .element(commentsScreen.analyticsTopPosts().row('Popular post 6'))
      .not.toBeInTheDocument();

    await commentsScreen.analyticsTopPosts().viewAll().click();

    await expect
      .element(commentsScreen.analyticsTopPostsSheet().row('Popular post 7'))
      .toBeVisible();

    await commentsScreen.analyticsTopPostsSheet().row('Popular post 7').click();

    await expect.element(commentsScreen.analyticsTopPostsSheet()).not.toBeInTheDocument();
    await expect(commentsApi).toHaveSentFilter(/post_id:'?post6'?/);
  });

  it('scrolls the rail with the page rather than on its own', async () => {
    fakeComments(
      Array.from({ length: 80 }, (_, index) =>
        comment({
          html:
            index === 0 ? '<p>First scroll fixture</p>' : `<p>Scroll fixture entry ${index}</p>`,
        }),
      ),
    );
    fakeCommentsStats();
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.analyticsPanel()).toBeVisible();
    await expect.element(commentsScreen.commentRow('First scroll fixture')).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    await expect.element(commentsScreen.analyticsTopPosts().row('Popular post 1')).toBeVisible();
    await expect
      .element(commentsScreen.analyticsTopCommenters().row('Regular Reader'))
      .toBeVisible();

    const scrollers = [];
    for (
      let el = commentsScreen.analyticsPanel().element().parentElement;
      el;
      el = el.parentElement
    ) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
        scrollers.push(el);
      }
    }
    expect(scrollers).toHaveLength(1);

    const scroller = scrollers[0];
    const panel = commentsScreen.analyticsPanel().element();
    const rail = panel.parentElement!;
    const header = panel
      .closest('[data-list-page="list-page"]')!
      .querySelector<HTMLElement>('[data-list-page="header"]')!;
    const scrollportBottom = () => scroller.getBoundingClientRect().top + scroller.clientHeight;
    const scrollTo = async (top: number) => {
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event('scroll'));
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    };

    // The rail re-anchors to its loaded height from a ResizeObserver, which
    // can run after the waits above; scrolling first freezes it mid-travel.
    await expect
      .poll(
        () =>
          parseFloat(rail.style.top) -
          Math.min(header.offsetHeight, scroller.clientHeight - rail.offsetHeight),
      )
      .toBe(0);

    // Start flush below the header and pin the bottom after scrolling down.
    expect(panel.getBoundingClientRect().top).toBeCloseTo(header.getBoundingClientRect().bottom, 0);
    const pinAt = rail.getBoundingClientRect().bottom - scrollportBottom();
    expect(pinAt).toBeGreaterThan(0);
    await scrollTo(pinAt + 200);
    await expect.poll(() => rail.getBoundingClientRect().bottom).toBeCloseTo(scrollportBottom(), 0);

    // Reverse far from the page's top: release without a jump, then let the
    // sidebar travel back down into view as the page scrolls upward.
    await scrollTo(pinAt + 2000);
    await expect.poll(() => rail.getBoundingClientRect().bottom).toBeCloseTo(scrollportBottom(), 0);
    const deepScroll = scroller.scrollTop;
    await scrollTo(deepScroll - 100);
    await expect.poll(() => rail.getBoundingClientRect().bottom).toBeCloseTo(scrollportBottom(), 0);
    await scrollTo(deepScroll - 200);
    await expect
      .poll(() => rail.getBoundingClientRect().bottom)
      .toBeCloseTo(scrollportBottom() + 100, 0);

    // Reach the top of the sidebar without returning to the top of the list.
    await scrollTo(deepScroll - 1000);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom, 0);
    expect(scroller.scrollTop).toBeGreaterThan(0);

    // Reverse again without jumping, then travel naturally toward the bottom.
    const topPinnedAt = scroller.scrollTop;
    await scrollTo(topPinnedAt + 100);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom, 0);
    await scrollTo(topPinnedAt + 150);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom - 50, 0);

    // Steady scrolling should use native positioning, with no style writes.
    const styleChanges: MutationRecord[] = [];
    const observer = new MutationObserver((changes) => styleChanges.push(...changes));
    observer.observe(rail, { attributes: true, attributeFilter: ['style'] });
    observer.observe(rail.previousElementSibling!, {
      attributes: true,
      attributeFilter: ['style'],
    });
    try {
      for (let step = 1; step <= 3; step += 1) {
        await scrollTo(topPinnedAt + 150 + step * 10);
        await expect
          .poll(() => panel.getBoundingClientRect().top)
          .toBeCloseTo(header.getBoundingClientRect().bottom - 50 - step * 10, 0);
      }
      expect(styleChanges).toHaveLength(0);
    } finally {
      observer.disconnect();
    }

    // Resize while deep in the list: a sidebar that fits should stay visible.
    await page.viewport(1280, 1400);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom, 0);
    await page.viewport(1280, 800);
    await scrollTo(0);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom, 0);

    // A tall viewport should not bottom-align a short panel with a large gap.
    await page.viewport(1280, 1400);
    await expect
      .poll(() => panel.getBoundingClientRect().top)
      .toBeCloseTo(header.getBoundingClientRect().bottom, 0);
  });

  it('opens the panel from the header on narrower screens', async () => {
    await page.viewport(1000, 800);
    const commentsApi = fakeComments([comment()]);
    const { overviewApi, topPostsApi, topCommentersApi } = fakeCommentsStats();
    fakeFilterLookups();
    await renderAdminApp('/comments?range=7', { labs });

    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsButton()).toBeVisible();
    // Nothing is fetched behind the closed sheet
    expect(
      [overviewApi, topPostsApi, topCommentersApi].map(({ requests }) => requests.length),
    ).toEqual([0, 0, 0]);

    await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('Last 7 days');
    const originalFilter = commentsApi.lastRequest?.filter;
    await commentsScreen.analyticsDateRange().click();
    await commentsScreen.analyticsDateRangeOption('Last 30 days').click();
    await expect.poll(() => commentsApi.lastRequest?.filter).not.toBe(originalFilter);
    expect(overviewApi.requests).toHaveLength(0);

    await commentsScreen.analyticsButton().click();

    await expect.element(commentsScreen.analyticsSheet()).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).toBeVisible();
    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('12');
    for (const api of [overviewApi, topPostsApi, topCommentersApi]) {
      expect(requestedDays(api.requests.at(-1)!.url)).toBe(30);
    }
    await expect
      .element(commentsScreen.analyticsSheet().getByRole('combobox', { name: 'Date range' }))
      .not.toBeInTheDocument();

    await commentsScreen.analyticsTopCommenters().row('Regular Reader').click();

    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect(commentsApi).toHaveSentFilter(/member_id:'?member1'?/);
    await commentsScreen.analyticsButton().click();
    await expect.element(commentsScreen.analyticsTopPosts()).toBeVisible();
    await expect.element(commentsScreen.analyticsTopCommenters()).toBeVisible();
    for (const tab of ['Comments', 'Commenters', 'Reported']) {
      await expect.element(commentsScreen.analyticsKpiTab(tab)).toBeVisible();
    }
  });

  it('restores the unfiltered list and analytics with Show all comments', async () => {
    const entity = comment({ html: '<p>Visible after resetting</p>' });
    const commentsApi = fakeComments(({ filter }) =>
      filter?.includes('status:hidden') ? [] : [entity],
    );
    const zero = totals(0, 0, 0);
    fakeAdminEndpoint('GET', /^\/stats\/comments\/\?/, {
      meta: { filters: true },
      stats: [{ totals: zero, previous_totals: zero, interval: 'day', series: [] }],
    });
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-posts\/\?/, {
      meta: { filters: true },
      stats: [],
    });
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-commenters\/\?/, {
      meta: { filters: true },
      stats: [],
    });
    await renderAdminApp('/comments?range=7&filter=status:hidden', { labs });

    await expect.element(commentsScreen.filteredEmptyState()).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsButton()).not.toBeInTheDocument();
    await expect.element(commentsScreen.resetFiltersButton()).not.toBeInTheDocument();
    await commentsScreen.showAllButton().click();

    await expect.element(commentsScreen.commentRow('Visible after resetting')).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).toBeVisible();
    await expect.element(commentsScreen.analyticsDateRange()).toHaveTextContent('All time');
    await expect.poll(currentRoute).toBe('/comments');
    await expect.poll(() => commentsApi.lastRequest?.filter).not.toContain('status:hidden');
    await expect.element(commentsScreen.showAllButton()).not.toBeInTheDocument();
  });

  it.each([1280, 1000])(
    'hides the sidebar and its mobile action when no comments exist at width %s',
    async (width) => {
      await page.viewport(width, 800);
      fakeComments([]);
      fakeCommentsStats();
      await renderAdminApp('/comments', { labs });

      await expect.element(page.getByText('No comments yet', { exact: true })).toBeVisible();
      await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
      await expect.element(commentsScreen.analyticsButton()).not.toBeInTheDocument();
      await expect.element(commentsScreen.analyticsDateRange()).toBeVisible();
      await expect.element(commentsScreen.resetFiltersButton()).not.toBeInTheDocument();
      await expect.element(commentsScreen.showAllButton()).not.toBeInTheDocument();

      await commentsScreen.analyticsDateRange().click();
      await commentsScreen.analyticsDateRangeOption('Last 7 days').click();
      await expect.element(commentsScreen.filteredEmptyState()).toBeVisible();
      await expect.element(commentsScreen.resetFiltersButton()).not.toBeInTheDocument();
      await expect.element(commentsScreen.showAllButton()).toBeVisible();
    },
  );

  it('hides analytics when an older Core endpoint cannot apply filters', async () => {
    const commentsApi = fakeComments([comment({ html: '<p>Still filtered</p>' })]);
    const markerless = { stats: overview.stats };
    fakeAdminEndpoint('GET', /^\/stats\/comments\/\?/, markerless);
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-posts\/\?/, { stats: [] });
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-commenters\/\?/, { stats: [] });
    await renderAdminApp('/comments?filter=status:hidden', { labs });

    await expect.element(commentsScreen.commentRow('Still filtered')).toBeVisible();
    await expect.element(commentsScreen.analyticsDateRange()).toBeVisible();
    await expect(commentsApi).toHaveSentFilter(/status:hidden/);
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsButton()).not.toBeInTheDocument();
    await expect.element(commentsScreen.errorMessage()).not.toBeInTheDocument();
  });

  it('refreshes every analytics query after moderation changes the filtered set', async () => {
    let entity = comment({ html: '<p>Moderated comment</p>' });
    let hidden = false;
    fakeComments(() => (hidden ? [] : [entity]));
    const statsApis = fakeCommentsStats(() => ({
      ...overview,
      stats: [{ ...overview.stats[0], totals: hidden ? totals(0, 0, 0) : totals(1, 1, 0) }],
    }));
    const hideApi = fakeAdminEndpoint('PUT', `/comments/${entity.id}/`, () => {
      hidden = true;
      entity = { ...entity, status: 'hidden' };
      return { comments: [entity] };
    });
    await renderAdminApp('/comments?filter=status:published', { labs });

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('1');
    const requestsBefore = Object.values(statsApis).map(({ requests }) => requests.length);
    await commentsScreen
      .commentRow('Moderated comment')
      .getByRole('button', { name: 'Hide', exact: true })
      .click();

    await expect.poll(() => hideApi.requests.length).toBe(1);
    await expect.element(commentsScreen.filteredEmptyState()).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    for (const [index, api] of Object.values(statsApis).entries()) {
      await expect.poll(() => api.requests.length).toBeGreaterThan(requestsBefore[index]);
      await expect.poll(() => requestedFilter(api)).toMatch(/status:published/);
    }
  });

  it('refreshes analytics after disabling a member and hiding their previous comments', async () => {
    const author = { ...member({ name: 'Reader under moderation' }), can_comment: true };
    let hidden = false;
    const entity = comment({
      html: '<p>Hidden with the member’s previous comments</p>',
      member: author,
      member_id: author.id,
    });
    fakeComments(() => (hidden ? [] : [entity]));
    const statsApis = fakeCommentsStats(() => ({
      ...overview,
      stats: [{ ...overview.stats[0], totals: hidden ? totals(0, 0, 0) : totals(1, 1, 0) }],
    }));
    const disableApi = fakeAdminEndpoint(
      'POST',
      `/members/${author.id}/commenting/disable`,
      ({ body }) => {
        hidden = (body as { hide_comments?: boolean }).hide_comments === true;
        author.can_comment = false;
        return { members: [author] };
      },
    );
    await renderAdminApp('/comments?filter=status:published', { labs });

    await expect.element(commentsScreen.analyticsKpiValue('comments')).toHaveTextContent('1');
    const requestsBefore = Object.values(statsApis).map(({ requests }) => requests.length);
    await commentsScreen
      .commentRow('Hidden with the member’s previous comments')
      .moreMenuButton()
      .click();
    await commentsScreen.disableCommentingMenuItem().click();
    const dialog = commentsScreen.disableCommentsDialog();
    await dialog.getByRole('checkbox', { name: 'Hide all previous comments' }).click();
    await dialog.getByRole('button', { name: 'Disable comments', exact: true }).click();

    await expect
      .poll(() => disableApi.lastRequest?.body)
      .toEqual({
        reason: `Disabled from comment ${entity.id}`,
        hide_comments: true,
      });
    await expect.element(commentsScreen.filteredEmptyState()).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    for (const [index, api] of Object.values(statsApis).entries()) {
      await expect.poll(() => api.requests.length).toBeGreaterThan(requestsBefore[index]);
      await expect.poll(() => requestedFilter(api)).toMatch(/status:published/);
    }
  });

  it('hides itself when Core has no comments stats endpoint', async () => {
    fakeComments([comment({ html: '<p>Still listed</p>' })]);
    const notFound = { errors: [{ message: 'Resource not found', type: 'NotFoundError' }] };
    fakeAdminEndpoint('GET', /^\/stats\/comments\//, notFound, { status: 404 });
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.commentRow('Still listed')).toBeVisible();
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsButton()).not.toBeInTheDocument();
    await expect.element(commentsScreen.errorMessage()).not.toBeInTheDocument();
  });

  it.each([
    {
      endpoint: '',
      stats: [{ ...overview.stats[0], totals: { ...totals(12, 7, 2), comments: 'invalid' } }],
    },
    { endpoint: 'top-posts/', stats: [{ post_id: 'post1', title: 'A post', comments: 'invalid' }] },
    {
      endpoint: 'top-commenters/',
      stats: [{ member_id: 'member1', name: 'A reader', comments: 1, avatar_image: 42 }],
    },
  ])('rejects malformed analytics responses from $endpoint', async ({ endpoint, stats }) => {
    fakeComments([comment({ html: '<p>Still listed with malformed analytics</p>' })]);
    fakeCommentsStats();
    fakeAdminEndpoint('GET', new RegExp(`^/stats/comments/${endpoint}\\?`), {
      meta: { filters: true },
      stats,
    });
    await renderAdminApp('/comments', { labs });

    await expect
      .element(commentsScreen.commentRow('Still listed with malformed analytics'))
      .toBeVisible();
    await expect.element(commentsScreen.analyticsError()).toBeVisible();
    await expect.element(commentsScreen.analyticsRetryButton()).toBeVisible();
  });

  it('shows a retry for other errors', async () => {
    fakeComments([comment()]);
    const stats = {
      totals: totals(0, 0, 0),
      previous_totals: totals(0, 0, 0),
      interval: 'day',
      series: [],
    };
    fakeAdminEndpoint('GET', /^\/stats\/comments\/\?/, { meta: { filters: true }, stats: [stats] });
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-commenters\/\?/, {
      meta: { filters: true },
      stats: [],
    });
    const invalid = { errors: [{ message: 'Validation error', type: 'ValidationError' }] };
    fakeAdminEndpoint('GET', /^\/stats\/comments\/top-posts\/\?/, invalid, { status: 422 });
    await renderAdminApp('/comments', { labs });

    await expect.element(commentsScreen.analyticsPanel()).toBeVisible();
    await expect.element(commentsScreen.analyticsError()).toBeVisible();
    await expect.element(commentsScreen.analyticsRetryButton()).toBeVisible();
  });

  it('stays off without the labs flag', async () => {
    // No stats fakes: a request would be served a 418 and fail the test
    const commentsApi = fakeComments([comment({ html: '<p>Plain list</p>' })]);
    await renderAdminApp('/comments?range=7');

    await expect.element(commentsScreen.commentRow('Plain list')).toBeVisible();
    expect(commentsApi.lastRequest?.filter).toBeUndefined();
    await expect.element(commentsScreen.analyticsPanel()).not.toBeInTheDocument();
    await expect.element(commentsScreen.analyticsDateRange()).not.toBeInTheDocument();
    await commentsScreen.filterButton().click();
    await expect.element(commentsScreen.filterFieldOption('Date')).toBeVisible();
  });
});
