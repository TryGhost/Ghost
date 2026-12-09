import { MEMBER_ACCESS, MEMBER_ACCESS_LEVELS, type MemberAccess } from '@tryghost/metafield-types';
import type { AccessPolicy } from './access';

const BINDINGS: Record<MemberAccess, AccessPolicy> = {
  none: [],
  read: [{ holds: 'member_metafield:read', level: 'read' }],
  write: [{ holds: 'member_metafield:edit', level: 'write' }],
};

export function bindingsFor(member: MemberAccess): AccessPolicy {
  return BINDINGS[member];
}

export function memberAccessOf(policy: AccessPolicy): MemberAccess {
  return (
    MEMBER_ACCESS_LEVELS.findLast((member) =>
      BINDINGS[member].every((binding) =>
        policy.some((own) => own.holds === binding.holds && own.level === binding.level),
      ),
    ) ?? MEMBER_ACCESS.none
  );
}
