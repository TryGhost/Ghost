import errors from '@tryghost/errors';
import { z } from 'zod';
import { MEMBER_ACCESS, MemberAccessSchema, type MemberAccess } from '@tryghost/metafield-types';
import type { Principal } from '../../auth/principal';
import { unreachable } from '#support/errors';
import { GHOST, type Requester } from './metafields/parties';

// Re-exported so the rest of the service imports the access vocabulary from one place. What each
// requester can read and write is decided by each namespace's access.
export { MEMBER_ACCESS, MemberAccessSchema, type MemberAccess };

/**
 * The facade between Ghost's API and metafields: the only place that reads a principal or a
 * request's context. Auth decides whether a request may be made at all; this says which party the
 * request then speaks for, so namespaces can decide what that party may do. When auth changes how
 * it works out who is asking, only this changes.
 */

const Id = z.object({ id: z.string() });

/** The parts of auth's principal metafields reads, one entry for each of auth's kinds. */
const PrincipalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('integration') }),
  z.object({ kind: z.literal('app'), app: Id }),
  z.object({ kind: z.literal('member') }),
  z.object({ kind: z.literal('internal') }),
  z.object({ kind: z.literal('anonymous') }),
]);
type PrincipalRead = z.infer<typeof PrincipalSchema>;

// Every principal auth can build reads as one of the above, so a kind auth adds fails to compile
// here until it is decided which party it speaks for.
const readsEveryPrincipal: (principal: Principal) => PrincipalRead = (principal) => principal;
void readsEveryPrincipal;

/**
 * The party a principal speaks for. Staff users, integrations and Ghost's own code reach the site
 * through Ghost's own APIs, so they speak for Ghost. An app speaks for its installation, whichever
 * staff user it acts for.
 */
export function requesterOfPrincipal(principal: PrincipalRead): Requester {
  switch (principal.kind) {
    case 'user':
    case 'integration':
    case 'internal':
      return GHOST;
    case 'app':
      return { kind: 'app', installationId: principal.app.id };
    case 'member':
      return { kind: 'member' };
    case 'anonymous':
      return { kind: 'anonymous' };
    default:
      return unreachable(principal, 'principal');
  }
}

/**
 * What an API request's context says about who made it: the principal auth resolved, Ghost's own
 * internal context, the member signed in on the Members API, which resolves no principal, and the
 * older fields auth fills from the principal, for a context Ghost's own code built without one.
 */
const RequestContext = z
  .object({
    principal: PrincipalSchema.nullish().catch(null),
    internal: z.unknown().optional(),
    member: Id.nullish().catch(null),
    user: z.union([z.string(), z.number()]).nullish().catch(null),
    api_key: z.unknown().optional(),
  })
  .catch({});

/**
 * Who an API request is for, from the context the API framework hands its endpoint: its principal
 * when it names someone, else Ghost's internal context, else the signed-in member, else the staff
 * user or API key its older fields name. A context that names nobody is refused rather than read
 * as anyone, as no request reaches these fields unnamed.
 */
export function requesterOf(context: unknown): Requester {
  if (context === 'internal') {
    return GHOST;
  }
  const read = RequestContext.parse(context ?? {});
  if (read.principal && read.principal.kind !== 'anonymous') {
    return requesterOfPrincipal(read.principal);
  }
  if (read.internal) {
    return GHOST;
  }
  if (read.member) {
    return { kind: 'member' };
  }
  if (read.api_key || (read.user !== null && read.user !== undefined)) {
    return GHOST;
  }
  throw new errors.NoPermissionError({
    message: 'Members metafields were asked for by a request that names nobody.',
  });
}
