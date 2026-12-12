import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  automation,
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  fakeSegmentAutomations,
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

const labs = { automations: true, automationsSegments: true };

const editSegmentButton = () => page.getByRole('button', { name: 'Edit segment' });
const segmentNameInput = () => page.getByRole('textbox', { name: 'Segment name' });

async function openSegment(options: { labs?: Record<string, boolean> } = {}) {
  fakeMembers([member({ name: 'Vip One' })]);
  await renderAdminApp('/members/segments/vips', { ...withSavedViews(vips, gold), ...options });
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
    await expect.element(page.getByTestId('segment-title')).toMatchTextContent('Very important');
  });
});

describe('Deleting a segment', () => {
  const dialog = () => page.getByTestId('delete-segment-dialog');

  async function requestDelete() {
    fakeAdminEndpoint('GET', /^\/segments\/[^/]+\/\?include=usage$/, {
      segments: [
        {
          ...segmentFixture({ id: 'vips', name: 'VIPs', filter: "label:['VIP']" }),
          usage: { posts: [] },
        },
      ],
    });
    await editSegmentButton().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
  }

  it('says a segment that triggers an active automation can’t be deleted, and links to it', async () => {
    const welcome = automation({ name: 'Paid member welcome flow', status: 'active' });
    fakeSegmentAutomations([{ automation: welcome, segment: 'VIPs' }]);
    await openSegment({ labs });

    await requestDelete();

    await expect
      .element(dialog().getByRole('heading', { name: "Can't delete segment" }))
      .toBeVisible();
    await expect
      .element(dialog())
      .toMatchTextContent(
        'VIPs is the trigger for the active automation Paid member welcome flow. Turn off the automation to delete this segment.',
      );
    await expect
      .element(dialog().getByRole('link', { name: 'Go to automation' }))
      .toHaveAttribute('href', expect.stringContaining(`/automations/${welcome.id}`));
    await expect
      .element(dialog().getByRole('button', { name: 'Delete segment' }))
      .not.toBeInTheDocument();
  });

  it('names every active automation a segment triggers, and links to the automations', async () => {
    fakeSegmentAutomations([
      { automation: automation({ name: 'Welcome', status: 'active' }), segment: 'VIPs' },
      { automation: automation({ name: 'Upsell', status: 'active' }), segment: 'VIPs' },
      { automation: automation({ name: 'Win back', status: 'active' }), segment: 'VIPs' },
      { automation: automation({ name: 'Gold only', status: 'active' }), segment: 'Gold' },
      { automation: automation({ name: 'Paused', status: 'inactive' }), segment: 'VIPs' },
    ]);
    await openSegment({ labs });

    await requestDelete();

    await expect
      .element(dialog())
      .toMatchTextContent(
        'VIPs is the trigger for the active automations Welcome, Upsell and Win back. Turn off these automations to delete this segment.',
      );
    await expect
      .element(dialog().getByRole('link', { name: 'Go to automations' }))
      .toHaveAttribute('href', expect.stringMatching(/\/automations$/));
  });

  it('offers to delete as before when segment automations are off', async () => {
    fakeSegmentAutomations([
      { automation: automation({ name: 'Welcome', status: 'active' }), segment: 'VIPs' },
    ]);
    await openSegment({ labs: { automations: true, automationsSegments: false } });

    await requestDelete();

    await expect.element(dialog().getByText('Delete “VIPs”?')).toBeVisible();
    await expect.element(dialog().getByRole('button', { name: 'Delete segment' })).toBeEnabled();
  });
});
