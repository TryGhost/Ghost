const assert = require('node:assert/strict');
const DomainEvents = require('@tryghost/domain-events');
const testUtils = require('../../../utils');
const models = require('../../../../core/server/models');
const BookshelfMilestoneRepository = require('../../../../core/server/services/milestones/bookshelf-milestone-repository');
const InMemoryMilestoneRepository = require('../../../../core/server/services/milestones/in-memory-milestone-repository');
const Milestone = require('../../../../core/server/services/milestones/milestone');

describe('BookshelfMilestoneRepository', function () {
  beforeAll(testUtils.teardownDb);
  beforeEach(testUtils.setup());
  afterEach(testUtils.teardownDb);

  let repository;
  let inMemoryRepository;

  beforeEach(function () {
    repository = new BookshelfMilestoneRepository({
      DomainEvents,
      MilestoneModel: models.Milestone,
    });
    inMemoryRepository = new InMemoryMilestoneRepository({ DomainEvents });
  });

  async function saveAll(inputs) {
    for (const input of inputs) {
      const milestone = await Milestone.create(input);
      await repository.save(milestone);
      await inMemoryRepository.save(milestone);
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

    it('returns the same milestone as the in-memory repository', async function () {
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
      const inMemoryLastEmailSent = await inMemoryRepository.getLastEmailSent();

      assert.equal(lastEmailSent.value, 50000);
      assert.equal(lastEmailSent.id.toHexString(), inMemoryLastEmailSent.id.toHexString());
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
