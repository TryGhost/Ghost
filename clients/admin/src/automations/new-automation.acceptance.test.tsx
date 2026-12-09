import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  automation,
  currentRoute,
  fakeAdminEndpoint,
  fakeAutomations,
  fakeMembers,
  fakeSegmentWrites,
  label as buildLabel,
  member,
  renderAdminApp,
  segmentFixture,
  settingsResponse,
  settleTransitions,
  unsavedChangesGuarded,
} from '@test-utils/acceptance';
import type { AutomationDetail } from '@tryghost/admin-x-framework/api/automations';
import { detail } from './run-history.test-utils';
import { performanceBoot } from './run-list.test-utils';
import { buildTriggerRules } from './utils/trigger-rules';
import { setFakeSegmentSaves } from '@/members/segments/prototype/fake-automation-saves';

const labs = { automations: true };
const button = (name: string) => page.getByRole('button', { name, exact: true });
const addWait = async () => {
  await button('Add step').click();
  await page.getByTestId('step-picker').getByRole('button', { name: /^Wait/ }).click();
};
const serveCreation = () =>
  fakeAdminEndpoint('POST', '/automations/', ({ body }) => ({
    automations: [
      {
        ...detail('created'),
        ...(body as { automations: AutomationDetail[] }).automations[0],
        id: 'created',
      },
    ],
  }));

const nameField = () => page.getByRole('textbox', { name: 'Automation name', exact: true });

describe('New automation', () => {
  it('creates a free draft locally, warns before leaving, then adds and edits without remounting', async () => {
    fakeAutomations([
      automation({ name: 'New Automation' }),
      automation({ name: 'New Automation (3)' }),
    ]);
    const create = serveCreation();
    const edit = fakeAdminEndpoint('PUT', '/automations/created/', ({ body }) => ({
      automations: [
        { ...detail('created'), ...(body as { automations: AutomationDetail[] }).automations[0] },
      ],
    }));
    await renderAdminApp('/automations', { labs });
    await button('New automation').click();
    await expect.element(nameField()).toHaveValue('New Automation (2)');
    await expect.element(button('Save')).toBeEnabled();
    await expect
      .element(page.getByText('Select a trigger', { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(button('Show automation sidebar')).toBeVisible();
    await expect.poll(unsavedChangesGuarded).toBe(true);
    await page.getByRole('link', { name: 'Back to automations' }).click();
    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    await button('Stay').click();
    expect(create.requests).toHaveLength(0);
    await addWait();
    const input = page.getByRole('textbox', { name: 'Wait for', exact: true });
    await input.fill('2');
    const originalInput = input.element();
    await button('Save').click();
    await expect.poll(currentRoute).toBe('/automations/created');
    await expect.element(button('Save')).toBeDisabled();
    expect(input.element()).toBe(originalInput);
    await expect.element(button('Show automation sidebar')).toBeVisible();
    expect(create.requests).toHaveLength(1);
    expect(create.requests[0].body).toMatchObject({
      automations: [
        {
          name: 'New Automation (2)',
          trigger_rules: [
            { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
          ],
          status: 'inactive',
          actions: [{ type: 'wait' }],
        },
      ],
    });
    await input.fill('3');
    await button('Save').click();
    await expect.poll(() => edit.requests.length).toBe(1);
    expect(create.requests).toHaveLength(1);
  });

  it('saves a new automation without actions while keeping publish disabled', async () => {
    fakeAutomations([]);
    const create = serveCreation();
    await renderAdminApp('/automations/new', { labs });

    await expect.element(button('Save')).toBeEnabled();
    await expect.element(button('Publish')).toBeDisabled();

    await button('Save').click();

    await expect.poll(currentRoute).toBe('/automations/created');
    await expect.element(button('Save')).toBeDisabled();
    await expect.element(button('Publish')).toBeDisabled();
    expect(create.requests).toHaveLength(1);
    expect(create.requests[0].body).toMatchObject({
      automations: [{ status: 'inactive', actions: [], edges: [] }],
    });
  });

  it('starts a fresh creation session after returning to the automations list', async () => {
    fakeAutomations([]);
    const create = serveCreation();
    const edit = fakeAdminEndpoint('PUT', '/automations/created/', {
      automations: [detail('created')],
    });
    await renderAdminApp('/automations/new', { labs });
    await addWait();
    await act(async () => {
      await button('Save').click();
      await expect.poll(currentRoute).toBe('/automations/created');
    });
    await expect.element(button('Save')).toBeDisabled();
    await expect.poll(unsavedChangesGuarded).toBe(false);

    await page.getByRole('link', { name: 'Back to automations' }).click();
    await button('New automation').click();
    await expect
      .element(page.getByRole('textbox', { name: 'Wait for', exact: true }))
      .not.toBeInTheDocument();
    await expect.poll(unsavedChangesGuarded).toBe(true);
    await addWait();
    await button('Save').click();
    await expect.poll(() => create.requests.length).toBe(2);
    expect(edit.requests).toHaveLength(0);
  });

  it('loads the saved automation when returning after visiting another automation', async () => {
    fakeAutomations([]);
    serveCreation();
    const read = fakeAdminEndpoint('GET', '/automations/created/', {
      automations: [{ ...detail('created'), name: 'Saved automation' }],
    });
    fakeAdminEndpoint('GET', '/automations/other/', {
      automations: [{ ...detail('other'), name: 'Other automation' }],
    });
    await renderAdminApp('/automations/new', { labs });
    await addWait();
    await act(async () => {
      await button('Save').click();
      await expect.poll(currentRoute).toBe('/automations/created');
    });
    await expect.element(button('Save')).toBeDisabled();
    await expect.poll(unsavedChangesGuarded).toBe(false);

    window.location.hash = '#/automations/other';
    await expect.element(nameField()).toHaveValue('Other automation');
    window.history.back();
    await expect.element(nameField()).toHaveValue('Saved automation');
    expect(read.requests).toHaveLength(1);
    await expect.poll(unsavedChangesGuarded).toBe(false);
  });

  it('waits for refreshed Stripe settings before creating a draft and preserves edits during later refreshes', async () => {
    fakeAutomations([]);
    fakeAdminEndpoint('GET', /\/tiers\/\?/, { tiers: [] });
    const create = serveCreation();
    const { queryClient } = await renderAdminApp('/automations', { labs });
    await expect.element(button('New automation')).toBeEnabled();

    let finishSettings!: (response: ReturnType<typeof settingsResponse>) => void;
    const settings = fakeAdminEndpoint(
      'GET',
      /\/settings\/\?group=/,
      () =>
        new Promise<ReturnType<typeof settingsResponse>>((resolve) => {
          finishSettings = resolve;
        }),
    );
    const refresh = queryClient.invalidateQueries({ queryKey: ['SettingsResponseType'] });
    await expect.poll(() => settings.requests.length).toBe(1);
    try {
      await act(async () => {
        await button('New automation').click();
        await expect.poll(currentRoute).toBe('/automations/new');
      });
      await expect.element(button('Add step')).not.toBeInTheDocument();
      await expect
        .element(page.getByText('Select a trigger', { exact: true }))
        .not.toBeInTheDocument();
    } finally {
      finishSettings(
        settingsResponse({
          labs,
          settings: {
            stripe_secret_key: 'sk_test',
            stripe_publishable_key: 'pk_test',
          },
        }),
      );
      await refresh;
    }
    await page.getByRole('button', { name: /^Paid subscription started/ }).click();
    await addWait();
    const input = page.getByRole('textbox', { name: 'Wait for', exact: true });
    await input.fill('3');
    const originalInput = input.element();

    const laterRefresh = queryClient.invalidateQueries({ queryKey: ['SettingsResponseType'] });
    await expect.poll(() => settings.requests.length).toBe(2);
    try {
      await expect.element(input).toHaveValue('3');
      expect(input.element()).toBe(originalInput);
    } finally {
      finishSettings(settingsResponse({ labs }));
      await laterRefresh;
    }
    expect(input.element()).toBe(originalInput);
    await button('Save').click();
    await expect.poll(() => create.requests.length).toBe(1);
    expect(create.requests[0].body).toMatchObject({
      automations: [
        {
          trigger_rules: [
            {
              trigger_type: 'paid_subscription_started',
              scope: 'any_paid_tier',
              product_id: null,
              direction: null,
            },
          ],
          actions: [{ data: { wait_hours: 72 } }],
        },
      ],
    });
  });

  it('publishes a new automation with one POST', async () => {
    fakeAutomations([]);
    const create = serveCreation();
    await renderAdminApp('/automations/new', { labs });
    await addWait();
    await button('Publish').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Publish', exact: true })
      .click();
    await expect.poll(currentRoute).toBe('/automations/created');
    await expect.element(button('Published')).toBeVisible();
    expect(create.requests).toHaveLength(1);
    expect(create.requests[0].body).toMatchObject({
      automations: [{ status: 'active', actions: [{ type: 'wait' }] }],
    });
  });

  it('keeps the draft after a failed create and retries the POST', async () => {
    fakeAutomations([]);
    let fail = true;
    const create = fakeAdminEndpoint('POST', '/automations/', ({ body }) =>
      fail
        ? new Response(JSON.stringify({ errors: [{ message: 'Creation failed' }] }), {
            status: 422,
          })
        : {
            automations: [
              {
                ...detail('created'),
                ...(body as { automations: AutomationDetail[] }).automations[0],
                id: 'created',
              },
            ],
          },
    );
    await renderAdminApp('/automations/new', { labs });
    await addWait();
    await button('Save').click();
    await expect.element(button('Retry')).toBeVisible();
    expect(currentRoute()).toBe('/automations/new');
    await expect.poll(unsavedChangesGuarded).toBe(true);
    fail = false;
    await button('Retry').click();
    await expect.poll(currentRoute).toBe('/automations/created');
    expect(create.requests).toHaveLength(2);
  });

  it('disables email preview until the automation has been saved', async () => {
    fakeAutomations([]);
    serveCreation();
    fakeAdminEndpoint('GET', '/automated_emails/', { automated_emails: [] });
    fakeAdminEndpoint('GET', '/newsletters/?filter=status%3Aactive&limit=1', { newsletters: [] });
    fakeAdminEndpoint('GET', '/offers/', { offers: [] });
    fakeAdminEndpoint(
      'GET',
      '/posts/?filter=status%3Apublished&fields=id%2Curl%2Ctitle%2Cvisibility%2Cpublished_at&order=published_at+desc&limit=5',
      { posts: [] },
    );
    await renderAdminApp('/automations/new', { labs });
    await button('Add step').click();
    await page
      .getByTestId('step-picker')
      .getByRole('button', { name: /^Email/ })
      .click();
    await button('Edit email content').click();
    const dialog = page.getByRole('dialog', { name: 'Edit email', exact: true });
    await expect.element(dialog.getByRole('radio', { name: 'Preview' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Minimize editor' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await button('Save').click();
    await expect.poll(currentRoute).toBe('/automations/created');
    await button('Edit email content').click();
    await expect.element(dialog.getByRole('radio', { name: 'Preview' })).toBeEnabled();
  });

  it('plays the header entrance once, not again after a trigger is picked', async () => {
    fakeAutomations([]);
    fakeAdminEndpoint('GET', /\/tiers\/\?/, { tiers: [] });
    const entering = () => document.querySelectorAll('header.screen-enter-from-top').length;
    await renderAdminApp('/automations', {
      labs,
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: { stripe_secret_key: 'sk_test', stripe_publishable_key: 'pk_test' },
          }),
        },
      },
    });
    await button('New automation').click();
    await expect.element(page.getByText('Select a trigger', { exact: true })).toBeVisible();
    expect(entering()).toBe(1);
    await page.getByRole('button', { name: /^Free member signed up/ }).click();
    await expect.element(button('Show automation sidebar')).toBeVisible();
    expect(entering()).toBe(0);
  });

  it('opens the editor with the trigger where the picker card was', async () => {
    fakeAutomations([]);
    fakeAdminEndpoint('GET', /\/tiers\/\?/, { tiers: [] });
    await renderAdminApp('/automations/new', {
      labs,
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: { stripe_secret_key: 'sk_test', stripe_publishable_key: 'pk_test' },
          }),
        },
      },
    });
    const heading = page.getByText('Select a trigger', { exact: true });
    await expect.element(heading).toBeVisible();
    const card = heading.element().parentElement as HTMLElement;
    const pickerTop = card.getBoundingClientRect().top;
    const region = card.parentElement?.parentElement as HTMLElement;
    const regionTop = region.getBoundingClientRect().top;
    // Slightly above centre, not pinned under the header.
    expect(pickerTop - regionTop).toBeGreaterThan(48);
    await page.getByRole('button', { name: /^Free member signed up/ }).click();
    const trigger = () =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="__trigger__"]');
    await expect.poll(() => trigger()?.getBoundingClientRect().top).toBeCloseTo(pickerTop, 0);
  });

  it('draws the connector and brings the exit card in once a trigger is picked', async () => {
    fakeAutomations([]);
    fakeAdminEndpoint('GET', /\/tiers\/\?/, { tiers: [] });
    await renderAdminApp('/automations/new', {
      labs,
      boot: {
        browseSettings: {
          response: settingsResponse({
            settings: { stripe_secret_key: 'sk_test', stripe_publishable_key: 'pk_test' },
          }),
        },
      },
    });
    await page.getByRole('button', { name: /^Free member signed up/ }).click();
    const lines = () => [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')];
    await expect.poll(() => lines().length).toBe(1);
    expect(lines()[0].style.strokeDasharray).not.toBe('');
    await expect.poll(() => lines()[0].style.strokeDashoffset).toBe('0');
    const exit = page.getByLabelText('Exit automation');
    await expect.poll(() => getComputedStyle(exit.element()).opacity).toBe('1');
    await expect.element(button('Add step')).toBeVisible();
    // Only the flow that first appears: a step added afterwards arrives as usual.
    await new Promise((resolve) => {
      setTimeout(resolve, 600);
    });
    await addWait();
    await expect.poll(() => lines().length).toBe(2);
    expect(lines().every((line) => line.style.strokeDasharray === '')).toBe(true);
  });

  it('offers Performance before the first save, without loading anything', async () => {
    fakeAutomations([]);
    const stats = fakeAdminEndpoint('GET', /\/automations\/[^/]*\/performance-stats\//, {});
    const runs = fakeAdminEndpoint('GET', /\/automations\/[^/]*\/runs\//, {});
    // Without Stripe there's no trigger to pick: the draft starts as a free one.
    await renderAdminApp('/automations/new', { labs, boot: performanceBoot });
    await button('Show automation sidebar').click();
    await expect
      .element(page.getByRole('tab', { name: 'Settings' }))
      .toHaveAttribute('data-state', 'active');
    await page.getByRole('tab', { name: 'Performance' }).click();
    await expect
      .element(page.getByRole('region', { name: 'Total runs' }))
      .toHaveTextContent('Total runs loaded: 0.');
    const counts = page.getByRole('region', { name: 'Automation status counts' });
    for (const label of ['In progress', 'Completed', 'Stopped']) {
      await expect
        .element(counts.getByRole('button', { name: label, exact: true }))
        .toHaveTextContent('0');
    }
    await expect
      .element(page.getByRole('status').filter({ hasText: 'No members yet' }))
      .toHaveTextContent("Once someone starts your automation, they'll show here");
    await expect.element(button('Search members')).not.toBeInTheDocument();
    expect(stats.requests).toHaveLength(0);
    expect(runs.requests).toHaveLength(0);
  });

  for (const { title, rule } of [
    {
      title: 'Free member signed up',
      rule: { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
    },
    {
      title: 'Paid subscription started',
      rule: {
        trigger_type: 'paid_subscription_started',
        scope: 'any_paid_tier',
        product_id: null,
        direction: null,
      },
    },
  ] as const) {
    it(`selects ${title} with Stripe connected`, async () => {
      fakeAutomations([]);
      fakeAdminEndpoint('GET', /\/tiers\/\?/, { tiers: [] });
      const create = serveCreation();
      await renderAdminApp('/automations/new', {
        labs: { ...labs, automationsLeadMagnets: false },
        boot: {
          browseSettings: {
            response: settingsResponse({
              settings: { stripe_secret_key: 'sk_test', stripe_publishable_key: 'pk_test' },
            }),
          },
        },
      });
      await expect.element(page.getByText('Select a trigger', { exact: true })).toBeVisible();
      await expect
        .element(page.getByRole('button').getByText('Label added', { exact: true }))
        .not.toBeInTheDocument();
      await expect.element(button('Hide automation sidebar')).not.toBeInTheDocument();
      await page.getByRole('button', { name: new RegExp(`^${title}`) }).click();
      if (rule.trigger_type === 'paid_subscription_started') {
        await expect
          .element(page.getByText('Triggered when a new or free member starts:', { exact: true }))
          .toBeVisible();
      }
      await expect.element(button('Show automation sidebar')).toBeVisible();
      await button('Show automation sidebar').click();
      await expect
        .element(page.getByRole('tab', { name: 'Settings' }))
        .toHaveAttribute('data-state', 'active');
      await expect
        .element(page.getByRole('textbox', { name: 'Automation name', exact: true }))
        .toBeVisible();
      await button('Hide automation sidebar').click();
      await expect.element(button('Save')).toBeEnabled();
      expect(create.requests).toHaveLength(0);
      // The canvas shifts while the sidebar collapses, and a click on a moving add-step button can
      // press it and let go beside it, which opens nothing.
      await settleTransitions();
      await addWait();
      await button('Save').click();
      await expect.poll(() => create.requests.length).toBe(1);
      await expect.element(button('Show automation sidebar')).toBeVisible();
      expect(create.requests[0].body).toMatchObject({
        automations: [
          {
            trigger_rules: [rule],
          },
        ],
      });
    });
  }

  it('shows trigger chooser when lead magnets is enabled, even if Stripe is not', async () => {
    fakeAutomations([]);
    await renderAdminApp('/automations/new', {
      labs: { ...labs, automationsLeadMagnets: true },
    });

    await expect.element(page.getByText('Select a trigger', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /^Free member signed up/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole('button').getByText('Label added', { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /^Paid subscription started/ }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: /^Paid subscription changed/ }))
      .not.toBeInTheDocument();
  });

  it('shows the member entered segment trigger only when automationsSegments is enabled', async () => {
    fakeAutomations([]);
    await renderAdminApp('/automations/new', {
      labs: { ...labs, automationsLeadMagnets: true },
    });
    await expect.element(page.getByText('Select a trigger', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('button').getByText('Member entered segment', { exact: true }))
      .not.toBeInTheDocument();
  });

  it('shows trigger chooser when automationsSegments is enabled, even if Stripe is not', async () => {
    fakeAutomations([]);
    await renderAdminApp('/automations/new', {
      labs: { ...labs, automationsSegments: true },
    });

    await expect.element(page.getByText('Select a trigger', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('button').getByText('Member entered segment', { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole('button').getByText('Label added', { exact: true }))
      .not.toBeInTheDocument();
  });

  for (const action of ['Save', 'Publish'] as const) {
    it(`validates segment selection before ${action.toLowerCase()} and keeps the draft when Core rejects the trigger`, async () => {
      // Prototype: otherwise the save is kept in the browser rather than sent to Core.
      setFakeSegmentSaves(false);
      fakeAutomations([]);
      const createAutomation = fakeAdminEndpoint(
        'POST',
        '/automations/',
        () =>
          new Response(JSON.stringify({ errors: [{ message: 'Invalid automation payload.' }] }), {
            status: 422,
          }),
      );
      const vips = segmentFixture({
        id: '64b6f7b7c8f1a2b3c4d5e6f8',
        name: 'VIPs',
        filter: 'label:vip',
      });
      const locals = segmentFixture({
        id: '64b6f7b7c8f1a2b3c4d5e6f9',
        name: 'Hollywood locals',
        filter: 'geolocation:~Hollywood',
      });
      fakeAdminEndpoint('GET', '/segments/', { segments: [vips, locals] });
      fakeMembers(({ filter }) => (filter === vips.filter ? [member(), member()] : [member()]));

      await renderAdminApp('/automations/new', { labs: { ...labs, automationsSegments: true } });
      await page.getByRole('button').getByText('Member entered segment', { exact: true }).click();
      await expect
        .element(page.getByRole('heading', { name: 'Member entered segment', exact: true }))
        .toBeVisible();
      const picker = page.getByRole('combobox', {
        name: 'Triggered when a member enters this segment:',
      });
      await expect.element(picker).toHaveTextContent('Select a segment...');
      await button('Save').click();
      await expect.element(picker).toHaveAttribute('aria-invalid', 'true');
      await expect.element(page.getByText('Select a segment', { exact: true })).toBeVisible();
      await settleTransitions();
      await addWait();
      await button('Publish').click();
      await expect.element(page.getByText('Select a segment', { exact: true })).toBeVisible();
      expect(createAutomation.requests).toHaveLength(0);

      await button('Show automation sidebar').click();
      await expect
        .element(
          page.getByText('Members stop early if they unsubscribe or leave the segment.', {
            exact: true,
          }),
        )
        .toBeVisible();
      await picker.click();
      const vipsOption = page.getByRole('option', { name: `${vips.name} 2`, exact: true });
      await expect.element(vipsOption).toBeVisible();
      await expect.element(page.getByRole('option', { name: 'New segment' })).toBeVisible();
      await expect
        .element(page.getByRole('combobox', { name: 'Search segments' }))
        .not.toBeInTheDocument();
      await page.getByRole('option', { name: `${locals.name} 1`, exact: true }).click();
      await expect.element(picker).toHaveTextContent(locals.name);
      await expect.element(picker).not.toHaveAttribute('aria-invalid');
      await expect
        .element(
          page.getByText(
            `Members stop early if they unsubscribe or leave the ${locals.name} segment.`,
            { exact: true },
          ),
        )
        .toBeVisible();

      await button(action).click();
      if (action === 'Publish') {
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Publish', exact: true })
          .click();
      }
      if (action === 'Publish') {
        const dialog = page.getByRole('alertdialog');
        await expect.element(dialog.getByRole('button', { name: 'Retry' })).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog).toHaveCount(0);
      } else {
        await expect.element(button('Retry')).toBeVisible();
      }
      expect(currentRoute()).toBe('/automations/new');
      await expect.poll(unsavedChangesGuarded).toBe(true);
      await expect.element(picker).toHaveTextContent(locals.name);
      expect(createAutomation.requests).toHaveLength(1);
      expect(createAutomation.requests[0].body).toMatchObject({
        automations: [
          {
            status: action === 'Publish' ? 'active' : 'inactive',
            trigger_rules: [
              {
                trigger_type: 'segment_entered',
                segment_id: locals.id,
                scope: null,
                product_id: null,
                direction: null,
              },
            ],
            actions: [{ type: 'wait' }],
          },
        ],
      });
    });
  }

  it('offers a search once there are more segments than fit', async () => {
    const segments = Array.from({ length: 8 }, (_, index) => ({
      id: `64b6f7b7c8f1a2b3c4d5e6f${index}`,
      name: `Segment ${index}`,
      slug: `segment-${index}`,
      filter: `label:segment-${index}`,
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    }));
    const search = page.getByRole('combobox', { name: 'Search segments' });
    fakeAutomations([]);
    fakeMembers([member()]);
    fakeAdminEndpoint('GET', '/segments/', { segments });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsSegments: true } });
    await page.getByRole('button').getByText('Member entered segment', { exact: true }).click();
    await page
      .getByRole('combobox', { name: 'Triggered when a member enters this segment:' })
      .click();
    await expect.element(page.getByRole('option', { name: 'Segment 6 1' })).toBeVisible();
    await search.fill('segment 7');
    await expect.element(page.getByRole('option', { name: 'Segment 6 1' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('option', { name: 'Segment 7 1' })).toBeVisible();
    await expect.element(page.getByRole('option', { name: 'New segment' })).toBeVisible();
  });

  it('creates a segment from the trigger card and selects it', async () => {
    fakeAutomations([]);
    const members = fakeMembers([
      member({ name: 'Noah Bennett', email: 'noah@example.com', status: 'free' }),
      member({ name: 'Andres Lebsack', email: 'andres@example.com', status: 'paid' }),
    ]);
    const segmentWrites = fakeSegmentWrites();

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsSegments: true } });
    await page.getByRole('button').getByText('Member entered segment', { exact: true }).click();
    const picker = page.getByRole('combobox', {
      name: 'Triggered when a member enters this segment:',
    });
    await picker.click();
    await expect.element(page.getByText('No segments yet')).toBeVisible();
    await expect
      .element(page.getByRole('combobox', { name: 'Search segments' }))
      .not.toBeInTheDocument();
    await page.getByRole('option', { name: 'New segment' }).click();

    const builder = page.getByRole('dialog', { name: 'Create segment' });
    const name = builder.getByRole('textbox', { name: 'Name', exact: true });
    await expect.element(builder).toBeVisible();
    await expect.element(name).toHaveValue('');
    await expect.element(builder.getByText('Matching members')).not.toBeInTheDocument();
    expect(members.requests).toHaveLength(0);
    await builder.getByRole('button', { name: 'Create', exact: true }).click();
    await expect
      .element(builder.getByText('Add a filter to choose who is in the segment'))
      .toBeVisible();
    expect(segmentWrites.requests).toHaveLength(0);

    const suggestions = builder.getByRole('group', { name: 'Suggested filters' });
    await suggestions.getByRole('button', { name: 'New in the last 30 days' }).click();
    await expect.element(name).toHaveValue('New in the last 30 days');
    await expect.element(suggestions).not.toBeInTheDocument();
    await expect.element(builder.getByText('Noah Bennett')).toBeVisible();
    await builder.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect.element(name).toHaveValue('');
    await expect.element(builder.getByText('Matching members')).not.toBeInTheDocument();
    await expect.element(builder.getByText('Noah Bennett')).not.toBeInTheDocument();

    await suggestions.getByRole('button', { name: 'Active in the last 30 days' }).click();
    await expect.element(builder.getByText('Matching members')).toBeVisible();
    await expect.element(builder.getByText('Andres Lebsack')).toBeVisible();
    await expect.element(builder.getByRole('columnheader', { name: 'Last seen' })).toBeVisible();
    expect(members.requests.at(-1)?.filter).toBe('last_seen_at:>=now-30d');
    await expect.element(name).toHaveValue('Active in the last 30 days');
    await name.fill('Active readers');
    await builder.getByRole('button', { name: 'Create', exact: true }).click();

    await expect.element(builder).not.toBeInTheDocument();
    await expect.element(picker).toHaveTextContent('Active readers');
    await expect
      .element(
        page.getByText(
          'Members stop early if they unsubscribe or leave the Active readers segment.',
          { exact: true },
        ),
      )
      .toBeInTheDocument();
    expect(segmentWrites.requests).toMatchObject([
      {
        method: 'POST',
        body: { segments: [{ name: 'Active readers', filter: 'last_seen_at:>=now-30d' }] },
      },
    ]);
    await expect.element(picker).toHaveFocus();
  });

  it('retries matching members that fail to load', async () => {
    fakeAutomations([]);
    fakeSegmentWrites();
    fakeMembers([]);
    fakeAdminEndpoint('GET', /^\/members\/\?/, () => new Response(null, { status: 500 }));

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsSegments: true } });
    await page.getByRole('button').getByText('Member entered segment', { exact: true }).click();
    await page
      .getByRole('combobox', { name: 'Triggered when a member enters this segment:' })
      .click();
    await page.getByRole('option', { name: 'New segment' }).click();
    const builder = page.getByRole('dialog', { name: 'Create segment' });
    await builder.getByRole('button', { name: 'Active in the last 30 days' }).click();
    await expect.element(builder.getByText('Couldn’t load results')).toBeVisible();

    fakeMembers([]);
    await builder.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.element(builder.getByText('No members match', { exact: true })).toBeVisible();
    await expect.element(builder.getByText('Couldn’t load results')).not.toBeInTheDocument();
  });

  it('switches between the prototype segment pickers', async () => {
    fakeAutomations([]);
    fakeMembers([member({ name: 'Noah Bennett' })]);
    fakeAdminEndpoint('GET', '/segments/', { segments: [] });
    await renderAdminApp('/automations/new', { labs: { ...labs, automationsSegments: true } });
    await page.getByRole('button').getByText('Member entered segment', { exact: true }).click();

    const switchTo = async (version: string) => {
      await page.getByRole('button', { name: 'Prototype', exact: true }).click();
      await page.getByRole('combobox', { name: 'Segment picker', exact: true }).click();
      await page.getByRole('option', { name: version }).click();
      await page.getByRole('button', { name: 'Prototype', exact: true }).click();
      await expect.element(page.getByRole('dialog', { name: 'Prototype' })).not.toBeInTheDocument();
    };
    const openBuilder = async () => {
      await page
        .getByRole('combobox', { name: 'Triggered when a member enters this segment:' })
        .click();
      await page.getByRole('option', { name: 'New segment' }).click();
    };

    await openBuilder();
    const dialog = page.getByRole('dialog', { name: 'Create segment', exact: true });
    await expect.element(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await switchTo('V1');
    await openBuilder();
    const v1 = page.getByRole('dialog', { name: 'New segment', exact: true });
    await expect.element(v1).toBeVisible();
    await v1.getByRole('button', { name: 'Cancel' }).click();

    await switchTo('V3');
    await openBuilder();
    await expect.element(dialog.getByText('Noah Bennett')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await switchTo('V2');
    await openBuilder();
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText('Noah Bennett')).not.toBeInTheDocument();
  });

  it('locks the segment while the automation is on', async () => {
    const vips = {
      id: '64b6f7b7c8f1a2b3c4d5e6f8',
      name: 'VIPs',
      slug: 'vips',
      filter: 'label:vip',
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    };
    fakeMembers([]);
    fakeAdminEndpoint('GET', '/segments/', { segments: [vips] });
    fakeAdminEndpoint('GET', '/automations/first/', {
      automations: [
        {
          ...detail('first'),
          status: 'active',
          trigger_rules: buildTriggerRules({
            triggerType: 'segment_entered',
            segmentId: vips.id,
          }),
        },
      ],
    });
    await renderAdminApp('/automations/first', { labs: { ...labs, automationsSegments: true } });
    const picker = page.getByRole('combobox', {
      name: 'Triggered when a member enters this segment:',
    });
    await expect.element(picker).toHaveTextContent(vips.name);
    await expect.element(picker).toBeDisabled();
    await expect.element(picker).toHaveAccessibleDescription('Turn off automation to edit trigger');
  });

  it('focuses the label picker without opening it when its label is clicked', async () => {
    fakeAutomations([]);
    fakeMembers([]);
    const spring = buildLabel({ name: 'Spring ebook' });
    const labels = fakeAdminEndpoint('GET', /^\/labels\/\?/, { labels: [spring] });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
    await page.getByRole('button').getByText('Label added', { exact: true }).click();
    const picker = page.getByRole('combobox', {
      name: 'Triggered when this label is added to a member:',
    });

    const triggerLabel = page.getByText('Triggered when this label is added to a member:', {
      exact: true,
    });
    await triggerLabel.hover();
    await expect.poll(() => picker.element().matches(':hover')).toBe(false);
    await triggerLabel.click();
    await expect.element(picker).toHaveFocus();
    await expect.element(picker).toHaveAttribute('aria-expanded', 'false');
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
    expect(labels.requests).toHaveLength(0);

    await userEvent.keyboard('{Enter}');
    await expect
      .element(page.getByRole('option', { name: spring.name, exact: true }))
      .toBeVisible();
    await userEvent.keyboard('{Escape}');
    await picker.hover();
    await expect.poll(() => picker.element().matches(':hover')).toBe(true);
    await picker.click();
    await expect
      .element(page.getByRole('option', { name: spring.name, exact: true }))
      .toBeVisible();
  });

  it('dismisses the label picker when clicking elsewhere in its trigger card', async () => {
    fakeAutomations([]);
    fakeMembers([]);
    const spring = buildLabel({ name: 'Spring ebook' });
    fakeAdminEndpoint('GET', /^\/labels\/\?/, { labels: [spring] });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
    await page.getByRole('button').getByText('Label added', { exact: true }).click();
    const picker = page.getByRole('combobox', {
      name: 'Triggered when this label is added to a member:',
    });
    const search = page.getByRole('combobox', { name: 'Search labels' });

    await picker.click();
    await search.fill('Spring');
    await expect.element(search).toBeVisible();
    await page.getByText('Label added', { exact: true }).click();
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
    await expect.element(picker).toHaveFocus();

    await picker.click();
    await expect.element(search).toHaveValue('');
    await expect
      .element(page.getByRole('option', { name: spring.name, exact: true }))
      .toBeVisible();
    await page.getByTestId('automation-canvas').click({ position: { x: 20, y: 100 }, force: true });
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
  });

  for (const action of ['Save', 'Publish'] as const) {
    it(`validates label selection before ${action.toLowerCase()} and sends the selected label`, async () => {
      fakeAutomations([]);
      const createAutomation = serveCreation();
      fakeMembers([]);
      const spring = buildLabel({ name: 'Spring ebook' });
      fakeAdminEndpoint('GET', /^\/labels\/\?/, { labels: [spring] });
      fakeAdminEndpoint('GET', `/labels/${spring.id}/`, { labels: [spring] });

      await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
      await page.getByRole('button').getByText('Label added', { exact: true }).click();
      await expect
        .element(page.getByRole('heading', { name: 'Label added', exact: true }))
        .toBeVisible();
      const picker = page.getByRole('combobox', {
        name: 'Triggered when this label is added to a member:',
      });
      await expect.element(picker).toHaveTextContent('Search or create a label...');
      await button('Save').click();
      await expect.element(picker).toHaveAttribute('aria-invalid', 'true');
      await expect.element(page.getByText('Select a label', { exact: true })).toBeVisible();
      await settleTransitions();
      await addWait();
      await button('Publish').click();
      await expect.element(page.getByText('Select a label', { exact: true })).toBeVisible();
      await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
      expect(createAutomation.requests).toHaveLength(0);

      await button('Show automation sidebar').click();
      await expect
        .element(
          page.getByText('Members stop early if they unsubscribe or the label is removed.', {
            exact: true,
          }),
        )
        .toBeVisible();
      await picker.click();
      await page.getByRole('option', { name: spring.name, exact: true }).click();
      await expect.element(picker).toHaveTextContent(spring.name);
      await expect.element(picker).not.toHaveAttribute('aria-invalid');
      await expect
        .element(
          page.getByText(
            `Members stop early if they unsubscribe or the ${spring.name} label is removed.`,
            { exact: true },
          ),
        )
        .toBeVisible();
      await button(action).click();
      if (action === 'Publish') {
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Publish', exact: true })
          .click();
      }
      await expect.poll(currentRoute).toBe('/automations/created');
      await expect.element(button(action === 'Publish' ? 'Published' : 'Save')).toBeDisabled();
      if (action === 'Publish') {
        await expect.element(picker).toBeDisabled();
        await expect
          .element(picker)
          .toHaveAccessibleDescription('Turn off automation to edit trigger');
      } else {
        await expect.element(picker).toBeEnabled();
      }
      expect(createAutomation.requests).toHaveLength(1);
      expect(createAutomation.requests[0].body).toMatchObject({
        automations: [
          {
            status: action === 'Publish' ? 'active' : 'inactive',
            trigger_rules: [
              {
                trigger_type: 'label_added',
                label_id: spring.id,
                scope: null,
                product_id: null,
                direction: null,
              },
            ],
            actions: [{ type: 'wait' }],
          },
        ],
      });
    });
  }

  it('counts holders of the selected label before publishing', async () => {
    fakeAutomations([]);
    const spring = buildLabel({ name: 'Spring ebook' });
    const members = fakeMembers(
      Array.from({ length: 3 }, () => member({ labels: [spring] })),
      { labels: [spring] },
    );
    fakeAdminEndpoint('GET', `/labels/${spring.id}/`, { labels: [spring] });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
    await page.getByRole('button').getByText('Label added', { exact: true }).click();
    await page
      .getByRole('combobox', { name: 'Triggered when this label is added to a member:' })
      .click();
    await page.getByRole('option', { name: spring.name, exact: true }).click();
    await addWait();
    await button('Publish').click();

    const dialog = page.getByRole('alertdialog', { name: 'Start your automation?' });
    await expect
      .element(dialog)
      .toHaveTextContent(
        'Once published, your automation goes live. Members who get the Spring ebook label from now on will be enrolled automatically.',
      );
    await expect(members).toHaveSentFilter(`labels.id:'${spring.id}'`);
    await expect
      .element(dialog)
      .toHaveTextContent('The 3 members already labeled Spring ebook will not be enrolled.');
  });

  it('searches for and creates a label in the trigger picker', async () => {
    fakeAutomations([]);
    const spring = buildLabel({ name: 'Spring ebook' });
    const labels = fakeAdminEndpoint('GET', /^\/labels\/\?/, { labels: [] });
    const createLabel = fakeAdminEndpoint('POST', '/labels/', { labels: [spring] });
    fakeAdminEndpoint('GET', `/labels/${spring.id}/`, { labels: [spring] });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
    await page.getByRole('button').getByText('Label added', { exact: true }).click();
    const picker = page.getByRole('combobox', {
      name: 'Triggered when this label is added to a member:',
    });
    await picker.click();
    await page.getByRole('combobox', { name: 'Search labels' }).fill(spring.name);
    await page.getByRole('option', { name: `Create “${spring.name}”` }).click();
    await expect.element(picker).toHaveTextContent(spring.name);
    expect(createLabel.lastRequest?.body).toEqual({ labels: [{ name: spring.name }] });
    expect(labels.lastRequest?.url).toContain('filter=');
  });

  it('fetches fresh labels on reopen and lets a deleted draft selection be replaced', async () => {
    fakeAutomations([]);
    const spring = buildLabel({ name: 'Spring ebook' });
    const fall = buildLabel({ name: 'Fall guide' });
    let springDeleted = false;
    fakeAdminEndpoint('GET', /^\/labels\/\?/, () => ({
      labels: springDeleted ? [fall] : [spring],
    }));
    fakeAdminEndpoint('GET', `/labels/${spring.id}/`, () =>
      springDeleted ? new Response(null, { status: 404 }) : { labels: [spring] },
    );
    fakeAdminEndpoint('GET', `/labels/${fall.id}/`, { labels: [fall] });

    await renderAdminApp('/automations/new', { labs: { ...labs, automationsLeadMagnets: true } });
    await page.getByRole('button').getByText('Label added', { exact: true }).click();
    const picker = page.getByRole('combobox', {
      name: 'Triggered when this label is added to a member:',
    });
    await picker.click();
    await page.getByRole('option', { name: spring.name, exact: true }).click();
    await expect.element(picker).toHaveTextContent(spring.name);

    springDeleted = true;
    await picker.click();
    const replacement = page.getByRole('option', { name: fall.name, exact: true });
    await expect.element(replacement).toBeVisible();
    await expect
      .element(page.getByRole('option', { name: spring.name, exact: true }))
      .not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(picker).toHaveTextContent('Spring ebook (deleted)');
    await expect.element(picker).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByText('Select a different label', { exact: true })).toBeVisible();

    await picker.click();
    await replacement.click();
    await expect.element(picker).toHaveTextContent(fall.name);
    await expect.element(picker).not.toHaveAttribute('aria-invalid');
  });
});
