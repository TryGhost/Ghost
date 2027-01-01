import type { Principal } from '../principal';
import { capabilities } from './capabilities';
import { changesCodeInjection, codeInjectionRefusal, type CodeInjection } from './code-injection';

/**
 * The refusal of a tag write the principal's scopes don't allow: one that would change the
 * tag's code injection, without `tag:set_code_injection`. `attrs` are the fields the request
 * sends, as the permission stage picks them. `from` gives the code injection the tag has, or
 * none for a new tag, and is only called for a principal that has scopes and sends some.
 */
export async function tagWriteRefusal(
  principal: Principal | null | undefined,
  attrs: Record<string, unknown>,
  from: () => Promise<CodeInjection>,
) {
  if (!principal) {
    return undefined;
  }
  const { scopes } = capabilities(principal);
  const sendsNone =
    attrs.codeinjection_head === undefined && attrs.codeinjection_foot === undefined;
  if (scopes === 'unlimited' || sendsNone || scopes.has('tag:set_code_injection')) {
    return undefined;
  }
  return changesCodeInjection(attrs, await from()) ? codeInjectionRefusal(principal) : undefined;
}
