const Milestone = require('./milestone');

/**
 * @typedef {object} IMilestoneRepository
 * @prop {(milestone: Milestone) => Promise<void>} save
 * @prop {(type: 'arr'|'members', currency: string|null, decide: DecideMilestones) => Promise<void>} addMilestones
 * @prop {(arr: number, [currency]: string|null) => Promise<Milestone>} getByARR
 * @prop {(count: number) => Promise<Milestone>} getByCount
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
 * @typedef {(stored: StoredMilestones) => Promise<Milestone[]>} DecideMilestones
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
   * @param {Milestone|null} [lastMilestoneSent]
   *
   * @returns {Promise<{shouldSendEmail: boolean, reason: string}>}
   */
  async #shouldSendEmail(lastMilestoneSent) {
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

    const hasMembersImported = await this.#queries.hasImportedMembersInPeriod();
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
   *
   * @returns {Promise<Milestone[]>}
   */
  async #decideMilestones({ type, currency, values, currentValue }, stored) {
    // We do not send an email when no previous milestones exist
    const isInitialRun = stored.milestones.length === 0;
    const latestMilestone = stored.milestones[0];
    const highestAchievedMilestone = Math.max(...values);
    const milestones = [];

    for (const value of values) {
      // Ensure the milestone doesn't already exist
      if (stored.milestones.some((milestone) => milestone.value === value)) {
        continue;
      }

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
        const { shouldSendEmail, reason } = await this.#shouldSendEmail(stored.lastEmailSent);

        if (shouldSendEmail) {
          emailSentAt = new Date();
        }

        if (reason) {
          meta.reason = reason;
        }
      }

      milestones.push(await Milestone.create({ value, type, currency, meta, emailSentAt }));
    }

    return milestones;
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

        await this.#repository.addMilestones('arr', defaultCurrency, (stored) =>
          this.#decideMilestones(
            {
              type: 'arr',
              currency: defaultCurrency,
              values: achievedMilestones,
              currentValue: currentARRForCurrency.arr,
            },
            stored,
          ),
        );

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

    await this.#repository.addMilestones('members', null, (stored) =>
      this.#decideMilestones(
        { type: 'members', currency: null, values: achievedMilestones, currentValue: membersCount },
        stored,
      ),
    );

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
