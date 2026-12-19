const { DateTime } = require('luxon');
const path = require('path');
const dbBackup = require('../../data/db/backup');
const exporter = require('../../data/exporter');
const importer = require('../../data/importer');
const mediaInliner = require('../../services/media-inliner').default;
const errors = require('@tryghost/errors');
const { promisePool } = require('#support/async');
const models = require('../../models');
const settingsCache = require('../../../shared/settings-cache');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'db',

  backupContent: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    options: ['include', 'filename'],
    validation: {
      options: {
        include: {
          // A table an export holds anyway is accepted too, as it once had to be asked for.
          values: [...exporter.BACKUP_TABLES, ...exporter.TABLES_ALLOWLIST],
        },
      },
    },
    query(frame) {
      const filename = frame.options.filename;
      if (filename && path.basename(filename) !== filename) {
        throw new errors.ValidationError({
          message: 'Export filename must not contain path separators',
        });
      }

      // NOTE: we need to have `include` property available as backupDatabase uses it internally
      Object.assign(frame.options, { include: frame.options.withRelated });

      return dbBackup.backup(frame.options);
    },
  },

  exportContent: {
    options: ['include', 'filename'],
    validation: {
      options: {
        include: {
          // A table an export holds anyway is accepted too, as it once had to be asked for.
          values: [...exporter.BACKUP_TABLES, ...exporter.TABLES_ALLOWLIST],
        },
      },
    },
    headers: {
      disposition: {
        type: 'file',
        value: () => exporter.fileName(),
      },
      cacheInvalidate: false,
    },
    permissions: true,
    // oxlint-disable-next-line ghost/ghost-custom/max-api-complexity
    async query(frame) {
      if (frame.options.filename) {
        const backup = await dbBackup.readBackup(frame.options.filename);

        if (!backup) {
          throw new errors.NotFoundError();
        }

        return backup;
      }

      try {
        return exporter.doExport({ include: frame.options.withRelated });
      } catch (err) {
        throw new errors.InternalServerError({ err });
      }
    },
  },

  importContent: {
    statusCode(result) {
      if (result && (result.db || result.problems)) {
        return 200;
      } else {
        return 202;
      }
    },
    headers: {
      cacheInvalidate: true,
    },
    permissions: true,
    async query(frame) {
      const siteTimezone = settingsCache.get('timezone');
      const now = DateTime.now().setLocale('en-US');
      const siteNow = now.setZone(siteTimezone);
      // An unrecognised zone leaves the time in the default zone (UTC) rather than invalid
      const importTag = `#Import ${(siteNow.isValid ? siteNow : now).toFormat('yyyy-MM-dd HH:mm')}`;

      let email;
      if (frame.user) {
        email = frame.user.get('email');
      } else {
        email = (await models.User.getOwnerUser()).get('email');
      }

      return importer.getInstance().importFromFile(frame.file, {
        user: {
          email,
        },
        importTag,
      });
    },
  },

  inlineMedia: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      method: 'import_content',
    },
    validation: {
      options: {
        include: {
          values: ['domains'],
        },
      },
    },
    async query(frame) {
      await mediaInliner.service.startInlining(frame.data.domains);

      return {
        status: 'success',
      };
    },
  },

  deleteAllContent: {
    headers: {
      cacheInvalidate: true,
    },
    statusCode: 204,
    permissions: true,
    async query() {
      await dbBackup.backup();

      /**
       * @NOTE:
       * We fetch all posts with `columns:id` to increase the speed of this endpoint.
       * And if you trigger `post.destroy(..)`, this will trigger bookshelf and model events.
       * But we only have to `id` available in the model. This won't work, because:
       *   - model layer can't trigger event e.g. `post.page` to trigger `post|page.unpublished`.
       *   - `onDestroyed` or `onDestroying` can contain custom logic
       */
      await models.Base.transaction(async (transacting) => {
        const queryOpts = {
          columns: 'id',
          context: { internal: true },
          destroyAll: true,
          transacting,
        };

        try {
          const allPosts = await models.Post.findAll(queryOpts);

          await promisePool(
            allPosts.map((post) => () => {
              return models.Post.destroy(Object.assign({ id: post.id }, queryOpts));
            }),
            100,
          );

          const allTags = await models.Tag.findAll(queryOpts);

          await promisePool(
            allTags.map((tag) => () => {
              return models.Tag.destroy(Object.assign({ id: tag.id }, queryOpts));
            }),
            100,
          );
        } catch (err) {
          throw new errors.InternalServerError({
            err,
          });
        }
      });
    },
  },
};

module.exports = controller;
