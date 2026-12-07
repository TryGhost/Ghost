# @tryghost/foundation

Foundation holds framework mechanisms that construct runtime dependencies for
injection. It does not depend on Ghost application code.

This is a framework workspace package. See the
[framework package rules](../README.md#package-rules) for its standing
architecture and maintenance rules.

## The rule

- **Foundation constructs; the application composes.** A Foundation mechanism
  knows how to build a kind of runtime dependency, such as a logger, from the
  options it is given. It does not decide which ones a site uses or how they
  are configured. Application composition, Ghost's
  [bootstrap](../../ghost/bootstrap/README.md), selects the mechanisms,
  configures them and injects the results into the code that uses them.
- **Only composition imports Foundation at runtime.** Product code and
  Support get constructed dependencies passed in. Outside `ghost/bootstrap/`
  and the adapter validation CLI, Ghost code may import a Foundation type,
  marked type-only, and nothing that runs; see the
  [framework checks](../README.md#checks). Support may not import Foundation
  at all, types included.
- **Support does not depend on Foundation.** Code that application code can
  import and use directly belongs in [Support](../support/README.md).
  Foundation may use Support.
- **Framework code does not depend on Ghost.** Foundation, like Support, must
  not import from `ghost/`, `clients/`, `contracts/` or Ghost's `#` import
  aliases.

Existing Ghost services and boot remain the supported path for product code.
Add a mechanism here only when a concrete consumer needs it, not in advance.

## Use

Ghost's application composition imports Foundation by category through its
`#foundation/*` subpath import, using named exports:

```js
const { createLogger } = require('#foundation/logging');
```

`#foundation/*` is the only supported way for Ghost code to use Foundation; do
not import `@tryghost/foundation` by name. `ghost/package.json` maps the alias
to this package.

| Category          | Exports                                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter-manager` | `AdapterManager`, `loadAdapterClass()`, `resolveAdapterEntryPoint()`, `resolveAdapterExport()`, `resolveAdapterOptions()`, `getConfiguredFeatures()`; adapter and registry types |
| `events`          | `EventBus`; types such as `AfterCommitFn`, `EventBusLogger` and `EventBusTestHelpers`                                                                                            |
| `logging`         | `createLogger()`; types `Logger`, `LoggerOptions`                                                                                                                                |

### Adapter manager

[`AdapterManager`](src/adapter-manager/adapter-manager.ts) loads, validates and
caches adapter instances by type. It knows nothing about which adapters exist,
where they are installed or how they are configured: the application constructs
it with its base-class registry, search paths, module loader and a `getConfig`
callback returning the [adapter configuration](src/adapter-manager/types.ts)
keyed by type. The `getAdapter` return type is inferred from the base-class
registry. Ghost's registry, search paths and configuration normalization live in
[`ghost/bootstrap/adapters`](../../ghost/bootstrap/adapters/index.ts), whose
`provideAdapterManager()` builds the configured instance and passes its own
`require` as the loader; `ghost/bin/validate-adapters.ts` shares the same
loader, search paths and registry so a build-time check resolves adapters
exactly as the server does.

- **Construction** registers base classes only. It reads no configuration and
  loads nothing.
- **`init()`** validates every configured adapter up front: it resolves each
  configured type and feature to a distinct class and options, loads the class,
  calls its optional static `validate`, and aggregates all failures into one
  error. It constructs no instances and does not touch cached ones. Boot calls
  it before anything uses an adapter; it is safe to call again.
- **`getAdapter(name)`** resolves `name` (`type` or `type:feature`) through
  `getConfig()` on every call, loads the class, and constructs and validates the
  instance on first use. Instances are cached by requested name and class, so a
  changed option reaches a new instance only after `clearCache()`, while
  switching the active class and back returns the earlier instance. A cached
  lookup still resolves and loads, so a class that can no longer be loaded
  throws even for a cached name. There is no readiness guard: lookups before
  `init()` work and are not validated up front.
- **`clearCache()`** drops the manager's references so the next lookup
  constructs afresh. It is not disposal: adapters own their resources, and
  consumers that retained an instance keep it.

[`loadAdapterClass`](src/adapter-manager/loader.ts) and
[`resolveAdapterOptions`](src/adapter-manager/options.ts) are exported for
callers that need resolution without a manager, such as the validation CLI. An
adapter directory with its own `package.json` resolves through its `exports`
by self-reference, and only to a file inside that directory.

### Events

[`EventBus`](src/events/event-bus.ts) delivers the typed events that
[Support's `defineEvent()`](../support/README.md#events) defines. It holds the
subscribers, so it is built once for the application and handed to the code
that emits and registers. Ghost's bootstrap builds it in
[`ghost/bootstrap/event-bus.ts`](../../ghost/bootstrap/event-bus.ts); the
[events guide](../../docs/codebase/events.md) covers how Ghost uses it.

```ts
const bus = new EventBus({ logger, afterCommit });
bus.register(InvoicePaidEvent, { afterCommit: [(payload) => sendReceipt(payload)] });
bus.emit(InvoicePaidEvent, { invoiceId, paidAt }, { transacting });
```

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
  it rolls back. Whether a rollback counts is the injected `afterCommit`'s
  decision: Ghost's treats a Knex `trx.rollback()` without an error as a
  commit, as the [events guide](../../docs/codebase/events.md#emitting-and-subscribing)
  says.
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
- `clearSubscribers()` removes every subscriber, for a process that boots
  more than once.
- `forTests()` is available on a bus built with `testHelpers: true` and
  throws otherwise. It returns `allSettled()`, which resolves once every
  started handler and scheduled delivery has finished, `subscribe(event,
  handler)`, which adds an `afterCommit` handler and returns a function that
  removes it, and `setThrowOnValidationError(enabled)`, which makes a payload
  that fails its schema throw from the emit.

### Logging

Built on the side-effect-free `@tryghost/logging/factory` entry point.

- `createLogger(options)` builds a logger from `options`. Each call builds a
  new one; it registers nothing and remembers nothing.
- Off the main thread, the logger uses the `parent` transport instead of the
  configured ones, so it logs through the logger of the thread that started
  it. `options` is not changed.

Ghost's logging composition lives in
[`ghost/bootstrap/logging.ts`](../../ghost/bootstrap/logging.ts), which builds
the logger from `ghost/loggingrc.js` and decides how Ghost shares it.

## Develop

This is a workspace package in the Ghost monorepo. From the package directory:

```bash
pnpm build   # compile to build/ with tsc (ESM)
pnpm test    # type-check + unit tests
pnpm lint    # lint source and tests
```
