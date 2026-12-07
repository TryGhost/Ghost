import type { EventBus } from '#foundation/events';
import type { Knex } from 'knex';
import type * as AfterCommitModule from '../core/server/lib/after-commit';
import type { RequestContext } from '../core/shared/request-context';
import type { GhostEventBus } from '../core/site-dependencies';
import { provideLogger } from './logging';

// The bus lives on globalThis, which each worker thread has its own of, under a
// Symbol.for key, so that a source and a compiled copy of this module in one
// thread return the same bus, and every emitter reaches the subscribers boot
// registered.
const busKey = Symbol.for('ghost/bootstrap/event-bus:bus');
type BusSlot = { [busKey]?: GhostEventBus };

/**
 * Returns Ghost's typed event bus: Foundation's `EventBus`, composed with
 * Ghost's logger and `afterCommit`, so an event emitted inside a transaction
 * reaches subscribers only once the outermost transaction commits. Built the
 * first time it is called and the same bus on every later call.
 *
 * Under a test `NODE_ENV` the bus has its test helpers, such as `allSettled()`.
 */
export function provideEventBus(): GhostEventBus {
  const slot = globalThis as BusSlot;
  if (!slot[busKey]) {
    // Required on call, so importing bootstrap loads nothing.
    const { EventBus: Bus }: { EventBus: typeof EventBus } = require('#foundation/events');
    const { afterCommit }: typeof AfterCommitModule = require('../core/server/lib/after-commit');
    slot[busKey] = new Bus<Knex.Transaction, RequestContext>({
      logger: provideLogger(),
      afterCommit,
      testHelpers: process.env.NODE_ENV?.startsWith('test') ?? false,
    });
  }
  return slot[busKey];
}
