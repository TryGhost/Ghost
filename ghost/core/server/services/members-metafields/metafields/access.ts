import type { Knex } from 'knex';
import { z } from 'zod';
import type { Capability, HoldsCheck } from '../../../auth/policy/capabilities';
import type { FieldIdentity } from './queries';

const ACCESS_LEVELS = ['none', 'read', 'write', 'manage'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const AccessPolicySchema = z
  .array(
    z.object({
      holds: z.templateLiteral([z.string(), ':', z.string()]),
      level: z.enum(ACCESS_LEVELS),
    }),
  )
  .readonly() satisfies z.ZodType<AccessPolicy>;
export type AccessPolicy = readonly { holds: Capability; level: AccessLevel }[];

export function reaches(level: AccessLevel, needed: AccessLevel): boolean {
  return ACCESS_LEVELS.indexOf(level) >= ACCESS_LEVELS.indexOf(needed);
}

export function levelOf(holds: HoldsCheck, policy: AccessPolicy): AccessLevel {
  return policy.reduce<AccessLevel>(
    (highest, binding) =>
      !reaches(highest, binding.level) && holds(binding.holds) ? binding.level : highest,
    'none',
  );
}

export function laidOver(defaults: AccessPolicy, own: AccessPolicy): AccessPolicy {
  return [
    ...defaults.filter((binding) => !own.some((each) => each.holds === binding.holds)),
    ...own,
  ];
}

export interface FieldAccess {
  readable(db: Knex, holds: HoldsCheck): Promise<FieldIdentity[]>;
}
