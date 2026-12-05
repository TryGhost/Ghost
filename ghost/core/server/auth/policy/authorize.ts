import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import type { Principal } from '../principal';
import { appOutOfScope } from './app-refusals';
import { capabilities, capabilityKey, type Capability } from './capabilities';
import { rowRules } from './rules';
import { missingScope, scopesNeeded } from './scopes';

const messages = {
  noPermissionToAction: 'You do not have permission to perform this action',
};

export interface AuthorizeOptions {
  /** The resource, or its id, when the check is for one */
  resource?: unknown;
  /** The request's `unsafeAttrs` */
  attrs?: Record<string, unknown>;
  /** The route's finer scope. Only scoped principals need it. */
  finerScope?: string;
}

/** An allowed request; the endpoint strips `excludedAttrs` before the write. */
export interface Allowed {
  excludedAttrs?: string[];
}

export function noPermission() {
  return new errors.NoPermissionError({ message: tpl(messages.noPermissionToAction) });
}

/**
 * The refusal of a key the principal's scopes don't allow, in the words each kind of principal
 * has always been refused in. An app gets one of the refusals in `app-refusals.ts`, with a code
 * of its own.
 */
export function outOfScope(principal: Principal, key: Capability) {
  if (principal.kind === 'app') {
    return appOutOfScope(key);
  }
  if (principal.kind === 'integration') {
    return new errors.NoPermissionError({
      message: 'API tokens do not have permission to access this endpoint',
      statusCode: 403,
    });
  }
  if (principal.kind === 'user' && principal.method === 'staff_token') {
    return new errors.NoPermissionError({
      message: 'Staff tokens are not allowed to access this endpoint',
    });
  }
  return noPermission();
}

/**
 * The refusal of a principal whose scopes don't allow `key`, or the route's finer scope when it
 * has one, naming the first it lacks. `undefined` when the scopes allow both. The permission
 * stage, the permission hooks and the Admin API's route check all use it, so they refuse alike.
 */
export function scopeRefusal(principal: Principal, key: Capability, finerScope?: string) {
  const missing = missingScope(capabilities(principal).scopes, scopesNeeded(key, finerScope));
  return missing === undefined ? undefined : outOfScope(principal, missing);
}

/**
 * Resolves when the principal may take the action, and throws otherwise. A
 * row rule for the type decides, and can narrow or widen the grant, but is
 * only reached when the scopes allow the key and the route's finer scope, if
 * any. Roles hold no finer scopes, so the grant is checked for the key alone.
 */
export async function authorize(
  principal: Principal,
  action: string,
  objectType: string,
  { resource, attrs = {}, finerScope }: AuthorizeOptions = {},
): Promise<Allowed> {
  if (principal.kind === 'internal') {
    return {};
  }

  const { granted } = capabilities(principal);
  const key = capabilityKey(objectType, action);

  const refusal = scopeRefusal(principal, key, finerScope);
  if (refusal) {
    throw refusal;
  }

  if (Object.hasOwn(rowRules, objectType)) {
    return rowRules[objectType]({ principal, action, granted: granted.has(key), resource, attrs });
  }

  if (!granted.has(key)) {
    throw noPermission();
  }

  return {};
}
