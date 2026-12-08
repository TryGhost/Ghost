const LinkClick = require('./click-event');
const ObjectID = require('bson-objectid').default;
const { MemberLinkClickEvent } = require('../../../shared/events/member-link-click-event');
const config = require('../../../shared/config');
const _ = require('lodash');

module.exports = class LinkClickRepository {
  /** @type {Object} */
  #MemberLinkClickEventModel;

  /** @type {object} */
  #Member;

  /** @type {Pick<import('../../../site-dependencies').GhostEventBus, 'emit'>} */
  #eventBus;

  /**
   * @param {object} deps
   * @param {object} deps.MemberLinkClickEventModel Bookshelf Model
   * @param {object} deps.Member Bookshelf Model
   * @param {Pick<import('../../../site-dependencies').GhostEventBus, 'emit'>} deps.eventBus
   */
  constructor(deps) {
    this.#MemberLinkClickEventModel = deps.MemberLinkClickEventModel;
    this.#Member = deps.Member;
    this.#eventBus = deps.eventBus;

    // Memoize the findOne function
    this.memoizedFindOne = _.memoize(async (uuid, options) => {
      try {
        return await this.#Member.findOne({ uuid }, options);
      } catch (error) {
        this.memoizedFindOne.cache.delete(uuid);
        throw error;
      }
    });
  }

  async getAll(options) {
    const collection = await this.#MemberLinkClickEventModel.findAll(options);

    const result = [];

    for (const model of collection.models) {
      const member = await this.#Member.findOne({ id: model.get('member_id') });
      result.push(
        new LinkClick({
          link_id: model.get('redirect_id'),
          member_uuid: member.get('uuid'),
        }),
      );
    }

    return result;
  }

  /**
   * @param {LinkClick} linkClick
   * @param {object} [options]
   * @param {object} [options.transacting]
   * @returns {Promise<string | undefined>}
   */
  async save(linkClick, options = {}) {
    let member;
    const memberLookupOptions = options.transacting
      ? { transacting: options.transacting }
      : undefined;

    if (config && config.get('linkClickTrackingCacheMemberUuid')) {
      member = await this.memoizedFindOne(linkClick.member_uuid, memberLookupOptions);
    } else {
      member = await this.#Member.findOne({ uuid: linkClick.member_uuid }, memberLookupOptions);
    }

    if (!member) {
      return;
    }

    const model = await this.#MemberLinkClickEventModel.add(
      {
        // Only store the pathname (no support for variable query strings)
        redirect_id: linkClick.link_id.toHexString(),
        member_id: member.id,
      },
      options,
    );

    linkClick.event_id = ObjectID.createFromHexString(model.id);
    // Inside a transaction, subscribers hear of the click once it commits.
    this.#eventBus.emit(
      MemberLinkClickEvent,
      {
        memberId: member.id,
        memberLastSeenAt: member.get('last_seen_at'),
        linkId: linkClick.link_id.toHexString(),
        timestamp: linkClick.timestamp ?? new Date(),
      },
      { transacting: options.transacting },
    );

    return member.id;
  }
};
