const assert = require('node:assert/strict');
const sinon = require('sinon');
const { Product: ProductModel } = require('../../../../../core/server/models/product');
const TierRepository = require('../../../../../core/server/services/tiers/tier-repository');
const Tier = require('../../../../../core/server/services/tiers/tier');

describe('TierRepository', function () {
  afterAll(function () {
    sinon.restore();
  });

  it('Can do basic functionality', async function () {
    const DomainEvents = {
      dispatch: sinon.stub(),
    };
    const updatedAt = new Date('2030-01-02T00:00:00.000Z');
    let written;
    const write = async (data) => {
      written = data;
    };
    sinon.stub(ProductModel, 'findAll').resolves([]);
    // The row as the database wrote it, with the date the model stamped.
    sinon.stub(ProductModel, 'findOne').callsFake(async () => ({
      toJSON: () => ({ ...written, updated_at: updatedAt }),
    }));
    sinon.stub(ProductModel, 'edit').callsFake(write);
    sinon.stub(ProductModel, 'add').callsFake(write);

    const repository = new TierRepository({
      DomainEvents,
      ProductModel,
    });

    const tier = await Tier.create({
      name: 'Test',
      slug: 'test-tier',
      type: 'paid',
      status: 'active',
      currency: 'USD',
      monthlyPrice: 5,
      yearlyPrice: 50,
    });

    await repository.save(tier);

    // The first use loaded the tiers, before the new one was written.
    sinon.assert.calledOnce(ProductModel.findAll);
    sinon.assert.calledOnce(ProductModel.add);
    // The saved row is read back once, and later reads come from memory.
    sinon.assert.calledOnce(ProductModel.findOne);

    const result = await repository.getById(tier.id);

    sinon.assert.calledOnce(ProductModel.findOne);

    assert(result);
    assert.equal(result.updatedAt, updatedAt);

    result.name = 'New Name';

    await repository.save(result);

    sinon.assert.calledOnce(ProductModel.edit);
    sinon.assert.calledOnce(ProductModel.findAll);
    // The model stamps updated_at itself, so the stored value isn't sent back.
    assert.equal(Object.hasOwn(ProductModel.edit.firstCall.args[0], 'updated_at'), false);
    assert.equal((await repository.getById(tier.id)).name, 'New Name');
  });
});
