import type { Principal } from '../principal';
import { appInputNotAllowed } from './app-refusals';
import { noPermission } from './authorize';

/** The code injection of a post, page or tag: what Ghost outputs as written on its own page. */
export type CodeInjection = {
  head: string | null;
  foot: string | null;
};

export const NO_CODE_INJECTION: CodeInjection = Object.freeze({ head: null, foot: null });

// Ghost outputs nothing for an empty value, as for none
const text = (value: unknown) => (value === '' ? null : (value ?? null));

/** Whether a write's fields would change the code injection stored. */
export function changesCodeInjection(attrs: Record<string, unknown>, from: CodeInjection) {
  return (
    (attrs.codeinjection_head !== undefined &&
      text(attrs.codeinjection_head) !== text(from.head)) ||
    (attrs.codeinjection_foot !== undefined && text(attrs.codeinjection_foot) !== text(from.foot))
  );
}

/**
 * The refusal of a scoped principal that would change code injection without the scope for it.
 * No app can hold that scope, so an app's refusal names the input.
 */
export function codeInjectionRefusal(principal: Principal) {
  return principal.kind === 'app' ? appInputNotAllowed('change code injection') : noPermission();
}
