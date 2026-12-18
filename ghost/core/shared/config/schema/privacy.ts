import { z } from 'zod';
import { knownKeys } from './primitives';

const flag = (description: string) => z.boolean().optional().meta({ description });

/**
 * Switches for features that contact a third party or publish data about the
 * site. defaults.json sets `false`, meaning every feature is on; a self-hoster
 * replaces it with an object naming only the flags they change.
 *
 * The only reader is `config.isPrivacyDisabled(flag)`, and every call names one
 * of these flags. Self-hosters write this block by hand, so an unknown key is
 * reported, then stripped. That includes `useUpdateCheck` and `useRpcPing`,
 * which older docs list but nothing reads any more.
 */
export const privacy = z
  .union([
    z.literal(false),
    knownKeys('privacy', {
      useTinfoil: flag('Turn off every feature below, except those this block sets to true.'),
      useGravatar: flag('Whether Ghost looks up staff and member avatars on Gravatar.'),
      useStructuredData: flag(
        'Whether site pages include structured data, such as schema.org JSON-LD.',
      ),
      useIndexNow: flag('Whether Ghost pings IndexNow search engines when a post is published.'),
    }),
  ])
  .meta({
    description: 'Turn off features that contact a third party or publish data about the site.',
    examples: [false, { useTinfoil: true }, { useGravatar: false }],
  });
