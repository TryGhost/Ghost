import assert from 'assert/strict';
import { ActivityPubService } from '../../../../../core/server/services/activitypub/activity-pub-service';
import knex, { Knex } from 'knex';
import type { IdentityTokenService } from '../../../../../core/server/services/identity-tokens/identity-token-service';
import nock from 'nock';
import { vi, type Mock } from 'vitest';

async function getKnexInstance() {
  const knexInstance = knex({
    client: 'better-sqlite3',
    connection: {
      filename: ':memory:',
    },
    useNullAsDefault: true,
  });

  await knexInstance.schema.createTable('users', (table) => {
    table.string('id').primary();
    table.string('email');
  });

  await knexInstance.schema.createTable('roles', (table) => {
    table.string('id').primary();
    table.string('name');
  });

  await knexInstance.schema.createTable('roles_users', (table) => {
    table.string('id').primary();
    table.string('user_id').references('users.id');
    table.string('role_id').references('roles.id');
  });

  await knexInstance.schema.createTable('integrations', (table) => {
    table.string('id').primary();
    table.string('slug');
    table.string('type');
  });

  await knexInstance.schema.createTable('webhooks', (table) => {
    table.string('id').primary();
    table.string('event');
    table.string('target_url');
    table.string('api_version');
    table.string('name');
    table.string('secret');
    table.string('integration_id');
    table.datetime('created_at');
  });

  await knexInstance
    .insert({
      id: 'owner-role-id',
      name: 'Owner',
    })
    .into('roles');

  return knexInstance;
}

async function addOwnerUser(knexInstance: Knex) {
  await knexInstance
    .insert({
      id: 'non-standard-id',
      email: 'owner@user.com',
    })
    .into('users');

  await knexInstance
    .insert({
      id: 'roles-users-id',
      user_id: 'non-standard-id',
      role_id: 'owner-role-id',
    })
    .into('roles_users');
}
async function addActivityPubIntegration(knexInstance: Knex) {
  await knexInstance
    .insert({
      id: 'integration_id',
      slug: 'ghost-activitypub',
      type: 'internal',
    })
    .into('integrations');
}

// Matches the service's Logger interface method signature so the mock logger is
// assignable to it, while staying a vi.fn() Mock so tests can read .mock.calls.
type LogFn = (message: string) => void;

describe('ActivityPubService', function () {
  let logging: {
    info: Mock<LogFn>;
    warn: Mock<LogFn>;
    error: Mock<LogFn>;
  };

  beforeEach(function () {
    // Inject a silent logger so the service's operational info/warn logs are
    // swallowed; error is a spy so tests can assert expected errors are logged.
    logging = {
      info: vi.fn<LogFn>(),
      warn: vi.fn<LogFn>(),
      error: vi.fn<LogFn>(),
    };
  });

  afterEach(function () {
    // Restore any spies (isolate:false shares the module registry per worker).
    vi.restoreAllMocks();
    nock.cleanAll();
  });

  it('Can initialise the webhooks', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    const expectedWebhookCount = 4;
    const expectedWebhookSecret = 'webhook_secret_baby!!';
    const expectedWebhookIntegrationId = 'integration_id';

    assert.equal(webhooks.length, expectedWebhookCount);

    for (const webhook of webhooks) {
      assert.equal(webhook.secret, expectedWebhookSecret);
      assert.equal(webhook.integration_id, expectedWebhookIntegrationId);
    }

    await knexInstance.destroy();
  });

  it('Will not reinitialise webhooks if they are already good', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    const expectedWebhookCount = 4;
    const expectedWebhookSecret = 'webhook_secret_baby!!';
    const expectedWebhookIntegrationId = 'integration_id';

    assert.equal(webhooks.length, expectedWebhookCount);

    for (const webhook of webhooks) {
      assert.equal(webhook.secret, expectedWebhookSecret);
      assert.equal(webhook.integration_id, expectedWebhookIntegrationId);
    }

    nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    await service.initialiseWebhooks();

    const webhooksAfterSecondInitialisation = await knexInstance.select('*').from('webhooks');

    assert.deepEqual(
      webhooksAfterSecondInitialisation,
      webhooks,
      'Expected webhooks to be unchanged',
    );

    await knexInstance.destroy();
  });

  it('Can handle a misconfigured webhook', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    const expectedWebhookCount = 4;
    const expectedWebhookSecret = 'webhook_secret_baby!!';
    const expectedWebhookIntegrationId = 'integration_id';

    assert.equal(webhooks.length, expectedWebhookCount);

    for (const webhook of webhooks) {
      assert.equal(webhook.secret, expectedWebhookSecret);
      assert.equal(webhook.integration_id, expectedWebhookIntegrationId);
    }

    await knexInstance('webhooks').update({ event: 'wrong.event' }).limit(1);

    nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    await service.initialiseWebhooks();

    const webhooksAfterSecondInitialisation = await knexInstance.select('*').from('webhooks');

    assert.equal(webhooksAfterSecondInitialisation.length, expectedWebhookCount);

    for (const webhook of webhooksAfterSecondInitialisation) {
      assert.equal(webhook.secret, expectedWebhookSecret);
      assert.equal(webhook.integration_id, expectedWebhookIntegrationId);
    }

    assert.notDeepEqual(
      webhooksAfterSecondInitialisation,
      webhooks,
      'Expected webhooks to be changed',
    );

    assert(
      logging.error.mock.calls.some(
        ([message]) =>
          typeof message === 'string' && message.startsWith('Could not find webhook for'),
      ),
      'Expected an error to be logged when a webhook is misconfigured',
    );

    await knexInstance.destroy();
  });

  it('Keeps the stored webhooks when adding the new ones fails', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    nock(siteUrl).get('/.ghost/activitypub/v1/site/').times(2).reply(200, {
      webhook_secret: 'webhook_secret_baby!!',
    });

    const identityTokenService = {
      getTokenForUser(email: string, role: string) {
        return `token:${email}:${role}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();
    await knexInstance('webhooks').update({ secret: 'old-secret' });
    const webhooks = await knexInstance.select('*').from('webhooks');
    await knexInstance.raw(
      "CREATE TRIGGER fail_webhook_insert BEFORE INSERT ON webhooks BEGIN SELECT RAISE(ABORT, 'insert failed'); END",
    );

    await assert.rejects(service.initialiseWebhooks(), /insert failed/);

    assert.deepEqual(await knexInstance.select('*').from('webhooks'), webhooks);

    await knexInstance.destroy();
  });

  it('Can handle missing integration without erroring', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .get('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200, {
        webhook_secret: 'webhook_secret_baby!!',
      });

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(!scope.isDone(), 'Expected the ActivityPub site endpoint not to be called');

    assert(
      logging.error.mock.calls.some(
        ([message]) =>
          typeof message === 'string' && message.startsWith('No ActivityPub integration found'),
      ),
      'Expected an error to be logged when the integration is missing',
    );

    await knexInstance.destroy();
  });

  it('Can handle errors getting the webhook secret without erroring', async function () {
    const knexInstance = await getKnexInstance();
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    const webhooks = await knexInstance.select('*').from('webhooks');

    assert.equal(webhooks.length, 0, 'There should be no webhooks');

    assert(
      logging.error.mock.calls.some(
        ([message]) =>
          typeof message === 'string' &&
          message.startsWith('Could not get webhook secret for ActivityPub'),
      ),
      'Expected an error to be logged when the webhook secret could not be retrieved',
    );

    await knexInstance.destroy();
  });

  it('Logs once without erroring when no ActivityPub service is routed to the site', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl).get('/.ghost/activitypub/v1/site/').reply(404);

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    assert.equal(webhooks.length, 0, 'There should be no webhooks');
    assert.equal(logging.error.mock.calls.length, 0, 'Expected no errors to be logged');
    assert.deepEqual(logging.info.mock.calls, [
      ['No ActivityPub service found - skipping webhook setup'],
    ]);

    await knexInstance.destroy();
  });

  it('Skips webhook setup with a warning when ActivityPub is unavailable', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl).get('/.ghost/activitypub/v1/site/').reply(502);

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    assert.equal(webhooks.length, 0, 'There should be no webhooks');
    assert.deepEqual(logging.warn.mock.calls, [
      ['ActivityPub is unavailable (502) - skipping webhook setup'],
    ]);
    assert.equal(logging.error.mock.calls.length, 0);

    await knexInstance.destroy();
  });

  it('Logs an error when the ActivityPub service returns no webhook secret', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl).get('/.ghost/activitypub/v1/site/').reply(200, {});

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };
    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.initialiseWebhooks();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');

    assert.equal(webhooks.length, 0, 'There should be no webhooks');
    assert.deepEqual(logging.error.mock.calls, [['No webhook secret found - cannot initialise']]);

    await knexInstance.destroy();
  });

  it('Can disable the site', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .delete('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner:activitypub')
      .reply(200);

    const identityTokenService = {
      getTokenForUser(email: string, role: string, audience: string) {
        return `token:${email}:${role}:${audience}`;
      },
    };

    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.disableSite();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    await knexInstance.destroy();
  });

  it('Can disable Social Web by clearing webhooks and disconnecting the site', async function () {
    const knexInstance = await getKnexInstance();
    await addOwnerUser(knexInstance);
    await addActivityPubIntegration(knexInstance);

    await knexInstance
      .insert({
        id: 'webhook_id',
        event: 'post.published',
        target_url: 'http://fake-site-url/.ghost/activitypub/v1/webhooks/post/published',
        api_version: 'v5.100.0',
        name: 'ActivityPub post.published Webhook',
        secret: 'webhook_secret',
        integration_id: 'integration_id',
        created_at: knexInstance.fn.now(),
      })
      .into('webhooks');

    const siteUrl = new URL('http://fake-site-url');
    const scope = nock(siteUrl)
      .delete('/.ghost/activitypub/v1/site/')
      .matchHeader('authorization', 'Bearer token:owner@user.com:Owner')
      .reply(200);

    const identityTokenService = {
      getTokenForUser(email: string, role: string) {
        return `token:${email}:${role}`;
      },
    };

    const service = new ActivityPubService(
      knexInstance,
      siteUrl,
      logging,
      identityTokenService as unknown as IdentityTokenService,
    );

    await service.disable();

    assert(scope.isDone(), 'Expected the ActivityPub site endpoint to be called');

    const webhooks = await knexInstance.select('*').from('webhooks');
    assert.equal(webhooks.length, 0, 'Expected ActivityPub webhooks to be removed');

    await knexInstance.destroy();
  });
});
