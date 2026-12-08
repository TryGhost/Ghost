# Events

Ghost Core has a typed in-process event bus. A producer emits an event to say
that something happened, and boot decides who is told. The producer does not
know its subscribers.

An event is defined once, with a name and a Zod schema. The definition gives
emitters and subscribers the payload type, and the bus checks each payload
against it. Definitions use `defineEvent` from `#support/events`, and the
bus is `EventBus` from `#foundation/events`. The
[Support](../../framework/support/README.md#events) and
[Foundation](../../framework/foundation/README.md#events) READMEs are the API
reference, and this guide covers how Ghost uses them.

- `provideEventBus()` in
  [`ghost/bootstrap/event-bus.ts`](../../ghost/bootstrap/event-bus.ts) builds
  Ghost's one bus, with the logger and
  [`afterCommit`](../../ghost/core/server/lib/after-commit.ts).
  [`boot.js`](../../ghost/core/boot.js) calls it before `initCore`, clears its
  subscribers and adds it to `site` as `eventBus`.
- [`ghost/core/register-event-subscribers.ts`](../../ghost/core/register-event-subscribers.ts)
  is the one place subscribers are registered.

## Emitting and subscribing

Emit with `emit(event, payload, { transacting? })`. Pass `transacting` when
the emitter is inside a transaction: subscribers then run once the outermost
transaction commits, and not at all if it rolls back. The bus logs nothing
for a rollback, since the emitter already sees the transaction fail. By
default there is one exception: Knex resolves a transaction ended with
`trx.rollback()` and no error as if it had committed, so subscribers still
hear about the change. A transaction opened with
`doNotRejectOnRollback: false`, as the member importer's is, rejects instead,
and the event is dropped. Roll back by throwing from the transaction, or with
`trx.rollback(error)`.

A subscriber receives `(payload)`. It is not awaited, and a failure is logged
and affects nothing else. Use the bus for what reacts to a change that has
happened: sending email, updating a cache, calling another service. A
subscriber never writes inside the emitter's transaction. A write that must
commit or roll back with the change, such as a history record, stays a
dependency the emitter is given and awaits, as `OnUpdated` in
[`server/lib/changes.ts`](../../ghost/core/server/lib/changes.ts) is.

Subscribers run synchronously when the emit has no transaction: they are
called before `emit` returns, and an `async` handler runs up to
its first `await`. Two legacy subscribers that have yet to move to the bus
depend on being called this way, and must keep it when they are ported:

- the [settings cache](../../ghost/core/shared/settings-cache/cache-manager.js)
  updates itself from the settings model events, and code such as the signing
  key service reads the cache straight after saving a setting;
- the [sitemap](../../ghost/core/frontend/services/sitemap/site-map-manager.js)
  clears its list of routes on `RoutesReset`, and must have done so before the
  routers register again.

Events to read as examples:

- [`email.suppressed`](../../ghost/core/shared/events/email-suppressed-event.ts)
  is emitted with `emit` by the email suppression list once it has stored a
  bounce or a spam complaint, or found one already stored. The members API disables email for the member
  from it.
- [`member.commented`](../../ghost/core/shared/events/member-comment-event.ts)
  is emitted with `emit` by the comments service, which does not know that
  the members events service updates the member's last-seen time from it.
- [`member.link_clicked`](../../ghost/core/shared/events/member-link-click-event.ts)
  is emitted by link tracking once it has saved a click. A click on a link in
  an automation email is saved in the same transaction as the automation's
  click record, so it is emitted with `transacting` and the members events
  service hears of it only once that transaction commits.

## Defining an event

- **Where.** A definition lives in
  [`ghost/core/shared/events/`](../../ghost/core/shared/events/), which all
  of Core can import. It lives in `<service>/events.ts` instead when its schema
  is built from the service's own model, which `shared/` cannot import.
- **Name.** `noun.past_tense`, such as `member.commented`. Names are unique
  across Core, and the inventory test rejects a duplicate.
- **Schema.** A schema is the domain shape of the payload: what subscribers
  read. It has no database row codecs, transforms, defaults or coercion,
  because the bus delivers the object that was emitted, not the parsed one.
  Use `opaque<T>()` only for a live object that an existing subscriber needs,
  such as a model.
- **Synchronous schema.** Every check in the schema is synchronous. The bus
  validates with `safeParse`, which throws when validation reaches an async
  refinement. The bus logs that as a failed validation, or throws in tests,
  and a rejection from the refinement is unhandled.
- **Payload type.** Export `EventPayload<typeof TheEvent>` beside the
  definition. Subscribers import that type and never the definition.
- **Allowlist.** A service implementation may import at runtime only the
  files in `shared/events/` that `serviceDependencyAllowlist` in
  [`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs) names. A new
  runtime import of a definition needs an entry there, with its reason, or
  `pnpm lint:boundaries` rejects it in a service whose dependency checks are
  enforced; a service with `dependencyChecks: deferred` only reports it. A
  type-only import of a payload type needs no entry.

## Subscribing a service

A service exposes a handler method and the type of the handlers it offers. It
never subscribes itself.
[`register-event-subscribers.ts`](../../ghost/core/register-event-subscribers.ts)
connects each event to its handlers in `registerInInitServices`, which boot
calls in `initServices` once the subscribers' dependencies have initialized
and before jobs start. A subscriber registered there misses an event emitted
earlier in boot, so check whether the event is emitted during boot.

A service root that emits takes the bus as
`Pick<SiteDependencies, 'eventBus'>` and passes it to the classes that emit,
as the [services guide](../../ghost/core/server/services/README.md#what-boot-hands-a-root)
describes. A service that is built when its module loads, before boot has the
bus, is given it by boot in `init` instead. Code that cannot take arguments
yet, such as a model plugin, would need an accessor for the bus on the
[composition bridge](../../ghost/bootstrap/README.md#the-composition-bridge);
there is none, because no code needs one today.

## Testing

- **An invalid payload throws in tests.** In production a payload that fails
  its schema is logged and still delivered. The shared test setup calls
  `setThrowOnValidationError(true)` on boot's bus before each test, so the
  emit throws instead. A legacy subscriber around the emit, such as the
  suppression list's bounce listener or link tracking's redirect listener,
  catches and logs that error, so a test of a port asserts the port's effect
  and does not rely on the throw. A test that builds its own `EventBus` calls
  `setThrowOnValidationError(true)` too, or gives the bus a stubbed logger and
  asserts `warn` is not called.
- **Get boot's bus from `getEventBus()`.** `provideEventBus()` keeps the bus
  on `globalThis`, so a test reaches the bus boot built whichever copy of the
  module it loads. A unit test of a root builds its own `EventBus` and passes
  it to `init`.
- **Wait with `allSettled()`.** `getEventBusForTests()` in
  [`ghost/test/utils/event-bus.ts`](../../ghost/test/utils/event-bus.ts)
  returns the bus's test helpers. The shared test setup already waits for the
  bus to settle after each test.
- **Test the registration.** The registration tests are in
  [`ghost/test/unit/register-event-subscribers/`](../../ghost/test/unit/register-event-subscribers/),
  with dependency helpers in
  [`ghost/test/utils/register-event-subscribers.ts`](../../ghost/test/utils/register-event-subscribers.ts).
  [`completeness.test.ts`](../../ghost/test/unit/register-event-subscribers/completeness.test.ts)
  fails when a defined event has no subscriber and is not listed there as
  having none.

## Porting a legacy event

Ghost has four older event mechanisms, which the bus replaces one event at a
time:

- domain events, dispatched as class instances through
  [`@tryghost/domain-events`](../../packages/domain-events/src/domain-events.ts);
- common events, emitted by string name on
  [`server/lib/common/events.js`](../../ghost/core/server/lib/common/events.js);
- model events, which Bookshelf models emit on that same emitter through
  [`emitChange`](../../ghost/core/server/models/base/plugins/events.js);
- routing events, on the frontend's
  [`routing/events.ts`](../../ghost/core/frontend/services/routing/events.ts).

[`ghost/core/legacy-event-inventory.yaml`](../../ghost/core/legacy-event-inventory.yaml)
lists the files that still import, emit to or subscribe to one of them, in
the call forms its scanner recognizes. It is the list of what is left.
[`legacy-event-inventory.test.ts`](../../ghost/test/unit/legacy-event-inventory.test.ts)
scans Core and fails when the file and the code differ in either direction,
so a new use in a recognized form has to be added to the file, where a
reviewer sees it. A use written another way, such as the domain events bus
under a variable name the scanner does not know, can escape it, so the scan
is a guard and not proof. The list should only get shorter.

To port an event:

1. Replace its class or string name with a `defineEvent` definition.
2. Emit it through the bus. Keep the timing it had: `emit` without
   `transacting` where the legacy emit was synchronous.
3. Turn each listener into a handler method on its service, and register it in
   `register-event-subscribers.ts`.
4. Regenerate the inventory and commit the result:

   ```bash
   pnpm --filter ghost event-inventory:update
   ```

Port one event per commit. Before adding `transacting` to an existing emit,
read every subscriber: one that relied on running before the emit returned
will now run later.

## Design notes

### Why Zod

One declaration gives both the static type, through `z.infer`, and the
runtime check. Every delivery is in-process today. If events are ever queued
across an upgrade, the schema is also where a payload's version would be
checked.

### Why not `node:events`

The common emitter and the routing emitter are plain `EventEmitter`s, and
domain events wrap one. An `EventEmitter` does not await an async listener, so
its rejection is unhandled. A listener that throws stops the listeners after
it and throws into the emitter. It has no notion of a transaction, so a
listener cannot wait for the emitter's commit. Payloads are
unchecked. Domain events catch and log a listener's error, and model events
wait for the commit, but each mechanism solves only its own part.
