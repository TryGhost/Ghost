import type { Knex } from 'knex';
import sinon from 'sinon';
import { EventBus } from '#foundation/events';
import type {
  RegisterInInitCoreDependencies,
  RegisterInInitServicesDependencies,
} from '../../core/register-event-subscribers';
import type { RequestContext } from '../../core/shared/request-context';

type RegistrationEventBus = EventBus<Knex.Transaction, RequestContext>;
type RegistrationLogger = { error: sinon.SinonStub; warn: sinon.SinonStub };

export function createRegistrationEventBus(): {
  eventBus: RegistrationEventBus;
  logger: RegistrationLogger;
} {
  const logger = {
    error: sinon.stub(),
    warn: sinon.stub(),
  };
  const eventBus = new EventBus<Knex.Transaction, RequestContext>({
    logger,
    afterCommit: (_tx, fn) => fn(),
    testHelpers: true,
  });

  return { eventBus, logger };
}

export function createInitCoreDeps(overrides: Partial<RegisterInInitCoreDependencies> = {}): {
  deps: RegisterInInitCoreDependencies;
  eventBus: RegistrationEventBus;
  logger: RegistrationLogger;
} {
  const { eventBus, logger } = createRegistrationEventBus();
  const deps: RegisterInInitCoreDependencies = {
    eventBus,
    recordSegmentChanges: sinon.stub().resolves(),
    ...overrides,
  };

  return { deps, eventBus: deps.eventBus, logger };
}

export function createInitServicesDeps(
  overrides: Partial<RegisterInInitServicesDependencies> = {},
): {
  deps: RegisterInInitServicesDependencies;
  eventBus: RegistrationEventBus;
  logger: RegistrationLogger;
} {
  const { eventBus, logger } = createRegistrationEventBus();
  const deps: RegisterInInitServicesDependencies = {
    eventBus,
    lastSeenAtUpdater: {
      handleMemberComment: sinon.stub().resolves(),
    },
    membersApi: {
      handleEmailSuppressed: sinon.stub().resolves(),
    },
    ...overrides,
  };

  return { deps, eventBus: deps.eventBus, logger };
}
