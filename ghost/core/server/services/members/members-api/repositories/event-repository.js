const errors = require('@tryghost/errors');
const mingo = require('mingo');
const { default: ObjectID } = require('bson-objectid');
const db = require('../../../../data/db');
const {
  builder: f,
  alias,
  aliasWith,
  drop,
  filterError,
  narrow,
  refine,
  splitByKeys,
  statementsOf,
} = require('../../../../lib/filters');
const { memberAvatarImage } = require('../../member-avatar');

function feedKeys(renames = {}) {
  return alias({ 'data.created_at': 'created_at', 'data.member_id': 'member_id', ...renames });
}

module.exports = class EventRepository {
  constructor({
    DonationPaymentEvent,
    EmailRecipient,
    MemberSubscribeEvent,
    MemberPaymentEvent,
    MemberStatusEvent,
    MemberLoginEvent,
    MemberCreatedEvent,
    MemberPaidSubscriptionEvent,
    MemberLinkClickEvent,
    MemberFeedback,
    EmailSpamComplaintEvent,
    Comment,
    memberAttributionService,
    urlService,
    MemberEmailChangeEvent,
    metafieldActivity,
    AutomatedEmailRecipient,
    giftSubscriptions,
  }) {
    this._DonationPaymentEvent = DonationPaymentEvent;
    this._MemberSubscribeEvent = MemberSubscribeEvent;
    this._MemberPaidSubscriptionEvent = MemberPaidSubscriptionEvent;
    this._MemberPaymentEvent = MemberPaymentEvent;
    this._MemberStatusEvent = MemberStatusEvent;
    this._MemberLoginEvent = MemberLoginEvent;
    this._EmailRecipient = EmailRecipient;
    this._Comment = Comment;
    this._urlService = urlService;
    this._MemberCreatedEvent = MemberCreatedEvent;
    this._MemberLinkClickEvent = MemberLinkClickEvent;
    this._MemberFeedback = MemberFeedback;
    this._EmailSpamComplaintEvent = EmailSpamComplaintEvent;
    this._memberAttributionService = memberAttributionService;
    this._MemberEmailChangeEvent = MemberEmailChangeEvent;
    this._metafieldActivity = metafieldActivity;
    this._AutomatedEmailRecipient = AutomatedEmailRecipient;
    this._giftSubscriptions = giftSubscriptions;
    this._knex = db.knex;
  }

  // the URL service needs the attributed post's relations (e.g. tags for a
  // tag-filtered collection) to build its URL; prefix them onto the eager-load
  #attributionPostRelations(prefix) {
    return this._urlService.getRequiredRelations().map((relation) => `${prefix}.${relation}`);
  }

  async getEventTimeline(options = {}) {
    if (!options.limit) {
      options.limit = 10;
    }

    const [typeFilter, otherFilter] = this.getNQLSubset(options.filter);

    // Changing this order might need a change in the query functions
    // because of the different underlying models.
    options.order = 'created_at desc, id desc';

    // Create a list of all events that can be queried
    const pageActions = [
      { type: 'comment_event', action: 'getCommentEvents' },
      { type: 'click_event', action: 'getClickEvents' },
      { type: 'aggregated_click_event', action: 'getAggregatedClickEvents' },
      { type: 'signup_event', action: 'getSignupEvents' },
      { type: 'subscription_event', action: 'getSubscriptionEvents' },
      { type: 'donation_event', action: 'getDonationEvents' },
    ];

    // Some events are not filterable by post_id
    if (!statementsOf(otherFilter).some(({ key }) => key === 'data.post_id')) {
      pageActions.push(
        { type: 'newsletter_event', action: 'getNewsletterSubscriptionEvents' },
        { type: 'login_event', action: 'getLoginEvents' },
        { type: 'payment_event', action: 'getPaymentEvents' },
        { type: 'email_change_event', action: 'getEmailChangeEvent' },
        { type: 'metafield_change_event', action: 'getMetafieldChangeEvents' },
        { type: 'gift_purchase_event', action: 'getGiftPurchaseEvents' },
        { type: 'gift_redemption_event', action: 'getGiftRedemptionEvents' },
        { type: 'gift_ended_event', action: 'getGiftEndedEvents' },
      );

      pageActions.push({
        type: 'automated_email_sent_event',
        action: 'getAutomatedEmailSentEvents',
      });
    }

    if (this._EmailRecipient) {
      pageActions.push({ type: 'email_sent_event', action: 'getEmailSentEvents' });
      pageActions.push({ type: 'email_delivered_event', action: 'getEmailDeliveredEvents' });
      pageActions.push({ type: 'email_opened_event', action: 'getEmailOpenedEvents' });
      pageActions.push({ type: 'email_failed_event', action: 'getEmailFailedEvents' });
    }

    pageActions.push({ type: 'email_complained_event', action: 'getEmailSpamComplaintEvents' });

    pageActions.push({ type: 'feedback_event', action: 'getFeedbackEvents' });

    //Filter events to query
    let filteredPages = pageActions;
    if (typeFilter) {
      // Ideally we should be able to create a NQL filter without having a string
      const query = new mingo.Query(typeFilter);
      filteredPages = filteredPages.filter((page) => query.test(page));
    }

    //Start the promises
    const pages = filteredPages.map((page) => {
      return this[page.action](options, otherFilter);
    });

    const allEventPages = await Promise.all(pages);

    const allEvents = allEventPages.flatMap((page) => page.data);
    const totalEvents = allEventPages.reduce(
      (accumulator, page) => accumulator + page.meta.pagination.total,
      0,
    );

    return {
      events: allEvents
        .sort((a, b) => {
          const diff =
            new Date(b.data.created_at).getTime() - new Date(a.data.created_at).getTime();
          if (diff !== 0) {
            return diff;
          }
          // Tiebreaker for events sharing the same created_at:
          // Signup > Newsletter subscription > Subscription / gift redemption event > Login
          const tieOrder = {
            login_event: 0,
            subscription_event: 1,
            gift_redemption_event: 1,
            gift_ended_event: 1,
            newsletter_event: 2,
            signup_event: 3,
          };
          const orderA = tieOrder[a.type];
          const orderB = tieOrder[b.type];
          if (orderA !== undefined && orderB !== undefined && orderA !== orderB) {
            return orderA - orderB;
          }
          return b.data.id.localeCompare(a.data.id);
        })
        .slice(0, options.limit),
      meta: {
        pagination: {
          limit: options.limit,
          total: totalEvents,
          pages: options.limit > 0 ? Math.ceil(totalEvents / options.limit) : null,

          // Other values are unavailable (not possible to calculate easily)
          page: null,
          next: null,
          prev: null,
        },
      },
    };
  }

  /**
   * Whether a payment is already recorded for a Stripe invoice.
   *
   * @param {string} invoiceId
   * @returns {Promise<boolean>}
   */
  async hasPaymentForInvoice(invoiceId) {
    const existing = await this._MemberPaymentEvent.findOne(
      { stripe_invoice_id: invoiceId },
      { require: false },
    );
    return !!existing;
  }

  async registerPayment(data) {
    await this._MemberPaymentEvent.add({
      ...data,
      source: 'stripe',
    });
  }

  async getNewsletterSubscriptionEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'newsletter'],
      filter: refine(filter, feedKeys({ 'data.source': 'source' })),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberSubscribeEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'newsletter_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getSubscriptionEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: [
        'member',
        'subscriptionCreatedEvent.postAttribution',
        ...this.#attributionPostRelations('subscriptionCreatedEvent.postAttribution'),
        'subscriptionCreatedEvent.userAttribution',
        'subscriptionCreatedEvent.tagAttribution',
        'subscriptionCreatedEvent.memberCreatedEvent',

        // This is rediculous, but we need the tier name (we'll be able to shorten this later when we switch to the subscriptions table)
        'stripeSubscription.stripePrice.stripeProduct.product',
      ],
      filter: refine(filter, [
        feedKeys(),
        aliasWith({
          key: 'data.post_id',
          replacement: 'subscriptionCreatedEvent.attribution_id',
          condition: 'subscriptionCreatedEvent.attribution_type:post+type:created',
        }),
      ]),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberPaidSubscriptionEvent.findPage(options);

    const data = models.map((model) => {
      const tierName =
        model.related('stripeSubscription') &&
        model.related('stripeSubscription').related('stripePrice') &&
        model.related('stripeSubscription').related('stripePrice').related('stripeProduct') &&
        model
          .related('stripeSubscription')
          .related('stripePrice')
          .related('stripeProduct')
          .related('product')
          ? model
              .related('stripeSubscription')
              .related('stripePrice')
              .related('stripeProduct')
              .related('product')
              .get('name')
          : null;

      const subscriptionCreatedEvent = model.related('subscriptionCreatedEvent');

      // Prevent toJSON on stripeSubscription (we don't have everything loaded)
      delete model.relations.stripeSubscription;
      const d = {
        ...model.toJSON(options),
        attribution:
          model.get('type') === 'created' && subscriptionCreatedEvent && subscriptionCreatedEvent.id
            ? this._memberAttributionService.getEventAttribution(subscriptionCreatedEvent)
            : null,
        signup:
          model.get('type') === 'created' &&
          subscriptionCreatedEvent &&
          subscriptionCreatedEvent.id &&
          subscriptionCreatedEvent.related('memberCreatedEvent') &&
          subscriptionCreatedEvent.related('memberCreatedEvent').id
            ? true
            : false,
        tierName,
      };
      delete d.stripeSubscription;
      return {
        type: 'subscription_event',
        data: d,
      };
    });

    return {
      data,
      meta,
    };
  }

  async getPaymentEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, feedKeys()),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberPaymentEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'payment_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getLoginEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, feedKeys()),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberLoginEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'login_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getSignupEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: [
        'member',
        'postAttribution',
        ...this.#attributionPostRelations('postAttribution'),
        'userAttribution',
        'tagAttribution',
        'signupStatusEvent',
      ],
      filter: refine(filter, [
        feedKeys({ 'data.source': 'source' }),
        aliasWith({
          key: 'data.post_id',
          replacement: 'attribution_id',
          condition: 'attribution_type:post',
        }),
        narrow(f.isNull('subscriptionCreatedEvent.id')),
      ]),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberCreatedEvent.findPage(options);

    const data = models.map((model) => {
      const json = model.toJSON(options);
      delete json.postAttribution?.mobiledoc;
      delete json.postAttribution?.lexical;
      delete json.postAttribution?.plaintext;
      delete json.postAttribution?.auto_excerpt;
      delete json.postAttribution?.reading_time;
      const createdWithStatus = json.signupStatusEvent?.to_status ?? null;
      delete json.signupStatusEvent;
      return {
        type: 'signup_event',
        data: {
          ...json,
          created_with_status: createdWithStatus,
          attribution: this._memberAttributionService.getEventAttribution(model),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getDonationEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: [
        'member',
        'postAttribution',
        ...this.#attributionPostRelations('postAttribution'),
        'userAttribution',
        'tagAttribution',
      ],
      filter: refine(filter, [
        feedKeys(),
        aliasWith({
          key: 'data.post_id',
          replacement: 'attribution_id',
          condition: 'attribution_type:post',
        }),
        narrow(f.ne('member_id', null)),
      ]),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._DonationPaymentEvent.findPage(options);

    const data = models.map((model) => {
      const json = model.toJSON(options);
      delete json.postAttribution?.mobiledoc;
      delete json.postAttribution?.lexical;
      delete json.postAttribution?.plaintext;
      delete json.postAttribution?.auto_excerpt;
      delete json.postAttribution?.reading_time;
      return {
        type: 'donation_event',
        data: {
          ...json,
          attribution: this._memberAttributionService.getEventAttribution(model),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getGiftPurchaseEvents(options = {}, filter) {
    return this._giftSubscriptions.service.browsePurchaseEvents(options, filter);
  }

  async getGiftRedemptionEvents(options = {}, filter) {
    return this._giftSubscriptions.service.browseRedemptionEvents(options, filter);
  }

  async getGiftEndedEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, [
        feedKeys(),
        narrow(f.and(f.eq('from_status', 'gift'), f.eq('to_status', 'free'))),
      ]),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberStatusEvent.findPage(options);

    const data = models.map((model) => {
      const json = model.toJSON(options);

      return {
        type: 'gift_ended_event',
        data: {
          id: json.id,
          member: json.member || null,
          member_id: json.member_id,
          created_at: json.created_at,
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getCommentEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'post', ...this.#attributionPostRelations('post'), 'parent'],
      filter: refine(filter, [
        feedKeys({ 'data.post_id': 'post_id' }),
        narrow(f.ne('member_id', null)),
      ]),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._Comment.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'comment_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getClickEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'link', 'link.post', ...this.#attributionPostRelations('link.post')],
      filter: refine(filter, feedKeys({ 'data.post_id': 'post_id' })),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberLinkClickEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'click_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  getPostIdFromFilter(filter) {
    let postIdString = '';

    if (filter && filter.$and) {
      // Case when there is an $and condition
      postIdString = filter.$and.find((condition) => condition['data.post_id'])?.['data.post_id'];
    } else {
      // Case when there's no $and condition, directly look for data.post_id
      postIdString = filter ? filter['data.post_id'] : '';
    }

    if (!ObjectID.isValid(postIdString)) {
      return null;
    }

    return ObjectID.createFromHexString(postIdString);
  }

  /**
   * This groups click events per member for the same post, and only returns the first actual event, and includes the total clicks per event (for the same member and post)
   */
  async getAggregatedClickEvents(options = {}, filter) {
    const postId = this.getPostIdFromFilter(filter?.node);

    //Remove type filter as we don't need it in the query
    const [typeFilter, otherFilter] = this.getNQLSubset(options.filter); // eslint-disable-line

    filter = this.removePostIdFilter(otherFilter); //Remove post_id filter as we don't need it in the query

    const postClicksQuery = postId
      ? `SELECT
                    mce.id,
                    mce.member_id,
                    mce.redirect_id,
                    mce.created_at
                FROM
                    members_click_events mce
                INNER JOIN
                    redirects r ON mce.redirect_id = r.id
                WHERE
                    r.post_id = '${postId.toHexString()}'
        `
      : `SELECT
                        mce.id,
                        mce.member_id,
                        mce.redirect_id,
                        mce.created_at
                    FROM
                        members_click_events mce
                    INNER JOIN
                        redirects r ON mce.redirect_id = r.id
            `;

    const firstClicksQuery = `
            SELECT
                id,
                member_id,
                redirect_id,
                created_at,
                ROW_NUMBER() OVER (PARTITION BY member_id ORDER BY created_at, id) AS rn
            FROM
                PostClicks
        `;

    const mainQuery = `SELECT COUNT(DISTINCT redirect_id)
                    FROM PostClicks AS inner_mce
                    WHERE inner_mce.member_id = FirstClicks.member_id
                    AND inner_mce.redirect_id IN (
                        SELECT redirect_id
                        FROM PostClicks
                    )`;
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, feedKeys({ 'data.post_id': 'post_id' })),
      useBasicCount: true,
      // We need to use MIN to make pagination work correctly
      // Note: we cannot do `count(distinct redirect_id) as count__clicks`, because we don't want the created_at filter to affect that count
      // For pagination to work correctly, we also need to return the id of the first event (or the minimum id if multiple events happend at the same time, but should be the first). Just MIN(id) won't work because that value changes if filter created_at < x is applied.
      selectRaw: `id, member_id, created_at, (${mainQuery}) as count__clicks`,
      whereRaw: `rn = 1 ORDER BY created_at DESC, id DESC`,
      cte: [
        {
          name: `PostClicks`,
          query: postClicksQuery,
        },
        {
          name: `FirstClicks`,
          query: firstClicksQuery,
        },
      ],
      from: 'FirstClicks',
      order: '',
    };

    const { data: models, meta } = await this._MemberLinkClickEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'aggregated_click_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getFeedbackEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'post', 'post.tags', 'post.authors'],
      filter: refine(filter, feedKeys({ 'data.post_id': 'post_id' })),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberFeedback.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'feedback_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailSentEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'email'],
      filter: refine(filter, [
        feedKeys({ 'data.created_at': 'processed_at', 'data.post_id': 'email.post_id' }),
        narrow(f.and(f.isNull('failed_at'), f.ne('processed_at', null), f.isNull('delivered_at'))),
      ]),
      useBasicCount: true,
    };
    options.order = options.order.replace(/created_at/g, 'processed_at');

    const { data: models, meta } = await this._EmailRecipient.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_sent_event',
        data: {
          id: model.id,
          member_id: model.get('member_id'),
          created_at: model.get('processed_at'),
          member: model.related('member').toJSON(),
          email: model.related('email').toJSON(),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailDeliveredEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'email'],
      filter: refine(filter, [
        feedKeys({ 'data.created_at': 'delivered_at', 'data.post_id': 'email.post_id' }),
        narrow(f.ne('delivered_at', null)),
      ]),
      useBasicCount: true,
    };
    options.order = options.order.replace(/created_at/g, 'delivered_at');

    const { data: models, meta } = await this._EmailRecipient.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_delivered_event',
        data: {
          id: model.id,
          member_id: model.get('member_id'),
          created_at: model.get('delivered_at'),
          member: model.related('member').toJSON(),
          email: model.related('email').toJSON(),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailOpenedEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'email'],
      filter: refine(filter, [
        feedKeys({ 'data.created_at': 'opened_at', 'data.post_id': 'email.post_id' }),
        narrow(f.ne('opened_at', null)),
      ]),
      useBasicCount: true,
    };
    options.order = options.order.replace(/created_at/g, 'opened_at');

    const { data: models, meta } = await this._EmailRecipient.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_opened_event',
        data: {
          id: model.id,
          member_id: model.get('member_id'),
          created_at: model.get('opened_at'),
          member: model.related('member').toJSON(),
          email: model.related('email').toJSON(),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailSpamComplaintEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'email'],
      filter: refine(filter, feedKeys({ 'data.post_id': 'email.post_id' })),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._EmailSpamComplaintEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_complaint_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailFailedEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member', 'email'],
      filter: refine(filter, [
        feedKeys({ 'data.created_at': 'failed_at', 'data.post_id': 'email.post_id' }),
        narrow(f.ne('failed_at', null)),
      ]),
      useBasicCount: true,
    };
    options.order = options.order.replace(/created_at/g, 'failed_at');

    const { data: models, meta } = await this._EmailRecipient.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_failed_event',
        data: {
          id: model.id,
          member_id: model.get('member_id'),
          created_at: model.get('failed_at'),
          member: model.related('member').toJSON(),
          email: model.related('email').toJSON(),
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getEmailChangeEvent(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, feedKeys()),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._MemberEmailChangeEvent.findPage(options);

    const data = models.map((model) => {
      return {
        type: 'email_change_event',
        data: model.toJSON(options),
      };
    });

    return {
      data,
      meta,
    };
  }

  async getMetafieldChangeEvents(options = {}, filter) {
    // The entries belong to the metafields domain, which reads them without a model; the
    // feed maps its own filter names onto the table's columns and adds each member's avatar.
    const columnFilter = refine(filter, feedKeys())?.node;

    const { events, total } = await this._metafieldActivity.browse({
      // The feed's limit arrives as the request sent it, which can be a numeric string
      // or `all`; the service takes a number, or nothing for every entry.
      limit: options.limit === 'all' ? undefined : Number(options.limit),
      filter: columnFilter,
    });

    return {
      data: events.map((event) => ({
        type: 'metafield_change_event',
        data: {
          ...event,
          member: { ...event.member, avatar_image: memberAvatarImage(event.member.email) },
        },
      })),
      meta: { pagination: { total } },
    };
  }

  async getAutomatedEmailSentEvents(options = {}, filter) {
    options = {
      ...options,
      withRelated: ['member'],
      filter: refine(filter, feedKeys()),
      useBasicCount: true,
    };

    const { data: models, meta } = await this._AutomatedEmailRecipient.findPage(options);
    const { automatedEmailLabels, automationActionRevisionLabels } =
      await this.getAutomatedEmailSentEventLabels(models);

    const data = models.map((model) => {
      const automatedEmailId = model.get('automated_email_id');
      const automationActionRevisionId = model.get('automation_action_revision_id');
      const automatedEmail = automatedEmailId
        ? automatedEmailLabels.get(automatedEmailId)
        : automationActionRevisionLabels.get(automationActionRevisionId);

      if (!automatedEmail) {
        throw new errors.InternalServerError({
          message: `Automated email recipient ${model.id} has no associated automation`,
        });
      }

      if (!automatedEmailId && !automatedEmail.subject?.trim()) {
        throw new errors.InternalServerError({
          message: `Automated email recipient ${model.id} has no associated automation email subject`,
        });
      }

      return {
        type: 'automated_email_sent_event',
        data: {
          id: model.id,
          member_id: model.get('member_id'),
          created_at: model.get('created_at'),
          member: model.related('member').toJSON(),
          automatedEmail: {
            id: automatedEmailId ?? automationActionRevisionId,
            source: automatedEmailId ? 'automated_email' : 'automation_action_revision',
            slug: automatedEmail.slug,
            name: automatedEmail.name,
            subject: automatedEmail.subject,
          },
        },
      };
    });

    return {
      data,
      meta,
    };
  }

  async getAutomatedEmailSentEventLabels(models) {
    const automatedEmailIds = [
      ...new Set(models.map((model) => model.get('automated_email_id')).filter(Boolean)),
    ];
    const automationActionRevisionIds = [
      ...new Set(models.map((model) => model.get('automation_action_revision_id')).filter(Boolean)),
    ];

    const [automatedEmailRows, automationActionRevisionRows] = await Promise.all([
      automatedEmailIds.length
        ? this._knex('welcome_email_automated_emails as email')
            .select(
              'email.id as id',
              'automation.slug as slug',
              'automation.name as name',
              'email.subject as subject',
            )
            .innerJoin(
              'automations as automation',
              'automation.id',
              'email.welcome_email_automation_id',
            )
            .whereIn('email.id', automatedEmailIds)
        : [],
      automationActionRevisionIds.length
        ? this._knex('automation_action_revisions as revision')
            .select(
              'revision.id as id',
              'automation.slug as slug',
              'automation.name as name',
              'revision.email_subject as subject',
            )
            .innerJoin('automation_actions as action', 'action.id', 'revision.action_id')
            .innerJoin('automations as automation', 'automation.id', 'action.automation_id')
            .whereIn('revision.id', automationActionRevisionIds)
        : [],
    ]);

    return {
      automatedEmailLabels: new Map(automatedEmailRows.map((row) => [row.id, row])),
      automationActionRevisionLabels: new Map(
        automationActionRevisionRows.map((row) => [row.id, row]),
      ),
    };
  }

  /**
   * Split the filter in two parts:
   * - One with 'type' that will be applied to all the pages
   * - Other filter that will be applied to each individual page
   *
   * Throws if splitting is not possible (e.g. OR'ing type with other filters)
   */
  getNQLSubset(filter) {
    if (!filter) {
      return [undefined, undefined];
    }

    const allowList = ['data.created_at', 'data.member_id', 'data.post_id', 'type', 'id'];
    for (const { key } of statementsOf(filter)) {
      if (!allowList.includes(key)) {
        throw filterError(errors.IncorrectUsageError, {
          code: 'FILTER_KEY_REFUSED',
          message: 'Cannot filter by ' + key,
        });
      }
    }

    let split;
    try {
      split = splitByKeys(filter, ['type']);
    } catch (e) {
      throw filterError(errors.IncorrectUsageError, {
        code: 'FILTER_UNSUPPORTED',
        message: e.message,
      });
    }
    const [typeFilter] = split;
    return [
      typeFilter,
      refine(
        filter,
        drop((key) => key === 'type'),
      ),
    ];
  }

  removePostIdFilter(filter) {
    return refine(
      filter,
      drop((key) => key === 'data.post_id'),
    );
  }

  async getMRR() {
    const results = await this._MemberPaidSubscriptionEvent.findAll({
      aggregateMRRDeltas: true,
    });

    const resultsJSON = results.toJSON();

    const cumulativeResults = resultsJSON.reduce((accumulator, result) => {
      if (!accumulator[result.currency]) {
        return {
          ...accumulator,
          [result.currency]: [
            {
              date: result.date,
              mrr: result.mrr_delta,
              currency: result.currency,
            },
          ],
        };
      }
      return {
        ...accumulator,
        [result.currency]: accumulator[result.currency].concat([
          {
            date: result.date,
            mrr: result.mrr_delta + accumulator[result.currency].slice(-1)[0].mrr,
            currency: result.currency,
          },
        ]),
      };
    }, {});

    return cumulativeResults;
  }

  async getStatuses() {
    const results = await this._MemberStatusEvent.findAll({
      aggregateStatusCounts: true,
    });

    const resultsJSON = results.toJSON();

    const cumulativeResults = resultsJSON.reduce((accumulator, result, index) => {
      if (index === 0) {
        return [
          {
            date: result.date,
            paid: result.paid_delta,
            comped: result.comped_delta,
            free: result.free_delta,
            gift: result.gift_delta,
          },
        ];
      }
      return accumulator.concat([
        {
          date: result.date,
          paid: result.paid_delta + accumulator[index - 1].paid,
          comped: result.comped_delta + accumulator[index - 1].comped,
          free: result.free_delta + accumulator[index - 1].free,
          gift: result.gift_delta + accumulator[index - 1].gift,
        },
      ]);
    }, []);

    return cumulativeResults;
  }
};
