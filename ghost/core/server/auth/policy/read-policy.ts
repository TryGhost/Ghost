import errors from '@tryghost/errors';
import type { Column } from '../../data/schema/relations';
import type { TableName } from '../../data/schema/schema';
import {
  type AcceptedKeys,
  type AnyFilterDescription,
  type ColumnsRead,
  type ReachableColumns,
  type Step,
  readsByKey,
  refuseWhere,
} from '../../lib/filters';
import { type Capability, capabilities } from './capabilities';
import { missingScope } from './scopes';

interface TableReadPolicy {
  readonly default?: Capability;
  readonly columns?: Readonly<Record<string, Capability>>;
}

type ReadPolicy = Readonly<Record<string, TableReadPolicy>>;

type CheckedReadPolicy<Policy> = {
  readonly [Table in keyof Policy]: Table extends TableName
    ? {
        readonly default?: Capability;
        readonly columns?: { readonly [Name in Column<Table>]?: Capability };
      }
    : never;
};

export function defineReadPolicy<const Policy extends CheckedReadPolicy<Policy>>(
  policy: Policy,
): Policy {
  return policy;
}

type DefaultOf<TablePolicy> = TablePolicy extends { readonly default: infer Scope } ? Scope : never;

export type ScopeOf<Policy, Read> = string extends Read
  ? Capability
  : Read extends `${infer Table}.${infer Name}`
    ? Table extends keyof Policy
      ? Policy[Table] extends { readonly columns: { readonly [Key in Name]: infer Scope } }
        ? Scope
        : DefaultOf<Policy[Table]>
      : never
    : never;

export type ScopesFor<Description, Policy, Key extends AcceptedKeys<Description>> = ScopeOf<
  Policy,
  ColumnsRead<Description, Key>
>;

type Uncovered<Description, Policy> = {
  [Read in ReachableColumns<Description>]: [ScopeOf<Policy, Read>] extends [never] ? Read : never;
}[ReachableColumns<Description>];

type Covering<Description, Policy> = {
  readonly [Read in Uncovered<Description, Policy>]: 'a policy line or its table default';
};

function scopeOf(policy: ReadPolicy, read: string): Capability {
  const [table, column] = read.split('.');
  const tablePolicy = new Map(Object.entries(policy)).get(table);
  const scope =
    new Map(Object.entries(tablePolicy?.columns ?? {})).get(column) ?? tablePolicy?.default;
  if (!scope) {
    throw new errors.IncorrectUsageError({ message: `The read policy has no scope for ${read}.` });
  }
  return scope;
}

export function scopesByKey<
  const Description extends AnyFilterDescription,
  const Policy extends ReadPolicy,
>(
  description: Description,
  policy: Policy & NoInfer<Covering<Description, Policy>>,
): ReadonlyMap<string, readonly Capability[]> {
  return new Map(
    [...readsByKey(description)].map(([key, reads]) => [
      key,
      [...new Set(reads.map((read) => scopeOf(policy, read)))],
    ]),
  );
}

export function refuseUnreadable(scopes: ReadonlyMap<string, readonly Capability[]>): Step {
  return refuseWhere((key, { context }) => {
    const held = context?.principal ? capabilities(context.principal).scopes : 'unlimited';
    if (held === 'unlimited') {
      return false;
    }
    const needed = scopes.get(key);
    return needed === undefined || missingScope(held, needed) !== undefined;
  });
}
