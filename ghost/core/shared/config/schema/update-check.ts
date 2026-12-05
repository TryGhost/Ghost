import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * Ghost's daily check for release and security notices. defaults.json sets
 * every key, so each is present.
 *
 * Closed: the update-check service reads only the keys named here. Self-hosters
 * write this block by hand, so an unknown key is reported, then stripped - a
 * typo such as `enable: false` would otherwise leave update check on silently.
 *
 * `url` stays a plain string rather than `httpUrl()`, as 6.x accepts any string
 * here. Tightening it is its own change.
 */
export const updateCheck = knownKeys('updateCheck', {
  enabled: z.boolean().meta({
    description: 'Whether Ghost checks for release and security notices.',
  }),
  url: z.string().meta({
    description: 'Where Ghost checks for release and security notices.',
    examples: ['https://updates.ghost.org'],
  }),
  forceUpdate: z.boolean().meta({
    description:
      'Check at boot and on every scheduled run, whatever NODE_ENV is or when the last check ran. For testing notices.',
    hidden: true,
  }),
}).meta({
  description: 'The daily check for new releases and security notices, shown in Admin.',
});

export type UpdateCheck = z.infer<typeof updateCheck>;
