import assert from 'node:assert/strict';
import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  defineEvent,
  opaque,
  type EventPayload,
  type HasOpaque,
  type SerializableEvent,
} from '../../src/events/index.ts';

class Tier {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }
}

interface RecursiveComment {
  id: string;
  parent?: RecursiveComment;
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
    assert.equal(Object.isFrozen(MemberCommented), true);
    expectTypeOf(MemberCommented.name).toEqualTypeOf<'member.commented'>();
    expectTypeOf<EventPayload<typeof MemberCommented>>().toEqualTypeOf<{
      memberId: string;
      postId: string;
      commentId: string;
      timestamp: Date;
    }>();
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

  it('types an opaque<unknown>() field as accepting what its runtime check accepts', function () {
    const RawReceived = defineEvent({
      name: 'raw.received',
      schema: z.object({ raw: opaque<unknown>() }),
    });
    type RawPayload = EventPayload<typeof RawReceived>;

    const valid: RawPayload = { raw: new Date() };
    assert.equal(RawReceived.schema.safeParse(valid).success, true);

    // @ts-expect-error A null value is rejected, as the runtime check rejects it.
    const nullValue: RawPayload = { raw: null };
    assert.equal(RawReceived.schema.safeParse(nullValue).success, false);

    // @ts-expect-error An undefined value is rejected, as the runtime check rejects it.
    const undefinedValue: RawPayload = { raw: undefined };
    assert.equal(RawReceived.schema.safeParse(undefinedValue).success, false);

    // @ts-expect-error A missing required key is rejected.
    const missing: RawPayload = {};
    assert.equal(RawReceived.schema.safeParse(missing).success, false);
  });

  it('types an opaque<any>() field as it types opaque<unknown>()', function () {
    const AnyReceived = defineEvent({
      name: 'any.received',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      schema: z.object({ raw: opaque<any>() }),
    });
    type AnyPayload = EventPayload<typeof AnyReceived>;

    const valid: AnyPayload = { raw: new Date() };
    assert.equal(AnyReceived.schema.safeParse(valid).success, true);

    // @ts-expect-error A null value is rejected, as the runtime check rejects it.
    const nullValue: AnyPayload = { raw: null };
    assert.equal(AnyReceived.schema.safeParse(nullValue).success, false);

    // @ts-expect-error An undefined value is rejected, as the runtime check rejects it.
    const undefinedValue: AnyPayload = { raw: undefined };
    assert.equal(AnyReceived.schema.safeParse(undefinedValue).success, false);
  });

  it('rejects opaque fields on serializable routes at compile time', function () {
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

    const AnyOpaqueEvent = defineEvent({
      name: 'opaque.any',
      schema: z.object({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        raw: opaque<any>(),
      }),
    });

    const RecursiveOpaqueEvent = defineEvent({
      name: 'opaque.recursive',
      schema: z.object({
        comment: opaque<RecursiveComment>(),
      }),
    });

    const RecursiveArrayOpaqueEvent = defineEvent({
      name: 'opaque.recursive_array',
      schema: z.object({
        comments: z.array(opaque<RecursiveComment>()),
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
    expectTypeOf<HasOpaque<EventPayload<typeof AnyOpaqueEvent>>>().toEqualTypeOf<true>();
    // A recursive model is detected by its brand, without walking its own fields.
    expectTypeOf<HasOpaque<EventPayload<typeof RecursiveOpaqueEvent>>>().toEqualTypeOf<true>();
    expectTypeOf<HasOpaque<EventPayload<typeof RecursiveArrayOpaqueEvent>>>().toEqualTypeOf<true>();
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
      // @ts-expect-error Any opaque fields are rejected.
      enqueueAny(AnyOpaqueEvent, { raw: new Date() });
      // @ts-expect-error Recursive opaque fields are rejected.
      enqueueAny(RecursiveOpaqueEvent, { comment: { id: 'c1', parent: { id: 'c0' } } });
      // @ts-expect-error Arrays of recursive opaque fields are rejected.
      enqueueAny(RecursiveArrayOpaqueEvent, { comments: [{ id: 'c1' }] });
      // @ts-expect-error Map opaque fields are rejected.
      enqueueAny(MapOpaqueEvent, { tiers: new Map() });
      // @ts-expect-error Set opaque fields are rejected.
      enqueueAny(SetOpaqueEvent, { tiers: new Set() });
    };
    assert.equal(typeof assertTypeRejections, 'function');
  });
});
