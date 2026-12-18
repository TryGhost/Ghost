import { z } from 'zod';

/**
 * Read once, by the parent app, which adds the compression middleware unless
 * this is `false`. defaults.json sets it, so it is present.
 *
 * A non-boolean, such as the string `"false"` that `--compress=false` gives,
 * fails here and keeps its raw value outside strict environments, so it still
 * leaves compression on, as it always has.
 */
export const compress = z.boolean().meta({
  description:
    'Whether Ghost gzips its responses. Turn it off when a proxy in front of Ghost compresses them instead.',
});
