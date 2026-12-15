import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  automation,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeAutomations,
  renderAdminApp,
} from '@test-utils/acceptance';
import type {
  AutomationDetail,
  AutomationStatus,
  AutomationStats,
} from '@tryghost/admin-x-framework/api/automations';
import { detail } from './run-history.test-utils';
import { automationsScreen } from './automations.screen';

const flags = { labs: { automations: true } };
const dialog = () => page.getByRole('alertdialog');
const actions = () => page.getByRole('button', { name: 'Actions for Welcome series' });

const setup = (status: AutomationStatus = 'inactive', stats?: AutomationStats | null) => {
  let saved = { ...detail('first'), status };
  fakeAutomations(() => [
    automation({
      id: saved.id,
      name: saved.name,
      description: saved.description,
      slug: 'member-welcome-email-free',
      status: saved.status,
      ...(stats !== undefined && { stats: stats ?? undefined }),
    }),
  ]);
  const saveStatus = (nextStatus: AutomationStatus) => {
    saved = { ...saved, status: nextStatus };
    return { automations: [saved] };
  };
  const read = fakeAdminEndpoint('GET', '/automations/first/', () => ({ automations: [saved] }));
  const edit = fakeAdminEndpoint('PUT', '/automations/first/', ({ body }) => {
    const payload = (body as { automations: Partial<AutomationDetail>[] }).automations[0];
    return saveStatus(payload.status ?? saved.status);
  });
  return { edit, read, saveStatus };
};

const openConfirmation = async (label: 'Turn off') => {
  await actions().click();
  await expect(page.getByRole('menuitem')).toHaveCount(2);
  await page.getByRole('menuitem', { name: label, exact: true }).click();
  await expect.element(dialog()).toBeVisible();
};

describe('Automation list status actions', () => {
  it.each([
    { status: 'active' as const, items: ['Turn off', 'Archive'] },
    { status: 'inactive' as const, items: ['Archive'] },
    { status: 'archived' as const, items: ['Unarchive'] },
  ])('shows valid actions for $status', async ({ status, items }) => {
    const { edit } = setup(status);
    await renderAdminApp('/automations', {
      labs: { automations: true },
    });

    if (status === 'archived') {
      await page.getByRole('combobox', { name: 'Automations to show' }).click();
      await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    }

    await expect(page.getByTestId('automation-list-row')).toHaveCount(1);
    await actions().click();
    await expect(page.getByRole('menuitem')).toHaveCount(items.length);
    for (const name of items) {
      await expect.element(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
    }
    expect(edit.requests).toHaveLength(0);
  });

  it.each([
    { status: 'active' as const, action: 'Archive', nextStatus: 'archived' },
    { status: 'inactive' as const, action: 'Archive', nextStatus: 'archived' },
    { status: 'archived' as const, action: 'Unarchive', nextStatus: 'inactive' },
  ])('$action saves only status and refreshes the list', async ({ status, action, nextStatus }) => {
    const { edit, read } = setup(status);
    await renderAdminApp('/automations', { labs: { automations: true } });

    if (status === 'archived') {
      await page.getByRole('combobox', { name: 'Automations to show' }).click();
      await page.getByRole('option', { name: 'All automations', exact: true }).click();
    }
    await actions().click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();

    await expect.poll(() => edit.requests.length).toBe(1);
    expect(edit.requests[0].body).toEqual({ automations: [{ status: nextStatus }] });
    if (nextStatus === 'archived') {
      await expect(page.getByTestId('automation-list-row')).toHaveCount(0);
      await page.getByRole('combobox', { name: 'Automations to show' }).click();
      await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    }
    await expect
      .element(page.getByTestId('automation-list-row'))
      .toMatchTextContent(nextStatus === 'archived' ? 'Archived' : 'Off');
    expect(read.requests).toHaveLength(0);
    await expect.element(automationsScreen.heading()).toBeVisible();
  });

  it('returns to active automations after unarchiving the last archived one', async () => {
    const { edit } = setup('archived');
    await renderAdminApp('/automations', { labs: { automations: true } });
    const filter = () => page.getByRole('combobox', { name: 'Automations to show' });

    await filter().click();
    await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    await actions().click();
    await page.getByRole('menuitem', { name: 'Unarchive', exact: true }).click();

    await expect.poll(() => edit.requests.length).toBe(1);
    await expect(filter()).toHaveCount(0);
    await expect.element(page.getByText('Nothing archived')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Off');
  });

  it('preserves the All automations selection after unarchiving the last archived automation', async () => {
    setup('archived');
    await renderAdminApp('/automations', flags);
    const filter = page.getByRole('combobox', { name: 'Automations to show' });
    const row = page.getByTestId('automation-list-row');

    await filter.click();
    await page.getByRole('option', { name: 'All automations', exact: true }).click();
    await expect.element(filter).toMatchTextContent('All automations');
    await expect.element(row).toMatchTextContent('Archived');
    await actions().click();
    await page.getByRole('menuitem', { name: 'Unarchive', exact: true }).click();
    await expect(filter).toHaveCount(0);
    await expect.element(row).toMatchTextContent('Off');

    await actions().click();
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect.element(filter).toMatchTextContent('All automations');
    await expect.element(row).toMatchTextContent('Archived');
  });

  it('keeps failed archiving unchanged and allows retry from the menu', async () => {
    const { saveStatus } = setup();
    let fail = true;
    const edit = fakeAdminEndpoint('PUT', '/automations/first/', () =>
      fail
        ? new Response(
            JSON.stringify({ errors: [{ message: 'Cannot archive.', type: 'ValidationError' }] }),
            {
              status: 422,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        : saveStatus('archived'),
    );
    await renderAdminApp('/automations', { labs: { automations: true } });

    await actions().click();
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect
      .element(page.getByText('Automation couldn’t be saved', { exact: true }))
      .toBeVisible();
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Off');
    await expect.element(actions()).toBeEnabled();
    await expect(dialog()).toHaveCount(0);

    fail = false;
    await actions().click();
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect.poll(() => edit.requests.length).toBe(2);
    expect(edit.requests[1].body).toEqual({ automations: [{ status: 'archived' }] });
    await expect(page.getByTestId('automation-list-row')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Automations to show' }).click();
    await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Archived');
  });

  it('disables the action menu while archiving', async () => {
    const { saveStatus } = setup();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const edit = fakeAdminEndpoint('PUT', '/automations/first/', async () => {
      await pending;
      return saveStatus('archived');
    });
    await renderAdminApp('/automations', { labs: { automations: true } });

    await actions().click();
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    try {
      await expect.element(actions()).toBeDisabled();
      await expect.poll(() => edit.requests.length).toBe(1);
    } finally {
      release();
    }
    await expect(page.getByTestId('automation-list-row')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Automations to show' }).click();
    await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Archived');
    await expect.element(actions()).toBeEnabled();
  });

  it('opens the menu and confirmation on narrow screens', async () => {
    setup('active');
    await page.viewport(400, 800);
    try {
      await renderAdminApp('/automations', flags);
      await actions().click();
      await expect.element(page.getByRole('menuitem', { name: 'Turn off' })).toBeVisible();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(400);
      await page.getByRole('menuitem', { name: 'Turn off' }).click();
      await expect.element(dialog()).toBeVisible();
      await dialog().getByRole('button', { name: 'Cancel' }).click();
      await expect.element(automationsScreen.heading()).toBeVisible();
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it.each([
    {
      status: 'active' as const,
      menu: 'Turn off' as const,
      title: 'Turn off automation?',
      button: 'Turn off',
      nextStatus: 'inactive',
      badge: 'Off',
    },
  ])(
    'confirms $menu and refreshes the list without opening the editor',
    async ({ status, menu, title, button, nextStatus, badge }) => {
      const { edit, read } = setup(status);
      await renderAdminApp('/automations', flags);
      await openConfirmation(menu);
      await expect.element(dialog().getByRole('heading', { name: title })).toBeVisible();
      expect(edit.requests).toHaveLength(0);
      await dialog().getByRole('button', { name: button, exact: true }).click();
      await expect(dialog()).toHaveCount(0);
      await expect.poll(() => edit.requests.length).toBe(1);
      expect(edit.requests[0].body).toEqual({ automations: [{ status: nextStatus }] });
      await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent(badge);
      expect(read.requests).toHaveLength(0);
      await expect.element(automationsScreen.heading()).toBeVisible();
    },
  );

  it('cancels without saving and restores keyboard focus to the actions button', async () => {
    const { edit } = setup('active');
    await renderAdminApp('/automations', flags);
    await expect.element(actions()).toBeVisible();
    (actions().element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByRole('menuitem', { name: 'Turn off' })).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.element(dialog()).toBeVisible();
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog()).toHaveCount(0);
    expect(edit.requests).toHaveLength(0);
    await expect.element(actions()).toHaveFocus();
  });

  it('keeps failed deactivation open and offers retry without changing status', async () => {
    const { saveStatus } = setup('active');
    let fail = true;
    const edit = fakeAdminEndpoint('PUT', '/automations/first/', () =>
      fail
        ? new Response(
            JSON.stringify({
              errors: [{ message: 'Add an email body.', type: 'ValidationError' }],
            }),
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          )
        : saveStatus('inactive'),
    );
    await renderAdminApp('/automations', flags);
    await openConfirmation('Turn off');
    await dialog().getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect.element(dialog().getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Live');
    expect(edit.requests).toHaveLength(1);
    fail = false;
    await dialog().getByRole('button', { name: 'Retry' }).click();
    await expect(dialog()).toHaveCount(0);
    await expect.poll(() => edit.requests.length).toBe(2);
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Off');
  });

  it('prevents dismissal and duplicate writes while saving', async () => {
    const { saveStatus } = setup('active');
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const edit = fakeAdminEndpoint('PUT', '/automations/first/', async () => {
      await pending;
      return saveStatus('inactive');
    });
    await renderAdminApp('/automations', flags);
    await openConfirmation('Turn off');
    await dialog().getByRole('button', { name: 'Turn off', exact: true }).click();
    try {
      // The mutation becomes pending before MSW captures the request.
      await expect.poll(() => edit.requests.length).toBe(1);
      await expect.element(dialog().getByRole('button', { name: 'Cancel' })).toBeDisabled();
      await expect.element(dialog().getByRole('button', { name: 'Turning off...' })).toBeDisabled();
      await userEvent.keyboard('{Escape}');
      await expect.element(dialog()).toBeVisible();
      expect(edit.requests).toHaveLength(1);
    } finally {
      release();
    }
    await expect(dialog()).toHaveCount(0);
    await expect.element(page.getByTestId('automation-list-row')).toMatchTextContent('Off');
    expect(edit.requests).toHaveLength(1);
  });
});

describe('Admin 7 automation row menu', () => {
  const renderList = async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/automations', { labs: { automations: true, admin7Design: true } });
  };
  const command = (name: string) => page.getByRole('menuitem', { name, exact: true });

  it('only offers Duplicate across Live and Archived flows and creates both copies switched off', async () => {
    const live = automation({ id: 'first', name: 'Live flow', status: 'active' });
    const archived = automation({ id: 'second', name: 'Old flow', status: 'archived' });
    fakeAutomations([live, archived]);
    for (const flow of [live, archived]) {
      fakeAdminEndpoint('GET', `/automations/${flow.id}/`, {
        automations: [{ ...detail(flow.id), name: flow.name, status: flow.status }],
      });
    }
    const create = fakeAdminEndpoint('POST', '/automations/', { automations: [detail('copy')] });
    await renderList();
    const rows = automationsScreen.rows();
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await page.getByRole('combobox', { name: 'Automations to show' }).click();
    await page.getByRole('option', { name: 'All automations', exact: true }).click();
    await expect(rows).toHaveCount(2);
    await expect.element(rows.first()).not.toHaveAttribute('data-selected');
    await userEvent.keyboard('{Meta>}a{/Meta}');
    await rows.last().click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveCount(1);
    await command('Duplicate').click();
    await expect.poll(() => create.requests.length).toBe(2);
    for (const [index, flow] of [live, archived].entries()) {
      expect(create.requests[index].body).toMatchObject({
        automations: [{ name: `Copy of ${flow.name}`, status: 'inactive' }],
      });
    }
    await expect.element(rows.first()).not.toHaveAttribute('data-selected');
  });

  it('archives only the selected Live and Off flows after one confirmation', async () => {
    const first = automation({ id: 'first', name: 'Live flow', status: 'active' });
    const second = automation({ id: 'second', name: 'Off flow', status: 'inactive' });
    const keep = automation({ id: 'third', name: 'Untouched', status: 'active' });
    const archive = (id: string) =>
      fakeAdminEndpoint('PUT', '/automations/' + id + '/', {
        automations: [{ ...detail(id), status: 'archived' }],
      });
    const one = archive(first.id);
    const two = archive(second.id);
    const third = archive(keep.id);
    fakeAutomations([first, second, keep]);
    await renderList();
    const rows = automationsScreen.rows();
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await rows.nth(1).click({ modifiers: ['Shift'] });
    await rows.first().click({ button: 'right' });
    await expect.element(command('Duplicate')).toBeVisible();
    await expect.element(command('Turn off')).not.toBeInTheDocument();
    await command('Archive').click();
    const confirmation = page.getByRole('alertdialog', { name: 'Archive 2 automations?' });
    await expect.element(confirmation).toBeVisible();
    expect(one.requests).toHaveLength(0);
    await confirmation.getByRole('button', { name: 'Archive' }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
    for (const request of [one, two]) {
      expect(request.requests).toHaveLength(1);
      expect(request.lastRequest?.body).toEqual({ automations: [{ status: 'archived' }] });
    }
    expect(third.requests).toHaveLength(0);
    await expect.element(rows.first()).not.toHaveAttribute('data-selected');
  });

  it.each(['active', 'inactive', 'archived'] as const)(
    'duplicates an %s automation as a separate Off flow',
    async (status) => {
      const source = { ...detail('first'), status };
      const copy = { ...detail('copy'), name: 'Copy of Welcome series', slug: null };
      const read = fakeAdminEndpoint('GET', '/automations/first/', { automations: [source] });
      const create = fakeAdminEndpoint('POST', '/automations/', { automations: [copy] });
      const originalRow = automation({ id: source.id, name: source.name, status });
      const copyRow = automation({ id: copy.id, name: copy.name, status: 'inactive' });
      fakeAutomations(() => (create.requests.length ? [originalRow, copyRow] : [originalRow]));
      await renderList();
      if (status === 'archived') {
        await page.getByRole('combobox', { name: 'Automations to show' }).click();
        await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
      }

      await automationsScreen.rows().click({ button: 'right' });
      expect(read.requests).toHaveLength(0);
      await command('Duplicate').click();
      await expect.element(page.getByRole('button', { name: 'Edit copy' })).toBeVisible();
      expect(read.requests).toHaveLength(1);
      expect(create.requests).toHaveLength(1);
      expect(create.requests[0].body).toMatchObject({
        automations: [
          {
            name: copy.name,
            description: source.description,
            status: 'inactive',
            trigger_rules: source.trigger_rules,
            actions: [
              {
                type: 'wait',
                data: { wait_hours: 24 },
              },
            ],
            edges: [],
          },
        ],
      });
      if (status === 'archived') {
        fakeAdminEndpoint('GET', '/automations/copy/', { automations: [copy] });
        await page.getByRole('button', { name: 'Edit copy' }).click();
        await expect
          .element(page.getByRole('textbox', { name: 'Automation name' }))
          .toHaveValue(copy.name);
        return;
      }
      await expect.element(automationsScreen.link(source.name)).toBeVisible();
      await expect.element(automationsScreen.link(copy.name)).toBeVisible();
    },
  );

  it('keeps the original and allows a retry when creating the copy fails', async () => {
    setup('active');
    fakeAdminEndpoint('POST', '/automations/', () =>
      Response.json(
        { errors: [{ message: 'Cannot add automation.', type: 'ValidationError' }] },
        { status: 422 },
      ),
    );
    await renderList();
    await automationsScreen.rows().click({ button: 'right' });
    await command('Duplicate').click();
    await expect.element(page.getByText('Automation couldn’t be duplicated')).toBeVisible();
    await expect.element(automationsScreen.rows()).toMatchTextContent('Live');
    await automationsScreen.rows().click({ button: 'right' });
    await expect.element(command('Duplicate')).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('disables Duplicate at the automation limit', async () => {
    // The real browse endpoint returns all automations in a single response.
    fakeAdminEndpoint('GET', '/automations/', {
      automations: Array.from({ length: 50 }, (_, index) => automation({ id: String(index) })),
    });
    await renderList();
    await automationsScreen.rows().first().click({ button: 'right' });
    await expect.element(command('Duplicate')).toHaveAttribute('aria-disabled', 'true');
    await expect.element(command('Archive')).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('confirms archiving a live automation from the row menu and preserves focus on cancel', async () => {
    const { edit, read } = setup('active', {
      last_run_created_at: null,
      total_run_count: 1500,
      in_progress_run_count: 1234,
    });
    await renderList();
    await automationsScreen.rows().click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveCount(3);
    await expect.element(command('Turn off')).toBeVisible();
    await command('Archive').click();
    await expect.element(dialog()).toMatchTextContent('Archive automation?');
    await expect.element(dialog()).toMatchTextContent('1,234 runs in progress');
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await expect.element(automationsScreen.link('Welcome series')).toHaveFocus();
    expect(edit.requests).toHaveLength(0);

    await automationsScreen.rows().click({ button: 'right' });
    await command('Archive').click();
    await dialog().getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(automationsScreen.rows()).toHaveCount(0);
    expect(edit.requests).toHaveLength(1);
    expect(edit.requests[0].body).toEqual({ automations: [{ status: 'archived' }] });
    expect(read.requests).toHaveLength(0);
  });

  it('returns keyboard focus to the automation link after canceling a menu action', async () => {
    const { edit } = setup('active');
    await renderList();
    const link = automationsScreen.link('Welcome series');
    await expect.element(link).toBeVisible();
    (link.element() as HTMLElement).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await command('Turn off').click();
    await expect.element(dialog()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(link).toHaveFocus();
    expect(edit.requests).toHaveLength(0);
  });

  it('confirms turning off without run stats, then archives and restores to Off', async () => {
    const { edit } = setup('active', null);
    await renderList();
    const row = automationsScreen.rows();
    await row.click({ button: 'right' });
    await command('Turn off').click();
    await expect
      .element(dialog())
      .toMatchTextContent('any members currently in progress will be removed');
    await dialog().getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect.element(row).toMatchTextContent('Off');

    await row.click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveCount(2);
    await command('Archive').click();
    await expect(row).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Automations to show' }).click();
    await page.getByRole('option', { name: 'Archived automations', exact: true }).click();
    await row.click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveCount(2);
    await command('Unarchive').click();
    await expect.element(row).toMatchTextContent('Off');
    expect(edit.requests.map(({ body }) => body)).toEqual([
      { automations: [{ status: 'inactive' }] },
      { automations: [{ status: 'archived' }] },
      { automations: [{ status: 'inactive' }] },
    ]);
  });
});
