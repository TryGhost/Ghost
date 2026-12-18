import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * OpenSea NFT embeds. defaults.json sets the key to `null`, so it is always
 * present.
 *
 * Closed: the oEmbed service reads only the API key. Self-hosters write this
 * block by hand, so an unknown key is reported, then stripped.
 *
 * The API key is a secret, so it is a plain string and never coerced. One set
 * as `opensea__privateReadOnlyApiKey` goes through nconf's parseValues, so a
 * key of only digits would arrive as a number; `_FILE` keeps it a string.
 */
export const opensea = knownKeys('opensea', {
  privateReadOnlyApiKey: z.string().nullable().meta({
    description: 'OpenSea API key, sent with NFT embed lookups. Unset sends them without one.',
  }),
}).meta({ description: 'OpenSea NFT embeds in the editor.' });
