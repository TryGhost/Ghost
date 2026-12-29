const cors = require('cors');
const auth = require('../../../../auth');
const { loadMemberTiers } = require('../../../../auth/members');
const shared = require('../../../shared');

/**
 * Auth Middleware Packages
 *
 * IMPORTANT
 * - cors middleware MUST happen before pretty urls, because otherwise cors header can get lost on redirect
 * - url redirects MUST happen after cors, otherwise cors header can get lost on redirect
 */

/**
 * Authentication for public endpoints
 *
 * @type {import('express').RequestHandler[]}
 */
const authenticatePublic = [
  shared.middleware.rateLimiting.contentApiKey,
  auth.authenticate.authenticateContentApi,
  auth.authorize.authorizeContentApi,
  cors(),
  shared.middleware.urlRedirects.adminSSLAndHostRedirect,
  shared.middleware.prettyUrls,
];

module.exports.authenticatePublic = authenticatePublic;

/**
 * Authentication for posts and pages, whose content is gated on a member's tiers
 *
 * @type {import('express').RequestHandler[]}
 */
module.exports.authenticatePublicGated = [...authenticatePublic, loadMemberTiers];
