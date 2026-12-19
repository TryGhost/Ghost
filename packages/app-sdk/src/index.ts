/**
 * The SDK an app's page uses to talk to Ghost from inside Admin.
 *
 * ```ts
 * import { connect } from '@tryghost/app-sdk';
 *
 * const ghost = await connect();
 * const response = await ghost.fetch('/posts/?limit=5');
 * ```
 */

export { connect } from './connect.ts';
export { GhostAppError, type GhostAppErrorCode } from './errors.ts';
export type {
  AppPermissionKey,
  AppPlace,
  ConnectOptions,
  DiscoveredApp,
  Ghost,
  GhostFetchInit,
  GhostOverlay,
  GhostPath,
  JsonBody,
  OverlayHold,
  OverlayTint,
  Place,
  Scopes,
  Session,
  Site,
  StartContext,
  Theme,
  Unsubscribe,
  User,
} from './types.ts';
