import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  label,
  member,
  renderAdminApp,
  settleAnimations,
} from '@test-utils/acceptance';
import { importMembersScreen as imports } from './import-members.screen';
import { membersScreen } from './members.screen';

const vip = label({ name: 'VIP' });
const vipFilter = "label:['vip']";
const listLink = (path: string) =>
  `${path}?${new URLSearchParams({ filter: vipFilter, search: 'alice' }).toString()}`;

describe('Members actions', () => {
  it('exports the members the list is filtered and searched to', async () => {
    fakeMembers([member({ name: 'Alice', labels: [vip] })]);
    const exportApi = fakeAdminEndpoint('GET', /^\/members\/upload\//, () => 'email\n', {
      contentType: 'text/csv',
    });
    await renderAdminApp(listLink('/members'));
    await expect.element(membersScreen.memberRow('Alice')).toBeVisible();

    await membersScreen.openActionsMenu();
    await membersScreen.menuItem(/Export 1 members/).click();

    await expect.poll(() => exportApi.lastRequest?.url).toBeDefined();
    const sent = new URL(exportApi.lastRequest?.url ?? '').searchParams;
    expect([sent.get('limit'), sent.get('filter'), sent.get('search')]).toEqual([
      'all',
      vipFilter,
      'alice',
    ]);
  });

  it('keeps the list a new member was started from as the way back', async () => {
    fakeMembers([member({ name: 'Alice', labels: [vip] })]);
    await renderAdminApp(listLink('/members'));
    await expect.element(membersScreen.memberRow('Alice')).toBeVisible();

    await expect
      .element(membersScreen.newMemberLink())
      .toHaveAttribute('href', `#/members/new?back=${encodeURIComponent(listLink('/members'))}`);
  });

  it('returns to the list it was opened from when the import is closed', async () => {
    fakeMembers([member({ name: 'Alice', labels: [vip] })]);
    await renderAdminApp(listLink('/members/import'));
    await expect.element(imports.dropzone()).toBeVisible();
    await settleAnimations(imports.dialog().element());

    await userEvent.keyboard('{Escape}');

    await expect.poll(currentRoute).toBe(listLink('/members'));
  });

  it('shows the members an import added once it is closed', async () => {
    fakeMembers([member({ name: 'Alice' })]);
    fakeAdminEndpoint('POST', '/members/upload/', {
      meta: {
        stats: { imported: 1, invalid: [] },
        import_label: { name: 'Import', slug: 'import' },
      },
    });
    await renderAdminApp('/members/import');
    await expect.element(imports.dropzone()).toBeVisible();
    await imports
      .fileInput()
      .upload(new File(['email\nnew@example.com\n'], 'members.csv', { type: 'text/csv' }));
    await expect.element(imports.importButton(1)).toBeEnabled();
    await imports.importButton(1).click();
    await expect.element(imports.importCompleteText()).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect
      .poll(currentRoute)
      .toBe(`/members?${new URLSearchParams({ filter: "label:['import']" }).toString()}`);
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });
});
