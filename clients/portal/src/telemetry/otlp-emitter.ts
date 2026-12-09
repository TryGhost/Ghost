import { ROOT_CONTEXT, TraceFlags, trace } from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import type { Emitter } from './recorder';

export function createOtlpEmitter({ url, version }: { url: string; version: string }): Emitter {
  const provider = new LoggerProvider({
    resource: resourceFromAttributes({ 'service.name': 'portal', 'service.version': version }),
    processors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url }) })],
  });
  const logger = provider.getLogger('portal');
  let flushed: Promise<void> = Promise.resolve();

  return {
    emit({ traceId, spanId, time, attributes }) {
      logger.emit({
        eventName: 'portal.journey.step',
        timestamp: time,
        attributes,
        context: trace.setSpanContext(ROOT_CONTEXT, {
          traceId,
          spanId,
          traceFlags: TraceFlags.SAMPLED,
        }),
      });
    },
    flush() {
      flushed = flushed.then(() => provider.forceFlush()).catch(() => undefined);
    },
    close() {
      flushed = flushed.then(() => provider.shutdown()).catch(() => undefined);
      return flushed;
    },
  };
}
