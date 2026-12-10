import assert from 'node:assert/strict';

import { checkAdminApiRequest } from '@tryghost/app-contracts/bridge';

// @ts-expect-error This module lacks type definitions.
import models from '../../../../core/server/models';

const API_ROOT = new URL('https://site.example/ghost/api/admin/');

// The bridge refuses an app's sort by a post's stats without post:read_stats, from its own list
// of those fields, so a change in Ghost must change that list.
// This test compares it with the fields Ghost sorts posts by from their stats.
describe('The bridge’s check on the order of posts', function () {
  it('refuses every field Ghost sorts posts by from their stats, without post:read_stats', function () {
    const special = [
      ...String(models.Post.prototype.orderRawQuery).matchAll(/field === '([^']+)'/g),
    ].map((match) => match[1]!);
    assert.ok(
      special.length > 0,
      'Found no fields in Post.orderRawQuery. Check how this test reads it.',
    );
    for (const field of special) {
      for (const resource of ['posts', 'pages']) {
        const path = `/${resource}/?order=${field}%20desc`;
        assert.equal(
          checkAdminApiRequest({ path }, API_ROOT, new Set(['post:browse'])).problem,
          'blocked',
          `Ghost sorts posts by ${field} from their stats. Add it to POST_STATS in contracts/app-contracts/src/bridge/server-gaps.ts.`,
        );
        assert.equal(
          checkAdminApiRequest({ path }, API_ROOT, new Set(['post:browse', 'post:read_stats']))
            .problem,
          undefined,
        );
      }
    }
  });
});
