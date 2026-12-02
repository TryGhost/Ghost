import { Locator } from '@playwright/test';
import { MembersListPage, SegmentPage, SidebarPage } from '@/admin-pages';
import { createMemberFactory, createSegmentFactory } from '@/data-factory';
import { expect, test } from '@/helpers/playwright';
import { usePerTestIsolation } from '@/helpers/playwright/isolation';

usePerTestIsolation();

async function expectListed(rows: Locator, expected: string[]) {
  await expect.poll(async () => (await rows.allInnerTexts()).sort()).toEqual([...expected].sort());
}

test.describe('Ghost Admin - Member segments', () => {
  test.use({ labs: { memberSegments: true } });

  test.beforeEach(async ({ page }) => {
    const members = createMemberFactory(page.request);
    await members.create({ name: 'Vera Reader', labels: ['VIP'] });
    await members.create({ name: 'Otto Outsider' });
    await createSegmentFactory(page.request).create({ name: 'VIPs', filter: 'label:[vip]' });
    await page.reload();
  });

  test('opens a segment from the sidebar, showing its conditions and only its members', async ({
    page,
  }) => {
    const sidebar = new SidebarPage(page);
    const membersPage = new MembersListPage(page);
    const segmentPage = new SegmentPage(page, 'vips');
    await membersPage.goto();

    await sidebar.getNavLink('VIPs').click();

    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members/segments/vips');
    await expect(segmentPage.title('VIPs')).toBeVisible();
    await expect(sidebar.getNavLink('VIPs')).toHaveAttribute('aria-current', 'page');
    await expect(segmentPage.getFilterItem('Label')).toContainText('VIP');
    await expectListed(segmentPage.memberNames, ['Vera Reader']);
    await expect(segmentPage.clearFiltersButton).toBeHidden();
  });

  test('offers export and bulk actions on a segment, but not adding or importing members', async ({
    page,
  }) => {
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    await expect(segmentPage.newMemberButton).toBeHidden();
    await segmentPage.openActionsMenu();
    await expect(segmentPage.getMenuItem(/Export 1 members/)).toBeVisible();
    await expect(segmentPage.getMenuItem(/Add label to 1 member/)).toBeVisible();
    await expect(segmentPage.getMenuItem(/Import members/)).toBeHidden();
  });

  test('goes back to every member from the breadcrumb', async ({ page }) => {
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expect(segmentPage.title('VIPs')).toBeVisible();

    await segmentPage.membersBreadcrumbLink.click();

    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members');
    await expectListed(segmentPage.memberNames, ['Vera Reader', 'Otto Outsider']);
  });

  test('treats the same filter on Members as a filter, not as the segment', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const membersPage = new MembersListPage(page);
    await membersPage.goto();

    await membersPage.applyLabelFilter('VIP');

    await expectListed(membersPage.memberNames, ['Vera Reader']);
    await expect(sidebar.getNavLink('Members')).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getNavLink('VIPs')).not.toHaveAttribute('aria-current', 'page');
    await expect.poll(() => membersPage.getHashRoute().path).toBe('/members');
  });

  test('says a link to a segment that no longer exists is gone, and shows every member', async ({
    page,
  }) => {
    const segmentPage = new SegmentPage(page, 'gone');
    await segmentPage.goto();

    await expect(segmentPage.toast('That segment no longer exists')).toBeVisible();
    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members');
    await expectListed(segmentPage.memberNames, ['Vera Reader', 'Otto Outsider']);
  });
});
