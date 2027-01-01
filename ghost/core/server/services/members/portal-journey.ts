import { z } from 'zod';
import { traceContextOf } from '../../lib/tracing/trace-context';

const Traced = z.object({ traceparent: z.unknown(), tracestate: z.unknown() });

export function portalJourneyOf(tokenData: unknown): string | undefined {
  const traced = Traced.safeParse(tokenData).data;
  const context = traceContextOf(traced?.traceparent, traced?.tracestate);
  return context?.state && `${context.traceId}.${context.state}`;
}
