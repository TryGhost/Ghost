import assert from 'node:assert/strict';

import { DEFAULT_INCLUDES, POST_FIELD_SCOPES, scopeForField } from '@tryghost/app-contracts/bridge';
import { serializers } from '@tryghost/api-framework';

// @ts-expect-error This module lacks type definitions.
import postsInput from '../../../../core/server/api/endpoints/utils/serializers/input/posts';
// @ts-expect-error This module lacks type definitions.
import pagesInput from '../../../../core/server/api/endpoints/utils/serializers/input/pages';
// @ts-expect-error This module lacks type definitions.
import posts from '../../../../core/server/api/endpoints/posts';
// @ts-expect-error This module lacks type definitions.
import pages from '../../../../core/server/api/endpoints/pages';
// @ts-expect-error This module lacks type definitions.
import models from '../../../../core/server/models';

type Serializer = { browse(apiConfig: unknown, frame: unknown): void };
type Controller = Record<string, { validation?: { options?: { include?: { values: string[] } } } }>;

/** What Ghost includes for a request that names no `include`, as the Admin API reads it. */
function defaultsOf(serializer: Serializer): string[] {
  const frame = {
    apiType: 'admin',
    options: { context: { user: '1' } } as Record<string, unknown>,
  };
  serializers.input.all.all({}, frame as never);
  serializer.browse({}, frame);
  return (frame.options.withRelated as string[] | undefined) ?? [];
}

/** Every relation a controller's routes let a request include. */
const includesOf = (controller: Controller) => [
  ...new Set(
    Object.values(controller).flatMap(
      (method) => method.validation?.options?.include?.values ?? [],
    ),
  ),
];

/** The scope a field needs in POST_FIELD_SCOPES, or undefined when it isn't listed. */
const scopeOf = (field: string) => scopeForField(POST_FIELD_SCOPES, field);

// Relations apps can't include at all.
const REFUSED = new Set(['authors.roles', 'post_revisions.author']);

// POST_FIELD_SCOPES and DEFAULT_INCLUDES are the bridge's copies of what Ghost's posts and pages
// can include and sort by, with the scope each needs.
// The bridge checks an app's include and order with them, so a change in Ghost must change them.
// These tests compare them with Ghost's own lists.
describe('POST_FIELD_SCOPES and DEFAULT_INCLUDES', function () {
  for (const [resource, serializer] of [
    ['posts', postsInput],
    ['pages', pagesInput],
  ] as const) {
    it(`list Ghost’s default includes for ${resource}, without those apps can’t include`, function () {
      assert.deepEqual(
        defaultsOf(serializer).filter((relation) => !REFUSED.has(relation)),
        DEFAULT_INCLUDES[resource],
        `Ghost's default includes for ${resource} changed. Update DEFAULT_INCLUDES in contracts/app-contracts/src/bridge/server-gaps.ts.`,
      );
    });
  }

  it('give a scope for every relation Ghost lets posts and pages include, or refuse it', function () {
    for (const relation of new Set([...includesOf(posts), ...includesOf(pages)])) {
      assert.ok(
        scopeOf(relation) !== undefined || REFUSED.has(relation),
        `Ghost lets posts or pages include ${relation}, which POST_FIELD_SCOPES doesn't list. Add it with the scope it needs, or add it to REFUSED here if apps can't include it.`,
      );
    }
  });

  it('need post:read_stats for every field Ghost sorts posts by their stats', function () {
    const special = [
      ...String(models.Post.prototype.orderRawQuery).matchAll(/field === '([^']+)'/g),
    ].map((match) => match[1]!);
    assert.ok(
      special.length > 0,
      'Found no fields in Post.orderRawQuery. Check how this test reads it.',
    );
    for (const field of special) {
      assert.equal(
        scopeOf(field),
        'post:read_stats',
        `Ghost sorts posts by ${field} from their stats. Give it post:read_stats in POST_FIELD_SCOPES.`,
      );
    }
  });
});
