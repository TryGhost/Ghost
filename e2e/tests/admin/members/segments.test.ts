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

  test('saves the filters on Members as a segment and opens it', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const membersPage = new MembersListPage(page);
    const segmentPage = new SegmentPage(page, 'readers');
    await membersPage.goto();

    await membersPage.applyLabelFilter('VIP');
    await membersPage.saveAsSegment('Readers');

    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members/segments/readers');
    await expect(segmentPage.title('Readers')).toBeVisible();
    await expect(sidebar.getNavLink('Readers')).toHaveAttribute('aria-current', 'page');
    await expectListed(segmentPage.memberNames, ['Vera Reader']);
  });

  test('tries out a change to a segment, then resets it', async ({ page }) => {
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    await segmentPage.removeFilter('Label');

    await expectListed(segmentPage.memberNames, ['Vera Reader', 'Otto Outsider']);
    await expect(segmentPage.title('VIPs')).toBeVisible();
    await expect.poll(() => segmentPage.getHashRoute().params.filter).toBe('');

    await segmentPage.resetButton.click();

    await expect.poll(() => segmentPage.getHashRoute().params).toEqual({});
    await expectListed(segmentPage.memberNames, ['Vera Reader']);
    await expect(segmentPage.resetButton).toBeHidden();
  });

  test('leaves the draft once a change to a segment is undone', async ({ page }) => {
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    await segmentPage.addFilter('Name', 'Vera');

    await expect(segmentPage.resetButton).toBeVisible();
    await expect(segmentPage.saveChangesButton).toBeVisible();
    await expect.poll(() => segmentPage.getHashRoute().params.filter).toBeDefined();

    await segmentPage.removeFilter('Name');

    await expect
      .poll(() => segmentPage.getHashRoute())
      .toEqual({ path: '/members/segments/vips', params: {} });
    await expect(segmentPage.resetButton).toBeHidden();
    await expect(segmentPage.saveChangesButton).toBeHidden();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    const ownFilter = new URLSearchParams({ filter: "label:['vip']" }).toString();
    await segmentPage.goto(`/ghost/#/members/segments/vips?${ownFilter}`);

    await expect
      .poll(() => segmentPage.getHashRoute())
      .toEqual({ path: '/members/segments/vips', params: {} });
    await expect(segmentPage.resetButton).toBeHidden();
  });

  test("updates a segment's conditions from a draft after confirming", async ({ page }) => {
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    await segmentPage.removeFilter('Label');
    await segmentPage.addFilter('Name', 'Otto');
    await expectListed(segmentPage.memberNames, ['Otto Outsider']);
    await segmentPage.updateSegment();

    await expect.poll(() => segmentPage.getHashRoute().params).toEqual({});
    await page.reload();
    await expectListed(segmentPage.memberNames, ['Otto Outsider']);
    await expect(segmentPage.getFilterItem('Name').getByRole('textbox')).toHaveValue('Otto');
  });

  test('saves a draft of a segment as a new segment, keeping the first', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expectListed(segmentPage.memberNames, ['Vera Reader']);

    await segmentPage.addFilter('Name', 'Vera');
    await segmentPage.saveChangesAsNewSegment('Vera fans');

    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members/segments/vera-fans');
    await expect(sidebar.getNavLink('Vera fans')).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getNavLink('VIPs')).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ labs: { memberSegments: true, admin7Mobile: true } });

    test('offers no Clear for a segment, and Reset for a draft of it', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 800 });
      const segmentPage = new SegmentPage(page, 'vips');
      const filterSheetBar = page.getByRole('button', { name: 'Edit active filters' });
      await segmentPage.goto();
      await expectListed(segmentPage.memberNames, ['Vera Reader']);

      await expect(filterSheetBar).toBeVisible();
      await expect(segmentPage.clearFiltersButton).toBeHidden();
      await expect(segmentPage.resetButton).toBeHidden();

      const draft = new URLSearchParams({ filter: "label:['vip']+name:~'Vera'" }).toString();
      await segmentPage.goto(`/ghost/#/members/segments/vips?${draft}`);
      await expect(filterSheetBar).toBeVisible();
      await expect(segmentPage.clearFiltersButton).toBeHidden();
      await segmentPage.resetButton.click();

      await expect.poll(() => segmentPage.getHashRoute().params).toEqual({});
      await expectListed(segmentPage.memberNames, ['Vera Reader']);

      await segmentPage.goto('/ghost/#/members/segments/vips?filter=');
      await segmentPage.resetButton.click();

      await expect.poll(() => segmentPage.getHashRoute().params).toEqual({});
      await expectListed(segmentPage.memberNames, ['Vera Reader']);
    });
  });

  test('renames a segment from its page, keeping its link', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expect(segmentPage.title('VIPs')).toBeVisible();

    await segmentPage.renameSegment('Very important');

    await expect(segmentPage.title('Very important')).toBeVisible();
    await expect(sidebar.getNavLink('Very important')).toHaveAttribute('aria-current', 'page');
    expect(segmentPage.getHashRoute().path).toBe('/members/segments/vips');
  });

  test('says another segment already has a name', async ({ page }) => {
    await createSegmentFactory(page.request).create({ name: 'Outsiders', filter: 'label:-[vip]' });
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expect(segmentPage.title('VIPs')).toBeVisible();

    await segmentPage.renameSegment('Outsiders');

    await expect(page.getByText('A segment with this name already exists')).toBeVisible();
    await expect(segmentPage.title('VIPs')).toBeVisible();
  });

  test('deletes a segment after confirming, and returns to every member', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const segmentPage = new SegmentPage(page, 'vips');
    await segmentPage.goto();
    await expect(segmentPage.title('VIPs')).toBeVisible();

    await segmentPage.openDeleteDialog();
    await expect(segmentPage.deleteDialog).toContainText(
      'Deleting this segment removes it for all staff. Your members won’t be changed or removed.',
    );
    await segmentPage.deleteDialog.getByRole('button', { name: 'Delete segment' }).click();

    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members');
    await expect(sidebar.getNavLink('VIPs')).toBeHidden();
    await expectListed(segmentPage.memberNames, ['Vera Reader', 'Otto Outsider']);
    await expect(segmentPage.toast('That segment no longer exists')).toBeHidden();
  });

  test('says a segment deleted elsewhere is gone when it is renamed', async ({ page }) => {
    const sidebar = new SidebarPage(page);
    const doomed = await createSegmentFactory(page.request).create({
      name: 'Doomed',
      filter: 'label:[vip]',
    });
    const segmentPage = new SegmentPage(page, 'doomed');
    await page.reload();
    await segmentPage.goto();
    await expect(segmentPage.title('Doomed')).toBeVisible();
    await page.request.delete(`/ghost/api/admin/segments/${doomed.id}/`);

    await segmentPage.renameSegment('Very important');

    await expect(segmentPage.toast('That segment no longer exists')).toBeVisible();
    await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members');
    await expect(sidebar.getNavLink('Doomed')).toBeHidden();
  });

  test('shows a condition on a field the site has switched off, read-only', async ({ page }) => {
    await createSegmentFactory(page.request).create({ name: 'Free', filter: 'status:free' });
    const segmentPage = new SegmentPage(page, 'free');
    await page.reload();
    await segmentPage.goto();

    await expect(segmentPage.getFilterItem('Member status')).toContainText('Free');
    await expect(
      segmentPage.getFilterItem('Member status').getByRole('button', { name: 'is', exact: true }),
    ).toBeHidden();
    await expectListed(segmentPage.memberNames, ['Vera Reader', 'Otto Outsider']);

    await segmentPage.removeFilter('Member status');
    await expect(segmentPage.getFilterItem('Member status')).toHaveCount(0);
    await expect.poll(() => segmentPage.getHashRoute().params.filter).toBe('');
    await segmentPage.filterButton.click();

    await expect(page.getByRole('option', { name: 'Label', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Member status', exact: true })).toBeHidden();
  });
});
