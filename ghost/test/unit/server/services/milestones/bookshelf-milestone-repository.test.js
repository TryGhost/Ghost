const assert = require('node:assert/strict');
const sinon = require('sinon');

const { Milestone } = require('../../../../../core/server/models/milestone');
const DomainEvents = require('@tryghost/domain-events');
const BookshelfMilestoneRepository = require('../../../../../core/server/services/milestones/bookshelf-milestone-repository');

describe('BookshelfMilestoneRepository', function () {
  let repository;

  it('Provides expected public API', async function () {
    repository = new BookshelfMilestoneRepository({
      DomainEvents,
      MilestoneModel: Milestone,
    });

    assert.ok(repository.save);
    assert.ok(repository.getLatestByType);
    assert.ok(repository.getLastEmailSent);
    assert.ok(repository.getAllByType);
    assert.ok(repository.addMilestones);
  });

  describe('addMilestones', function () {
    let lock;
    let MilestoneModel;
    let dispatch;

    const createRepository = () =>
      new BookshelfMilestoneRepository({ DomainEvents: { dispatch }, MilestoneModel });

    const decideOne = () => [
      { type: 'members', value: 100, currency: null, meta: { currentValue: 110 } },
    ];

    beforeEach(function () {
      lock = sinon.stub().resolves();
      const transacting = () => ({ where: () => ({ forUpdate: () => ({ first: lock }) }) });
      MilestoneModel = {
        transaction: (fn) => fn(transacting),
        findAll: sinon.stub().resolves(null),
        findOne: sinon.stub().resolves(null),
        add: sinon.stub().resolves(),
      };
      dispatch = sinon.stub();
    });

    it('Reads what is stored only once it holds the lock', async function () {
      let release;
      lock.returns(
        new Promise((resolve) => {
          release = resolve;
        }),
      );

      const adding = createRepository().addMilestones('members', null, () => []);
      await new Promise((resolve) => {
        setImmediate(resolve);
      });

      sinon.assert.calledOnce(lock);
      sinon.assert.notCalled(MilestoneModel.findAll);

      release();
      await adding;

      sinon.assert.calledTwice(MilestoneModel.findAll);
    });

    it('Dispatches the events of the milestones it stored', async function () {
      const decided = await createRepository().addMilestones('members', null, decideOne);

      assert.equal(decided, true);
      sinon.assert.calledOnce(MilestoneModel.add);
      sinon.assert.calledOnce(dispatch);
      assert.equal(dispatch.firstCall.args[0].data.milestone.value, 100);
      assert.equal(dispatch.firstCall.args[0].data.meta.currentValue, 110);
    });

    it('Stores and dispatches nothing when the decision cannot be made yet', async function () {
      const decided = await createRepository().addMilestones('members', null, () => null);

      assert.equal(decided, false);
      sinon.assert.notCalled(MilestoneModel.add);
      sinon.assert.notCalled(dispatch);
    });

    it('Dispatches nothing when storing fails', async function () {
      MilestoneModel.add.rejects(new Error('insert failed'));

      await assert.rejects(
        createRepository().addMilestones('members', null, decideOne),
        /insert failed/,
      );

      sinon.assert.notCalled(dispatch);
    });
  });
});
