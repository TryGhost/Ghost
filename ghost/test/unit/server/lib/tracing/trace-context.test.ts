import assert from 'node:assert/strict';
import {
  activeTraceContext,
  activeTraceparent,
  traceContextOf,
  withTraceContext,
} from '../../../../../core/server/lib/tracing/trace-context';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN = '00f067aa0ba902b7';

describe('trace context', function () {
  it('reads the trace and parent span of a version 00 traceparent, whatever its flags', function () {
    for (const flags of ['00', '01', 'ff']) {
      assert.deepEqual(traceContextOf(`00-${TRACE}-${SPAN}-${flags}`), {
        traceId: TRACE,
        spanId: SPAN,
      });
    }
  });

  it('reads no context from a traceparent the W3C format rules out', function () {
    const invalid = [
      undefined,
      null,
      '',
      42,
      [`00-${TRACE}-${SPAN}-01`],
      `01-${TRACE}-${SPAN}-01`,
      `ff-${TRACE}-${SPAN}-01`,
      `00-${'0'.repeat(32)}-${SPAN}-01`,
      `00-${TRACE}-${'0'.repeat(16)}-01`,
      `00-${TRACE.slice(1)}-${SPAN}-01`,
      `00-${TRACE}0-${SPAN}-01`,
      `00-${TRACE}-${SPAN.slice(1)}-01`,
      `00-${TRACE}-${SPAN}0-01`,
      `00-${TRACE.toUpperCase()}-${SPAN}-01`,
      `00-${TRACE}-${SPAN.toUpperCase()}-01`,
      `00-${TRACE.replace('4', 'g')}-${SPAN}-01`,
      `00-${TRACE}-${SPAN}`,
      `00-${TRACE}-${SPAN}-1`,
      `00-${TRACE}-${SPAN}-01-extra`,
      ` 00-${TRACE}-${SPAN}-01`,
      `00-${TRACE}-${SPAN}-01\n`,
    ];

    for (const traceparent of invalid) {
      assert.equal(traceContextOf(traceparent), undefined, String(traceparent));
    }
  });

  it('holds a context for everything run inside it, across awaits, timers and nesting, and for nothing outside', async function () {
    const outer = { traceId: TRACE, spanId: SPAN };
    const inner = { traceId: TRACE, spanId: 'b7ad6b7169203331' };

    assert.equal(activeTraceContext(), undefined);
    assert.equal(activeTraceparent(), undefined);

    await withTraceContext(outer, async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      assert.deepEqual(activeTraceContext(), outer);
      assert.equal(activeTraceparent(), `00-${TRACE}-${SPAN}-01`);

      await withTraceContext(inner, async () => {
        await Promise.resolve();
        assert.deepEqual(activeTraceContext(), inner);
      });
      assert.deepEqual(activeTraceContext(), outer);

      withTraceContext(undefined, () => assert.deepEqual(activeTraceContext(), outer));
    });

    assert.equal(activeTraceContext(), undefined);
  });
});
