import { z } from 'zod';

import type { UrlField } from './url.ts';

/**
 * What an app asks for: the places in Ghost it wants to appear. Each surface type is one
 * entry in a union, so a new one is added here and nowhere else.
 *
 * A surface of a type Ghost doesn't know is left out, as one a later Ghost added would be, so
 * the app installs without it. The app still needs one surface Ghost knows.
 */
export function surfacesField(url: UrlField) {
  const adminPage = z.object({
    type: z.literal('admin_page'),
    url: url(),
  });

  const surfaceTypes = [adminPage] as const;
  const knownTypes: ReadonlySet<unknown> = new Set(
    surfaceTypes.map((entry) => entry.shape.type.value),
  );

  const surface = z.discriminatedUnion('type', surfaceTypes, {
    error: `Expected a surface with a type of: ${[...knownTypes].join(', ')}`,
  });
  type Surface = z.output<typeof surface>;

  const isUnknownType = (entry: unknown) =>
    typeof entry === 'object' &&
    entry !== null &&
    'type' in entry &&
    typeof entry.type === 'string' &&
    !knownTypes.has(entry.type);

  return z.codec(
    // Typed as JSON, which every manifest is, but not checked as it: a surface Ghost doesn't know
    // is left out without being read.
    z.array(z.custom<z.output<ReturnType<typeof z.json>>>(), 'Expected a list of surfaces'),
    z
      .array(z.custom<Surface>())
      .min(1, `Expected at least one surface with a type of: ${[...knownTypes].join(', ')}`),
    {
      // Each surface is read here rather than by the list's own schema, so a problem keeps the
      // surface's position in the manifest even after one before it was left out.
      decode: (entries, payload) => {
        const seen = new Set<string>();
        return entries.flatMap((entry, index) => {
          if (isUnknownType(entry)) {
            return [];
          }
          const result = surface.safeParse(entry);
          if (!result.success) {
            for (const issue of result.error.issues) {
              payload.issues.push({
                code: 'custom',
                message: issue.message,
                path: [index, ...issue.path],
                input: entry,
              });
            }
            return [];
          }
          if (seen.has(result.data.type)) {
            payload.issues.push({
              code: 'custom',
              message: `Expected at most one ${result.data.type} surface`,
              path: [index],
              input: entry,
            });
          }
          seen.add(result.data.type);
          return [result.data];
        });
      },
      encode: (surfaces) => surfaces.map((entry) => z.encode(surface, entry)),
    },
  );
}
