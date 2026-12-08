const Milestone = require('./milestone');

/**
 * @typedef {import('./milestones-service').IMilestoneRepository} IMilestoneRepository
 */

/**
 * @implements {IMilestoneRepository}
 */
module.exports = class InMemoryMilestoneRepository {
  /** @type {Milestone[]} */
  #store = [];

  /** @type {Object.<string, true>} */
  #ids = {};

  /** @type {import('@tryghost/domain-events')} */
  #DomainEvents;

  /**
   * @param {object} deps
   * @param {import('@tryghost/domain-events')} deps.DomainEvents
   */
  constructor(deps) {
    this.#DomainEvents = deps.DomainEvents;
  }

  /**
   * @param {Milestone} milestone
   *
   * @returns {Promise<void>}
   */
  async save(milestone) {
    if (this.#ids[milestone.id.toHexString()]) {
      const existingIndex = this.#store.findIndex((item) => {
        return item.id.equals(milestone.id);
      });
      this.#store.splice(existingIndex, 1, milestone);
    } else {
      this.#store.push(milestone);
      this.#ids[milestone.id.toHexString()] = true;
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
   * @returns {Promise<boolean>} false when `decide` could not tell, and nothing was saved
   */
  async addMilestones(type, currency, decide) {
    const milestones = await this.getAllByType(type, currency);
    const lastEmailSent = await this.getLastEmailSent();
    const decided = decide({ milestones, lastEmailSent });

    if (!decided) {
      return false;
    }

    for (const data of decided) {
      await this.save(await Milestone.create(data));
    }

    return true;
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone>}
   */
  async getLatestByType(type, currency = 'usd') {
    const allMilestonesForType = await this.getAllByType(type, currency);
    return allMilestonesForType?.[0];
  }

  /**
   * @returns {Promise<Milestone>}
   */
  async getLastEmailSent() {
    return (
      this.#store
        .filter((item) => item.emailSentAt)
        // sort by emailSentAt desc
        .sort((a, b) => b.emailSentAt.valueOf() - a.emailSentAt.valueOf())
        // if we end up with more values with the same datetime, pick the highest value
        .sort((a, b) => b.value - a.value)[0]
    );
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone[]>}
   */
  async getAllByType(type, currency = 'usd') {
    if (type === 'arr') {
      return (
        this.#store
          .filter((item) => item.type === type && item.currency === currency)
          // sort by created at desc
          .sort((a, b) => b.createdAt.valueOf() - a.createdAt.valueOf())
          // sort by highest value
          .sort((a, b) => b.value - a.value)
      );
    } else {
      return (
        this.#store
          .filter((item) => item.type === type)
          // sort by created at desc
          .sort((a, b) => b.createdAt.valueOf() - a.createdAt.valueOf())
          // sort by highest value
          .sort((a, b) => b.value - a.value)
      );
    }
  }
};
