const debug = require('@tryghost/debug')('importer:settings');
const ObjectId = require('bson-objectid').default;
const _ = require('lodash');
const BaseImporter = require('./base');
const models = require('../../../../models');
const defaultSettings = require('../../../schema').defaultSettings;
const keyGroupMapper =
  require('../../../../api/endpoints/utils/serializers/input/utils/settings-key-group-mapper').default;
const keyTypeMapper =
  require('../../../../api/endpoints/utils/serializers/input/utils/settings-key-type-mapper').default;
const { WRITABLE_KEYS_ALLOWLIST } = require('../../../../../shared/labs');
const { withoutSavedMemberViews } = require('./segments-importer');

const labsDefaults = JSON.parse(defaultSettings.labs.labs.defaultValue);
const defaultSettingsGroups = Object.fromEntries(
  Object.entries(defaultSettings).flatMap(([group, settings]) =>
    Object.keys(settings).map((key) => [key, group]),
  ),
);
const ignoredSettings = [
  'slack_url',
  'members_from_address',
  'members_support_address',
  'portal_products',
  'email_verification_required',
  'site_uuid',
  'amp',
];

// Importer maintains as much backwards compatibility as possible
const renamedSettingsMap = {
  default_locale: 'locale',
  lang: 'locale',
  active_timezone: 'timezone',
};

const deprecatedSupportedSettingsOneToManyMap = {
  // NOTE: intentionally ignoring slack_url setting
  slack: [
    {
      from: '[0].username',
      to: {
        key: 'slack_username',
        group: 'slack',
        type: 'string',
      },
    },
  ],
  unsplash: [
    {
      from: 'isActive',
      to: {
        key: 'unsplash',
        group: 'unsplash',
        type: 'boolean',
      },
    },
  ],
};

const isFalse = (value) => {
  // Catches false, null, undefined, empty string
  if (!value) {
    return true;
  }
  if (value === 'false') {
    return true;
  }
  if (value === '0') {
    return true;
  }
  return false;
};

const isTrue = (value) => {
  if (value === true) {
    return true;
  }
  if (value === 'true') {
    return true;
  }
  if (value === '1') {
    return true;
  }
  return false;
};

class SettingsImporter extends BaseImporter {
  constructor(allDataFromFile) {
    super(allDataFromFile, {
      modelName: 'Settings',
      dataKeyToImport: 'settings',
    });

    this.errorConfig = {
      allowDuplicates: true,
      returnDuplicates: true,
      showNotFoundWarning: false,
    };
  }

  beforeImport() {
    debug('beforeImport');

    const activeTheme = _.find(this.dataToImport, { key: 'active_theme' });

    // We don't import themes. You have to upload the theme first.
    if (activeTheme) {
      this.problems.push({
        message: 'Theme not imported, please upload in Settings - Design',
        help: this.modelName,
        context: JSON.stringify(activeTheme),
      });
    }

    // Don't import any old, deprecated or excluded settings
    this.dataToImport = _.filter(this.dataToImport, (data) => {
      return !ignoredSettings.includes(data.key);
    });

    // NOTE: import settings removed in v3 and move them to ignored once Ghost v4 changes are done
    this.dataToImport = this.dataToImport.map((data) => {
      if (renamedSettingsMap[data.key]) {
        data.key = renamedSettingsMap[data.key];
      }

      return data;
    });

    for (const key in deprecatedSupportedSettingsOneToManyMap) {
      const deprecatedSetting = this.dataToImport.find((setting) => setting.key === key);

      // NOTE: filtering before mapping in case the key name is the same
      this.dataToImport = this.dataToImport.filter((data) => key !== data.key);

      if (deprecatedSetting) {
        let deprecatedSettingValue;

        try {
          deprecatedSettingValue = JSON.parse(deprecatedSetting.value);
        } catch (err) {
          this.problems.push({
            message: `Failed to parse the value of ${deprecatedSetting.key} setting value`,
            help: this.modelName,
            context: deprecatedSetting,
          });
        }

        if (deprecatedSettingValue) {
          deprecatedSupportedSettingsOneToManyMap[key].forEach(({ from, to }) => {
            const value = _.isObject(deprecatedSettingValue)
              ? _.get(deprecatedSettingValue, from)
              : deprecatedSetting.value;

            this.dataToImport.push({
              id: ObjectId().toHexString(),
              key: to.key,
              value: value,
              group: to.group,
              type: to.type,
              flags: to.flags || null,
              created_at: deprecatedSetting.created_at,
              updated_at: deprecatedSetting.updated_at,
            });
          });
        }
      }
    }

    // NOTE: keep back compatibility with settings object structure present before migration
    //       ref. https://github.com/TryGhost/Ghost/issues/10318
    this.dataToImport = this.dataToImport.map((data) => {
      // group property wasn't present in previous version of settings
      if (!data.group && data.type) {
        data.group = keyGroupMapper(data.key);
        data.type = keyTypeMapper(data.key);
      }

      // accent_color can be empty pre-4.x
      if (data.key === 'accent_color' && !data.value) {
        data.value = '#15171A';
      }

      // members_allow_free_signup was renamed to members_signup_access in 4.3
      if (data.key === 'members_allow_free_signup') {
        data.key = 'members_signup_access';
        data.value = data.value ? 'all' : 'invite';
        data.type = 'string';
      }

      return data;
    });

    // Remove core and theme data types, using the schema's group rather than the file's
    this.dataToImport = this.dataToImport.filter((data) => {
      const group = defaultSettingsGroups[data.key] ?? data.group;
      return ['core', 'theme'].indexOf(group) === -1;
    });

    const newIsPrivate = this.dataToImport.find((data) => data.key === 'is_private');
    const oldIsPrivate = _.find(this.existingData, { key: 'is_private' });

    this.dataToImport = this.dataToImport.filter((data) => {
      return data.key !== 'is_private';
    });

    this.dataToImport = this.dataToImport.filter((data) => {
      return data.key !== 'password';
    });

    this.dataToImport = this.dataToImport.filter((data) => {
      return ![
        'members_subscription_settings',
        'stripe_connect_integration',
        'bulk_email_settings',
      ].includes(data.key);
    });

    // Only show warning if we are importing a private site into a non-private site.
    if (oldIsPrivate && newIsPrivate && isFalse(oldIsPrivate.value) && isTrue(newIsPrivate.value)) {
      this.problems.push({
        message:
          'IMPORTANT: Content in this import was previously published on a private Ghost install, but the current site is public. Are your privacy settings up to date?',
        help: this.modelName,
        context: JSON.stringify(newIsPrivate),
      });
    }

    this.dataToImport.forEach((obj) => {
      if (obj.key === 'labs' && obj.value) {
        const inputLabsValue = JSON.parse(obj.value);
        const filteredLabsValue = {};

        for (const flag in inputLabsValue) {
          if (WRITABLE_KEYS_ALLOWLIST.includes(flag)) {
            filteredLabsValue[flag] = inputLabsValue[flag];
          }
        }

        // Overwrite the labs setting with our current defaults
        // Ensures things that are enabled in new versions, are turned on
        obj.value = JSON.stringify(Object.assign({}, filteredLabsValue, labsDefaults));
      }

      // CASE: saved member views are segments, which the segments importer adds. The setting
      // keeps the views of the posts list.
      if (obj.key === 'shared_views') {
        obj.value = withoutSavedMemberViews(obj.value);
      }

      // CASE: we do not import "from address" for members settings as that needs to go via validation with magic link
      if (obj.key === 'members_from_address' || obj.key === 'members_support_address') {
        obj.value = null;
      }

      // CASE: export files might contain "0" or "1" for booleans. Model layer needs real booleans.
      // transform "0" to false
      if (obj.value === '0' || obj.value === '1') {
        obj.value = !!+obj.value;
      }

      // CASE: export files might contain "false" or "true" for booleans. Model layer needs real booleans.
      // transform "false" to false
      if (obj.value === 'false' || obj.value === 'true') {
        obj.value = obj.value === 'true';
      }
    });

    return super.beforeImport();
  }

  fetchExisting(modelOptions) {
    return models.Settings.findAll(modelOptions).then((existingData) => {
      this.existingData = existingData.toJSON();
    });
  }

  generateIdentifier() {
    this.stripProperties(['id']);
    return Promise.resolve();
  }

  async doImport(options) {
    debug('doImport', this.dataToImport.length);

    const ops = [];

    _.each(this.dataToImport, (model) => {
      ops.push(async () => {
        try {
          await models.Settings.edit(model, options);
        } catch (err) {
          this.handleError(err, model);
        }
      });
    });

    for (const op of ops) {
      await op();
    }
  }
}

module.exports = SettingsImporter;
