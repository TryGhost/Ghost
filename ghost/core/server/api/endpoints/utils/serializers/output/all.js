const debug = require('@tryghost/debug')('api:endpoints:utils:serializers:output:all');
const utils = require('../../index');
const { responseSchema } = require('./schemas');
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

module.exports = {
  after(apiConfig, frame) {
    debug('all after');

    if (frame.response) {
      frame.response = removeXBY(frame.response);
    }
  },

  // Runs after the response cache, so the cached response is the same for every reader
  forReader(response, apiConfig, frame) {
    const reader = { api: utils.isContentAPI(frame) ? 'content' : 'admin' };

    return stripToSchema(response, responseSchema(reader));
  },
};
