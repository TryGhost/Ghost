# Support

This directory holds the two pieces of Ghost's original Support home that stay
with the application. Application-independent code Ghost imports directly
lives in [`framework/support`](../../../framework/support/README.md) and is
imported through `#support/*`.

- [`define-service.ts`](define-service.ts) is the lifecycle helper that every
  service root that is not a legacy service default-exports, as the
  [services guide](../server/services/README.md) requires. A root built with
  it keeps the running instance behind a `.service` getter, which is
  application state, and the service checks, lint rules and `gx` generator
  rely on its path, so it stays with the application.
- [`clock.ts`](clock.ts) exports `moment`, Ghost's own Moment Timezone
  instance, which [`overrides.js`](../server/overrides.js) configures at
  startup.

Code in this directory has no knowledge of Ghost's features, domain models,
business rules or configuration. Application code depends on it; it does not
depend on application code, including `shared`.

## Clock

For the current time and calendar dates, use `#support/time`:

```ts
import { getUnixTime, startOfLocalDay } from '#support/time';
```

Its exports are listed in the
[Support README](../../../framework/support/README.md#time).

[`clock.ts`](clock.ts) keeps one deprecated export, `moment`, so existing
Moment Timezone operations work while services migrate; callers can change
their import without rewriting date logic. It is the same library instance
Ghost uses everywhere, so it shares the UTC default timezone that Ghost sets
at startup. Remove it when no file imports it.

These services still import it:

- `server/services/stats/`: `posts-stats-service.js`,
  `members-stats-service.js`, `subscription-stats-service.js`,
  `referrers-stats-service.js`, `mrr-stats-service.js` and
  `utils/date-utils.js`;
- `server/services/staff/staff-service-emails.js`;
- `server/services/comments/`: `comments-service.js` and
  `comments-service-emails.js`.

[`clock.test.ts`](../../test/unit/support/clock.test.ts) tests the export.

## Service initialization

[`defineService(name, create)`](define-service.ts) gives a service root `init()`,
`stop()` and a `.service` getter. `name` identifies the service in the error raised
when it is used before initialization. The `create` callback runs when `init()` is
called, not when the service root is declared. `create` is synchronous: it
builds and returns the instance, and work that must be awaited goes in a
`start` hook (see [Starting and stopping](#starting-and-stopping)). The types
reject a `create` that returns a promise. They cannot see one behind `any`, so
`init()` also rejects one at runtime with an `IncorrectUsageError` and publishes
nothing, as when `create` throws.

### Responsibilities

- **Boot** binds the root and awaits `init()` in the appropriate startup phase,
  before code uses the service. It must await `init()` even when the root has
  no `start` hook:

  ```js
  const example = require('./server/services/example').default;
  await example.init();
  ```

- **The author of the `create` callback** constructs the instance and returns
  it synchronously. Startup work that must be awaited before the service is
  ready belongs in `start`. Neither may recursively initialize its own service
  root.
- **Consumers** use `.service` after initialization. Reading it earlier throws.

### Dependencies

A service root's `create` may take one argument: what boot hands it. Support
cannot import application code, so `defineService` does not know that type. It
takes the type `create` declares on its parameter, and `init()` then requires an
argument of that type and passes it to `create`. A root whose `create` takes
nothing is initialized with `init()`. Only the call that runs `create` uses the
argument.

In Ghost Core, that argument is a destructured `Pick` of
[`SiteDependencies`](../site-dependencies.ts), the object boot builds from what
bootstrap built, and boot passes the same `site` object to every root that
takes one. A root passes its components single values, not the object, and
builds or requires everything else itself, such as config or a request client:

```ts
export default defineService('Example', ({ logging }: Pick<SiteDependencies, 'logging'>) => {
  const config = require('../../../shared/config');
  return new ExampleService({ config, logging });
});
```

```js
await example.init(site);
```

The type check rejects a `Pick` of a name `SiteDependencies` does not hold, and
the `ghost/service-root-shape` lint rule rejects a `create` argument of any
other shape, and any `create` it cannot prove is the one that runs, such as an
imported factory or a lifecycle object with a spread. The
[services guide](../server/services/README.md#what-boot-hands-a-root) lists the
shapes a root may use and describes what `SiteDependencies` holds.

### Readiness and retries

Concurrent calls to `init()` share one attempt. After successful initialization,
subsequent calls retain the same instance. If `create` throws, `init()`
rejects with that error and `.service` remains unavailable. A later
explicit call to `init()` invokes `create` again; there is no automatic retry.

The callback author must release resources acquired during a failed attempt
before throwing. For example, remove listeners already registered or stop
timers already started by that attempt.

`defineService` resets its own initialization state after failure. It cannot
release those resources: it has no knowledge of the callback's startup work and
has not received a ready instance. Without cleanup, a retry could leave both the
failed and successful instances listening for the same event.

A service that acquires resources can leave this cleanup to `defineService` by
acquiring them in a `start` hook instead.

### Starting and stopping

Pass an object instead of a callback to separate what a service builds once from
what it acquires on each boot:

```ts
defineService('Example', {
  create: () => new ExampleService(dependencies),
  start: (service) => service.subscribeEvents(),
  stop: (service) => service.unsubscribeEvents(),
});
```

- **`create`** runs once per process. The instance survives `stop()`, so consumers
  that hold it keep a valid reference.
- **`start`** runs after `create`, and again on each `init()` that follows a
  `stop()`. `.service` is unavailable until the first `start` resolves.
- **`stop`** drains pending work and releases what `start` acquired. `root.stop()`
  does nothing unless the service is started. `.service` stays readable afterwards.

Call `stop()` only after `init()` has resolved, and `init()` only after a `stop()`
has resolved. Overlapping the two is not supported.

If `start` fails, `defineService` calls `stop` and rejects `init()` with the
original error, so `stop` must be safe after a partial `start`. A retry runs
`start` again without calling `create`. If that cleanup throws, its error
replaces the original. If `stop` fails, `stop()` rejects and a later `init()`
still starts the service.

`defineService` does not know when the application stops. Boot connects the two,
for example by registering `root.stop()` as a server cleanup task. Hooks run with
no deadline of their own. A root without hooks has a `stop()` that does nothing.

See the [service-author example](../server/services/README.md#initialization)
for IndexNow's hooks and their tests. Background job registration remains with its
existing owners; `defineService` does not provide that hook.

### Transitional extras

An optional third argument preserves helpers that still accompany a service root:

```ts
const example = defineService('Example', createService, { isAvailable });
example.extras.isAvailable();
```

The supplied object and its member types are retained. Without that argument the
root exposes only `init`, `stop` and `service`. The helper never invokes extras or assigns
them lifecycle meaning. They do not change readiness, initialization retries or
resource ownership; each caller must respect the extra's documented timing.

This is a temporary migration interface. The [services guide](../server/services/README.md)
describes how to catalogue extras while their eventual ownership is established.
