import type { Controller, Frame } from '@tryghost/api-framework';
import { booted, requesterOf } from '../../services/members-metafields';
import { namespaceRoute } from '../../services/members-metafields/serializers';

/**
 * The extra fields a publisher has defined, as a member's own client reads them.
 *
 * The same definitions Admin reads, answering a different caller. A member is
 * shown what there is to fill in; what they have filled in is on their own record,
 * not here, because the two change on different schedules and a client caches them
 * differently.
 *
 * Signed in, but not about any particular member: every member of a site is offered
 * the same fields. The route resolves who is asking and refuses an unknown caller,
 * so there is always a member by the time this runs.
 */

type BrowseFrame = Frame<{
  options: {
    namespace: string;
    context: unknown;
  };
}>;

const controller = {
  // The Admin resource's name, so the response Portal reads is the one Admin's
  // serializer already produces. Only who may ask differs, and that is the route's
  // business rather than the response's.
  docName: 'members_metafields',

  browse: {
    headers: { cacheInvalidate: false },
    options: ['namespace'],
    validation: { options: { namespace: { required: true } } },
    permissions: false,
    query(frame: BrowseFrame) {
      // No `filter`, which Admin offers: whether a field is archived is a
      // publisher's business, and a member is only ever shown what they can still
      // fill in.
      return booted().definitions.browse(
        namespaceRoute(frame.options),
        requesterOf(frame.options.context),
      );
    },
  },
} satisfies Controller<{ browse: BrowseFrame }>;

export default controller;
module.exports = controller;
