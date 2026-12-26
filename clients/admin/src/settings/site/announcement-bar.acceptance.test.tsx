import { describe, expect, it } from 'vitest';

import {
  fakeAdminEndpoint,
  fakeEditSettings,
  fakePrivateSiteGrant,
  fakeSettingsScreens,
  fakeSitePreview,
  post,
  privateSiteBoot,
  renderAdminApp,
  servePreviewRenderer,
  siteResponse,
} from '@test-utils/acceptance';
import { settingsScreen } from '@/settings/settings.screen';

const previewHtml = '<html><head><style></style></head><body>preview</body></html>';

function latestPost(): string {
  const latest = post({ url: 'http://test.com/latest/' });
  if (!latest.url) {
    throw new Error('Post fixture requires a URL');
  }
  fakeAdminEndpoint('GET', /^\/posts\/.+limit=1/, { posts: [latest] });
  return latest.url;
}

// The pages of the renderer's frames on screen
const visiblePages = () =>
  [...document.querySelectorAll('iframe[data-renderer][data-visible="true"]')].map((frame) =>
    frame.getAttribute('data-page-url'),
  );

function siteUrl(): string {
  const url = siteResponse().site.url;
  if (typeof url !== 'string') {
    throw new Error('Site fixture requires a URL');
  }
  return url;
}

describe('Announcement bar', () => {
  it('requests homepage and post previews and switches device size with no flags', async () => {
    fakeSettingsScreens();
    const latestUrl = latestPost();
    const homepagePreview = fakeSitePreview(siteUrl(), previewHtml);
    const postPreview = fakeSitePreview(latestUrl, previewHtml);
    await renderAdminApp('/settings/announcement-bar/edit');

    const modal = settingsScreen.announcementBarModal();
    await expect.element(settingsScreen.announcementBarPreviewIframe()).toBeVisible();
    await expect(homepagePreview).toHaveRequestedPreview({
      announcement_bg: 'dark',
      announcement: '',
    });

    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    await expect(postPreview).toHaveRequestedPreview({ announcement_bg: 'dark', announcement: '' });
    expect(homepagePreview.requests[0]?.accept).toContain('text/html');
    // The existing frames, not the renderer's
    expect(
      document.querySelector('[data-testid="announcement-bar-preview-iframe"] iframe'),
    ).not.toBeNull();
    expect(document.querySelector('iframe[data-renderer]')).toBeNull();

    await modal.getByRole('radio', { name: 'Mobile' }).click();
    await expect.element(settingsScreen.previewMobile()).toBeVisible();
    await modal.getByRole('radio', { name: 'Desktop' }).click();
    await expect(settingsScreen.previewMobile()).toHaveCount(0);
  });

  // With the `isolatedPreviews` flag, the preview renders through the preview renderer
  it("with isolated previews, requests and renders homepage and post previews in the renderer's frame", async () => {
    fakeSettingsScreens();
    const latestUrl = latestPost();
    const homepagePreview = fakeSitePreview(siteUrl(), previewHtml);
    const postPreview = fakeSitePreview(latestUrl, previewHtml);
    await renderAdminApp('/settings/announcement-bar/edit', {
      labs: { isolatedPreviews: true },
      config: await servePreviewRenderer(),
    });

    await expect.element(settingsScreen.announcementBarPreviewIframe()).toBeVisible();
    await expect(homepagePreview).toHaveRequestedPreview({
      announcement_bg: 'dark',
      announcement: '',
    });
    // It rendered in the renderer's frame
    await expect.poll(visiblePages).toEqual([siteUrl()]);

    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    await expect(postPreview).toHaveRequestedPreview({
      announcement_bg: 'dark',
      announcement: '',
    });
    expect(homepagePreview.requests[0]?.accept).toContain('text/html');
    await expect.poll(visiblePages).toEqual([latestUrl]);
  });

  it('fetches the preview of a private site with a grant and no cookies', async () => {
    fakeSettingsScreens();
    latestPost();
    const homepagePreview = fakeSitePreview(siteUrl(), previewHtml);
    fakePrivateSiteGrant('grant-1');
    await renderAdminApp('/settings/announcement-bar/edit', {
      labs: { isolatedPreviews: true },
      config: await servePreviewRenderer(),
      boot: privateSiteBoot(),
    });

    await expect(homepagePreview).toHaveRequestedPreview({
      announcement_bg: 'dark',
      announcement: '',
    });
    expect(homepagePreview.requests[0]).toMatchObject({ grant: 'grant-1', credentials: 'omit' });
    await expect.poll(visiblePages).toEqual([siteUrl()]);
  });

  it('saves the selected background colour', async () => {
    fakeSettingsScreens();
    latestPost();
    fakeSitePreview(siteUrl(), previewHtml);
    const settingsApi = fakeEditSettings();
    await renderAdminApp('/settings/announcement-bar/edit');

    const modal = settingsScreen.announcementBarModal();
    await modal.getByRole('button', { name: 'Light' }).click();
    await modal.getByRole('button', { name: 'Save' }).click();

    await expect(settingsApi).toHaveEditedSettings([
      { key: 'announcement_background', value: 'light' },
    ]);
  });

  it('saves audience visibility', async () => {
    fakeSettingsScreens();
    latestPost();
    fakeSitePreview(siteUrl(), previewHtml);
    const settingsApi = fakeEditSettings();
    await renderAdminApp('/settings/announcement-bar/edit');

    const modal = settingsScreen.announcementBarModal();
    await modal.getByRole('checkbox', { name: 'Free members' }).click();
    await modal.getByRole('button', { name: 'Save' }).click();

    await expect(settingsApi).toHaveEditedSettings([
      { key: 'announcement_visibility', value: '["free_members"]' },
    ]);
  });
});
