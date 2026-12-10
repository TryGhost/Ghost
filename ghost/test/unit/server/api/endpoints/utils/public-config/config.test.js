const assert = require('node:assert/strict');
const configUtils = require('../../../../../../utils/config-utils');
const settingsCache = require('../../../../../../../core/shared/settings-cache');
const getConfigProperties = require('../../../../../../../core/server/api/endpoints/utils/public-config/config');
const sinon = require('sinon');

// List of allowed keys to be returned by the public-config response builder
// This is kind of a duplicate of the keys in the config.js output serializer in the api-framework
// However the public-config keys can differ based on flags and config set, so we want to keep this explicit

const allowedKeys = [
  'version',
  'environment',
  'database',
  'mail',
  'useGravatar',
  'labs',
  'clientExtensions',
  'enableDeveloperExperiments',
  'stripeDirect',
  'mailgunIsConfigured',
  'marketplaceIsConfigured',
  'emailAnalytics',
  'hostSettings',
  'klipy',
  'pintura',
  'signupForm',
  'security',
  'auth',
  'cardVisibility',
];

describe('Public-config response builders', function () {
  describe('Config Properties', function () {
    beforeEach(async function () {
      sinon
        .stub(settingsCache, 'get')
        .withArgs('site_uuid')
        .returns('931ade9e-a4f1-4217-8625-34bd34250c16');
    });
    afterEach(async function () {
      await configUtils.restore();
      sinon.restore();
    });

    it('should return the correct default config properties', function () {
      const configProperties = getConfigProperties();

      assert.deepEqual(Object.keys(configProperties), allowedKeys);
    });

    it('should list the cards whose visibility this server supports', function () {
      const { cardVisibility } = getConfigProperties();
      for (const nodeType of [
        'html',
        'call-to-action',
        'image',
        'gallery',
        'video',
        'audio',
        'file',
      ]) {
        assert(cardVisibility.includes(nodeType), `expected ${nodeType} in cardVisibility`);
      }
      assert(!cardVisibility.includes('embed'));
    });

    it('should return the auth engine outside security', function () {
      assert.deepEqual(getConfigProperties().auth, { engine: 'legacy' });

      configUtils.set({ 'database:client': 'mysql2', 'auth:engine': 'better-auth' });
      assert.deepEqual(getConfigProperties().auth, { engine: 'better-auth' });
    });

    it('should return GHOST_BUILD_VERSION as version when set', function () {
      process.env.GHOST_BUILD_VERSION = '6.21.2+abc1234';

      const configProperties = getConfigProperties();

      assert.equal(configProperties.version, '6.21.2+abc1234');

      delete process.env.GHOST_BUILD_VERSION;
    });

    it('should return package version when GHOST_BUILD_VERSION is not set', function () {
      delete process.env.GHOST_BUILD_VERSION;

      const configProperties = getConfigProperties();

      assert.match(configProperties.version, /^\d+\.\d+\.\d+/);
      assert.notEqual(configProperties.version, '6.21.2+abc1234');
    });

    it('should return null for klipy apikey when unset', function () {
      const configProperties = getConfigProperties();

      assert.equal(configProperties.klipy.apiKey, null);
    });

    it('should return klipy apikey when set', function () {
      configUtils.set('klipy:apiKey', 'KLIPY_KEY');

      const configProperties = getConfigProperties();

      assert.equal(configProperties.klipy.apiKey, 'KLIPY_KEY');
    });

    it('should return true for mailgunIsConfigured when mailgun is configured', function () {
      configUtils.set('bulkEmail', {
        mailgun: 'exists',
      });

      const configProperties = getConfigProperties();

      assert.equal(configProperties.mailgunIsConfigured, true);
    });

    it('should return false for mailgunIsConfigured when mailgun is not configured', function () {
      configUtils.set('bulkEmail', {});

      const configProperties = getConfigProperties();

      assert.equal(configProperties.mailgunIsConfigured, false);
    });

    it('should return true for marketplaceIsConfigured when the marketplace slot has an app', function () {
      configUtils.set(
        'apps:slots:marketplace:manifestUrl',
        'https://marketplace.example.com/ghost-app.json',
      );

      const configProperties = getConfigProperties();

      assert.equal(configProperties.marketplaceIsConfigured, true);
    });

    it('should return false for marketplaceIsConfigured when the marketplace slot has no app', function () {
      configUtils.set('apps:slots:marketplace:manifestUrl', '');

      const configProperties = getConfigProperties();

      assert.equal(configProperties.marketplaceIsConfigured, false);
    });

    it('should NOT return stats by default', function () {
      const configProperties = getConfigProperties();

      assert.equal(configProperties.stats, undefined);
    });

    it('should return stats when tinybird config is set with the stats key', function () {
      configUtils.set('tinybird', {
        stats: {
          endpoint: 'xxx',
          endpointBrowser: 'https://browser.example.com',
          version: 'v2',
          datasource: 'analytics_events',
        },
      });

      const configProperties = getConfigProperties();

      assert.deepEqual(configProperties.stats, {
        endpoint: 'xxx',
        endpointBrowser: 'https://browser.example.com',
        version: 'v2',
        datasource: 'analytics_events',
        id: '931ade9e-a4f1-4217-8625-34bd34250c16',
      });
    });

    it('should return stats id when tinybird config is set with the id key', function () {
      configUtils.set('tinybird', {
        stats: {
          id: '1234567890',
        },
      });

      const configProperties = getConfigProperties();

      assert.deepEqual(configProperties.stats.id, '1234567890');
    });

    it('should not return stats token when tinybird config is set with a token', function () {
      configUtils.set('tinybird', {
        stats: {
          endpoint: 'xxx',
          token: 'secret-token',
        },
      });

      const configProperties = getConfigProperties();

      assert.deepEqual(configProperties.stats, {
        endpoint: 'xxx',
        id: '931ade9e-a4f1-4217-8625-34bd34250c16',
      });
      assert.equal(configProperties.stats.token, undefined);
    });

    it('should return public local stats config without the local stats token', function () {
      configUtils.set('tinybird', {
        stats: {
          endpoint: 'xxx',
          local: {
            enabled: true,
            endpoint: 'http://localhost:7181',
            datasource: 'analytics_events_local',
            token: 'local-secret-token',
          },
        },
      });

      const configProperties = getConfigProperties();

      assert.deepEqual(configProperties.stats, {
        endpoint: 'xxx',
        id: '931ade9e-a4f1-4217-8625-34bd34250c16',
        local: {
          enabled: true,
          endpoint: 'http://localhost:7181',
          datasource: 'analytics_events_local',
        },
      });
      assert.equal(configProperties.stats.local.token, undefined);
    });

    it('should NOT return stats when tinybird config is set without the stats key', function () {
      configUtils.set('tinybird', {
        url: 'xxx',
      });

      const configProperties = getConfigProperties();

      assert.equal(configProperties.stats, undefined);
    });

    it('should return emailAnalytics as boolean from nested config structure', function () {
      // Default config has emailAnalytics.enabled = true
      const configProperties = getConfigProperties();

      assert.equal(configProperties.emailAnalytics, true);
      assert.equal(typeof configProperties.emailAnalytics, 'boolean');
    });

    it('should return false for emailAnalytics when disabled', function () {
      configUtils.set('emailAnalytics:enabled', false);

      const configProperties = getConfigProperties();

      assert.equal(configProperties.emailAnalytics, false);
    });

    it('should NOT return featurebase config by default', function () {
      const configProperties = getConfigProperties();
      assert.equal(configProperties.featurebase, undefined);
    });

    it('should return featurebase config with enabled=false when configured but disabled', function () {
      configUtils.set('featurebase', {
        enabled: false,
        organization: 'test-org',
        jwtSecret: 'super-secret-key',
      });

      const configProperties = getConfigProperties();

      assert.equal(configProperties.featurebase.enabled, false);
      assert.equal(configProperties.featurebase.organization, 'test-org');
    });

    it('should return only public featurebase config properties, not sensitive ones', function () {
      configUtils.set('featurebase', {
        enabled: true,
        organization: 'test-org',
        jwtSecret: 'super-secret-key',
        apiKey: 'secret-api-key',
      });

      const configProperties = getConfigProperties();

      // Only enabled and organization should be exposed, not jwtSecret/apiKey
      assert.deepEqual(configProperties.featurebase, { enabled: true, organization: 'test-org' });
      assert.equal(configProperties.featurebase.jwtSecret, undefined);
      assert.equal(configProperties.featurebase.apiKey, undefined);
    });

    it('should strip webhook secrets from hostSettings', function () {
      configUtils.set('hostSettings', {
        siteId: '123',
        export: {
          webhookUrl: 'https://example.com/export',
          webhookSecret: 'export-secret',
        },
        emailVerification: {
          verified: true,
          webhookType: 'email_verification',
          webhookUrl: 'https://example.com/verify',
          webhookSecret: 'verification-secret',
        },
      });

      const configProperties = getConfigProperties();

      assert.deepEqual(configProperties.hostSettings, {
        siteId: '123',
        export: {
          webhookUrl: 'https://example.com/export',
        },
        emailVerification: {
          verified: true,
          webhookType: 'email_verification',
          webhookUrl: 'https://example.com/verify',
        },
      });
    });
  });
});
