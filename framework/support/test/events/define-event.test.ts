import assert from 'node:assert/strict';
import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineEvent, type EventPayload } from '../../src/events/index.ts';

describe('defineEvent', function () {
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
});
