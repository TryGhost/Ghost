const { builder: f } = require('../../lib/filters');
const Milestone = require('./milestone');

/**
 * @typedef {import('./milestones-service').IMilestoneRepository} IMilestoneRepository
 */

/**
 * @implements {IMilestoneRepository}
 */
module.exports = class BookshelfMilestoneRepository {
  /** @type {Object} */
  #MilestoneModel;

  /** @type {import('@tryghost/domain-events')} */
  #DomainEvents;

  /**
   * @param {object} deps
   * @param {object} deps.MilestoneModel Bookshelf Model
   * @param {import('@tryghost/domain-events')} deps.DomainEvents
   */
  constructor(deps) {
    this.#MilestoneModel = deps.MilestoneModel;
    this.#DomainEvents = deps.DomainEvents;
  }

  #modelToMilestone(model) {
    return Milestone.create({
      id: model.get('id'),
      type: model.get('type'),
      value: model.get('value'),
      currency: model.get('currency'),
      createdAt: model.get('created_at'),
      emailSentAt: model.get('email_sent_at'),
    });
  }

  /**
   * @param {Milestone} milestone
   * @returns {Promise<void>}
   */
  async save(milestone) {
    const data = {
      id: milestone.id.toHexString(),
      type: milestone.type,
      value: milestone.value,
      currency: milestone?.currency,
      created_at: milestone?.createdAt,
      email_sent_at: milestone?.emailSentAt,
    };

    const existing = await this.#MilestoneModel.findOne({ id: data.id }, { require: false });

    if (!existing) {
      await this.#MilestoneModel.add(data);
    } else {
      await this.#MilestoneModel.edit(data, {
        id: data.id,
      });
    }
    for (const event of milestone.events) {
      this.#DomainEvents.dispatch(event);
    }
  }

  /**
   * Reads what is stored for a type, and saves the milestones `decide` returns for it.
   *
   * @param {'arr'|'members'} type
   * @param {string|null} currency
   * @param {import('./milestones-service').DecideMilestones} decide
   *
   * @returns {Promise<void>}
   */
  async addMilestones(type, currency, decide) {
    const milestones = await this.getAllByType(type, currency);
    const lastEmailSent = await this.getLastEmailSent();

    for (const milestone of await decide({ milestones, lastEmailSent })) {
      await this.save(milestone);
    }
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone[]>}
   */
  async getAllByType(type, currency = 'usd') {
    let milestone = null;

    if (type === 'arr') {
      milestone = await this.#MilestoneModel.findAll(
        {
          filter: f.and(f.eq('currency', currency), f.eq('type', 'arr')),
          order: 'created_at ASC, value DESC',
        },
        { require: false },
      );
    } else {
      milestone = await this.#MilestoneModel.findAll(
        { filter: f.eq('type', 'members'), order: 'created_at ASC, value DESC' },
        { require: false },
      );
    }

    if (!milestone || !milestone?.models?.length) {
      return [];
    }

    const milestones = await Promise.all(
      milestone.models.map((model) => this.#modelToMilestone(model)),
    );

    // Enforce ordering by value as Bookshelf seems to ignore it
    return milestones.sort((a, b) => b.value - a.value);
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone|null>}
   */
  async getLatestByType(type, currency = 'usd') {
    const allMilestonesForType = await this.getAllByType(type, currency);
    return allMilestonesForType?.[0] || null;
  }

  /**
   * @returns {Promise<Milestone|null>}
   */
  async getLastEmailSent() {
    let milestone = await this.#MilestoneModel.findAll(
      { filter: f.ne('email_sent_at', null), order: 'email_sent_at ASC' },
      { require: false },
    );

    if (!milestone || !milestone?.models?.length) {
      return null;
    } else {
      milestone = milestone.models?.[0];
    }

    return this.#modelToMilestone(milestone);
  }

  /**
   * @param {number} value
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone|null>}
   */
  async getByARR(value, currency = 'usd') {
    // find a milestone of the ARR type by a given value
    const milestone = await this.#MilestoneModel.findOne(
      { type: 'arr', currency, value },
      { require: false },
    );

    if (!milestone) {
      return null;
    }
    return this.#modelToMilestone(milestone);
  }

  /**
   * @param {number} value
   *
   * @returns {Promise<Milestone|null>}
   */
  async getByCount(value) {
    // find a milestone of the members type by a given value
    const milestone = await this.#MilestoneModel.findOne(
      { type: 'members', value },
      { require: false },
    );

    if (!milestone) {
      return null;
    }
    return this.#modelToMilestone(milestone);
  }
};
