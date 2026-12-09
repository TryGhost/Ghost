import { z } from 'zod';
import { MEMBER_ACCESS, MetafieldDefinitionSchema } from '@tryghost/metafield-types';
import { type Identity, IdentitySchema, NamespaceSchema } from '@tryghost/metafield-types/identity';
import { snakeKeys } from '#support/objects';
import { parseRequest } from '../../lib/parse-request';
import { Definition } from './metafields/models';

const NamespaceRoute = z.object({ namespace: NamespaceSchema });

/**
 * The namespace a route names. A segment that breaks the rule every segment follows is
 * refused before anything looks it up, the way a malformed id is.
 */
export function namespaceRoute(options: unknown): z.output<typeof NamespaceRoute> {
  return parseRequest(NamespaceRoute, options, 'namespace');
}

/** The field a route names: the identity its namespace and key make, checked the same way. */
export function fieldRoute(options: unknown): Identity {
  return parseRequest(IdentitySchema, options, 'key');
}

const MetafieldsResponse = z.object({ members_metafields: z.array(MetafieldDefinitionSchema) });

export const toMetafieldsResponse = z
  .array(Definition)
  .transform((fields): z.input<typeof MetafieldsResponse> => ({
    members_metafields: fields.map(({ createdAt, updatedAt, access, ...field }) => ({
      ...snakeKeys(field),
      // Members store a level on every field, so there is always one to answer with.
      access: { member: access.member ?? MEMBER_ACCESS.none },
      created_at: createdAt.toISOString(),
      updated_at: updatedAt?.toISOString() ?? null,
    })),
  }))
  .pipe(MetafieldsResponse);

const HeldValuesResponse = z.object({ values: z.array(z.object({ value: z.string() })) });

/** The values members hold for a field, as the Admin API answers a read of them. */
export const toHeldValuesResponse = z
  .array(z.string())
  .transform((values) => ({ values: values.map((value) => ({ value })) }))
  .pipe(HeldValuesResponse);
