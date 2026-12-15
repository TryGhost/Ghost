import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { buildLexicalParagraph } from '@tryghost/test-data';
import { settingsTagsCreateText } from '@tryghost/test-data/selectors/editor';

import {
  currentUserResponse,
  dragByPointer,
  fakeAdminEndpoint,
  fakeEditorChrome,
  fakeTags,
  post,
  renderAdminApp,
  settleTransitions,
  staffRole,
  submittedPost,
  tag,
  withoutAutosave,
  type EndpointCapture,
  type StaffRoleName,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';

const POST_ID = 'abc123';
const CURRENT_USER_ID = '1';
const LOADED_AT = '2026-01-01T00:00:00.000Z';
const PUBLISHED_AT = '2025-12-01T10:00:00.000Z';
const ROUTE = new RegExp(`^/posts/${POST_ID}/\\?`);

const POLL = { timeout: 10_000 };

type SavedPost = ReturnType<typeof post>;
type SavedTag = ReturnType<typeof tag>;

const NEWS = tag({ id: 'tag1', name: 'News', slug: 'news', visibility: 'public' });
const SPORT = tag({ id: 'tag2', name: 'Sport', slug: 'sport', visibility: 'public' });
const NOTICE = tag({ id: 'tag3', name: 'Notice', slug: 'notice', visibility: 'public' });
// Same name, different tag: what tells them apart is the id, not what they read as.
const NEWS_2 = tag({ id: 'tag4', name: 'News', slug: 'news-2', visibility: 'public' });
const SITE_TAGS = [NEWS, SPORT, NOTICE, NEWS_2];
// More than the hundred tags one page of the browse holds.
const PAGED_TAGS = tag.many(150, (index) => {
  const number = String(index + 1).padStart(3, '0');
  return { name: `Tag ${number}`, slug: `tag-${number}` };
});

function submittedTags(capture: EndpointCapture): Array<Record<string, unknown>> {
  return (submittedPost(capture).tags ?? []) as Array<Record<string, unknown>>;
}

function editorChrome() {
  fakeEditorChrome();
  fakeAdminEndpoint('GET', /^\/slugs\/post\//, ({ url }) => ({
    slugs: [{ slug: decodeURIComponent(url.split('/slugs/post/')[1].split('/')[0]) }],
  }));
}

/**
 * A post whose saves answer the way Ghost does, including the tag relation: a
 * tag submitted by name alone comes back saved with an id, and one submitted by
 * id comes back as the whole record the site holds for it.
 */
function fakeTaggablePost(overrides: Partial<SavedPost> = {}, siteTags: SavedTag[] = SITE_TAGS) {
  editorChrome();
  let current = post({
    id: POST_ID,
    title: 'Hello from React',
    slug: 'hello-from-react',
    status: 'draft',
    lexical: buildLexicalParagraph('Hello from React'),
    updated_at: LOADED_AT,
    published_at: null,
    featured: false,
    custom_excerpt: null,
    tags: [],
    ...overrides,
  });
  let saves = 0;

  fakeAdminEndpoint('GET', ROUTE, () => ({ posts: [current] }));

  const saveApi = fakeAdminEndpoint('PUT', ROUTE, ({ body }) => {
    saves += 1;
    const submitted = (body as { posts: Partial<SavedPost>[] }).posts[0];
    const tags = (submitted.tags ?? current.tags ?? []).map((submittedTag) =>
      submittedTag.id
        ? (siteTags.find((known) => known.id === submittedTag.id) ?? submittedTag)
        : tag({ id: `made-${submittedTag.name}`, name: submittedTag.name }),
    );
    current = {
      ...current,
      ...submitted,
      tags,
      updated_at: `2026-01-01T00:00:0${saves}.000Z`,
    };
    return { posts: [current] };
  });

  return {
    saveApi,
    /** Someone else adds a tag to the post between this editor's reads. */
    addTagElsewhere: (added: SavedTag) => {
      current = { ...current, tags: [...(current.tags ?? []), added] };
    },
  };
}

function asRole(name: StaffRoleName) {
  const me = currentUserResponse();
  me.users[0].roles = [staffRole({ name })];
  return withoutAutosave({ boot: { browseMe: { response: me } } });
}

async function openSidebar() {
  await editorScreen.settingsToggle().click();
  await expect.element(editorScreen.settingsSidebar()).toBeVisible();
  // Visible from its first frame; a click while it still slides in can be lost.
  await settleTransitions();
}

async function openTagList() {
  await editorScreen.settingsTagsInput().click();
}

/**
 * The Tags section: what the writer picks becomes the post's tag relation, in
 * the order shown, through the same save policy as every other settings field.
 */
describe('Post settings tags', () => {
  it('adds an existing tag to a draft and saves the relation in order', async () => {
    const { saveApi } = fakeTaggablePost({ tags: [NEWS] });
    const tagsApi = fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await expect.poll(() => tagsApi.lastRequest?.url, POLL).toBeDefined();
    // Ghost rejects an explicitly empty include instead of treating it as absent.
    expect(new URL(tagsApi.lastRequest!.url).searchParams.get('include')).not.toBe('');

    await editorScreen.settingsTagOption('Sport').click();

    // Identity only, the tag already on the post included. Order is `sort_order`.
    await expect(saveApi).toHaveSavedFields({ tags: [{ id: 'tag1' }, { id: 'tag2' }] });
  });

  it('sends a tag the post was read with by id, leaving a rename elsewhere standing', async () => {
    const renamed = tag({ id: 'tag1', name: 'Breaking News', slug: 'news' });
    const { saveApi } = fakeTaggablePost({ tags: [NEWS] }, [renamed, SPORT]);
    fakeTags([renamed, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagOption('Sport').click();

    // The added tag carries the write; the tag the post was read with is the subject.
    await expect(saveApi).toHaveSavedFields({ tags: expect.arrayContaining([{ id: 'tag2' }]) });
    // Identity only: a name here is written onto the tag row, reverting the rename.
    expect(submittedTags(saveApi)[0]).toEqual({ id: 'tag1' });
    await expect.element(editorScreen.settingsTagsField()).toMatchTextContent('Breaking News');
  });

  it('writes a tag swapped for a same-named one by its own id', async () => {
    const { saveApi } = fakeTaggablePost({
      status: 'published',
      published_at: PUBLISHED_AT,
      tags: [NEWS],
    });
    fakeTags([NEWS, NEWS_2]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    await editorScreen.removeSettingsTag('News').click();
    await openTagList();
    // The rows read the same; the second is the other tag, in the order the site holds them.
    await editorScreen.settingsTagOption('News').nth(1).click();

    await expect.poll(() => submittedTags(saveApi), POLL).toEqual([{ id: 'tag4' }]);
    await expect.element(editorScreen.updateButton()).toBeDisabled();
  });

  it('creates a tag from a typed name through the post’s own save', async () => {
    const { saveApi } = fakeTaggablePost();
    fakeTags([NEWS]);
    const tagsApi = fakeAdminEndpoint('POST', '/tags/', { tags: [] });
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagsInput().fill('Culture');
    await editorScreen.settingsTagOption(`${settingsTagsCreateText} “Culture”`).click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    // Named, not created first: an abandoned edit leaves no stray tag behind.
    expect(submittedTags(saveApi)).toEqual([{ name: 'Culture' }]);
    expect(tagsApi.requests).toHaveLength(0);
    await expect.element(editorScreen.settingsTagsField()).toMatchTextContent('Culture');
  });

  it('refetches the site’s tags once a save has created one', async () => {
    const { saveApi } = fakeTaggablePost();
    const tagsApi = fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagsInput().fill('Culture');
    // Offered only once the search for the typed name has answered.
    await expect.element(editorScreen.settingsTagOption('Create “Culture”')).toBeVisible();
    const browsesBefore = tagsApi.requests.length;
    await editorScreen.settingsTagOption('Create “Culture”').click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    // Without it, every tag list — the posts list's tag filter too — keeps
    // serving a cache without the new tag for the five-minute staleTime.
    await expect.poll(() => tagsApi.requests.length, POLL).toBeGreaterThan(browsesBefore);
  });

  it('loads the next page of tags once the list is scrolled to its end', async () => {
    fakeTaggablePost();
    const tagsApi = fakeTags(PAGED_TAGS);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();
    await expect(editorScreen.settingsTagOptions()).toHaveCount(100);

    editorScreen.scrollSettingsTagListToEnd();

    await expect.poll(() => tagsApi.lastRequest?.page, POLL).toBe(2);
    await expect(editorScreen.settingsTagOptions()).toHaveCount(150);
    await expect.element(editorScreen.settingsTagOption('Tag 150')).toBeVisible();
  });

  it('finds a tag past the first page by searching for it', async () => {
    const { saveApi } = fakeTaggablePost();
    const wanted = PAGED_TAGS[139];
    const tagsApi = fakeTags(({ filter }) =>
      filter?.includes('tags.name:~') ? [wanted] : PAGED_TAGS,
    );
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagsInput().fill('Tag 140');

    // The picker searches for names containing the term and for names starting with it.
    await expect
      .poll(() => tagsApi.requests.map((request) => request.filter), POLL)
      .toEqual(expect.arrayContaining(["tags.name:~'Tag 140'", "tags.name:~^'Tag 140'"]));
    await editorScreen.settingsTagOption('Tag 140').click();
    await expect(saveApi).toHaveSavedFields({ tags: [{ id: wanted.id }] });
  });

  it('drops an uncommitted term when the list closes', async () => {
    fakeTaggablePost();
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagsInput().fill('Culture');
    await editorScreen.titleInput().click();

    // Left behind, the term reads as an edit nothing will ever commit.
    await expect.element(editorScreen.settingsTagsInput()).toHaveValue('');
  });

  it('drops an uncommitted term when leaving the field after Escape', async () => {
    const { saveApi } = fakeTaggablePost();
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagsInput().fill('Culture');
    await userEvent.keyboard('{Escape}');
    await expect.element(editorScreen.settingsTagsInput()).toHaveValue('Culture');
    await editorScreen.titleInput().click();

    await expect.element(editorScreen.settingsTagsInput()).toHaveValue('');
    expect(saveApi.requests).toHaveLength(0);
  });

  it('commits the highlighted row on Tab, comma and all', async () => {
    const { saveApi } = fakeTaggablePost();
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    // A comma is an ordinary character in a tag name, not a separator.
    await editorScreen.settingsTagsInput().fill('Arts, Culture');
    await expect
      .element(editorScreen.settingsTagOption(new RegExp(settingsTagsCreateText)))
      .toBeVisible();
    await userEvent.keyboard('{Tab}');

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    expect(submittedTags(saveApi)).toEqual([{ name: 'Arts, Culture' }]);
  });

  it('lets Tab out of an empty field without taking a tag', async () => {
    fakeTaggablePost();
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();
    await expect.element(editorScreen.settingsTagOption('News')).toBeVisible();

    await userEvent.keyboard('{Tab}');

    // Nothing was typed, so there is nothing to commit and nothing to lose.
    await expect(editorScreen.settingsTagsTokens()).toHaveCount(0);
    await expect.element(editorScreen.settingsTagsInput()).not.toHaveFocus();
    await expect
      .element(editorScreen.settingsTagsInput())
      .toHaveAttribute('aria-expanded', 'false');
  });

  it('points the field at the row the keyboard is on', async () => {
    fakeTaggablePost();
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();
    await expect.element(editorScreen.settingsTagOption('News')).toBeVisible();

    await userEvent.keyboard('{ArrowDown}');

    await expect
      .poll(() => {
        const active = editorScreen
          .settingsTagsInput()
          .element()
          .getAttribute('aria-activedescendant');
        return active ? document.getElementById(active)?.textContent : null;
      }, POLL)
      .toContain('Sport');
  });

  it('takes the row under the highlight after a pick has shortened the list', async () => {
    fakeTaggablePost();
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();
    await expect.element(editorScreen.settingsTagOption('Sport')).toBeVisible();

    // The last row: taking it leaves one fewer row than the highlight points at.
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(editorScreen.settingsTagOption('Sport')).toHaveCount(0);
    await userEvent.keyboard('{Enter}');

    // Two chips: the second Enter took the row it was on, not nothing.
    await expect(editorScreen.settingsTagsTokens()).toHaveCount(2);
  });

  it('removes a tag and saves what is left', async () => {
    const { saveApi } = fakeTaggablePost({ tags: [NEWS, SPORT] });
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    await editorScreen.removeSettingsTag('News').click();

    await expect(saveApi).toHaveSavedFields({ tags: [{ id: 'tag2' }] });
  });

  it('drags a tag before another and saves the new order', async () => {
    const { saveApi } = fakeTaggablePost({ tags: [NEWS, SPORT] });
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    await dragByPointer(
      editorScreen.removeSettingsTag('Sport'),
      editorScreen.removeSettingsTag('News'),
    );

    await expect(saveApi).toHaveSavedFields({ tags: [{ id: 'tag2' }, { id: 'tag1' }] });
    // The click that ends the drag does not remove the chip it lands on.
    await expect(editorScreen.settingsTagsTokens()).toHaveCount(2);
    expect(saveApi.requests).toHaveLength(1);
  });

  it('leaves the tags alone when a drag ends where it began', async () => {
    const { saveApi } = fakeTaggablePost({ tags: [NEWS, SPORT] });
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    // Past the press threshold, but still nearest its own place.
    await dragByPointer(editorScreen.removeSettingsTag('News'), { x: 0, y: 6 });

    await expect(editorScreen.settingsTagsTokens()).toHaveCount(2);
    expect(saveApi.requests).toHaveLength(0);
  });

  it('removes a tag on a press that barely moves', async () => {
    const { saveApi } = fakeTaggablePost({ tags: [NEWS, SPORT] });
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    await dragByPointer(editorScreen.removeSettingsTag('News'), { x: 2, y: 1 });

    await expect(saveApi).toHaveSavedFields({ tags: [{ id: 'tag2' }] });
  });

  it('saves a published post’s tag order on its own', async () => {
    const { saveApi } = fakeTaggablePost({
      status: 'published',
      published_at: PUBLISHED_AT,
      tags: [NEWS, SPORT],
    });
    fakeTags([NEWS, SPORT]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    await dragByPointer(
      editorScreen.removeSettingsTag('Sport'),
      editorScreen.removeSettingsTag('News'),
    );

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    expect(submittedPost(saveApi)).toMatchObject({
      id: POST_ID,
      updated_at: LOADED_AT,
      tags: [{ id: 'tag2' }, { id: 'tag1' }],
    });
    await expect.element(editorScreen.updateButton()).toBeDisabled();
  });

  it('saves a published post’s tags on their own', async () => {
    const { saveApi } = fakeTaggablePost({ status: 'published', published_at: PUBLISHED_AT });
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();
    await openTagList();

    await editorScreen.settingsTagOption('News').click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    expect(submittedPost(saveApi)).toMatchObject({
      id: POST_ID,
      updated_at: LOADED_AT,
      tags: [{ id: 'tag1' }],
    });
    await expect.element(editorScreen.updateButton()).toBeDisabled();
  });

  it('adopts a tag added elsewhere while the writer has not touched tags', async () => {
    const { saveApi, addTagElsewhere } = fakeTaggablePost({ tags: [NEWS] });
    fakeTags([NEWS, NOTICE]);
    await renderAdminApp(`/editor/post/${POST_ID}`, withoutAutosave());
    await openSidebar();

    addTagElsewhere(NOTICE);

    // Any save refetches the post; the writer's own field is the excerpt here.
    await editorScreen.settingsExcerpt().fill('From the sidebar');
    await editorScreen.titleInput().click();

    await expect.poll(() => saveApi.requests.length, POLL).toBe(1);
    // Untouched, so it was never in the payload — and the server's copy wins.
    expect(submittedPost(saveApi)).not.toHaveProperty('tags');
    await expect.element(editorScreen.settingsTagsField()).toMatchTextContent('Notice');
  });

  it('leaves the Tags section out for a contributor', async () => {
    // A contributor may only open a draft they authored.
    fakeTaggablePost({ authors: [{ id: CURRENT_USER_ID }] });
    fakeTags([NEWS]);
    await renderAdminApp(`/editor/post/${POST_ID}`, asRole('Contributor'));
    await openSidebar();

    await expect(editorScreen.settingsTagsField()).toHaveCount(0);
  });
});
