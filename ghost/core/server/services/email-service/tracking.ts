import type { Tracer } from '../../lib/tracing/tracer';

export type EmailTracking = ReturnType<typeof emailTracking>;

export function emailTracking({
  tracer,
  segmentsIn,
}: {
  tracer: Tracer;
  segmentsIn: (recipientFilter: string) => readonly string[];
}) {
  return {
    prepareAudience<Result>(
      recipientFilter: string | null,
      run: () => Promise<Result>,
    ): Promise<Result> {
      return tracer.track('email.prepare_audience', (span) => {
        span.setAttribute('segments', segmentsIn(recipientFilter ?? '').length);
        return run();
      });
    },
  };
}
