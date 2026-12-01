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

  return new SegmentsService({
    knex: db.knex,
    tracking: segmentsTracking({ tracer }),
    // Each change is logged as a staff action inside the command that made it.
    onSegmentUpdated: recordHistory,
    // The members model compiles the filter as it does for the members list, so a segment's
    // members are the ones the members list shows for it.
    resolveMembersFilter: (filter, executor) =>
      Member.resolveFilter({ filter, transacting: transactionOf(executor) }),
  });
});
