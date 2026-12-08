import sinon from 'sinon';
import { EventBus } from '#foundation/events';
import type { RegisterInInitServicesDependencies } from '../../core/register-event-subscribers';

type RegistrationLogger = { error: sinon.SinonStub; warn: sinon.SinonStub };

export function createRegistrationEventBus(): {
  eventBus: EventBus;
  logger: RegistrationLogger;
} {
  const logger = {
    error: sinon.stub(),
    warn: sinon.stub(),
  };
  const eventBus = new EventBus({
    logger,
    afterCommit: (_tx, fn) => fn(),
    testHelpers: true,
  });

  return { eventBus, logger };
}

export function createInitServicesDeps(
  overrides: Partial<RegisterInInitServicesDependencies> = {},
): {
  deps: RegisterInInitServicesDependencies;
  eventBus: EventBus;
  logger: RegistrationLogger;
} {
  const { eventBus, logger } = createRegistrationEventBus();
  const deps: RegisterInInitServicesDependencies = {
    eventBus,
    lastSeenAtUpdater: {
      handleMemberComment: sinon.stub().resolves(),
      handleMemberLinkClick: sinon.stub().resolves(),
    },
    membersApi: {
      handleEmailSuppressed: sinon.stub().resolves(),
    },
    ...overrides,
  };

  return { deps, eventBus: deps.eventBus, logger };
}
