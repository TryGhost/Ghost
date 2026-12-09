import type { Principal } from '../../../auth/principal';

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

/** Whether two parties are the same one. */
export function isSameParty(a: Party, b: Party): boolean {
  switch (a.kind) {
    case 'ghost':
      return b.kind === 'ghost';
    case 'app':
      return b.kind === 'app' && b.installationId === a.installationId;
  }
}

/** The party a principal speaks for, or null for a member or an anonymous request. */
export function partyOf(principal: Principal): Party | null {
  switch (principal.kind) {
    case 'user':
    case 'integration':
    case 'internal':
      return GHOST;
    case 'app':
      return { kind: 'app', installationId: principal.app.id };
    case 'member':
    case 'anonymous':
      return null;
  }
}
