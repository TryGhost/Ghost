// The test database starts from Ghost's default settings with these changes,
// which test data and snapshots rely on. Call before Ghost reads its settings.

const OMITTED = [
  // Not yet in the test database; adding them changes snapshots
  'heading_font',
  'body_font',
  'blocked_email_domains',
  'require_email_mfa',
  'social_web',
  'indexnow_api_key',
];

const DEFAULT_VALUES: Record<string, string> = {
  navigation: JSON.stringify([
    { label: 'Home', url: '/' },
    { label: 'About', url: '/about/' },
    { label: 'Collection', url: '/tag/getting-started/' },
    { label: 'Author', url: '/author/ghost/' },
    { label: 'Portal', url: '/portal/' },
  ]),
  secondary_navigation: JSON.stringify([
    { label: 'Data & privacy', url: '/privacy/' },
    { label: 'Contact', url: '/contact/' },
    { label: 'Contribute →', url: '/contribute/' },
  ]),
  stripe_connect_publishable_key: 'pk_test_for_stripe',
  stripe_connect_secret_key: 'sk_test_for_stripe',
  portal_button: 'true',
};

// Snapshots list settings in insertion order, which had transistor last
const LAST_GROUP = 'transistor';

export function applyTestDefaultSettings() {
  const { defaultSettings } = require('../../core/server/data/schema');

  for (const [group, settings] of Object.entries<Record<string, { defaultValue: unknown }>>(
    defaultSettings,
  )) {
    for (const key of OMITTED) {
      delete settings[key];
    }
    for (const [key, value] of Object.entries(DEFAULT_VALUES)) {
      if (settings[key]) {
        settings[key].defaultValue = value;
      }
    }
    if (!Object.keys(settings).length) {
      delete defaultSettings[group];
    }
  }

  const last = defaultSettings[LAST_GROUP];
  delete defaultSettings[LAST_GROUP];
  defaultSettings[LAST_GROUP] = last;
}
