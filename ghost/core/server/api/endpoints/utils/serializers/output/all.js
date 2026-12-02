const debug = require('@tryghost/debug')('api:endpoints:utils:serializers:output:all');
const utils = require('../../index');
const { capabilities } = require('../../../../../auth/policy/capabilities');
const { projectResponse } = require('./utils/project-response');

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

// A frame without a principal, such as an internal call's, has no scopes to apply
const reader = (frame) => {
  if (utils.isContentAPI(frame)) {
    return { surface: 'content' };
  }
  const principal = frame.options?.context?.principal;
  return { surface: 'admin', scopes: principal ? capabilities(principal).scopes : 'unlimited' };
};

module.exports = {
  after(apiConfig, frame) {
    debug('all after');

    if (frame.response) {
      frame.response = removeXBY(frame.response);

      projectResponse(frame.response, reader(frame));
    }
  },
};
