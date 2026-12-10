const debug = require('@tryghost/debug')('web:endpoints:admin:app');
const errorHandler = require('@tryghost/mw-error-handler');

const { checkVersionMatch } = require('../../middleware/check-version-match');
const { parseQueryBooleans } = require('../../middleware/parse-query-booleans');
const shared = require('../../../shared');
const auth = require('../../../../auth');
const express = require('../../../../../shared/express');
const sentry = require('../../../../../shared/sentry');
const routes = require('./routes');
const { refuseApps } = require('../../../../auth/app-token');

/**
 * @returns {import('express').Application}
 */
module.exports = function setupApiApp() {
  debug('Admin API setup start');
  const apiApp = express('admin api');

  // API middleware

  // Admin API shouldn't be cached
  apiApp.use(shared.middleware.cacheControl('private'));

  // Ahead of Better Auth and every route, so an app is known wherever its request goes. An app
  // reaches only a declared route whose declaration allows it
  apiApp.use(auth.authenticate.authenticateAppToken);

  // Before body parsing: Better Auth's routes read the body with their own limit
  if (auth.isBetterAuth) {
    const { betterAuthRouter } = require('./better-auth');
    const { getBetterAuth } = require('../../../../../legacy-registry/better-auth');
    apiApp.use(betterAuthRouter(getBetterAuth()));
  }

  // Bodies are parsed per route, after authentication (see declared-routes.ts)

  // Query parsing
  apiApp.use(parseQueryBooleans);

  // Check version matches for API requests, depends on res.locals.safeVersion being set
  // Therefore must come after themeHandler.ghostLocals, for now
  apiApp.use(checkVersionMatch);

  // Routing
  apiApp.use(routes());

  // No declared route matched, so nothing says an app may call
  apiApp.use(refuseApps);

  // API error handling
  apiApp.use(errorHandler.resourceNotFound);
  apiApp.use(errorHandler.handleJSONResponse(sentry));

  debug('Admin API setup end');

  return apiApp;
};
