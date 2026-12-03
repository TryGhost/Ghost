const ProcessWebmentionJob = require('./process-webmention-job').default;

module.exports = class MentionController {
  /** @type {import('@tryghost/logging').GhostLogger} */
  #logging;

  /** @type {import('./mentions-api')} */
  #api;

  /** @type {import('../jobs-service/jobs-service').JobsService} */
  #jobsService;

  /**
   * @param {object} deps
   * @param {import('@tryghost/logging').GhostLogger} deps.logging
   * @param {import('./mentions-api')} deps.api
   * @param {import('../jobs-service/jobs-service').JobsService} deps.jobsService
   */
  constructor({ logging, api, jobsService }) {
    this.#logging = logging;
    this.#api = api;
    this.#jobsService = jobsService;
  }

  /**
   * @param {import('@tryghost/api-framework').Frame} frame
   * @returns {Promise<void>}
   */
  async receive(frame) {
    this.#logging.info('[Webmention] ' + JSON.stringify(frame.data));
    const { source, target } = frame.data;
    await this.#jobsService.dispatch(new ProcessWebmentionJob({ source, target }));
  }

  /**
   * @param {import('./process-webmention-job').default} job
   * @returns {Promise<void>}
   */
  async processWebmention({ source, target }) {
    try {
      await this.#api.processWebmention({
        source: new URL(source),
        target: new URL(target),
      });
    } catch (err) {
      this.#logging.error(err, '[Webmention] Failed processing webmention');
    }
  }
};
