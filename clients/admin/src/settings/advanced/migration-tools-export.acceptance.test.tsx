import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  configResponse,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeSettingsScreens,
  renderAdminApp,
  settleRequests,
  staffRole,
} from '@test-utils/acceptance';
import { settingsScreen } from '@/settings/settings.screen';

async function openExportTab() {
  const section = settingsScreen.section('migrationtools');
  await section.getByRole('tab', { name: 'Export' }).click();
  return section;
}

/** A minimal but valid (empty) zip: just the end-of-central-directory record. */
function emptyZip(): ArrayBuffer {
  const bytes = new Uint8Array(22);
  bytes.set([0x50, 0x4b, 0x05, 0x06]);
  return bytes.buffer;
}

function fakeExportDownload() {
  return fakeAdminEndpoint('GET', /^\/exports\/download\//, emptyZip(), {
    contentType: 'application/zip',
  });
}

/** The boot table signs in the site owner unless a test asks for an administrator. */
async function renderWithExportHost({ as = 'Owner' }: { as?: 'Owner' | 'Administrator' } = {}) {
  const config = configResponse();
  config.config.hostSettings = {
    export: { webhookUrl: 'https://exports.example.com/generate' },
  };
  const me = currentUserResponse();
  me.users[0].roles = [staffRole({ name: as })];
  await renderAdminApp('/settings/advanced', {
    boot: { browseConfig: { response: config }, browseMe: { response: me } },
  });
}

describe('Migration tools export', () => {
  it('keeps the post analytics export button alongside the export dialog', async () => {
    fakeSettingsScreens();
    const csv = new TextEncoder().encode('id,title\n').buffer;
    const postsExport = fakeAdminEndpoint('GET', /^\/posts\/export\//, csv, {
      contentType: 'text/csv',
    });
    await renderAdminApp('/settings/advanced');

    const section = await openExportTab();
    await expect.element(section.getByRole('button', { name: 'All data' })).toBeVisible();
    await section.getByRole('button', { name: 'Post analytics' }).click();

    await expect.poll(() => postsExport.lastRequest?.url).toContain('/posts/export/?limit=1000');
  });

  it('offers the sync export dialog without media and downloads the zip', async () => {
    fakeSettingsScreens();
    const download = fakeExportDownload();
    await renderAdminApp('/settings/advanced');

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await expect
      .element(dialog.getByText('downloaded as a single zip', { exact: false }))
      .toBeVisible();
    await expect.element(dialog.getByText('Members', { exact: true })).toBeVisible();
    await expect.element(dialog.getByText('Media files', { exact: true })).not.toBeInTheDocument();

    await dialog.getByRole('button', { name: 'Download export' }).click();

    // The dialog reaches a real done state once the download completes
    await expect.element(dialog.getByText('Export complete', { exact: false })).toBeVisible();
    expect(download.lastRequest?.url).toContain(
      '/exports/download/?components=content,members,analytics,themes,routes',
    );
  });

  it('only requests the selected components', async () => {
    fakeSettingsScreens();
    const download = fakeExportDownload();
    await renderAdminApp('/settings/advanced');

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: 'Members' }).click();
    await dialog.getByRole('button', { name: 'Download export' }).click();

    await expect.element(dialog.getByText('Export complete', { exact: false })).toBeVisible();
    expect(download.lastRequest?.url).toContain(
      '/exports/download/?components=content,analytics,themes,routes',
    );
  });

  it('returns to the selection and surfaces the error when the download fails', async () => {
    fakeSettingsScreens();
    fakeAdminEndpoint(
      'GET',
      /^\/exports\/download\//,
      { errors: [{ message: 'Boom' }] },
      { status: 500 },
    );
    await renderAdminApp('/settings/advanced');

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Download export' }).click();

    // The error is surfaced, and we're back on the selection for a retry
    await expect.element(page.getByText('Something went wrong, please try again.')).toBeVisible();
    await expect.element(dialog.getByRole('button', { name: 'Download export' })).toBeVisible();
    await expect
      .element(dialog.getByText('Export complete', { exact: false }))
      .not.toBeInTheDocument();
  });

  it('downloads exports without media in the browser when an export host is configured', async () => {
    fakeSettingsScreens();
    const download = fakeExportDownload();
    const exportsApi = fakeAdminEndpoint('POST', '/exports/', {}, { status: 202 });
    await renderWithExportHost();

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog.getByText('Media files', { exact: true })).toBeVisible();

    // The button follows the media checkbox
    await dialog.getByText('Media files', { exact: true }).click();
    await expect.element(dialog.getByRole('button', { name: 'Email me the export' })).toBeVisible();
    await dialog.getByText('Media files', { exact: true }).click();

    await dialog.getByRole('button', { name: 'Download export' }).click();

    await expect.element(dialog.getByText('Export complete', { exact: false })).toBeVisible();
    expect(download.lastRequest?.url).toContain(
      '/exports/download/?components=content,members,analytics,themes,routes',
    );
    // Let any stray request reach the fake before checking it was never sent
    await settleRequests();
    expect(exportsApi.lastRequest).toBeUndefined();
  });

  it('keeps the dialog open while the export request is in flight', async () => {
    fakeSettingsScreens();
    let releaseRequest!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    fakeAdminEndpoint(
      'POST',
      '/exports/',
      async () => {
        await gate;
        return {};
      },
      { status: 202 },
    );
    await renderWithExportHost();

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByText('Media files', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Email me the export' }).click();

    // Non-idempotent request: the dialog must not be dismissible while pending
    await expect.element(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    // The selection, and with it the delivery method, is fixed while pending
    await expect.element(dialog.getByRole('checkbox', { name: 'Media files' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await expect.element(dialog.getByRole('button', { name: 'Email me the export' })).toBeVisible();

    releaseRequest();
    await expect.element(dialog.getByText('Exporting data', { exact: false })).toBeVisible();
  });

  it('emails exports with media when an export host is configured', async () => {
    fakeSettingsScreens();
    const download = fakeExportDownload();
    const exportsApi = fakeAdminEndpoint('POST', '/exports/', {}, { status: 202 });
    await renderWithExportHost();

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await expect
      .element(dialog.getByText('emailed to you as a download link', { exact: false }))
      .toBeVisible();
    await dialog.getByText('Post analytics', { exact: true }).click();
    await dialog.getByText('Media files', { exact: true }).click();

    await dialog.getByRole('button', { name: 'Email me the export' }).click();
    await expect.element(dialog.getByText('Exporting data', { exact: false })).toBeVisible();
    await expect
      .element(dialog.getByText('will be emailed to you once the export', { exact: false }))
      .toBeVisible();

    await expect
      .poll(() => exportsApi.lastRequest?.body)
      .toEqual({
        components: {
          content: true,
          members: true,
          analytics: false,
          themes: true,
          routes: true,
          media: true,
        },
      });
    await settleRequests();
    expect(download.lastRequest).toBeUndefined();
  });

  // The export email goes to whoever requested it while they are still an
  // active Owner or Administrator (Daisy's `send-export-ready-email.js`), so
  // an administrator is told it comes to them, never to the site owner.
  it('tells an administrator that the export is emailed to them', async () => {
    fakeSettingsScreens();
    const exportsApi = fakeAdminEndpoint('POST', '/exports/', {}, { status: 202 });
    await renderWithExportHost({ as: 'Administrator' });

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await expect
      .element(dialog.getByText('emailed to you as a download link', { exact: false }))
      .toBeVisible();
    await expect.element(dialog.getByText('site owner', { exact: false })).not.toBeInTheDocument();

    await dialog.getByText('Media files', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Email me the export' }).click();

    await expect
      .element(dialog.getByText('will be emailed to you once the export', { exact: false }))
      .toBeVisible();
    await expect.element(dialog.getByText('site owner', { exact: false })).not.toBeInTheDocument();
    expect(exportsApi.lastRequest?.body).toMatchObject({ components: { media: true } });
  });

  it('stays on the selection and surfaces an error when the export request fails', async () => {
    fakeSettingsScreens();
    // An older backend without the endpoint 404s — must not crash the dialog
    fakeAdminEndpoint('POST', '/exports/', {}, { status: 404 });
    await renderWithExportHost();

    const section = await openExportTab();
    await section.getByRole('button', { name: 'All data' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByText('Media files', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Email me the export' }).click();

    await expect
      .element(page.getByText('Something went wrong while loading exports', { exact: false }))
      .toBeVisible();
    await expect.element(dialog.getByText('Media files', { exact: true })).toBeVisible();
    await expect
      .element(dialog.getByText('Exporting data', { exact: false }))
      .not.toBeInTheDocument();
  });
});
