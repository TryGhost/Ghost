import assert from 'node:assert/strict';
import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  defineEvent,
  EventBus,
  opaque,
  type EventBusTransaction,
  type EventHandler,
  type EventPayload,
  type HasOpaque,
  type InTransactionEventHandler,
  type SerializableEvent,
} from '../../src/events/index.ts';

class Tier {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }
}

describe('defineEvent and opaque', function () {
  it('creates a frozen event definition preserving the literal name', function () {
    const MemberCommented = defineEvent({
      name: 'member.commented',
      schema: z.object({
        memberId: z.string(),
        postId: z.string(),
        commentId: z.string(),
        timestamp: z.date(),
      }),
    });

    assert.equal(MemberCommented.name, 'member.commented');
    assert.equal(MemberCommented.transactional, false);
    assert.equal(Object.isFrozen(MemberCommented), true);
    expectTypeOf(MemberCommented.name).toEqualTypeOf<'member.commented'>();
    expectTypeOf(MemberCommented.transactional).toEqualTypeOf<false>();
    expectTypeOf<EventPayload<typeof MemberCommented>>().toEqualTypeOf<{
      memberId: string;
      postId: string;
      commentId: string;
      timestamp: Date;
    }>();

    const ExplicitNonTx = defineEvent({
      name: 'explicit.non-tx',
      transactional: false,
      schema: z.object({ id: z.string() }),
    });
    assert.equal(ExplicitNonTx.transactional, false);
    expectTypeOf(ExplicitNonTx.transactional).toEqualTypeOf<false>();

    const TxEvent = defineEvent({
      name: 'subscription.activated',
      transactional: true,
      schema: z.object({ memberId: z.string() }),
    });
    assert.equal(TxEvent.transactional, true);
    expectTypeOf(TxEvent.transactional).toEqualTypeOf<true>();
    expectTypeOf<EventPayload<typeof TxEvent>>().toEqualTypeOf<{ memberId: string }>();
  });

  it('rejects empty or whitespace-only event names', function () {
    assert.throws(
      () =>
        defineEvent({
          name: '',
          schema: z.object({}),
        }),
      { message: 'Event name must be a non-empty string' },
    );

    assert.throws(
      () =>
        defineEvent({
          name: '   ',
          schema: z.object({}),
        }),
      { message: 'Event name must be a non-empty string' },
    );
  });

  it('passes opaque values through unparsed while rejecting missing required keys', function () {
    const TierCreated = defineEvent({
      name: 'tier.created',
      schema: z.object({
        tier: opaque<Tier>(),
        previous: opaque<Tier>().optional(),
        nullableTier: opaque<Tier>().nullable(),
      }),
    });

    const tier = new Tier('tier_1');
    const parsed = TierCreated.schema.safeParse({
      tier,
      nullableTier: null,
    });

    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.tier, tier);
      assert.equal(parsed.data.previous, undefined);
      assert.equal(parsed.data.nullableTier, null);
    }

    const missingRequired = TierCreated.schema.safeParse({
      nullableTier: null,
    });
    assert.equal(missingRequired.success, false);

    const presentNull = TierCreated.schema.safeParse({
      tier: null,
      nullableTier: null,
    });
    assert.equal(presentNull.success, false);

    const presentUndefined = TierCreated.schema.safeParse({
      tier: undefined,
      nullableTier: null,
    });
    assert.equal(presentUndefined.success, false);

    const explicitOptionalUndefined = TierCreated.schema.safeParse({
      tier,
      previous: undefined,
      nullableTier: null,
    });
    assert.equal(explicitOptionalUndefined.success, true);
  });

  it('allows producers and subscribers to use opaque fields without casts and rejects them on serializable routes at compile time', function () {
    const PlainEvent = defineEvent({
      name: 'plain.event',
      schema: z.object({
        id: z.string(),
        count: z.number().optional(),
        tags: z.array(z.string()),
        occurredAt: z.date(),
        meta: z.object({
          source: z.enum(['member', 'admin']),
        }),
      }),
    });

    const TopLevelOpaqueEvent = defineEvent({
      name: 'opaque.top',
      schema: z.object({
        tier: opaque<Tier>(),
      }),
    });

    const OptionalOpaqueEvent = defineEvent({
      name: 'opaque.optional',
      schema: z.object({
        tier: opaque<Tier>().optional(),
      }),
    });

    const NullableOpaqueEvent = defineEvent({
      name: 'opaque.nullable',
      schema: z.object({
        tier: opaque<Tier>().nullable(),
      }),
    });

    const ArrayOpaqueEvent = defineEvent({
      name: 'opaque.array',
      schema: z.object({
        tiers: z.array(opaque<Tier>()),
      }),
    });

    const NestedOpaqueEvent = defineEvent({
      name: 'opaque.nested',
      schema: z.object({
        nested: z.object({
          tier: opaque<Tier>(),
        }),
      }),
    });

    const DateOpaqueEvent = defineEvent({
      name: 'opaque.date',
      schema: z.object({
        raw: opaque<Date>(),
      }),
    });

    const UnknownOpaqueEvent = defineEvent({
      name: 'opaque.unknown',
      schema: z.object({
        raw: opaque<unknown>(),
      }),
    });

    const MapOpaqueEvent = defineEvent({
      name: 'opaque.map',
      schema: z.object({
        tiers: z.map(z.string(), opaque<Tier>()),
      }),
    });

    const SetOpaqueEvent = defineEvent({
      name: 'opaque.set',
      schema: z.object({
        tiers: z.set(opaque<Tier>()),
      }),
    });

    expectTypeOf<HasOpaque<EventPayload<typeof PlainEvent>>>().toEqualTypeOf<false>();
    expectTypeOf<HasOpaque<EventPayload<typeof TopLevelOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof OptionalOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof NullableOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof ArrayOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof NestedOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof DateOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof UnknownOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof MapOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof SetOpaqueEvent>>>().toEqualTypeOf<true>();

    function enqueueStored<E extends typeof PlainEvent | typeof TopLevelOpaqueEvent>(
      event: SerializableEvent<E>,
      payload: EventPayload<E>,
    ): [string, unknown] {
      return [event.name, payload];
    }

    const accepted = enqueueStored(PlainEvent, {
      id: '1',
      tags: ['a'],
      occurredAt: new Date(),
      meta: { source: 'member' },
    });
    assert.equal(accepted[0], 'plain.event');

    function enqueueAny<E extends import('../../src/events/index.ts').EventDefinition>(
      event: SerializableEvent<E>,
      _payload: EventPayload<E>,
    ): string {
      return event.name;
    }
    assert.equal(
      enqueueAny(PlainEvent, {
        id: '2',
        tags: [],
        occurredAt: new Date(),
        meta: { source: 'admin' },
      }),
      'plain.event',
    );

    const bus = new EventBus({
      logger: { error: () => {}, warn: () => {} },
      afterCommit: (_tx, fn) => fn(),
    });

    const assertTypeRejections = () => {
      // @ts-expect-error Events with opaque fields cannot target serializable routes.
      enqueueStored(TopLevelOpaqueEvent, { tier: new Tier('t1') });
      // @ts-expect-error Optional opaque fields are rejected.
      enqueueAny(OptionalOpaqueEvent, {});
      // @ts-expect-error Nullable opaque fields are rejected.
      enqueueAny(NullableOpaqueEvent, { tier: null });
      // @ts-expect-error Array opaque fields are rejected.
      enqueueAny(ArrayOpaqueEvent, { tiers: [] });
      // @ts-expect-error Nested opaque fields are rejected.
      enqueueAny(NestedOpaqueEvent, { nested: { tier: new Tier('t1') } });
      // @ts-expect-error Date opaque fields are rejected.
      enqueueAny(DateOpaqueEvent, { raw: new Date() });
      // @ts-expect-error Unknown opaque fields are rejected.
      enqueueAny(UnknownOpaqueEvent, { raw: 'x' });
      // @ts-expect-error Map opaque fields are rejected.
      enqueueAny(MapOpaqueEvent, { tiers: new Map() });
      // @ts-expect-error Set opaque fields are rejected.
      enqueueAny(SetOpaqueEvent, { tiers: new Set() });

      // @ts-expect-error Mismatched payload is rejected at emit time.
      bus.emit(PlainEvent, { id: 123 });

      bus.register(PlainEvent, {
        // @ts-expect-error inOrder is not a supported subscriber phase.
        inOrder: [],
      });
    };
    assert.equal(typeof assertTypeRejections, 'function');

    let seenTierId: string | undefined;
    bus.register(TopLevelOpaqueEvent, {
      afterCommit: [
        (payload) => {
          // Subscribers read T directly without a cast.
          const plainTier: Tier = payload.tier;
          seenTierId = plainTier.id;
        },
      ],
    });

    // Producers pass plain T without a cast.
    bus.emit(TopLevelOpaqueEvent, { tier: new Tier('tier_plain') });
    assert.equal(seenTierId, 'tier_plain');
  });

  it('enforces transactional event contracts at compile time across emit, emitInTransaction, and register', function () {
    interface CustomTrx extends EventBusTransaction {
      readonly txTag: 'knex';
    }
    interface CustomCtx {
      readonly userId: string;
    }

    const PlainEvent = defineEvent({
      name: 'contract.plain',
      schema: z.object({ id: z.string() }),
    });
    const TxEvent = defineEvent({
      name: 'contract.tx',
      transactional: true,
      schema: z.object({ id: z.string() }),
    });
    const SerializableTxEvent: SerializableEvent<typeof TxEvent> = TxEvent;
    assert.equal(SerializableTxEvent.name, 'contract.tx');

    const txHandler: EventHandler<typeof TxEvent> = (payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
    };
    assert.equal(typeof txHandler, 'function');

    const bus = new EventBus<CustomTrx, CustomCtx>({
      logger: { error: () => {}, warn: () => {} },
      afterCommit: (_tx, fn) => fn(),
    });

    const validTrx: CustomTrx = {
      executionPromise: Promise.resolve(),
      txTag: 'knex',
    };
    const validCtx: CustomCtx = { userId: 'user-1' };

    bus.register(TxEvent, {
      inTransaction: [
        (trx, context, payload) => {
          expectTypeOf(trx).toEqualTypeOf<CustomTrx>();
          expectTypeOf(context).toEqualTypeOf<CustomCtx | undefined>();
          expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
        },
      ],
      afterCommit: [
        (payload) => {
          expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
        },
      ],
    });

    const typedHandler: InTransactionEventHandler<typeof TxEvent, CustomTrx, CustomCtx> = (
      _trx,
      _context,
      _payload,
    ) => {};
    assert.equal(typeof typedHandler, 'function');

    const assertContracts = async () => {
      // Valid calls: with and without optional context.
      await bus.emitInTransaction(TxEvent, { id: '1' }, { transacting: validTrx });
      await bus.emitInTransaction(
        TxEvent,
        { id: '2' },
        { transacting: validTrx, context: validCtx },
      );

      // @ts-expect-error Transactional events cannot use sync emit().
      bus.emit(TxEvent, { id: 'bad-sync' });

      // @ts-expect-error Non-transactional events cannot use emitInTransaction().
      await bus.emitInTransaction(PlainEvent, { id: 'bad-tx' }, { transacting: validTrx });

      // @ts-expect-error emitInTransaction() requires transacting.
      await bus.emitInTransaction(TxEvent, { id: 'missing-trx' }, {});

      await bus.emitInTransaction(
        TxEvent,
        { id: 'wrong-trx' },
        // @ts-expect-error transacting must match CustomTrx.
        { transacting: { executionPromise: Promise.resolve() } },
      );

      await bus.emitInTransaction(
        TxEvent,
        { id: 'wrong-ctx' },
        // @ts-expect-error context must match CustomCtx.
        { transacting: validTrx, context: { userId: 123 } },
      );

      bus.register(PlainEvent, {
        // @ts-expect-error Non-transactional events cannot register inTransaction handlers.
        inTransaction: [() => {}],
      });

      const badPhases = { inTransaction: [() => {}] };
      // @ts-expect-error Non-fresh objects with inTransaction are also rejected on non-transactional events.
      bus.register(PlainEvent, badPhases);
    };

    assert.equal(typeof assertContracts, 'function');
  });
});
