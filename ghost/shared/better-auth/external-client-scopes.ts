import { APP_PERMISSION_KEYS, describeScopes, isAppPermissionKey } from '@tryghost/app-contracts';

/**
 * PROTOTYPE (oauthExternalClients). The scopes an external OAuth client (the Ghost CLI, an AI
 * connector) can ask for: Ghost Apps' scope registry, as is.
 */
export const EXTERNAL_CLIENT_SCOPES: readonly string[] = [...APP_PERMISSION_KEYS];

export function isExternalClientScope(scope: string): boolean {
  return EXTERNAL_CLIENT_SCOPES.includes(scope);
}

export interface DescribedScopeGroup {
  resource: string;
  title: string;
  scopes: { scope: string; wording: string }[];
}

/** One group per resource, worded by the registry's `describeScopes`. */
export function describeExternalScopes(scopes: readonly string[]): DescribedScopeGroup[] {
  return describeScopes(scopes.filter(isAppPermissionKey)).map((line) => ({
    resource: line.resource,
    title: line.title,
    scopes: line.scopes.map((scope, i) => ({ scope, wording: line.actions[i] })),
  }));
}
