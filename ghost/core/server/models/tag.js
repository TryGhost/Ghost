const ghostBookshelf = require('./base');
const { countsPublishedPostsOnly } = require('../auth/policy/post-counts');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const urlUtils = require('../../shared/url-utils').default;
const { noPermission } = require('../auth/policy/authorize');
const { tagWriteRefusal } = require('../auth/policy/tag-writes');
const { tagCodeInjection } = require('./scoped-writes');

const messages = {
  tagNotFound: 'Tag not found.',
};

const Tag = ghostBookshelf.Model.extend(
  {
    tableName: 'tags',

    actionsCollectCRUD: true,
    actionsResourceType: 'tag',

    defaults: function defaults() {
      return {
        visibility: 'public',
      };
    },

    formatOnWrite(attrs) {
      const urlTransformMap = {
        feature_image: 'toTransformReady',
        og_image: 'toTransformReady',
        twitter_image: 'toTransformReady',
        codeinjection_head: 'htmlToTransformReady',
        codeinjection_foot: 'htmlToTransformReady',
        canonical_url: {
          method: 'toTransformReady',
          options: {
            ignoreProtocol: false,
          },
        },
      };

      Object.entries(urlTransformMap).forEach(([attr, transform]) => {
        let method = transform;
        let transformOptions = {};

        if (typeof transform === 'object') {
          method = transform.method;
          transformOptions = transform.options || {};
        }

        if (attrs[attr]) {
          attrs[attr] = urlUtils[method](attrs[attr], transformOptions);
        }
      });

      return attrs;
    },

    parse() {
      const attrs = ghostBookshelf.Model.prototype.parse.apply(this, arguments);

      // transform URLs from __GHOST_URL__ to absolute
      [
        'feature_image',
        'og_image',
        'twitter_image',
        'codeinjection_head',
        'codeinjection_foot',
        'canonical_url',
      ].forEach((attr) => {
        if (attrs[attr]) {
          attrs[attr] = urlUtils.transformReadyToAbsolute(attrs[attr]);
        }
      });

      return attrs;
    },

    emitChange: function emitChange(event, options) {
      const eventToTrigger = 'tag' + '.' + event;
      ghostBookshelf.Model.prototype.emitChange.bind(this)(this, eventToTrigger, options);
    },

    onCreated: function onCreated(model, options) {
      const result = ghostBookshelf.Model.prototype.onCreated.apply(this, arguments);

      model.emitChange('added', options);

      return result;
    },

    onUpdated: function onUpdated(model, options) {
      const result = ghostBookshelf.Model.prototype.onUpdated.apply(this, arguments);

      model.emitChange('edited', options);

      return result;
    },

    onDestroyed: function onDestroyed(model, options) {
      const result = ghostBookshelf.Model.prototype.onDestroyed.apply(this, arguments);

      model.emitChange('deleted', options);

      return result;
    },

    onSaving: function onSaving(newTag, attr, options) {
      const self = this;

      ghostBookshelf.Model.prototype.onSaving.apply(this, arguments);

      // Support tag creation with `posts: [{..., tags: [{slug: 'new'}]}]`
      // In that situation we have a slug but no name so validation will fail
      // unless we set one automatically. Re-using slug for name matches our
      // opposite name->slug behavior.
      if (!newTag.get('name') && newTag.get('slug')) {
        this.set('name', newTag.get('slug'));
      }

      // name: #later slug: hash-later
      if (/^#/.test(newTag.get('name'))) {
        this.set('visibility', 'internal');
      }

      if (this.hasChanged('slug') || (!this.get('slug') && this.get('name'))) {
        // Pass the new slug through the generator to strip illegal characters, detect duplicates
        return ghostBookshelf.Model.generateSlug(Tag, this.get('slug') || this.get('name'), {
          transacting: options.transacting,
        }).then(function then(slug) {
          self.set({ slug });
        });
      }
    },

    posts: function posts() {
      return this.belongsToMany('Post');
    },

    toJSON: function toJSON(unfilteredOptions) {
      const attrs = ghostBookshelf.Model.prototype.toJSON.call(this, unfilteredOptions);

      // @NOTE: this serialization should be moved into api layer, it's not being moved as it's not used
      attrs.parent = attrs.parent || attrs.parent_id;
      delete attrs.parent_id;

      return attrs;
    },

    defaultColumnsToFetch() {
      return ['id'];
    },
  },
  {
    async permissible(
      tagModelOrId,
      action,
      context,
      unsafeAttrs,
      loadedPermissions,
      hasUserPermission,
      hasApiKeyPermission,
    ) {
      if (!hasUserPermission || !hasApiKeyPermission) {
        throw noPermission();
      }
      if (action === 'add' || action === 'edit') {
        const id = typeof tagModelOrId === 'object' ? tagModelOrId?.id : tagModelOrId;
        const refusal = await tagWriteRefusal(context.principal, unsafeAttrs, () =>
          tagCodeInjection(action === 'edit' ? id : undefined),
        );
        if (refusal) {
          throw refusal;
        }
      }
    },

    orderDefaultOptions: function orderDefaultOptions() {
      return {};
    },

    permittedOptions: function permittedOptions(methodName) {
      let options = ghostBookshelf.Model.permittedOptions.call(this, methodName);

      // allowlists for the `options` hash argument on methods, by method name.
      // these are the only options that can be passed to Bookshelf / Knex.
      const validOptions = {
        findAll: ['columns'],
        findOne: ['columns', 'visibility'],
        destroy: ['destroyAll'],
      };

      if (validOptions[methodName]) {
        options = options.concat(validOptions[methodName]);
      }

      return options;
    },

    countRelations() {
      return {
        posts(modelOrCollection, options) {
          modelOrCollection.query('columns', 'tags.*', (qb) => {
            qb.countDistinct('posts.id')
              .from('posts')
              .leftOuterJoin('posts_tags', 'posts.id', 'posts_tags.post_id')
              .whereRaw('posts_tags.tag_id = tags.id')
              .as('count__posts');

            const { context } = options;
            if (context && (context.public || countsPublishedPostsOnly(context.principal))) {
              // @TODO use the filter behavior for posts
              qb.andWhere('posts.type', '=', 'post');
              qb.andWhere('posts.status', '=', 'published');
            }
          });
        },
      };
    },

    destroy: function destroy(unfilteredOptions) {
      const options = this.filterOptions(unfilteredOptions, 'destroy', {
        extraAllowedProperties: ['id'],
      });
      options.withRelated = ['posts'];

      const destroyTag = async (transacting) => {
        // Detaching changes the relations of the posts, so lock them as an edit would
        await ghostBookshelf
          .model('Post')
          .lockLinkedForUpdate('posts_tags', 'post_id', { tag_id: options.id }, { transacting });

        const tag = await this.forge({ id: options.id }).fetch({ ...options, transacting });
        if (!tag) {
          throw new errors.NotFoundError({
            message: tpl(messages.tagNotFound),
          });
        }

        await tag.related('posts').detach(null, { ...options, transacting });
        return tag.destroy({ ...options, transacting });
      };

      return options.transacting
        ? destroyTag(options.transacting)
        : this.transactionLockingLinked(destroyTag);
    },
  },
);

const Tags = ghostBookshelf.Collection.extend({
  model: Tag,
});

Tag.protectedSlugs = ['new'];

module.exports = {
  Tag: ghostBookshelf.model('Tag', Tag),
  Tags: ghostBookshelf.collection('Tags', Tags),
};
