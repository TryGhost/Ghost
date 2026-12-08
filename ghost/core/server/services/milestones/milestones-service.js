/**
 * @typedef {import('./milestone')} Milestone
 */

/**
 * @typedef {object} IMilestoneRepository
 * @prop {(milestone: Milestone) => Promise<void>} save
 * @prop {(type: 'arr'|'members', currency: string|null, decide: DecideMilestones) => Promise<boolean>} addMilestones
 * @prop {(type: 'arr'|'members', [currency]: string|null) => Promise<Milestone>} getLatestByType
 * @prop {() => Promise<Milestone>} getLastEmailSent
 * @prop {(type: 'arr'|'members', [currency]: string|null) => Promise<Milestone[]>} getAllByType
 */

/**
 * @typedef {object} StoredMilestones
 * @prop {Milestone[]} milestones the milestones of one type, highest value first
 * @prop {Milestone|null} [lastEmailSent]
 */

/**
 * @typedef {object} NewMilestone
 * @prop {'arr'|'members'} type
 * @prop {number} value
 * @prop {string|null} currency
 * @prop {{currentValue: number, reason?: string}} meta
 * @prop {Date} [emailSentAt]
 */

/**
 * Answers with the milestones to add, or with null when it cannot tell without
 * knowing more. It must not wait for anything: a repository may call it while it
 * holds its only database connection.
 *
 * @typedef {(stored: StoredMilestones) => NewMilestone[]|null} DecideMilestones
 */

/**
 * @typedef {object} IQueries
 * @prop {() => Promise<number>} getMembersCount
 * @prop {() => Promise<object>} getARR
 * @prop {() => Promise<boolean>} hasImportedMembersInPeriod
 * @prop {() => Promise<string>} getDefaultCurrency
 */

/**
 * @typedef {object} milestonesConfig
 * @prop {Array<object>} milestonesConfig.arr
 * @prop {string} milestonesConfig.arr.currency
 * @prop {number[]} milestonesConfig.arr.values
 * @prop {number[]} milestonesConfig.members
 * @prop {number} milestonesConfig.minDaysSinceLastEmail
 */

module.exports = class MilestonesService {
  /** @type {IMilestoneRepository} */
  #repository;

  /**
   * @type {milestonesConfig} */
  #milestonesConfig;

  /** @type {IQueries} */
  #queries;

  /**
   * @param {object} deps
   * @param {IMilestoneRepository} deps.repository
   * @param {milestonesConfig} deps.milestonesConfig
   * @param {IQueries} deps.queries
   */
  constructor(deps) {
    this.#milestonesConfig = deps.milestonesConfig;
    this.#queries = deps.queries;
    this.#repository = deps.repository;
  }

  /**
   *
   * @param {number[]} goalValues
   * @param {number} current
   *
   * @returns {number[]}
   */
  #getMatchedMilestones(goalValues, current) {
    // return all achieved milestones and sort by value ascending
    return goalValues.filter((value) => current >= value).sort((a, b) => a - b);
  }

  /**
   * @param {Milestone|null|undefined} lastMilestoneSent
   * @param {boolean} hasMembersImported
   *
   * @returns {{shouldSendEmail: boolean, reason: string}}
   */
  #shouldSendEmail(lastMilestoneSent, hasMembersImported) {
    let emailTooSoon = false;
    let reason = null;
    // Two cases in which we don't want to send an email
    // 1. There has been an import of members within the last week
    // 2. The last email has been sent less than two weeks ago
    if (lastMilestoneSent) {
      const differenceInTime =
        new Date().getTime() - new Date(lastMilestoneSent.emailSentAt).getTime();
      const differenceInDays = differenceInTime / (1000 * 3600 * 24);

      emailTooSoon = differenceInDays <= this.#milestonesConfig.minDaysSinceLastEmail;
    }

    const shouldSendEmail = !emailTooSoon && !hasMembersImported;

    if (!shouldSendEmail) {
      reason = hasMembersImported ? 'import' : 'email';
    }

    return { shouldSendEmail, reason };
  }

  /**
   * Works out which achieved milestones are missing from the stored ones, and
   * whether the highest of them gets an email.
   *
   * @param {object} achieved
   * @param {'arr'|'members'} achieved.type
   * @param {string|null} achieved.currency
   * @param {number[]} achieved.values ascending
   * @param {number} achieved.currentValue
   * @param {StoredMilestones} stored
   * @param {boolean} [hasMembersImported] left out until an email turns out to be possible
   *
   * @returns {NewMilestone[]|null} null when an email is possible and `hasMembersImported` is not known
   */
  #decideMilestones({ type, currency, values, currentValue }, stored, hasMembersImported) {
    // We do not send an email when no previous milestones exist
    const isInitialRun = stored.milestones.length === 0;
    const latestMilestone = stored.milestones[0];
    const highestAchievedMilestone = Math.max(...values);
    const milestones = [];
    const existingValues = new Set(stored.milestones.map((milestone) => milestone.value));

    for (const value of values) {
      // Ensure the milestone doesn't already exist
      if (existingValues.has(value)) {
        continue;
      }

      existingValues.add(value);

      const meta = { currentValue };
      let emailSentAt;

      if (isInitialRun) {
        // No milestones have been saved yet, don't send an email
        // for the first initial run
        meta.reason = 'initial';
      } else if (value <= latestMilestone.value || value < highestAchievedMilestone) {
        // The highest achieved milestone is higher than the current on hand.
        // Do not send an email, but save it.
        meta.reason = 'skipped';
      } else {
        if (hasMembersImported === undefined) {
          return null;
        }

        const { shouldSendEmail, reason } = this.#shouldSendEmail(
          stored.lastEmailSent,
          hasMembersImported,
        );

        if (shouldSendEmail) {
          emailSentAt = new Date();
        }

        if (reason) {
          meta.reason = reason;
        }
      }

      milestones.push({ value, type, currency, meta, emailSentAt });
    }

    return milestones;
  }

  /**
   * @param {object} achieved
   * @param {'arr'|'members'} achieved.type
   * @param {string|null} achieved.currency
   * @param {number[]} achieved.values ascending
   * @param {number} achieved.currentValue
   *
   * @returns {Promise<void>}
   */
  async #addMilestones(achieved) {
    const { type, currency } = achieved;
    const decided = await this.#repository.addMilestones(type, currency, (stored) =>
      this.#decideMilestones(achieved, stored),
    );

    if (!decided) {
      // Only now is an email possible. The import check reads a large table, so it is
      // left until here, and it runs before the repository is asked again.
      const hasMembersImported = Boolean(await this.#queries.hasImportedMembersInPeriod());

      await this.#repository.addMilestones(type, currency, (stored) =>
        this.#decideMilestones(achieved, stored, hasMembersImported),
      );
    }
  }

  /**
   * @returns {Promise<Milestone>}
   */
  async #runARRQueries() {
    // Fetch the current data from queries
    const currentARR = await this.#queries.getARR();
    const defaultCurrency = await this.#queries.getDefaultCurrency();

    // Check the definitions in the milestonesConfig
    const arrMilestoneSettings = this.#milestonesConfig.arr;
    const supportedCurrencies = arrMilestoneSettings.map((setting) => setting.currency);

    // First check the currency matches
    if (currentARR.length) {
      const currentARRForCurrency = currentARR.filter(
        (arr) => arr.currency === defaultCurrency && supportedCurrencies.includes(defaultCurrency),
      )[0];
      const milestonesForCurrency = arrMilestoneSettings.filter(
        (milestoneSetting) => milestoneSetting.currency === defaultCurrency,
      )[0];

      if (milestonesForCurrency && currentARRForCurrency) {
        // get all milestones that have been achieved
        const achievedMilestones = this.#getMatchedMilestones(
          milestonesForCurrency.values,
          currentARRForCurrency.arr,
        );

        await this.#addMilestones({
          type: 'arr',
          currency: defaultCurrency,
          values: achievedMilestones,
          currentValue: currentARRForCurrency.arr,
        });

        return await this.#repository.getLatestByType('arr', defaultCurrency);
      }
    }
  }

  /**
   * @returns {Promise<Milestone>}
   */
  async #runMemberQueries() {
    // Fetch the current data
    const membersCount = await this.#queries.getMembersCount();

    // Check the definitions in the milestonesConfig
    const membersMilestones = this.#milestonesConfig.members;

    // get the closest milestone we're over now
    const achievedMilestones = this.#getMatchedMilestones(membersMilestones, membersCount);

    await this.#addMilestones({
      type: 'members',
      currency: null,
      values: achievedMilestones,
      currentValue: membersCount,
    });

    if (achievedMilestones.length) {
      return await this.#repository.getLatestByType('members', null);
    }
  }

  /**
   * @param {'arr'|'members'} type
   *
   * @returns {Promise<Milestone>}
   */
  async checkMilestones(type) {
    if (type === 'arr') {
      return await this.#runARRQueries();
    }

    return await this.#runMemberQueries();
  }
};
