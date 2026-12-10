// ESLint Override Notice
// This is a valid index.js file - it just exports a lot of stuff!
// Long term we would like to change the API architecture to reduce this file,
// but that's not the problem the index.js max - line eslint "proxy" rule is there to solve.

module.exports = {
  get all() {
    return require('./all');
  },

  get default() {
    return require('./default');
  },

  get comments() {
    return require('./comments');
  },

  get member_commenting() {
    return require('./member-commenting');
  },

  get members_account() {
    return require('./members-account');
  },

  get authentication() {
    return require('./authentication');
  },

  get db() {
    return require('./db');
  },

  get exports() {
    return require('./exports');
  },

  get pages() {
    return require('./pages');
  },

  get gift_links() {
    return require('./gift-links');
  },

  get app_installations() {
    return require('./app-installations');
  },

  get app_sessions() {
    return require('./app-sessions');
  },

  get app_tokens() {
    return require('./app-tokens');
  },

  get marketplace_installations() {
    return require('./marketplace-installations');
  },

  get segments() {
    return require('./segments');
  },

  get redirects() {
    return require('./redirects');
  },

  get roles() {
    return require('./roles');
  },

  get slugs() {
    return require('./slugs');
  },

  get schedules() {
    return require('./schedules');
  },

  get posts() {
    return require('./posts');
  },

  get settings() {
    return require('./settings');
  },

  get notifications() {
    return require('./notifications');
  },

  get mail() {
    return require('./mail');
  },

  get members() {
    return require('./members');
  },

  get members_metafields() {
    return require('./member-metafields');
  },

  get tiers() {
    return require('./tiers');
  },

  get checkout_config() {
    return require('./stripe-checkout-config');
  },

  get checkout_preview() {
    return require('./stripe-checkout-preview');
  },

  get checkout_branding() {
    return require('./stripe-checkout-branding');
  },

  get images() {
    return require('./images');
  },

  get media() {
    return require('./media');
  },

  get files() {
    return require('./files');
  },

  get users() {
    return require('./users');
  },

  get previews() {
    return require('./previews');
  },

  get email_post() {
    return require('./email-posts');
  },

  get emails() {
    return require('./emails');
  },

  get oembed() {
    return require('./oembed');
  },

  get config() {
    return require('./config');
  },

  get themes() {
    return require('./themes');
  },

  get site() {
    return require('./site');
  },

  get custom_theme_settings() {
    return require('./custom-theme-settings');
  },

  get slack() {
    return require('./slack');
  },

  get session() {
    return require('./session');
  },

  get members_stripe_connect() {
    return require('./members-stripe-connect');
  },

  get links() {
    return require('./links');
  },

  get search_index() {
    return require('./search-index');
  },

  get tinybird() {
    return require('./tinybird');
  },

  get featurebase() {
    return require('./featurebase');
  },
};
