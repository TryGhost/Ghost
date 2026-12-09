/**
 * Settings Lib
 * A collection of utilities for handling settings including a cache
 */
const events = require('../../lib/common/events');
const logging = require('@tryghost/logging');
const { tracer } = require('../../lib/tracing');
const models = require('../../models');
const labs = require('../../../shared/labs');
const { getLimitService } = require('../../../legacy-registry/limits');
const { getSenderPolicy } = require('../../../legacy-registry/mail');
const config = require('../../../shared/config');
const adapterManager = require('../../../legacy-registry/adapter-manager').getAdapterManager();
const SettingsCache = require('../../../shared/settings-cache');
const SettingsBREADService = require('./settings-bread-service');
const { generatePrivateSiteAccessCode } = require('./private-site-access-code');
const { obfuscatedSetting, isSecretSetting, hideValueIfSecret } = require('./settings-utils');
const mail = require('../../lib/mail');
const SingleUseTokenProvider = require('../members/single-use-token-provider');
const urlUtils = require('../../../shared/url-utils').default;

const ObjectId = require('bson-objectid').default;
const settingsHelpers = require('../settings-helpers');

const MAGIC_LINK_TOKEN_VALIDITY = 24 * 60 * 60 * 1000;
const MAGIC_LINK_TOKEN_VALIDITY_AFTER_USAGE = 10 * 60 * 1000;
const MAGIC_LINK_TOKEN_MAX_USAGE_COUNT = 7;

const getSettingsOverrides = () => {
  const settingsOverrides = config.get('hostSettings:settingsOverrides') || {};
  const limitOverrides = {};

  // Transistor.fm's Ghost-based features should be treated as off if the webhooks functionality is limited by the host
  if (config.get('hostSettings:limits:customIntegrations:disabled') === true) {
    limitOverrides.transistor = false;
  }

  return Object.assign({}, settingsOverrides, limitOverrides);
};

/**
 * @returns {SettingsBREADService} instance of the PostsService
 */
const getSettingsBREADServiceInstance = () => {
  return new SettingsBREADService({
    SettingsModel: models.Settings,
    settingsCache: SettingsCache,
    labsService: labs,
    // API endpoints build this when they load, before boot registers the limit
    // service, so each check reads it then.
    limitsService: {
      isDisabled: (limitName) => getLimitService().isDisabled(limitName),
      errorIfWouldGoOverLimit: (limitName, metadata) =>
        getLimitService().errorIfWouldGoOverLimit(limitName, metadata),
    },
    mail,
    singleUseTokenProvider: new SingleUseTokenProvider({
      SingleUseTokenModel: models.SingleUseToken,
      validityPeriod: MAGIC_LINK_TOKEN_VALIDITY,
      validityPeriodAfterUsage: MAGIC_LINK_TOKEN_VALIDITY_AFTER_USAGE,
      maxUsageCount: MAGIC_LINK_TOKEN_MAX_USAGE_COUNT,
    }),
    urlUtils,
    // Read when a sender address is validated, like the limit service above.
    senderPolicy: {
      validate: (email, type) => getSenderPolicy().validate(email, type),
    },
  });
};

class CalculatedField {
  constructor({ key, type, group, fn, dependents }) {
    this.key = key;
    this.type = type;
    this.group = group;
    this.fn = fn;
    this.dependents = dependents;
  }

  getSetting() {
    return {
      key: this.key,
      type: this.type,
      group: this.group,
      value: this.fn(),
      // @TODO: remove this hack
      id: ObjectId().toHexString(),
      created_at: new Date().toISOString().replace(/\d{3}Z$/, '000Z'),
      updated_at: new Date().toISOString().replace(/\d{3}Z$/, '000Z'),
    };
  }
}

module.exports = {
  /**
   * Initialize the cache, used in boot and in testing
   */
  async init() {
    return tracer.track('settings.init', async (span) => {
      logging.info({ event: { name: 'settings.init.started' } }, 'Initializing settings');
      const preparationStart = performance.now();
      span.setAttribute('phase', 'adapter');
      const cacheStore = adapterManager.getAdapter('cache:settings');
      span.setAttribute('phase', 'populate_defaults');
      await models.Settings.populateDefaults();
      span.setAttribute('phase', 'enforce_access_limit');
      await this.enforcePublicSiteAccessLimit();
      span.setAttribute('preparation_ms', performance.now() - preparationStart);

      span.setAttribute('phase', 'find_all');
      const reloadStart = performance.now();
      const settingsCollection = await models.Settings.findAll({ context: { internal: true } });
      const readEnd = performance.now();
      span.setAttribute('find_all_ms', readEnd - reloadStart);

      span.setAttribute('phase', 'cache_rebuild');
      const settingsOverrides = getSettingsOverrides();
      SettingsCache.init(
        events,
        settingsCollection,
        this.getCalculatedFields(),
        cacheStore,
        settingsOverrides,
      );
      const rebuildEnd = performance.now();
      span.setAttribute('cache_rebuild_ms', rebuildEnd - readEnd);
      span.setAttribute('reload_ms', rebuildEnd - reloadStart);
      if (typeof settingsCollection.length === 'number') {
        span.setAttribute('settings_count', settingsCollection.length);
      }

      span.setAttribute('phase', 'validate_uuid');
      this.validateSiteUuid();
    });
  },

  /**
   * When the `publicSiteAccess` flag limit is disabled, ensure the site
   * is private and has an access code before the cache is built.
   *
   * @private
   */
  async enforcePublicSiteAccessLimit() {
    if (!getLimitService().isDisabled('publicSiteAccess')) {
      return;
    }

    const isPrivateSetting = await models.Settings.findOne(
      { key: 'is_private' },
      { context: { internal: true } },
    );
    // Note: the `password` setting is the storage key for what we call the
    // access code; the underlying setting is staying named for compatibility
    // and will be renamed in a separate follow-up.
    const accessCodeSetting = await models.Settings.findOne(
      { key: 'password' },
      { context: { internal: true } },
    );
    const writes = [];

    if (!isPrivateSetting || isPrivateSetting.get('value') !== true) {
      writes.push({ key: 'is_private', value: true });
    }

    const currentAccessCode = accessCodeSetting && accessCodeSetting.get('value');
    if (typeof currentAccessCode !== 'string' || currentAccessCode.trim() === '') {
      writes.push({ key: 'password', value: generatePrivateSiteAccessCode() });
    }

    if (writes.length === 0) {
      return;
    }

    await models.Settings.edit(writes, { context: { internal: true } });
  },

  /**
   * Generate and persist a new private site access code.
   *
   * The code is always generated server-side. Callers cannot provide their
   * own value, and the write runs with internal context so it can regenerate
   * a read-only access code without opening up generic settings edits.
   *
   * @returns {Promise<*>}
   */
  async regeneratePrivateSiteAccessCode() {
    return await models.Settings.edit(
      [
        {
          key: 'password',
          value: generatePrivateSiteAccessCode(),
        },
      ],
      { context: { internal: true } },
    );
  },

  /**
   * Restore the cache, used during e2e testing only
   */
  reset() {
    SettingsCache.reset(events);
  },

  /**
   *
   */
  getCalculatedFields() {
    const fields = [];

    fields.push(
      new CalculatedField({
        key: 'members_enabled',
        type: 'boolean',
        group: 'members',
        fn: settingsHelpers.isMembersEnabled.bind(settingsHelpers),
        dependents: ['members_signup_access'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'members_invite_only',
        type: 'boolean',
        group: 'members',
        fn: settingsHelpers.isMembersInviteOnly.bind(settingsHelpers),
        dependents: ['members_signup_access'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'allow_self_signup',
        type: 'boolean',
        group: 'members',
        fn: settingsHelpers.allowSelfSignup.bind(settingsHelpers),
        dependents: ['members_signup_access'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'paid_members_enabled',
        type: 'boolean',
        group: 'members',
        fn: settingsHelpers.arePaidMembersEnabled.bind(settingsHelpers),
        dependents: [
          'members_signup_access',
          'stripe_secret_key',
          'stripe_publishable_key',
          'stripe_connect_secret_key',
          'stripe_connect_publishable_key',
        ],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'firstpromoter_account',
        type: 'string',
        group: 'firstpromoter',
        fn: settingsHelpers.getFirstpromoterId.bind(settingsHelpers),
        dependents: ['firstpromoter', 'firstpromoter_id'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'donations_enabled',
        type: 'boolean',
        group: 'donations',
        fn: settingsHelpers.areDonationsEnabled.bind(settingsHelpers),
        dependents: [
          'stripe_secret_key',
          'stripe_publishable_key',
          'stripe_connect_secret_key',
          'stripe_connect_publishable_key',
        ],
      }),
    );

    // E-mail addresses
    fields.push(
      new CalculatedField({
        key: 'default_email_address',
        type: 'string',
        group: 'email',
        fn: settingsHelpers.getDefaultEmailAddress.bind(settingsHelpers),
        dependents: ['labs'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'support_email_address',
        type: 'string',
        group: 'email',
        fn: settingsHelpers.getMembersSupportAddress.bind(settingsHelpers),
        dependents: ['labs', 'members_support_address'],
      }),
    );

    // Blocked email domains from member signup, from both config and user settings
    fields.push(
      new CalculatedField({
        key: 'all_blocked_email_domains',
        type: 'string',
        group: 'members',
        fn: settingsHelpers.getAllBlockedEmailDomains.bind(settingsHelpers),
        dependents: ['blocked_email_domains'],
      }),
    );

    // Social web (ActivityPub)
    fields.push(
      new CalculatedField({
        key: 'social_web_enabled',
        type: 'boolean',
        group: 'social_web',
        fn: settingsHelpers.isSocialWebEnabled.bind(settingsHelpers),
        dependents: ['social_web', 'labs', 'is_private'],
      }),
    );

    // Web analytics
    fields.push(
      new CalculatedField({
        key: 'web_analytics_enabled',
        type: 'boolean',
        group: 'analytics',
        fn: settingsHelpers.isWebAnalyticsEnabled.bind(settingsHelpers),
        dependents: ['web_analytics'],
      }),
    );
    fields.push(
      new CalculatedField({
        key: 'web_analytics_configured',
        type: 'boolean',
        group: 'analytics',
        fn: settingsHelpers.isWebAnalyticsConfigured.bind(settingsHelpers),
        dependents: ['web_analytics'],
      }),
    );

    return fields;
  },

  /**
   * Handles email setting synchronization when email has been verified per instance
   *
   * @param {boolean} configValue current email verification value from local config
   */
  async syncEmailSettings(configValue) {
    const isEmailDisabled = SettingsCache.get('email_verification_required');

    if (configValue === true && isEmailDisabled) {
      return await models.Settings.edit(
        [
          {
            key: 'email_verification_required',
            value: false,
          },
        ],
        { context: { internal: true } },
      );
    }
  },

  /**
   * Validates that the site_uuid setting matches the configured site_uuid
   * This is a safeguard to prevent sites from running with the wrong site_uuid
   * The configured site_uuid is only used once when the site_uuid setting is set in a migration
   * Exits with an error if they differ
   */
  validateSiteUuid() {
    const configSiteUuid = config.get('site_uuid');
    const settingSiteUuid = SettingsCache.get('site_uuid');

    if (
      configSiteUuid &&
      settingSiteUuid &&
      configSiteUuid.toLowerCase() !== settingSiteUuid.toLowerCase()
    ) {
      const errors = require('@tryghost/errors');

      logging.error(
        `Site UUID mismatch: config has '${configSiteUuid}' but database has '${settingSiteUuid}'`,
      );
      throw new errors.IncorrectUsageError({
        message: 'Site UUID configuration does not match database value',
        context:
          'Ghost will not boot if the configured site_uuid does not match the value in the settings table',
        help: 'Please check your site_uuid configuration',
        code: 'SITE_UUID_MISMATCH',
      });
    }
  },

  obfuscatedSetting,
  isSecretSetting,
  hideValueIfSecret,
  getSettingsBREADServiceInstance,
};
