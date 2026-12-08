const sinon = require('sinon');
const assert = require('node:assert/strict');
const { setTimeout } = require('node:timers/promises');
const ObjectID = require('bson-objectid').default;
const createKnex = require('knex');
const { EventBus } = require('#foundation/events');
const configUtils = require('../../../../utils/config-utils');
const { afterCommit } = require('../../../../../core/server/lib/after-commit');
const {
  MemberLinkClickEvent,
} = require('../../../../../core/shared/events/member-link-click-event');

const LinkClickRepository = require('../../../../../core/server/services/link-tracking/link-click-repository');
const LinkClick = require('../../../../../core/server/services/link-tracking/click-event');

const linkClicks = [
  new LinkClick({
    link_id: ObjectID(),
    member_uuid: 'test-uuid',
  }),
  new LinkClick({
    link_id: ObjectID(),
    member_uuid: 'test-uuid',
  }),
];

describe('LinkClickRepository class', function () {
  let linkClickRepository;
  let memberStub;
  let memberLinkClickEventModelStub;
  let eventBus;
  let busLogger;
  let delivered;
  let member;
  const lastSeenAt = new Date('2026-07-28T09:00:00.000Z');

  beforeEach(function () {
    member = {
      id: 'member-id',
      get: sinon.stub().withArgs('last_seen_at').returns(lastSeenAt),
    };

    memberStub = {
      findOne: sinon.stub().resolves(member),
    };

    memberLinkClickEventModelStub = {
      add: sinon.stub().resolves({ id: ObjectID().toHexString() }),
    };

    // Composed as boot composes Ghost's bus, with Core's afterCommit.
    busLogger = { error: sinon.stub(), warn: sinon.stub() };
    eventBus = new EventBus({ logger: busLogger, afterCommit, testHelpers: true });
    eventBus.forTests().setThrowOnValidationError(true);
    delivered = [];
    eventBus.forTests().subscribe(MemberLinkClickEvent, (payload) => {
      delivered.push(payload);
    });

    linkClickRepository = new LinkClickRepository({
      MemberLinkClickEventModel: memberLinkClickEventModelStub,
      Member: memberStub,
      eventBus,
    });
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('save', function () {
    afterEach(function () {
      configUtils.restore();
    });

    it('should save a link click and tell subscribers before returning, without a transaction', async function () {
      const timestamp = new Date('2026-07-29T12:34:56.000Z');
      const linkClick = new LinkClick({
        link_id: linkClicks[0].link_id,
        member_uuid: 'test-uuid',
        timestamp,
      });

      await linkClickRepository.save(linkClick);

      sinon.assert.calledOnce(memberStub.findOne);
      sinon.assert.calledOnce(memberLinkClickEventModelStub.add);
      assert.deepEqual(delivered, [
        {
          memberId: 'member-id',
          memberLastSeenAt: lastSeenAt,
          linkId: linkClicks[0].link_id.toHexString(),
          timestamp,
        },
      ]);
    });

    it('should accept a member who has never been seen', async function () {
      member.get.withArgs('last_seen_at').returns(null);

      await linkClickRepository.save(linkClicks[0]);

      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].memberLastSeenAt, null);
    });

    it('should not save a link click event when member is not found', async function () {
      memberStub.findOne.resolves(null);
      await linkClickRepository.save(linkClicks[0]);
      sinon.assert.notCalled(memberLinkClickEventModelStub.add);
      assert.deepEqual(delivered, []);
    });

    it('should stamp a click that has no timestamp with the time it was saved', async function () {
      const before = Date.now();
      await linkClickRepository.save(linkClicks[0]);

      assert.ok(delivered[0].timestamp.getTime() >= before);
      assert.ok(delivered[0].timestamp.getTime() <= Date.now());
    });

    it('should use the supplied transaction and return the member ID', async function () {
      const transacting = { executionPromise: Promise.resolve() };

      const memberId = await linkClickRepository.save(linkClicks[0], { transacting });

      assert.equal(memberId, 'member-id');
      sinon.assert.calledOnceWithExactly(
        memberStub.findOne,
        {
          uuid: linkClicks[0].member_uuid,
        },
        { transacting },
      );
      sinon.assert.calledOnceWithExactly(
        memberLinkClickEventModelStub.add,
        {
          redirect_id: linkClicks[0].link_id.toHexString(),
          member_id: 'member-id',
        },
        { transacting },
      );
    });

    it('should reuse the transaction connection for the member lookup', async function () {
      const database = createKnex({
        client: 'better-sqlite3',
        connection: {
          filename: ':memory:',
        },
        pool: {
          min: 1,
          max: 1,
        },
        acquireConnectionTimeout: 100,
        useNullAsDefault: true,
      });

      try {
        await database.schema.createTable('members', (table) => {
          table.text('id').primary();
          table.text('uuid').notNullable();
          table.text('last_seen_at');
        });
        await database('members').insert({
          id: 'member-id',
          uuid: linkClicks[0].member_uuid,
          last_seen_at: null,
        });

        const Member = {
          async findOne(query, options = {}) {
            const queryBuilder = options.transacting || database;
            const row = await queryBuilder('members').where(query).first();
            return row
              ? {
                  id: row.id,
                  get: (key) => row[key],
                }
              : null;
          },
        };
        const repository = new LinkClickRepository({
          MemberLinkClickEventModel: memberLinkClickEventModelStub,
          Member,
          eventBus,
        });

        await database.transaction(async (transacting) => {
          await repository.save(linkClicks[0], { transacting });
        });
      } finally {
        await database.destroy();
      }
    });

    it('should tell subscribers of a click only after its outermost transaction commits', async function () {
      const outer = Promise.withResolvers();
      const savepoint = Promise.withResolvers();
      const transacting = {
        executionPromise: savepoint.promise,
        parentTransaction: { executionPromise: outer.promise },
      };

      await linkClickRepository.save(linkClicks[0], { transacting });
      savepoint.resolve();
      await setTimeout(0);
      assert.deepEqual(delivered, []);

      outer.resolve();
      await eventBus.forTests().allSettled();
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].memberId, 'member-id');
    });

    it('should not tell subscribers of a click, or log, when its transaction rolls back', async function () {
      const execution = Promise.withResolvers();
      const transacting = { executionPromise: execution.promise };
      execution.promise.catch(() => {});

      await linkClickRepository.save(linkClicks[0], { transacting });
      execution.reject(new Error('transaction rolled back'));
      await eventBus.forTests().allSettled();

      assert.deepEqual(delivered, []);
      // The caller sees the rollback, so the bus adds no log line, as the dispatch it replaced.
      sinon.assert.notCalled(busLogger.error);
    });

    it('should not fail the save when a subscriber fails', async function () {
      const error = new Error('subscriber failed');
      eventBus.forTests().subscribe(MemberLinkClickEvent, () => {
        throw error;
      });

      assert.equal(await linkClickRepository.save(linkClicks[0]), 'member-id');
      sinon.assert.calledWith(busLogger.error, sinon.match.string, error);
    });

    it('should not dispatch when saving the click fails', async function () {
      const error = new Error('insert failed');

      memberLinkClickEventModelStub.add.rejects(error);

      await assert.rejects(linkClickRepository.save(linkClicks[0]), (thrown) => thrown === error);
      assert.deepEqual(delivered, []);
    });

    it('should always call findOne when cacheMemberUuidLinkClick is false', async function () {
      configUtils.set('linkClickTrackingCacheMemberUuid', false);
      await linkClickRepository.save(linkClicks[0]);
      sinon.assert.calledOnce(memberStub.findOne);
      await linkClickRepository.save(linkClicks[1]);
      sinon.assert.calledTwice(memberStub.findOne);
    });

    it('should use memoized findOne when cacheMemberUuidLinkClick is true', async function () {
      configUtils.set('linkClickTrackingCacheMemberUuid', true);
      const transacting = { executionPromise: Promise.resolve() };

      await linkClickRepository.save(linkClicks[0], { transacting });
      await linkClickRepository.save(linkClicks[1], { transacting });

      sinon.assert.calledOnceWithExactly(
        memberStub.findOne,
        {
          uuid: linkClicks[0].member_uuid,
        },
        { transacting },
      );
    });

    it('should retry a memoized member lookup after it fails', async function () {
      configUtils.set('linkClickTrackingCacheMemberUuid', true);
      const error = new Error('member lookup failed');
      memberStub.findOne.onFirstCall().rejects(error);

      await assert.rejects(linkClickRepository.save(linkClicks[0]), (thrown) => thrown === error);
      await linkClickRepository.save(linkClicks[1]);

      sinon.assert.calledTwice(memberStub.findOne);
      sinon.assert.calledOnce(memberLinkClickEventModelStub.add);
    });
  });
});
