import assert from 'node:assert/strict';
import ObjectId from 'bson-objectid';
import sinon from 'sinon';
import type { PendingCheckout } from '../../../../core/server/services/stripe/pending-checkouts/models';

// Under Vitest, `import` of a CommonJS module gets a separate copy of it, and these must be the
// instances Ghost booted with.
const {
  agentProvider,
  mockManager,
}: typeof import('../../../utils/e2e-framework') = require('../../../utils/e2e-framework');
const logging = require('@tryghost/logging');
const db: typeof import('../../../../core/server/data/db') = require('../../../../core/server/data/db');
const {
  getInstance: getJobsService,
}: typeof import('../../../../core/server/services/jobs-service') = require('../../../../core/server/services/jobs-service');
const pendingCheckouts: import('../../../../core/server/services/stripe/pending-checkouts/repository').PendingCheckoutRepository =
  require('../../../../core/server/services/stripe').pendingCheckouts;
const CleanPendingCheckoutsJob: typeof import('../../../../core/server/services/stripe/jobs/clean-pending-checkouts-job').default =
  require('../../../../core/server/services/stripe/jobs/clean-pending-checkouts-job').default;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function waitFor(check: () => Promise<boolean>, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  return false;
}

const checkout: PendingCheckout = {
  signupContext: 'needs_magic_link_email',
  upgrade: false,
  name: 'Jamie Larson',
  newsletters: [{ id: new ObjectId().toHexString() }],
  offerId: null,
  attribution: {
    id: null,
    url: 'https://example.com/pricing/',
    type: 'url',
    referrerSource: 'Google',
    referrerMedium: null,
    referrerUrl: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: 'spring_sale',
    utmTerm: null,
    utmContent: null,
  },
};

describe('Pending checkouts', function () {
  beforeAll(async function () {
    await agentProvider.getAdminAPIAgent();
  });

  beforeEach(async function () {
    await db.knex('pending_checkouts').del();
  });

  afterEach(function () {
    mockManager.restore();
    sinon.restore();
  });

  const ids = (): Promise<string[]> => db.knex('pending_checkouts').orderBy('id').pluck('id');

  async function insertExpired(count: number) {
    const expiresAt = new Date(Date.now() - HOUR);
    await db.knex.batchInsert(
      'pending_checkouts',
      Array.from({ length: count }, () => ({
        id: new ObjectId().toHexString(),
        payload: JSON.stringify(checkout),
        created_at: new Date(expiresAt.getTime() - 31 * DAY),
        expires_at: expiresAt,
      })),
      100,
    );
  }

  it('gets back the checkout it created', async function () {
    const id = await pendingCheckouts.create(checkout);

    assert.deepEqual(await pendingCheckouts.get(id), checkout);
  });

  it('keeps a buyer’s name and attribution only as long as a member’s columns hold', async function () {
    const id = await pendingCheckouts.create({
      ...checkout,
      name: 'N'.repeat(600),
      attribution: { ...checkout.attribution, utmCampaign: 'c'.repeat(600) },
    });

    const read = await pendingCheckouts.get(id);
    assert.equal(read?.name, 'N'.repeat(191));
    assert.equal(read?.attribution.utmCampaign, 'c'.repeat(191));
  });

  it('gets nothing for an id it holds no checkout for', async function () {
    assert.equal(await pendingCheckouts.get(new ObjectId().toHexString()), null);
  });

  it('gets nothing for a checkout this version of Ghost can’t read, and logs it', async function () {
    const warnings = sinon.stub(logging, 'warn');
    const [notJson, laterVersion] = [new ObjectId().toHexString(), new ObjectId().toHexString()];
    await db.knex('pending_checkouts').insert(
      [
        [notJson, 'not JSON'],
        [laterVersion, JSON.stringify({ ...checkout, signupContext: 'a_later_context' })],
      ].map(([id, payload]) => ({
        id,
        payload,
        created_at: new Date(),
        expires_at: new Date(Date.now() + DAY),
      })),
    );

    assert.equal(await pendingCheckouts.get(notJson), null);
    assert.equal(await pendingCheckouts.get(laterVersion), null);
    assert.deepEqual(
      warnings.args.map(([fields]) => [fields.event.name, fields.pending_checkout_id]),
      [
        ['pending_checkouts.unreadable', notJson],
        ['pending_checkouts.unreadable', laterVersion],
      ],
    );
  });

  it('deletes a checkout 31 days after it started, and not before', async function () {
    const now = Date.now();
    const clock = sinon.useFakeTimers({ now: now - 31 * DAY + HOUR, toFake: ['Date'] });
    const kept = await pendingCheckouts.create(checkout);
    clock.setSystemTime(now - 31 * DAY - HOUR);
    await pendingCheckouts.create(checkout);
    clock.restore();

    await pendingCheckouts.cleanUp();

    assert.deepEqual(await ids(), [kept]);
  });

  it('deletes every expired checkout when the clean-up job runs, and records how many', async function () {
    const metrics = mockManager.mockMetrics();
    // More than one batch.
    await insertExpired(450);
    const live = await pendingCheckouts.create(checkout);

    await getJobsService().dispatch(new CleanPendingCheckoutsJob());

    assert.ok(await waitFor(async () => metrics.tracked('pending_checkouts.clean_up').length > 0));
    assert.deepEqual(await ids(), [live]);
    assert.deepEqual(
      metrics
        .tracked('pending_checkouts.clean_up')
        .map(
          ({ event, numeric_labels }: { event: { outcome: string }; numeric_labels: object }) => ({
            outcome: event.outcome,
            ...numeric_labels,
          }),
        ),
      [{ outcome: 'success', deleted: 450 }],
    );
  });
});
