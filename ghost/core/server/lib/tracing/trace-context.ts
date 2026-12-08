import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';

const TraceContext = z.object({ traceId: z.string(), spanId: z.string() });

export type TraceContext = z.output<typeof TraceContext>;

const FORMAT = /^00-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/;

export const Traceparent = z.codec(z.string().regex(FORMAT), TraceContext, {
  decode: (traceparent) => ({
    traceId: traceparent.slice(3, 35),
    spanId: traceparent.slice(36, 52),
  }),
  encode: ({ traceId, spanId }) => `00-${traceId}-${spanId}-01`,
});

const active = new AsyncLocalStorage<TraceContext>();

export function activeTraceContext(): TraceContext | undefined {
  return active.getStore();
}

export function withTraceContext<Result>(
  context: TraceContext | undefined,
  fn: () => Result,
): Result {
  return context ? active.run(context, fn) : fn();
}

export function traceContextOf(traceparent: unknown): TraceContext | undefined {
  return Traceparent.safeParse(traceparent).data;
}

export function activeTraceparent(): string | undefined {
  const context = activeTraceContext();
  return context && z.encode(Traceparent, context);
}
