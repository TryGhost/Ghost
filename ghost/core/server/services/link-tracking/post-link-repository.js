const FullPostLink = require('./full-post-link');
const pick = require('lodash/pick');

/**
 * @typedef {import('bson-objectid').default} ObjectID
 * @typedef {import('./post-link')} PostLink
 */

module.exports = class PostLinkRepository {
  /** @type {Object} */
  #LinkRedirect;
  /** @type {{fromModel: (model: object) => object}} */
  #linkRedirectService;

  /**
   * @param {object} deps
   * @param {object} deps.LinkRedirect Bookshelf Model
   * @param {{fromModel: (model: object) => object}} deps.linkRedirectService converts redirect rows to link redirects
   */
  constructor(deps) {
    this.#LinkRedirect = deps.LinkRedirect;
    this.#linkRedirectService = deps.linkRedirectService;
  }

  /**
   *
   * @param {*} options
   * @returns {Promise<InstanceType<FullPostLink>[]>}
   */
  async getAll(options) {
    // Create a collection with the filter from the options applied, or every link without one
    const filter = await this.#LinkRedirect.resolveFilter({ filter: options.filter });
    const itemCollection = filter.collection();

    // Apply ordering
    itemCollection.query((qb) => {
      qb.orderByRaw('`count__clicks` DESC, `to` DESC');
    });

    // Fetch the collection with the applied query modifications
    const collection = await itemCollection.fetchAll({ withRelated: ['count.clicks'] });

    const result = [];

    for (const model of collection.models) {
      const link = this.#linkRedirectService.fromModel(model);

      result.push(
        new FullPostLink({
          post_id: model.get('post_id'),
          link,
          count: {
            clicks: model.get('count__clicks'),
          },
        }),
      );
    }

    return result;
  }

  async updateLinks(linkIds, updateData, options) {
    const bulkUpdateOptions = pick(options, ['transacting']);

    const bulkActionResult = await this.#LinkRedirect.bulkEdit(linkIds, 'redirects', {
      ...bulkUpdateOptions,
      data: updateData,
    });

    return {
      bulk: {
        action: 'updateLink',
        meta: {
          stats: {
            successful: bulkActionResult.successful,
            unsuccessful: bulkActionResult.unsuccessful,
          },
          errors: bulkActionResult.errors,
          unsuccessfulData: bulkActionResult.unsuccessfulData,
        },
      },
    };
  }

  /**
   * @param {PostLink} postLink
   * @returns {Promise<void>}
   */
  async save(postLink) {
    await this.#LinkRedirect.edit(
      {
        post_id: postLink.post_id.toHexString(),
      },
      {
        id: postLink.link_id.toHexString(),
        importing: true, // skip setting updated_at when linking a post to a link
      },
    );
  }
};
