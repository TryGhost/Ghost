import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  settingsMetaDataBackButton,
  settingsMetaDataRow,
} from '@tryghost/test-data/selectors/editor';

import {
  UNSPLASH_PICKED,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeEditorChrome,
  fakeEditorPost,
  fakePintura,
  fakeTiers,
  fakeUnsplashPhotos,
  post,
  renderAdminApp,
  settleTransitions,
  staffRole,
  submittedPost,
  unsavedChangesGuarded,
  withPintura,
  withoutAutosave,
  withoutUnsplash,
  type StaffRoleName,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { deferred } from '@/utils/deferred';

const POST_ID = 'abc123';
const LOADED_AT = '2026-01-01T00:00:00.000Z';
const CURRENT_USER_ID = '1';
const PUBLISHED_AT = '2025-12-01T10:00:00.000Z';
const UPLOADED = 'https://example.com/content/images/2026/09/hills.png';
const FEATURE = 'https://example.com/content/images/2026/09/coast.png';
// The site fixture's own description, which the card falls back to last.
const SITE_DESCRIPTION = 'Thoughts, stories and ideas.';

const POLL = { timeout: 10_000 };

type SavedPost = ReturnType<typeof post>;

function asRole(name: StaffRoleName) {
  const me = currentUserResponse();
  me.users[0].roles = [staffRole({ name })];
  return withoutAutosave({ boot: { browseMe: { response: me } } });
}

function editorChrome() {
  fakeEditorChrome();
  fakeTiers([]);
  fakeAdminEndpoint('GET', /^\/slugs\/post\//, ({ url }) => ({
    slugs: [{ slug: decodeURIComponent(url.split('/slugs/post/')[1].split('/')[0]) }],
  }));
}

/** A post that answers saves the way Ghost does: submitted fields back, fresh token. */
function fakeSavablePost(overrides: Partial<SavedPost> = {}) {
  editorChrome();
  return fakeEditorPost({
    custom_excerpt: null,
    excerpt: null,
    meta_title: null,
    meta_description: null,
    og_image: null,
    og_title: null,
    og_description: null,
    feature_image: null,
    tags: [],
    ...overrides,
  });
}

/** Opens the Meta data pane on its Facebook card tab. */
async function openFacebookCard() {
  await editorScreen.settingsToggle().click();
  await expect.element(editorScreen.settingsSidebar()).toBeVisible();
  await settleTransitions();
  await editorScreen.settingsSubviewRow(settingsMetaDataRow).click();
  await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();
  await editorScreen.settingsMetaDataTab('Facebook card').click();
}

/**
 * The sidebar's Facebook card pane: the image, title and description Facebook
 * is given instead of the post's own, and the card they produce.
 */
describe('Post settings Facebook card', () => {
  it.each([
    { result: 'success', status: 200 },
    { result: 'failure', status: 415 },
  ])(
    'keeps a pending upload disabled after reopening the pane until $result',
    async ({ status }) => {
      const saveApi = fakeSavablePost();
      const pending = deferred<void>();
      const uploadApi = fakeAdminEndpoint(
        'POST',
        '/images/upload/',
        async () => {
          await pending.promise;
          return status === 200 ? { images: [{ url: UPLOADED, ref: null }] } : { errors: [] };
        },
        { status },
      );
      await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
      await openFacebookCard();

      try {
        await userEvent.upload(
          editorScreen.settingsFacebookImageInput().element(),
          new File(['image'], 'hills.png', { type: 'image/png' }),
        );
        await expect.poll(() => uploadApi.requests.length, POLL).toBe(1);
        await expect.element(editorScreen.settingsFacebookImageInput()).toBeDisabled();
        await editorScreen.settingsSubviewBack(settingsMetaDataBackButton).click();
        await expect(editorScreen.settingsSubviewPane()).toHaveCount(0);
        await editorScreen.settingsSubviewRow(settingsMetaDataRow).click();
        await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();
        await editorScreen.settingsMetaDataTab('Facebook card').click();
        await expect.element(editorScreen.settingsFacebookImageInput()).toBeDisabled();
        await expect.element(editorScreen.settingsFacebookImageUnsplashButton()).toBeDisabled();
        expect(saveApi.requests).toHaveLength(0);
      } finally {
        pending.resolve();
        // Settle the held request even when an assertion fails.
        if (status === 200) {
          await expect(saveApi).toHaveSavedFields({ og_image: UPLOADED });
        } else {
          await expect.element(editorScreen.settingsFacebookImageInput()).toBeEnabled();
          await expect.element(editorScreen.settingsFacebookImageUnsplashButton()).toBeEnabled();
          expect(saveApi.requests).toHaveLength(0);
        }
      }
    },
  );

  it('opens under the Meta data pane over the section list and comes back from it', async () => {
    fakeSavablePost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    // The pane replaces the list it was opened from.
    await expect(editorScreen.settingsExcerpt()).toHaveCount(0);
    await expect.element(editorScreen.settingsFacebookTitle()).toBeVisible();
    await expect
      .element(editorScreen.settingsSidebar())
      .toHaveAttribute('aria-label', settingsMetaDataRow);

    await editorScreen.settingsSubviewBack(settingsMetaDataBackButton).click();

    await expect(editorScreen.settingsSubviewPane()).toHaveCount(0);
    await expect.element(editorScreen.settingsExcerpt()).toBeVisible();
    await expect.element(editorScreen.settingsSubviewRow(settingsMetaDataRow)).toBeVisible();
  });

  it('saves an uploaded Facebook image as soon as it lands', async () => {
    const saveApi = fakeSavablePost();
    const uploadApi = fakeAdminEndpoint('POST', '/images/upload/', {
      images: [{ url: UPLOADED, ref: null }],
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await userEvent.upload(
      editorScreen.settingsFacebookImageInput().element(),
      new File(['image'], 'hills.png', { type: 'image/png' }),
    );

    await expect.poll(() => uploadApi.requests.length, POLL).toBe(1);
    await expect(saveApi).toHaveSavedFields({ og_image: UPLOADED });
    await expect.element(editorScreen.removeSettingsFacebookImage()).toBeVisible();
  });

  it('clears the Facebook image the writer removes', async () => {
    const saveApi = fakeSavablePost({ og_image: UPLOADED });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.removeSettingsFacebookImage().click();

    await expect(saveApi).toHaveSavedFields({ og_image: null });
    await expect.element(editorScreen.settingsFacebookImageInput()).toBeInTheDocument();
  });

  it('persists a draft’s Facebook title and description on the blur that ends each edit', async () => {
    const saveApi = fakeSavablePost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookTitle().fill('A better title for Facebook');
    await editorScreen.settingsFacebookDescription().click();

    await expect(saveApi).toHaveSavedFields({ og_title: 'A better title for Facebook' });
    expect(saveApi.requests).toHaveLength(1);

    await editorScreen.settingsFacebookDescription().fill('What this post is about');
    await editorScreen.settingsFacebookTitle().click();

    await expect(saveApi).toHaveSavedFields({
      og_description: 'What this post is about',
    });
    // The second field commit is its own save, not one coalesced with the first.
    expect(saveApi.requests).toHaveLength(2);
  });

  it('saves a published post’s Facebook title on its own', async () => {
    const saveApi = fakeSavablePost({ status: 'published', published_at: PUBLISHED_AT });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookTitle().fill('A better title for Facebook');
    await editorScreen.settingsFacebookDescription().click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    expect(submittedPost(saveApi)).toMatchObject({
      id: POST_ID,
      updated_at: LOADED_AT,
      og_title: 'A better title for Facebook',
    });
  });

  it('offers the post’s own title and excerpt until the Facebook fields carry their own', async () => {
    fakeSavablePost({ custom_excerpt: 'The excerpt this post already has' });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await expect
      .element(editorScreen.settingsFacebookTitle())
      .toHaveAttribute('placeholder', 'Hello from React');
    await expect
      .element(editorScreen.settingsFacebookDescription())
      .toHaveAttribute('placeholder', 'The excerpt this post already has');

    const preview = editorScreen.settingsFacebookPreview();
    await expect.element(preview).toMatchTextContent('test.com');
    await expect.element(preview).toMatchTextContent('Hello from React');
    await expect.element(preview).toMatchTextContent('The excerpt this post already has');

    await editorScreen.settingsFacebookTitle().fill('A better title for Facebook');
    await editorScreen.settingsFacebookDescription().fill('What this post is about');

    await expect.element(preview).toMatchTextContent('A better title for Facebook');
    await expect.element(preview).toMatchTextContent('What this post is about');
    await expect.element(preview).not.toMatchTextContent('The excerpt this post already has');
  });

  it('previews the feature image the writer is looking at, and follows it as it changes', async () => {
    fakeSavablePost({ feature_image: FEATURE });
    fakeAdminEndpoint('POST', '/images/upload/', { images: [{ url: UPLOADED, ref: null }] });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    // The card falls back to it while the pane's own dropzone is still empty.
    await expect
      .element(editorScreen.settingsFacebookPreviewImage())
      .toHaveAttribute('src', FEATURE);
    await expect.element(editorScreen.settingsFacebookImageInput()).toBeInTheDocument();

    const pane = editorScreen.settingsSubviewPane().element();

    await editorScreen.removeFeatureImage().click();

    await expect(editorScreen.settingsFacebookPreviewImage()).toHaveCount(0);

    await userEvent.upload(
      editorScreen.featureImageInput().element(),
      new File(['image'], 'coast.png', { type: 'image/png' }),
    );

    await expect
      .element(editorScreen.settingsFacebookPreviewImage())
      .toHaveAttribute('src', UPLOADED);
    // The open pane followed the canvas rather than being rebuilt around it.
    expect(pane.isConnected).toBe(true);
  });

  it('falls back to the site’s own description for a post that has none', async () => {
    fakeSavablePost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await expect
      .element(editorScreen.settingsFacebookDescription())
      .toHaveAttribute('placeholder', SITE_DESCRIPTION);
    await expect
      .element(editorScreen.settingsFacebookPreview())
      .toMatchTextContent(SITE_DESCRIPTION);
  });

  it('refuses to save a Facebook title longer than the field holds', async () => {
    const saveApi = fakeSavablePost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookTitle().fill('a'.repeat(301));
    await editorScreen.settingsFacebookDescription().click();

    await expect
      .element(editorScreen.settingsSubviewPane().getByRole('alert'))
      .toMatchTextContent('Facebook title cannot be longer than 300 characters.');
    await expect
      .element(editorScreen.settingsFacebookTitle())
      .toHaveAttribute('aria-invalid', 'true');
    // Refused where the writer is typing rather than as a save they did not ask for.
    await expect.poll(unsavedChangesGuarded).toBe(true);
    await expect(editorScreen.saveError()).toHaveCount(0);
    expect(saveApi.requests).toHaveLength(0);

    await userEvent.keyboard('{Meta>}s{/Meta}');

    await expect
      .element(editorScreen.saveError())
      .toMatchTextContent('Facebook title cannot be longer than 300 characters.');
    expect(saveApi.requests).toHaveLength(0);
  });

  it('gives a contributor the pane their role can write', async () => {
    // A contributor may only open a draft they authored.
    const saveApi = fakeSavablePost({ authors: [{ id: CURRENT_USER_ID }] });
    await renderAdminApp(`/editor/post/${POST_ID}`, asRole('Contributor'));
    await openFacebookCard();

    await editorScreen.settingsFacebookTitle().fill('A contributor’s Facebook title');
    await editorScreen.settingsFacebookDescription().click();

    await expect(saveApi).toHaveSavedFields({ og_title: 'A contributor’s Facebook title' });
  });

  it('offers Unsplash on an empty Facebook image field', async () => {
    fakeSavablePost();
    fakeUnsplashPhotos();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookImageUnsplashButton().click();

    await expect.element(editorScreen.unsplashModal()).toBeVisible();
  });

  it('leaves Unsplash out while the site’s integration is off', async () => {
    fakeSavablePost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave(withoutUnsplash()));
    await openFacebookCard();

    await expect.element(editorScreen.settingsFacebookImageInput()).toBeInTheDocument();
    await expect(editorScreen.settingsFacebookImageUnsplashButton()).toHaveCount(0);
  });

  it('saves a Facebook image picked from Unsplash as soon as it lands', async () => {
    const saveApi = fakeSavablePost();
    fakeUnsplashPhotos();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookImageUnsplashButton().click();
    await editorScreen.unsplashInsertImage().click();

    await expect(saveApi).toHaveSavedFields({ og_image: UNSPLASH_PICKED });
    await expect.element(editorScreen.removeSettingsFacebookImage()).toBeVisible();
    await expect(editorScreen.unsplashModal()).toHaveCount(0);
  });

  it('keeps the pane open when Escape dismisses the Unsplash search', async () => {
    fakeSavablePost();
    fakeUnsplashPhotos();
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openFacebookCard();

    await editorScreen.settingsFacebookImageUnsplashButton().click();
    await expect.element(editorScreen.unsplashModal()).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect(editorScreen.unsplashModal()).toHaveCount(0);
    await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();
    await expect.element(editorScreen.settingsFacebookTitle()).toBeVisible();
  });

  it('saves the Facebook image edited in Pintura in place of the original', async () => {
    const pintura = fakePintura();
    const saveApi = fakeSavablePost({ og_image: FEATURE });
    const uploadApi = fakeAdminEndpoint('POST', '/images/upload/', {
      images: [{ url: UPLOADED, ref: null }],
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave(withPintura()));
    await openFacebookCard();

    await editorScreen.editSettingsFacebookImage().click();
    expect(pintura.opened[0]).toContain(FEATURE);
    pintura.save(new File(['edited'], 'coast.png', { type: 'image/png' }));

    await expect.poll(() => uploadApi.requests.length, POLL).toBe(1);
    await expect(saveApi).toHaveSavedFields({ og_image: UPLOADED });
  });
});
