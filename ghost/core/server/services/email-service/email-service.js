/* eslint-disable no-unused-vars */

/**
 * @typedef {object} Post
 * @typedef {object} Email
 * @typedef {object} LimitService
 * @typedef {{checkVerificationRequired(options?: {newsletterSend?: boolean}): Promise<boolean>}} VerificationTrigger
 * @typedef {import ('./domain-warming-service').DomainWarmingService} DomainWarmingService
 *
 * @typedef {object} EmailPreflight - Validation result from a pre-save checkCanSendEmail call
 * @property {object} newsletter
 * @property {string} emailRecipientFilter
 * @property {number} emailCount
 * @property {number} [csdEmailCount] - How many to send from the warming domain, when domain warming is enabled
 */

const BatchSendingService = require('./batch-sending-service');
const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const EmailRenderer = require('./email-renderer');
const EmailSegmenter = require('./email-segmenter');
const SendingService = require('./sending-service');
const { isSendablePostStatus } = require('./send-eligibility');
const logging = require('@tryghost/logging');
const { escapeExpression } = require('handlebars');

const messages = {
  archivedNewsletterError: 'Cannot send email to archived newsletters',
  missingNewsletterError: 'The post does not have a newsletter relation',
  emailSendingDisabled: `Email sending is temporarily disabled because your account is currently in review. You should have an email about this from us already, but you can also reach us any time at support@ghost.org`,
  retryEmailStatusError: 'Can only retry emails for published posts',
  retryEmailNotFailed: 'Only failed emails can be retried',
  retryEmailUnknownOutcome: 'Cannot retry email because the delivery outcome is unknown',
  postChangedWhilePublishing: 'The post was changed while it was being published, please try again',
};

// Non-terminal email statuses, both of which the boot scanner recovers.
const RESUMABLE_EMAIL_STATUSES = ['pending', 'submitting'];

const RETRY_UNKNOWN_OUTCOME_CODE = 'EMAIL_RETRY_UNKNOWN_OUTCOME';
const RETRY_NOT_FAILED_CODE = 'BULK_EMAIL_RETRY_NOT_FAILED';

class EmailService {
  #batchSendingService;
  #sendingService;
  #sendingStatusService;
  #models;
  #settingsCache;
  #emailRenderer;
  #emailSegmenter;
  #limitService;
  #membersRepository;
  #verificationTrigger;
  #emailAnalyticsJobs;
  #domainWarmingService;
  #config;

  /**
   *
   * @param {object} dependencies
   * @param {BatchSendingService} dependencies.batchSendingService
   * @param {SendingService} dependencies.sendingService
   * @param {import('./sending-status-service').SendingStatusService} dependencies.sendingStatusService
   * @param {object} dependencies.models
   * @param {object} dependencies.models.Email
   * @param {object} [dependencies.models.EmailBatch] - Required for resumeInterruptedSends breadcrumbs
   * @param {object} dependencies.settingsCache
   * @param {EmailRenderer} dependencies.emailRenderer
   * @param {EmailSegmenter} dependencies.emailSegmenter
   * @param {LimitService} dependencies.limitService
   * @param {object} dependencies.membersRepository
   * @param {VerificationTrigger} dependencies.verificationTrigger
   * @param {object} dependencies.emailAnalyticsJobs
   * @param {DomainWarmingService} dependencies.domainWarmingService
   * @param {object} [dependencies.config] - Config service for reading host settings
   */
  constructor({
    batchSendingService,
    sendingService,
    sendingStatusService,
    models,
    settingsCache,
    emailRenderer,
    emailSegmenter,
    limitService,
    membersRepository,
    verificationTrigger,
    emailAnalyticsJobs,
    domainWarmingService,
    config,
  }) {
    this.#batchSendingService = batchSendingService;
    this.#models = models;
    this.#settingsCache = settingsCache;
    this.#emailRenderer = emailRenderer;
    this.#emailSegmenter = emailSegmenter;
    this.#limitService = limitService;
    this.#membersRepository = membersRepository;
    this.#sendingService = sendingService;
    this.#sendingStatusService = sendingStatusService;
    this.#verificationTrigger = verificationTrigger;
    this.#emailAnalyticsJobs = emailAnalyticsJobs;
    this.#domainWarmingService = domainWarmingService;
    this.#config = config;
  }

  /**
   * @private
   */
  async checkLimits(addedCount = 0) {
    // Check host limit for allowed member count and throw error if over limit
    // - do this even if it's a retry so that there's no way around the limit
    if (this.#limitService.isLimited('members')) {
      await this.#limitService.errorIfIsOverLimit('members');
    }

    // Check host limit for disabled emails or going over emails limit
    if (this.#limitService.isLimited('emails')) {
      await this.#limitService.errorIfWouldGoOverLimit('emails', { addedCount });
    }

    // Check if email verification is required
    if (await this.#verificationTrigger.checkVerificationRequired({ newsletterSend: true })) {
      const customMessage = this.#config?.get(
        'hostSettings:emailVerification:emailSendingDisabledMessage',
      );
      throw new errors.HostLimitError({
        message: customMessage || tpl(messages.emailSendingDisabled),
        code: 'EMAIL_VERIFICATION_NEEDED',
      });
    }
  }

  /**
   * Pre-check if email sending would be allowed before making any post changes.
   * This validates limits and verification requirements early to avoid leaving
   * posts in a stuck "sent" state if email creation would fail.
   *
   * @param {object} newsletter - The newsletter model to send to
   * @param {string} emailRecipientFilter - The recipient filter for the email
   * @returns {Promise<{emailCount: number, csdEmailCount?: number}>} The recipient counts if checks pass, throws if email cannot be sent
   */
  async checkCanSendEmail(newsletter, emailRecipientFilter) {
    if (!newsletter) {
      throw new errors.EmailError({
        message: tpl(messages.missingNewsletterError),
      });
    }

    if (newsletter.get('status') !== 'active') {
      // A post might have been scheduled to an archived newsletter.
      // Don't send it (people can't unsubscribe any longer).
      throw new errors.BadRequestError({
        message: tpl(messages.archivedNewsletterError),
      });
    }

    const emailCount = await this.#emailSegmenter.getMembersCount(newsletter, emailRecipientFilter);
    await this.checkLimits(emailCount);

    const csdEmailCount = this.#domainWarmingService.isEnabled()
      ? await this.#domainWarmingService.getWarmupLimit(emailCount)
      : undefined; // Undefined here means domain warming was not used -- distinct from 0

    return { emailCount, csdEmailCount };
  }

  /**
   * Creates the pending email for a post being published, from the checks `checkCanSendEmail`
   * ran before the save. Schedule it with `scheduleEmail` once the post and email have committed.
   *
   * It runs no other queries, because the transaction saving the post holds a connection, and
   * on SQLite the only one.
   *
   * @param {Post} post
   * @param {object} options
   * @param {EmailPreflight|null} options.preflight
   * @param {object} [options.transacting]
   * @returns {Promise<Email>}
   */
  async createEmail(post, { preflight, transacting }) {
    const { newsletter, emailRecipientFilter, emailCount, csdEmailCount } = preflight ?? {};

    // Only a concurrent edit can save a newsletter or audience other than the one checked
    if (
      !newsletter ||
      post.get('newsletter_id') !== newsletter.id ||
      post.get('email_recipient_filter') !== emailRecipientFilter
    ) {
      throw new errors.UpdateCollisionError({
        message: tpl(messages.postChangedWhilePublishing),
      });
    }

    return this.#models.Email.add(
      {
        post_id: post.id,
        newsletter_id: newsletter.id,
        status: 'pending',
        submitted_at: new Date(),
        track_opens: !!this.#settingsCache.get('email_track_opens'),
        track_clicks: !!this.#settingsCache.get('email_track_clicks'),
        feedback_enabled: !!newsletter.get('feedback_enabled'),
        recipient_filter: emailRecipientFilter,
        subject: this.#emailRenderer.getSubject(post),
        from: this.#emailRenderer.getFromAddress(post, newsletter),
        replyTo: this.#emailRenderer.getReplyToAddress(post, newsletter),
        email_count: emailCount,
        preflight_email_count: emailCount,
        csd_email_count: csdEmailCount,
        source: post.get('lexical') || post.get('mobiledoc'),
        source_type: post.get('lexical') ? 'lexical' : 'mobiledoc',
      },
      { transacting },
    );
  }

  /**
   * Starts sending a committed pending email. A scheduling failure is saved on the email.
   *
   * @param {Email} email
   * @returns {Promise<Email>}
   */
  async scheduleEmail(email) {
    try {
      await this.#batchSendingService.scheduleEmail(email);
    } catch (e) {
      await email.save(
        {
          status: 'failed',
          error: e.message || 'Something went wrong while scheduling the email',
        },
        { patch: true },
      );
    }

    // make sure recurring background analytics jobs are running once we have emails
    try {
      await this.#emailAnalyticsJobs.scheduleRecurringNewslettersJob(true);
    } catch (e) {
      logging.error(e);
    }

    return email;
  }

  /**
   * Boot-time scanner: recovers newsletter emails a previous container left without work.
   * Two shapes, both resumed through the normal emailJob path:
   *   - `submitting` — the send was cut off mid-flight; batches may be in any state.
   *   - `pending` — either dispatch was dropped from the in-memory job queue before the job
   *     ever started, so no batch work exists, or shutdown stopped the send partway and
   *     returned it to `pending`, so batches may already be submitted, failed or left
   *     `submitting`. Integrity failures are never returned to `pending`; they fail the email.
   * Iterates sequentially; one failure does not skip others. Rows older than the configured
   * max-age are flipped to `failed` (not resumed) so stale content does not get sent to
   * current members.
   */
  async resumeInterruptedSends() {
    const maxAgeMs = this.#config.get('bulkEmail:resumeMaxAgeMs');
    const cutoffIso = new Date(Date.now() - maxAgeMs).toISOString();

    // Stale rows: too old to safely resume. Flip to `failed` so they surface in admin UI
    // for operator review instead of being silently stuck in their current status forever.
    const stale = await this.#models.Email.findAll({
      filter: `status:[${RESUMABLE_EMAIL_STATUSES.join(',')}]+created_at:<'${cutoffIso}'`,
    });
    for (const email of stale.models) {
      try {
        const locked = await this.#batchSendingService.updateStatusLock(
          this.#models.Email,
          email.id,
          'failed',
          [email.get('status')],
        );
        if (locked) {
          logging.warn(
            `Email resume: ${email.id} created_at=${email.get('created_at') && new Date(email.get('created_at')).toISOString()} exceeds max age (${maxAgeMs}ms) — flipped to failed for operator review`,
          );
        }
      } catch (e) {
        logging.error(e);
      }
    }

    // Fresh rows: within the cutoff. Resume through the normal emailJob path.
    const fresh = await this.#models.Email.findAll({
      filter: `status:[${RESUMABLE_EMAIL_STATUSES.join(',')}]+created_at:>'${cutoffIso}'`,
    });
    if (stale.models.length === 0 && fresh.models.length === 0) {
      return;
    }
    if (fresh.models.length > 0) {
      logging.info(
        `Email resume: found ${fresh.models.length} pending or submitting email(s) within max age (${maxAgeMs}ms)`,
      );
    }

    for (const email of fresh.models) {
      try {
        await this.#resumeOneEmail(email);
      } catch (e) {
        logging.error(e);
      }
    }

    logging.info(
      `Email resume scan complete: ${stale.models.length} stale email(s) flipped to failed, ${fresh.models.length} fresh email(s) rescheduled`,
    );
  }

  async #resumeOneEmail(email) {
    const status = email.get('status');
    const post = await email.getLazyRelation('post');
    const postStatus = post ? post.get('status') : null;
    const sendable = isSendablePostStatus(postStatus);

    if (!sendable) {
      // Parent post was unpublished or deleted while the email was in flight.
      // Can't resume — mark the email as failed so it stops showing as unsent.
      const locked = await this.#batchSendingService.updateStatusLock(
        this.#models.Email,
        email.id,
        'failed',
        [status],
      );
      if (locked) {
        logging.warn(
          `Email resume: ${email.id} parent post status=${postStatus} is not sendable — marked email as failed`,
        );
      }
      return;
    }

    // `pending` is already what emailJob's status lock (['pending', 'failed']) admits, so
    // only `submitting` needs flipping. If updateStatusLock returns undefined, another path
    // raced us — leave it to whoever won.
    if (status === 'submitting') {
      const locked = await this.#batchSendingService.updateStatusLock(
        this.#models.Email,
        email.id,
        'pending',
        ['submitting'],
      );
      if (!locked) {
        logging.info(
          `Email resume: ${email.id} status changed before lock could be taken — skipping`,
        );
        return;
      }
    }

    // Structured breadcrumb so post-incident timing/batch state is recoverable from logs.
    const breadcrumb = await this.#buildResumeBreadcrumb(email);
    logging.warn(`Email resume: scheduling ${email.id} for re-send ${JSON.stringify(breadcrumb)}`);

    // Skip checkLimits — this email already passed limits when first sent. The job keeps
    // the email's original request time, so it measures the same age the scan just checked.
    await this.#batchSendingService.scheduleEmail(email, {
      requestedAt: new Date(email.get('created_at')),
    });
  }

  async #buildResumeBreadcrumb(email) {
    const counts = {};
    let latestStatusWrite = email.get('updated_at') || email.get('created_at');
    if (this.#models.EmailBatch) {
      try {
        const batches = await this.#models.EmailBatch.findAll({
          filter: `email_id:'${email.id}'`,
        });
        for (const batch of batches.models || batches) {
          const status = batch.get('status');
          counts[status] = (counts[status] || 0) + 1;
          const updatedAt = batch.get('updated_at');
          if (updatedAt && (!latestStatusWrite || updatedAt > latestStatusWrite)) {
            latestStatusWrite = updatedAt;
          }
        }
      } catch (e) {
        // Breadcrumb is best-effort; never block resume on it.
        logging.warn(`Email resume: could not build breadcrumb for ${email.id}: ${e.message}`);
      }
    }
    const msSinceLastStatusWrite = latestStatusWrite
      ? Date.now() - new Date(latestStatusWrite).getTime()
      : null;
    const targetDeliveryWindowMs = this.#config?.get?.('bulkEmail:targetDeliveryWindow') ?? 0;
    return {
      email_id: email.id,
      post_id: email.get('post_id'),
      batch_counts_by_status: counts,
      ms_since_last_status_write: msSinceLastStatusWrite,
      target_delivery_window_ms: targetDeliveryWindowMs,
    };
  }

  async retryEmail(email) {
    // Block accidentaly retrying non-published posts (can happen due to bugs in frontend)
    const post = await email.getLazyRelation('post');
    if (!isSendablePostStatus(post.get('status'))) {
      throw new errors.IncorrectUsageError({
        message: tpl(messages.retryEmailStatusError),
      });
    }

    await this.checkCanRetryEmail(email.id);

    await this.checkLimits();

    // Claim the retry in the database: another request may have already scheduled
    // this email since the caller loaded its failed model. Refresh inside that
    // transaction for database-normalized API timestamps: a failed read must
    // roll back the claim rather than leave an unscheduled pending email.
    const pendingEmail = await this.#batchSendingService.updateStatusLock(
      this.#models.Email,
      email.id,
      'pending',
      ['failed'],
      { autoRefresh: true },
    );
    if (!pendingEmail) {
      throw new errors.BadRequestError({
        message: tpl(messages.retryEmailNotFailed),
        code: RETRY_NOT_FAILED_CODE,
      });
    }

    try {
      await this.#batchSendingService.scheduleEmail(pendingEmail);
    } catch (e) {
      await pendingEmail.save({ status: 'failed' }, { patch: true });
      throw e;
    }
    return pendingEmail;
  }

  /**
   * Validates retry eligibility before a retry is queued.
   * @param {string} emailId
   * @returns {Promise<void>}
   */
  async checkCanRetryEmail(emailId) {
    // Re-read persisted state: the caller's email or eligibility can be stale.
    const eligibility = await this.#sendingStatusService.retryEligibilityFor(emailId);
    if (eligibility === 'not-failed') {
      throw new errors.BadRequestError({
        message: tpl(messages.retryEmailNotFailed),
        code: RETRY_NOT_FAILED_CODE,
      });
    }
    if (eligibility === 'unknown-outcome') {
      throw new errors.BadRequestError({
        message: tpl(messages.retryEmailUnknownOutcome),
        code: RETRY_UNKNOWN_OUTCOME_CODE,
      });
    }
  }

  /**
   * @param {import('./jobs/send-email-job').default} job
   */
  /**
   * @returns {Promise<void | 'interrupted'>} 'interrupted' when shutdown stopped the send
   */
  async handleSendEmailJob(job) {
    return this.#batchSendingService.emailJob({
      emailId: job.emailId,
      requestedAt: job.requestedAt,
    });
  }

  /**
   * @params {string|null} [audienceStatus] - the audience's free/paid status
   *   ('status:free' / 'status:-free'), see EmailRenderer#describeSegment
   * @return {import('./email-renderer').MemberLike}
   */
  getDefaultExampleMember(audienceStatus) {
    /**
     * @type {import('./email-renderer').MemberLike}
     */
    return {
      id: 'example-id',
      uuid: 'example-uuid',
      email: 'jamie@example.com',
      name: 'Jamie Larson',
      createdAt: new Date(),
      status: audienceStatus === 'status:free' ? 'free' : 'paid',
      subscriptions:
        audienceStatus === 'status:free'
          ? []
          : [
              {
                cancel_at_period_end: false,
                trial_end_at: null,
                current_period_end: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
                status: 'active',
              },
            ],
      tiers: [],
    };
  }

  /**
   * @private
   * @param {string} [email] (optional) Search for a member with this email address and use it as the example. If not found, defaults to the default but still uses the provided email address.
   * @param {string|null} [audienceStatus] (optional) The audience's free/paid status, see EmailRenderer#describeSegment
   * @return {Promise<import('./email-renderer').MemberLike>}
   */
  async getExampleMember(email, audienceStatus) {
    /**
     * @type {import('./email-renderer').MemberLike}
     */
    const exampleMember = this.getDefaultExampleMember(audienceStatus);

    // fetch any matching members so that replacements use expected values
    if (email) {
      const member = await this.#membersRepository.get({ email });
      if (member) {
        exampleMember.id = member.id;
        exampleMember.uuid = member.get('uuid');
        exampleMember.email = member.get('email');
        exampleMember.name = member.get('name');
        exampleMember.createdAt = member.get('created_at');

        if (audienceStatus === 'status:-free' && member.get('status') !== 'free') {
          // Make sure the example member matches the chosen segment (otherwise we'll send an email to free segment, but include a paid member details, which looks like a bug)
          exampleMember.status = member.get('status');
          const subscriptions = (await member.getLazyRelation('stripeSubscriptions')).toJSON();
          exampleMember.subscriptions = subscriptions;

          const tiers = (await member.getLazyRelation('products')).toJSON();
          exampleMember.tiers = tiers;
        }
      } else {
        exampleMember.name = ''; // Force empty name to simulate name fallbacks
        exampleMember.email = email;
      }
    }

    return exampleMember;
  }

  /**
   * Do a manual replacement of tokens with values for a member (normally only used for previews)
   *
   * @param {string} htmlOrPlaintext
   * @param {import('./email-renderer').ReplacementDefinition[]} replacements
   * @param {import('./email-renderer').MemberLike} member
   * @param {'html'|'plaintext'} [format]
   * @return {string}
   */
  replaceDefinitions(htmlOrPlaintext, replacements, member, format) {
    if (!replacements.length) {
      return htmlOrPlaintext;
    }
    const getToken = (def) =>
      (format === 'html' ? def.htmlToken : format === 'plaintext' ? def.plaintextToken : null) ??
      def.token;
    const values = replacements.map((def) => {
      const value = def.getValue(member);
      return {
        token: getToken(def),
        value:
          format === 'html' && !def.trusted && typeof value === 'string'
            ? escapeExpression(value)
            : value,
      };
    });
    const tokens = new RegExp(values.map(({ token }) => `(?:${token.source})`).join('|'), 'g');

    // Only match the original body, never placeholders inside inserted member data.
    return htmlOrPlaintext.replace(tokens, (match) => {
      for (const { token, value } of values) {
        if (match.search(token) !== -1) {
          return value;
        }
      }
      return match;
    });
  }

  /**
   *
   * @param {*} post
   * @param {*} newsletter
   * @param {'free'|'paid'|null} memberStatus
   * @param {string} [memberTier] - narrow the paid audience to a single tier
   * @returns {Promise<{subject: string, html: string, plaintext: string}>} Email preview
   */
  async previewEmail(post, newsletter, memberStatus, memberTier) {
    const renderSegment = this.#emailRenderer.getSegmentForAudience(post, memberStatus, memberTier);
    const audience = this.#emailRenderer.describeSegment(post, renderSegment);
    const exampleMember = await this.getExampleMember(null, audience.status);

    const subject = this.#emailRenderer.getSubject(post);
    const { html, plaintext, replacements } = await this.#emailRenderer.renderBody(
      post,
      newsletter,
      renderSegment,
      { clickTrackingEnabled: false },
    );

    return {
      subject,
      html: this.replaceDefinitions(html, replacements, exampleMember, 'html'),
      plaintext: this.replaceDefinitions(plaintext, replacements, exampleMember, 'plaintext'),
    };
  }

  /**
   *
   * @param {*} post
   * @param {*} newsletter
   * @param {'free'|'paid'|null} memberStatus
   * @param {string[]} emails
   * @param {string} [memberTier] - narrow the paid audience to a single tier
   */
  async sendTestEmail(post, newsletter, memberStatus, emails, memberTier) {
    const renderSegment = this.#emailRenderer.getSegmentForAudience(post, memberStatus, memberTier);
    const audience = this.#emailRenderer.describeSegment(post, renderSegment);

    const members = [];
    for (const email of emails) {
      members.push(await this.getExampleMember(email, audience.status));
    }

    await this.#sendingService.send(
      {
        post,
        newsletter,
        segment: renderSegment,
        members,
        emailId: null,
      },
      {
        clickTrackingEnabled: false,
        openTrackingEnabled: false,
        isTestEmail: true,
      },
    );
  }
}

module.exports = EmailService;
module.exports.RETRY_UNKNOWN_OUTCOME_CODE = RETRY_UNKNOWN_OUTCOME_CODE;
module.exports.RETRY_NOT_FAILED_CODE = RETRY_NOT_FAILED_CODE;
