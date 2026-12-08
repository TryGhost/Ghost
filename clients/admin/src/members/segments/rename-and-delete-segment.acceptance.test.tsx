import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  fakeSegmentWrites,
  member,
  renderAdminApp,
  replaceSavedViewsElsewhere,
  withSavedViews,
  type StoredView,
} from '@test-utils/acceptance';
import { membersScreen } from '@/members/members.screen';

const vips: StoredView = { name: 'VIPs', route: 'members', filter: { filter: "label:['VIP']" } };
const gold: StoredView = { name: 'Gold', route: 'members', filter: { filter: "label:['Gold']" } };

const editSegmentButton = () => page.getByRole('button', { name: 'Edit segment' });
const segmentNameInput = () => page.getByRole('textbox', { name: 'Segment name' });

async function openSegment() {
  fakeMembers([member({ name: 'Vip One' })]);
  await renderAdminApp('/members/segments/vips', {
    ...withSavedViews(vips, gold),
    labs: { memberSegments: true },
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
