import type {
  BulkPostEdit,
  NamedAuthor,
  PostState,
  PostWrite,
  TagUse,
} from '../auth/policy/post-writes';
import {
  changesCodeInjection,
  NO_CODE_INJECTION,
  type CodeInjection,
} from '../auth/policy/code-injection';

const ghostBookshelf = require('./base');

type RelatedModel = { id: string; get(attr: string): unknown };

type Related = {
  id?: string;
  get(attr: string): unknown;
  map<T>(fn: (model: RelatedModel) => T): T[];
  filter(fn: (model: RelatedModel) => boolean): RelatedModel[];
};

/** A stored post, as Bookshelf gives it */
export type StoredPostModel = {
  get(attr: string): unknown;
  related(name: string): Related;
  load(relations: string[]): Promise<unknown>;
};

type WriteContext = {
  /** The staff user the request acts for, if any */
  user?: string | null;
};

const codeInjectionOf = (model: { get(attr: string): unknown }): CodeInjection => ({
  head: (model.get('codeinjection_head') as string | null | undefined) ?? null,
  foot: (model.get('codeinjection_foot') as string | null | undefined) ?? null,
});

/** A new post before the request sets anything: Ghost's defaults, by the acting staff user. */
function newPost(context: WriteContext): PostState {
  const defaults = ghostBookshelf.model('Post').prototype.defaults() as {
    status: string;
    visibility: string;
    tiers: { id: string }[];
  };
  return {
    status: defaults.status,
    newsletterId: null,
    emailStatus: null,
    emailOnly: false,
    visibility: defaults.visibility,
    tierIds: defaults.tiers.map((tier) => tier.id),
    authorIds: context.user ? [context.user] : [],
    codeInjection: NO_CODE_INJECTION,
    mobiledoc: null,
  };
}

/**
 * Whether a write's `published_at` stores a date other than `current`. The two are compared as
 * the save writes the column, to the second.
 */
function changesPublishedAt(sent: unknown, current: unknown): boolean {
  const { prototype } = ghostBookshelf.model('Post');
  const column = (date: unknown) => prototype.fixDatesWhenSave({ published_at: date }).published_at;
  return sent !== undefined && column(sent) !== column(current);
}

async function stored(post: StoredPostModel): Promise<PostState> {
  await post.load(['email', 'posts_meta', 'tiers', 'authors']);
  const email = post.related('email');
  return {
    status: post.get('status') as string,
    newsletterId: (post.get('newsletter_id') as string | null | undefined) ?? null,
    emailStatus: email.id ? (email.get('status') as string) : null,
    emailOnly: Boolean(post.related('posts_meta').get('email_only')),
    visibility: post.get('visibility') as string,
    // A read lists a post's paid tiers, and a save keeps no other
    tierIds: post
      .related('tiers')
      .filter((tier) => tier.get('type') === 'paid')
      .map((tier) => tier.id),
    authorIds: post.related('authors').map((author) => author.id),
    codeInjection: codeInjectionOf(post),
    mobiledoc: (post.get('mobiledoc') as string | null | undefined) ?? null,
  };
}

/** The staff user an author entry names, as the post model matches it: by the first it has. */
async function named(author: { id?: string; slug?: string; email?: string }): Promise<NamedAuthor> {
  const by = (['id', 'slug', 'email'] as const).find((field) => author?.[field]) ?? null;
  if (by === null) {
    return { id: null, by };
  }
  const user = await ghostBookshelf
    .model('User')
    .where({ [by]: author[by] })
    .fetch({ columns: ['id'], require: false });
  return { id: user?.id ?? null, by };
}

type TagEntry = {
  id?: string;
  name?: string;
  slug?: string;
  [field: string]: unknown;
};

/**
 * The tag entries the post model saves: it tidies the `slug` of an entry without an `id`, and
 * drops an entry whose `name` an earlier one has, whatever its case.
 */
async function savedTags(entries: readonly TagEntry[]): Promise<TagEntry[]> {
  const Tag = ghostBookshelf.model('Tag');
  const saved: TagEntry[] = [];
  for (const entry of entries) {
    const { id, name, slug } = entry;
    const tidied =
      !id && slug
        ? await ghostBookshelf.Model.generateSlug(Tag, slug, { skipDuplicateChecks: true })
        : slug;
    const repeated =
      name &&
      saved.some((earlier) => earlier.name?.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!repeated) {
      saved.push({ id, name, slug: tidied });
    }
  }
  return saved;
}

type Named = {
  name: unknown;
  slug: unknown;
};

/**
 * What saving the post does with a tag entry, as `bookshelf-relations` matches it: by `id`
 * when it has one, and otherwise by every field it gives, as the database compares them. An
 * entry that matches no tag creates one, and one that matches gives the tag its `name` and
 * `slug`, which edits a tag that stores either differently, if only in case. `edited` holds
 * what the write's earlier entries have made of the tags they edit.
 */
async function tagUse({ id, name, slug }: TagEntry, edited: Map<string, Named>): Promise<TagUse> {
  const Tag = ghostBookshelf.model('Tag');
  const fields = id
    ? { id }
    : {
        ...(name === undefined ? {} : { name }),
        ...(slug === undefined ? {} : { slug }),
      };
  if (Object.keys(fields).length === 0) {
    return 'attached';
  }
  const tag = await Tag.forge(fields).fetch({ columns: ['id', 'name', 'slug'], require: false });
  if (!tag) {
    return 'created';
  }
  const now = edited.get(tag.id) ?? { name: tag.get('name'), slug: tag.get('slug') };
  const differs =
    (name !== undefined && name !== now.name) || (slug !== undefined && slug !== now.slug);
  if (!differs) {
    return 'attached';
  }
  if (!id && edited.has(tag.id)) {
    // An earlier entry gave the tag another name or slug, so the save may find no tag for this one
    return 'created';
  }
  edited.set(tag.id, { name: name ?? now.name, slug: slug ?? now.slug });
  return 'edited';
}

/** What the write would do with each tag it names, in the order the save takes them. */
async function tagUses(entries: readonly TagEntry[]): Promise<TagUse[]> {
  const edited = new Map<string, Named>();
  const uses: TagUse[] = [];
  for (const entry of await savedTags(entries)) {
    uses.push(await tagUse(entry, edited));
  }
  return uses;
}

/**
 * A post or page write as the scope rules read it: the request's fields, and what they would
 * change. `post` is the stored post an edit changes; a create has none.
 */
export async function describePostWrite(
  attrs: Record<string, unknown>,
  post: StoredPostModel | undefined,
  context: WriteContext,
): Promise<PostWrite> {
  return {
    attrs,
    from: post ? await stored(post) : newPost(context),
    changesPublishedAt: changesPublishedAt(attrs.published_at, post?.get('published_at') ?? null),
    authors: Array.isArray(attrs.authors) ? await Promise.all(attrs.authors.map(named)) : undefined,
    tags: Array.isArray(attrs.tags) ? await tagUses(attrs.tags) : undefined,
  };
}

/**
 * What a bulk `addTag` does with each tag entry it keeps, as the posts service resolves them: it
 * drops an entry whose `id`, or else whose `name` in any case, an earlier one has. One with an
 * `id` is attached, and any other is matched on the slug its `slug` or `name` generates, and
 * created when no tag has it, or when it gives no `slug` or `name` to match on.
 */
async function bulkTagUses(
  entries: readonly (TagEntry | null)[],
): Promise<{ entry: TagEntry | null; use: TagUse }[]> {
  const Tag = ghostBookshelf.model('Tag');
  const seen = new Set<string>();
  const uses: { entry: TagEntry | null; use: TagUse }[] = [];
  for (const entry of entries) {
    if (!entry || entry.id) {
      uses.push({ entry, use: 'attached' });
      continue;
    }
    const from = entry.slug || entry.name;
    if (typeof from !== 'string') {
      uses.push({ entry, use: 'created' });
      continue;
    }
    const key = typeof entry.name === 'string' ? entry.name.toLocaleLowerCase() : undefined;
    if (key !== undefined && seen.has(key)) {
      continue;
    }
    if (key !== undefined) {
      seen.add(key);
    }
    const slug = await ghostBookshelf.Model.generateSlug(Tag, from, { skipDuplicateChecks: true });
    uses.push({ entry, use: (await Tag.findOne({ slug })) ? 'attached' : 'created' });
  }
  return uses;
}

/** A bulk edit of posts or pages as the scope rules read it. */
export async function describeBulkPostEdit(
  bulk: { action?: string; meta?: { tags?: unknown } } | undefined,
): Promise<BulkPostEdit> {
  const tags = bulk?.action === 'addTag' ? bulk.meta?.tags : undefined;
  if (!Array.isArray(tags)) {
    return { action: bulk?.action };
  }
  const uses = await bulkTagUses(tags);
  return {
    action: bulk?.action,
    tags: uses.map(({ use }) => use),
    // A tag the edit creates takes every field its entry gives, and the save decides again
    // whether an entry without an `id` creates one
    tagCodeInjection: uses.some(
      ({ entry }) => !entry?.id && changesCodeInjection(entry ?? {}, NO_CODE_INJECTION),
    ),
  };
}

/** The code injection a stored tag has, or none when `tagId` names no tag. */
export async function tagCodeInjection(tagId: string | undefined): Promise<CodeInjection> {
  const tag = tagId
    ? await ghostBookshelf
        .model('Tag')
        .forge({ id: tagId })
        .fetch({ columns: ['id', 'codeinjection_head', 'codeinjection_foot'], require: false })
    : null;
  return tag ? codeInjectionOf(tag) : NO_CODE_INJECTION;
}
