import assert from 'node:assert/strict';

import { describe, expect, it } from 'vitest';

import { minGhostVersionField } from '../../src/manifest/ghost-version.ts';
import { SURFACE_TYPES_SINCE, parseManifest } from '../../src/manifest/index.ts';
import { APP_SCOPES, type AppScope } from '../../src/scopes.ts';
import { errorsOf, manifest, manifestOf, options } from './helpers.ts';

const on = (ghostVersion: string | null) => ({ ...options, ghostVersion });

describe('min_ghost_version', () => {
  it('accepts a Ghost the site runs, or an older one', () => {
    for (const running of ['7.4', '7.5', '8.0']) {
      expect(
        manifestOf(manifest({ min_ghost_version: '7.4' }), on(running)).min_ghost_version,
      ).toBe('7.4');
    }
    expect(manifestOf(manifest({ min_ghost_version: '6.99' }), on('7.0')).min_ghost_version).toBe(
      '6.99',
    );
  });

  it('refuses a manifest that needs a later Ghost, naming both versions', () => {
    for (const running of ['7.3', '6.82']) {
      const result = parseManifest(manifest({ min_ghost_version: '7.4' }), on(running));
      assert(!result.success);
      expect(result).toEqual({
        success: false,
        reason: 'ghost_too_old',
        errors: [
          {
            path: 'min_ghost_version',
            message: `Expected Ghost 7.4 or later, but this site runs Ghost ${running}`,
          },
        ],
        minGhostVersion: '7.4',
        ghostVersion: running,
      });
    }
  });

  it('compares each part as a number', () => {
    expect(manifestOf(manifest({ min_ghost_version: '7.10' }), on('7.10'))).toBeTruthy();
    const result = parseManifest(manifest({ min_ghost_version: '7.10' }), on('7.9'));
    expect(result.success === false && result.reason).toBe('ghost_too_old');
  });

  it('refuses before anything else, as the rest may need that Ghost', () => {
    const result = parseManifest(
      manifest({ min_ghost_version: '7.4', scopes: ['comment:moderate'], surfaces: [] }),
      on('7.3'),
    );
    expect(result.success === false && result.reason).toBe('ghost_too_old');
  });

  it('refuses anything but major.minor', () => {
    for (const value of ['7', '7.4.0', 'v7.4', '>=7.4', '07.4', '7.4-rc.1', 7.4]) {
      expect(errorsOf(manifest({ min_ghost_version: value }))).toEqual([
        { path: 'min_ghost_version', message: expect.stringContaining('such as 7.4') },
      ]);
    }
  });

  it('is only checked for format without a site, as when signing', () => {
    expect(manifestOf(manifest({ min_ghost_version: '99.0' }), on(null)).min_ghost_version).toBe(
      '99.0',
    );
  });

  it('refuses every manifest when Ghost’s own version can’t be read', () => {
    for (const running of ['next', '7.4.0']) {
      expect(errorsOf(manifest(), on(running))).toEqual([
        { path: '', message: 'Expected the version of Ghost, such as 7.4' },
      ]);
    }
  });

  it('is the format each scope and surface type gives for the Ghost that added it', () => {
    const since = [
      ...Object.values(APP_SCOPES as Record<string, AppScope>).map((scope) => scope.since),
      ...Object.values(SURFACE_TYPES_SINCE),
    ].filter((version) => version !== undefined);
    for (const version of since) {
      expect(minGhostVersionField.safeParse(version).success, version).toBe(true);
    }
  });
});
