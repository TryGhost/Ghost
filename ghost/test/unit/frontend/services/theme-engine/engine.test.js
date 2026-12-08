const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const expressHbs = require('express-hbs');
const sinon = require('sinon');
const request = require('supertest');
const engine = require('../../../../../core/frontend/services/theme-engine/engine');

describe('Themes engine', function () {
  let themeDir;

  beforeAll(function () {
    themeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-theme-engine-'));
    fs.writeFileSync(
      path.join(themeDir, 'index.hbs'),
      '[{{title}}][{{settings.name}}][{{settings.someService.secret}}][{{@root.settings.someService.secret}}]',
    );
  });

  beforeEach(function () {
    // configure() wraps the renderer of the shared engine instance, which other unit files
    // reconfigure and render with. Hand it a fresh instance's renderer so this file leaves
    // the shared instance's partials, layouts and views directory untouched.
    sinon.stub(engine, 'express4').callsFake((options) => expressHbs.create().express4(options));
  });

  afterEach(function () {
    sinon.restore();
  });

  afterAll(function () {
    fs.rmSync(themeDir, { recursive: true, force: true });
  });

  function createApp() {
    const app = express();

    app.set('name', 'site');
    app.set('view engine', 'hbs');
    app.set('views', themeDir);
    app.engine('hbs', engine.configure(undefined, themeDir));
    app.get('/', (_req, res) => {
      res.render('index', { title: 'Home' });
    });

    return app;
  }

  it('renders templates from the views directory with the data passed to render', async function () {
    const res = await request(createApp()).get('/').expect(200);

    assert.match(res.text, /^\[Home\]/);
    sinon.assert.calledOnce(engine.express4);
  });

  it('does not expose Express app settings to templates', async function () {
    const app = createApp();
    app.set('someService', { secret: 'not-for-themes' });

    const res = await request(app).get('/').expect(200);

    assert.equal(res.text, '[Home][][][]');
    // the setting itself is untouched for server-side consumers
    assert.equal(app.get('someService').secret, 'not-for-themes');
  });
});
