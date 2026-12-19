import { z } from 'zod';
import { httpUrl, knownKeys } from './primitives';

export const marketplace = knownKeys('apps:providerApps:marketplace', {
  appId: z.string().min(1).meta({ description: 'Expected app ID in the signed manifest.' }),
  manifestUrl: httpUrl().meta({
    description: 'Where Ghost fetches the signed Marketplace manifest.',
  }),
  publicKey: z
    .string()
    .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/)
    .meta({
      description: 'The x coordinate of the Ed25519 public signing key in unpadded base64url.',
    }),
  management: z
    .literal('hidden')
    .optional()
    .meta({ description: 'Offer Marketplace through Browse and hide it in the Apps list.' }),
});

// Leave existing apps keys, including trustedOrigins and localhostAlias, to their readers.
export const apps = z
  .looseObject({
    providerApps: knownKeys('apps:providerApps', {
      marketplace: marketplace.or(z.literal(false)).optional().meta({
        description:
          'The Marketplace provided by the site operator. Omit or set to false to turn off Browse.',
      }),
    })
      .optional()
      .meta({ description: 'Apps managed by the site operator.' }),
  })
  .optional()
  .meta({ description: 'App installation and provisioning.' });
