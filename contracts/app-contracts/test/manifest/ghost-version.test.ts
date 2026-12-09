import assert from 'node:assert/strict';

import { describe, expect, it } from 'vitest';

import { parseManifest } from '../../src/manifest/index.ts';
import { errorsOf, manifest, manifestOf, options } from './helpers.ts';

const on = (ghostVersion: string | null) => ({ ...options, ghostVersion });

describe('min_ghost_version', () => {
  it('is optional', () => {
    expect(manifestOf(manifest())).not.toHaveProperty('min_ghost_version');
  });

  it('accepts a Ghost the site runs, or an older one', () => {
    for (const running of ['7.4.0', '7.4.3', '7.5.0', '8.0.0', '7.4.1-rc.0', '7.4.0+build.5']) {
      expect(
        manifestOf(manifest({ min_ghost_version: '7.4' }), on(running)).min_ghost_version,
      ).toBe('7.4');
    }
    expect(manifestOf(manifest({ min_ghost_version: '6.99' }), on('7.0.0')).min_ghost_version).toBe(
      '6.99',
    );
  });

  it('refuses a manifest that needs a later Ghost, naming both versions', () => {
    for (const [running, shown] of [
      ['7.3.9', '7.3'],
      ['7.3.1-rc.0', '7.3'],
      ['6.82.1-rc.0', '6.82'],
    ]) {
      const result = parseManifest(manifest({ min_ghost_version: '7.4' }), on(running!));
      assert(!result.success);
      expect(result).toEqual({
        success: false,
        reason: 'ghost_too_old',
        errors: [
          {
            path: 'min_ghost_version',
            message: `Expected Ghost 7.4 or later, but this site runs Ghost ${shown}`,
          },
        ],
        minGhostVersion: '7.4',
        ghostVersion: shown,
      });
    }
  });

  it('compares each part as a number', () => {
    expect(manifestOf(manifest({ min_ghost_version: '7.10' }), on('7.10.0'))).toBeTruthy();
    const result = parseManifest(manifest({ min_ghost_version: '7.10' }), on('7.9.0'));
    expect(result.success === false && result.reason).toBe('ghost_too_old');
  });

  it('refuses before anything else, as the rest may need that Ghost', () => {
    const result = parseManifest(
      manifest({ min_ghost_version: '7.4', scopes: ['comment:moderate'], surfaces: [] }),
      on('7.3.0'),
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
    expect(errorsOf(manifest(), on('next'))).toEqual([
      { path: '', message: 'Expected the version of Ghost, such as 7.4.0' },
    ]);
  });
});
