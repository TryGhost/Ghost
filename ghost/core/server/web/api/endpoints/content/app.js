const debug = require('@tryghost/debug')('web:api:endpoints:content:app');
const { json } = require('express');
const { parseQueryBooleans } = require('../../middleware/parse-query-booleans');
const express = require('../../../../../shared/express');
const sentry = require('../../../../../shared/sentry');
const config = require('../../../../../shared/config');
const shared = require('../../../shared');
const routes = require('./routes');
const errorHandler = require('@tryghost/mw-error-handler');

/**
 * @returns {import('express').Application}
 */
module.exports = function setupApiApp() {
  debug('Content API setup start');
  const apiApp = express('content api');

  // API middleware

  // @NOTE: req.body is undefined if we don't use this parser, this can trouble if components rely on req.body being present
  // Every route is a GET, so a small limit is ample
  apiApp.use(json({ limit: '100kb' }));

  // Query parsing
  apiApp.use(parseQueryBooleans);

  // Content API should allow public caching
  apiApp.use(
    shared.middleware.cacheControl('public', {
      maxAge: config.get('caching:contentAPI:maxAge'),
    }),
  );

  // Routing
  apiApp.use(routes());

  // API error handling
  apiApp.use(errorHandler.resourceNotFound);
  apiApp.use(errorHandler.handleJSONResponse(sentry));

  debug('Content API setup end');

  return apiApp;
};
