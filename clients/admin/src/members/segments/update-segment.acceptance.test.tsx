import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import {
  automation,
  fakeAdminEndpoint,
  fakeMembers,
  fakeSegmentAutomations,
  member,
  renderAdminApp,
  segmentFixture,
  withSavedViews,
  type StoredView,
} from '@test-utils/acceptance';

const vips: StoredView = { name: 'VIPs', route: 'members', filter: { filter: "label:['VIP']" } };

it('says which active automation a segment triggers when its filter is updated', async () => {
  fakeMembers([member({ name: 'Vip One' })]);
  fakeAdminEndpoint('GET', /^\/segments\/[^/]+\/\?include=usage$/, {
    segments: [
      {
        ...segmentFixture({ id: 'vips', name: 'VIPs', filter: "label:['VIP']" }),
        usage: { posts: [] },
      },
    ],
  });
  fakeSegmentAutomations([
    {
      automation: automation({ name: 'Paid member welcome flow', status: 'active' }),
      segment: 'VIPs',
    },
  ]);
  const link = `/members/segments/vips?${new URLSearchParams({ filter: "label:['VIP','Gold']" }).toString()}`;
  await renderAdminApp(link, {
    ...withSavedViews(vips),
    labs: { automations: true, automationsSegments: true },
  });

  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Update segment' }).click();

  await expect
    .element(page.getByTestId('update-segment-dialog'))
    .toMatchTextContent(
      'VIPs is the trigger for the active automation Paid member welcome flow. Members who newly match will start this automation, and members who no longer match will stop early.',
    );
});
