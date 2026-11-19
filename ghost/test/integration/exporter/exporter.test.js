const assert = require('node:assert/strict');
const { assertExists } = require('../../utils/assertions');
const sinon = require('sinon');
const testUtils = require('../../utils');
const _ = require('lodash');

const ghostVersion = require('@tryghost/version');
const { exportedBodyLatest } = require('../../utils/fixtures/export/body-generator');

// Stuff we are testing
const exporter = require('../../../core/server/data/exporter');

describe('Exporter', function () {
  beforeAll(testUtils.teardownDb);
  afterEach(testUtils.teardownDb);
  afterEach(function () {
    sinon.restore();
  });
  beforeEach(testUtils.setup('default', 'settings'));

  assertExists(exporter);

  it('exports expected table data', async function () {
    const exportData = await exporter.doExport();
    const tables = [
      'actions',
      'api_keys',
      'app_installation_manifests',
      'app_installations',
      'automation_action_edges',
      'automation_action_revisions',
      'automation_actions',
      'automation_run_steps',
      'automation_runs',
      'automation_trigger_rules',
      'automated_email_recipients',
      'automations',
      'benefits',
      'brute',
      'collections',
      'collections_posts',
      'comments',
      'comment_likes',
      'comment_reports',
      'custom_theme_settings',
      'donation_payment_events',
      'email_batches',
      'email_design_settings',
      'email_recipient_failures',
      'email_recipients',
      'email_spam_complaint_events',
      'emails',
      'gift_deliveries',
      'gift_links',
      'gifts',
      'integrations',
      'invites',
      'jobs',
      'jobs_outbox',
      'labels',
      'machine_payment_events',
      'members',
      'members_cancel_events',
      'members_click_events',
      'members_created_events',
      'members_current_subscription',
      'members_metafield_bindings',
      'members_metafield_values',
      'members_metafields',
      'members_email_change_events',
      'members_metafield_change_events',
      'members_feedback',
      'members_labels',
      'members_login_events',
      'members_newsletters',
      'members_paid_subscription_events',
      'members_payment_events',
      'members_product_events',
      'members_products',
      'members_status_events',
      'members_stripe_customers',
      'members_stripe_customers_subscriptions',
      'members_subscribe_events',
      'members_subscription_created_events',
      'mentions',
      'migrations',
      'migrations_lock',
      'milestones',
      'mobiledoc_revisions',
      'newsletters',
      'offers',
      'offer_redemptions',
      'outbox',
      'pending_checkouts',
      'permissions',
      'permissions_roles',
      'permissions_users',
      'post_gift_links',
      'post_revisions',
      'posts',
      'posts_authors',
      'posts_meta',
      'posts_products',
      'posts_segments',
      'posts_tags',
      'products',
      'products_benefits',
      'rate_limits',
      'recommendation_click_events',
      'recommendation_subscribe_events',
      'recommendations',
      'redirects',
      'roles',
      'roles_users',
      'segments',
      'sessions',
      'settings',
      'snippets',
      'sso_providers',
      'stripe_checkout_config',
      'stripe_prices',
      'stripe_products',
      'subscriptions',
      'suppressions',
      'tags',
      'tier_requirement_tiers',
      'tier_requirements',
      'tinybird_syncs',
      'tokens',
      'user_accounts',
      'user_sessions',
      'user_two_factors',
      'oauth_clients',
      'oauth_resources',
      'oauth_client_resources',
      'oauth_refresh_tokens',
      'oauth_access_tokens',
      'oauth_consents',
      'oauth_client_assertions',
      'oauth_jwks',
      'users',
      'verifications',
      'webhooks',
      'welcome_email_automated_emails',
      'welcome_email_automation_runs',
    ];

    assertExists(exportData);
    assertExists(exportData.meta);
    assertExists(exportData.data);

    // NOTE: using `Object.keys` here instead of `should.have.only.keys` assertion
    //       because when `have.only.keys` fails there's no useful diff
    assert.deepEqual(Object.keys(exportData.data).sort(), tables.sort());
    assert(
      Object.keys(exportedBodyLatest().db[0].data).every((key) =>
        Object.hasOwnProperty.call(exportData.data, key),
      ),
    );
    assert.equal(exportData.meta.version, ghostVersion.full);

    // excludes table should contain no data
    const excludedTables = [
      'sessions',
      'user_accounts',
      'user_sessions',
      'user_two_factors',
      'oauth_clients',
      'oauth_resources',
      'oauth_client_resources',
      'oauth_refresh_tokens',
      'oauth_access_tokens',
      'oauth_consents',
      'oauth_client_assertions',
      'oauth_jwks',
      'sso_providers',
      'verifications',
      'mobiledoc_revisions',
      'post_revisions',
      'email_batches',
      'email_recipient_failures',
      'email_recipients',
      'email_spam_complaint_events',
      'members_cancel_events',
      'members_payment_events',
      'members_login_events',
      'members_email_change_events',
      'members_metafield_change_events',
      'members_status_events',
      'members_paid_subscription_events',
      'members_subscribe_events',
      'outbox',
      'gift_deliveries',
      'gifts',
      'gift_links',
      'post_gift_links',
    ];

    excludedTables.forEach((tableName) => {
      // NOTE: why is this undefined? The key should probably not even be present
      assert.equal(exportData.data[tableName], undefined);
    });

    // excludes settings with sensitive data
    const excludedSettings = [
      'stripe_connect_publishable_key',
      'stripe_connect_secret_key',
      'stripe_connect_account_id',
      'stripe_secret_key',
      'stripe_publishable_key',
      'members_stripe_webhook_id',
      'members_stripe_webhook_secret',
      'machine_payments_secret',
      'machine_payments_deposit_address',
      'admin_session_secret',
      'theme_session_secret',
      'members_email_auth_secret',
      'members_private_key',
      'ghost_private_key',
      'explore_private_key',
      'explore_next_private_key',
    ];

    assert.equal(_.filter(exportData.data.settings, { group: 'core' }).length, 0);

    excludedSettings.forEach((settingKey) => {
      assert.equal(_.find(exportData.data.settings, { key: settingKey }), undefined);
    });

    assert.equal(_.find(exportData.data.settings, { key: 'permalinks' }), undefined);
  });
});
