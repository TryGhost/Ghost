/**
 * What a signed-out Admin needs to know about staff sign-in, published on the
 * Admin API's `/site/`. A server without the field is older than Team SSO, so
 * Admin offers password sign-in only.
 */
export type PublicAuth = {
  engine: 'legacy' | 'better-auth';
  methods: {
    /**
     * Team SSO is configured. From config, not the instance: a provider that was
     * unreachable at boot still shows here, and its sign-in answers 404.
     */
    sso: { enabled: boolean };
  };
};

export type PublicAuthDeps = {
  getConfig(key: 'auth:engine' | 'auth:sso'): unknown;
};

export function getPublicAuth(deps: PublicAuthDeps): PublicAuth {
  if (deps.getConfig('auth:engine') !== 'better-auth') {
    return { engine: 'legacy', methods: { sso: { enabled: false } } };
  }
  return { engine: 'better-auth', methods: { sso: { enabled: Boolean(deps.getConfig('auth:sso')) } } };
}
