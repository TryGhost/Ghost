import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import supertest from 'supertest';
import { afterAll, beforeAll } from 'vitest';

// require, not import: the suite must share the module instances Ghost boots with.
const testUtils = require('../utils');
const config = require('../../core/shared/config');

const THEME_NAME = 'layout-cycle-theme';

/**
 * A layout that inherits from itself used to pin the CPU until the process restarted.
 * gscan rejects such themes on upload, so activate it the way boot does: boot activates
 * the stored theme even when it fails gscan.
 */
describe('Theme render guards', function () {
  let request: ReturnType<typeof supertest.agent>;
  let themePath: string;
  let themeActivation: { loadAndActivate: (themeName: string) => Promise<void> };

  beforeAll(async function () {
    await testUtils.startGhost();
    themeActivation = require('../../core/server/services/themes/activate');
    request = supertest.agent(config.get('url'));

    // written at runtime: adding to the theme fixtures changes the admin themes tests
    themePath = path.join(config.getContentPath('themes'), THEME_NAME);
    await fs.mkdir(themePath, { recursive: true });
    await fs.writeFile(
      path.join(themePath, 'package.json'),
      JSON.stringify({ name: THEME_NAME, version: '1.0.0' }),
    );
    await fs.writeFile(path.join(themePath, 'default.hbs'), '{{!< default}}\n{{{body}}}\n');
    await fs.writeFile(path.join(themePath, 'index.hbs'), '{{!< default}}\n<p>home</p>\n');
    await fs.writeFile(path.join(themePath, 'post.hbs'), '{{!< default}}\n<p>post</p>\n');

    await themeActivation.loadAndActivate(THEME_NAME);
  });

  afterAll(async function () {
    await themeActivation.loadAndActivate('source');
    await fs.rm(themePath, { recursive: true, force: true });
  });

  it('returns a theme error for recursive layout inheritance instead of hanging', async function () {
    const res = await request.get('/').timeout(10000).expect(500);

    assert.match(res.text, /recursive layout inheritance: default\.hbs → default\.hbs/);
    assert.ok(!res.text.includes(themePath));
  });
});
