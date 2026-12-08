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

## Emitting

`eventBus.emit(event, payload, { transacting? })` checks the payload against
the event's schema and delivers it to the event's subscribers.

- **Without `transacting`**, subscribers are called before `emit` returns. An
  `async` subscriber runs up to its first `await`.
- **With `transacting`**, subscribers are called once the outermost
  transaction has committed, and not at all if it rolls back with an error.
  Pass it whenever the emitter is inside a transaction, so subscribers do not
  hear about a change that was not saved. A rollback without an error is the
  [exception](#what-the-bus-does-not-do).

The emitter does not wait for subscribers, and a subscriber's failure is
logged and affects neither the emitter nor the other subscribers.

A service root that emits takes the bus as
`Pick<SiteDependencies, 'eventBus'>` and passes it to the classes that emit,
as the [services guide](../../ghost/core/server/services/README.md#what-boot-hands-a-root)
describes.

[`member.commented`](../../ghost/core/shared/events/member-comment-event.ts)
is the example to read. The
[comments service](../../ghost/core/server/services/comments/comments-service.js)
emits it and does not know that the members events service updates the
member's last-seen time from it, in `handleMemberComment` on
[`LastSeenAtUpdater`](../../ghost/core/server/services/members-events/last-seen-at-updater.js).

## What the bus does not do

- **Delivery is at most once.** A subscriber that throws is logged and not
  retried. A process that stops between the commit and the delivery loses the
  event. Do not use an event for work that must happen; use a
  [job](jobs.md), and read its guide for what that guarantees.
- **A subscriber cannot write in the emitter's transaction.** It runs after
  the commit, so its write is a separate write that can fail on its own. A
  write that must be saved or rolled back with the change belongs in the code
  that makes the change.
- **A rollback without an error is not seen as a rollback.** Under Knex's
  defaults `trx.rollback()` with no argument resolves the transaction as if it
  had committed, so subscribers still hear about that change. Roll back by
  throwing from the transaction, or with `trx.rollback(error)`.

## Defining an event

- **Where.** A definition lives in
  [`ghost/core/shared/events/`](../../ghost/core/shared/events/), which every
  layer can import.
- **Name.** `noun.past_tense`, such as `member.commented`. Names are unique
  across Core, and the completeness test rejects a duplicate.
- **Schema.** A schema is the domain shape of the payload: what subscribers
  read. It has no database row codecs, transforms, defaults or coercion,
  because the bus delivers the object that was emitted, not the parsed one.
- **Synchronous schema.** Every check in the schema is synchronous. The bus
  validates with `safeParse`, which cannot wait for an async refinement.
- **Payload type.** Export `EventPayload<typeof TheEvent>` beside the
  definition. Subscribers import that type and never the definition.
- **Allowlist.** A service implementation may import only the files in
  `shared/events/` that `serviceDependencyAllowlist` in
  [`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs) names. Add the
  new definition there, with its reason, or `pnpm lint:boundaries` rejects the
  import.

## Subscribing a service

A service exposes a handler method and the type of the handlers it offers. It
never subscribes itself. `registerInInitServices` in
[`register-event-subscribers.ts`](../../ghost/core/register-event-subscribers.ts)
connects each event to its handlers with `eventBus.register(event, handler)`.

Boot calls it once every service in `initServices` has initialized and before
jobs start. A subscriber registered there misses an event emitted earlier in boot,
so check whether the event is emitted during boot.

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
- **Test the registration.** The tests are under
  [`ghost/test/unit/register-event-subscribers/`](../../ghost/test/unit/register-event-subscribers/),
  with dependency helpers in
  [`ghost/test/utils/register-event-subscribers.ts`](../../ghost/test/utils/register-event-subscribers.ts).
  [`completeness.test.ts`](../../ghost/test/unit/register-event-subscribers/completeness.test.ts)
  fails when a defined event has no subscriber and is not listed there as
  having none.

## Porting a domain event

Most of Core's events are still domain events: class instances dispatched
through
[`@tryghost/domain-events`](../../packages/domain-events/src/domain-events.ts),
with subscribers that register themselves. To port one:

1. Replace its class with a `defineEvent` definition. The payload is flat:
   the fields the class kept in `data` and its `timestamp` become fields of
   the schema, and the emitter sets `timestamp`.
2. Emit it through the bus. Keep the timing it had: `DomainEvents.dispatch`
   calls subscribers before it returns, as `emit` without `transacting` does.
3. Turn each listener into a handler method on its service, and register it
   in `register-event-subscribers.ts`. Keep the listener's own error handling.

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

Domain events wrap a plain `EventEmitter`. An `EventEmitter` does not await an
async listener, so its rejection is unhandled. A listener that throws stops
the listeners after it and throws into the emitter. It has no notion of a
transaction, so a listener cannot wait for the emitter's commit. Payloads are
unchecked. Domain events catch and log a listener's error, but that solves
only one part.
