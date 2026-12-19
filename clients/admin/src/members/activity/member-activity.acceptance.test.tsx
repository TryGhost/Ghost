import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { getScrollParent } from '@tryghost/shade/utils';
import {
  configResponse,
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeMembers,
  fakeNewsletters,
  fakeTiers,
  member,
  newsletter,
  renderAdminApp,
  settingsResponse,
  settleTransitions,
  staffRole,
  tier,
  type Member,
} from '@test-utils/acceptance';
import type { StaffRoleName } from '@tryghost/test-data';
import type { MemberActivityEvent } from '@tryghost/admin-x-framework/api/members';
import { activityScreen as screen } from './member-activity.screen';

const EVENTS = /^\/members\/events\//;
const permittedRoles: StaffRoleName[] = ['Owner', 'Administrator', 'Super Editor'];
const ada = member({ id: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' });
const grace = member({ id: 'grace', name: 'Grace Hopper', email: 'grace@example.com' });

function event(
  id: string,
  type = 'signup_event',
  person: Member | null = ada,
): MemberActivityEvent {
  return {
    type,
    data: {
      id,
      member: person ? { ...person, avatar_image: person.avatar_image ?? null } : null,
      member_id: person?.id,
      created_at: '2026-09-01T12:00:00.000Z',
    },
  };
}

function world(events: MemberActivityEvent[] = [event('signup')]) {
  const membersApi = fakeMembers([ada, grace]);
  fakeAdminEndpoint('GET', '/members/ada/', { members: [ada] });
  fakeAdminEndpoint('GET', '/members/grace/', { members: [grace] });
  const eventsApi = fakeAdminEndpoint('GET', EVENTS, { events });
  return { eventsApi, membersApi };
}

function firstActivityPage() {
  return Array.from({ length: 50 }, (_, index) => ({
    ...event(`event-${index}`),
    data: {
      ...event(`event-${index}`).data,
      created_at: new Date(Date.UTC(2026, 8, 1, 12, 0, 50 - index)).toISOString(),
    },
  }));
}

describe('Member activity', () => {
  afterEach(async () => {
    await page.viewport(1280, 800);
  });

  it('uses the expanded activity title style for the member name and profile', async () => {
    await page.viewport(1728, 900);
    world();
    fakeAdminEndpoint('GET', '/members/ada/?include=tiers', { members: [ada] });
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/members-activity', { labs: { admin7Design: true } });

    const typography = (element: Element) => {
      const { fontSize, fontWeight, letterSpacing, lineHeight } = getComputedStyle(element);
      return { fontSize, fontWeight, letterSpacing, lineHeight };
    };
    const activity = screen.heading('Member activity');
    await expect.element(activity).toBeVisible();
    const expanded = typography(activity.element());
    expect(expanded.fontSize).toBe('36px');

    await screen.link(/Ada Lovelace/).click();
    const name = screen.heading('Ada Lovelace');
    await expect.element(name).toBeVisible();
    expect(typography(name.element())).toEqual(expanded);

    await screen.link('View member profile →').click();
    await expect.element(page.getByTestId('member-detail')).toBeVisible();
    await expect.element(name).toBeVisible();
    expect(typography(name.element())).toEqual(expanded);
  });

  it('keeps the Event and Time labels above a member’s scrolling activity', async () => {
    world(firstActivityPage());
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/members-activity?member=ada', { labs: { admin7Design: true } });
    await expect(screen.rows()).toHaveCount(50);

    const firstRow = screen.rows().first().element();
    const heading = screen.heading('Ada Lovelace').element();
    getScrollParent(screen.root().element())!.scrollTo({ top: 400 });
    await expect.poll(() => getComputedStyle(heading).visibility).toBe('hidden');
    await settleTransitions();

    for (const name of ['Event', 'Time']) {
      const header = screen.table().getByRole('columnheader', { name }).element();
      const label = document.createRange();
      label.selectNodeContents(header);
      const { left, top, width, height } = label.getBoundingClientRect();
      expect(firstRow.getBoundingClientRect().bottom).toBeLessThan(top);
      expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(header);
    }
  });

  it('opens a member from the global table, retains exclusions, and follows browser history', async () => {
    world();
    await renderAdminApp('/members-activity?excludedEvents=login_event');

    await expect.element(screen.heading('Member activity')).toBeVisible();
    await expect.element(screen.memberColumn()).toBeVisible();
    await expect.element(screen.text('Signed up')).toBeVisible();
    await screen.link(/Ada Lovelace/).click();

    await expect.element(screen.heading('Ada Lovelace')).toBeVisible();
    await expect.element(screen.memberColumn()).not.toBeInTheDocument();
    await expect.poll(currentRoute).toBe('/members-activity?excludedEvents=login_event&member=ada');
    await expect
      .element(screen.link('View member profile →'))
      .toHaveAttribute('href', '#/members/ada');

    window.history.back();
    await expect.element(screen.heading('Member activity')).toBeVisible();
    await expect.element(screen.memberColumn()).toBeVisible();
    window.history.forward();
    await expect.element(screen.heading('Ada Lovelace')).toBeVisible();
    await screen.link('Member activity').click();
    await expect.element(screen.heading('Member activity')).toBeVisible();
    await expect.poll(currentRoute).toBe('/members-activity');
  });

  it('searches the real members endpoint with a debounce and selects a member', async () => {
    world();
    const membersApi = fakeMembers(({ search }) => (search === 'Grace' ? [grace] : []));
    await renderAdminApp('/members-activity');
    await expect.element(screen.search()).toBeVisible();
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
    await screen.search().fill('Grace');
    await expect(membersApi).toHaveSentSearch('Grace');
    await expect.poll(() => membersApi.lastRequest?.limit).toBe(20);
    await expect.element(screen.memberOption(/Grace Hopper/)).toBeVisible();
    await expect.element(screen.memberOption(/Ada Lovelace/)).not.toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.heading('Grace Hopper')).toBeVisible();
    await expect.poll(currentRoute).toBe('/members-activity?member=grace');
  });

  it('groups gift purchases and donations under Payments and resets all filters', async () => {
    world();
    fakeAdminEndpoint('GET', EVENTS, ({ url }) => ({
      events: new URL(url).searchParams.get('filter')?.includes('payment_event')
        ? []
        : [event('signup')],
    }));
    await renderAdminApp('/members-activity?member=ada');
    await expect.element(screen.text('Signed up')).toBeVisible();
    await expect.element(screen.filterButton()).toMatchTextContent('All events');
    await expect.element(screen.filterButton()).toHaveAttribute('data-variant', 'ghost');
    expect(screen.filterButton().element().querySelectorAll('svg')).toHaveLength(1);
    await screen.filterButton().click();
    await expect.element(screen.eventType('Email opened')).toBeVisible();
    const eventNames = () =>
      page
        .getByRole('menuitemcheckbox')
        .elements()
        .map((item) => item.textContent);
    const originalOrder = eventNames();
    await screen.eventType('Payments').click();
    await expect.element(screen.eventType('Payments')).toHaveAttribute('aria-checked', 'false');
    expect(eventNames()).toEqual(originalOrder);
    await userEvent.keyboard('{Escape}');
    await expect
      .element(screen.filterButton())
      .toMatchTextContent(`${originalOrder.length - 1} events`);
    await expect.element(screen.heading('No activities match the current filter')).toBeVisible();
    await expect
      .poll(currentRoute)
      .toBe(
        '/members-activity?member=ada&excludedEvents=payment_event%2Cdonation_event%2Cgift_purchase_event',
      );
    await screen.showAll().click();
    await expect.element(screen.heading('Member activity')).toBeVisible();
    await expect.poll(currentRoute).toBe('/members-activity');
  });

  it('omits global email filters and respects disabled newsletters, comments and click tracking', async () => {
    const { eventsApi } = world([]);
    await renderAdminApp('/members-activity', {
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: {
              editor_default_email_recipients: 'disabled',
              comments_enabled: 'off',
              email_track_clicks: false,
            },
          }),
        },
      },
    });
    await expect.element(screen.heading('No member activity yet')).toBeVisible();
    await screen.filterButton().click();
    await expect.element(screen.eventType('Email opened')).not.toBeInTheDocument();
    await expect.element(screen.eventType('Email subscriptions')).not.toBeInTheDocument();
    await expect.element(screen.eventType('Comments')).not.toBeInTheDocument();
    await expect.element(screen.eventType('Clicked link in email')).not.toBeInTheDocument();
    await expect.element(screen.eventType('Welcome email received')).toBeVisible();
    await expect
      .poll(() => new URL(eventsApi.lastRequest!.url).searchParams.get('filter'))
      .toContain('comment_event');
  });

  it("asks for the same events on a member's page as on their full activity page", async () => {
    const { eventsApi } = world([]);
    fakeAdminEndpoint('GET', /^\/members\/ada\/\?include=tiers/, { members: [ada] });
    const settings = {
      browseSettings: {
        response: settingsResponse({ settings: { comments_enabled: 'off' } }),
      },
    };
    const excludedTypes = () =>
      new URL(eventsApi.lastRequest!.url).searchParams
        .get('filter')
        ?.match(/type:-\[([^\]]*)\]/)?.[1]
        ?.replaceAll("'", '');

    await renderAdminApp('/members/ada', { boot: settings });
    await expect.poll(excludedTypes).toBeDefined();
    const preview = excludedTypes()!.split(',').sort();
    expect(preview).toContain('comment_event');

    await renderAdminApp('/members-activity?member=ada', { boot: settings });
    await expect.poll(() => excludedTypes()?.split(',').sort()).toEqual(preview);
  });

  // While the host switches custom fields off every field reads as archived, and changes to
  // an archived field stay in a member's history like any other, and can be filtered for.
  it('keeps showing custom field changes while the host switches custom fields off', async () => {
    world();
    const change = event('company-change', 'metafield_change_event');
    change.data = {
      ...change.data,
      source: 'portal',
      metafields: [{ namespace: 'custom', key: 'company', name: 'Company' }],
    };
    fakeAdminEndpoint('GET', EVENTS, ({ url }) => ({
      events: new URL(url).searchParams.get('filter')?.includes('metafield_change_event')
        ? []
        : [change],
    }));
    const config = configResponse();
    config.config.hostSettings = { limits: { limitCustomFields: { disabled: true } } };

    await renderAdminApp('/members-activity', {
      boot: { browseConfig: { response: config } },
    });

    await expect.element(screen.text('Updated Company in Portal')).toBeVisible();
    await screen.filterButton().click();
    await expect.element(screen.eventType('Custom fields updated')).toBeVisible();
  });

  it('renders absent members and unknown event types without unsafe links', async () => {
    const unknown = event('future', 'future_event', null);
    const signup = event('unsafe');
    signup.data.attribution = { title: 'Unsafe source', url: 'javascript:alert(1)' };
    world([unknown, signup]);
    await renderAdminApp('/members-activity');
    await expect.element(screen.text('Unknown activity')).toBeVisible();
    await expect.element(screen.text('Unknown member')).toBeVisible();
    await expect.element(screen.link('Unknown member')).not.toBeInTheDocument();
    await expect.element(screen.link('Unsafe source')).not.toBeInTheDocument();
    await expect(screen.rows()).toHaveCount(2);
  });

  it('shows subscription revenue, one-time payment amounts, and newsletter names', async () => {
    const subscription = event('paid', 'subscription_event');
    Object.assign(subscription.data, {
      type: 'created',
      mrr_delta: 500,
      currency: 'usd',
      tierName: 'Gold',
    });
    const donation = event('donation', 'donation_event');
    Object.assign(donation.data, { amount: 1000, currency: 'usd' });
    const subscribed = event('newsletter', 'newsletter_event');
    Object.assign(subscribed.data, { subscribed: true, newsletter: { name: 'Weekly' } });
    world([subscription, donation, subscribed]);
    fakeTiers([tier({ name: 'Gold' }), tier({ name: 'Silver' })]);
    fakeNewsletters([newsletter({ name: 'Daily' }), newsletter({ name: 'Weekly' })]);
    await renderAdminApp('/members-activity');
    await expect.element(screen.text('(Gold $5/month)')).toBeVisible();
    await expect.element(screen.text('($10)')).toBeVisible();
    await expect.element(screen.text('Subscribed to Weekly')).toBeVisible();
  });

  it('shows a missing member state with a way back to global activity', async () => {
    world();
    fakeAdminEndpoint(
      'GET',
      '/members/missing/',
      { errors: [{ type: 'NotFoundError', message: 'Member not found' }] },
      { status: 404 },
    );
    await renderAdminApp('/members-activity?member=missing');
    await expect.element(screen.heading('Member not found')).toBeVisible();
    await screen.clearMember().click();
    await expect.element(screen.heading('Member activity')).toBeVisible();
    await expect.element(screen.text('Signed up')).toBeVisible();
  });

  it('clears old rows while a changed filter is loading', async () => {
    world();
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    fakeAdminEndpoint('GET', EVENTS, async ({ url }) => {
      if (new URL(url).searchParams.get('filter')?.includes('signup_event')) {
        await pending;
        return { events: [] };
      }
      return { events: [event('signup')] };
    });
    await renderAdminApp('/members-activity');
    await expect.element(screen.text('Signed up')).toBeVisible();
    await screen.filterButton().click();
    await screen.eventType('Signups').click();
    await userEvent.keyboard('{Escape}');
    await expect.element(screen.text('Signed up')).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('status', { name: 'Loading member activity' }))
      .toBeVisible();
    release?.();
    await expect.element(screen.heading('No activities match the current filter')).toBeVisible();
  });

  it('shows a request error and retries without losing the member filter', async () => {
    world();
    fakeAdminEndpoint(
      'GET',
      EVENTS,
      { errors: [{ type: 'ValidationError', message: 'Could not load activity' }] },
      { status: 422 },
    );
    await renderAdminApp('/members-activity?member=ada');
    await expect.element(screen.heading('Couldn’t load member activity')).toBeVisible();
    const retryApi = fakeAdminEndpoint('GET', EVENTS, { events: [event('retry')] });
    await screen.retry().click();
    await expect.element(screen.text('Signed up')).toBeVisible();
    await expect
      .poll(() => new URL(retryApi.lastRequest!.url).searchParams.get('filter'))
      .toContain("data.member_id:'ada'");
  });

  it('loads the next page when the list reaches the end', async () => {
    const firstPage = firstActivityPage();
    world();
    const api = fakeAdminEndpoint('GET', EVENTS, ({ url }) => {
      const filter = new URL(url).searchParams.get('filter') ?? '';
      if (filter.includes('data.created_at:<')) {
        return { events: [event('last', 'login_event', grace)] };
      }
      if (filter.includes('data.created_at:')) {
        return { events: [] };
      }
      return { events: firstPage };
    });
    await renderAdminApp('/members-activity');
    await expect(screen.rows()).toHaveCount(50);
    screen.scrollToEnd();
    await expect.element(screen.text('Logged in')).toBeVisible();
    await expect(screen.rows()).toHaveCount(51);
    expect(
      api.requests.some((request) =>
        new URL(request.url).searchParams.get('filter')?.includes('data.created_at:<'),
      ),
    ).toBe(true);
  });

  it('keeps loaded rows when loading more fails and retries from the same position', async () => {
    world(firstActivityPage());
    await renderAdminApp('/members-activity');
    await expect(screen.rows()).toHaveCount(50);
    fakeAdminEndpoint(
      'GET',
      EVENTS,
      { errors: [{ type: 'ValidationError', message: 'Could not load more' }] },
      { status: 422 },
    );
    screen.scrollToEnd();
    await expect.element(screen.heading('Couldn’t load more activity')).toBeVisible();
    await expect.element(page.getByRole('alert')).toMatchTextContent('Couldn’t load more activity');
    await expect(screen.rows()).toHaveCount(50);
    fakeAdminEndpoint('GET', EVENTS, ({ url }) => ({
      events: new URL(url).searchParams.get('filter')?.includes('data.created_at:<')
        ? [event('last', 'login_event', grace)]
        : [],
    }));
    await screen.retry().click();
    await expect.element(screen.text('Logged in')).toBeVisible();
    await expect(screen.rows()).toHaveCount(51);
  });

  it('reports settings failure instead of claiming there is no activity', async () => {
    const { eventsApi } = world();
    await renderAdminApp('/members-activity', {
      boot: {
        browseSettings: {
          response: { errors: [{ type: 'ValidationError', message: 'Could not load settings' }] },
          responseStatus: 422,
        },
      },
    });
    await expect.element(screen.heading('Couldn’t load activity settings')).toBeVisible();
    await expect.element(screen.heading('No member activity yet')).not.toBeInTheDocument();
    expect(eventsApi.requests).toHaveLength(0);
    fakeAdminEndpoint('GET', /^\/settings\/\?group=/, settingsResponse());
    await screen.retry().click();
    await expect.element(screen.text('Signed up')).toBeVisible();
  });

  it.each(permittedRoles)('allows %s to browse activity', async (role) => {
    world();
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: role })];
    await renderAdminApp('/members-activity', { boot: { browseMe: { response: me } } });
    await expect.element(screen.text('Signed up')).toBeVisible();
  });

  it('opens the stored email preview and fits the mobile device at desktop and narrow widths', async () => {
    const opened = event('open', 'email_opened_event');
    opened.data.email = {
      subject: 'Original newsletter',
      html: '<!doctype html><html><head></head><body>Original email body</body></html>',
    };
    world([opened]);
    fakeNewsletters([newsletter({ name: 'Daily', sender_name: 'Daily sender' })]);
    await page.viewport(1280, 720);
    await renderAdminApp('/members-activity?member=ada');
    await screen.previewButton('Original newsletter').click();
    await expect.element(screen.preview()).toBeVisible();
    await expect
      .element(screen.preview().getByText('Daily sender', { exact: false }))
      .toBeVisible();
    await page.getByRole('radio', { name: 'Mobile', exact: true }).click();
    await expect
      .element(screen.preview().getByText('Original newsletter', { exact: true }))
      .toBeVisible();
    await page.viewport(375, 720);
    await expect
      .poll(() => screen.preview().element().scrollWidth - screen.preview().element().clientWidth)
      .toBe(0);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect.element(screen.preview()).not.toBeInTheDocument();
  });

  it('keeps the global filters reachable on a narrow screen', async () => {
    world();
    await page.viewport(375, 720);
    await renderAdminApp('/members-activity');
    await expect.element(screen.text('Signed up')).toBeVisible();
    await expect
      .poll(() => screen.root().element().scrollWidth - screen.root().element().clientWidth)
      .toBe(0);
    await screen.filterButton().click();
    await expect
      .element(page.getByRole('checkbox', { name: 'Signups', exact: true }))
      .toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('button', { name: 'Show member search' })).toBeVisible();
  });
  it('opens mobile search, restores focus on Escape, and retains event filters after selecting a member', async () => {
    world();
    fakeMembers(({ search }) => (search === 'Grace' ? [grace] : []));
    await page.viewport(390, 844);
    await renderAdminApp('/members-activity', { labs: { admin7Mobile: false } });
    const searchTrigger = page.getByRole('button', { name: 'Show member search' });
    await expect.element(screen.search()).not.toBeInTheDocument();
    await searchTrigger.click();
    await expect.element(screen.search()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(searchTrigger).toHaveFocus();
    await searchTrigger.click();
    await screen.search().fill('Grace');
    await screen.memberOption(/Grace Hopper/).click();
    await expect.poll(currentRoute).toBe('/members-activity?member=grace');
    await screen.filterButton().click();
    await page.getByRole('checkbox', { name: 'Signups', exact: true }).click();
    await expect.element(page.getByRole('dialog', { name: 'Filter events' })).toBeVisible();
    await expect
      .element(page.getByRole('checkbox', { name: 'Signups', exact: true }))
      .not.toBeChecked();
    await page.getByRole('checkbox', { name: 'Logins', exact: true }).click();
    await expect.element(page.getByRole('dialog', { name: 'Filter events' })).toBeVisible();
    await expect
      .poll(() => {
        const params = new URLSearchParams(currentRoute().split('?')[1]);
        return {
          member: params.get('member'),
          excluded: params.get('excludedEvents')?.split(',').sort(),
        };
      })
      .toEqual({ member: 'grace', excluded: ['login_event', 'signup_event'] });
  });
});
