import {
  type Controller,
  defineMethod,
  type InferMethodFrame,
  resourceBody,
} from '@tryghost/api-framework';
import { actingContext } from '../../lib/actor';
import segments from '../../services/segments';
import {
  NewSegmentBody,
  SegmentBrowseOptions,
  SegmentEditBody,
  SegmentOrderBody,
  SegmentReadOptions,
  SegmentRoute,
} from '../../services/segments/serializers';

// Segments only appear in Admin, so changing one doesn't invalidate the site's cache.
const noCacheInvalidation = { cacheInvalidate: false };

const browse = defineMethod({
  headers: noCacheInvalidation,
  schema: { options: SegmentBrowseOptions },
  permissions: true,
  query(frame) {
    return segments.service.browseForApi({ include: frame.validated.options.include });
  },
});

const read = defineMethod({
  headers: noCacheInvalidation,
  schema: { options: SegmentReadOptions },
  permissions: true,
  query(frame) {
    const { id, include } = frame.validated.options;
    return segments.service.readForApi(id, { include });
  },
});

const add = defineMethod({
  statusCode: 201,
  headers: noCacheInvalidation,
  schema: { body: resourceBody('segments', NewSegmentBody) },
  permissions: true,
  query(frame) {
    return segments.service.add(actingContext(frame.options.context), frame.validated.body);
  },
});

const edit = defineMethod({
  headers: noCacheInvalidation,
  schema: { options: SegmentRoute, body: resourceBody('segments', SegmentEditBody) },
  permissions: true,
  query(frame) {
    return segments.service.edit(
      actingContext(frame.options.context),
      frame.validated.options.id,
      frame.validated.body,
    );
  },
});

const reorder = defineMethod({
  headers: noCacheInvalidation,
  schema: { body: SegmentOrderBody },
  permissions: { method: 'edit' },
  query(frame) {
    return segments.service.reorder(frame.validated.body);
  },
});

const destroy = defineMethod({
  statusCode: 204,
  headers: noCacheInvalidation,
  schema: { options: SegmentRoute },
  permissions: true,
  query(frame) {
    return segments.service.destroy(
      actingContext(frame.options.context),
      frame.validated.options.id,
    );
  },
});

const controller = {
  docName: 'segments',
  browse,
  read,
  add,
  edit,
  reorder,
  destroy,
} satisfies Controller<{
  browse: InferMethodFrame<typeof browse>;
  read: InferMethodFrame<typeof read>;
  add: InferMethodFrame<typeof add>;
  edit: InferMethodFrame<typeof edit>;
  reorder: InferMethodFrame<typeof reorder>;
  destroy: InferMethodFrame<typeof destroy>;
}>;

// module.exports (not export): the API framework loads controllers via require().
module.exports = controller;
