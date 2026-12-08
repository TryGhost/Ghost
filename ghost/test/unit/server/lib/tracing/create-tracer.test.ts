import assert from 'node:assert/strict';
import { ValidationError } from '@tryghost/errors';
import { z } from 'zod';
import { createTracer } from '../../../../../core/server/lib/tracing/create-tracer';
import { trackOutcome, type Outcome } from '../../../../../core/server/lib/tracing/outcome';
import {
  activeTracestate,
  traceContextOf,
  withTraceContext,
} from '../../../../../core/server/lib/tracing/trace-context';
import type { Span } from '../../../../../core/server/lib/tracing/tracer';

const LogFields = z.object({ event: z.object({ name: z.string() }) });

/** Waits until `track` has shipped its spans, which it does on a later tick, after returning. */
const shipping = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

function recording(metric = (_name: string, _value: unknown) => Promise.resolve(null)) {
  const shipped: { metric: string; document: unknown }[] = [];
  const logged: unknown[] = [];
  const lines: unknown[][] = [];
  const tracer = createTracer({
    transport: {
      metric(name, value) {
        shipped.push({ metric: name, document: value });
        return metric(name, value);
      },
    },
    logging: {
      error(...args: unknown[]) {
        lines.push(args);
        logged.push(LogFields.parse(args[0]).event.name);
      },
    },
  });
  return { tracer, shipped, logged, lines };
}

describe('createTracer', function () {
  it('names a failure by its code, else its name or class, never its message', async function () {
    const { tracer, shipped } = recording();
    class StripeConnectionError extends Error {}
    const failures = [
      Object.assign(new Error('Invalid email address: buyer@example'), { code: 'email_invalid' }),
      new ValidationError({ message: 'Not a tier' }),
      new StripeConnectionError('Could not reach Stripe'),
      'not an error',
    ];

    for (const failure of failures) {
      await assert.rejects(
        tracer.track('test.operation', async (span) => {
          span.setAttribute('test.kind', 'plain');
          throw failure;
        }),
        (err) => err === failure,
      );
    }

    await shipping();
    expect(shipped).toEqual(
      ['email_invalid', 'ValidationError', 'StripeConnectionError', '_OTHER'].map((type) => ({
        metric: 'ghost-spans',
        document: {
          '@timestamp': expect.any(Number),
          trace: { id: expect.stringMatching(/^[0-9a-f]{32}$/) },
          span: { id: expect.stringMatching(/^[0-9a-f]{16}$/) },
          event: { name: 'test.operation', outcome: 'failure', duration: expect.any(Number) },
          error: { type },
          labels: { test_kind: 'plain' },
          numeric_labels: {},
        },
      })),
    );
  });

  it('logs a failure’s exception under the span’s name and ids, with the error as the line and the span’s attributes', async function () {
    const { tracer, shipped, lines } = recording();
    const failure = new Error('Lost the connection');

    await assert.rejects(
      tracer.track('test.operation', async (span) => {
        span.setAttribute('design', 'applied');
        span.setAttribute('rows', 3);
        throw failure;
      }),
      (err) => err === failure,
    );

    await shipping();
    const [{ document }] = z
      .array(z.object({ document: z.object({ trace: z.unknown(), span: z.unknown() }) }))
      .parse(shipped);
    assert.deepEqual(lines, [
      [
        {
          event: { name: 'test.operation.exception' },
          err: failure,
          trace: document.trace,
          span: document.span,
          error: { type: 'Error' },
          labels: { design: 'applied' },
          numeric_labels: { rows: 3 },
        },
      ],
    ]);
  });

  it('leaves attribute groups the span has nothing in off the exception line', async function () {
    const { tracer, lines } = recording();

    for (const setAttributes of [
      () => {},
      (span: Span) => span.setAttribute('design', 'applied'),
      (span: Span) => span.setAttribute('rows', 3),
    ]) {
      await assert.rejects(
        tracer.track('test.operation', async (span) => {
          setAttributes(span);
          throw new Error('Lost the connection');
        }),
      );
    }

    const Logged = z.array(z.tuple([z.record(z.string(), z.unknown())]));
    assert.deepEqual(
      Logged.parse(lines).map(([line]) =>
        Object.fromEntries(
          ['labels', 'numeric_labels'].filter((key) => key in line).map((key) => [key, line[key]]),
        ),
      ),
      [{}, { labels: { design: 'applied' } }, { numeric_labels: { rows: 3 } }],
    );
  });

  it('logs what was thrown as the line’s message when it isn’t an error', async function () {
    const { tracer, lines } = recording();

    for (const failure of ['Stripe is down', null]) {
      await assert.rejects(
        tracer.track('test.operation', async () => {
          throw failure;
        }),
        (err) => err === failure,
      );
    }

    const Logged = z.array(z.tuple([z.object({ err: z.instanceof(Error) })]));
    assert.deepEqual(
      Logged.parse(lines).map(([{ err }]) => err.message),
      ['Stripe is down', 'null'],
    );
  });

  it('records and logs an array of errors, as a model’s validation throws, as its first error', async function () {
    const { tracer, shipped, lines } = recording();
    const first = new ValidationError({ message: 'Value in [newsletters.name] cannot be blank.' });
    const thrown = [
      first,
      new ValidationError({ message: 'Value in [newsletters.slug] cannot be blank.' }),
    ];

    await assert.rejects(
      tracer.track('test.operation', async () => {
        throw thrown;
      }),
      (err) => err === thrown,
    );

    await shipping();
    expect(shipped).toEqual([
      {
        metric: 'ghost-spans',
        document: expect.objectContaining({ error: { type: 'ValidationError' } }),
      },
    ]);
    expect(lines).toEqual([
      [expect.objectContaining({ err: first, error: { type: 'ValidationError' } })],
    ]);
  });

  it('records the outcome an operation reports as a success, with its result, reason and who can fix a refusal', async function () {
    const { tracer, shipped, lines } = recording();
    const outcomes: Outcome[] = [
      { result: 'handled' },
      { result: 'ignored', reason: 'another_site' },
      { result: 'refused', reason: 'no_member_for_customer', owner: 'site' },
    ];

    for (const outcome of outcomes) {
      assert.equal(
        await trackOutcome(tracer, 'test.operation', async (span) => {
          span.setAttribute('type', 'invoice');
          // The outcome's own attributes replace any the operation set under the same names.
          span.setAttribute('result', 'pending');
          return outcome;
        }),
        outcome,
      );
    }

    await shipping();
    expect(shipped).toEqual(
      [
        { result: 'handled' },
        { result: 'ignored', reason: 'another_site' },
        { result: 'refused', reason: 'no_member_for_customer', owner: 'site' },
      ].map((labels) => ({
        metric: 'ghost-spans',
        document: {
          '@timestamp': expect.any(Number),
          trace: { id: expect.stringMatching(/^[0-9a-f]{32}$/) },
          span: { id: expect.stringMatching(/^[0-9a-f]{16}$/) },
          event: { name: 'test.operation', outcome: 'success', duration: expect.any(Number) },
          labels: { type: 'invoice', ...labels },
          numeric_labels: {},
        },
      })),
    );
    assert.deepEqual(lines, []);
  });

  it('fails the span when an operation that reports its outcome throws', async function () {
    const { tracer, shipped, logged } = recording();
    const failure = new Error('Lost the connection');

    await assert.rejects(
      trackOutcome(tracer, 'test.operation', async (): Promise<Outcome> => {
        throw failure;
      }),
      (err) => err === failure,
    );

    await shipping();
    expect(shipped).toEqual([
      {
        metric: 'ghost-spans',
        document: expect.objectContaining({
          event: expect.objectContaining({ outcome: 'failure' }),
          error: { type: 'Error' },
          labels: {},
        }),
      },
    ]);
    assert.deepEqual(logged, ['test.operation.exception']);
  });

  it('keeps numbers apart from the other attributes, as Elastic stores them, and drops empty lists', async function () {
    const { tracer, shipped } = recording();

    await tracer.track('test.operation', async (span) => {
      span.setAttribute('mode', 'inline');
      span.setAttribute('has_custom_fields', true);
      span.setAttribute('field_types', ['address', 'short_text']);
      span.setAttribute('rows', 3);
      span.setAttribute('sizes', [1, 2]);
      span.setAttribute('replaced', 'first');
      span.setAttribute('replaced', 2);
      span.setAttribute('emptied', ['a']);
      span.setAttribute('emptied', []);
    });

    await shipping();
    expect(shipped).toEqual([
      {
        metric: 'ghost-spans',
        document: expect.objectContaining({
          labels: {
            mode: 'inline',
            has_custom_fields: true,
            field_types: ['address', 'short_text'],
          },
          numeric_labels: { rows: 3, sizes: [1, 2], replaced: 2 },
        }),
      },
    ]);
  });

  it('ships a list as it was when set, however it changes afterwards', async function () {
    const { tracer, shipped } = recording();
    const types = ['short_text'];

    await tracer.track('test.operation', async (span) => {
      span.setAttribute('field_types', types);
      types.push('address');
    });

    await shipping();
    expect(shipped).toEqual([
      {
        metric: 'ghost-spans',
        document: expect.objectContaining({ labels: { field_types: ['short_text'] } }),
      },
    ]);
  });

  it('leaves the result standing when shipping fails or never finishes, and logs a failure', async function () {
    const transports = [
      {
        metric: () => {
          throw new Error('Elasticsearch is down');
        },
        logs: ['metrics.record.failed'],
      },
      {
        metric: () => Promise.reject(new Error('Elasticsearch is down')),
        logs: ['metrics.record.failed'],
      },
      { metric: () => new Promise<null>(() => {}), logs: [] },
    ];

    for (const { metric, logs } of transports) {
      const { tracer, logged } = recording(metric);

      assert.equal(await tracer.track('test.operation', async () => 'paid'), 'paid');
      await shipping();
      assert.deepEqual(logged, logs);
    }
  });

  it('continues the trace of the context a span starts in, as the child of the context’s span', async function () {
    const { tracer, shipped } = recording();
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const spanId = '00f067aa0ba902b7';

    await withTraceContext(traceContextOf(`00-${traceId}-${spanId}-01`), () =>
      tracer.track('test.operation', async () => 'paid'),
    );
    await tracer.track('test.operation', async () => 'paid');

    await shipping();
    expect(shipped.map(({ document }) => document)).toEqual([
      expect.objectContaining({
        trace: { id: traceId },
        parent: { id: spanId },
        span: { id: expect.stringMatching(/^[0-9a-f]{16}$/) },
      }),
      expect.not.objectContaining({ parent: expect.anything() }),
    ]);
    expect(shipped[0].document).not.toMatchObject({ span: { id: spanId } });
    expect(shipped[1].document).not.toMatchObject({ trace: { id: traceId } });
  });

  it('keeps the tracestate of the context a span starts in, for what runs inside the span', async function () {
    const { tracer } = recording();
    const context = traceContextOf(
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      'ghost=sign_in.portal.1765213234084',
    );

    const inside = await withTraceContext(context, () =>
      tracer.track('test.operation', async () => activeTracestate()),
    );

    assert.equal(inside, 'ghost=sign_in.portal.1765213234084');
    assert.equal(await tracer.track('test.operation', async () => activeTracestate()), undefined);
  });

  it('makes a span started inside another span its child, in the same trace, and logs a failure with its parent', async function () {
    const { tracer, shipped, lines } = recording();
    const Ids = z.object({
      trace: z.object({ id: z.string() }),
      span: z.object({ id: z.string() }),
      parent: z.object({ id: z.string() }).optional(),
    });
    const failure = new Error('Lost the connection');

    await tracer.track('test.outer', async () => {
      await assert.rejects(
        tracer.track('test.inner', async () => {
          throw failure;
        }),
      );
    });

    await shipping();
    const [inner, outer] = shipped.map(({ document }) => Ids.parse(document));
    assert.equal(outer.parent, undefined);
    assert.deepEqual(inner.trace, outer.trace);
    assert.deepEqual(inner.parent, outer.span);
    assert.notDeepEqual(inner.span, outer.span);
    expect(lines).toEqual([
      [expect.objectContaining({ trace: outer.trace, span: inner.span, parent: outer.span })],
    ]);
  });
});
