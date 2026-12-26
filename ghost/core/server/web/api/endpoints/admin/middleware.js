const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const auth = require('../../../../auth');
const shared = require('../../../shared');
const apiMw = require('../../middleware');
const { hasBody } = require('../../../shared/middleware/parse-json-body');
const { appNotAllowed } = require('../../../../auth/policy/app-refusals');

// Parsing waits until the caller is known, so only staff and integrations get the
// large limit that post content needs. JSON only, which a cross-site form can't send
const parseAuthenticatedBody = shared.middleware.parseJsonBody({ limit: '50mb' });
const parseAnonymousBody = shared.middleware.parseJsonBody({ limit: '100kb' });

/**
 * Upload routes take multipart only, which their upload middleware parses. An
 * empty request passes on to upload validation, which reports the missing file
 *
 * @type {RequestHandler}
 */
function requireMultipartBody(req, res, next) {
  if (!hasBody(req) || req.is('multipart/form-data')) {
    return next();
  }
  return next(
    new errors.UnsupportedMediaTypeError({
      message: 'Request body must be sent with a Content-Type of multipart/form-data.',
    }),
  );
}

const messages = {
  apiTokenBlocked: 'API tokens do not have permission to access this endpoint',
  staffTokenBlocked: 'Staff tokens are not allowed to access this endpoint',
};

/**
 * The endpoints a token acting for a staff user may never call, whatever the user's role:
 * deleting all content, transferring ownership and resetting authentication.
 *
 * @param {import('express').Request} req
 */
const isBlockedForStaffTokens = (req) => {
  // Express matches routes case-insensitively but req.path preserves the
  // original case. Normalise before comparing so a mixed-case URL can't
  // slip past the blocklist while still routing to the lowercase handler.
  // Match both with and without trailing slash since Express routes accept both
  const path = req.path.toLowerCase();
  const isDeleteAllContent = req.method === 'DELETE' && (path === '/db/' || path === '/db');
  const isTransferOwnership =
    req.method === 'PUT' && (path === '/users/owner/' || path === '/users/owner');
  const isResetAuthentication =
    req.method === 'POST' &&
    (path === '/authentication/reset/' || path === '/authentication/reset');
  return isDeleteAllContent || isTransferOwnership || isResetAuthentication;
};

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const tokenPermissionCheck = function tokenPermissionCheck(req, res, next) {
  // CASE: an app acting for a staff user, held to the staff token blocklist, else skip to
  // permission system
  if (req.auth?.kind === 'app') {
    if (isBlockedForStaffTokens(req)) {
      return next(appNotAllowed());
    }
    return next();
  }

  // CASE: user is logged in with user auth, skip to permission system
  if (!req.api_key) {
    return next();
  }

  // CASE: user is requesting with staff token, check blocklist, else skip to permission system
  // Staff tokens have a user_id associated with them, integration tokens don't
  if (req.api_key?.get('user_id')) {
    if (isBlockedForStaffTokens(req)) {
      return next(
        new errors.NoPermissionError({
          message: tpl(messages.staffTokenBlocked),
        }),
      );
    }

    return next();
  }

  // CASE: god mode is enabled & we're in development, skip to permission system
  if (req.query.god_mode && process.env.NODE_ENV === 'development') {
    return next();
  }

  // CASE: we're using an integration token, check allowlist for permitted endpoints
  const allowlisted = {
    site: ['GET'],
    posts: ['GET', 'PUT', 'DELETE', 'POST'],
    pages: ['GET', 'PUT', 'DELETE', 'POST'],
    images: ['POST'],
    webhooks: ['POST', 'PUT', 'DELETE'],
    actions: ['GET'],
    tags: ['GET', 'PUT', 'DELETE', 'POST'],
    labels: ['GET', 'PUT', 'DELETE', 'POST'],
    users: ['GET'],
    roles: ['GET'],
    invites: ['POST'],
    themes: ['POST', 'PUT'],
    members: ['GET', 'PUT', 'DELETE', 'POST'],
    tiers: ['GET', 'PUT', 'POST'],
    offers: ['GET', 'PUT', 'POST'],
    newsletters: ['GET', 'PUT', 'POST'],
    automations: ['POST', 'PUT'],
    config: ['GET'],
    schedules: ['PUT'],
    gifts: ['PUT'],
    files: ['POST'],
    media: ['POST'],
    db: ['GET', 'POST'],
    settings: ['GET'],
    segments: ['GET', 'PUT', 'DELETE', 'POST'],
    comments: ['GET', 'POST', 'PUT'],
    oembed: ['GET'],
    'search-index': ['GET'],
  };

  const match = req.url.match(/^\/([^/?]+)\/?/);

  if (match) {
    const entity = match[1];

    if (allowlisted[entity] && allowlisted[entity].includes(req.method)) {
      return next();
    }
  }

  next(
    new errors.NoPermissionError({
      message: tpl(messages.apiTokenBlocked),
      statusCode: 403,
    }),
  );
};

/** @typedef {import('express').RequestHandler} RequestHandler */

/**
 * Authentication for private endpoints
 *
 * @type {RequestHandler[]}
 */
module.exports.authAdminApi = [
  auth.authenticate.authenticateAdminApi,
  auth.authorize.authorizeAdminApi,
  parseAuthenticatedBody,
  apiMw.updateUserLastSeen,
  apiMw.cors,
  shared.middleware.urlRedirects.adminSSLAndHostRedirect,
  shared.middleware.prettyUrls,
  tokenPermissionCheck,
];

/**
 * Authentication for private endpoints that take a file upload. Follow it with
 * an `apiMw.upload` middleware, which parses the multipart body
 *
 * @type {RequestHandler[]}
 */
module.exports.authAdminApiUpload = [
  auth.authenticate.authenticateAdminApi,
  auth.authorize.authorizeAdminApi,
  requireMultipartBody,
  apiMw.updateUserLastSeen,
  apiMw.cors,
  shared.middleware.urlRedirects.adminSSLAndHostRedirect,
  shared.middleware.prettyUrls,
  tokenPermissionCheck,
];

/**
 * Authentication for private endpoints with token in URL
 * Ex.: For scheduler publish endpoint
 *
 * @type {RequestHandler[]}
 */
module.exports.authAdminApiWithUrl = [
  auth.authenticate.authenticateAdminApiWithUrl,
  auth.authorize.authorizeAdminApi,
  parseAuthenticatedBody,
  apiMw.updateUserLastSeen,
  apiMw.cors,
  shared.middleware.urlRedirects.adminSSLAndHostRedirect,
  shared.middleware.prettyUrls,
  tokenPermissionCheck,
];

/**
 * Body parsing for endpoints that run before or without authentication
 *
 * @type {RequestHandler}
 */
module.exports.parseAnonymousBody = parseAnonymousBody;

/**
 * Middleware for public admin endpoints
 *
 * @type {RequestHandler[]}
 */
module.exports.publicAdminApi = [
  parseAnonymousBody,
  apiMw.cors,
  shared.middleware.urlRedirects.adminSSLAndHostRedirect,
  shared.middleware.prettyUrls,
  tokenPermissionCheck,
];
