import { z } from 'zod';

/**
 * Read once, by the asset URL builder behind `{{asset}}`, which links the
 * `.min` copy of an asset marked `hasMinFile` unless this is `false`.
 * defaults.json turns it on; the development and testing configs turn it off.
 */
export const useMinFiles = z.boolean().meta({
  description:
    'Whether an asset marked hasMinFile, such as {{asset "css/screen.css" hasMinFile="true"}}, links its .min copy.',
});
