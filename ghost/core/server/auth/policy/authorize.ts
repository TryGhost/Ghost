import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import type { Principal } from '../principal';
import { capabilities, capabilityKey } from './capabilities';
import { rowRules } from './rules';
import { baseKey, missingScope } from './scopes';

const messages = {
  noPermissionToAction: 'You do not have permission to perform this action',
};

export interface AuthorizeOptions {
  /** The resource, or its id, when the check is for one */
  resource?: unknown;
  /** The request's `unsafeAttrs` */
  attrs?: Record<string, unknown>;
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
 * only reached when the scopes allow the key. An action that is a finer scope
 * needs it and its base key in the scopes, and is then decided as its base
 * permission, which is the one roles grant.
 */
export async function authorize(
  principal: Principal,
  action: string,
  objectType: string,
  { resource, attrs = {} }: AuthorizeOptions = {},
): Promise<Allowed> {
  if (principal.kind === 'internal') {
    return {};
  }

  const { granted, scopes } = capabilities(principal);
  const key = capabilityKey(objectType, action);

  if (missingScope(scopes, key)) {
    throw noPermission();
  }

  const base = baseKey(key);
  const [baseType, baseAction] = base.split(':') as [string, string];

  if (Object.hasOwn(rowRules, baseType)) {
    return rowRules[baseType]({
      principal,
      action: baseAction,
      granted: granted.has(base),
      resource,
      attrs,
    });
  }

  if (!granted.has(base)) {
    throw noPermission();
  }

  return {};
}
