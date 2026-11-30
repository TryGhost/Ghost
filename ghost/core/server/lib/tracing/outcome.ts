import type { Span, Tracer } from './tracer';

/**
 * Who can fix what made an operation refuse a request:
 *
 * - `site`: the publisher's setup, such as their Stripe account, its connection to Ghost, or
 *   something they created in the Stripe dashboard.
 * - `buyer`: what the buyer gave, such as an email address Stripe doesn't accept. The buyer can
 *   fix it by trying again.
 */
export type RefusalOwner = 'site' | 'buyer';

/**
 * Who can fix an error that failed an operation:
 *
 * - `ghost`: a bug in Ghost, or an error not classified yet.
 * - `dependency`: a service Ghost depends on, such as Stripe, being unavailable, rate limiting
 *   Ghost, or timing out. Ghost chose the dependency, so its failures count against Ghost's
 *   objectives too.
 */
export type FailureOwner = 'ghost' | 'dependency';

/**
 * Who can fix whatever stopped an operation. Dashboards compare owners across every span, so
 * each domain uses these, rather than owners of its own.
 */
export type Owner = RefusalOwner | FailureOwner;

/**
 * How an operation ended, when it ended without throwing. Dashboards count outcomes by their
 * attributes, so `reason` is one of a small, fixed set of values for each operation, which the
 * operation's domain declares as `Reason`, never text made from the request, such as an id or an
 * email address.
 *
 * - `handled`: the operation did what it was asked.
 * - `ignored`: the request wasn't for this operation to act on, such as a Stripe event for
 *   another site. `reason` says why.
 * - `refused`: the operation turned the request down, for `reason`, which only `owner` can fix,
 *   such as a subscription the publisher created in Stripe with more prices than Ghost supports.
 *   Ghost owns none of its refusals: a request Ghost can't handle because of its own bug isn't
 *   refused, it throws.
 */
export type Outcome<Reason extends string = string> =
  | { result: 'handled' }
  | { result: 'ignored'; reason: Reason }
  | { result: 'refused'; reason: Reason; owner: RefusalOwner };

/**
 * Why an error failed an operation, as the operation's domain classifies it: a reason from the
 * domain's fixed set, `Reason`, and who can fix it. Only a refusal that's still thrown rather than
 * reported as an outcome, as a Stripe Checkout session's still are, has a refusal's owner.
 */
export interface Failure<Reason extends string = string> {
  reason: Reason;
  owner: Owner;
}

/**
 * Runs `fn` inside a new span of `tracer`, as `track` does, and records the outcome `fn` returns
 * (see `Outcome`) in the span's attributes `result`, `reason` and `owner`. The span succeeds
 * whatever the outcome, and fails only when `fn` throws, so only an error the operation didn't
 * expect fails it, as OpenTelemetry advises for errors an operation handles. An attribute the
 * outcome sets replaces one of the same name that `fn` set.
 *
 * Built on `track` and `setAttribute` alone, so it works with any `Tracer`, including
 * OpenTelemetry's.
 */
export function trackOutcome<Reported extends Outcome>(
  tracer: Tracer,
  name: string,
  fn: (span: Span) => Promise<Reported>,
): Promise<Reported> {
  return tracer.track(name, async (span) => {
    const outcome = await fn(span);
    span.setAttribute('result', outcome.result);
    if (outcome.result !== 'handled') {
      span.setAttribute('reason', outcome.reason);
    }
    if (outcome.result === 'refused') {
      span.setAttribute('owner', outcome.owner);
    }
    return outcome;
  });
}

/**
 * Runs `operation` inside a span. If it throws, records on `span` that the operation failed, with
 * the reason and owner `classify` gives the error (see `Failure`), as the attributes `result:
 * failed`, `reason` and `owner`, the names a reported outcome uses, then rethrows the error.
 */
export async function recordingFailure<Result>(
  span: Span,
  classify: (err: unknown) => Failure,
  operation: () => Promise<Result>,
): Promise<Result> {
  try {
    return await operation();
  } catch (err) {
    const { reason, owner } = classify(err);
    span.setAttribute('result', 'failed');
    span.setAttribute('reason', reason);
    span.setAttribute('owner', owner);
    throw err;
  }
}
