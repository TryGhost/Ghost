const express = require('../../shared/express');
const config = require('../../shared/config');
const { cacheControl } = require('./shared/middleware');
const signingKeys = require('../services/signing-keys').default;

module.exports = function setupWellKnownApp() {
  const wellKnownApp = express('well-known');

  const staffKeys = signingKeys.service.forPurpose('staff');
  const exploreKeys = signingKeys.service.forPurpose('explore');

  const cache = cacheControl('public', { maxAge: config.get('caching:wellKnown:maxAge') });

  wellKnownApp.get('/jwks.json', cache, async function jwksMiddleware(req, res, next) {
    try {
      // The signing key comes first for verifiers that only read keys[0]
      res.json(await staffKeys.getJwks());
    } catch (err) {
      next(err);
    }
  });

  // Explore verifies the site's pings against these keys
  wellKnownApp.get(
    '/explore/jwks.json',
    cache,
    async function exploreJwksMiddleware(req, res, next) {
      try {
        res.json(await exploreKeys.getJwks());
      } catch (err) {
        next(err);
      }
    },
  );

  // PROTOTYPE (oauthExternalClients): OAuth metadata, so a connector can find the endpoints.
  // Production would serve it at the issuer's root (RFC 8414) and advertise only mounted routes.
  wellKnownApp.get('/oauth-authorization-server', async function oauthMetadata(req, res, next) {
    try {
      const labs = require('../../shared/labs');
      const auth = require('../auth');
      if (!labs.isSet('oauthExternalClients') || !auth.isBetterAuth) {
        return next();
      }
      res.json(await require('../auth/better-auth/app-tokens').getOAuthServerMetadata());
    } catch (err) {
      next(err);
    }
  });

  return wellKnownApp;
};
