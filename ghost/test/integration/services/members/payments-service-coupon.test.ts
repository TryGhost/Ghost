import { describe, it, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';

const testUtils = require('../../../utils');
const db = require('../../../../core/server/data/db');
const { Product } = require('../../../../core/server/models/product');
const { Offer } = require('../../../../core/server/models/offer');
const { OfferRedemption } = require('../../../../core/server/models/offer-redemption');
const OfferBookshelfRepository = require('../../../../core/server/services/offers/offer-bookshelf-repository');
const OffersAPI = require('../../../../core/server/services/offers/application/offers-api');
const PaymentsService = require('../../../../core/server/services/members/members-api/services/payments-service');

describe('PaymentsService: Stripe coupon for a new offer', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup('roles'));
  afterAll(testUtils.teardownDb);

  // Creating an offer starts its Stripe coupon in the background, so an admin can archive the
  // offer while the coupon is still being stored. The archive holds the offer's row lock until it
  // commits, as the Admin API edit does.
  it('keeps an archive that commits while the coupon is being stored', async function () {
    const product = await Product.add(
      { name: 'Paid', slug: 'paid', type: 'paid' },
      testUtils.context.admin,
    );
    const offer = await Offer.add(
      testUtils.DataGenerator.forKnex.createOffer({ product_id: product.get('id') }),
      { context: { internal: true } },
    );
    const offerId = offer.get('id');

    const service = new PaymentsService({
      Offer,
      offersAPI: new OffersAPI(new OfferBookshelfRepository(Offer, OfferRedemption)),
      stripeAPIService: { createCoupon: async () => ({ id: 'coupon_1' }) },
    });

    const archive = await db.knex.transaction();
    await archive('offers').where('id', offerId).forUpdate().first();
    await archive('offers').where('id', offerId).update({ active: false });

    const couponWritten = new Promise<void>((resolve) => {
      const onQuery = (query: { sql: string }) => {
        if (/^update `offers`/i.test(query.sql) && query.sql.includes('stripe_coupon_id')) {
          db.knex.removeListener('query', onQuery);
          resolve();
        }
      };
      db.knex.on('query', onQuery);
    });

    const coupon = service.getCouponForOffer(offerId);
    await couponWritten;
    await archive.commit();
    await coupon;

    const row = await db.knex('offers').where('id', offerId).first();
    assert.equal(row.stripe_coupon_id, 'coupon_1');
    assert.equal(Boolean(row.active), false);
  });
});
