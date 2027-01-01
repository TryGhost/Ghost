import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { firstError } from '../../lib/first-error';
import { withTraceContext } from '../../lib/tracing/trace-context';
import { checkoutTraceOf } from './checkout-trace';
import type { StripeTracking, WebhookAttempt } from './tracking';
import { classifyFailure, FAILURE_CODES, type Failure } from './failures';
import {
  answeringStripeRefusals,
  type RetriedReason,
  type WebhookOutcome,
  type WebhookRefusal,
} from './webhook/outcome';
import {
  readEnvelope,
  toWebhookEvent,
  type StripeEventEnvelope,
  type WebhookEvent,
  type WebhookEventKind,
  type WebhookEvents,
} from './webhook/webhook-event';

export interface WebhookControllerDeps {
  /** The Stripe API version of Ghost's webhook endpoint, which Stripe formats events for. */
  apiVersion: string;
  /** This site's uuid, which tells the Checkout sessions it created from other sites'. */
  siteUuid(): string;
  webhookManager: {
    parseWebhook(body: unknown, signature: string): Promise<unknown>;
  };
  commands: WebhookCommands;
  tracking: Pick<StripeTracking, 'webhook'>;
  sentry: { captureException(err: unknown, context: { tags: Failure }): unknown };
}

/** The command that handles each kind of webhook event, which takes the kind's input. */
type Commands = {
  [K in WebhookEventKind]: (input: WebhookEvents[K]) => Promise<WebhookOutcome>;
};

/**
 * The command for each kind of webhook event Ghost acts on, which `webhookCommands` builds with
 * each command's dependencies (see `webhook/commands.ts`). The controller ignores an `ignored`
 * event itself.
 */
export type WebhookCommands = Omit<Commands, 'ignored'>;

/**
 * Runs the command for the event's kind, and answers Stripe refusing a request the command makes
 * the same way for every command (see `answeringStripeRefusals`).
 */
function run<K extends WebhookEventKind>(
  commands: Commands,
  event: WebhookEvent<K>,
): Promise<WebhookOutcome> {
  return answeringStripeRefusals(() => commands[event.kind](event));
}

const WithStatus = z.object({ statusCode: z.number() });

/** The error Stripe's client throws when a signature doesn't verify, as `type` names its class. */
const SignatureVerificationError = z.object({
  type: z.literal('StripeSignatureVerificationError'),
});

/** The error the webhook manager throws when the site has no webhook secret to verify with. */
const WebhookSecretMissing = z.object({ code: z.literal(FAILURE_CODES.webhookSecretMissing) });

/**
 * The HTTP status the webhook responds with to a refusal when it asks Stripe to send the event
 * again. Any status other than 2xx makes Stripe retry, and Stripe shows the status to the
 * publisher in their webhook's list of deliveries, so it describes the refusal.
 */
const RETRY_STATUS: Record<RetriedReason, number> = {
  webhook_secret_missing: 401,
  signature_mismatch: 401,
  stripe_access_revoked: 401,
  no_member_for_customer: 404,
  unusable_customer: 422,
};

/**
 * The HTTP status for what the webhook did with a request: 200 for an event it handled or
 * ignored, and for a refusal a retry can't get past, so Stripe stops sending it. A refusal that a
 * later attempt could get past responds with an error status, which makes Stripe retry it (see
 * `RETRY_STATUS`).
 */
function statusOf(outcome: WebhookOutcome): number {
  return outcome.result === 'refused' && outcome.retry ? RETRY_STATUS[outcome.reason] : 200;
}

/** The HTTP status for a failed event. Any status other than 2xx makes Stripe retry the event. */
function statusOfFailure(err: unknown): number {
  const parsed = WithStatus.safeParse(err);
  return (parsed.success && parsed.data.statusCode) || 500;
}

/**
 * Logs a refusal, with the event it refused once Ghost has read it. A refusal fails no span and
 * logs no exception, so this line is where a site without Ghost(Pro)'s metrics can see one.
 */
function logRefusal(refusal: WebhookRefusal, envelope?: StripeEventEnvelope): void {
  logging.warn(
    {
      event: { name: 'stripe.webhook.refused' },
      refusal: { reason: refusal.reason, retry: refusal.retry },
      ...(envelope ? { stripe_event_type: envelope.type, stripe_event_id: envelope.id } : {}),
    },
    'Refused a Stripe webhook',
  );
}

/**
 * Ghost's Stripe webhook. It verifies that each request came from Stripe, parses the event into a
 * webhook event kind, runs the command for that kind, and responds to Stripe with the status for
 * the outcome the command reports (see `statusOf`). When an error Ghost didn't expect stops it,
 * the webhook reports the error to Sentry and responds with the error's status, which makes
 * Stripe retry the event later. The `stripe.webhook` span records each step (see
 * `StripeTracking.webhook`).
 */
export class WebhookController {
  readonly #deps: WebhookControllerDeps;
  readonly #commands: Commands;
  #listedCustomers: ReadonlySet<string> = new Set();

  constructor(deps: WebhookControllerDeps) {
    this.#deps = deps;
    this.#commands = {
      ...deps.commands,
      ignored: async ({ reason }) => ({ result: 'ignored', reason }),
    };
  }

  /**
   * @param config.webhookCustomerIgnoreList Stripe customers whose subscription updates Ghost
   *   ignores, set by an operator.
   */
  configure({ webhookCustomerIgnoreList = [] }: { webhookCustomerIgnoreList?: string[] }): void {
    this.#listedCustomers = new Set(webhookCustomerIgnoreList.filter(Boolean));
  }

  async handle(req: Request, res: Response): Promise<void> {
    const signature = req.headers['stripe-signature'];
    if (!req.body || typeof signature !== 'string' || !signature) {
      res.writeHead(400);
      res.end();
      return;
    }
    try {
      const outcome = await this.#deps.tracking.webhook(async (attempt) => {
        const verification = await this.#verify(req.body, signature);
        if ('refused' in verification) {
          logRefusal(verification.refused);
          return verification.refused;
        }
        const { verified } = verification;
        const envelope = readEnvelope(verified);
        attempt.receiving(envelope);
        // Before the event is parsed into its kind, so a mismatch is still logged when it's the
        // reason the event doesn't parse.
        this.#checkApiVersion(envelope, attempt);
        const event = toWebhookEvent(envelope.type, verified, {
          siteUuid: this.#deps.siteUuid(),
          listedCustomers: this.#listedCustomers,
        });
        attempt.matching(event.kind);
        logging.info(
          {
            event: { name: 'stripe.webhook.received' },
            stripe_event_type: envelope.type,
            stripe_event_id: envelope.id,
          },
          'Handling a Stripe webhook',
        );
        if (event.kind === 'ignored' && event.reason === 'listed_customer') {
          logging.info(
            {
              event: { name: 'stripe.webhook.ignored' },
              stripe_event_type: envelope.type,
              customer_id: event.customerId,
            },
            'Ignored a Stripe webhook for a customer on stripeWebhookCustomerIgnoreList',
          );
        }
        const handled = await withTraceContext(checkoutTraceOf(verified), () =>
          run(this.#commands, event),
        );
        if (handled.result === 'refused') {
          logRefusal(handled, envelope);
        }
        return handled;
      });
      res.writeHead(statusOf(outcome));
      res.end();
    } catch (thrown) {
      // The span has already recorded the failure and logged the error. The webhook reports its
      // refusals as outcomes, so only an error Ghost didn't expect gets here, and every one is
      // passed to Sentry. It's passed on and answered as the error Ghost reads from what was
      // thrown (see `firstError`).
      const err = firstError(thrown);
      this.#deps.sentry.captureException(err, { tags: classifyFailure(err) });
      res.writeHead(statusOfFailure(err));
      res.end();
    }
  }

  /**
   * Returns the event in `body` once its signature verifies with the site's webhook secret, or
   * the webhook's refusal of a request it can't verify because of the site's setup. Stripe is
   * asked to send the event again, as it can succeed once the site's secret is put right.
   */
  async #verify(
    body: unknown,
    signature: string,
  ): Promise<{ verified: unknown } | { refused: WebhookRefusal }> {
    try {
      return { verified: await this.#deps.webhookManager.parseWebhook(body, signature) };
    } catch (err) {
      const refused = (reason: RetriedReason): { refused: WebhookRefusal } => ({
        refused: { result: 'refused', reason, owner: 'site', retry: true },
      });
      if (WebhookSecretMissing.safeParse(err).success) {
        return refused('webhook_secret_missing');
      }
      if (SignatureVerificationError.safeParse(err).success) {
        return refused('signature_mismatch');
      }
      // Anything else that stops the check, such as Ghost clearing its Stripe client while
      // disconnecting, is Ghost's.
      throw new errors.UnauthorizedError({
        ...(err instanceof Error ? { err } : {}),
        message: "Ghost couldn't check the webhook's signature.",
      });
    }
  }

  /**
   * Stripe formats each event for the API version of the endpoint it was sent to. A different
   * version means the event didn't come through the endpoint Ghost registered, so fields may not be
   * where Ghost expects them.
   */
  #checkApiVersion(envelope: StripeEventEnvelope, attempt: WebhookAttempt): void {
    if (envelope.api_version !== this.#deps.apiVersion) {
      attempt.atUnexpectedApiVersion(envelope.api_version);
      logging.error(
        {
          event: { name: 'stripe.webhook.api_version_mismatch' },
          stripe_event_type: envelope.type,
          api_version: envelope.api_version,
          expected_api_version: this.#deps.apiVersion,
        },
        'Stripe sent a webhook rendered at a different API version than Ghost expects',
      );
    }
  }
}
