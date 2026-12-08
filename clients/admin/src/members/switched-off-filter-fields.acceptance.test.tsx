import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { fakeMembers, member, renderAdminApp, settingsResponse } from '@test-utils/acceptance';

it('names a kept offer condition by its stored value when the site has no offers', async () => {
  fakeMembers([member({ name: 'Offer taker' })]);
  await renderAdminApp(
    `/members?${new URLSearchParams({ filter: "offer_redemptions:'offer_123'" }).toString()}`,
    {
      boot: {
        browseSettings: {
          response: settingsResponse({ settings: { paid_members_enabled: false } }),
        },
      },
    },
  );

  await expect.element(page.getByText('Offer', { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText('offer_123', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Select...', { exact: true })).not.toBeInTheDocument();
});
