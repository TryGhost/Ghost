/**
 * Who can own a namespace, or be granted its fields: Ghost, or an app installed on the site.
 *
 * A party isn't who made a request. Whoever did speaks for a party once the API has let them in,
 * so a staff user, an integration and Ghost's own code all speak for Ghost, and an app speaks for
 * its installation whichever staff user it acts for. Deciding who may speak for a party is the
 * API's job; this domain only decides what a party may do with each namespace.
 */
export type Party = { kind: 'ghost' } | { kind: 'app'; installationId: string };

/** Ghost itself, as a party. */
export const GHOST: Party = Object.freeze({ kind: 'ghost' });

/**
 * Who a read or write of metafields is for: a party, a member on their own record, or someone the
 * site doesn't know. Which record a member may reach is the API's to settle before asking, so a
 * member is a member here, whichever one it is.
 */
export type Requester = Party | { kind: 'member' } | { kind: 'anonymous' };

/** Whether two parties are the same one. */
export function isSameParty(a: Party, b: Party): boolean {
  switch (a.kind) {
    case 'ghost':
      return b.kind === 'ghost';
    case 'app':
      return b.kind === 'app' && b.installationId === a.installationId;
  }
}

/** Whether the requester speaks for a party, rather than being a member or unknown. */
export function isParty(requester: Requester): requester is Party {
  return requester.kind === 'ghost' || requester.kind === 'app';
}
