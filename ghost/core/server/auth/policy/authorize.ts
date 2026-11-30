import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import type { Principal } from '../principal';
import { capabilities, capabilityKey } from './capabilities';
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
  /** The finer scope the route needs on top of the action, from a scoped principal only */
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
 * Resolves when the principal may take the action, and throws otherwise. A
 * row rule for the type decides, and can narrow or widen the grant, but is
 * only reached when the scopes allow the key, and the finer scope when the
 * route names one. Roles hold no finer scope, so the grant is the action's alone.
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

  const { granted, scopes } = capabilities(principal);
  const key = capabilityKey(objectType, action);

  if (missingScope(scopes, scopesNeeded(key, finerScope))) {
    throw noPermission();
  }

  if (Object.hasOwn(rowRules, objectType)) {
    return rowRules[objectType]({ principal, action, granted: granted.has(key), resource, attrs });
  }

  if (!granted.has(key)) {
    throw noPermission();
  }

  return {};
}
