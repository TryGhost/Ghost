import assert from 'node:assert/strict';
import path from 'node:path';

import type { Declaration } from '../../../../../../core/server/web/api/endpoints/admin/declared-routes';
import { formatRouteAccess } from '../../../../../../core/server/web/api/endpoints/admin/route-access';

// @ts-expect-error This module lacks type definitions.
import apiRoutes from '../../../../../../core/server/web/api/endpoints/admin/routes';

const declaration = (overrides: Partial<Declaration>): Declaration => ({
  method: 'GET',
  path: '/posts',
  access: { permission: 'post:browse', staffCheck: 'standard' },
  urlToken: false,
  upload: false,
  ...overrides,
});

describe('the Admin API’s route access list', function () {
  it('gives each route a row, in the order given, saying which kinds of caller reach it', function () {
    const table = formatRouteAccess([
      declaration({ path: '/site', access: 'public' }),
      declaration({ method: 'POST', path: '/session', access: 'anonymous' }),
      declaration({}),
      declaration({
        path: '/posts/export',
        access: { permission: 'post:browse', finerScope: 'post:export', staffCheck: 'standard' },
      }),
      declaration({
        path: '/stats/posts/:id/stats',
        access: { permission: 'post:read', finerScope: 'post:read_stats', staffCheck: 'standard' },
      }),
      declaration({
        path: '/integrations',
        access: { permission: 'integration:browse', staffCheck: 'standard' },
      }),
      declaration({
        method: 'DELETE',
        path: '/db',
        access: { permission: 'db:delete_all_content', staffCheck: 'standard' },
      }),
      declaration({
        method: 'PUT',
        path: '/schedules/:resource/:id',
        access: { permission: 'post:publish', staffCheck: 'controller' },
        urlToken: true,
      }),
      declaration({
        method: 'POST',
        path: '/images/upload',
        access: { permission: 'image:upload', staffCheck: 'controller' },
      }),
    ])
      .split('\n')
      .filter((line) => line.startsWith('|'));

    assert.deepEqual(table, [
      '| Method | Path | Requires | Finer scope | Staff user checked by | Staff tokens | Integration keys | Apps | URL token |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| GET | `/site` | `public` | | | any | any | any | |',
      '| POST | `/session` | `anonymous` | | | any | any | | |',
      '| GET | `/posts` | `post:browse` | | standard check | yes | yes | `post:browse` | |',
      '| GET | `/posts/export` | `post:browse` | `post:export` | standard check | yes | yes | | |',
      '| GET | `/stats/posts/:id/stats` | `post:read` | `post:read_stats` | standard check | yes | | `post:read`, `post:read_stats` | |',
      '| GET | `/integrations` | `integration:browse` | | standard check | yes | | | |',
      '| DELETE | `/db` | `db:delete_all_content` | | standard check | | | | |',
      '| PUT | `/schedules/:resource/:id` | `post:publish` | | controller | yes | yes | | yes |',
      '| POST | `/images/upload` | `image:upload` | | controller | yes | yes | | |',
    ]);
  });

  it('says it is generated and how to regenerate it', function () {
    assert.match(formatRouteAccess([]), /pnpm --filter ghost route-access:update/);
  });

  // The checked-in file is what a pull request shows. `pnpm --filter ghost route-access:update`
  // rewrites it
  it('is checked in as route-access.md, up to date with routes.js and caller-kinds.ts', async function () {
    await expect(formatRouteAccess(apiRoutes.declarations())).toMatchFileSnapshot(
      path.join(__dirname, '../../../../../../core/server/web/api/endpoints/admin/route-access.md'),
    );
  });
});
