const path = require('path');
const express = require('../../../../shared/express');
const middleware = require('./middleware');
const { urlencoded } = require('express');
const renderer = require('../../../services/rendering');
const web = require('../../../../server/web');
const templateName = 'private';
const privateRouter = express.Router(templateName);

function _renderer(req, res) {
  res.routerOptions = {
    type: 'custom',
    templates: templateName,
    defaultTemplate: path.resolve(__dirname, 'views', `${templateName}.hbs`),
  };

  // Renderer begin
  // Format data
  const data = {};

  if (res.error) {
    data.error = res.error;
  }

  // Render Call
  return renderer.renderer(req, res, data);
}

// password-protected frontend route
privateRouter
  .route('/')
  .get(middleware.exchangeGrant, middleware.redirectPrivateToHomeIfLoggedIn, _renderer)
  .post(
    urlencoded({ extended: true, limit: '100kb' }),
    middleware.redirectPrivateToHomeIfLoggedIn,
    web.shared.middleware.rateLimiting.privateBlog,
    middleware.doLoginToPrivateSite,
    _renderer,
  );

module.exports = privateRouter;
module.exports.renderer = _renderer;
