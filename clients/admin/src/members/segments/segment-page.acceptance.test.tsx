import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  member,
  renderAdminApp,
  segmentFixture,
} from '@test-utils/acceptance';

it('says the segments could not be loaded, rather than that the segment is gone, and retries', async () => {
  fakeMembers([member({ name: 'Vip One' })]);
  fakeAdminEndpoint(
    'GET',
    '/segments/',
    { errors: [{ type: 'InternalServerError', message: 'Server error' }] },
    { status: 500 },
  );
  await renderAdminApp('/members/segments/vips', { labs: { memberSegments: true } });

  await expect.element(page.getByText('Error loading segment')).toBeVisible();
  await expect.element(page.getByText('That segment no longer exists')).not.toBeInTheDocument();
  expect(currentRoute()).toBe('/members/segments/vips');

  fakeAdminEndpoint('GET', '/segments/', {
    segments: [segmentFixture({ id: 'vips', name: 'VIPs', filter: 'label:[VIP]' })],
  });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();

  await expect.element(page.getByTestId('segment-title')).toHaveTextContent('VIPs');
});
