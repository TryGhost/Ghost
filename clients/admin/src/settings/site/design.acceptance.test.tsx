import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';

import {
  activeThemeResponse,
  currentRoute,
  failFrameOrigin,
  fakeAdminEndpoint,
  fakeEditSettings,
  fakeEndpoint,
  fakeSettingsScreens,
  fakeSitePreview,
  post,
  renderAdminApp,
  servePreviewRenderer,
  settingsResponse,
  siteResponse,
  type SitePreviewCapture,
} from '@test-utils/acceptance';
import { settingsScreen } from '@/settings/settings.screen';

const previewHtml = '<html><head><style></style></head><body>preview</body></html>';

type CustomThemeSetting = {
  id: string;
  key: string;
  type: 'boolean' | 'select' | 'text';
  value: boolean | string | null;
  default: boolean | string | null;
  options?: string[];
  visibility?: string;
};

const navigationLayout = (): CustomThemeSetting => ({
  id: 'navigation-layout',
  key: 'navigation_layout',
  type: 'select',
  options: ['Logo on cover', 'Logo in the middle', 'Stacked'],
  default: 'Logo on cover',
  value: 'Stacked',
});

function siteUrl(): string {
  const url = siteResponse().site.url;
  if (typeof url !== 'string') {
    throw new Error('Site fixture requires a URL');
  }
  return url;
}

function fakeDesignWorld(
  themeSettings: CustomThemeSetting[] = [],
  { withPost = false } = {},
): {
  homepagePreview: SitePreviewCapture;
  postPreview?: SitePreviewCapture;
  latest?: ReturnType<typeof post>;
} {
  fakeSettingsScreens();
  fakeAdminEndpoint('GET', '/custom_theme_settings/', { custom_theme_settings: themeSettings });
  const latest = withPost ? post({ url: 'http://test.com/latest/' }) : undefined;
  fakeAdminEndpoint('GET', /^\/posts\/.+limit=1/, { posts: latest ? [latest] : [] });
  const homepagePreview = fakeSitePreview(siteUrl(), previewHtml);
  const postPreview = latest?.url ? fakeSitePreview(latest.url, previewHtml) : undefined;
  return { homepagePreview, postPreview, latest };
}

// The pages of the renderer's frames on screen
const visiblePages = () =>
  [...document.querySelectorAll('iframe[data-renderer][data-visible="true"]')].map((frame) =>
    frame.getAttribute('data-page-url'),
  );

async function openThemeTab() {
  const modal = settingsScreen.designModal();
  await modal.getByRole('tab', { name: 'Theme' }).click();
  return modal;
}

describe('Design settings', () => {
  it('restores both tabs and the preview device from the URL after remounting', async () => {
    fakeDesignWorld([navigationLayout()], { withPost: true });
    await renderAdminApp('/settings/design/edit?ref=setup');
    const modal = await openThemeTab();
    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    await expect.poll(currentRoute).toBe('/settings/design/edit?ref=setup&tab=theme&preview=post');

    await modal.getByRole('radio', { name: 'Mobile' }).click();
    await expect
      .poll(currentRoute)
      .toBe('/settings/design/edit?ref=setup&tab=theme&preview=post&device=mobile');

    const route = currentRoute();
    await cleanup();
    await renderAdminApp(route);
    await expect
      .element(modal.getByRole('tab', { name: 'Theme' }))
      .toHaveAttribute('aria-selected', 'true');
    await expect
      .element(settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }))
      .toHaveAttribute('aria-selected', 'true');
    await expect.element(settingsScreen.previewMobile()).toBeVisible();
    await modal.getByRole('radio', { name: 'Desktop' }).click();
    await expect.poll(currentRoute).toBe('/settings/design/edit?ref=setup&tab=theme&preview=post');
  });

  it('keeps unsaved settings and the preview when switching tabs', async () => {
    fakeDesignWorld([navigationLayout()], { withPost: true });
    await renderAdminApp('/settings/design/edit?tab=theme&preview=post');
    const modal = settingsScreen.designModal();
    await modal.getByTestId('setting-select-navigation_layout').click();
    await settingsScreen.selectOptionExact('Logo in the middle').click();
    await modal.getByRole('tab', { name: 'Brand' }).click();
    await expect
      .element(settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }))
      .toHaveAttribute('aria-selected', 'true');
    await modal.getByRole('tab', { name: 'Theme' }).click();
    await expect
      .element(modal.getByRole('tab', { name: 'Theme' }))
      .toHaveAttribute('aria-selected', 'true');
    await expect
      .element(modal.getByTestId('setting-select-navigation_layout'))
      .toMatchTextContent('Logo in the middle');
    await modal.getByRole('tab', { name: 'Brand' }).click();
    await expect
      .element(modal.getByRole('tab', { name: 'Brand' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('replaces tab selections so Back closes Design and Forward restores the selected tabs', async () => {
    fakeDesignWorld([navigationLayout()], { withPost: true });
    await renderAdminApp('/settings/design');
    await settingsScreen.design().getByRole('button', { name: 'Customize' }).click();
    await openThemeTab();
    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    await expect.poll(currentRoute).toBe('/settings/design/edit?tab=theme&preview=post');

    await settingsScreen.designModal().getByRole('radio', { name: 'Mobile' }).click();
    await expect
      .poll(currentRoute)
      .toBe('/settings/design/edit?tab=theme&preview=post&device=mobile');

    window.history.back();
    await expect.poll(currentRoute).toBe('/settings/design');
    await expect(settingsScreen.designModal()).toHaveCount(0);

    window.history.forward();
    await expect
      .poll(currentRoute)
      .toBe('/settings/design/edit?tab=theme&preview=post&device=mobile');
    await expect
      .element(settingsScreen.designModal().getByRole('tab', { name: 'Theme' }))
      .toHaveAttribute('aria-selected', 'true');
    await expect
      .element(settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('falls back to the available brand form and homepage for unavailable tabs', async () => {
    const { homepagePreview } = fakeDesignWorld();
    await renderAdminApp('/settings/design/edit?tab=theme&preview=post');
    await expect.element(settingsScreen.designSettingTabs().accentColorPicker()).toBeVisible();
    await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
    await expect.element(settingsScreen.designModal().getByTestId('theme-preview')).toBeVisible();
  });

  it('requests homepage and post previews and switches device size with no flags', async () => {
    const { homepagePreview, postPreview } = fakeDesignWorld([], { withPost: true });
    await renderAdminApp('/settings/design/edit');

    const modal = settingsScreen.designModal();
    await expect.element(modal).toBeVisible();
    // Both previews are fetched up front, before either tab is selected.
    await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
    await expect(postPreview!).toHaveRequestedPreview({ custom: '{}' });
    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    // The existing frames, not the renderer's
    expect(document.querySelector('[data-testid="theme-preview"] iframe')).not.toBeNull();
    expect(document.querySelector('iframe[data-renderer]')).toBeNull();

    await modal.getByRole('radio', { name: 'Mobile' }).click();
    await expect.element(settingsScreen.previewMobile()).toBeVisible();
    await modal.getByRole('radio', { name: 'Desktop' }).click();
    await expect(settingsScreen.previewMobile()).toHaveCount(0);
  });

  // With the `isolatedPreviews` flag, the preview renders through the preview renderer
  it("with isolated previews, requests and renders homepage and post previews in the renderer's frame", async () => {
    const { homepagePreview, postPreview, latest } = fakeDesignWorld([], { withPost: true });
    await renderAdminApp('/settings/design/edit', {
      labs: { isolatedPreviews: true },
      config: await servePreviewRenderer(),
    });

    const modal = settingsScreen.designModal();
    await expect.element(modal).toBeVisible();
    // Both previews are fetched up front, before either tab is selected.
    await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
    await expect(postPreview!).toHaveRequestedPreview({ custom: '{}' });
    // Each rendered in the renderer's frame, and only the selected one is on screen
    await expect.poll(visiblePages).toEqual([siteUrl()]);
    await settingsScreen.designToolbar().getByRole('tab', { name: 'Post' }).click();
    await expect.poll(visiblePages).toEqual([latest!.url]);
  });

  describe('on a private site', () => {
    const privateSite = () => {
      // Admin signs into the site as it starts
      fakeEndpoint('POST', `${siteUrl()}private/`, {});
      return {
        browseSettings: {
          response: settingsResponse({ settings: { is_private: true, password: 'fake-123' } }),
        },
      };
    };

    it('fetches the preview with a grant and no cookies', async () => {
      const { homepagePreview } = fakeDesignWorld();
      const grants = fakeAdminEndpoint('GET', '/settings/private_site_grants/', {
        private_site_grants: [
          { grant: 'grant-1', expires_at: new Date(Date.now() + 60_000).toISOString() },
        ],
      });
      await renderAdminApp('/settings/design/edit', {
        labs: { isolatedPreviews: true },
        config: await servePreviewRenderer(),
        boot: privateSite(),
      });

      await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
      expect(homepagePreview.requests[0]).toMatchObject({
        grant: 'grant-1',
        credentials: 'omit',
      });
      expect(grants.requests).toHaveLength(1);
      await expect.poll(visiblePages).toEqual([siteUrl()]);
    });

    it('fetches the preview with no grant and no cookies when the grant request fails', async () => {
      const { homepagePreview } = fakeDesignWorld();
      fakeAdminEndpoint(
        'GET',
        '/settings/private_site_grants/',
        { errors: [{ message: 'Internal server error' }] },
        { status: 500 },
      );
      await renderAdminApp('/settings/design/edit', {
        labs: { isolatedPreviews: true },
        config: await servePreviewRenderer(),
        boot: privateSite(),
      });

      await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
      expect(homepagePreview.requests[0]).toMatchObject({ grant: null, credentials: 'omit' });
      await expect.poll(visiblePages).toEqual([siteUrl()]);
    });
  });

  it('fetches the preview of a public site with no grant and no cookies', async () => {
    const { homepagePreview } = fakeDesignWorld();
    const grants = fakeAdminEndpoint('GET', '/settings/private_site_grants/', {
      private_site_grants: [],
    });
    await renderAdminApp('/settings/design/edit', {
      labs: { isolatedPreviews: true },
      config: await servePreviewRenderer(),
    });

    await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
    expect(homepagePreview.requests[0]).toMatchObject({ grant: null, credentials: 'omit' });
    expect(grants.requests).toHaveLength(0);
  });

  it("doesn't let the keyboard focus the preview of the tab that isn't selected", async () => {
    const { latest } = fakeDesignWorld([], { withPost: true });
    // The homepage can't load the site's stylesheet, so it shows an error with a retry
    await failFrameOrigin(new URL(siteUrl()).origin);
    fakeSitePreview(
      siteUrl(),
      previewHtml.replace(
        '</head>',
        '<link rel="stylesheet" href="/assets/built/screen.css"></head>',
      ),
    );
    await renderAdminApp('/settings/design/edit?preview=post', {
      labs: { isolatedPreviews: true },
      config: await servePreviewRenderer(),
    });

    const homepage = () => document.querySelector<HTMLElement>(`[data-page-url="${siteUrl()}"]`);
    await expect.poll(() => homepage()?.getAttribute('role'), { timeout: 8000 }).toBe('alert');
    await expect.poll(visiblePages).toHaveLength(1);

    // From the preview tabs, past the previews and back
    const postTab = settingsScreen.designToolbar().getByRole('tab', { name: 'Post' });
    (postTab.element() as HTMLElement).focus();
    const reached: Element[] = [];
    for (const shift of [false, true]) {
      for (let i = 0; i < 8; i += 1) {
        await userEvent.tab({ shift });
        reached.push(document.activeElement!);
      }
    }
    expect(reached).toContain(document.querySelector(`[data-page-url="${latest!.url}"]`));
    expect(reached.some((element) => homepage()!.contains(element))).toBe(false);
    // Nor is its error read out
    expect(page.getByRole('alert').query()).toBeNull();
  });

  it('confirms before discarding unsaved brand changes', async () => {
    const { homepagePreview } = fakeDesignWorld();
    const settingsApi = fakeEditSettings();
    await renderAdminApp('/settings/design/edit');

    const modal = settingsScreen.designModal();
    const color = settingsScreen.accentColorPicker();
    await color.getByRole('button').click();
    await page.getByRole('textbox', { name: 'Hex color' }).fill('#cd5786');
    await expect(homepagePreview).toHaveRequestedPreview({ c: '#cd5786' });
    await modal.getByRole('button', { name: 'Close' }).click();

    await expect.element(settingsScreen.confirmationModal()).toMatchTextContent(/leave/i);
    await settingsScreen.confirmationAction('Leave').click();
    await expect(settingsScreen.designModal()).toHaveCount(0);
    expect(settingsApi.requests).toHaveLength(0);
  });

  it('previews and saves brand settings', async () => {
    const { homepagePreview } = fakeDesignWorld();
    const settingsApi = fakeEditSettings();
    await renderAdminApp('/settings/design/edit');

    const modal = settingsScreen.designModal();
    const color = settingsScreen.accentColorPicker();
    await color.getByRole('button').click();
    await page.getByRole('textbox', { name: 'Hex color' }).fill('#cd5786');

    await expect(homepagePreview).toHaveRequestedPreview({ c: '#cd5786' });
    await expect.element(settingsScreen.toggleUnsplashButton()).toBeVisible();
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(settingsApi).toHaveEditedSettings([{ key: 'accent_color', value: '#cd5786' }]);
    await expect
      .poll(() => document.documentElement.style.getPropertyValue('--accent-color'))
      .toBe('#cd5786');
  });

  it('confirms before discarding unsaved theme-tab changes', async () => {
    const emailSignupText: CustomThemeSetting = {
      id: 'email-signup-text',
      key: 'email_signup_text',
      type: 'text',
      default: null,
      value: null,
    };
    fakeDesignWorld([navigationLayout(), emailSignupText]);
    const settingsApi = fakeEditSettings();
    const editThemeApi = fakeAdminEndpoint('PUT', '/custom_theme_settings/', ({ body }) => body);
    await renderAdminApp('/settings/design/edit');

    const modal = await openThemeTab();
    await modal.getByLabelText('Email signup text').fill('test');
    await modal.getByRole('button', { name: 'Close' }).click();

    await expect.element(settingsScreen.confirmationModal()).toMatchTextContent(/leave/i);
    await settingsScreen.confirmationAction('Leave').click();
    await expect(settingsScreen.designModal()).toHaveCount(0);
    expect(settingsApi.requests).toHaveLength(0);
    expect(editThemeApi.requests).toHaveLength(0);
  });

  it('picks a cover image from the Unsplash photo grid', async () => {
    const testImage = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    const unsplashPhoto = {
      id: 'test-unsplash-photo',
      slug: 'test-unsplash-photo',
      created_at: '2026-06-22T00:00:00Z',
      updated_at: '2026-06-22T00:00:00Z',
      promoted_at: null,
      width: 1200,
      height: 800,
      color: '#f0f0f0',
      blur_hash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
      description: null,
      alt_description: 'A fake Unsplash test image',
      urls: {
        raw: testImage,
        full: testImage,
        regular: testImage,
        small: testImage,
        thumb: testImage,
      },
      links: {
        self: 'https://api.unsplash.com/photos/test-unsplash-photo',
        html: 'https://unsplash.com/photos/test-unsplash-photo',
        download: 'https://unsplash.com/photos/test-unsplash-photo/download',
        download_location: 'https://api.unsplash.com/photos/test-unsplash-photo/download',
      },
      likes: 1,
      liked_by_user: false,
      current_user_collections: [],
      sponsorship: null,
      topic_submissions: {},
      user: {
        id: 'test-user',
        updated_at: '2026-06-22T00:00:00Z',
        username: 'testuser',
        name: 'Test User',
        first_name: 'Test',
        last_name: 'User',
        links: {
          self: 'https://api.unsplash.com/users/testuser',
          html: 'https://unsplash.com/@testuser',
        },
        profile_image: { small: testImage, medium: testImage, large: testImage },
        total_photos: 1,
      },
    };
    const { homepagePreview } = fakeDesignWorld();
    fakeEndpoint('GET', 'https://api.unsplash.com/photos', [unsplashPhoto]);
    const downloadApi = fakeEndpoint('GET', unsplashPhoto.links.download_location, {
      url: testImage,
    });
    await renderAdminApp('/settings/design/edit');

    const modal = settingsScreen.designModal();
    await settingsScreen.toggleUnsplashButton().click();
    const galleryImage = page.getByAltText(unsplashPhoto.alt_description);
    await expect.element(galleryImage).toBeVisible();

    // The hover overlay covers the image, so target its action directly.
    await page.getByText('Insert image').click();

    await expect
      .element(modal.getByTestId('publication-cover').getByTestId('image-upload-container'))
      .toBeVisible();
    await expect(homepagePreview).toHaveRequestedPreview({ cover: testImage });
    await expect.poll(() => downloadApi.requests.length).toBe(1);
  });

  it('previews and saves custom theme settings', async () => {
    const { homepagePreview } = fakeDesignWorld([navigationLayout()]);
    const editThemeApi = fakeAdminEndpoint('PUT', '/custom_theme_settings/', ({ body }) => body);
    await renderAdminApp('/settings/design/edit');

    const modal = await openThemeTab();
    await modal.getByTestId('setting-select-navigation_layout').click();
    await settingsScreen.selectOptionExact('Logo in the middle').click();

    await expect(homepagePreview).toHaveRequestedPreview({
      custom: JSON.stringify({ navigation_layout: 'Logo in the middle' }),
    });
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => editThemeApi.lastRequest?.body)
      .toMatchObject({
        custom_theme_settings: [{ key: 'navigation_layout', value: 'Logo in the middle' }],
      });
  });

  it('renders the compact brand form when a theme has no custom settings', async () => {
    const { homepagePreview } = fakeDesignWorld();
    await renderAdminApp('/settings/design/edit');

    await expect(homepagePreview).toHaveRequestedPreview({ custom: '{}' });
    const tabs = settingsScreen.designSettingTabs();
    await expect(tabs.getByRole('tab', { name: 'Brand' })).toHaveCount(0);
    await expect(tabs.getByRole('tab', { name: 'Theme' })).toHaveCount(0);
    await expect.element(tabs.accentColorPicker()).toBeVisible();
  });

  it('hides conditional settings and sends their hidden preview value', async () => {
    const featured: CustomThemeSetting = {
      id: 'featured-posts',
      key: 'show_featured_posts',
      type: 'boolean',
      default: false,
      value: false,
      visibility: 'navigation_layout:[Stacked]',
    };
    const { homepagePreview } = fakeDesignWorld([navigationLayout(), featured]);
    const editThemeApi = fakeAdminEndpoint('PUT', '/custom_theme_settings/', ({ body }) => body);
    await renderAdminApp('/settings/design/edit');

    const modal = await openThemeTab();
    await expect.element(modal.getByLabelText('Show featured posts')).toBeVisible();
    await modal.getByTestId('setting-select-navigation_layout').click();
    await settingsScreen.selectOptionExact('Logo in the middle').click();

    await expect(modal.getByLabelText('Show featured posts')).toHaveCount(0);
    await expect(homepagePreview).toHaveRequestedPreview({
      custom: JSON.stringify({
        navigation_layout: 'Logo in the middle',
        show_featured_posts: null,
      }),
    });
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => editThemeApi.lastRequest?.body)
      .toMatchObject({
        custom_theme_settings: [
          { key: 'navigation_layout', value: 'Logo in the middle' },
          { key: 'show_featured_posts', value: false },
        ],
      });
  });

  it('previews custom fonts and can restore theme defaults', async () => {
    const { homepagePreview } = fakeDesignWorld();
    await renderAdminApp('/settings/design/edit', {
      boot: {
        browseSettings: {
          response: settingsResponse({ settings: { heading_font: 'Cardo', body_font: 'Inter' } }),
        },
      },
    });

    await expect.element(settingsScreen.headingFontSelect()).toMatchTextContent(/Cardo/);
    await expect.element(settingsScreen.bodyFontSelect()).toMatchTextContent(/Inter/);
    await settingsScreen.headingFontSelect().click();
    await settingsScreen.selectOption('Theme default').click();
    await settingsScreen.bodyFontSelect().click();
    await settingsScreen.selectOption('Theme default').click();

    await expect(homepagePreview).toHaveRequestedPreview({ hf: '', bf: '' });
  });

  it.each([{ supportsCustomFonts: true }, { supportsCustomFonts: false }])(
    'shows legacy theme font settings only when custom fonts are unsupported',
    async ({ supportsCustomFonts }) => {
      const titleFont: CustomThemeSetting = {
        id: 'title-font',
        key: 'title_font',
        type: 'select',
        options: ['Modern sans-serif', 'Elegant serif'],
        default: 'Modern sans-serif',
        value: 'Modern sans-serif',
      };
      const bodyFont: CustomThemeSetting = {
        id: 'body-font',
        key: 'body_font',
        type: 'select',
        options: ['Modern sans-serif', 'Elegant serif'],
        default: 'Elegant serif',
        value: 'Elegant serif',
      };
      fakeDesignWorld([titleFont, bodyFont]);
      const warnings = supportsCustomFonts ? [] : [{ code: 'GS051-CUSTOM-FONTS' }];
      await renderAdminApp('/settings/design/edit', {
        boot: { browseActiveTheme: { response: activeThemeResponse({ warnings }) } },
      });

      const modal = await openThemeTab();
      if (supportsCustomFonts) {
        await expect.element(modal.getByLabelText('Title font')).not.toBeVisible();
        await expect.element(modal.getByLabelText('Body font')).not.toBeVisible();
      } else {
        await expect.element(modal.getByLabelText('Title font')).toBeVisible();
        await expect.element(modal.getByLabelText('Body font')).toBeVisible();
      }
    },
  );
});
