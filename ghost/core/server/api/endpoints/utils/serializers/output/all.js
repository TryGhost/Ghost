const debug = require('@tryghost/debug')('api:endpoints:utils:serializers:output:all');
const utils = require('../../index');
const { ANONYMOUS } = require('../../../../../auth/principal');
const { responseSchema } = require('./schemas');
const { readerOf } = require('./schemas/reader');
const { reportUndeclaredKey } = require('./utils/report-undeclared-key');
const { stripToSchema } = require('./utils/strip-to-schema');

// Strips the legacy `published_by` field (a posts/pages column) from API
// responses. This runs after every endpoint, so the walk avoids per-key tuple
// allocations, array literals, and lodash calls in the hot path.
const removeXBY = (object) => {
  for (const key of Object.keys(object)) {
    // CASE: go deeper
    const value = object[key];
    if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
      removeXBY(value);
    } else if (key === 'published_by') {
      delete object[key];
    }
  }

  return object;
};

const INTERNAL = Object.freeze({ kind: 'internal' });

// Only the auth middleware and the app token gate set a principal, so a public or member-facing
// route reads as anonymous and a call from Ghost's own code as internal. An app's request always
// has one, because the app token gate authenticates it before any Admin route runs.
const principalOf = (context) => context?.principal ?? (context?.internal ? INTERNAL : ANONYMOUS);

module.exports = {
  after(apiConfig, frame) {
    debug('all after');

    if (frame.response) {
      frame.response = removeXBY(frame.response);

      // Every Content API reader receives the same records, so its responses are stripped here
      // too and a response cache stores no more than the API returns
      if (utils.isContentAPI(frame)) {
        frame.response = module.exports.forReader(frame.response, apiConfig, frame);
      }
    }
  },

  // Runs after the response cache, so the cached response is the same for every reader
  forReader(response, apiConfig, frame) {
    const reader = readerOf(
      utils.isContentAPI(frame) ? 'content' : 'admin',
      principalOf(frame.options.context),
    );

    return stripToSchema(response, responseSchema(reader), (path) =>
      reportUndeclaredKey(reader, path),
    );
  },
};
