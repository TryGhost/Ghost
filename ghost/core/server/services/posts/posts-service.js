const nql = require('@tryghost/nql');
const { BadRequestError } = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const ObjectId = require('bson-objectid').default;
const pick = require('lodash/pick');
const DomainEvents = require('@tryghost/domain-events');
const PostEmailHandler = require('./post-email-handler');
const { afterCommit } = require('../../lib/after-commit');
const logging = require('@tryghost/logging');
const { builder: f, filterError, narrow, refine } = require('../../lib/filters');

const messages = {
  invalidVisibilityFilter: 'Invalid visibility filter.',
  invalidVisibility: 'Invalid visibility value.',
  invalidTiers: 'Invalid tiers value.',
  invalidTags: 'Invalid tags value.',
  unsupportedBulkAction: 'Unsupported bulk action',
  postNotFound: 'Post not found.',
};

const COPIED_POSTS_FIELDS = [
  'title',
  'mobiledoc',
  'lexical',
  'html',
  'plaintext',
  'feature_image',
  'featured',
  'show_title_and_feature_image',
  'type',
  'locale',
  'visibility',
  'email_recipient_filter',
  'custom_excerpt',
  'codeinjection_head',
  'codeinjection_foot',
  'custom_template',
];

/** The winning save's action is written once it commits, without being awaited. */
const COLLISION_RECORD_DELAY_MS = 1000;
/** How far an action's time can be from the winning save's and still be taken as that save. */
const LAST_SAVE_MATCH_MS = 3000;

/** Upper bounds in seconds, so the time since the save that won is a keyword. */
const SINCE_LAST_SAVE_BUCKETS = [
  [15, 'under-15s'],
  [60, '15-60s'],
  [600, '1-10min'],
  [3600, '10-60min'],
  [86400, '1-24h'],
];

/**
 * @param {number} seconds
 * @returns {string}
 */
function sinceLastSaveBucket(seconds) {
  if (seconds < 0) {
    return 'negative';
  }
  const bucket = SINCE_LAST_SAVE_BUCKETS.find(([bound]) => seconds < bound);
  return bucket ? bucket[1] : 'over-24h';
}

/**
 * How the refused request authenticated, from its principal when it has one.
 * @param {any} context
 * @returns {string}
 */
function actorKind(context) {
  const principal = context.principal;
  if (principal?.kind === 'user') {
    return String(principal.method ?? 'session').replaceAll('_', '-');
  }
  if (principal?.kind === 'app' || principal?.kind === 'integration') {
    return principal.kind;
  }
  if (context.integration) {
    return 'integration';
  }
  if (context.user) {
    return context.api_key ? 'staff-token' : 'session';
  }
  return 'internal';
}

/**
 * Who an action records as having made a request, in the order Bookshelf's `getActor` reads.
 * @param {any} context
 * @returns {{type: 'user'|'integration', id: string}|null}
 */
function actorOf(context) {
  if (context.integration?.id) {
    return { type: 'integration', id: context.integration.id };
  }
  return context.user ? { type: 'user', id: context.user } : null;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
const millis = (value) => new Date(/** @type {any} */ (value)).getTime();

const COPIED_POSTS_META_FIELDS = [
  'og_image',
  'og_title',
  'og_description',
  'twitter_image',
  'twitter_title',
  'twitter_description',
  'meta_title',
  'meta_description',
  'frontmatter',
  'feature_image_alt',
  'feature_image_caption',
];

class PostsService {
  /**
   * @param {object} deps
   * @param {{metric(name: string, value: Record<string, unknown>): void}} [deps.metrics]
   */
  constructor({ urlUtils, models, isSet, stats, emailService, postsExporter, metrics }) {
    this.urlUtils = urlUtils;
    this.models = models;
    this.isSet = isSet;
    this.metrics = metrics;
    this.stats = stats;
    this.emailService = emailService;
    this.postsExporter = postsExporter;
    this.postEmailHandler = new PostEmailHandler({ models, emailService });
  }

  /**
   * The ids of the posts a bulk action's filter selects, of every status, as rows. The filter
   * names every status, so the posts model's default `status:published` doesn't apply.
   * @returns {Promise<{id: string}[]>}
   */
  async #findBulkPostRows(options) {
    const filter = await this.models.Post.resolveFilter({
      filter: refine(
        options.filter,
        narrow(f.in('status', ['published', 'draft', 'scheduled', 'sent'])),
      ),
      transacting: options.transacting,
    });
    return await filter.query().select('posts.id');
  }

  async #withSelectedPosts(options, run) {
    const postRows = await this.#findBulkPostRows(options);
    const selectedIds = postRows.map((post) => post.id);
    return options.transacting
      ? await run(selectedIds, options.transacting)
      : await this.models.Post.transaction((transacting) => run(selectedIds, transacting));
  }

  async #lockPosts(selectedIds, transacting) {
    const lockedRows = await this.models.Post.lockForUpdate(selectedIds, { transacting });
    return lockedRows.map((row) => row.id);
  }

  async #lockPostsWithStatus(status, selectedIds, transacting) {
    const lockedRows = await this.models.Post.lockForUpdate(selectedIds, {
      transacting,
      columns: ['id', 'status'],
    });
    return lockedRows.filter((row) => row.status === status).map((row) => row.id);
  }

  /**
   *
   * @param {Object} options - frame options
   * @returns {Promise<Object>}
   */
  async browsePosts(options) {
    const posts = await this.models.Post.findPage(options);
    return posts;
  }

  async readPost(frame) {
    const model = await this.models.Post.findOne(frame.data, frame.options);

    if (!model) {
      throw new errors.NotFoundError({
        message: tpl(messages.postNotFound),
      });
    }

    return model.toJSON(frame.options);
  }

  /**
   * @typedef {'published_updated' | 'scheduled_updated' | 'draft_updated' | 'unpublished'} EventString
   */

  /**
   *
   * @param {import('@tryghost/api-framework').Frame} frame
   * @param {object} [options]
   * @param {(event: EventString, dto: any) => Promise<void> | void} [options.eventHandler] - Called before the editPost method resolves with an event string
   * @returns
   */
  async editPost(frame, options) {
    const preflight = await this.postEmailHandler.validateBeforeSave(frame);

    const save = async (transacting) => {
      const model = await this.models.Post.edit(frame.data.posts[0], {
        ...frame.options,
        transacting,
      });
      const sendEmail = await this.postEmailHandler.createOrRetryEmail(model, {
        preflight,
        transacting,
      });
      return { model, sendEmail };
    };

    let saved;
    try {
      saved = frame.options.transacting
        ? await save(frame.options.transacting)
        : await this.models.Post.transaction(save);
    } catch (err) {
      this.recordUpdateCollision(err, frame, 'post');
      throw err;
    }
    const { model, sendEmail } = saved;

    if (sendEmail && frame.options.transacting) {
      // The caller commits later. Rolling back leaves nothing to send.
      afterCommit(
        frame.options.transacting,
        () => sendEmail().catch((err) => logging.error(err)),
        () => {},
      );
    } else {
      await sendEmail?.();
    }

    const dto = model.toJSON(frame.options);

    if (typeof options?.eventHandler === 'function') {
      await options.eventHandler(this.getChanges(model), dto);
    }

    return dto;
  }

  /**
   * @param {import('@tryghost/api-framework').Frame} frame
   */
  async editPage(frame) {
    try {
      return await this.models.Post.edit(frame.data.pages[0], frame.options);
    } catch (err) {
      this.recordUpdateCollision(err, frame, 'page');
      throw err;
    }
  }

  /**
   * Records a save refused with `UPDATE_COLLISION` as the `post-save-collision` metric. It is
   * recorded a second later, never awaited and never throws, so the refused save answers exactly
   * as it would without it.
   *
   * @param {unknown} error
   * @param {import('@tryghost/api-framework').Frame} frame
   * @param {'post'|'page'} resource
   */
  recordUpdateCollision(error, frame, resource) {
    if (!this.metrics || /** @type {{code?: unknown}} */ (error)?.code !== 'UPDATE_COLLISION') {
      return;
    }
    const refused = {
      at: Date.now(),
      id: frame.options?.id,
      context: frame.options?.context ?? {},
      details: /** @type {{errorDetails?: object}} */ (error).errorDetails ?? {},
    };
    setTimeout(() => {
      this.#recordUpdateCollision(refused, resource).catch((err) => logging.error(err));
    }, COLLISION_RECORD_DELAY_MS).unref?.();
  }

  /**
   * @param {{at: number, id: string, context: any, details: any}} refused
   * @param {'post'|'page'} resource
   */
  async #recordUpdateCollision({ at: refusedAt, id, context, details }, resource) {
    const { changedFields, clientUpdatedAt, serverUpdatedAt } = details;
    // How far the writer's copy was behind, and how long ago the save that won was made.
    const behindS = Math.round((millis(serverUpdatedAt) - millis(clientUpdatedAt)) / 1000);
    const sinceLastSaveS = Math.round((refusedAt - millis(serverUpdatedAt)) / 1000);

    this.metrics.metric('post-save-collision', {
      resource,
      actor: actorKind(context),
      ...(Array.isArray(changedFields) ? { changedFields: [...changedFields].sort() } : {}),
      leaseFlag: Boolean(this.isSet?.('editorLeaseV2')),
      ...(Number.isFinite(behindS) ? { behindS } : {}),
      ...(Number.isFinite(sinceLastSaveS)
        ? { sinceLastSaveS, sinceLastSave: sinceLastSaveBucket(sinceLastSaveS) }
        : {}),
      lastSaver: await this.#lastSaver(id, context, millis(serverUpdatedAt)),
    });
  }

  /**
   * Who made the save that won, from the first action recorded for the post at its time. Every
   * save of a post or page by a staff user or integration records one under resource type `post`,
   * once it commits; other saves, such as a scheduled publish, record none and answer `unknown`.
   * @param {string} id
   * @param {any} context
   * @param {number} savedAt
   * @returns {Promise<'same-actor'|'other-user'|'integration'|'unknown'>}
   */
  async #lastSaver(id, context, savedAt) {
    if (!Number.isFinite(savedAt)) {
      return 'unknown';
    }
    try {
      // Both times are stored to the second, so the window opens a second early.
      const row = await this.models.Base.knex('actions')
        .where({ resource_type: 'post', resource_id: id })
        .where('created_at', '>=', new Date(savedAt - 1000))
        .where('created_at', '<=', new Date(savedAt + LAST_SAVE_MATCH_MS))
        .orderBy([
          { column: 'created_at', order: 'asc' },
          { column: 'id', order: 'asc' },
        ])
        .first('actor_id', 'actor_type');
      if (!row) {
        return 'unknown';
      }
      const caller = actorOf(context);
      if (caller?.type === row.actor_type && caller.id === row.actor_id) {
        return 'same-actor';
      }
      return row.actor_type === 'integration' ? 'integration' : 'other-user';
    } catch {
      return 'unknown';
    }
  }

  /**
   * @param {any} model
   * @returns {EventString}
   */
  getChanges(model) {
    if (model.get('status') === 'published' && model.wasChanged()) {
      return 'published_updated';
    }

    if (model.get('status') === 'draft' && model.previous('status') === 'published') {
      return 'unpublished';
    }

    if (model.get('status') === 'draft' && model.previous('status') !== 'published') {
      return 'draft_updated';
    }

    if (model.get('status') === 'scheduled' && model.wasChanged()) {
      return 'scheduled_updated';
    }
  }

  #actionOptions(options) {
    return { context: options.context, actionContext: { type: options.postType ?? 'post' } };
  }

  async bulkEdit(data, options) {
    const {
      PostsBulkAddTagsEvent,
      PostsBulkUnpublishedEvent,
      PostsBulkFeaturedEvent,
      PostsBulkUnfeaturedEvent,
      PostsBulkUnscheduledEvent,
    } = require('../../../shared/events-ts');
    const actionOptions = this.#actionOptions(options);

    if (data.action === 'unpublish') {
      const updateResult = await this.#withSelectedPosts(
        { ...options, filter: refine(options.filter, narrow(f.eq('status', 'published'))) },
        async (selectedIds, transacting) =>
          this.#updatePosts(
            { status: 'draft' },
            await this.#lockPostsWithStatus('published', selectedIds, transacting),
            { ...actionOptions, actionName: 'unpublished', transacting },
          ),
      );
      DomainEvents.dispatch(PostsBulkUnpublishedEvent.create(updateResult.editIds));

      return updateResult;
    }
    if (data.action === 'unschedule') {
      const updateResult = await this.#withSelectedPosts(
        { ...options, filter: refine(options.filter, narrow(f.eq('status', 'scheduled'))) },
        async (selectedIds, transacting) =>
          this.#unschedulePosts(
            await this.#lockPostsWithStatus('scheduled', selectedIds, transacting),
            { ...actionOptions, actionName: 'unscheduled', transacting },
          ),
      );
      DomainEvents.dispatch(PostsBulkUnscheduledEvent.create(updateResult.editIds));

      return updateResult;
    }
    if (data.action === 'feature') {
      const updateResult = await this.#withSelectedPosts(
        options,
        async (selectedIds, transacting) =>
          this.#updatePosts({ featured: true }, await this.#lockPosts(selectedIds, transacting), {
            ...actionOptions,
            actionName: 'featured',
            transacting,
          }),
      );
      DomainEvents.dispatch(PostsBulkFeaturedEvent.create(updateResult.editIds));

      return updateResult;
    }
    if (data.action === 'unfeature') {
      const updateResult = await this.#withSelectedPosts(
        options,
        async (selectedIds, transacting) =>
          this.#updatePosts({ featured: false }, await this.#lockPosts(selectedIds, transacting), {
            ...actionOptions,
            actionName: 'unfeatured',
            transacting,
          }),
      );
      DomainEvents.dispatch(PostsBulkUnfeaturedEvent.create(updateResult.editIds));

      return updateResult;
    }
    if (data.action === 'access') {
      if (!['public', 'members', 'paid', 'tiers'].includes(data.meta.visibility)) {
        throw new errors.IncorrectUsageError({
          message: tpl(messages.invalidVisibility),
        });
      }
      let tiers = undefined;
      if (data.meta.visibility === 'tiers') {
        if (!Array.isArray(data.meta.tiers)) {
          throw new errors.IncorrectUsageError({
            message: tpl(messages.invalidTiers),
          });
        }
        tiers = data.meta.tiers;
      }
      return await this.#withSelectedPosts(options, async (selectedIds, transacting) =>
        this.#updatePosts(
          { visibility: data.meta.visibility, tiers },
          await this.#lockPosts(selectedIds, transacting),
          { ...actionOptions, transacting },
        ),
      );
    }
    if (data.action === 'addTag') {
      if (!Array.isArray(data.meta.tags)) {
        throw new errors.IncorrectUsageError({
          message: tpl(messages.invalidTags),
        });
      }
      // null and undefined mean the field was not supplied, anything else
      // that is not a string is a malformed value rather than an absent one
      const isMalformed = (value) =>
        value !== undefined && value !== null && typeof value !== 'string';

      for (const tag of data.meta.tags) {
        if (!tag || typeof tag !== 'object') {
          throw new errors.IncorrectUsageError({
            message: tpl(messages.invalidTags),
          });
        }
        if (!tag.id && !tag.name) {
          throw new errors.IncorrectUsageError({
            message: tpl(messages.invalidTags),
          });
        }
        if (isMalformed(tag.id) || isMalformed(tag.name)) {
          throw new errors.IncorrectUsageError({
            message: tpl(messages.invalidTags),
          });
        }
      }

      const bulkResult = await this.#bulkAddTags(
        { tags: data.meta.tags },
        { filter: options.filter, ...actionOptions },
      );
      DomainEvents.dispatch(PostsBulkAddTagsEvent.create(bulkResult.editIds));

      return bulkResult;
    }
    throw new errors.IncorrectUsageError({
      message: tpl(messages.unsupportedBulkAction),
    });
  }

  /**
   * @param {object} data
   * @param {string[]} data.tags - Array of tag ids to add to the post
   * @param {object} options
   * @param {import('../../lib/filters').Condition} options.filter
   * @param {object} options.context
   * @param {object} [options.transacting]
   * @returns {Promise<{successful: number, unsuccessful: number, editIds: string[]}>}
   */
  async #bulkAddTags(data, options) {
    // The posts are found before the transaction and locked as its first statement, so the
    // reads of their links that follow are current without being locking reads, whose gap
    // locks would deadlock two bulk tag requests for different posts
    return await this.#withSelectedPosts(options, async (selectedIds, transacting) =>
      this.#addTagsToPosts(data, await this.#lockPosts(selectedIds, transacting), {
        ...options,
        transacting,
      }),
    );
  }

  async #addTagsToPosts(data, postIds, options) {
    // The same tag can be passed more than once in a single request. Dedupe
    // before creating, otherwise a repeated name-only tag is created twice
    const seen = new Set();
    const tags = data.tags.filter((tag) => {
      const key = tag.id ? `id:${tag.id}` : `name:${tag.name.toLocaleLowerCase()}`;

      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    });

    // Create tags that don't exist
    for (const tag of tags) {
      if (tag.id) {
        continue;
      }

      // The tag may already exist. Match on the slug it generates rather
      // than the name, because the slug is unique and case insensitive on
      // every supported database. Derive it the way Tag.onSaving does, so
      // a supplied slug is looked up rather than silently ignored
      const slug = await this.models.Base.Model.generateSlug(
        this.models.Tag,
        tag.slug || tag.name,
        { skipDuplicateChecks: true },
      );
      const existingTag = await this.models.Tag.findOne(
        { slug },
        { transacting: options.transacting },
      );

      if (existingTag) {
        tag.id = existingTag.id;
        continue;
      }

      const createdTag = await this.models.Tag.add(tag, {
        transacting: options.transacting,
        context: options.context,
      });
      tag.id = createdTag.id;
    }

    const tagIds = [...new Set(tags.map((tag) => tag.id))];

    // Posts in the selection may already carry the tag, filter those pairs out
    const existingRows =
      tagIds.length && postIds.length
        ? await options
            .transacting('posts_tags')
            .whereIn('post_id', postIds)
            .select('post_id', 'tag_id', 'sort_order')
        : [];
    const existing = new Set(existingRows.map((row) => `${row.post_id}:${row.tag_id}`));

    const nextSortOrders = new Map();
    for (const row of existingRows) {
      const next = Math.max(nextSortOrders.get(row.post_id) ?? 0, row.sort_order + 1);
      nextSortOrders.set(row.post_id, next);
    }

    const postTags = [];
    for (const tagId of tagIds) {
      for (const postId of postIds) {
        if (existing.has(`${postId}:${tagId}`)) {
          continue;
        }

        const sortOrder = nextSortOrders.get(postId) ?? 0;
        nextSortOrders.set(postId, sortOrder + 1);

        postTags.push({
          id: new ObjectId().toHexString(),
          post_id: postId,
          tag_id: tagId,
          sort_order: sortOrder,
        });
      }
    }

    if (postTags.length) {
      await options.transacting('posts_tags').insert(postTags);
    }

    await this.models.Post.addActions('edited', postIds, options);

    return {
      editIds: postIds,
      successful: postIds.length,
      unsuccessful: 0,
    };
  }

  /**
   *
   * @param {Object} options
   * @returns Promise<{successful: number, unsuccessful: number, deleteIds: string[], allDraft: boolean}>
   */
  async #bulkDestroy(options) {
    if (!options.transacting) {
      return await this.models.Post.transaction(async (transacting) => {
        return await this.#bulkDestroy({
          ...options,
          transacting,
        });
      });
    }

    const postRows = await this.#findBulkPostRows(options);
    const deleteIds = postRows.map((row) => row.id);

    // The posts' relations are deleted before the posts, so lock them first.
    // Statuses come from the locked rows, as a post can be published before the lock
    const lockedRows = await this.models.Post.lockForUpdate(deleteIds, {
      transacting: options.transacting,
      columns: ['id', 'status'],
    });
    const allDraft = lockedRows.length > 0 && lockedRows.every((row) => row.status === 'draft');

    const postTablesToDelete = [
      'posts_authors',
      'posts_tags',
      'posts_meta',
      'mobiledoc_revisions',
      'post_revisions',
      'posts_products',
      'posts_segments',
    ];
    for (const table of postTablesToDelete) {
      await this.models.Post.bulkDestroy(deleteIds, table, {
        column: 'post_id',
        transacting: options.transacting,
        throwErrors: true,
      });
    }

    // The `comments.in_reply_to_id` references form chains between a post's
    // comments, which MySQL cannot resolve while cascade-deleting them
    // alongside `comments.parent_id`. Clear the references first so the
    // `comments.post_id` cascade delete can do its job
    await this.models.Post.bulkEdit(deleteIds, 'comments', {
      data: { in_reply_to_id: null },
      column: 'post_id',
      transacting: options.transacting,
      throwErrors: true,
    });

    // A sent post's email and recipients are kept, as when a single post is deleted,
    // because host email limits count sends from them
    const result = await this.models.Post.bulkDestroy(deleteIds, 'posts', {
      ...options,
      throwErrors: true,
    });

    result.deleteIds = deleteIds;
    result.allDraft = allDraft;

    return result;
  }

  async bulkDestroy(options) {
    const result = await this.#bulkDestroy({ ...options, ...this.#actionOptions(options) });
    const { PostsBulkDestroyedEvent } = require('../../../shared/events-ts');
    DomainEvents.dispatch(PostsBulkDestroyedEvent.create(result.deleteIds));

    return result;
  }

  async export(options) {
    return await this.postsExporter.export(options);
  }

  async #unschedulePosts(postIds, options) {
    const result = {
      ...(await this.models.Post.bulkEdit(postIds, 'posts', {
        ...options,
        data: { status: 'draft', published_at: null },
        throwErrors: true,
      })),
      editIds: postIds,
    };
    if (postIds.length === 0) {
      return result;
    }
    await this.models.Post.bulkEdit(postIds, 'posts_meta', {
      data: { email_only: false },
      column: 'post_id',
      transacting: options.transacting,
      throwErrors: true,
    });
    const emailed = await options
      .transacting('emails')
      .whereIn('post_id', postIds)
      .forUpdate()
      .pluck('post_id');
    const unsent = postIds.filter((id) => !emailed.includes(id));
    if (unsent.length > 0) {
      await options
        .transacting('posts')
        .whereIn('id', unsent)
        .update({ newsletter_id: null, email_recipient_filter: 'all' });
    }
    for (const postId of unsent) {
      await this.models.Post.releaseSegments(postId, options.transacting);
    }
    return result;
  }

  async #updatePosts(data, editIds, options) {
    let tiers = undefined;
    if (data.tiers) {
      tiers = data.tiers;
      delete data.tiers;
    }

    const result = await this.models.Post.bulkEdit(editIds, 'posts', {
      ...options,
      data,
      throwErrors: true,
    });

    // Update tiers
    if (tiers) {
      // First delete all
      await this.models.Post.bulkDestroy(editIds, 'posts_products', {
        column: 'post_id',
        transacting: options.transacting,
        throwErrors: true,
      });

      // Then add again
      const toInsert = [];
      for (const postId of editIds) {
        for (const [index, tier] of tiers.entries()) {
          if (typeof tier.id === 'string') {
            toInsert.push({
              id: ObjectId().toHexString(),
              post_id: postId,
              product_id: tier.id,
              sort_order: index,
            });
          }
        }
      }
      await this.models.Post.bulkAdd(toInsert, 'posts_products', {
        transacting: options.transacting,
        throwErrors: true,
      });
    }

    result.editIds = editIds;

    return result;
  }

  async getProductsFromVisibilityFilter(visibilityFilter) {
    try {
      const allProducts = await this.models.Product.findAll();
      const visibilityFilterJson = nql(visibilityFilter).toJSON();
      const productsData =
        (visibilityFilterJson.product ? [visibilityFilterJson] : visibilityFilterJson.$or) || [];
      const tiers = productsData
        .map((data) => {
          return allProducts.find((p) => {
            return p.get('slug') === data.product;
          });
        })
        .filter((p) => !!p)
        .map((d) => {
          return d.toJSON();
        });
      return tiers;
    } catch (err) {
      return Promise.reject(
        filterError(BadRequestError, {
          code: 'FILTER_VISIBILITY_INVALID',
          message: tpl(messages.invalidVisibilityFilter),
          context: err.message,
        }),
      );
    }
  }

  handleCacheInvalidation(model) {
    let cacheInvalidate;

    if (
      (model.get('status') === 'published' && model.wasChanged()) ||
      (model.get('status') === 'draft' && model.previous('status') === 'published')
    ) {
      cacheInvalidate = true;
    } else if (
      (model.get('status') === 'draft' && model.previous('status') !== 'published') ||
      (model.get('status') === 'scheduled' && model.wasChanged())
    ) {
      const baseUrl = this.urlUtils.urlJoin('/p', model.get('uuid'), '/');
      cacheInvalidate = {
        value: [
          baseUrl,
          `${baseUrl}?member_status=anonymous`,
          `${baseUrl}?member_status=free`,
          `${baseUrl}?member_status=paid`,
        ].join(', '),
      };
    } else {
      cacheInvalidate = false;
    }

    return cacheInvalidate;
  }

  async copyPost(frame) {
    const existingPost = await this.models.Post.findOne(
      {
        id: frame.options.id,
        status: 'all',
      },
      frame.options,
    );

    const newPostData = pick(existingPost.attributes, COPIED_POSTS_FIELDS);

    newPostData.title = `${existingPost.attributes.title} (Copy)`;
    newPostData.status = 'draft';
    newPostData.authors = existingPost
      .related('authors')
      .map((author) => ({ id: author.get('id') }));
    newPostData.tags = existingPost.related('tags').map((tag) => ({ id: tag.get('id') }));

    const existingPostMeta = existingPost.related('posts_meta');

    if (existingPostMeta.isNew() === false) {
      newPostData.posts_meta = pick(existingPostMeta.attributes, COPIED_POSTS_META_FIELDS);
    }

    const existingPostTiers = existingPost.related('tiers');

    if (existingPostTiers.length > 0) {
      newPostData.tiers = existingPostTiers.map((tier) => ({ id: tier.get('id') }));
    }

    return this.models.Post.add(newPostData, frame.options);
  }

  /**
   * Generates a location url for a copied post based on the original url generated by the API framework
   *
   * @param {string} url
   * @returns {string}
   */
  generateCopiedPostLocationFromUrl(url) {
    const urlParts = url.split('/');
    const pageId = urlParts[urlParts.length - 2];

    return urlParts.slice(0, -4).concat(pageId).concat('').join('/');
  }
}

module.exports = PostsService;
module.exports.COPIED_POSTS_FIELDS = COPIED_POSTS_FIELDS;
module.exports.COPIED_POSTS_META_FIELDS = COPIED_POSTS_META_FIELDS;
