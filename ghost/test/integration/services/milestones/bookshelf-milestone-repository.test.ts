import assert from 'node:assert/strict';

const DomainEvents = require('@tryghost/domain-events');
const testUtils = require('../../../utils');
const models = require('../../../../core/server/models');
const BookshelfMilestoneRepository = require('../../../../core/server/services/milestones/bookshelf-milestone-repository');
const Milestone = require('../../../../core/server/services/milestones/milestone');

type MilestoneInput = {
  type: 'arr' | 'members';
  value: number;
  currency?: string;
  createdAt: string;
  emailSentAt?: string;
};

describe('BookshelfMilestoneRepository', function () {
  beforeAll(testUtils.teardownDb);
  beforeEach(testUtils.setup());
  afterEach(testUtils.teardownDb);

  let repository: InstanceType<typeof BookshelfMilestoneRepository>;

  beforeEach(function () {
    repository = new BookshelfMilestoneRepository({
      DomainEvents,
      MilestoneModel: models.Milestone,
    });
  });

  async function saveAll(inputs: MilestoneInput[]) {
    for (const input of inputs) {
      await repository.save(await Milestone.create(input));
    }
  }

  describe('getLastEmailSent', function () {
    it('returns the milestone with the most recent email', async function () {
      await saveAll([
        {
          type: 'arr',
          value: 10000,
          currency: 'usd',
          createdAt: '2023-01-01T00:00:00Z',
          emailSentAt: '2023-01-01T00:00:00Z',
        },
        {
          type: 'members',
          value: 100,
          createdAt: '2023-02-01T00:00:00Z',
          emailSentAt: '2023-02-01T00:00:00Z',
        },
        {
          type: 'members',
          value: 1000,
          createdAt: '2023-03-01T00:00:00Z',
        },
      ]);

      const lastEmailSent = await repository.getLastEmailSent();

      assert.equal(lastEmailSent.type, 'members');
      assert.equal(lastEmailSent.value, 100);
      assert.equal(lastEmailSent.emailSentAt.toISOString(), '2023-02-01T00:00:00.000Z');
    });

    it('returns the highest value when two emails were sent at the same time', async function () {
      await saveAll([
        {
          type: 'members',
          value: 100,
          createdAt: '2023-02-01T00:00:00Z',
          emailSentAt: '2023-02-01T00:00:00Z',
        },
        {
          type: 'arr',
          value: 10000,
          currency: 'usd',
          createdAt: '2023-01-01T00:00:00Z',
          emailSentAt: '2023-01-01T00:00:00Z',
        },
        {
          type: 'arr',
          value: 50000,
          currency: 'usd',
          createdAt: '2023-02-01T00:00:00Z',
          emailSentAt: '2023-02-01T00:00:00Z',
        },
      ]);

      const lastEmailSent = await repository.getLastEmailSent();

      assert.equal(lastEmailSent.type, 'arr');
      assert.equal(lastEmailSent.value, 50000);
    });

    it('returns null when no email has been sent', async function () {
      await saveAll([
        {
          type: 'members',
          value: 100,
          createdAt: '2023-02-01T00:00:00Z',
        },
      ]);

      assert.equal(await repository.getLastEmailSent(), null);
    });
  });
});
