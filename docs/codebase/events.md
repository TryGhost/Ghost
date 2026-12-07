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

An event is either transactional or not, and its definition says which.

| Definition                          | Emit with                                                      | Subscribers                    |
| ----------------------------------- | -------------------------------------------------------------- | ------------------------------ |
| `transactional: false`, the default | `emit(event, payload, { transacting? })`                       | `afterCommit`                  |
| `transactional: true`               | `emitInTransaction(event, payload, { transacting, context? })` | `inTransaction`, `afterCommit` |

Use `emit` when nothing a subscriber does has to be saved with the change.
Pass `transacting` when the emitter is inside a transaction, so subscribers
never hear about a change that was rolled back. The exception is
`trx.rollback()` called without an error, which Knex resolves as if the
transaction had committed, so subscribers still hear about the change. Roll
back by throwing from the transaction, or with `trx.rollback(error)`.

Use `emitInTransaction` when a subscriber's write must commit or roll back
with the emitter's. The emitter awaits it, and an error from a subscriber is
the emitter's error: let it propagate so the transaction rolls back.

A subscriber registers for one of two phases:

- **`inTransaction`** handlers receive `(trx, context, payload)` and write
  through `trx`. They run one at a time, in registration order, before the
  emit resolves. Use this phase for a write that must not exist without the
  change, such as a history record.
- **`afterCommit`** handlers receive `(payload)`. They run once the change has
  committed, are not awaited, and a failure is logged and affects nothing
  else. Use this phase for everything that reacts to a change that has
  happened: sending email, updating a cache, calling another service.

`afterCommit` runs synchronously when the emit has no transaction: the
handlers are called before `emit` returns, and an `async` handler runs up to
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
  bounce or a spam complaint. The members API disables email for the member
  from it.
- [`member.commented`](../../ghost/core/shared/events/member-comment-event.ts)
  is emitted with `emit` by the comments service, which does not know that
  the members events service updates the member's last-seen time from it.
- [`segment.added`, `segment.edited` and `segment.deleted`](../../ghost/core/server/services/segments/events.ts)
  are emitted with `emitInTransaction` by the segments service. The staff
  action that records each change is written by an `inTransaction`
  subscriber, so it is saved or rolled back with the segment.

## Defining an event

- **Where.** A definition lives in
  [`ghost/core/shared/events/`](../../ghost/core/shared/events/), which every
  layer can import. It lives in `<service>/events.ts` instead when its schema
  is built from the service's own model, which `shared/` cannot import.
- **Name.** `noun.past_tense`, such as `member.commented`. Names are unique
  across Core, and the inventory test rejects a duplicate.
- **Schema.** A schema is the domain shape of the payload: what subscribers
  read. It has no database row codecs, transforms, defaults or coercion,
  because the bus delivers the object that was emitted, not the parsed one.
  Use `opaque<T>()` only for a live object that an existing subscriber needs,
  such as a model.
- **Synchronous schema.** Every check in the schema is synchronous. The bus
  validates with `safeParse`, which cannot wait for an async refinement, and
  a rejection from one is unhandled.
- **Payload type.** Export `EventPayload<typeof TheEvent>` beside the
  definition. Subscribers import that type and never the definition.
- **Allowlist.** A service implementation may import only the files in
  `shared/events/` that `serviceDependencyAllowlist` in
  [`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs) names. Add the
  new definition there, with its reason, or `pnpm lint:boundaries` rejects the
  import.

## Subscribing a service

A service exposes a handler method and the type of the handlers it offers. It
never subscribes itself.
[`register-event-subscribers.ts`](../../ghost/core/register-event-subscribers.ts)
connects each event to its handlers, in one function per boot phase:

- `registerInInitCore` runs at the end of `initCore`, for subscribers that
  need only what `initCore` has ready.
- `registerInInitServices` runs once every service in `initServices` has
  initialized. A subscriber registered here misses an event emitted earlier in
  `initServices`, so check whether the event is emitted during boot.

Within a function, `inTransaction` registrations come first.

A service root that emits takes the bus as
`Pick<SiteDependencies, 'eventBus'>` and passes it to the classes that emit,
as the [services guide](../../ghost/core/server/services/README.md#what-boot-hands-a-root)
describes. A service that is built when its module loads, before boot has the
bus, is given it by boot in `init` instead. Code that cannot take arguments
yet, such as a model plugin, would read it through the
[composition bridge](../../ghost/bootstrap/README.md#the-composition-bridge);
no code does today.

## Testing

- **Assert `logger.warn` is not called.** A payload that fails its schema is
  logged and still delivered, so a test that ignores the logger passes with a
  wrong schema. Give the bus a stubbed logger and assert on it, or call
  `setThrowOnValidationError(true)`.
- **Get boot's bus from `getEventBus()`.** `provideEventBus()` keeps the bus
  on `globalThis`, so a test reaches the bus boot built whichever copy of the
  module it loads. A unit test of a root builds its own `EventBus` and passes
  it to `init`.
- **Wait with `allSettled()`.** `getEventBusForTests()` in
  [`ghost/test/utils/event-bus.ts`](../../ghost/test/utils/event-bus.ts)
  returns the bus's test helpers. The shared test setup already waits for the
  bus to settle after each test.
- **Test the registration.** Each boot phase has a test file under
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
lists every file that still imports, emits to or subscribes to one of them.
It is the list of what is left.
[`legacy-event-inventory.test.ts`](../../ghost/test/unit/legacy-event-inventory.test.ts)
scans Core and fails when the file and the code differ in either direction,
so a new use of a legacy mechanism has to be added to the file, where a
reviewer sees it. The list should only get shorter.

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
listener cannot join the emitter's write or wait for its commit. Payloads are
unchecked. Domain events catch and log a listener's error, and model events
wait for the commit, but each mechanism solves only its own part.

### What `context` is

`context` is the request context an `inTransaction` handler receives beside
the payload: who made the request, as
[`RequestContext`](../../ghost/core/shared/request-context.ts). It is the
same argument as in `OnUpdated` in
[`server/lib/changes.ts`](../../ghost/core/server/lib/changes.ts). It is
separate from the payload because who made the request is not part of what
happened.
