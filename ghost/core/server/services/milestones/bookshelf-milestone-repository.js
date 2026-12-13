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
   * @param {object} [transacting]
   * @returns {Promise<void>}
   */
  async #store(milestone, transacting) {
    const data = {
      id: milestone.id.toHexString(),
      type: milestone.type,
      value: milestone.value,
      currency: milestone?.currency,
      created_at: milestone?.createdAt,
      email_sent_at: milestone?.emailSentAt,
    };

    const existing = await this.#MilestoneModel.findOne(
      { id: data.id },
      { require: false, transacting },
    );

    if (!existing) {
      await this.#MilestoneModel.add(data, { transacting });
    } else {
      await this.#MilestoneModel.edit(data, {
        id: data.id,
        transacting,
      });
    }
  }

  /**
   * @param {Milestone} milestone
   * @returns {Promise<void>}
   */
  async save(milestone) {
    await this.#store(milestone);

    for (const event of milestone.events) {
      this.#DomainEvents.dispatch(event);
    }
  }

  /**
   * Reads what is stored for a type, and saves the milestones `decide` returns for it.
   * Only one call runs at a time for a site, so two Ghosts cannot both add a milestone.
   *
   * @param {'arr'|'members'} type
   * @param {string|null} currency
   * @param {import('./milestones-service').DecideMilestones} decide
   *
   * @returns {Promise<boolean>} false when `decide` could not tell, and nothing was saved
   */
  async addMilestones(type, currency, decide) {
    const added = await this.#MilestoneModel.transaction(async (transacting) => {
      // The milestones table can be empty, so it has no row of its own to lock. Every
      // site has this setting, and nothing changes its value. Automation edits and label
      // deletion lock it too, so they and this call may briefly wait for each other.
      // It comes first: a read before it could miss what another call stored.
      await transacting('settings').where('key', 'site_uuid').forUpdate().first('id');

      const milestones = await this.#getAllByType(type, currency, transacting);
      const lastEmailSent = await this.#getLastEmailSent(transacting);
      const decided = decide({ milestones, lastEmailSent });

      if (!decided) {
        return null;
      }

      const stored = [];

      for (const data of decided) {
        const milestone = await Milestone.create(data);

        await this.#store(milestone, transacting);
        stored.push(milestone);
      }

      return stored;
    });

    if (!added) {
      return false;
    }

    for (const milestone of added) {
      for (const event of milestone.events) {
        this.#DomainEvents.dispatch(event);
      }
    }

    return true;
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} [currency]
   *
   * @returns {Promise<Milestone[]>}
   */
  async getAllByType(type, currency = 'usd') {
    return this.#getAllByType(type, currency);
  }

  /**
   * @param {'arr'|'members'} type
   * @param {string} currency
   * @param {object} [transacting]
   *
   * @returns {Promise<Milestone[]>}
   */
  async #getAllByType(type, currency, transacting) {
    let milestone = null;

    if (type === 'arr') {
      milestone = await this.#MilestoneModel.findAll(
        {
          filter: f.and(f.eq('currency', currency), f.eq('type', 'arr')),
          order: 'created_at ASC, value DESC',
          transacting,
        },
        { require: false },
      );
    } else {
      milestone = await this.#MilestoneModel.findAll(
        { filter: f.eq('type', 'members'), order: 'created_at ASC, value DESC', transacting },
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
    return this.#getLastEmailSent();
  }

  /**
   * @param {object} [transacting]
   *
   * @returns {Promise<Milestone|null>}
   */
  async #getLastEmailSent(transacting) {
    const milestone = await this.#MilestoneModel.findAll(
      { filter: f.ne('email_sent_at', null), transacting },
      { require: false },
    );

    if (!milestone || !milestone?.models?.length) {
      return null;
    }

    // findAll ignores `order`, so pick the latest email here; the highest value wins a tie
    const [lastEmailSent] = [...milestone.models].sort((a, b) => {
      return (
        b.get('email_sent_at').valueOf() - a.get('email_sent_at').valueOf() ||
        b.get('value') - a.get('value')
      );
    });

    return this.#modelToMilestone(lastEmailSent);
  }
};
