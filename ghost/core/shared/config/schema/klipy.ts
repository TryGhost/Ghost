import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * The Klipy GIF picker in the editor. defaults.json sets both keys, so each is
 * present.
 *
 * The whole block goes to Admin through the public config, and Admin and the
 * editor read only the keys named here. Self-hosters write this block by hand,
 * so an unknown key is reported, then stripped.
 *
 * The API key is a plain string, never coerced, like a secret. One set as
 * `klipy__apiKey` goes through nconf's parseValues, so a key of only digits
 * would arrive as a number; `_FILE` keeps it a string. `contentFilter` is any
 * string rather than Klipy's levels, as 6.x passes it through unchecked.
 */
export const klipy = knownKeys('klipy', {
  apiKey: z.string().nullable().meta({
    description:
      "Klipy API key. The editor's GIF picker is shown only when it is set. Sent to Admin, so it is not secret from staff users.",
  }),
  contentFilter: z.string().meta({
    description: "Klipy's content rating filter for GIF search results.",
    examples: ['off', 'low', 'medium', 'high'],
  }),
}).meta({ description: 'The GIF picker in the editor, powered by Klipy.' });
