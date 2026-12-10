/**
 * How Ghost words an app's scopes, as Admin's install review shows them, for a page that lists
 * what an app can access before it's installed, such as a marketplace's listing.
 *
 * ```ts
 * import { describeScopes } from '@tryghost/app-sdk/scopes';
 *
 * for (const line of describeScopes(['post:browse', 'member:read'])) {
 *   console.log(line.title, line.actions);
 * }
 * ```
 */

export type { AppPermissionKey } from '@tryghost/app-contracts';
export { describeScopes, type ScopeLine } from '@tryghost/app-contracts';
