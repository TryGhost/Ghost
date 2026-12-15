const settingsCache = require('../../../shared/settings-cache');
const config = require('../../../shared/config');
const urlUtils = require('../../../shared/url-utils').default;
// The registry, not ../routing: the routing index loads the routers and their
// controllers, and the entry controller loads this module.
const registry = require('../routing/registry');
const { api } = require('../proxy');
const { createLlmsService } = require('./service');

// The site's one llms service, shared by the llms.txt routes and the entry
// markdown controller.
module.exports = createLlmsService({
  settingsCache,
  config,
  urlUtils,
  routing: { registry },
  api,
});
