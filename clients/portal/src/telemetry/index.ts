import { createOtlpEmitter } from './otlp-emitter';
import { createRecorder } from './recorder';
import type { Emitter } from './recorder';

export const journey = createRecorder();

function resolved(path: string | undefined, siteUrl: string): string | undefined {
  if (!path) {
    return undefined;
  }
  try {
    return /^[a-z][a-z\d+.-]*:/i.test(path)
      ? new URL(path).href
      : new URL(path.replace(/^\/+/, ''), `${siteUrl.replace(/\/+$/, '')}/`).href;
  } catch {
    return undefined;
  }
}

export function configureTelemetry({
  path,
  siteUrl,
  version = REACT_APP_VERSION,
}: {
  path: string | undefined;
  siteUrl: string;
  version?: string;
}): Promise<void> {
  const url = resolved(path, siteUrl);
  if (!url) {
    return journey.connect(undefined);
  }
  let emitter: Emitter | undefined;
  return journey.connect({
    emit: (record) => (emitter ??= createOtlpEmitter({ url, version })).emit(record),
    flush: () => emitter?.flush(),
    close: async () => emitter?.close(),
  });
}

export function closeTelemetry(): Promise<void> {
  return journey.connect(undefined);
}
