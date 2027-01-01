const _ = require('lodash');
const debug = require('@tryghost/debug')('api:endpoints:utils:serializers:input:pages');
const { ValidationError } = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const url = require('./utils/url');
const slugFilterOrder = require('./utils/slug-filter-order');
const { forceGatingHtmlColumn, forceGatingTiersRelation } = require('./utils/gating');
const localUtils = require('../../index');
const postsMetaSchema = require('../../../../../data/schema').tables.posts_meta;
const postsSchema = require('../../../../../data/schema').tables.posts;
const clean = require('./utils/clean');
const lexical = require('../../../../../lib/lexical');
const labs = require('../../../../../../shared/labs');
const { pages } = require('../output/schemas/api-contracts/admin');
const { rejectPagesContentApiRestrictedOrderFields } = require('../../api-filter-utils');

const messages = {
  failedHtmlToLexical: 'Failed to convert HTML to Lexical',
};

function removeSourceFormats(frame) {
  // Under contentApiMemberReads, asking for Lexical gets the Lexical gated for
  // this reader (output gating), never the stored document
  frame.gatedLexicalRequested =
    labs.isSet('contentApiMemberReads') && !!frame.options.formats?.includes('lexical');

  if (frame.options.formats?.includes('mobiledoc') || frame.options.formats?.includes('lexical')) {
    frame.options.formats = frame.options.formats.filter((format) => {
      return !['mobiledoc', 'lexical'].includes(format);
    });
  }
}

/**
 * Selects all allowed columns for the given frame.
 *
 * This removes the lexical and mobiledoc columns from the query. This is a performance improvement as we never intend
 *  to expose those columns in the content API and they are very large datasets to be passing around and de/serializing.
 *
 * NOTE: This is only intended for the Content API. We need these fields within Admin API responses.
 *
 * @param {Object} frame - The frame object.
 */
function selectAllAllowedColumns(frame) {
  if (!frame.options.columns && !frame.options.selectRaw) {
    // Keys starting with @@, like @@INDEXES@@, describe the table rather than a column
    frame.options.selectRaw = Object.keys(postsSchema)
      .filter((column) => !column.startsWith('@@') && !['lexical', 'mobiledoc'].includes(column))
      .join(',');
  } else if (frame.options.columns) {
    frame.options.columns = frame.options.columns.filter((column) => {
      return !['mobiledoc', 'lexical'].includes(column);
    });
  } else if (frame.options.selectRaw) {
    frame.options.selectRaw = frame.options.selectRaw
      .split(',')
      .map((column) => {
        return column.trim();
      })
      .filter((column) => {
        return !['mobiledoc', 'lexical'].includes(column);
      })
      .join(',');
  }
}

function defaultRelations(frame) {
  // Defaults for the admin API. Applied before the URL force-load so a
  // forced relation can never preempt the full admin default list.
  if (!frame.options.withRelated && !frame.options.columns) {
    frame.options.withRelated = [...pages.DEFAULT_INCLUDES];
  }

  url.forceUrlRelations(frame, 'pages');
}

function setDefaultOrder(frame) {
  if (!frame.options.order && frame.options.filter) {
    frame.options.autoOrder = slugFilterOrder('posts', frame.options.filter);
  }

  if (!frame.options.order && !frame.options.autoOrder) {
    frame.options.order = 'title asc';
  }
}

function forceVisibilityColumn(frame) {
  if (frame.options.columns && !frame.options.columns.includes('visibility')) {
    frame.options.columns.push('visibility');
  }
}

function defaultFormat(frame) {
  if (frame.options.formats) {
    return;
  }

  frame.options.formats = 'mobiledoc,lexical';
}

function handlePostsMeta(frame) {
  const metaAttrs = Object.keys(_.omit(postsMetaSchema, ['id', 'post_id']));
  const meta = _.pick(frame.data.pages[0], metaAttrs);
  frame.data.pages[0].posts_meta = meta;
}

module.exports = {
  browse(apiConfig, frame) {
    debug('browse');

    if (localUtils.isContentAPI(frame)) {
      // CASE: the content api endpoint for posts should not return mobiledoc or lexical
      removeSourceFormats(frame); // remove from the format field
      selectAllAllowedColumns(frame); // remove from any specified column or selectRaw options

      frame.options.order = rejectPagesContentApiRestrictedOrderFields(frame.options.order);
      setDefaultOrder(frame);
      forceVisibilityColumn(frame);
      forceGatingHtmlColumn(frame);
      url.forceUrlRelations(frame, 'pages');
      forceGatingTiersRelation(frame);
    }

    if (!localUtils.isContentAPI(frame)) {
      defaultFormat(frame);
      defaultRelations(frame);
    }
  },

  read(apiConfig, frame) {
    debug('read');

    if (localUtils.isContentAPI(frame)) {
      removeSourceFormats(frame);
      setDefaultOrder(frame);
      forceVisibilityColumn(frame);
      forceGatingHtmlColumn(frame);
      url.forceUrlRelations(frame, 'pages');
      forceGatingTiersRelation(frame);
    }

    if (!localUtils.isContentAPI(frame)) {
      defaultFormat(frame);
      defaultRelations(frame);
    }
  },

  add(apiConfig, frame, options = { add: true }) {
    debug('add');

    if (frame.options?.source) {
      const html = frame.data.pages[0].html;

      if (frame.options.source === 'html' && !_.isEmpty(html)) {
        if (process.env.CI) {
          console.time('htmlToLexicalConverter (page)'); // eslint-disable-line no-console
        }

        try {
          frame.data.pages[0].lexical = JSON.stringify(lexical.htmlToLexicalConverter(html));
        } catch (err) {
          throw new ValidationError({
            message: tpl(messages.failedHtmlToLexical),
            err,
          });
        }

        if (process.env.CI) {
          console.timeEnd('htmlToLexicalConverter (page)'); // eslint-disable-line no-console
        }
      }
    }

    frame.data.pages[0] = url.forPost({ ...frame.data.pages[0] }, frame.options);

    // @NOTE: force storing page
    if (options.add) {
      frame.data.pages[0].type = 'page';
    }

    // CASE: Transform short to long format
    if (frame.data.pages[0].authors) {
      frame.data.pages[0].authors.forEach((author, index) => {
        if (typeof author === 'string') {
          frame.data.pages[0].authors[index] = {
            email: author,
          };
        }
      });
    }

    if (frame.data.pages[0].tags) {
      frame.data.pages[0].tags.forEach((tag, index) => {
        if (typeof tag === 'string') {
          frame.data.pages[0].tags[index] = {
            name: tag,
          };
        } else {
          frame.data.pages[0].tags[index] = clean.pagesTag(tag);
        }
      });
    }

    handlePostsMeta(frame);
    defaultFormat(frame);
    defaultRelations(frame);
  },

  edit(apiConfig, frame) {
    debug('edit');
    this.add(apiConfig, frame, { add: false });
  },

  destroy(apiConfig, frame) {
    debug('destroy');

    frame.options.destroyBy = {
      id: frame.options.id,
      type: 'page',
    };

    defaultFormat(frame);
    defaultRelations(frame);
  },

  copy(apiConfig, frame) {
    debug('copy');

    defaultFormat(frame);
    defaultRelations(frame);
  },
};
