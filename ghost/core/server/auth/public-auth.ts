import { shouldCreateInDevelopmentTables } from '../data/schema/in-development';

/**
 * How staff sign in, for the Admin API's `/site/`, which a signed-out Admin
 * reads to pick its client and whether to offer authenticator apps.
 */
export function getPublicAuth() {
  const betterAuth: boolean = require('./index').isBetterAuth;
  const labs = require('../../shared/labs');
  return {
    engine: betterAuth ? 'better-auth' : 'legacy',
    client: betterAuth ? 'better-auth' : 'ghost',
    methods: {
      // `user_two_factors` is in development, and the twoFactor plugin only registers where it exists
      totp: betterAuth && labs.isSet('staffAuthenticatorApp') && shouldCreateInDevelopmentTables(),
    },
  };
}
