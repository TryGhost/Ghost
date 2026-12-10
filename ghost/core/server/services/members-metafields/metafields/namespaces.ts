import errors from '@tryghost/errors';
import { unreachable } from '#support/errors';
import type { Namespace } from '@tryghost/metafield-types/identity';
import type { HoldsCheck } from '../../../auth/policy/capabilities';
import { laidOver, levelOf, reaches, type AccessLevel, type AccessPolicy } from './access';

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

/**
 * A namespace as it is registered: its limits, who may see and manage it, and who may do what with
 * its fields' values unless a field says otherwise. Whatever puts fields in a namespace registers
 * it, and this domain applies the rules, so it never has to know why they are what they are.
 */
export interface NamespaceRegistration {
  namespace: Namespace;
  /** Every limit on the namespace. They stack: each one applies. */
  limits: readonly NamespaceLimit[];
  policy: AccessPolicy;
  fieldDefaults: AccessPolicy;
}

export interface Namespaces {
  /**
   * Registers a namespace while Ghost runs, as an app's will be when it is installed. Refuses a
   * namespace already registered.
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
   * Refuses any change to the namespace's fields by a principal that may not manage it, or that
   * its limits don't allow, in that order, so a principal who may not manage the namespace learns
   * nothing of its limits.
   */
  assertChangeable(holds: HoldsCheck, namespace: Namespace): Promise<void>;
  /** Refuses adding `adding` fields to the `held` the namespace already has. */
  assertRoom(namespace: Namespace, held: number, adding: number): Promise<void>;
  visible(holds: HoldsCheck): Namespace[];
  fieldLevel(holds: HoldsCheck, field: { namespace: Namespace; access: AccessPolicy }): AccessLevel;
}

/**
 * The namespaces fields can be defined in, each with its registration.
 *
 * A namespace is settled before any question about the principal. Asking about the principal first
 * gets the order wrong in a way that shows: a request to define a field in a namespace nobody
 * registered would be refused for want of a permission, telling the requester to go and get one,
 * when no permission would have helped.
 */
export function createNamespaces(
  registrations: readonly NamespaceRegistration[],
  {
    definitionLimit,
  }: {
    /** How many fields each namespace may hold, counted for each namespace alone. */
    definitionLimit: CountLimit;
  },
): Namespaces {
  const byNamespace = new Map(
    registrations.map((registration) => [registration.namespace, registration]),
  );

  const sees = (holds: HoldsCheck, registration: NamespaceRegistration) =>
    reaches(levelOf(holds, registration.policy), 'read');

  const registered = (namespace: Namespace): NamespaceRegistration => {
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

    visible(holds) {
      return [...byNamespace.values()]
        .filter((registration) => sees(holds, registration))
        .map(({ namespace }) => namespace);
    },

    fieldLevel(holds, field) {
      const registration = byNamespace.get(field.namespace);
      if (!registration || !sees(holds, registration)) {
        return 'none';
      }
      return levelOf(holds, laidOver(registration.fieldDefaults, field.access));
    },

    unavailable() {
      return [...byNamespace.values()]
        .filter(({ limits }) => limits.some(makesUnavailable))
        .map(({ namespace }) => namespace);
    },

    async assertChangeable(holds, namespace) {
      const registration = registered(namespace);
      if (levelOf(holds, registration.policy) !== 'manage') {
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
      for (const limit of [...registered(namespace).limits, definitionLimit]) {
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
