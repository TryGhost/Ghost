import type { Knex } from 'knex';
import { defineService } from '#support/service';
import type { GhostEventBus } from '../../../shared/event-bus';
import type { RequestContext } from '../../../shared/request-context';
import { transactionOf } from '../../lib/ensure-transaction';
import { tracer } from '../../lib/tracing';
import type {
  FilterOptions,
  FilterTarget,
  ResolvedFilter,
} from '../../models/base/plugins/resolved-filter';
import type { SegmentChange } from './changes';
import { SegmentAddedEvent, SegmentDeletedEvent, SegmentEditedEvent } from './events';
import { SegmentsService } from './service';
import { segmentsTracking } from './tracking';

/** The members model, as far as reading a segment's members uses it. */
interface MemberModel {
  resolveFilter(options: FilterOptions): Promise<ResolvedFilter<FilterTarget>>;
}

/** Emits a change as its event, inside the transaction of the command that made it. */
function emitSegmentChange(
  eventBus: GhostEventBus,
  trx: Knex.Transaction,
  context: RequestContext,
  change: SegmentChange,
): Promise<void> {
  switch (change.type) {
    case 'SegmentAdded':
      return eventBus.emitInTransaction(
        SegmentAddedEvent,
        { type: change.type, verb: change.verb, next: change.next },
        { transacting: trx, context },
      );
    case 'SegmentEdited':
      return eventBus.emitInTransaction(
        SegmentEditedEvent,
        { type: change.type, verb: change.verb, previous: change.previous, next: change.next },
        { transacting: trx, context },
      );
    case 'SegmentDeleted':
      return eventBus.emitInTransaction(
        SegmentDeletedEvent,
        { type: change.type, verb: change.verb, previous: change.previous },
        { transacting: trx, context },
      );
  }
}

// Needs the database connection, the models and the event bus, which boot has ready before
// initServices.
export default defineService('Segments', () => {
  const db: typeof import('../../data/db') = require('../../data/db');
  const { Member }: { Member: MemberModel } = require('../../models');
  const eventBus: GhostEventBus = require('../../../shared/event-bus').getInstance();

  return new SegmentsService({
    knex: db.knex,
    tracking: segmentsTracking({ tracer }),
    // Each change is emitted inside the command that made it, so what a subscriber writes, such
    // as the staff action, is saved or rolled back with the change.
    onSegmentUpdated: (trx, context, change) => emitSegmentChange(eventBus, trx, context, change),
    // The members model compiles the filter as it does for the members list, so a segment's
    // members are the ones the members list shows for it.
    resolveMembersFilter: (filter, executor) =>
      Member.resolveFilter({ filter, transacting: transactionOf(executor) }),
  });
});
