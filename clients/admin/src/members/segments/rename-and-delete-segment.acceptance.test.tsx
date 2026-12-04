import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  automation,
  currentRoute,
  fakeAdminEndpoint,
  fakeAutomations,
  fakeMembers,
  fakeSegmentWrites,
  member,
  renderAdminApp,
  replaceSavedViewsElsewhere,
  segmentFixture,
  withSavedViews,
  type StoredView,
} from '@test-utils/acceptance';
import { membersScreen } from '@/members/members.screen';

const vips: StoredView = { name: 'VIPs', route: 'members', filter: { filter: "label:['VIP']" } };
const gold: StoredView = { name: 'Gold', route: 'members', filter: { filter: "label:['Gold']" } };

const editSegmentButton = () => page.getByRole('button', { name: 'Edit segment' });
const segmentNameInput = () => page.getByRole('textbox', { name: 'Segment name' });

const vipsId = '000000000000000000000001';

async function openSegment(labs: Record<string, boolean> = {}) {
  fakeMembers([member({ name: 'Vip One' })]);
  await renderAdminApp('/members/segments/vips', {
    ...withSavedViews(vips, gold),
    labs: { memberSegments: true, ...labs },
  });
  await expect.element(membersScreen.memberRow('Vip One')).toBeVisible();
}

async function rename(name: string) {
  await editSegmentButton().click();
  await segmentNameInput().fill(name);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

describe('Renaming a segment', () => {
  it('says a segment deleted elsewhere is gone even when the segments cannot be fetched again', async () => {
    fakeSegmentWrites();
    await openSegment();
    replaceSavedViewsElsewhere(gold);
    fakeAdminEndpoint(
      'GET',
      '/segments/',
      { errors: [{ type: 'InternalServerError', message: 'Server error' }] },
      { status: 500 },
    );

    await rename('Very important');

    await expect.element(page.getByText('That segment no longer exists')).toBeVisible();
    await expect.poll(currentRoute).toBe('/members');
  });

  it('keeps the rename open while it saves', async () => {
    let respond = () => {};
    fakeSegmentWrites({
      respondAfter: new Promise<void>((resolve) => {
        respond = resolve;
      }),
    });
    await openSegment();

    await rename('Very important');
    await userEvent.keyboard('{Escape}');

    await expect.element(segmentNameInput()).toBeVisible();
    respond();
    await expect.element(segmentNameInput()).not.toBeInTheDocument();
    await expect.element(page.getByTestId('segment-title')).toHaveTextContent('Very important');
  });
});

function fakeSegmentUsage() {
  fakeAdminEndpoint('GET', /^\/segments\/[^/]+\/\?include=usage$/, {
    segments: [
      segmentFixture({
        id: vipsId,
        name: vips.name,
        filter: vips.filter.filter,
        usage: { posts: [] },
      }),
    ],
  });
}

function fakeSegmentAutomations(
  references: { id: string; name: string; status: 'active' | 'inactive' }[],
) {
  fakeAutomations(references.map(({ id, name, status }) => automation({ id, name, status })));
  for (const { id, name, status } of references) {
    fakeAdminEndpoint('GET', `/automations/${id}/`, {
      automations: [
        {
          ...automation({ id, name, status }),
          trigger_rules: [{ trigger_type: 'segment_entered', segment_id: vipsId }],
        },
      ],
    });
  }
}

const automationLabs = { automations: true, automationsSegments: true };

describe('Deleting a segment', () => {
  it('explains that an active automation uses the segment before deleting it', async () => {
    fakeSegmentAutomations([{ id: 'welcome', name: 'Welcome VIPs', status: 'active' }]);
    fakeSegmentUsage();
    const remove = fakeAdminEndpoint('DELETE', /^\/segments\/[^/]+\/$/, {});
    await openSegment(automationLabs);

    await editSegmentButton().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    const dialog = page.getByTestId('delete-segment-dialog');
    await expect.element(dialog).toHaveTextContent('“VIPs” is in use');
    await expect
      .element(dialog)
      .toHaveTextContent(
        'It can’t be deleted while it’s the trigger for the active automation Welcome VIPs. Turn off the automation first.',
      );
    await expect
      .element(page.getByRole('button', { name: 'Delete segment', exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole('link', { name: 'Welcome VIPs', exact: true }).click();
    await expect.poll(currentRoute).toBe('/automations/welcome');
    expect(remove.requests).toHaveLength(0);
  });

  it('lists every active automation that uses the segment', async () => {
    fakeSegmentAutomations([
      { id: 'welcome', name: 'Welcome VIPs', status: 'active' },
      { id: 'upsell', name: 'Upsell VIPs', status: 'active' },
    ]);
    fakeSegmentUsage();
    await openSegment(automationLabs);

    await editSegmentButton().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect
      .element(page.getByTestId('delete-segment-dialog'))
      .toHaveTextContent(
        'It can’t be deleted while it’s the trigger for these active automations: Welcome VIPs, Upsell VIPs. Turn them off first.',
      );
  });

  it('deletes a segment that only inactive automations use', async () => {
    fakeSegmentAutomations([{ id: 'draft', name: 'Draft automation', status: 'inactive' }]);
    fakeSegmentUsage();
    const remove = fakeAdminEndpoint('DELETE', /^\/segments\/[^/]+\/$/, {});
    await openSegment(automationLabs);

    await editSegmentButton().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete segment', exact: true }).click();

    await expect.poll(() => remove.requests.length).toBe(1);
  });

  it('says why when an automation is turned on while the deletion is being confirmed', async () => {
    fakeSegmentAutomations([]);
    await openSegment(automationLabs);
    fakeSegmentUsage();
    const remove = fakeAdminEndpoint(
      'DELETE',
      /^\/segments\/[^/]+\/$/,
      {
        errors: [
          {
            type: 'ValidationError',
            code: 'SEGMENT_IN_ACTIVE_AUTOMATION',
            message: 'Cannot delete a segment used by an active automation.',
          },
        ],
      },
      { status: 422 },
    );

    await editSegmentButton().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete segment', exact: true }).click();

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('An active automation uses this segment. Turn it off first');
    expect(remove.requests).toHaveLength(1);
    expect(currentRoute()).toBe('/members/segments/vips');
  });
});
