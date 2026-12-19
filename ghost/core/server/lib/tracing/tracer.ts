/**
 * The values a span attribute can hold. These are the values OpenTelemetry's attributes take,
 * minus one: OpenTelemetry also lets a list hold `null` or `undefined`, to keep the place of a
 * missing value, and no span in Ghost needs that.
 */
export type AttributeValue = string | number | boolean | string[] | number[] | boolean[];

/**
 * This interface must stay a subset of OpenTelemetry's `Span`, so that an OpenTelemetry span can
 * be passed wherever this one is expected.
 */
export interface Span {
  /** Setting a key that is already set replaces its value. */
  setAttribute(key: string, value: AttributeValue): void;
}

/**
 * Ghost's tracer follows OpenTelemetry's tracing API, so that OpenTelemetry can replace it
 * without changing the code that is traced. It differs from OpenTelemetry's API only where that
 * makes tracing simpler or safer:
 *
 * - `track` ends the span and sets the span's status itself: success when the traced operation
 *   returns, and failure when the operation throws. OpenTelemetry leaves both to the operation,
 *   so every traced operation would repeat the same `try`, `catch` and `finally`.
 * - For the same reason, `track` records the exception of a failed operation itself, which
 *   OpenTelemetry also leaves to the operation.
 * - The exception goes in the log line's `err` field, where Ghost's logs keep errors, rather
 *   than in OpenTelemetry's `exception.*` attributes.
 *
 * Following OpenTelemetry's conventions for exceptions in logs, the exception is logged as a line
 * of its own, named `<span name>.exception`, carrying the span's trace id, span id and
 * attributes. The span itself keeps only the error's type, never its message, because error
 * messages can hold personal data such as a buyer's email address, and spans are kept as
 * metrics, far longer than logs.
 *
 * Every error that leaves a span fails the span, and the error is logged as an exception. An
 * operation that expects to turn some requests down, such as a Stripe subscription with more
 * prices than Ghost supports, reports how it ended as an outcome instead of throwing (see
 * `trackOutcome`), and its span succeeds.
 *
 * As in OpenTelemetry, a span joins the trace of the context it starts in, as the child of that
 * context's span: the span it runs inside, or the caller's span named by a W3C `traceparent` (see
 * `trace-context.ts`). A span that starts in no context starts a trace of its own.
 *
 * Ghost's tracer also lacks something OpenTelemetry has: a trace context holds only the trace's
 * id, the parent span's id and the `ghost` member of its `tracestate`, never the trace's flags or
 * the other members of its `tracestate`, because Ghost records every span and hands a trace on
 * only to itself and back to Portal. Portal writes the `ghost` member, and Ghost hands it back
 * without reading it (see `trace-context.ts`).
 */
export interface Tracer {
  /**
   * Runs `fn` inside a new span, and returns what `fn` returns or rethrows what `fn` throws,
   * unchanged. A failure to record the span never changes what `track` returns or throws.
   *
   * Dashboards and alerts find spans by `name`, so `name` should describe the operation in the
   * domain's terms, the way Ghost names log events, such as `stripe_checkout.session`. A name
   * taken from the code that runs the operation, such as a function's name, would change whenever
   * that code is refactored, and the dashboards and alerts would stop finding the span.
   */
  track<Result>(name: string, fn: (span: Span) => Promise<Result>): Promise<Result>;
}
