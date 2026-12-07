// What boot hands Core. Type-only: importing this file loads nothing, and
// bootstrap checks what it builds against these types.
import type { AdapterManager } from '#foundation/adapter-manager';
import type { EventBus } from '#foundation/events';
import type { Logger } from '#foundation/logging';
import type { SchedulingBase } from '@tryghost/adapter-base-scheduling';
import type { SSOBase } from '@tryghost/adapter-base-sso';
import type { CacheBase } from '@tryghost/adapter-base-cache';
import type { RedirectsStoreBase } from '@tryghost/adapter-base-redirects';
import type { RouteSettingsStoreBase } from '@tryghost/adapter-base-route-settings';
import type { JobsBackendBase } from '@tryghost/adapter-base-jobs';
import type { UpgradeBase } from '@tryghost/adapter-base-upgrade';
import type { StorageBase } from 'ghost-storage-base';
import type { Knex } from 'knex';
import type { LimitService } from '../shared/limits';
import type { Mail } from '../shared/mail';
import type { RequestContext } from './shared/request-context';

/** The base class each adapter type must extend. Bootstrap's `baseClasses` satisfies it. */
export type GhostAdapterBaseClasses = {
  storage: typeof StorageBase;
  scheduling: typeof SchedulingBase;
  sso: typeof SSOBase;
  cache: typeof CacheBase;
  redirects: typeof RedirectsStoreBase;
  'route-settings': typeof RouteSettingsStoreBase;
  jobs: typeof JobsBackendBase;
  upgrade: typeof UpgradeBase;
};

/** Ghost's configured adapter manager. */
export type GhostAdapterManager = AdapterManager<GhostAdapterBaseClasses>;

/** Ghost's typed event bus: its transactions are Knex's, and its emitters pass a request context. */
export type GhostEventBus = EventBus<Knex.Transaction, RequestContext>;

/**
 * What boot hands every edge, such as a `defineService` root that takes an
 * argument. An edge names what it uses as a `Pick` of this type and passes
 * single values to its components, never the object.
 *
 * It holds only what bootstrap built: one key per framework instance or shared
 * module's public interface. No services and no domain APIs.
 *
 * A type alias, not an interface: another file could add a key to an interface
 * through `declare module` augmentation, and a root could then pick a dependency
 * boot never builds. A key is added here, nowhere else.
 */
export type SiteDependencies = {
  readonly logging: Logger;
  readonly adapterManager: GhostAdapterManager;
  /** Ghost's typed event bus. Added just before `initCore`. */
  readonly eventBus: GhostEventBus;
  /** Ghost's limit service, the limits shared module's public interface. Added in the shared phase. */
  readonly limits: LimitService;
  /** Ghost's mail policy, the mail shared module's public interface. Added in the shared phase. */
  readonly mail: Mail;
};

/** What bootstrap's shared phase returns: each shared module's public interface. */
export type SharedDependencies = Pick<SiteDependencies, 'limits' | 'mail'>;
