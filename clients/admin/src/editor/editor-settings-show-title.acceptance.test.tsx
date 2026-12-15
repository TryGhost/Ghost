import { describe, expect, it } from 'vitest';
import { buildLexicalParagraph } from '@tryghost/test-data';

import {
  activeThemeResponse,
  currentUserResponse,
  type EndpointCapture,
  fakeAdminEndpoint,
  fakeEmailPreview,
  fakeNewsletters,
  fakePages,
  fakePosts,
  fakeSnippets,
  post,
  renderAdminApp,
  settleTransitions,
  staffRole,
  withoutAutosave,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';

const PAGE_ID = 'pg123';
const NEW_PAGE_ID = 'pg789';
const POST_ID = 'abc123';
const LOADED_AT = '2026-01-01T00:00:00.000Z';
const PUBLISHED_AT = '2025-12-01T10:00:00.000Z';
const PAGE_ROUTE = new RegExp(`^/pages/${PAGE_ID}/\\?`);
const POST_ROUTE = new RegExp(`^/posts/${POST_ID}/\\?`);

const POLL = { timeout: 10_000 };

const FEATURE_IMAGE = 'https://example.com/content/images/2026/09/coast.png';
const FEATURE_IMAGE_HIDDEN = 'Feature image and post title are hidden on page';
const TITLE_HIDDEN = 'Post title is hidden on page';

type SavedPage = ReturnType<typeof post>;

/** A gscan report for a theme whose templates never ask for the page-builder helper. */
const PAGE_BUILDER_PROBLEM = {
  code: 'GS110-NO-MISSING-PAGE-BUILDER-USAGE',
  rule: 'Missing page builder usage',
  details: 'The theme does not use the page builder helpers.',
  failures: [{ ref: 'page.hbs', message: '{{@page.show_title_and_feature_image}} is not used' }],
  fatal: false,
  level: 'error',
};

/** A gscan report about something else entirely, so the helper counts as supported. */
const UNRELATED_PROBLEM = {
  code: 'GS001-DEPR-PURL',
  rule: 'Replace deprecated helper',
  details: 'The <code>{{pageUrl}}</code> helper has been deprecated.',
  failures: [{ ref: 'default.hbs', message: 'deprecated usage' }],
  fatal: false,
  level: 'error',
};

/** The page-builder report, but naming a different page attribute. */
const OTHER_ATTRIBUTE_PROBLEM = {
  ...PAGE_BUILDER_PROBLEM,
  failures: [{ ref: 'page.hbs', message: '{{@page.show_page_title}} is not used' }],
};

/** The attribute named under a code that is not the page-builder one. */
const OTHER_CODE_PROBLEM = {
  ...PAGE_BUILDER_PROBLEM,
  code: 'GS010-PJ-GHOST-API',
};

function withTheme(report: { errors?: unknown[]; warnings?: unknown[] }) {
  return withoutAutosave({
    boot: { browseActiveTheme: { response: activeThemeResponse(report) } },
  });
}

function asContributor() {
  const me = currentUserResponse();
  me.users[0].roles = [staffRole({ name: 'Contributor' })];
  return withoutAutosave({ boot: { browseMe: { response: me } } });
}

function fakeActiveTheme(report: { errors?: unknown[]; warnings?: unknown[] }): EndpointCapture {
  return fakeAdminEndpoint('GET', '/themes/active/', activeThemeResponse(report));
}

function submittedPage(capture: EndpointCapture): Record<string, unknown> {
  const body = capture.lastRequest?.body as { pages?: Record<string, unknown>[] } | undefined;
  return body?.pages?.[0] ?? {};
}

function editorChrome() {
  fakeSnippets([]);
  fakeEmailPreview();
  fakePosts([]);
  fakePages([]);
  // The header's publish inputs read the newsletter list.
  fakeNewsletters([]);
  fakeAdminEndpoint('GET', /^\/slugs\/post\//, ({ url }) => ({
    slugs: [{ slug: decodeURIComponent(url.split('/slugs/post/')[1].split('/')[0]) }],
  }));
}

/** A page that answers saves the way Ghost does: submitted fields back, fresh token. */
function fakeSavablePage(overrides: Partial<SavedPage> = {}) {
  editorChrome();
  let current: SavedPage = {
    ...post({
      id: PAGE_ID,
      title: 'Hello from React',
      slug: 'hello-from-react',
      status: 'draft',
      lexical: buildLexicalParagraph('Hello from React'),
      updated_at: LOADED_AT,
      published_at: null,
      tags: [],
      tiers: [],
    }),
    show_title_and_feature_image: true,
    ...overrides,
  };
  let saves = 0;

  fakeAdminEndpoint('GET', PAGE_ROUTE, () => ({ pages: [current] }));

  return fakeAdminEndpoint('PUT', PAGE_ROUTE, ({ body }) => {
    saves += 1;
    const submitted = (body as { pages: Partial<SavedPage>[] }).pages[0];
    current = { ...current, ...submitted, updated_at: `2026-01-01T00:00:0${saves}.000Z` };
    return { pages: [current] };
  });
}

function opacityOf(element: Element | null): string | undefined {
  return element ? getComputedStyle(element).opacity : undefined;
}

function featureImagePreview(): HTMLImageElement | null {
  return editorScreen.featureImage().element().querySelector('img');
}

/** Whether `mark` sits in the gutter left of `target`, level with some of it. */
function sitsBeside(mark: Element, target: Element): boolean {
  const markBox = mark.getBoundingClientRect();
  const targetBox = target.getBoundingClientRect();
  return (
    markBox.right <= targetBox.left &&
    markBox.bottom > targetBox.top &&
    markBox.top < targetBox.bottom
  );
}

async function openSettings() {
  await editorScreen.settingsToggle().click();
  await expect.element(editorScreen.settingsSidebar()).toBeVisible();
  // Visible from its first frame; a click while it still slides in can be lost.
  await settleTransitions();
}

/**
 * The sidebar's Show title and feature image section: a page-only field, with
 * the warning a theme that cannot honour it earns.
 */
describe('Post settings show title and feature image', () => {
  it('persists a draft page’s choice on its own', async () => {
    const saveApi = fakeSavablePage();
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withoutAutosave());
    await openSettings();

    await expect.element(editorScreen.settingsShowTitle()).toHaveAttribute('data-state', 'checked');

    await editorScreen.settingsShowTitle().click();

    await expect(saveApi).toHaveSavedFields({ show_title_and_feature_image: false });
    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');
  });

  it('turns the choice back on', async () => {
    const saveApi = fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withoutAutosave());
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');

    await editorScreen.settingsShowTitle().click();

    await expect(saveApi).toHaveSavedFields({ show_title_and_feature_image: true });
  });

  it('saves a published page’s choice on its own', async () => {
    const saveApi = fakeSavablePage({ status: 'published', published_at: PUBLISHED_AT });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withoutAutosave());
    await openSettings();

    await editorScreen.settingsShowTitle().click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    expect(submittedPage(saveApi)).toMatchObject({
      id: PAGE_ID,
      updated_at: LOADED_AT,
      show_title_and_feature_image: false,
    });
    await expect.element(editorScreen.updateButton()).toBeDisabled();
  });

  it('leaves the section out for a post', async () => {
    editorChrome();
    fakeAdminEndpoint('GET', POST_ROUTE, () => ({
      posts: [post({ id: POST_ID, status: 'draft', published_at: null, tags: [], tiers: [] })],
    }));
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSettings();

    // A section the sidebar does render, so the panel is settled before the check.
    await expect.element(editorScreen.settingsFeatured()).toBeVisible();
    await expect(editorScreen.settingsShowTitle()).toHaveCount(0);
  });

  it('offers the choice to a role that cannot manage the rest of the page', async () => {
    fakeSavablePage({ authors: [{ id: '1' }] });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, asContributor());
    await openSettings();

    await expect.element(editorScreen.settingsShowTitle()).toBeVisible();
    // The sections that are role-gated stay out, so this one is not riding on them.
    await expect(editorScreen.settingsFeatured()).toHaveCount(0);
  });

  it('never asks for the active theme as a role that cannot read it', async () => {
    const saveApi = fakeSavablePage({
      authors: [{ id: '1' }],
      show_title_and_feature_image: false,
    });
    // Reading it needs a permission Contributors lack, so the report that
    // would earn a warning must never be requested.
    const themesApi = fakeActiveTheme({ errors: [PAGE_BUILDER_PROBLEM] });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, asContributor());
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');

    await editorScreen.settingsShowTitle().click();

    await expect(saveApi).toHaveSavedFields({ show_title_and_feature_image: true });
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
    expect(themesApi.requests).toHaveLength(0);
  });

  it('defaults a new page to showing its title and feature image', async () => {
    editorChrome();
    let created: SavedPage = post({
      id: NEW_PAGE_ID,
      title: '(Untitled)',
      slug: 'untitled',
      status: 'draft',
      updated_at: LOADED_AT,
      published_at: null,
      tags: [],
      tiers: [],
    });
    const createApi = fakeAdminEndpoint('POST', /^\/pages\/\?/, ({ body }) => {
      const submitted = (body as { pages: Partial<SavedPage>[] }).pages[0];
      created = { ...created, ...submitted, id: NEW_PAGE_ID, updated_at: LOADED_AT };
      return { pages: [created] };
    });
    const NEW_PAGE_ROUTE = new RegExp(`^/pages/${NEW_PAGE_ID}/\\?`);
    fakeAdminEndpoint('GET', NEW_PAGE_ROUTE, () => ({ pages: [created] }));
    // The autosave that follows the create can land before the test ends.
    fakeAdminEndpoint('PUT', NEW_PAGE_ROUTE, () => ({ pages: [created] }));

    await renderAdminApp('/editor/page', withoutAutosave());
    await openSettings();

    await expect.element(editorScreen.settingsShowTitle()).toHaveAttribute('data-state', 'checked');

    await editorScreen.settingsShowTitle().click();

    await expect.poll(() => createApi.requests.length, POLL).toBe(1);
    expect(submittedPage(createApi)).toMatchObject({ show_title_and_feature_image: false });
  });

  it('warns about a theme without the page-builder helper once the choice is off', async () => {
    fakeSavablePage();
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withTheme({ errors: [PAGE_BUILDER_PROBLEM] }));
    await openSettings();

    // Nothing is hidden yet, so the theme's gap does not matter.
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);

    await editorScreen.settingsShowTitle().click();

    await expect
      .element(editorScreen.settingsShowTitleWarning())
      .toMatchTextContent("Uh-oh. Looks like your theme doesn't support this feature.");
    await expect
      .element(editorScreen.settingsShowTitleLearnMore())
      .toHaveAttribute('href', 'https://docs.ghost.org/themes/helpers/');

    await editorScreen.settingsShowTitle().click();

    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
  });

  it('warns on a theme report that carries the gap as a warning', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(
      `/editor/page/${PAGE_ID}`,
      withTheme({ warnings: [{ ...PAGE_BUILDER_PROBLEM, level: 'warning' }] }),
    );
    await openSettings();

    await expect.element(editorScreen.settingsShowTitleWarning()).toBeVisible();
  });

  it('stays quiet for a theme whose report says nothing about the helper', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withTheme({ errors: [UNRELATED_PROBLEM] }));
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
  });

  it('stays quiet for a report that names another page-builder attribute', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(
      `/editor/page/${PAGE_ID}`,
      withTheme({ errors: [OTHER_ATTRIBUTE_PROBLEM] }),
    );
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
  });

  it('stays quiet for the attribute reported under another code', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withTheme({ errors: [OTHER_CODE_PROBLEM] }));
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
  });

  it('stays quiet when the backend reports no theme at all', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(
      `/editor/page/${PAGE_ID}`,
      withoutAutosave({
        boot: { browseActiveTheme: { response: { themes: [] } } },
      }),
    );
    await openSettings();

    await expect
      .element(editorScreen.settingsShowTitle())
      .toHaveAttribute('data-state', 'unchecked');
    await expect(editorScreen.settingsShowTitleWarning()).toHaveCount(0);
  });
});

/**
 * What the canvas makes of a page that leaves out its title and feature image:
 * both fade, and an eye-off mark beside them says why.
 */
describe('Page canvas with its title and feature image hidden', () => {
  it('fades both and marks the feature image until the choice is back on', async () => {
    const saveApi = fakeSavablePage({
      feature_image: FEATURE_IMAGE,
      show_title_and_feature_image: false,
    });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withoutAutosave());

    const mark = editorScreen.featureImageHiddenIndicator();
    await expect.element(mark).toHaveAccessibleName(FEATURE_IMAGE_HIDDEN);
    await expect(editorScreen.titleHiddenIndicator()).toHaveCount(0);
    await expect.poll(() => sitsBeside(mark.element(), featureImagePreview()!)).toBe(true);
    await expect.poll(() => opacityOf(featureImagePreview())).toBe('0.5');
    await expect.poll(() => opacityOf(editorScreen.titleInput().element())).toBe('0.5');

    await mark.hover();
    await expect.element(editorScreen.tooltip(FEATURE_IMAGE_HIDDEN)).toBeVisible();

    await openSettings();
    await editorScreen.settingsShowTitle().click();

    await expect(saveApi).toHaveSavedFields({ show_title_and_feature_image: true });
    await expect(editorScreen.featureImageHiddenIndicator()).toHaveCount(0);
    await expect.poll(() => opacityOf(featureImagePreview())).toBe('1');
    await expect.poll(() => opacityOf(editorScreen.titleInput().element())).toBe('1');
  });

  it('marks the title when there is no feature image, and shows it while it is edited', async () => {
    fakeSavablePage({ show_title_and_feature_image: false });
    await renderAdminApp(`/editor/page/${PAGE_ID}`, withoutAutosave());

    const mark = editorScreen.titleHiddenIndicator();
    const title = editorScreen.titleInput();
    await expect.element(mark).toHaveAccessibleName(TITLE_HIDDEN);
    await expect(editorScreen.featureImageHiddenIndicator()).toHaveCount(0);
    await expect.poll(() => sitsBeside(mark.element(), title.element())).toBe(true);
    await expect.poll(() => opacityOf(title.element())).toBe('0.5');

    await title.click();

    await expect.poll(() => opacityOf(title.element())).toBe('1');
  });

  it('never marks a post', async () => {
    editorChrome();
    fakeAdminEndpoint('GET', POST_ROUTE, () => ({
      posts: [
        post({
          id: POST_ID,
          status: 'draft',
          published_at: null,
          tags: [],
          tiers: [],
          feature_image: FEATURE_IMAGE,
          show_title_and_feature_image: false,
        }),
      ],
    }));
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());

    await expect.element(editorScreen.removeFeatureImage()).toBeInTheDocument();
    await expect(editorScreen.featureImageHiddenIndicator()).toHaveCount(0);
    await expect(editorScreen.titleHiddenIndicator()).toHaveCount(0);
    await expect.poll(() => opacityOf(featureImagePreview())).toBe('1');
    await expect.poll(() => opacityOf(editorScreen.titleInput().element())).toBe('1');
  });
});
