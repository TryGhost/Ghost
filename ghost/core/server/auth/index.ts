// NOTE: this file must contain no export other than the `export =` below; see
// shared/config/index.ts. Each getter loads its module on first use.

// @ts-expect-error ignore erasableSyntaxOnly here: js endpoints require() this
// module and read its getters straight off module.exports.
export = {
  // auth:engine, which is fixed for the process
  get isBetterAuth(): boolean {
    return require('../../shared/config').get('auth:engine') === 'better-auth';
  },

  get authorize(): typeof import('./authorize') {
    return require('./authorize');
  },

  get authenticate(): typeof import('./authenticate').default {
    return require('./authenticate').default;
  },

  get session(): typeof import('./session').default {
    return require('./session').default;
  },

  get setup(): typeof import('./setup') {
    return require('./setup');
  },

  get passwordreset(): typeof import('./passwordreset').default {
    return require('./passwordreset').default;
  },

  get resetAuthentication(): typeof import('./reset-authentication').default {
    return require('./reset-authentication').default;
  },

  // Better Auth's session revocation; only under auth:engine better-auth
  get staffSessions(): ReturnType<typeof import('./better-auth/staff-sessions').default> {
    return require('./better-auth/staff-sessions').default();
  },

  // Password reset on Better Auth's native endpoints; only under auth:engine better-auth
  get betterAuthPasswordReset(): ReturnType<
    typeof import('./better-auth/staff-sessions').getPasswordReset
  > {
    return require('./better-auth/staff-sessions').getPasswordReset();
  },

  // App tokens from Better Auth's OAuth provider; under either engine, as it says whether apps
  // can get tokens
  get appTokens(): ReturnType<typeof import('./better-auth/app-tokens').default> {
    return require('./better-auth/app-tokens').default();
  },

  // Stripe Connect's OAuth state; only under auth:engine better-auth
  get stripeConnectState(): ReturnType<
    typeof import('./better-auth/stripe-connect-state').default
  > {
    return require('./better-auth/stripe-connect-state').default();
  },
};
