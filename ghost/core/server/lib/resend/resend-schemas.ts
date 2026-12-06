/**
 * @module
 * Zod schemas for the data Ghost receives from outside when it sends newsletters through
 * Resend: its own config, Resend's API responses and Resend's webhook payloads.
 */
import { z } from 'zod';

/** `bulkEmail.resend` in config */
export const ResendConfig = z.object({
  apiKey: z.string().min(1).optional(),
  webhookSecret: z.string().min(1).optional(),
  tag: z.string().min(1).optional(),
  baseUrl: z.url().optional(),
});
export type ResendConfig = z.infer<typeof ResendConfig>;

/**
 * Successful answer of `POST /emails/batch`: one id per accepted message.
 * REF: https://resend.com/docs/api-reference/emails/send-batch-emails
 */
export const ResendBatchResponse = z.object({
  data: z.array(z.object({ id: z.string() })),
  errors: z.unknown().optional(),
});

/** Error answer of the Resend API: `{statusCode, name, message}` */
export const ResendErrorResponse = z.object({
  name: z.string().optional().catch(undefined),
  message: z.string().optional().catch(undefined),
});

const ResendTags = z.union([
  z.record(z.string(), z.string()),
  z.array(z.object({ name: z.string(), value: z.string() })),
]);

/**
 * Detail fields that only enrich a failure message fall back to undefined when Resend sends
 * them in an unexpected shape, so such an event is still recorded.
 */
const optionalDetail = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/**
 * The webhook payload fields Ghost reads. Resend wraps each event as `{type, created_at, data}`.
 * REF: https://resend.com/docs/dashboard/webhooks/event-types
 */
export const ResendWebhookEvent = z.object({
  type: z.string(),
  created_at: optionalDetail(z.string()),
  data: z
    .object({
      email_id: optionalDetail(z.string()),
      to: z.array(z.string()).optional(),
      tags: ResendTags.optional(),
      bounce: optionalDetail(
        z.object({
          type: optionalDetail(z.string()),
          subType: optionalDetail(z.string()),
          message: optionalDetail(z.string()),
          diagnosticCode: optionalDetail(z.array(z.string())),
        }),
      ),
      suppressed: optionalDetail(
        z.object({
          type: optionalDetail(z.string()),
          message: optionalDetail(z.string()),
        }),
      ),
      failed: optionalDetail(z.object({ reason: optionalDetail(z.string()) })),
      open: optionalDetail(z.object({ timestamp: optionalDetail(z.string()) })),
    })
    .optional(),
});
export type ResendWebhookEvent = z.infer<typeof ResendWebhookEvent>;
