import { z } from 'zod';
import { activeTraceparent, Traceparent, type TraceContext } from '../../lib/tracing/trace-context';

const TRACEPARENT_KEY = 'ghost_traceparent';

const TracedEvent = z.object({
  data: z.object({
    object: z.object({
      metadata: z.object({ [TRACEPARENT_KEY]: Traceparent }),
    }),
  }),
});

export function checkoutTraceMetadata(): { [TRACEPARENT_KEY]?: string } {
  const traceparent = activeTraceparent();
  return traceparent ? { [TRACEPARENT_KEY]: traceparent } : {};
}

export function checkoutTraceOf(event: unknown): TraceContext | undefined {
  return TracedEvent.safeParse(event).data?.data.object.metadata[TRACEPARENT_KEY];
}
