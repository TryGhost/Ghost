import errors from '@tryghost/errors';
import { unreachable } from '#support/errors';
import type { Namespace } from '@tryghost/metafield-types/identity';
import { MEMBER_ACCESS, type MemberAccess } from '@tryghost/metafield-types';
import type { Principal } from '../../../auth/principal';
import { isSameParty, partyOf, type Party } from './parties';

/**
 * Whether a namespace can be used at all. While it can't, each of its fields reads as archived
 * whatever status it holds, so whatever already happens to an archived field happens to every
 * one of them, and none of them can be changed. Nothing is stored, so each comes back as it was
 * once the namespace is available again.
 */
export interface AvailabilityLimit {
  kind: 'availability';
  /** Asked on every read and change, as what answers it can change while Ghost runs. */
  isAvailable(): boolean;
  /** Throws the limit's own reason for refusing a change, once `isAvailable` has said no. */
  refuse(): Promise<void>;
}

/** How many fields a namespace may hold, asked whenever fields are added to it. */
export interface CountLimit {
  kind: 'count';
  /** Refuses adding `adding` fields to the `held` the namespace already has, with its own reason. */
  assertRoom(held: number, adding: number): Promise<void>;
}

/** Something holding a namespace's fields back. Each kind is applied where it bites, below. */
export type NamespaceLimit = AvailabilityLimit | CountLimit;

/** What a requester may do with values: nothing, read them, or read and write them. */
export type Level = MemberAccess;

/** A level a namespace's owner grants another party on all of the namespace's fields. */
export interface PartyGrant {
  party: Party;
  level: Level;
}

/**
 * Which of a namespace's fields a requester's level reaches: all of them, none of them, or the ones
 * whose stored level is one of `levels`. Worked out from the registrations for each read.
 */
export type Grant =
  | { fields: 'all' }
  | { fields: 'none' }
  | { fields: 'by stored level'; levels: readonly Level[] };

/**
 * A namespace as it is registered: its owner, its limits and what it grants other parties. Whatever
 * puts fields in a namespace registers it, and this domain applies the rules, so it never has to
 * know why its limits and grants are what they are.
 *
 * The owner manages the namespace's fields (defines, renames, reorders, archives, restores and
 * deletes them) and reads and writes all of their values. Another party gets only what it is
 * granted. A member gets, on their own record, the level each field states for members, where the
 * resource stores one, and an unknown requester gets nothing.
 */
export interface NamespaceRegistration {
  namespace: Namespace;
  owner: Party;
  /** Every limit on the namespace. They stack: each one applies. */
  limits: readonly NamespaceLimit[];
  /** What parties other than the owner may do with the namespace's values. */
  grants: readonly PartyGrant[];
}

/** A namespace and what one requester is granted of its fields. */
export interface NamespaceGrant {
  namespace: Namespace;
  grant: Grant;
}

export interface Namespaces {
  /**
   * The registration of a namespace someone owns. Nobody owns any other, so no field can be
   * defined there and nobody reaches a field stored there.
   */
  owned(namespace: Namespace): NamespaceRegistration;
  /**
   * Registers a namespace while Ghost runs, as an app's will be when it is installed. Refuses a
   * namespace already registered, as two owners can't share one.
   */
  register(registration: NamespaceRegistration): void;
  /**
   * Takes a namespace's registration away, as uninstalling its app will. Its fields stay stored,
   * and nobody reaches them until it is registered again.
   */
  unregister(namespace: Namespace): void;
  /** The namespaces unavailable right now, whose fields read as archived. */
  unavailable(): Namespace[];
  /**
   * Refuses any change to the namespace's fields by anyone but its owner, or that its limits don't
   * allow, in that order, so a requester who may not manage the namespace learns nothing of its
   * limits.
   */
  assertChangeable(principal: Principal, namespace: Namespace): Promise<void>;
  /** Refuses adding `adding` fields to the `held` the namespace already has. */
  assertRoom(namespace: Namespace, held: number, adding: number): Promise<void>;
  /**
   * What `principal` may read in each registered namespace. Nobody reads a field in a namespace
   * nobody registered, so none is listed.
   */
  readable(principal: Principal): NamespaceGrant[];
  /** Whether `principal` may read `field`, by its namespace's grant, whatever the field's status. */
  canRead(
    principal: Principal,
    field: { namespace: Namespace; memberAccess: MemberAccess },
  ): boolean;
  /** Whether `principal` may write the values of `field`, by its namespace's grant. */
  canWrite(
    principal: Principal,
    field: { namespace: Namespace; memberAccess: MemberAccess },
  ): boolean;
}

/**
 * The namespaces fields can be defined in, each with its registration.
 *
 * A namespace is settled before any question about the requester. Asking the requester first gets
 * the order wrong in a way that shows: a request to define a field in a namespace nobody owns
 * would be refused for want of a permission, telling the requester to go and get one, when no
 * permission would have helped.
 */
export function createNamespaces(
  registrations: readonly NamespaceRegistration[],
  {
    definitionLimit,
    storesMemberLevel,
  }: {
    /** How many fields each namespace may hold, counted for each namespace alone. */
    definitionLimit: CountLimit;
    /** Whether each definition stores a member's level, laid over its namespace's. */
    storesMemberLevel: boolean;
  },
): Namespaces {
  const byNamespace = new Map(
    registrations.map((registration) => [registration.namespace, registration]),
  );

  // In a registered namespace, the owner reaches every field, another party what it is granted, a
  // member each field's own level where the resource stores one, and anyone else nothing. Nobody
  // reaches a field in a namespace nobody registered.
  const grantFor = (
    registration: NamespaceRegistration | undefined,
    principal: Principal,
    needs: readonly Level[],
  ): Grant => {
    if (!registration) {
      return NONE;
    }
    if (principal.kind === 'member') {
      return storesMemberLevel ? { fields: 'by stored level', levels: needs } : NONE;
    }
    const speaksFor = partyOf(principal);
    if (!speaksFor) {
      return NONE;
    }
    if (isSameParty(registration.owner, speaksFor)) {
      return ALL;
    }
    const granted = registration.grants.find(({ party }) => isSameParty(party, speaksFor));
    return needs.includes(granted?.level ?? MEMBER_ACCESS.none) ? ALL : NONE;
  };

  const owned = (namespace: Namespace): NamespaceRegistration => {
    const registration = byNamespace.get(namespace);
    if (!registration) {
      throw new errors.ValidationError({
        message: `Fields cannot be defined in the "${namespace}" namespace.`,
        property: 'namespace',
      });
    }
    return registration;
  };

  return {
    owned,

    register(registration) {
      if (byNamespace.has(registration.namespace)) {
        throw new errors.IncorrectUsageError({
          message: `The "${registration.namespace}" namespace is already registered.`,
        });
      }
      byNamespace.set(registration.namespace, registration);
    },

    unregister(namespace) {
      byNamespace.delete(namespace);
    },

    readable(principal) {
      return [...byNamespace.values()].map((registration) => ({
        namespace: registration.namespace,
        grant: grantFor(registration, principal, READS),
      }));
    },

    canRead(principal, field) {
      return reaches(grantFor(byNamespace.get(field.namespace), principal, READS), field);
    },

    canWrite(principal, field) {
      return reaches(grantFor(byNamespace.get(field.namespace), principal, WRITES), field);
    },

    unavailable() {
      return [...byNamespace.values()]
        .filter(({ limits }) => limits.some(makesUnavailable))
        .map(({ namespace }) => namespace);
    },

    async assertChangeable(principal, namespace) {
      const registration = owned(namespace);
      const speaksFor = partyOf(principal);
      if (!speaksFor || !isSameParty(registration.owner, speaksFor)) {
        throw new errors.NoPermissionError({
          message: `You do not have permission to manage the fields in the "${namespace}" namespace.`,
        });
      }
      for (const limit of registration.limits) {
        switch (limit.kind) {
          case 'availability':
            if (!limit.isAvailable()) {
              await limit.refuse();
            }
            break;
          case 'count':
            // Asked of adding only: no other change holds more fields.
            break;
          default:
            unreachable(limit, 'limit');
        }
      }
    },

    async assertRoom(namespace, held, adding) {
      // The namespace's own limits first, so a namespace switched off says so rather than that
      // it is full.
      for (const limit of [...owned(namespace).limits, definitionLimit]) {
        switch (limit.kind) {
          case 'availability':
            if (!limit.isAvailable()) {
              await limit.refuse();
            }
            break;
          case 'count':
            await limit.assertRoom(held, adding);
            break;
          default:
            unreachable(limit, 'limit');
        }
      }
    },
  };
}

const ALL: Grant = { fields: 'all' };
const NONE: Grant = { fields: 'none' };
/** The levels that let a requester read values, and the one that lets it write them. */
const READS: readonly Level[] = [MEMBER_ACCESS.read, MEMBER_ACCESS.write];
const WRITES: readonly Level[] = [MEMBER_ACCESS.write];

function reaches(grant: Grant, field: { memberAccess: MemberAccess }): boolean {
  switch (grant.fields) {
    case 'all':
      return true;
    case 'none':
      return false;
    case 'by stored level':
      return grant.levels.includes(field.memberAccess);
    default:
      return unreachable(grant, 'grant');
  }
}

function makesUnavailable(limit: NamespaceLimit): boolean {
  switch (limit.kind) {
    case 'availability':
      return !limit.isAvailable();
    case 'count':
      // A namespace with no room left still reads as it is stored.
      return false;
    default:
      return unreachable(limit, 'limit');
  }
}
