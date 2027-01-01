import { portsOf, type RequirementName } from '@tryghost/checkout';
import { BadRequestError, NotFoundError, type ValidationError } from '@tryghost/errors';
import { trackOutcome, type RefusalOwner } from '../../lib/tracing/outcome';
import type { Span, Tracer } from '../../lib/tracing/tracer';
import type {
  StripeRefusalKind,
  stripeRefusalOf as recogniseStripeRefusal,
} from '../stripe/stripe-refusals';

// The spans a member's commands record. Their names and attributes are defined here, in one
// place, because dashboards query them by name: renaming one or an attribute
// breaks the dashboards until they're changed to match. The members API records the spans, and
// reports to an attempt object what happened, in terms of the command, and the functions below
// decide how each report is recorded on the span.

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

export interface CommandAttempt<Reason extends string> {
  refused(reason: Reason): void;
  failed(err: unknown): void;
}

async function trackCommand<Reason extends string>(
  tracer: Tracer,
  name: string,
  owners: Record<Reason, RefusalOwner>,
  refusalOf: (err: unknown) => Reason | undefined,
  run: (attempt: CommandAttempt<Reason>, span: Span) => Promise<unknown>,
): Promise<void> {
  const refusals: Reason[] = [];
  const failures: unknown[] = [];
  const ended = (reason: Reason | undefined, thrown: unknown[]) =>
    reason === undefined
      ? { result: 'handled' as const, thrown }
      : { result: 'refused' as const, reason, owner: owners[reason], thrown };
  try {
    const { thrown } = await trackOutcome(tracer, name, async (span) => {
      try {
        await run(
          {
            refused: (reason) => void refusals.push(reason),
            failed: (err) => void failures.push(err),
          },
          span,
        );
      } catch (err) {
        const reason = refusals.at(-1) ?? refusalOf(err);
        if (reason === undefined) {
          throw err;
        }
        return ended(reason, [err]);
      }
      if (failures.length > 0) {
        throw failures[0];
      }
      return ended(refusals.at(-1), []);
    });
    if (thrown.length > 0) {
      throw thrown[0];
    }
  } catch (err) {
    if (!failures.includes(err)) {
      throw err;
    }
  }
}

const STRIPE_ACCESS_REVOKED: Record<StripeRefusalKind, 'stripe_access_revoked' | 'unexpected'> = {
  access_revoked: 'stripe_access_revoked',
  customer_currency_mismatch: 'unexpected',
  live_charges_disabled: 'unexpected',
  payment_methods_unavailable: 'unexpected',
  email_invalid: 'unexpected',
};

export type SubscriptionCancellationRefusalReason =
  | 'subscription_not_found'
  | 'stripe_not_connected'
  | 'stripe_access_revoked';

const SUBSCRIPTION_CANCELLATION_OWNERS: Record<
  SubscriptionCancellationRefusalReason,
  RefusalOwner
> = {
  subscription_not_found: 'buyer',
  stripe_not_connected: 'site',
  stripe_access_revoked: 'site',
};

export interface SubscriptionCancellationAttempt {
  immediately(): void;
}

export type StripeSessionStartRefusalReason =
  | 'identity_missing'
  | 'identity_invalid'
  | 'member_not_found'
  | 'subscription_not_found'
  | 'stripe_access_revoked';

const STRIPE_SESSION_START_OWNERS: Record<StripeSessionStartRefusalReason, RefusalOwner> = {
  identity_missing: 'buyer',
  identity_invalid: 'buyer',
  member_not_found: 'buyer',
  subscription_not_found: 'buyer',
  stripe_access_revoked: 'site',
};

export type EmailChangeStartRefusalReason =
  | 'identity_missing'
  | 'identity_invalid'
  | 'email_domain_blocked'
  | 'email_taken';

const EMAIL_CHANGE_START_OWNERS: Record<EmailChangeStartRefusalReason, RefusalOwner> = {
  identity_missing: 'buyer',
  identity_invalid: 'buyer',
  email_domain_blocked: 'buyer',
  email_taken: 'buyer',
};

export type NewslettersUpdateRefusalReason = 'member_not_found';

const NEWSLETTERS_UPDATE_OWNERS: Record<NewslettersUpdateRefusalReason, RefusalOwner> = {
  member_not_found: 'buyer',
};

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

export type MembersTracking = ReturnType<typeof membersTracking>;

export function membersTracking({
  tracer,
  stripeRefusalOf,
}: {
  tracer: Tracer;
  stripeRefusalOf: typeof recogniseStripeRefusal;
}) {
  const refusalOf = (err: unknown) =>
    err instanceof AnswersRefused ? ANSWERS_INVALID : stripeRefusalOf(err, STRIPE_REFUSAL_OF);

  const stripeAccessRevoked = (err: unknown) =>
    stripeRefusalOf<'stripe_access_revoked'>(err, STRIPE_ACCESS_REVOKED);

  const subscriptionCancellationRefusalOf = (
    err: unknown,
  ): SubscriptionCancellationRefusalReason | undefined => {
    if (err instanceof NotFoundError) {
      return 'subscription_not_found';
    }
    if (err instanceof BadRequestError) {
      return 'stripe_not_connected';
    }
    return stripeAccessRevoked(err);
  };

  return {
    subscriptionCancellation(
      { cancelling, smart }: { cancelling: boolean; smart: boolean },
      change: (attempt: SubscriptionCancellationAttempt) => Promise<unknown>,
    ): Promise<void> {
      return trackCommand(
        tracer,
        cancelling ? 'members.subscription.cancel' : 'members.subscription.continue',
        SUBSCRIPTION_CANCELLATION_OWNERS,
        subscriptionCancellationRefusalOf,
        (_attempt, span) => {
          if (cancelling) {
            span.setAttribute('request', smart ? 'smart_cancel' : 'cancel_at_period_end');
            span.setAttribute('takes_effect', 'period_end');
          }
          return change({
            immediately: () => span.setAttribute('takes_effect', 'immediately'),
          });
        },
      );
    },

    billingPortalStart(
      start: (attempt: CommandAttempt<StripeSessionStartRefusalReason>) => Promise<unknown>,
    ): Promise<void> {
      return trackCommand(
        tracer,
        'members.billing_portal.start',
        STRIPE_SESSION_START_OWNERS,
        stripeAccessRevoked,
        start,
      );
    },

    paymentMethodStart(
      start: (attempt: CommandAttempt<StripeSessionStartRefusalReason>) => Promise<unknown>,
    ): Promise<void> {
      return trackCommand(
        tracer,
        'members.payment_method.start',
        STRIPE_SESSION_START_OWNERS,
        stripeAccessRevoked,
        start,
      );
    },

    emailChangeStart(
      start: (attempt: CommandAttempt<EmailChangeStartRefusalReason>) => Promise<unknown>,
    ): Promise<void> {
      return trackCommand(
        tracer,
        'members.email_change.start',
        EMAIL_CHANGE_START_OWNERS,
        () => undefined,
        start,
      );
    },

    newslettersUpdate(
      update: (attempt: CommandAttempt<NewslettersUpdateRefusalReason>) => Promise<unknown>,
    ): Promise<void> {
      return trackCommand(
        tracer,
        'members.newsletters.update',
        NEWSLETTERS_UPDATE_OWNERS,
        () => undefined,
        update,
      );
    },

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
  };
}
