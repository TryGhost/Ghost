import type { Request, Response } from 'express';
import type { GhostLogger } from '@tryghost/logging';
import { verifyResendSignature } from '../../lib/resend/resend-webhook-signature';
import { mapResendEvent, type EmailAnalyticsEvent } from '../../lib/resend/resend-event-mapper';

type Config = {
  get: (key: string) => unknown;
};

type Logging = Pick<GhostLogger, 'warn' | 'error'>;

/**
 * Receives Resend's webhook events for newsletters (`POST /members/webhooks/resend/`).
 *
 * Mailgun's events are polled; Resend has nothing to poll and pushes them instead. Each
 * signed event is mapped to the event shape the polling pipeline produces and handed to the
 * same event processor, so email stats, member stats, failures and suppressions are recorded
 * exactly as for Mailgun.
 *
 * Responds 404 unless Resend sends newsletters and a signing secret is configured, 401 for a
 * bad signature, and 500 when processing fails so that Resend retries the delivery.
 * Processing is idempotent: a delivered or opened time is only stored once.
 */
export class ResendWebhookController {
  #config: Config;
  #processEvents: (events: EmailAnalyticsEvent[]) => Promise<unknown>;
  #logging: Logging;

  constructor({
    config,
    processEvents,
    logging,
  }: {
    config: Config;
    processEvents: (events: EmailAnalyticsEvent[]) => Promise<unknown>;
    logging: Logging;
  }) {
    this.#config = config;
    this.#processEvents = processEvents;
    this.#logging = logging;
    this.handle = this.handle.bind(this);
  }

  async handle(req: Request, res: Response): Promise<void> {
    const secret =
      this.#config.get('bulkEmail:provider') === 'resend'
        ? this.#config.get('bulkEmail:resend:webhookSecret')
        : undefined;
    if (typeof secret !== 'string' || !secret) {
      res.sendStatus(404);
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyResendSignature({ secret, rawBody, headers: req.headers })) {
      this.#logging.warn(
        '[EmailAnalytics:resend] Refused a webhook request with an invalid signature',
      );
      res.sendStatus(401);
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.sendStatus(400);
      return;
    }

    const svixId = req.headers['svix-id'];
    const event = mapResendEvent(payload, (Array.isArray(svixId) ? svixId[0] : svixId) ?? '');
    if (!event) {
      // Not a newsletter event Ghost records (e.g. a click, or a transactional email)
      res.sendStatus(200);
      return;
    }

    try {
      await this.#processEvents([event]);
      res.sendStatus(200);
    } catch (err) {
      this.#logging.error(
        err,
        `[EmailAnalytics:resend] Failed to process a ${event.type} event for email ${event.emailId}`,
      );
      res.sendStatus(500);
    }
  }
}
