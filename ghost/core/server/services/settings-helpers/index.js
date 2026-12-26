const settingsCache = require('../../../shared/settings-cache');
const urlUtils = require('../../../shared/url-utils').default;
const config = require('../../../shared/config');
const SettingsHelpers = require('./settings-helpers');
const labs = require('../../../shared/labs');
const { getLimitService } = require('../../../legacy-registry/limits');

// Built when this file loads, which is before boot registers the limit service,
// so each check reads it then.
const limitService = {
  isDisabled: (limitName) => getLimitService().isDisabled(limitName),
};

module.exports = new SettingsHelpers({ settingsCache, urlUtils, config, labs, limitService });
