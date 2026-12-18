import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * X (Twitter) embeds. defaults.json sets the token to `null`, so the key is
 * always present.
 *
 * Closed: the oEmbed service reads only the token. Self-hosters write this
 * block by hand, so an unknown key is reported, then stripped.
 *
 * The token is a secret, so it is a plain string and never coerced. One set
 * as `twitter__privateReadOnlyToken` goes through nconf's parseValues, so a
 * token of only digits would arrive as a number; `_FILE` keeps it a string.
 */
export const twitter = knownKeys('twitter', {
  privateReadOnlyToken: z.string().nullable().meta({
    description:
      "X API bearer token. With it, X embeds also fetch the post's media, polls and author from the X API; without it, they use X's public oEmbed only.",
  }),
}).meta({ description: 'X (Twitter) embeds in the editor.' });
