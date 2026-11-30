const DomainEvents = require('@tryghost/domain-events');
const logging = require('@tryghost/logging');
const { afterCommit } = require('../lib/after-commit');
const ghostBookshelf = require('./base');
const crypto = require('crypto');
const _ = require('lodash');
const { mapKeyValues } = require('@tryghost/mongo-utils');
const {
  callerTransformerStep,
  keyWithConditionStep,
  renameStep,
  transformerStep,
} = require('../lib/filters');
const { resolveFilterWithSteps } = require('./base/plugins/filtered-collection');
const { memberAvatarImage } = require('../services/members/member-avatar');
const { MemberCommentingCodec } = require('../services/members/commenting');
const { LabelAddedToMembersEvent } = require('../../shared/events/label-added-to-members-event');
const { METAFIELDS_RELATION } = require('../services/members-metafields/members-resource');
const {
  createMetafieldsFilterTransformer,
} = require('../services/members-metafields/metafields/filter');
const { segmentStep, readSegmentsWith } = require('./member-segments');

// `subscribed` isn't a column. `subscribed:true` selects members subscribed to an active
// newsletter, and `subscribed:false` selects members subscribed to none.
const mapSubscribedToNewsletterStatus = mapKeyValues({
  key: {
    from: 'subscribed',
    to: 'newsletters.status',
  },
  values: [
    {
      from: true,
      to: 'active',
    },
    {
      from: false,
      to: { $ne: 'active' },
    },
  ],
});

// `opened_emails.post_id` names the post of an email a member opened: the email's post, on a
// recipient row that was opened. mongo-knex can't compare a joined column with null, so the
// condition is written as `opened_at:>=0`, which selects the same rows as `opened_at:-null`.
const openedEmailsPost = keyWithConditionStep({
  key: 'opened_emails.post_id',
  replacement: 'emails.post_id',
  condition: 'email_recipients.opened_at:>=0',
});

// Members filter keys that stand for a relation's column or an aggregate, as filterRelations()
// names them.
const relationKeys = renameStep({
  label: 'labels.slug',
  labels: 'labels.slug',
  product: 'products.slug',
  products: 'products.slug',
  tier: 'products.slug',
  tiers: 'products.slug',
  tier_id: 'products.id',
  newsletters: 'newsletters.slug',
  signup: 'signups.attribution_id',
  conversion: 'conversions.attribution_id',
  offer_redemptions: 'offer_redemptions.offer_id',
  'count.active_stripe_customers': 'active_stripe_customers_count',
  'count.active_stripe_subscriptions': 'active_stripe_subscriptions_count',
});

const DEEP_OFFSET_THRESHOLD = 1000;

// The rewrite only applies to the plain single-table browse query. Joins,
// group by, unions etc. at the top level of the statement mean some other
// query shape — but the same keywords inside parens (NQL filters and search
// compile to `where members.id in (select ... join ...)`) are fine, so only
// depth-0 SQL is inspected. Bindings are `?` placeholders, so no user data
// appears in the inspected string.
function sqlOutsideParens(sql) {
  let depth = 0;
  let result = '';

  for (const char of sql) {
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (depth === 0) {
      result += char;
    }
  }

  return result;
}

// Deferred join for deep OFFSET pagination: plain LIMIT/OFFSET does a full
// row lookup for every discarded OFFSET row, so deep browse pages took ~10s
// on large sites. Instead, run LIMIT/OFFSET over a subquery selecting only
// the primary key (covered by the (created_at, id) index), then join back to
// fetch full rows for just the final page.
//
// The query is inspected via its compiled SQL (`qb.toSQL()`, public knex API)
// rather than knex's internal builder state. The prefix/suffix anchors below
// mean anything unexpected — custom selects, a lock clause, missing
// limit/offset — safely skips the rewrite.
function applyDeferredJoinForDeepOffset(qb) {
  const { sql, bindings } = qb.toSQL();

  // The plain browse query compiles to
  // `select * from `members` [where ...] order by ... limit ? offset ?`;
  // knex passes limit and offset as the last two bindings
  if (!sql.startsWith('select * from `members`') || !sql.endsWith('limit ? offset ?')) {
    return;
  }

  const offset = bindings[bindings.length - 1];

  if (!Number.isInteger(offset) || offset < DEEP_OFFSET_THRESHOLD) {
    return;
  }

  const topLevelSql = sqlOutsideParens(sql);
  if (
    [' join ', ' group by ', ' having ', ' union '].some((keyword) => topLevelSql.includes(keyword))
  ) {
    return;
  }

  // Aliased so the default raw browse order (`created_at DESC, id DESC`)
  // stays unambiguous in the outer query
  const idSubquery = qb.clone().select('members.id as deep_page_id');

  qb.clear('where')
    .clear('limit')
    .clear('offset')
    .innerJoin(idSubquery.as('deep_page'), 'members.id', 'deep_page.deep_page_id');
}

const FREE_SUBSCRIBER_FILTER = '(subscribed:true+email_disabled:0)+status:free';
const FREE_SUBSCRIBER_SQL =
  'select * from `members` where ((`members`.`email_disabled` = ? and `members`.`id` in (' +
  'select `members_newsletters`.`member_id` from `members_newsletters` ' +
  'inner join `newsletters` on `newsletters`.`id` = `members_newsletters`.`newsletter_id` ' +
  'where `newsletters`.`status` = ?)) and `members`.`status` = ?)';

function isFreeSubscriberQuery(query) {
  const { sql, bindings } = query.toSQL();
  return (
    sql === FREE_SUBSCRIBER_SQL &&
    bindings[0] === 0 &&
    bindings[1] === 'active' &&
    bindings[2] === 'free'
  );
}

const Member = ghostBookshelf.Model.extend(
  {
    tableName: 'members',

    actionsCollectCRUD: true,
    actionsResourceType: 'member',
    actionsExtraContext: ['commenting'],

    defaults() {
      return {
        status: 'free',
        uuid: crypto.randomUUID(),
        transient_id: crypto.randomUUID(),
        email_count: 0,
        email_opened_count: 0,
        enable_comment_notifications: true,
      };
    },

    /**
     * Transform data coming from the database.
     * Parses the `commenting` JSON string into a MemberCommenting domain object
     * and computes the `can_comment` boolean.
     */
    parse(attrs) {
      attrs = ghostBookshelf.Model.prototype.parse.call(this, attrs);

      if (attrs.commenting !== undefined) {
        const commenting = MemberCommentingCodec.parse(attrs.commenting);
        attrs.commenting = commenting;
        attrs.can_comment = commenting.canComment;
      }

      return attrs;
    },

    /**
     * Transform data going to the database.
     * Converts the MemberCommenting domain object back to a JSON string
     * and removes the computed `can_comment` field.
     */
    format(attrs) {
      // Remove computed field - it should not be persisted
      delete attrs.can_comment;

      // Convert MemberCommenting domain object to JSON string for storage
      if (attrs.commenting) {
        attrs.commenting = MemberCommentingCodec.format(attrs.commenting);
      }

      return ghostBookshelf.Model.prototype.format.call(this, attrs);
    },

    filterRelations() {
      return {
        metafields: METAFIELDS_RELATION,
        labels: {
          tableName: 'labels',
          type: 'manyToMany',
          joinTable: 'members_labels',
          joinFrom: 'member_id',
          joinTo: 'label_id',
        },
        products: {
          tableName: 'products',
          type: 'manyToMany',
          joinTable: 'members_products',
          joinFrom: 'member_id',
          joinTo: 'product_id',
        },
        newsletters: {
          tableName: 'newsletters',
          type: 'manyToMany',
          joinTable: 'members_newsletters',
          joinFrom: 'member_id',
          joinTo: 'newsletter_id',
        },
        subscriptions: {
          tableName: 'members_stripe_customers_subscriptions',
          tableNameAs: 'subscriptions',
          type: 'manyToMany',
          joinTable: 'members_current_subscription',
          joinFrom: 'member_id',
          joinTo: 'subscription_id',
          joinToForeign: 'id',
        },
        signups: {
          tableName: 'members_created_events',
          tableNameAs: 'signups',
          type: 'oneToOne',
          joinFrom: 'member_id',
        },
        conversions: {
          tableName: 'members_subscription_created_events',
          tableNameAs: 'conversions',
          type: 'oneToOne',
          joinFrom: 'member_id',
        },
        clicked_links: {
          tableName: 'redirects',
          tableNameAs: 'clicked_links',
          type: 'manyToMany',
          joinTable: 'members_click_events',
          joinFrom: 'member_id',
          joinTo: 'redirect_id',
        },
        emails: {
          tableName: 'emails',
          tableNameAs: 'emails',
          type: 'manyToMany',
          joinTable: 'email_recipients',
          joinFrom: 'member_id',
          joinTo: 'email_id',
        },
        feedback: {
          tableName: 'members_feedback',
          tableNameAs: 'feedback',
          type: 'oneToOne',
          joinFrom: 'member_id',
        },
        offer_redemptions: {
          tableName: 'offer_redemptions',
          type: 'oneToOne',
          joinFrom: 'member_id',
        },
        active_stripe_subscriptions_count: {
          type: 'aggregate',
          aggregate: {
            fn: 'countDistinct',
            column: 'members_stripe_customers_subscriptions.subscription_id',
          },
          tableName: 'members_stripe_customers',
          joinFrom: 'member_id',
          joins: [
            {
              tableName: 'members_stripe_customers_subscriptions',
              from: 'customer_id',
              to: 'customer_id',
            },
          ],
          wheres: {
            'members_stripe_customers_subscriptions.status': 'active',
            'members_stripe_customers_subscriptions.cancel_at_period_end': false,
          },
        },
        active_stripe_customers_count: {
          type: 'aggregate',
          aggregate: {
            fn: 'countDistinct',
            column: 'members_stripe_customers_subscriptions.customer_id',
          },
          tableName: 'members_stripe_customers',
          joinFrom: 'member_id',
          joins: [
            {
              tableName: 'members_stripe_customers_subscriptions',
              from: 'customer_id',
              to: 'customer_id',
            },
          ],
          wheres: {
            'members_stripe_customers_subscriptions.status': 'active',
            'members_stripe_customers_subscriptions.cancel_at_period_end': false,
          },
        },
      };
    },

    relationships: ['products', 'labels', 'stripeCustomers', 'email_recipients', 'newsletters'],

    // do not delete email_recipients records when a member is destroyed. Recipient
    // records are used for analytics and historical records
    relationshipConfig: {
      products: {
        editable: true,
      },
      labels: {
        editable: true,
      },
      email_recipients: {
        destroyRelated: false,
      },
    },

    relationshipBelongsTo: {
      products: 'products',
      newsletters: 'newsletters',
      labels: 'labels',
      stripeCustomers: 'members_stripe_customers',
      email_recipients: 'email_recipients',
      offers: 'offers',
    },

    productEvents() {
      return this.hasMany('MemberProductEvent', 'member_id', 'id').query(
        'orderBy',
        'created_at',
        'DESC',
      );
    },

    products() {
      return this.belongsToMany('Product', 'members_products', 'member_id', 'product_id')
        .withPivot('sort_order', 'expiry_at')
        .query('orderBy', 'sort_order', 'ASC')
        .query((qb) => {
          // avoids bookshelf adding a `DISTINCT` to the query
          // we know the result set will already be unique and DISTINCT hurts query performance
          qb.columns('products.*', 'expiry_at');
        });
    },

    newsletters() {
      return this.belongsToMany('Newsletter', 'members_newsletters', 'member_id', 'newsletter_id')
        .query('orderBy', 'newsletters.sort_order', 'ASC')
        .query((qb) => {
          // avoids bookshelf adding a `DISTINCT` to the query
          // we know the result set will already be unique and DISTINCT hurts query performance
          qb.columns('newsletters.*');
        });
    },

    offerRedemptions() {
      return this.hasMany('OfferRedemption', 'member_id', 'id').query(
        'orderBy',
        'created_at',
        'DESC',
      );
    },

    labels: function labels() {
      return this.belongsToMany('Label', 'members_labels', 'member_id', 'label_id')
        .withPivot('sort_order')
        .query('orderBy', 'sort_order', 'ASC')
        .query((qb) => {
          // avoids bookshelf adding a `DISTINCT` to the query
          // we know the result set will already be unique and DISTINCT hurts query performance
          qb.columns('labels.*');
        });
    },

    stripeCustomers() {
      return this.hasMany('MemberStripeCustomer', 'member_id', 'id');
    },

    stripeSubscriptions() {
      // Bookshelf belongsToMany positional args:
      //   1: target model — StripeCustomerSubscription
      //   2: join table   — members_stripe_customers (one row per customer)
      //   3: foreignKey   — joinTable.member_id refs the parent (members)
      //   4: otherKey     — joinTable.customer_id is what target rows match against
      //   5: parentKey    — column on `members` matched by foreignKey (members.id)
      //   6: targetKey    — column on `members_stripe_customers_subscriptions` matched by otherKey (mscs.customer_id)
      return this.belongsToMany(
        'StripeCustomerSubscription',
        'members_stripe_customers',
        'member_id',
        'customer_id',
        'id',
        'customer_id',
      );
    },

    currentSubscription() {
      // Bookshelf belongsToMany positional args:
      //   1: target model — StripeCustomerSubscription
      //   2: join table   — members_current_subscription (1:1 lookup)
      //   3: foreignKey   — joinTable.member_id refs the parent (members)
      //   4: otherKey     — joinTable.subscription_id refs the target sub
      //   5: parentKey    — column on `members` matched by foreignKey (members.id)
      //   6: targetKey    — column on `members_stripe_customers_subscriptions` matched by otherKey (mscs.id)
      return this.belongsToMany(
        'StripeCustomerSubscription',
        'members_current_subscription',
        'member_id',
        'subscription_id',
        'id',
        'id',
      );
    },

    email_recipients() {
      return this.hasMany('EmailRecipient', 'member_id', 'id');
    },

    async updateTierExpiry(products = [], options = {}) {
      for (const product of products) {
        if (product?.id) {
          const expiry = product.expiry_at ? new Date(product.expiry_at) : null;
          const queryOptions = _.extend({}, options, {
            query: { where: { product_id: product.id } },
          });
          await this.products().updatePivot({ expiry_at: expiry }, queryOptions);
        }
      }
    },

    serialize(options) {
      const defaultSerializedObject = ghostBookshelf.Model.prototype.serialize.call(this, options);

      if (defaultSerializedObject.stripeSubscriptions) {
        defaultSerializedObject.subscriptions = defaultSerializedObject.stripeSubscriptions;
        delete defaultSerializedObject.stripeSubscriptions;
      }

      // `currentSubscription` is conceptually 1:1 (members_current_subscription
      // has member_id as its primary key) but bookshelf has no through-table
      // 1:1 relation type — `belongsToMany` always returns a Collection.
      // Flatten to a single object (or null) for the wire shape.
      if (defaultSerializedObject.currentSubscription !== undefined) {
        defaultSerializedObject.current_subscription = Array.isArray(
          defaultSerializedObject.currentSubscription,
        )
          ? defaultSerializedObject.currentSubscription[0] || null
          : defaultSerializedObject.currentSubscription;
        delete defaultSerializedObject.currentSubscription;
      }

      return defaultSerializedObject;
    },

    emitChange: function emitChange(event, options) {
      const eventToTrigger = 'member' + '.' + event;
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

    // Fires with the fully-built knex query (filters/order/limit/offset
    // applied, select columns not yet); the count query runs before this
    // event, so pagination meta is unaffected by the rewrite
    onFetchingCollection: function onFetchingCollection(collection, columns, options) {
      ghostBookshelf.Model.prototype.onFetchingCollection.apply(this, arguments);

      applyDeferredJoinForDeepOffset(options.query);
    },

    onDestroyed: function onDestroyed(model, options) {
      const result = ghostBookshelf.Model.prototype.onDestroyed.apply(this, arguments);

      model.emitChange('deleted', options);

      return result;
    },

    onDestroying: function onDestroyed(model) {
      ghostBookshelf.Model.prototype.onDestroying.apply(this, arguments);

      this.handleAttachedModels(model);
    },

    onSaving: function onSaving(model, attr, options) {
      const rawLabels = this.get('labels');

      if (rawLabels === undefined) {
        this.unset('labels');
        return;
      }

      // CASE: trim, drop nameless, and dedupe by case-insensitive name (first wins)
      const seen = new Set();
      const labelsToSave = (rawLabels || []).filter((item) => {
        item.name = item.name && item.name.trim();
        if (!item.name) {
          return false;
        }
        const key = item.name.toLowerCase();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });

      this.set('labels', labelsToSave);
      this.handleAttachedModels(model);

      if (labelsToSave.length === 0) {
        return;
      }

      // CASE: Detect existing labels with same case-insensitive name and replace
      const names = labelsToSave.map((label) => label.name);

      return ghostBookshelf
        .model('Label')
        .findCandidatesByName(names, _.pick(options, 'transacting'))
        .then((existingLabels) => {
          const existingByName = new Map();
          for (const existing of existingLabels) {
            existingByName.set(existing.name.toLowerCase(), existing);
          }

          labelsToSave.forEach((label) => {
            const match = existingByName.get(label.name.toLowerCase());
            if (match) {
              label.name = match.name;
              label.id = match.id;
            }
          });

          model.set('labels', labelsToSave);
        });
    },

    handleAttachedModels: function handleAttachedModels(model) {
      /**
       * @NOTE:
       * Bookshelf only exposes the object that is being detached on `detaching`.
       * For the reason above, `detached` handler is using the scope of `detaching`
       * to access the models that are not present in `detached`.
       */
      model.related('labels').once('detaching', (collection, label) => {
        model.related('labels').once('detached', (detachedCollection, response, options) => {
          label.emitChange('detached', options);
          model.emitChange('label.detached', options);
        });
      });

      model.related('labels').once('attaching', (collection, labels) => {
        model.related('labels').once('attached', (detachedCollection, response, options) => {
          labels.forEach((label) => {
            label.emitChange('attached', options);
            model.emitChange('label.attached', options);

            const event = new LabelAddedToMembersEvent(label.id, [model.id]);
            afterCommit(
              options.transacting,
              () => DomainEvents.dispatch(event),
              (err) => logging.error(err),
            );
          });
        });
      });
    },

    /**
     * The base model keeps only the columns, which are defined in the schema.
     * We have to add the relations on top, otherwise bookshelf-relations
     * has no access to the nested relations, which should be updated.
     */
    permittedAttributes: function permittedAttributes() {
      const filteredKeys = ghostBookshelf.Model.prototype.permittedAttributes.apply(
        this,
        arguments,
      );

      this.relationships.forEach((key) => {
        filteredKeys.push(key);
      });

      return filteredKeys;
    },

    /**
     * We have to ensure consistency. If you listen on model events (e.g. `member.added`), you can expect that you always
     * receive all fields including relations. Otherwise you can't rely on a consistent flow. And we want to avoid
     * that event listeners have to re-fetch a resource. This function is used in the context of inserting
     * and updating resources. We won't return the relations by default for now.
     */
    defaultRelations: function defaultRelations(methodName, options) {
      if (['edit', 'add', 'destroy'].indexOf(methodName) !== -1) {
        options.withRelated = _.union(['labels'], options.withRelated || []);
      }

      return options;
    },

    searchQuery: function searchQuery(queryBuilder, query) {
      queryBuilder.where(function () {
        this.where('members.name', 'like', `%${query}%`).orWhere(
          'members.email',
          'like',
          `%${query}%`,
        );
      });
    },

    orderRawQuery(field, direction) {
      if (field === 'email_open_rate') {
        return {
          orderByRaw: `members.email_open_rate IS NOT NULL DESC, members.email_open_rate ${direction}`,
        };
      }
    },

    toJSON(unfilteredOptions) {
      const attrs = ghostBookshelf.Model.prototype.toJSON.call(this, unfilteredOptions);

      // Inject a computed avatar url, by the rule every place that shows a member shares.
      attrs.avatar_image = memberAvatarImage(attrs.email);

      // Serialize commenting domain object to API format
      if (attrs.commenting) {
        attrs.commenting = MemberCommentingCodec.toJSON(attrs.commenting);
      }

      return attrs;
    },
  },
  {
    /**
     * Returns an array of keys permitted in a method's `options` hash, depending on the current method.
     * @param {string} methodName The name of the method to check valid options for.
     * @return {Array} Keys allowed in the `options` hash of the model's method.
     */
    permittedOptions: function permittedOptions(methodName) {
      let options = ghostBookshelf.Model.permittedOptions.call(this, methodName);

      if (['findPage', 'findAll'].includes(methodName)) {
        options = options.concat(['search']);
      }

      if (methodName === 'findPage') {
        options.push('activeNewsletterIds');
      }

      return options;
    },

    /**
     * Every members query resolves its filter here before building SQL: list, CSV export, bulk
     * edit and delete, counts and email sends all do, so a filter means the same in all of them
     * without any call site wiring it. The filter is parsed once and rewritten by these steps, in
     * this order:
     *
     * 1. The segments the filter names, each put in place of its `segment` statement, so every
     *    later step sees a segment's own conditions.
     * 2. The caller's own rewrite, such as the Admin API's restricted-field check, which sees those
     *    conditions and the keys not yet renamed.
     * 3. `subscribed`, which isn't a column, rewritten as the status of the member's newsletters.
     * 4. The custom fields rewrite, which turns `metafields` statements into queries on the values
     *    table.
     * 5. `opened_emails.post_id`, then the keys that only rename a relation's column, mapped onto
     *    the relation keys filterRelations() names.
     *
     * The resolved filter's queries compile the result with filterRelations().
     */
    resolveFilter(options) {
      return resolveFilterWithSteps(
        this,
        [
          segmentStep,
          callerTransformerStep(options.mongoTransformer),
          transformerStep(mapSubscribedToNewsletterStatus),
          transformerStep(createMetafieldsFilterTransformer()),
          openedEmailsPost,
          relationKeys,
        ],
        options,
      );
    },

    /**
     * Gives members filters the segments they name. Boot calls this once the segments service is
     * ready.
     * @param {import('./member-segments').FilterSegments} source
     */
    readSegmentsWith(source) {
      readSegmentsWith(source);
    },

    findPage(options = {}) {
      if (options.skipPagination || options.limit === 'all') {
        return ghostBookshelf.Model.findPage.call(this, options);
      }

      return this.withActiveNewsletterIds(options, (queryOptions) =>
        ghostBookshelf.Model.findPage.call(this, queryOptions),
      );
    },

    async canOptimizeFreeSubscriberFilter(options) {
      if (
        options.filter !== FREE_SUBSCRIBER_FILTER ||
        options.search ||
        !['mysql', 'mysql2'].includes(ghostBookshelf.knex.client.config.client)
      ) {
        return false;
      }

      // The rewrite only applies to the exact query this filter compiles to today, so the query
      // is built without the active newsletters' ids, which make the model rewrite it.
      const filter = await this.resolveFilter(
        this.filterOptions(_.omit(options, 'activeNewsletterIds'), 'findPage'),
      );
      return isFreeSubscriberQuery(filter.query());
    },

    async activeNewsletterIds(transacting) {
      return transacting('newsletters').where({ status: 'active' }).pluck('id');
    },

    async withActiveNewsletterIds(options, read) {
      const knex = ghostBookshelf.knex;
      if (options.transacting || !(await this.canOptimizeFreeSubscriberFilter(options))) {
        return read(options);
      }

      // Newsletter status and membership must come from the same snapshot.
      return knex.transaction(
        async (transacting) => {
          const activeNewsletterIds = await this.activeNewsletterIds(transacting);
          return read({ ...options, transacting, activeNewsletterIds });
        },
        { isolationLevel: 'repeatable read' },
      );
    },

    // Given the active newsletters' ids, read in the same snapshot as the members, the free
    // subscriber filter's query tests membership of those newsletters directly instead of joining
    // the newsletters table. Preserve the original filter if the compiler or an additional
    // constraint produces any other query. The rewrite applies to the count and page.
    rewriteFilteredQuery(query, options) {
      if (!options.activeNewsletterIds || !isFreeSubscriberQuery(query)) {
        return;
      }
      const membership = ghostBookshelf
        .knex('members_newsletters')
        .select(ghostBookshelf.knex.raw('1'))
        .whereColumn('members_newsletters.member_id', 'members.id')
        .whereIn('members_newsletters.newsletter_id', options.activeNewsletterIds);
      query
        .clear('where')
        .where('members.email_disabled', false)
        .where('members.status', 'free')
        .whereExists(membership);
    },

    add(data, unfilteredOptions = {}) {
      if (!unfilteredOptions.transacting) {
        return ghostBookshelf.transaction((transacting) => {
          return this.add(data, Object.assign({ transacting }, unfilteredOptions));
        });
      }

      return ghostBookshelf.Model.add.call(this, data, unfilteredOptions).then(async (member) => {
        if (data.products) {
          await member.updateTierExpiry(data.products, _.pick(unfilteredOptions, 'transacting'));
        }
        return member;
      });
    },

    edit(data, unfilteredOptions = {}) {
      if (!unfilteredOptions.transacting) {
        return ghostBookshelf.transaction((transacting) => {
          return this.edit(data, Object.assign({ transacting }, unfilteredOptions));
        });
      }

      return ghostBookshelf.Model.edit.call(this, data, unfilteredOptions).then(async (member) => {
        if (data.products) {
          await member.updateTierExpiry(data.products, _.pick(unfilteredOptions, 'transacting'));
        }
        return member;
      });
    },

    destroy(unfilteredOptions = {}) {
      if (!unfilteredOptions.transacting) {
        return ghostBookshelf.transaction((transacting) => {
          return this.destroy(Object.assign({ transacting }, unfilteredOptions));
        });
      }
      return ghostBookshelf.Model.destroy.call(this, unfilteredOptions);
    },

    getLabelRelations(data, unfilteredOptions = {}) {
      const query = ghostBookshelf
        .knex('members_labels')
        .select('id', 'member_id')
        .where('label_id', data.labelId)
        .whereIn('member_id', data.memberIds);

      if (unfilteredOptions.transacting) {
        query.transacting(unfilteredOptions.transacting);
      }

      return query;
    },

    fetchAllSubscribed(unfilteredOptions = {}) {
      // we use raw queries instead of model relationships because model hydration is expensive
      const query = ghostBookshelf
        .knex('members_newsletters')
        .join('newsletters', 'members_newsletters.newsletter_id', '=', 'newsletters.id')
        .join('members', 'members_newsletters.member_id', '=', 'members.id')
        .where({
          'newsletters.status': 'active',
          'members.email_disabled': false,
        })
        .distinct('member_id as id');

      if (unfilteredOptions.transacting) {
        query.transacting(unfilteredOptions.transacting);
      }

      return query;
    },
  },
);

const Members = ghostBookshelf.Collection.extend({
  model: Member,
});

module.exports = {
  Member: ghostBookshelf.model('Member', Member),
  Members: ghostBookshelf.collection('Members', Members),
};
