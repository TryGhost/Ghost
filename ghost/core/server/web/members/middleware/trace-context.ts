import type { NextFunction, Request, Response } from 'express';
import { traceContextOf, withTraceContext } from '../../../lib/tracing/trace-context';

export function continueTrace(req: Request, _res: Response, next: NextFunction): void {
  withTraceContext(traceContextOf(req.headers.traceparent, req.headers.tracestate), () => next());
}
