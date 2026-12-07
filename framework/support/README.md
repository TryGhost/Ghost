# @tryghost/support

Application-independent code that Ghost imports and uses directly. Support holds
no configured application instances or site-specific state, and it does not
depend on Ghost application code or on [Foundation](../foundation/README.md).

Helpers specific to a feature stay with that feature. Shared use alone does not
make a helper part of Support.

This is a framework workspace package. See the
[framework package rules](../README.md#package-rules) for its standing
architecture and maintenance rules.

## Use

Ghost imports Support by category through its `#support/*` subpath import, using
named exports:

```js
import { promisePool, validateMaxConcurrency } from '#support/async';
const { promisePool } = require('#support/async');
```

`#support/*` is the only supported way for Ghost code to use Support; do not
import `@tryghost/support` by name. `ghost/package.json` maps the alias to this
package, so Node resolves it at runtime and TypeScript resolves it through the
same package exports.

| Category      | Exports                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `async`       | `oneAtATime()`, `promisePool()`, `validateMaxConcurrency()`, `SoonestTimer`                              |
| `collections` | `AutoFillingMap`                                                                                         |
| `events`      | `defineEvent()`, `opaque()`, `EventBus`; types such as `EventPayload` and `EventHandler`                 |
| `module`      | `defineModule()`; types `Module` and `ModuleLifecycle`                                                   |
| `service`     | `defineService()`; type `ServiceLifecycle`                                                               |
| `time`        | `getUnixTime()`, `resolveTimeZone()`, `startOfLocalDay()`, `localDateOf()`, `addDays()`, `daysBetween()` |

### Async

`promisePool(tasks, maxConcurrency)` runs promise-returning tasks with at most
`maxConcurrency` running at once and resolves with nothing once all have
finished. It rejects with the first task error without waiting for the other
workers, which keep running the remaining tasks. `validateMaxConcurrency(value, name)`
throws an `IncorrectUsageError` unless `value` is a positive safe integer.

`oneAtATime(fn)` wraps an async function so at most one call runs at a time.
A call while one is running queues one more run; further calls before that run
starts are folded into it. Each call returns the promise of the run in progress
when it was made. That promise resolves when that run finishes and has started
the queued run, without waiting for the queued run, which has a promise of its
own. Errors from `fn` are swallowed.

`new SoonestTimer(fn)` runs `fn` at the soonest date passed to
`scheduleAt(date)`; a later date than the one already scheduled is ignored. It
chains timers for dates beyond `setTimeout`'s limit of about 24.8 days. The
caller builds the timer and owns it, so each timer's schedule is its own.

### Collections

`new AutoFillingMap(compute)` is a `Map` whose `get(key)` computes and stores a
missing value with `compute(key)` on first use, like the
`Map.prototype.getOrInsertComputed` proposal. It is otherwise a plain `Map`
that its creator owns: `delete()` and `clear()` invalidate entries, and
consumers can be typed as `ReadonlyMap`.

### Time

The current time and calendar dates in IANA timezones. Calendar dates are ISO
`YYYY-MM-DD` strings.

- `getUnixTime()` returns the current Unix time in whole seconds.
- `resolveTimeZone(timeZone)` returns the timezone name that `Intl` resolves,
  or `null` when `Intl` rejects it. That fixes the case of an IANA name, such
  as `utc` to `UTC`, and normalises a UTC offset, such as `-0330` to `-03:30`,
  which it also accepts. It may keep a legacy alias rather than return the
  canonical name: on Node 26 it maps `US/Eastern` to `America/New_York` but
  keeps `Asia/Calcutta`.
- `startOfLocalDay(date, timeZone)` returns the epoch milliseconds of the
  date's first instant in the timezone. Where daylight saving skips midnight,
  the day starts at the transition; where it repeats midnight, at the first.
- `localDateOf(epochMilliseconds, timeZone)` returns an instant's calendar date
  in the timezone.
- `addDays(date, days)` and `daysBetween(from, to)` do calendar arithmetic.

Support does not export Moment and does not depend on it. The few Ghost files
whose date logic still uses Moment Timezone import it directly, as the
[dependency rules](../../docs/practices/dependencies.md#import-forms) allow.

### Events

A typed in-process event bus. An event is defined once, with a name and a
[Zod](https://zod.dev/) schema, and the definition is what emitters and
subscribers share:

```ts
import { z } from 'zod';
import { defineEvent, EventBus, type EventPayload } from '#support/events';

export const InvoicePaidEvent = defineEvent({
  name: 'invoice.paid',
  schema: z.object({ invoiceId: z.string(), paidAt: z.date() }),
});
export type InvoicePaidEventPayload = EventPayload<typeof InvoicePaidEvent>;

const bus = new EventBus({ logger, afterCommit });
bus.register(InvoicePaidEvent, { afterCommit: [(payload) => sendReceipt(payload)] });
bus.emit(InvoicePaidEvent, { invoiceId, paidAt }, { transacting });
```

- `defineEvent({ name, schema, transactional? })` returns a frozen definition.
  `transactional: true` marks an event whose subscribers may write inside the
  emitter's transaction; it defaults to `false`. `EventPayload<typeof Event>`
  is the payload type, inferred from the schema.
- `new EventBus({ logger, afterCommit, testHelpers? })` builds a bus. The
  caller supplies `afterCommit(transacting, fn, onFailure)`, which runs `fn`
  once `transacting` has committed and calls `onFailure` if it rolls back. The
  bus holds no transaction library of its own. `EventBus<Transaction, Context>`
  types the transaction and the context that `inTransaction` handlers receive.
- `register(event, { inTransaction?, afterCommit? })` adds subscribers by
  phase. `inTransaction` is a type error, and throws, for an event that is not
  transactional.
- `emit(event, payload, { transacting? })` is for events that are not
  transactional. Without `transacting` it calls the `afterCommit` handlers
  before it returns. With `transacting` it hands them to the injected
  `afterCommit`, so they run once the transaction commits and not at all if
  it rolls back.
- `emitInTransaction(event, payload, { transacting, context? })` is for
  transactional events and requires `transacting`. It awaits each
  `inTransaction(trx, context, payload)` handler in registration order, then
  schedules the `afterCommit` handlers as `emit` does. The first handler that
  throws stops the rest, rejects the returned promise and schedules nothing,
  so the caller must let the error roll the transaction back: a caller that
  catches it and commits keeps whatever the earlier handlers wrote.
- `afterCommit` handlers are started in registration order and not awaited by
  the emitter or by each other. One that throws or rejects is logged with
  `logger.error`, and the others still run.
- Every emit checks the payload with `schema.safeParse`. A payload that fails
  is reported with `logger.warn` and still delivered. Subscribers always
  receive the object that was emitted, never the parsed copy, so a schema must
  not transform, coerce or default.
- `opaque<T>()` is a schema for a field that holds a live object, such as a
  model, which cannot be validated or stored. It accepts any value that is
  not `null` or `undefined` and brands the type, so `SerializableEvent<E>` and
  `HasOpaque<T>` can reject such an event at compile time wherever a payload
  would have to be stored.
- `clearSubscribers()` removes every subscriber, for a process that boots
  more than once.
- `forTests()` is available on a bus built with `testHelpers: true` and
  throws otherwise. It returns `allSettled()`, which resolves once every
  started handler and scheduled delivery has finished, `subscribe(event,
  handler)`, which adds an `afterCommit` handler and returns a function that
  removes it, and `setThrowOnValidationError(enabled)`, which makes a payload
  that fails its schema throw from the emit.

### Module

`defineModule(name, { create, start?, stop? })` gives a shared module
(`ghost/shared/<name>/`) its one shape. It returns `{ start(dependencies), stop() }`:

```ts
import { defineModule } from '#support/module';

export const limits = defineModule<LimitsDependencies, LimitService>('Limits', {
  create: () => new LimitService(),
  start: (limitService: LimitService, dependencies: LimitsDependencies) =>
    loadHostLimits(limitService, dependencies),
});

// Whoever starts the module holds the API and passes it on.
const limitService = await limits.start({ config, db, logging });
```

- `create(dependencies)` builds the module's public interface from its explicit,
  typed dependencies. It runs once and must be synchronous. A `create` that can
  return a promise fails to compile. That includes an `async` `create`, one that
  returns a union such as `Api | Promise<Api>`, and one that returns `any`:
  annotate the return type of a `create` built on an untyped library. The API
  may hold a promise, such as a readiness promise that `start` awaits. A
  JavaScript `create` that returns a promise-like value throws an
  `IncorrectUsageError` at runtime. The compile-time check sees only the API
  type: explicit type arguments that erase it, such as
  `defineModule<Dependencies, object>(…)`, still compile with an `async`
  `create`, and only that runtime check rejects it. Put asynchronous work in
  `start`.
- `start(api, dependencies)` does the startup work, such as loading state,
  subscribing and scheduling. It may be asynchronous. Its parameters take their
  types from `create`; a wider annotation is allowed but does not change them.
- `stop(api)` releases what `start` acquired. It also runs when `start` fails, so
  it must be safe after a partial start. If that cleanup also fails, `start()`
  still rejects with the `start` failure, and the cleanup failure is kept on it
  as `suppressed`, the name `SuppressedError` uses, when the error can take a
  new property: not when it is frozen, sealed, non-extensible, a proxy that
  refuses it, or not an object.
- `start(dependencies)` on the result resolves with what `create` returned once
  `start` has finished. Overlapping and repeated calls share one result until
  `stop()`, and ignore their own dependencies. A failed start keeps no result,
  so the next call tries again: it runs `create` again if `create` failed, and
  otherwise `start` again on the same instance.
- `stop()` stops a started module after any start or stop called before it, so
  overlapping `stop()` calls all wait for the `stop` hook. It does nothing if
  the module is not started. A later `start()` waits for that stop to finish,
  then runs `start` again on the same instance.
- Because starts and stops run in call order, a `start` or `stop` hook that
  never settles blocks every later `start()` and `stop()`. A hook must not await
  its own module's `start()` or `stop()`: that waits for itself and never
  settles.
- `start()` takes the dependencies `create` declares, and no argument when
  `create` declares none. A module whose `create` takes no dependencies but
  whose `start` needs some, as limits does, must pass both type arguments,
  `defineModule<Dependencies, Api>(…)`. Without them the dependencies are
  inferred from `create` as `unknown`, and the `start` hook fails to compile
  with a TS2322 error that does not say why.

The result has no `.service` or `.instance` getter. Code that needs the module
receives the API from whoever started it, not by importing the module.

Each `defineModule` call keeps its own state, and Support keeps none of its own.
A source copy and a compiled copy of one module, loaded in the same thread, are
therefore two modules with two instances. **The caller guarantees one instance
per thread**: start each module from one place in composition. If that code
can itself load twice, keep the first module it loads in a `globalThis` slot
under a `Symbol.for` key, as `ghost/bootstrap/legacy-logging-bridge.ts` does,
and start and stop that one:

```ts
const key = Symbol.for('ghost/bootstrap/limits:module');
const slot = globalThis as { [key]?: typeof limits };
// Both copies use the first copy's module, so an in-flight start, a retry
// after a failed start, and stop() all act on one instance.
const owner = (slot[key] ??= limits);
const limitService = await owner.start({ config, db, logging });
```

Keep the module, not the API it resolves with: two copies that each saw no
API yet would both start, and a later stop() would have no module to call.

The Oxlint rule `ghost/shared-module-shape` requires every
`ghost/shared/<name>/index.ts` to export one `export const <name> = defineModule(...)`,
optionally followed by a type-only `satisfies` or `as`, and no other runtime
value; type exports are allowed. See the
[ESLint configuration README](../../tools/configs/eslint/README.md).

### Service

`defineService(name, create)` gives a Ghost Core service root `init()`,
`stop()` and a `.service` getter:

```ts
import { defineService } from '#support/service';

export default defineService('Example', () => new ExampleService());
```

`name` identifies the service in the error raised when it is used before
initialization. The `create` callback runs when `init()` is called, not when
the root is declared. `create` is synchronous: it builds and returns the
instance, and work that must be awaited goes in a `start` hook (see
[Starting and stopping](#starting-and-stopping)). The types reject a `create`
that returns a promise. They cannot see one behind `any`, so `init()` also
rejects one at runtime with an `IncorrectUsageError` and publishes nothing, as
when `create` throws.

Each `defineService` call keeps its own state, and Support keeps none of its
own. The [services guide](../../ghost/core/server/services/README.md) says
where Ghost's roots live, what boot passes them and when it initializes them.

#### Responsibilities

- **The caller that owns startup** awaits `init()` before code uses the
  service, even when the root has no `start` hook.
- **The author of the `create` callback** constructs the instance and returns
  it synchronously. Startup work that must be awaited before the service is
  ready belongs in `start`. Neither may recursively initialize its own service
  root.
- **Consumers** use `.service` after initialization. Reading it earlier throws.

#### Dependencies

`create` may take one argument: the dependencies the caller of `init()` hands
it. Support does not know that type. `defineService` takes the type `create`
declares on its parameter, and `init()` then requires an argument of that type
and passes it to `create`. A root whose `create` takes nothing is initialized
with `init()`. Only the call that runs `create` uses the argument.

```ts
export default defineService('Example', ({ logging }: { logging: Logger }) => {
  return new ExampleService({ logging });
});

await example.init({ logging });
```

#### Readiness and retries

Concurrent calls to `init()` share one attempt. After successful
initialization, subsequent calls retain the same instance. If `create` throws,
`init()` rejects with that error and `.service` remains unavailable. A later
explicit call to `init()` invokes `create` again; there is no automatic retry.

The callback author must release resources acquired during a failed attempt
before throwing. For example, remove listeners already registered or stop
timers already started by that attempt.

`defineService` resets its own initialization state after failure. It cannot
release those resources: it has no knowledge of the callback's startup work
and has not received a ready instance. Without cleanup, a retry could leave
both the failed and successful instances listening for the same event.

A service that acquires resources can leave this cleanup to `defineService` by
acquiring them in a `start` hook instead.

#### Starting and stopping

Pass an object instead of a callback to separate what a service builds once
from what it acquires on each start:

```ts
defineService('Example', {
  create: () => new ExampleService(dependencies),
  start: (service) => service.subscribeEvents(),
  stop: (service) => service.unsubscribeEvents(),
});
```

- **`create`** runs once per process. The instance survives `stop()`, so
  consumers that hold it keep a valid reference.
- **`start`** runs after `create`, and again on each `init()` that follows a
  `stop()`. `.service` is unavailable until the first `start` resolves.
- **`stop`** drains pending work and releases what `start` acquired.
  `root.stop()` does nothing unless the service is started. `.service` stays
  readable afterwards.

Call `stop()` only after `init()` has resolved, and `init()` only after a
`stop()` has resolved. Overlapping the two is not supported.

If `start` fails, `defineService` calls `stop` and rejects `init()` with the
original error, so `stop` must be safe after a partial `start`. A retry runs
`start` again without calling `create`. If that cleanup throws, its error
replaces the original. If `stop` fails, `stop()` rejects and a later `init()`
still starts the service.

`defineService` does not know when the application stops. Whoever owns
shutdown connects the two, for example by registering `root.stop()` as a
cleanup task. Hooks run with no deadline of their own. A root without hooks
has a `stop()` that does nothing. Background job registration is not a hook
`defineService` provides.

#### Transitional extras

An optional third argument preserves helpers that still accompany a service
root:

```ts
const example = defineService('Example', createService, { isAvailable });
example.extras.isAvailable();
```

The supplied object and its member types are retained. Without that argument
the root exposes only `init`, `stop` and `service`. The helper never invokes
extras or assigns them lifecycle meaning. They do not change readiness,
initialization retries or resource ownership; each caller must respect the
extra's documented timing.

This is a temporary migration interface. The
[services guide](../../ghost/core/server/services/README.md#standard-root-contract)
describes how to catalogue extras while their eventual ownership is
established.

## Develop

This is a workspace package in the Ghost monorepo. From the package directory:

```bash
pnpm build   # compile to build/ with tsc (ESM)
pnpm test    # type-check + unit tests
pnpm lint    # lint source and tests
```
