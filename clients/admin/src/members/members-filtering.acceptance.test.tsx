import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  currentRoute,
  fakeAdminEndpoint,
  configResponse,
  fakeMemberCustomFields,
  fakeMembers,
  label,
  member,
  renderAdminApp,
  settingsResponse,
  tier,
} from '@test-utils/acceptance';
import { membersScreen } from './members.screen';
import { CUSTOM_NAMESPACE, KeySchema } from '@tryghost/metafield-types/identity';

describe('Members list', () => {
  it.each([true, false])('gates subscription counting on Core support (%s)', async (supported) => {
    const requestedFilters: string[] = [];
    fakeMembers(({ filter }) => {
      if (filter) {
        requestedFilters.push(filter);
      }
      return [member({ name: 'Paid Member' })];
    });
    const config = configResponse();
    await renderAdminApp('/members', {
      boot: {
        browseConfig: {
          response: {
            ...config,
            config: {
              ...config.config,
              ...(supported ? { memberActiveSubscriptionFilter: true } : {}),
            },
          },
        },
        browseSettings: {
          response: settingsResponse({
            settings: {
              stripe_secret_key: 'sk_test_example',
              stripe_publishable_key: 'pk_test_example',
            },
          }),
        },
      },
    });
    await expect.element(membersScreen.link('Paid Member')).toBeVisible();
    if (supported) {
      await expect.poll(() => requestedFilters).toContain('count.active_stripe_subscriptions:>1');
      await page.getByRole('button', { name: 'View members', exact: true }).click();
      await expect.poll(currentRoute).toContain('count.active_stripe_subscriptions');
    } else {
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await expect
        .element(page.getByRole('option', { name: 'Multiple active subscriptions', exact: true }))
        .not.toBeInTheDocument();
      expect(requestedFilters).not.toContain('count.active_stripe_subscriptions:>1');
    }
  });
  it('lists members', async () => {
    fakeMembers([
      member({ name: 'First Member' }),
      member({ name: 'Second Member' }),
      member({ name: 'Third Member' }),
    ]);
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(3);
    await expect.element(membersScreen.link('First Member')).toBeVisible();
    await expect.element(membersScreen.link('Second Member')).toBeVisible();
    await expect.element(membersScreen.link('Third Member')).toBeVisible();
  });

  it('filters members by label from the URL', async () => {
    const vip = label({ name: 'VIP' });
    const membersApi = fakeMembers([
      member({ name: 'Labelled One', labels: [vip] }),
      member({ name: 'Labelled Two', labels: [vip] }),
    ]);
    await renderAdminApp('/members?filter=label:VIP');

    await expect.element(membersScreen.link('Labelled One')).toBeVisible();
    await expect(membersScreen.memberRows()).toHaveCount(2);

    // The URL's `label:VIP` is re-serialized into the multiselect list
    // form on the API request.
    await expect(membersApi).toHaveSentFilter("label:['VIP']");
  });

  it('shows no results state when search matches nothing', async () => {
    const membersApi = fakeMembers(({ search }) =>
      search ? [] : [member({ name: 'Existing Member' })],
    );
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(1);

    await page.getByRole('button', { name: 'Search members', exact: true }).click();
    await membersScreen.searchInput().fill('nonexistentnamestring');

    await expect.element(membersScreen.noResults()).toBeVisible();
    await expect.element(membersScreen.showAllButton()).toBeVisible();
    await expect(membersApi).toHaveSentSearch('nonexistentnamestring');
  });

  it("finds tiers by slug in the tier filter's search dropdown", async () => {
    // The tier filter only appears once more than one paid tier exists.
    const gold = tier({ name: 'Gold Tier' });
    const silver = tier({ name: 'Silver Tier', slug: 'silver-tier' });
    const membersApi = fakeMembers(
      ({ filter }) =>
        filter
          ? [member({ name: 'Silver Member' })]
          : [
              member({ name: 'Paid Member' }),
              member({ name: 'Silver Member' }),
              member({ name: 'Free Member' }),
            ],
      { tiers: [gold, silver] },
    );
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(3);

    await membersScreen.addSearchableFilter('Membership tier', silver.slug, silver.name);

    await expect(membersApi).toHaveSentFilter(`tier_id:['${silver.id}']`);
    await expect(membersScreen.memberRows()).toHaveCount(1);
    await expect.element(membersScreen.link('Silver Member')).toBeVisible();
  });

  it('builds a custom field filter without losing the page to the hydration gate', async () => {
    const fieldsApi = fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('employer'),
        name: 'Employer',
        type: 'short_text',
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    const membersApi = fakeMembers(({ filter }) =>
      filter ? [member({ name: 'Acme Member' })] : [member({ name: 'Acme Member' }), member()],
    );
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(2);

    // The filter bar fetches the archived-inclusive catalog up front: it is the query the
    // hydration gate waits on once a filter names a custom field, so it must be answered
    // before a field can be picked — a cold cache here unmounts the page to a spinner on
    // the first keystroke of the value.
    await expect(fieldsApi).toHaveSentFilter('status:[active,archived]');

    await membersScreen.openFilterField('Employer');
    const valueInput = page.getByRole('textbox', { name: 'Employer value' });
    await valueInput.fill('Acme');

    // Still here: typing the value must not unmount the filter UI.
    await expect.element(valueInput).toBeVisible();
    await expect(membersApi).toHaveSentFilter(
      "(metafields.identity:'custom.employer'+metafields.value:~'Acme')",
    );
    await expect(membersScreen.memberRows()).toHaveCount(1);

    // Every catalog browse this flow made was the archived-inclusive one the gate shares.
    expect(fieldsApi.requests.map((request) => request.filter)).toEqual(
      fieldsApi.requests.map(() => 'status:[active,archived]'),
    );
  });

  // A phone field keeps every number in E.164, so what staff type is compared in that form: a
  // whole number as E.164, read in their own country unless it gives its code, and part of one
  // without its spaces, brackets and dashes.
  it('finds a phone number however it is written', async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('mobile'),
        name: 'Mobile',
        type: 'phone',
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    const membersApi = fakeMembers([member()]);
    await renderAdminApp('/members');

    await membersScreen.openFilterField('Mobile');
    const valueInput = page.getByRole('textbox', { name: 'Mobile value' });
    await valueInput.fill('7946 0000');
    await expect(membersApi).toHaveSentFilter(
      "(metafields.identity:'custom.mobile'+metafields.value:~'79460000')",
    );

    await page.getByRole('button', { name: 'Mobile operator' }).click();
    await membersScreen.menuItem(/^is$/).click();
    await valueInput.fill('+44 (0)20 7946-0000');
    await expect(membersApi).toHaveSentFilter(
      "(metafields.identity:'custom.mobile'+metafields.value:'+442079460000')",
    );
  });

  it('filters a list field by the options picked, the way labels are', async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('favourite_animals'),
        name: 'Favourite animals',
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
      values: [],
    });
    const membersApi = fakeMembers(({ filter }) =>
      filter ? [member({ name: 'Dog Lover' })] : [member({ name: 'Dog Lover' }), member()],
    );
    await renderAdminApp('/members');

    await membersScreen.addMultiselectFilter('Favourite animals', ['Dog']);

    await expect(membersApi).toHaveSentFilter(
      "(metafields.identity:'custom.favourite_animals'+metafields.value:['Dog'])",
    );
    await expect(membersScreen.memberRows()).toHaveCount(1);
  });

  // Whether a member answered a list at all takes no options, so the filter shows none for it.
  it('filters a list field by whether a member answered it, with no options to pick', async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('favourite_animals'),
        name: 'Favourite animals',
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
      values: [],
    });
    const membersApi = fakeMembers(({ filter }) =>
      filter ? [member({ name: 'Unanswered' })] : [member({ name: 'Unanswered' }), member()],
    );
    await renderAdminApp('/members');

    await membersScreen.addMultiselectFilter('Favourite animals', ['Dog']);
    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'is any of', exact: true }).click();
    await membersScreen.menuItem('is not set').click();

    await expect(membersApi).toHaveSentFilter("metafields.identity:-'custom.favourite_animals'");
    await expect
      .element(page.getByRole('button', { name: 'Dog', exact: true }))
      .not.toBeInTheDocument();
    await expect(membersScreen.memberRows()).toHaveCount(1);
  });

  it("offers a list field's own options when what members hold can't be read", async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('favourite_animals'),
        name: 'Favourite animals',
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    fakeAdminEndpoint(
      'GET',
      '/members/metafields/custom/favourite_animals/values/',
      { errors: [{ message: 'Resource not found' }] },
      { status: 404 },
    );
    fakeMembers([member()]);
    await renderAdminApp('/members');

    await membersScreen.openFilterField('Favourite animals');

    await expect.element(membersScreen.multiselectOption('Dog')).toBeVisible();
    await expect.element(membersScreen.multiselectOption('Cat')).toBeVisible();
  });

  it('keeps a saved filter naming an option neither offered nor held', async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('favourite_animals'),
        name: 'Favourite animals',
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
      values: [],
    });
    const membersApi = fakeMembers([]);
    const saved = "(metafields.identity:'custom.favourite_animals'+metafields.value:['Dolphin'])";
    await renderAdminApp(`/members?filter=${encodeURIComponent(saved)}`);

    await membersScreen.openMultiselectValue('Dolphin');
    await expect.element(membersScreen.multiselectOption('Dolphin')).toBeVisible();
    await expect(membersApi).toHaveSentFilter(saved);
  });

  it('filters a list field by an option members still hold after it was removed', async () => {
    fakeMemberCustomFields([
      {
        namespace: CUSTOM_NAMESPACE,
        key: KeySchema.parse('favourite_animals'),
        name: 'Favourite animals',
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
        status: 'active',
        access: { member: 'none' },
        created_at: '2026-08-05T00:00:00.000Z',
        updated_at: null,
      },
    ]);
    fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
      values: [{ value: 'Dog' }, { value: 'Dolphin' }],
    });
    const membersApi = fakeMembers(({ filter }) =>
      filter ? [member({ name: 'Dolphin Fan' })] : [member({ name: 'Dolphin Fan' }), member()],
    );
    await renderAdminApp('/members');

    await membersScreen.addMultiselectFilter('Favourite animals', ['Dolphin']);

    await expect(membersApi).toHaveSentFilter(
      "(metafields.identity:'custom.favourite_animals'+metafields.value:['Dolphin'])",
    );
    await expect(membersScreen.memberRows()).toHaveCount(1);
  });

  describe('a list field filtered by every option chosen', () => {
    const animals = {
      namespace: CUSTOM_NAMESPACE,
      key: KeySchema.parse('favourite_animals'),
      name: 'Favourite animals',
      type: 'list' as const,
      settings: { options: ['Dog', 'Cat'], multiple: true },
      status: 'active' as const,
      access: { member: 'none' as const },
      created_at: '2026-08-05T00:00:00.000Z',
      updated_at: null,
    };
    const BOTH = "(metafields.identity:'custom.favourite_animals'+metafields.value:['Cat'+'Dog'])";

    it('finds members holding all of the options chosen', async () => {
      fakeMemberCustomFields([animals]);
      fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
        values: [],
      });
      const membersApi = fakeMembers(({ filter }) =>
        filter ? [member({ name: 'Both' })] : [member({ name: 'Both' }), member()],
      );
      await renderAdminApp('/members');

      await membersScreen.addMultiselectFilter('Favourite animals', ['Dog', 'Cat']);
      await userEvent.keyboard('{Escape}');
      await page.getByRole('button', { name: 'is any of', exact: true }).click();
      await membersScreen.menuItem('is all of').click();

      await expect(membersApi).toHaveSentFilter(BOTH);
      await expect(membersScreen.memberRows()).toHaveCount(1);
    });

    // Members keep every option they held when a field changes from taking several answers to
    // one, so "is all of" can still match.
    it('offers "is all of" on a list that takes one option', async () => {
      fakeMemberCustomFields([{ ...animals, settings: { ...animals.settings, multiple: false } }]);
      fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
        values: [],
      });
      fakeMembers([member()]);
      await renderAdminApp('/members');

      await membersScreen.addMultiselectFilter('Favourite animals', ['Dog']);
      await userEvent.keyboard('{Escape}');
      await page.getByRole('button', { name: 'is any of', exact: true }).click();

      await expect.element(membersScreen.menuItem('is all of')).toBeVisible();
    });

    it('reads a saved filter for all of the options back as one', async () => {
      fakeMemberCustomFields([animals]);
      fakeAdminEndpoint('GET', '/members/metafields/custom/favourite_animals/values/', {
        values: [],
      });
      const membersApi = fakeMembers([member({ name: 'Both' })]);
      const typed =
        "(metafields.identity:'custom.favourite_animals'+metafields.value:['Dog'+'Cat'])";
      await renderAdminApp(`/members?filter=${encodeURIComponent(typed)}`);

      await expect
        .element(page.getByRole('button', { name: 'is all of', exact: true }))
        .toBeVisible();
      await expect
        .element(page.getByRole('button', { name: '2 selected', exact: true }))
        .toBeVisible();
      // The saved filter names Dog first. Admin writes the filter again from the options it read
      // back, sorted, so a filter naming Cat first shows both options were read.
      await expect(membersApi).toHaveSentFilter(BOTH);
    });
  });

  // The deploy-compatibility rule in clients/admin/README.md: an Admin deployed ahead of a
  // Core without the definitions endpoint must keep filtering intact. Adding a filter swaps
  // the filter bar between its two placements, and each one asks for the definitions; the
  // failed answer has to hold across that, or every swap asks again, the answer flips the
  // page's field catalog, and the URL is rewritten in a loop that never settles.
  it('adds a filter against a Core without the definitions endpoint', async () => {
    const membersApi = fakeMembers(({ filter }) =>
      filter
        ? [member({ name: 'Alice Alpha' })]
        : [member({ name: 'Alice Alpha' }), member({ name: 'Bob Beta' })],
    );
    // After fakeMembers, which serves an empty definitions list on behalf of specs that never
    // mention custom fields: a handler registered later wins.
    const definitionsApi = fakeAdminEndpoint(
      'GET',
      /^\/members\/metafields\/custom\/(\?|$)/,
      { errors: [{ type: 'NotFoundError', message: 'Resource not found error.' }] },
      { status: 404 },
    );
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(2);
    // The list doesn't wait for the definitions lookup, so let it land before counting.
    await expect.poll(() => definitionsApi.requests.length).toBeGreaterThan(0);
    const requestsBeforeFilter = definitionsApi.requests.length;

    await membersScreen.addFilter('Name', 'Alice');

    await expect(membersApi).toHaveSentFilter(/name:~'Alice'/);
    await expect(membersScreen.memberRows()).toHaveCount(1);
    // The loop asks again roughly every round trip, so a short pause is enough to catch it.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 500);
    });
    expect(definitionsApi.requests.length).toBe(requestsBeforeFilter);
    expect(currentRoute()).toMatch(/^\/members\?filter=/);
  });

  it('builds a name filter through the filters UI', async () => {
    const membersApi = fakeMembers(({ filter }) =>
      filter
        ? [member({ name: 'Alice Alpha' })]
        : [member({ name: 'Alice Alpha' }), member({ name: 'Bob Beta' })],
    );
    await renderAdminApp('/members');

    await expect(membersScreen.memberRows()).toHaveCount(2);

    await membersScreen.addFilter('Name', 'Alice');

    await expect(membersApi).toHaveSentFilter(/name:~'Alice'/);
    await expect(membersScreen.memberRows()).toHaveCount(1);
    await expect.element(membersScreen.link('Alice Alpha')).toBeVisible();
  });

  // A navigation that lands while the list is syncing its filters to the URL must not be
  // overwritten: leaving a saved view and clicking straight back lands on the view.
  it('reopens a saved view clicked straight after leaving it', async () => {
    const vip = label({ name: 'VIP' });
    const viewFilter = 'label:[VIP]';
    fakeMembers(({ filter }) =>
      filter
        ? [member({ name: 'Vip One', labels: [vip] })]
        : [member({ name: 'Vip One', labels: [vip] }), member({ name: 'Plain' })],
    );
    await renderAdminApp(`/members?filter=${encodeURIComponent(viewFilter)}`, {
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: {
              shared_views: JSON.stringify([
                { name: 'VIPs', route: 'members', filter: { filter: viewFilter } },
              ]),
            },
          }),
        },
      },
    });
    await expect(membersScreen.memberRows()).toHaveCount(1);

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });
    // The list's own "Members" link, not the heading: the sidebar has one by that href.
    const membersLink = () =>
      document.querySelector<HTMLAnchorElement>('a[href="#/members"]') ?? undefined;
    await expect.element(membersScreen.link('VIPs')).toBeVisible();

    const onTheView = () =>
      currentRoute().includes('filter=') &&
      document.querySelectorAll('[data-slot="filter-item"]').length === 1 &&
      membersScreen.memberRows().elements().length === 1;

    // How quickly the second click follows the first is what exposed the race, so a few
    // short gaps are tried, each starting from the view. Clicks go straight to the DOM so
    // the gap between them is the one chosen.
    for (const gap of [5, 10, 20, 30]) {
      membersLink()!.click();
      await wait(gap);
      const viewLink = membersScreen.link('VIPs').element();
      if (!(viewLink instanceof HTMLElement)) {
        throw new Error('The saved view link is not a clickable element');
      }
      viewLink.click();

      // Straight after the clicks the page can still show the view it is leaving, so one look
      // proves nothing. Wait until it rests on the view; a stale write leaves it for good.
      let onViewSince: number | undefined;
      await expect
        .poll(
          () => {
            if (!onTheView()) {
              onViewSince = undefined;
              return false;
            }
            onViewSince ??= performance.now();
            return performance.now() - onViewSince >= 500;
          },
          { message: `settles on the view after a ${gap}ms gap`, timeout: 10_000, interval: 20 },
        )
        .toBe(true);
    }
  });
});
