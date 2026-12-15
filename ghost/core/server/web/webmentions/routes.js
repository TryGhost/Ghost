const express = require('../../../shared/express');
const api = require('../../api').endpoints;
const { http } = require('@tryghost/api-framework');
const shared = require('../shared');

const { urlencoded } = require('express');

/**
 * @returns {import('express').Router}
 */
module.exports = function apiRoutes() {
  const router = express.Router('webmentions');

  // shouldn't be cached
  router.use(shared.middleware.cacheControl('private'));

  // rate limiter
  router.use(shared.middleware.rateLimiting.webmentionsLimiter);

  // Webmentions
  router.post(
    '/receive',
    urlencoded({ extended: true, limit: '64kb' }),
    http(api.mentions.receive),
  );

  return router;
};
