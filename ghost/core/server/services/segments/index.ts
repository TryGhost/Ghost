import { defineService } from '../../../support/define-service';
import { ActionLog } from '../../lib/action-log/action-log';
import { recordSegmentChanges } from '../../lib/action-log/segments';
import { transactionOf } from '../../lib/ensure-transaction';
import { tracer } from '../../lib/tracing';
import type {
  FilterOptions,
  FilterTarget,
  ResolvedFilter,
} from '../../models/base/plugins/resolved-filter';
import { createDatabaseAutomationsRepository2 } from '../automations/database-automations-repository-2';
import { SegmentInActiveAutomationError } from './errors';
import { SegmentsService } from './service';
import { segmentsTracking } from './tracking';

/** The members model, as far as reading a segment's members uses it. */
interface MemberModel {
  resolveFilter(options: FilterOptions): Promise<ResolvedFilter<FilterTarget>>;
}

// Needs the database connection and the models, which boot has ready before initServices.
export default defineService('Segments', () => {
  const db: typeof import('../../data/db') = require('../../data/db');
  const { Member }: { Member: MemberModel } = require('../../models');

  const recordHistory = recordSegmentChanges(new ActionLog());
  const automations = createDatabaseAutomationsRepository2({ knex: db.knex });

  return new SegmentsService({
    knex: db.knex,
    tracking: segmentsTracking({ tracer }),
    // Each change is logged as a staff action inside the command that made it.
    onSegmentUpdated: recordHistory,
    // The members model compiles the filter as it does for the members list, so a segment's
    // members are the ones the members list shows for it.
    resolveMembersFilter: (filter, executor) =>
      Member.resolveFilter({ filter, transacting: transactionOf(executor) }),
    // An inactive automation keeps its trigger without the segment; an active one keeps the
    // segment. The shared lock comes before the segment's row lock, as an automation edit's does.
    beforeSegmentDeleted: async (trx, id) => {
      await automations.lockAutomationChanges(trx);
      if (await automations.hasActiveSegmentAutomation(trx, id)) {
        throw new SegmentInActiveAutomationError();
      }
      await automations.clearSegmentReferences(trx, id);
    },
  });
});
