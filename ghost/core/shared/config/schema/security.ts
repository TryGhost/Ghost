import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * Security switches for webhooks, staff sign-in and email embeds. defaults.json
 * sets every key, so each is present.
 *
 * Closed: the webhook trigger, staff sessions and Better Auth read only the keys
 * named here, and public-config hands the section to Admin as a whole. Self-hosters
 * write this block by hand, so an unknown key is reported, then stripped, rather
 * than also reaching Admin.
 *
 * `embedPreviewUrl` stays a plain string rather than `httpUrl()`: development sets
 * it to `""` to turn previews off, and Admin treats any falsy value that way.
 */
export const security = knownKeys('security', {
  allowWebhookInternalIPs: z.boolean().meta({
    description:
      'Let webhooks call private and loopback addresses. Off by default, so a webhook cannot reach internal services.',
  }),
  staffDeviceVerification: z.boolean().meta({
    description:
      'Email staff a code to verify a new device when they sign in. Only `true` turns it on.',
  }),
  embedPreviewUrl: z.string().meta({
    description:
      'Where the email editor loads previews of embedded content. Empty turns previews off.',
    examples: ['https://public.ghostembeds.com/', ''],
  }),
}).meta({
  description: 'Security switches for webhooks, staff sign-in and email embeds.',
});

export type Security = z.infer<typeof security>;
