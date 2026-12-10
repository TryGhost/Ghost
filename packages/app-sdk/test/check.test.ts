import type { AppManifest } from '@tryghost/app-contracts/manifest';
import { describe, expect, it } from 'vitest';

import { checkSource, type AddedIn } from '../src/tooling/check.ts';
import { SOURCE } from './helpers.ts';

// Stand-ins, as nothing has been added since 7.0 yet
const ADDED_IN: AddedIn = {
  scopes: { 'post:edit': '7.4', 'tag:browse': '7.2' },
  surfaces: { post_sidebar: '7.4' },
};

const check = (source: Record<string, unknown>, addedIn = ADDED_IN) =>
  checkSource(source, source as unknown as AppManifest, addedIn);

describe('checking a manifest against its min_ghost_version', () => {
  it('refuses a scope a later Ghost added, as earlier ones refuse the app', () => {
    expect(check({ ...SOURCE, scopes: ['post:browse', 'post:edit'] }).errors).toEqual([
      {
        path: 'scopes[1]',
        message:
          'Expected min_ghost_version of 7.4 or later, as earlier versions of Ghost refuse an app that asks for post:edit',
      },
    ]);
    expect(
      check({ ...SOURCE, scopes: ['post:edit'], min_ghost_version: '7.3' }).errors,
    ).toHaveLength(1);
    expect(check({ ...SOURCE, scopes: ['post:edit'], min_ghost_version: '7.4' }).errors).toEqual(
      [],
    );
    expect(check({ ...SOURCE, scopes: ['post:edit'], min_ghost_version: '8.0' }).errors).toEqual(
      [],
    );
  });

  it('warns about a surface a later Ghost added, which earlier ones leave out', () => {
    const surfaces = [
      { type: 'post_sidebar', url: '/sidebar' },
      { type: 'admin_page', url: '/' },
    ];

    expect(check({ ...SOURCE, surfaces })).toEqual({
      errors: [],
      warnings: [
        {
          path: 'surfaces[0]',
          message:
            'Ghost 7.4 added post_sidebar surfaces, so earlier versions leave this one out. To require it, set min_ghost_version to 7.4',
        },
      ],
    });
    expect(check({ ...SOURCE, surfaces, min_ghost_version: '7.4' })).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it('refuses surfaces that earlier Ghosts all leave out, as they refuse an app with none', () => {
    const surfaces = [
      { type: 'post_sidebar', url: '/sidebar' },
      { type: 'admin_page', url: '/' },
    ];

    const addedIn = { ...ADDED_IN, surfaces: { post_sidebar: '7.4', admin_page: '7.2' } };

    expect(check({ ...SOURCE, surfaces, min_ghost_version: '7.0' }, addedIn).errors).toEqual([
      {
        path: 'surfaces',
        message:
          "Expected min_ghost_version of 7.2 or later, as earlier versions of Ghost don't know any of these surfaces and refuse the app",
      },
    ]);
  });
});
