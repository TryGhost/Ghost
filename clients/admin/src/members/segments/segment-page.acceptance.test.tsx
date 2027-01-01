import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeMembers,
  member,
  renderAdminApp,
  segmentFixture,
} from '@test-utils/acceptance';
import { membersScreen } from '@/members/members.screen';

it('says the segments could not be loaded, rather than that the segment is gone, and retries', async () => {
  fakeMembers([member({ name: 'Vip One' })]);
  fakeAdminEndpoint(
    'GET',
    '/segments/',
    { errors: [{ type: 'InternalServerError', message: 'Server error' }] },
    { status: 500 },
  );
  await renderAdminApp('/members/segments/vips');

  await expect.element(page.getByText('Error loading segment')).toBeVisible();
  await expect.element(page.getByText('That segment no longer exists')).not.toBeInTheDocument();
  expect(currentRoute()).toBe('/members/segments/vips');

  fakeAdminEndpoint('GET', '/segments/', {
    segments: [segmentFixture({ id: 'vips', name: 'VIPs', filter: 'label:[VIP]' })],
  });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();

  await expect.element(page.getByTestId('segment-title')).toMatchTextContent('VIPs');
});

it('shows the breadcrumb above a large name that wraps beside the buttons (Admin 7 design)', async () => {
  const name =
    'Paid members who opened one of the last five newsletters and are not on the annual plan';
  const segment = segmentFixture({ id: 'long', name, filter: 'label:[VIP]' });
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  fakeMembers([member({ name: 'Vip One' })]);
  fakeAdminEndpoint('GET', '/segments/', { segments: [segment] });
  await renderAdminApp(`/members/segments/${segment.slug}`, {
    labs: { admin7Design: true },
  });

  const title = page.getByRole('heading', { level: 1 });
  const search = page.getByRole('button', { name: 'Search members', exact: true });
  await expect.element(title).toMatchTextContent(`${name} 1`);
  await expect.element(search).toBeVisible();
  await expect.element(membersScreen.addFilterButton()).toBeVisible();
  await expect(membersScreen.filterButton()).toHaveCount(0);

  const breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
  const titleBox = title.element().getBoundingClientRect();
  const searchBox = search.element().getBoundingClientRect();
  expect(breadcrumb.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(titleBox.top);
  expect(titleBox.right).toBeLessThanOrEqual(searchBox.left);
  expect(searchBox.top).toBeGreaterThanOrEqual(titleBox.top);
  expect(searchBox.bottom).toBeLessThan(titleBox.bottom);
});
