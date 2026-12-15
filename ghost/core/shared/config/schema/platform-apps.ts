import { z } from 'zod';

// A host chooses which origin fills each platform role. These apps have no installation row.
export const platformApps = z
  .object({
    marketplace: z
      .union([
        z.literal(false),
        z.url({ protocol: /^https$/ }).refine((value) => {
          const url = URL.parse(value);
          return url !== null && (value === url.origin || value === url.origin + '/');
        }, 'Expected an HTTPS origin'),
      ])
      .meta({
        description: 'Public origin of the app shown in Admin Browse. Set to false to disable it.',
        examples: ['https://marketplace.ghostapps.io'],
      }),
  })
  .meta({ description: 'Apps supplied by the host, including on self-hosted sites.' });
