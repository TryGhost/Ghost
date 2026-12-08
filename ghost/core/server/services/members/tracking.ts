import { portsOf, type RequirementName } from '@tryghost/checkout';
import { BadRequestError, NotFoundError, ValidationError } from '@tryghost/errors';
import type { Meter } from '../../lib/tracing/meter';
import { trackOutcome, type Outcome, type RefusalOwner } from '../../lib/tracing/outcome';
import type { Span, Tracer } from '../../lib/tracing/tracer';
import type {
  StripeRefusalKind,
  stripeRefusalOf as recogniseStripeRefusal,
} from '../stripe/stripe-refusals';

// The spans and counts the members API records: a member's change of tier, and a reader's sign-in
// or sign-up from the email they request to their session. Their names and attributes are defined
// here, in one place, because dashboards query them by name: renaming one or an
// attribute breaks a dashboard until it's changed to match. The members API records each span, and
// reports to an attempt object what happened, in the command's own terms, and the functions below
// decide how each report is recorded on the span or counted.

/**
 * What became of the answers a member gave to one requirement of the tier they changed to, the
 * same way a completed checkout records what became of what it asked for:
 *
 * - `none`: they gave no answer to it, as a client may not know of the requirement.
 * - `dropped`: none of its answers has a custom field to go to, as each one's field is archived.
 * - `given`: its answers were given, and the change went no further, as it was refused, such as
 *   for an address outside the countries the tier ships to, or it failed.
 * - `saved`: its answers were saved once the tier changed.
 * - `partly_saved`: some of its answers were saved once the tier changed, and the rest had no
 *   field to go to.
 * - `failed`: the tier changed, but saving its answers failed.
 */
type RequirementOutcome = 'none' | 'dropped' | 'given' | 'saved' | 'partly_saved' | 'failed';

/** What the members API reports to a `members.tier_change` span while a member changes tier. */
export interface TierChangeAttempt {
  /**
   * Called once the answers are worked out, before the tier changes, with the requirements of the
   * tier the member is changing to, the answers they gave by port, and the ports with a custom
   * field to go to.
   */
  answering(planned: {
    required: readonly { name: RequirementName }[];
    answers: Readonly<Partial<Record<string, unknown>>>;
    kept: ReadonlySet<string>;
  }): void;
  /** Called when the tier changed but saving the answers failed. */
  answersNotSaved(): void;
}

export class AnswersRefused extends Error {
  readonly refusal: ValidationError;

  constructor(refusal: ValidationError) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

export type TierChangeRefusalReason =
  | 'answers_invalid'
  | 'stripe_access_revoked'
  | 'customer_currency_mismatch'
  | 'live_charges_disabled';

interface TierChangeRefusal {
  result: 'refused';
  reason: TierChangeRefusalReason;
  owner: RefusalOwner;
}

const ANSWERS_INVALID: TierChangeRefusal = {
  result: 'refused',
  reason: 'answers_invalid',
  owner: 'buyer',
};

const STRIPE_REFUSAL_OF: Record<StripeRefusalKind, TierChangeRefusal | 'unexpected'> = {
  access_revoked: { result: 'refused', reason: 'stripe_access_revoked', owner: 'site' },
  customer_currency_mismatch: {
    result: 'refused',
    reason: 'customer_currency_mismatch',
    owner: 'site',
  },
  live_charges_disabled: { result: 'refused', reason: 'live_charges_disabled', owner: 'site' },
  payment_methods_unavailable: 'unexpected',
  email_invalid: 'unexpected',
};

type Refusal<Reason extends string> = Extract<Outcome<Reason>, { result: 'refused' }>;

const REQUEST_ERRORS = [BadRequestError, NotFoundError, ValidationError];

const otherRefusalOf = (err: unknown): Refusal<'other'> | undefined =>
  REQUEST_ERRORS.some((RequestError) => err instanceof RequestError)
    ? { result: 'refused', reason: 'other', owner: 'buyer' }
    : undefined;

async function trackReported<Reason extends string, Result>(
  tracer: Tracer,
  name: string,
  refusalOf: (err: unknown) => Refusal<Reason> | undefined,
  run: (span: Span, report: (outcome: Outcome<Reason>) => void) => Promise<Result>,
): Promise<Result> {
  const ended = await trackOutcome(tracer, name, async (span) => {
    const reports: Outcome<Reason>[] = [];
    try {
      const value = await run(span, (outcome) => reports.push(outcome));
      const outcome: Outcome<Reason> = reports.at(-1) ?? { result: 'handled' };
      return { ...outcome, value };
    } catch (error) {
      const reported = reports.at(-1);
      const refusal = reported?.result === 'refused' ? reported : refusalOf(error);
      if (refusal === undefined) {
        throw error;
      }
      return { ...refusal, error };
    }
  });
  if ('error' in ended) {
    throw ended.error;
  }
  return ended.value;
}

type AuthEmailType = 'signin' | 'signup' | 'subscribe';

const AUTH_START_REFUSAL_OWNER = {
  email_missing: 'buyer',
  email_invalid: 'buyer',
  email_type_unknown: 'site',
  signup_paid_only: 'site',
  signup_invite_only: 'site',
  email_domain_blocked: 'site',
  recipient_rejected: 'buyer',
} satisfies Record<string, RefusalOwner>;

type AuthStartRefusal = keyof typeof AUTH_START_REFUSAL_OWNER;

type AuthStartIgnored = 'honeypot' | 'member_not_found';

export type AuthStartReason = AuthStartRefusal | AuthStartIgnored | 'other';

export interface AuthStartAttempt {
  requesting(type: AuthEmailType): void;
  offeringCode(): void;
  ignoring(reason: AuthStartIgnored): void;
  refusing(reason: AuthStartRefusal): void;
}

export type OtcVerificationReason =
  | 'otc_missing'
  | 'otc_unsupported'
  | 'otc_invalid'
  | 'otc_verification_failed';

export interface OtcVerificationAttempt {
  refusing(reason: OtcVerificationReason): void;
}

export type IntegrityRefusalReason = 'missing' | 'invalid';

type TokenRefusal = 'token_invalid' | 'token_expired' | 'otc_expired' | 'otc_verification_invalid';

const TOKEN_REFUSAL_OF = {
  INVALID_TOKEN: 'token_invalid',
  TOKEN_EXPIRED: 'token_expired',
  OTC_EXPIRED: 'otc_expired',
  INVALID_OTC_VERIFICATION_HASH: 'otc_verification_invalid',
} satisfies Record<string, TokenRefusal>;

const isTokenRefusalCode = (code: string | null): code is keyof typeof TOKEN_REFUSAL_OF =>
  code !== null && Object.hasOwn(TOKEN_REFUSAL_OF, code);

type AuthCompleteRefusal = 'token_without_email' | 'member_not_found' | 'email_taken';

export type AuthCompleteReason = AuthCompleteRefusal | TokenRefusal | 'other';

export interface AuthCompleteAttempt {
  completing(type: string | undefined): void;
  refusing(reason: AuthCompleteRefusal): void;
}

const authCompleteRefusalOf = (err: unknown): Refusal<AuthCompleteReason> | undefined =>
  err instanceof ValidationError && isTokenRefusalCode(err.code)
    ? { result: 'refused', reason: TOKEN_REFUSAL_OF[err.code], owner: 'buyer' }
    : otherRefusalOf(err);

export type MembersTracking = ReturnType<typeof membersTracking>;

export function membersTracking({
  tracer,
  meter,
  stripeRefusalOf,
}: {
  tracer: Tracer;
  meter: Meter;
  stripeRefusalOf: typeof recogniseStripeRefusal;
}) {
  const otcVerifications = meter.createCounter('members.auth.verify_otc');
  const integrityRefusals = meter.createCounter('members.auth.integrity_refused');
  const refusalOf = (err: unknown) =>
    err instanceof AnswersRefused ? ANSWERS_INVALID : stripeRefusalOf(err, STRIPE_REFUSAL_OF);

  return {
    /**
     * Records one `members.tier_change` span for each change of a member's plan to a price of a
     * tier through the members API, such as a member moving to another tier in Portal, from the
     * change starting to the member's subscription being on the new price and their answers
     * saved. A change that keeps the tier, such as one of billing period, is recorded too.
     *
     * The `answers` attribute is `given` when the change carried answers to what the tier
     * requires, as Portal sends them, and `none` when it didn't, as a client that doesn't know of
     * requirements changes tier without them. When answers come with a change onto another tier
     * while checkouts collect answers, each requirement of the new tier has an attribute, named as
     * the requirement, such as `shipping`, saying what became of its answers (see
     * `RequirementOutcome`). A change without answers, one that keeps the tier, or one while
     * checkouts don't collect answers, has none.
     */
    async tierChange<Result>(
      { answered }: { answered: boolean },
      change: (attempt: TierChangeAttempt) => Promise<Result>,
    ): Promise<Result> {
      const reported = await trackOutcome(tracer, 'members.tier_change', async (span) => {
        const record = (name: RequirementName, outcome: RequirementOutcome) =>
          span.setAttribute(name, outcome);
        span.setAttribute('answers', answered ? 'given' : 'none');
        // The requirements whose answers are saved once the tier changes, each with whether only
        // some of them have a field to go to.
        const saving: { name: RequirementName; partly: boolean }[] = [];
        let notSaved = false;
        try {
          const changed = await change({
            answering({ required, answers, kept }) {
              for (const { name } of required) {
                const given = portsOf(name).filter((port) => Object.hasOwn(answers, port));
                const keptOf = given.filter((port) => kept.has(port));
                if (given.length === 0) {
                  record(name, 'none');
                } else if (keptOf.length === 0) {
                  record(name, 'dropped');
                } else {
                  record(name, 'given');
                  saving.push({ name, partly: keptOf.length < given.length });
                }
              }
            },
            answersNotSaved() {
              notSaved = true;
            },
          });
          for (const { name, partly } of saving) {
            if (notSaved) {
              record(name, 'failed');
            } else {
              record(name, partly ? 'partly_saved' : 'saved');
            }
          }
          return { result: 'handled', changed } as const;
        } catch (err) {
          const refusal = refusalOf(err);
          if (refusal === undefined) {
            throw err;
          }
          return { ...refusal, error: err };
        }
      });
      if (reported.result === 'refused') {
        throw reported.error;
      }
      return reported.changed;
    },

    authStart<Result>(start: (attempt: AuthStartAttempt) => Promise<Result>): Promise<Result> {
      return trackReported<AuthStartReason, Result>(
        tracer,
        'members.auth.start',
        otherRefusalOf,
        (span, report) => {
          span.setAttribute('otc', 'none');
          return start({
            requesting: (type) => span.setAttribute('type', type),
            offeringCode: () => span.setAttribute('otc', 'offered'),
            ignoring: (reason) => report({ result: 'ignored', reason }),
            refusing: (reason) =>
              report({ result: 'refused', reason, owner: AUTH_START_REFUSAL_OWNER[reason] }),
          });
        },
      );
    },

    async otcVerification<Result>(
      verify: (attempt: OtcVerificationAttempt) => Promise<Result>,
    ): Promise<Result> {
      const refusals: OtcVerificationReason[] = [];
      const count = () => {
        const reason = refusals.at(-1);
        otcVerifications.add(
          1,
          reason === undefined
            ? { result: 'handled' }
            : { result: 'refused', reason, owner: 'buyer' },
        );
      };
      try {
        const verified = await verify({ refusing: (reason) => refusals.push(reason) });
        count();
        return verified;
      } catch (err) {
        if (refusals.length > 0) {
          count();
        }
        throw err;
      }
    },

    integrityRefused(reason: IntegrityRefusalReason): void {
      integrityRefusals.add(1, { reason });
    },

    authComplete<Result>(
      { otcVerified }: { otcVerified: boolean },
      complete: (attempt: AuthCompleteAttempt) => Promise<Result>,
    ): Promise<Result> {
      return trackReported<AuthCompleteReason, Result>(
        tracer,
        'members.auth.complete',
        authCompleteRefusalOf,
        (span, report) => {
          span.setAttribute('method', otcVerified ? 'otc' : 'magic_link');
          return complete({
            completing: (type) => span.setAttribute('type', type ?? 'unknown'),
            refusing: (reason) => report({ result: 'refused', reason, owner: 'buyer' }),
          });
        },
      );
    },
  };
}
