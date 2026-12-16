import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { getScrollParent } from '@tryghost/shade/utils';
import {
  fakeAdminStats,
  fakeMembers,
  member,
  renderAdminApp,
  settleTransitions,
} from '@test-utils/acceptance';
import { membersScreen } from './members.screen';

const mobileSearch = () =>
  page.getByRole('textbox', { name: 'Search members mobile', exact: true });

async function expectPrimaryInViewport() {
  await expect
    .poll(() => {
      const rect = membersScreen.newMemberLink().element().getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth;
    })
    .toBe(true);
}

afterEach(async () => {
  await page.viewport(1280, 800);
});

it.each([320, 375, 1023])(
  'keeps member actions reachable while searching at %s px',
  async (width) => {
    await page.viewport(width, 800);
    const membersApi = fakeMembers([member({ name: 'Review Member' })]);
    await renderAdminApp('/members');

    await page.getByRole('button', { name: 'Show member search', exact: true }).click();
    await expect.element(mobileSearch()).toHaveFocus();
    await mobileSearch().fill('Review');
    await expect(membersApi).toHaveSentSearch('Review');
    await expectPrimaryInViewport();

    await membersScreen.openActionsMenu();
    await expect.element(membersScreen.menuItem('Import members')).toBeVisible();
  },
);

it.each([375, 768])(
  'shows a saved member search without overlapping filter actions at %s px',
  async (width) => {
    await page.viewport(width, 800);
    fakeMembers([member({ name: 'Review Member' })]);
    await renderAdminApp('/members?search=Review&filter=status:free');

    await expect.element(mobileSearch()).toHaveValue('Review');
    await expectPrimaryInViewport();
    const saveSegment = page.getByRole('button', { name: 'Save segment', exact: true });
    const activeFilters = page.getByRole('button', { name: 'Edit active filters', exact: true });
    await expect.element(activeFilters).toBeVisible();
    await expect
      .poll(() => {
        const search = mobileSearch().element().getBoundingClientRect();
        const filters = activeFilters.element().getBoundingClientRect();
        return filters.top >= search.bottom;
      })
      .toBe(true);
    await mobileSearch().fill('Updated');
    await activeFilters.click();
    await expect.element(saveSegment).toBeVisible();
    await saveSegment.click();
    await expect.element(page.getByRole('textbox', { name: 'Segment name' })).toBeVisible();
  },
);

it('keeps the title and count in view with search open at the desktop breakpoint', async () => {
  await page.viewport(1024, 800);
  fakeMembers(member.many(48));
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  await renderAdminApp('/members', { labs: { admin7Design: true } });
  await page.getByRole('button', { name: 'Search members', exact: true }).click();
  await expect.element(membersScreen.searchInput()).toHaveFocus();
  await settleTransitions();

  const title = page.getByRole('heading', { level: 1, name: /Members\s*48/ }).element();
  const left = title.closest('[data-page-header="left"]')!;
  const header = title.closest('[data-list-page="header"]')!;
  const height = header.getBoundingClientRect().height;
  expect(left.scrollWidth).toBeLessThanOrEqual(left.clientWidth);
  await expectPrimaryInViewport();

  getScrollParent(title)!.scrollTo({ top: 150 });
  await expect.poll(() => getComputedStyle(title).fontSize).toBe('22px');
  expect(left.scrollWidth).toBeLessThanOrEqual(left.clientWidth);
  expect(header.getBoundingClientRect().height).toBe(height);
});

it('preserves desktop expansion, Escape focus and the query when resizing to mobile', async () => {
  await page.viewport(1024, 800);
  const membersApi = fakeMembers([member({ name: 'Review Member' })]);
  await renderAdminApp('/members');

  const searchTrigger = page.getByRole('button', { name: 'Search members', exact: true });
  await searchTrigger.click();
  await expect.element(membersScreen.searchInput()).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchTrigger).toHaveFocus();
  await searchTrigger.click();
  await membersScreen.searchInput().fill('Review');
  await expect(membersApi).toHaveSentSearch('Review');
  await page.viewport(375, 800);
  await expect.element(mobileSearch()).toHaveValue('Review');
  await expectPrimaryInViewport();
});
