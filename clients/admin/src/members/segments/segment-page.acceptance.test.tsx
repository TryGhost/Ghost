import { expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { getScrollParent } from '@tryghost/shade/utils';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeAdminStats,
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

  const breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
  const titleBox = title.element().getBoundingClientRect();
  const searchBox = search.element().getBoundingClientRect();
  expect(breadcrumb.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(titleBox.top);
  expect(titleBox.right).toBeLessThanOrEqual(searchBox.left);
  expect(searchBox.top).toBeGreaterThanOrEqual(titleBox.top);
  expect(searchBox.bottom).toBeLessThan(titleBox.bottom);
});

it('keeps the segment count at list size and moves the same actions to the breadcrumb on scroll', async () => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(1800, 900);
  onTestFinished(() => page.viewport(innerWidth, innerHeight));
  const segment = segmentFixture({ id: 'vips', name: 'VIPs', filter: 'label:[VIP]' });
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  fakeMembers(member.many(48));
  fakeAdminEndpoint('GET', '/segments/', { segments: [segment] });
  await renderAdminApp(`/members/segments/${segment.slug}`, { labs: { admin7Design: true } });

  const title = page.getByRole('heading', { level: 1, name: /VIPs\s*48/ });
  await expect.element(title).toBeVisible();
  const count = title.getByText('48', { exact: true }).element();
  expect(getComputedStyle(count).fontSize).toBe('17px');
  expect(getComputedStyle(count).fontWeight).toBe('500');

  const search = page.getByRole('button', { name: 'Search members', exact: true });
  const button = search.element();
  const breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
  const heading = title.element();
  const scroller = getScrollParent(heading)!;
  function centerY(element: Element) {
    const { top, height } = element.getBoundingClientRect();
    return top + height / 2;
  }
  const actionOffset = (row: Element) => Math.abs(centerY(button) - centerY(row));
  expect(actionOffset(heading)).toBeLessThan(1);

  scroller.scrollTo({ top: 12 });
  await expect.poll(() => getComputedStyle(heading).visibility).toBe('hidden');
  await expect.poll(() => actionOffset(breadcrumb.element())).toBeLessThan(1);
  expect(search.element()).toBe(button);

  scroller.scrollTo({ top: 0 });
  await expect.element(title).toBeVisible();
  await expect.poll(() => actionOffset(heading)).toBeLessThan(1);
  expect(search.element()).toBe(button);
});
