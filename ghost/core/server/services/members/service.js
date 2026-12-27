const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const ObjectId = require('bson-objectid').default;
const { fromDatabaseDate } = require('#support/database');
const MembersSSR = require('./members-ssr');
const db = require('../../data/db');
const MembersConfigProvider = require('./members-config-provider');
const { makeImporter, makeExporter } = require('./import-export');
const { resolveInlineThreshold } = require('./import-export/config');
const MembersStats = require('./stats/members-stats');
const urlUtils = require('../../../shared/url-utils').default;
const settingsCache = require('../../../shared/settings-cache');
const { builder: f } = require('../../lib/filters');
const config = require('../../../shared/config');
const models = require('../../models');
const { GhostMailer } = require('../../lib/mail');
const jobsService = require('../jobs-service');
const tiersService = require('../tiers').default;
const giftService = require('../gifts');
const VerificationTrigger = require('../verification-trigger');
const { verificationWebhookService } = require('../verification/verification-webhook-service');
const DatabaseInfo = require('@tryghost/database-info');
const settingsHelpers = require('../settings-helpers');
const RequestIntegrityTokenProvider = require('./request-integrity-token-provider');

const messages = {
  noLiveKeysInDevelopment:
    'Cannot use live stripe keys in development. Please restart in production mode.',
  sslRequiredForStripe:
    'Cannot run Ghost without SSL when Stripe is connected. Please update your url config to use "https://".',
  remoteWebhooksInDevelopment:
    'Cannot use remote webhooks in development. See https://docs.ghost.org/webhooks/#stripe-webhooks for developing with Stripe.',
};

const ghostMailer = new GhostMailer();

const membersConfig = new MembersConfigProvider({
  settingsHelpers,
  settingsCache,
  urlUtils,
});

const membersStats = new MembersStats({
  db,
  settingsCache,
  isSQLite: DatabaseInfo.isSQLite(db.knex),
});

let membersApi;
let verificationTrigger;

const buildImporterDeps = ({ stripeAPIService }) => {
  // Required here, not statically: boot builds the metafields services before this
  // one (the exporter below relies on the same).
  const metafields = require('../members-metafields');
  return {
    getTimezone: () => settingsCache.get('timezone'),
    // A getter rather than a value because the threshold is an operator
    // setting that can change between requests
    getInlineThreshold: () =>
      resolveInlineThreshold(config.get('members:importer:inlineThreshold')),
    getMembersRepository: async () => {
      const api = await module.exports.api;
      return api.members;
    },
    getDefaultTier: () => {
      return tiersService.service.api.readDefaultTier();
    },
    getTierByName: async (name) => {
      const tiers = await tiersService.service.api.browse({ filter: f.eq('name', name) });

      if (tiers.data.length > 0) {
        // It is possible that there are multiple tiers with the same name so return the last one in the array -
        // `tiersService.service.api.browse` returns all tiers, but without any ordering applied, so we assume that
        // the last one in the array is the most recently created
        return tiers.data.pop();
      }

      return null;
    },
    getGiftService: () => giftService.service,
    sendEmail: ghostMailer.send.bind(ghostMailer),
    // Resolved per dispatch rather than here: init() also runs where nothing has
    // initialised the jobs service.
    dispatchJob: (job) => jobsService.getInstance().dispatch(job),
    knex: db.knex,
    urlFor: urlUtils.urlFor.bind(urlUtils),
    stripeAPIService,
    productRepository: membersApi.productRepository,
    metafields: {
      definitions: metafields.definitions,
      values: metafields.values,
    },
  };
};

const recentAutomatedRecipients = (since) => {
  // As a query optimization, we exploit the fact that [ObjectIds include timestamps][0].
  // Alternatively, we could add a new database index on `created_at`.
  // [0]: https://www.mongodb.com/docs/manual/reference/bson-types/#std-label-objectid
  const seconds = Math.floor(fromDatabaseDate(since).getTime() / 1000);
  const firstId = ObjectId.createFromTime(seconds).toHexString();
  return db
    .knex('automated_email_recipients as er')
    .where('er.id', '>=', firstId)
    .where('er.created_at', '>', since);
};

const countRecentEmailRecipients = async (since, limit) => {
  const newsletterResult = await db
    .knex('emails')
    .sum('email_count', { as: 'count' })
    .where('created_at', '>', since)
    .first();
  const newsletterCount = Number(newsletterResult?.count || 0);

  // As an optimization, we don't have to check automations if we're already above the limit.
  if (newsletterCount >= limit) {
    return newsletterCount;
  }

  const recentAutomations = recentAutomatedRecipients(since)
    .select('er.id')
    .limit(limit - newsletterCount);
  const automationResult = await db.knex
    .from(recentAutomations.as('recent_automations'))
    .count('*', { as: 'count' })
    .first();

  return newsletterCount + Number(automationResult.count);
};

// Matched on address, not member id, so changing a member's email counts as removing them.
// The limit lets a clear case stop early rather than scanning every recipient
const countRemovedEmailRecipients = async (since, limit) => {
  const newsletterRecipients = db
    .knex('email_recipients as er')
    .distinct('er.member_email')
    .join('emails as e', 'e.id', 'er.email_id')
    .leftJoin('members as m', 'm.email', 'er.member_email')
    .where('e.created_at', '>', since)
    .whereNull('m.id')
    .limit(limit);

  const automatedRecipients = recentAutomatedRecipients(since)
    .distinct('er.member_email')
    .leftJoin('members as m', 'm.email', 'er.member_email')
    .whereNull('m.id')
    .limit(limit);

  // Use `UNION` to count email addresses just once, even if you received a newsletter and an automation email.
  const removedRecipients = db.knex
    .select('member_email')
    .from(newsletterRecipients.as('newsletters'))
    .union(db.knex.select('member_email').from(automatedRecipients.as('automations')))
    .limit(limit);
  const result = await db.knex
    .from(removedRecipients.as('removed_recipients'))
    .count('*', { as: 'count' })
    .first();
  return Number(result.count);
};

const initVerificationTrigger = () => {
  return new VerificationTrigger({
    getApiTriggerThreshold: () => config.get('hostSettings')?.emailVerification?.apiThreshold,
    getAdminTriggerThreshold: () => config.get('hostSettings')?.emailVerification?.adminThreshold,
    getImportTriggerThreshold: () => config.get('hostSettings')?.emailVerification?.importThreshold,
    getRemovedRecipientsThreshold: () =>
      config.get('hostSettings')?.emailVerification?.removedRecipientsThreshold,
    isVerified: () => config.get('hostSettings:emailVerification:verified') === true,
    isVerificationRequired: () => settingsCache.get('email_verification_required') === true,
    setVerificationRequired: (value) => settingsCache.set('email_verification_required', { value }),
    sendVerificationWebhook: verificationWebhookService.sendVerificationWebhook.bind(
      verificationWebhookService,
    ),
    membersStats,
    Settings: models.Settings,
    eventRepository: membersApi.events,
    countRecentEmailRecipients,
    countRemovedEmailRecipients,
  });
};

module.exports = {
  async init() {
    const stripeService = require('../stripe');
    const createMembersApiInstance = require('./api');
    const env = config.get('env');

    // @TODO Move to stripe service
    if (env !== 'production') {
      if (stripeService.api.configured && stripeService.api.mode === 'live') {
        throw new errors.IncorrectUsageError({
          message: tpl(messages.noLiveKeysInDevelopment),
        });
      }
    } else {
      const siteUrl = urlUtils.getSiteUrl();
      if (!/^https/.test(siteUrl) && stripeService.api.configured) {
        throw new errors.IncorrectUsageError({
          message: tpl(messages.sslRequiredForStripe),
        });
      }
    }

    if (!membersApi) {
      const spamPrevention = require('../../web/shared/middleware/api/spam-prevention');
      membersApi = createMembersApiInstance(membersConfig, async (uuid) => {
        // Separate lifetime budgets from short-lived counters created by older versions.
        const result = await spamPrevention.otcVerification().consume({ key: `token:${uuid}` });
        if (!result.allowed) {
          throw new errors.TooManyRequestsError({
            message: 'Too many attempts for this verification code. Please request a new code.',
            context: 'Too many verification code attempts.',
            help: 'Too many verification code attempts.',
            code: 'OTC_CODE_ATTEMPTS_RATE_LIMITED',
          });
        }
      });
    }

    module.exports.requestIntegrityTokenProvider = new RequestIntegrityTokenProvider({
      themeSecret: settingsCache.get('theme_session_secret'),
      tokenDuration: 1000 * 60 * 5,
    });

    module.exports.ssr = MembersSSR({
      cookieSecure: urlUtils.isSSL(urlUtils.getSiteUrl()),
      cookieKeys: [settingsCache.get('theme_session_secret')],
      cookieName: 'ghost-members-ssr',
      cookiePath: urlUtils.getSubdir() || '/',
      getMembersApi: () => module.exports.api,
    });

    if (!verificationTrigger) {
      verificationTrigger = initVerificationTrigger();
    }
    module.exports.verificationTrigger = verificationTrigger;

    const importerDeps = buildImporterDeps({ stripeAPIService: stripeService.api });
    const membersCSVImporter = makeImporter(importerDeps);
    // The importer takes plain arguments and returns the domain outcome; callers build
    // the request and shape the response. importCSV decides inline vs deferred by load
    // (the endpoint); importInline always runs now (the Revue data import). This only
    // supplies the verification trigger, a members-service internal.
    module.exports.importCSV = (request) =>
      membersCSVImporter.importCSV(request, verificationTrigger);
    module.exports.importInline = (request) =>
      membersCSVImporter.importInline(request, verificationTrigger);
    // The members-import job handler, registered by boot with the jobs service.
    module.exports.handleImportJob = (job) => membersCSVImporter.handle(job, verificationTrigger);

    // Constructed here rather than required statically: the exporter needs the
    // metafields services, which boot builds before this one.
    const metafields = require('../members-metafields');
    module.exports.export = makeExporter({
      definitions: metafields.definitions,
      values: metafields.values,
    });
  },
  contentGating: require('./content-gating'),

  // Create an "all active paid tiers" member shim for rendering gated content
  // without a logged-in member (post previews, gift-links reader path).
  createPaidMemberShim: require('./create-paid-member-shim').createPaidMemberShim,

  config: membersConfig,

  get api() {
    return membersApi;
  },

  ssr: null,
  verificationTrigger: null,

  requestIntegrityTokenProvider: null,

  stripeConnect: require('./stripe-connect'),

  importCSV: null,
  importInline: null,
  handleImportJob: null,

  stats: membersStats,
  export: null,
};

module.exports.middleware = require('./middleware');
